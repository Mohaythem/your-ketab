import * as THREE from 'three';
import type { Book, InkStroke, InkTool } from '../bridge';
import {
  cloneStrokes,
  createInkStroke,
  getToolConfig,
  hitTestStroke,
  InkHistory,
  renderStrokesToCanvas,
} from '../reader/ink';
import { ReadingLoupe } from '../reader/loupe';
import {
  nextSpreadPage,
  normalizeSpread,
  prevSpreadPage,
  type PageSource,
} from '../reader/pdf-engine';
import {
  findWordAt,
  joinSelectedWords,
  mergeLineRects,
  rectsToHighlighterStrokes,
  selectWordRange,
  type SelectionRect,
  type TextSelectionSnapshot,
  type WordBox,
} from '../reader/text-select';
import { LightingManager, type CandleState } from './lighting';
import { OpenBook3D } from './openbook';
import {
  DEFAULT_ATMOSPHERE,
  WALL_PRESETS,
  type AtmosphereSettings,
  type BoardStyleId,
  type LightTuning,
  type WallPresetId,
} from './paper-presets';
import { Shelf3D } from './shelf';
import { createPlasterTextures } from './textures';
import { PageTurner, type TurnDirection } from './turning';

type BookCallback = (book: Book | null) => void;
export type StageMode = 'shelf' | 'reader';
export interface PageChangeInfo {
  leftPage: number;
  rightPage: number | null;
  pageCount: number;
}
export interface InkHistoryState {
  canUndo: boolean;
  canRedo: boolean;
}
type PageChangeCallback = (info: PageChangeInfo) => void;
type ZoomChangeCallback = (zoom: number) => void;
type MarksChangeCallback = (bookId: string, page: number, strokes: InkStroke[]) => void;
type InkHistoryCallback = (state: InkHistoryState) => void;
type TextSelectionCallback = (selection: TextSelectionSnapshot | null) => void;

const MIN_ZOOM = 1.0;
const MAX_ZOOM = 2.5;
const PAN_ZOOM_THRESHOLD = 1.05;

interface PendingMarginDrag {
  direction: TurnDirection;
  startX: number;
  startY: number;
  started: boolean;
  initializing: boolean;
  targetFirstPage: number;
  targetSecondPage: number | null;
  targetPhysLeftPage: number | null;
  targetPhysRightPage: number | null;
  targetLeftCanvas: HTMLCanvasElement | null;
  targetRightCanvas: HTMLCanvasElement | null;
  targetLeftBase: HTMLCanvasElement | null;
  targetRightBase: HTMLCanvasElement | null;
  restoreLeftCanvas: HTMLCanvasElement | null;
  restoreRightCanvas: HTMLCanvasElement | null;
}

interface ActiveInkDraw {
  side: 'left' | 'right';
  pageNum: number;
  previousStrokes: InkStroke[];
  stroke: InkStroke;
}

interface PendingTextSelect {
  side: 'left' | 'right';
  pageNum: number;
  words: WordBox[];
  startIdx: number;
  endIdx: number;
  startX: number;
  startY: number;
  dragged: boolean;
}

interface ActiveTextSelection {
  side: 'left' | 'right';
  pageNum: number;
  text: string;
  rects: SelectionRect[];
}

/**
 * Core 3D stage for Your Ketab.
 * Wave 1: Warm reading-room 3D bookshelf, soft shadows, raycasting.
 * Wave 2: 3D Open Book reader with curved pages, animated/drag page turns, zoom & pan.
 * Wave 3: GLSL paper/aging/shine-through/dark-pages shader, 6 lighting modes, candle timer.
 * Wave 4: Real-time 3D page ink & highlighter annotations, eraser, undo/redo, ReadingLoupe.
 */
export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly shelf: Shelf3D;
  readonly lighting: LightingManager;

  private readonly canvas: HTMLCanvasElement;
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private readonly loupe: ReadingLoupe;

  private readonly selectListeners = new Set<BookCallback>();
  private readonly hoverListeners = new Set<BookCallback>();
  private readonly pageChangeListeners = new Set<PageChangeCallback>();
  private readonly zoomChangeListeners = new Set<ZoomChangeCallback>();
  private readonly marksChangeListeners = new Set<MarksChangeCallback>();
  private readonly inkHistoryListeners = new Set<InkHistoryCallback>();
  private readonly textSelectionListeners = new Set<TextSelectionCallback>();

  private wallMesh!: THREE.Mesh;
  private wallGeo!: THREE.PlaneGeometry;
  private wallMat!: THREE.MeshStandardMaterial;
  private plasterTextures!: { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture };
  private wallPreset: WallPresetId = 'plaster';
  private readonly targetWallColor = new THREE.Color(WALL_PRESETS.plaster.wallTint);

  // Mode, Atmosphere & Reader state
  private mode: StageMode = 'shelf';
  private atmosphere: AtmosphereSettings = { ...DEFAULT_ATMOSPHERE };
  private readerSessionId = 0;
  private activeBookId: string | null = null;
  private isBookRtl = false;
  private activeSource: PageSource | null = null;
  private openBook3D: OpenBook3D | null = null;
  private pageTurner: PageTurner | null = null;
  // Logical spread page numbers (e.g. 1 & 2)
  private currentLeftPage = 1;
  private currentRightPage: number | null = null;
  // Physical 3D mesh page numbers (swapped in RTL mode: Right=1, Left=2)
  private physLeftPage: number | null = 1;
  private physRightPage: number | null = null;

  // Base rendered page canvases + composited (with ink) canvases
  private baseLeftCanvas: HTMLCanvasElement | null = null;
  private baseRightCanvas: HTMLCanvasElement | null = null;
  private currentLeftCanvas: HTMLCanvasElement | null = null;
  private currentRightCanvas: HTMLCanvasElement | null = null;
  private turnInFlight = false;

  // Wave 4 Ink & Loupe state
  private inkTool: InkTool = 'none';
  private readonly marksByPage = new Map<number, InkStroke[]>();
  private readonly inkHistory = new InkHistory();
  private lastEditedPage: number | null = null;
  private activeInkDraw: ActiveInkDraw | null = null;
  private isErasing = false;

  // Text selection state
  private readonly pageWordsCache = new Map<number, WordBox[]>();
  private pendingTextSelect: PendingTextSelect | null = null;
  private activeTextSelection: ActiveTextSelection | null = null;

  // Reader zoom & pan state (target + smoothly damped current values)
  private zoom = 1.0;
  private smoothZoom = 1.0;
  private panX = 0;
  private panY = 0;
  private smoothPanX = 0;
  private smoothPanY = 0;
  private isPanning = false;
  private panLastX = 0;
  private panLastY = 0;
  private pendingDrag: PendingMarginDrag | null = null;

  // Camera smoothing & timing
  private readonly cameraLookAt = new THREE.Vector3(0, -0.04, 0);
  private pointerX = 0;
  private pointerY = 0;
  private pointerDownX = 0;
  private pointerDownY = 0;

  private startTime = 0;
  private lastTime = 0;
  private rafId = 0;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;

    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(
      24,
      window.innerWidth / Math.max(window.innerHeight, 1),
      0.1,
      50,
    );
    this.camera.position.set(0, 0.28, this.computeShelfCameraZ(this.camera.aspect));
    this.camera.lookAt(this.cameraLookAt);

    this.lighting = new LightingManager(this.scene);
    this.setupRoom();

    this.shelf = new Shelf3D();
    this.scene.add(this.shelf.group);
    this.setWallPreset('plaster', true);

    this.loupe = new ReadingLoupe();

    window.addEventListener('resize', this.onResize);
    window.addEventListener('pointermove', this.onWindowPointerMove);
    canvas.addEventListener('pointermove', this.onCanvasPointerMove);
    canvas.addEventListener('pointerleave', this.onCanvasPointerLeave);
    canvas.addEventListener('pointerdown', this.onCanvasPointerDown);
    window.addEventListener('pointerup', this.onWindowPointerUp);
    canvas.addEventListener('wheel', this.onCanvasWheel, { passive: false });

    this.startTime = performance.now();
    this.lastTime = this.startTime;
    this.loop(this.lastTime);
  }

  // ---------------------------------------------------------------------------
  // Wave 1 Shelf API
  // ---------------------------------------------------------------------------

  setBooks(books: Book[]): void {
    if (this.disposed) return;
    const prevSelectedId = this.shelf.selectedBook?.id ?? null;
    this.shelf.setBooks(books);
    const nextSelectedId = this.shelf.selectedBook?.id ?? null;
    if (prevSelectedId !== nextSelectedId) {
      this.emitSelect(this.shelf.selectedBook);
    }
  }

  selectBook(id: string | null): void {
    if (this.disposed) return;
    const prevId = this.shelf.selectedBook?.id ?? null;
    const selected = this.shelf.selectBook(id);
    if ((selected?.id ?? null) !== prevId) {
      this.emitSelect(selected);
    }
  }

  onBookSelect(cb: (book: Book | null) => void): void {
    this.selectListeners.add(cb);
  }

  onBookHover(cb: (book: Book | null) => void): void {
    this.hoverListeners.add(cb);
  }

  // ---------------------------------------------------------------------------
  // Wave 3 Atmosphere & Candle Timer API
  // ---------------------------------------------------------------------------

  applyAtmosphere(settings: AtmosphereSettings): void {
    if (this.disposed) return;
    this.atmosphere = { ...settings };
    this.lighting.setMode(settings.lightMode);
    this.lighting.setTuning({
      brightness: settings.brightness,
      warmth: settings.warmth,
      liveliness: settings.liveliness,
      side: settings.side,
    });
    this.lighting.setDaylight(settings.daylight);
    this.setWallPreset(settings.wallPreset);
    this.shelf.setBoardStyle(settings.boardStyle);
    this.openBook3D?.applyAtmosphere(this.atmosphere);
    this.pageTurner?.applyAtmosphere(this.atmosphere);
    this.loupe.setDarkMode(Boolean(settings.darkPages));
  }

  getWallPreset(): WallPresetId {
    return this.wallPreset;
  }

  /**
   * Smoothly tints the plaster wall and scene background to the chosen wall preset.
   */
  setWallPreset(key: WallPresetId, immediate = false): void {
    if (this.disposed) return;
    const preset = WALL_PRESETS[key] ?? WALL_PRESETS.plaster;
    this.wallPreset = preset.id;
    this.targetWallColor.set(preset.wallTint);
    if (immediate && this.wallMat) {
      this.wallMat.color.copy(this.targetWallColor);
    }
    this.shelf?.setDarkTheme(preset.theme === 'dark');
    this.lighting.setWallBg(preset.bg, immediate);
  }

  setBoardStyle(style: BoardStyleId): void {
    if (this.disposed) return;
    this.shelf.setBoardStyle(style);
  }

  setLightTuning(patch: Partial<LightTuning>): void {
    if (this.disposed) return;
    this.lighting.setTuning(patch);
  }

  setDaylight(level: number): void {
    if (this.disposed) return;
    this.lighting.setDaylight(level);
  }

  startCandleTimer(minutes: number): void {
    if (this.disposed) return;
    this.lighting.startCandleTimer(minutes, this.mode === 'reader' ? this.currentLeftPage : 0);
  }

  stopCandleTimer(): void {
    if (this.disposed) return;
    this.lighting.stopCandleTimer();
  }

  onCandleTick(cb: (state: CandleState) => void): void {
    this.lighting.onCandleTick(cb);
  }

  // ---------------------------------------------------------------------------
  // Wave 4 Ink, Undo/Redo & Loupe API
  // ---------------------------------------------------------------------------

  setInkTool(tool: InkTool): void {
    if (this.disposed) return;
    if (tool !== 'none') {
      this.clearTextSelection();
    }
    this.inkTool = tool;
    this.activeInkDraw = null;
    this.isErasing = false;
    if (this.mode === 'reader') {
      this.canvas.style.cursor = tool !== 'none' ? 'crosshair' : 'default';
    }
  }

  getInkTool(): InkTool {
    return this.inkTool;
  }

  /**
   * Loads persisted ink strokes for the currently open book and re-composites the active spread.
   */
  loadBookMarks(marksByPage: Record<number, InkStroke[]>): void {
    if (this.disposed) return;
    this.marksByPage.clear();
    for (const [pageKey, strokes] of Object.entries(marksByPage)) {
      const pageNum = Number(pageKey);
      if (Number.isFinite(pageNum) && pageNum >= 1 && Array.isArray(strokes) && strokes.length > 0) {
        this.marksByPage.set(pageNum, cloneStrokes(strokes));
      }
    }
    this.inkHistory.clear();
    this.lastEditedPage = null;
    this.recompositeActiveSpread();
    this.emitInkHistoryChange();
  }

  undoInk(): boolean {
    if (this.disposed || this.mode !== 'reader' || !this.activeBookId) return false;
    const targetPage = this.findHistoryTargetPage('undo');
    if (targetPage === null) return false;

    const current = this.marksByPage.get(targetPage) ?? [];
    const restored = this.inkHistory.undo(targetPage, current);
    if (!restored) return false;

    this.applyRestoredPageStrokes(targetPage, restored);
    return true;
  }

  redoInk(): boolean {
    if (this.disposed || this.mode !== 'reader' || !this.activeBookId) return false;
    const targetPage = this.findHistoryTargetPage('redo');
    if (targetPage === null) return false;

    const current = this.marksByPage.get(targetPage) ?? [];
    const restored = this.inkHistory.redo(targetPage, current);
    if (!restored) return false;

    this.applyRestoredPageStrokes(targetPage, restored);
    return true;
  }

  setLoupeEnabled(enabled: boolean): void {
    if (this.disposed) return;
    this.loupe.setEnabled(enabled && this.mode === 'reader');
    if (!enabled) {
      this.loupe.hide();
    }
  }

  onMarksChange(cb: MarksChangeCallback): void {
    this.marksChangeListeners.add(cb);
  }

  onInkHistoryChange(cb: InkHistoryCallback): void {
    this.inkHistoryListeners.add(cb);
  }

  onTextSelectionChange(cb: TextSelectionCallback): void {
    this.textSelectionListeners.add(cb);
  }

  clearTextSelection(): void {
    this.pendingTextSelect = null;
    if (!this.activeTextSelection) {
      this.openBook3D?.setSelectionOverlay(null, []);
      return;
    }
    this.activeTextSelection = null;
    this.openBook3D?.setSelectionOverlay(null, []);
    this.emitTextSelection(null);
  }

  highlightTextSelection(tool: 'yellow' | 'pink'): boolean {
    if (this.disposed || this.mode !== 'reader' || !this.activeBookId || !this.activeTextSelection) {
      return false;
    }
    const { side, pageNum, rects } = this.activeTextSelection;
    if (rects.length === 0) {
      this.clearTextSelection();
      return false;
    }

    const aspect = this.activeSource?.aspect ?? 0.707;
    const newStrokes = rectsToHighlighterStrokes(rects, tool, aspect);
    if (newStrokes.length === 0) {
      this.clearTextSelection();
      return false;
    }

    const prevStrokes = cloneStrokes(this.marksByPage.get(pageNum) ?? []);
    this.inkHistory.push(pageNum, prevStrokes);
    const nextStrokes = [...prevStrokes, ...newStrokes];
    this.marksByPage.set(pageNum, nextStrokes);
    this.lastEditedPage = pageNum;

    this.updateSideCanvasWithStrokes(side, pageNum, nextStrokes);
    this.emitMarksChange(this.activeBookId, pageNum, cloneStrokes(nextStrokes));
    this.emitInkHistoryChange();
    this.clearTextSelection();
    return true;
  }

  async getActivePageCanvases(): Promise<{
    left: HTMLCanvasElement | null;
    right: HTMLCanvasElement | null;
  }> {
    return {
      left: this.currentLeftCanvas,
      right: this.currentRightCanvas,
    };
  }

  // ---------------------------------------------------------------------------
  // Wave 2 Reader API
  // ---------------------------------------------------------------------------

  async openBook(book: Book, source: PageSource): Promise<void> {
    if (this.disposed) return;

    this.teardownReader(false);
    const session = ++this.readerSessionId;

    this.mode = 'reader';
    this.activeBookId = book.id;
    this.isBookRtl = Boolean(book.rtl);
    this.activeSource = source;
    this.turnInFlight = false;
    this.pendingDrag = null;
    this.isPanning = false;
    this.activeInkDraw = null;
    this.isErasing = false;
    this.inkTool = 'none';
    this.marksByPage.clear();
    this.inkHistory.clear();
    this.lastEditedPage = null;
    this.loupe.setEnabled(false);
    this.loupe.setDarkMode(Boolean(this.atmosphere.darkPages));

    const maxAniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy() || 4);
    this.openBook3D = new OpenBook3D(book, source.aspect, maxAniso);
    this.openBook3D.applyAtmosphere(this.atmosphere);
    this.openBook3D.updateLighting(this.lighting.getPaperLightUniforms());
    this.openBook3D.startIntro();

    this.pageTurner = new PageTurner(
      this.openBook3D.dimensions.pageWidth,
      this.openBook3D.dimensions.pageHeight,
      maxAniso,
      this.openBook3D.bookSeed,
    );
    this.pageTurner.applyAtmosphere(this.atmosphere);
    this.pageTurner.updateLighting(this.lighting.getPaperLightUniforms());

    this.openBook3D.bookGroup.add(this.pageTurner.group);
    this.scene.add(this.openBook3D.group);

    this.shelf.group.visible = false;
    this.wallMesh.visible = false;
    this.canvas.style.cursor = 'default';

    this.zoom = 1.0;
    this.smoothZoom = 1.0;
    this.panX = 0;
    this.panY = 0;
    this.smoothPanX = 0;
    this.smoothPanY = 0;
    this.emitZoomChange(this.zoom);
    this.emitInkHistoryChange();

    const targetZ = this.computeReaderCameraZ(this.camera.aspect);
    this.camera.position.set(0, 0.24, targetZ + 0.72);
    this.cameraLookAt.set(0, -0.02, 0);

    const startPage = book.currentPage > 0 ? book.currentPage : 1;
    await this.renderAndDisplaySpread(startPage, session);
  }

  closeBook(): void {
    if (this.disposed || this.mode === 'shelf') return;
    this.readerSessionId += 1;
    this.teardownReader(true);
    this.mode = 'shelf';
    this.shelf.group.visible = true;
    this.wallMesh.visible = true;
    this.canvas.style.cursor = 'default';

    const shelfZ = this.computeShelfCameraZ(this.camera.aspect);
    this.camera.position.set(this.camera.position.x * 0.3, 0.12, shelfZ + 0.55);
  }

  async goToPage(page: number): Promise<void> {
    if (this.disposed || this.mode !== 'reader' || !this.activeSource) return;
    this.clearTextSelection();
    this.pageTurner?.cancel();
    this.pendingDrag = null;
    this.activeInkDraw = null;
    this.isErasing = false;
    this.turnInFlight = false;
    await this.renderAndDisplaySpread(page, this.readerSessionId);
  }

  /**
   * Re-renders the currently open spread (e.g. after switching typography style on a typeset book).
   */
  async refreshSpread(): Promise<void> {
    if (this.disposed || this.mode !== 'reader' || !this.activeSource) return;
    await this.renderAndDisplaySpread(this.currentLeftPage, this.readerSessionId);
  }

  async nextSpread(): Promise<void> {
    if (this.disposed || this.mode !== 'reader' || !this.activeSource || !this.openBook3D || !this.pageTurner) {
      return;
    }
    if (this.turnInFlight || this.pendingDrag?.started) return;

    const targetFirst = nextSpreadPage(this.currentLeftPage, this.activeSource.pageCount);
    if (targetFirst === this.currentLeftPage) return;

    // RTL books flip forward from LEFT -> RIGHT ('backward' visual turn direction)
    const visualDir: TurnDirection = this.isBookRtl ? 'backward' : 'forward';
    await this.animateTurnTo(visualDir, targetFirst);
  }

  async prevSpread(): Promise<void> {
    if (this.disposed || this.mode !== 'reader' || !this.activeSource || !this.openBook3D || !this.pageTurner) {
      return;
    }
    if (this.turnInFlight || this.pendingDrag?.started) return;

    const targetFirst = prevSpreadPage(this.currentLeftPage, this.activeSource.pageCount);
    if (targetFirst === this.currentLeftPage) return;

    // RTL books flip backward from RIGHT -> LEFT ('forward' visual turn direction)
    const visualDir: TurnDirection = this.isBookRtl ? 'forward' : 'backward';
    await this.animateTurnTo(visualDir, targetFirst);
  }

  setZoom(level: number): void {
    if (this.disposed) return;
    const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number(level) || 1.0));
    const rounded = Math.round(clamped * 100) / 100;
    if (Math.abs(rounded - this.zoom) < 0.001) return;
    this.clearTextSelection();
    this.zoom = rounded;
    this.clampPan();
    this.emitZoomChange(this.zoom);
  }

  onPageChange(cb: (info: PageChangeInfo) => void): void {
    this.pageChangeListeners.add(cb);
  }

  onZoomChange(cb: (zoom: number) => void): void {
    this.zoomChangeListeners.add(cb);
  }

  // ---------------------------------------------------------------------------
  // Internal Reader & Ink helpers
  // ---------------------------------------------------------------------------

  private teardownReader(disposeSource: boolean): void {
    this.clearTextSelection();
    this.pageWordsCache.clear();
    this.pendingDrag = null;
    this.isPanning = false;
    this.turnInFlight = false;
    this.activeInkDraw = null;
    this.isErasing = false;
    this.inkTool = 'none';
    this.activeBookId = null;
    this.isBookRtl = false;
    this.physLeftPage = null;
    this.physRightPage = null;
    this.marksByPage.clear();
    this.inkHistory.clear();
    this.lastEditedPage = null;
    this.loupe.setEnabled(false);

    if (this.pageTurner) {
      this.pageTurner.dispose();
      this.pageTurner = null;
    }
    if (this.openBook3D) {
      this.scene.remove(this.openBook3D.group);
      this.openBook3D.dispose();
      this.openBook3D = null;
    }
    if (disposeSource && this.activeSource) {
      this.activeSource.dispose();
    }
    this.activeSource = null;
    this.baseLeftCanvas = null;
    this.baseRightCanvas = null;
    this.currentLeftCanvas = null;
    this.currentRightCanvas = null;
  }

  private compositePage(
    pageNum: number,
    baseCanvas: HTMLCanvasElement,
    reuseCanvas?: HTMLCanvasElement | null,
  ): HTMLCanvasElement {
    const strokes = this.marksByPage.get(pageNum) ?? [];
    if (strokes.length === 0 && !reuseCanvas) {
      return baseCanvas;
    }
    const target = reuseCanvas && reuseCanvas !== baseCanvas ? reuseCanvas : undefined;
    return renderStrokesToCanvas(baseCanvas, strokes, target);
  }

  private recompositeActiveSpread(): void {
    if (!this.openBook3D) return;
    if (this.baseLeftCanvas && this.physLeftPage !== null) {
      this.currentLeftCanvas = this.compositePage(
        this.physLeftPage,
        this.baseLeftCanvas,
        this.currentLeftCanvas,
      );
      this.openBook3D.setLeftCanvas(this.currentLeftCanvas);
    }
    if (this.baseRightCanvas && this.physRightPage !== null) {
      this.currentRightCanvas = this.compositePage(
        this.physRightPage,
        this.baseRightCanvas,
        this.currentRightCanvas,
      );
      this.openBook3D.setRightCanvas(this.currentRightCanvas);
    }
  }

  private findHistoryTargetPage(kind: 'undo' | 'redo'): number | null {
    const check = (p: number | null) =>
      p !== null && (kind === 'undo' ? this.inkHistory.canUndo(p) : this.inkHistory.canRedo(p));

    if (
      this.lastEditedPage !== null &&
      (this.lastEditedPage === this.currentLeftPage ||
        this.lastEditedPage === this.currentRightPage) &&
      check(this.lastEditedPage)
    ) {
      return this.lastEditedPage;
    }
    if (check(this.currentLeftPage)) return this.currentLeftPage;
    if (check(this.currentRightPage)) return this.currentRightPage;
    return null;
  }

  private applyRestoredPageStrokes(pageNum: number, restored: InkStroke[]): void {
    if (restored.length > 0) {
      this.marksByPage.set(pageNum, restored);
    } else {
      this.marksByPage.delete(pageNum);
    }
    this.lastEditedPage = pageNum;
    this.recompositeActiveSpread();
    if (this.activeBookId) {
      this.emitMarksChange(this.activeBookId, pageNum, cloneStrokes(restored));
    }
    this.emitInkHistoryChange();
  }

  private getPageHitWithNumber(
    clientX: number,
    clientY: number,
  ): { side: 'left' | 'right'; pageNum: number; u: number; v: number } | null {
    if (!this.openBook3D) return null;
    this.updateRaycaster(clientX, clientY);
    const hit = this.openBook3D.getPageHit(this.raycaster);
    if (!hit) return null;
    const pageNum = hit.side === 'left' ? this.physLeftPage : this.physRightPage;
    if (pageNum === null) return null;
    return { side: hit.side, pageNum, u: hit.u, v: hit.v };
  }

  private updateSideCanvasWithStrokes(side: 'left' | 'right', pageNum: number, strokes: InkStroke[]): void {
    if (!this.openBook3D) return;
    if (side === 'left' && this.baseLeftCanvas) {
      const target =
        this.currentLeftCanvas && this.currentLeftCanvas !== this.baseLeftCanvas
          ? this.currentLeftCanvas
          : undefined;
      this.currentLeftCanvas = renderStrokesToCanvas(this.baseLeftCanvas, strokes, target);
      this.openBook3D.setLeftCanvas(this.currentLeftCanvas);
    } else if (side === 'right' && this.baseRightCanvas) {
      const target =
        this.currentRightCanvas && this.currentRightCanvas !== this.baseRightCanvas
          ? this.currentRightCanvas
          : undefined;
      this.currentRightCanvas = renderStrokesToCanvas(this.baseRightCanvas, strokes, target);
      this.openBook3D.setRightCanvas(this.currentRightCanvas);
    }
    void pageNum;
  }

  private tryEraseAt(side: 'left' | 'right', pageNum: number, u: number, v: number): void {
    const existing = this.marksByPage.get(pageNum);
    if (!existing || existing.length === 0) return;

    const eraseRadius = getToolConfig('eraser').width;
    const hitId = hitTestStroke(existing, u, v, eraseRadius);
    if (!hitId) return;

    this.inkHistory.push(pageNum, existing);
    const remaining = existing.filter((s) => s.id !== hitId);
    if (remaining.length > 0) {
      this.marksByPage.set(pageNum, remaining);
    } else {
      this.marksByPage.delete(pageNum);
    }
    this.lastEditedPage = pageNum;
    this.updateSideCanvasWithStrokes(side, pageNum, remaining);
    if (this.activeBookId) {
      this.emitMarksChange(this.activeBookId, pageNum, cloneStrokes(remaining));
    }
    this.emitInkHistoryChange();
  }

  private async renderSpreadCanvases(
    pageNum: number,
    source: PageSource,
  ): Promise<{
    firstPage: number;
    secondPage: number | null;
    physLeftPage: number | null;
    physRightPage: number | null;
    leftBase: HTMLCanvasElement | null;
    rightBase: HTMLCanvasElement | null;
    leftCanvas: HTMLCanvasElement | null;
    rightCanvas: HTMLCanvasElement | null;
  }> {
    const { left: firstPage, right: secondPage } = normalizeSpread(pageNum, source.pageCount);
    const [firstBase, secondBase] = await Promise.all([
      source.renderPage(firstPage),
      secondPage !== null ? source.renderPage(secondPage) : Promise.resolve(null),
    ]);
    const firstCanvas = this.compositePage(firstPage, firstBase);
    const secondCanvas =
      secondBase && secondPage !== null ? this.compositePage(secondPage, secondBase) : null;

    if (this.isBookRtl) {
      // RTL: Page 1 sits on the RIGHT mesh, Page 2 sits on the LEFT mesh
      return {
        firstPage,
        secondPage,
        physLeftPage: secondPage,
        physRightPage: firstPage,
        leftBase: secondBase,
        rightBase: firstBase,
        leftCanvas: secondCanvas,
        rightCanvas: firstCanvas,
      };
    }

    return {
      firstPage,
      secondPage,
      physLeftPage: firstPage,
      physRightPage: secondPage,
      leftBase: firstBase,
      rightBase: secondBase,
      leftCanvas: firstCanvas,
      rightCanvas: secondCanvas,
    };
  }

  private loadShineThroughBacks(
    physLeftPage: number | null,
    physRightPage: number | null,
    firstPage: number,
    session: number,
  ): void {
    const source = this.activeSource;
    if (!source) return;

    const leftBackNum =
      physLeftPage === null
        ? null
        : this.isBookRtl
          ? physLeftPage + 1 <= source.pageCount
            ? physLeftPage + 1
            : null
          : physLeftPage > 1
            ? physLeftPage - 1
            : null;

    const rightBackNum =
      physRightPage === null
        ? null
        : this.isBookRtl
          ? physRightPage > 1
            ? physRightPage - 1
            : null
          : physRightPage + 1 <= source.pageCount
            ? physRightPage + 1
            : null;

    if (leftBackNum === null && rightBackNum === null) {
      this.openBook3D?.setBackCanvases(null, null);
      return;
    }

    void Promise.all([
      leftBackNum !== null ? source.renderPage(leftBackNum).catch(() => null) : Promise.resolve(null),
      rightBackNum !== null ? source.renderPage(rightBackNum).catch(() => null) : Promise.resolve(null),
    ]).then(([leftBackCanvas, rightBackCanvas]) => {
      if (
        this.disposed ||
        session !== this.readerSessionId ||
        this.currentLeftPage !== firstPage ||
        !this.openBook3D
      ) {
        return;
      }
      this.openBook3D.setBackCanvases(leftBackCanvas, rightBackCanvas);
    });
  }

  private async renderAndDisplaySpread(page: number, session: number): Promise<void> {
    const source = this.activeSource;
    const openBook = this.openBook3D;
    if (!source || !openBook) return;

    const {
      firstPage,
      secondPage,
      physLeftPage,
      physRightPage,
      leftBase,
      rightBase,
      leftCanvas,
      rightCanvas,
    } = await this.renderSpreadCanvases(page, source);
    if (this.disposed || session !== this.readerSessionId || !this.openBook3D) return;

    this.currentLeftPage = firstPage;
    this.currentRightPage = secondPage;
    this.physLeftPage = physLeftPage;
    this.physRightPage = physRightPage;
    this.baseLeftCanvas = leftBase;
    this.baseRightCanvas = rightBase;
    this.currentLeftCanvas = leftCanvas;
    this.currentRightCanvas = rightCanvas;

    const progress =
      source.pageCount <= 1 ? 0 : (firstPage - 1) / Math.max(1, source.pageCount - 1);
    this.openBook3D.setPageNumbers(physLeftPage ?? firstPage, physRightPage);
    this.openBook3D.setSpread(leftCanvas, rightCanvas, progress);
    this.loadShineThroughBacks(physLeftPage, physRightPage, firstPage, session);
    this.prefetchSpreadWords(physLeftPage, physRightPage, session);
    source.prefetchAround(firstPage);
    this.lighting.recordPageTurn(firstPage);

    this.emitInkHistoryChange();
    this.emitPageChange({
      leftPage: firstPage,
      rightPage: secondPage,
      pageCount: source.pageCount,
    });
  }

  private async animateTurnTo(direction: TurnDirection, targetFirstPage: number): Promise<void> {
    const source = this.activeSource;
    const openBook = this.openBook3D;
    const turner = this.pageTurner;
    if (!source || !openBook || !turner) return;

    const session = this.readerSessionId;
    this.clearTextSelection();
    this.turnInFlight = true;
    this.loupe.hide();

    try {
      const {
        firstPage,
        secondPage,
        physLeftPage,
        physRightPage,
        leftBase,
        rightBase,
        leftCanvas,
        rightCanvas,
      } = await this.renderSpreadCanvases(targetFirstPage, source);
      if (this.disposed || session !== this.readerSessionId || !this.openBook3D || !this.pageTurner) {
        return;
      }

      const spineZ = openBook.getSpineTopZ();
      let frontLeaf: HTMLCanvasElement | null;
      let backLeaf: HTMLCanvasElement | null;

      if (direction === 'forward') {
        // Visual RIGHT -> LEFT turn
        frontLeaf = this.currentRightCanvas;
        backLeaf = leftCanvas;
        openBook.setRightCanvas(rightCanvas);
      } else {
        // Visual LEFT -> RIGHT turn
        frontLeaf = this.currentLeftCanvas;
        backLeaf = rightCanvas;
        openBook.setLeftCanvas(leftCanvas);
      }

      const completed = await turner.turn(direction, frontLeaf, backLeaf, 460, spineZ);
      if (this.disposed || session !== this.readerSessionId || !this.openBook3D) return;

      if (completed) {
        this.currentLeftPage = firstPage;
        this.currentRightPage = secondPage;
        this.physLeftPage = physLeftPage;
        this.physRightPage = physRightPage;
        this.baseLeftCanvas = leftBase;
        this.baseRightCanvas = rightBase;
        this.currentLeftCanvas = leftCanvas;
        this.currentRightCanvas = rightCanvas;

        const progress =
          source.pageCount <= 1 ? 0 : (firstPage - 1) / Math.max(1, source.pageCount - 1);
        this.openBook3D.setPageNumbers(physLeftPage ?? firstPage, physRightPage);
        this.openBook3D.setSpread(leftCanvas, rightCanvas, progress);
        this.loadShineThroughBacks(physLeftPage, physRightPage, firstPage, session);
        this.prefetchSpreadWords(physLeftPage, physRightPage, session);
        source.prefetchAround(firstPage);
        this.lighting.recordPageTurn(firstPage);

        this.emitInkHistoryChange();
        this.emitPageChange({
          leftPage: firstPage,
          rightPage: secondPage,
          pageCount: source.pageCount,
        });
      }
    } finally {
      if (session === this.readerSessionId) {
        this.turnInFlight = false;
      }
    }
  }

  private async beginInteractiveMarginDrag(drag: PendingMarginDrag): Promise<void> {
    const source = this.activeSource;
    const openBook = this.openBook3D;
    const turner = this.pageTurner;
    if (!source || !openBook || !turner) return;

    const session = this.readerSessionId;
    drag.initializing = true;

    const {
      firstPage,
      secondPage,
      physLeftPage,
      physRightPage,
      leftBase,
      rightBase,
      leftCanvas,
      rightCanvas,
    } = await this.renderSpreadCanvases(drag.targetFirstPage, source);
    if (
      this.disposed ||
      session !== this.readerSessionId ||
      this.pendingDrag !== drag ||
      !this.openBook3D ||
      !this.pageTurner
    ) {
      return;
    }

    drag.targetFirstPage = firstPage;
    drag.targetSecondPage = secondPage;
    drag.targetPhysLeftPage = physLeftPage;
    drag.targetPhysRightPage = physRightPage;
    drag.targetLeftBase = leftBase;
    drag.targetRightBase = rightBase;
    drag.targetLeftCanvas = leftCanvas;
    drag.targetRightCanvas = rightCanvas;
    drag.initializing = false;
    drag.started = true;

    const spineZ = openBook.getSpineTopZ();
    if (drag.direction === 'forward') {
      openBook.setRightCanvas(rightCanvas);
      turner.beginDrag('forward', this.currentRightCanvas, leftCanvas, spineZ);
    } else {
      openBook.setLeftCanvas(leftCanvas);
      turner.beginDrag('backward', this.currentLeftCanvas, rightCanvas, spineZ);
    }
  }

  private async finishInteractiveMarginDrag(drag: PendingMarginDrag): Promise<void> {
    const source = this.activeSource;
    const openBook = this.openBook3D;
    const turner = this.pageTurner;
    const session = this.readerSessionId;

    if (!openBook || !turner || !source) return;

    this.turnInFlight = true;
    try {
      const completed = await turner.endDrag();
      if (this.disposed || session !== this.readerSessionId || !this.openBook3D) return;

      if (completed) {
        this.currentLeftPage = drag.targetFirstPage;
        this.currentRightPage = drag.targetSecondPage;
        this.physLeftPage = drag.targetPhysLeftPage;
        this.physRightPage = drag.targetPhysRightPage;
        this.baseLeftCanvas = drag.targetLeftBase;
        this.baseRightCanvas = drag.targetRightBase;
        this.currentLeftCanvas = drag.targetLeftCanvas;
        this.currentRightCanvas = drag.targetRightCanvas;
        const progress =
          source.pageCount <= 1
            ? 0
            : (drag.targetFirstPage - 1) / Math.max(1, source.pageCount - 1);
        this.openBook3D.setPageNumbers(
          drag.targetPhysLeftPage ?? drag.targetFirstPage,
          drag.targetPhysRightPage,
        );
        this.openBook3D.setSpread(drag.targetLeftCanvas, drag.targetRightCanvas, progress);
        this.loadShineThroughBacks(
          drag.targetPhysLeftPage,
          drag.targetPhysRightPage,
          drag.targetFirstPage,
          session,
        );
        this.prefetchSpreadWords(drag.targetPhysLeftPage, drag.targetPhysRightPage, session);
        source.prefetchAround(drag.targetFirstPage);
        this.lighting.recordPageTurn(drag.targetFirstPage);
        this.emitInkHistoryChange();
        this.emitPageChange({
          leftPage: drag.targetFirstPage,
          rightPage: drag.targetSecondPage,
          pageCount: source.pageCount,
        });
      } else {
        if (drag.direction === 'forward') {
          this.openBook3D.setRightCanvas(drag.restoreRightCanvas);
        } else {
          this.openBook3D.setLeftCanvas(drag.restoreLeftCanvas);
        }
      }
    } finally {
      if (session === this.readerSessionId) {
        this.turnInFlight = false;
      }
    }
  }

  private prefetchSpreadWords(
    physLeftPage: number | null,
    physRightPage: number | null,
    session: number,
  ): void {
    const source = this.activeSource;
    if (!source?.getPageWords) return;
    const pages = [physLeftPage, physRightPage].filter(
      (p): p is number => typeof p === 'number' && p >= 1 && !this.pageWordsCache.has(p),
    );
    for (const p of pages) {
      void source
        .getPageWords(p)
        .then((words) => {
          if (this.disposed || session !== this.readerSessionId) return;
          this.pageWordsCache.set(p, words);
        })
        .catch(() => {});
    }
  }

  private emitTextSelection(selection: TextSelectionSnapshot | null): void {
    for (const cb of this.textSelectionListeners) {
      cb(selection);
    }
  }

  // ---------------------------------------------------------------------------
  // Event Emitters
  // ---------------------------------------------------------------------------

  private emitSelect(book: Book | null): void {
    for (const cb of this.selectListeners) cb(book);
  }

  private emitHover(book: Book | null): void {
    for (const cb of this.hoverListeners) cb(book);
  }

  private emitPageChange(info: PageChangeInfo): void {
    for (const cb of this.pageChangeListeners) cb(info);
  }

  private emitZoomChange(zoom: number): void {
    for (const cb of this.zoomChangeListeners) cb(zoom);
  }

  private emitMarksChange(bookId: string, page: number, strokes: InkStroke[]): void {
    for (const cb of this.marksChangeListeners) cb(bookId, page, strokes);
  }

  private emitInkHistoryChange(): void {
    const canUndo =
      this.mode === 'reader' &&
      (this.inkHistory.canUndo(this.currentLeftPage) ||
        (this.currentRightPage !== null && this.inkHistory.canUndo(this.currentRightPage)));
    const canRedo =
      this.mode === 'reader' &&
      (this.inkHistory.canRedo(this.currentLeftPage) ||
        (this.currentRightPage !== null && this.inkHistory.canRedo(this.currentRightPage)));
    for (const cb of this.inkHistoryListeners) {
      cb({ canUndo, canRedo });
    }
  }

  // ---------------------------------------------------------------------------
  // Scene Setup & Camera Framing
  // ---------------------------------------------------------------------------

  private setupRoom(): void {
    this.plasterTextures = createPlasterTextures();
    this.plasterTextures.map.repeat.set(3, 2.4);
    this.plasterTextures.bumpMap.repeat.set(3, 2.4);
    this.wallMat = new THREE.MeshStandardMaterial({
      map: this.plasterTextures.map,
      bumpMap: this.plasterTextures.bumpMap,
      bumpScale: 0.0055,
      color: WALL_PRESETS.plaster.wallTint,
      roughness: 0.96,
      metalness: 0.0,
    });
    this.wallGeo = new THREE.PlaneGeometry(24, 16);
    this.wallMesh = new THREE.Mesh(this.wallGeo, this.wallMat);
    this.wallMesh.position.set(0, 0, -0.65);
    this.wallMesh.receiveShadow = true;
    this.scene.add(this.wallMesh);
  }

  private computeShelfCameraZ(aspect: number): number {
    return 5.1 * Math.max(1, 1.45 / Math.max(aspect, 0.6));
  }

  private computeReaderCameraZ(aspect: number): number {
    const dims = this.openBook3D?.dimensions ?? { bookWidth: 2.1, bookHeight: 1.48 };
    const halfFovRad = THREE.MathUtils.degToRad(this.camera.fov * 0.5);
    const tanHalf = Math.tan(halfFovRad);
    const zForHeight = (dims.bookHeight * 1.24) / (2 * tanHalf);
    const zForWidth = (dims.bookWidth * 1.16) / (2 * tanHalf * Math.max(aspect, 0.6));
    return Math.max(zForHeight, zForWidth);
  }

  private clampPan(): void {
    if (this.zoom <= PAN_ZOOM_THRESHOLD || !this.openBook3D) {
      this.panX = 0;
      this.panY = 0;
      return;
    }
    const { bookWidth, bookHeight } = this.openBook3D.dimensions;
    const maxPanX = bookWidth * 0.52 * (1 - 1 / this.zoom);
    const maxPanY = bookHeight * 0.52 * (1 - 1 / this.zoom);
    this.panX = Math.max(-maxPanX, Math.min(maxPanX, this.panX));
    this.panY = Math.max(-maxPanY, Math.min(maxPanY, this.panY));
  }

  private updateRaycaster(clientX: number, clientY: number): void {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(rect.width, 1);
    const h = Math.max(rect.height, 1);
    this.ndc.x = ((clientX - rect.left) / w) * 2 - 1;
    this.ndc.y = -((clientY - rect.top) / h) * 2 + 1;
    this.raycaster.setFromCamera(this.ndc, this.camera);
  }

  // ---------------------------------------------------------------------------
  // Input Handlers
  // ---------------------------------------------------------------------------

  private onResize = (): void => {
    const w = window.innerWidth;
    const h = Math.max(window.innerHeight, 1);
    this.camera.aspect = w / h;
    if (this.mode === 'shelf') {
      this.camera.position.z = this.computeShelfCameraZ(this.camera.aspect);
    } else {
      this.camera.position.z = this.computeReaderCameraZ(this.camera.aspect) / this.zoom;
    }
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  };

  private onWindowPointerMove = (e: PointerEvent): void => {
    this.pointerX = (e.clientX / Math.max(window.innerWidth, 1) - 0.5) * 2;
    this.pointerY = (e.clientY / Math.max(window.innerHeight, 1) - 0.5) * 2;

    if (this.mode === 'reader') {
      this.handleReaderPointerMove(e);
    }
  };

  private onCanvasPointerMove = (e: PointerEvent): void => {
    if (this.mode === 'shelf') {
      this.updateRaycaster(e.clientX, e.clientY);
      const { changed, book } = this.shelf.updateHover(this.raycaster);
      this.canvas.style.cursor = book ? 'pointer' : 'default';
      if (changed) {
        this.emitHover(book);
      }
      return;
    }

    // Update ReadingLoupe if enabled and not mid-turn
    if (this.loupe.isEnabled() && !this.turnInFlight && !this.pendingDrag?.started) {
      const hit = this.getPageHitWithNumber(e.clientX, e.clientY);
      const sourceCanvas =
        hit?.side === 'left' ? this.currentLeftCanvas : hit?.side === 'right' ? this.currentRightCanvas : null;
      if (hit && sourceCanvas) {
        this.loupe.update(e.clientX, e.clientY, sourceCanvas, hit.u, hit.v);
      } else {
        this.loupe.hide();
      }
    }

    if (!this.isPanning && !this.pendingDrag && !this.activeInkDraw && !this.pendingTextSelect) {
      if (this.inkTool !== 'none') {
        const overPage = this.getPageHitWithNumber(e.clientX, e.clientY) !== null;
        this.canvas.style.cursor = overPage ? 'crosshair' : 'default';
      } else if (this.zoom > PAN_ZOOM_THRESHOLD) {
        this.canvas.style.cursor = 'grab';
      } else {
        const hit = this.getPageHitWithNumber(e.clientX, e.clientY);
        const words = hit ? this.pageWordsCache.get(hit.pageNum) : undefined;
        const overWord =
          hit && words && words.length > 0 && findWordAt(words, hit.u, hit.v, 0.025) >= 0;
        if (overWord) {
          this.canvas.style.cursor = 'text';
        } else {
          const marginSide = this.hitTestReaderMargin(e.clientX, e.clientY);
          this.canvas.style.cursor = marginSide ? 'pointer' : 'default';
        }
      }
    }
  };

  private onCanvasPointerLeave = (): void => {
    this.loupe.hide();
    if (this.mode === 'shelf') {
      this.canvas.style.cursor = 'default';
      if (this.shelf.clearHover()) {
        this.emitHover(null);
      }
    } else if (!this.isPanning && !this.pendingDrag && !this.activeInkDraw) {
      this.canvas.style.cursor = 'default';
    }
  };

  private onCanvasPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    this.pointerDownX = e.clientX;
    this.pointerDownY = e.clientY;

    if (this.mode !== 'reader') return;

    // Ink / Eraser tools take priority over drag-to-turn and panning when over a page
    if (this.inkTool !== 'none' && !this.turnInFlight) {
      const hit = this.getPageHitWithNumber(e.clientX, e.clientY);
      if (hit) {
        if (this.inkTool === 'eraser') {
          this.isErasing = true;
          this.tryEraseAt(hit.side, hit.pageNum, hit.u, hit.v);
        } else {
          const prevStrokes = cloneStrokes(this.marksByPage.get(hit.pageNum) ?? []);
          const stroke = createInkStroke(this.inkTool, [hit.u, hit.v]);
          const nextStrokes = [...prevStrokes, stroke];
          this.activeInkDraw = {
            side: hit.side,
            pageNum: hit.pageNum,
            previousStrokes: prevStrokes,
            stroke,
          };
          this.marksByPage.set(hit.pageNum, nextStrokes);
          this.updateSideCanvasWithStrokes(hit.side, hit.pageNum, nextStrokes);
        }
        return;
      }
    }

    if (this.zoom > PAN_ZOOM_THRESHOLD) {
      this.clearTextSelection();
      this.isPanning = true;
      this.panLastX = e.clientX;
      this.panLastY = e.clientY;
      this.canvas.style.cursor = 'grabbing';
      return;
    }

    if (this.turnInFlight || !this.activeSource) return;

    // Clear any existing selection when starting a new canvas interaction
    if (this.activeTextSelection) {
      this.clearTextSelection();
    }

    // Direct 3D page text selection (no ink tool active, not zoomed-panning)
    const pageHit = this.getPageHitWithNumber(e.clientX, e.clientY);
    if (pageHit) {
      const words = this.pageWordsCache.get(pageHit.pageNum);
      if (words && words.length > 0) {
        const startIdx = findWordAt(words, pageHit.u, pageHit.v, 0.045);
        const marginSide = this.hitTestReaderMargin(e.clientX, e.clientY);
        if (startIdx >= 0 || !marginSide) {
          this.pendingTextSelect = {
            side: pageHit.side,
            pageNum: pageHit.pageNum,
            words,
            startIdx,
            endIdx: startIdx,
            startX: e.clientX,
            startY: e.clientY,
            dragged: false,
          };
          return;
        }
      }
    }

    const marginSide = this.hitTestReaderMargin(e.clientX, e.clientY);
    if (!marginSide) return;

    const visualDirection: TurnDirection = marginSide === 'right' ? 'forward' : 'backward';
    const isAdvancing = this.isBookRtl ? marginSide === 'left' : marginSide === 'right';
    const targetFirstPage = isAdvancing
      ? nextSpreadPage(this.currentLeftPage, this.activeSource.pageCount)
      : prevSpreadPage(this.currentLeftPage, this.activeSource.pageCount);
    if (targetFirstPage === this.currentLeftPage) return;

    this.pendingDrag = {
      direction: visualDirection,
      startX: e.clientX,
      startY: e.clientY,
      started: false,
      initializing: false,
      targetFirstPage,
      targetSecondPage: null,
      targetPhysLeftPage: null,
      targetPhysRightPage: null,
      targetLeftBase: null,
      targetRightBase: null,
      targetLeftCanvas: null,
      targetRightCanvas: null,
      restoreLeftCanvas: this.currentLeftCanvas,
      restoreRightCanvas: this.currentRightCanvas,
    };
  };

  private handleReaderPointerMove(e: PointerEvent): void {
    // Active freehand ink drawing
    if (this.activeInkDraw) {
      const hit = this.getPageHitWithNumber(e.clientX, e.clientY);
      if (hit && hit.side === this.activeInkDraw.side && hit.pageNum === this.activeInkDraw.pageNum) {
        const pts = this.activeInkDraw.stroke.points;
        const last = pts[pts.length - 1];
        const dx = hit.u - last[0];
        const dy = hit.v - last[1];
        if (dx * dx + dy * dy >= 0.000006) {
          pts.push([hit.u, hit.v]);
          const strokes = this.marksByPage.get(hit.pageNum) ?? [];
          this.updateSideCanvasWithStrokes(hit.side, hit.pageNum, strokes);
        }
      }
      return;
    }

    // Active continuous erasing
    if (this.isErasing) {
      const hit = this.getPageHitWithNumber(e.clientX, e.clientY);
      if (hit) {
        this.tryEraseAt(hit.side, hit.pageNum, hit.u, hit.v);
      }
      return;
    }

    if (this.isPanning) {
      const dx = e.clientX - this.panLastX;
      const dy = e.clientY - this.panLastY;
      this.panLastX = e.clientX;
      this.panLastY = e.clientY;

      const rect = this.canvas.getBoundingClientRect();
      const halfFovRad = THREE.MathUtils.degToRad(this.camera.fov * 0.5);
      const visibleH = 2 * this.camera.position.z * Math.tan(halfFovRad);
      const visibleW = visibleH * this.camera.aspect;

      this.panX -= (dx / Math.max(rect.width, 1)) * visibleW;
      this.panY += (dy / Math.max(rect.height, 1)) * visibleH;
      this.clampPan();
      return;
    }

    // Active drag-to-select words on the 3D page
    const sel = this.pendingTextSelect;
    if (sel) {
      const dist = Math.hypot(e.clientX - sel.startX, e.clientY - sel.startY);
      if (!sel.dragged && dist < 5) return;

      const hit = this.getPageHitWithNumber(e.clientX, e.clientY);
      if (hit && hit.side === sel.side && hit.pageNum === sel.pageNum) {
        const idx = findWordAt(sel.words, hit.u, hit.v, 0.25);
        if (idx >= 0) {
          if (sel.startIdx < 0) sel.startIdx = idx;
          sel.endIdx = idx;
          sel.dragged = true;
          const selectedWords = selectWordRange(sel.words, sel.startIdx, sel.endIdx);
          const rects = mergeLineRects(selectedWords);
          this.openBook3D?.setSelectionOverlay(sel.side, rects);
          this.canvas.style.cursor = 'text';
        }
      }
      return;
    }

    const drag = this.pendingDrag;
    if (!drag) return;

    const dx = e.clientX - drag.startX;
    const deltaAlongTurn = drag.direction === 'forward' ? -dx : dx;

    if (!drag.started && !drag.initializing && deltaAlongTurn > 10) {
      void this.beginInteractiveMarginDrag(drag);
      return;
    }

    if (drag.started && this.pageTurner) {
      const dragSpan = Math.max(180, window.innerWidth * 0.42);
      const progress = Math.max(0.01, Math.min(0.99, deltaAlongTurn / dragSpan));
      this.pageTurner.updateDrag(progress);
      this.canvas.style.cursor = 'grabbing';
    }
  }

  private onWindowPointerUp = (e: PointerEvent): void => {
    if (e.button !== 0) return;

    if (this.mode === 'shelf') {
      if (e.target !== this.canvas) return;
      const dx = e.clientX - this.pointerDownX;
      const dy = e.clientY - this.pointerDownY;
      if (dx * dx + dy * dy > 36) return;

      this.updateRaycaster(e.clientX, e.clientY);
      const hit = this.shelf.pickBook(this.raycaster);
      this.selectBook(hit ? hit.id : null);
      return;
    }

    if (this.activeInkDraw) {
      const finished = this.activeInkDraw;
      this.activeInkDraw = null;
      this.inkHistory.push(finished.pageNum, finished.previousStrokes);
      this.lastEditedPage = finished.pageNum;
      const finalStrokes = cloneStrokes(this.marksByPage.get(finished.pageNum) ?? []);
      if (this.activeBookId) {
        this.emitMarksChange(this.activeBookId, finished.pageNum, finalStrokes);
      }
      this.emitInkHistoryChange();
      return;
    }

    if (this.isErasing) {
      this.isErasing = false;
      return;
    }

    if (this.isPanning) {
      this.isPanning = false;
      this.canvas.style.cursor = this.zoom > PAN_ZOOM_THRESHOLD ? 'grab' : 'default';
      return;
    }

    if (this.pendingTextSelect) {
      const sel = this.pendingTextSelect;
      this.pendingTextSelect = null;
      this.canvas.style.cursor = 'default';

      if (sel.dragged && sel.startIdx >= 0 && sel.endIdx >= 0 && this.openBook3D) {
        const selectedWords = selectWordRange(sel.words, sel.startIdx, sel.endIdx);
        const text = joinSelectedWords(selectedWords);
        const rects = mergeLineRects(selectedWords);
        if (text && rects.length > 0) {
          const rect = this.canvas.getBoundingClientRect();
          const box = this.openBook3D.projectSelectionBounds(
            sel.side,
            rects,
            this.camera,
            Math.max(rect.width, 1),
            Math.max(rect.height, 1),
          );
          if (box) {
            this.activeTextSelection = {
              side: sel.side,
              pageNum: sel.pageNum,
              text,
              rects,
            };
            this.openBook3D.setSelectionOverlay(sel.side, rects);
            this.emitTextSelection({
              side: sel.side,
              pageNum: sel.pageNum,
              text,
              rects,
              box: {
                left: box.left + rect.left,
                right: box.right + rect.left,
                top: box.top + rect.top,
                bottom: box.bottom + rect.top,
              },
            });
            return;
          }
        }
      }

      // Click without dragging: clear overlay; if in outer margin, allow tap-to-turn
      this.openBook3D?.setSelectionOverlay(null, []);
      const dx = e.clientX - sel.startX;
      const dy = e.clientY - sel.startY;
      if (dx * dx + dy * dy <= 64) {
        const marginSide = this.hitTestReaderMargin(e.clientX, e.clientY);
        if (marginSide) {
          const isAdvancing = this.isBookRtl ? marginSide === 'left' : marginSide === 'right';
          if (isAdvancing) {
            void this.nextSpread();
          } else {
            void this.prevSpread();
          }
        }
      }
      return;
    }

    const drag = this.pendingDrag;
    if (!drag) return;
    this.pendingDrag = null;
    this.canvas.style.cursor = 'default';

    if (drag.started) {
      void this.finishInteractiveMarginDrag(drag);
      return;
    }

    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (dx * dx + dy * dy <= 64 && !drag.initializing) {
      const isAdvancing = this.isBookRtl
        ? drag.direction === 'backward'
        : drag.direction === 'forward';
      if (isAdvancing) {
        void this.nextSpread();
      } else {
        void this.prevSpread();
      }
    }
  };

  private hitTestReaderMargin(clientX: number, clientY: number): 'left' | 'right' | null {
    if (!this.openBook3D || !this.activeSource) return null;
    this.updateRaycaster(clientX, clientY);
    const hit = this.openBook3D.getPageHit(this.raycaster);
    if (!hit) return null;

    const canNext =
      nextSpreadPage(this.currentLeftPage, this.activeSource.pageCount) !== this.currentLeftPage;
    const canPrev =
      prevSpreadPage(this.currentLeftPage, this.activeSource.pageCount) !== this.currentLeftPage;

    if (hit.side === 'right' && hit.u >= 0.72) {
      const allowed = this.isBookRtl ? canPrev : canNext;
      return allowed ? 'right' : null;
    }
    if (hit.side === 'left' && hit.u <= 0.28) {
      const allowed = this.isBookRtl ? canNext : canPrev;
      return allowed ? 'left' : null;
    }
    return null;
  }

  private onCanvasWheel = (e: WheelEvent): void => {
    if (this.mode === 'reader') {
      e.preventDefault();
      const delta = -e.deltaY * 0.0012;
      this.setZoom(this.zoom + delta);
      return;
    }

    if (!this.shelf.canScroll) return;
    e.preventDefault();
    this.shelf.scrollBy(e.deltaY);
  };

  // ---------------------------------------------------------------------------
  // Render Loop & Disposal
  // ---------------------------------------------------------------------------

  private loop = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const dt = Math.max(0.001, Math.min(0.05, (now - this.lastTime) / 1000));
    const elapsed = (now - this.startTime) / 1000;
    this.lastTime = now;

    this.lighting.update(dt, elapsed);
    const wallAlpha = 1 - Math.exp(-5.0 * dt);
    this.wallMat.color.lerp(this.targetWallColor, wallAlpha);

    if (this.mode === 'shelf') {
      const parallaxScale = this.shelf.selectedBook ? 0.45 : 1.0;
      const targetX = this.pointerX * 0.14 * parallaxScale;
      const targetY = 0.28 - this.pointerY * 0.08 * parallaxScale;
      const targetZ = this.computeShelfCameraZ(this.camera.aspect);
      const camAlpha = 1 - Math.exp(-5.0 * dt);

      this.camera.position.x += (targetX - this.camera.position.x) * camAlpha;
      this.camera.position.y += (targetY - this.camera.position.y) * camAlpha;
      this.camera.position.z += (targetZ - this.camera.position.z) * camAlpha;

      this.cameraLookAt.x += (0 - this.cameraLookAt.x) * camAlpha;
      this.cameraLookAt.y += (-0.04 - this.cameraLookAt.y) * camAlpha;
      this.cameraLookAt.z += (0 - this.cameraLookAt.z) * camAlpha;
      this.camera.lookAt(this.cameraLookAt);

      this.shelf.update(dt);
    } else {
      const zoomAlpha = 1 - Math.exp(-10.5 * dt);
      this.smoothZoom += (this.zoom - this.smoothZoom) * zoomAlpha;
      this.smoothPanX += (this.panX - this.smoothPanX) * zoomAlpha;
      this.smoothPanY += (this.panY - this.smoothPanY) * zoomAlpha;

      const baseZ = this.computeReaderCameraZ(this.camera.aspect);
      const targetZ = baseZ / Math.max(MIN_ZOOM, this.smoothZoom);
      const parallaxFactor = this.zoom <= PAN_ZOOM_THRESHOLD && this.inkTool === 'none' ? 1 : 0;
      const targetX = this.smoothPanX + this.pointerX * 0.025 * parallaxFactor;
      const targetY = this.smoothPanY - this.pointerY * 0.015 * parallaxFactor;
      const camAlpha = 1 - Math.exp(-8.5 * dt);

      this.camera.position.x += (targetX - this.camera.position.x) * camAlpha;
      this.camera.position.y += (targetY - this.camera.position.y) * camAlpha;
      this.camera.position.z += (targetZ - this.camera.position.z) * camAlpha;

      this.cameraLookAt.x += (this.smoothPanX - this.cameraLookAt.x) * camAlpha;
      this.cameraLookAt.y += (this.smoothPanY - this.cameraLookAt.y) * camAlpha;
      this.cameraLookAt.z += (0 - this.cameraLookAt.z) * camAlpha;
      this.camera.lookAt(this.cameraLookAt);

      const paperLight = this.lighting.getPaperLightUniforms();
      this.openBook3D?.update(dt);
      this.openBook3D?.updateLighting(paperLight);
      this.pageTurner?.updateLighting(paperLight);
      this.pageTurner?.update(dt);
    }

    this.renderer.render(this.scene, this.camera);
  };

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.rafId);

    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('pointermove', this.onWindowPointerMove);
    window.removeEventListener('pointerup', this.onWindowPointerUp);
    this.canvas.removeEventListener('pointermove', this.onCanvasPointerMove);
    this.canvas.removeEventListener('pointerleave', this.onCanvasPointerLeave);
    this.canvas.removeEventListener('pointerdown', this.onCanvasPointerDown);
    this.canvas.removeEventListener('wheel', this.onCanvasWheel);

    this.selectListeners.clear();
    this.hoverListeners.clear();
    this.pageChangeListeners.clear();
    this.zoomChangeListeners.clear();
    this.marksChangeListeners.clear();
    this.inkHistoryListeners.clear();
    this.textSelectionListeners.clear();

    this.teardownReader(true);
    this.loupe.dispose();
    this.lighting.dispose();
    this.shelf.dispose();
    this.wallGeo.dispose();
    this.wallMat.dispose();
    this.plasterTextures.map.dispose();
    this.plasterTextures.bumpMap.dispose();
    this.renderer.dispose();
  }
}
