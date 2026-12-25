export type PaperPresetId = 'wove' | 'bright' | 'antique' | 'laid' | 'bible' | 'coated';

export interface PaperPreset {
  id: PaperPresetId;
  label: string;
  description: string;
  tint: string;
  grain: number;
  laidLines: number;
  defaultShineThrough: number;
  roughness: number;
  warmShift: number;
}

export const PAPER_PRESET_ORDER: readonly PaperPresetId[] = [
  'wove',
  'bright',
  'antique',
  'laid',
  'bible',
  'coated',
] as const;

export const PAPER_PRESETS: Record<PaperPresetId, PaperPreset> = {
  wove: {
    id: 'wove',
    label: 'Book Wove',
    description: 'Soft cream trade-book stock with gentle tooth',
    tint: '#f5efe2',
    grain: 0.34,
    laidLines: 0.0,
    defaultShineThrough: 0.14,
    roughness: 0.84,
    warmShift: 0.12,
  },
  bright: {
    id: 'bright',
    label: 'Bright Offset',
    description: 'Crisp modern white offset paper with clean contrast',
    tint: '#fafaf7',
    grain: 0.16,
    laidLines: 0.0,
    defaultShineThrough: 0.1,
    roughness: 0.72,
    warmShift: 0.0,
  },
  antique: {
    id: 'antique',
    label: 'Antique',
    description: 'Warm toothy buff stock reminiscent of first editions',
    tint: '#eadcc0',
    grain: 0.58,
    laidLines: 0.14,
    defaultShineThrough: 0.18,
    roughness: 0.94,
    warmShift: 0.36,
  },
  laid: {
    id: 'laid',
    label: 'Laid Cotton',
    description: 'Archival cotton rag with subtle wire laid & chain lines',
    tint: '#f2ead8',
    grain: 0.44,
    laidLines: 0.65,
    defaultShineThrough: 0.16,
    roughness: 0.9,
    warmShift: 0.2,
  },
  bible: {
    id: 'bible',
    label: 'Bible India',
    description: 'Ultra-thin opaque rag with delicate reverse ghosting',
    tint: '#f6f2e8',
    grain: 0.24,
    laidLines: 0.05,
    defaultShineThrough: 0.46,
    roughness: 0.78,
    warmShift: 0.1,
  },
  coated: {
    id: 'coated',
    label: 'Coated Satin',
    description: 'Smooth art-monograph satin sheet with minimal fiber',
    tint: '#f7f5f0',
    grain: 0.07,
    laidLines: 0.0,
    defaultShineThrough: 0.06,
    roughness: 0.46,
    warmShift: 0.04,
  },
};

export type LightModeId = 'candle' | 'oil' | 'desk' | 'fire' | 'sun' | 'rain';
export type LightSide = -1 | 1;

export interface LightTuning {
  /** Relative source brightness multiplier (0.4..1.5, default 1.0). */
  brightness: number;
  /** Normalized warmth shift (0 = cooler, 0.5 = neutral preset, 1 = warmer). */
  warmth: number;
  /** Motion / flame / weather liveliness (0..1.5). */
  liveliness: number;
  /** Horizontal side of the book/shelf (-1 left, 1 right). */
  side: LightSide;
}

export interface LightPreset {
  id: LightModeId;
  label: string;
  roomBg: string;
  ambientColor: string;
  ambientIntensity: number;
  keyColor: string;
  keyIntensity: number;
  keyPos: [number, number, number];
  rimColor: string;
  rimIntensity: number;
  flicker: number;
  isDaylight?: boolean;
  hasTimer?: boolean;
  /** Default per-light tunable values. */
  defaultTuning: LightTuning;
  /** Whether liveliness slider applies to this source. */
  supportsLiveliness: boolean;
}

export const LIGHT_MODE_ORDER: readonly LightModeId[] = [
  'candle',
  'oil',
  'desk',
  'fire',
  'sun',
  'rain',
] as const;

/**
 * Maps legacy or alternate light mode IDs from saved settings to the 6 canonical modes.
 */
export const LIGHT_MODE_ALIASES: Readonly<Record<string, LightModeId>> = {
  daylight: 'sun',
  morning: 'sun',
  afternoon: 'sun',
  lamp: 'desk',
  night: 'candle',
  fireplace: 'fire',
  fireside: 'fire',
};

export const LIGHT_PRESETS: Record<LightModeId, LightPreset> = {
  candle: {
    id: 'candle',
    label: 'Candle',
    roomBg: '#140f0b',
    ambientColor: '#3a2416',
    ambientIntensity: 0.34,
    keyColor: '#ffaa4f',
    keyIntensity: 2.15,
    keyPos: [1.65, 1.85, 2.05],
    rimColor: '#7a4222',
    rimIntensity: 0.38,
    flicker: 0.28,
    hasTimer: true,
    defaultTuning: { brightness: 1.0, warmth: 0.5, liveliness: 1.0, side: 1 },
    supportsLiveliness: true,
  },
  oil: {
    id: 'oil',
    label: 'Oil Lamp',
    roomBg: '#1a140e',
    ambientColor: '#483320',
    ambientIntensity: 0.42,
    keyColor: '#ffc26b',
    keyIntensity: 2.0,
    keyPos: [1.8, 2.3, 2.15],
    rimColor: '#996432',
    rimIntensity: 0.44,
    flicker: 0.14,
    defaultTuning: { brightness: 1.0, warmth: 0.5, liveliness: 0.6, side: 1 },
    supportsLiveliness: true,
  },
  desk: {
    id: 'desk',
    label: "Banker's Lamp",
    roomBg: '#1c1b18',
    ambientColor: '#3f493e',
    ambientIntensity: 0.46,
    keyColor: '#ffdfa8',
    keyIntensity: 2.05,
    keyPos: [1.4, 3.2, 2.3],
    rimColor: '#4f7a61',
    rimIntensity: 0.52,
    flicker: 0.0,
    defaultTuning: { brightness: 1.0, warmth: 0.5, liveliness: 0.0, side: 1 },
    supportsLiveliness: false,
  },
  fire: {
    id: 'fire',
    label: 'Fireside',
    roomBg: '#160e0a',
    ambientColor: '#3d2014',
    ambientIntensity: 0.36,
    keyColor: '#ff8a42',
    keyIntensity: 2.2,
    keyPos: [-2.4, 1.45, 2.1],
    rimColor: '#8f3f1e',
    rimIntensity: 0.46,
    flicker: 0.34,
    defaultTuning: { brightness: 1.0, warmth: 0.5, liveliness: 1.0, side: -1 },
    supportsLiveliness: true,
  },
  sun: {
    id: 'sun',
    label: 'Sunny Window',
    roomBg: '#efe5d1',
    ambientColor: '#fff4de',
    ambientIntensity: 0.96,
    keyColor: '#ffe9c2',
    keyIntensity: 1.95,
    keyPos: [-3.6, 3.8, 2.5],
    rimColor: '#c9dff5',
    rimIntensity: 0.54,
    flicker: 0.0,
    isDaylight: true,
    defaultTuning: { brightness: 1.0, warmth: 0.5, liveliness: 0.8, side: -1 },
    supportsLiveliness: true,
  },
  rain: {
    id: 'rain',
    label: 'Rainy Window',
    roomBg: '#252d36',
    ambientColor: '#6d8299',
    ambientIntensity: 0.62,
    keyColor: '#cfe0f2',
    keyIntensity: 1.35,
    keyPos: [-3.1, 3.4, 2.8],
    rimColor: '#e6caa8',
    rimIntensity: 0.54,
    flicker: 0.04,
    isDaylight: true,
    defaultTuning: { brightness: 1.0, warmth: 0.5, liveliness: 0.8, side: -1 },
    supportsLiveliness: true,
  },
};

export type WallPresetId = 'plaster' | 'linen' | 'sage' | 'slate' | 'espresso' | 'midnight';

export interface WallPreset {
  id: WallPresetId;
  label: string;
  bg: string;
  fg: string;
  wallTint: string;
  theme: 'light' | 'dark';
}

export const WALL_PRESET_ORDER: readonly WallPresetId[] = [
  'plaster',
  'linen',
  'sage',
  'slate',
  'espresso',
  'midnight',
] as const;

export const WALL_PRESETS: Record<WallPresetId, WallPreset> = {
  plaster: {
    id: 'plaster',
    label: 'Plaster',
    bg: '#e6e3db',
    fg: '#1a1917',
    wallTint: '#efeae0',
    theme: 'light',
  },
  linen: {
    id: 'linen',
    label: 'Warm Linen',
    bg: '#efe7d6',
    fg: '#241e18',
    wallTint: '#f4ecdc',
    theme: 'light',
  },
  sage: {
    id: 'sage',
    label: 'Sage',
    bg: '#d4dcd2',
    fg: '#1c241d',
    wallTint: '#dde4db',
    theme: 'light',
  },
  slate: {
    id: 'slate',
    label: 'Slate',
    bg: '#2b323b',
    fg: '#eef0f2',
    wallTint: '#363f4a',
    theme: 'dark',
  },
  espresso: {
    id: 'espresso',
    label: 'Espresso',
    bg: '#221a15',
    fg: '#f3eadc',
    wallTint: '#2f241d',
    theme: 'dark',
  },
  midnight: {
    id: 'midnight',
    label: 'Midnight',
    bg: '#12151c',
    fg: '#eceff4',
    wallTint: '#1a1f29',
    theme: 'dark',
  },
};

export type BoardStyleId = 'oak' | 'painted' | 'glass' | 'none';

export interface BoardStyle {
  id: BoardStyleId;
  label: string;
  description: string;
}

export const BOARD_STYLE_ORDER: readonly BoardStyleId[] = [
  'oak',
  'painted',
  'glass',
  'none',
] as const;

export const BOARD_STYLES: Record<BoardStyleId, BoardStyle> = {
  oak: {
    id: 'oak',
    label: 'Oak',
    description: 'Warm natural quarter-sawn oak shelves',
  },
  painted: {
    id: 'painted',
    label: 'Painted',
    description: 'Matte architectural painted timber planks',
  },
  glass: {
    id: 'glass',
    label: 'Glass',
    description: 'Translucent green-edge glass shelves on brass brackets',
  },
  none: {
    id: 'none',
    label: 'None',
    description: 'Clean floating books without visible planks',
  },
};

export interface AtmosphereSettings {
  paper: PaperPresetId;
  aging: number;
  shineThrough: number;
  darkPages: boolean;
  lightMode: LightModeId;
  brightness: number;
  warmth: number;
  liveliness: number;
  side: LightSide;
  daylight: number;
  wallPreset: WallPresetId;
  boardStyle: BoardStyleId;
}

export const DEFAULT_ATMOSPHERE: AtmosphereSettings = {
  paper: 'wove',
  aging: 0.12,
  shineThrough: PAPER_PRESETS.wove.defaultShineThrough,
  darkPages: false,
  lightMode: 'sun',
  brightness: 1.0,
  warmth: 0.5,
  liveliness: 0.8,
  side: -1,
  daylight: 1.0,
  wallPreset: 'plaster',
  boardStyle: 'oak',
};

/**
 * Deterministic 0..1 FNV-1a hash from a book ID so each book keeps a stable
 * procedural foxing and edge-wear pattern across sessions.
 */
export function seedFromBookId(bookId: string): number {
  let hash = 2166136261;
  for (let i = 0; i < bookId.length; i++) {
    hash ^= bookId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 0x100000000;
}

function clampRange(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, value));
}

function clampUnit(value: unknown, fallback: number): number {
  return clampRange(value, 0, 1, fallback);
}

function isPaperPresetId(value: unknown): value is PaperPresetId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(PAPER_PRESETS, value);
}

function isLightModeId(value: unknown): value is LightModeId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(LIGHT_PRESETS, value);
}

function isWallPresetId(value: unknown): value is WallPresetId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(WALL_PRESETS, value);
}

function isBoardStyleId(value: unknown): value is BoardStyleId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(BOARD_STYLES, value);
}

/**
 * Resolves a canonical LightModeId or legacy alias (e.g. 'daylight' -> 'sun').
 */
export function resolveLightModeId(
  value: unknown,
  fallback: LightModeId = DEFAULT_ATMOSPHERE.lightMode,
): LightModeId {
  if (isLightModeId(value)) {
    return value;
  }
  if (typeof value === 'string') {
    const alias = LIGHT_MODE_ALIASES[value.toLowerCase()];
    if (alias) return alias;
  }
  return fallback;
}

/**
 * Safely parses a JSON-encoded AtmosphereSettings string, falling back to
 * DEFAULT_ATMOSPHERE for missing/corrupt fields and clamping numeric values.
 */
export function parseAtmosphereSettings(raw: string | null): AtmosphereSettings {
  if (!raw) {
    return { ...DEFAULT_ATMOSPHERE };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ...DEFAULT_ATMOSPHERE };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ...DEFAULT_ATMOSPHERE };
  }

  const obj = parsed as Record<string, unknown>;
  const paper: PaperPresetId = isPaperPresetId(obj.paper)
    ? obj.paper
    : DEFAULT_ATMOSPHERE.paper;
  const lightMode: LightModeId = resolveLightModeId(obj.lightMode, DEFAULT_ATMOSPHERE.lightMode);
  const presetDefaults = LIGHT_PRESETS[lightMode].defaultTuning;
  const wallPreset: WallPresetId = isWallPresetId(obj.wallPreset)
    ? obj.wallPreset
    : DEFAULT_ATMOSPHERE.wallPreset;
  const boardStyle: BoardStyleId = isBoardStyleId(obj.boardStyle)
    ? obj.boardStyle
    : DEFAULT_ATMOSPHERE.boardStyle;
  const side: LightSide =
    obj.side === 1 || obj.side === -1 ? obj.side : presetDefaults.side;

  return {
    paper,
    aging: clampUnit(obj.aging, DEFAULT_ATMOSPHERE.aging),
    shineThrough: clampUnit(obj.shineThrough, DEFAULT_ATMOSPHERE.shineThrough),
    darkPages:
      typeof obj.darkPages === 'boolean' ? obj.darkPages : DEFAULT_ATMOSPHERE.darkPages,
    lightMode,
    brightness: clampRange(obj.brightness, 0.4, 1.5, presetDefaults.brightness),
    warmth: clampUnit(obj.warmth, presetDefaults.warmth),
    liveliness: clampRange(obj.liveliness, 0, 1.5, presetDefaults.liveliness),
    side,
    daylight: clampRange(obj.daylight, 0.2, 1.0, DEFAULT_ATMOSPHERE.daylight),
    wallPreset,
    boardStyle,
  };
}
