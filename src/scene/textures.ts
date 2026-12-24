import * as THREE from 'three';
import type { Book } from '../bridge';

export type BookLike = Book & { coverData?: string | null };

const FALLBACK_PALETTE = [
  '#4a3228',
  '#2d4339',
  '#2c3c52',
  '#6b352f',
  '#564234',
  '#3e3a4f',
  '#6e5333',
  '#2f4a4f',
];

export function hashString(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface RGB {
  r: number;
  g: number;
  b: number;
}

function parseColor(hex: string | undefined | null, fallbackSeed: string): RGB {
  const raw = (hex ?? '').trim();
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(raw);
  if (match) {
    let digits = match[1];
    if (digits.length === 3) {
      digits = digits[0] + digits[0] + digits[1] + digits[1] + digits[2] + digits[2];
    }
    const n = parseInt(digits, 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }
  const fallback = FALLBACK_PALETTE[hashString(fallbackSeed) % FALLBACK_PALETTE.length];
  return parseColor(fallback, 'fallback');
}

function rgbToCss({ r, g, b }: RGB, alpha = 1): string {
  const cr = Math.max(0, Math.min(255, Math.round(r)));
  const cg = Math.max(0, Math.min(255, Math.round(g)));
  const cb = Math.max(0, Math.min(255, Math.round(b)));
  return alpha < 1 ? `rgba(${cr},${cg},${cb},${alpha})` : `rgb(${cr},${cg},${cb})`;
}

function shiftRgb(c: RGB, delta: number): RGB {
  return {
    r: Math.max(0, Math.min(255, c.r + delta)),
    g: Math.max(0, Math.min(255, c.g + delta)),
    b: Math.max(0, Math.min(255, c.b + delta)),
  };
}

function getLuminance({ r, g, b }: RGB): number {
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

function getInkColors(base: RGB): { primary: string; secondary: string; foil: string } {
  const lum = getLuminance(base);
  if (lum < 0.52) {
    return {
      primary: '#f4ebd9',
      secondary: 'rgba(244, 235, 217, 0.76)',
      foil: '#d9bc7e',
    };
  }
  return {
    primary: '#231b14',
    secondary: 'rgba(35, 27, 20, 0.72)',
    foil: '#6e522d',
  };
}

function createCanvas(width: number, height: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not acquire 2D canvas context for procedural texture');
  }
  return { canvas, ctx };
}

function configureColorTexture(canvas: HTMLCanvasElement, repeat = false): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  if (repeat) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
  }
  tex.needsUpdate = true;
  return tex;
}

function configureDataTexture(canvas: HTMLCanvasElement, repeat = false): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  if (repeat) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
  }
  tex.needsUpdate = true;
  return tex;
}

/**
 * Warm European oak plank texture + subtle grain bump map.
 */
export function createOakTextures(seed = 101): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const w = 1024;
  const h = 256;
  const rand = mulberry32(seed);
  const { canvas: cColor, ctx: ctxC } = createCanvas(w, h);
  const { canvas: cBump, ctx: ctxB } = createCanvas(w, h);

  // Base warm oak gradient
  const baseGrad = ctxC.createLinearGradient(0, 0, 0, h);
  baseGrad.addColorStop(0, '#a67b50');
  baseGrad.addColorStop(0.5, '#996f46');
  baseGrad.addColorStop(1, '#8c633d');
  ctxC.fillStyle = baseGrad;
  ctxC.fillRect(0, 0, w, h);

  ctxB.fillStyle = '#808080';
  ctxB.fillRect(0, 0, w, h);

  // Subtle horizontal oak grain fibers and cathedral waves
  const waveCount = 72;
  for (let i = 0; i < waveCount; i++) {
    const yBase = (i / waveCount) * h + (rand() - 0.5) * 4;
    const amp = 1.2 + rand() * 3.8;
    const freq = 0.004 + rand() * 0.008;
    const phase = rand() * Math.PI * 2;
    const dark = rand() > 0.35;
    const alpha = 0.04 + rand() * 0.09;

    ctxC.beginPath();
    ctxB.beginPath();
    for (let x = 0; x <= w; x += 16) {
      const y = yBase + Math.sin(x * freq + phase) * amp;
      if (x === 0) {
        ctxC.moveTo(x, y);
        ctxB.moveTo(x, y);
      } else {
        ctxC.lineTo(x, y);
        ctxB.lineTo(x, y);
      }
    }
    ctxC.strokeStyle = dark ? `rgba(68, 42, 22, ${alpha})` : `rgba(218, 178, 132, ${alpha * 0.8})`;
    ctxC.lineWidth = 0.8 + rand() * 2.4;
    ctxC.stroke();

    ctxB.strokeStyle = dark ? `rgba(92, 92, 92, ${alpha * 2.4})` : `rgba(165, 165, 165, ${alpha * 1.8})`;
    ctxB.lineWidth = 1.0 + rand() * 1.8;
    ctxB.stroke();
  }

  // Fine oak pores (short horizontal flecks)
  for (let i = 0; i < 650; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const len = 6 + rand() * 24;
    const a = 0.05 + rand() * 0.08;
    ctxC.fillStyle = `rgba(62, 38, 19, ${a})`;
    ctxC.fillRect(x, y, len, 1);
    ctxB.fillStyle = `rgba(70, 70, 70, ${a * 2})`;
    ctxB.fillRect(x, y, len, 1);
  }

  // Soft plank-edge warmth
  const edgeShade = ctxC.createLinearGradient(0, 0, 0, h);
  edgeShade.addColorStop(0, 'rgba(40, 22, 10, 0.14)');
  edgeShade.addColorStop(0.12, 'rgba(40, 22, 10, 0)');
  edgeShade.addColorStop(0.88, 'rgba(40, 22, 10, 0)');
  edgeShade.addColorStop(1, 'rgba(40, 22, 10, 0.16)');
  ctxC.fillStyle = edgeShade;
  ctxC.fillRect(0, 0, w, h);

  const map = configureColorTexture(cColor, true);
  const bumpMap = configureDataTexture(cBump, true);
  return { map, bumpMap };
}

/**
 * Warm lime-wash / museum plaster wall texture + fine mineral bump map.
 */
export function createPlasterTextures(): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 512;
  const rand = mulberry32(404);
  const { canvas: cColor, ctx: ctxC } = createCanvas(size, size);
  const { canvas: cBump, ctx: ctxB } = createCanvas(size, size);

  ctxC.fillStyle = '#e8e3d9';
  ctxC.fillRect(0, 0, size, size);

  ctxB.fillStyle = '#808080';
  ctxB.fillRect(0, 0, size, size);

  // Broad soft lime-wash mottling
  for (let i = 0; i < 90; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 35 + rand() * 110;
    const warm = rand() > 0.5;
    const g = ctxC.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, warm ? 'rgba(218, 209, 194, 0.08)' : 'rgba(248, 245, 238, 0.08)');
    g.addColorStop(1, 'rgba(232, 227, 217, 0)');
    ctxC.fillStyle = g;
    ctxC.fillRect(x - r, y - r, r * 2, r * 2);

    const gb = ctxB.createRadialGradient(x, y, 0, x, y, r);
    gb.addColorStop(0, warm ? 'rgba(116, 116, 116, 0.14)' : 'rgba(142, 142, 142, 0.14)');
    gb.addColorStop(1, 'rgba(128, 128, 128, 0)');
    ctxB.fillStyle = gb;
    ctxB.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // Fine mineral plaster speckles
  for (let i = 0; i < 3500; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const v = rand() > 0.5 ? 255 : 170;
    ctxC.fillStyle = `rgba(${v}, ${v - 5}, ${v - 12}, 0.05)`;
    ctxC.fillRect(x, y, 1.5, 1.5);

    const bv = 110 + Math.floor(rand() * 36);
    ctxB.fillStyle = `rgb(${bv},${bv},${bv})`;
    ctxB.fillRect(x, y, 1.5, 1.5);
  }

  const map = configureColorTexture(cColor, true);
  map.repeat.set(3, 2);
  const bumpMap = configureDataTexture(cBump, true);
  bumpMap.repeat.set(3, 2);
  return { map, bumpMap };
}

/**
 * Shared fine woven bookcloth / linen grain bump texture.
 */
export function createClothBumpTexture(): THREE.CanvasTexture {
  const size = 256;
  const rand = mulberry32(707);
  const { canvas, ctx } = createCanvas(size, size);

  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);

  // Subtle linen warp & weft weave
  for (let y = 0; y < size; y += 3) {
    const shade = 118 + Math.floor(rand() * 20);
    ctx.fillStyle = `rgba(${shade},${shade},${shade},0.45)`;
    ctx.fillRect(0, y, size, 1);
  }
  for (let x = 0; x < size; x += 3) {
    const shade = 116 + Math.floor(rand() * 24);
    ctx.fillStyle = `rgba(${shade},${shade},${shade},0.42)`;
    ctx.fillRect(x, 0, 1, size);
  }

  // Tiny leather/cloth micro-grain
  for (let i = 0; i < 2400; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const v = 98 + Math.floor(rand() * 60);
    ctx.fillStyle = `rgba(${v},${v},${v},0.28)`;
    ctx.fillRect(x, y, 1.5, 1.5);
  }

  const tex = configureDataTexture(canvas, true);
  tex.repeat.set(2, 3);
  return tex;
}

/**
 * Shared cream page-block edges texture with fine paper sheet striations.
 */
export function createPageEdgesTexture(): THREE.CanvasTexture {
  const w = 128;
  const h = 256;
  const rand = mulberry32(909);
  const { canvas, ctx } = createCanvas(w, h);

  ctx.fillStyle = '#efe7d6';
  ctx.fillRect(0, 0, w, h);

  // Fine vertical paper sheet lines
  for (let x = 0; x < w; x += 2) {
    const delta = (rand() - 0.5) * 18;
    const r = Math.round(236 + delta);
    const g = Math.round(227 + delta);
    const b = Math.round(209 + delta);
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(x, 0, 1.2, h);
  }

  // Subtle warm shading toward outer edges
  const grad = ctx.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0, 'rgba(130, 108, 78, 0.22)');
  grad.addColorStop(0.14, 'rgba(130, 108, 78, 0)');
  grad.addColorStop(0.86, 'rgba(130, 108, 78, 0)');
  grad.addColorStop(1, 'rgba(130, 108, 78, 0.22)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  return configureColorTexture(canvas, false);
}

function drawClothGrainOverlay(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  seed: number,
): void {
  const rand = mulberry32(seed);
  ctx.save();
  for (let y = 0; y < h; y += 4) {
    ctx.fillStyle = y % 8 === 0 ? 'rgba(255,255,255,0.022)' : 'rgba(0,0,0,0.024)';
    ctx.fillRect(0, y, w, 1);
  }
  for (let i = 0; i < 900; i++) {
    const x = rand() * w;
    const y = rand() * h;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.035)';
    ctx.fillRect(x, y, 2, 2);
  }
  ctx.restore();
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const cleaned = text.trim().replace(/\s+/g, ' ');
  if (!cleaned) return [];
  const words = cleaned.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        current = word;
      } else {
        // Single long word: truncate cleanly
        let trimmed = word;
        while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
          trimmed = trimmed.slice(0, -1);
        }
        lines.push(`${trimmed}…`);
        current = '';
      }
      if (lines.length === maxLines) {
        break;
      }
    }
  }

  if (current && lines.length < maxLines) {
    lines.push(current);
  } else if (current && lines.length === maxLines) {
    let last = lines[maxLines - 1];
    while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
      last = last.slice(0, -1);
    }
    lines[maxLines - 1] = `${last}…`;
  }

  return lines;
}

const ARABIC_OR_HEBREW_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\u0590-\u05FF]/;

function isRtlBook(book: BookLike, sampleText?: string): boolean {
  if (book.rtl) return true;
  const text = sampleText ?? `${book.title ?? ''} ${book.author ?? ''}`;
  return ARABIC_OR_HEBREW_RE.test(text);
}

function getTitleFont(sizePx: number, rtl: boolean): string {
  return rtl
    ? `600 ${sizePx}px "Amiri", "Noto Naskh Arabic", "Geeza Pro", "Tahoma", Georgia, serif`
    : `600 ${sizePx}px Georgia, "Times New Roman", serif`;
}

function getAuthorFont(sizePx: number, rtl: boolean): string {
  return rtl
    ? `500 ${sizePx}px "Amiri", "Noto Naskh Arabic", "Geeza Pro", "Tahoma", sans-serif`
    : `500 ${sizePx}px "Inter", system-ui, sans-serif`;
}

/**
 * Generates a realistic book spine CanvasTexture with title, author,
 * decorative gold/debossed bands, and subtle cylindrical shading.
 */
export function createSpineTexture(book: BookLike): THREE.CanvasTexture {
  const w = 256;
  const h = 1024;
  const { canvas, ctx } = createCanvas(w, h);
  const baseRgb = parseColor(book.spineColor, book.id);
  const ink = getInkColors(baseRgb);
  const seed = hashString(`spine:${book.id}`);
  const rtl = isRtlBook(book);

  // Base cloth color
  ctx.fillStyle = rgbToCss(baseRgb);
  ctx.fillRect(0, 0, w, h);

  // Subtle cloth grain
  drawClothGrainOverlay(ctx, w, h, seed);

  // Gentle cylindrical edge shading along left/right of spine
  const cylGrad = ctx.createLinearGradient(0, 0, w, 0);
  cylGrad.addColorStop(0, 'rgba(0, 0, 0, 0.30)');
  cylGrad.addColorStop(0.14, 'rgba(0, 0, 0, 0.05)');
  cylGrad.addColorStop(0.45, 'rgba(255, 255, 255, 0.06)');
  cylGrad.addColorStop(0.86, 'rgba(0, 0, 0, 0.06)');
  cylGrad.addColorStop(1, 'rgba(0, 0, 0, 0.30)');
  ctx.fillStyle = cylGrad;
  ctx.fillRect(0, 0, w, h);

  // Decorative gold / debossed bands near top and bottom
  const drawBand = (y: number, thickness = 4) => {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.24)';
    ctx.fillRect(18, y + thickness, w - 36, 2);
    ctx.fillStyle = ink.foil;
    ctx.globalAlpha = 0.72;
    ctx.fillRect(18, y, w - 36, thickness);
    ctx.globalAlpha = 1;
  };

  drawBand(64, 4);
  drawBand(78, 2);
  drawBand(h - 92, 2);
  drawBand(h - 76, 4);

  // Small diamond ornament near top
  ctx.save();
  ctx.translate(w / 2, 114);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = ink.foil;
  ctx.globalAlpha = 0.7;
  ctx.fillRect(-5, -5, 10, 10);
  ctx.restore();

  // Vertical title along the spine (rotated 90° clockwise: top-to-bottom)
  const titleText = (book.title || 'Untitled').trim();
  const authorText = (book.author || '').trim();
  const maxTitleSpan = authorText ? 590 : 720;

  ctx.save();
  ctx.direction = rtl ? 'rtl' : 'ltr';
  ctx.translate(w / 2, authorText ? 450 : 512);
  ctx.rotate(Math.PI / 2);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  let fontSize = 52;
  let lines: string[] = [];
  while (fontSize >= 26) {
    ctx.font = getTitleFont(fontSize, rtl);
    lines = wrapLines(ctx, titleText, maxTitleSpan, 2);
    if (lines.length <= 2) {
      const longest = Math.max(...lines.map((l) => ctx.measureText(l).width), 0);
      if (longest <= maxTitleSpan) break;
    }
    fontSize -= 4;
  }

  const lineHeight = fontSize * 1.18;
  const startY = -((lines.length - 1) * lineHeight) / 2;

  for (let i = 0; i < lines.length; i++) {
    const ly = startY + i * lineHeight;
    // Subtle deboss shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
    ctx.fillText(lines[i], 1, ly + 2);
    ctx.fillStyle = ink.primary;
    ctx.fillText(lines[i], 0, ly);
  }
  ctx.restore();

  // Author near lower section of spine
  if (authorText) {
    ctx.save();
    ctx.direction = rtl ? 'rtl' : 'ltr';
    ctx.translate(w / 2, h - 185);
    ctx.rotate(Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = getAuthorFont(26, rtl);
    const displayAuthor = rtl ? authorText : authorText.toUpperCase();
    const authorLines = wrapLines(ctx, displayAuthor, 170, 1);
    ctx.fillStyle = ink.secondary;
    if (authorLines[0]) {
      ctx.fillText(authorLines[0], 0, 0);
    }
    ctx.restore();
  }

  return configureColorTexture(canvas, false);
}

function drawTypographicCover(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  book: BookLike,
): void {
  const baseRgb = parseColor(book.spineColor, book.id);
  const darkEdge = shiftRgb(baseRgb, -26);
  const ink = getInkColors(baseRgb);
  const seed = hashString(`cover:${book.id}`);

  // Rich cloth cover gradient
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, rgbToCss(shiftRgb(baseRgb, 8)));
  grad.addColorStop(0.55, rgbToCss(baseRgb));
  grad.addColorStop(1, rgbToCss(darkEdge));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  drawClothGrainOverlay(ctx, w, h, seed);

  // Subtle inset editorial double frame
  const padOuter = 34;
  const padInner = 44;
  ctx.strokeStyle = ink.foil;
  ctx.globalAlpha = 0.62;
  ctx.lineWidth = 2.5;
  ctx.strokeRect(padOuter, padOuter, w - padOuter * 2, h - padOuter * 2);
  ctx.lineWidth = 1;
  ctx.strokeRect(padInner, padInner, w - padInner * 2, h - padInner * 2);
  ctx.globalAlpha = 1;

  // Top ornamental rule
  ctx.fillStyle = ink.foil;
  ctx.globalAlpha = 0.72;
  ctx.fillRect(w * 0.36, 128, w * 0.28, 2);
  ctx.globalAlpha = 1;

  // Title block
  const rtl = isRtlBook(book);
  const titleText = (book.title || 'Untitled').trim();
  const maxTextW = w - 132;
  ctx.save();
  ctx.direction = rtl ? 'rtl' : 'ltr';
  let fontSize = 48;
  let lines: string[] = [];
  while (fontSize >= 26) {
    ctx.font = getTitleFont(fontSize, rtl);
    lines = wrapLines(ctx, titleText, maxTextW, 4);
    const longest = Math.max(...lines.map((l) => ctx.measureText(l).width), 0);
    if (longest <= maxTextW && lines.length <= 4) break;
    fontSize -= 3;
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const lh = fontSize * (rtl ? 1.38 : 1.26);
  const centerY = 290;
  const firstY = centerY - ((lines.length - 1) * lh) / 2;
  for (let i = 0; i < lines.length; i++) {
    const y = firstY + i * lh;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
    ctx.fillText(lines[i], w / 2 + 1, y + 2);
    ctx.fillStyle = ink.primary;
    ctx.fillText(lines[i], w / 2, y);
  }
  ctx.restore();

  // Small center diamond motif
  const motifY = firstY + lines.length * lh + 38;
  ctx.save();
  ctx.translate(w / 2, motifY);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = ink.foil;
  ctx.globalAlpha = 0.78;
  ctx.fillRect(-5, -5, 10, 10);
  ctx.restore();

  // Author
  const authorText = (book.author || '').trim();
  if (authorText) {
    ctx.save();
    ctx.direction = rtl ? 'rtl' : 'ltr';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = getAuthorFont(22, rtl);
    ctx.fillStyle = ink.secondary;
    const displayAuthor = rtl ? authorText : authorText.toUpperCase();
    const authorLines = wrapLines(ctx, displayAuthor, maxTextW, 2);
    authorLines.forEach((line, idx) => {
      ctx.fillText(line, w / 2, motifY + 58 + idx * 32);
    });
    ctx.restore();
  }

  // Subtle format / colophon at foot
  ctx.save();
  ctx.direction = 'ltr';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '600 14px "Inter", system-ui, sans-serif';
  ctx.fillStyle = ink.foil;
  ctx.globalAlpha = 0.65;
  ctx.fillText((book.format || 'PDF').toUpperCase(), w / 2, h - 82);
  ctx.restore();
}

function drawSpineHingeCrease(ctx: CanvasRenderingContext2D, w: number, h: number, rtl: boolean): void {
  const x0 = rtl ? w : 0;
  const x1 = rtl ? w - 26 : 26;
  const crease = ctx.createLinearGradient(x0, 0, x1, 0);
  crease.addColorStop(0, 'rgba(0, 0, 0, 0.26)');
  crease.addColorStop(0.45, 'rgba(0, 0, 0, 0.14)');
  crease.addColorStop(0.62, 'rgba(255, 255, 255, 0.10)');
  crease.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = crease;
  ctx.fillRect(rtl ? w - 26 : 0, 0, 26, h);
}

/**
 * Generates a front cover CanvasTexture.
 * Uses book.coverData (data URL) when present, falling back cleanly
 * to a classic typographic hardcover design.
 */
export function createCoverTexture(book: BookLike): THREE.CanvasTexture {
  const w = 512;
  const h = 768;
  const { canvas, ctx } = createCanvas(w, h);

  // Immediately paint typographic hardcover so there's never an empty frame
  drawTypographicCover(ctx, w, h, book);
  drawSpineHingeCrease(ctx, w, h, Boolean(book.rtl));

  const texture = configureColorTexture(canvas, false);

  const coverData = book.coverData;
  if (typeof coverData === 'string' && coverData.trim().length > 0) {
    let disposed = false;
    texture.addEventListener('dispose', () => {
      disposed = true;
    });

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (disposed) return;
      // Draw cover-fit image onto canvas
      const imgAspect = img.width / Math.max(img.height, 1);
      const canvasAspect = w / h;
      let sx = 0;
      let sy = 0;
      let sw = img.width;
      let sh = img.height;

      if (imgAspect > canvasAspect) {
        sw = img.height * canvasAspect;
        sx = (img.width - sw) * 0.5;
      } else {
        sh = img.width / canvasAspect;
        sy = (img.height - sh) * 0.5;
      }

      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
      drawSpineHingeCrease(ctx, w, h, Boolean(book.rtl));
      texture.needsUpdate = true;
    };
    img.src = coverData;
  }

  return texture;
}

/**
 * Returns a muted fallback hex color when a book's spineColor is missing.
 */
export function resolveSpineColor(book: BookLike): string {
  const rgb = parseColor(book.spineColor, book.id);
  return rgbToCss(rgb);
}
