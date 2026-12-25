import type { Book, Shelf } from '../bridge';
import {
  DEFAULT_ATMOSPHERE,
  PAPER_PRESETS,
  PAPER_PRESET_ORDER,
  type AtmosphereSettings,
  type PaperPresetId,
} from '../scene/paper-presets';
import {
  BINDING_KINDS,
  CLOTH_NAMES,
  CLOTHS,
  SPINE_STYLES,
  bindingKind,
  getBookLook,
  hasBookLookOverride,
  resetBookLookOverride,
  setBookLookOverride,
  type BindingKind,
  type SpineStyle,
} from '../scene/stamping';
import { ICON, nameIt } from './icons';
import { PAPER_TILES, spineSize, tile } from './ui-pictures';
import {
  $,
  choose,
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
  showToast as sharedShowToast,
  slider,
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
  onDeleteBooks?: (bookIds: string[]) => Promise<void>;
  onOpenBook: (book: Book) => void;
  onCloseInspector: () => void;
  onClearFilters: () => void;
  onAtmospherePatch?: (patch: Partial<AtmosphereSettings>) => void;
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
  private atmosphere: AtmosphereSettings = { ...DEFAULT_ATMOSPHERE };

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
        : `<div class="confirm" id="bulk-confirm" style="margin:4px 0 12px" hidden>
             <button type="button" class="btn red" data-act="yes" aria-label="Delete selected">${ICON.trash}<b class="count"></b>${ICON.check}</button>
             <button type="button" class="btn" data-act="no" aria-label="Keep them">${ICON.close}</button>
           </div>
           <ul class="rows books">${this.books
             .map((b) => {
               const s = spineSize(b.pageCount, b.aspect);
               const look = getBookLook(b);
               const kind = bindingKind(look);
               const pct =
                 b.pageCount > 0
                   ? Math.min(100, Math.round((b.currentPage / b.pageCount) * 100))
                   : 0;
               const isHere = this.currentBook?.id === b.id;
               return `<li><button type="button" data-id="${esc(b.id)}" class="${isHere ? 'here' : ''}"><span class="tick" aria-hidden="true">${ICON.check}</span><span class="sp" aria-hidden="true"><i class="cloth" data-kind="${kind}" style="--w:${s.w};--h:${s.h};--c:${esc(look.cloth)}"></i></span><span class="w"><b>${esc(b.title)}</b>${b.author ? `<small>${esc(b.author)}</small>` : ''}</span>${pct > 0 ? `<span class="ring" style="--p:${pct}" role="img" aria-label="${pct} percent read"></span>` : ''}</button></li>`;
             })
             .join('')}</ul>`;

    const toolsHtml = `${searchField('f-books', 'Search your books')}<button type="button" class="ib" data-act="delete" aria-label="Delete selected books" title="Delete selected books" hidden>${ICON.trash}<b class="count"></b></button><button type="button" class="ib" data-act="all" aria-label="Select all" title="Select all" hidden>${ICON.all}</button><button type="button" class="ib" data-act="select" aria-label="Select books" title="Select books" aria-pressed="false">${ICON.select}</button>`;

    const body = openSlidePanel('index', countLabel, listHtml, toolsHtml);

    const list = body.querySelector<HTMLElement>('.rows');
    const confirmBar = body.querySelector<HTMLElement>('#bulk-confirm');
    const panelTools = $<HTMLElement>('panel-tools');
    const selectBtn = panelTools.querySelector<HTMLButtonElement>('[data-act="select"]');
    const allBtn = panelTools.querySelector<HTMLButtonElement>('[data-act="all"]');
    const delBtn = panelTools.querySelector<HTMLButtonElement>('[data-act="delete"]');
    const findInput = document.getElementById('f-books') as HTMLInputElement | null;
    const countBadge = this.panel.querySelector<HTMLElement>('.find .n');

    let selecting = false;
    const picked = new Set<string>();

    const syncSelectionUI = () => {
      list?.classList.toggle('selecting', selecting);
      selectBtn?.setAttribute('aria-pressed', String(selecting));
      if (allBtn) allBtn.hidden = !selecting || this.books.length === 0;
      if (delBtn) {
        delBtn.hidden = !selecting || picked.size === 0;
        const c = delBtn.querySelector('.count');
        if (c) c.textContent = String(picked.size);
      }
      if (confirmBar) {
        if (!selecting || picked.size === 0) confirmBar.hidden = true;
        const c = confirmBar.querySelector('.count');
        if (c) c.textContent = String(picked.size);
      }
      list?.querySelectorAll<HTMLButtonElement>('[data-id]').forEach((b) => {
        b.classList.toggle('picked', picked.has(b.dataset.id ?? ''));
      });
    };

    selectBtn?.addEventListener('click', () => {
      selecting = !selecting;
      if (!selecting) picked.clear();
      syncSelectionUI();
    });

    allBtn?.addEventListener('click', () => {
      const visibleIds = Array.from(list?.querySelectorAll<HTMLButtonElement>('[data-id]') ?? [])
        .filter((b) => !b.parentElement?.hidden)
        .map((b) => b.dataset.id ?? '')
        .filter(Boolean);
      const allPicked = visibleIds.length > 0 && visibleIds.every((id) => picked.has(id));
      if (allPicked) {
        visibleIds.forEach((id) => picked.delete(id));
      } else {
        visibleIds.forEach((id) => picked.add(id));
      }
      syncSelectionUI();
    });

    delBtn?.addEventListener('click', () => {
      if (picked.size > 0 && confirmBar) {
        confirmBar.hidden = !confirmBar.hidden;
      }
    });

    confirmBar?.querySelector<HTMLButtonElement>('[data-act="no"]')?.addEventListener('click', () => {
      confirmBar.hidden = true;
    });

    confirmBar?.querySelector<HTMLButtonElement>('[data-act="yes"]')?.addEventListener('click', () => {
      const ids = Array.from(picked);
      if (ids.length === 0) return;
      picked.clear();
      selecting = false;
      const runDelete = this.handlers.onDeleteBooks
        ? this.handlers.onDeleteBooks(ids)
        : Promise.all(ids.map((id) => this.handlers.onDeleteBook(id))).then(() => undefined);
      void runDelete.then(() => {
        if (getPanelMode() === 'index') {
          this.openAllBooksPanel(false);
        }
      });
    });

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

    list?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-id]');
      if (!btn || !btn.dataset.id) return;
      if (selecting) {
        if (picked.has(btn.dataset.id)) picked.delete(btn.dataset.id);
        else picked.add(btn.dataset.id);
        syncSelectionUI();
        return;
      }
      const book = this.books.find((x) => x.id === btn.dataset.id);
      if (!book) return;
      this.handlers.onSelectBook(book);
      this.openBookDetailsPanel(book, !this.shelfModeVisible);
    });
  }

  openBookDetailsPanel(book: Book, inReader: boolean): void {
    const look = getBookLook(book);
    const currentKind = bindingKind(look);
    const customized = hasBookLookOverride(book.id);
    const cloths = CLOTHS.some((c) => c.toLowerCase() === look.cloth.toLowerCase())
      ? CLOTHS
      : [look.cloth, ...CLOTHS];

    const pct =
      book.pageCount > 0 ? Math.min(100, Math.round((book.currentPage / book.pageCount) * 100)) : 0;
    const coverHtml = book.coverData
      ? `<div class="cover-thumb has-img"><img src="${esc(book.coverData)}" alt="${esc(book.title)}"></div>`
      : `<div class="cover-thumb" id="pd-cover-thumb" style="background:linear-gradient(155deg,${esc(look.cloth)},#1e1915)"${book.rtl ? ' dir="rtl"' : ''}><b>${esc(book.title)}</b><small>${esc(book.author || book.format.toUpperCase())}</small></div>`;

    const shelfOptions = [
      `<option value="">Unassigned</option>`,
      ...this.shelves.map(
        (s) =>
          `<option value="${esc(s.id)}"${book.shelfId === s.id ? ' selected' : ''}>${esc(s.name)}</option>`,
      ),
    ].join('');

    const bindingTilesHtml = BINDING_KINDS.map(
      (b) =>
        `<div style="text-align:center"><button type="button" role="radio" class="pic cloth" data-binding="${b.key}" data-kind="${b.key}" style="--c:${esc(look.cloth)}" aria-checked="${b.key === currentKind}" aria-label="${esc(b.label)}" title="${esc(b.label)}"></button><small>${esc(b.label)}</small></div>`,
    ).join('');

    const clothSwatchesHtml = cloths
      .map((c) => {
        const label = CLOTH_NAMES[c] || 'Custom colour';
        return `<button type="button" role="radio" class="pic cloth" data-cloth="${esc(c)}" data-kind="${currentKind}" style="--c:${esc(c)}" aria-checked="${c.toLowerCase() === look.cloth.toLowerCase()}" aria-label="${esc(label)}" title="${esc(label)}"></button>`;
      })
      .join('');

    const spineStylesHtml = SPINE_STYLES.map(
      (s) =>
        `<button type="button" role="radio" data-spine="${s.key}" aria-checked="${s.key === look.spineStyle}" style="font-size:13px">${esc(s.label)}</button>`,
    ).join('');

    const paperTilesHtml = PAPER_PRESET_ORDER.map((id) => {
      const preset = PAPER_PRESETS[id];
      const tileIdx = Math.max(0, PAPER_TILES.indexOf(id as (typeof PAPER_TILES)[number]));
      return `<button type="button" role="radio" data-paper="${id}" aria-checked="${id === this.atmosphere.paper}" title="${esc(preset.description)}"><span class="pic" style="${tile('papers', tileIdx, PAPER_TILES.length)}"></span><small>${esc(preset.label.split(' ')[0])}</small></button>`;
    }).join('');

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

      <section id="pd-binding-section">
        <div class="line" style="min-height:28px;margin-bottom:10px">
          <h3 style="margin:0">Binding &amp; Look</h3>
          <button type="button" class="ib" id="pd-look-reset" aria-label="Reset binding to default" title="Reset binding to default" style="min-width:34px;height:34px"${customized ? '' : ' hidden'}>${ICON.reset}</button>
        </div>
        <div class="kinds" id="pd-binding" role="radiogroup" aria-label="Binding material">${bindingTilesHtml}</div>
        <div class="cloths" id="pd-cloths" role="radiogroup" aria-label="Binding colour" style="margin-top:14px">${clothSwatchesHtml}</div>
        <div class="seg" id="pd-spine-style" role="radiogroup" aria-label="Spine style" style="margin-top:14px">${spineStylesHtml}</div>
      </section>

      <section>
        <h3>Paper</h3>
        <div class="papers" id="pd-papers" role="radiogroup" aria-label="Paper stock" style="grid-template-columns:repeat(3,1fr)">${paperTilesHtml}</div>
        ${slider({
          k: 'aging',
          min: 0,
          max: 100,
          step: 1,
          value: Math.round(this.atmosphere.aging * 100),
          name: 'Age and wear',
          from: '<span>Age</span>',
          to: `<span id="pd-aging-v">${Math.round(this.atmosphere.aging * 100)}%</span>`,
        })}
        ${slider({
          k: 'shine',
          min: 0,
          max: 100,
          step: 1,
          value: Math.round(this.atmosphere.shineThrough * 100),
          name: 'Shine-through',
          from: '<span>Shine</span>',
          to: `<span id="pd-shine-v">${Math.round(this.atmosphere.shineThrough * 100)}%</span>`,
        })}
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

    const bindingBox = body.querySelector<HTMLElement>('#pd-binding');
    const clothsBox = body.querySelector<HTMLElement>('#pd-cloths');
    const spineBox = body.querySelector<HTMLElement>('#pd-spine-style');
    const lookResetBtn = body.querySelector<HTMLButtonElement>('#pd-look-reset');
    const coverThumb = body.querySelector<HTMLElement>('#pd-cover-thumb');

    const syncLookControls = () => {
      const latest = getBookLook(book);
      const latestKind = bindingKind(latest);
      if (bindingBox) {
        choose(bindingBox, 'binding', latestKind);
        bindingBox.querySelectorAll<HTMLElement>('.pic').forEach((el) => {
          el.style.setProperty('--c', latest.cloth);
        });
      }
      if (clothsBox) {
        clothsBox.querySelectorAll<HTMLElement>('[data-cloth]').forEach((el) => {
          el.dataset.kind = latestKind;
          el.setAttribute(
            'aria-checked',
            String((el.dataset.cloth ?? '').toLowerCase() === latest.cloth.toLowerCase()),
          );
        });
      }
      if (spineBox) {
        choose(spineBox, 'spine', latest.spineStyle);
      }
      if (coverThumb) {
        coverThumb.style.background = `linear-gradient(155deg,${latest.cloth},#1e1915)`;
      }
      if (lookResetBtn) {
        lookResetBtn.hidden = !hasBookLookOverride(book.id);
      }
    };

    bindingBox?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-binding]');
      if (!btn || !btn.dataset.binding) return;
      setBookLookOverride(book.id, { binding: btn.dataset.binding as BindingKind });
      syncLookControls();
    });

    clothsBox?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-cloth]');
      if (!btn || !btn.dataset.cloth) return;
      setBookLookOverride(book.id, { cloth: btn.dataset.cloth });
      syncLookControls();
    });

    spineBox?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-spine]');
      if (!btn || !btn.dataset.spine) return;
      setBookLookOverride(book.id, { spine: btn.dataset.spine as SpineStyle });
      syncLookControls();
    });

    lookResetBtn?.addEventListener('click', () => {
      resetBookLookOverride(book.id);
      syncLookControls();
    });

    const papersBox = body.querySelector<HTMLElement>('#pd-papers');
    papersBox?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-paper]');
      if (!btn || !btn.dataset.paper) return;
      const paper = btn.dataset.paper as PaperPresetId;
      const preset = PAPER_PRESETS[paper];
      if (!preset) return;
      this.atmosphere = {
        ...this.atmosphere,
        paper,
        shineThrough: preset.defaultShineThrough,
      };
      choose(papersBox, 'paper', paper);
      const shineInput = body.querySelector<HTMLInputElement>('input[data-k="shine"]');
      const shineVal = body.querySelector<HTMLElement>('#pd-shine-v');
      if (shineInput) {
        shineInput.value = String(Math.round(preset.defaultShineThrough * 100));
        fill(shineInput);
      }
      if (shineVal) shineVal.textContent = `${Math.round(preset.defaultShineThrough * 100)}%`;
      this.handlers.onAtmospherePatch?.({
        paper,
        shineThrough: preset.defaultShineThrough,
      });
    });

    body.addEventListener('input', (e) => {
      const input = e.target as HTMLInputElement;
      const k = input.dataset.k;
      if (k !== 'aging' && k !== 'shine') return;
      fill(input);
      const pctVal = Number.parseInt(input.value, 10) || 0;
      const norm = Math.max(0, Math.min(1, pctVal / 100));
      if (k === 'aging') {
        this.atmosphere = { ...this.atmosphere, aging: norm };
        const out = body.querySelector<HTMLElement>('#pd-aging-v');
        if (out) out.textContent = `${pctVal}%`;
        this.handlers.onAtmospherePatch?.({ aging: norm });
      } else {
        this.atmosphere = { ...this.atmosphere, shineThrough: norm };
        const out = body.querySelector<HTMLElement>('#pd-shine-v');
        if (out) out.textContent = `${pctVal}%`;
        this.handlers.onAtmospherePatch?.({ shineThrough: norm });
      }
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
    const shelfWord = this.shelves.length === 1 ? 'shelf' : 'shelves';
    const bookWord = this.books.length === 1 ? 'book' : 'books';
    const totalPages = this.books.reduce((sum, b) => sum + (b.pageCount || 0), 0);

    const html = `
      <section>
        <h3>Your Ketab</h3>
        <p class="quiet">${esc(this.runtimeStatus || 'Offline 3D bookshelf & reader')}</p>
        <div class="meta-row">
          <span class="meta-tag">${this.books.length} ${bookWord}</span>
          <span class="meta-tag">${this.shelves.length} ${shelfWord}</span>
          <span class="meta-tag">${totalPages.toLocaleString()} pages</span>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:16px">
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
          <kbd>Right-click tool</kbd><span>Customize ink color &amp; width</span>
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

  setAtmosphere(settings: AtmosphereSettings): void {
    this.atmosphere = { ...settings };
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
