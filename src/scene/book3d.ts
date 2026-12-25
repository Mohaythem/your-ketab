import * as THREE from 'three';
import {
  bandPicture,
  BINDINGS,
  bindingKind,
  clamp,
  getBookLook,
  type BookLook,
} from './stamping';
import {
  createCoverTexture,
  createSpineTexture,
  getLeatherBumpTexture,
  hashString,
  mulberry32,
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
  // Exact Sparrr physical dimensions in centimetres (for 1:1 stamping & spine curve)
  thicknessCm: number;
  heightCm: number;
  widthCm: number;
  roundCm: number;
  arcCm: number;
}

const CM_TO_WORLD = 0.0285;
const SPINE_NS = 24;

// French groove parameters in cm (from reference book3d.js)
const GROOVE_DEPTH_CM = 0.11;
const GROOVE_AT_CM = 0.36;
const GROOVE_WIDTH_CM = 0.17;

function grooveDipCm(arcDistCm: number): number {
  const t = (arcDistCm - GROOVE_AT_CM) / GROOVE_WIDTH_CM;
  return GROOVE_DEPTH_CM * Math.exp(-t * t);
}

/**
 * Computes Sparrr-faithful hardcover book dimensions in cm and shelf world units.
 */
export function computeBookDimensions(book: BookLike): BookDimensions {
  const rand = mulberry32(hashString(`dim:${book.id}`));
  const pages = clamp(Number(book.pageCount) || 200, 20, 1200);
  const aspect = clamp(Number(book.aspect) > 0 ? Number(book.aspect) : 0.7, 0.52, 0.92);

  // Reference book3d.js proportions (cm) with gentle organic per-book height variation
  let Hp = 22.6 + (rand() - 0.5) * 2.8;
  let Wp = Hp * aspect;
  if (Wp > 17.4) {
    Wp = 17.4;
    Hp = Wp / aspect;
  }
  const ov = 0.36; // board overhang beyond leaves (cm)
  const bt = 0.2; // board thickness (cm)
  const jb = 0.3; // half joint gap (cm)
  const tp = clamp(0.55 + pages * 0.0082, 0.9, 5.6); // text block thickness (cm)

  const heightCm = clamp(Hp + 2 * ov, 19.6, 26.2);
  const widthCm = clamp(Wp + ov - jb, 13.5, 19.0);
  const thicknessCm = clamp(tp + 2 * bt, 1.5, 6.0);
  const roundCm = clamp(0.11 * tp + 0.1, 0.12, 0.52);

  // Compute outer spine arc length (cm) across the rounded back + French grooves
  const halfT = thicknessCm / 2;
  let arcCm = 0;
  let prevX = -halfT;
  let prevZ = 0;
  for (let i = 1; i <= SPINE_NS; i++) {
    const theta = -Math.PI / 2 + (i / SPINE_NS) * Math.PI;
    const x = Math.sin(theta) * halfT;
    const z = Math.cos(theta) * roundCm;
    arcCm += Math.hypot(x - prevX, z - prevZ);
    prevX = x;
    prevZ = z;
  }

  const thickness = clamp(thicknessCm * CM_TO_WORLD, 0.044, 0.172);
  const height = clamp(heightCm * CM_TO_WORLD, 0.56, 0.76);
  const depth = clamp(widthCm * CM_TO_WORLD, 0.39, 0.55);

  return {
    thickness,
    height,
    depth,
    thicknessCm,
    heightCm,
    widthCm,
    roundCm,
    arcCm: Math.max(thicknessCm, arcCm),
  };
}

/**
 * Enhances a MeshStandardMaterial carrying a Sparrr `stamped()` RGBA DataTexture:
 * - Gold/copper foil (`map.a > 0` + warm gold hue) becomes metallic (`metalness ~0.82`, `roughness 0.24`)
 * - Blind-pressed & pigmented ink impressions flatten grain (`roughness 0.55`)
 * - Unstamped cloth/leather keeps its full tactile roughness and bump.
 */
function applyStampedFoilShader(mat: THREE.MeshStandardMaterial): void {
  mat.customProgramCacheKey = () => 'sparrr-stamped-foil-v1';
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `
        float sparrrStamp = diffuseColor.a;
        float sparrrMetal = sparrrStamp
          * smoothstep(0.18, 0.32, diffuseColor.r)
          * step(diffuseColor.g * 1.2, diffuseColor.r)
          * step(diffuseColor.b * 1.5, diffuseColor.g);
        diffuseColor.a = 1.0;
        #include <roughnessmap_fragment>
        roughnessFactor = mix(mix(roughnessFactor, 0.55, sparrrStamp), 0.24, sparrrMetal);
        `,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        /* glsl */ `
        #include <metalnessmap_fragment>
        metalnessFactor = max(metalnessFactor, sparrrMetal * 0.82);
        `,
      );
  };
}

/**
 * Builds a rounded hardcover spine mesh with French grooves along the board joints,
 * rolled head & tail caps, arc-length UVs (zero lettering stretch), and vertex-color
 * ambient occlusion in the French grooves (matching reference `spineOcclusion`).
 */
function createRoundedSpineGeometry(
  thickness: number,
  height: number,
  archDepth: number,
  thicknessCm: number,
  arcCm: number,
): THREE.BufferGeometry {
  const halfT = thickness / 2;
  const capRadius = Math.min(0.0045, thickness * 0.08);
  const yBot = capRadius;
  const yTop = height - capRadius;

  // Profile rows from tail cap -> bottom -> top -> head cap
  const rows: Array<{ y: number; zOff: number; v: number; capOcc: number }> = [
    { y: 0, zOff: -capRadius * 0.85, v: 0.0, capOcc: 0.1 },
    { y: yBot * 0.5, zOff: -capRadius * 0.22, v: 0.015, capOcc: 0.03 },
    { y: yBot, zOff: 0, v: 0.03, capOcc: 0 },
    { y: yTop, zOff: 0, v: 0.97, capOcc: 0 },
    { y: height - capRadius * 0.5, zOff: -capRadius * 0.22, v: 0.985, capOcc: 0.03 },
    { y: height, zOff: -capRadius * 0.85, v: 1.0, capOcc: 0.1 },
  ];

  // Cross-section points from -halfT (left) to +halfT (right)
  const xs: number[] = [];
  const zs: number[] = [];
  const arcDist: number[] = [0];
  for (let i = 0; i <= SPINE_NS; i++) {
    const theta = -Math.PI / 2 + (i / SPINE_NS) * Math.PI;
    const x = Math.sin(theta) * halfT;
    const z = Math.cos(theta) * archDepth;
    xs.push(x);
    zs.push(z);
    if (i > 0) {
      arcDist.push(arcDist[i - 1] + Math.hypot(x - xs[i - 1], z - zs[i - 1]));
    }
  }
  const totalArc = arcDist[SPINE_NS] || 1;
  const worldPerCm = thickness / Math.max(thicknessCm, 0.5);

  // Apply subtle French groove dip near both board joints (reference book3d.js)
  const grooveOcc: number[] = [];
  for (let i = 0; i <= SPINE_NS; i++) {
    const u = arcDist[i] / totalArc;
    const sCm = u * arcCm;
    const sEndCm = Math.min(sCm, arcCm - sCm);
    const dipCm = grooveDipCm(sEndCm);
    const dipWorld = dipCm * worldPerCm * 0.55;
    // Dip inward along the spine normal (mostly -Z near center, slightly inward in X near joints)
    const theta = -Math.PI / 2 + (i / SPINE_NS) * Math.PI;
    zs[i] -= Math.cos(theta) * dipWorld;
    xs[i] -= Math.sin(theta) * dipWorld * 0.35;
    const g = (sEndCm - GROOVE_AT_CM) / GROOVE_WIDTH_CM;
    grooveOcc.push(0.11 * Math.exp(-g * g));
  }

  const cols = SPINE_NS + 1;
  const pos: number[] = [];
  const uv: number[] = [];
  const colors: number[] = [];
  const idx: number[] = [];

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    for (let i = 0; i <= SPINE_NS; i++) {
      const u = arcDist[i] / totalArc;
      pos.push(xs[i], row.y, zs[i] + row.zOff);
      uv.push(u, row.v);
      const keep = clamp(1 - grooveOcc[i] - row.capOcc, 0.72, 1);
      colors.push(keep, keep, keep);
    }
  }

  for (let r = 0; r < rows.length - 1; r++) {
    for (let i = 0; i < SPINE_NS; i++) {
      const a = r * cols + i;
      const b = a + 1;
      const c = (r + 1) * cols + i;
      const d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Realistic 3D hardcover book with front & back boards, curved spine with French grooves,
 * die-stamped foil/blind artwork, real cloth/leather grain, woven silk headbands,
 * recessed page block with real edges texture, and smooth spring-damped states.
 */
export class Book3D {
  readonly group: THREE.Group;
  readonly dimensions: BookDimensions;
  look: BookLook;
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
    this.look = getBookLook(book);
    this.group = new THREE.Group();
    this.group.name = `book-${book.id}`;

    this.buildGeometry(shared);
  }

  /**
   * Rebuilds stamped cover/spine textures and cloth/leather materials live in place
   * while preserving this book's position, rotation, and selection/hover state.
   */
  rebuildLook(shared: BookSharedResources): void {
    this.look = getBookLook(this.book);
    while (this.group.children.length > 0) {
      this.group.remove(this.group.children[0]);
    }
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.ownedTextures) t.dispose();
    this.geometries.length = 0;
    this.materials.length = 0;
    this.ownedTextures.length = 0;
    this.highlightMaterials.length = 0;
    this.buildGeometry(shared);
  }

  get id(): string {
    return this.book.id;
  }

  get visualState(): BookVisualState {
    return this.state;
  }

  private buildGeometry(shared: BookSharedResources): void {
    const { thickness, height, depth, thicknessCm, heightCm, widthCm, roundCm, arcCm } = this.dimensions;
    const boardThick = Math.min(0.0062, thickness * 0.13);
    const halfT = thickness / 2;
    const halfD = depth / 2;

    const kind = bindingKind(this.look);
    const bindingSpec = BINDINGS[kind];
    const bindingBumpMap = kind === 'leather' ? getLeatherBumpTexture() : shared.clothBumpMap;
    const baseBumpScale = kind === 'leather' ? 0.0048 : 0.004;

    const clothColor = new THREE.Color(this.look.cloth);
    const spineTex = createSpineTexture(
      this.book,
      {
        thickness,
        height,
        depth,
        arcCm,
        heightCm,
        faceCm: thicknessCm,
        widthCm,
      },
      this.look,
    );
    const coverTex = createCoverTexture(this.book, { widthCm, heightCm }, this.look);
    this.ownedTextures.push(spineTex, coverTex);

    const clothMat = new THREE.MeshStandardMaterial({
      color: clothColor,
      roughness: bindingSpec.rough,
      metalness: kind === 'leather' ? 0.06 : 0.03,
      bumpMap: bindingBumpMap,
      bumpScale: baseBumpScale,
    });

    const coverMat = new THREE.MeshStandardMaterial({
      map: coverTex,
      roughness: bindingSpec.rough,
      metalness: kind === 'leather' ? 0.06 : 0.03,
      bumpMap: bindingBumpMap,
      bumpScale: baseBumpScale * 0.85,
    });
    applyStampedFoilShader(coverMat);

    const spineMat = new THREE.MeshStandardMaterial({
      map: spineTex,
      roughness: bindingSpec.rough,
      metalness: kind === 'leather' ? 0.06 : 0.03,
      bumpMap: bindingBumpMap,
      bumpScale: baseBumpScale * 0.9,
      vertexColors: true,
    });
    applyStampedFoilShader(spineMat);

    const pageEdgeMat = new THREE.MeshStandardMaterial({
      map: shared.pageEdgesMap,
      color: '#f3ebda',
      roughness: 0.9,
      metalness: 0.0,
    });

    // Two-color woven silk headband (ivory + deepened binding cloth, matching reference book3d.js)
    const deepCloth = clothColor.clone().multiplyScalar(0.22);
    const headbandTex = bandPicture('#ebe3cd', '#' + deepCloth.getHexString());
    const headbandMat = new THREE.MeshStandardMaterial({
      map: headbandTex,
      roughness: 0.5,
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

    // Curved / rounded spine with French grooves & rolled caps wrapping smoothly across +Z
    const archDepth = clamp(roundCm * CM_TO_WORLD * 1.15, 0.008, halfT * 0.55);
    const spineGeo = createRoundedSpineGeometry(thickness, height, archDepth, thicknessCm, arcCm);
    this.geometries.push(spineGeo);

    const spineMesh = new THREE.Mesh(spineGeo, spineMat);
    spineMesh.position.set(0, 0, halfD - 0.001);
    this.tagMesh(spineMesh);
    this.group.add(spineMesh);

    // Recessed cream page block inside the boards (mapped with real edges.webp)
    const pageW = Math.max(0.012, thickness - boardThick * 2 - 0.002);
    const pageH = height - 0.018;
    const pageD = depth - 0.016;
    const pageGeo = new THREE.BoxGeometry(pageW, pageH, pageD);
    this.geometries.push(pageGeo);

    const pageBlock = new THREE.Mesh(pageGeo, pageEdgeMat);
    pageBlock.position.set(0, height / 2, -0.006);
    this.tagMesh(pageBlock);
    this.group.add(pageBlock);

    // Woven silk headbands tucked in the hollow at head & tail of the spine
    const bandGeo = new THREE.CylinderGeometry(0.0042, 0.0042, pageW * 0.94, 10);
    bandGeo.rotateZ(Math.PI / 2);
    this.geometries.push(bandGeo);

    const topBand = new THREE.Mesh(bandGeo, headbandMat);
    topBand.position.set(0, height - 0.011, halfD - 0.008);
    this.tagMesh(topBand);
    this.group.add(topBand);

    const bottomBand = new THREE.Mesh(bandGeo, headbandMat);
    bottomBand.position.set(0, 0.011, halfD - 0.008);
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
    const nextLook = getBookLook(next);
    return (
      this.book.title !== next.title ||
      this.book.author !== next.author ||
      this.book.pageCount !== next.pageCount ||
      this.book.spineColor !== next.spineColor ||
      this.book.coverData !== next.coverData ||
      this.book.aspect !== next.aspect ||
      this.book.rtl !== next.rtl ||
      this.book.format !== next.format ||
      this.look.cloth !== nextLook.cloth ||
      this.look.material !== nextLook.material ||
      this.look.spineStyle !== nextLook.spineStyle ||
      this.look.accent !== nextLook.accent ||
      this.look.ink !== nextLook.ink
    );
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.ownedTextures) t.dispose();
  }
}
