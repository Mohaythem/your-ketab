import * as THREE from 'three';
import {
  createCoverTexture,
  createSpineTexture,
  hashString,
  mulberry32,
  resolveSpineColor,
  type BookLike,
} from './textures';

export type BookVisualState = 'idle' | 'hover' | 'selected';

export interface BookSharedResources {
  clothBumpMap: THREE.CanvasTexture;
  pageEdgesMap: THREE.CanvasTexture;
}

export interface BookDimensions {
  thickness: number;
  height: number;
  depth: number;
}

/**
 * Computes realistic hardcover book dimensions from pageCount, aspect, and subtle per-book variation.
 */
export function computeBookDimensions(book: BookLike): BookDimensions {
  const rand = mulberry32(hashString(`dim:${book.id}`));

  // Thickness scales naturally with page count: ~50p -> 0.048, 300p -> 0.095, 800+p -> 0.16
  const pages = Math.max(20, Math.min(1200, Number(book.pageCount) || 200));
  const normPages = Math.max(0, Math.min(1, (pages - 30) / 820));
  const thickness = 0.044 + Math.pow(normPages, 0.78) * 0.122;

  // Natural height variation so the shelf looks organic & alive
  const aspect = Number(book.aspect) > 0 ? Math.max(0.55, Math.min(0.9, Number(book.aspect))) : 0.68;
  const heightVariation = (rand() - 0.5) * 0.11;
  const aspectHeightOffset = (0.72 - aspect) * 0.14;
  const height = Math.max(0.56, Math.min(0.77, 0.665 + heightVariation + aspectHeightOffset));

  // Depth (cover width) proportional to height * aspect, clamped to sit comfortably on the plank
  const depth = Math.max(0.39, Math.min(0.55, height * aspect));

  return { thickness, height, depth };
}

/**
 * Realistic 3D hardcover book with front & back boards, curved spine,
 * recessed cream page block, and smooth animated states (idle / hover / selected).
 */
export class Book3D {
  readonly group: THREE.Group;
  readonly dimensions: BookDimensions;
  book: BookLike;

  readonly restPosition = new THREE.Vector3();
  readonly restRotation = new THREE.Euler();

  private readonly targetPosition = new THREE.Vector3();
  private readonly targetRotation = new THREE.Euler();
  private readonly selectedPosition = new THREE.Vector3();

  // Tactile spring velocities for weighted hover, selection, and neighbor nudge
  private readonly velPosition = new THREE.Vector3();
  private velRotX = 0;
  private velRotY = 0;
  private velRotZ = 0;

  private state: BookVisualState = 'idle';
  private neighborNudge: -1 | 0 | 1 = 0;
  private hoverMix = 0;

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly ownedTextures: THREE.Texture[] = [];
  private readonly highlightMaterials: THREE.MeshStandardMaterial[] = [];

  constructor(book: BookLike, shared: BookSharedResources) {
    this.book = book;
    this.dimensions = computeBookDimensions(book);
    this.group = new THREE.Group();
    this.group.name = `book-${book.id}`;

    this.buildGeometry(shared);
  }

  get id(): string {
    return this.book.id;
  }

  get visualState(): BookVisualState {
    return this.state;
  }

  private buildGeometry(shared: BookSharedResources): void {
    const { thickness, height, depth } = this.dimensions;
    const boardThick = Math.min(0.0085, thickness * 0.14);
    const halfT = thickness / 2;
    const halfD = depth / 2;
    const spineColor = resolveSpineColor(this.book);

    const spineTex = createSpineTexture(this.book, this.dimensions);
    const coverTex = createCoverTexture(this.book);
    this.ownedTextures.push(spineTex, coverTex);

    const clothMat = new THREE.MeshStandardMaterial({
      color: spineColor,
      roughness: 0.78,
      metalness: 0.04,
      bumpMap: shared.clothBumpMap,
      bumpScale: 0.0035,
    });

    const coverMat = new THREE.MeshStandardMaterial({
      map: coverTex,
      roughness: 0.62,
      metalness: 0.04,
      bumpMap: shared.clothBumpMap,
      bumpScale: 0.0022,
    });

    const spineMat = new THREE.MeshStandardMaterial({
      map: spineTex,
      roughness: 0.68,
      metalness: 0.06,
      bumpMap: shared.clothBumpMap,
      bumpScale: 0.0028,
    });

    const pageEdgeMat = new THREE.MeshStandardMaterial({
      map: shared.pageEdgesMap,
      color: '#f7f1e3',
      roughness: 0.92,
      metalness: 0.0,
    });

    const headbandMat = new THREE.MeshStandardMaterial({
      color: '#d4b886',
      roughness: 0.85,
      metalness: 0.05,
    });

    this.materials.push(clothMat, coverMat, spineMat, pageEdgeMat, headbandMat);
    this.highlightMaterials.push(clothMat, coverMat, spineMat);

    // Front and back boards (LTR: front is +X; RTL: front is -X)
    const boardGeo = new THREE.BoxGeometry(boardThick, height, depth);
    this.geometries.push(boardGeo);

    const rightBoardMats = this.book.rtl
      ? [clothMat, clothMat, clothMat, clothMat, clothMat, clothMat]
      : [coverMat, clothMat, clothMat, clothMat, clothMat, clothMat];
    const leftBoardMats = this.book.rtl
      ? [clothMat, coverMat, clothMat, clothMat, clothMat, clothMat]
      : [clothMat, clothMat, clothMat, clothMat, clothMat, clothMat];

    const rightBoard = new THREE.Mesh(boardGeo, rightBoardMats);
    rightBoard.position.set(halfT - boardThick / 2, height / 2, 0);
    this.tagMesh(rightBoard);
    this.group.add(rightBoard);

    const leftBoard = new THREE.Mesh(boardGeo, leftBoardMats);
    leftBoard.position.set(-halfT + boardThick / 2, height / 2, 0);
    this.tagMesh(leftBoard);
    this.group.add(leftBoard);

    // Curved / rounded spine wrapping smoothly across +Z
    const spineRadius = halfT;
    const spineGeo = new THREE.CylinderGeometry(
      spineRadius,
      spineRadius,
      height,
      16,
      1,
      false,
      -Math.PI / 2,
      Math.PI,
    );
    this.geometries.push(spineGeo);

    const spineMesh = new THREE.Mesh(spineGeo, [spineMat, clothMat, clothMat]);
    // Gentle elliptical arch so the spine looks naturally rounded without bulging too far
    const archDepthScale = Math.min(0.45, Math.max(0.24, 0.022 / Math.max(spineRadius, 0.02)));
    spineMesh.scale.set(1, 1, archDepthScale);
    spineMesh.position.set(0, height / 2, halfD - 0.001);
    this.tagMesh(spineMesh);
    this.group.add(spineMesh);

    // Recessed cream page block inside the boards
    const pageW = Math.max(0.012, thickness - boardThick * 2 - 0.002);
    const pageH = height - 0.016;
    const pageD = depth - 0.014;
    const pageGeo = new THREE.BoxGeometry(pageW, pageH, pageD);
    this.geometries.push(pageGeo);

    const pageBlock = new THREE.Mesh(pageGeo, pageEdgeMat);
    pageBlock.position.set(0, height / 2, -0.005);
    this.tagMesh(pageBlock);
    this.group.add(pageBlock);

    // Subtle woven headband strips at top & bottom of the spine
    const bandGeo = new THREE.BoxGeometry(pageW * 0.96, 0.008, 0.014);
    this.geometries.push(bandGeo);

    const topBand = new THREE.Mesh(bandGeo, headbandMat);
    topBand.position.set(0, height - 0.011, halfD - 0.009);
    this.tagMesh(topBand);
    this.group.add(topBand);

    const bottomBand = new THREE.Mesh(bandGeo, headbandMat);
    bottomBand.position.set(0, 0.011, halfD - 0.009);
    this.tagMesh(bottomBand);
    this.group.add(bottomBand);
  }

  private tagMesh(mesh: THREE.Mesh): void {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.bookId = this.book.id;
  }

  setRestTransform(x: number, y: number, z: number, leanZ = 0, yawY = 0, snap = false): void {
    this.restPosition.set(x, y, z);
    this.restRotation.set(0, yawY, leanZ);
    if (snap) {
      this.group.position.copy(this.restPosition);
      this.group.rotation.copy(this.restRotation);
      this.velPosition.set(0, 0, 0);
      this.velRotX = 0;
      this.velRotY = 0;
      this.velRotZ = 0;
    }
  }

  setSelectedTarget(x: number, y: number, z: number): void {
    this.selectedPosition.set(x, y, z);
  }

  setState(next: BookVisualState): void {
    this.state = next;
  }

  /**
   * Gently parts immediate left (-1) or right (+1) neighbor books when an adjacent book is hovered.
   */
  setNeighborNudge(dir: -1 | 0 | 1): void {
    this.neighborNudge = dir;
  }

  /**
   * Frame-rate-independent spring-damped animation update.
   */
  update(dt: number): void {
    const clampedDt = Math.min(dt, 0.05);
    const rtlSign = this.book.rtl ? -1 : 1;

    if (this.state === 'selected') {
      this.targetPosition.copy(this.selectedPosition);
      this.targetRotation.set(-0.05, -0.42 * Math.PI * rtlSign, 0.02 * rtlSign);
    } else if (this.state === 'hover') {
      this.targetPosition.set(
        this.restPosition.x,
        this.restPosition.y + 0.018,
        this.restPosition.z + 0.155,
      );
      this.targetRotation.set(
        -0.048,
        this.restRotation.y - 0.08 * rtlSign,
        this.restRotation.z,
      );
    } else {
      const nudgeX = this.neighborNudge * 0.016;
      const nudgeTiltZ = -this.neighborNudge * 0.026; // ~1.5° outward lean
      this.targetPosition.set(
        this.restPosition.x + nudgeX,
        this.restPosition.y,
        this.restPosition.z,
      );
      this.targetRotation.set(
        this.restRotation.x,
        this.restRotation.y,
        this.restRotation.z + nudgeTiltZ,
      );
    }

    // Critically-damped spring integration (smooth, physically weighted, zero oscillation)
    const omega = this.state === 'selected' ? 11.5 : 14.5;
    const damping = 2 * omega;

    const ax = omega * omega * (this.targetPosition.x - this.group.position.x) - damping * this.velPosition.x;
    const ay = omega * omega * (this.targetPosition.y - this.group.position.y) - damping * this.velPosition.y;
    const az = omega * omega * (this.targetPosition.z - this.group.position.z) - damping * this.velPosition.z;
    this.velPosition.x += ax * clampedDt;
    this.velPosition.y += ay * clampedDt;
    this.velPosition.z += az * clampedDt;
    this.group.position.x += this.velPosition.x * clampedDt;
    this.group.position.y += this.velPosition.y * clampedDt;
    this.group.position.z += this.velPosition.z * clampedDt;

    const arx = omega * omega * (this.targetRotation.x - this.group.rotation.x) - damping * this.velRotX;
    const ary = omega * omega * (this.targetRotation.y - this.group.rotation.y) - damping * this.velRotY;
    const arz = omega * omega * (this.targetRotation.z - this.group.rotation.z) - damping * this.velRotZ;
    this.velRotX += arx * clampedDt;
    this.velRotY += ary * clampedDt;
    this.velRotZ += arz * clampedDt;
    this.group.rotation.x += this.velRotX * clampedDt;
    this.group.rotation.y += this.velRotY * clampedDt;
    this.group.rotation.z += this.velRotZ * clampedDt;

    // Subtle warm emissive lift on hover
    const hoverAlpha = 1 - Math.exp(-11 * clampedDt);
    const targetHover = this.state === 'hover' ? 1 : 0;
    this.hoverMix += (targetHover - this.hoverMix) * hoverAlpha;
    const emissiveIntensity = this.hoverMix * 0.08;
    for (const mat of this.highlightMaterials) {
      mat.emissive.setRGB(emissiveIntensity, emissiveIntensity * 0.92, emissiveIntensity * 0.78);
    }
  }

  /**
   * Checks whether visual properties that require rebuilding textures/geometry changed.
   */
  needsRebuild(next: BookLike): boolean {
    return (
      this.book.title !== next.title ||
      this.book.author !== next.author ||
      this.book.pageCount !== next.pageCount ||
      this.book.spineColor !== next.spineColor ||
      this.book.coverData !== next.coverData ||
      this.book.aspect !== next.aspect ||
      this.book.rtl !== next.rtl ||
      this.book.format !== next.format
    );
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.ownedTextures) t.dispose();
  }
}
