import * as THREE from 'three';
import type { Book } from '../bridge';
import { Book3D, type BookSharedResources } from './book3d';
import type { BoardStyleId } from './paper-presets';
import { onBookLookChange } from './stamping';
import {
  createClothBumpTexture,
  createOakTextures,
  createPageEdgesTexture,
  hashString,
  mulberry32,
  type BookLike,
} from './textures';

const PLANK_WIDTH = 12.0;
const PLANK_HEIGHT = 0.068;
const GLASS_HEIGHT = 0.022;
const PLANK_DEPTH = 0.76;
const PLANK_Z = -0.27;
const PLANK_Z0 = PLANK_Z - PLANK_DEPTH / 2; // -0.65: flush with the plaster wall
const PLANK_Z1 = PLANK_Z + PLANK_DEPTH / 2; // +0.11: front edge
const OAK_REPEAT_X = 1.72; // matches reference OAK_LONG/depth ratio (~2.25)
const OAK_EDGE_V = 64 / 576; // share of public/assets/oak.webp showing the front edge
const USABLE_WIDTH = 2.76;
const TOP_ROW_Y = -0.18;
const ROW_HEIGHT = 0.98;
const MIN_SHELF_ROWS = 2;

/**
 * Builds an architectural shelf board cross-section along X (matching reference shelfdeco.js):
 * flat top at y = 0, eased front upper & lower arrises, flat underside at y = -thickness.
 * UVs map oak.webp top grain to v in [OAK_EDGE_V..1] and front edge grain to [0..OAK_EDGE_V].
 */
function buildBoardGeometry(
  width: number,
  thickness: number,
  z0: number,
  z1: number,
  radius: number,
): THREE.BufferGeometry {
  const pts: Array<[number, number, number, number, number]> = [[z0, 0, 0, 1, 1]];
  const arc = (cz: number, cy: number, from: number, v0: number, v1: number) => {
    for (let i = 0; i <= 5; i++) {
      const a = from + (i / 5) * (Math.PI / 2);
      pts.push([
        cz + radius * Math.sin(a),
        cy + radius * Math.cos(a),
        Math.sin(a),
        Math.cos(a),
        v0 + ((v1 - v0) * i) / 5,
      ]);
    }
  };
  const soft = (OAK_EDGE_V * radius) / Math.max(thickness, 1e-4);
  arc(z1 - radius, -radius, 0, OAK_EDGE_V + soft * 0.3, OAK_EDGE_V - soft);
  arc(z1 - radius, -thickness + radius, Math.PI / 2, soft, 0);
  pts.push([z0, -thickness, 0, -1, 0.9]);

  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];

  pts.forEach(([z, y, nz, ny, v], i) => {
    for (const x of [-width / 2, width / 2]) {
      pos.push(x, y, z);
      nor.push(0, ny, nz);
      uv.push(x / OAK_REPEAT_X, v);
    }
    if (i > 0) {
      idx.push(2 * i - 2, 2 * i, 2 * i - 1, 2 * i - 1, 2 * i, 2 * i + 1);
    }
  });

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  return geo;
}

/**
 * Creates the green-edge glass lip gradient texture matching reference shelfdeco.js.
 */
function createGlassEdgeTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 32;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createLinearGradient(0, 0, 0, 32);
  const stops: Array<[number, string]> = [
    [0, '#f2fffa'],
    [0.1, '#cfe9de'],
    [0.2, '#6fa593'],
    [0.5, '#4d8a76'],
    [0.8, '#7db09f'],
    [0.92, '#bfe0d3'],
    [1, '#e9fbf4'],
  ];
  for (const [at, tone] of stops) {
    grad.addColorStop(at, tone);
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 4, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Creates a soft vertical ambient-occlusion shadow gradient cast by each plank onto the wall below.
 */
function createWallShadowTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 64;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createLinearGradient(0, 0, 0, 64);
  grad.addColorStop(0.0, 'rgba(24, 18, 12, 0.26)');
  grad.addColorStop(0.18, 'rgba(24, 18, 12, 0.14)');
  grad.addColorStop(0.55, 'rgba(24, 18, 12, 0.04)');
  grad.addColorStop(1.0, 'rgba(24, 18, 12, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 4, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

interface PlankRowObjects {
  plank: THREE.Mesh;
  glassLip: THREE.Mesh;
  brackets: THREE.Mesh[];
  wallShadow: THREE.Mesh;
}

/**
 * Multi-row 3D wooden bookshelf managing oak/painted/glass planks, bookends,
 * left-to-right Book3D layout, raycasting, and smooth vertical scrolling.
 */
export class Shelf3D {
  readonly group: THREE.Group;

  private readonly booksGroup: THREE.Group;
  private readonly planksGroup: THREE.Group;
  private readonly bookendsGroup: THREE.Group;

  private readonly oakTextures: { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture };
  private loadedOakTexture: THREE.Texture | null = null;
  private readonly glassEdgeTexture: THREE.CanvasTexture | null;
  private readonly wallShadowTexture: THREE.CanvasTexture | null;

  private readonly oakMaterial: THREE.MeshStandardMaterial;
  private readonly paintedMaterial: THREE.MeshStandardMaterial;
  private readonly glassMaterial: THREE.MeshStandardMaterial;
  private readonly glassLipMaterial: THREE.MeshStandardMaterial;
  private readonly brassBracketMaterial: THREE.MeshStandardMaterial;
  private readonly bookendMaterial: THREE.MeshStandardMaterial;
  private readonly wallShadowMaterial: THREE.MeshBasicMaterial;

  private readonly woodPlankGeometry: THREE.BufferGeometry;
  private readonly glassPlankGeometry: THREE.BufferGeometry;
  private readonly glassLipGeometry: THREE.PlaneGeometry;
  private readonly glassBracketGeometry: THREE.BoxGeometry;
  private readonly wallShadowGeometry: THREE.PlaneGeometry;
  private readonly bookendBaseGeo: THREE.BoxGeometry;
  private readonly bookendWallGeo: THREE.BoxGeometry;
  private readonly sharedBookResources: BookSharedResources;
  private readonly unsubscribeBookLook: () => void;

  private readonly bookMap = new Map<string, Book3D>();
  private orderedBooks: Book3D[] = [];
  private plankRows: PlankRowObjects[] = [];
  private boardStyle: BoardStyleId = 'oak';
  private darkTheme = false;
  private disposed = false;

  private hoveredId: string | null = null;
  private selectedId: string | null = null;

  private usedRowCount = 1;
  private plankRowCount = 0;
  private scrollY = 0;
  private targetScrollY = 0;
  private maxScrollY = 0;

  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'bookshelf';

    this.planksGroup = new THREE.Group();
    this.booksGroup = new THREE.Group();
    this.bookendsGroup = new THREE.Group();
    this.group.add(this.planksGroup, this.bookendsGroup, this.booksGroup);

    // Procedural fallback oak texture immediately available (also safe in Vitest/jsdom)
    this.oakTextures = createOakTextures(101);
    this.oakMaterial = new THREE.MeshStandardMaterial({
      map: this.oakTextures.map,
      bumpMap: this.oakTextures.bumpMap,
      bumpScale: 0.0022,
      roughness: 0.46,
      metalness: 0.03,
    });
    this.loadOakWebpTexture();

    this.paintedMaterial = new THREE.MeshStandardMaterial({
      color: '#dcd8cc',
      bumpMap: this.oakTextures.bumpMap,
      bumpScale: 0.0012,
      roughness: 0.52,
      metalness: 0.02,
    });

    this.glassMaterial = new THREE.MeshStandardMaterial({
      color: '#d9ece4',
      roughness: 0.18,
      metalness: 0.08,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });

    this.glassEdgeTexture = createGlassEdgeTexture();
    this.glassLipMaterial = new THREE.MeshStandardMaterial({
      map: this.glassEdgeTexture ?? undefined,
      color: this.glassEdgeTexture ? '#ffffff' : '#6fa593',
      roughness: 0.2,
      metalness: 0.06,
      transparent: true,
      opacity: 0.94,
    });

    this.brassBracketMaterial = new THREE.MeshStandardMaterial({
      color: '#c79a4e',
      roughness: 0.3,
      metalness: 0.85,
    });

    this.bookendMaterial = new THREE.MeshStandardMaterial({
      color: '#463b32',
      roughness: 0.42,
      metalness: 0.58,
    });

    this.wallShadowTexture = createWallShadowTexture();
    this.wallShadowMaterial = new THREE.MeshBasicMaterial({
      map: this.wallShadowTexture ?? undefined,
      color: '#000000',
      transparent: true,
      opacity: this.wallShadowTexture ? 1.0 : 0.0,
      depthWrite: false,
    });

    this.woodPlankGeometry = buildBoardGeometry(
      PLANK_WIDTH,
      PLANK_HEIGHT,
      PLANK_Z0,
      PLANK_Z1,
      0.0045,
    );
    this.glassPlankGeometry = buildBoardGeometry(
      PLANK_WIDTH,
      GLASS_HEIGHT,
      PLANK_Z0,
      PLANK_Z1,
      0.0026,
    );
    this.glassLipGeometry = new THREE.PlaneGeometry(PLANK_WIDTH, GLASS_HEIGHT);
    this.glassBracketGeometry = new THREE.BoxGeometry(0.024, 0.095, PLANK_DEPTH * 0.78);
    this.wallShadowGeometry = new THREE.PlaneGeometry(PLANK_WIDTH, 0.19);
    this.bookendBaseGeo = new THREE.BoxGeometry(0.105, 0.007, 0.22);
    this.bookendWallGeo = new THREE.BoxGeometry(0.009, 0.21, 0.22);

    this.sharedBookResources = {
      clothBumpMap: createClothBumpTexture(),
      pageEdgesMap: createPageEdgesTexture(),
    };

    this.unsubscribeBookLook = onBookLookChange((bookId) => {
      if (this.disposed) return;
      const book3d = this.bookMap.get(bookId);
      if (book3d) {
        book3d.rebuildLook(this.sharedBookResources);
      }
    });

    this.ensurePlankRows(MIN_SHELF_ROWS);
  }

  /**
   * Loads the reference quarter-sawn oak texture (/assets/oak.webp) via THREE.TextureLoader
   * with graceful fallback to procedural oak textures in headless/jsdom test environments.
   */
  private loadOakWebpTexture(): void {
    if (typeof window === 'undefined' || typeof Image === 'undefined') return;
    try {
      const loader = new THREE.TextureLoader();
      loader.load(
        '/assets/oak.webp',
        (tex) => {
          if (this.disposed) {
            tex.dispose();
            return;
          }
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.wrapS = THREE.RepeatWrapping;
          tex.wrapT = THREE.ClampToEdgeWrapping;
          tex.anisotropy = 8;
          tex.needsUpdate = true;
          this.loadedOakTexture = tex;
          this.oakMaterial.map = tex;
          this.oakMaterial.needsUpdate = true;
        },
        undefined,
        () => {
          // Keep procedural oak fallback silently
        },
      );
    } catch {
      // Keep procedural oak fallback silently in jsdom/non-DOM environments
    }
  }

  get selectedBook(): Book | null {
    if (!this.selectedId) return null;
    return this.bookMap.get(this.selectedId)?.book ?? null;
  }

  get hoveredBook(): Book | null {
    if (!this.hoveredId) return null;
    return this.bookMap.get(this.hoveredId)?.book ?? null;
  }

  get canScroll(): boolean {
    return this.maxScrollY > 0.001;
  }

  getBoardStyle(): BoardStyleId {
    return this.boardStyle;
  }

  /**
   * Adapts the painted plank tone (light plaster vs dark room wall) matching reference shelfdeco.js.
   */
  setDarkTheme(dark: boolean): void {
    this.darkTheme = Boolean(dark);
    this.paintedMaterial.color.set(this.darkTheme ? '#26241f' : '#dcd8cc');
    this.wallShadowMaterial.opacity = this.wallShadowTexture
      ? this.darkTheme
        ? 0.55
        : 1.0
      : 0.0;
  }

  /**
   * Switches the shelf plank material and visibility ('oak' | 'painted' | 'glass' | 'none').
   */
  setBoardStyle(style: BoardStyleId): void {
    const valid: BoardStyleId =
      style === 'oak' || style === 'painted' || style === 'glass' || style === 'none'
        ? style
        : 'oak';
    this.boardStyle = valid;
    this.applyBoardStyleToPlanks();
  }

  private applyBoardStyleToPlanks(): void {
    const isNone = this.boardStyle === 'none';
    this.planksGroup.visible = !isNone;
    this.bookendsGroup.visible = !isNone;
    if (isNone) return;

    const isGlass = this.boardStyle === 'glass';
    const mat =
      this.boardStyle === 'oak'
        ? this.oakMaterial
        : this.boardStyle === 'painted'
          ? this.paintedMaterial
          : this.glassMaterial;

    this.bookendMaterial.color.set(isGlass ? '#c79a4e' : '#463b32');
    this.bookendMaterial.metalness = isGlass ? 0.78 : 0.58;
    this.bookendMaterial.roughness = isGlass ? 0.3 : 0.42;

    for (let r = 0; r < this.plankRows.length; r++) {
      const rowTopY = TOP_ROW_Y - r * ROW_HEIGHT;
      const rowObj = this.plankRows[r];
      const { plank, glassLip, brackets, wallShadow } = rowObj;

      plank.geometry = isGlass ? this.glassPlankGeometry : this.woodPlankGeometry;
      plank.material = mat;
      plank.position.set(0, rowTopY, 0);
      plank.castShadow = !isGlass;
      plank.receiveShadow = !isGlass;
      plank.renderOrder = isGlass ? 2 : 0;

      glassLip.visible = isGlass;
      glassLip.position.set(0, rowTopY - GLASS_HEIGHT / 2, PLANK_Z1 + 0.0012);

      for (const b of brackets) {
        b.visible = isGlass;
        b.position.y = rowTopY - GLASS_HEIGHT - 0.0475;
      }

      wallShadow.visible = !isGlass && Boolean(this.wallShadowTexture);
      wallShadow.position.set(0, rowTopY - PLANK_HEIGHT - 0.095, PLANK_Z0 + 0.003);
    }
  }

  /**
   * Updates the books displayed on the shelf, reusing unchanged Book3D meshes
   * and smoothly laying out books left-to-right across rows.
   */
  setBooks(books: Book[]): void {
    const incomingIds = new Set(books.map((b) => b.id));

    // Remove books that are no longer present
    for (const [id, existing] of this.bookMap.entries()) {
      if (!incomingIds.has(id)) {
        this.booksGroup.remove(existing.group);
        existing.dispose();
        this.bookMap.delete(id);
        if (this.hoveredId === id) this.hoveredId = null;
        if (this.selectedId === id) this.selectedId = null;
      }
    }

    const nextOrdered: Book3D[] = [];
    for (const rawBook of books) {
      const book = rawBook as BookLike;
      let instance = this.bookMap.get(book.id);
      const isNew = !instance;

      if (instance && instance.needsRebuild(book)) {
        const prevPos = instance.group.position.clone();
        const prevRot = instance.group.rotation.clone();
        this.booksGroup.remove(instance.group);
        instance.dispose();
        instance = new Book3D(book, this.sharedBookResources);
        instance.group.position.copy(prevPos);
        instance.group.rotation.copy(prevRot);
        this.bookMap.set(book.id, instance);
        this.booksGroup.add(instance.group);
      } else if (!instance) {
        instance = new Book3D(book, this.sharedBookResources);
        this.bookMap.set(book.id, instance);
        this.booksGroup.add(instance.group);
      } else {
        instance.book = book;
      }

      if (isNew) {
        instance.group.userData.justCreated = true;
      }
      nextOrdered.push(instance);
    }

    this.orderedBooks = nextOrdered;
    this.layoutBooks();
    this.syncBookStates();
  }

  private layoutBooks(): void {
    this.clearBookends();

    const startX = -USABLE_WIDTH / 2;
    const endX = USABLE_WIDTH / 2;
    let row = 0;
    let cursorX = startX;
    const rowEndPositions: Array<{ row: number; x: number }> = [];

    for (const book3d of this.orderedBooks) {
      const { thickness, depth } = book3d.dimensions;
      const rand = mulberry32(hashString(`layout:${book3d.id}`));
      const gap = 0.014 + rand() * 0.008;

      if (cursorX > startX && cursorX + thickness > endX) {
        rowEndPositions.push({ row, x: cursorX });
        row += 1;
        cursorX = startX;
      }

      const centerX = cursorX + thickness / 2;
      const rowTopY = TOP_ROW_Y - row * ROW_HEIGHT;
      // Align spines near the front third of the oak plank with slight natural variation
      const zJitter = (rand() - 0.5) * 0.024;
      const centerZ = PLANK_Z1 - 0.095 - depth / 2 + zJitter;
      const leanZ = (rand() - 0.5) * 0.014;
      const yawY = (rand() - 0.5) * 0.022;

      const snap = Boolean(book3d.group.userData.justCreated);
      book3d.group.userData.justCreated = false;
      book3d.setRestTransform(centerX, rowTopY, centerZ, leanZ, yawY, snap);

      cursorX += thickness + gap;
    }

    if (this.orderedBooks.length > 0) {
      rowEndPositions.push({ row, x: cursorX });
    }

    // Place subtle matte-bronze bookends at the right end of partially filled rows
    for (const { row: r, x } of rowEndPositions) {
      if (x + 0.12 <= endX + 0.14) {
        this.addBookend(x + 0.014, TOP_ROW_Y - r * ROW_HEIGHT);
      }
    }

    this.usedRowCount = this.orderedBooks.length === 0 ? 1 : row + 1;
    const neededPlanks = Math.max(MIN_SHELF_ROWS, this.usedRowCount);
    this.ensurePlankRows(neededPlanks);

    this.maxScrollY = Math.max(0, (this.usedRowCount - 1) * ROW_HEIGHT);
    this.targetScrollY = Math.max(0, Math.min(this.maxScrollY, this.targetScrollY));
  }

  private ensurePlankRows(count: number): void {
    if (count === this.plankRowCount) return;

    while (this.planksGroup.children.length > 0) {
      this.planksGroup.remove(this.planksGroup.children[0]);
    }
    this.plankRows = [];

    for (let r = 0; r < count; r++) {
      const rowTopY = TOP_ROW_Y - r * ROW_HEIGHT;

      const plank = new THREE.Mesh(this.woodPlankGeometry, this.oakMaterial);
      plank.position.set(0, rowTopY, 0);
      plank.castShadow = true;
      plank.receiveShadow = true;
      this.planksGroup.add(plank);

      const glassLip = new THREE.Mesh(this.glassLipGeometry, this.glassLipMaterial);
      glassLip.position.set(0, rowTopY - GLASS_HEIGHT / 2, PLANK_Z1 + 0.0012);
      glassLip.renderOrder = 3;
      glassLip.visible = false;
      this.planksGroup.add(glassLip);

      const brackets: THREE.Mesh[] = [];
      for (const bx of [-1.18, 1.18]) {
        const bracket = new THREE.Mesh(this.glassBracketGeometry, this.brassBracketMaterial);
        bracket.position.set(bx, rowTopY - GLASS_HEIGHT - 0.0475, PLANK_Z0 + PLANK_DEPTH * 0.44);
        bracket.castShadow = true;
        bracket.receiveShadow = true;
        bracket.visible = false;
        this.planksGroup.add(bracket);
        brackets.push(bracket);
      }

      const wallShadow = new THREE.Mesh(this.wallShadowGeometry, this.wallShadowMaterial);
      wallShadow.position.set(0, rowTopY - PLANK_HEIGHT - 0.095, PLANK_Z0 + 0.003);
      wallShadow.renderOrder = -1;
      this.planksGroup.add(wallShadow);

      this.plankRows.push({ plank, glassLip, brackets, wallShadow });
    }

    this.plankRowCount = count;
    this.applyBoardStyleToPlanks();
  }

  private clearBookends(): void {
    while (this.bookendsGroup.children.length > 0) {
      this.bookendsGroup.remove(this.bookendsGroup.children[0]);
    }
  }

  private addBookend(x: number, rowTopY: number): void {
    const holder = new THREE.Group();
    const wall = new THREE.Mesh(this.bookendWallGeo, this.bookendMaterial);
    wall.position.set(0, 0.105, -0.17);
    wall.castShadow = true;
    wall.receiveShadow = true;

    const base = new THREE.Mesh(this.bookendBaseGeo, this.bookendMaterial);
    base.position.set(0.052, 0.0035, -0.17);
    base.castShadow = true;
    base.receiveShadow = true;

    holder.add(wall, base);
    holder.position.set(x, rowTopY, 0);
    this.bookendsGroup.add(holder);
  }

  /**
   * Scrolls the bookshelf vertically when multiple rows exist.
   */
  scrollBy(deltaY: number): void {
    if (this.maxScrollY <= 0) return;
    this.targetScrollY = Math.max(
      0,
      Math.min(this.maxScrollY, this.targetScrollY + deltaY * 0.0018),
    );
  }

  /**
   * Selects a book by id (or null to return all books to the shelf).
   */
  selectBook(id: string | null): Book | null {
    const validId = id && this.bookMap.has(id) ? id : null;
    this.selectedId = validId;
    this.syncBookStates();
    return this.selectedBook;
  }

  /**
   * Raycasts against all books on the shelf and returns the hit Book (or null).
   */
  pickBook(raycaster: THREE.Raycaster): Book | null {
    const hits = raycaster.intersectObjects(this.booksGroup.children, true);
    for (const hit of hits) {
      const bookId = hit.object.userData.bookId as string | undefined;
      if (bookId && this.bookMap.has(bookId)) {
        return this.bookMap.get(bookId)!.book;
      }
    }
    return null;
  }

  /**
   * Updates hover state from the current raycaster.
   * Returns { changed, book } so Stage can update cursor and notify listeners.
   */
  updateHover(raycaster: THREE.Raycaster): { changed: boolean; book: Book | null } {
    const hit = this.pickBook(raycaster);
    const nextId = hit ? hit.id : null;
    if (nextId === this.hoveredId) {
      return { changed: false, book: hit };
    }
    this.hoveredId = nextId;
    this.syncBookStates();
    return { changed: true, book: hit };
  }

  clearHover(): boolean {
    if (this.hoveredId === null) return false;
    this.hoveredId = null;
    this.syncBookStates();
    return true;
  }

  private syncBookStates(): void {
    let hoveredIndex = -1;
    for (let i = 0; i < this.orderedBooks.length; i++) {
      const book3d = this.orderedBooks[i];
      book3d.setNeighborNudge(0);
      if (book3d.id === this.selectedId) {
        book3d.setState('selected');
      } else if (book3d.id === this.hoveredId) {
        book3d.setState('hover');
        hoveredIndex = i;
      } else {
        book3d.setState('idle');
      }
    }

    // Gently part immediate left & right neighbors on the same oak shelf row
    if (hoveredIndex >= 0) {
      const hoveredBook = this.orderedBooks[hoveredIndex];
      const leftNeighbor = hoveredIndex > 0 ? this.orderedBooks[hoveredIndex - 1] : null;
      const rightNeighbor =
        hoveredIndex + 1 < this.orderedBooks.length ? this.orderedBooks[hoveredIndex + 1] : null;

      if (
        leftNeighbor &&
        leftNeighbor.id !== this.selectedId &&
        Math.abs(leftNeighbor.restPosition.y - hoveredBook.restPosition.y) < 0.05
      ) {
        leftNeighbor.setNeighborNudge(-1);
      }
      if (
        rightNeighbor &&
        rightNeighbor.id !== this.selectedId &&
        Math.abs(rightNeighbor.restPosition.y - hoveredBook.restPosition.y) < 0.05
      ) {
        rightNeighbor.setNeighborNudge(1);
      }
    }
  }

  /**
   * Advances smooth scrolling and per-book animations.
   */
  update(dt: number): void {
    const clampedDt = Math.min(dt, 0.05);
    const scrollAlpha = 1 - Math.exp(-10 * clampedDt);
    this.scrollY += (this.targetScrollY - this.scrollY) * scrollAlpha;
    this.group.position.y = this.scrollY;

    for (const book3d of this.orderedBooks) {
      if (book3d.id === this.selectedId) {
        // Keep the selected book framed in world-space slightly left of center
        // so it shines alongside the right-side Book Inspector drawer.
        const worldShowcaseY = -0.19 - (book3d.dimensions.height - 0.66) * 0.4;
        book3d.setSelectedTarget(-0.42, worldShowcaseY - this.scrollY, 1.65);
      }
      book3d.update(clampedDt);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.unsubscribeBookLook();
    for (const book3d of this.bookMap.values()) {
      book3d.dispose();
    }
    this.bookMap.clear();
    this.orderedBooks = [];

    this.woodPlankGeometry.dispose();
    this.glassPlankGeometry.dispose();
    this.glassLipGeometry.dispose();
    this.glassBracketGeometry.dispose();
    this.wallShadowGeometry.dispose();
    this.bookendBaseGeo.dispose();
    this.bookendWallGeo.dispose();

    this.oakMaterial.dispose();
    this.paintedMaterial.dispose();
    this.glassMaterial.dispose();
    this.glassLipMaterial.dispose();
    this.brassBracketMaterial.dispose();
    this.bookendMaterial.dispose();
    this.wallShadowMaterial.dispose();

    this.oakTextures.map.dispose();
    this.oakTextures.bumpMap.dispose();
    this.loadedOakTexture?.dispose();
    this.glassEdgeTexture?.dispose();
    this.wallShadowTexture?.dispose();
    this.sharedBookResources.clothBumpMap.dispose();
    this.sharedBookResources.pageEdgesMap.dispose();
  }
}
