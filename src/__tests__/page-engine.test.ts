import { describe, expect, it, vi } from 'vitest';
import type { Book, PlatformBridge } from '../bridge/types';
import {
  extractPdfOutline,
  LruPageCache,
  nextSpreadPage,
  normalizeSpread,
  openBookSource,
  prevSpreadPage,
  type PdfOutlineDocumentLike,
} from '../reader/pdf-engine';
import { SamplePageSource } from '../reader/sample-pages';

function makeSampleBook(overrides: Partial<Book> = {}): Book {
  return {
    id: 'sample-1',
    title: 'The Architecture of Quiet Spaces',
    author: 'Clara Lindholm',
    filePath: 'sample://architecture-of-quiet-spaces.pdf',
    format: 'pdf',
    pageCount: 25,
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

describe('spread helpers', () => {
  it('normalizes pages into 1-2, 3-4, 5-6 dual-page spreads', () => {
    expect(normalizeSpread(1, 10)).toEqual({ left: 1, right: 2 });
    expect(normalizeSpread(2, 10)).toEqual({ left: 1, right: 2 });
    expect(normalizeSpread(3, 10)).toEqual({ left: 3, right: 4 });
    expect(normalizeSpread(4, 10)).toEqual({ left: 3, right: 4 });
    expect(normalizeSpread(10, 10)).toEqual({ left: 9, right: 10 });
  });

  it('handles odd page counts, single-page books, and out-of-bounds inputs', () => {
    expect(normalizeSpread(5, 5)).toEqual({ left: 5, right: null });
    expect(normalizeSpread(1, 1)).toEqual({ left: 1, right: null });
    expect(normalizeSpread(0, 8)).toEqual({ left: 1, right: 2 });
    expect(normalizeSpread(-12, 8)).toEqual({ left: 1, right: 2 });
    expect(normalizeSpread(999, 7)).toEqual({ left: 7, right: null });
    expect(normalizeSpread(Number.NaN, 8)).toEqual({ left: 1, right: 2 });
  });

  it('computes nextSpreadPage and prevSpreadPage with bounds clamping', () => {
    expect(nextSpreadPage(1, 6)).toBe(3);
    expect(nextSpreadPage(2, 6)).toBe(3);
    expect(nextSpreadPage(3, 6)).toBe(5);
    expect(nextSpreadPage(5, 6)).toBe(5);
    expect(nextSpreadPage(6, 6)).toBe(5);

    expect(nextSpreadPage(3, 5)).toBe(5);
    expect(nextSpreadPage(5, 5)).toBe(5);
    expect(nextSpreadPage(1, 1)).toBe(1);

    expect(prevSpreadPage(1, 6)).toBe(1);
    expect(prevSpreadPage(2, 6)).toBe(1);
    expect(prevSpreadPage(3, 6)).toBe(1);
    expect(prevSpreadPage(4, 6)).toBe(1);
    expect(prevSpreadPage(5, 6)).toBe(3);
    expect(prevSpreadPage(6, 6)).toBe(3);
  });
});

describe('LruPageCache', () => {
  it('evicts the least recently used entry and refreshes recency on get', () => {
    const evicted: string[] = [];
    const cache = new LruPageCache<string>(3, (val) => evicted.push(val));

    cache.set('1', 'page-1');
    cache.set('2', 'page-2');
    cache.set('3', 'page-3');
    expect(cache.size).toBe(3);

    // Touch '1' so '2' becomes the oldest
    expect(cache.get('1')).toBe('page-1');

    cache.set('4', 'page-4');
    expect(cache.size).toBe(3);
    expect(cache.has('2')).toBe(false);
    expect(cache.has('1')).toBe(true);
    expect(cache.has('3')).toBe(true);
    expect(cache.has('4')).toBe(true);
    expect(evicted).toEqual(['page-2']);

    cache.clear();
    expect(cache.size).toBe(0);
    expect(evicted).toEqual(['page-2', 'page-3', 'page-1', 'page-4']);
  });
});

describe('SamplePageSource & openBookSource', () => {
  it('routes sample:// books to SamplePageSource without calling bridge.readFileBytes', async () => {
    const readFileBytes = vi.fn();
    const fakeBridge = { readFileBytes } as unknown as PlatformBridge;
    const book = makeSampleBook({ pageCount: 12, aspect: 0.72 });

    const source = await openBookSource(book, fakeBridge);
    expect(source).toBeInstanceOf(SamplePageSource);
    expect(readFileBytes).not.toHaveBeenCalled();
    expect(source.pageCount).toBe(12);
    expect(source.aspect).toBeCloseTo(0.72, 2);

    // Renders, caches, and clamps out-of-bounds page numbers
    const p1a = await source.renderPage(1, 1);
    const p1b = await source.renderPage(0, 1); // clamps to page 1 -> cache hit
    expect(p1a).toBe(p1b);
    expect(p1a.width).toBeGreaterThan(800);
    expect(p1a.height).toBe(1280);

    const pLast = await source.renderPage(999, 1);
    const p12 = await source.renderPage(12, 1);
    expect(pLast).toBe(p12);

    // Dispose invalidates further renders
    source.dispose();
    await expect(source.renderPage(1)).rejects.toThrow(/disposed/i);
  });
});

describe('extractPdfOutline', () => {
  it('flattens nested PDF outline items and resolves named and explicit destinations', async () => {
    const pageRefA = { num: 10, gen: 0 };
    const pageRefB = { num: 20, gen: 0 };
    const fakePdf: PdfOutlineDocumentLike = {
      getOutline: async () => [
        {
          title: '  Part I: Foundations  ',
          dest: 'ch1-named',
          items: [
            { title: '1.1 Light & Space', dest: [pageRefB, { name: 'XYZ' }] },
            { title: '1.2 Direct Index', dest: [6] },
          ],
        },
        {
          title: 'Unresolvable Node',
          dest: 'missing-dest',
        },
      ],
      getDestination: async (id: string) => (id === 'ch1-named' ? [pageRefA] : null),
      getPageIndex: async (ref: unknown) => {
        if (ref === pageRefA) return 0;
        if (ref === pageRefB) return 3;
        throw new Error('Unknown ref');
      },
    };

    const outline = await extractPdfOutline(fakePdf, 20);
    expect(outline).toEqual([
      { title: 'Part I: Foundations', page: 1, depth: 0 },
      { title: '1.1 Light & Space', page: 4, depth: 1 },
      { title: '1.2 Direct Index', page: 7, depth: 1 },
    ]);
  });
});
