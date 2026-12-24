import * as THREE from 'three';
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
 * Builds a subdivided page plane with a natural gutter curve rising out of the spine crease
 * and subtle center-fold vertex shading.
 */
function createCurvedPageGeometry(
  pageWidth: number,
  pageHeight: number,
  side: 'left' | 'right',
): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(pageWidth, pageHeight, PAGE_SEGMENTS_X, 1);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);

  for (let i = 0; i < pos.count; i++) {
    const localX = pos.getX(i); // [-pageWidth/2, +pageWidth/2]
    // Normalized distance from the spine (0 at spine, 1 at outer fore-edge)
    const u =
      side === 'right'
        ? (localX + pageWidth / 2) / pageWidth
        : (pageWidth / 2 - localX) / pageWidth;

    const z = computeGutterArch(u);
    pos.setZ(i, z);

    // Subtle warm center-fold gutter shadow near u = 0
    const gutterT = Math.min(1, u / 0.16);
    const shade = 0.78 + 0.22 * (gutterT * (2 - gutterT));
    colors[i * 3] = shade;
    colors[i * 3 + 1] = shade * 0.992;
    colors[i * 3 + 2] = shade * 0.98;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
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
    // Very subtle warm paper border vignette
    const grad = ctx.createRadialGradient(
      width * 0.5,
      height * 0.5,
      width * 0.15,
      width * 0.5,
      height * 0.5,
      height * 0.7,
    );
    grad.addColorStop(0, 'rgba(255, 252, 245, 0)');
    grad.addColorStop(1, 'rgba(190, 174, 146, 0.14)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
  }
  return canvas;
}

/**
 * Realistic 3D open hardcover book resting on a warm oak reading desk,
 * with dynamic left/right cream page stacks and curved gutter-shaded pages.
 */
export class OpenBook3D {
  readonly group: THREE.Group;
  readonly bookGroup: THREE.Group;
  readonly dimensions: OpenBookDimensions;

  readonly leftPageMesh: THREE.Mesh;
  readonly rightPageMesh: THREE.Mesh;

  private readonly leftStackMesh: THREE.Mesh;
  private readonly rightStackMesh: THREE.Mesh;

  private readonly leftPageMat: THREE.MeshStandardMaterial;
  private readonly rightPageMat: THREE.MeshStandardMaterial;

  private leftTexture: THREE.CanvasTexture | null = null;
  private rightTexture: THREE.CanvasTexture | null = null;
  private readonly blankCanvas: HTMLCanvasElement;

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly ownedTextures: THREE.Texture[] = [];

  private readonly maxAnisotropy: number;
  private currentProgress = 0;

  constructor(book: BookLike, pageAspect: number, maxAnisotropy = 8) {
    this.maxAnisotropy = maxAnisotropy;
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

    const stackMat = new THREE.MeshStandardMaterial({
      map: pageEdgesTex,
      color: '#f4ecdb',
      roughness: 0.9,
      metalness: 0.0,
    });

    this.leftPageMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.88,
      metalness: 0.0,
      vertexColors: true,
    });

    this.rightPageMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.88,
      metalness: 0.0,
      vertexColors: true,
    });

    this.materials.push(boardMat, spineCradleMat, stackMat, this.leftPageMat, this.rightPageMat);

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

    // Dynamic cream page stacks (unit Z thickness, scaled dynamically in updateStacks)
    const stackGeo = new THREE.BoxGeometry(pageWidth - 0.008, pageHeight - 0.008, 1);
    this.geometries.push(stackGeo);

    this.leftStackMesh = new THREE.Mesh(stackGeo, stackMat);
    this.leftStackMesh.castShadow = true;
    this.leftStackMesh.receiveShadow = true;
    this.bookGroup.add(this.leftStackMesh);

    this.rightStackMesh = new THREE.Mesh(stackGeo, stackMat);
    this.rightStackMesh.castShadow = true;
    this.rightStackMesh.receiveShadow = true;
    this.bookGroup.add(this.rightStackMesh);

    // Curved left & right page meshes
    const leftPageGeo = createCurvedPageGeometry(pageWidth, pageHeight, 'left');
    const rightPageGeo = createCurvedPageGeometry(pageWidth, pageHeight, 'right');
    this.geometries.push(leftPageGeo, rightPageGeo);

    this.leftPageMesh = new THREE.Mesh(leftPageGeo, this.leftPageMat);
    this.leftPageMesh.position.set(-pageWidth / 2, 0, 0);
    this.leftPageMesh.receiveShadow = true;
    this.leftPageMesh.userData.pageSide = 'left';
    this.bookGroup.add(this.leftPageMesh);

    this.rightPageMesh = new THREE.Mesh(rightPageGeo, this.rightPageMat);
    this.rightPageMesh.position.set(pageWidth / 2, 0, 0);
    this.rightPageMesh.receiveShadow = true;
    this.rightPageMesh.userData.pageSide = 'right';
    this.bookGroup.add(this.rightPageMesh);

    this.updateStacks(0);
  }

  private createPageTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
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
    const leftT = Math.max(0.008, total * (0.08 + 0.92 * p));
    const rightT = Math.max(0.008, total * (0.08 + 0.92 * (1 - p)));

    const halfW = this.dimensions.pageWidth / 2;

    this.leftStackMesh.scale.set(1, 1, leftT);
    this.leftStackMesh.position.set(-halfW - 0.004, 0, leftT / 2);

    this.rightStackMesh.scale.set(1, 1, rightT);
    this.rightStackMesh.position.set(halfW + 0.004, 0, rightT / 2);

    // Seat curved pages cleanly atop their respective stacks
    this.leftPageMesh.position.z = leftT + 0.001;
    this.rightPageMesh.position.z = rightT + 0.001;
  }

  /**
   * Returns the Z coordinate at the center spine crease where the turning leaf hinges.
   */
  getSpineTopZ(): number {
    return Math.max(this.leftPageMesh.position.z, this.rightPageMesh.position.z) + 0.002;
  }

  /**
   * Updates only the left static page texture (used during backward page turns).
   */
  setLeftCanvas(canvas: HTMLCanvasElement | null): void {
    const prev = this.leftTexture;
    this.leftTexture = this.createPageTexture(canvas ?? this.blankCanvas);
    this.leftPageMat.map = this.leftTexture;
    this.leftPageMat.needsUpdate = true;
    prev?.dispose();
  }

  /**
   * Updates only the right static page texture (used during forward page turns).
   */
  setRightCanvas(canvas: HTMLCanvasElement | null): void {
    const prev = this.rightTexture;
    this.rightTexture = this.createPageTexture(canvas ?? this.blankCanvas);
    this.rightPageMat.map = this.rightTexture;
    this.rightPageMat.needsUpdate = true;
    prev?.dispose();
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

  getProgress(): number {
    return this.currentProgress;
  }

  dispose(): void {
    this.leftTexture?.dispose();
    this.rightTexture?.dispose();
    this.leftTexture = null;
    this.rightTexture = null;

    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.ownedTextures) t.dispose();
  }
}
