import { describe, expect, it } from 'vitest';
import type { Book } from '../bridge/types';
import { filterAndSortBooks } from '../ui/library-filters';
import { SAMPLE_BOOKS } from '../ui/sample-books';

function makeSampleLibrary(): Book[] {
  return SAMPLE_BOOKS.map((seed, idx) => ({
    id: `sample-${idx + 1}`,
    title: seed.title,
    author: seed.author,
    filePath: seed.filePath,
    format: seed.format,
    pageCount: seed.pageCount,
    currentPage: 1,
    aspect: seed.aspect,
    spineColor: seed.spineColor,
    shelfId: idx % 2 === 0 ? 'shelf-a' : 'shelf-b',
    coverData: seed.coverData,
    rtl: false,
    addedAt: 1_700_000_000_000 + idx * 1000,
    lastOpenedAt: null,
  }));
}

describe('SAMPLE_BOOKS', () => {
  it('provides a valid, non-empty curated collection with unique paths', () => {
    expect(SAMPLE_BOOKS.length).toBeGreaterThanOrEqual(5);

    const paths = new Set<string>();
    for (const book of SAMPLE_BOOKS) {
      expect(book.title.trim().length).toBeGreaterThan(0);
      expect(book.author.trim().length).toBeGreaterThan(0);
      expect(book.format).toBe('pdf');
      expect(book.pageCount).toBeGreaterThan(0);
      expect(book.aspect).toBeGreaterThan(0.4);
      expect(book.aspect).toBeLessThan(1.2);
      expect(book.spineColor).toMatch(/^#[0-9a-f]{6}$/i);
      expect(paths.has(book.filePath)).toBe(false);
      paths.add(book.filePath);
    }
  });
});

describe('filterAndSortBooks', () => {
  it('filters by shelfId and returns all books when activeShelfId is "all"', () => {
    const books = makeSampleLibrary();

    const all = filterAndSortBooks(books, {
      activeShelfId: 'all',
      searchQuery: '',
      sortMode: 'recent',
    });
    expect(all).toHaveLength(books.length);

    const shelfA = filterAndSortBooks(books, {
      activeShelfId: 'shelf-a',
      searchQuery: '',
      sortMode: 'recent',
    });
    expect(shelfA.length).toBeGreaterThan(0);
    expect(shelfA.every((b) => b.shelfId === 'shelf-a')).toBe(true);
  });

  it('filters case-insensitively across title and author', () => {
    const books = makeSampleLibrary();

    const byTitle = filterAndSortBooks(books, {
      activeShelfId: 'all',
      searchQuery: '  celestial ',
      sortMode: 'recent',
    });
    expect(byTitle).toHaveLength(1);
    expect(byTitle[0].title).toContain('Celestial');

    const byAuthor = filterAndSortBooks(books, {
      activeShelfId: 'all',
      searchQuery: 'TAKAHASHI',
      sortMode: 'recent',
    });
    expect(byAuthor).toHaveLength(1);
    expect(byAuthor[0].author).toContain('Takahashi');

    const combined = filterAndSortBooks(books, {
      activeShelfId: 'shelf-a',
      searchQuery: 'takahashi',
      sortMode: 'recent',
    });
    expect(combined).toHaveLength(0);
  });

  it('sorts by recent, title, author, and pages without mutating input', () => {
    const books = makeSampleLibrary();
    const originalIds = books.map((b) => b.id);

    const byRecent = filterAndSortBooks(books, {
      activeShelfId: 'all',
      searchQuery: '',
      sortMode: 'recent',
    });
    expect(byRecent[0].addedAt).toBeGreaterThan(byRecent[byRecent.length - 1].addedAt);

    const byTitle = filterAndSortBooks(books, {
      activeShelfId: 'all',
      searchQuery: '',
      sortMode: 'title',
    });
    for (let i = 1; i < byTitle.length; i++) {
      expect(byTitle[i - 1].title.localeCompare(byTitle[i].title)).toBeLessThanOrEqual(0);
    }

    const byPages = filterAndSortBooks(books, {
      activeShelfId: 'all',
      searchQuery: '',
      sortMode: 'pages',
    });
    for (let i = 1; i < byPages.length; i++) {
      expect(byPages[i - 1].pageCount).toBeGreaterThanOrEqual(byPages[i].pageCount);
    }

    const withEmptyAuthor: Book[] = [
      { ...books[0], id: 'no-author', author: '', title: 'Aaa' },
      { ...books[1], id: 'has-author', author: 'Clara', title: 'Zzz' },
    ];
    const byAuthor = filterAndSortBooks(withEmptyAuthor, {
      activeShelfId: 'all',
      searchQuery: '',
      sortMode: 'author',
    });
    expect(byAuthor.map((b) => b.id)).toEqual(['has-author', 'no-author']);

    // Original array untouched
    expect(books.map((b) => b.id)).toEqual(originalIds);
  });
});
