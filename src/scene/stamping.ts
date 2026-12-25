// Faithful TypeScript port of Sparrr's stamping.js + binding/palette helpers from binding.js, textures.js, anim.js, rtl.js.
//
// What a binder's brass dies stamp into a book: the spine's lettering and lines, and the typeset cover, a title and an
// ornament in gold (or in ink on a light cloth) inside a border pressed blind into the cloth.
//
// Everything is drawn in centimetres of the real book, as three coats in one picture: red where foil or ink goes, green
// where the bare die presses the cloth flat, blue where a leather label is laid on. `stamped` turns that into the
// artwork the binding's material reads, whose alpha says how deep it was pressed.

import * as THREE from 'three';

const TAU = Math.PI * 2;
const FOIL = '#f00';
const BLIND = '#0f0';
const LABEL = '#00f';

// ------------------------------------------------------------------ math & hash (anim.js)
export const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);

/** Deterministic hash -> [0, 1). */
export function hash01(str: string, salt = 0): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** Seeded PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = Math.floor(seed * 4294967296) >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ------------------------------------------------------------------ RTL & Arabic shaping (type/rtl.js)
export const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;
const MARK = /[\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed]/;
const TURNED: Record<string, string> = {
  '(': ')',
  ')': '(',
  '[': ']',
  ']': '[',
  '{': '}',
  '}': '{',
  '«': '»',
  '»': '«',
  '<': '>',
  '>': '<',
};
const FORMS = new Map<number, [number, number]>(
  (
    [
      [0x621, 0xfe80, 1],
      [0x622, 0xfe81, 2],
      [0x623, 0xfe83, 2],
      [0x624, 0xfe85, 2],
      [0x625, 0xfe87, 2],
      [0x626, 0xfe89, 4],
      [0x627, 0xfe8d, 2],
      [0x628, 0xfe8f, 4],
      [0x629, 0xfe93, 2],
      [0x62a, 0xfe95, 4],
      [0x62b, 0xfe99, 4],
      [0x62c, 0xfe9d, 4],
      [0x62d, 0xfea1, 4],
      [0x62e, 0xfea5, 4],
      [0x62f, 0xfea9, 2],
      [0x630, 0xfeab, 2],
      [0x631, 0xfead, 2],
      [0x632, 0xfeaf, 2],
      [0x633, 0xfeb1, 4],
      [0x634, 0xfeb5, 4],
      [0x635, 0xfeb9, 4],
      [0x636, 0xfebd, 4],
      [0x637, 0xfec1, 4],
      [0x638, 0xfec5, 4],
      [0x639, 0xfec9, 4],
      [0x63a, 0xfecd, 4],
      [0x641, 0xfed1, 4],
      [0x642, 0xfed5, 4],
      [0x643, 0xfed9, 4],
      [0x644, 0xfedd, 4],
      [0x645, 0xfee1, 4],
      [0x646, 0xfee5, 4],
      [0x647, 0xfee9, 4],
      [0x648, 0xfeed, 2],
      [0x649, 0xfeef, 2],
      [0x64a, 0xfef1, 4],
      [0x67e, 0xfb56, 4],
      [0x686, 0xfb7a, 4],
      [0x698, 0xfb8a, 2],
      [0x6a9, 0xfb8e, 4],
      [0x6af, 0xfb92, 4],
      [0x6cc, 0xfbfc, 4],
    ] as Array<[number, number, number]>
  ).map(([c, at, n]) => [c, [at, n]]),
);
const LAM = new Map<number, number>([
  [0x622, 0xfef5],
  [0x623, 0xfef7],
  [0x625, 0xfef9],
  [0x627, 0xfefb],
]);

/** A piece of text as it is seen: [{ c: the sign, says: what it stands for }] from left to right. */
export function seen(text: string): Array<{ c: string; says: string }> {
  const units: Array<{ c: string; says: string }> = [];
  for (const c of text) {
    if (MARK.test(c) && units.length) units[units.length - 1].says += c;
    else units.push({ c, says: c });
  }
  const joins = (u: { c: string; says: string } | undefined) => {
    if (!u) return false;
    const cp = u.says.codePointAt(0);
    return cp !== undefined && FORMS.has(cp) && FORMS.get(cp)![1] === 4;
  };
  const joined = (u: { c: string; says: string } | undefined) => {
    if (!u) return false;
    const cp = u.says.codePointAt(0);
    return cp !== undefined && FORMS.has(cp) && FORMS.get(cp)![1] > 1;
  };
  const out: Array<{ c: string; says: string }> = [];
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    const cp = u.says.codePointAt(0);
    const f = cp !== undefined ? FORMS.get(cp) : undefined;
    if (!f || cp === undefined) {
      out.push({ c: TURNED[u.c] || u.c, says: u.says });
      continue;
    }
    const before = joins(units[i - 1]);
    const nx = units[i + 1];
    const nxCp = nx?.says.codePointAt(0);
    if (cp === 0x644 && nx && nxCp !== undefined && LAM.has(nxCp)) {
      out.push({ c: String.fromCodePoint(LAM.get(nxCp)! + (before ? 1 : 0)), says: u.says + nx.says });
      i++;
      continue;
    }
    const after = f[1] === 4 && joined(nx);
    const k = before && after ? 3 : after ? 2 : before && f[1] > 1 ? 1 : 0;
    out.push({ c: String.fromCodePoint(f[0] + k), says: u.says });
  }
  const turned: Array<{ c: string; says: string }> = [];
  for (let i = out.length - 1; i >= 0; ) {
    if (/[\p{Script=Latin}\d]/u.test(out[i].c)) {
      let a = i;
      while (a > 0 && /[\p{Script=Latin}\d.,:/-]/u.test(out[a - 1].c)) a--;
      turned.push(...out.slice(a, i + 1).map((u) => ({ ...u, c: u.says })));
      i = a - 1;
    } else {
      turned.push(out[i--]);
    }
  }
  return turned;
}

// ------------------------------------------------------------------ fonts, cloths & bindings (textures.js, binding.js)
export const FONTS = {
  caps: '"Sparrr Caps", "Sparrr Serif", "Amiri", "Noto Naskh Arabic", Georgia, serif',
  serif: '"Sparrr Serif", "Iowan Old Style", "Amiri", "Noto Naskh Arabic", Georgia, serif',
};

export const CLOTH_NAMES: Record<string, string> = {
  '#7c1d25': 'Morocco red',
  '#b23a2e': 'Vermilion',
  '#571f30': 'Burgundy',
  '#4a3560': 'Aubergine',
  '#1d2f52': 'Navy',
  '#2d5a8a': 'Cobalt',
  '#567a8c': 'Slate blue',
  '#1f4a3d': 'Bottle green',
  '#5f6b3a': 'Moss',
  '#93a08c': 'Sage',
  '#c79b3b': 'Ochre',
  '#b68a5c': 'Tan',
  '#6a4530': 'Chestnut',
  '#d8cfbc': 'Linen',
  '#8b8780': 'Grey',
  '#29292c': 'Black',
};
export const CLOTHS = Object.keys(CLOTH_NAMES);

export type BindingKind = 'cloth' | 'leather';
export type SpineStyle = 'serif' | 'mono' | 'sans';
export type MotifKind = 'rings' | 'grid' | 'waves' | 'stack' | 'orbit';

export interface BindingSpec {
  label: string;
  tile: number;
  height: number;
  relief: number;
  tone: number;
  rough: number;
  gloss: number;
  fuzz: number;
  wear: number;
}

export const BINDINGS: Record<BindingKind, BindingSpec> = {
  cloth: { label: 'Cloth', tile: 5.4, height: 0.01942, relief: 0.8, tone: 1.5, rough: 0.72, gloss: 0.55, fuzz: 0.3, wear: 0.3 },
  leather: { label: 'Leather', tile: 6, height: 0.01647, relief: 1.05, tone: 1.05, rough: 0.37, gloss: 1, fuzz: 0, wear: 0.4 },
};

export const BINDING_KINDS: ReadonlyArray<{ key: BindingKind; label: string }> = [
  { key: 'cloth', label: BINDINGS.cloth.label },
  { key: 'leather', label: BINDINGS.leather.label },
];

export interface BookLookOverride {
  cloth?: string;
  binding?: BindingKind;
  spine?: SpineStyle;
  foil?: string;
}

export type BookLookChangeListener = (bookId: string, override: BookLookOverride | null) => void;

export const BOOK_LOOKS_STORAGE_KEY = 'yourketab.bookLooks.v1';

const HEX_COLOR_RE = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;
const bookLookListeners = new Set<BookLookChangeListener>();
let memoryBookLooks: Record<string, BookLookOverride> = {};

function normalizeHex(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!HEX_COLOR_RE.test(trimmed)) return undefined;
  return trimmed.startsWith('#') ? trimmed.toLowerCase() : `#${trimmed.toLowerCase()}`;
}

function normalizeBinding(raw: unknown): BindingKind | undefined {
  return raw === 'cloth' || raw === 'leather' ? raw : undefined;
}

function normalizeSpine(raw: unknown): SpineStyle | undefined {
  return raw === 'serif' || raw === 'mono' || raw === 'sans' ? raw : undefined;
}

function sanitizeBookLookOverride(raw: unknown): BookLookOverride | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const src = raw as Record<string, unknown>;
  const out: BookLookOverride = {};
  const cloth = normalizeHex(src.cloth);
  if (cloth) out.cloth = cloth;
  const binding = normalizeBinding(src.binding);
  if (binding) out.binding = binding;
  const spine = normalizeSpine(src.spine);
  if (spine) out.spine = spine;
  const foil = normalizeHex(src.foil);
  if (foil) out.foil = foil;
  return Object.keys(out).length > 0 ? out : null;
}

function readAllBookLookOverrides(): Record<string, BookLookOverride> {
  try {
    if (typeof localStorage === 'undefined') return { ...memoryBookLooks };
    const raw = localStorage.getItem(BOOK_LOOKS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, BookLookOverride> = {};
    for (const [id, val] of Object.entries(parsed as Record<string, unknown>)) {
      const clean = sanitizeBookLookOverride(val);
      if (id && clean) out[id] = clean;
    }
    return out;
  } catch {
    return { ...memoryBookLooks };
  }
}

function writeAllBookLookOverrides(map: Record<string, BookLookOverride>): void {
  memoryBookLooks = { ...map };
  try {
    if (typeof localStorage !== 'undefined') {
      if (Object.keys(map).length === 0) {
        localStorage.removeItem(BOOK_LOOKS_STORAGE_KEY);
      } else {
        localStorage.setItem(BOOK_LOOKS_STORAGE_KEY, JSON.stringify(map));
      }
    }
  } catch {
    /* localStorage unavailable or quota exceeded */
  }
}

function notifyBookLookListeners(bookId: string, override: BookLookOverride | null): void {
  for (const cb of Array.from(bookLookListeners)) {
    try {
      cb(bookId, override);
    } catch {
      /* isolate listener errors */
    }
  }
}

export function getBookLookOverride(bookId: string): BookLookOverride | null {
  if (!bookId) return null;
  const all = readAllBookLookOverrides();
  return all[bookId] ? { ...all[bookId] } : null;
}

export function hasBookLookOverride(bookId: string): boolean {
  return getBookLookOverride(bookId) !== null;
}

export function setBookLookOverride(bookId: string, patch: BookLookOverride): BookLookOverride {
  const all = readAllBookLookOverrides();
  const prev = all[bookId] ?? {};
  const cleanPatch = sanitizeBookLookOverride(patch) ?? {};
  const merged: BookLookOverride = { ...prev, ...cleanPatch };
  if (Object.keys(merged).length > 0) {
    all[bookId] = merged;
  } else {
    delete all[bookId];
  }
  writeAllBookLookOverrides(all);
  notifyBookLookListeners(bookId, all[bookId] ? { ...all[bookId] } : null);
  return { ...merged };
}

export function resetBookLookOverride(bookId: string): void {
  if (!bookId) return;
  const all = readAllBookLookOverrides();
  if (!(bookId in all)) return;
  delete all[bookId];
  writeAllBookLookOverrides(all);
  notifyBookLookListeners(bookId, null);
}

export function onBookLookChange(cb: BookLookChangeListener): () => void {
  bookLookListeners.add(cb);
  return () => {
    bookLookListeners.delete(cb);
  };
}

export interface BookLook {
  cloth: string;
  ink: string;
  accent: string;
  spineStyle: SpineStyle;
  type: number;
  motif: MotifKind;
  coverMode: 'cloth' | 'image';
  material: BindingKind;
}

export interface BookMeta {
  title?: string;
  author?: string;
}

export const bindingKind = (look?: Partial<BookLook> | null): BindingKind =>
  look && look.material && BINDINGS[look.material] ? look.material : 'cloth';

export function defaultBinding(): BindingKind {
  try {
    if (typeof localStorage === 'undefined') return 'cloth';
    const k = localStorage.getItem('sparrr.binding') as BindingKind | null;
    return k && BINDINGS[k] ? k : 'cloth';
  } catch {
    return 'cloth';
  }
}

export function setDefaultBinding(kind: BindingKind): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('sparrr.binding', kind);
    }
  } catch {
    /* not remembered */
  }
}

// ------------------------------------------------------------------ colour helpers
export function hexToRgb(hex: string): [number, number, number] {
  const h = String(hex || '#29292c').replace('#', '').trim();
  if (!/^[0-9a-f]{3}([0-9a-f]{3})?$/i.test(h)) {
    return [41, 41, 44];
  }
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex([r, g, b]: [number, number, number]): string {
  return '#' + [r, g, b].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
}

export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function hexToHsl(hex: string): [number, number, number] {
  const [r, g, b] = hexToRgb(hex).map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6;
  }
  return [h, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return rgbToHex([f(0) * 255, f(8) * 255, f(4) * 255]);
}

/** Turn an arbitrary colour into something that reads as bookcloth. */
export function clothify(hex: string): string {
  const [h, s, l] = hexToHsl(hex);
  return hslToHex(h, clamp(s * 0.85, 0.04, 0.62), clamp(l, 0.16, 0.74));
}

/** Choose the deterministic binding look for a book (matching Sparrr's chooseLook), applying any persisted per-book override. */
export function chooseLook(
  id: string,
  title: string,
  options?: {
    spineColor?: string | null;
    designed?: boolean;
    edge?: string;
    dominant?: string;
    material?: BindingKind;
    spineStyle?: SpineStyle;
    ignoreOverride?: boolean;
  },
): BookLook {
  const override = !options?.ignoreOverride && id ? getBookLookOverride(id) : null;
  const r = rng(hash01((id || '') + (title || '')));
  let cloth: string;
  const rawColor = (options?.spineColor ?? '').trim();
  if (override?.cloth) {
    cloth = override.cloth;
  } else if (/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.test(rawColor)) {
    cloth = rawColor.startsWith('#') ? rawColor : `#${rawColor}`;
  } else if (options?.designed && (options.edge || options.dominant)) {
    cloth = clothify((options.edge || options.dominant)!);
  } else {
    cloth = CLOTHS[Math.floor(hash01(title || id || 'book', 7) * CLOTHS.length)];
  }

  const dark = luminance(cloth) < 0.3;
  // stamped foils: gold, pale gold or ivory on dark cloth (the same family on every book), ink colours on light
  const foils = dark ? ['#d9ab5f', '#e2c48a', '#f0ece2'] : ['#1d1b19', '#7a1f2b', '#1f3b7a', '#1d1b19'];
  const accent = override?.foil ?? foils[Math.floor(r() * foils.length)];
  const ink = override?.foil ?? (dark ? '#efebe2' : '#1f1d1a');
  const motifs: MotifKind[] = ['rings', 'grid', 'waves', 'stack', 'orbit'];
  const motif = motifs[Math.floor(r() * motifs.length)];
  const material: BindingKind =
    override?.binding ?? options?.material ?? (hash01(id + title, 19) < 0.25 ? 'leather' : defaultBinding());

  return {
    cloth,
    ink,
    accent,
    spineStyle: override?.spine ?? options?.spineStyle ?? 'serif',
    type: 2,
    motif,
    coverMode: options?.designed ? 'image' : 'cloth',
    material,
  };
}

/** Resolve the full BookLook for a book, including any persisted per-book customization override. */
export function getBookLook(book: {
  id: string;
  title?: string;
  spineColor?: string | null;
}): BookLook {
  return chooseLook(book.id, book.title || '', {
    spineColor: book.spineColor,
  });
}

// ------------------------------------------------------------------ the picture
function sheet(w: number, h: number, res: number): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = Math.max(48, Math.round(w * res));
  c.height = Math.max(48, Math.round(h * res));
  const x = c.getContext('2d', { willReadFrequently: true });
  if (!x) return null;
  x.fillStyle = '#000';
  x.fillRect(0, 0, c.width, c.height);
  x.globalCompositeOperation = 'lighter';
  x.scale(c.width / w, c.height / h);
  x.lineJoin = 'round';
  return x;
}

const coat = (x: CanvasRenderingContext2D, c: string): void => {
  x.fillStyle = c;
  x.strokeStyle = c;
};

function solidFallbackTexture(cloth: string, aniso: number): THREE.DataTexture {
  const [cr, cg, cb] = hexToRgb(cloth);
  const out = new Uint8Array([cr, cg, cb, 0]);
  const t = new THREE.DataTexture(out, 1, 1, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = aniso;
  t.needsUpdate = true;
  return t;
}

function composeStampedBytes(
  x: CanvasRenderingContext2D,
  palette: { cloth: string; foil: string; label?: string | null },
): { out: Uint8Array; W: number; H: number } {
  const { width: W, height: H } = x.canvas;
  const from = x.getImageData(0, 0, W, H).data;
  const out = new Uint8Array(W * H * 4);
  const all = new Uint32Array(out.buffer);
  const [cr, cg, cb] = hexToRgb(palette.cloth);
  const [fr, fg, fb] = hexToRgb(palette.foil);
  const [lr, lg, lb] = hexToRgb(palette.label || '#000000');
  all.fill((cb << 16) | (cg << 8) | cr);
  for (let y = 0; y < H; y++) {
    let i = y * W * 4;
    let o = (H - 1 - y) * W * 4; // (rows from the bottom up)
    for (let k = 0; k < W; k++, i += 4, o += 4) {
      const r = from[i];
      const g = from[i + 1];
      const b = from[i + 2];
      if (!(r | g | b)) continue;
      const f = r / 255;
      const p = b / 255;
      const d = 1 - (0.2 * g) / 255;
      out[o] = (cr * d * (1 - p) + lr * p) * (1 - f) + fr * f;
      out[o + 1] = (cg * d * (1 - p) + lg * p) * (1 - f) + fg * f;
      out[o + 2] = (cb * d * (1 - p) + lb * p) * (1 - f) + fb * f;
      out[o + 3] = Math.max(r, 0.8 * g, 0.72 * b);
    }
  }
  return { out, W, H };
}

/** The coats as the binding's artwork: its colours, and in the alpha how far the grain is pressed out. */
function stamped(
  x: CanvasRenderingContext2D | null,
  palette: { cloth: string; foil: string; label?: string | null },
  aniso: number,
): THREE.DataTexture {
  if (!x) return solidFallbackTexture(palette.cloth, aniso);
  const { out, W, H } = composeStampedBytes(x, palette);
  const t = new THREE.DataTexture(out, W, H, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = aniso;
  t.needsUpdate = true;
  return t;
}

function stampedInto(
  target: THREE.DataTexture,
  x: CanvasRenderingContext2D | null,
  palette: { cloth: string; foil: string; label?: string | null },
): void {
  if (!x) return;
  const { out, W, H } = composeStampedBytes(x, palette);
  target.image = { data: out, width: W, height: H };
  target.needsUpdate = true;
}

// ------------------------------------------------------------------ the engraver's strokes
type Point = [number, number];
type Mapper = (u: number, v: number) => Point;

/** A line whose width changes along it: pts [[x, y] ...], width(t) at t 0 ... 1. */
function ribbon(x: CanvasRenderingContext2D, pts: Point[], widthFn: (t: number) => number): void {
  const n = pts.length - 1;
  const L: Point[] = [];
  const R: Point[] = [];
  for (let i = 0; i <= n; i++) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(n, i + 1)];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const w = widthFn(n > 0 ? i / n : 0) / 2;
    const nx = (-(b[1] - a[1]) / l) * w;
    const ny = ((b[0] - a[0]) / l) * w;
    L.push([pts[i][0] + nx, pts[i][1] + ny]);
    R.push([pts[i][0] - nx, pts[i][1] - ny]);
  }
  x.beginPath();
  L.concat(R.reverse()).forEach((p, i) => (i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1])));
  x.closePath();
  x.fill();
}

const circle = (x: CanvasRenderingContext2D, r: number, w: number): void => {
  x.lineWidth = w;
  x.beginPath();
  x.arc(0, 0, r, 0, TAU);
  x.stroke();
};

const dot = (x: CanvasRenderingContext2D, cx: number, cy: number, r: number): void => {
  x.beginPath();
  x.arc(cx, cy, r, 0, TAU);
  x.fill();
};

const beads = (x: CanvasRenderingContext2D, n: number, r: number, s: number, a0 = 0): void => {
  for (let i = 0; i < n; i++) {
    dot(x, r * Math.cos(a0 + (i / n) * TAU), r * Math.sin(a0 + (i / n) * TAU), s);
  }
};

/** A petal's outline from r0 to r1 at the angle a, w wide at its widest. */
function petal(x: CanvasRenderingContext2D, a: number, r0: number, r1: number, w: number): void {
  const L = r1 - r0;
  x.save();
  x.rotate(a);
  x.beginPath();
  x.moveTo(r0, 0);
  for (const s of [1, -1]) {
    const to = s > 0 ? r1 : r0;
    const y = (s * w) / 2;
    if (s > 0) {
      x.bezierCurveTo(r0 + L * 0.22, y * 0.5, r0 + L * 0.42, y, r0 + L * 0.62, y);
      x.bezierCurveTo(r0 + L * 0.82, y, r1 - L * 0.05, y * 0.36, to, 0);
    } else {
      x.bezierCurveTo(r1 - L * 0.05, y * 0.36, r0 + L * 0.82, y, r0 + L * 0.62, y);
      x.bezierCurveTo(r0 + L * 0.42, y, r0 + L * 0.22, y * 0.5, to, 0);
    }
  }
  x.closePath();
  x.restore();
}

// a pattern that runs: (u, v) along it and up it, both in its own height, laid out straight or round a circle
const straight =
  (len: number, h: number): Mapper =>
  (u, v) =>
    [u * len, -v * h];
const round =
  (r: number, h: number): Mapper =>
  (u, v) =>
    [(r + v * h) * Math.sin(u * TAU), -(r + v * h) * Math.cos(u * TAU)];

/** Greek key: n times along `at` (u 0 ... 1). */
function meander(x: CanvasRenderingContext2D, at: Mapper, n: number, w: number): void {
  const step = (pts: Point[]) => {
    x.beginPath();
    pts.forEach(([a, b], i) => {
      const from = pts[i - 1] || [a, b];
      for (let k = i ? 1 : 0; k <= (i ? 8 : 0); k++) {
        const t = i ? k / 8 : 0;
        const p = at(from[0] + (a - from[0]) * t, from[1] + (b - from[1]) * t);
        if (i || k) x.lineTo(p[0], p[1]);
        else x.moveTo(p[0], p[1]);
      }
    });
    x.stroke();
  };
  x.save();
  x.lineJoin = 'miter';
  x.lineCap = 'square';
  x.lineWidth = w;
  for (let i = 0; i < n; i++) {
    step(
      (
        [
          [4, 0],
          [0, 0],
          [0, 3],
          [3, 3],
          [3, 1],
          [1, 1],
          [1, 2],
          [2, 2],
        ] as Point[]
      ).map(([a, b]) => [(i + a / 4) / n, b / 3]),
    );
  }
  x.restore();
}

/** The running wave: n crests, each curling over. */
function waves(x: CanvasRenderingContext2D, at: Mapper, n: number, w: number): void {
  for (let i = 0; i < n; i++) {
    const pts: Point[] = [];
    for (let k = 0; k <= 14; k++) {
      const t = k / 14;
      pts.push([-0.52 + 0.6 * t + 0.02 * Math.sin(t * Math.PI), 0.04 + 0.5 * Math.pow(t, 2.1)]);
    }
    for (let k = 1; k <= 40; k++) {
      const t = k / 40;
      const a = Math.PI * (1 - t * 2.9);
      const r = 0.42 * (1 - 0.82 * Math.pow(t, 0.8));
      pts.push([0.08 + 0.42 * 0.86 + r * Math.cos(a) * 0.86, 0.54 + r * Math.sin(a)]);
    }
    ribbon(
      x,
      pts.map(([u, v]) => at((i + 0.5 + u) / n, v)),
      (t) => w * (0.45 + 1.15 * Math.sin(Math.PI * Math.min(1, t * 0.8 + 0.12))),
    );
  }
  x.lineWidth = w * 0.6;
  x.beginPath();
  for (let k = 0; k <= 200; k++) {
    const p = at(k / 200, 0);
    if (k === 0) x.moveTo(p[0], p[1]);
    else x.lineTo(p[0], p[1]);
  }
  x.stroke();
}

/** Leaves in a row, a bead between each and the next. */
function leaves(x: CanvasRenderingContext2D, at: Mapper, n: number, w: number): void {
  for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n;
    const half = 0.36 / n;
    x.lineWidth = w * 0.7;
    x.beginPath();
    for (let k = 0; k <= 24; k++) {
      const t = k / 24;
      const side = Math.sin(t * TAU);
      const p = at(u + half * side * (0.75 + 0.25 * Math.cos(t * TAU)), 0.5 - 0.46 * Math.cos(t * TAU));
      if (k === 0) x.moveTo(p[0], p[1]);
      else x.lineTo(p[0], p[1]);
    }
    x.closePath();
    x.stroke();
    const a = at(u, 0.16);
    const b = at(u, 0.78);
    ribbon(x, [a, b], (t) => w * (1.5 - 1.3 * t));
    const c = at(i / n, 0.3);
    dot(x, c[0], c[1], w * 1.05);
  }
}

/** Lozenges and beads. */
function lozenges(x: CanvasRenderingContext2D, at: Mapper, n: number, w: number): void {
  for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n;
    const h = 0.33 / n;
    x.beginPath();
    const corners: Point[] = [
      [-h, 0.5],
      [0, 0.92],
      [h, 0.5],
      [0, 0.08],
    ];
    corners.forEach(([a, b], idx) => {
      const p = at(u + a, b);
      if (idx === 0) x.moveTo(p[0], p[1]);
      else x.lineTo(p[0], p[1]);
    });
    x.closePath();
    x.lineWidth = w * 0.7;
    x.stroke();
    const m = at(u, 0.5);
    dot(x, m[0], m[1], w * 1.1);
    const c = at(i / n, 0.5);
    dot(x, c[0], c[1], w * 0.95);
  }
}

/** Bead and reel. */
function reels(x: CanvasRenderingContext2D, at: Mapper, n: number, w: number): void {
  for (let i = 0; i < n; i++) {
    const h = 0.27 / n;
    x.beginPath();
    for (let k = 0; k < 28; k++) {
      const p = at((i + 0.4) / n + h * Math.cos((k / 28) * TAU), 0.5 + 0.34 * Math.sin((k / 28) * TAU));
      if (k === 0) x.moveTo(p[0], p[1]);
      else x.lineTo(p[0], p[1]);
    }
    x.closePath();
    x.lineWidth = w * 0.8;
    x.stroke();
    for (const d of [0.82, 0.98]) {
      ribbon(x, [at((i + d) / n, 0.2), at((i + d) / n, 0.8)], () => w * 0.85);
    }
  }
}

// ------------------------------------------------------------------ the ornaments
const swirl = (
  cx: number,
  cy: number,
  r: number,
  from: number,
  turns: number,
  dir: number,
  end = 0.12,
  n = 46,
): Point[] => {
  const pts: Point[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = from + dir * t * turns * TAU;
    const k = r * (1 - (1 - end) * Math.pow(t, 0.75));
    pts.push([cx + k * Math.cos(a), cy + k * Math.sin(a)]);
  }
  return pts;
};

function rosette(x: CanvasRenderingContext2D, r: number, fine: boolean): void {
  if (!fine) {
    for (let i = 0; i < 8; i++) {
      petal(x, (i / 8) * TAU + TAU / 16, r * 0.24, r, r * 0.5);
      x.fill();
    }
    dot(x, 0, 0, r * 0.15);
    return;
  }
  const w = r * 0.014;
  circle(x, r, w * 1.6);
  circle(x, r * 0.955, w * 0.7);
  beads(x, 72, r * 0.905, r * 0.0135);
  circle(x, r * 0.855, w * 0.7);
  const n = 16;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    petal(x, a, r * 0.27, r * 0.82, r * 0.205);
    x.lineWidth = w * 1.1;
    x.stroke();
    petal(x, a, r * 0.4, r * 0.7, r * 0.066);
    x.fill();
    petal(x, a + TAU / n / 2, r * 0.6, r * 0.835, r * 0.075);
    x.fill();
  }
  circle(x, r * 0.255, w * 1.5);
  circle(x, r * 0.2, w * 0.7);
  for (let i = 0; i < 8; i++) {
    petal(x, (i / 8) * TAU + TAU / 16, r * 0.045, r * 0.18, r * 0.07);
    x.fill();
  }
  dot(x, 0, 0, r * 0.03);
}

function key(x: CanvasRenderingContext2D, r: number, fine: boolean): void {
  if (!fine) {
    const s = r * 0.9;
    x.save();
    x.lineJoin = 'miter';
    x.lineWidth = r * 0.17;
    const pts: Point[] = [
      [0, -0.8],
      [1.08, -0.8],
      [1.08, 0.8],
      [0.3, 0.8],
      [0.3, -0.22],
      [0.72, -0.22],
      [0.72, 0.3],
    ];
    for (const m of [-1, 1]) {
      x.beginPath();
      pts.forEach(([a, b], idx) => {
        if (idx === 0) x.moveTo(m * a * s, b * s);
        else x.lineTo(m * a * s, b * s);
      });
      x.stroke();
    }
    x.restore();
    return;
  }
  const w = r * 0.014;
  circle(x, r, w * 1.6);
  meander(x, round(r * 0.745, r * 0.185), 20, r * 0.026);
  circle(x, r * 0.965, w * 0.7);
  circle(x, r * 0.69, w * 0.7);
  circle(x, r * 0.655, w * 1.4);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU + TAU / 24;
    petal(x, a, r * 0.17, r * 0.6, r * 0.2);
    x.lineWidth = w * 1.1;
    x.stroke();
    petal(x, a, r * 0.28, r * 0.5, r * 0.05);
    x.fill();
    dot(x, r * 0.575 * Math.cos(a + TAU / 24), r * 0.575 * Math.sin(a + TAU / 24), r * 0.016);
  }
  circle(x, r * 0.15, w * 1.4);
  dot(x, 0, 0, r * 0.07);
}

function wave(x: CanvasRenderingContext2D, r: number, fine: boolean): void {
  if (!fine) {
    const half = swirl(r * 0.5, -r * 0.02, r * 0.46, Math.PI * 0.86, 1.45, 1, 0.14, 40).reverse();
    const all: Point[] = [...half, [0, 0], ...half.map(([a, b]): Point => [-a, -b]).reverse()];
    ribbon(x, all, (t) => r * (0.09 + 0.17 * Math.pow(Math.sin(Math.PI * t), 1.5)));
    for (const m of [-1, 1]) dot(x, m * r * 0.5, -m * r * 0.02, r * 0.1);
    return;
  }
  const w = r * 0.014;
  circle(x, r, w * 1.6);
  circle(x, r * 0.965, w * 0.7);
  waves(x, round(r * 0.725, r * 0.225), 16, r * 0.026);
  circle(x, r * 0.69, w * 0.7);
  circle(x, r * 0.655, w * 1.4);
  x.save();
  x.scale(-1, 1);
  waves(x, round(r * 0.355, r * 0.21), 9, r * 0.024);
  x.restore();
  circle(x, r * 0.325, w * 0.7);
  for (let i = 0; i < 10; i++) {
    petal(x, (i / 10) * TAU, r * 0.075, r * 0.29, r * 0.1);
    x.fill();
  }
  dot(x, 0, 0, r * 0.045);
}

function palmette(x: CanvasRenderingContext2D, r: number, fine: boolean): void {
  const half = (scale: number, n: number, w: number, spread: number) => {
    for (let i = -n; i <= n; i++) {
      const k = Math.abs(i) / n;
      const L = scale * (1 - 0.46 * Math.pow(k, 1.7));
      const pts: Point[] = [];
      for (let j = 0; j <= 22; j++) {
        const t = j / 22;
        const a = (i / n) * spread * (0.5 + 0.62 * t);
        const d = L * (0.16 + 0.84 * t);
        pts.push([d * Math.sin(a), -d * Math.cos(a)]);
      }
      ribbon(
        x,
        pts,
        (t) =>
          w *
          scale *
          (0.28 + 0.72 * Math.pow(t, 0.9)) *
          Math.sqrt(Math.max(0, 1 - Math.pow(Math.max(0, (t - 0.86) / 0.14), 2))),
      );
    }
  };
  if (!fine) {
    x.save();
    x.translate(0, r * 0.62);
    half(r * 1.55, 3, 0.2, 1.2);
    for (const s of [-1, 1]) {
      ribbon(
        x,
        swirl(s * r * 0.4, r * 0.12, r * 0.3, s > 0 ? Math.PI : 0, 1.1, s, 0.2, 30),
        (t) => r * (0.15 - 0.07 * t),
      );
    }
    x.restore();
    return;
  }
  x.save();
  x.translate(0, r * 0.24);
  half(r * 1.02, 5, 0.088, 1.36);
  for (const s of [-1, 1]) {
    ribbon(
      x,
      swirl(s * r * 0.2, r * 0.07, r * 0.17, s > 0 ? Math.PI * 1.02 : -Math.PI * 0.02, 1.6, s, 0.1),
      (t) => r * (0.04 - 0.02 * t),
    );
    const pts: Point[] = [];
    for (let i = 0; i <= 60; i++) {
      const t = i / 60;
      const a = Math.PI * (0.93 - 0.93 * t);
      const k = r * (0.99 + 0.2 * Math.pow(t, 3)) * (1 - 0.3 * Math.pow(1 - t, 2));
      pts.push([s * k * Math.sin(a) * 0.93, -k * Math.cos(a)]);
    }
    ribbon(x, pts, (t) => r * (0.03 - 0.014 * t));
    ribbon(
      x,
      swirl(s * r * 0.31, r * 0.555, r * 0.14, s > 0 ? -Math.PI * 0.2 : -Math.PI * 0.8, 1.35, s, 0.12),
      (t) => r * (0.03 - 0.012 * t),
    );
    dot(x, s * r * 0.31, r * 0.55, r * 0.022);
  }
  dot(x, 0, r * 0.02, r * 0.05);
  x.save();
  x.translate(0, r * 0.2);
  x.scale(1, -1);
  half(r * 0.4, 3, 0.13, 1.0);
  x.restore();
  x.restore();
}

function sun(x: CanvasRenderingContext2D, r: number, fine: boolean): void {
  const ray = (a: number, r0: number, r1: number, w: number) => {
    x.save();
    x.rotate(a);
    x.beginPath();
    x.moveTo(r0, -w / 2);
    x.lineTo(r1, 0);
    x.lineTo(r0, w / 2);
    x.closePath();
    x.restore();
  };
  if (!fine) {
    for (let i = 0; i < 12; i++) {
      ray((i / 12) * TAU, r * 0.46, i % 2 ? r * 0.8 : r, r * 0.17);
      x.fill();
    }
    dot(x, 0, 0, r * 0.33);
    return;
  }
  const w = r * 0.014;
  const n = 24;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    if (i % 2 === 0) {
      ray(a, r * 0.375, r, r * 0.09);
      x.lineWidth = w;
      x.stroke();
      ray(a, r * 0.42, r * 0.86, r * 0.036);
      x.fill();
    } else {
      const pts: Point[] = [];
      for (let j = 0; j <= 40; j++) {
        const t = j / 40;
        const d = r * (0.375 + 0.5 * t);
        const b = a + ((0.05 * Math.sin(t * TAU * 1.35)) / (0.6 + t)) * Math.min(1, t * 3);
        pts.push([d * Math.cos(b), d * Math.sin(b)]);
      }
      ribbon(x, pts, (t) => r * 0.062 * Math.pow(1 - t, 0.8) + 0.001);
    }
  }
  circle(x, r * 0.35, w * 1.7);
  circle(x, r * 0.31, w * 0.7);
  beads(x, 30, r * 0.268, r * 0.0125);
  circle(x, r * 0.226, w * 0.7);
  for (let i = 0; i < 8; i++) {
    petal(x, (i / 8) * TAU, r * 0.05, r * 0.2, r * 0.082);
    x.fill();
  }
  dot(x, 0, 0, r * 0.034);
}

interface DieSpec {
  draw: (x: CanvasRenderingContext2D, r: number, fine: boolean) => void;
  run: (x: CanvasRenderingContext2D, at: Mapper, n: number, w: number) => void;
  unit: number;
  lines: number[];
}

const DIES: Record<MotifKind, DieSpec> = {
  rings: { draw: rosette, run: reels, unit: 1.5, lines: [0.085, -0.075, 0.03] },
  grid: { draw: key, run: meander, unit: 4 / 3, lines: [0.03, -0.07, 0.085, -0.07, 0.03] },
  waves: { draw: wave, run: waves, unit: 1.28, lines: [0.04, -0.09, 0.04] },
  stack: { draw: palmette, run: leaves, unit: 0.86, lines: [0.11] },
  orbit: { draw: sun, run: lozenges, unit: 1.15, lines: [0.03, -0.06, 0.03, -0.06, 0.03] },
};
const dieOf = (look: BookLook): DieSpec => DIES[look.motif] || DIES.rings;

// ------------------------------------------------------------------ lettering
const GREEK = /[\u0370-\u03ff\u1f00-\u1fff]/;

/** In capitals (Greek without its breathings and accents, as capitals are set). */
export function capitals(text: string): string {
  return Array.from(String(text))
    .map((ch) => (GREEK.test(ch) ? ch.normalize('NFD').replace(/\u0345/g, 'ι').replace(/[\u0300-\u036f]/g, '') : ch))
    .join('')
    .toUpperCase();
}

/** A title and what follows it: "Flatland: A Romance of Many Dimensions" -> [Flatland, A Romance of Many Dimensions]. */
export function titleParts(title?: string): [string, string] {
  const t = String(title || '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim() || 'Untitled';
  const m = t.match(/^(.{3,}?)(?:\s*[:;]\s+|\s+[–—-]\s+|\s+(?=[([]))(.{2,})$/);
  return m ? [m[1].trim(), m[2].replace(/^[([]\s*(.*?)\s*[)\]]$/, '$1').trim()] : [t, ''];
}

/** An author, from the whole name to the shortest a spine may have room for: the family name. */
function names(author?: string): string[] {
  const all = String(author || '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  if (!all) return [];
  const people = all.split(/\s*(?:;|&| and | und )\s*/).filter(Boolean);
  const family = people.map((p) =>
    p.includes(',') ? p.split(',')[0] : p.replace(/\s+(jr|sr|i{1,3})\.?$/i, '').split(' ').pop() || p,
  );
  const out = [people.join(' · ')];
  for (const s of [family.length < 3 ? family.join(' · ') : family[0] + ' et al.', family[0]]) {
    if (s.length < out[out.length - 1].length) out.push(s);
  }
  return out;
}

type FaceKey = 'caps' | 'roman' | 'italic' | 'small';

const FACE: Record<FaceKey, { font: (s: number) => string; track: number; up: number }> = {
  caps: { font: (s) => `400 ${s}px ${FONTS.serif}`, track: 0.105, up: 0.345 },
  roman: { font: (s) => `400 ${s}px ${FONTS.serif}`, track: 0.006, up: 0.26 },
  italic: { font: (s) => `italic 400 ${s}px ${FONTS.serif}`, track: 0.006, up: 0.26 },
  small: { font: (s) => `400 ${s}px ${FONTS.caps}`, track: 0.085, up: 0.235 },
};

const BIG = 100;

function width(x: CanvasRenderingContext2D, text: string, face: FaceKey, size: number): number {
  x.font = FACE[face].font(BIG);
  // Arabic and Hebrew letters join and run right to left: no tracking between them, and the
  // whole run is measured (and below, written) at once, so the browser shapes it as it should look
  const track = RTL.test(text) ? 0 : FACE[face].track * (Array.from(text).length - 1);
  return (x.measureText(text).width / BIG + track) * size;
}

/** Write at (px, py): the middle of the letters' height at py; align 0 left ... 0.5 middle ... 1 right. */
function write(
  x: CanvasRenderingContext2D,
  text: string,
  face: FaceKey,
  size: number,
  px: number,
  py: number,
  align = 0,
): number {
  const F = FACE[face];
  const all = width(x, text, face, size);
  const isRtl = RTL.test(text);
  x.save();
  if (isRtl) x.direction = 'rtl';
  x.translate(px - all * align, py + F.up * size);
  x.scale(size / BIG, size / BIG);
  x.font = F.font(BIG);
  x.textBaseline = 'alphabetic';
  if (isRtl) {
    x.textAlign = 'right';
    x.fillText(text, (all * BIG) / size, 0);
  } else if (F.track < 0.03) {
    x.textAlign = 'left';
    x.fillText(text, 0, 0);
  } else {
    x.textAlign = 'left';
    let at = 0;
    const cs = Array.from(text);
    cs.forEach((c, i) => {
      x.fillText(c, at, 0);
      const pair = i < cs.length - 1 ? x.measureText(c + cs[i + 1]).width - x.measureText(cs[i + 1]).width : 0;
      at += pair + F.track * BIG;
    });
  }
  x.restore();
  return all;
}

function cut(x: CanvasRenderingContext2D, text: string, face: FaceKey, size: number, room: number): string {
  if (width(x, text, face, size) <= room) return text;
  let t = Array.from(text);
  while (t.length > 1 && width(x, t.join('') + '…', face, size) > room) t = t.slice(0, -1);
  return t.join('').replace(/[\s,.:;·–—-]+$/, '') + '…';
}

/** Break a text into n lines as even as they can be. */
function evenly(x: CanvasRenderingContext2D, text: string, face: FaceKey, n: number): string[] {
  const words = text.split(' ');
  if (n <= 1 || words.length < 2) return [text];
  const w = (a: number, b: number) => width(x, words.slice(a, b).join(' '), face, 1);
  let best: { worst: number; lines: string[] } | null = null;
  const go = (from: number, left: number, lines: string[], worst: number) => {
    if (best && worst >= best.worst) return;
    if (left === 1) {
      const m = Math.max(worst, w(from, words.length));
      if (!best || m < best.worst) best = { worst: m, lines: [...lines, words.slice(from).join(' ')] };
      return;
    }
    for (let i = from + 1; i <= words.length - left + 1; i++) {
      go(i, left - 1, [...lines, words.slice(from, i).join(' ')], Math.max(worst, w(from, i)));
    }
  };
  go(0, Math.min(n, words.length), [], 0);
  return best ? (best as { worst: number; lines: string[] }).lines : [text];
}

// ------------------------------------------------------------------ the spine
const LEATHERS = ['#4a1417', '#14211c', '#181a2b', '#1a1512', '#3a2314'];

/** A label's leather: dark, and not the binding's own colour. */
function labelOf(look: BookLook, seed: string): string {
  const [r, g, b] = hexToRgb(look.cloth);
  const far = (h: string) => {
    const [x, y, z] = hexToRgb(h);
    return Math.hypot(x - r * 0.4, y - g * 0.4, z - b * 0.4);
  };
  const best = [...LEATHERS].sort((p, q) => far(q) - far(p));
  return best[Math.floor(hash01(seed, 5) * 2)];
}

const GOLD = '#d9ab5f';
export const foilOf = (look: BookLook): string => (luminance(look.cloth) < 0.3 ? look.accent : look.ink);

export const SPINES: Array<{ key: SpineStyle; label: string }> = [
  { key: 'serif', label: 'Lettering' },
  { key: 'mono', label: 'Label' },
  { key: 'sans', label: 'Compartments' },
];

export const SPINE_STYLES: ReadonlyArray<{ key: SpineStyle; label: string }> = SPINES;

interface SpineRow {
  text: string;
  face: FaceKey;
  size: number;
  y: number;
  dx?: number;
}

function renderSpineSheet(
  meta: BookMeta,
  look: BookLook,
  arc: number,
  H: number,
  face: number,
  res: number,
): { ctx: CanvasRenderingContext2D | null; label: string | null } {
  const style: SpineStyle = look.spineStyle === 'mono' || look.spineStyle === 'sans' ? look.spineStyle : 'serif';
  const label = style === 'mono' ? labelOf(look, meta.title || '') : null;
  const x = sheet(arc, H, Math.min(res, 1536 / H));
  if (!x) return { ctx: null, label };

  const k = H / 23; // everything in proportion to a book 23 cm high
  const die = dieOf(look);
  const flat = Math.min(face, arc);
  const mid = arc / 2;

  const lines = (y: number, dir: number, set = die.lines): number => {
    for (const w of dir > 0 ? set : [...set].reverse()) {
      if (w > 0) x.fillRect(0, dir > 0 ? y : y - w * k, arc, w * k);
      y += dir * Math.abs(w) * k;
    }
    return y;
  };
  const device = (y: number, r: number) => {
    x.save();
    x.translate(mid, y);
    die.draw(x, r, false);
    x.restore();
  };

  coat(x, FOIL);
  const small = Math.min(0.5 * k, flat * 0.27);
  let from = lines(0.62 * k, 1) + 0.62 * k;
  let to = lines(H - 0.62 * k, -1);
  device(to - 0.5 * k - small, small);
  to -= 0.5 * k + 2 * small + 0.62 * k;

  if (style === 'sans') {
    const pair = [0.035, -0.08, 0.035];
    const box = 2 * small + 1.05 * k;
    device(from - 0.62 * k + box / 2, small);
    from = lines(from - 0.62 * k + box, 1, pair) + 0.55 * k;
    to = lines(to + 0.1 * k, -1, pair) - 0.55 * k;
  }

  // turned to run down the spine: x along it, y across
  x.save();
  x.translate(mid, 0);
  x.rotate(Math.PI / 2);
  const [main, rest] = titleParts(meta.title);
  const who = names(meta.author);
  const tall = Math.min(0.98 * k, (flat * 0.6) / 0.69);
  const text = Math.min(1.02 * k, (flat * 0.78) / 0.95);
  const aSize = Math.min(0.72 * k, (flat * 0.42) / 0.47);

  const setTitle = (room: number): { rows: SpineRow[]; long: number } => {
    const caps = capitals(main);
    const full = rest ? `${main}: ${rest}` : main;
    const out = (rows: SpineRow[]) => ({
      rows,
      long: Math.max(...rows.map((r) => width(x, r.text, r.face, r.size))),
    });
    if (rest) {
      const w = width(x, caps, 'caps', tall);
      const wr = width(x, rest, 'italic', tall * 0.8);
      const next = w + tall * 0.7;
      if (next + wr <= room) {
        return {
          rows: [
            { text: caps, face: 'caps', size: tall, y: 0, dx: 0 },
            { text: rest, face: 'italic', size: tall * 0.8, y: 0, dx: next },
          ],
          long: next + wr,
        };
      }
      const s = tall * 0.86;
      if (flat > s * 2.5 && w * 0.86 <= room && width(x, rest, 'italic', s * 0.8) <= room) {
        return out([
          { text: caps, face: 'caps', size: s, y: -s * 0.57 },
          { text: rest, face: 'italic', size: s * 0.8, y: s * 0.52 },
        ]);
      }
      for (const kk of [1, 0.86, 0.74]) {
        if (width(x, full, 'roman', text * kk) <= room) return out([{ text: full, face: 'roman', size: text * kk, y: 0 }]);
      }
    }
    for (const s of [1, 0.88]) {
      if (width(x, caps, 'caps', tall * s) <= room) return out([{ text: caps, face: 'caps', size: tall * s, y: 0 }]);
    }
    for (const s of [1, 0.86, 0.74]) {
      if (width(x, main, 'roman', text * s) <= room) return out([{ text: main, face: 'roman', size: text * s, y: 0 }]);
    }
    const size = text * 0.76;
    if (flat > size * 2.3) {
      const two = evenly(x, main, 'roman', 2);
      if (two.every((t) => width(x, t, 'roman', size) <= room)) {
        return out(two.map((t, i) => ({ text: t, face: 'roman', size, y: (i - (two.length - 1) / 2) * size * 1.08 })));
      }
    }
    for (const s of [0.66, 0.58]) {
      if (width(x, main, 'roman', text * s) <= room) return out([{ text: main, face: 'roman', size: text * s, y: 0 }]);
    }
    return out([{ text: cut(x, main, 'roman', text * 0.58, room), face: 'roman', size: text * 0.58, y: 0 }]);
  };

  const put = (T: { rows: SpineRow[]; long: number }, at: number) => {
    for (const r of T.rows) {
      write(x, r.text, r.face, r.size, r.dx === undefined ? at + T.long / 2 : at + r.dx, r.y, r.dx === undefined ? 0.5 : 0);
    }
  };

  const run = to - from;
  const gap = who.length ? 0.95 * k : 0;
  let author = '';
  let aw = 0;
  let T: { rows: SpineRow[]; long: number } = { rows: [], long: 0 };
  for (const name of who.length ? who : ['']) {
    author = name;
    aw = name ? width(x, name, 'small', aSize) : 0;
    T = setTitle(Math.max(run * 0.3, run - aw - gap - (label ? 1.1 * k : 0)));
    if (aw < run * 0.5 && T.rows[0]?.face === 'caps' && T.rows[0].size > tall * 0.84) break;
  }
  if (aw > run * 0.45) {
    author = cut(x, author, 'small', aSize, run * 0.45);
    aw = width(x, author, 'small', aSize);
    T = setTitle(run - aw - gap - (label ? 1.1 * k : 0));
  }

  if (label) {
    const pad = 0.55 * k;
    const long = Math.min(run, aw + gap + T.long + 2 * pad);
    x.restore();
    coat(x, LABEL);
    x.fillRect(0, from, arc, long);
    coat(x, FOIL);
    lines(from + 0.1 * k, 1, [0.05]);
    lines(from + long - 0.1 * k, -1, [0.05]);
    if (author) x.fillRect(0, from + pad + T.long + gap / 2 - 0.0175 * k, arc, 0.035 * k);
    x.save();
    x.translate(mid, 0);
    x.rotate(Math.PI / 2);
    put(T, from + pad);
    if (author) write(x, author, 'small', aSize, from + pad + T.long + gap, 0);
  } else {
    if (author) write(x, author, 'small', aSize, from, 0);
    const a = from + aw + gap;
    put(T, a + (to - a - T.long) / 2);
  }
  x.restore();
  return { ctx: x, label };
}

/**
 * A spine's artwork. arc: the width it covers, round the curve; face: the width seen from the front, which the lettering
 * is sized for; H: its height (all cm).
 */
export function spineArt(
  meta: BookMeta,
  look: BookLook,
  arc: number,
  H: number,
  face: number,
  aniso = 8,
  res = 66,
): THREE.DataTexture {
  const { ctx, label } = renderSpineSheet(meta, look, arc, H, face, res);
  return stamped(ctx, { cloth: look.cloth, foil: label ? GOLD : foilOf(look), label }, aniso);
}

/** Repaints an existing spine DataTexture in place (used after editorial fonts finish loading). */
export function repaintSpineArt(
  target: THREE.DataTexture,
  meta: BookMeta,
  look: BookLook,
  arc: number,
  H: number,
  face: number,
  res = 66,
): void {
  const { ctx, label } = renderSpineSheet(meta, look, arc, H, face, res);
  stampedInto(target, ctx, { cloth: look.cloth, foil: label ? GOLD : foilOf(look), label });
}

// ------------------------------------------------------------------ the cover
function renderCoverSheet(
  meta: BookMeta,
  look: BookLook,
  W: number,
  H: number,
  res: number,
): CanvasRenderingContext2D | null {
  const x = sheet(W, H, Math.min(res, 1024 / W));
  if (!x) return null;

  const k = Math.min(W / 15.5, H / 22);
  const die = dieOf(look);
  const mid = W / 2;

  // the border: pressed blind between two lines, a rosette in each corner, and a gold line inside it
  const at = 0.72 * k;
  const band = 0.62 * k;
  coat(x, BLIND);
  const frame = (d: number, w: number) => {
    x.lineWidth = w;
    x.save();
    x.lineJoin = 'miter';
    x.strokeRect(d, d, W - 2 * d, H - 2 * d);
    x.restore();
  };
  frame(at, 0.07 * k);
  frame(at + band, 0.045 * k);
  const inset = 0.13 * k;
  const h = band - 2 * inset;
  const sides: Array<[number, number, number, number]> = [
    [at + band, at + band - inset, 0, W - 2 * (at + band)],
    [W - at - band + inset, at + band, Math.PI / 2, H - 2 * (at + band)],
    [W - at - band, H - at - band + inset, Math.PI, W - 2 * (at + band)],
    [at + band - inset, H - at - band, -Math.PI / 2, H - 2 * (at + band)],
  ];
  for (const [ox, oy, turn, len] of sides) {
    x.save();
    x.translate(ox, oy);
    x.rotate(turn);
    const pad = 0.16 * k;
    x.translate(pad, 0);
    const count = Math.max(1, Math.round((len - 2 * pad) / (h * die.unit)));
    die.run(x, straight(len - 2 * pad, h), count, 0.045 * k);
    x.restore();
  }
  for (const cx of [at + band / 2, W - at - band / 2]) {
    for (const cy of [at + band / 2, H - at - band / 2]) {
      x.save();
      x.translate(cx, cy);
      rosette(x, band * 0.36, false);
      x.restore();
    }
  }
  coat(x, FOIL);
  const inner = at + band + 0.26 * k;
  frame(inner, 0.035 * k);

  // the title, in capitals broken as evenly as they go
  const [main, rest] = titleParts(meta.title);
  const room = W - 2 * (inner + 0.95 * k);
  const caps = capitals(main);
  let set: { face: FaceKey; size: number; lines: string[] } | null = null;
  const specs: Array<[FaceKey, number[], number]> = [
    ['caps', [1.42, 1.24, 1.06, 0.92], 3],
    ['caps', [0.8], 4],
    ['roman', [1.0, 0.86, 0.74], 5],
  ];
  for (const [face, sizes, most] of specs) {
    for (const s of sizes) {
      for (let n = 1; n <= most && !set; n++) {
        const lines = evenly(x, face === 'caps' ? caps : main, face, n);
        if (lines.length === n && lines.every((l) => width(x, l, face, s * k) <= room)) {
          set = { face, size: s * k, lines };
        }
      }
      if (set) break;
    }
    if (set) break;
  }
  if (!set) {
    set = {
      face: 'roman',
      size: 0.74 * k,
      lines: evenly(x, main, 'roman', 5).map((l) => cut(x, l, 'roman', 0.74 * k, room)),
    };
  }
  const lead = set.size * (set.face === 'caps' ? 1.24 : 1.16);
  const foot = H - inner - 1.25 * k;
  let y = inner + 1.55 * k + set.size * 0.35;
  for (const l of set.lines) {
    write(x, l, set.face, set.size, mid, y, 0.5);
    y += lead;
  }
  y -= lead - set.size * 0.36;
  if (rest) {
    const s = 0.66 * k;
    const n = Math.min(3, Math.max(1, Math.ceil(width(x, rest, 'italic', s) / room)));
    y += 0.72 * k;
    for (const l of evenly(x, rest, 'italic', n)) {
      write(x, cut(x, l, 'italic', s, room), 'italic', s, mid, y, 0.5);
      y += s * 1.2;
    }
    y -= s * 0.75;
  }

  // the author at the foot
  const who = names(meta.author)[0];
  let end = foot + 0.55 * k;
  if (who) {
    const s = 0.74 * k;
    const n = Math.min(2, Math.max(1, Math.ceil(width(x, who, 'small', s) / room)));
    const lines = evenly(x, who, 'small', n);
    lines.forEach((l, i) =>
      write(x, cut(x, l, 'small', s, room), 'small', s, mid, foot - (lines.length - 1 - i) * s * 1.1, 0.5),
    );
    end = foot - (lines.length - 1) * s * 1.1 - 0.45 * k;
  }

  // the ornament in the middle of what is left between them
  const space = end - y;
  const r = clamp(space * 0.4, 0, Math.min(3.7 * k, room * 0.4));
  if (r > 0.9 * k) {
    x.translate(mid, y + space * 0.49);
    die.draw(x, r, true);
  } else if (r > 0.3 * k) {
    x.translate(mid, y + space * 0.5);
    die.draw(x, Math.min(r, 0.7 * k), false);
  }
  return x;
}

/** A typeset cover W x H cm: title, ornament and author in a border. */
export function coverArt(
  meta: BookMeta,
  look: BookLook,
  W: number,
  H: number,
  aniso = 8,
  res = 72,
): THREE.DataTexture {
  const ctx = renderCoverSheet(meta, look, W, H, res);
  return stamped(ctx, { cloth: look.cloth, foil: foilOf(look) }, aniso);
}

/** Repaints an existing cover DataTexture in place (used after editorial fonts finish loading). */
export function repaintCoverArt(
  target: THREE.DataTexture,
  meta: BookMeta,
  look: BookLook,
  W: number,
  H: number,
  res = 72,
): void {
  const ctx = renderCoverSheet(meta, look, W, H, res);
  stampedInto(target, ctx, { cloth: look.cloth, foil: foilOf(look) });
}

// ------------------------------------------------------------------ headband silk (textures.js)
const bands = new Map<string, THREE.DataTexture>();

/**
 * A shut book's headband: silk in two colours wound over a core.
 * u: one turn of each colour, leaning; v: round the core. Cached by colour pair.
 */
export function bandPicture(light: string, deep: string): THREE.DataTexture {
  const key = light + deep;
  const cached = bands.get(key);
  if (cached) return cached;
  const [W, H] = [64, 32];
  const two = [light, deep].map(hexToRgb);
  const px = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const turn = 2 * ((x + 0.5) / W) + (y + 0.5) / H + 0.12 * Math.sin((y / H) * 2 * Math.PI);
      const across = (turn % 1) * 2 - 1;
      const k = Math.sqrt(1 - 0.75 * across ** 4) * (0.94 + 0.06 * Math.cos(across * 14));
      const c = two[Math.floor(turn) % 2];
      for (let i = 0; i < 3; i++) px[(y * W + x) * 4 + i] = c[i] * k;
      px[(y * W + x) * 4 + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(px, W, H, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  bands.set(key, t);
  return t;
}
