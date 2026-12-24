import { invoke } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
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

interface RawPageMarks {
  bookId: string;
  page: number;
  strokesJson: string;
  updatedAt: number;
}

function parseStrokesJson(raw: string): InkStroke[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as InkStroke[]) : [];
  } catch {
    return [];
  }
}

export class TauriBridge implements PlatformBridge {
  readonly mode = 'tauri' as const;

  getAppInfo(): Promise<AppInfo> {
    return invoke<AppInfo>('get_app_info');
  }

  listShelves(): Promise<Shelf[]> {
    return invoke<Shelf[]>('list_shelves');
  }

  createShelf(name: string): Promise<Shelf> {
    return invoke<Shelf>('create_shelf', { name });
  }

  deleteShelf(id: string): Promise<void> {
    return invoke<void>('delete_shelf', { id });
  }

  listBooks(): Promise<Book[]> {
    return invoke<Book[]>('list_books');
  }

  addBook(input: BookInput): Promise<Book> {
    return invoke<Book>('add_book', { input });
  }

  updateBook(id: string, patch: BookPatch): Promise<Book> {
    return invoke<Book>('update_book', { id, patch });
  }

  deleteBook(id: string): Promise<void> {
    return invoke<void>('delete_book', { id });
  }

  async pickPdfFiles(): Promise<string[]> {
    const selected = await open({
      multiple: true,
      directory: false,
      filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
    });
    if (!selected) return [];
    return Array.isArray(selected) ? selected : [selected];
  }

  async pickBookFiles(): Promise<string[]> {
    const selected = await open({
      multiple: true,
      directory: false,
      filters: [{ name: 'Books', extensions: ['pdf', 'epub', 'txt', 'md'] }],
    });
    if (!selected) return [];
    return Array.isArray(selected) ? selected : [selected];
  }

  async pickFolder(): Promise<string | null> {
    const selected = await open({
      multiple: false,
      directory: true,
    });
    if (!selected) return null;
    return Array.isArray(selected) ? (selected[0] ?? null) : selected;
  }

  scanPdfFolder(folderPath: string): Promise<string[]> {
    return invoke<string[]>('scan_pdf_folder', { folderPath });
  }

  async readFileBytes(filePath: string): Promise<Uint8Array> {
    const data = await invoke<ArrayBuffer | number[]>('read_file_bytes', { filePath });
    return new Uint8Array(data);
  }

  getSetting(key: string): Promise<string | null> {
    return invoke<string | null>('get_setting', { key });
  }

  setSetting(key: string, value: string): Promise<void> {
    return invoke<void>('set_setting', { key, value });
  }

  async getPageMarks(bookId: string, page: number): Promise<InkStroke[]> {
    const raw = await invoke<string>('get_page_marks', { bookId, page });
    return parseStrokesJson(raw);
  }

  savePageMarks(bookId: string, page: number, strokes: InkStroke[]): Promise<void> {
    return invoke<void>('save_page_marks', {
      bookId,
      page,
      strokesJson: JSON.stringify(strokes),
    });
  }

  async listBookMarks(bookId: string): Promise<Record<number, InkStroke[]>> {
    const rows = await invoke<RawPageMarks[]>('list_book_marks', { bookId });
    const out: Record<number, InkStroke[]> = {};
    for (const row of rows) {
      const strokes = parseStrokesJson(row.strokesJson);
      if (strokes.length > 0) {
        out[row.page] = strokes;
      }
    }
    return out;
  }

  listBookmarks(bookId: string): Promise<Bookmark[]> {
    return invoke<Bookmark[]>('list_bookmarks', { bookId });
  }

  addBookmark(bookId: string, page: number, label: string): Promise<Bookmark> {
    return invoke<Bookmark>('add_bookmark', { bookId, page, label });
  }

  deleteBookmark(id: string): Promise<void> {
    return invoke<void>('delete_bookmark', { id });
  }

  async saveExportedPdf(defaultFilename: string, bytes: Uint8Array): Promise<string | null> {
    const targetPath = await save({
      defaultPath: defaultFilename,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (!targetPath) return null;
    await invoke<void>('write_file_bytes', {
      filePath: targetPath,
      bytes: Array.from(bytes),
    });
    return targetPath;
  }
}
