import * as THREE from 'three';
import { createPaperMaterial, type PaperShaderMaterial } from '../shaders/paper.glsl';
import type { PaperLightUniformValues } from './lighting';
import { computeGutterArch } from './openbook';
import { DEFAULT_ATMOSPHERE, PAPER_PRESETS, type AtmosphereSettings } from './paper-presets';

export type TurnDirection = 'forward' | 'backward';

const LEAF_SEGMENTS_X = 32;
const LEAF_SEGMENTS_Y = 8;

/**
 * Smooth S-curve with gentle cushioned paper landing settle in the final 15%.
 */
function easePaperTurn(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  if (x < 0.85) {
    const u = x / 0.85;
    // Smooth quintic-blended S-curve reaching 0.965 at t = 0.85
    const s = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
    return s * 0.965;
  }
  const settleU = (x - 0.85) / 0.15;
  const cushioned = 1 - Math.pow(1 - settleU, 3);
  return 0.965 + 0.035 * cushioned;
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
 * Generates a soft feathered shadow gradient texture for the sweeping shadow
 * cast by the turning leaf onto the open pages underneath.
 */
function createSweepShadowTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, w, h);
    const grad = ctx.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0.0, 'rgba(24, 16, 10, 0)');
    grad.addColorStop(0.28, 'rgba(24, 16, 10, 0.28)');
    grad.addColorStop(0.5, 'rgba(20, 13, 8, 0.44)');
    grad.addColorStop(0.75, 'rgba(24, 16, 10, 0.22)');
    grad.addColorStop(1.0, 'rgba(24, 16, 10, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Soft top/bottom feather so the shadow never has hard vertical ends
    const vFade = ctx.createLinearGradient(0, 0, 0, h);
    vFade.addColorStop(0.0, 'rgba(0, 0, 0, 1)');
    vFade.addColorStop(0.06, 'rgba(0, 0, 0, 0)');
    vFade.addColorStop(0.94, 'rgba(0, 0, 0, 0)');
    vFade.addColorStop(1.0, 'rgba(0, 0, 0, 1)');
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = vFade;
    ctx.fillRect(0, 0, w, h);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Animated 3D turning page leaf with asymmetric corner-lead paper curl,
 * gravity sag, cushioned landing settle, velocity-aware drag momentum,
 * and a dynamic sweeping cast-shadow plane across the open spread.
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

  private readonly shadowGeo: THREE.PlaneGeometry;
  private readonly shadowTex: THREE.CanvasTexture;
  private readonly shadowMat: THREE.MeshBasicMaterial;
  private readonly shadowMesh: THREE.Mesh;

  private frontTexture: THREE.CanvasTexture | null = null;
  private backTexture: THREE.CanvasTexture | null = null;
  private readonly blankCanvas: HTMLCanvasElement;

  private active = false;
  private dragging = false;
  private direction: TurnDirection = 'forward';
  private progress = 0;
  private spineZ = 0.04;
  private isDarkPages = false;

  // Velocity tracking for momentum-aware drag release
  private dragVelocity = 0;
  private lastDragProgress = 0;
  private lastDragTime = 0;

  // Animation state
  private animStartProgress = 0;
  private animTargetProgress = 1;
  private animElapsed = 0;
  private animDuration = 0.48;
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
      const rawU = (pos.getX(i) + pageWidth / 2) / pageWidth;
      this.baseU[i] = Math.max(0, Math.min(1, rawU)); // 0 at spine, 1 at outer edge
      this.baseV[i] = Math.max(-0.5, Math.min(0.5, pos.getY(i) / pageHeight)); // -0.5 to +0.5
    }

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

    // Dynamic sweeping shadow plane gliding over the spread underneath the turning leaf
    this.shadowGeo = new THREE.PlaneGeometry(pageWidth * 0.88, pageHeight * 1.01);
    this.shadowTex = createSweepShadowTexture();
    this.shadowMat = new THREE.MeshBasicMaterial({
      map: this.shadowTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.shadowMesh = new THREE.Mesh(this.shadowGeo, this.shadowMat);
    this.shadowMesh.renderOrder = 2;

    this.group.add(this.shadowMesh, this.frontMesh, this.backMesh);
    this.applyAtmosphere(DEFAULT_ATMOSPHERE);
  }

  get isActive(): boolean {
    return this.active;
  }

  get isDragging(): boolean {
    return this.dragging;
  }

  applyAtmosphere(settings: AtmosphereSettings): void {
    this.isDarkPages = Boolean(settings.darkPages);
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
      this.frontTexture = this.makeTexture(frontCanvas ?? this.blankCanvas);
      this.backTexture = this.makeTexture(backCanvas ?? this.blankCanvas);
    } else {
      this.backTexture = this.makeTexture(frontCanvas ?? this.blankCanvas);
      this.frontTexture = this.makeTexture(backCanvas ?? this.blankCanvas);
    }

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
    // Asymmetric curl envelope: peaks slightly before midpoint as paper lifts, then cushions down
    const curlEnv = Math.sin(Math.pow(t, 0.92) * Math.PI);
    const lagSign = this.direction === 'forward' ? -1 : 1;

    const pos = this.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const u = Math.max(0, Math.min(1, this.baseU[i]));
      const v = this.baseV[i];
      const r = u * this.pageWidth;

      // Subtle thumb-lifted corner-lead flex (~8-10% along lower-outer corner)
      const lowerWeight = Math.pow(Math.max(0, 0.5 - v), 1.35);
      const cornerLead = lowerWeight * 0.24 * curlEnv * u;

      // Asymmetric paper bend: outer portion lags gracefully behind spine rotation
      const bendLag = curlEnv * 0.52 * Math.pow(u, 1.75);
      const localAngle = Math.max(0, Math.min(Math.PI, theta + lagSign * (bendLag - cornerLead)));

      // Blend resting gutter arch into elevated page-turn arc + subtle mid-flight gravity sag
      const arch = (1 - curlEnv * 0.68) * computeGutterArch(u);
      const lift = curlEnv * Math.sin(u * Math.PI) * 0.068;
      const gravitySag = -0.024 * curlEnv * u * u * Math.sin(theta);

      const x = r * Math.cos(localAngle);
      const y = v * this.pageHeight + gravitySag * 0.35;
      const z = this.spineZ + r * Math.sin(localAngle) + arch + lift + gravitySag;

      pos.setXYZ(i, x, y, z);
    }

    pos.needsUpdate = true;
    this.geometry.computeVertexNormals();

    // Update dynamic sweeping shadow plane underneath the turning leaf
    const shadowAlpha = curlEnv * (this.isDarkPages ? 0.36 : 0.62);
    this.shadowMat.opacity = shadowAlpha;
    const shadowCenterX = Math.cos(theta) * this.pageWidth * 0.44 + lagSign * 0.08 * curlEnv;
    this.shadowMesh.position.set(shadowCenterX, 0, this.spineZ + 0.066);
    this.shadowMesh.scale.set(0.45 + 0.65 * curlEnv, 1, 1);
  }

  turn(
    direction: TurnDirection,
    frontCanvas: HTMLCanvasElement | null,
    backCanvas: HTMLCanvasElement | null,
    durationMs = 490,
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
    this.animDuration = Math.max(0.16, durationMs / 1000);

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
    this.dragVelocity = 0;
    this.lastDragProgress = 0.01;
    this.lastDragTime = performance.now();
    this.deform(this.progress);
    this.group.visible = true;
  }

  updateDrag(progress: number): void {
    if (!this.active || !this.dragging) return;
    const clamped = Math.max(0.005, Math.min(0.995, progress));
    const now = performance.now();
    const dt = Math.max(0.004, (now - this.lastDragTime) / 1000);
    const instVel = (clamped - this.lastDragProgress) / dt;
    this.dragVelocity = this.dragVelocity * 0.55 + instVel * 0.45;
    this.lastDragProgress = clamped;
    this.lastDragTime = now;

    this.progress = clamped;
    this.deform(this.progress);
  }

  endDrag(): Promise<boolean> {
    if (!this.active || !this.dragging) {
      return Promise.resolve(false);
    }
    this.dragging = false;

    // Velocity-aware momentum: a crisp flick completes even before 40%
    const flickForward = this.dragVelocity > 1.15 && this.progress >= 0.16;
    const flickBack = this.dragVelocity < -1.15 && this.progress <= 0.82;
    const willComplete = flickBack ? false : flickForward || this.progress >= 0.4;

    this.animStartProgress = this.progress;
    this.animTargetProgress = willComplete ? 1 : 0;
    this.animElapsed = 0;
    const remaining = Math.abs(this.animTargetProgress - this.animStartProgress);
    const speedBoost = Math.min(2.2, 1 + Math.abs(this.dragVelocity) * 0.35);
    this.animDuration = Math.max(0.15, Math.min(0.46, (remaining * 0.46) / speedBoost));

    return new Promise<boolean>((resolve) => {
      this.animResolve = resolve;
    });
  }

  update(dt: number): void {
    if (!this.active || this.dragging) return;

    const clampedDt = Math.min(dt, 0.05);
    this.animElapsed += clampedDt;
    const rawT = Math.min(1, this.animElapsed / this.animDuration);
    const eased = easePaperTurn(rawT);
    this.progress =
      this.animStartProgress + (this.animTargetProgress - this.animStartProgress) * eased;

    this.deform(this.progress);

    if (rawT >= 1) {
      const completed = this.animTargetProgress >= 0.5;
      this.active = false;
      this.shadowMat.opacity = 0;
      this.group.visible = false;
      const resolve = this.animResolve;
      this.animResolve = null;
      resolve?.(completed);
    }
  }

  cancel(): void {
    this.active = false;
    this.dragging = false;
    this.shadowMat.opacity = 0;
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
    this.shadowGeo.dispose();
    this.shadowTex.dispose();
    this.shadowMat.dispose();
  }
}
