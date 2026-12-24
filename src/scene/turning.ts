import * as THREE from 'three';
import { createPaperMaterial, type PaperShaderMaterial } from '../shaders/paper.glsl';
import type { PaperLightUniformValues } from './lighting';
import { computeGutterArch } from './openbook';
import { DEFAULT_ATMOSPHERE, PAPER_PRESETS, type AtmosphereSettings } from './paper-presets';

export type TurnDirection = 'forward' | 'backward';

const LEAF_SEGMENTS_X = 28;
const LEAF_SEGMENTS_Y = 6;

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function createBlankLeafCanvas(width = 512, height = 720): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#f6f0e2';
    ctx.fillRect(0, 0, width, height);
  }
  return canvas;
}

/**
 * Animated 3D turning page leaf with curved paper curl deformation and PaperShaderMaterial
 * so turning sheets match paper tint, aging, laid lines, shine-through, darkPages, and lighting.
 */
export class PageTurner {
  readonly group: THREE.Group;

  private readonly pageWidth: number;
  private readonly pageHeight: number;
  private readonly maxAnisotropy: number;

  private readonly geometry: THREE.BufferGeometry;
  private readonly baseU: Float32Array;
  private readonly baseV: Float32Array;

  private readonly frontMat: PaperShaderMaterial;
  private readonly backMat: PaperShaderMaterial;
  private readonly frontMesh: THREE.Mesh;
  private readonly backMesh: THREE.Mesh;

  private frontTexture: THREE.CanvasTexture | null = null;
  private backTexture: THREE.CanvasTexture | null = null;
  private readonly blankCanvas: HTMLCanvasElement;

  private active = false;
  private dragging = false;
  private direction: TurnDirection = 'forward';
  private progress = 0;
  private spineZ = 0.04;

  // Animation state
  private animStartProgress = 0;
  private animTargetProgress = 1;
  private animElapsed = 0;
  private animDuration = 0.45;
  private animResolve: ((completed: boolean) => void) | null = null;

  constructor(pageWidth: number, pageHeight: number, maxAnisotropy = 8, bookSeed = 0.42) {
    this.pageWidth = pageWidth;
    this.pageHeight = pageHeight;
    this.maxAnisotropy = maxAnisotropy;
    this.blankCanvas = createBlankLeafCanvas();

    this.group = new THREE.Group();
    this.group.name = 'page-turner';
    this.group.visible = false;

    this.geometry = new THREE.PlaneGeometry(
      pageWidth,
      pageHeight,
      LEAF_SEGMENTS_X,
      LEAF_SEGMENTS_Y,
    );

    const pos = this.geometry.attributes.position as THREE.BufferAttribute;
    this.baseU = new Float32Array(pos.count);
    this.baseV = new Float32Array(pos.count);

    for (let i = 0; i < pos.count; i++) {
      this.baseU[i] = (pos.getX(i) + pageWidth / 2) / pageWidth; // 0 at spine, 1 at outer edge
      this.baseV[i] = pos.getY(i) / pageHeight; // -0.5 to +0.5
    }

    // FrontSide visible on right (spine at u = 0); BackSide visible on left (u flipped so spine is at uv.x = 1)
    this.frontMat = createPaperMaterial({
      isRightPage: true,
      side: THREE.FrontSide,
      flipU: false,
      seed: bookSeed,
    });

    this.backMat = createPaperMaterial({
      isRightPage: false,
      side: THREE.BackSide,
      flipU: true,
      polygonOffset: true,
      seed: bookSeed,
    });

    this.frontMesh = new THREE.Mesh(this.geometry, this.frontMat);
    this.frontMesh.castShadow = true;

    this.backMesh = new THREE.Mesh(this.geometry, this.backMat);
    this.backMesh.castShadow = false;

    this.group.add(this.frontMesh, this.backMesh);
    this.applyAtmosphere(DEFAULT_ATMOSPHERE);
  }

  get isActive(): boolean {
    return this.active;
  }

  get isDragging(): boolean {
    return this.dragging;
  }

  applyAtmosphere(settings: AtmosphereSettings): void {
    const preset = PAPER_PRESETS[settings.paper] ?? PAPER_PRESETS.wove;
    const mats = [this.frontMat, this.backMat];
    for (const mat of mats) {
      mat.uniforms.uTint.value.set(preset.tint);
      mat.uniforms.uGrain.value = preset.grain;
      mat.uniforms.uLaidLines.value = preset.laidLines;
      mat.uniforms.uAge.value = settings.aging;
      mat.uniforms.uShineThrough.value = settings.shineThrough;
      mat.uniforms.uDarkPages.value = settings.darkPages ? 1 : 0;
    }
  }

  updateLighting(light: PaperLightUniformValues): void {
    const mats = [this.frontMat, this.backMat];
    for (const mat of mats) {
      mat.uniforms.uLightColor.value.copy(light.lightColor);
      mat.uniforms.uLightDir.value.copy(light.lightDir);
      mat.uniforms.uAmbientColor.value.copy(light.ambientColor);
      mat.uniforms.uLightIntensity.value = light.lightIntensity;
    }
  }

  private makeTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
    const tex = new THREE.CanvasTexture(canvas);
    tex.anisotropy = this.maxAnisotropy;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    return tex;
  }

  private assignCanvases(
    direction: TurnDirection,
    frontCanvas: HTMLCanvasElement | null,
    backCanvas: HTMLCanvasElement | null,
  ): void {
    const prevFront = this.frontTexture;
    const prevBack = this.backTexture;

    if (direction === 'forward') {
      // Starting on right (frontCanvas), landing on left (backCanvas)
      this.frontTexture = this.makeTexture(frontCanvas ?? this.blankCanvas);
      this.backTexture = this.makeTexture(backCanvas ?? this.blankCanvas);
    } else {
      // Starting on left (frontCanvas), landing on right (backCanvas)
      this.backTexture = this.makeTexture(frontCanvas ?? this.blankCanvas);
      this.frontTexture = this.makeTexture(backCanvas ?? this.blankCanvas);
    }

    // Each side also uses the opposite side's texture for real mid-turn shine-through!
    this.frontMat.uniforms.uFrontMap.value = this.frontTexture;
    this.frontMat.uniforms.uHasFront.value = 1;
    this.frontMat.uniforms.uBackMap.value = this.backTexture;
    this.frontMat.uniforms.uHasBack.value = 1;

    this.backMat.uniforms.uFrontMap.value = this.backTexture;
    this.backMat.uniforms.uHasFront.value = 1;
    this.backMat.uniforms.uBackMap.value = this.frontTexture;
    this.backMat.uniforms.uHasBack.value = 1;

    prevFront?.dispose();
    prevBack?.dispose();
  }

  private deform(progress: number): void {
    const t = Math.max(0, Math.min(1, progress));
    const theta = this.direction === 'forward' ? t * Math.PI : (1 - t) * Math.PI;
    const curlEnv = Math.sin(t * Math.PI);
    const lagSign = this.direction === 'forward' ? -1 : 1;

    const pos = this.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const u = this.baseU[i];
      const v = this.baseV[i];
      const r = u * this.pageWidth;

      const cornerLead = (0.5 - v) * 0.08 * curlEnv * u;
      const localAngle = theta + lagSign * (curlEnv * 0.44 * u * u - cornerLead);

      const arch = (1 - curlEnv * 0.65) * computeGutterArch(u);
      const lift = curlEnv * Math.sin(u * Math.PI) * 0.055;

      const x = r * Math.cos(localAngle);
      const y = v * this.pageHeight;
      const z = this.spineZ + r * Math.sin(localAngle) + arch + lift;

      pos.setXYZ(i, x, y, z);
    }

    pos.needsUpdate = true;
    this.geometry.computeVertexNormals();
  }

  turn(
    direction: TurnDirection,
    frontCanvas: HTMLCanvasElement | null,
    backCanvas: HTMLCanvasElement | null,
    durationMs = 460,
    spineZ = 0.04,
  ): Promise<boolean> {
    this.cancel();
    this.direction = direction;
    this.spineZ = spineZ;
    this.assignCanvases(direction, frontCanvas, backCanvas);

    this.active = true;
    this.dragging = false;
    this.progress = 0;
    this.animStartProgress = 0;
    this.animTargetProgress = 1;
    this.animElapsed = 0;
    this.animDuration = Math.max(0.12, durationMs / 1000);

    this.deform(0);
    this.group.visible = true;

    return new Promise<boolean>((resolve) => {
      this.animResolve = resolve;
    });
  }

  beginDrag(
    direction: TurnDirection,
    frontCanvas: HTMLCanvasElement | null,
    backCanvas: HTMLCanvasElement | null,
    spineZ = 0.04,
  ): void {
    this.cancel();
    this.direction = direction;
    this.spineZ = spineZ;
    this.assignCanvases(direction, frontCanvas, backCanvas);

    this.active = true;
    this.dragging = true;
    this.progress = 0.01;
    this.deform(this.progress);
    this.group.visible = true;
  }

  updateDrag(progress: number): void {
    if (!this.active || !this.dragging) return;
    this.progress = Math.max(0.005, Math.min(0.995, progress));
    this.deform(this.progress);
  }

  endDrag(): Promise<boolean> {
    if (!this.active || !this.dragging) {
      return Promise.resolve(false);
    }
    this.dragging = false;
    const willComplete = this.progress >= 0.4;
    this.animStartProgress = this.progress;
    this.animTargetProgress = willComplete ? 1 : 0;
    this.animElapsed = 0;
    const remaining = Math.abs(this.animTargetProgress - this.animStartProgress);
    this.animDuration = Math.max(0.14, remaining * 0.42);

    return new Promise<boolean>((resolve) => {
      this.animResolve = resolve;
    });
  }

  update(dt: number): void {
    if (!this.active || this.dragging) return;

    const clampedDt = Math.min(dt, 0.05);
    this.animElapsed += clampedDt;
    const rawT = Math.min(1, this.animElapsed / this.animDuration);
    const eased = easeInOutCubic(rawT);
    this.progress =
      this.animStartProgress + (this.animTargetProgress - this.animStartProgress) * eased;

    this.deform(this.progress);

    if (rawT >= 1) {
      const completed = this.animTargetProgress >= 0.5;
      this.active = false;
      this.group.visible = false;
      const resolve = this.animResolve;
      this.animResolve = null;
      resolve?.(completed);
    }
  }

  cancel(): void {
    this.active = false;
    this.dragging = false;
    this.group.visible = false;
    if (this.animResolve) {
      const resolve = this.animResolve;
      this.animResolve = null;
      resolve(false);
    }
  }

  dispose(): void {
    this.cancel();
    this.frontTexture?.dispose();
    this.backTexture?.dispose();
    this.frontTexture = null;
    this.backTexture = null;
    this.geometry.dispose();
    this.frontMat.dispose();
    this.backMat.dispose();
  }
}
