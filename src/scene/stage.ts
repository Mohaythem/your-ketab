import * as THREE from 'three';
import type { Book } from '../bridge';
import { Shelf3D } from './shelf';
import { createPlasterTextures } from './textures';

type BookCallback = (book: Book | null) => void;

/**
 * Core 3D stage for Your Ketab.
 * Manages the warm reading-room environment, museum lighting, soft shadows,
 * camera parallax, Shelf3D, raycasting, and selection/hover callbacks.
 */
export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly shelf: Shelf3D;

  private readonly canvas: HTMLCanvasElement;
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();

  private readonly selectListeners = new Set<BookCallback>();
  private readonly hoverListeners = new Set<BookCallback>();

  private wallGeo!: THREE.PlaneGeometry;
  private wallMat!: THREE.MeshStandardMaterial;
  private plasterTextures!: { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture };

  private pointerX = 0;
  private pointerY = 0;
  private pointerDownX = 0;
  private pointerDownY = 0;

  private lastTime = 0;
  private rafId = 0;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#e7e2d8');

    this.camera = new THREE.PerspectiveCamera(
      24,
      window.innerWidth / Math.max(window.innerHeight, 1),
      0.1,
      50,
    );
    this.camera.position.set(0, 0.28, this.computeCameraZ(this.camera.aspect));
    this.camera.lookAt(0, -0.04, 0);

    this.setupLights();
    this.setupRoom();

    this.shelf = new Shelf3D();
    this.scene.add(this.shelf.group);

    window.addEventListener('resize', this.onResize);
    window.addEventListener('pointermove', this.onWindowPointerMove);
    canvas.addEventListener('pointermove', this.onCanvasPointerMove);
    canvas.addEventListener('pointerleave', this.onCanvasPointerLeave);
    canvas.addEventListener('pointerdown', this.onCanvasPointerDown);
    canvas.addEventListener('pointerup', this.onCanvasPointerUp);
    canvas.addEventListener('wheel', this.onCanvasWheel, { passive: false });

    this.lastTime = performance.now();
    this.loop(this.lastTime);
  }

  /**
   * Replaces or updates the books rendered on the 3D bookshelf.
   */
  setBooks(books: Book[]): void {
    if (this.disposed) return;
    const prevSelectedId = this.shelf.selectedBook?.id ?? null;
    this.shelf.setBooks(books);
    const nextSelectedId = this.shelf.selectedBook?.id ?? null;
    if (prevSelectedId !== nextSelectedId) {
      this.emitSelect(this.shelf.selectedBook);
    }
  }

  /**
   * Programmatically selects a book by id (or null to return it to the shelf).
   */
  selectBook(id: string | null): void {
    if (this.disposed) return;
    const prevId = this.shelf.selectedBook?.id ?? null;
    const selected = this.shelf.selectBook(id);
    if ((selected?.id ?? null) !== prevId) {
      this.emitSelect(selected);
    }
  }

  /**
   * Registers a callback invoked whenever the selected book changes.
   */
  onBookSelect(cb: (book: Book | null) => void): void {
    this.selectListeners.add(cb);
  }

  /**
   * Registers a callback invoked whenever the hovered book changes.
   */
  onBookHover(cb: (book: Book | null) => void): void {
    this.hoverListeners.add(cb);
  }

  private emitSelect(book: Book | null): void {
    for (const cb of this.selectListeners) {
      cb(book);
    }
  }

  private emitHover(book: Book | null): void {
    for (const cb of this.hoverListeners) {
      cb(book);
    }
  }

  private setupLights(): void {
    const hemi = new THREE.HemisphereLight('#fffaf0', '#b7a996', 0.92);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight('#fff3de', 1.38);
    key.position.set(2.6, 4.4, 4.8);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -3.4;
    key.shadow.camera.right = 3.4;
    key.shadow.camera.top = 2.6;
    key.shadow.camera.bottom = -3.6;
    key.shadow.camera.near = 1.0;
    key.shadow.camera.far = 14.0;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.012;
    this.scene.add(key);

    const rim = new THREE.DirectionalLight('#dce6f2', 0.36);
    rim.position.set(-3.4, 1.8, 2.8);
    this.scene.add(rim);

    // Subtle warm front fill so spine typography stays crisp and legible
    const fill = new THREE.DirectionalLight('#fff7eb', 0.28);
    fill.position.set(0, -0.4, 4.5);
    this.scene.add(fill);
  }

  private setupRoom(): void {
    this.plasterTextures = createPlasterTextures();
    this.wallMat = new THREE.MeshStandardMaterial({
      map: this.plasterTextures.map,
      bumpMap: this.plasterTextures.bumpMap,
      bumpScale: 0.004,
      color: '#efeae0',
      roughness: 0.95,
      metalness: 0.0,
    });
    this.wallGeo = new THREE.PlaneGeometry(18, 14);
    const wall = new THREE.Mesh(this.wallGeo, this.wallMat);
    wall.position.set(0, 0, -0.65);
    wall.receiveShadow = true;
    this.scene.add(wall);
  }

  private updateRaycaster(clientX: number, clientY: number): void {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(rect.width, 1);
    const h = Math.max(rect.height, 1);
    this.ndc.x = ((clientX - rect.left) / w) * 2 - 1;
    this.ndc.y = -((clientY - rect.top) / h) * 2 + 1;
    this.raycaster.setFromCamera(this.ndc, this.camera);
  }

  private computeCameraZ(aspect: number): number {
    // Keep the full usable book row ([-1.38, +1.38]) comfortably inside the frustum
    // across 16:9, 16:10, 4:3, and narrower viewports.
    return 5.1 * Math.max(1, 1.45 / Math.max(aspect, 0.6));
  }

  private onResize = (): void => {
    const w = window.innerWidth;
    const h = Math.max(window.innerHeight, 1);
    this.camera.aspect = w / h;
    this.camera.position.z = this.computeCameraZ(this.camera.aspect);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  };

  private onWindowPointerMove = (e: PointerEvent): void => {
    this.pointerX = (e.clientX / Math.max(window.innerWidth, 1) - 0.5) * 2;
    this.pointerY = (e.clientY / Math.max(window.innerHeight, 1) - 0.5) * 2;
  };

  private onCanvasPointerMove = (e: PointerEvent): void => {
    this.updateRaycaster(e.clientX, e.clientY);
    const { changed, book } = this.shelf.updateHover(this.raycaster);
    this.canvas.style.cursor = book ? 'pointer' : 'default';
    if (changed) {
      this.emitHover(book);
    }
  };

  private onCanvasPointerLeave = (): void => {
    this.canvas.style.cursor = 'default';
    if (this.shelf.clearHover()) {
      this.emitHover(null);
    }
  };

  private onCanvasPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    this.pointerDownX = e.clientX;
    this.pointerDownY = e.clientY;
  };

  private onCanvasPointerUp = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    const dx = e.clientX - this.pointerDownX;
    const dy = e.clientY - this.pointerDownY;
    if (dx * dx + dy * dy > 36) return; // Ignore drags

    this.updateRaycaster(e.clientX, e.clientY);
    const hit = this.shelf.pickBook(this.raycaster);
    const nextId = hit ? hit.id : null;
    this.selectBook(nextId);
  };

  private onCanvasWheel = (e: WheelEvent): void => {
    if (!this.shelf.canScroll) return;
    e.preventDefault();
    this.shelf.scrollBy(e.deltaY);
  };

  private loop = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const dt = Math.max(0.001, Math.min(0.05, (now - this.lastTime) / 1000));
    this.lastTime = now;

    // Gentle museum camera parallax (slightly calmer while inspecting a selected book)
    const parallaxScale = this.shelf.selectedBook ? 0.45 : 1.0;
    const targetX = this.pointerX * 0.14 * parallaxScale;
    const targetY = 0.28 - this.pointerY * 0.08 * parallaxScale;
    const camAlpha = 1 - Math.exp(-4.5 * dt);
    this.camera.position.x += (targetX - this.camera.position.x) * camAlpha;
    this.camera.position.y += (targetY - this.camera.position.y) * camAlpha;
    this.camera.lookAt(0, -0.04, 0);

    this.shelf.update(dt);

    this.renderer.render(this.scene, this.camera);
  };

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.rafId);

    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('pointermove', this.onWindowPointerMove);
    this.canvas.removeEventListener('pointermove', this.onCanvasPointerMove);
    this.canvas.removeEventListener('pointerleave', this.onCanvasPointerLeave);
    this.canvas.removeEventListener('pointerdown', this.onCanvasPointerDown);
    this.canvas.removeEventListener('pointerup', this.onCanvasPointerUp);
    this.canvas.removeEventListener('wheel', this.onCanvasWheel);

    this.selectListeners.clear();
    this.hoverListeners.clear();

    this.shelf.dispose();
    this.wallGeo.dispose();
    this.wallMat.dispose();
    this.plasterTextures.map.dispose();
    this.plasterTextures.bumpMap.dispose();
    this.renderer.dispose();
  }
}
