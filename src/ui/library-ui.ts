import type { Book, Shelf } from '../bridge';

export type SortMode = 'recent' | 'title' | 'author' | 'pages';

export interface LibraryUIHandlers {
  onAddPdfs: () => void;
  onAddFolder: () => void;
  onWebFilesSelected: (files: FileList) => void;
  onLoadSampleBooks: () => void;
  onSelectShelf: (shelfId: string) => void;
  onCreateShelf: (name: string) => Promise<void>;
  onSortChange: (sort: SortMode) => void;
  onSearchChange: (query: string) => void;
  onMoveBookToShelf: (bookId: string, shelfId: string | null) => Promise<void>;
  onToggleBookRtl: (bookId: string, rtl: boolean) => Promise<void>;
  onDeleteBook: (bookId: string) => Promise<void>;
  onOpenBook: (book: Book) => void;
  onCloseInspector: () => void;
  onClearFilters: () => void;
}

function getEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing required DOM element #${id}`);
  return el as T;
}

export class LibraryUI {
  private readonly handlers: LibraryUIHandlers;

  private readonly hudTop: HTMLElement;
  private readonly hudBottom: HTMLElement;
  private readonly webPdfInput: HTMLInputElement;
  private readonly libraryCount: HTMLElement;
  private readonly btnAddMenu: HTMLButtonElement;
  private readonly addMenuPopover: HTMLElement;
  private readonly btnAddPdfs: HTMLButtonElement;
  private readonly btnAddFolder: HTMLButtonElement;
  private readonly shelfSearchWrap: HTMLElement;
  private readonly btnShelfSearch: HTMLButtonElement;
  private readonly btnArrangeMenu: HTMLButtonElement;
  private readonly arrangePopover: HTMLElement;
  private readonly arrangeClose: HTMLButtonElement;
  private readonly shelfSelect: HTMLSelectElement;
  private readonly btnNewShelf: HTMLButtonElement;
  private readonly sortSelect: HTMLSelectElement;
  private readonly searchInput: HTMLInputElement;

  private readonly emptyState: HTMLElement;
  private readonly emptyTitle: HTMLElement;
  private readonly emptySubtitle: HTMLElement;
  private readonly emptyActions: HTMLElement;
  private readonly emptyFilterActions: HTMLElement;
  private readonly emptyBtnSamples: HTMLButtonElement;
  private readonly emptyBtnPdfs: HTMLButtonElement;
  private readonly emptyBtnFolder: HTMLButtonElement;
  private readonly emptyBtnClear: HTMLButtonElement;

  private readonly inspector: HTMLElement;
  private readonly inspectorClose: HTMLButtonElement;
  private readonly inspectorCover: HTMLElement;
  private readonly inspectorTitle: HTMLElement;
  private readonly inspectorAuthor: HTMLElement;
  private readonly inspectorPages: HTMLElement;
  private readonly inspectorFormat: HTMLElement;
  private readonly inspectorRtlBtn: HTMLButtonElement;
  private readonly inspectorShelfSelect: HTMLSelectElement;
  private readonly inspectorOpenBtn: HTMLButtonElement;
  private readonly inspectorDeleteBtn: HTMLButtonElement;

  private readonly shelfModal: HTMLElement;
  private readonly shelfModalForm: HTMLFormElement;
  private readonly shelfNameInput: HTMLInputElement;
  private readonly shelfModalCancel: HTMLButtonElement;

  private readonly hoverTooltip: HTMLElement;
  private readonly hoverTitle: HTMLElement;
  private readonly hoverAuthor: HTMLElement;

  private readonly statusLine: HTMLElement;
  private readonly toastContainer: HTMLElement;

  private currentBook: Book | null = null;
  private shelves: Shelf[] = [];
  private shelfModeVisible = true;
  private addMenuOpen = false;
  private arrangeOpen = false;
  private searchExpanded = false;
  private lastCounts = { total: 0, visible: 0, hasFilter: false };

  constructor(handlers: LibraryUIHandlers) {
    this.handlers = handlers;

    this.hudTop = getEl<HTMLElement>('hud-top');
    this.hudBottom = getEl<HTMLElement>('hud-bottom');
    this.webPdfInput = getEl<HTMLInputElement>('web-file-input');
    this.libraryCount = getEl<HTMLElement>('library-count');
    this.btnAddMenu = getEl<HTMLButtonElement>('btn-add-menu');
    this.addMenuPopover = getEl<HTMLElement>('add-menu-popover');
    this.btnAddPdfs = getEl<HTMLButtonElement>('btn-add-pdfs');
    this.btnAddFolder = getEl<HTMLButtonElement>('btn-add-folder');
    this.shelfSearchWrap = getEl<HTMLElement>('shelf-search-wrap');
    this.btnShelfSearch = getEl<HTMLButtonElement>('btn-shelf-search');
    this.btnArrangeMenu = getEl<HTMLButtonElement>('btn-arrange-menu');
    this.arrangePopover = getEl<HTMLElement>('arrange-popover');
    this.arrangeClose = getEl<HTMLButtonElement>('arrange-close');
    this.shelfSelect = getEl<HTMLSelectElement>('shelf-select');
    this.btnNewShelf = getEl<HTMLButtonElement>('btn-new-shelf');
    this.sortSelect = getEl<HTMLSelectElement>('sort-select');
    this.searchInput = getEl<HTMLInputElement>('search-input');

    this.emptyState = getEl<HTMLElement>('empty-state');
    this.emptyTitle = getEl<HTMLElement>('empty-title');
    this.emptySubtitle = getEl<HTMLElement>('empty-subtitle');
    this.emptyActions = getEl<HTMLElement>('empty-actions');
    this.emptyFilterActions = getEl<HTMLElement>('empty-filter-actions');
    this.emptyBtnSamples = getEl<HTMLButtonElement>('empty-btn-samples');
    this.emptyBtnPdfs = getEl<HTMLButtonElement>('empty-btn-pdfs');
    this.emptyBtnFolder = getEl<HTMLButtonElement>('empty-btn-folder');
    this.emptyBtnClear = getEl<HTMLButtonElement>('empty-btn-clear');

    this.inspector = getEl<HTMLElement>('book-inspector');
    this.inspectorClose = getEl<HTMLButtonElement>('inspector-close');
    this.inspectorCover = getEl<HTMLElement>('inspector-cover');
    this.inspectorTitle = getEl<HTMLElement>('inspector-title');
    this.inspectorAuthor = getEl<HTMLElement>('inspector-author');
    this.inspectorPages = getEl<HTMLElement>('inspector-pages');
    this.inspectorFormat = getEl<HTMLElement>('inspector-format');
    this.inspectorRtlBtn = getEl<HTMLButtonElement>('inspector-rtl-btn');
    this.inspectorShelfSelect = getEl<HTMLSelectElement>('inspector-shelf-select');
    this.inspectorOpenBtn = getEl<HTMLButtonElement>('inspector-open-btn');
    this.inspectorDeleteBtn = getEl<HTMLButtonElement>('inspector-delete-btn');

    this.shelfModal = getEl<HTMLElement>('shelf-modal');
    this.shelfModalForm = getEl<HTMLFormElement>('shelf-modal-form');
    this.shelfNameInput = getEl<HTMLInputElement>('shelf-name-input');
    this.shelfModalCancel = getEl<HTMLButtonElement>('shelf-modal-cancel');

    this.hoverTooltip = getEl<HTMLElement>('hover-tooltip');
    this.hoverTitle = getEl<HTMLElement>('hover-title');
    this.hoverAuthor = getEl<HTMLElement>('hover-author');

    this.statusLine = getEl<HTMLElement>('status-line');
    this.toastContainer = getEl<HTMLElement>('toast-container');

    this.bindEvents();
  }

  private bindEvents(): void {
    this.btnAddMenu.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setAddMenuOpen(!this.addMenuOpen);
    });

    this.btnAddPdfs.addEventListener('click', () => {
      this.setAddMenuOpen(false);
      this.handlers.onAddPdfs();
    });
    this.btnAddFolder.addEventListener('click', () => {
      this.setAddMenuOpen(false);
      this.handlers.onAddFolder();
    });
    this.emptyBtnPdfs.addEventListener('click', () => this.handlers.onAddPdfs());
    this.emptyBtnFolder.addEventListener('click', () => this.handlers.onAddFolder());
    this.emptyBtnSamples.addEventListener('click', () => this.handlers.onLoadSampleBooks());
    this.emptyBtnClear.addEventListener('click', () => this.handlers.onClearFilters());

    this.btnShelfSearch.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.searchExpanded && this.searchInput.value.trim() === '') {
        this.setSearchExpanded(false);
      } else {
        this.setSearchExpanded(true);
      }
    });

    this.searchInput.addEventListener('blur', () => {
      if (this.searchInput.value.trim() === '') {
        this.setSearchExpanded(false);
      }
    });

    this.btnArrangeMenu.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setArrangeOpen(!this.arrangeOpen);
    });
    this.arrangeClose.addEventListener('click', () => this.setArrangeOpen(false));

    this.webPdfInput.addEventListener('change', () => {
      if (this.webPdfInput.files && this.webPdfInput.files.length > 0) {
        this.handlers.onWebFilesSelected(this.webPdfInput.files);
      }
    });

    this.shelfSelect.addEventListener('change', () => {
      this.handlers.onSelectShelf(this.shelfSelect.value);
    });

    this.btnNewShelf.addEventListener('click', () => {
      this.setArrangeOpen(false);
      this.openShelfModal();
    });

    this.sortSelect.addEventListener('change', () => {
      this.handlers.onSortChange(this.sortSelect.value as SortMode);
    });

    this.searchInput.addEventListener('input', () => {
      this.handlers.onSearchChange(this.searchInput.value);
    });

    this.inspectorClose.addEventListener('click', () => {
      this.handlers.onCloseInspector();
    });

    this.inspectorShelfSelect.addEventListener('change', () => {
      if (!this.currentBook) return;
      const val = this.inspectorShelfSelect.value;
      const shelfId = val === '' ? null : val;
      void this.handlers.onMoveBookToShelf(this.currentBook.id, shelfId);
    });

    this.inspectorRtlBtn.addEventListener('click', () => {
      if (!this.currentBook) return;
      void this.handlers.onToggleBookRtl(this.currentBook.id, !this.currentBook.rtl);
    });

    this.inspectorOpenBtn.addEventListener('click', () => {
      if (this.currentBook) {
        this.handlers.onOpenBook(this.currentBook);
      }
    });

    this.inspectorCover.addEventListener('dblclick', () => {
      if (this.currentBook) {
        this.handlers.onOpenBook(this.currentBook);
      }
    });

    this.inspectorDeleteBtn.addEventListener('click', () => {
      if (this.currentBook) {
        void this.handlers.onDeleteBook(this.currentBook.id);
      }
    });

    this.shelfModalCancel.addEventListener('click', () => this.closeShelfModal());
    this.shelfModal.addEventListener('click', (e) => {
      if (e.target === this.shelfModal) this.closeShelfModal();
    });

    this.shelfModalForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = this.shelfNameInput.value.trim();
      if (!name) return;
      this.closeShelfModal();
      void this.handlers.onCreateShelf(name);
    });

    window.addEventListener('pointerdown', (e) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (
        this.addMenuOpen &&
        !this.addMenuPopover.contains(target) &&
        !this.btnAddMenu.contains(target)
      ) {
        this.setAddMenuOpen(false);
      }
      if (
        this.arrangeOpen &&
        !this.arrangePopover.contains(target) &&
        !this.btnArrangeMenu.contains(target)
      ) {
        this.setArrangeOpen(false);
      }
    });

    window.addEventListener('keydown', (e) => {
      if (e.defaultPrevented || !this.shelfModeVisible || e.key !== 'Escape') return;
      if (!this.shelfModal.classList.contains('hidden')) {
        this.closeShelfModal();
        return;
      }
      if (this.addMenuOpen || this.arrangeOpen) {
        this.closeShelfPopovers();
        return;
      }
      if (this.searchExpanded) {
        this.searchInput.blur();
        if (this.searchInput.value.trim() === '') {
          this.setSearchExpanded(false);
        }
        return;
      }
      if (this.currentBook) {
        this.handlers.onCloseInspector();
      }
    });
  }

  private setAddMenuOpen(open: boolean): void {
    this.addMenuOpen = open;
    if (open) this.setArrangeOpen(false);
    this.addMenuPopover.classList.toggle('hidden', !open);
    this.addMenuPopover.setAttribute('aria-hidden', open ? 'false' : 'true');
    this.btnAddMenu.classList.toggle('active', open);
    this.btnAddMenu.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  private setArrangeOpen(open: boolean): void {
    this.arrangeOpen = open;
    if (open) this.setAddMenuOpen(false);
    this.arrangePopover.classList.toggle('hidden', !open);
    this.arrangePopover.setAttribute('aria-hidden', open ? 'false' : 'true');
    this.btnArrangeMenu.classList.toggle('active', open);
    this.btnArrangeMenu.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  private setSearchExpanded(expanded: boolean): void {
    this.searchExpanded = expanded;
    this.shelfSearchWrap.classList.toggle('open', expanded);
    this.btnShelfSearch.classList.toggle('active', expanded);
    this.btnShelfSearch.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    if (expanded) {
      requestAnimationFrame(() => this.searchInput.focus());
    }
  }

  private closeShelfPopovers(): void {
    this.setAddMenuOpen(false);
    this.setArrangeOpen(false);
  }

  openWebFilePicker(): void {
    this.webPdfInput.value = '';
    this.webPdfInput.click();
  }

  private openShelfModal(): void {
    this.shelfNameInput.value = '';
    this.shelfModal.classList.remove('hidden');
    requestAnimationFrame(() => this.shelfNameInput.focus());
  }

  private closeShelfModal(): void {
    this.shelfModal.classList.add('hidden');
  }

  setShelves(shelves: Shelf[], activeShelfId: string): void {
    this.shelves = shelves;

    this.shelfSelect.innerHTML = '';
    const allOpt = document.createElement('option');
    allOpt.value = 'all';
    allOpt.textContent = 'All Shelves';
    this.shelfSelect.appendChild(allOpt);

    for (const shelf of shelves) {
      const opt = document.createElement('option');
      opt.value = shelf.id;
      opt.textContent = shelf.name;
      this.shelfSelect.appendChild(opt);
    }

    const validActive =
      activeShelfId === 'all' || shelves.some((s) => s.id === activeShelfId);
    this.shelfSelect.value = validActive ? activeShelfId : 'all';

    if (this.currentBook) {
      this.renderInspectorShelfOptions(this.currentBook.shelfId);
    }
  }

  setShelfModeVisible(visible: boolean): void {
    this.shelfModeVisible = visible;
    this.hudTop.classList.toggle('hidden', !visible);
    this.hudBottom.classList.toggle('hidden', !visible);
    if (!visible) {
      this.emptyState.classList.add('hidden');
      this.hoverTooltip.classList.remove('visible');
      this.setInspectedBook(null);
      this.closeShelfModal();
      this.closeShelfPopovers();
    } else {
      this.setBookCounts(
        this.lastCounts.total,
        this.lastCounts.visible,
        this.lastCounts.hasFilter,
      );
    }
  }

  setBookCounts(totalCount: number, visibleCount: number, hasActiveFilter: boolean): void {
    this.lastCounts = { total: totalCount, visible: visibleCount, hasFilter: hasActiveFilter };
    this.libraryCount.textContent = String(totalCount);

    if (!this.shelfModeVisible || visibleCount > 0) {
      this.emptyState.classList.add('hidden');
      return;
    }

    this.emptyState.classList.remove('hidden');

    if (totalCount === 0) {
      this.emptyTitle.textContent = 'Your bookshelf is quiet';
      this.emptySubtitle.textContent =
        'Import PDFs from your computer, scan a folder, or explore the 3D shelf with a curated sample collection.';
      this.emptyActions.classList.remove('hidden');
      this.emptyFilterActions.classList.add('hidden');
    } else if (hasActiveFilter) {
      this.emptyTitle.textContent = 'No matching volumes';
      this.emptySubtitle.textContent =
        'No books match your current shelf or search filter.';
      this.emptyActions.classList.add('hidden');
      this.emptyFilterActions.classList.remove('hidden');
    }
  }

  setInspectedBook(book: Book | null): void {
    this.currentBook = book;

    if (!book) {
      this.inspector.classList.remove('open');
      this.inspector.setAttribute('aria-hidden', 'true');
      document.body.classList.remove('inspector-open');
      return;
    }

    this.inspectorTitle.textContent = book.title;
    this.inspectorAuthor.textContent = book.author || 'Unknown author';
    this.inspectorPages.textContent = `${book.pageCount} ${book.pageCount === 1 ? 'page' : 'pages'}`;
    this.inspectorFormat.textContent = book.format.toUpperCase();
    this.inspectorRtlBtn.textContent = book.rtl ? 'RTL · عربي' : 'LTR';
    this.inspectorRtlBtn.classList.toggle('active', Boolean(book.rtl));

    this.inspectorCover.innerHTML = '';
    if (book.coverData) {
      const img = document.createElement('img');
      img.src = book.coverData;
      img.alt = `Cover of ${book.title}`;
      this.inspectorCover.appendChild(img);
    } else {
      const fallback = document.createElement('div');
      fallback.className = 'cover-fallback';
      fallback.style.background = `linear-gradient(155deg, ${book.spineColor}, #1e1915)`;
      if (book.rtl) {
        fallback.dir = 'rtl';
        fallback.style.borderLeft = 'none';
        fallback.style.borderRight = '10px solid rgba(0, 0, 0, 0.22)';
      }

      const titleEl = document.createElement('div');
      titleEl.className = 'cover-fallback-title';
      titleEl.textContent = book.title;

      const authorEl = document.createElement('div');
      authorEl.className = 'cover-fallback-author';
      authorEl.textContent = book.author || 'Hardcover Edition';

      fallback.appendChild(titleEl);
      fallback.appendChild(authorEl);
      this.inspectorCover.appendChild(fallback);
    }

    this.renderInspectorShelfOptions(book.shelfId);
    this.inspector.classList.add('open');
    this.inspector.setAttribute('aria-hidden', 'false');
    document.body.classList.add('inspector-open');
  }

  private renderInspectorShelfOptions(selectedShelfId: string | null): void {
    this.inspectorShelfSelect.innerHTML = '';

    const noneOpt = document.createElement('option');
    noneOpt.value = '';
    noneOpt.textContent = 'Unassigned';
    this.inspectorShelfSelect.appendChild(noneOpt);

    for (const shelf of this.shelves) {
      const opt = document.createElement('option');
      opt.value = shelf.id;
      opt.textContent = shelf.name;
      this.inspectorShelfSelect.appendChild(opt);
    }

    this.inspectorShelfSelect.value = selectedShelfId ?? '';
  }

  setHoveredBook(book: Book | null): void {
    if (!book) {
      this.hoverTooltip.classList.remove('visible');
      return;
    }

    this.hoverTitle.textContent = book.title;
    this.hoverAuthor.textContent = book.author
      ? `${book.author} · ${book.pageCount}p`
      : `${book.pageCount} pages`;
    this.hoverTooltip.classList.add('visible');
  }

  setStatus(text: string): void {
    this.statusLine.textContent = text;
  }

  setBusy(busy: boolean, message?: string): void {
    this.btnAddPdfs.disabled = busy;
    this.btnAddFolder.disabled = busy;
    this.emptyBtnSamples.disabled = busy;
    this.emptyBtnPdfs.disabled = busy;
    this.emptyBtnFolder.disabled = busy;
    if (message) {
      this.setStatus(message);
    }
  }

  resetFilterControls(): void {
    this.shelfSelect.value = 'all';
    this.searchInput.value = '';
    this.setSearchExpanded(false);
  }

  showToast(message: string, variant: 'info' | 'error' = 'info'): void {
    const toast = document.createElement('div');
    toast.className = variant === 'error' ? 'toast toast-error' : 'toast';
    toast.textContent = message;
    this.toastContainer.appendChild(toast);

    window.setTimeout(() => {
      toast.style.transition = 'opacity 180ms ease, transform 180ms ease';
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(6px)';
      window.setTimeout(() => toast.remove(), 200);
    }, 3200);
  }
}
