import type { Book, Bookmark, InkTool, SearchHit } from '../bridge';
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
  onToggleBookmark: (page: number) => Promise<void>;
  onDeleteBookmark: (id: string) => Promise<void>;
  onExportPdf: () => Promise<void>;
  onTypesetStyleChange: (style: TypesetStyleId) => void;
}

const MIN_ZOOM = 1.0;
const MAX_ZOOM = 2.5;
const ZOOM_STEP = 0.25;

const TOOL_SPEC: Record<
  Exclude<InkTool, 'none'>,
  { kind: ToolKind; rgb: readonly [number, number, number]; label: string }
> = {
  pen: { kind: 'pen', rgb: [30, 58, 95], label: 'Pen' },
  pencil: { kind: 'pencil', rgb: [58, 58, 56], label: 'Pencil' },
  yellow: { kind: 'marker', rgb: [245, 208, 48], label: 'Yellow highlighter' },
  pink: { kind: 'marker', rgb: [240, 118, 152], label: 'Pink highlighter' },
  eraser: { kind: 'eraser', rgb: [0, 0, 0], label: 'Eraser' },
};

const TYPESET_STYLES: ReadonlyArray<{ id: TypesetStyleId; label: string; desc: string }> = [
  { id: 'classic', label: 'Classic', desc: 'Book serif with generous margins' },
  { id: 'modern', label: 'Modern', desc: 'Clean contemporary typography' },
  { id: 'manuscript', label: 'Manuscript', desc: 'Wide leading & quiet cadence' },
  { id: 'arabic', label: 'Arabic · عربي', desc: 'Right-to-left Naskh-inspired layout' },
];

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
  private loupeEnabled = false;
  private bookmarks: Bookmark[] = [];
  private searchHits: SearchHit[] = [];
  private searchQuery = '';
  private searchIndex = 0;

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

    this.finder = $<HTMLElement>('finder');
    this.findPrev = $<HTMLButtonElement>('find-prev');
    this.findWhat = $<HTMLButtonElement>('find-what');
    this.findNext = $<HTMLButtonElement>('find-next');
    this.findEnd = $<HTMLButtonElement>('find-end');

    registerPopover('goto', () => this.setGotoOpen(false));
    this.initToolCanvases();
    this.bindEvents();
  }

  private initToolCanvases(): void {
    for (const btn of this.toolButtons) {
      const tool = btn.dataset.tool as Exclude<InkTool, 'none'> | undefined;
      if (!tool || !(tool in TOOL_SPEC)) continue;
      const spec = TOOL_SPEC[tool];
      nameIt(btn, spec.label);
      const canvas = document.createElement('canvas');
      btn.appendChild(canvas);
      void drawTool(canvas, spec.kind, spec.rgb);
    }
    const miniCanvas = document.createElement('canvas');
    this.trayMini.appendChild(miniCanvas);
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

    for (const btn of this.toolButtons) {
      btn.addEventListener('click', () => {
        const tool = (btn.dataset.tool ?? 'none') as InkTool;
        const next: InkTool = this.activeInkTool === tool ? 'none' : tool;
        this.setInkTool(next);
        this.handlers.onInkToolChange(next);
      });
    }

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
      if (
        target &&
        !this.gotoPop.hidden &&
        !this.gotoPop.contains(target) &&
        !this.pagesBtn.contains(target)
      ) {
        this.setGotoOpen(false);
      }
    });

    window.addEventListener('resize', () => {
      if (!this.gotoPop.hidden) placePop(this.gotoPop, this.pagesBtn);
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

  openBookPanel(focusSearch: boolean): void {
    if (!this.currentBook) return;
    if (!focusSearch && getPanelMode() === 'book') {
      closeSlidePanel();
      return;
    }

    const html = `
      <div id="rp-search-wrap" ${this.searchQuery ? '' : 'hidden'}>
        <p class="quiet" id="rp-search-status"></p>
        <ul class="rows finds" id="rp-search-results"></ul>
      </div>
      <section>
        <h3>Bookmarks</h3>
        <div class="line" style="margin-bottom:8px">
          <button type="button" class="btn" id="rp-toggle-bm" style="width:100%">
            ${ICON.flag}<span>${this.isCurrentPageBookmarked() ? `Remove Bookmark (Page ${this.currentLeftPage})` : `Bookmark Page ${this.currentLeftPage}`}</span>
          </button>
        </div>
        <div id="rp-bm-list" class="notes"></div>
      </section>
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

    const body = openSlidePanel(
      'book',
      this.currentBook.title,
      html,
      searchField('f-inbook', 'Search in this book', this.searchQuery),
    );

    this.renderBookmarksInPanel(body);
    if (this.searchQuery && this.searchHits.length > 0) {
      this.renderSearchHitsInPanel(body);
    }

    const findInput = document.getElementById('f-inbook') as HTMLInputElement | null;
    if (findInput) {
      typing(findInput, () => {
        void this.runSearch(findInput.value.trim(), body);
      });
      if (focusSearch) {
        requestAnimationFrame(() => {
          findInput.focus();
          findInput.select();
        });
      }
    }

    body.querySelector<HTMLButtonElement>('#rp-toggle-bm')?.addEventListener('click', () => {
      void this.handlers.onToggleBookmark(this.currentLeftPage).then(() => {
        if (getPanelMode() === 'book') {
          this.renderBookmarksInPanel(body);
        }
      });
    });

    body.querySelector<HTMLButtonElement>('#rp-z-out')?.addEventListener('click', () => {
      this.stepZoom(-ZOOM_STEP);
      const resetBtn = body.querySelector<HTMLButtonElement>('#rp-z-reset');
      if (resetBtn) resetBtn.textContent = `${Math.round(this.currentZoom * 100)}%`;
    });
    body.querySelector<HTMLButtonElement>('#rp-z-reset')?.addEventListener('click', () => {
      this.applyZoom(1.0);
      const resetBtn = body.querySelector<HTMLButtonElement>('#rp-z-reset');
      if (resetBtn) resetBtn.textContent = `${Math.round(this.currentZoom * 100)}%`;
    });
    body.querySelector<HTMLButtonElement>('#rp-z-in')?.addEventListener('click', () => {
      this.stepZoom(ZOOM_STEP);
      const resetBtn = body.querySelector<HTMLButtonElement>('#rp-z-reset');
      if (resetBtn) resetBtn.textContent = `${Math.round(this.currentZoom * 100)}%`;
    });
    body.querySelector<HTMLButtonElement>('#rp-export')?.addEventListener('click', () => {
      void this.handlers.onExportPdf();
    });
  }

  private renderBookmarksInPanel(body: HTMLElement): void {
    const toggleBtn = body.querySelector<HTMLButtonElement>('#rp-toggle-bm');
    if (toggleBtn) {
      toggleBtn.innerHTML = `${ICON.flag}<span>${this.isCurrentPageBookmarked() ? `Remove Bookmark (Page ${this.currentLeftPage})` : `Bookmark Page ${this.currentLeftPage}`}</span>`;
    }

    const list = body.querySelector<HTMLElement>('#rp-bm-list');
    if (!list) return;

    if (this.bookmarks.length === 0) {
      list.innerHTML = `<p class="quiet">No bookmarks yet in this book.</p>`;
      return;
    }

    list.innerHTML = this.bookmarks
      .map(
        (bm) =>
          `<div class="flag"><i></i><button type="button" data-bm-page="${bm.page}" style="flex:1;justify-content:flex-start;gap:10px"><span>${esc(bm.label || `Page ${bm.page}`)}</span><span class="n">p. ${bm.page}</span></button><button type="button" class="ib" data-bm-del="${esc(bm.id)}" aria-label="Delete bookmark">${ICON.close}</button></div>`,
      )
      .join('');

    list.querySelectorAll<HTMLButtonElement>('[data-bm-page]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const page = Number(btn.dataset.bmPage) || 1;
        this.handlers.onGoToPage(page);
        closeSlidePanel();
      });
    });

    list.querySelectorAll<HTMLButtonElement>('[data-bm-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!btn.dataset.bmDel) return;
        void this.handlers.onDeleteBookmark(btn.dataset.bmDel).then(() => {
          if (getPanelMode() === 'book') this.renderBookmarksInPanel(body);
        });
      });
    });
  }

  private async runSearch(query: string, body: HTMLElement): Promise<void> {
    this.searchQuery = query;
    const wrap = body.querySelector<HTMLElement>('#rp-search-wrap');
    const status = body.querySelector<HTMLElement>('#rp-search-status');
    const results = body.querySelector<HTMLElement>('#rp-search-results');
    if (!wrap || !status || !results) return;

    if (!query) {
      this.clearSearch();
      wrap.hidden = true;
      return;
    }

    wrap.hidden = false;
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
    const status = body.querySelector<HTMLElement>('#rp-search-status');
    const results = body.querySelector<HTMLElement>('#rp-search-results');
    if (!wrap || !status || !results) return;
    wrap.hidden = false;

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
      const spec = TOOL_SPEC[tool];
      const miniCanvas = this.trayMini.querySelector('canvas');
      void drawTool(miniCanvas, spec.kind, spec.rgb);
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

  setExportBusy(_busy: boolean): void {
    const btn = document.getElementById('rp-export') as HTMLButtonElement | null;
    if (btn) btn.disabled = _busy;
  }

  setBookmarks(bookmarks: Bookmark[]): void {
    this.bookmarks = [...bookmarks].sort((a, b) => a.page - b.page || a.createdAt - b.createdAt);
    this.bookmarkBtn.setAttribute('aria-pressed', String(this.isCurrentPageBookmarked()));
    if (!this.gotoPop.hidden) {
      this.syncGoto();
    }
  }
}
