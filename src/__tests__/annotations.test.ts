import { beforeEach, describe, expect, it } from 'vitest';
import type { Book, InkStroke } from '../bridge/types';
import { WebBridge } from '../bridge/web-adapter';
import {
  createInkStroke,
  getToolConfig,
  MARKER_COLORS,
  PEN_COLORS,
  PENCIL_COLORS,
  resetToolConfig,
  setToolConfig,
} from '../reader/ink';
import { SamplePageSource } from '../reader/sample-pages';

function makeStroke(id: string, tool: InkStroke['tool'] = 'pen'): InkStroke {
  return {
    id,
    tool,
    color: tool === 'yellow' ? '#f5dc52' : '#1b263b',
    width: tool === 'yellow' ? 16 : 2.2,
    opacity: tool === 'yellow' ? 0.42 : 0.95,
    points: [
      [0.12, 0.25],
      [0.35, 0.27],
      [0.58, 0.26],
    ],
  };
}

function makeArchitectureBook(overrides: Partial<Book> = {}): Book {
  return {
    id: 'arch-1',
    title: 'The Architecture of Quiet Spaces',
    author: 'Clara Lindholm',
    filePath: 'sample://architecture-of-quiet-spaces.pdf',
    format: 'pdf',
    pageCount: 40,
    currentPage: 1,
    aspect: 0.7,
    spineColor: '#2f4a3c',
    shelfId: 'default',
    coverData: null,
    rtl: false,
    addedAt: 1700000000000,
    lastOpenedAt: null,
    ...overrides,
  };
}

describe('WebBridge marks & bookmarks CRUD', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('saves, reads, lists, clears, and persists page ink marks', async () => {
    const bridge = new WebBridge();
    const book = await bridge.addBook({
      title: 'Test Book',
      author: 'Author',
      filePath: '/books/test.pdf',
      format: 'pdf',
      pageCount: 50,
      aspect: 0.72,
      spineColor: '#2f4a3c',
      shelfId: 'default',
      coverData: null,
    });

    expect(await bridge.getPageMarks(book.id, 3)).toEqual([]);
    expect(await bridge.listBookMarks(book.id)).toEqual({});

    const s1 = makeStroke('s1', 'pen');
    const s2 = makeStroke('s2', 'yellow');
    await bridge.savePageMarks(book.id, 3, [s1, s2]);
    await bridge.savePageMarks(book.id, 8, [s2]);

    expect(await bridge.getPageMarks(book.id, 3)).toEqual([s1, s2]);

    // Reload from localStorage in a new instance
    const reloaded = new WebBridge();
    const allMarks = await reloaded.listBookMarks(book.id);
    expect(Object.keys(allMarks).map(Number).sort((a, b) => a - b)).toEqual([3, 8]);
    expect(allMarks[3]).toHaveLength(2);
    expect(allMarks[8]).toHaveLength(1);

    // Clearing a page with empty array removes it
    await reloaded.savePageMarks(book.id, 8, []);
    expect(await reloaded.getPageMarks(book.id, 8)).toEqual([]);
    expect(Object.keys(await reloaded.listBookMarks(book.id)).map(Number)).toEqual([3]);
  });

  it('adds, lists in page order, deletes, and persists bookmarks', async () => {
    const bridge = new WebBridge();
    const book = await bridge.addBook({
      title: 'Bookmarks Book',
      author: 'Author',
      filePath: '/books/bm.pdf',
      format: 'pdf',
      pageCount: 100,
      aspect: 0.72,
      spineColor: '#6b2737',
      shelfId: 'default',
      coverData: null,
    });

    const bmLate = await bridge.addBookmark(book.id, 24, '  Key diagram  ');
    const bmEarly = await bridge.addBookmark(book.id, 3, 'Chapter I');
    expect(bmLate.label).toBe('Key diagram');

    const reloaded = new WebBridge();
    const list = await reloaded.listBookmarks(book.id);
    expect(list.map((b) => b.id)).toEqual([bmEarly.id, bmLate.id]);

    await reloaded.deleteBookmark(bmEarly.id);
    expect((await reloaded.listBookmarks(book.id)).map((b) => b.id)).toEqual([bmLate.id]);
  });

  it('cascades deletion of marks and bookmarks when deleting a book', async () => {
    const bridge = new WebBridge();
    const book = await bridge.addBook({
      title: 'Cascade Book',
      author: 'Author',
      filePath: '/books/cascade.pdf',
      format: 'pdf',
      pageCount: 20,
      aspect: 0.7,
      spineColor: '#2f3e56',
      shelfId: 'default',
      coverData: null,
    });

    await bridge.savePageMarks(book.id, 2, [makeStroke('s1')]);
    await bridge.addBookmark(book.id, 2, 'Intro');

    await bridge.deleteBook(book.id);

    const reloaded = new WebBridge();
    expect(await reloaded.listBookMarks(book.id)).toEqual({});
    expect(await reloaded.listBookmarks(book.id)).toEqual([]);
  });
});

describe('SamplePageSource.searchText', () => {
  it('finds matching chapters and body text with snippets case-insensitively', async () => {
    const source = new SamplePageSource(makeArchitectureBook());

    const hits = await source.searchText('daylight');
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.some((h) => h.page === 2 || h.page === 3)).toBe(true);
    for (const hit of hits) {
      expect(hit.page).toBeGreaterThanOrEqual(1);
      expect(hit.page).toBeLessThanOrEqual(source.pageCount);
      expect(hit.snippet.toLowerCase()).toContain('daylight');
    }

    // Uppercase query matches identically
    const upperHits = await source.searchText('DAYLIGHT');
    expect(upperHits.length).toBe(hits.length);

    // Empty / non-matching queries return []
    expect(await source.searchText('   ')).toEqual([]);
    expect(await source.searchText('zzzz-nonexistent-term')).toEqual([]);

    source.dispose();
    expect(await source.searchText('daylight')).toEqual([]);
  });
});

describe('Ink tool customization and color presets', () => {
  beforeEach(() => {
    localStorage.clear();
    resetToolConfig();
  });

  it('exposes PEN_COLORS, PENCIL_COLORS, and MARKER_COLORS with hex colors', () => {
    expect(PEN_COLORS.length).toBeGreaterThanOrEqual(4);
    expect(PENCIL_COLORS.length).toBeGreaterThanOrEqual(3);
    expect(MARKER_COLORS.length).toBeGreaterThanOrEqual(5);

    for (const preset of [...PEN_COLORS, ...PENCIL_COLORS, ...MARKER_COLORS]) {
      expect(preset.color).toMatch(/^#[0-9a-f]{6}$/i);
      expect(preset.label.length).toBeGreaterThan(0);
    }
  });

  it('updates and clamps per-tool config and applies it to new strokes', () => {
    const redPen = PEN_COLORS.find((c) => c.id === 'red')!;
    const updated = setToolConfig('pen', { color: redPen.color, width: 0.008 });
    expect(updated.color).toBe(redPen.color);
    expect(updated.width).toBe(0.008);

    const stroke = createInkStroke('pen', [0.2, 0.3]);
    expect(stroke.color).toBe(redPen.color);
    expect(stroke.width).toBe(0.008);

    // Clamps out-of-range widths
    const clampedEraser = setToolConfig('eraser', { width: 99 });
    expect(clampedEraser.width).toBeLessThanOrEqual(0.08);
    expect(getToolConfig('eraser').width).toBe(clampedEraser.width);

    resetToolConfig('pen');
    expect(getToolConfig('pen').color).toBe(PEN_COLORS[0].color);
  });
});
