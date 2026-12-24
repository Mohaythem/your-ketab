import * as THREE from 'three';
import type { Book } from '../bridge';
import {
  nextSpreadPage,
  normalizeSpread,
  prevSpreadPage,
  type PageSource,
} from '../reader/pdf-engine';
import { LightingManager, type CandleState } from './lighting';
import { OpenBook3D } from './openbook';
import { DEFAULT_ATMOSPHERE, type AtmosphereSettings } from './paper-presets';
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
type PageChangeCallback = (info: PageChangeInfo) => void;
type ZoomChangeCallback = (zoom: number) => void;

const MIN_ZOOM = 1.0;
const MAX_ZOOM = 2.5;
const PAN_ZOOM_THRESHOLD = 1.05;

interface PendingMarginDrag {
  direction: TurnDirection;
  startX: number;
  startY: number;
  started: boolean;
  initializing: boolean;
  targetLeft: number;
  targetRight: number | null;
  targetLeftCanvas: HTMLCanvasElement | null;
  targetRightCanvas: HTMLCanvasElement | null;
  restoreLeftCanvas: HTMLCanvasElement | null;
  restoreRightCanvas: HTMLCanvasElement | null;
}

/**
 * Core 3D stage for Your Ketab.
 * Wave 1: Warm reading-room 3D bookshelf, soft shadows, raycasting.
 * Wave 2: 3D Open Book reader with curved pages, animated/drag page turns, zoom & pan.
 * Wave 3: GLSL paper/aging/shine-through/dark-pages shader, 6 lighting modes, candle timer.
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

  private readonly selectListeners = new Set<BookCallback>();
  private readonly hoverListeners = new Set<BookCallback>();
  private readonly pageChangeListeners = new Set<PageChangeCallback>();
  private readonly zoomChangeListeners = new Set<ZoomChangeCallback>();

  private wallMesh!: THREE.Mesh;
  private wallGeo!: THREE.PlaneGeometry;
  private wallMat!: THREE.MeshStandardMaterial;
  private plasterTextures!: { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture };

  // Mode, Atmosphere & Reader state
  private mode: StageMode = 'shelf';
  private atmosphere: AtmosphereSettings = { ...DEFAULT_ATMOSPHERE };
  private readerSessionId = 0;
  private activeSource: PageSource | null = null;
  private openBook3D: OpenBook3D | null = null;
  private pageTurner: PageTurner | null = null;
  private currentLeftPage = 1;
  private currentLeftCanvas: HTMLCanvasElement | null = null;
  private currentRightCanvas: HTMLCanvasElement | null = null;
  private turnInFlight = false;

  // Reader zoom & pan state
  private zoom = 1.0;
  private panX = 0;
  private panY = 0;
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
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;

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

  /**
   * Applies paper stock, aging, shine-through, darkPages, and lighting mode immediately.
   */
  applyAtmosphere(settings: AtmosphereSettings): void {
    if (this.disposed) return;
    this.atmosphere = { ...settings };
    this.lighting.setMode(settings.lightMode);
    this.openBook3D?.applyAtmosphere(this.atmosphere);
    this.pageTurner?.applyAtmosphere(this.atmosphere);
  }

  /**
   * Starts a Candle Reading Timer sitting for `minutes` minutes.
   */
  startCandleTimer(minutes: number): void {
    if (this.disposed) return;
    this.lighting.startCandleTimer(minutes, this.mode === 'reader' ? this.currentLeftPage : 0);
  }

  /**
   * Stops/extinguishes the active Candle Reading Timer.
   */
  stopCandleTimer(): void {
    if (this.disposed) return;
    this.lighting.stopCandleTimer();
  }

  /**
   * Subscribes to live Candle Reading Timer updates (tick, page read, finish).
   */
  onCandleTick(cb: (state: CandleState) => void): void {
    this.lighting.onCandleTick(cb);
  }

  // ---------------------------------------------------------------------------
  // Wave 2 Reader API
  // ---------------------------------------------------------------------------

  async openBook(book: Book, source: PageSource): Promise<void> {
    if (this.disposed) return;

    this.teardownReader(false);
    const session = ++this.readerSessionId;

    this.mode = 'reader';
    this.activeSource = source;
    this.turnInFlight = false;
    this.pendingDrag = null;
    this.isPanning = false;

    const maxAniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy() || 4);
    this.openBook3D = new OpenBook3D(book, source.aspect, maxAniso);
    this.openBook3D.applyAtmosphere(this.atmosphere);
    this.openBook3D.updateLighting(this.lighting.getPaperLightUniforms());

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
    this.panX = 0;
    this.panY = 0;
    this.emitZoomChange(this.zoom);

    const targetZ = this.computeReaderCameraZ(this.camera.aspect);
    this.camera.position.set(0, 0.14, targetZ + 0.55);
    this.cameraLookAt.set(0, 0, 0);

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
    this.camera.position.z = shelfZ + 0.45;
  }

  async goToPage(page: number): Promise<void> {
    if (this.disposed || this.mode !== 'reader' || !this.activeSource) return;
    this.pageTurner?.cancel();
    this.pendingDrag = null;
    this.turnInFlight = false;
    await this.renderAndDisplaySpread(page, this.readerSessionId);
  }

  async nextSpread(): Promise<void> {
    if (this.disposed || this.mode !== 'reader' || !this.activeSource || !this.openBook3D || !this.pageTurner) {
      return;
    }
    if (this.turnInFlight || this.pendingDrag?.started) return;

    const targetLeft = nextSpreadPage(this.currentLeftPage, this.activeSource.pageCount);
    if (targetLeft === this.currentLeftPage) return;

    await this.animateTurnTo('forward', targetLeft);
  }

  async prevSpread(): Promise<void> {
    if (this.disposed || this.mode !== 'reader' || !this.activeSource || !this.openBook3D || !this.pageTurner) {
      return;
    }
    if (this.turnInFlight || this.pendingDrag?.started) return;

    const targetLeft = prevSpreadPage(this.currentLeftPage, this.activeSource.pageCount);
    if (targetLeft === this.currentLeftPage) return;

    await this.animateTurnTo('backward', targetLeft);
  }

  setZoom(level: number): void {
    if (this.disposed) return;
    const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number(level) || 1.0));
    const rounded = Math.round(clamped * 100) / 100;
    if (Math.abs(rounded - this.zoom) < 0.001) return;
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
  // Internal Reader helpers
  // ---------------------------------------------------------------------------

  private teardownReader(disposeSource: boolean): void {
    this.pendingDrag = null;
    this.isPanning = false;
    this.turnInFlight = false;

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
    this.currentLeftCanvas = null;
    this.currentRightCanvas = null;
  }

  private async renderSpreadCanvases(
    pageNum: number,
    source: PageSource,
  ): Promise<{
    left: number;
    right: number | null;
    leftCanvas: HTMLCanvasElement;
    rightCanvas: HTMLCanvasElement | null;
  }> {
    const { left, right } = normalizeSpread(pageNum, source.pageCount);
    const [leftCanvas, rightCanvas] = await Promise.all([
      source.renderPage(left),
      right !== null ? source.renderPage(right) : Promise.resolve(null),
    ]);
    return { left, right, leftCanvas, rightCanvas };
  }

  /**
   * Loads the reverse-side pages (left-1 and right+1) in the background to power
   * authentic mirrored shine-through in PaperShaderMaterial.
   */
  private loadShineThroughBacks(
    leftPage: number,
    rightPage: number | null,
    session: number,
  ): void {
    const source = this.activeSource;
    if (!source) return;

    const leftBackNum = leftPage > 1 ? leftPage - 1 : null;
    const rightBackNum =
      rightPage !== null && rightPage + 1 <= source.pageCount ? rightPage + 1 : null;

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
        this.currentLeftPage !== leftPage ||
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

    const { left, right, leftCanvas, rightCanvas } = await this.renderSpreadCanvases(page, source);
    if (this.disposed || session !== this.readerSessionId || !this.openBook3D) return;

    this.currentLeftPage = left;
    this.currentLeftCanvas = leftCanvas;
    this.currentRightCanvas = rightCanvas;

    const progress = source.pageCount <= 1 ? 0 : (left - 1) / Math.max(1, source.pageCount - 1);
    this.openBook3D.setPageNumbers(left, right);
    this.openBook3D.setSpread(leftCanvas, rightCanvas, progress);
    this.loadShineThroughBacks(left, right, session);
    source.prefetchAround(left);
    this.lighting.recordPageTurn(left);

    this.emitPageChange({
      leftPage: left,
      rightPage: right,
      pageCount: source.pageCount,
    });
  }

  private async animateTurnTo(direction: TurnDirection, targetLeftPage: number): Promise<void> {
    const source = this.activeSource;
    const openBook = this.openBook3D;
    const turner = this.pageTurner;
    if (!source || !openBook || !turner) return;

    const session = this.readerSessionId;
    this.turnInFlight = true;

    try {
      const { left, right, leftCanvas, rightCanvas } = await this.renderSpreadCanvases(
        targetLeftPage,
        source,
      );
      if (this.disposed || session !== this.readerSessionId || !this.openBook3D || !this.pageTurner) {
        return;
      }

      const spineZ = openBook.getSpineTopZ();
      let frontLeaf: HTMLCanvasElement | null;
      let backLeaf: HTMLCanvasElement | null;

      if (direction === 'forward') {
        frontLeaf = this.currentRightCanvas;
        backLeaf = leftCanvas;
        openBook.setRightCanvas(rightCanvas);
      } else {
        frontLeaf = this.currentLeftCanvas;
        backLeaf = rightCanvas;
        openBook.setLeftCanvas(leftCanvas);
      }

      const completed = await turner.turn(direction, frontLeaf, backLeaf, 460, spineZ);
      if (this.disposed || session !== this.readerSessionId || !this.openBook3D) return;

      if (completed) {
        this.currentLeftPage = left;
        this.currentLeftCanvas = leftCanvas;
        this.currentRightCanvas = rightCanvas;

        const progress = source.pageCount <= 1 ? 0 : (left - 1) / Math.max(1, source.pageCount - 1);
        this.openBook3D.setPageNumbers(left, right);
        this.openBook3D.setSpread(leftCanvas, rightCanvas, progress);
        this.loadShineThroughBacks(left, right, session);
        source.prefetchAround(left);
        this.lighting.recordPageTurn(left);

        this.emitPageChange({
          leftPage: left,
          rightPage: right,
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

    const { left, right, leftCanvas, rightCanvas } = await this.renderSpreadCanvases(
      drag.targetLeft,
      source,
    );
    if (
      this.disposed ||
      session !== this.readerSessionId ||
      this.pendingDrag !== drag ||
      !this.openBook3D ||
      !this.pageTurner
    ) {
      return;
    }

    drag.targetLeft = left;
    drag.targetRight = right;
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

      if (completed && drag.targetLeftCanvas) {
        this.currentLeftPage = drag.targetLeft;
        this.currentLeftCanvas = drag.targetLeftCanvas;
        this.currentRightCanvas = drag.targetRightCanvas;
        const progress =
          source.pageCount <= 1 ? 0 : (drag.targetLeft - 1) / Math.max(1, source.pageCount - 1);
        this.openBook3D.setPageNumbers(drag.targetLeft, drag.targetRight);
        this.openBook3D.setSpread(drag.targetLeftCanvas, drag.targetRightCanvas, progress);
        this.loadShineThroughBacks(drag.targetLeft, drag.targetRight, session);
        source.prefetchAround(drag.targetLeft);
        this.lighting.recordPageTurn(drag.targetLeft);
        this.emitPageChange({
          leftPage: drag.targetLeft,
          rightPage: drag.targetRight,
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

  // ---------------------------------------------------------------------------
  // Scene Setup & Camera Framing
  // ---------------------------------------------------------------------------

  private setupRoom(): void {
    this.plasterTextures = createPlasterTextures();
    this.wallMat = new THREE.MeshStandardMaterial({
      map: this.plasterTextures.map,
      bumpMap: this.plasterTextures.bumpMap,
      bumpScale: 0.004,
      color: '#efeae0',
      roughness: 0.95,
      metalness: 0.0,
    });
    this.wallGeo = new THREE.PlaneGeometry(18, 14);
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
    const maxPanX = (bookWidth * 0.52) * (1 - 1 / this.zoom);
    const maxPanY = (bookHeight * 0.52) * (1 - 1 / this.zoom);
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

    if (!this.isPanning && !this.pendingDrag) {
      if (this.zoom > PAN_ZOOM_THRESHOLD) {
        this.canvas.style.cursor = 'grab';
      } else {
        const marginSide = this.hitTestReaderMargin(e.clientX, e.clientY);
        this.canvas.style.cursor = marginSide ? 'pointer' : 'default';
      }
    }
  };

  private onCanvasPointerLeave = (): void => {
    if (this.mode === 'shelf') {
      this.canvas.style.cursor = 'default';
      if (this.shelf.clearHover()) {
        this.emitHover(null);
      }
    } else if (!this.isPanning && !this.pendingDrag) {
      this.canvas.style.cursor = 'default';
    }
  };

  private onCanvasPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    this.pointerDownX = e.clientX;
    this.pointerDownY = e.clientY;

    if (this.mode !== 'reader') return;

    if (this.zoom > PAN_ZOOM_THRESHOLD) {
      this.isPanning = true;
      this.panLastX = e.clientX;
      this.panLastY = e.clientY;
      this.canvas.style.cursor = 'grabbing';
      return;
    }

    if (this.turnInFlight || !this.activeSource) return;
    const marginSide = this.hitTestReaderMargin(e.clientX, e.clientY);
    if (!marginSide) return;

    const direction: TurnDirection = marginSide === 'right' ? 'forward' : 'backward';
    const targetLeft =
      direction === 'forward'
        ? nextSpreadPage(this.currentLeftPage, this.activeSource.pageCount)
        : prevSpreadPage(this.currentLeftPage, this.activeSource.pageCount);
    if (targetLeft === this.currentLeftPage) return;

    this.pendingDrag = {
      direction,
      startX: e.clientX,
      startY: e.clientY,
      started: false,
      initializing: false,
      targetLeft,
      targetRight: null,
      targetLeftCanvas: null,
      targetRightCanvas: null,
      restoreLeftCanvas: this.currentLeftCanvas,
      restoreRightCanvas: this.currentRightCanvas,
    };
  };

  private handleReaderPointerMove(e: PointerEvent): void {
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

    if (this.isPanning) {
      this.isPanning = false;
      this.canvas.style.cursor = this.zoom > PAN_ZOOM_THRESHOLD ? 'grab' : 'default';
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
      if (drag.direction === 'forward') {
        void this.nextSpread();
      } else {
        void this.prevSpread();
      }
    }
  };

  private hitTestReaderMargin(clientX: number, clientY: number): 'left' | 'right' | null {
    if (!this.openBook3D || !this.activeSource) return null;
    this.updateRaycaster(clientX, clientY);
    const hits = this.raycaster.intersectObjects(
      [this.openBook3D.leftPageMesh, this.openBook3D.rightPageMesh],
      false,
    );
    if (hits.length === 0) return null;
    const hit = hits[0];
    const side = hit.object.userData.pageSide as 'left' | 'right' | undefined;
    const uv = hit.uv;
    if (!side || !uv) return null;

    if (side === 'right' && uv.x >= 0.72) {
      const canNext = nextSpreadPage(this.currentLeftPage, this.activeSource.pageCount) !== this.currentLeftPage;
      return canNext ? 'right' : null;
    }
    if (side === 'left' && uv.x <= 0.28) {
      const canPrev = prevSpreadPage(this.currentLeftPage, this.activeSource.pageCount) !== this.currentLeftPage;
      return canPrev ? 'left' : null;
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
      const baseZ = this.computeReaderCameraZ(this.camera.aspect);
      const targetZ = baseZ / this.zoom;
      const parallaxFactor = this.zoom <= PAN_ZOOM_THRESHOLD ? 1 : 0;
      const targetX = this.panX + this.pointerX * 0.025 * parallaxFactor;
      const targetY = this.panY - this.pointerY * 0.015 * parallaxFactor;
      const camAlpha = 1 - Math.exp(-8.5 * dt);

      this.camera.position.x += (targetX - this.camera.position.x) * camAlpha;
      this.camera.position.y += (targetY - this.camera.position.y) * camAlpha;
      this.camera.position.z += (targetZ - this.camera.position.z) * camAlpha;

      this.cameraLookAt.x += (this.panX - this.cameraLookAt.x) * camAlpha;
      this.cameraLookAt.y += (this.panY - this.cameraLookAt.y) * camAlpha;
      this.cameraLookAt.z += (0 - this.cameraLookAt.z) * camAlpha;
      this.camera.lookAt(this.cameraLookAt);

      const paperLight = this.lighting.getPaperLightUniforms();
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

    this.teardownReader(true);
    this.lighting.dispose();
    this.shelf.dispose();
    this.wallGeo.dispose();
    this.wallMat.dispose();
    this.plasterTextures.map.dispose();
    this.plasterTextures.bumpMap.dispose();
    this.renderer.dispose();
  }
}
