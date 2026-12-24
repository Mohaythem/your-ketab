export interface AppInfo {
  name: string;
  version: string;
  platform: string;
  arch: string;
  dbPath: string;
}

export interface Shelf {
  id: string;
  name: string;
  sortOrder: number;
  createdAt: number;
}

export type BookFormat = 'pdf' | 'epub' | 'txt' | 'md';

export interface Book {
  id: string;
  title: string;
  author: string;
  filePath: string;
  format: BookFormat;
  pageCount: number;
  currentPage: number;
  aspect: number;
  spineColor: string;
  shelfId: string | null;
  coverData: string | null;
  rtl: boolean;
  addedAt: number;
  lastOpenedAt: number | null;
}

export interface BookInput {
  title: string;
  author: string;
  filePath: string;
  format: BookFormat;
  pageCount: number;
  aspect: number;
  spineColor: string;
  shelfId: string | null;
  coverData: string | null;
  rtl?: boolean;
}

export interface BookPatch {
  title?: string;
  author?: string;
  shelfId?: string | null;
  pageCount?: number;
  currentPage?: number;
  aspect?: number;
  spineColor?: string;
  coverData?: string | null;
  lastOpenedAt?: number | null;
  rtl?: boolean;
}

export type InkTool = 'none' | 'pen' | 'pencil' | 'yellow' | 'pink' | 'eraser';

export interface InkStroke {
  id: string;
  tool: Exclude<InkTool, 'none' | 'eraser'>;
  color: string;
  width: number;
  opacity: number;
  points: Array<[number, number]>;
}

export interface Bookmark {
  id: string;
  bookId: string;
  page: number;
  label: string;
  createdAt: number;
}

export interface SearchHit {
  page: number;
  snippet: string;
}

export interface PlatformBridge {
  readonly mode: 'tauri' | 'web';
  getAppInfo(): Promise<AppInfo>;
  listShelves(): Promise<Shelf[]>;
  createShelf(name: string): Promise<Shelf>;
  deleteShelf(id: string): Promise<void>;
  listBooks(): Promise<Book[]>;
  addBook(input: BookInput): Promise<Book>;
  updateBook(id: string, patch: BookPatch): Promise<Book>;
  deleteBook(id: string): Promise<void>;
  pickPdfFiles(): Promise<string[]>;
  pickBookFiles(): Promise<string[]>;
  pickFolder(): Promise<string | null>;
  scanPdfFolder(folderPath: string): Promise<string[]>;
  readFileBytes(filePath: string): Promise<Uint8Array>;
  cacheFileBytes?(filePath: string, bytes: Uint8Array): void;
  getSetting(key: string): Promise<string | null>;
  setSetting(key: string, value: string): Promise<void>;
  getPageMarks(bookId: string, page: number): Promise<InkStroke[]>;
  savePageMarks(bookId: string, page: number, strokes: InkStroke[]): Promise<void>;
  listBookMarks(bookId: string): Promise<Record<number, InkStroke[]>>;
  listBookmarks(bookId: string): Promise<Bookmark[]>;
  addBookmark(bookId: string, page: number, label: string): Promise<Bookmark>;
  deleteBookmark(id: string): Promise<void>;
  saveExportedPdf(defaultFilename: string, bytes: Uint8Array): Promise<string | null>;
}
