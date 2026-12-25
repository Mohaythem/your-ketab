import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Book } from '../bridge';
import { Shelf3D } from '../scene/shelf';
import {
  BINDING_KINDS,
  BOOK_LOOKS_STORAGE_KEY,
  CLOTHS,
  SPINE_STYLES,
  getBookLook,
  getBookLookOverride,
  hasBookLookOverride,
  onBookLookChange,
  resetBookLookOverride,
  setBookLookOverride,
} from '../scene/stamping';

function makeBook(overrides: Partial<Book> = {}): Book {
  return {
    id: 'book-look-test-1',
    title: 'The Architecture of Books',
    author: 'Elena Vance',
    filePath: '/books/arch.pdf',
    format: 'pdf',
    pageCount: 240,
    currentPage: 12,
    spineColor: '#1d2f52',
    shelfId: null,
    addedAt: 1735689600000,
    lastOpenedAt: null,
    aspect: 0.7,
    rtl: false,
    coverData: null,
    ...overrides,
  };
}

describe('Per-book binding, color, and spine look overrides', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('exports CLOTHS, BINDING_KINDS, and SPINE_STYLES for the UI', () => {
    expect(CLOTHS.length).toBeGreaterThanOrEqual(16);
    expect(BINDING_KINDS.map((b) => b.key)).toEqual(['cloth', 'leather']);
    expect(SPINE_STYLES.map((s) => s.key)).toEqual(['serif', 'mono', 'sans']);
  });

  it('persists partial overrides in localStorage and merges them into getBookLook', () => {
    const book = makeBook();
    const base = getBookLook(book);
    expect(hasBookLookOverride(book.id)).toBe(false);
    expect(base.cloth).toBe('#1d2f52');

    setBookLookOverride(book.id, { binding: 'leather', cloth: '#7c1d25' });
    expect(hasBookLookOverride(book.id)).toBe(true);
    expect(getBookLookOverride(book.id)).toEqual({
      binding: 'leather',
      cloth: '#7c1d25',
    });

    // Partial patch preserves earlier overrides
    setBookLookOverride(book.id, { spine: 'mono' });
    const updated = getBookLook(book);
    expect(updated.material).toBe('leather');
    expect(updated.cloth).toBe('#7c1d25');
    expect(updated.spineStyle).toBe('mono');

    // Stored under the expected localStorage key
    const raw = localStorage.getItem(BOOK_LOOKS_STORAGE_KEY);
    expect(raw).toBeTruthy();
    expect(JSON.parse(raw!)[book.id]).toEqual({
      binding: 'leather',
      cloth: '#7c1d25',
      spine: 'mono',
    });
  });

  it('recomputes ink/foil contrast for light vs dark cloth and honors explicit foil', () => {
    const book = makeBook();

    // Light cloth -> dark ink
    setBookLookOverride(book.id, { cloth: '#d8cfbc' });
    const lightLook = getBookLook(book);
    expect(lightLook.cloth).toBe('#d8cfbc');
    expect(lightLook.ink).toBe('#1f1d1a');

    // Explicit foil override
    setBookLookOverride(book.id, { foil: '#c79b3b' });
    const foilLook = getBookLook(book);
    expect(foilLook.accent).toBe('#c79b3b');
    expect(foilLook.ink).toBe('#c79b3b');
  });

  it('resets overrides and notifies onBookLookChange listeners until unsubscribed', () => {
    const book = makeBook();
    const events: Array<{ id: string; hasOverride: boolean }> = [];
    const unsubscribe = onBookLookChange((bookId, override) => {
      events.push({ id: bookId, hasOverride: override !== null });
    });

    setBookLookOverride(book.id, { cloth: '#1f4a3d', spine: 'sans' });
    resetBookLookOverride(book.id);

    expect(hasBookLookOverride(book.id)).toBe(false);
    expect(getBookLook(book).cloth).toBe('#1d2f52');
    expect(events).toEqual([
      { id: book.id, hasOverride: true },
      { id: book.id, hasOverride: false },
    ]);

    unsubscribe();
    setBookLookOverride(book.id, { binding: 'leather' });
    expect(events).toHaveLength(2);
  });

  it('live-updates the Book3D on Shelf3D without losing selection state', () => {
    const shelf = new Shelf3D();
    const book = makeBook({ id: 'shelf-live-book' });
    shelf.setBooks([book]);
    shelf.selectBook(book.id);
    expect(shelf.selectedBook?.id).toBe(book.id);

    const spy = vi.fn();
    const unsub = onBookLookChange(spy);
    setBookLookOverride(book.id, {
      cloth: '#b23a2e',
      binding: 'leather',
      spine: 'sans',
    });

    expect(spy).toHaveBeenCalledTimes(1);
    expect(shelf.selectedBook?.id).toBe(book.id);
    expect(getBookLook(book)).toMatchObject({
      cloth: '#b23a2e',
      material: 'leather',
      spineStyle: 'sans',
    });

    unsub();
    shelf.dispose();
  });
});
