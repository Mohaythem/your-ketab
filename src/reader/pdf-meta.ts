/// <reference types="vite/client" />
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface PdfMetadata {
  title: string;
  author: string;
  pageCount: number;
  aspect: number;
  coverData: string | null;
  spineColor: string;
}

const BINDING_PALETTE = [
  '#2f4a3c', // deep forest cloth
  '#6b2737', // oxblood burgundy
  '#2f3e56', // slate indigo
  '#8c4a2f', // burnt sienna
  '#46394b', // charcoal plum
  '#4f5d38', // olive moss
  '#4f3829', // espresso umber
  '#2b4c59', // deep petrol
  '#7a5934', // antique bronze
  '#5c3a3e', // muted claret
  '#38484f', // storm slate
  '#6e473b', // saddle leather
];

export function cleanFilename(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? filename;
  const withoutExt = base.replace(/\.pdf$/i, '');
  const spaced = withoutExt.replace(/[_\-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return spaced || 'Untitled Book';
}

export function deriveSpineColor(seed: string): string {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const index = Math.abs(hash) % BINDING_PALETTE.length;
  return BINDING_PALETTE[index];
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  switch (max) {
    case rn:
      h = (gn - bn) / d + (gn < bn ? 6 : 0);
      break;
    case gn:
      h = (bn - rn) / d + 2;
      break;
    default:
      h = (rn - gn) / d + 4;
      break;
  }
  return [h / 6, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
  const hue2rgb = (p: number, q: number, t: number): number => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  let r: number;
  let g: number;
  let b: number;
  if (s === 0) {
    r = g = b = l;
  } else {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    r = hue2rgb(p, q, h + 1 / 3);
    g = hue2rgb(p, q, h);
    b = hue2rgb(p, q, h - 1 / 3);
  }
  const toHex = (v: number) =>
    Math.round(Math.max(0, Math.min(255, v * 255)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function sampleSpineColorFromCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  fallbackSeed: string,
): string {
  try {
    const data = ctx.getImageData(0, 0, width, height).data;
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let count = 0;

    // Sample a stride of pixels, ignoring near-pure-white paper margins
    const step = Math.max(4, Math.floor((width * height) / 900)) * 4;
    for (let i = 0; i < data.length; i += step) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const a = data[i + 3];
      if (a < 200) continue;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (lum > 238 || lum < 12) continue;
      rSum += r;
      gSum += g;
      bSum += b;
      count++;
    }

    if (count < 20) {
      return deriveSpineColor(fallbackSeed);
    }

    const [h, s, l] = rgbToHsl(rSum / count, gSum / count, bSum / count);
    // If cover is mostly grayscale/monochrome, use the curated palette
    if (s < 0.1) {
      return deriveSpineColor(fallbackSeed);
    }

    // Clamp into harmonious muted cloth/leather book-binding range
    const mutedS = Math.max(0.22, Math.min(0.46, s * 0.85));
    const mutedL = Math.max(0.24, Math.min(0.4, l * 0.72));
    return hslToHex(h, mutedS, mutedL);
  } catch {
    return deriveSpineColor(fallbackSeed);
  }
}

export async function extractPdfMetadata(
  data: Uint8Array | ArrayBuffer,
  fallbackFilename: string,
): Promise<PdfMetadata> {
  const bytes = data instanceof Uint8Array ? data.slice() : new Uint8Array(data.slice(0));
  const fallbackTitle = cleanFilename(fallbackFilename);

  const loadingTask = pdfjsLib.getDocument({ data: bytes });
  const pdf = await loadingTask.promise;

  try {
    const pageCount = Math.max(1, pdf.numPages);

    let title = fallbackTitle;
    let author = '';

    try {
      const meta = await pdf.getMetadata();
      const info = meta.info as Record<string, unknown> | undefined;
      const rawTitle = typeof info?.Title === 'string' ? info.Title.trim() : '';
      const rawAuthor = typeof info?.Author === 'string' ? info.Author.trim() : '';
      if (rawTitle && !/^untitled$/i.test(rawTitle)) {
        title = rawTitle;
      }
      if (rawAuthor) {
        author = rawAuthor;
      }
    } catch {
      // Metadata dictionary is optional in PDFs
    }

    let aspect = 0.72;
    let coverData: string | null = null;
    let spineColor = deriveSpineColor(title);

    try {
      const page = await pdf.getPage(1);
      const baseViewport = page.getViewport({ scale: 1 });
      if (baseViewport.width > 0 && baseViewport.height > 0) {
        aspect = Math.max(0.45, Math.min(1.4, baseViewport.width / baseViewport.height));
      }

      const targetWidth = 300;
      const scale = baseViewport.width > 0 ? targetWidth / baseViewport.width : 1;
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));

      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#faf8f4';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({
          canvas,
          canvasContext: ctx,
          viewport,
        }).promise;

        coverData = canvas.toDataURL('image/jpeg', 0.84);
        spineColor = sampleSpineColorFromCanvas(ctx, canvas.width, canvas.height, title);
      }
      page.cleanup();
    } catch {
      // Cover rendering failed; keep deterministic fallback color & null cover
    }

    return {
      title,
      author,
      pageCount,
      aspect,
      coverData,
      spineColor,
    };
  } finally {
    await pdf.cleanup();
    await loadingTask.destroy();
  }
}
