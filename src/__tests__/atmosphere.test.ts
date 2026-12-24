import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ATMOSPHERE,
  LIGHT_MODE_ORDER,
  LIGHT_PRESETS,
  PAPER_PRESET_ORDER,
  PAPER_PRESETS,
  parseAtmosphereSettings,
  seedFromBookId,
  type LightModeId,
  type PaperPresetId,
} from '../scene/paper-presets';

describe('PAPER_PRESETS and LIGHT_PRESETS', () => {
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

    // Bible paper should have the highest default shine-through; laid should have highest laidLines
    expect(PAPER_PRESETS.bible.defaultShineThrough).toBeGreaterThan(
      PAPER_PRESETS.wove.defaultShineThrough,
    );
    expect(PAPER_PRESETS.laid.laidLines).toBeGreaterThan(0.4);
  });

  it('defines all 6 light presets with candle timer support and flicker', () => {
    const expectedIds: LightModeId[] = ['daylight', 'desk', 'candle', 'oil', 'sun', 'rain'];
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
    }

    expect(LIGHT_PRESETS.candle.hasTimer).toBe(true);
    expect(LIGHT_PRESETS.candle.flicker).toBeGreaterThan(0);
    expect(LIGHT_PRESETS.oil.flicker).toBeGreaterThan(0);
    expect(LIGHT_PRESETS.daylight.flicker).toBe(0);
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
  it('parses valid JSON settings accurately', () => {
    const raw = JSON.stringify({
      paper: 'antique',
      aging: 0.75,
      shineThrough: 0.4,
      darkPages: true,
      lightMode: 'candle',
    });

    expect(parseAtmosphereSettings(raw)).toEqual({
      paper: 'antique',
      aging: 0.75,
      shineThrough: 0.4,
      darkPages: true,
      lightMode: 'candle',
    });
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
    });

    expect(parseAtmosphereSettings(raw)).toEqual({
      paper: DEFAULT_ATMOSPHERE.paper,
      aging: 1,
      shineThrough: 0,
      darkPages: DEFAULT_ATMOSPHERE.darkPages,
      lightMode: DEFAULT_ATMOSPHERE.lightMode,
    });
  });
});
