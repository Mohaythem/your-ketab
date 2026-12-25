// The interface's pictures: choices shown as the things themselves.
// Standing tools in the tray (recolored in linear light from tray.webp),
// lights, papers, boards, faces, and skins sprite-strip tile helpers.

export type ToolKind = 'pen' | 'pencil' | 'marker' | 'eraser';

const at = (name: string): string => `/assets/ui/${name}.webp`;

/** One picture of a horizontal sprite strip of `n` tiles, as inline CSS. */
export const tile = (name: string, k: number, n: number, over = 0): string => {
  const z = 1 + 2 * over;
  const posX = n > 1 ? (((k * z + over) / (n * z - 1)) * 100).toFixed(3) : '50';
  return `background-image:url(${at(name)});background-size:${+(n * z * 100).toFixed(2)}% ${+(z * 100).toFixed(2)}%;background-position:${posX}% ${over ? 50 : 0}%`;
};

export const LIGHT_TILES = ['candle', 'oil', 'desk', 'fire', 'sun', 'rain'] as const;
export const BOARD_TILES = ['none', 'painted', 'oak', 'glass'] as const;
export const PAPER_TILES = [
  'wove',
  'bright',
  'antique',
  'laid',
  'bible',
  'news',
  'coated',
] as const;
export const FACE_TILES = [
  'garamond',
  'source',
  'basker',
  'termes',
  'modern',
  'noto',
  'inter',
  'jost',
  'courier',
] as const;
export const SKIN_TILES = ['papyrus', 'parchment', 'bamboo', 'letter', 'indigo'] as const;

function load(name: string): Promise<HTMLImageElement> {
  return new Promise((ok, no) => {
    const im = new Image();
    im.onload = () => ok(im);
    im.onerror = no;
    im.src = at(name);
  });
}

// ------------------------------------------------------------------ the tools
// Each tool stands in tray.webp twice: top half with its colored parts black,
// bottom half as the linear light mask for those colored parts.
const TOOLS: readonly ToolKind[] = ['pen', 'pencil', 'marker', 'eraser'];
const LIN = Float32Array.from({ length: 256 }, (_, i) =>
  i / 255 <= 0.04045 ? i / 255 / 12.92 : Math.pow((i / 255 + 0.055) / 1.055, 2.4),
);
const enc = (v: number): number =>
  255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(Math.min(1, v), 1 / 2.4) - 0.055);

interface ToolSheetData {
  px: Uint8ClampedArray;
  W: number;
  w: number;
  h: number;
}

let sheetPromise: Promise<ToolSheetData> | null = null;

function toolSheet(): Promise<ToolSheetData> {
  sheetPromise ??= load('tray').then((im) => {
    const c = document.createElement('canvas');
    c.width = im.width;
    c.height = im.height;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('2D context unavailable');
    ctx.drawImage(im, 0, 0);
    return {
      px: ctx.getImageData(0, 0, c.width, c.height).data,
      W: c.width,
      w: Math.floor(c.width / TOOLS.length),
      h: Math.floor(c.height / 2),
    };
  });
  return sheetPromise;
}

/** Draw a standing tool ('pen', 'pencil', 'marker', 'eraser') into a canvas in an ink's RGB color. */
export async function drawTool(
  canvas: HTMLCanvasElement | null,
  kind: ToolKind,
  rgb: readonly [number, number, number] = [0, 0, 0],
): Promise<void> {
  if (!canvas) return;
  const key = `${kind}:${rgb[0]},${rgb[1]},${rgb[2]}`;
  if (canvas.dataset.key === key) return;
  canvas.dataset.key = key;

  const S = await toolSheet().catch(() => null);
  if (!S || canvas.dataset.key !== key) return;

  canvas.width = S.w;
  canvas.height = S.h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const out = ctx.createImageData(S.w, S.h);
  const ink = [LIN[rgb[0]] ?? 0, LIN[rgb[1]] ?? 0, LIN[rgb[2]] ?? 0];
  const x0 = Math.max(0, TOOLS.indexOf(kind)) * S.w;

  for (let r = 0; r < S.h; r++) {
    for (let c = 0; c < S.w; c++) {
      const i = 4 * (r * S.W + x0 + c);
      const add = LIN[S.px[i + 4 * S.h * S.W]];
      const o = 4 * (r * S.w + c);
      for (let k = 0; k < 3; k++) {
        out.data[o + k] = enc(LIN[S.px[i + k]] + add * ink[k]);
      }
      out.data[o + 3] = S.px[i + 3];
    }
  }
  ctx.putImageData(out, 0, 0);
}

/** Spine dimensions in CSS px for book list rows in the All Books panel. */
export function spineSize(pageCount: number, aspect = 0.7): { w: string; h: string } {
  const thickness = Math.max(6, Math.min(20, 5 + Math.sqrt(Math.max(1, pageCount)) * 0.52));
  const height = Math.max(24, Math.min(42, 34 + (0.72 - aspect) * 18));
  return {
    w: thickness.toFixed(1),
    h: height.toFixed(1),
  };
}
