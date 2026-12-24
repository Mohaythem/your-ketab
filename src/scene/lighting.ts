import * as THREE from 'three';
import { LIGHT_PRESETS, type LightModeId } from './paper-presets';

export interface CandleState {
  active: boolean;
  remainingSec: number;
  totalSec: number;
  pagesRead: number;
  finished: boolean;
}

export interface PaperLightUniformValues {
  lightColor: THREE.Color;
  lightDir: THREE.Vector3;
  ambientColor: THREE.Color;
  lightIntensity: number;
}

type CandleTickCallback = (state: CandleState) => void;

/**
 * Manages the reading room's 6-mode dynamic lighting (daylight, desk, candle, oil, sun, rain),
 * organic flame flicker, smooth preset transitions, and built-in Candle Reading Timer.
 */
export class LightingManager {
  private readonly scene: THREE.Scene;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly fillLight: THREE.DirectionalLight;
  private readonly lampPointLight: THREE.PointLight;

  private mode: LightModeId = 'daylight';

  // Target values for smooth transitions
  private readonly targetBg = new THREE.Color();
  private readonly targetAmbient = new THREE.Color();
  private readonly targetKeyColor = new THREE.Color();
  private readonly targetRimColor = new THREE.Color();
  private readonly targetKeyPos = new THREE.Vector3();
  private targetAmbientIntensity = 0.9;
  private targetKeyIntensity = 1.35;
  private targetRimIntensity = 0.35;
  private targetFlicker = 0;

  // Smoothed base values (before instantaneous flame flicker)
  private baseKeyIntensity = 1.35;
  private baseLampIntensity = 0;
  private currentFlicker = 0;
  private readonly currentBg = new THREE.Color('#e7e2d8');

  // Paper shader lighting mirror
  private readonly paperLightColor = new THREE.Color('#fff3de');
  private readonly paperLightDir = new THREE.Vector3(0.38, 0.62, 0.68).normalize();
  private readonly paperAmbientColor = new THREE.Color('#70685d');
  private paperLightIntensity = 0.95;

  // Candle Reading Timer state
  private candleActive = false;
  private candleRemainingSec = 0;
  private candleTotalSec = 0;
  private candleFinished = false;
  private candleVisitedPages = new Set<number>();
  private lastEmittedSecond = -1;
  private readonly candleListeners = new Set<CandleTickCallback>();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.scene.background = this.currentBg;

    this.hemiLight = new THREE.HemisphereLight('#fffaf0', '#b7a996', 0.94);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight('#fff3de', 1.36);
    this.keyLight.position.set(2.6, 4.4, 4.8);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.camera.left = -3.4;
    this.keyLight.shadow.camera.right = 3.4;
    this.keyLight.shadow.camera.top = 2.6;
    this.keyLight.shadow.camera.bottom = -3.6;
    this.keyLight.shadow.camera.near = 1.0;
    this.keyLight.shadow.camera.far = 14.0;
    this.keyLight.shadow.bias = -0.0004;
    this.keyLight.shadow.normalBias = 0.012;
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight('#dce6f2', 0.36);
    this.rimLight.position.set(-3.4, 1.8, 2.8);
    this.scene.add(this.rimLight);

    this.fillLight = new THREE.DirectionalLight('#fff8ed', 0.32);
    this.fillLight.position.set(0, -0.3, 4.8);
    this.scene.add(this.fillLight);

    // Localized warm reading-lamp / flame pool near desk & wall
    this.lampPointLight = new THREE.PointLight('#ffbb66', 0, 9.5, 1.6);
    this.lampPointLight.position.set(1.15, 0.95, 1.55);
    this.scene.add(this.lampPointLight);

    this.setMode('daylight', true);
  }

  getMode(): LightModeId {
    return this.mode;
  }

  /**
   * Switches the active lighting preset with smooth color/intensity interpolation.
   */
  setMode(mode: LightModeId, immediate = false): void {
    const preset = LIGHT_PRESETS[mode] ?? LIGHT_PRESETS.daylight;
    this.mode = preset.id;

    this.targetBg.set(preset.roomBg);
    this.targetAmbient.set(preset.ambientColor);
    this.targetAmbientIntensity = preset.ambientIntensity;
    this.targetKeyColor.set(preset.keyColor);
    this.targetKeyIntensity = preset.keyIntensity;
    this.targetKeyPos.set(preset.keyPos[0], preset.keyPos[1], preset.keyPos[2]);
    this.targetRimColor.set(preset.rimColor);
    this.targetRimIntensity = preset.rimIntensity;
    this.targetFlicker = preset.flicker;

    if (immediate) {
      this.currentBg.copy(this.targetBg);
      this.hemiLight.color.copy(this.targetAmbient);
      this.hemiLight.intensity = this.targetAmbientIntensity;
      this.keyLight.color.copy(this.targetKeyColor);
      this.baseKeyIntensity = this.targetKeyIntensity;
      this.keyLight.intensity = this.baseKeyIntensity;
      this.keyLight.position.copy(this.targetKeyPos);
      this.rimLight.color.copy(this.targetRimColor);
      this.rimLight.intensity = this.targetRimIntensity;
      this.currentFlicker = this.targetFlicker;
      this.baseLampIntensity = this.computeTargetLampIntensity(this.mode);
      this.lampPointLight.intensity = this.baseLampIntensity;
      this.syncPaperUniforms(1.0);
    }
  }

  private computeTargetLampIntensity(mode: LightModeId): number {
    switch (mode) {
      case 'candle':
        return 1.55;
      case 'oil':
        return 1.85;
      case 'desk':
        return 1.25;
      case 'sun':
        return 0.45;
      default:
        return 0.0;
    }
  }

  /**
   * Starts a Candle Reading Timer for the given number of minutes.
   */
  startCandleTimer(minutes: number, startPage = 1): void {
    const safeMin = Math.max(1, Math.min(180, Math.round(minutes) || 25));
    this.candleTotalSec = safeMin * 60;
    this.candleRemainingSec = this.candleTotalSec;
    this.candleActive = true;
    this.candleFinished = false;
    this.candleVisitedPages.clear();
    if (startPage > 0) {
      this.candleVisitedPages.add(startPage);
    }
    this.lastEmittedSecond = Math.ceil(this.candleRemainingSec);
    this.emitCandleState();
  }

  /**
   * Stops/extinguishes the active Candle Reading Timer.
   */
  stopCandleTimer(): void {
    if (!this.candleActive && !this.candleFinished) return;
    this.candleActive = false;
    this.candleFinished = false;
    this.candleRemainingSec = 0;
    this.lastEmittedSecond = -1;
    this.emitCandleState();
  }

  /**
   * Records a page turn during an active candle sitting so we can report pages read.
   */
  recordPageTurn(page: number): void {
    if (!this.candleActive || page <= 0) return;
    const prevSize = this.candleVisitedPages.size;
    this.candleVisitedPages.add(page);
    if (this.candleVisitedPages.size !== prevSize) {
      this.emitCandleState();
    }
  }

  onCandleTick(cb: CandleTickCallback): void {
    this.candleListeners.add(cb);
  }

  getCandleState(): CandleState {
    return {
      active: this.candleActive,
      remainingSec: Math.max(0, Math.ceil(this.candleRemainingSec)),
      totalSec: this.candleTotalSec,
      pagesRead: this.candleVisitedPages.size,
      finished: this.candleFinished,
    };
  }

  private emitCandleState(): void {
    const state = this.getCandleState();
    for (const cb of this.candleListeners) {
      cb(state);
    }
  }

  /**
   * Returns current lighting values for the GLSL PaperShaderMaterial.
   */
  getPaperLightUniforms(): PaperLightUniformValues {
    return {
      lightColor: this.paperLightColor,
      lightDir: this.paperLightDir,
      ambientColor: this.paperAmbientColor,
      lightIntensity: this.paperLightIntensity,
    };
  }

  private syncPaperUniforms(flickerMod: number): void {
    // Keep paper shader bright and legible across all 6 modes while preserving distinct warmth/mood
    this.paperLightColor.copy(this.keyLight.color);
    this.paperLightDir.copy(this.keyLight.position).normalize();

    const ambScale = Math.max(0.32, Math.min(0.62, this.hemiLight.intensity * 0.56));
    this.paperAmbientColor.copy(this.hemiLight.color).multiplyScalar(ambScale);

    const keyScale = Math.max(0.58, Math.min(1.18, this.baseKeyIntensity * 0.62));
    this.paperLightIntensity = keyScale * flickerMod;
  }

  /**
   * Advances smooth lighting transitions, organic flame flicker, and candle countdown.
   */
  update(dt: number, elapsed: number): void {
    const clampedDt = Math.min(dt, 0.05);
    const alpha = 1 - Math.exp(-4.2 * clampedDt);

    this.currentBg.lerp(this.targetBg, alpha);
    this.hemiLight.color.lerp(this.targetAmbient, alpha);
    this.hemiLight.intensity += (this.targetAmbientIntensity - this.hemiLight.intensity) * alpha;

    this.keyLight.color.lerp(this.targetKeyColor, alpha);
    this.baseKeyIntensity += (this.targetKeyIntensity - this.baseKeyIntensity) * alpha;
    this.keyLight.position.lerp(this.targetKeyPos, alpha);

    this.rimLight.color.lerp(this.targetRimColor, alpha);
    this.rimLight.intensity += (this.targetRimIntensity - this.rimLight.intensity) * alpha;

    this.currentFlicker += (this.targetFlicker - this.currentFlicker) * alpha;

    const targetLamp = this.computeTargetLampIntensity(this.mode);
    this.baseLampIntensity += (targetLamp - this.baseLampIntensity) * alpha;
    this.lampPointLight.color.copy(this.keyLight.color);

    // Subtle organic flame flicker for candle & oil lamp modes
    let flickerMod = 1.0;
    if (this.currentFlicker > 0.002) {
      const wave =
        Math.sin(elapsed * 7.3) * 0.42 +
        Math.sin(elapsed * 13.7 + 1.2) * 0.34 +
        Math.sin(elapsed * 23.1 + 2.7) * 0.24;
      flickerMod = 1.0 + wave * this.currentFlicker * 0.16;

      this.lampPointLight.position.set(
        1.15 + Math.sin(elapsed * 5.1) * 0.05 * this.currentFlicker,
        0.92 + Math.cos(elapsed * 6.7) * 0.04 * this.currentFlicker,
        1.55,
      );
    } else {
      this.lampPointLight.position.set(1.15, 0.95, 1.55);
    }

    // Gentle candle burn-down dimming in the final 25 seconds of a candle sitting
    let burnDownScale = 1.0;
    if (this.candleActive) {
      this.candleRemainingSec = Math.max(0, this.candleRemainingSec - clampedDt);
      if (this.candleRemainingSec < 25) {
        burnDownScale = 0.72 + 0.28 * (this.candleRemainingSec / 25);
      }

      const wholeSec = Math.ceil(this.candleRemainingSec);
      if (this.candleRemainingSec <= 0) {
        this.candleActive = false;
        this.candleFinished = true;
        this.lastEmittedSecond = 0;
        this.emitCandleState();
      } else if (wholeSec !== this.lastEmittedSecond) {
        this.lastEmittedSecond = wholeSec;
        this.emitCandleState();
      }
    }

    this.keyLight.intensity = this.baseKeyIntensity * flickerMod * burnDownScale;
    this.lampPointLight.intensity = this.baseLampIntensity * flickerMod * burnDownScale;
    this.fillLight.color.copy(this.hemiLight.color);
    this.fillLight.intensity = Math.max(0.18, this.hemiLight.intensity * 0.34);

    this.syncPaperUniforms(flickerMod * burnDownScale);
  }

  dispose(): void {
    this.candleListeners.clear();
    this.scene.remove(
      this.hemiLight,
      this.keyLight,
      this.rimLight,
      this.fillLight,
      this.lampPointLight,
    );
  }
}
