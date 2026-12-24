import type {
  AppInfo,
  Book,
  BookInput,
  BookPatch,
  Bookmark,
  InkStroke,
  PlatformBridge,
  Shelf,
} from './types';

const LS_PREFIX = 'your-ketab.dev.';
const LS_SHELVES_KEY = `${LS_PREFIX}shelves`;
const LS_BOOKS_KEY = `${LS_PREFIX}books`;
const LS_MARKS_KEY = `${LS_PREFIX}marks`;
const LS_BOOKMARKS_KEY = `${LS_PREFIX}bookmarks`;
const LS_SETTING_PREFIX = `${LS_PREFIX}setting.`;

function cloneStrokes(strokes: InkStroke[]): InkStroke[] {
  return strokes.map((s) => ({
    ...s,
    points: s.points.map(([x, y]) => [x, y] as [number, number]),
  }));
}

function createDefaultShelves(): Shelf[] {
  return [{ id: 'default', name: 'Library', sortOrder: 0, createdAt: Date.now() }];
}

function loadJson<T>(key: string, fallback: () => T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback();
    return JSON.parse(raw) as T;
  } catch {
    return fallback();
  }
}

function saveJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.warn(`[WebBridge] Failed to persist ${key} to localStorage:`, err);
  }
}

function openBrowserFilePicker(options: {
  multiple: boolean;
  directory: boolean;
  accept?: string;
}): Promise<File[]> {
  if (typeof document === 'undefined') {
    return Promise.resolve([]);
  }

  return new Promise<File[]>((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = options.multiple;
    if (options.accept) {
      input.accept = options.accept;
    }
    if (options.directory) {
      input.setAttribute('webkitdirectory', '');
      input.setAttribute('directory', '');
    }
    input.style.display = 'none';

    let settled = false;
    const finish = (files: File[]) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(files);
    };

    input.addEventListener('change', () => {
      finish(input.files ? Array.from(input.files) : []);
    });
    input.addEventListener('cancel', () => {
      finish([]);
    });

    document.body.appendChild(input);
    input.click();
  });
}

/**
 * Browser fallback adapter so the 3D scene and UI can be developed and previewed
 * in a regular browser tab alongside the native Tauri desktop runtime.
 */
export class WebBridge implements PlatformBridge {
  readonly mode = 'web' as const;

  private shelves: Shelf[];
  private books: Book[];
  private marksByBook: Record<string, Record<number, InkStroke[]>>;
  private bookmarks: Bookmark[];
  private fileCache = new Map<string, File | Uint8Array>();
  private folderCache = new Map<string, string[]>();

  constructor() {
    const loadedShelves = loadJson<Shelf[]>(LS_SHELVES_KEY, createDefaultShelves);
    this.shelves = loadedShelves.length > 0 ? loadedShelves : createDefaultShelves();
    this.books = loadJson<Book[]>(LS_BOOKS_KEY, () => []);
    this.marksByBook = loadJson<Record<string, Record<number, InkStroke[]>>>(
      LS_MARKS_KEY,
      () => ({}),
    );
    this.bookmarks = loadJson<Bookmark[]>(LS_BOOKMARKS_KEY, () => []);
  }

  private persistShelves(): void {
    saveJson(LS_SHELVES_KEY, this.shelves);
  }

  private persistBooks(): void {
    saveJson(LS_BOOKS_KEY, this.books);
  }

  private persistMarks(): void {
    saveJson(LS_MARKS_KEY, this.marksByBook);
  }

  private persistBookmarks(): void {
    saveJson(LS_BOOKMARKS_KEY, this.bookmarks);
  }

  async getAppInfo(): Promise<AppInfo> {
    return {
      name: 'Your Ketab',
      version: '0.1.0',
      platform: 'browser-preview',
      arch: 'web',
      dbPath: 'localStorage',
    };
  }

  async listShelves(): Promise<Shelf[]> {
    return this.shelves
      .slice()
      .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt);
  }

  async createShelf(name: string): Promise<Shelf> {
    const trimmed = name.trim();
    if (!trimmed) {
      throw new Error('Shelf name cannot be empty');
    }
    const maxOrder = this.shelves.reduce((acc, s) => Math.max(acc, s.sortOrder), -1);
    const shelf: Shelf = {
      id: crypto.randomUUID(),
      name: trimmed,
      sortOrder: maxOrder + 1,
      createdAt: Date.now(),
    };
    this.shelves.push(shelf);
    this.persistShelves();
    return { ...shelf };
  }

  async deleteShelf(id: string): Promise<void> {
    this.shelves = this.shelves.filter((s) => s.id !== id);
    let booksChanged = false;
    for (const book of this.books) {
      if (book.shelfId === id) {
        book.shelfId = null;
        booksChanged = true;
      }
    }
    this.persistShelves();
    if (booksChanged) {
      this.persistBooks();
    }
  }

  async listBooks(): Promise<Book[]> {
    return this.books
      .slice()
      .sort((a, b) => b.addedAt - a.addedAt)
      .map((b) => ({ ...b }));
  }

  async addBook(input: BookInput): Promise<Book> {
    const filePath = input.filePath.trim();
    const title = input.title.trim();
    if (!filePath) throw new Error('Book filePath cannot be empty');
    if (!title) throw new Error('Book title cannot be empty');

    const shelfId = input.shelfId && input.shelfId.trim() ? input.shelfId : null;
    const existing = this.books.find((b) => b.filePath === filePath);

    if (existing) {
      existing.title = title;
      existing.author = input.author.trim();
      existing.format = input.format;
      existing.pageCount = Math.max(1, input.pageCount);
      existing.aspect = Number.isFinite(input.aspect) && input.aspect > 0 ? input.aspect : 0.707;
      existing.spineColor = input.spineColor;
      existing.shelfId = shelfId ?? existing.shelfId;
      existing.coverData = input.coverData ?? existing.coverData;
      existing.rtl = input.rtl ?? existing.rtl;
      this.persistBooks();
      return { ...existing };
    }

    const book: Book = {
      id: crypto.randomUUID(),
      title,
      author: input.author.trim(),
      filePath,
      format: input.format,
      pageCount: Math.max(1, input.pageCount),
      currentPage: 1,
      aspect: Number.isFinite(input.aspect) && input.aspect > 0 ? input.aspect : 0.707,
      spineColor: input.spineColor,
      shelfId,
      coverData: input.coverData ?? null,
      rtl: input.rtl ?? false,
      addedAt: Date.now(),
      lastOpenedAt: null,
    };
    this.books.push(book);
    this.persistBooks();
    return { ...book };
  }

  async updateBook(id: string, patch: BookPatch): Promise<Book> {
    const book = this.books.find((b) => b.id === id);
    if (!book) {
      throw new Error(`Book not found: ${id}`);
    }

    if (patch.title !== undefined) {
      const trimmed = patch.title.trim();
      if (!trimmed) throw new Error('Book title cannot be empty');
      book.title = trimmed;
    }
    if (patch.author !== undefined) {
      book.author = patch.author.trim();
    }
    if (patch.shelfId !== undefined) {
      book.shelfId = patch.shelfId && patch.shelfId.trim() ? patch.shelfId : null;
    }
    if (patch.pageCount !== undefined) {
      book.pageCount = Math.max(1, patch.pageCount);
    }
    if (patch.currentPage !== undefined) {
      book.currentPage = Math.max(1, patch.currentPage);
    }
    if (patch.aspect !== undefined && Number.isFinite(patch.aspect) && patch.aspect > 0) {
      book.aspect = patch.aspect;
    }
    if (patch.spineColor !== undefined) {
      book.spineColor = patch.spineColor;
    }
    if (patch.coverData !== undefined) {
      book.coverData = patch.coverData;
    }
    if (patch.lastOpenedAt !== undefined) {
      book.lastOpenedAt = patch.lastOpenedAt;
    }
    if (patch.rtl !== undefined) {
      book.rtl = patch.rtl;
    }

    this.persistBooks();
    return { ...book };
  }

  async deleteBook(id: string): Promise<void> {
    const idx = this.books.findIndex((b) => b.id === id);
    if (idx !== -1) {
      const [removed] = this.books.splice(idx, 1);
      this.fileCache.delete(removed.filePath);
      this.persistBooks();
    }
    if (this.marksByBook[id]) {
      delete this.marksByBook[id];
      this.persistMarks();
    }
    const prevBmLen = this.bookmarks.length;
    this.bookmarks = this.bookmarks.filter((bm) => bm.bookId !== id);
    if (this.bookmarks.length !== prevBmLen) {
      this.persistBookmarks();
    }
  }

  async pickPdfFiles(): Promise<string[]> {
    const files = await openBrowserFilePicker({
      multiple: true,
      directory: false,
      accept: '.pdf,application/pdf',
    });
    const paths: string[] = [];
    for (const file of files) {
      const virtualPath = `web-file://${file.name}`;
      this.fileCache.set(virtualPath, file);
      paths.push(virtualPath);
    }
    return paths;
  }

  async pickBookFiles(): Promise<string[]> {
    const files = await openBrowserFilePicker({
      multiple: true,
      directory: false,
      accept: '.pdf,.epub,.txt,.md,application/pdf,application/epub+zip,text/plain,text/markdown',
    });
    const paths: string[] = [];
    for (const file of files) {
      const virtualPath = `web-file://${file.name}`;
      this.fileCache.set(virtualPath, file);
      paths.push(virtualPath);
    }
    return paths;
  }

  async pickFolder(): Promise<string | null> {
    const files = await openBrowserFilePicker({
      multiple: true,
      directory: true,
    });
    if (files.length === 0) return null;

    const firstRel = files[0].webkitRelativePath || files[0].name;
    const rootName = firstRel.includes('/') ? firstRel.split('/')[0] : 'folder';
    const folderPath = `web-folder://${rootName}`;
    const bookPaths: string[] = [];

    for (const file of files) {
      const lower = file.name.toLowerCase();
      if (
        !lower.endsWith('.pdf') &&
        !lower.endsWith('.epub') &&
        !lower.endsWith('.txt') &&
        !lower.endsWith('.md')
      ) {
        continue;
      }
      const rel = file.webkitRelativePath || `${rootName}/${file.name}`;
      const virtualPath = `web-folder://${rel}`;
      this.fileCache.set(virtualPath, file);
      bookPaths.push(virtualPath);
    }

    bookPaths.sort();
    this.folderCache.set(folderPath, bookPaths);
    return folderPath;
  }

  async scanPdfFolder(folderPath: string): Promise<string[]> {
    return [...(this.folderCache.get(folderPath) ?? [])];
  }

  cacheFileBytes(filePath: string, bytes: Uint8Array): void {
    this.fileCache.set(filePath, bytes.slice());
  }

  async readFileBytes(filePath: string): Promise<Uint8Array> {
    const cached = this.fileCache.get(filePath);
    if (!cached) {
      throw new Error(`File not available in browser preview cache: ${filePath}`);
    }
    if (cached instanceof Uint8Array) {
      return cached;
    }
    const bytes = new Uint8Array(await cached.arrayBuffer());
    this.fileCache.set(filePath, bytes);
    return bytes;
  }

  async getSetting(key: string): Promise<string | null> {
    return localStorage.getItem(LS_SETTING_PREFIX + key);
  }

  async setSetting(key: string, value: string): Promise<void> {
    localStorage.setItem(LS_SETTING_PREFIX + key, value);
  }

  async getPageMarks(bookId: string, page: number): Promise<InkStroke[]> {
    const safePage = Math.max(1, Math.floor(page));
    const strokes = this.marksByBook[bookId]?.[safePage];
    return strokes ? cloneStrokes(strokes) : [];
  }

  async savePageMarks(bookId: string, page: number, strokes: InkStroke[]): Promise<void> {
    const safePage = Math.max(1, Math.floor(page));
    if (strokes.length === 0) {
      if (this.marksByBook[bookId]) {
        delete this.marksByBook[bookId][safePage];
        if (Object.keys(this.marksByBook[bookId]).length === 0) {
          delete this.marksByBook[bookId];
        }
        this.persistMarks();
      }
      return;
    }
    if (!this.marksByBook[bookId]) {
      this.marksByBook[bookId] = {};
    }
    this.marksByBook[bookId][safePage] = cloneStrokes(strokes);
    this.persistMarks();
  }

  async listBookMarks(bookId: string): Promise<Record<number, InkStroke[]>> {
    const raw = this.marksByBook[bookId];
    if (!raw) return {};
    const out: Record<number, InkStroke[]> = {};
    for (const [pageKey, strokes] of Object.entries(raw)) {
      if (strokes.length > 0) {
        out[Number(pageKey)] = cloneStrokes(strokes);
      }
    }
    return out;
  }

  async listBookmarks(bookId: string): Promise<Bookmark[]> {
    return this.bookmarks
      .filter((bm) => bm.bookId === bookId)
      .sort((a, b) => a.page - b.page || a.createdAt - b.createdAt)
      .map((bm) => ({ ...bm }));
  }

  async addBookmark(bookId: string, page: number, label: string): Promise<Bookmark> {
    const bookmark: Bookmark = {
      id: crypto.randomUUID(),
      bookId,
      page: Math.max(1, Math.floor(page)),
      label: label.trim(),
      createdAt: Date.now(),
    };
    this.bookmarks.push(bookmark);
    this.persistBookmarks();
    return { ...bookmark };
  }

  async deleteBookmark(id: string): Promise<void> {
    const prevLen = this.bookmarks.length;
    this.bookmarks = this.bookmarks.filter((bm) => bm.id !== id);
    if (this.bookmarks.length !== prevLen) {
      this.persistBookmarks();
    }
  }

  async saveExportedPdf(defaultFilename: string, bytes: Uint8Array): Promise<string | null> {
    if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') {
      return defaultFilename;
    }
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = defaultFilename;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return defaultFilename;
  }
}
