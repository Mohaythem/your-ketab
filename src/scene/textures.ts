import * as THREE from 'three';
import type { Book } from '../bridge';

export type BookLike = Book & { coverData?: string | null };

export interface SpineDimensions {
  thickness: number;
  height: number;
}

const FONT_SERIF = '"Sparrr Serif", "Iowan Old Style", Georgia, serif';
const FONT_CAPS = '"Sparrr Caps", "Sparrr Serif", "Iowan Old Style", Georgia, serif';
const FONT_DISPLAY = '"Sparrr Display", "Sparrr Serif", Georgia, serif';
const FONT_ARABIC = '"Amiri", "Traditional Arabic", "Noto Naskh Arabic", "Geeza Pro", serif';

let fontsReadyResolved = false;
let fontsReadyPromise: Promise<void> | null = null;
const pendingFontRedraws = new Set<() => void>();

/**
 * Triggers loading of the bundled editorial fonts and resolves once they are ready.
 * Any procedural spine/cover textures created before fonts finish loading are
 * automatically repainted once this resolves.
 */
export function preloadEditorialFonts(): Promise<void> {
  if (fontsReadyPromise) return fontsReadyPromise;
  if (typeof document === 'undefined' || !('fonts' in document) || !document.fonts) {
    fontsReadyResolved = true;
    fontsReadyPromise = Promise.resolve();
    return fontsReadyPromise;
  }

  const fontSet = document.fonts;
  const requests = [
    '400 48px "Sparrr Serif"',
    'italic 400 48px "Sparrr Serif"',
    '400 48px "Sparrr Caps"',
    '400 48px "Sparrr Display"',
  ];

  fontsReadyPromise = Promise.allSettled([
    ...requests.map((desc) => fontSet.load(desc)),
    fontSet.ready,
  ]).then(() => {
    fontsReadyResolved = true;
    const callbacks = Array.from(pendingFontRedraws);
    pendingFontRedraws.clear();
    for (const cb of callbacks) {
      try {
        cb();
      } catch {
        // Ignore redraw errors on disposed/headless canvases
      }
    }
  });

  return fontsReadyPromise;
}

function registerFontRedraw(texture: THREE.CanvasTexture, redraw: () => void): void {
  if (fontsReadyResolved) return;
  let disposed = false;
  const wrapped = () => {
    if (disposed) return;
    redraw();
    texture.needsUpdate = true;
  };
  pendingFontRedraws.add(wrapped);
  texture.addEventListener('dispose', () => {
    disposed = true;
    pendingFontRedraws.delete(wrapped);
  });
  void preloadEditorialFonts();
}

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

interface InkPalette {
  primary: string;
  secondary: string;
  foil: string;
  deboss: string;
  isDarkCloth: boolean;
}

function getInkColors(base: RGB, seed = 0): InkPalette {
  const lum = getLuminance(base);
  if (lum < 0.5) {
    // Cool dark bindings (navy, slate, charcoal) pair beautifully with champagne/silver;
    // warm dark bindings (forest, burgundy, umber) pair with antique brass/gold.
    const isCool = base.b > base.r + 10;
    const variant = seed % 3;
    const primary = isCool
      ? variant === 0
        ? '#e8ddc6'
        : variant === 1
          ? '#e2dfd7'
          : '#ebd4a2'
      : variant === 0
        ? '#e8cf94'
        : variant === 1
          ? '#f2e6ce'
          : '#dfc07c';
    const foil = isCool ? '#d8c394' : '#d8b56c';
    return {
      primary,
      secondary: isCool ? 'rgba(232, 224, 206, 0.84)' : 'rgba(240, 224, 190, 0.84)',
      foil,
      deboss: 'rgba(0, 0, 0, 0.42)',
      isDarkCloth: true,
    };
  }
  return {
    primary: '#231b14',
    secondary: 'rgba(35, 27, 20, 0.78)',
    foil: '#70532c',
    deboss: 'rgba(255, 255, 255, 0.24)',
    isDarkCloth: false,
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
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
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
const GREEK_RE = /[\u0370-\u03ff\u1f00-\u1fff]/;

function isRtlBook(book: BookLike, sampleText?: string): boolean {
  if (book.rtl) return true;
  const text = sampleText ?? `${book.title ?? ''} ${book.author ?? ''}`;
  return ARABIC_OR_HEBREW_RE.test(text);
}

function hasRtlChars(text: string): boolean {
  return ARABIC_OR_HEBREW_RE.test(text);
}

/**
 * Uppercase helper that preserves Greek editorial conventions (strips accents/breathings in caps).
 */
function toEditorialCaps(text: string): string {
  return Array.from(text)
    .map((ch) =>
      GREEK_RE.test(ch)
        ? ch.normalize('NFD').replace(/\u0345/g, 'ι').replace(/[\u0300-\u036f]/g, '')
        : ch,
    )
    .join('')
    .toUpperCase();
}

/**
 * Splits a title into main title and optional subtitle (e.g. "Flatland: A Romance..." -> ["Flatland", "A Romance..."]).
 */
function splitTitleParts(title: string): [string, string] {
  const cleaned = title.replace(/_/g, ' ').replace(/\s+/g, ' ').trim() || 'Untitled';
  const match = cleaned.match(/^(.{3,}?)(?:\s*[:;]\s+|\s+[–—-]\s+|\s+(?=[([]))(.{2,})$/);
  if (!match) return [cleaned, ''];
  return [
    match[1].trim(),
    match[2].replace(/^[([]\s*(.*?)\s*[)\]]$/, '$1').trim(),
  ];
}

/**
 * Produces progressively more compact author name candidates so names are never chopped into "DR. NADIA…".
 */
function authorCandidates(author: string, rtl: boolean): string[] {
  const cleaned = author.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  if (rtl || hasRtlChars(cleaned)) {
    const noPrefix = cleaned.replace(/^(?:د\.|أ\.د\.|أ\.|م\.)\s*/u, '').trim();
    const parts = noPrefix.split(/\s+/).filter(Boolean);
    const out: string[] = [];
    for (const c of [cleaned, noPrefix, parts.length > 1 ? parts[parts.length - 1] : '']) {
      if (c && !out.includes(c)) out.push(c);
    }
    return out;
  }

  const people = cleaned.split(/\s*(?:;|&|\band\b|\bund\b)\s*/i).filter(Boolean);
  const stripHonorific = (p: string): string =>
    p.replace(/^(?:Dr\.?|Prof\.?|Professor|Mr\.?|Mrs\.?|Ms\.?|Sir|Dame)\s+/i, '').trim();

  const fullJoined = people.join(' · ');
  const noHonorific = people.map(stripHonorific).join(' · ');
  const surnames = people.map((p) => {
    const base = stripHonorific(p);
    if (base.includes(',')) return base.split(',')[0].trim();
    const tokens = base.replace(/\s+(?:Jr|Sr|II|III|IV)\.?$/i, '').split(/\s+/).filter(Boolean);
    return tokens[tokens.length - 1] ?? base;
  });
  const surnameJoined = surnames.length <= 2 ? surnames.join(' · ') : `${surnames[0]} et al.`;

  const out: string[] = [];
  for (const c of [fullJoined, noHonorific, surnameJoined, surnames[0]]) {
    if (c && !out.includes(c)) out.push(c);
  }
  return out;
}

type SpineFaceKey = 'caps' | 'roman' | 'italic' | 'small' | 'arabicTitle' | 'arabicAuthor';

interface FaceSpec {
  font: (sizePx: number) => string;
  track: number; // em
  baselineShift: number; // em down from optical vertical middle
}

const SPINE_FACES: Record<SpineFaceKey, FaceSpec> = {
  caps: { font: (s) => `400 ${s}px ${FONT_SERIF}`, track: 0.095, baselineShift: 0.34 },
  roman: { font: (s) => `400 ${s}px ${FONT_SERIF}`, track: 0.012, baselineShift: 0.27 },
  italic: { font: (s) => `italic 400 ${s}px ${FONT_SERIF}`, track: 0.01, baselineShift: 0.27 },
  small: { font: (s) => `400 ${s}px ${FONT_CAPS}`, track: 0.085, baselineShift: 0.25 },
  arabicTitle: { font: (s) => `400 ${s}px ${FONT_ARABIC}`, track: 0, baselineShift: 0.22 },
  arabicAuthor: { font: (s) => `400 ${s}px ${FONT_ARABIC}`, track: 0, baselineShift: 0.22 },
};

const MEASURE_REF_SIZE = 100;

function measureTrackedWidth(
  ctx: CanvasRenderingContext2D,
  text: string,
  face: SpineFaceKey,
  sizePx: number,
): number {
  const spec = SPINE_FACES[face];
  ctx.font = spec.font(MEASURE_REF_SIZE);
  const rtlRun = hasRtlChars(text);
  const chars = Array.from(text);
  const trackEm = rtlRun || spec.track <= 0 ? 0 : spec.track * Math.max(0, chars.length - 1);
  return (ctx.measureText(text).width / MEASURE_REF_SIZE + trackEm) * sizePx;
}

/**
 * Draws crisp editorial lettering with kerning-aware tracking for Latin caps/small-caps
 * and intact cursive shaping for Arabic/RTL runs.
 * `align`: 0 = left, 0.5 = center, 1 = right.
 */
function drawTrackedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  face: SpineFaceKey,
  sizePx: number,
  px: number,
  py: number,
  align: number,
  fillStyle: string,
  debossStyle: string,
): number {
  const spec = SPINE_FACES[face];
  const totalW = measureTrackedWidth(ctx, text, face, sizePx);
  const rtlRun = hasRtlChars(text);
  const scale = sizePx / MEASURE_REF_SIZE;

  const paintPass = (dx: number, dy: number, color: string) => {
    ctx.save();
    ctx.direction = rtlRun ? 'rtl' : 'ltr';
    ctx.translate(px + dx, py + dy + spec.baselineShift * sizePx);
    ctx.scale(scale, scale);
    ctx.font = spec.font(MEASURE_REF_SIZE);
    ctx.fillStyle = color;
    ctx.textBaseline = 'alphabetic';

    if (rtlRun || spec.track < 0.025) {
      ctx.textAlign = align === 0.5 ? 'center' : align === 1 ? 'right' : 'left';
      const anchorX =
        align === 0.5 ? 0 : align === 1 ? 0 : 0;
      ctx.fillText(text, anchorX, 0);
    } else {
      ctx.textAlign = 'left';
      let cursor = -(totalW * align) / scale;
      const chars = Array.from(text);
      for (let i = 0; i < chars.length; i++) {
        const ch = chars[i];
        ctx.fillText(ch, cursor, 0);
        if (i < chars.length - 1) {
          const next = chars[i + 1];
          const pairAdvance = ctx.measureText(ch + next).width - ctx.measureText(next).width;
          cursor += pairAdvance + spec.track * MEASURE_REF_SIZE;
        }
      }
    }
    ctx.restore();
  };

  // Subtle blind-deboss depth pass, then crisp foil/ink pass
  const debossOffset = Math.max(1.2, sizePx * 0.032);
  paintPass(debossOffset * 0.55, debossOffset, debossStyle);
  paintPass(0, 0, fillStyle);
  return totalW;
}

/**
 * Splits text into `n` balanced lines minimizing the longest line width.
 */
function balanceLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  face: SpineFaceKey,
  n: number,
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (n <= 1 || words.length < 2) return [text.trim()];
  const targetLines = Math.min(n, words.length);

  if (targetLines === 2) {
    let bestSplit = 1;
    let bestWorst = Infinity;
    for (let i = 1; i < words.length; i++) {
      const a = words.slice(0, i).join(' ');
      const b = words.slice(i).join(' ');
      const worst = Math.max(
        measureTrackedWidth(ctx, a, face, 1),
        measureTrackedWidth(ctx, b, face, 1),
      );
      if (worst < bestWorst) {
        bestWorst = worst;
        bestSplit = i;
      }
    }
    return [words.slice(0, bestSplit).join(' '), words.slice(bestSplit).join(' ')];
  }

  let best: { worst: number; lines: string[] } | null = null;
  const search = (from: number, left: number, acc: string[], worst: number) => {
    if (best && worst >= best.worst) return;
    if (left === 1) {
      const tail = words.slice(from).join(' ');
      const m = Math.max(worst, measureTrackedWidth(ctx, tail, face, 1));
      if (!best || m < best.worst) {
        best = { worst: m, lines: [...acc, tail] };
      }
      return;
    }
    for (let i = from + 1; i <= words.length - left + 1; i++) {
      const seg = words.slice(from, i).join(' ');
      search(i, left - 1, [...acc, seg], Math.max(worst, measureTrackedWidth(ctx, seg, face, 1)));
    }
  };
  search(0, targetLines, [], 0);
  return best ? (best as { worst: number; lines: string[] }).lines : [text.trim()];
}

function getTitleFont(sizePx: number, rtl: boolean): string {
  return rtl
    ? `400 ${sizePx}px ${FONT_ARABIC}`
    : `400 ${sizePx}px ${FONT_DISPLAY}`;
}

function getAuthorFont(sizePx: number, rtl: boolean): string {
  return rtl
    ? `400 ${sizePx}px ${FONT_ARABIC}`
    : `400 ${sizePx}px ${FONT_CAPS}`;
}

// Five subtle binder-die fillet patterns (values in units of k = h / 23; negative = gap)
const SPINE_DIE_RULES: number[][] = [
  [0.075, -0.07, 0.028],
  [0.028, -0.065, 0.075, -0.065, 0.028],
  [0.038, -0.085, 0.038],
  [0.09, -0.06, 0.025],
  [0.028, -0.055, 0.028, -0.055, 0.028],
];

function drawSpineOrnament(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  variant: number,
  ink: InkPalette,
): void {
  if (r < 5) return;
  const drawShape = (dx: number, dy: number, color: string, alpha: number) => {
    ctx.save();
    ctx.translate(cx + dx, cy + dy);
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    ctx.globalAlpha = alpha;

    const kind = variant % 4;
    if (kind === 0) {
      // Crisp 4-point editorial diamond + flanking pinpoints
      ctx.beginPath();
      ctx.moveTo(0, -r);
      ctx.lineTo(r * 0.62, 0);
      ctx.lineTo(0, r);
      ctx.lineTo(-r * 0.62, 0);
      ctx.closePath();
      ctx.fill();
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.arc(s * r * 1.15, 0, r * 0.16, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (kind === 1) {
      // Delicate 8-petal miniature rosette
      for (let i = 0; i < 8; i++) {
        ctx.save();
        ctx.rotate((i / 8) * Math.PI * 2);
        ctx.beginPath();
        ctx.ellipse(0, -r * 0.56, r * 0.18, r * 0.42, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.18, 0, Math.PI * 2);
      ctx.fill();
    } else if (kind === 2) {
      // Nested fine lozenge with center bead
      ctx.lineWidth = Math.max(1.4, r * 0.12);
      ctx.beginPath();
      ctx.moveTo(0, -r);
      ctx.lineTo(r * 0.72, 0);
      ctx.lineTo(0, r);
      ctx.lineTo(-r * 0.72, 0);
      ctx.closePath();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.24, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Classic Aldine fleuron dot-cluster
      ctx.lineWidth = Math.max(1.4, r * 0.11);
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.78, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.28, 0, Math.PI * 2);
      ctx.fill();
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2;
        ctx.beginPath();
        ctx.arc(Math.cos(a) * r * 1.15, Math.sin(a) * r * 1.15, r * 0.14, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  };

  drawShape(1, 1.5, ink.deboss, 0.55);
  drawShape(0, 0, ink.foil, 0.78);
}

interface TitleLayoutRow {
  text: string;
  face: SpineFaceKey;
  size: number;
  y: number;
  dx?: number;
}

interface TitleLayout {
  rows: TitleLayoutRow[];
  span: number;
}

function paintSpineCanvas(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  book: BookLike,
): void {
  const baseRgb = parseColor(book.spineColor, book.id);
  const seed = hashString(`spine:${book.id}`);
  const ink = getInkColors(baseRgb, seed);
  const rtl = isRtlBook(book);
  const k = h / 23; // proportion unit matching a 23cm hardcover book
  const mid = w / 2;
  // Central ~66% of the curved spine arc faces the viewer without shoulder distortion
  const safeFace = w * 0.66;

  // Base cloth color
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = rgbToCss(baseRgb);
  ctx.fillRect(0, 0, w, h);

  // Subtle cloth grain
  drawClothGrainOverlay(ctx, w, h, seed);

  // Gentle cylindrical edge shading along left/right shoulders of spine
  const cylGrad = ctx.createLinearGradient(0, 0, w, 0);
  cylGrad.addColorStop(0, 'rgba(0, 0, 0, 0.32)');
  cylGrad.addColorStop(0.14, 'rgba(0, 0, 0, 0.06)');
  cylGrad.addColorStop(0.42, 'rgba(255, 255, 255, 0.055)');
  cylGrad.addColorStop(0.86, 'rgba(0, 0, 0, 0.06)');
  cylGrad.addColorStop(1, 'rgba(0, 0, 0, 0.32)');
  ctx.fillStyle = cylGrad;
  ctx.fillRect(0, 0, w, h);

  // Subtle head/tail wear & hinge depth
  const vertShade = ctx.createLinearGradient(0, 0, 0, h);
  vertShade.addColorStop(0, 'rgba(0, 0, 0, 0.14)');
  vertShade.addColorStop(0.05, 'rgba(0, 0, 0, 0)');
  vertShade.addColorStop(0.95, 'rgba(0, 0, 0, 0)');
  vertShade.addColorStop(1, 'rgba(0, 0, 0, 0.18)');
  ctx.fillStyle = vertShade;
  ctx.fillRect(0, 0, w, h);

  // Delicate brass/gold fillet rules at head and tail (proportional to k)
  const dieRules = SPINE_DIE_RULES[seed % SPINE_DIE_RULES.length];
  const drawRuleSet = (startY: number, dir: 1 | -1, pattern = dieRules): number => {
    let y = startY;
    const seq = dir > 0 ? pattern : [...pattern].reverse();
    const inset = w * 0.05;
    for (const unit of seq) {
      if (unit > 0) {
        const thickness = Math.max(1.8, unit * k);
        const ry = dir > 0 ? y : y - thickness;
        // Subtle blind-deboss press underneath each brass rule
        ctx.fillStyle = ink.deboss;
        ctx.globalAlpha = 0.55;
        ctx.fillRect(inset, ry + thickness, w - inset * 2, Math.max(1.2, thickness * 0.45));
        ctx.fillStyle = ink.foil;
        ctx.globalAlpha = 0.78;
        ctx.fillRect(inset, ry, w - inset * 2, thickness);
        ctx.globalAlpha = 1;
      }
      y += dir * Math.abs(unit) * k;
    }
    return y;
  };

  let topLimit = drawRuleSet(0.72 * k, 1) + 0.68 * k;
  let bottomLimit = drawRuleSet(h - 0.72 * k, -1);

  // Delicate miniature ornament near tail above bottom rules
  const ornamentRadius = Math.min(0.42 * k, safeFace * 0.22);
  drawSpineOrnament(ctx, mid, bottomLimit - 0.52 * k - ornamentRadius, ornamentRadius, seed >> 3, ink);
  bottomLimit -= 0.52 * k + 2 * ornamentRadius + 0.62 * k;

  // Optional subtle compartment framing on ~1/3 of books (thick enough to look balanced)
  const useCompartments = seed % 3 === 2 && safeFace >= 1.55 * k;
  if (useCompartments) {
    const compPair = [0.028, -0.065, 0.028];
    const topOrnCenter = topLimit - 0.12 * k + ornamentRadius;
    drawSpineOrnament(ctx, mid, topOrnCenter, ornamentRadius * 0.9, (seed >> 5) + 1, ink);
    topLimit = drawRuleSet(topOrnCenter + ornamentRadius + 0.42 * k, 1, compPair) + 0.55 * k;
    bottomLimit = drawRuleSet(bottomLimit + 0.1 * k, -1, compPair) - 0.55 * k;
  }

  const titleRaw = (book.title || 'Untitled').trim();
  const authorRaw = (book.author || '').trim();
  const authors = authorCandidates(authorRaw, rtl);

  // Check if author fits cleanly HORIZONTALLY on wide spines (e.g. thick hardcovers)
  let horizontalAuthorDrawn = false;
  if (authors.length > 0 && safeFace >= 2.75 * k) {
    const authorFace: SpineFaceKey = rtl ? 'arabicAuthor' : 'small';
    const maxHorizW = safeFace * 0.92;
    const minHorizSize = Math.max(0.48 * k, 38);
    const maxHorizSize = Math.min(0.64 * k, safeFace * 0.24);

    // Prefer full/no-honorific name horizontally if it reads comfortably at >= minHorizSize,
    // otherwise use clean surname horizontally, or fall back to crisp vertical small-caps
    for (const candidate of authors) {
      let chosenSize = 0;
      for (const factor of [1.0, 0.92, 0.84, 0.76]) {
        const s = maxHorizSize * factor;
        if (s < minHorizSize) break;
        if (measureTrackedWidth(ctx, candidate, authorFace, s) <= maxHorizW) {
          chosenSize = s;
          break;
        }
      }
      if (chosenSize > 0) {
        const authorY = bottomLimit - chosenSize * 0.55;
        drawTrackedText(
          ctx,
          candidate,
          authorFace,
          chosenSize,
          mid,
          authorY,
          0.5,
          ink.secondary,
          ink.deboss,
        );
        bottomLimit = authorY - chosenSize * 0.85 - 0.45 * k;
        horizontalAuthorDrawn = true;
        break;
      }
    }
  }

  // Remaining vertical run along the spine
  const run = Math.max(h * 0.35, bottomLimit - topLimit);

  // Compute graceful font size ceilings bounded by BOTH book height and visible spine flat width
  const capsMax = Math.min(0.86 * k, safeFace * 0.58);
  const romanMax = Math.min(0.94 * k, safeFace * 0.64);
  const arabicTitleMax = Math.min(1.0 * k, safeFace * 0.6);
  const authorMax = Math.min(0.64 * k, safeFace * 0.44);
  const authorMin = Math.max(0.42 * k, safeFace * 0.28);

  const layoutTitle = (room: number): TitleLayout => {
    const make = (rows: TitleLayoutRow[]): TitleLayout => ({
      rows,
      span: Math.max(...rows.map((r) => (r.dx ?? 0) + measureTrackedWidth(ctx, r.text, r.face, r.size)), 0),
    });

    if (rtl || hasRtlChars(titleRaw)) {
      // Arabic / RTL: never letter-spaced, never faux-bold, never ugly '...' truncation
      for (const s of [1.0, 0.92, 0.84, 0.76, 0.68]) {
        const sz = arabicTitleMax * s;
        if (measureTrackedWidth(ctx, titleRaw, 'arabicTitle', sz) <= room) {
          return make([{ text: titleRaw, face: 'arabicTitle', size: sz, y: 0 }]);
        }
      }
      // Two balanced lines on thicker spines
      if (safeFace >= arabicTitleMax * 1.95 && titleRaw.includes(' ')) {
        for (const s of [0.76, 0.68, 0.6, 0.52]) {
          const sz = arabicTitleMax * s;
          const two = balanceLines(ctx, titleRaw, 'arabicTitle', 2);
          if (two.every((line) => measureTrackedWidth(ctx, line, 'arabicTitle', sz) <= room)) {
            const gapY = sz * 1.18;
            return make(
              two.map((line, idx) => ({
                text: line,
                face: 'arabicTitle',
                size: sz,
                y: (idx - (two.length - 1) / 2) * gapY,
              })),
            );
          }
        }
      }
      // Graceful single-line scale-down so the full Arabic title remains readable without '...'
      for (const s of [0.62, 0.56, 0.5, 0.44, 0.38]) {
        const sz = arabicTitleMax * s;
        if (measureTrackedWidth(ctx, titleRaw, 'arabicTitle', sz) <= room) {
          return make([{ text: titleRaw, face: 'arabicTitle', size: sz, y: 0 }]);
        }
      }
      // Extreme fallback: exact proportional fit
      const wAtMin = measureTrackedWidth(ctx, titleRaw, 'arabicTitle', arabicTitleMax * 0.38);
      const fitSize = Math.max(16, (arabicTitleMax * 0.38 * room) / Math.max(wAtMin, 1));
      return make([{ text: titleRaw, face: 'arabicTitle', size: fitSize, y: 0 }]);
    }

    // Latin editorial cascade (inspired by Sparrr stamping.js)
    const [main, subtitle] = splitTitleParts(titleRaw);
    const mainCaps = toEditorialCaps(main);
    const full = subtitle ? `${main}: ${subtitle}` : main;

    // 1. Main in spaced capitals + subtitle in italic (inline or 2-line on thick spines)
    if (subtitle) {
      const wMain = measureTrackedWidth(ctx, mainCaps, 'caps', capsMax);
      const wSub = measureTrackedWidth(ctx, subtitle, 'italic', capsMax * 0.8);
      const inlineGap = capsMax * 0.68;
      if (wMain + inlineGap + wSub <= room) {
        return {
          rows: [
            { text: mainCaps, face: 'caps', size: capsMax, y: 0, dx: 0 },
            { text: subtitle, face: 'italic', size: capsMax * 0.8, y: 0, dx: wMain + inlineGap },
          ],
          span: wMain + inlineGap + wSub,
        };
      }
      const s2 = capsMax * 0.84;
      if (
        safeFace >= s2 * 2.4 &&
        measureTrackedWidth(ctx, mainCaps, 'caps', s2) <= room &&
        measureTrackedWidth(ctx, subtitle, 'italic', s2 * 0.8) <= room
      ) {
        return make([
          { text: mainCaps, face: 'caps', size: s2, y: -s2 * 0.56 },
          { text: subtitle, face: 'italic', size: s2 * 0.8, y: s2 * 0.54 },
        ]);
      }
      for (const s of [0.96, 0.86, 0.76]) {
        const sz = romanMax * s;
        if (measureTrackedWidth(ctx, full, 'roman', sz) <= room) {
          return make([{ text: full, face: 'roman', size: sz, y: 0 }]);
        }
      }
    }

    // 2. Spaced capitals (classic museum hardcover look)
    for (const s of [1.0, 0.9, 0.82]) {
      const sz = capsMax * s;
      if (measureTrackedWidth(ctx, mainCaps, 'caps', sz) <= room) {
        return make([{ text: mainCaps, face: 'caps', size: sz, y: 0 }]);
      }
    }

    // 3. Refined Roman title-case serif
    for (const s of [1.0, 0.9, 0.8, 0.72]) {
      const sz = romanMax * s;
      if (measureTrackedWidth(ctx, main, 'roman', sz) <= room) {
        return make([{ text: main, face: 'roman', size: sz, y: 0 }]);
      }
    }

    // 4. Two balanced lines on wider spines
    if (safeFace >= romanMax * 1.95 && main.includes(' ')) {
      for (const s of [0.76, 0.68, 0.6]) {
        const sz = romanMax * s;
        const two = balanceLines(ctx, main, 'roman', 2);
        if (two.every((line) => measureTrackedWidth(ctx, line, 'roman', sz) <= room)) {
          const gapY = sz * 1.12;
          return make(
            two.map((line, idx) => ({
              text: line,
              face: 'roman',
              size: sz,
              y: (idx - (two.length - 1) / 2) * gapY,
            })),
          );
        }
      }
    }

    // 5. Graceful single-line scale-down (no ugly '...' truncation)
    for (const s of [0.66, 0.6, 0.54, 0.48, 0.42]) {
      const sz = romanMax * s;
      if (measureTrackedWidth(ctx, main, 'roman', sz) <= room) {
        return make([{ text: main, face: 'roman', size: sz, y: 0 }]);
      }
    }

    // Exact proportional fit for extraordinarily long titles
    const wAtMin = measureTrackedWidth(ctx, main, 'roman', romanMax * 0.42);
    const fitSize = Math.max(16, (romanMax * 0.42 * room) / Math.max(wAtMin, 1));
    return make([{ text: main, face: 'roman', size: fitSize, y: 0 }]);
  };

  // Pick vertical author + title layout with generous breathing room
  const verticalAuthorNeeded = !horizontalAuthorDrawn && authors.length > 0;
  const authorFace: SpineFaceKey = rtl ? 'arabicAuthor' : 'small';
  const authorGap = verticalAuthorNeeded ? 0.9 * k : 0;

  let chosenAuthor = '';
  let chosenAuthorSize = authorMax;
  let chosenAuthorWidth = 0;
  let titleLayout: TitleLayout | null = null;

  if (verticalAuthorNeeded) {
    const maxAuthorRoom = run * 0.36;
    // Try each candidate from fullest name to surname, scaling gently before shortening
    outer: for (const candidate of authors) {
      for (const scale of [1.0, 0.9, 0.8, 0.72]) {
        const sz = Math.max(authorMin, authorMax * scale);
        const wCand = measureTrackedWidth(ctx, candidate, authorFace, sz);
        if (wCand <= maxAuthorRoom) {
          const tCand = layoutTitle(Math.max(run * 0.45, run - wCand - authorGap));
          chosenAuthor = candidate;
          chosenAuthorSize = sz;
          chosenAuthorWidth = wCand;
          titleLayout = tCand;
          // Accept immediately if title gets strong editorial sizing
          if (
            tCand.rows[0].face === 'caps' ||
            tCand.rows[0].face === 'arabicTitle' ||
            tCand.rows[0].size >= romanMax * 0.78
          ) {
            break outer;
          }
        }
      }
    }

    if (!titleLayout) {
      // Fallback: shortest candidate scaled proportionally to fit maxAuthorRoom cleanly (no '...')
      const shortest = authors[authors.length - 1];
      const wBase = measureTrackedWidth(ctx, shortest, authorFace, authorMin);
      chosenAuthor = shortest;
      chosenAuthorSize =
        wBase > maxAuthorRoom ? Math.max(15, (authorMin * maxAuthorRoom) / Math.max(wBase, 1)) : authorMin;
      chosenAuthorWidth = measureTrackedWidth(ctx, chosenAuthor, authorFace, chosenAuthorSize);
      titleLayout = layoutTitle(Math.max(run * 0.45, run - chosenAuthorWidth - authorGap));
    }
  } else {
    titleLayout = layoutTitle(run);
  }

  // Stamp vertical author (at top) and title (centered in remaining run) along spine
  ctx.save();
  ctx.translate(mid, 0);
  ctx.rotate(Math.PI / 2);

  if (verticalAuthorNeeded && chosenAuthor) {
    const authorCenter = topLimit + chosenAuthorWidth / 2;
    drawTrackedText(
      ctx,
      chosenAuthor,
      authorFace,
      chosenAuthorSize,
      authorCenter,
      0,
      0.5,
      ink.secondary,
      ink.deboss,
    );
  }

  const titleZoneStart = topLimit + (verticalAuthorNeeded ? chosenAuthorWidth + authorGap : 0);
  const titleZoneSpan = Math.max(1, bottomLimit - titleZoneStart);
  const titleStart = titleZoneStart + Math.max(0, (titleZoneSpan - titleLayout.span) / 2);

  for (const row of titleLayout.rows) {
    const px = row.dx === undefined ? titleStart + titleLayout.span / 2 : titleStart + row.dx;
    const align = row.dx === undefined ? 0.5 : 0;
    drawTrackedText(ctx, row.text, row.face, row.size, px, row.y, align, ink.primary, ink.deboss);
  }

  ctx.restore();
}

/**
 * Generates a high-resolution, aspect-accurate book spine CanvasTexture with
 * museum-grade editorial typography, subtle blind-deboss foil ink, and binder rules.
 */
export function createSpineTexture(
  book: BookLike,
  dimensions?: SpineDimensions,
): THREE.CanvasTexture {
  const h = 2048;
  // On our curved elliptical half-cylinder spine, ds/du at the front center is (π/2) * thickness,
  // while dy/dv is height. Matching w/h to (π/2) * thickness / height guarantees 1:1 undistorted
  // letterforms on thin, medium, and thick books alike.
  const thickness = dimensions?.thickness ?? 0.095;
  const height = dimensions?.height ?? 0.665;
  const centerArcAspect = ((Math.PI / 2) * thickness) / Math.max(height, 0.2);
  const clampedAspect = Math.max(0.09, Math.min(0.42, centerArcAspect));
  const w = Math.max(184, Math.round(h * clampedAspect));

  const { canvas, ctx } = createCanvas(w, h);
  paintSpineCanvas(ctx, w, h, book);

  const texture = configureColorTexture(canvas, false);
  registerFontRedraw(texture, () => {
    paintSpineCanvas(ctx, w, h, book);
  });

  return texture;
}

function drawTypographicCover(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  book: BookLike,
): void {
  const baseRgb = parseColor(book.spineColor, book.id);
  const darkEdge = shiftRgb(baseRgb, -26);
  const seed = hashString(`cover:${book.id}`);
  const ink = getInkColors(baseRgb, seed);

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
  while (fontSize >= 24) {
    ctx.font = getTitleFont(fontSize, rtl);
    lines = wrapLines(ctx, titleText, maxTextW, 4);
    const longest = Math.max(...lines.map((l) => ctx.measureText(l).width), 0);
    if (longest <= maxTextW && lines.length <= 4) break;
    fontSize -= 3;
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const lh = fontSize * (rtl ? 1.38 : 1.24);
  const centerY = 290;
  const firstY = centerY - ((lines.length - 1) * lh) / 2;
  for (let i = 0; i < lines.length; i++) {
    const y = firstY + i * lh;
    ctx.fillStyle = ink.deboss;
    ctx.fillText(lines[i], w / 2 + 1, y + 2);
    ctx.fillStyle = ink.primary;
    ctx.fillText(lines[i], w / 2, y);
  }
  ctx.restore();

  // Small center ornament motif
  const motifY = firstY + lines.length * lh + 38;
  drawSpineOrnament(ctx, w / 2, motifY, 9, seed >> 2, ink);

  // Author
  const authorText = (book.author || '').trim();
  if (authorText) {
    ctx.save();
    ctx.direction = rtl ? 'rtl' : 'ltr';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = getAuthorFont(22, rtl);
    ctx.fillStyle = ink.secondary;
    const displayAuthor = authorText;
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
  ctx.font = `400 14px ${FONT_CAPS}`;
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
  let coverImageLoaded = false;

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
      coverImageLoaded = true;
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

  registerFontRedraw(texture, () => {
    if (coverImageLoaded) return;
    drawTypographicCover(ctx, w, h, book);
    drawSpineHingeCrease(ctx, w, h, Boolean(book.rtl));
  });

  return texture;
}

/**
 * Returns a muted fallback hex color when a book's spineColor is missing.
 */
export function resolveSpineColor(book: BookLike): string {
  const rgb = parseColor(book.spineColor, book.id);
  return rgbToCss(rgb);
}
