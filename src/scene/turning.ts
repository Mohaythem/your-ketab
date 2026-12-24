import * as THREE from 'three';
import { computeGutterArch } from './openbook';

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
 * Animated 3D turning page leaf with curved paper curl deformation.
 * Supports both programmatic page turns and interactive pointer drag-to-turn.
 */
export class PageTurner {
  readonly group: THREE.Group;

  private readonly pageWidth: number;
  private readonly pageHeight: number;
  private readonly maxAnisotropy: number;

  private readonly geometry: THREE.BufferGeometry;
  private readonly baseU: Float32Array;
  private readonly baseV: Float32Array;

  private readonly frontMat: THREE.MeshStandardMaterial;
  private readonly backMat: THREE.MeshStandardMaterial;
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

  constructor(pageWidth: number, pageHeight: number, maxAnisotropy = 8) {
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
    const colors = new Float32Array(pos.count * 3);

    for (let i = 0; i < pos.count; i++) {
      const u = (pos.getX(i) + pageWidth / 2) / pageWidth; // 0 at spine, 1 at outer edge
      const v = pos.getY(i) / pageHeight; // -0.5 to +0.5
      this.baseU[i] = u;
      this.baseV[i] = v;

      // Subtle gutter crease darkening near the spine edge
      const gutterT = Math.min(1, u / 0.14);
      const shade = 0.8 + 0.2 * (gutterT * (2 - gutterT));
      colors[i * 3] = shade;
      colors[i * 3 + 1] = shade * 0.992;
      colors[i * 3 + 2] = shade * 0.98;
    }
    this.geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    this.frontMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.86,
      metalness: 0.0,
      side: THREE.FrontSide,
      vertexColors: true,
    });

    this.backMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.86,
      metalness: 0.0,
      side: THREE.BackSide,
      vertexColors: true,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });

    this.frontMesh = new THREE.Mesh(this.geometry, this.frontMat);
    this.frontMesh.castShadow = true;
    this.frontMesh.receiveShadow = true;

    this.backMesh = new THREE.Mesh(this.geometry, this.backMat);
    this.backMesh.castShadow = false;
    this.backMesh.receiveShadow = true;

    this.group.add(this.frontMesh, this.backMesh);
  }

  get isActive(): boolean {
    return this.active;
  }

  get isDragging(): boolean {
    return this.dragging;
  }

  private makeTexture(canvas: HTMLCanvasElement, flipHorizontal: boolean): THREE.CanvasTexture {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.maxAnisotropy;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    if (flipHorizontal) {
      tex.wrapS = THREE.RepeatWrapping;
      tex.repeat.x = -1;
      tex.offset.x = 1;
    }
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

    // FrontSide is visible when theta = 0 (right side); BackSide is visible when theta = PI (left side).
    if (direction === 'forward') {
      // Starting on right (frontCanvas), landing on left (backCanvas)
      this.frontTexture = this.makeTexture(frontCanvas ?? this.blankCanvas, false);
      this.backTexture = this.makeTexture(backCanvas ?? this.blankCanvas, true);
    } else {
      // Starting on left (frontCanvas), landing on right (backCanvas)
      this.backTexture = this.makeTexture(frontCanvas ?? this.blankCanvas, true);
      this.frontTexture = this.makeTexture(backCanvas ?? this.blankCanvas, false);
    }

    this.frontMat.map = this.frontTexture;
    this.frontMat.needsUpdate = true;
    this.backMat.map = this.backTexture;
    this.backMat.needsUpdate = true;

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

      // Natural paper lag/curl: outer edge trails slightly behind spine rotation
      const cornerLead = (0.5 - v) * 0.08 * curlEnv * u;
      const localAngle = theta + lagSign * (curlEnv * 0.44 * u * u - cornerLead);

      // Blend from resting gutter arch into elevated page-turn arc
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

  /**
   * Runs a smooth programmatic page turn from 0 -> 1.
   */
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

  /**
   * Begins an interactive pointer drag-to-turn gesture.
   */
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

  /**
   * Updates the interactive drag progress (0 to 1).
   */
  updateDrag(progress: number): void {
    if (!this.active || !this.dragging) return;
    this.progress = Math.max(0.005, Math.min(0.995, progress));
    this.deform(this.progress);
  }

  /**
   * Releases an interactive drag: completes the turn if past 40%, otherwise snaps back.
   */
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

  /**
   * Advances any in-flight programmatic or post-drag snap animation.
   */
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

  /**
   * Immediately cancels any active turn and hides the leaf.
   */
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
