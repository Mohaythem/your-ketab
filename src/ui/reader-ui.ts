import type { Book, Bookmark, InkStroke, InkTool, SearchHit } from '../bridge';
import type { OutlineItem } from '../reader/pdf-engine';
import type { TextSelectionSnapshot } from '../reader/text-select';
import {
  MARKER_COLORS,
  PEN_COLORS,
  PENCIL_COLORS,
  getToolConfig,
  onToolConfigChange,
  resetToolConfig,
  setToolConfig,
  type ConfigurableInkTool,
  type InkColorPreset,
} from '../reader/ink';
import type { TypesetStyleId } from '../typeset/styles';
import { ICON, nameIt } from './icons';
import { drawTool, type ToolKind } from './ui-pictures';
import {
  $,
  closeAllPopovers,
  closeOtherPopovers,
  closeSlidePanel,
  esc,
  fill,
  getPanelMode,
  openSlidePanel,
  placePop,
  registerPopover,
  searchField,
  slider,
  typing,
} from './ui-common';

export interface ReaderUIHandlers {
  onClose: () => void;
  onPrevSpread: () => void;
  onNextSpread: () => void;
  onGoToPage: (page: number) => void;
  onZoomChange: (zoom: number) => void;
  onInkToolChange: (tool: InkTool) => void;
  onUndoInk: () => void;
  onRedoInk: () => void;
  onLoupeToggle: (enabled: boolean) => void;
  onSearch: (query: string) => Promise<SearchHit[]>;
  onGetOutline?: () => Promise<OutlineItem[]>;
  onRenderThumbnail?: (pageNum: number, maxWidth?: number) => Promise<HTMLCanvasElement | null>;
  onOpenAllBooks?: () => void;
  onToggleBookmark: (page: number) => Promise<void>;
  onDeleteBookmark: (id: string) => Promise<void>;
  onExportPdf: () => Promise<void>;
  onTypesetStyleChange: (style: TypesetStyleId) => void;
  onCopySelection?: (text: string) => void;
  onHighlightSelection?: (tool: 'yellow' | 'pink') => void;
  onClearSelection?: () => void;
}

type BookTab = 'contents' | 'pages' | 'notes';

const MIN_ZOOM = 1.0;
const MAX_ZOOM = 2.5;
const ZOOM_STEP = 0.25;
const HOLD_MS = 420;

const TOOL_KIND_MAP: Record<ConfigurableInkTool, { kind: ToolKind; label: string }> = {
  pen: { kind: 'pen', label: 'Pen' },
  pencil: { kind: 'pencil', label: 'Pencil' },
  yellow: { kind: 'marker', label: 'Highlighter' },
  pink: { kind: 'marker', label: 'Highlighter' },
  eraser: { kind: 'eraser', label: 'Eraser' },
};

const TOOL_WIDTH_RANGE: Record<ConfigurableInkTool, [number, number, number]> = {
  pen: [0.001, 0.014, 0.0005],
  pencil: [0.0015, 0.018, 0.0005],
  yellow: [0.01, 0.06, 0.002],
  pink: [0.01, 0.06, 0.002],
  eraser: [0.008, 0.08, 0.002],
};

const TYPESET_STYLES: ReadonlyArray<{ id: TypesetStyleId; label: string; desc: string }> = [
  { id: 'classic', label: 'Classic', desc: 'Book serif with generous margins' },
  { id: 'modern', label: 'Modern', desc: 'Clean contemporary typography' },
  { id: 'manuscript', label: 'Manuscript', desc: 'Wide leading & quiet cadence' },
  { id: 'arabic', label: 'Arabic · عربي', desc: 'Right-to-left Naskh-inspired layout' },
];

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return [30, 28, 52];
  return [
    Number.parseInt(clean.slice(0, 2), 16) || 0,
    Number.parseInt(clean.slice(2, 4), 16) || 0,
    Number.parseInt(clean.slice(4, 6), 16) || 0,
  ];
}

function swatchesFor(tool: ConfigurableInkTool): readonly InkColorPreset[] {
  if (tool === 'pen') return PEN_COLORS;
  if (tool === 'pencil') return PENCIL_COLORS;
  if (tool === 'yellow' || tool === 'pink') return MARKER_COLORS;
  return [];
}

export class ReaderUI {
  private readonly handlers: ReaderUIHandlers;

  private readonly closeBtn: HTMLButtonElement;
  private readonly barName: HTMLButtonElement;
  private readonly bookmarkBtn: HTMLButtonElement;
  private readonly typeBtn: HTMLButtonElement;

  private readonly tray: HTMLElement;
  private readonly trayMini: HTMLButtonElement;
  private readonly prevBtn: HTMLButtonElement;
  private readonly pagesBtn: HTMLButtonElement;
  private readonly leftNum: HTMLElement;
  private readonly rightNum: HTMLElement;
  private readonly pagesDash: HTMLElement;
  private readonly nextBtn: HTMLButtonElement;
  private readonly toolButtons: HTMLButtonElement[];
  private readonly undoBtn: HTMLButtonElement;
  private readonly redoBtn: HTMLButtonElement;
  private readonly magBtn: HTMLButtonElement;

  private readonly gotoPop: HTMLElement;
  private readonly gotoRange: HTMLInputElement;
  private readonly gotoFlags: HTMLElement;
  private readonly gotoNum: HTMLInputElement;
  private readonly gotoOf: HTMLElement;

  private readonly inkPop: HTMLElement;
  private readonly pickedPop: HTMLElement;

  private readonly finder: HTMLElement;
  private readonly findPrev: HTMLButtonElement;
  private readonly findWhat: HTMLButtonElement;
  private readonly findNext: HTMLButtonElement;
  private readonly findEnd: HTMLButtonElement;

  private visible = false;
  private currentBook: Book | null = null;
  private isRtl = false;
  private isTypeset = false;
  private typesetStyle: TypesetStyleId = 'classic';
  private currentZoom = 1.0;
  private pageCount = 1;
  private currentLeftPage = 1;
  private lastRequestedPage = 1;

  private activeInkTool: InkTool = 'none';
  private inkPopTool: ConfigurableInkTool | null = null;
  private currentSelection: TextSelectionSnapshot | null = null;
  private loupeEnabled = false;
  private bookmarks: Bookmark[] = [];
  private annotatedPages: number[] = [];
  private searchHits: SearchHit[] = [];
  private searchQuery = '';
  private searchIndex = 0;
  private activeBookTab: BookTab = 'contents';
  private thumbObserver: IntersectionObserver | null = null;

  private idleTimer: number | null = null;
  private chromeHover = false;

  constructor(handlers: ReaderUIHandlers) {
    this.handlers = handlers;

    this.closeBtn = $<HTMLButtonElement>('rb-close');
    this.barName = $<HTMLButtonElement>('bar-name');
    this.bookmarkBtn = $<HTMLButtonElement>('rb-bookmark');
    this.typeBtn = $<HTMLButtonElement>('type-btn');

    this.tray = $<HTMLElement>('tray');
    this.trayMini = $<HTMLButtonElement>('tray-mini');
    this.prevBtn = $<HTMLButtonElement>('rb-prev');
    this.pagesBtn = $<HTMLButtonElement>('rb-pages');
    this.leftNum = $<HTMLElement>('rb-left');
    this.rightNum = $<HTMLElement>('rb-right');
    this.pagesDash = this.pagesBtn.querySelector('i') as HTMLElement;
    this.nextBtn = $<HTMLButtonElement>('rb-next');

    this.toolButtons = Array.from(
      this.tray.querySelectorAll<HTMLButtonElement>('[data-tool]'),
    );
    this.undoBtn = $<HTMLButtonElement>('rb-undo');
    this.redoBtn = $<HTMLButtonElement>('rb-redo');
    this.magBtn = $<HTMLButtonElement>('rb-mag');

    this.gotoPop = $<HTMLElement>('goto');
    this.gotoRange = $<HTMLInputElement>('goto-range');
    this.gotoFlags = $<HTMLElement>('goto-flags');
    this.gotoNum = $<HTMLInputElement>('goto-num');
    this.gotoOf = $<HTMLElement>('goto-of');

    this.inkPop = $<HTMLElement>('ink-pop');
    this.pickedPop = $<HTMLElement>('picked');

    this.finder = $<HTMLElement>('finder');
    this.findPrev = $<HTMLButtonElement>('find-prev');
    this.findWhat = $<HTMLButtonElement>('find-what');
    this.findNext = $<HTMLButtonElement>('find-next');
    this.findEnd = $<HTMLButtonElement>('find-end');

    registerPopover('goto', () => this.setGotoOpen(false));
    registerPopover('ink-pop', () => this.setInkPopOpen(null));
    registerPopover('picked', () => {
      if (!this.pickedPop.hidden) {
        this.hidePicked();
        this.handlers.onClearSelection?.();
      }
    });

    this.initToolCanvases();
    this.bindEvents();

    onToolConfigChange(() => {
      this.renderAllToolCanvases();
      if (this.inkPopTool && !this.inkPop.hidden) {
        this.drawInkPreview();
      }
    });
  }

  private initToolCanvases(): void {
    for (const btn of this.toolButtons) {
      const tool = btn.dataset.tool as ConfigurableInkTool | undefined;
      if (!tool || !(tool in TOOL_KIND_MAP)) continue;
      btn.appendChild(document.createElement('canvas'));
    }
    this.trayMini.appendChild(document.createElement('canvas'));
    this.renderAllToolCanvases();
  }

  private toolRgb(tool: ConfigurableInkTool): [number, number, number] {
    if (tool === 'eraser') return [0, 0, 0];
    return hexToRgb(getToolConfig(tool).color);
  }

  private renderAllToolCanvases(): void {
    for (const btn of this.toolButtons) {
      const tool = btn.dataset.tool as ConfigurableInkTool | undefined;
      if (!tool || !(tool in TOOL_KIND_MAP)) continue;
      const spec = TOOL_KIND_MAP[tool];
      nameIt(btn, `${spec.label} (hold or right-click for settings)`);
      const canvas = btn.querySelector('canvas');
      void drawTool(canvas, spec.kind, this.toolRgb(tool));
    }
    if (this.activeInkTool !== 'none') {
      const spec = TOOL_KIND_MAP[this.activeInkTool];
      void drawTool(
        this.trayMini.querySelector('canvas'),
        spec.kind,
        this.toolRgb(this.activeInkTool),
      );
    }
  }

  private bindEvents(): void {
    this.closeBtn.addEventListener('click', () => this.handlers.onClose());
    this.prevBtn.addEventListener('click', () => this.handlers.onPrevSpread());
    this.nextBtn.addEventListener('click', () => this.handlers.onNextSpread());

    this.bookmarkBtn.addEventListener('click', () => {
      void this.handlers.onToggleBookmark(this.currentLeftPage);
    });

    this.typeBtn.addEventListener('click', () => {
      if (getPanelMode() === 'type') {
        closeSlidePanel();
      } else {
        this.openTypePanel();
      }
    });

    this.pagesBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setGotoOpen(this.gotoPop.hidden);
    });

    // Standing tools: tap toggles tool; hold (420ms) or right-click opens #ink-pop
    for (const btn of this.toolButtons) {
      const tool = btn.dataset.tool as ConfigurableInkTool | undefined;
      if (!tool || !(tool in TOOL_KIND_MAP)) continue;

      let timer = 0;
      let held = false;

      btn.addEventListener('pointerdown', (e) => {
        if (e.button === 2) return;
        held = false;
        window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          held = true;
          this.openInkSettings(tool, btn);
        }, HOLD_MS);
      });

      for (const ev of ['pointerup', 'pointerleave', 'pointercancel'] as const) {
        btn.addEventListener(ev, () => window.clearTimeout(timer));
      }

      btn.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        window.clearTimeout(timer);
        held = true;
        this.openInkSettings(tool, btn);
      });

      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (held) {
          held = false;
          return;
        }
        if (!this.inkPop.hidden) {
          if (this.inkPopTool === tool) this.setInkPopOpen(null);
          else this.openInkSettings(tool, btn);
          return;
        }
        const next: InkTool = this.activeInkTool === tool ? 'none' : tool;
        this.setInkTool(next);
        this.handlers.onInkToolChange(next);
      });
    }

    // #ink-pop interactions
    this.inkPop.addEventListener('input', (e) => {
      const input = e.target as HTMLInputElement;
      if (!this.inkPopTool || input.dataset.k !== 'width') return;
      fill(input);
      const width = Number.parseFloat(input.value);
      if (Number.isFinite(width)) {
        setToolConfig(this.inkPopTool, { width });
      }
    });

    this.inkPop.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
      if (!btn || !this.inkPopTool) return;
      if (btn.dataset.color) {
        const preset = swatchesFor(this.inkPopTool).find((c) => c.color === btn.dataset.color);
        setToolConfig(
          this.inkPopTool,
          preset?.opacity !== undefined
            ? { color: btn.dataset.color, opacity: preset.opacity }
            : { color: btn.dataset.color },
        );
        this.buildInkPop();
        return;
      }
      if (btn.dataset.reset !== undefined) {
        resetToolConfig(this.inkPopTool);
        this.buildInkPop();
      }
    });

    this.inkPop.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') e.stopPropagation();
    });

    this.trayMini.addEventListener('click', () => this.pokeChrome(4200));
    this.undoBtn.addEventListener('click', () => this.handlers.onUndoInk());
    this.redoBtn.addEventListener('click', () => this.handlers.onRedoInk());

    this.magBtn.addEventListener('click', () => {
      const next = !this.loupeEnabled;
      this.setLoupeEnabled(next);
      this.handlers.onLoupeToggle(next);
    });

    // Go-to-page scrubber
    this.gotoRange.addEventListener('input', () => {
      this.gotoNum.value = this.gotoRange.value;
      fill(this.gotoRange);
    });
    this.gotoRange.addEventListener('change', () => {
      const target = Math.max(1, Math.min(this.pageCount, Number(this.gotoRange.value) || 1));
      this.setGotoOpen(false);
      if (target !== this.lastRequestedPage) {
        this.lastRequestedPage = target;
        this.handlers.onGoToPage(target);
      }
    });
    this.gotoRange.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') e.stopPropagation();
    });

    this.gotoNum.addEventListener('focus', () => {
      this.gotoNum.placeholder = this.gotoNum.value;
      this.gotoNum.value = '';
    });
    this.gotoNum.addEventListener('blur', () => {
      this.gotoNum.value ||= this.gotoNum.placeholder;
    });
    typing(this.gotoNum, () => {
      const parsed = Number.parseInt(this.gotoNum.value, 10);
      if (Number.isFinite(parsed)) {
        const clamped = Math.max(1, Math.min(this.pageCount, parsed));
        this.gotoRange.value = String(clamped);
        fill(this.gotoRange);
        this.setGotoOpen(false);
        this.lastRequestedPage = clamped;
        this.handlers.onGoToPage(clamped);
      }
    });

    // Finder stepping bar
    this.findPrev.addEventListener('click', () => this.stepSearch(-1));
    this.findNext.addEventListener('click', () => this.stepSearch(1));
    this.findWhat.addEventListener('click', () => this.openBookPanel(true));
    this.findEnd.addEventListener('click', () => this.clearSearch());

    // Floating #picked popup actions (Copy, Yellow Highlight, Pink Highlight, Find in this book)
    this.pickedPop.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.pickedPop.addEventListener('click', (e) => {
      e.stopPropagation();
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
      const sel = this.currentSelection;
      if (!btn || !sel) return;

      const mark = btn.dataset.mark;
      if (mark === 'yellow' || mark === 'pink') {
        this.hidePicked();
        this.handlers.onHighlightSelection?.(mark);
        return;
      }

      const act = btn.dataset.act;
      if (act === 'find') {
        const query = sel.text;
        this.hidePicked();
        this.handlers.onClearSelection?.();
        this.openSearchWithQuery(query);
        return;
      }

      if (act === 'copy') {
        const text = sel.text;
        this.hidePicked();
        this.handlers.onClearSelection?.();
        this.handlers.onCopySelection?.(text);
      }
    });

    // Keep bars awake while pointer is on #bar or #tray
    for (const el of [$('bar'), this.tray]) {
      el.addEventListener('pointerdown', () => this.visible && this.pokeChrome());
      el.addEventListener('pointerover', (e) => {
        if (e.pointerType === 'mouse') this.chromeHover = true;
      });
      el.addEventListener('pointerleave', () => {
        this.chromeHover = false;
        if (this.visible) this.pokeChrome(2400);
      });
    }

    window.addEventListener('pointermove', () => this.visible && this.pokeChrome());
    window.addEventListener('pointerdown', (e) => {
      if (!this.visible) return;
      this.pokeChrome();
      const target = e.target as Node | null;
      if (!target) return;
      if (!this.gotoPop.hidden && !this.gotoPop.contains(target) && !this.pagesBtn.contains(target)) {
        this.setGotoOpen(false);
      }
      if (
        !this.inkPop.hidden &&
        !this.inkPop.contains(target) &&
        !this.tray.contains(target)
      ) {
        this.setInkPopOpen(null);
      }
      if (
        !this.pickedPop.hidden &&
        !this.pickedPop.contains(target) &&
        target !== document.getElementById('stage')
      ) {
        this.hidePicked();
        this.handlers.onClearSelection?.();
      }
    });

    window.addEventListener('resize', () => {
      if (!this.gotoPop.hidden) placePop(this.gotoPop, this.pagesBtn);
      if (!this.inkPop.hidden && this.inkPopTool) {
        const anchor = this.toolButtons.find((b) => b.dataset.tool === this.inkPopTool) ?? null;
        placePop(this.inkPop, anchor);
      }
      if (!this.pickedPop.hidden) this.placePicked();
    });

    window.addEventListener('keydown', (e) => {
      if (e.defaultPrevented || !this.visible) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        this.openBookPanel(true);
        return;
      }

      const target = e.target as HTMLElement | null;
      const isTextInput =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement;

      if (e.key === 'Escape') {
        e.preventDefault();
        if (!this.pickedPop.hidden) {
          this.hidePicked();
          this.handlers.onClearSelection?.();
          return;
        }
        if (closeAllPopovers()) return;
        if (closeSlidePanel()) return;
        if (isTextInput && target instanceof HTMLElement) {
          target.blur();
          return;
        }
        this.handlers.onClose();
        return;
      }

      if (isTextInput) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) this.handlers.onRedoInk();
        else this.handlers.onUndoInk();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        this.handlers.onRedoInk();
        return;
      }

      switch (e.key) {
        case 'ArrowRight':
          e.preventDefault();
          if (this.isRtl) this.handlers.onPrevSpread();
          else this.handlers.onNextSpread();
          break;
        case 'ArrowLeft':
          e.preventDefault();
          if (this.isRtl) this.handlers.onNextSpread();
          else this.handlers.onPrevSpread();
          break;
        case ' ':
        case 'PageDown':
          e.preventDefault();
          this.handlers.onNextSpread();
          break;
        case 'PageUp':
          e.preventDefault();
          this.handlers.onPrevSpread();
          break;
        case '+':
        case '=':
          e.preventDefault();
          this.stepZoom(ZOOM_STEP);
          break;
        case '-':
        case '_':
          e.preventDefault();
          this.stepZoom(-ZOOM_STEP);
          break;
        case '0':
          e.preventDefault();
          this.applyZoom(1.0);
          break;
      }
    });
  }

  private openInkSettings(tool: ConfigurableInkTool, anchor: HTMLButtonElement): void {
    // Also select the tool when opening its settings
    if (this.activeInkTool !== tool) {
      this.setInkTool(tool);
      this.handlers.onInkToolChange(tool);
    }
    this.setInkPopOpen(tool, anchor);
  }

  private setInkPopOpen(tool: ConfigurableInkTool | null, anchor?: HTMLButtonElement): void {
    this.inkPopTool = tool;
    if (!tool) {
      this.inkPop.hidden = true;
      return;
    }
    closeOtherPopovers('ink-pop');
    this.buildInkPop();
    this.inkPop.hidden = false;
    const targetBtn =
      anchor ?? this.toolButtons.find((b) => b.dataset.tool === tool) ?? this.tray;
    placePop(this.inkPop, targetBtn);
    this.pokeChrome();
  }

  private buildInkPop(): void {
    const tool = this.inkPopTool;
    if (!tool) return;
    const cfg = getToolConfig(tool);
    const swatches = swatchesFor(tool);
    const [minW, maxW, stepW] = TOOL_WIDTH_RANGE[tool];

    const swatchesHtml =
      swatches.length > 0
        ? `<div class="inks" role="radiogroup" aria-label="Color">${swatches
            .map(
              (c) =>
                `<button type="button" class="dot" role="radio" data-color="${esc(c.color)}" aria-checked="${cfg.color.toLowerCase() === c.color.toLowerCase()}" aria-label="${esc(c.label)}" title="${esc(c.label)}" style="background:${esc(c.color)}"></button>`,
            )
            .join('')}</div>`
        : '';

    this.inkPop.innerHTML = `
      <canvas id="ip-preview" width="304" height="72"></canvas>
      ${swatchesHtml}
      <div class="line" style="gap:8px;margin-top:4px">
        <div style="flex:1">${slider({
          k: 'width',
          min: minW,
          max: maxW,
          step: stepW,
          value: cfg.width,
          name: tool === 'eraser' ? 'Eraser size' : 'Stroke width',
          cls: 'wedge',
        })}</div>
        <button type="button" class="ib" data-reset aria-label="Reset tool" title="Reset tool">${ICON.reset}</button>
      </div>
    `;
    this.drawInkPreview();
  }

  private drawInkPreview(): void {
    const tool = this.inkPopTool;
    const canvas = this.inkPop.querySelector<HTMLCanvasElement>('#ip-preview');
    if (!tool || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Warm paper scrap background with faint text lines
    ctx.fillStyle = '#f4efe3';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(40, 34, 28, 0.14)';
    ctx.fillRect(18, 22, w - 56, 3);
    ctx.fillRect(18, 36, w - 36, 3);
    ctx.fillRect(18, 50, w - 74, 3);

    const cfg = getToolConfig(tool);
    if (tool === 'eraser') {
      const r = Math.max(6, Math.min(24, cfg.width * 360));
      ctx.save();
      ctx.strokeStyle = 'rgba(40, 34, 28, 0.55)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      return;
    }

    ctx.save();
    ctx.globalAlpha = cfg.opacity;
    ctx.globalCompositeOperation =
      tool === 'yellow' || tool === 'pink' ? 'multiply' : 'source-over';
    ctx.strokeStyle = cfg.color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(1.5, cfg.width * 720);
    ctx.beginPath();
    ctx.moveTo(24, h * 0.62);
    ctx.bezierCurveTo(w * 0.3, h * 0.24, w * 0.65, h * 0.78, w - 26, h * 0.36);
    ctx.stroke();
    ctx.restore();
  }

  openBookPanel(focusSearch: boolean): void {
    if (!this.currentBook) return;
    if (!focusSearch && getPanelMode() === 'book') {
      closeSlidePanel();
      return;
    }

    this.disconnectThumbObserver();

    const tabsHtml = `
      <div class="seg" role="tablist" aria-label="Book sections" style="margin:6px 0 12px">
        <button type="button" role="tab" data-btab="contents" aria-selected="${this.activeBookTab === 'contents'}">Contents</button>
        <button type="button" role="tab" data-btab="pages" aria-selected="${this.activeBookTab === 'pages'}">Pages</button>
        <button type="button" role="tab" data-btab="notes" aria-selected="${this.activeBookTab === 'notes'}">Your Notes</button>
      </div>
    `;

    const html = `
      <div id="rp-search-wrap" ${this.searchQuery ? '' : 'hidden'}>
        <p class="quiet" id="rp-search-status"></p>
        <ul class="rows finds" id="rp-search-results"></ul>
      </div>
      <div id="rp-tabs-wrap" ${this.searchQuery ? 'hidden' : ''}>
        ${tabsHtml}
        <div id="rp-tab-pane"></div>
      </div>
      ${
        this.handlers.onOpenAllBooks
          ? `<section style="margin-top:20px"><button type="button" class="more" id="rp-all-books">${ICON.shelf}<span>All Books</span>${ICON.right}</button></section>`
          : ''
      }
    `;

    const body = openSlidePanel(
      'book',
      this.currentBook.title,
      html,
      searchField('f-inbook', 'Search in this book', this.searchQuery),
    );

    body.querySelectorAll<HTMLButtonElement>('[data-btab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.btab as BookTab;
        if (next === this.activeBookTab) return;
        this.activeBookTab = next;
        body.querySelectorAll<HTMLButtonElement>('[data-btab]').forEach((b) => {
          b.setAttribute('aria-selected', String(b.dataset.btab === next));
        });
        this.renderActiveBookTab(body);
      });
    });

    body.querySelector<HTMLButtonElement>('#rp-all-books')?.addEventListener('click', () => {
      this.handlers.onOpenAllBooks?.();
    });

    const findInput = document.getElementById('f-inbook') as HTMLInputElement | null;
    if (findInput) {
      let searchDebounce: number | null = null;
      findInput.addEventListener('input', () => {
        const q = findInput.value.trim();
        if (searchDebounce !== null) window.clearTimeout(searchDebounce);
        if (!q) {
          this.clearSearch();
          const wrap = body.querySelector<HTMLElement>('#rp-search-wrap');
          const tabs = body.querySelector<HTMLElement>('#rp-tabs-wrap');
          if (wrap) wrap.hidden = true;
          if (tabs) tabs.hidden = false;
          return;
        }
        searchDebounce = window.setTimeout(() => {
          void this.runSearch(q, body);
        }, 220);
      });
      typing(findInput, () => {
        if (searchDebounce !== null) window.clearTimeout(searchDebounce);
        void this.runSearch(findInput.value.trim(), body);
      });
      if (focusSearch) {
        requestAnimationFrame(() => {
          findInput.focus();
          findInput.select();
        });
      }
    }

    if (this.searchQuery && this.searchHits.length > 0) {
      this.renderSearchHitsInPanel(body);
    } else {
      this.renderActiveBookTab(body);
    }
  }

  openSearchWithQuery(query: string): void {
    const trimmed = query.trim();
    if (!this.currentBook || !trimmed) return;
    this.searchQuery = trimmed;
    this.searchHits = [];
    this.searchIndex = 0;
    this.openBookPanel(true);
    const body = $<HTMLElement>('panel-body');
    const findInput = document.getElementById('f-inbook') as HTMLInputElement | null;
    if (findInput) {
      findInput.value = trimmed;
    }
    void this.runSearch(trimmed, body);
  }

  showPicked(selection: TextSelectionSnapshot | null): void {
    if (!selection || !this.visible) {
      this.hidePicked();
      return;
    }
    this.currentSelection = selection;
    for (const btn of this.pickedPop.querySelectorAll<HTMLButtonElement>('[data-mark]')) {
      const mark = btn.dataset.mark as 'yellow' | 'pink' | undefined;
      if (!mark) continue;
      const cfg = getToolConfig(mark);
      const dot = btn.querySelector<HTMLElement>('.dot');
      if (dot) dot.style.background = cfg.color;
    }
    closeOtherPopovers('picked');
    this.pickedPop.hidden = false;
    this.placePicked();
  }

  hidePicked(): void {
    this.currentSelection = null;
    this.pickedPop.hidden = true;
  }

  private placePicked(): void {
    if (this.pickedPop.hidden || !this.currentSelection) return;
    const { box } = this.currentSelection;
    const w = this.pickedPop.offsetWidth || 196;
    const h = this.pickedPop.offsetHeight || 46;
    const W = window.innerWidth;
    const H = window.innerHeight;
    const over = box.top - h - 18;
    const under = box.bottom + 18;
    const left = Math.max(8, Math.min(W - w - 8, (box.left + box.right) * 0.5 - w * 0.5));
    const top =
      over > 8
        ? over
        : under + h < H - 8
          ? under
          : Math.max(8, Math.min(H - h - 8, over));
    this.pickedPop.style.left = `${Math.round(left)}px`;
    this.pickedPop.style.top = `${Math.round(top)}px`;
  }

  private renderActiveBookTab(body: HTMLElement): void {
    this.disconnectThumbObserver();
    const pane = body.querySelector<HTMLElement>('#rp-tab-pane');
    if (!pane) return;

    if (this.activeBookTab === 'contents') {
      this.renderContentsTab(pane);
    } else if (this.activeBookTab === 'pages') {
      this.renderPagesTab(pane);
    } else {
      this.renderNotesTab(pane);
    }
  }

  private renderContentsTab(pane: HTMLElement): void {
    pane.innerHTML = `<p class="quiet">Loading contents…</p>`;
    const getOutline = this.handlers.onGetOutline;
    if (!getOutline) {
      pane.innerHTML = `<p class="quiet">No table of contents available for this book.</p>`;
      return;
    }

    void getOutline()
      .then((items) => {
        if (getPanelMode() !== 'book' || this.activeBookTab !== 'contents') return;
        if (!items || items.length === 0) {
          pane.innerHTML = `<p class="quiet">No table of contents in this book. Use the Pages tab to browse thumbnails.</p>`;
          return;
        }
        pane.innerHTML = `<ul class="rows">${items
          .map((item) => {
            const depthCls = item.depth > 0 ? `d${Math.min(3, item.depth)}` : '';
            const isHere =
              item.page === this.currentLeftPage || item.page === this.currentLeftPage + 1;
            return `<li><button type="button" data-goto="${item.page}" class="${depthCls} ${isHere ? 'here' : ''}"><span class="w">${esc(item.title)}</span><span class="n">${item.page}</span></button></li>`;
          })
          .join('')}</ul>`;

        pane.querySelectorAll<HTMLButtonElement>('[data-goto]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const page = Number(btn.dataset.goto) || 1;
            this.handlers.onGoToPage(page);
            closeSlidePanel();
          });
        });
      })
      .catch(() => {
        if (getPanelMode() !== 'book' || this.activeBookTab !== 'contents') return;
        pane.innerHTML = `<p class="quiet">Could not load table of contents.</p>`;
      });
  }

  private renderPagesTab(pane: HTMLElement): void {
    const aspect = this.currentBook?.aspect || 0.7;
    const bmSet = new Set(this.bookmarks.map((b) => b.page));

    const cells: string[] = [];
    for (let p = 1; p <= this.pageCount; p++) {
      const isHere = p === this.currentLeftPage || p === this.currentLeftPage + 1;
      const flagged = bmSet.has(p);
      cells.push(
        `<button type="button" data-thumb-page="${p}" class="${isHere ? 'here' : ''} ${flagged ? 'flagged' : ''}"><i style="--shape:${aspect.toFixed(3)}"></i><span>${p}</span></button>`,
      );
    }

    pane.innerHTML = `<div class="thumbs">${cells.join('')}</div>`;

    pane.querySelectorAll<HTMLButtonElement>('[data-thumb-page]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const page = Number(btn.dataset.thumbPage) || 1;
        this.handlers.onGoToPage(page);
        closeSlidePanel();
      });
    });

    const renderThumb = this.handlers.onRenderThumbnail;
    if (!renderThumb || typeof IntersectionObserver === 'undefined') return;

    const panelBody = $<HTMLElement>('panel-body');
    this.thumbObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const btn = entry.target as HTMLButtonElement;
          this.thumbObserver?.unobserve(btn);
          const page = Number(btn.dataset.thumbPage) || 1;
          void renderThumb(page, 180).then((canvas) => {
            if (!canvas || !btn.isConnected) return;
            const slot = btn.querySelector('i');
            if (!slot) return;
            try {
              const url = canvas.toDataURL('image/jpeg', 0.78);
              slot.style.backgroundImage = `url(${url})`;
            } catch {
              // Ignore tainted canvas
            }
          });
        }
      },
      { root: panelBody, rootMargin: '160px 0px' },
    );

    pane.querySelectorAll<HTMLButtonElement>('[data-thumb-page]').forEach((btn) => {
      this.thumbObserver?.observe(btn);
    });
  }

  private renderNotesTab(pane: HTMLElement): void {
    const bmListHtml =
      this.bookmarks.length === 0
        ? `<p class="quiet">No bookmarks yet in this book.</p>`
        : this.bookmarks
            .map(
              (bm) =>
                `<div class="flag"><i></i><button type="button" data-bm-page="${bm.page}" style="flex:1;justify-content:flex-start;gap:10px"><span>${esc(bm.label || `Page ${bm.page}`)}</span><span class="n">p. ${bm.page}</span></button><button type="button" class="ib" data-bm-del="${esc(bm.id)}" aria-label="Delete bookmark">${ICON.close}</button></div>`,
            )
            .join('');

    const marksHtml =
      this.annotatedPages.length === 0
        ? ''
        : `<section><h3>Annotated Pages</h3><div class="chips">${this.annotatedPages
            .map(
              (p) =>
                `<button type="button" data-mark-page="${p}">p. ${p}</button>`,
            )
            .join('')}</div></section>`;

    pane.innerHTML = `
      <div class="line" style="margin-bottom:8px">
        <button type="button" class="btn" id="rp-toggle-bm" style="width:100%">
          ${ICON.flag}<span>${this.isCurrentPageBookmarked() ? `Remove Bookmark (Page ${this.currentLeftPage})` : `Bookmark Page ${this.currentLeftPage}`}</span>
        </button>
      </div>
      <div class="notes">${bmListHtml}</div>
      ${marksHtml}
      <section>
        <h3>Zoom &amp; Export</h3>
        <div class="line">
          <div class="seg" style="flex:1">
            <button type="button" id="rp-z-out" aria-label="Zoom out">−</button>
            <button type="button" id="rp-z-reset" aria-label="Reset zoom">${Math.round(this.currentZoom * 100)}%</button>
            <button type="button" id="rp-z-in" aria-label="Zoom in">+</button>
          </div>
          <button type="button" class="btn" id="rp-export" aria-label="Export annotated PDF">${ICON.share}<span>PDF</span></button>
        </div>
      </section>
    `;

    pane.querySelector<HTMLButtonElement>('#rp-toggle-bm')?.addEventListener('click', () => {
      void this.handlers.onToggleBookmark(this.currentLeftPage).then(() => {
        if (getPanelMode() === 'book' && this.activeBookTab === 'notes') {
          this.renderNotesTab(pane);
        }
      });
    });

    pane.querySelectorAll<HTMLButtonElement>('[data-bm-page]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.handlers.onGoToPage(Number(btn.dataset.bmPage) || 1);
        closeSlidePanel();
      });
    });

    pane.querySelectorAll<HTMLButtonElement>('[data-bm-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!btn.dataset.bmDel) return;
        void this.handlers.onDeleteBookmark(btn.dataset.bmDel).then(() => {
          if (getPanelMode() === 'book' && this.activeBookTab === 'notes') {
            this.renderNotesTab(pane);
          }
        });
      });
    });

    pane.querySelectorAll<HTMLButtonElement>('[data-mark-page]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.handlers.onGoToPage(Number(btn.dataset.markPage) || 1);
        closeSlidePanel();
      });
    });

    const syncZoomLabel = () => {
      const resetBtn = pane.querySelector<HTMLButtonElement>('#rp-z-reset');
      if (resetBtn) resetBtn.textContent = `${Math.round(this.currentZoom * 100)}%`;
    };
    pane.querySelector<HTMLButtonElement>('#rp-z-out')?.addEventListener('click', () => {
      this.stepZoom(-ZOOM_STEP);
      syncZoomLabel();
    });
    pane.querySelector<HTMLButtonElement>('#rp-z-reset')?.addEventListener('click', () => {
      this.applyZoom(1.0);
      syncZoomLabel();
    });
    pane.querySelector<HTMLButtonElement>('#rp-z-in')?.addEventListener('click', () => {
      this.stepZoom(ZOOM_STEP);
      syncZoomLabel();
    });
    pane.querySelector<HTMLButtonElement>('#rp-export')?.addEventListener('click', () => {
      void this.handlers.onExportPdf();
    });
  }

  private disconnectThumbObserver(): void {
    if (this.thumbObserver) {
      this.thumbObserver.disconnect();
      this.thumbObserver = null;
    }
  }

  private async runSearch(query: string, body: HTMLElement): Promise<void> {
    this.searchQuery = query;
    const wrap = body.querySelector<HTMLElement>('#rp-search-wrap');
    const tabs = body.querySelector<HTMLElement>('#rp-tabs-wrap');
    const status = body.querySelector<HTMLElement>('#rp-search-status');
    const results = body.querySelector<HTMLElement>('#rp-search-results');
    if (!wrap || !status || !results) return;

    if (!query) {
      this.clearSearch();
      wrap.hidden = true;
      if (tabs) tabs.hidden = false;
      return;
    }

    wrap.hidden = false;
    if (tabs) tabs.hidden = true;
    status.textContent = `Searching for "${query}"…`;
    results.innerHTML = '';

    try {
      const hits = await this.handlers.onSearch(query);
      this.searchHits = hits;
      this.searchIndex = 0;
      this.renderSearchHitsInPanel(body);
      this.syncFinder();
      if (hits.length > 0) {
        this.handlers.onGoToPage(hits[0].page);
      }
    } catch (err) {
      status.textContent = `Search failed: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  private renderSearchHitsInPanel(body: HTMLElement): void {
    const wrap = body.querySelector<HTMLElement>('#rp-search-wrap');
    const tabs = body.querySelector<HTMLElement>('#rp-tabs-wrap');
    const status = body.querySelector<HTMLElement>('#rp-search-status');
    const results = body.querySelector<HTMLElement>('#rp-search-results');
    if (!wrap || !status || !results) return;
    wrap.hidden = false;
    if (tabs) tabs.hidden = true;

    if (this.searchHits.length === 0) {
      status.textContent = `No matches found for "${this.searchQuery}".`;
      results.innerHTML = '';
      return;
    }

    status.textContent = `${this.searchHits.length} ${this.searchHits.length === 1 ? 'match' : 'matches'}`;
    const qLower = this.searchQuery.toLowerCase();
    results.innerHTML = this.searchHits
      .map((hit, idx) => {
        const sLower = hit.snippet.toLowerCase();
        const at = sLower.indexOf(qLower);
        const snippetHtml =
          at >= 0
            ? `${esc(hit.snippet.slice(0, at))}<b>${esc(hit.snippet.slice(at, at + this.searchQuery.length))}</b>${esc(hit.snippet.slice(at + this.searchQuery.length))}`
            : esc(hit.snippet);
        return `<li><button type="button" data-hit="${idx}" class="${idx === this.searchIndex ? 'here' : ''}"><span class="w">${snippetHtml}</span><span class="n">${hit.page}</span></button></li>`;
      })
      .join('');

    results.querySelectorAll<HTMLButtonElement>('[data-hit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.hit) || 0;
        this.searchIndex = idx;
        const hit = this.searchHits[idx];
        if (hit) {
          this.handlers.onGoToPage(hit.page);
          closeSlidePanel();
          this.syncFinder();
        }
      });
    });
  }

  private stepSearch(delta: number): void {
    if (this.searchHits.length === 0) return;
    this.searchIndex =
      (this.searchIndex + delta + this.searchHits.length) % this.searchHits.length;
    const hit = this.searchHits[this.searchIndex];
    if (hit) this.handlers.onGoToPage(hit.page);
    this.syncFinder();
  }

  private clearSearch(): void {
    this.searchQuery = '';
    this.searchHits = [];
    this.searchIndex = 0;
    this.syncFinder();
  }

  private syncFinder(): void {
    const active = this.visible && this.searchHits.length > 0;
    this.finder.hidden = !active;
    if (!active) return;
    this.findWhat.innerHTML = `<span>${esc(this.searchQuery)}</span><small>${this.searchIndex + 1} / ${this.searchHits.length}</small>`;
  }

  private openTypePanel(): void {
    const rows = TYPESET_STYLES.map(
      (s) =>
        `<li><button type="button" role="radio" data-tstyle="${s.id}" aria-checked="${s.id === this.typesetStyle}" class="${s.id === this.typesetStyle ? 'here' : ''}"><span class="w"><b>${esc(s.label)}</b><br><small class="quiet">${esc(s.desc)}</small></span>${s.id === this.typesetStyle ? ICON.check : ''}</button></li>`,
    ).join('');

    const body = openSlidePanel('type', 'Typography', `<ul class="rows">${rows}</ul>`);
    body.querySelectorAll<HTMLButtonElement>('[data-tstyle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const style = btn.dataset.tstyle as TypesetStyleId;
        this.typesetStyle = style;
        this.handlers.onTypesetStyleChange(style);
        this.openTypePanel();
      });
    });
  }

  private setGotoOpen(open: boolean): void {
    if (open) closeOtherPopovers('goto');
    this.gotoPop.hidden = !open;
    this.pagesBtn.setAttribute('aria-expanded', String(open));
    if (open) {
      this.syncGoto();
      placePop(this.gotoPop, this.pagesBtn);
    }
    this.pokeChrome();
  }

  private syncGoto(): void {
    this.gotoRange.min = '1';
    this.gotoRange.max = String(this.pageCount);
    this.gotoRange.value = String(this.currentLeftPage);
    this.gotoRange.dir = this.isRtl ? 'rtl' : 'ltr';
    fill(this.gotoRange);

    if (document.activeElement !== this.gotoNum) {
      this.gotoNum.value = String(this.currentLeftPage);
    }
    this.gotoOf.textContent = `/ ${this.pageCount}`;

    const span = Math.max(1, this.pageCount - 1);
    this.gotoFlags.innerHTML = this.bookmarks
      .map((bm) => {
        const pct = ((bm.page - 1) / span) * 100;
        const left = this.isRtl ? 100 - pct : pct;
        return `<i style="left:${left.toFixed(2)}%"></i>`;
      })
      .join('');
  }

  private pokeChrome(ms = 3600): void {
    delete document.body.dataset.chrome;
    if (this.idleTimer !== null) window.clearTimeout(this.idleTimer);
    if (!this.visible) return;
    this.idleTimer = window.setTimeout(() => this.restChrome(), ms);
  }

  private restChrome(): void {
    if (this.idleTimer !== null) {
      window.clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    if (!this.visible) return;
    const held =
      this.chromeHover ||
      Boolean(getPanelMode()) ||
      !this.gotoPop.hidden ||
      !this.inkPop.hidden ||
      !$<HTMLElement>('light-pop').hidden;
    if (held) {
      this.idleTimer = window.setTimeout(() => this.restChrome(), 1400);
    } else {
      document.body.dataset.chrome = 'hidden';
    }
  }

  private stepZoom(delta: number): void {
    const next = Math.round((this.currentZoom + delta) * 100) / 100;
    this.applyZoom(next);
  }

  private applyZoom(zoom: number): void {
    const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
    this.setZoom(clamped);
    this.handlers.onZoomChange(clamped);
  }

  private isCurrentPageBookmarked(): boolean {
    return this.bookmarks.some((b) => b.page === this.currentLeftPage);
  }

  show(
    book: Book,
    options?: { isTypeset?: boolean; typesetStyle?: TypesetStyleId },
  ): void {
    this.visible = true;
    this.currentBook = book;
    this.isRtl = Boolean(book.rtl);
    this.isTypeset = Boolean(options?.isTypeset);
    this.typesetStyle = options?.typesetStyle ?? (this.isRtl ? 'arabic' : 'classic');

    document.body.dataset.mode = 'reading';
    this.tray.hidden = false;
    this.barName.textContent = book.title;
    this.barName.hidden = false;
    this.typeBtn.hidden = !this.isTypeset;

    const startPage = Math.max(1, Math.min(book.pageCount, book.currentPage || 1));
    const rightPage = startPage + 1 <= book.pageCount ? startPage + 1 : null;
    this.setSpread(startPage, rightPage, book.pageCount);
    this.setZoom(1.0);
    this.setInkTool('none');
    this.setInkHistory({ canUndo: false, canRedo: false });
    this.setLoupeEnabled(false);
    this.clearSearch();
    closeAllPopovers();
    closeSlidePanel();
    this.pokeChrome();
  }

  hide(): void {
    this.visible = false;
    this.currentBook = null;
    this.disconnectThumbObserver();
    if (this.idleTimer !== null) {
      window.clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    delete document.body.dataset.chrome;
    delete document.body.dataset.tool;
    document.body.dataset.mode = 'shelf';
    this.tray.hidden = true;
    this.typeBtn.hidden = true;
    this.finder.hidden = true;
    this.hidePicked();
    closeAllPopovers();
    closeSlidePanel();
  }

  isVisible(): boolean {
    return this.visible;
  }

  setSpread(leftPage: number, rightPage: number | null, pageCount: number): void {
    this.pageCount = Math.max(1, pageCount);
    this.currentLeftPage = leftPage;
    this.lastRequestedPage = leftPage;

    this.leftNum.textContent = String(leftPage);
    this.rightNum.textContent = rightPage ? String(rightPage) : '';
    this.pagesDash.hidden = !rightPage;

    this.prevBtn.disabled = leftPage <= 1;
    this.nextBtn.disabled = rightPage === null || rightPage >= this.pageCount;
    this.bookmarkBtn.setAttribute('aria-pressed', String(this.isCurrentPageBookmarked()));

    if (!this.gotoPop.hidden) {
      this.syncGoto();
    }
  }

  setZoom(zoom: number): void {
    this.currentZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
  }

  setInkTool(tool: InkTool): void {
    this.activeInkTool = tool;
    if (tool === 'none') {
      delete document.body.dataset.tool;
    } else {
      document.body.dataset.tool = tool;
      const spec = TOOL_KIND_MAP[tool];
      const miniCanvas = this.trayMini.querySelector('canvas');
      void drawTool(miniCanvas, spec.kind, this.toolRgb(tool));
    }
    for (const btn of this.toolButtons) {
      btn.setAttribute('aria-pressed', String(btn.dataset.tool === tool));
    }
    this.pokeChrome();
  }

  setInkHistory(state: { canUndo: boolean; canRedo: boolean }): void {
    this.undoBtn.disabled = !state.canUndo;
    this.redoBtn.hidden = !state.canUndo && !state.canRedo;
    this.redoBtn.disabled = !state.canRedo;
  }

  setLoupeEnabled(enabled: boolean): void {
    this.loupeEnabled = enabled;
    this.magBtn.setAttribute('aria-pressed', String(enabled));
  }

  setExportBusy(busy: boolean): void {
    const btn = document.getElementById('rp-export') as HTMLButtonElement | null;
    if (btn) btn.disabled = busy;
  }

  setBookmarks(bookmarks: Bookmark[]): void {
    this.bookmarks = [...bookmarks].sort((a, b) => a.page - b.page || a.createdAt - b.createdAt);
    this.bookmarkBtn.setAttribute('aria-pressed', String(this.isCurrentPageBookmarked()));
    if (!this.gotoPop.hidden) {
      this.syncGoto();
    }
  }

  setMarksByPage(marks: Record<number, InkStroke[]>): void {
    this.annotatedPages = Object.entries(marks)
      .filter(([, strokes]) => strokes.length > 0)
      .map(([p]) => Number(p))
      .filter((n) => Number.isFinite(n) && n > 0)
      .sort((a, b) => a - b);
  }
}
