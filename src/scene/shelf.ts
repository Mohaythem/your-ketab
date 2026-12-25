import * as THREE from 'three';
import type { Book } from '../bridge';
import { Book3D, type BookSharedResources } from './book3d';
import type { BoardStyleId } from './paper-presets';
import {
  createClothBumpTexture,
  createOakTextures,
  createPageEdgesTexture,
  hashString,
  mulberry32,
  type BookLike,
} from './textures';

const PLANK_WIDTH = 4.6;
const PLANK_HEIGHT = 0.095;
const PLANK_DEPTH = 0.72;
const PLANK_Z = -0.28;
const USABLE_WIDTH = 2.76;
const TOP_ROW_Y = -0.18;
const ROW_HEIGHT = 0.98;
const MIN_SHELF_ROWS = 2;

/**
 * Multi-row 3D wooden bookshelf managing oak planks, bookends,
 * left-to-right Book3D layout, raycasting, and smooth vertical scrolling.
 */
export class Shelf3D {
  readonly group: THREE.Group;

  private readonly booksGroup: THREE.Group;
  private readonly planksGroup: THREE.Group;
  private readonly bookendsGroup: THREE.Group;

  private readonly oakTextures: { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture };
  private readonly oakMaterial: THREE.MeshStandardMaterial;
  private readonly paintedMaterial: THREE.MeshStandardMaterial;
  private readonly glassMaterial: THREE.MeshStandardMaterial;
  private readonly bracketMaterial: THREE.MeshStandardMaterial;
  private readonly plankGeometry: THREE.BoxGeometry;
  private readonly shadowStripGeometry: THREE.BoxGeometry;
  private readonly bookendBaseGeo: THREE.BoxGeometry;
  private readonly bookendWallGeo: THREE.BoxGeometry;
  private readonly sharedBookResources: BookSharedResources;

  private readonly bookMap = new Map<string, Book3D>();
  private orderedBooks: Book3D[] = [];
  private plankMeshes: THREE.Mesh[] = [];
  private railMeshes: THREE.Mesh[] = [];
  private boardStyle: BoardStyleId = 'oak';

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

    this.oakTextures = createOakTextures(101);
    this.oakMaterial = new THREE.MeshStandardMaterial({
      map: this.oakTextures.map,
      bumpMap: this.oakTextures.bumpMap,
      bumpScale: 0.006,
      roughness: 0.64,
      metalness: 0.04,
    });

    this.paintedMaterial = new THREE.MeshStandardMaterial({
      color: '#dfd9cd',
      bumpMap: this.oakTextures.bumpMap,
      bumpScale: 0.002,
      roughness: 0.62,
      metalness: 0.02,
    });

    this.glassMaterial = new THREE.MeshStandardMaterial({
      color: '#d4ebe2',
      roughness: 0.16,
      metalness: 0.12,
      transparent: true,
      opacity: 0.44,
    });

    this.bracketMaterial = new THREE.MeshStandardMaterial({
      color: '#463b32',
      roughness: 0.45,
      metalness: 0.55,
    });

    this.plankGeometry = new THREE.BoxGeometry(PLANK_WIDTH, PLANK_HEIGHT, PLANK_DEPTH);
    this.shadowStripGeometry = new THREE.BoxGeometry(PLANK_WIDTH - 0.06, 0.018, 0.024);
    this.bookendBaseGeo = new THREE.BoxGeometry(0.11, 0.008, 0.24);
    this.bookendWallGeo = new THREE.BoxGeometry(0.01, 0.22, 0.24);

    this.sharedBookResources = {
      clothBumpMap: createClothBumpTexture(),
      pageEdgesMap: createPageEdgesTexture(),
    };

    this.ensurePlankRows(MIN_SHELF_ROWS);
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
    if (this.boardStyle === 'none') {
      this.planksGroup.visible = false;
      return;
    }

    this.planksGroup.visible = true;
    const isGlass = this.boardStyle === 'glass';
    const mat =
      this.boardStyle === 'oak'
        ? this.oakMaterial
        : this.boardStyle === 'painted'
          ? this.paintedMaterial
          : this.glassMaterial;

    const scaleY = isGlass ? 0.42 : 1.0;
    const effectiveHeight = PLANK_HEIGHT * scaleY;

    this.bracketMaterial.color.set(isGlass ? '#c79a4e' : '#463b32');
    this.bracketMaterial.metalness = isGlass ? 0.72 : 0.55;
    this.bracketMaterial.roughness = isGlass ? 0.32 : 0.45;

    for (let r = 0; r < this.plankMeshes.length; r++) {
      const rowTopY = TOP_ROW_Y - r * ROW_HEIGHT;
      const plank = this.plankMeshes[r];
      plank.material = mat;
      plank.scale.set(1, scaleY, 1);
      plank.position.set(0, rowTopY - effectiveHeight / 2, PLANK_Z);
      plank.castShadow = !isGlass;

      const rail = this.railMeshes[r];
      if (rail) {
        rail.position.set(
          0,
          rowTopY - effectiveHeight - 0.009,
          PLANK_Z - PLANK_DEPTH / 2 + 0.02,
        );
      }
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
      const centerZ = PLANK_Z + PLANK_DEPTH / 2 - 0.075 - depth / 2 + zJitter;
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
        this.addBookend(x + 0.012, TOP_ROW_Y - r * ROW_HEIGHT);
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
    this.plankMeshes = [];
    this.railMeshes = [];

    for (let r = 0; r < count; r++) {
      const rowTopY = TOP_ROW_Y - r * ROW_HEIGHT;
      const plank = new THREE.Mesh(this.plankGeometry, this.oakMaterial);
      plank.position.set(0, rowTopY - PLANK_HEIGHT / 2, PLANK_Z);
      plank.castShadow = true;
      plank.receiveShadow = true;
      this.planksGroup.add(plank);
      this.plankMeshes.push(plank);

      // Subtle architectural wall-mount rail beneath each plank
      const rail = new THREE.Mesh(this.shadowStripGeometry, this.bracketMaterial);
      rail.position.set(
        0,
        rowTopY - PLANK_HEIGHT - 0.009,
        PLANK_Z - PLANK_DEPTH / 2 + 0.02,
      );
      rail.castShadow = true;
      rail.receiveShadow = true;
      this.planksGroup.add(rail);
      this.railMeshes.push(rail);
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
    const wall = new THREE.Mesh(this.bookendWallGeo, this.bracketMaterial);
    wall.position.set(0, 0.11, -0.14);
    wall.castShadow = true;
    wall.receiveShadow = true;

    const base = new THREE.Mesh(this.bookendBaseGeo, this.bracketMaterial);
    base.position.set(0.055, 0.004, -0.14);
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
    for (const book3d of this.bookMap.values()) {
      book3d.dispose();
    }
    this.bookMap.clear();
    this.orderedBooks = [];

    this.plankGeometry.dispose();
    this.shadowStripGeometry.dispose();
    this.bookendBaseGeo.dispose();
    this.bookendWallGeo.dispose();
    this.oakMaterial.dispose();
    this.paintedMaterial.dispose();
    this.glassMaterial.dispose();
    this.bracketMaterial.dispose();
    this.oakTextures.map.dispose();
    this.oakTextures.bumpMap.dispose();
    this.sharedBookResources.clothBumpMap.dispose();
    this.sharedBookResources.pageEdgesMap.dispose();
  }
}
