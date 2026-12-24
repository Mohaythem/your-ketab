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

export type LightModeId = 'daylight' | 'desk' | 'candle' | 'oil' | 'sun' | 'rain';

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
  hasTimer?: boolean;
}

export const LIGHT_MODE_ORDER: readonly LightModeId[] = [
  'daylight',
  'desk',
  'candle',
  'oil',
  'sun',
  'rain',
] as const;

export const LIGHT_PRESETS: Record<LightModeId, LightPreset> = {
  daylight: {
    id: 'daylight',
    label: 'Daylight',
    roomBg: '#e8e0d2',
    ambientColor: '#f5efe4',
    ambientIntensity: 0.92,
    keyColor: '#fff9ef',
    keyIntensity: 1.55,
    keyPos: [2.2, 4.2, 3.6],
    rimColor: '#dce6f2',
    rimIntensity: 0.48,
    flicker: 0.0,
  },
  desk: {
    id: 'desk',
    label: "Banker's Lamp",
    roomBg: '#1c1b18',
    ambientColor: '#3f493e',
    ambientIntensity: 0.46,
    keyColor: '#ffdfa8',
    keyIntensity: 2.05,
    keyPos: [-1.4, 3.2, 2.3],
    rimColor: '#4f7a61',
    rimIntensity: 0.52,
    flicker: 0.0,
  },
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
  },
  oil: {
    id: 'oil',
    label: 'Oil Lamp',
    roomBg: '#1a140e',
    ambientColor: '#483320',
    ambientIntensity: 0.42,
    keyColor: '#ffc26b',
    keyIntensity: 2.0,
    keyPos: [-1.8, 2.3, 2.15],
    rimColor: '#996432',
    rimIntensity: 0.44,
    flicker: 0.14,
  },
  sun: {
    id: 'sun',
    label: 'Sunny Window',
    roomBg: '#efe5d1',
    ambientColor: '#fff4de',
    ambientIntensity: 0.96,
    keyColor: '#ffe3a8',
    keyIntensity: 2.1,
    keyPos: [3.8, 3.6, 2.2],
    rimColor: '#c9dff5',
    rimIntensity: 0.56,
    flicker: 0.0,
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
    flicker: 0.0,
  },
};

export interface AtmosphereSettings {
  paper: PaperPresetId;
  aging: number;
  shineThrough: number;
  darkPages: boolean;
  lightMode: LightModeId;
}

export const DEFAULT_ATMOSPHERE: AtmosphereSettings = {
  paper: 'wove',
  aging: 0.12,
  shineThrough: PAPER_PRESETS.wove.defaultShineThrough,
  darkPages: false,
  lightMode: 'daylight',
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

function clampUnit(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, Math.min(1, value));
}

function isPaperPresetId(value: unknown): value is PaperPresetId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(PAPER_PRESETS, value);
}

function isLightModeId(value: unknown): value is LightModeId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(LIGHT_PRESETS, value);
}

/**
 * Safely parses a JSON-encoded AtmosphereSettings string, falling back to
 * DEFAULT_ATMOSPHERE for missing/corrupt fields and clamping numeric values to 0..1.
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
  const lightMode: LightModeId = isLightModeId(obj.lightMode)
    ? obj.lightMode
    : DEFAULT_ATMOSPHERE.lightMode;

  return {
    paper,
    aging: clampUnit(obj.aging, DEFAULT_ATMOSPHERE.aging),
    shineThrough: clampUnit(obj.shineThrough, DEFAULT_ATMOSPHERE.shineThrough),
    darkPages:
      typeof obj.darkPages === 'boolean' ? obj.darkPages : DEFAULT_ATMOSPHERE.darkPages,
    lightMode,
  };
}
