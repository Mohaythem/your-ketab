import * as THREE from 'three';
import type { Book } from '../bridge';
import {
  chooseLook,
  coverArt,
  hexToRgb,
  repaintCoverArt,
  repaintSpineArt,
  spineArt,
  type BookLook,
} from './stamping';

export type BookLike = Book & { coverData?: string | null };

export interface SpineDimensions {
  thickness: number;
  height: number;
  depth?: number;
  arcCm?: number;
  heightCm?: number;
  faceCm?: number;
  widthCm?: number;
}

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

function registerFontRedraw(texture: THREE.Texture, redraw: () => void): void {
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

function createCanvas(width: number, height: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D | null;
} {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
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

function isBrowserImageAvailable(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof Image !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    !/jsdom/i.test(navigator.userAgent || '')
  );
}

/**
 * Loads a reference binding surface (`/assets/bindings/cloth.webp` or `leather.webp`)
 * and extracts its top half (1024x1024 height map) onto `canvas`, upgrading `tex` in place.
 */
function upgradeBindingHeightFromWebp(
  url: string,
  canvas: HTMLCanvasElement,
  tex: THREE.CanvasTexture,
): void {
  if (!isBrowserImageAvailable()) return;
  let disposed = false;
  tex.addEventListener('dispose', () => {
    disposed = true;
  });

  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    if (disposed || !img.width || !img.height) return;
    const size = Math.min(1024, img.width);
    const halfH = Math.floor(img.height / 2);
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    // Reference bindings/*.webp pack height in the top half (y: 0..H/2) and tone in the bottom half
    ctx.drawImage(img, 0, 0, img.width, halfH, 0, 0, size, size);
    tex.needsUpdate = true;
  };
  img.onerror = () => {
    // Keep procedural fallback silently
  };
  img.src = url;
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

  if (ctxC && ctxB) {
    const baseGrad = ctxC.createLinearGradient(0, 0, 0, h);
    baseGrad.addColorStop(0, '#a67b50');
    baseGrad.addColorStop(0.5, '#996f46');
    baseGrad.addColorStop(1, '#8c633d');
    ctxC.fillStyle = baseGrad;
    ctxC.fillRect(0, 0, w, h);

    ctxB.fillStyle = '#808080';
    ctxB.fillRect(0, 0, w, h);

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

    const edgeShade = ctxC.createLinearGradient(0, 0, 0, h);
    edgeShade.addColorStop(0, 'rgba(40, 22, 10, 0.14)');
    edgeShade.addColorStop(0.12, 'rgba(40, 22, 10, 0)');
    edgeShade.addColorStop(0.88, 'rgba(40, 22, 10, 0)');
    edgeShade.addColorStop(1, 'rgba(40, 22, 10, 0.16)');
    ctxC.fillStyle = edgeShade;
    ctxC.fillRect(0, 0, w, h);
  }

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

  if (ctxC && ctxB) {
    ctxC.fillStyle = '#e8e3d9';
    ctxC.fillRect(0, 0, size, size);

    ctxB.fillStyle = '#808080';
    ctxB.fillRect(0, 0, size, size);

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
  }

  const map = configureColorTexture(cColor, true);
  map.repeat.set(3, 2);
  const bumpMap = configureDataTexture(cBump, true);
  bumpMap.repeat.set(3, 2);
  return { map, bumpMap };
}

/**
 * Shared fine woven bookcloth bump texture.
 * Immediately provides a procedural linen fallback (safe in jsdom/headless),
 * and upgrades in-place from `/assets/bindings/cloth.webp` (real thread-by-thread height map).
 */
export function createClothBumpTexture(): THREE.CanvasTexture {
  const size = 256;
  const rand = mulberry32(707);
  const { canvas, ctx } = createCanvas(size, size);

  if (ctx) {
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, size, size);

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
    for (let i = 0; i < 2400; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const v = 98 + Math.floor(rand() * 60);
      ctx.fillStyle = `rgba(${v},${v},${v},0.28)`;
      ctx.fillRect(x, y, 1.5, 1.5);
    }
  }

  const tex = configureDataTexture(canvas, true);
  // Tile at Sparrr's 5.4 cm scale across a ~16 x 23 cm book face
  tex.repeat.set(3, 4.2);
  upgradeBindingHeightFromWebp('/assets/bindings/cloth.webp', canvas, tex);
  return tex;
}

/**
 * Shared pebble-grain leather bump texture.
 * Immediately provides a procedural pebble fallback, and upgrades in-place
 * from `/assets/bindings/leather.webp` (real pebble-by-pebble height map).
 */
export function createLeatherBumpTexture(): THREE.CanvasTexture {
  const size = 256;
  const rand = mulberry32(808);
  const { canvas, ctx } = createCanvas(size, size);

  if (ctx) {
    ctx.fillStyle = '#7c7c7c';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 1800; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 1.4 + rand() * 2.6;
      const v = 132 + Math.floor(rand() * 44);
      ctx.fillStyle = `rgba(${v},${v},${v},0.45)`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = configureDataTexture(canvas, true);
  // Tile at Sparrr's 6.0 cm scale across a ~16 x 23 cm book face
  tex.repeat.set(2.7, 3.8);
  upgradeBindingHeightFromWebp('/assets/bindings/leather.webp', canvas, tex);
  return tex;
}

let sharedLeatherBump: THREE.CanvasTexture | null = null;

/** Lazily-created shared leather bump texture backed by `/assets/bindings/leather.webp`. */
export function getLeatherBumpTexture(): THREE.CanvasTexture {
  if (!sharedLeatherBump) {
    sharedLeatherBump = createLeatherBumpTexture();
  }
  return sharedLeatherBump;
}

/**
 * Shared cream page-block edges texture.
 * Starts with procedural striations (safe in jsdom/headless) and upgrades in-place
 * from `/assets/book/edges.webp` (Sparrr's real page-block edges photograph).
 */
export function createPageEdgesTexture(): THREE.CanvasTexture {
  const w = 128;
  const h = 256;
  const rand = mulberry32(909);
  const { canvas, ctx } = createCanvas(w, h);

  if (ctx) {
    ctx.fillStyle = '#efe7d6';
    ctx.fillRect(0, 0, w, h);

    for (let x = 0; x < w; x += 2) {
      const delta = (rand() - 0.5) * 18;
      const r = Math.round(236 + delta);
      const g = Math.round(227 + delta);
      const b = Math.round(209 + delta);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(x, 0, 1.2, h);
    }

    const grad = ctx.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, 'rgba(130, 108, 78, 0.22)');
    grad.addColorStop(0.14, 'rgba(130, 108, 78, 0)');
    grad.addColorStop(0.86, 'rgba(130, 108, 78, 0)');
    grad.addColorStop(1, 'rgba(130, 108, 78, 0.22)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }

  const tex = configureColorTexture(canvas, true);

  if (isBrowserImageAvailable()) {
    let disposed = false;
    tex.addEventListener('dispose', () => {
      disposed = true;
    });
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (disposed || !img.width || !img.height) return;
      canvas.width = img.width;
      canvas.height = img.height;
      const c2 = canvas.getContext('2d');
      if (!c2) return;
      c2.drawImage(img, 0, 0, img.width, img.height);
      tex.needsUpdate = true;
    };
    img.onerror = () => {
      // Keep procedural fallback silently
    };
    img.src = '/assets/book/edges.webp';
  }

  return tex;
}

/**
 * Resolves the deterministic Sparrr BookLook (cloth color, foil/ink, motif, binding kind) for a book.
 */
export function resolveBookLook(book: BookLike): BookLook {
  return chooseLook(book.id, book.title || '', {
    spineColor: book.spineColor,
  });
}

/**
 * Generates a 1:1 Sparrr die-stamped spine texture using `stamping.ts` (`spineArt`).
 * Automatically repaints once editorial fonts ("Sparrr Serif", "Sparrr Caps") finish loading.
 */
export function createSpineTexture(
  book: BookLike,
  dimensions?: SpineDimensions,
  look?: BookLook,
): THREE.DataTexture {
  const resolvedLook = look ?? resolveBookLook(book);
  const heightCm = dimensions?.heightCm ?? (dimensions?.height ? dimensions.height / 0.0285 : 23.32);
  const faceCm = dimensions?.faceCm ?? (dimensions?.thickness ? dimensions.thickness / 0.0285 : 3.2);
  const arcCm = dimensions?.arcCm ?? Math.max(faceCm * 1.18, faceCm + 0.55);

  const meta = { title: book.title, author: book.author };
  const texture = spineArt(meta, resolvedLook, arcCm, heightCm, faceCm, 8);

  registerFontRedraw(texture, () => {
    repaintSpineArt(texture, meta, resolvedLook, arcCm, heightCm, faceCm);
  });

  return texture;
}

/**
 * Generates a 1:1 Sparrr die-stamped front cover texture using `stamping.ts` (`coverArt`).
 * If `book.coverData` is present (e.g. an imported PDF cover), loads and displays it
 * as a printed cover (alpha = 0, matching Sparrr's `printedTexture`).
 */
export function createCoverTexture(
  book: BookLike,
  dimensions?: { widthCm?: number; heightCm?: number },
  look?: BookLook,
): THREE.DataTexture {
  const resolvedLook = look ?? resolveBookLook(book);
  const widthCm = dimensions?.widthCm ?? 15.8;
  const heightCm = dimensions?.heightCm ?? 23.32;
  const meta = { title: book.title, author: book.author };

  const texture = coverArt(meta, resolvedLook, widthCm, heightCm, 8);
  let coverImageLoaded = false;

  const coverData = book.coverData;
  if (typeof coverData === 'string' && coverData.trim().length > 0 && isBrowserImageAvailable()) {
    let disposed = false;
    texture.addEventListener('dispose', () => {
      disposed = true;
    });

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (disposed || !img.width || !img.height) return;
      const aspect = widthCm / Math.max(heightCm, 1);
      const W = Math.round(Math.min(1024, Math.max(512, Math.min(img.width, img.height * aspect))));
      const H = Math.round(W / aspect);
      const { ctx } = createCanvas(W, H);
      if (!ctx) return;
      ctx.imageSmoothingQuality = 'high';
      const s = Math.max(W / img.width, H / img.height);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, W, H);
      ctx.drawImage(img, (W - img.width * s) / 2, (H - img.height * s) / 2, img.width * s, img.height * s);

      // Convert to bottom-up RGBA DataTexture with alpha = 0 (printed, not metallic stamped)
      const from = ctx.getImageData(0, 0, W, H).data;
      const out = new Uint8Array(from.length);
      for (let y = 0; y < H; y++) {
        out.set(from.subarray(y * W * 4, (y + 1) * W * 4), (H - 1 - y) * W * 4);
      }
      for (let i = 3; i < out.length; i += 4) out[i] = 0;

      coverImageLoaded = true;
      texture.image = { data: out, width: W, height: H };
      texture.needsUpdate = true;
    };
    img.src = coverData;
  }

  registerFontRedraw(texture, () => {
    if (coverImageLoaded) return;
    repaintCoverArt(texture, meta, resolvedLook, widthCm, heightCm);
  });

  return texture;
}

/**
 * Returns the resolved binding cloth hex color for a book (matching stamping.ts).
 */
export function resolveSpineColor(book: BookLike): string {
  const hex = resolveBookLook(book).cloth;
  const [r, g, b] = hexToRgb(hex);
  return `rgb(${r},${g},${b})`;
}
