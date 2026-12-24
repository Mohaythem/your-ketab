import type { Book, Bookmark, InkTool, SearchHit } from '../bridge';
import type { TypesetStyleId } from '../typeset/styles';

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

function getEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing required DOM element #${id}`);
  return el as T;
}

const MIN_ZOOM = 1.0;
const MAX_ZOOM = 2.5;
const ZOOM_STEP = 0.25;

export class ReaderUI {
  private readonly handlers: ReaderUIHandlers;

  private readonly root: HTMLElement;
  private readonly backBtn: HTMLButtonElement;
  private readonly titleEl: HTMLElement;
  private readonly authorEl: HTMLElement;
  private readonly rtlBadge: HTMLElement;
  private readonly typesetSelect: HTMLSelectElement;
  private readonly zoomOutBtn: HTMLButtonElement;
  private readonly zoomResetBtn: HTMLButtonElement;
  private readonly zoomInBtn: HTMLButtonElement;
  private readonly prevBtn: HTMLButtonElement;
  private readonly pageTrigger: HTMLButtonElement;
  private readonly nextBtn: HTMLButtonElement;
  private readonly gotoPopover: HTMLElement;
  private readonly scrubber: HTMLInputElement;
  private readonly pageLabel: HTMLElement;
  private readonly jumpForm: HTMLFormElement;
  private readonly pageInput: HTMLInputElement;

  // Wave 4 controls
  private readonly toolButtons: HTMLButtonElement[];
  private readonly undoBtn: HTMLButtonElement;
  private readonly redoBtn: HTMLButtonElement;
  private readonly loupeBtn: HTMLButtonElement;

  private readonly searchTrigger: HTMLButtonElement;
  private readonly bookmarksTrigger: HTMLButtonElement;
  private readonly exportBtn: HTMLButtonElement;

  private readonly searchPopover: HTMLElement;
  private readonly searchPopoverClose: HTMLButtonElement;
  private readonly searchForm: HTMLFormElement;
  private readonly searchInput: HTMLInputElement;
  private readonly searchStatus: HTMLElement;
  private readonly searchResults: HTMLElement;

  private readonly bookmarksPopover: HTMLElement;
  private readonly bookmarksPopoverClose: HTMLButtonElement;
  private readonly toggleBookmarkBtn: HTMLButtonElement;
  private readonly bookmarksList: HTMLElement;

  private visible = false;
  private isRtl = false;
  private currentZoom = 1.0;
  private pageCount = 1;
  private currentLeftPage = 1;
  private lastRequestedPage = 1;

  private activeInkTool: InkTool = 'none';
  private loupeEnabled = false;
  private searchOpen = false;
  private bookmarksOpen = false;
  private gotoOpen = false;
  private bookmarks: Bookmark[] = [];
  private idleTimer: number | null = null;

  constructor(handlers: ReaderUIHandlers) {
    this.handlers = handlers;

    this.root = getEl<HTMLElement>('reader-hud');
    this.backBtn = getEl<HTMLButtonElement>('reader-back-btn');
    this.titleEl = getEl<HTMLElement>('reader-title');
    this.authorEl = getEl<HTMLElement>('reader-author');
    this.rtlBadge = getEl<HTMLElement>('reader-rtl-badge');
    this.typesetSelect = getEl<HTMLSelectElement>('reader-typeset-select');
    this.zoomOutBtn = getEl<HTMLButtonElement>('reader-zoom-out');
    this.zoomResetBtn = getEl<HTMLButtonElement>('reader-zoom-reset');
    this.zoomInBtn = getEl<HTMLButtonElement>('reader-zoom-in');
    this.prevBtn = getEl<HTMLButtonElement>('reader-prev-btn');
    this.pageTrigger = getEl<HTMLButtonElement>('reader-page-trigger');
    this.nextBtn = getEl<HTMLButtonElement>('reader-next-btn');
    this.gotoPopover = getEl<HTMLElement>('goto-page-popover');
    this.scrubber = getEl<HTMLInputElement>('reader-scrubber');
    this.pageLabel = getEl<HTMLElement>('reader-page-label');
    this.jumpForm = getEl<HTMLFormElement>('reader-jump-form');
    this.pageInput = getEl<HTMLInputElement>('reader-page-input');

    this.toolButtons = Array.from(
      this.root.querySelectorAll<HTMLButtonElement>('[data-ink-tool]'),
    );
    this.undoBtn = getEl<HTMLButtonElement>('reader-undo-btn');
    this.redoBtn = getEl<HTMLButtonElement>('reader-redo-btn');
    this.loupeBtn = getEl<HTMLButtonElement>('reader-loupe-btn');

    this.searchTrigger = getEl<HTMLButtonElement>('btn-reader-search');
    this.bookmarksTrigger = getEl<HTMLButtonElement>('btn-reader-bookmarks');
    this.exportBtn = getEl<HTMLButtonElement>('btn-reader-export');

    this.searchPopover = getEl<HTMLElement>('search-popover');
    this.searchPopoverClose = getEl<HTMLButtonElement>('search-popover-close');
    this.searchForm = getEl<HTMLFormElement>('reader-search-form');
    this.searchInput = getEl<HTMLInputElement>('reader-search-input');
    this.searchStatus = getEl<HTMLElement>('reader-search-status');
    this.searchResults = getEl<HTMLElement>('reader-search-results');

    this.bookmarksPopover = getEl<HTMLElement>('bookmarks-popover');
    this.bookmarksPopoverClose = getEl<HTMLButtonElement>('bookmarks-popover-close');
    this.toggleBookmarkBtn = getEl<HTMLButtonElement>('btn-toggle-bookmark');
    this.bookmarksList = getEl<HTMLElement>('bookmarks-list');

    this.bindEvents();
  }

  private bindEvents(): void {
    this.backBtn.addEventListener('click', () => this.handlers.onClose());
    this.prevBtn.addEventListener('click', () => this.handlers.onPrevSpread());
    this.nextBtn.addEventListener('click', () => this.handlers.onNextSpread());
    this.pageTrigger.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setGotoOpen(!this.gotoOpen);
    });

    this.zoomOutBtn.addEventListener('click', () => this.stepZoom(-ZOOM_STEP));
    this.zoomInBtn.addEventListener('click', () => this.stepZoom(ZOOM_STEP));
    this.zoomResetBtn.addEventListener('click', () => this.applyZoom(1.0));

    for (const btn of this.toolButtons) {
      btn.addEventListener('click', () => {
        const tool = (btn.dataset.inkTool ?? 'none') as InkTool;
        const next: InkTool = this.activeInkTool === tool ? 'none' : tool;
        this.setInkTool(next);
        this.handlers.onInkToolChange(next);
      });
    }

    this.undoBtn.addEventListener('click', () => this.handlers.onUndoInk());
    this.redoBtn.addEventListener('click', () => this.handlers.onRedoInk());

    this.loupeBtn.addEventListener('click', () => {
      const next = !this.loupeEnabled;
      this.setLoupeEnabled(next);
      this.handlers.onLoupeToggle(next);
    });

    this.searchTrigger.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setSearchOpen(!this.searchOpen);
    });
    this.searchPopoverClose.addEventListener('click', () => this.setSearchOpen(false));

    this.searchForm.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.runSearch();
    });

    this.bookmarksTrigger.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setBookmarksOpen(!this.bookmarksOpen);
    });
    this.bookmarksPopoverClose.addEventListener('click', () => this.setBookmarksOpen(false));

    this.toggleBookmarkBtn.addEventListener('click', () => {
      void this.handlers.onToggleBookmark(this.currentLeftPage);
    });

    this.exportBtn.addEventListener('click', () => {
      void this.handlers.onExportPdf();
    });

    this.typesetSelect.addEventListener('change', () => {
      this.handlers.onTypesetStyleChange(this.typesetSelect.value as TypesetStyleId);
    });

    const handleScrub = () => {
      const target = Math.max(1, Math.min(this.pageCount, Number(this.scrubber.value) || 1));
      if (target !== this.lastRequestedPage) {
        this.lastRequestedPage = target;
        this.handlers.onGoToPage(target);
      }
    };

    this.scrubber.addEventListener('input', handleScrub);
    this.scrubber.addEventListener('change', handleScrub);

    this.jumpForm.addEventListener('submit', (e) => {
      e.preventDefault();
      this.submitPageInput();
    });

    this.pageInput.addEventListener('change', () => {
      this.submitPageInput();
    });

    window.addEventListener('pointermove', () => this.bumpHudActivity());
    window.addEventListener('pointerdown', () => this.bumpHudActivity());
    window.addEventListener('keydown', () => this.bumpHudActivity());

    window.addEventListener('pointerdown', (e) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (
        this.searchOpen &&
        !this.searchPopover.contains(target) &&
        !this.searchTrigger.contains(target)
      ) {
        this.setSearchOpen(false);
      }
      if (
        this.bookmarksOpen &&
        !this.bookmarksPopover.contains(target) &&
        !this.bookmarksTrigger.contains(target)
      ) {
        this.setBookmarksOpen(false);
      }
      if (
        this.gotoOpen &&
        !this.gotoPopover.contains(target) &&
        !this.pageTrigger.contains(target)
      ) {
        this.setGotoOpen(false);
      }
    });

    window.addEventListener('keydown', (e) => {
      if (e.defaultPrevented || !this.visible) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        this.setSearchOpen(true);
        return;
      }

      const target = e.target as HTMLElement | null;
      const isTextInput =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement;

      if (e.key === 'Escape') {
        e.preventDefault();
        if (this.searchOpen || this.bookmarksOpen || this.gotoOpen) {
          this.closePopovers();
          return;
        }
        if (isTextInput && target instanceof HTMLElement) {
          target.blur();
        }
        this.handlers.onClose();
        return;
      }

      if (isTextInput) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          this.handlers.onRedoInk();
        } else {
          this.handlers.onUndoInk();
        }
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
          if (this.isRtl) {
            this.handlers.onPrevSpread();
          } else {
            this.handlers.onNextSpread();
          }
          break;
        case 'ArrowLeft':
          e.preventDefault();
          if (this.isRtl) {
            this.handlers.onNextSpread();
          } else {
            this.handlers.onPrevSpread();
          }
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

  private async runSearch(): Promise<void> {
    const query = this.searchInput.value.trim();
    if (!query) {
      this.searchStatus.textContent = 'Enter a word to search this book.';
      this.searchResults.innerHTML = '';
      return;
    }

    this.searchStatus.textContent = `Searching for "${query}"…`;
    this.searchResults.innerHTML = '';

    try {
      const hits = await this.handlers.onSearch(query);
      if (hits.length === 0) {
        this.searchStatus.textContent = `No matches found for "${query}".`;
        return;
      }

      this.searchStatus.textContent = `${hits.length} ${hits.length === 1 ? 'match' : 'matches'} found`;
      for (const hit of hits) {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'search-hit-item';

        const pageEl = document.createElement('span');
        pageEl.className = 'search-hit-page';
        pageEl.textContent = `Page ${hit.page}`;

        const snippetEl = document.createElement('span');
        snippetEl.className = 'search-hit-snippet';
        this.renderHighlightedSnippet(snippetEl, hit.snippet, query);

        item.appendChild(pageEl);
        item.appendChild(snippetEl);
        item.addEventListener('click', () => {
          this.handlers.onGoToPage(hit.page);
          this.setSearchOpen(false);
        });
        this.searchResults.appendChild(item);
      }
    } catch (err) {
      this.searchStatus.textContent = `Search failed: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  private renderHighlightedSnippet(container: HTMLElement, snippet: string, query: string): void {
    const lowerSnippet = snippet.toLowerCase();
    const lowerQuery = query.toLowerCase();
    const idx = lowerSnippet.indexOf(lowerQuery);
    if (idx === -1) {
      container.textContent = snippet;
      return;
    }

    const before = snippet.slice(0, idx);
    const match = snippet.slice(idx, idx + query.length);
    const after = snippet.slice(idx + query.length);

    if (before) container.appendChild(document.createTextNode(before));
    const mark = document.createElement('mark');
    mark.textContent = match;
    container.appendChild(mark);
    if (after) container.appendChild(document.createTextNode(after));
  }

  private bumpHudActivity(): void {
    if (!this.visible) return;
    this.root.classList.remove('hud-dimmed');
    this.scheduleHudDim();
  }

  private scheduleHudDim(): void {
    if (this.idleTimer !== null) {
      window.clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    if (!this.visible) return;
    this.idleTimer = window.setTimeout(() => {
      if (!this.visible) return;
      const atmosphereOpen = !document
        .getElementById('atmosphere-popover')
        ?.classList.contains('hidden');
      if (
        this.searchOpen ||
        this.bookmarksOpen ||
        this.gotoOpen ||
        atmosphereOpen ||
        this.activeInkTool !== 'none'
      ) {
        return;
      }
      this.root.classList.add('hud-dimmed');
    }, 4000);
  }

  private setSearchOpen(open: boolean): void {
    this.searchOpen = open;
    if (open) {
      this.setBookmarksOpen(false);
      this.setGotoOpen(false);
    }
    this.searchPopover.classList.toggle('hidden', !open);
    this.searchPopover.setAttribute('aria-hidden', open ? 'false' : 'true');
    this.searchTrigger.classList.toggle('active', open);
    this.searchTrigger.setAttribute('aria-expanded', open ? 'true' : 'false');
    this.bumpHudActivity();
    if (open) {
      requestAnimationFrame(() => {
        this.searchInput.focus();
        this.searchInput.select();
      });
    }
  }

  private setBookmarksOpen(open: boolean): void {
    this.bookmarksOpen = open;
    if (open) {
      this.setSearchOpen(false);
      this.setGotoOpen(false);
    }
    this.bookmarksPopover.classList.toggle('hidden', !open);
    this.bookmarksPopover.setAttribute('aria-hidden', open ? 'false' : 'true');
    this.bookmarksTrigger.classList.toggle('active', open);
    this.bookmarksTrigger.setAttribute('aria-expanded', open ? 'true' : 'false');
    this.bumpHudActivity();
  }

  private setGotoOpen(open: boolean): void {
    this.gotoOpen = open;
    if (open) {
      this.setSearchOpen(false);
      this.setBookmarksOpen(false);
    }
    this.gotoPopover.classList.toggle('hidden', !open);
    this.gotoPopover.setAttribute('aria-hidden', open ? 'false' : 'true');
    this.pageTrigger.classList.toggle('active', open);
    this.pageTrigger.setAttribute('aria-expanded', open ? 'true' : 'false');
    this.bumpHudActivity();
  }

  closePopovers(): void {
    this.setSearchOpen(false);
    this.setBookmarksOpen(false);
    this.setGotoOpen(false);
  }

  private submitPageInput(): void {
    const parsed = Number.parseInt(this.pageInput.value, 10);
    if (!Number.isFinite(parsed)) return;
    const clamped = Math.max(1, Math.min(this.pageCount, parsed));
    this.pageInput.value = String(clamped);
    this.pageInput.blur();
    this.lastRequestedPage = clamped;
    this.handlers.onGoToPage(clamped);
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

  show(
    book: Book,
    options?: { isTypeset?: boolean; typesetStyle?: TypesetStyleId },
  ): void {
    this.visible = true;
    this.isRtl = Boolean(book.rtl);
    this.titleEl.textContent = book.title;
    this.authorEl.textContent = book.author || '';
    this.authorEl.classList.toggle('hidden', !book.author);
    this.rtlBadge.classList.toggle('hidden', !this.isRtl);
    this.scrubber.dir = this.isRtl ? 'rtl' : 'ltr';

    const isTypeset = Boolean(options?.isTypeset);
    this.typesetSelect.classList.toggle('hidden', !isTypeset);
    if (isTypeset) {
      this.typesetSelect.value = options?.typesetStyle ?? (this.isRtl ? 'arabic' : 'classic');
    }

    const startPage = Math.max(1, Math.min(book.pageCount, book.currentPage || 1));
    const rightPage = startPage + 1 <= book.pageCount ? startPage + 1 : null;
    this.setSpread(startPage, rightPage, book.pageCount);
    this.setZoom(1.0);
    this.setInkTool('none');
    this.setInkHistory({ canUndo: false, canRedo: false });
    this.setLoupeEnabled(false);
    this.searchInput.value = '';
    this.searchResults.innerHTML = '';
    this.searchStatus.textContent = 'Enter a word to search this book.';
    this.closePopovers();

    this.root.classList.remove('hidden');
    this.root.classList.remove('hud-dimmed');
    this.root.setAttribute('aria-hidden', 'false');
    this.scheduleHudDim();
  }

  hide(): void {
    this.visible = false;
    if (this.idleTimer !== null) {
      window.clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    this.closePopovers();
    this.root.classList.remove('hud-dimmed');
    this.root.classList.add('hidden');
    this.root.setAttribute('aria-hidden', 'true');
  }

  isVisible(): boolean {
    return this.visible;
  }

  setSpread(leftPage: number, rightPage: number | null, pageCount: number): void {
    this.pageCount = Math.max(1, pageCount);
    this.currentLeftPage = leftPage;
    this.lastRequestedPage = leftPage;

    this.scrubber.min = '1';
    this.scrubber.max = String(this.pageCount);
    this.scrubber.value = String(leftPage);

    this.pageInput.min = '1';
    this.pageInput.max = String(this.pageCount);
    if (document.activeElement !== this.pageInput) {
      this.pageInput.value = String(leftPage);
    }

    this.pageLabel.textContent = rightPage
      ? `Pages ${leftPage}–${rightPage} of ${this.pageCount}`
      : `Page ${leftPage} of ${this.pageCount}`;
    this.pageTrigger.textContent = rightPage ? `${leftPage}–${rightPage}` : `${leftPage}`;

    this.prevBtn.disabled = leftPage <= 1;
    this.nextBtn.disabled = rightPage === null || rightPage >= this.pageCount;
    this.syncBookmarkButton();
  }

  setZoom(zoom: number): void {
    const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
    this.currentZoom = clamped;
    this.zoomResetBtn.textContent = `${Math.round(clamped * 100)}%`;
    this.zoomOutBtn.disabled = clamped <= MIN_ZOOM + 0.01;
    this.zoomInBtn.disabled = clamped >= MAX_ZOOM - 0.01;
  }

  setInkTool(tool: InkTool): void {
    this.activeInkTool = tool;
    for (const btn of this.toolButtons) {
      const isMatch = btn.dataset.inkTool === tool;
      btn.classList.toggle('active', isMatch);
      btn.setAttribute('aria-pressed', isMatch ? 'true' : 'false');
    }
    this.bumpHudActivity();
  }

  setInkHistory(state: { canUndo: boolean; canRedo: boolean }): void {
    this.undoBtn.disabled = !state.canUndo;
    this.redoBtn.disabled = !state.canRedo;
  }

  setLoupeEnabled(enabled: boolean): void {
    this.loupeEnabled = enabled;
    this.loupeBtn.classList.toggle('active', enabled);
    this.loupeBtn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
  }

  setExportBusy(busy: boolean): void {
    this.exportBtn.disabled = busy;
    this.exportBtn.title = busy ? 'Exporting PDF…' : 'Export annotated PDF';
  }

  setBookmarks(bookmarks: Bookmark[]): void {
    this.bookmarks = [...bookmarks].sort((a, b) => a.page - b.page || a.createdAt - b.createdAt);
    this.syncBookmarkButton();

    this.bookmarksList.innerHTML = '';
    if (this.bookmarks.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'bookmark-empty';
      empty.textContent = 'No bookmarks yet for this volume.';
      this.bookmarksList.appendChild(empty);
      return;
    }

    for (const bm of this.bookmarks) {
      const row = document.createElement('div');
      row.className = 'bookmark-row';

      const jumpBtn = document.createElement('button');
      jumpBtn.type = 'button';
      jumpBtn.className = 'bookmark-jump-btn';

      const badge = document.createElement('span');
      badge.className = 'bookmark-page-badge';
      badge.textContent = `p. ${bm.page}`;

      const label = document.createElement('span');
      label.textContent = bm.label || `Page ${bm.page}`;

      jumpBtn.appendChild(badge);
      jumpBtn.appendChild(label);
      jumpBtn.addEventListener('click', () => {
        this.handlers.onGoToPage(bm.page);
        this.setBookmarksOpen(false);
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'icon-btn';
      delBtn.title = 'Remove bookmark';
      delBtn.setAttribute('aria-label', `Delete bookmark on page ${bm.page}`);
      delBtn.innerHTML = '&times;';
      delBtn.addEventListener('click', () => {
        void this.handlers.onDeleteBookmark(bm.id);
      });

      row.appendChild(jumpBtn);
      row.appendChild(delBtn);
      this.bookmarksList.appendChild(row);
    }
  }

  private syncBookmarkButton(): void {
    const existing = this.bookmarks.find((b) => b.page === this.currentLeftPage);
    this.toggleBookmarkBtn.textContent = existing
      ? `Remove Bookmark (Page ${this.currentLeftPage})`
      : `Bookmark Page ${this.currentLeftPage}`;
  }
}
