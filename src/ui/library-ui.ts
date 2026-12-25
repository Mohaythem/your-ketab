import type { Book, Shelf } from '../bridge';
import { ICON, nameIt } from './icons';
import { spineSize } from './ui-pictures';
import {
  $,
  choose,
  closeAllPopovers,
  closeOtherPopovers,
  closeSlidePanel,
  esc,
  getPanelMode,
  openSlidePanel,
  placePop,
  registerPopover,
  searchField,
  showToast as sharedShowToast,
  typing,
} from './ui-common';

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
  onSelectBook: (book: Book) => void;
  onMoveBookToShelf: (bookId: string, shelfId: string | null) => Promise<void>;
  onToggleBookRtl: (bookId: string, rtl: boolean) => Promise<void>;
  onDeleteBook: (bookId: string) => Promise<void>;
  onOpenBook: (book: Book) => void;
  onCloseInspector: () => void;
  onClearFilters: () => void;
  onReaderNowClick?: () => void;
  onReaderFindClick?: () => void;
  onReaderDetailsClick?: () => void;
  onReaderExportPdf?: () => void;
}

const ORDER_ITEMS: ReadonlyArray<{ key: SortMode; label: string }> = [
  { key: 'recent', label: 'Recent' },
  { key: 'title', label: 'Title' },
  { key: 'author', label: 'Author' },
  { key: 'pages', label: 'Pages' },
];

export class LibraryUI {
  private readonly handlers: LibraryUIHandlers;

  private readonly fileInput: HTMLInputElement;
  private readonly folderInput: HTMLInputElement;
  private readonly nowBtn: HTMLButtonElement;
  private readonly findBtn: HTMLButtonElement;
  private readonly sortBtn: HTMLButtonElement;
  private readonly barName: HTMLButtonElement;
  private readonly detailsBtn: HTMLButtonElement;
  private readonly addBtn: HTMLButtonElement;
  private readonly settingsBtn: HTMLButtonElement;

  private readonly emptySection: HTMLElement;
  private readonly emptyAddBtn: HTMLButtonElement;
  private readonly emptyFolderBtn: HTMLButtonElement;
  private readonly emptySamplesBtn: HTMLButtonElement;

  private readonly addMenu: HTMLElement;
  private readonly addFilesBtn: HTMLButtonElement;
  private readonly addFolderBtn: HTMLButtonElement;

  private readonly arrangePop: HTMLElement;
  private readonly apGroup: HTMLElement;
  private readonly apOrder: HTMLElement;
  private readonly apShelves: HTMLElement;

  private readonly panel: HTMLElement;
  private readonly panelBody: HTMLElement;
  private readonly panelClose: HTMLButtonElement;

  private books: Book[] = [];
  private shelves: Shelf[] = [];
  private activeShelfId = 'all';
  private sortMode: SortMode = 'recent';
  private currentBook: Book | null = null;
  private hoveredBook: Book | null = null;
  private shelfModeVisible = true;
  private runtimeStatus = '';

  constructor(handlers: LibraryUIHandlers) {
    this.handlers = handlers;

    this.fileInput = $<HTMLInputElement>('file-input');
    this.folderInput = $<HTMLInputElement>('folder-input');
    this.nowBtn = $<HTMLButtonElement>('now-btn');
    this.findBtn = $<HTMLButtonElement>('find-btn');
    this.sortBtn = $<HTMLButtonElement>('sort-btn');
    this.barName = $<HTMLButtonElement>('bar-name');
    this.detailsBtn = $<HTMLButtonElement>('details-btn');
    this.addBtn = $<HTMLButtonElement>('add-btn');
    this.settingsBtn = $<HTMLButtonElement>('settings-btn');

    this.emptySection = $<HTMLElement>('empty');
    this.emptyAddBtn = $<HTMLButtonElement>('empty-add');
    this.emptyFolderBtn = $<HTMLButtonElement>('empty-folder');
    this.emptySamplesBtn = $<HTMLButtonElement>('empty-samples');

    this.addMenu = $<HTMLElement>('add-menu');
    this.addFilesBtn = $<HTMLButtonElement>('add-files');
    this.addFolderBtn = $<HTMLButtonElement>('add-folder-btn');

    this.arrangePop = $<HTMLElement>('arrange-pop');
    this.apGroup = $<HTMLElement>('ap-group');
    this.apOrder = $<HTMLElement>('ap-order');
    this.apShelves = $<HTMLElement>('ap-shelves');

    this.panel = $<HTMLElement>('panel');
    this.panelBody = $<HTMLElement>('panel-body');
    this.panelClose = $<HTMLButtonElement>('panel-close');

    registerPopover('add-menu', () => this.setAddMenuOpen(false));
    registerPopover('arrange-pop', () => this.setArrangeOpen(false));

    this.buildArrangeOrder();
    this.bindEvents();
  }

  private buildArrangeOrder(): void {
    this.apOrder.insertAdjacentHTML(
      'beforeend',
      ORDER_ITEMS.map(
        (o) =>
          `<button type="button" role="radio" data-order="${o.key}" aria-checked="false">${ICON.check}<span>${esc(o.label)}</span></button>`,
      ).join(''),
    );
  }

  private bindEvents(): void {
    this.addBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setAddMenuOpen(this.addMenu.hidden);
    });

    this.addFilesBtn.addEventListener('click', () => {
      this.setAddMenuOpen(false);
      this.handlers.onAddPdfs();
    });

    this.addFolderBtn.addEventListener('click', () => {
      this.setAddMenuOpen(false);
      this.handlers.onAddFolder();
    });

    this.emptyAddBtn.addEventListener('click', () => this.handlers.onAddPdfs());
    this.emptyFolderBtn.addEventListener('click', () => this.handlers.onAddFolder());
    this.emptySamplesBtn.addEventListener('click', () => this.handlers.onLoadSampleBooks());

    this.fileInput.addEventListener('change', () => {
      if (this.fileInput.files && this.fileInput.files.length > 0) {
        this.handlers.onWebFilesSelected(this.fileInput.files);
      }
    });

    this.folderInput.addEventListener('change', () => {
      if (this.folderInput.files && this.folderInput.files.length > 0) {
        this.handlers.onWebFilesSelected(this.folderInput.files);
      }
    });

    this.sortBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setArrangeOpen(this.arrangePop.hidden);
    });

    this.apOrder.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-order]');
      if (!btn || !btn.dataset.order) return;
      this.sortMode = btn.dataset.order as SortMode;
      this.handlers.onSortChange(this.sortMode);
      this.syncArrangePop();
    });

    this.apGroup.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-shelf]');
      if (!btn || btn.dataset.shelf === undefined) return;
      this.handlers.onSelectShelf(btn.dataset.shelf);
      this.setArrangeOpen(false);
    });

    this.nowBtn.addEventListener('click', () => {
      if (!this.shelfModeVisible) {
        this.handlers.onReaderNowClick?.();
        return;
      }
      if (getPanelMode() === 'index') {
        closeSlidePanel();
      } else {
        this.openAllBooksPanel(false);
      }
    });

    this.findBtn.addEventListener('click', () => {
      if (!this.shelfModeVisible) {
        this.handlers.onReaderFindClick?.();
        return;
      }
      this.openAllBooksPanel(true);
    });

    this.detailsBtn.addEventListener('click', () => {
      if (!this.shelfModeVisible) {
        this.handlers.onReaderDetailsClick?.();
        return;
      }
      if (getPanelMode() === 'details') {
        this.handlers.onCloseInspector();
        return;
      }
      const target = this.currentBook ?? this.books[0] ?? null;
      if (target) {
        this.openBookDetailsPanel(target, false);
      }
    });

    this.settingsBtn.addEventListener('click', () => {
      if (getPanelMode() === 'settings') {
        closeSlidePanel();
      } else {
        this.openSettingsPanel();
      }
    });

    this.barName.addEventListener('click', () => {
      if (!this.shelfModeVisible) {
        this.handlers.onReaderNowClick?.();
        return;
      }
      this.openAllBooksPanel(false);
    });

    this.panelClose.addEventListener('click', () => {
      const wasDetails = getPanelMode() === 'details';
      closeSlidePanel();
      if (wasDetails && this.shelfModeVisible) {
        this.handlers.onCloseInspector();
      }
    });

    this.panelBody.addEventListener(
      'scroll',
      () => {
        this.panel.toggleAttribute('data-scrolled', this.panelBody.scrollTop > 12);
      },
      { passive: true },
    );

    this.panel.addEventListener('keydown', (e) => {
      const target = e.target as HTMLElement | null;
      if (e.key !== 'Escape' && target?.matches('input, select')) {
        e.stopPropagation();
      }
    });

    window.addEventListener('pointerdown', (e) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (!this.addMenu.hidden && !this.addMenu.contains(target) && !this.addBtn.contains(target)) {
        this.setAddMenuOpen(false);
      }
      if (
        !this.arrangePop.hidden &&
        !this.arrangePop.contains(target) &&
        !this.sortBtn.contains(target)
      ) {
        this.setArrangeOpen(false);
      }
    });

    window.addEventListener('keydown', (e) => {
      if (e.defaultPrevented || !this.shelfModeVisible || e.key !== 'Escape') return;
      if (closeAllPopovers()) return;
      if (getPanelMode()) {
        const wasDetails = getPanelMode() === 'details';
        closeSlidePanel();
        if (wasDetails) this.handlers.onCloseInspector();
      }
    });

    window.addEventListener('resize', () => {
      if (!this.addMenu.hidden) placePop(this.addMenu, this.addBtn);
      if (!this.arrangePop.hidden) placePop(this.arrangePop, this.sortBtn);
    });
  }

  private setAddMenuOpen(open: boolean): void {
    if (open) closeOtherPopovers('add-menu');
    this.addMenu.hidden = !open;
    this.addBtn.setAttribute('aria-expanded', String(open));
    if (open) placePop(this.addMenu, this.addBtn);
  }

  private setArrangeOpen(open: boolean): void {
    if (open) closeOtherPopovers('arrange-pop');
    this.arrangePop.hidden = !open;
    this.sortBtn.setAttribute('aria-expanded', String(open));
    if (open) {
      this.syncArrangePop();
      placePop(this.arrangePop, this.sortBtn);
    }
  }

  private syncArrangePop(): void {
    // Shelf filter list
    const shelfItems = [
      { id: 'all', name: 'All Shelves' },
      ...this.shelves.map((s) => ({ id: s.id, name: s.name })),
    ];
    this.apGroup.innerHTML =
      `<h3>Shelf</h3>` +
      shelfItems
        .map(
          (s) =>
            `<button type="button" role="radio" data-shelf="${esc(s.id)}" aria-checked="${s.id === this.activeShelfId}">${ICON.check}<span>${esc(s.name)}</span></button>`,
        )
        .join('');

    choose(this.apOrder, 'order', this.sortMode);

    // Inline new-shelf creation bar
    this.apShelves.hidden = false;
    this.apShelves.innerHTML = `<div class="card with"><input id="ap-new-shelf" placeholder="New shelf" aria-label="Name of a new shelf" autocomplete="off" enterkeyhint="done"><button type="button" class="ib" data-add aria-label="Create shelf">${ICON.plus}</button></div>`;

    const input = document.getElementById('ap-new-shelf') as HTMLInputElement | null;
    const addBtn = this.apShelves.querySelector<HTMLButtonElement>('[data-add]');
    const submitShelf = () => {
      if (!input) return;
      const name = input.value.trim();
      if (!name) {
        input.focus();
        return;
      }
      input.value = '';
      void this.handlers.onCreateShelf(name).then(() => {
        if (!this.arrangePop.hidden) this.syncArrangePop();
      });
    };
    if (input) typing(input, submitShelf);
    addBtn?.addEventListener('click', submitShelf);

    placePop(this.arrangePop, this.sortBtn);
  }

  openAllBooksPanel(focusSearch: boolean): void {
    const countLabel = `${this.books.length} ${this.books.length === 1 ? 'book' : 'books'}`;
    const listHtml =
      this.books.length === 0
        ? `<p class="quiet" style="margin-top:20px">Your shelf is quiet. Add PDF, EPUB, TXT, or Markdown books to begin.</p>`
        : `<ul class="rows books">${this.books
            .map((b) => {
              const s = spineSize(b.pageCount, b.aspect);
              const pct = b.pageCount > 0 ? Math.min(100, Math.round((b.currentPage / b.pageCount) * 100)) : 0;
              const isHere = this.currentBook?.id === b.id;
              return `<li><button type="button" data-id="${esc(b.id)}" class="${isHere ? 'here' : ''}"><span class="sp" aria-hidden="true"><i class="cloth" style="--w:${s.w};--h:${s.h};--c:${esc(b.spineColor)}"></i></span><span class="w"><b>${esc(b.title)}</b>${b.author ? `<small>${esc(b.author)}</small>` : ''}</span>${pct > 0 ? `<span class="ring" style="--p:${pct}" role="img" aria-label="${pct} percent read"></span>` : ''}</button></li>`;
            })
            .join('')}</ul>`;

    const body = openSlidePanel(
      'index',
      countLabel,
      listHtml,
      searchField('f-books', 'Search your books'),
    );

    const findInput = document.getElementById('f-books') as HTMLInputElement | null;
    const countBadge = this.panel.querySelector<HTMLElement>('.find .n');

    if (findInput) {
      findInput.addEventListener('input', () => {
        const q = findInput.value.trim().toLowerCase();
        this.handlers.onSearchChange(findInput.value);
        let matches = 0;
        for (const btn of body.querySelectorAll<HTMLButtonElement>('[data-id]')) {
          const book = this.books.find((x) => x.id === btn.dataset.id);
          const hit =
            !q ||
            Boolean(book?.title.toLowerCase().includes(q)) ||
            Boolean(book?.author.toLowerCase().includes(q));
          if (btn.parentElement) btn.parentElement.hidden = !hit;
          if (hit) matches++;
        }
        if (countBadge) countBadge.textContent = q ? String(matches) : '';
      });
      if (focusSearch) {
        requestAnimationFrame(() => findInput.focus());
      }
    }

    body.querySelector('.rows')?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-id]');
      if (!btn || !btn.dataset.id) return;
      const book = this.books.find((x) => x.id === btn.dataset.id);
      if (!book) return;
      this.handlers.onSelectBook(book);
      this.openBookDetailsPanel(book, false);
    });
  }

  openBookDetailsPanel(book: Book, inReader: boolean): void {
    const pct =
      book.pageCount > 0 ? Math.min(100, Math.round((book.currentPage / book.pageCount) * 100)) : 0;
    const coverHtml = book.coverData
      ? `<div class="cover-thumb has-img"><img src="${esc(book.coverData)}" alt="${esc(book.title)}"></div>`
      : `<div class="cover-thumb" style="background:linear-gradient(155deg,${esc(book.spineColor)},#1e1915)"${book.rtl ? ' dir="rtl"' : ''}><b>${esc(book.title)}</b><small>${esc(book.author || book.format.toUpperCase())}</small></div>`;

    const shelfOptions = [
      `<option value="">Unassigned</option>`,
      ...this.shelves.map(
        (s) =>
          `<option value="${esc(s.id)}"${book.shelfId === s.id ? ' selected' : ''}>${esc(s.name)}</option>`,
      ),
    ].join('');

    const html = `
      <div class="this-book">
        ${coverHtml}
        <div>
          <h1>${esc(book.title)}</h1>
          <p>${esc(book.author || 'Unknown author')}</p>
          <div class="meta-row">
            <span class="meta-tag">${book.pageCount} ${book.pageCount === 1 ? 'page' : 'pages'}</span>
            <span class="meta-tag">${esc(book.format.toUpperCase())}</span>
            <button type="button" class="meta-tag btn-tag" id="pd-rtl" aria-pressed="${Boolean(book.rtl)}" title="Toggle reading direction">${book.rtl ? 'RTL · عربي' : 'LTR'}</button>
          </div>
        </div>
      </div>

      <div class="goon">
        ${
          inReader
            ? `<button type="button" class="btn" id="pd-export">${ICON.share}<span>Export PDF</span></button>`
            : `<button type="button" class="btn main" id="pd-open">${ICON.open}<span>${book.currentPage > 1 ? 'Continue' : 'Open'}</span></button>`
        }
        <div class="meter" title="${pct}% read"><i style="width:${pct}%"></i></div>
      </div>

      <section>
        <h3>Shelf</h3>
        <div class="card">
          <select id="pd-shelf" aria-label="Shelf">${shelfOptions}</select>
        </div>
      </section>

      ${
        !inReader
          ? `<section>
              <h3>Remove</h3>
              <div class="confirm" data-ask="delete">
                <button type="button" class="btn" data-act="delete" aria-label="Delete from library">${ICON.trash}<span>Remove from library</span></button>
                <button type="button" class="btn red" data-act="delete-yes" aria-label="Confirm delete" hidden>${ICON.trash}${ICON.check}</button>
                <button type="button" class="btn" data-act="delete-no" aria-label="Keep it" hidden>${ICON.close}</button>
              </div>
            </section>`
          : ''
      }
    `;

    const body = openSlidePanel('details', book.title, html);

    body.querySelector<HTMLButtonElement>('#pd-open')?.addEventListener('click', () => {
      closeSlidePanel();
      this.handlers.onOpenBook(book);
    });

    body.querySelector<HTMLButtonElement>('#pd-export')?.addEventListener('click', () => {
      this.handlers.onReaderExportPdf?.();
    });

    body.querySelector<HTMLButtonElement>('#pd-rtl')?.addEventListener('click', () => {
      void this.handlers.onToggleBookRtl(book.id, !book.rtl);
    });

    body.querySelector<HTMLSelectElement>('#pd-shelf')?.addEventListener('change', (e) => {
      const val = (e.target as HTMLSelectElement).value;
      void this.handlers.onMoveBookToShelf(book.id, val === '' ? null : val);
    });

    const askRow = body.querySelector<HTMLElement>('[data-ask="delete"]');
    if (askRow) {
      const [bin, yes, no] = Array.from(askRow.children) as HTMLButtonElement[];
      bin.addEventListener('click', () => {
        bin.hidden = true;
        yes.hidden = false;
        no.hidden = false;
      });
      no.addEventListener('click', () => {
        bin.hidden = false;
        yes.hidden = true;
        no.hidden = true;
      });
      yes.addEventListener('click', () => {
        closeSlidePanel();
        void this.handlers.onDeleteBook(book.id);
      });
    }
  }

  private openSettingsPanel(): void {
    const html = `
      <section>
        <h3>Your Ketab</h3>
        <p class="quiet">${esc(this.runtimeStatus || 'Offline 3D bookshelf & reader')}</p>
        <div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:14px">
          <button type="button" class="btn" id="set-samples">${ICON.book}<span>Load Sample Books</span></button>
          <button type="button" class="btn" id="set-clear">${ICON.reset}<span>Clear Filters</span></button>
        </div>
      </section>
      <section>
        <h3>Keyboard Shortcuts</h3>
        <div class="keys">
          <kbd>← / →</kbd><span>Turn pages</span>
          <kbd>Space</kbd><span>Next spread</span>
          <kbd>Ctrl+F</kbd><span>Search in book</span>
          <kbd>Ctrl+Z</kbd><span>Undo ink stroke</span>
          <kbd>+ / − / 0</kbd><span>Zoom in, out, reset</span>
          <kbd>Esc</kbd><span>Close popover, panel, or book</span>
        </div>
      </section>
    `;

    const body = openSlidePanel('settings', 'Settings', html);
    body.querySelector<HTMLButtonElement>('#set-samples')?.addEventListener('click', () => {
      closeSlidePanel();
      this.handlers.onLoadSampleBooks();
    });
    body.querySelector<HTMLButtonElement>('#set-clear')?.addEventListener('click', () => {
      closeSlidePanel();
      this.handlers.onClearFilters();
    });
  }

  openWebFilePicker(): void {
    this.fileInput.value = '';
    this.fileInput.click();
  }

  openWebFolderPicker(): void {
    this.folderInput.value = '';
    this.folderInput.click();
  }

  setBooks(books: Book[]): void {
    this.books = books;
  }

  setShelves(shelves: Shelf[], activeShelfId: string): void {
    this.shelves = shelves;
    this.activeShelfId = activeShelfId;
    this.syncBarName();
  }

  setShelfModeVisible(visible: boolean): void {
    this.shelfModeVisible = visible;
    document.body.dataset.mode = visible ? 'shelf' : 'reading';
    closeAllPopovers();
    closeSlidePanel();
    nameIt(this.nowBtn, visible ? 'All books' : 'Contents and notes');
    nameIt(this.findBtn, visible ? 'Search your books' : 'Search in this book');
    if (visible) {
      this.syncBarName();
    }
  }

  setBookCounts(totalCount: number, visibleCount: number, _hasActiveFilter: boolean): void {
    const isEmpty = this.shelfModeVisible && visibleCount === 0;
    this.emptySection.hidden = !isEmpty;
    const disabled = totalCount === 0 && this.shelfModeVisible;
    this.nowBtn.disabled = disabled;
    this.findBtn.disabled = disabled;
    this.sortBtn.disabled = disabled;
    this.detailsBtn.disabled = disabled;
  }

  setInspectedBook(book: Book | null): void {
    this.currentBook = book;
    if (!this.shelfModeVisible) return;
    if (!book) {
      if (getPanelMode() === 'details') closeSlidePanel();
      return;
    }
    this.openBookDetailsPanel(book, false);
  }

  setHoveredBook(book: Book | null): void {
    this.hoveredBook = book;
    if (this.shelfModeVisible) {
      this.syncBarName();
    }
  }

  private syncBarName(): void {
    if (!this.shelfModeVisible) return;
    if (this.hoveredBook) {
      this.barName.textContent = this.hoveredBook.title;
      this.barName.hidden = false;
      return;
    }
    if (this.activeShelfId !== 'all') {
      const shelf = this.shelves.find((s) => s.id === this.activeShelfId);
      if (shelf) {
        this.barName.textContent = shelf.name;
        this.barName.hidden = false;
        return;
      }
    }
    this.barName.textContent = '';
    this.barName.hidden = true;
  }

  setStatus(text: string): void {
    this.runtimeStatus = text;
  }

  setBusy(busy: boolean, message?: string): void {
    this.addFilesBtn.disabled = busy;
    this.addFolderBtn.disabled = busy;
    this.emptyAddBtn.disabled = busy;
    this.emptyFolderBtn.disabled = busy;
    this.emptySamplesBtn.disabled = busy;
    if (message) {
      this.showToast(message, 'info');
    }
  }

  resetFilterControls(): void {
    this.activeShelfId = 'all';
    this.syncBarName();
  }

  showToast(message: string, variant: 'info' | 'error' = 'info'): void {
    sharedShowToast(message, variant);
  }
}
