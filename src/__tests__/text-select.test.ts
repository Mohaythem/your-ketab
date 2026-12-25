import { describe, expect, it } from 'vitest';
import type { Book } from '../bridge/types';
import { getSamplePageWords } from '../reader/sample-pages';
import {
  findWordAt,
  joinSelectedWords,
  mergeLineRects,
  rectsToHighlighterStrokes,
  selectWordRange,
  type WordBox,
} from '../reader/text-select';

const SAMPLE_WORDS: WordBox[] = [
  // Line 1
  { text: 'When', x0: 0.1, y0: 0.2, x1: 0.2, y1: 0.23 },
  { text: 'daylight', x0: 0.22, y0: 0.2, x1: 0.36, y1: 0.23 },
  { text: 'enters', x0: 0.38, y0: 0.2, x1: 0.49, y1: 0.23 },
  // Line 2
  { text: 'a', x0: 0.1, y0: 0.26, x1: 0.13, y1: 0.29 },
  { text: 'quiet', x0: 0.15, y0: 0.26, x1: 0.26, y1: 0.29 },
  { text: 'room.', x0: 0.28, y0: 0.26, x1: 0.4, y1: 0.29 },
  // Line 3
  { text: 'Stillness', x0: 0.1, y0: 0.32, x1: 0.26, y1: 0.35 },
];

function makeSampleBook(overrides: Partial<Book> = {}): Book {
  return {
    id: 'sample-arch',
    title: 'The Architecture of Quiet Spaces',
    author: 'Henrik Lindholm',
    filePath: 'sample://architecture',
    format: 'pdf',
    pageCount: 48,
    currentPage: 1,
    aspect: 0.707,
    spineColor: '#5c4033',
    shelfId: null,
    coverData: null,
    rtl: false,
    addedAt: Date.now(),
    lastOpenedAt: null,
    ...overrides,
  };
}

describe('text-select utilities', () => {
  it('findWordAt returns exact word index when inside a word box', () => {
    expect(findWordAt(SAMPLE_WORDS, 0.25, 0.215)).toBe(1);
    expect(findWordAt(SAMPLE_WORDS, 0.2, 0.275)).toBe(4);
    expect(findWordAt(SAMPLE_WORDS, 0.15, 0.335)).toBe(6);
  });

  it('findWordAt snaps to nearest word on the same line within tolerance and rejects distant points', () => {
    // Space between "When" and "daylight"
    expect(findWordAt(SAMPLE_WORDS, 0.21, 0.215, 0.04)).toBe(0);
    // Slightly past end of line 1
    expect(findWordAt(SAMPLE_WORDS, 0.52, 0.215, 0.05)).toBe(2);
    // Far in blank bottom margin
    expect(findWordAt(SAMPLE_WORDS, 0.85, 0.92, 0.045)).toBe(-1);
    expect(findWordAt([], 0.2, 0.2)).toBe(-1);
  });

  it('selectWordRange supports both forward and backward drag order', () => {
    const forward = selectWordRange(SAMPLE_WORDS, 1, 4);
    expect(forward.map((w) => w.text)).toEqual(['daylight', 'enters', 'a', 'quiet']);

    const backward = selectWordRange(SAMPLE_WORDS, 4, 1);
    expect(backward.map((w) => w.text)).toEqual(['daylight', 'enters', 'a', 'quiet']);

    expect(selectWordRange(SAMPLE_WORDS, -1, 2)).toEqual([]);
    expect(selectWordRange([], 0, 1)).toEqual([]);
  });

  it('joinSelectedWords joins words cleanly into a single string', () => {
    const selected = selectWordRange(SAMPLE_WORDS, 0, 5);
    expect(joinSelectedWords(selected)).toBe('When daylight enters a quiet room.');
    expect(joinSelectedWords([])).toBe('');
  });

  it('mergeLineRects collapses multi-line selections into one clean rect per visual line', () => {
    const selected = selectWordRange(SAMPLE_WORDS, 1, 6);
    const rects = mergeLineRects(selected);

    expect(rects).toHaveLength(3);
    // Line 1: "daylight" .. "enters"
    expect(rects[0]).toEqual({ x0: 0.22, y0: 0.2, x1: 0.49, y1: 0.23 });
    // Line 2: "a" .. "room."
    expect(rects[1]).toEqual({ x0: 0.1, y0: 0.26, x1: 0.4, y1: 0.29 });
    // Line 3: "Stillness"
    expect(rects[2]).toEqual({ x0: 0.1, y0: 0.32, x1: 0.26, y1: 0.35 });
  });

  it('rectsToHighlighterStrokes creates persisted yellow and pink InkStrokes', () => {
    const rects = mergeLineRects(selectWordRange(SAMPLE_WORDS, 0, 4));
    const yellowStrokes = rectsToHighlighterStrokes(rects, 'yellow', 0.707);
    const pinkStrokes = rectsToHighlighterStrokes(rects, 'pink', 0.707);

    expect(yellowStrokes).toHaveLength(2);
    expect(yellowStrokes[0].tool).toBe('yellow');
    expect(yellowStrokes[0].points.length).toBe(3);
    expect(yellowStrokes[0].points[0][0]).toBeCloseTo(0.1, 4);
    expect(yellowStrokes[0].points[2][0]).toBeCloseTo(0.49, 4);

    expect(pinkStrokes).toHaveLength(2);
    expect(pinkStrokes[0].tool).toBe('pink');
  });

  it('getSamplePageWords returns normalized [0..1] WordBoxes for LTR and RTL sample books', () => {
    const ltrBook = makeSampleBook();
    const page3Words = getSamplePageWords(ltrBook, 3);
    expect(page3Words.length).toBeGreaterThan(20);
    for (const w of page3Words) {
      expect(w.text.length).toBeGreaterThan(0);
      expect(w.x0).toBeGreaterThanOrEqual(0);
      expect(w.x1).toBeLessThanOrEqual(1);
      expect(w.x1).toBeGreaterThanOrEqual(w.x0);
      expect(w.y0).toBeGreaterThanOrEqual(0);
      expect(w.y1).toBeLessThanOrEqual(1);
      expect(w.y1).toBeGreaterThanOrEqual(w.y0);
    }

    const rtlBook = makeSampleBook({
      id: 'sample-ar',
      title: 'رسائل من ميناء الإسكندرية',
      author: 'سليم المنصور',
      filePath: 'sample://arabic-alexandria',
      rtl: true,
    });
    const rtlWords = getSamplePageWords(rtlBook, 3);
    expect(rtlWords.length).toBeGreaterThan(15);
    expect(rtlWords.some((w) => /[\u0600-\u06FF]/.test(w.text))).toBe(true);
  });
});
