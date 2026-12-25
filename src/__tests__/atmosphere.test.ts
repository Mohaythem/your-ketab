import { describe, expect, it } from 'vitest';
import {
  BOARD_STYLE_ORDER,
  BOARD_STYLES,
  DEFAULT_ATMOSPHERE,
  LIGHT_MODE_ORDER,
  LIGHT_PRESETS,
  PAPER_PRESET_ORDER,
  PAPER_PRESETS,
  WALL_PRESET_ORDER,
  WALL_PRESETS,
  parseAtmosphereSettings,
  resolveLightModeId,
  seedFromBookId,
  type BoardStyleId,
  type LightModeId,
  type PaperPresetId,
  type WallPresetId,
} from '../scene/paper-presets';

describe('PAPER_PRESETS, LIGHT_PRESETS, WALL_PRESETS, and BOARD_STYLES', () => {
  it('defines all 6 paper presets with valid ranges and hex tints', () => {
    const expectedIds: PaperPresetId[] = [
      'wove',
      'bright',
      'antique',
      'laid',
      'bible',
      'coated',
    ];
    expect(Object.keys(PAPER_PRESETS).sort()).toEqual([...expectedIds].sort());
    expect(PAPER_PRESET_ORDER).toEqual(expectedIds);

    for (const id of expectedIds) {
      const preset = PAPER_PRESETS[id];
      expect(preset.id).toBe(id);
      expect(preset.label.length).toBeGreaterThan(0);
      expect(preset.description.length).toBeGreaterThan(0);
      expect(preset.tint).toMatch(/^#[0-9a-f]{6}$/i);
      expect(preset.grain).toBeGreaterThanOrEqual(0);
      expect(preset.grain).toBeLessThanOrEqual(1);
      expect(preset.laidLines).toBeGreaterThanOrEqual(0);
      expect(preset.laidLines).toBeLessThanOrEqual(1);
      expect(preset.defaultShineThrough).toBeGreaterThanOrEqual(0);
      expect(preset.defaultShineThrough).toBeLessThanOrEqual(1);
      expect(preset.roughness).toBeGreaterThan(0);
      expect(preset.roughness).toBeLessThanOrEqual(1);
      expect(preset.warmShift).toBeGreaterThanOrEqual(0);
      expect(preset.warmShift).toBeLessThanOrEqual(1);
    }

    expect(PAPER_PRESETS.bible.defaultShineThrough).toBeGreaterThan(
      PAPER_PRESETS.wove.defaultShineThrough,
    );
    expect(PAPER_PRESETS.laid.laidLines).toBeGreaterThan(0.4);
  });

  it('defines all 6 reference light presets with tuning defaults and candle timer', () => {
    const expectedIds: LightModeId[] = ['candle', 'oil', 'desk', 'fire', 'sun', 'rain'];
    expect(Object.keys(LIGHT_PRESETS).sort()).toEqual([...expectedIds].sort());
    expect(LIGHT_MODE_ORDER).toEqual(expectedIds);

    for (const id of expectedIds) {
      const preset = LIGHT_PRESETS[id];
      expect(preset.id).toBe(id);
      expect(preset.label.length).toBeGreaterThan(0);
      expect(preset.roomBg).toMatch(/^#[0-9a-f]{6}$/i);
      expect(preset.ambientColor).toMatch(/^#[0-9a-f]{6}$/i);
      expect(preset.keyColor).toMatch(/^#[0-9a-f]{6}$/i);
      expect(preset.rimColor).toMatch(/^#[0-9a-f]{6}$/i);
      expect(preset.keyPos).toHaveLength(3);
      expect(preset.flicker).toBeGreaterThanOrEqual(0);
      expect([-1, 1]).toContain(preset.defaultTuning.side);
    }

    expect(LIGHT_PRESETS.candle.hasTimer).toBe(true);
    expect(LIGHT_PRESETS.candle.flicker).toBeGreaterThan(0);
    expect(LIGHT_PRESETS.oil.flicker).toBeGreaterThan(0);
    expect(LIGHT_PRESETS.fire.flicker).toBeGreaterThan(0);
    expect(LIGHT_PRESETS.desk.supportsLiveliness).toBe(false);
    expect(LIGHT_PRESETS.sun.flicker).toBe(0);
  });

  it('maps legacy light mode aliases to canonical modes', () => {
    expect(resolveLightModeId('daylight')).toBe('sun');
    expect(resolveLightModeId('morning')).toBe('sun');
    expect(resolveLightModeId('afternoon')).toBe('sun');
    expect(resolveLightModeId('lamp')).toBe('desk');
    expect(resolveLightModeId('night')).toBe('candle');
    expect(resolveLightModeId('fireside')).toBe('fire');
    expect(resolveLightModeId('unknown-mode', 'rain')).toBe('rain');
  });

  it('defines wall presets with hex bg/fg/wallTint and light/dark theme metadata', () => {
    const expectedWalls: WallPresetId[] = [
      'plaster',
      'linen',
      'sage',
      'slate',
      'espresso',
      'midnight',
    ];
    expect(WALL_PRESET_ORDER).toEqual(expectedWalls);
    for (const id of expectedWalls) {
      const wall = WALL_PRESETS[id];
      expect(wall.id).toBe(id);
      expect(wall.bg).toMatch(/^#[0-9a-f]{6}$/i);
      expect(wall.fg).toMatch(/^#[0-9a-f]{6}$/i);
      expect(wall.wallTint).toMatch(/^#[0-9a-f]{6}$/i);
      expect(['light', 'dark']).toContain(wall.theme);
    }
    expect(WALL_PRESETS.plaster.theme).toBe('light');
    expect(WALL_PRESETS.midnight.theme).toBe('dark');
  });

  it('defines all 4 shelf board styles', () => {
    const expectedBoards: BoardStyleId[] = ['oak', 'painted', 'glass', 'none'];
    expect(BOARD_STYLE_ORDER).toEqual(expectedBoards);
    for (const id of expectedBoards) {
      expect(BOARD_STYLES[id].id).toBe(id);
      expect(BOARD_STYLES[id].label.length).toBeGreaterThan(0);
    }
  });
});

describe('seedFromBookId', () => {
  it('returns deterministic values in [0, 1) and distinguishes different IDs', () => {
    const s1a = seedFromBookId('book-architecture-01');
    const s1b = seedFromBookId('book-architecture-01');
    const s2 = seedFromBookId('book-observatory-02');
    const sEmpty = seedFromBookId('');

    expect(s1a).toBe(s1b);
    expect(s1a).not.toBe(s2);
    for (const s of [s1a, s2, sEmpty]) {
      expect(s).toBeGreaterThanOrEqual(0);
      expect(s).toBeLessThan(1);
    }
  });
});

describe('parseAtmosphereSettings', () => {
  it('parses valid JSON settings accurately including tuning, wallPreset, and boardStyle', () => {
    const raw = JSON.stringify({
      paper: 'antique',
      aging: 0.75,
      shineThrough: 0.4,
      darkPages: true,
      lightMode: 'fire',
      brightness: 1.25,
      warmth: 0.8,
      liveliness: 1.1,
      side: 1,
      daylight: 0.65,
      wallPreset: 'espresso',
      boardStyle: 'glass',
    });

    expect(parseAtmosphereSettings(raw)).toEqual({
      paper: 'antique',
      aging: 0.75,
      shineThrough: 0.4,
      darkPages: true,
      lightMode: 'fire',
      brightness: 1.25,
      warmth: 0.8,
      liveliness: 1.1,
      side: 1,
      daylight: 0.65,
      wallPreset: 'espresso',
      boardStyle: 'glass',
    });
  });

  it('migrates legacy saved settings with old lightMode IDs gracefully', () => {
    const legacy = JSON.stringify({
      paper: 'wove',
      aging: 0.2,
      shineThrough: 0.14,
      darkPages: false,
      lightMode: 'daylight',
    });

    const parsed = parseAtmosphereSettings(legacy);
    expect(parsed.lightMode).toBe('sun');
    expect(parsed.wallPreset).toBe('plaster');
    expect(parsed.boardStyle).toBe('oak');
    expect(parsed.daylight).toBe(1.0);
  });

  it('falls back to DEFAULT_ATMOSPHERE for null, empty, or corrupt JSON', () => {
    expect(parseAtmosphereSettings(null)).toEqual(DEFAULT_ATMOSPHERE);
    expect(parseAtmosphereSettings('')).toEqual(DEFAULT_ATMOSPHERE);
    expect(parseAtmosphereSettings('{not valid json')).toEqual(DEFAULT_ATMOSPHERE);
    expect(parseAtmosphereSettings('[]')).toEqual(DEFAULT_ATMOSPHERE);
    expect(parseAtmosphereSettings('"hello"')).toEqual(DEFAULT_ATMOSPHERE);
  });

  it('clamps out-of-range numbers and rejects invalid enum/type values', () => {
    const raw = JSON.stringify({
      paper: 'papyrus-invalid',
      aging: 3.5,
      shineThrough: -0.4,
      darkPages: 'yes',
      lightMode: 'neon-disco',
      brightness: 99,
      warmth: -2,
      liveliness: 5,
      side: 42,
      daylight: 0.01,
      wallPreset: 'marble',
      boardStyle: 'titanium',
    });

    expect(parseAtmosphereSettings(raw)).toEqual({
      paper: DEFAULT_ATMOSPHERE.paper,
      aging: 1,
      shineThrough: 0,
      darkPages: DEFAULT_ATMOSPHERE.darkPages,
      lightMode: DEFAULT_ATMOSPHERE.lightMode,
      brightness: 1.5,
      warmth: 0,
      liveliness: 1.5,
      side: LIGHT_PRESETS[DEFAULT_ATMOSPHERE.lightMode].defaultTuning.side,
      daylight: 0.2,
      wallPreset: DEFAULT_ATMOSPHERE.wallPreset,
      boardStyle: DEFAULT_ATMOSPHERE.boardStyle,
    });
  });
});
