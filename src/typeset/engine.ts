import type { SearchHit } from '../bridge/types';
import {
  buildSearchSnippet,
  LruPageCache,
  normalizeSpread,
  type PageSource,
} from '../reader/pdf-engine';
import type { WordBox } from '../reader/text-select';
import type { ParsedDocument } from './parsers';
import {
  ARABIC_FONT_STACK,
  TYPESET_STYLES,
  type TypesetStyle,
  type TypesetStyleId,
} from './styles';

interface PaginatedItem {
  kind: 'chapter-heading' | 'paragraph';
  text: string;
  chapterIndex: number;
  chapterHeading: string;
  isFirstInChapter?: boolean;
}

interface VirtualPage {
  kind: 'title' | 'contents' | 'body';
  chapterHeading: string;
  items: PaginatedItem[];
  searchText: string;
}

export interface TypesetOptions {
  spineColor?: string;
  styleId?: TypesetStyleId;
  aspect?: number;
  maxCacheEntries?: number;
}

function estimateLines(text: string, charsPerLine: number): number {
  if (!text) return 1;
  return Math.max(1, Math.ceil(text.length / Math.max(18, charsPerLine)));
}

function wrapTextCanvas(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  firstLineIndent = 0,
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const limit = lines.length === 0 ? maxWidth - firstLineIndent : maxWidth;
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= limit || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function splitLongParagraph(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text];
  const words = text.split(/\s+/);
  const chunks: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length > maxChars && current) {
      chunks.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

export class TypesetPageSource implements PageSource {
  readonly aspect: number;
  readonly rtl: boolean;

  private readonly doc: ParsedDocument;
  private readonly spineColor: string;
  private readonly cache: LruPageCache<HTMLCanvasElement>;
  private readonly wordsCache = new Map<string, WordBox[]>();
  private styleId: TypesetStyleId;
  private pages: VirtualPage[] = [];
  private disposed = false;

  constructor(doc: ParsedDocument, options: TypesetOptions = {}) {
    this.doc = doc;
    this.rtl = doc.rtl;
    this.spineColor = options.spineColor || '#4f3829';
    this.aspect =
      options.aspect && Number.isFinite(options.aspect) && options.aspect > 0
        ? Math.max(0.55, Math.min(0.9, options.aspect))
        : 0.703;
    this.styleId = options.styleId ?? (doc.rtl ? 'arabic' : 'classic');
    this.cache = new LruPageCache<HTMLCanvasElement>(
      options.maxCacheEntries ?? 12,
      (canvas) => {
        canvas.width = 0;
        canvas.height = 0;
      },
    );
    this.paginate();
  }

  get pageCount(): number {
    return Math.max(1, this.pages.length);
  }

  getStyle(): TypesetStyleId {
    return this.styleId;
  }

  setStyle(styleId: TypesetStyleId): void {
    if (!TYPESET_STYLES[styleId] || styleId === this.styleId) return;
    this.styleId = styleId;
    this.cache.clear();
    this.wordsCache.clear();
    this.paginate();
  }

  private getActiveStyle(): TypesetStyle {
    return TYPESET_STYLES[this.styleId];
  }

  private paginate(): void {
    const style = this.getActiveStyle();
    const baseHeight = 1280;
    const baseWidth = Math.round(baseHeight * this.aspect);
    const contentW = baseWidth - style.marginOuter - style.marginInner;
    const contentH = baseHeight - style.marginTop - style.marginBottom;

    // Conservative character-per-line budget matching Canvas typography
    const avgCharWidth = style.fontSize * (this.rtl ? 0.48 : 0.52);
    const charsPerLine = Math.max(28, Math.floor(contentW / avgCharWidth));
    const maxBodyLines = Math.max(14, Math.floor(contentH / style.lineHeight));
    const maxChunkChars = Math.max(240, Math.floor(charsPerLine * (maxBodyLines - 4)));

    const pages: VirtualPage[] = [];

    // Page 1: Title page
    pages.push({
      kind: 'title',
      chapterHeading: this.doc.title,
      items: [],
      searchText: `${this.doc.title} ${this.doc.author}`.trim(),
    });

    // Page 2: Contents (if multiple chapters)
    const hasContents = this.doc.chapters.length >= 2;
    if (hasContents) {
      pages.push({
        kind: 'contents',
        chapterHeading: this.rtl ? 'الفهرس' : 'Contents',
        items: [],
        searchText: this.doc.chapters.map((c) => c.heading).join(' '),
      });
    }

    for (let chIdx = 0; chIdx < this.doc.chapters.length; chIdx++) {
      const chapter = this.doc.chapters[chIdx];
      let currentItems: PaginatedItem[] = [];
      let usedLines = 0;

      const pushPage = () => {
        if (currentItems.length === 0) return;
        pages.push({
          kind: 'body',
          chapterHeading: chapter.heading,
          items: currentItems,
          searchText: `${chapter.heading} ${currentItems.map((it) => it.text).join(' ')}`.trim(),
        });
        currentItems = [];
        usedLines = 0;
      };

      // Chapter heading item
      currentItems.push({
        kind: 'chapter-heading',
        text: chapter.heading,
        chapterIndex: chIdx,
        chapterHeading: chapter.heading,
      });
      usedLines += 4;

      let firstPara = true;
      for (const rawPara of chapter.paragraphs) {
        const chunks = splitLongParagraph(rawPara, maxChunkChars);
        for (const chunk of chunks) {
          const linesNeeded = estimateLines(chunk, charsPerLine) + 1;
          if (usedLines + linesNeeded > maxBodyLines && currentItems.length > 0) {
            pushPage();
          }
          currentItems.push({
            kind: 'paragraph',
            text: chunk,
            chapterIndex: chIdx,
            chapterHeading: chapter.heading,
            isFirstInChapter: firstPara,
          });
          usedLines += linesNeeded;
          firstPara = false;
        }
      }

      pushPage();
    }

    this.pages = pages;
  }

  async renderPage(pageNum: number, scale = 1): Promise<HTMLCanvasElement> {
    if (this.disposed) {
      throw new Error('TypesetPageSource has been disposed');
    }

    const clampedPage = Math.max(1, Math.min(this.pageCount, Math.floor(pageNum)));
    const safeScale = Math.max(0.5, Math.min(2.5, Number.isFinite(scale) ? scale : 1));
    const cacheKey = `${this.styleId}:${clampedPage}@${safeScale.toFixed(2)}`;

    const cached = this.cache.get(cacheKey);
    if (cached) return cached;

    const baseHeight = 1280;
    const baseWidth = Math.round(baseHeight * this.aspect);
    const width = Math.max(240, Math.round(baseWidth * safeScale));
    const height = Math.max(320, Math.round(baseHeight * safeScale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d');
    if (ctx) {
      const wordsKey = `${this.styleId}:${clampedPage}`;
      const collector: WordBox[] | null = this.wordsCache.has(wordsKey) ? null : [];
      ctx.save();
      ctx.scale(width / baseWidth, height / baseHeight);
      this.drawPageWithTracking(ctx, clampedPage, baseWidth, baseHeight, collector);
      ctx.restore();
      if (collector) {
        this.wordsCache.set(wordsKey, collector);
      }
    }

    this.cache.set(cacheKey, canvas);
    return canvas;
  }

  private drawPageWithTracking(
    ctx: CanvasRenderingContext2D,
    pageNum: number,
    w: number,
    h: number,
    collector: WordBox[] | null,
  ): void {
    if (!collector) {
      this.drawPage(ctx, pageNum, w, h);
      return;
    }

    const origFillText = ctx.fillText.bind(ctx);
    ctx.fillText = (text: string, x: number, y: number, maxWidth?: number) => {
      const trimmed = String(text).trim();
      if (trimmed) {
        const words = trimmed.split(/\s+/).filter(Boolean);
        const m = /(\d+(?:\.\d+)?)px/.exec(ctx.font || '22px serif');
        const fontSize = m ? Number.parseFloat(m[1]) : 22;
        const rawTotalW = Math.max(1, ctx.measureText(trimmed).width);
        const scaleX =
          typeof maxWidth === 'number' && maxWidth > 0 && rawTotalW > maxWidth
            ? maxWidth / rawTotalW
            : 1;
        const totalW = rawTotalW * scaleX;
        const spaceW = Math.max(2, ctx.measureText(' ').width * scaleX);
        const isRtl = ctx.direction === 'rtl';
        const align = ctx.textAlign || (isRtl ? 'right' : 'left');
        const y0 = Math.max(0, Math.min(1, (y - fontSize * 0.82) / h));
        const y1 = Math.max(y0, Math.min(1, (y + fontSize * 0.22) / h));

        if (isRtl) {
          let cursor = align === 'center' ? x + totalW * 0.5 : align === 'left' ? x + totalW : x;
          for (const word of words) {
            const wordW = Math.max(4, ctx.measureText(word).width * scaleX);
            collector.push({
              text: word,
              x0: Math.max(0, Math.min(1, (cursor - wordW) / w)),
              y0,
              x1: Math.max(0, Math.min(1, cursor / w)),
              y1,
            });
            cursor -= wordW + spaceW;
          }
        } else {
          let cursor = align === 'center' ? x - totalW * 0.5 : align === 'right' ? x - totalW : x;
          for (const word of words) {
            const wordW = Math.max(4, ctx.measureText(word).width * scaleX);
            collector.push({
              text: word,
              x0: Math.max(0, Math.min(1, cursor / w)),
              y0,
              x1: Math.max(0, Math.min(1, (cursor + wordW) / w)),
              y1,
            });
            cursor += wordW + spaceW;
          }
        }
      }

      if (typeof maxWidth === 'number') {
        origFillText(text, x, y, maxWidth);
      } else {
        origFillText(text, x, y);
      }
    };
    try {
      this.drawPage(ctx, pageNum, w, h);
    } finally {
      ctx.fillText = origFillText;
    }
  }

  async getPageWords(pageNum: number): Promise<WordBox[]> {
    if (this.disposed) return [];
    const clampedPage = Math.max(1, Math.min(this.pageCount, Math.floor(pageNum)));
    const wordsKey = `${this.styleId}:${clampedPage}`;
    const cached = this.wordsCache.get(wordsKey);
    if (cached) return cached;

    if (typeof document !== 'undefined') {
      const baseHeight = 1280;
      const baseWidth = Math.round(baseHeight * this.aspect);
      const canvas = document.createElement('canvas');
      canvas.width = 4;
      canvas.height = 4;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const collector: WordBox[] = [];
        this.drawPageWithTracking(ctx, clampedPage, baseWidth, baseHeight, collector);
        this.wordsCache.set(wordsKey, collector);
        return collector;
      }
    }
    return [];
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
        const key = `${this.styleId}:${p}@1.00`;
        if (!this.cache.has(key)) {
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

    for (let i = 0; i < this.pages.length; i++) {
      if (hits.length >= maxHits) break;
      const text = this.pages[i].searchText;
      const idx = text.toLowerCase().indexOf(needle);
      if (idx !== -1) {
        hits.push({
          page: i + 1,
          snippet: buildSearchSnippet(text, idx, trimmed.length),
        });
      }
    }

    return hits;
  }

  dispose(): void {
    this.disposed = true;
    this.cache.clear();
    this.wordsCache.clear();
  }

  private drawPaperBackground(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    pageNum: number,
  ): void {
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#faf6ec');
    bg.addColorStop(0.5, '#f6f0e2');
    bg.addColorStop(1, '#efe7d6');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Gutter edge: in LTR, odd page is left (gutter on right); in RTL, odd page is right (gutter on left)
    const gutterOnRight = this.rtl ? pageNum % 2 === 0 : pageNum % 2 === 1;
    const gutterWidth = w * 0.085;
    if (gutterOnRight) {
      const g = ctx.createLinearGradient(w - gutterWidth, 0, w, 0);
      g.addColorStop(0, 'rgba(65, 48, 30, 0)');
      g.addColorStop(1, 'rgba(65, 48, 30, 0.09)');
      ctx.fillStyle = g;
      ctx.fillRect(w - gutterWidth, 0, gutterWidth, h);
    } else {
      const g = ctx.createLinearGradient(0, 0, gutterWidth, 0);
      g.addColorStop(0, 'rgba(65, 48, 30, 0.09)');
      g.addColorStop(1, 'rgba(65, 48, 30, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, gutterWidth, h);
    }
  }

  private drawPage(
    ctx: CanvasRenderingContext2D,
    pageNum: number,
    w: number,
    h: number,
  ): void {
    const page = this.pages[pageNum - 1];
    if (!page) return;

    this.drawPaperBackground(ctx, w, h, pageNum);
    const style = this.getActiveStyle();
    const fontFamily = this.rtl ? ARABIC_FONT_STACK : style.bodyFont;
    const headingFamily = this.rtl ? ARABIC_FONT_STACK : style.headingFont;

    if (this.rtl) {
      ctx.direction = 'rtl';
    } else {
      ctx.direction = 'ltr';
    }

    if (page.kind === 'title') {
      this.drawTitlePage(ctx, w, h, headingFamily, style);
      return;
    }

    if (page.kind === 'contents') {
      this.drawContentsPage(ctx, w, h, fontFamily, headingFamily, style);
      return;
    }

    this.drawBodyPage(ctx, page, pageNum, w, h, fontFamily, headingFamily, style);
  }

  private drawTitlePage(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    headingFamily: string,
    style: TypesetStyle,
  ): void {
    const accent = this.spineColor;

    ctx.strokeStyle = 'rgba(92, 74, 54, 0.25)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(58, 58, w - 116, h - 116);
    ctx.strokeStyle = 'rgba(92, 74, 54, 0.14)';
    ctx.lineWidth = 1;
    ctx.strokeRect(68, 68, w - 136, h - 136);

    ctx.textAlign = 'center';
    ctx.fillStyle = style.mutedColor;
    ctx.font = `600 16px ${headingFamily}`;
    ctx.fillText(
      this.rtl ? 'إصدار مكتبة كتابك' : 'Y O U R   K E T A B   T Y P E S E T',
      w / 2,
      166,
    );

    ctx.fillStyle = accent;
    ctx.fillRect(w / 2 - 44, 194, 88, 2);

    ctx.fillStyle = style.headingColor;
    ctx.font = `600 ${this.rtl ? 50 : 44}px ${headingFamily}`;
    const titleLines = wrapTextCanvas(ctx, this.doc.title, w - 190);
    let y = 350;
    for (const line of titleLines) {
      ctx.fillText(line, w / 2, y);
      y += this.rtl ? 74 : 60;
    }

    if (this.doc.author) {
      y += 38;
      ctx.fillStyle = style.textColor;
      ctx.font = `${this.rtl ? '' : 'italic '}26px ${headingFamily}`;
      ctx.fillText(this.doc.author, w / 2, y);
    }

    ctx.fillStyle = style.mutedColor;
    ctx.font = `16px ${headingFamily}`;
    ctx.fillText(
      this.rtl ? `${this.pageCount} صفحة` : `${this.pageCount} PAGES · ${style.label.toUpperCase()}`,
      w / 2,
      h - 138,
    );
    ctx.textAlign = 'left';
  }

  private drawContentsPage(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    fontFamily: string,
    headingFamily: string,
    style: TypesetStyle,
  ): void {
    const marginX = 96;
    const accent = this.spineColor;

    ctx.fillStyle = accent;
    ctx.fillRect(this.rtl ? w - marginX - 56 : marginX, 152, 56, 2);

    ctx.fillStyle = style.headingColor;
    ctx.font = `600 24px ${headingFamily}`;
    ctx.textAlign = this.rtl ? 'right' : 'left';
    ctx.fillText(this.rtl ? 'الفهرس' : 'C O N T E N T S', this.rtl ? w - marginX : marginX, 206);

    let y = 264;
    const maxItems = Math.min(14, this.doc.chapters.length);
    for (let i = 0; i < maxItems; i++) {
      const ch = this.doc.chapters[i];
      const pageIdx = this.pages.findIndex(
        (p) => p.kind === 'body' && p.items.some((it) => it.kind === 'chapter-heading' && it.chapterIndex === i),
      );
      const pageNumber = pageIdx >= 0 ? pageIdx + 1 : i + 3;

      ctx.fillStyle = style.textColor;
      ctx.font = `20px ${fontFamily}`;
      ctx.textAlign = this.rtl ? 'right' : 'left';
      ctx.fillText(ch.heading, this.rtl ? w - marginX : marginX, y, w - marginX * 2 - 70);

      ctx.fillStyle = style.mutedColor;
      ctx.font = `18px ${fontFamily}`;
      ctx.textAlign = this.rtl ? 'left' : 'right';
      ctx.fillText(String(pageNumber), this.rtl ? marginX : w - marginX, y);

      ctx.fillStyle = 'rgba(110, 95, 78, 0.22)';
      ctx.fillRect(marginX, y + 12, w - marginX * 2, 1);
      y += 52;
    }

    ctx.fillStyle = style.mutedColor;
    ctx.font = `16px ${fontFamily}`;
    ctx.textAlign = 'center';
    ctx.fillText('2', w / 2, h - 72);
    ctx.textAlign = 'left';
  }

  private drawBodyPage(
    ctx: CanvasRenderingContext2D,
    page: VirtualPage,
    pageNum: number,
    w: number,
    h: number,
    fontFamily: string,
    headingFamily: string,
    style: TypesetStyle,
  ): void {
    const gutterOnRight = this.rtl ? pageNum % 2 === 0 : pageNum % 2 === 1;
    const leftX = gutterOnRight ? style.marginOuter : style.marginInner;
    const rightX = w - (gutterOnRight ? style.marginInner : style.marginOuter);
    const contentW = rightX - leftX;
    const hasHeading = page.items.some((it) => it.kind === 'chapter-heading');

    // Running header
    if (!hasHeading) {
      ctx.fillStyle = style.mutedColor;
      ctx.font = `15px ${fontFamily}`;
      ctx.textAlign = 'center';
      const headerLabel = pageNum % 2 === 1 ? this.doc.title : page.chapterHeading;
      ctx.fillText(
        this.rtl ? headerLabel : headerLabel.toUpperCase(),
        (leftX + rightX) / 2,
        84,
        contentW,
      );
      ctx.strokeStyle = 'rgba(110, 95, 78, 0.2)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(leftX, 100);
      ctx.lineTo(rightX, 100);
      ctx.stroke();
    }

    let y = style.marginTop;
    const bottomLimit = h - style.marginBottom + 10;

    for (const item of page.items) {
      if (y > bottomLimit) break;

      if (item.kind === 'chapter-heading') {
        ctx.textAlign = 'center';
        ctx.fillStyle = style.headingColor;
        ctx.font = `600 ${this.rtl ? 32 : 28}px ${headingFamily}`;
        const hLines = wrapTextCanvas(ctx, item.text, contentW - 30);
        for (const hl of hLines) {
          ctx.fillText(hl, (leftX + rightX) / 2, y);
          y += this.rtl ? 48 : 38;
        }
        ctx.fillStyle = this.spineColor;
        ctx.fillRect((leftX + rightX) / 2 - 30, y - 6, 60, 2);
        y += 38;
        continue;
      }

      ctx.fillStyle = style.textColor;
      ctx.font = `${style.fontSize}px ${fontFamily}`;
      ctx.textAlign = this.rtl ? 'right' : 'left';
      const indent = !this.rtl && !item.isFirstInChapter ? style.firstLineIndent : 0;
      const lines = wrapTextCanvas(ctx, item.text, contentW, indent);

      for (let i = 0; i < lines.length; i++) {
        if (y > bottomLimit) break;
        const x = this.rtl ? rightX : leftX + (i === 0 ? indent : 0);
        ctx.fillText(lines[i], x, y);
        y += style.lineHeight;
      }
      y += style.paragraphGap;
    }

    // Folio
    ctx.fillStyle = style.mutedColor;
    ctx.font = `16px ${fontFamily}`;
    ctx.textAlign = 'center';
    ctx.fillText(String(pageNum), (leftX + rightX) / 2, h - 68);
    ctx.textAlign = 'left';
  }
}
