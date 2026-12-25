/// <reference types="vite/client" />
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { Book, PlatformBridge, SearchHit } from '../bridge/types';
import { TypesetPageSource } from '../typeset/engine';
import { parseEpub, parseMarkdown, parsePlainText } from '../typeset/parsers';
import type { TypesetStyleId } from '../typeset/styles';
import { SamplePageSource } from './sample-pages';
import type { WordBox } from './text-select';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface OutlineItem {
  title: string;
  page: number;
  depth: number;
}

export interface PageSource {
  readonly pageCount: number;
  readonly aspect: number;
  renderPage(pageNum: number, scale?: number): Promise<HTMLCanvasElement>;
  prefetchAround(pageNum: number): void;
  searchText(query: string): Promise<SearchHit[]>;
  getPageWords?(pageNum: number): Promise<WordBox[]>;
  getOutline?(): Promise<OutlineItem[]>;
  renderThumbnail?(pageNum: number, maxWidth?: number): Promise<HTMLCanvasElement | null>;
  setStyle?(styleId: TypesetStyleId): void;
  dispose(): void;
}

export function buildSearchSnippet(text: string, matchIndex: number, queryLen: number): string {
  const radius = 42;
  const start = Math.max(0, matchIndex - radius);
  const end = Math.min(text.length, matchIndex + queryLen + radius);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < text.length ? '…' : '';
  return `${prefix}${text.slice(start, end).replace(/\s+/g, ' ').trim()}${suffix}`;
}

export interface SpreadPages {
  left: number;
  right: number | null;
}

/**
 * Normalizes any 1-indexed page number into a dual-page spread (1-2, 3-4, 5-6...).
 */
export function normalizeSpread(page: number, pageCount: number): SpreadPages {
  const safeCount = Math.max(1, Math.floor(Number.isFinite(pageCount) ? pageCount : 1));
  const raw = Number.isFinite(page) ? Math.floor(page) : 1;
  const clamped = Math.max(1, Math.min(safeCount, raw));
  const left = clamped % 2 === 1 ? clamped : clamped - 1;
  const right = left + 1 <= safeCount ? left + 1 : null;
  return { left, right };
}

/**
 * Returns the left page number of the next spread, clamped to the last spread.
 */
export function nextSpreadPage(current: number, pageCount: number): number {
  const safeCount = Math.max(1, Math.floor(Number.isFinite(pageCount) ? pageCount : 1));
  const { left } = normalizeSpread(current, safeCount);
  const next = left + 2;
  return next <= safeCount ? next : left;
}

/**
 * Returns the left page number of the previous spread, clamped to page 1.
 */
export function prevSpreadPage(current: number, pageCount: number): number {
  const { left } = normalizeSpread(current, pageCount);
  return Math.max(1, left - 2);
}

/**
 * Lightweight LRU cache for rendered page canvases.
 */
export class LruPageCache<T> {
  private readonly maxEntries: number;
  private readonly onEvict?: (value: T) => void;
  private readonly map = new Map<string, T>();

  constructor(maxEntries = 12, onEvict?: (value: T) => void) {
    this.maxEntries = Math.max(1, Math.floor(maxEntries));
    this.onEvict = onEvict;
  }

  get size(): number {
    return this.map.size;
  }

  has(key: string): boolean {
    return this.map.has(key);
  }

  get(key: string): T | undefined {
    const value = this.map.get(key);
    if (value === undefined) return undefined;
    // Refresh recency
    this.map.delete(key);
    this.map.set(key, value);
    return value;
  }

  set(key: string, value: T): void {
    if (this.map.has(key)) {
      const prev = this.map.get(key)!;
      this.map.delete(key);
      if (prev !== value && this.onEvict) {
        this.onEvict(prev);
      }
    }
    this.map.set(key, value);

    while (this.map.size > this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey === undefined) break;
      const oldestVal = this.map.get(oldestKey)!;
      this.map.delete(oldestKey);
      this.onEvict?.(oldestVal);
    }
  }

  delete(key: string): boolean {
    const existing = this.map.get(key);
    if (existing === undefined) return false;
    this.map.delete(key);
    this.onEvict?.(existing);
    return true;
  }

  clear(): void {
    if (this.onEvict) {
      for (const value of this.map.values()) {
        this.onEvict(value);
      }
    }
    this.map.clear();
  }
}

const BASE_PAGE_WIDTH = 900;
const MAX_CANVAS_DIM = 2400;
const DEFAULT_THUMB_WIDTH = 180;
const MAX_THUMB_CACHE_ENTRIES = 24;

interface PdfOutlineNodeLike {
  title?: string;
  dest?: string | unknown[] | null;
  items?: PdfOutlineNodeLike[];
}

export interface PdfOutlineDocumentLike {
  getOutline(): Promise<PdfOutlineNodeLike[] | null>;
  getDestination(id: string): Promise<unknown[] | null>;
  getPageIndex(ref: unknown): Promise<number>;
}

/**
 * Extracts a flattened table of contents from a pdf.js document using
 * getOutline / getDestination / getPageIndex.
 */
export async function extractPdfOutline(
  pdf: PdfOutlineDocumentLike,
  pageCount: number,
): Promise<OutlineItem[]> {
  const rawOutline = await pdf.getOutline();
  if (!rawOutline || rawOutline.length === 0) return [];

  const safeCount = Math.max(1, Math.floor(pageCount));
  const result: OutlineItem[] = [];

  const resolvePage = async (dest: string | unknown[] | null | undefined): Promise<number | null> => {
    if (!dest) return null;
    try {
      const resolved = typeof dest === 'string' ? await pdf.getDestination(dest) : dest;
      if (!Array.isArray(resolved) || resolved.length === 0) return null;
      const ref = resolved[0];
      let pageIndex: number | null = null;
      if (typeof ref === 'number' && Number.isFinite(ref)) {
        pageIndex = ref;
      } else if (ref && typeof ref === 'object') {
        pageIndex = await pdf.getPageIndex(ref);
      }
      if (pageIndex === null || !Number.isFinite(pageIndex)) return null;
      return Math.max(1, Math.min(safeCount, Math.floor(pageIndex) + 1));
    } catch {
      return null;
    }
  };

  const walk = async (nodes: PdfOutlineNodeLike[], depth: number): Promise<void> => {
    for (const node of nodes) {
      const page = await resolvePage(node.dest);
      if (page !== null) {
        const title = (node.title ?? '').replace(/\s+/g, ' ').trim() || 'Untitled';
        result.push({ title, page, depth });
      }
      if (Array.isArray(node.items) && node.items.length > 0) {
        await walk(node.items, depth + 1);
      }
    }
  };

  await walk(rawOutline, 0);
  return result;
}

export class PdfPageSource implements PageSource {
  readonly pageCount: number;
  readonly aspect: number;

  private readonly loadingTask: pdfjsLib.PDFDocumentLoadingTask;
  private readonly pdf: pdfjsLib.PDFDocumentProxy;
  private readonly cache: LruPageCache<HTMLCanvasElement>;
  private readonly thumbCache: LruPageCache<HTMLCanvasElement>;
  private readonly inFlight = new Map<string, Promise<HTMLCanvasElement>>();
  private readonly thumbInFlight = new Map<string, Promise<HTMLCanvasElement | null>>();
  private readonly textCache = new Map<number, string>();
  private readonly wordsCache = new Map<number, WordBox[]>();
  private outlineCache: OutlineItem[] | null = null;
  private disposed = false;

  private constructor(
    loadingTask: pdfjsLib.PDFDocumentLoadingTask,
    pdf: pdfjsLib.PDFDocumentProxy,
    aspect: number,
    maxCacheEntries = 12,
  ) {
    this.loadingTask = loadingTask;
    this.pdf = pdf;
    this.pageCount = Math.max(1, pdf.numPages);
    this.aspect = aspect;
    this.cache = new LruPageCache<HTMLCanvasElement>(maxCacheEntries, (canvas) => {
      canvas.width = 0;
      canvas.height = 0;
    });
    this.thumbCache = new LruPageCache<HTMLCanvasElement>(MAX_THUMB_CACHE_ENTRIES, (canvas) => {
      canvas.width = 0;
      canvas.height = 0;
    });
  }

  static async open(
    bytes: Uint8Array,
    fallbackAspect = 0.72,
  ): Promise<PdfPageSource> {
    const copy = bytes.slice();
    const loadingTask = pdfjsLib.getDocument({ data: copy });
    const pdf = await loadingTask.promise;

    let aspect =
      Number.isFinite(fallbackAspect) && fallbackAspect > 0 ? fallbackAspect : 0.72;
    try {
      const page1 = await pdf.getPage(1);
      const vp = page1.getViewport({ scale: 1 });
      if (vp.width > 0 && vp.height > 0) {
        aspect = Math.max(0.45, Math.min(1.4, vp.width / vp.height));
      }
      page1.cleanup();
    } catch {
      // Keep fallback aspect if page 1 inspection fails
    }

    return new PdfPageSource(loadingTask, pdf, aspect);
  }

  async renderPage(pageNum: number, scale = 1): Promise<HTMLCanvasElement> {
    if (this.disposed) {
      throw new Error('PdfPageSource has been disposed');
    }

    const clampedPage = Math.max(1, Math.min(this.pageCount, Math.floor(pageNum)));
    const safeScale = Math.max(0.5, Math.min(2.5, Number.isFinite(scale) ? scale : 1));
    const cacheKey = `${clampedPage}@${safeScale.toFixed(2)}`;

    const cached = this.cache.get(cacheKey);
    if (cached) {
      return cached;
    }

    const pending = this.inFlight.get(cacheKey);
    if (pending) {
      return pending;
    }

    const job = this.renderPageUncached(clampedPage, safeScale, cacheKey).finally(() => {
      this.inFlight.delete(cacheKey);
    });
    this.inFlight.set(cacheKey, job);
    return job;
  }

  private async renderPageUncached(
    pageNum: number,
    scale: number,
    cacheKey: string,
  ): Promise<HTMLCanvasElement> {
    const page = await this.pdf.getPage(pageNum);
    try {
      const baseVp = page.getViewport({ scale: 1 });
      const targetWidth = BASE_PAGE_WIDTH * scale;
      let renderScale = baseVp.width > 0 ? targetWidth / baseVp.width : scale;

      const maxDim = Math.max(baseVp.width * renderScale, baseVp.height * renderScale);
      if (maxDim > MAX_CANVAS_DIM && maxDim > 0) {
        renderScale *= MAX_CANVAS_DIM / maxDim;
      }

      const viewport = page.getViewport({ scale: renderScale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));

      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#faf7f0';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({
          canvas,
          canvasContext: ctx,
          viewport,
        }).promise;
      }

      if (this.disposed) {
        canvas.width = 0;
        canvas.height = 0;
        throw new Error('PdfPageSource has been disposed');
      }

      this.cache.set(cacheKey, canvas);
      return canvas;
    } finally {
      page.cleanup();
    }
  }

  prefetchAround(pageNum: number): void {
    if (this.disposed) return;
    const { left } = normalizeSpread(pageNum, this.pageCount);
    const neighbors = [left, left + 1, left + 2, left + 3, left - 2, left - 1].filter(
      (p) => p >= 1 && p <= this.pageCount,
    );

    queueMicrotask(() => {
      if (this.disposed) return;
      for (const p of neighbors) {
        if (this.disposed) break;
        const key = `${p}@1.00`;
        if (!this.cache.has(key) && !this.inFlight.has(key)) {
          void this.renderPage(p, 1).catch(() => {});
        }
      }
    });
  }

  async searchText(query: string): Promise<SearchHit[]> {
    const trimmed = query.trim();
    if (!trimmed || this.disposed) return [];
    const needle = trimmed.toLowerCase();
    const hits: SearchHit[] = [];
    const maxHits = 50;

    for (let pageNum = 1; pageNum <= this.pageCount; pageNum++) {
      if (this.disposed || hits.length >= maxHits) break;
      let pageText = this.textCache.get(pageNum);
      if (pageText === undefined) {
        try {
          const page = await this.pdf.getPage(pageNum);
          try {
            const content = await page.getTextContent();
            const parts: string[] = [];
            for (const item of content.items) {
              if ('str' in item && typeof item.str === 'string' && item.str.length > 0) {
                parts.push(item.str);
              }
            }
            pageText = parts.join(' ').replace(/\s+/g, ' ').trim();
          } finally {
            page.cleanup();
          }
        } catch {
          pageText = '';
        }
        if (this.disposed) break;
        this.textCache.set(pageNum, pageText);
      }

      const idx = pageText.toLowerCase().indexOf(needle);
      if (idx !== -1) {
        hits.push({
          page: pageNum,
          snippet: buildSearchSnippet(pageText, idx, trimmed.length),
        });
      }
    }

    return hits;
  }

  async getPageWords(pageNum: number): Promise<WordBox[]> {
    if (this.disposed) return [];
    const clampedPage = Math.max(1, Math.min(this.pageCount, Math.floor(pageNum)));
    const cached = this.wordsCache.get(clampedPage);
    if (cached) return cached;

    const words: WordBox[] = [];
    try {
      const page = await this.pdf.getPage(clampedPage);
      try {
        const viewport = page.getViewport({ scale: 1 });
        const vpW = Math.max(1, viewport.width);
        const vpH = Math.max(1, viewport.height);
        const content = await page.getTextContent();
        const vpScale = Math.hypot(viewport.transform[0], viewport.transform[1]) || 1;

        for (const rawItem of content.items) {
          if (
            !('str' in rawItem) ||
            typeof rawItem.str !== 'string' ||
            rawItem.str.trim().length === 0 ||
            !('transform' in rawItem) ||
            !Array.isArray(rawItem.transform)
          ) {
            continue;
          }

          const str = rawItem.str;
          const tx = pdfjsLib.Util.transform(viewport.transform, rawItem.transform);
          const fontH =
            Math.hypot(tx[2], tx[3]) ||
            Math.hypot(tx[0], tx[1]) ||
            (typeof rawItem.height === 'number' && rawItem.height > 0 ? rawItem.height * vpScale : 12);
          const rawWidth =
            typeof rawItem.width === 'number' && rawItem.width > 0
              ? rawItem.width * vpScale
              : fontH * 0.55 * str.length;

          const xStart = tx[4];
          const yTop = tx[5] - fontH * 0.85;
          const yBot = tx[5] + fontH * 0.2;

          const y0 = Math.max(0, Math.min(1, yTop / vpH));
          const y1 = Math.max(y0, Math.min(1, yBot / vpH));

          const wordRe = /\S+/g;
          let match: RegExpExecArray | null;
          while ((match = wordRe.exec(str)) !== null) {
            const wordText = match[0];
            const startRatio = match.index / str.length;
            const endRatio = (match.index + wordText.length) / str.length;
            const wx0 = xStart + startRatio * rawWidth;
            const wx1 = xStart + endRatio * rawWidth;
            const x0 = Math.max(0, Math.min(1, Math.min(wx0, wx1) / vpW));
            const x1 = Math.max(x0, Math.min(1, Math.max(wx0, wx1) / vpW));
            words.push({ text: wordText, x0, y0, x1, y1 });
          }
        }
      } finally {
        page.cleanup();
      }
    } catch {
      return [];
    }

    if (this.disposed) return [];
    this.wordsCache.set(clampedPage, words);
    return words;
  }

  async getOutline(): Promise<OutlineItem[]> {
    if (this.disposed) return [];
    if (this.outlineCache) {
      return this.outlineCache.map((item) => ({ ...item }));
    }
    try {
      const items = await extractPdfOutline(
        this.pdf as unknown as PdfOutlineDocumentLike,
        this.pageCount,
      );
      if (this.disposed) return [];
      this.outlineCache = items;
      return items.map((item) => ({ ...item }));
    } catch {
      return [];
    }
  }

  async renderThumbnail(
    pageNum: number,
    maxWidth = DEFAULT_THUMB_WIDTH,
  ): Promise<HTMLCanvasElement | null> {
    if (this.disposed) return null;

    const clampedPage = Math.max(1, Math.min(this.pageCount, Math.floor(pageNum)));
    const safeWidth = Math.max(
      48,
      Math.min(480, Math.round(Number.isFinite(maxWidth) ? maxWidth : DEFAULT_THUMB_WIDTH)),
    );
    const cacheKey = `${clampedPage}@${safeWidth}`;

    const cached = this.thumbCache.get(cacheKey);
    if (cached) return cached;

    const pending = this.thumbInFlight.get(cacheKey);
    if (pending) return pending;

    const job = this.renderThumbnailUncached(clampedPage, safeWidth, cacheKey).finally(() => {
      this.thumbInFlight.delete(cacheKey);
    });
    this.thumbInFlight.set(cacheKey, job);
    return job;
  }

  private async renderThumbnailUncached(
    pageNum: number,
    maxWidth: number,
    cacheKey: string,
  ): Promise<HTMLCanvasElement | null> {
    try {
      const page = await this.pdf.getPage(pageNum);
      try {
        const baseVp = page.getViewport({ scale: 1 });
        const renderScale = baseVp.width > 0 ? maxWidth / baseVp.width : 0.25;
        const viewport = page.getViewport({ scale: renderScale });

        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));

        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#faf7f0';
          ctx.fillRect(0, 0, canvas.width, canvas.height);

          await page.render({
            canvas,
            canvasContext: ctx,
            viewport,
          }).promise;
        }

        if (this.disposed) {
          canvas.width = 0;
          canvas.height = 0;
          return null;
        }

        this.thumbCache.set(cacheKey, canvas);
        return canvas;
      } finally {
        page.cleanup();
      }
    } catch {
      return null;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.inFlight.clear();
    this.thumbInFlight.clear();
    this.textCache.clear();
    this.wordsCache.clear();
    this.outlineCache = null;
    this.cache.clear();
    this.thumbCache.clear();
    void this.pdf.cleanup().catch(() => {});
    void this.loadingTask.destroy().catch(() => {});
  }
}

export async function openBookSource(
  book: Book,
  bridge: PlatformBridge,
): Promise<PageSource> {
  if (book.filePath.startsWith('sample://')) {
    return new SamplePageSource(book);
  }
  const bytes = await bridge.readFileBytes(book.filePath);

  if (book.format === 'epub') {
    const doc = parseEpub(bytes, book.title);
    if (book.rtl) doc.rtl = true;
    return new TypesetPageSource(doc, {
      spineColor: book.spineColor,
      aspect: book.aspect,
    });
  }

  if (book.format === 'txt' || book.format === 'md') {
    const text = new TextDecoder('utf-8').decode(bytes);
    const doc =
      book.format === 'md'
        ? parseMarkdown(text, book.title)
        : parsePlainText(text, book.title);
    if (book.rtl) doc.rtl = true;
    return new TypesetPageSource(doc, {
      spineColor: book.spineColor,
      aspect: book.aspect,
    });
  }

  return PdfPageSource.open(bytes, book.aspect);
}
