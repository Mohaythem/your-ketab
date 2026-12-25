import type { InkStroke } from '../bridge/types';
import { createInkStroke, getToolConfig } from './ink';

/**
 * A single word's bounding box in normalized page UV coordinates [0..1],
 * with origin at the top-left of the 2D page canvas.
 */
export interface WordBox {
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * A merged per-line selection highlight rectangle in normalized page UV coordinates [0..1].
 */
export interface SelectionRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface ScreenSelectionBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface TextSelectionSnapshot {
  side: 'left' | 'right';
  pageNum: number;
  text: string;
  rects: SelectionRect[];
  box: ScreenSelectionBox;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

/**
 * Finds the index of the word at or nearest to normalized page coordinates `(u, v)`.
 * Returns `-1` if `words` is empty or no word is within `maxDistance`.
 */
export function findWordAt(
  words: readonly WordBox[],
  u: number,
  v: number,
  maxDistance = 0.045,
): number {
  if (!words || words.length === 0 || !Number.isFinite(u) || !Number.isFinite(v)) {
    return -1;
  }

  let bestIdx = -1;
  let bestScore = maxDistance;

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const dx = u < w.x0 ? w.x0 - u : u > w.x1 ? u - w.x1 : 0;
    const dy = v < w.y0 ? w.y0 - v : v > w.y1 ? v - w.y1 : 0;

    if (dx === 0 && dy === 0) {
      return i;
    }

    // Weight vertical distance slightly higher so pointers stay locked to the current line
    const score = Math.hypot(dx, dy * 2.2);
    if (score <= bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  return bestIdx;
}

/**
 * Returns the inclusive slice of words between `startIdx` and `endIdx`
 * (works regardless of whether the user dragged forward or backward).
 */
export function selectWordRange(
  words: readonly WordBox[],
  startIdx: number,
  endIdx: number,
): WordBox[] {
  if (!words || words.length === 0) return [];
  if (!Number.isFinite(startIdx) || !Number.isFinite(endIdx)) return [];
  if (startIdx < 0 || endIdx < 0) return [];

  const maxIdx = words.length - 1;
  const lo = Math.max(0, Math.min(maxIdx, Math.floor(Math.min(startIdx, endIdx))));
  const hi = Math.max(0, Math.min(maxIdx, Math.floor(Math.max(startIdx, endIdx))));
  if (lo > hi) return [];

  return words.slice(lo, hi + 1);
}

/**
 * Joins selected words into clean copyable / searchable text.
 */
export function joinSelectedWords(selectedWords: readonly WordBox[]): string {
  if (!selectedWords || selectedWords.length === 0) return '';
  return selectedWords
    .map((w) => w.text.trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Merges selected words that share the same visual line into clean per-line rectangles.
 */
export function mergeLineRects(selectedWords: readonly WordBox[]): SelectionRect[] {
  if (!selectedWords || selectedWords.length === 0) return [];

  const rects: SelectionRect[] = [];
  let current: SelectionRect | null = null;

  for (const w of selectedWords) {
    const x0 = clamp01(Math.min(w.x0, w.x1));
    const x1 = clamp01(Math.max(w.x0, w.x1));
    const y0 = clamp01(Math.min(w.y0, w.y1));
    const y1 = clamp01(Math.max(w.y0, w.y1));

    if (!current) {
      current = { x0, y0, x1, y1 };
      continue;
    }

    const curH = Math.max(0.004, current.y1 - current.y0);
    const wordH = Math.max(0.004, y1 - y0);
    const curMidY = (current.y0 + current.y1) * 0.5;
    const wordMidY = (y0 + y1) * 0.5;
    const sameLine = Math.abs(wordMidY - curMidY) <= Math.max(curH, wordH) * 0.6;

    if (sameLine) {
      current.x0 = Math.min(current.x0, x0);
      current.x1 = Math.max(current.x1, x1);
      current.y0 = Math.min(current.y0, y0);
      current.y1 = Math.max(current.y1, y1);
    } else {
      rects.push(current);
      current = { x0, y0, x1, y1 };
    }
  }

  if (current) {
    rects.push(current);
  }

  return rects;
}

/**
 * Converts merged per-line selection rectangles into persisted highlighter InkStrokes.
 */
export function rectsToHighlighterStrokes(
  rects: readonly SelectionRect[],
  tool: 'yellow' | 'pink',
  pageAspect = 0.707,
): InkStroke[] {
  const safeAspect = Number.isFinite(pageAspect) && pageAspect > 0 ? pageAspect : 0.707;
  const cfg = getToolConfig(tool);
  const strokes: InkStroke[] = [];

  for (const rect of rects) {
    const x0 = clamp01(rect.x0);
    const x1 = clamp01(rect.x1);
    const y0 = clamp01(rect.y0);
    const y1 = clamp01(rect.y1);
    if (x1 <= x0 && y1 <= y0) continue;

    const midY = (y0 + y1) * 0.5;
    const lineHeightNormW = (y1 - y0) / safeAspect;
    const strokeWidth = Math.max(0.012, Math.min(0.06, lineHeightNormW * 1.15 || cfg.width));

    const stroke = createInkStroke(tool, [x0, midY]);
    stroke.width = strokeWidth;
    stroke.color = cfg.color;
    stroke.opacity = cfg.opacity;

    const midX = (x0 + x1) * 0.5;
    stroke.points = [
      [x0, midY],
      [midX, midY],
      [x1, midY],
    ];
    strokes.push(stroke);
  }

  return strokes;
}
