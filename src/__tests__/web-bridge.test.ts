import { beforeEach, describe, expect, it } from 'vitest';
import { WebBridge } from '../bridge/web-adapter';
import type { BookInput } from '../bridge/types';

function makeBookInput(overrides: Partial<BookInput> = {}): BookInput {
  return {
    title: 'The Art of Reading',
    author: 'A. Reader',
    filePath: '/books/art-of-reading.pdf',
    format: 'pdf',
    pageCount: 240,
    aspect: 0.72,
    spineColor: '#2f4a3c',
    shelfId: 'default',
    coverData: null,
    ...overrides,
  };
}

describe('WebBridge', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('initializes with a default Library shelf and reports web app info', async () => {
    const bridge = new WebBridge();
    const info = await bridge.getAppInfo();
    expect(bridge.mode).toBe('web');
    expect(info.name).toBe('Your Ketab');
    expect(info.dbPath).toBe('localStorage');

    const shelves = await bridge.listShelves();
    expect(shelves).toHaveLength(1);
    expect(shelves[0].id).toBe('default');
    expect(shelves[0].name).toBe('Library');
  });

  it('creates shelves in ascending sort order and rejects empty names', async () => {
    const bridge = new WebBridge();
    await expect(bridge.createShelf('   ')).rejects.toThrow(/cannot be empty/i);

    const sciFi = await bridge.createShelf('  Science Fiction ');
    const history = await bridge.createShelf('History');

    expect(sciFi.name).toBe('Science Fiction');
    expect(sciFi.sortOrder).toBe(1);
    expect(history.sortOrder).toBe(2);

    const shelves = await bridge.listShelves();
    expect(shelves.map((s) => s.name)).toEqual(['Library', 'Science Fiction', 'History']);
  });

  it('adds, upserts by filePath, patches, and deletes books', async () => {
    const bridge = new WebBridge();

    await expect(bridge.addBook(makeBookInput({ title: '  ' }))).rejects.toThrow(/title/i);
    await expect(bridge.addBook(makeBookInput({ filePath: '' }))).rejects.toThrow(/filePath/i);

    const created = await bridge.addBook(makeBookInput());
    expect(created.id).toBeTruthy();
    expect(created.currentPage).toBe(1);
    expect(created.rtl).toBe(false);

    // Upsert by same filePath preserves book id and updates fields
    const upserted = await bridge.addBook(
      makeBookInput({
        title: 'The Art of Reading (2nd Ed.)',
        pageCount: 310,
        coverData: 'data:image/jpeg;base64,abc123',
        rtl: true,
      }),
    );
    expect(upserted.id).toBe(created.id);
    expect(upserted.title).toBe('The Art of Reading (2nd Ed.)');
    expect(upserted.pageCount).toBe(310);
    expect(upserted.coverData).toBe('data:image/jpeg;base64,abc123');
    expect(upserted.rtl).toBe(true);
    expect(await bridge.listBooks()).toHaveLength(1);

    // Patch book fields
    const patched = await bridge.updateBook(created.id, {
      author: 'B. Author',
      currentPage: 42,
      lastOpenedAt: 1700000000000,
    });
    expect(patched.author).toBe('B. Author');
    expect(patched.currentPage).toBe(42);
    expect(patched.lastOpenedAt).toBe(1700000000000);

    await expect(bridge.updateBook(created.id, { title: '   ' })).rejects.toThrow(/title/i);
    await expect(bridge.updateBook('missing-id', { title: 'Nope' })).rejects.toThrow(/not found/i);

    // Delete book
    await bridge.deleteBook(created.id);
    expect(await bridge.listBooks()).toHaveLength(0);
  });

  it('nulls book.shelfId when a shelf is deleted and persists across instances', async () => {
    const bridge = new WebBridge();
    const shelf = await bridge.createShelf('Philosophy');
    const onShelf = await bridge.addBook(
      makeBookInput({
        title: 'Meditations',
        filePath: '/books/meditations.pdf',
        shelfId: shelf.id,
      }),
    );
    const onDefault = await bridge.addBook(
      makeBookInput({
        title: 'Typography',
        filePath: '/books/typography.pdf',
        shelfId: 'default',
      }),
    );

    await bridge.deleteShelf(shelf.id);

    // Reload from localStorage via a fresh instance to verify persistence
    const reloaded = new WebBridge();
    const shelves = await reloaded.listShelves();
    expect(shelves.some((s) => s.id === shelf.id)).toBe(false);

    const books = await reloaded.listBooks();
    expect(books.find((b) => b.id === onShelf.id)?.shelfId).toBeNull();
    expect(books.find((b) => b.id === onDefault.id)?.shelfId).toBe('default');
  });

  it('stores and retrieves arbitrary settings', async () => {
    const bridge = new WebBridge();
    expect(await bridge.getSetting('theme')).toBeNull();

    await bridge.setSetting('theme', 'warm-oak');
    expect(await bridge.getSetting('theme')).toBe('warm-oak');

    const reloaded = new WebBridge();
    expect(await reloaded.getSetting('theme')).toBe('warm-oak');
  });
});
