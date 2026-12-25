import * as THREE from 'three';
import {
  createPaperMaterial,
  getPaperFallbackTexture,
  type PaperShaderMaterial,
} from '../shaders/paper.glsl';
import type { SelectionRect, ScreenSelectionBox } from '../reader/text-select';
import type { PaperLightUniformValues } from './lighting';
import {
  DEFAULT_ATMOSPHERE,
  PAPER_PRESETS,
  seedFromBookId,
  type AtmosphereSettings,
} from './paper-presets';
import {
  createClothBumpTexture,
  createOakTextures,
  createPageEdgesTexture,
  resolveSpineColor,
  type BookLike,
} from './textures';

export interface OpenBookDimensions {
  pageWidth: number;
  pageHeight: number;
  bookWidth: number;
  bookHeight: number;
  totalStackThickness: number;
}

const PAGE_SEGMENTS_X = 28;
const BOARD_THICKNESS = 0.022;
const BOARD_OVERHANG_X = 0.055;
const BOARD_OVERHANG_Y = 0.06;

/**
 * Natural gutter arch height as a function of normalized distance `u` (0 = spine, 1 = outer edge).
 */
export function computeGutterArch(u: number): number {
  const clamped = Math.max(0, Math.min(1, u));
  return Math.sin(Math.pow(clamped, 0.65) * Math.PI) * 0.062 + (1 - Math.exp(-clamped * 6)) * 0.014;
}

/**
 * Builds a subdivided page plane with a natural gutter curve rising out of the spine crease.
 */
function createCurvedPageGeometry(
  pageWidth: number,
  pageHeight: number,
  side: 'left' | 'right',
): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(pageWidth, pageHeight, PAGE_SEGMENTS_X, 1);
  const pos = geo.attributes.position as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    const localX = pos.getX(i); // [-pageWidth/2, +pageWidth/2]
    const u =
      side === 'right'
        ? (localX + pageWidth / 2) / pageWidth
        : (pageWidth / 2 - localX) / pageWidth;

    pos.setZ(i, computeGutterArch(u));
  }

  geo.computeVertexNormals();
  return geo;
}

function createBlankPageCanvas(width = 512, height = 720): HTMLCanvasElement {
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
 * Realistic 3D open hardcover book resting on a warm oak reading desk,
 * with dynamic left/right cream page stacks and custom GLSL curved paper pages.
 */
export class OpenBook3D {
  readonly group: THREE.Group;
  readonly bookGroup: THREE.Group;
  readonly dimensions: OpenBookDimensions;
  readonly bookSeed: number;
  readonly rtl: boolean;

  readonly leftPageMesh: THREE.Mesh;
  readonly rightPageMesh: THREE.Mesh;

  private readonly leftOverlayMesh: THREE.Mesh;
  private readonly rightOverlayMesh: THREE.Mesh;
  private readonly leftOverlayCanvas: HTMLCanvasElement;
  private readonly rightOverlayCanvas: HTMLCanvasElement;
  private readonly leftOverlayTexture: THREE.CanvasTexture;
  private readonly rightOverlayTexture: THREE.CanvasTexture;

  private readonly leftStackMesh: THREE.Mesh;
  private readonly rightStackMesh: THREE.Mesh;
  private readonly stackMat: THREE.MeshStandardMaterial;

  private readonly leftPageMat: PaperShaderMaterial;
  private readonly rightPageMat: PaperShaderMaterial;

  private leftTexture: THREE.CanvasTexture | null = null;
  private rightTexture: THREE.CanvasTexture | null = null;
  private leftBackTexture: THREE.CanvasTexture | null = null;
  private rightBackTexture: THREE.CanvasTexture | null = null;
  private readonly blankCanvas: HTMLCanvasElement;

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly ownedTextures: THREE.Texture[] = [];

  private readonly maxAnisotropy: number;
  private currentProgress = 0;

  // Smooth ~420ms intro settle-in animation
  private introActive = false;
  private introElapsed = 0;
  private readonly introDuration = 0.42;
  private readonly restPitchX = -0.075;

  constructor(book: BookLike, pageAspect: number, maxAnisotropy = 8) {
    this.maxAnisotropy = maxAnisotropy;
    this.bookSeed = seedFromBookId(book.id);
    this.rtl = Boolean(book.rtl);
    this.blankCanvas = createBlankPageCanvas();

    const safeAspect = Number.isFinite(pageAspect) && pageAspect > 0
      ? Math.max(0.56, Math.min(0.88, pageAspect))
      : 0.7;
    const pageHeight = 1.42;
    const pageWidth = pageHeight * safeAspect;
    const pages = Math.max(20, Math.min(1200, Number(book.pageCount) || 200));
    const normPages = Math.max(0, Math.min(1, (pages - 20) / 800));
    const totalStackThickness = 0.042 + Math.pow(normPages, 0.78) * 0.088;

    this.dimensions = {
      pageWidth,
      pageHeight,
      bookWidth: pageWidth * 2 + BOARD_OVERHANG_X * 2,
      bookHeight: pageHeight + BOARD_OVERHANG_Y,
      totalStackThickness,
    };

    this.group = new THREE.Group();
    this.group.name = 'open-book-stage';

    // Warm oak reading desk backdrop behind the open book
    const deskTextures = createOakTextures(303);
    deskTextures.map.repeat.set(2.5, 2.5);
    deskTextures.bumpMap.repeat.set(2.5, 2.5);
    this.ownedTextures.push(deskTextures.map, deskTextures.bumpMap);

    const deskGeo = new THREE.PlaneGeometry(16, 12);
    const deskMat = new THREE.MeshStandardMaterial({
      map: deskTextures.map,
      bumpMap: deskTextures.bumpMap,
      bumpScale: 0.006,
      color: '#d4c3ac',
      roughness: 0.76,
      metalness: 0.03,
    });
    this.geometries.push(deskGeo);
    this.materials.push(deskMat);

    const deskMesh = new THREE.Mesh(deskGeo, deskMat);
    deskMesh.position.set(0, 0, -0.055);
    deskMesh.receiveShadow = true;
    this.group.add(deskMesh);

    // Book sub-group tilted gently for tactile 3D depth while preserving razor-sharp readability
    this.bookGroup = new THREE.Group();
    this.bookGroup.name = 'open-book';
    this.bookGroup.rotation.x = -0.075;
    this.group.add(this.bookGroup);

    const clothBump = createClothBumpTexture();
    const pageEdgesTex = createPageEdgesTexture();
    this.ownedTextures.push(clothBump, pageEdgesTex);

    const coverColor = resolveSpineColor(book);
    const boardMat = new THREE.MeshStandardMaterial({
      color: coverColor,
      roughness: 0.74,
      metalness: 0.05,
      bumpMap: clothBump,
      bumpScale: 0.003,
    });

    const spineCradleMat = new THREE.MeshStandardMaterial({
      color: coverColor,
      roughness: 0.82,
      metalness: 0.04,
      bumpMap: clothBump,
      bumpScale: 0.003,
    });

    this.stackMat = new THREE.MeshStandardMaterial({
      map: pageEdgesTex,
      color: '#f4ecdb',
      roughness: 0.9,
      metalness: 0.0,
    });

    this.leftPageMat = createPaperMaterial({
      isRightPage: false,
      seed: this.bookSeed,
      pageIndex: 1,
    });

    this.rightPageMat = createPaperMaterial({
      isRightPage: true,
      seed: this.bookSeed,
      pageIndex: 2,
    });

    this.materials.push(boardMat, spineCradleMat, this.stackMat, this.leftPageMat, this.rightPageMat);

    // Hardcover front & back boards
    const boardW = pageWidth + BOARD_OVERHANG_X;
    const boardH = pageHeight + BOARD_OVERHANG_Y;
    const boardGeo = new THREE.BoxGeometry(boardW, boardH, BOARD_THICKNESS);
    this.geometries.push(boardGeo);

    const leftBoard = new THREE.Mesh(boardGeo, boardMat);
    leftBoard.position.set(-(boardW / 2 + 0.008), 0, -BOARD_THICKNESS / 2);
    leftBoard.castShadow = true;
    leftBoard.receiveShadow = true;
    this.bookGroup.add(leftBoard);

    const rightBoard = new THREE.Mesh(boardGeo, boardMat);
    rightBoard.position.set(boardW / 2 + 0.008, 0, -BOARD_THICKNESS / 2);
    rightBoard.castShadow = true;
    rightBoard.receiveShadow = true;
    this.bookGroup.add(rightBoard);

    // Spine cradle linking left & right boards
    const cradleGeo = new THREE.BoxGeometry(0.11, boardH, BOARD_THICKNESS * 0.9);
    this.geometries.push(cradleGeo);
    const cradle = new THREE.Mesh(cradleGeo, spineCradleMat);
    cradle.position.set(0, 0, -BOARD_THICKNESS * 0.72);
    cradle.castShadow = true;
    cradle.receiveShadow = true;
    this.bookGroup.add(cradle);

    // Dynamic cream page stacks
    const stackGeo = new THREE.BoxGeometry(pageWidth - 0.008, pageHeight - 0.008, 1);
    this.geometries.push(stackGeo);

    this.leftStackMesh = new THREE.Mesh(stackGeo, this.stackMat);
    this.leftStackMesh.castShadow = true;
    this.leftStackMesh.receiveShadow = true;
    this.bookGroup.add(this.leftStackMesh);

    this.rightStackMesh = new THREE.Mesh(stackGeo, this.stackMat);
    this.rightStackMesh.castShadow = true;
    this.rightStackMesh.receiveShadow = true;
    this.bookGroup.add(this.rightStackMesh);

    // Curved left & right page meshes with PaperShaderMaterial
    const leftPageGeo = createCurvedPageGeometry(pageWidth, pageHeight, 'left');
    const rightPageGeo = createCurvedPageGeometry(pageWidth, pageHeight, 'right');
    this.geometries.push(leftPageGeo, rightPageGeo);

    this.leftPageMesh = new THREE.Mesh(leftPageGeo, this.leftPageMat);
    this.leftPageMesh.position.set(-pageWidth / 2, 0, 0);
    this.leftPageMesh.userData.pageSide = 'left';
    this.bookGroup.add(this.leftPageMesh);

    this.rightPageMesh = new THREE.Mesh(rightPageGeo, this.rightPageMat);
    this.rightPageMesh.position.set(pageWidth / 2, 0, 0);
    this.rightPageMesh.userData.pageSide = 'right';
    this.bookGroup.add(this.rightPageMesh);

    // Translucent curved selection highlight overlays (independent of saved ink marks)
    this.leftOverlayCanvas = document.createElement('canvas');
    this.leftOverlayCanvas.width = 512;
    this.leftOverlayCanvas.height = 720;
    this.rightOverlayCanvas = document.createElement('canvas');
    this.rightOverlayCanvas.width = 512;
    this.rightOverlayCanvas.height = 720;

    this.leftOverlayTexture = new THREE.CanvasTexture(this.leftOverlayCanvas);
    this.leftOverlayTexture.minFilter = THREE.LinearFilter;
    this.leftOverlayTexture.magFilter = THREE.LinearFilter;
    this.rightOverlayTexture = new THREE.CanvasTexture(this.rightOverlayCanvas);
    this.rightOverlayTexture.minFilter = THREE.LinearFilter;
    this.rightOverlayTexture.magFilter = THREE.LinearFilter;
    this.ownedTextures.push(this.leftOverlayTexture, this.rightOverlayTexture);

    const leftOverlayMat = new THREE.MeshBasicMaterial({
      map: this.leftOverlayTexture,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const rightOverlayMat = new THREE.MeshBasicMaterial({
      map: this.rightOverlayTexture,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.materials.push(leftOverlayMat, rightOverlayMat);

    this.leftOverlayMesh = new THREE.Mesh(leftPageGeo, leftOverlayMat);
    this.leftOverlayMesh.position.set(-pageWidth / 2, 0, 0);
    this.leftOverlayMesh.visible = false;
    this.leftOverlayMesh.renderOrder = 2;
    this.bookGroup.add(this.leftOverlayMesh);

    this.rightOverlayMesh = new THREE.Mesh(rightPageGeo, rightOverlayMat);
    this.rightOverlayMesh.position.set(pageWidth / 2, 0, 0);
    this.rightOverlayMesh.visible = false;
    this.rightOverlayMesh.renderOrder = 2;
    this.bookGroup.add(this.rightOverlayMesh);

    this.applyAtmosphere(DEFAULT_ATMOSPHERE);
    this.updateStacks(0);
  }

  /**
   * Starts a gentle ~420ms ease-out scale & pitch settle when opening a book.
   */
  startIntro(): void {
    this.introActive = true;
    this.introElapsed = 0;
    this.bookGroup.scale.setScalar(0.94);
    this.bookGroup.rotation.x = this.restPitchX - 0.07;
    this.bookGroup.position.y = -0.045;
  }

  /**
   * Advances the intro settle animation.
   */
  update(dt: number): void {
    if (!this.introActive) return;
    this.introElapsed += Math.min(dt, 0.05);
    const t = Math.min(1, this.introElapsed / this.introDuration);
    const eased = 1 - Math.pow(1 - t, 3);

    this.bookGroup.scale.setScalar(0.94 + 0.06 * eased);
    this.bookGroup.rotation.x = this.restPitchX - 0.07 * (1 - eased);
    this.bookGroup.position.y = -0.045 * (1 - eased);

    if (t >= 1) {
      this.introActive = false;
      this.bookGroup.scale.setScalar(1);
      this.bookGroup.rotation.x = this.restPitchX;
      this.bookGroup.position.y = 0;
    }
  }

  private createPageTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
    const tex = new THREE.CanvasTexture(canvas);
    tex.anisotropy = this.maxAnisotropy;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    return tex;
  }

  private updateStacks(progress: number): void {
    const p = Math.max(0, Math.min(1, progress));
    this.currentProgress = p;
    const total = this.dimensions.totalStackThickness;
    const leftRatio = this.rtl ? 0.08 + 0.92 * (1 - p) : 0.08 + 0.92 * p;
    const rightRatio = this.rtl ? 0.08 + 0.92 * p : 0.08 + 0.92 * (1 - p);
    const leftT = Math.max(0.008, total * leftRatio);
    const rightT = Math.max(0.008, total * rightRatio);

    const halfW = this.dimensions.pageWidth / 2;

    this.leftStackMesh.scale.set(1, 1, leftT);
    this.leftStackMesh.position.set(-halfW - 0.004, 0, leftT / 2);

    this.rightStackMesh.scale.set(1, 1, rightT);
    this.rightStackMesh.position.set(halfW + 0.004, 0, rightT / 2);

    this.leftPageMesh.position.z = leftT + 0.001;
    this.rightPageMesh.position.z = rightT + 0.001;
    this.leftOverlayMesh.position.z = leftT + 0.0028;
    this.rightOverlayMesh.position.z = rightT + 0.0028;
  }

  getSpineTopZ(): number {
    return Math.max(this.leftPageMesh.position.z, this.rightPageMesh.position.z) + 0.002;
  }

  setPageNumbers(leftPage: number, rightPage: number | null): void {
    this.leftPageMat.uniforms.uPageIndex.value = leftPage;
    this.rightPageMat.uniforms.uPageIndex.value = rightPage ?? leftPage + 1;
  }

  setLeftCanvas(canvas: HTMLCanvasElement | null): void {
    const nextCanvas = canvas ?? this.blankCanvas;
    if (this.leftTexture && this.leftTexture.image === nextCanvas) {
      this.leftTexture.needsUpdate = true;
      return;
    }
    const prev = this.leftTexture;
    this.leftTexture = this.createPageTexture(nextCanvas);
    this.leftPageMat.uniforms.uFrontMap.value = this.leftTexture;
    this.leftPageMat.uniforms.uHasFront.value = 1;
    prev?.dispose();
  }

  setRightCanvas(canvas: HTMLCanvasElement | null): void {
    const nextCanvas = canvas ?? this.blankCanvas;
    if (this.rightTexture && this.rightTexture.image === nextCanvas) {
      this.rightTexture.needsUpdate = true;
      return;
    }
    const prev = this.rightTexture;
    this.rightTexture = this.createPageTexture(nextCanvas);
    this.rightPageMat.uniforms.uFrontMap.value = this.rightTexture;
    this.rightPageMat.uniforms.uHasFront.value = 1;
    prev?.dispose();
  }

  /**
   * Renders a live translucent selection highlight overlay on the left or right 3D page
   * without mutating the page's saved ink marks.
   */
  setSelectionOverlay(
    side: 'left' | 'right' | null,
    rects: readonly SelectionRect[] = [],
  ): void {
    const drawOverlay = (
      canvas: HTMLCanvasElement,
      tex: THREE.CanvasTexture,
      mesh: THREE.Mesh,
      items: readonly SelectionRect[],
    ) => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (items.length === 0) {
        mesh.visible = false;
        tex.needsUpdate = true;
        return;
      }

      const w = canvas.width;
      const h = canvas.height;
      ctx.fillStyle = 'rgba(59, 130, 246, 0.28)';
      const padX = 2.5;
      const padY = 1.5;

      for (const r of items) {
        const rx = Math.max(0, r.x0 * w - padX);
        const ry = Math.max(0, r.y0 * h - padY);
        const rw = Math.min(w - rx, (r.x1 - r.x0) * w + padX * 2);
        const rh = Math.min(h - ry, (r.y1 - r.y0) * h + padY * 2);
        const radius = Math.min(4, rw * 0.25, rh * 0.35);

        ctx.beginPath();
        ctx.roundRect(rx, ry, rw, rh, radius);
        ctx.fill();
      }

      // Subtle vertical selection end bars (Sparrr style)
      const first = items[0];
      const last = items[items.length - 1];
      ctx.fillStyle = 'rgba(37, 99, 235, 0.72)';
      ctx.fillRect(
        Math.max(0, first.x0 * w - 1.5),
        Math.max(0, first.y0 * h - padY),
        2.5,
        Math.max(4, (first.y1 - first.y0) * h + padY * 2),
      );
      ctx.fillRect(
        Math.min(w - 2.5, last.x1 * w - 1),
        Math.max(0, last.y0 * h - padY),
        2.5,
        Math.max(4, (last.y1 - last.y0) * h + padY * 2),
      );

      mesh.visible = true;
      tex.needsUpdate = true;
    };

    if (side === 'left') {
      drawOverlay(this.leftOverlayCanvas, this.leftOverlayTexture, this.leftOverlayMesh, rects);
      if (this.rightOverlayMesh.visible) {
        drawOverlay(this.rightOverlayCanvas, this.rightOverlayTexture, this.rightOverlayMesh, []);
      }
    } else if (side === 'right') {
      drawOverlay(this.rightOverlayCanvas, this.rightOverlayTexture, this.rightOverlayMesh, rects);
      if (this.leftOverlayMesh.visible) {
        drawOverlay(this.leftOverlayCanvas, this.leftOverlayTexture, this.leftOverlayMesh, []);
      }
    } else {
      if (this.leftOverlayMesh.visible) {
        drawOverlay(this.leftOverlayCanvas, this.leftOverlayTexture, this.leftOverlayMesh, []);
      }
      if (this.rightOverlayMesh.visible) {
        drawOverlay(this.rightOverlayCanvas, this.rightOverlayTexture, this.rightOverlayMesh, []);
      }
    }
  }

  /**
   * Projects a normalized top-left page UV point `(u, v)` on the curved 3D page mesh
   * back to screen pixel coordinates `(x, y)` relative to the viewport.
   */
  projectPageUvToScreen(
    side: 'left' | 'right',
    u: number,
    v: number,
    camera: THREE.Camera,
    viewportWidth: number,
    viewportHeight: number,
  ): { x: number; y: number } {
    const mesh = side === 'left' ? this.leftPageMesh : this.rightPageMesh;
    const cu = Math.max(0, Math.min(1, u));
    const cv = Math.max(0, Math.min(1, v));
    const { pageWidth, pageHeight } = this.dimensions;

    const localX = (cu - 0.5) * pageWidth;
    const localY = (0.5 - cv) * pageHeight;
    const archU = side === 'right' ? cu : 1 - cu;
    const localZ = computeGutterArch(archU) + 0.002;

    mesh.updateWorldMatrix(true, false);
    camera.updateMatrixWorld();

    const pt = new THREE.Vector3(localX, localY, localZ);
    pt.applyMatrix4(mesh.matrixWorld).project(camera);

    return {
      x: ((pt.x + 1) * 0.5) * viewportWidth,
      y: ((1 - pt.y) * 0.5) * viewportHeight,
    };
  }

  /**
   * Projects a set of normalized page selection rectangles into a screen-space bounding box.
   */
  projectSelectionBounds(
    side: 'left' | 'right',
    rects: readonly SelectionRect[],
    camera: THREE.Camera,
    viewportWidth: number,
    viewportHeight: number,
  ): ScreenSelectionBox | null {
    if (rects.length === 0) return null;
    let left = Infinity;
    let right = -Infinity;
    let top = Infinity;
    let bottom = -Infinity;

    for (const r of rects) {
      const corners: [number, number][] = [
        [r.x0, r.y0],
        [r.x1, r.y0],
        [r.x0, r.y1],
        [r.x1, r.y1],
      ];
      for (const [u, v] of corners) {
        const pt = this.projectPageUvToScreen(
          side,
          u,
          v,
          camera,
          viewportWidth,
          viewportHeight,
        );
        if (pt.x < left) left = pt.x;
        if (pt.x > right) right = pt.x;
        if (pt.y < top) top = pt.y;
        if (pt.y > bottom) bottom = pt.y;
      }
    }

    if (!Number.isFinite(left) || !Number.isFinite(top)) return null;
    return { left, right, top, bottom };
  }

  /**
   * Raycasts against the curved left & right page meshes and returns
   * normalized top-left page coordinates `(u, v)` in `[0..1, 0..1]`.
   */
  getPageHit(
    raycaster: THREE.Raycaster,
  ): { side: 'left' | 'right'; u: number; v: number } | null {
    const hits = raycaster.intersectObjects([this.leftPageMesh, this.rightPageMesh], false);
    if (hits.length === 0) return null;
    const hit = hits[0];
    const side = hit.object.userData.pageSide as 'left' | 'right' | undefined;
    const uv = hit.uv;
    if (!side || !uv) return null;
    return {
      side,
      u: Math.max(0, Math.min(1, uv.x)),
      v: Math.max(0, Math.min(1, 1 - uv.y)),
    };
  }

  /**
   * Assigns reverse-side page canvases so `uShineThrough` shows authentic faint ghost text.
   */
  setBackCanvases(
    leftBackCanvas: HTMLCanvasElement | null,
    rightBackCanvas: HTMLCanvasElement | null,
  ): void {
    const prevLeftBack = this.leftBackTexture;
    const prevRightBack = this.rightBackTexture;
    const fallback = getPaperFallbackTexture();

    if (leftBackCanvas) {
      this.leftBackTexture = this.createPageTexture(leftBackCanvas);
      this.leftPageMat.uniforms.uBackMap.value = this.leftBackTexture;
      this.leftPageMat.uniforms.uHasBack.value = 1;
    } else {
      this.leftBackTexture = null;
      this.leftPageMat.uniforms.uBackMap.value = fallback;
      this.leftPageMat.uniforms.uHasBack.value = 0;
    }

    if (rightBackCanvas) {
      this.rightBackTexture = this.createPageTexture(rightBackCanvas);
      this.rightPageMat.uniforms.uBackMap.value = this.rightBackTexture;
      this.rightPageMat.uniforms.uHasBack.value = 1;
    } else {
      this.rightBackTexture = null;
      this.rightPageMat.uniforms.uBackMap.value = fallback;
      this.rightPageMat.uniforms.uHasBack.value = 0;
    }

    prevLeftBack?.dispose();
    prevRightBack?.dispose();
  }

  /**
   * Applies crisp CanvasTextures to both pages and adjusts left/right page stack thickness.
   */
  setSpread(
    leftCanvas: HTMLCanvasElement | null,
    rightCanvas: HTMLCanvasElement | null,
    progress: number,
  ): void {
    this.setLeftCanvas(leftCanvas);
    this.setRightCanvas(rightCanvas);
    this.updateStacks(progress);
  }

  /**
   * Updates paper stock tint, fiber grain, laid lines, aging, shine-through, and darkPages.
   */
  applyAtmosphere(settings: AtmosphereSettings): void {
    const preset = PAPER_PRESETS[settings.paper] ?? PAPER_PRESETS.wove;
    const mats = [this.leftPageMat, this.rightPageMat];

    for (const mat of mats) {
      mat.uniforms.uTint.value.set(preset.tint);
      mat.uniforms.uGrain.value = preset.grain;
      mat.uniforms.uLaidLines.value = preset.laidLines;
      mat.uniforms.uAge.value = settings.aging;
      mat.uniforms.uShineThrough.value = settings.shineThrough;
      mat.uniforms.uDarkPages.value = settings.darkPages ? 1 : 0;
    }

    // Harmonize page-block edges with dark pages or chosen paper stock
    if (settings.darkPages) {
      this.stackMat.color.set('#3d3830');
    } else {
      this.stackMat.color.set(preset.tint);
    }
  }

  /**
   * Syncs live lighting (including candle/oil flicker) into both page shaders.
   */
  updateLighting(light: PaperLightUniformValues): void {
    const mats = [this.leftPageMat, this.rightPageMat];
    for (const mat of mats) {
      mat.uniforms.uLightColor.value.copy(light.lightColor);
      mat.uniforms.uLightDir.value.copy(light.lightDir);
      mat.uniforms.uAmbientColor.value.copy(light.ambientColor);
      mat.uniforms.uLightIntensity.value = light.lightIntensity;
    }
  }

  getProgress(): number {
    return this.currentProgress;
  }

  dispose(): void {
    this.leftTexture?.dispose();
    this.rightTexture?.dispose();
    this.leftBackTexture?.dispose();
    this.rightBackTexture?.dispose();
    this.leftTexture = null;
    this.rightTexture = null;
    this.leftBackTexture = null;
    this.rightBackTexture = null;

    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.ownedTextures) t.dispose();
  }
}
