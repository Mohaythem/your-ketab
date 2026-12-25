// The shelf: books standing on a plank, spines to camera, the selected one turned face-out and pulled forward.
//
// What stands where comes from arrange.js: one row (optionally in sections, each named by a brass label on
// the plank's edge) or a bookcase of rows, one per shelf, stacked — swipe up and down between them. Books keep
// their 3D models when the arrangement changes and glide to their new places. A book can be lifted (press and
// hold) and carried along its row to a new place.

import * as THREE from 'three';
import { ageBookMaterials, BookModel, bookDims, makeBookMaterials, restyleBookMaterials, SHELF_SCALE } from './book3d.js';
import { makeSkin, setBindingArt } from './binding.js';
import { GATES } from './roomlight.js';
import { PAGE_EDGE } from './bookmats.js';
import { seedOf } from './years.js';
import { coverPicture, printedTexture } from './textures.js';
import { coverArt, spineArt } from './stamping.js';
import { makeLabel, makePlank, labelText, PLANK_T } from './shelfdeco.js';
import { fromOf, leavesOf } from './leaves.js';
import { flagsOf, shelfFlagMesh, flagScreenBox, pickBox } from './markers.js';

import { clamp, lerp, smoothDamp, smoothstep } from './anim.js';
import { BAY_PAD, BAY_W, BookcaseCabinet, CASE_OUTER_W, CASE_PITCH, CASE_ROW_SPACING } from './bookcase3d.js';
import * as store from './store.js';

export const SHELF_Z = -36; // spine plane
const FACE_PULL = 5; // face-out book comes forward this much
const SPINE_GAP = 0.36;
const FACE_GAP = 0.7;
const SECTION_GAP = 2.6; // between sections of a row
const S = SHELF_SCALE;
export const BASE_Y = -9.35; // the plank's top: books stand on it
export const ROW_SPACING = 24.5; // shelf to shelf in the bookcase
const FRONT_Z = SHELF_Z + FACE_PULL + 0.55; // the plank's front edge, just in front of a face-out cover
const BACK_Z = SHELF_Z - 14.2;
const LABEL_H = 0.92;

// Only the books near where a row stands are built (their model, materials and spine): BUILD_NEAR either side,
// nearest first, a few a frame; built ones further than BUILD_FAR are let go. Every title keeps a cheap entry (its
// size and its place on the shelf), so a library of hundreds costs what fifty do.
const BUILD_NEAR = 14;
const BUILD_FAR = 22;
const BUILD_PER_FRAME = 2;

const BLACK = new THREE.Color(0);

function newRow(src = {}) {
  return { key: 'all', label: '', shelfId: null, bookcaseId: null, bookcaseName: null, bookcaseFrame: null, unshelved: false, entries: [], sections: null, editableSections: false, p: 0, pTarget: 0, pv: { v: 0 }, selected: -1, deco: null, ...src };
}

export class Shelf {
  constructor(app) {
    this.app = app;
    this.group = new THREE.Group();
    this.group.name = 'shelf';
    app.scene.add(this.group);
    this.all = new Map(); // book id → entry, kept across arrangements
    this.rows = [newRow()];
    this.mode = 'row';
    this.r = 0; // the current row (bookcase)
    this.rowPos = 0; // where the bookcase stands (rows), eased
    this.rowV = { v: 0 };
    this.pWas = this.rowWas = 0; // where shelf and bookcase stood a frame ago
    this.rowDragging = false;
    this.dragging = false;
    this.gliding = false;
    this.wheelTimer = 0;
    this.lastStep = 0;
    this.openGap = 0; // 0..1 how far the neighbours are pushed apart for an open book
    this.openGapWidth = 0; // world units each side
    this.hiddenEntry = null;
    this.onSelect = null;
    this.onRowChange = null;
    this.ghosts = [];
    this.raycaster = new THREE.Raycaster();
    this.plankStyle = 'none';
    this.rowSpacing = ROW_SPACING;
    this.dark = false;
    this.lift = null;
    // Bookcase & Room overview state
    this.bookcases = [];
    this.viewLevel = 'shelf'; // 'shelf' | 'bookcase' | 'room'
    this.viewT = 0; // 0 = shelf close-up, 1 = bookcase/room overview
    this.viewTV = { v: 0 };
    this.roomT = 0; // 0 = shelf/bookcase, 1 = room overview
    this.roomTV = { v: 0 };
    this.activeBookcase = 0;
    this.caseScrollY = 0;
    this.caseScrollTargetY = 0;
    this.caseScrollYV = { v: 0 };
    this.roomScrollX = 0;
    this.roomScrollTargetX = 0;
    this.roomScrollXV = { v: 0 };
    this.caseDragging = false;
    this.roomDragging = false;
    this.onViewChange = null;
    this._camOut = new THREE.Vector3();
  }

  // the current row's state, under the names the rest of the app has always used
  get row() {
    return this.rows[this.r] || this.rows[0];
  }
  get entries() {
    return this.row.entries;
  }
  get p() {
    return this.row.p;
  }
  set p(v) {
    this.row.p = v;
  }
  get pTarget() {
    return this.row.pTarget;
  }
  set pTarget(v) {
    this.row.pTarget = v;
  }
  get pv() {
    return this.row.pv;
  }
  get selected() {
    return this.row.selected;
  }
  set selected(v) {
    this.row.selected = v;
  }

  // ------------------------------------------------------------------ arranging
  /** Back-compat: one plain row of books. */
  setBooks(metas, selectId) {
    this.setLayout({ mode: 'row', rows: [{ key: 'all', label: '', metas, sections: null }] }, selectId);
  }

  /**
   * Stand the books as `layout` says (see arrange.layout). Books already on the shelf keep their models and,
   * with `animate`, glide from where they stood. `selectId`: the book to bring face-out.
   */
  setLayout(layout, selectId = null, { animate = false } = {}) {
    const before = new Map();
    if (animate) for (const [id, e] of this.all) if (e.slot.visible) before.set(id, e.slot.position.clone());
    const prevRows = new Map(this.rows.map((r) => [r.key, r]));
    const prevKey = this.row.key;
    const prevSel = this.entries[this.selected];
    const keep = new Set();
    const rows = layout.rows.map((lr) => {
      const entries = lr.metas.map((meta) => {
        let e = this.all.get(meta.id);
        // a new page count, shape or paper thickness (or edges going gilt) means a new model
        const pr = this.app.paperFor(meta);
        if (e && (e.d.pages !== meta.pages || e.d.from !== fromOf(meta) || e.d.aspect !== bookDims(meta.pages, meta.aspect).aspect || Math.abs(e.d.calRel - pr.calRel) > 1e-6 || e.paperEdge !== pr.edge)) {
          this.disposeEntry(e);
          e = null;
        }
        if (!e) {
          e = this.buildEntry(meta);
          this.all.set(meta.id, e);
        }
        e.meta = meta;
        keep.add(meta.id);
        this.syncMarkers(e);
        this.syncPaper(e, pr);
        return e;
      });
      const old = prevRows.get(lr.key);
      const row = newRow({
        key: lr.key,
        label: lr.label || '',
        shelfId: lr.shelfId ?? null,
        bookcaseId: lr.bookcaseId ?? null,
        bookcaseName: lr.bookcaseName ?? null,
        bookcaseFrame: lr.bookcaseFrame ?? null,
        unshelved: !!lr.unshelved,
        entries,
        sections: lr.sections ? lr.sections.map((x) => ({ ...x })) : null,
        editableSections: !!lr.editableSections,
      });
      // each shelf keeps its place; otherwise the selected book (or the start)
      let idx = old ? clamp(Math.round(old.pTarget), 0, Math.max(0, entries.length - 1)) : 0;
      const want = selectId || (prevSel && prevSel.meta.id);
      const wi = want ? entries.findIndex((x) => x.meta.id === want) : -1;
      if (wi >= 0 && (!old || selectId || prevKey === lr.key)) idx = wi;
      row.p = row.pTarget = idx;
      return row;
    });
    for (const [id, e] of this.all)
      if (!keep.has(id) && e !== this.hiddenEntry) {
        this.disposeEntry(e);
        this.all.delete(id);
      }
    for (const r of this.rows) this.disposeDeco(r);
    this.rows = rows.length ? rows : [newRow()];
    this.mode = layout.mode;
    // the current row: the one holding the book asked for, else the same shelf as before, else the first
    let r = selectId ? this.rows.findIndex((x) => x.entries.some((e) => e.meta.id === selectId)) : -1;
    if (r < 0) r = this.rows.findIndex((x) => x.key === prevKey);
    if (r < 0) r = 0;
    this.r = r;
    this.rowPos = r;
    this.rowV.v = 0;
    this.lift = null;
    // books not in the current row stand as spines from the start
    this.rows.forEach((row, ri) =>
      row.entries.forEach((e, i) => {
        e.row = ri;
        e.yaw = ri === r && i === Math.round(row.p) ? 0 : Math.PI / 2;
        e.yawV.v = 0;
        if (!animate) e.off = null;
      }),
    );
    this.clearGhosts();
    if (!this.all.size) this.buildGhosts();
    for (const row of this.rows) this.buildDeco(row);
    this.buildCabinets(layout.bookcases || []);
    // Keep active bookcase in sync with current row and validate view level
    const curBcId = this.row && this.row.bookcaseId;
    const foundBc = curBcId ? this.bookcases.findIndex((b) => b.id === curBcId) : -1;
    this.activeBookcase = foundBc >= 0 ? foundBc : clamp(this.activeBookcase, 0, Math.max(0, this.bookcases.length - 1));
    if (this.mode !== 'case') {
      this.viewLevel = 'shelf';
      this.viewT = this.roomT = 0;
      this.viewTV.v = this.roomTV.v = 0;
    } else if (this.viewLevel === 'room' && !this.canRoom()) {
      this.viewLevel = this.canOverview() ? 'bookcase' : 'shelf';
    } else if (this.viewLevel === 'bookcase' && !this.canOverview()) {
      this.viewLevel = 'shelf';
    }
    this.update(0, true);
    if (animate)
      for (const [id, old] of before) {
        const e = this.all.get(id);
        if (!e || !e.slot.visible) continue;
        const off = old.sub(e.slot.position);
        if (off.lengthSq() > 1e-4) e.off = off;
      }
    this.onRowChange && this.onRowChange(this.row);
    this.onViewChange && this.onViewChange(this.viewLevel);
    const sel = this.entries[this.selected];
    if (sel) this.onSelect && this.onSelect(sel, this.selected);
  }

  /** A title on the shelf: its size and place; the book itself is built when it comes near (buildModel). */
  buildEntry(meta) {
    const pr = this.app.paperFor(meta);
    const d = bookDims(meta.pages, meta.aspect, pr.calRel, fromOf(meta));
    const slot = new THREE.Group();
    slot.scale.setScalar(S);
    this.group.add(slot);
    return { meta, d, look: meta.look, tex: null, mats: null, model: null, slot, yaw: Math.PI / 2, yawV: { v: 0 }, coverState: 'none', x: 0, z: SHELF_Z, row: 0, off: null, marks: null, paperEdge: pr.edge };
  }

  /** Build a title's book: its spine art, materials and model (the cover shows plain binding until its art exists). */
  buildModel(e) {
    if (e.model) return;
    const app = this.app;
    const pr = app.paperFor(e.meta);
    e.tex = { spine: spineArt(e.meta, e.look, e.d.arc, e.d.Hc, e.d.T + 0.35, app.maxAniso) };
    e.mats = makeBookMaterials(e.look, e.tex, app.shared, e.d, pr);
    e.model = new BookModel(e.d, e.mats);
    e.model.group.position.copy(e.d.center).multiplyScalar(-1);
    e.slot.add(e.model.group);
    for (const m of e.model.pickables()) m.userData.entry = e;
    e.marks = null;
    this.syncPaper(e, pr);
    this.syncMarkers(e);
    app.invalidate();
  }

  /** Let a far book go: back to a cheap entry. */
  dropModel(e) {
    if (!e.model) return;
    this.clearMarkers(e);
    e.slot.remove(e.model.group);
    e.model.dispose();
    for (const k of ['cover', 'back', 'cloth', 'endpaper', 'spine', 'headband', 'edge']) e.mats[k].dispose(); // (the headband's texture is shared, cached by colour)
    e.tex.spine.dispose();
    if (e.coverTex) e.coverTex.dispose();
    e.coverTex = null;
    e.coverState = 'none';
    e.model = e.mats = e.tex = null;
  }

  /** Build the books near where each visible row stands, nearest first; let the far ones go. Returns whether any changed. */
  manageBuilt() {
    const keep = new Set([this.app.reader.entry, this.hiddenEntry, this.lift && this.lift.entry].filter(Boolean));
    const want = [];
    const overview = this.viewT > 0.02 || this.viewLevel !== 'shelf';
    const perFrame = overview ? 4 : BUILD_PER_FRAME;
    for (let ri = 0; ri < this.rows.length; ri++) {
      const row = this.rows[ri];
      if (overview && this.mode === 'case') {
        const bcIdx = this.bookcases.findIndex((b) => b.rowIndices.includes(ri));
        const inViewBc = this.roomT > 0.02 || this.viewLevel === 'room' || bcIdx === this.activeBookcase;
        const limit = inViewBc ? 22 : -1;
        row.entries.forEach((e, i) => {
          if (keep.has(e) || i < limit) {
            if (!e.model) want.push({ e, dist: keep.has(e) ? -1 : i + (bcIdx === this.activeBookcase ? 0 : 12) });
          } else if (e.model && i > limit + 6) this.dropModel(e);
        });
        continue;
      }
      const near = Math.abs(ri - this.r) <= 1 ? (ri === this.r ? BUILD_NEAR : BUILD_NEAR / 2) : -1;
      row.entries.forEach((e, i) => {
        const dist = Math.abs(i - row.p) + (ri === this.r ? 0 : 4);
        if (keep.has(e) || dist <= near) {
          if (!e.model) want.push({ e, dist: keep.has(e) ? -1 : dist });
        } else if (e.model && (near < 0 || dist > BUILD_FAR)) this.dropModel(e);
      });
    }
    want.sort((a, b) => a.dist - b.dist);
    for (const w of want.slice(0, perFrame)) this.buildModel(w.e);
    return want.length > 0;
  }

  buildGhosts() {
    // A quiet row of blank volumes for an empty library.
    const metas = [];
    for (let i = 0; i < 9; i++) {
      metas.push({ pages: 160 + ((i * 97) % 300), aspect: 0.66 + (i % 3) * 0.03 });
    }
    for (let i = 0; i < metas.length; i++) {
      const d = bookDims(metas[i].pages, metas[i].aspect);
      const tone = [0xdcd9d1, 0xd5d1c8, 0xe0ddd5, 0xd2cec4][i % 4];
      const mat = makeSkin({ color: tone, rough: 0.9 });
      const mats = { cover: mat, back: mat, cloth: mat, endpaper: mat, spine: mat, edge: mat };
      const model = new BookModel(d, mats);
      const slot = new THREE.Group();
      slot.scale.setScalar(S);
      model.group.position.copy(d.center).multiplyScalar(-1);
      slot.add(model.group);
      slot.rotation.y = Math.PI / 2;
      this.group.add(slot);
      this.ghosts.push({ slot, model, d, mat });
    }
    let x = 0;
    const widths = this.ghosts.map((g) => g.d.T * S + SPINE_GAP);
    const total = widths.reduce((a, b) => a + b, 0);
    x = -total / 2;
    this.ghosts.forEach((g, i) => {
      g.slot.position.set(x + widths[i] / 2, BASE_Y + (g.d.Hc * S) / 2, SHELF_Z - (g.d.closedW * S) / 2);
      x += widths[i];
    });
  }

  clearGhosts() {
    for (const g of this.ghosts) {
      this.group.remove(g.slot);
      g.model.dispose();
      g.mat.dispose();
    }
    this.ghosts = [];
  }

  disposeEntry(e) {
    this.dropModel(e);
    this.group.remove(e.slot);
  }

  /** How far down the screen the tallest book on the shelf reaches up (px): the room there is above it. */
  headroom() {
    const tall = this.entries.reduce((h, e) => Math.max(h, e.d.Hc), 0) || 23.3;
    const { cameraBase, camera, height } = this.app;
    const z = cameraBase.z - (SHELF_Z + FACE_PULL);
    return height / 2 - ((BASE_Y + tall * S - cameraBase.y) / (z * Math.tan((camera.fov * Math.PI) / 360))) * (height / 2);
  }

  /** A book's pages lie on other leaves now (leaves.js); it looks the same shut, but its flags may have moved by one. */
  relaid(meta) {
    const e = this.all.get(meta.id);
    if (!e) return;
    e.d.from = fromOf(meta);
    e.d.leaves = leavesOf(e.d.pages, e.d.from);
    if (e !== this.hiddenEntry) this.syncMarkers(e);
  }

  /** Re-render the generated textures of one book (after title/look edits). */
  refreshEntry(meta) {
    const e = this.all.get(meta.id);
    if (!e) return;
    e.meta = meta;
    e.look = meta.look;
    if (!e.model) return; // (built with the new look when it comes near)
    e.tex.spine.dispose();
    e.tex.spine = spineArt(meta, meta.look, e.d.arc, e.d.Hc, e.d.T + 0.35, this.app.maxAniso);
    setBindingArt(e.mats.spine, e.tex.spine);
    restyleBookMaterials(e.mats, meta.look, true);
    this.releaseCover(e);
    this.ensureCover(e);
    this.syncMarkers(e);
  }

  /** What a book's paper, age and wear show of themselves on the shelf: its page block's colours, its binding's state. */
  syncPaper(e, pr = this.app.paperFor(e.meta)) {
    if (!e.mats) return;
    if (pr.edge !== 'gilt') e.mats.edge.color.copy(PAGE_EDGE).multiply(pr.edgeColor).multiplyScalar(1 / 0.74);
    const seed = seedOf(e.meta);
    if (pr.wear > 0 || pr.settings.age > 0) this.app.shared.paper.years.scuff();
    ageBookMaterials(e.mats, pr, seed, e.d);
    e.model.setHurt({ wear: pr.wear, seed });
    this.app.invalidate();
  }

  // ------------------------------------------------------------------ flags
  /** A book's flags (the spreads you bookmarked, sticking out of the top). Rebuilt only when they change. */
  syncMarkers(e) {
    if (!e.model) return; // (its flags come with it, when it's built)
    const flags = flagsOf(e.meta);
    const sig = `${e.liftedFlag || ''}|${flags.map((f) => f.key + f.u.toFixed(3)).join(',')}`;
    if (e.marks && e.marks.sig === sig) return;
    this.clearMarkers(e);
    const marks = { sig, flags, flagMesh: null, items: [] };
    const fm = shelfFlagMesh(e.d, flags, e.liftedFlag || null);
    if (fm) {
      marks.flagMesh = fm.mesh;
      marks.items = fm.items;
      e.model.group.add(fm.mesh);
    }
    e.marks = marks;
    this.app.invalidate();
  }

  clearMarkers(e) {
    const k = e.marks;
    if (!k) return;
    if (k.flagMesh && e.model) {
      e.model.group.remove(k.flagMesh);
      k.flagMesh.geometry.dispose();
    }
    e.marks = null;
  }

  /** Raise one flag of a book (a first tap on it), or lower it (key null). */
  liftFlag(e, key) {
    if (!e || (e.liftedFlag || null) === key) return;
    e.liftedFlag = key;
    this.syncMarkers(e);
  }

  /** The flags of the face-out book on screen: [{ flag, box }]. */
  flagBoxes(e = this.entries[this.selected]) {
    if (!e || !e.model || !e.marks || !e.marks.items.length || !e.slot.visible || Math.abs(e.yaw) > 0.15) return [];
    const app = this.app;
    e.model.group.updateWorldMatrix(true, false);
    const mw = new THREE.Matrix4();
    // only what shows above the boards: a tap on the cover is a tap on the book
    const above = (e.d.Hc - e.d.Hp) / 2 + 0.05;
    return e.marks.items.map((it) => ({ flag: it.flag, box: flagScreenBox(mw.multiplyMatrices(e.model.group.matrixWorld, it.matrix), app.camera, app.width, app.height, above) }));
  }

  /** A flag of the face-out book under a tap: { entry, flag } or null. */
  pickFlag(x, y) {
    const e = this.entries[this.selected];
    if (!e || this.lift || this.dragging) return null;
    const hit = pickBox(this.flagBoxes(e), x, y, this.app.isTouch ? 10 : 4);
    return hit ? { entry: e, flag: hit.flag } : null;
  }

  // ------------------------------------------------------------------ the furniture
  /** Plank style ('none' | 'painted' | 'oak' | 'glass') and theme (the painted plank follows it). */
  setPlank(style, dark) {
    if (style === this.plankStyle && dark === this.dark) return;
    this.plankStyle = style;
    this.dark = dark;
    for (const r of this.rows) {
      this.disposeDeco(r);
      this.buildDeco(r);
    }
    this.syncCabinetTheme();
    this.update(0, true);
  }

  // ------------------------------------------------------------------ 3D bookcase cabinets & view levels
  reducedMotion() {
    return typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  canOverview() {
    if (this.mode !== 'case') return false;
    const shelvesCount = (this.app.shelves && this.app.shelves.length) || 0;
    return shelvesCount > 1 || this.bookcases.length > 1;
  }

  canRoom() {
    return this.mode === 'case' && this.bookcases.length > 1;
  }

  currentFgHex() {
    const pal = this.app && this.app.palette;
    if (pal && pal.fg) return '#' + pal.fg.clone().convertLinearToSRGB().getHexString();
    return this.dark ? '#f4f4f0' : '#1a1917';
  }

  disposeCabinets() {
    for (const bc of this.bookcases) {
      if (bc.cabinet) {
        this.group.remove(bc.cabinet.group);
        bc.cabinet.dispose();
        bc.cabinet = null;
      }
    }
    this.bookcases = [];
  }

  buildCabinets(layoutBookcases) {
    this.disposeCabinets();
    if (this.mode !== 'case' || !Array.isArray(layoutBookcases) || !layoutBookcases.length) return;
    const fgHex = this.currentFgHex();
    const dark = this.dark || !!(this.app.palette && this.app.palette.night);
    let cursor = 0;
    for (const lbc of layoutBookcases) {
      const rowIndices = [];
      const rowLabels = [];
      for (const lr of lbc.rows || []) {
        let idx = -1;
        for (let i = cursor; i < this.rows.length; i++) {
          if (this.rows[i].key === lr.key && this.rows[i].bookcaseId === lbc.id) {
            idx = i;
            cursor = i + 1;
            break;
          }
        }
        if (idx < 0) idx = this.rows.findIndex((r) => r.key === lr.key && r.bookcaseId === lbc.id);
        if (idx >= 0) {
          rowIndices.push(idx);
          rowLabels.push(this.rows[idx].label || '');
        }
      }
      const cabinet = new BookcaseCabinet({
        id: lbc.id,
        name: lbc.name,
        frame: lbc.frame,
        rowCount: rowIndices.length,
        rowLabels,
        dark,
        fgHex,
        app: this.app,
      });
      this.group.add(cabinet.group);
      this.bookcases.push({
        id: lbc.id,
        name: lbc.name,
        frame: lbc.frame,
        rowIndices,
        cabinet,
      });
    }
  }

  syncCabinetTheme() {
    const fgHex = this.currentFgHex();
    const dark = this.dark || !!(this.app.palette && this.app.palette.night) || this.app.theme === 'color';
    for (const bc of this.bookcases) {
      if (bc.cabinet) bc.cabinet.setTheme(dark, fgHex);
    }
  }

  caseX(bi) {
    const count = Math.max(1, this.bookcases.length);
    const centerIdx = lerp(this.activeBookcase, (count - 1) / 2, smoothstep(0, 1, this.roomT));
    return (bi - centerIdx) * CASE_PITCH;
  }

  caseShelfY(bi, localK) {
    const bc = this.bookcases[bi];
    const n = bc ? Math.max(1, bc.rowIndices.length) : 1;
    return (n - 1 - localK) * CASE_ROW_SPACING;
  }

  caseScrollBounds(bi = this.activeBookcase) {
    const bc = this.bookcases[bi];
    const n = bc ? Math.max(1, bc.rowIndices.length) : 1;
    const tanH = Math.tan(((this.app.camera.fov || 18) * Math.PI) / 360);
    const aspect = Math.max(0.4, (this.app.width || 1) / Math.max(1, this.app.height || 1));
    const visRows = Math.min(n, 5);
    const visH = Math.max(visRows, 2.2) * CASE_ROW_SPACING + 18;
    const visW = CASE_OUTER_W + 14;
    const dH = visH / (2 * tanH * 0.84);
    const dW = visW / (2 * tanH * aspect * 0.9);
    const dist = Math.max(dH, dW);
    const topY = (n - 1) * CASE_ROW_SPACING + CASE_ROW_SPACING + 7.5;
    const bottomY = -4.0;
    const midY = (topY + bottomY) / 2 + 1.5;
    const topCenterY = topY - (visRows * CASE_ROW_SPACING + 12) * 0.5 + 3;
    const botCenterY = bottomY + (visRows * CASE_ROW_SPACING + 12) * 0.5 - 1;
    const maxScrollY = n > 5 ? Math.max(0, topCenterY - botCenterY) : 0;
    return { maxScrollY, topCenterY, botCenterY, midY, dist, n };
  }

  roomScrollBounds() {
    const bcCount = Math.max(1, this.bookcases.length);
    const maxN = Math.max(1, ...this.bookcases.map((b) => Math.max(1, b.rowIndices.length)));
    const tanH = Math.tan(((this.app.camera.fov || 18) * Math.PI) / 360);
    const aspect = Math.max(0.4, (this.app.width || 1) / Math.max(1, this.app.height || 1));
    const visRows = Math.min(maxN, 5.2);
    const visH = Math.max(visRows, 2.5) * CASE_ROW_SPACING + 22;
    const visCases = Math.min(bcCount, aspect >= 1.15 ? 3 : 2);
    const visW = visCases * CASE_PITCH + 10;
    const dH = visH / (2 * tanH * 0.8);
    const dW = visW / (2 * tanH * aspect * 0.92);
    const dist = Math.max(dH, dW);
    const totalW = (bcCount - 1) * CASE_PITCH + CASE_OUTER_W;
    const screenW = 2 * tanH * dist * aspect;
    const maxScrollX = Math.max(0, (totalW - screenW) / 2 + 8);
    const topY = (Math.min(maxN, 5) - 1) * CASE_ROW_SPACING + CASE_ROW_SPACING + 7.5;
    const camY = (topY - 4.0) / 2 + 2.0;
    return { maxScrollX, camY, dist };
  }

  setViewLevel(level, { bookcaseIndex = null, rowIndex = null, instant = false } = {}) {
    if (this.mode !== 'case') level = 'shelf';
    else if (level === 'room' && !this.canRoom()) level = this.canOverview() ? 'bookcase' : 'shelf';
    else if (level === 'bookcase' && !this.canOverview()) level = 'shelf';

    if (rowIndex != null && rowIndex >= 0 && rowIndex < this.rows.length) {
      if (rowIndex !== this.r) this.goToRow(rowIndex);
      const owner = this.bookcases.findIndex((b) => b.rowIndices.includes(rowIndex));
      if (owner >= 0) this.activeBookcase = owner;
    }
    if (bookcaseIndex != null && this.bookcases.length) {
      this.activeBookcase = clamp(Math.round(bookcaseIndex), 0, this.bookcases.length - 1);
      const bc = this.bookcases[this.activeBookcase];
      if (bc && bc.rowIndices.length && !bc.rowIndices.includes(this.r)) {
        this.goToRow(bc.rowIndices[0]);
      }
    } else if (level === 'bookcase' && this.bookcases.length) {
      const owner = this.bookcases.findIndex((b) => b.rowIndices.includes(this.r));
      if (owner >= 0) this.activeBookcase = owner;
    }

    const prev = this.viewLevel;
    this.viewLevel = level;
    if (level !== 'shelf') {
      this.lift = null;
      this.dragging = false;
      this.rowDragging = false;
    }

    if (level === 'bookcase') {
      const b = this.caseScrollBounds(this.activeBookcase);
      const bc = this.bookcases[this.activeBookcase];
      const localK = bc ? Math.max(0, bc.rowIndices.indexOf(this.r)) : 0;
      if (b.maxScrollY > 0) {
        const want = clamp((localK / Math.max(1, b.n - 1)) * b.maxScrollY, 0, b.maxScrollY);
        this.caseScrollTargetY = want;
        if (prev === 'shelf') this.caseScrollY = want;
      } else {
        this.caseScrollY = this.caseScrollTargetY = 0;
      }
    } else if (level === 'room') {
      const rb = this.roomScrollBounds();
      const count = Math.max(1, this.bookcases.length);
      const targetX = (this.activeBookcase - (count - 1) / 2) * CASE_PITCH;
      this.roomScrollTargetX = clamp(targetX, -rb.maxScrollX, rb.maxScrollX);
      if (prev === 'shelf') this.roomScrollX = this.roomScrollTargetX;
    }

    if (instant || this.reducedMotion()) {
      this.viewT = level === 'shelf' ? 0 : 1;
      this.roomT = level === 'room' ? 1 : 0;
      this.viewTV.v = this.roomTV.v = 0;
      this.caseScrollY = this.caseScrollTargetY;
      this.roomScrollX = this.roomScrollTargetX;
      this.caseScrollYV.v = this.roomScrollXV.v = 0;
    }

    if (prev !== this.viewLevel) this.onViewChange && this.onViewChange(this.viewLevel);
    this.app.invalidate();
    return true;
  }

  stepViewOut() {
    if (this.viewLevel === 'shelf' && this.canOverview()) return this.setViewLevel('bookcase');
    if (this.viewLevel === 'bookcase' && this.canRoom()) return this.setViewLevel('room');
    return false;
  }

  stepViewIn() {
    if (this.viewLevel === 'room') return this.setViewLevel('bookcase');
    if (this.viewLevel === 'bookcase') return this.setViewLevel('shelf');
    return false;
  }

  cycleView() {
    if (!this.canOverview()) return false;
    if (this.viewLevel === 'shelf') return this.setViewLevel('bookcase');
    if (this.viewLevel === 'bookcase') return this.canRoom() ? this.setViewLevel('room') : this.setViewLevel('shelf');
    return this.setViewLevel('shelf');
  }

  scrollCase(deltaY) {
    const b = this.caseScrollBounds(this.activeBookcase);
    if (b.maxScrollY <= 0) return;
    this.caseScrollTargetY = clamp(this.caseScrollTargetY + deltaY * 0.08, 0, b.maxScrollY);
    this.app.invalidate();
  }

  caseDragStart() {
    this.caseDragging = true;
    this.caseScroll0 = this.caseScrollTargetY;
  }

  caseDragMove(dyPx) {
    if (!this.caseDragging) return;
    const b = this.caseScrollBounds(this.activeBookcase);
    if (b.maxScrollY <= 0) return;
    const tanH = Math.tan(((this.app.camera.fov || 18) * Math.PI) / 360);
    const wpp = (2 * tanH * b.dist) / Math.max(1, this.app.height);
    this.caseScrollTargetY = clamp(this.caseScroll0 - dyPx * wpp, 0, b.maxScrollY);
    this.app.invalidate();
  }

  caseDragEnd(vyPx) {
    if (!this.caseDragging) return;
    this.caseDragging = false;
    const b = this.caseScrollBounds(this.activeBookcase);
    if (b.maxScrollY <= 0) return;
    const tanH = Math.tan(((this.app.camera.fov || 18) * Math.PI) / 360);
    const wpp = (2 * tanH * b.dist) / Math.max(1, this.app.height);
    this.caseScrollTargetY = clamp(this.caseScrollTargetY - vyPx * wpp * 0.16, 0, b.maxScrollY);
    this.app.invalidate();
  }

  scrollRoom(deltaX) {
    const rb = this.roomScrollBounds();
    if (rb.maxScrollX <= 0) return;
    this.roomScrollTargetX = clamp(this.roomScrollTargetX + deltaX * 0.1, -rb.maxScrollX, rb.maxScrollX);
    this.app.invalidate();
  }

  roomDragStart() {
    this.roomDragging = true;
    this.roomScroll0 = this.roomScrollTargetX;
  }

  roomDragMove(dxPx) {
    if (!this.roomDragging) return;
    const rb = this.roomScrollBounds();
    if (rb.maxScrollX <= 0) return;
    const tanH = Math.tan(((this.app.camera.fov || 18) * Math.PI) / 360);
    const wpp = (2 * tanH * rb.dist) / Math.max(1, this.app.height);
    this.roomScrollTargetX = clamp(this.roomScroll0 - dxPx * wpp, -rb.maxScrollX, rb.maxScrollX);
    this.app.invalidate();
  }

  roomDragEnd(vxPx) {
    if (!this.roomDragging) return;
    this.roomDragging = false;
    const rb = this.roomScrollBounds();
    if (rb.maxScrollX <= 0) return;
    const tanH = Math.tan(((this.app.camera.fov || 18) * Math.PI) / 360);
    const wpp = (2 * tanH * rb.dist) / Math.max(1, this.app.height);
    this.roomScrollTargetX = clamp(this.roomScrollTargetX - vxPx * wpp * 0.16, -rb.maxScrollX, rb.maxScrollX);
    this.app.invalidate();
  }

  cameraTarget() {
    const base = this.app.cameraBase;
    if (this.viewT <= 0.0004 && this.roomT <= 0.0004) return this._camOut.copy(base);
    const vt = smoothstep(0, 1, this.viewT);
    const rt = smoothstep(0, 1, this.roomT);

    const cb = this.caseScrollBounds(this.activeBookcase);
    const caseY = cb.maxScrollY > 0 ? cb.topCenterY - this.caseScrollY : cb.midY;
    const caseZ = SHELF_Z + cb.dist;

    const rb = this.roomScrollBounds();
    const roomX = clamp(this.roomScrollX, -rb.maxScrollX, rb.maxScrollX);
    const roomY = rb.camY;
    const roomZ = SHELF_Z + rb.dist;

    const ovX = lerp(0, roomX, rt);
    const ovY = lerp(caseY, roomY, rt);
    const ovZ = lerp(caseZ, roomZ, rt);

    return this._camOut.set(lerp(base.x, ovX, vt), lerp(base.y, ovY, vt), lerp(base.z, ovZ, vt));
  }

  buildDeco(row) {
    const deco = { plank: makePlank(this.plankStyle, this.dark, BACK_Z, FRONT_Z, this.app), ends: [], labels: [] };
    if (deco.plank) this.group.add(deco.plank);
    // (no bookends: they cut through the first and last book when it opened)
    // section labels (a row in sections, or the named sections of one of your shelves) and the shelf's name
    // plate (the bookcase). They are fixed to a plank's edge: with no plank there are none (the shelves are still
    // in Arrange's list), and the books on no shelf of yours never get a plate.
    const labelled = this.plankStyle !== 'none';
    if (labelled && row.sections && (row.sections.length > 1 || row.editableSections)) {
      row.sections.forEach((s, i) => {
        if (!s.label) return; // a shelf's books outside any section stand first, unlabelled
        const m = makeLabel(labelText(s.label), LABEL_H);
        m.userData.tab = { section: i };
        this.group.add(m);
        deco.labels.push(m);
      });
    }
    if (labelled && this.mode === 'case' && row.shelfId) {
      const m = makeLabel(labelText(row.label) || 'Shelf', LABEL_H * 1.15, { strong: true });
      m.userData.plate = { row };
      this.group.add(m);
      deco.plate = m;
    }
    row.deco = deco;
  }

  disposeDeco(row) {
    const d = row.deco;
    if (!d) return;
    if (d.plank) {
      this.group.remove(d.plank);
      d.plank.traverse((o) => o.geometry && o.geometry.dispose());
      for (const m of d.plank.userData.mats) m.dispose();
    }
    for (const b of d.ends) this.group.remove(b);
    for (const l of d.labels) {
      this.group.remove(l);
      l.userData.dispose();
    }
    if (d.plate) {
      this.group.remove(d.plate);
      d.plate.userData.dispose();
    }
    row.deco = null;
  }

  // ------------------------------------------------------------------ covers (lazy)
  ensureCover(e) {
    if (e.coverState !== 'none') return;
    this.buildModel(e);
    e.coverState = 'loading';
    const finish = (tex) => {
      if (e.coverState !== 'loading' || !e.mats) return tex.dispose();
      e.coverTex = tex;
      setBindingArt(e.mats.cover, e.coverTex);
      e.mats.cover.color.set(0xffffff);
      e.coverState = 'ready';
      this.app.invalidate();
    };
    // a typeset cover is stamped into the binding; a PDF's own cover is printed on it
    const typeset = () => finish(coverArt(e.meta, e.look, e.d.Wc, e.d.Hc, this.app.maxAniso));
    if (e.look.coverMode === 'image') {
      store
        .getCover(e.meta.id)
        .then((blob) => (blob ? createImageBitmap(blob) : null))
        .then((img) => {
          if (img) {
            finish(printedTexture(coverPicture(img, e.d.Wc / e.d.Hc), this.app.maxAniso));
            img.close && img.close();
          } else typeset();
        })
        .catch(typeset);
    } else typeset();
  }

  releaseCover(e) {
    if (e.coverTex) e.coverTex.dispose();
    e.coverTex = null;
    if (e.mats) {
      setBindingArt(e.mats.cover, null);
      e.mats.cover.color.set(e.look.cloth);
    }
    e.coverState = 'none';
  }

  /**
   * The shelf as the reading lights see it (lighting.js), in centimetres from the floor in front of the face-out book:
   * where a lamp stands, which way is up, what a far one is aimed at.
   */
  lampFrame() {
    const { cameraBase, camera, width, height } = this.app;
    const F = (this._lamps ||= { s: S, M: new THREE.Matrix4(), stand: new THREE.Vector3(0, 1, 0), center: new THREE.Vector3(0, 12, 0), at: new THREE.Vector3(), aim: (l, side, v) => v.set(-0.1 * side, -1, -0.34).normalize() });
    const z = SHELF_Z + FACE_PULL;
    F.M.makeScale(S, S, S).setPosition(cameraBase.x, BASE_Y, z);
    F.foot = (l, side) => {
      // well in front of the book, beside its cover, never past the edge of the screen; with planks, on a table before the
      // shelf, its foot just under the bottom of the screen
      const out = this.standing ? 11 : 12;
      const half = (Math.tan((camera.fov * Math.PI) / 360) * (cameraBase.z - z - out * S)) / S;
      const x = Math.min(8.3 + 1.6 * l.foot, (half * width) / height - l.foot - 0.6);
      return F.at.set(side * x, this.standing ? 0 : (cameraBase.y - BASE_Y) / S - half - 0.7, out);
    };
    return F;
  }

  /** The books stand on the open ground (no plank, no bookcase). */
  get standing() {
    return this.plankStyle === 'none' && this.mode === 'row';
  }

  // ------------------------------------------------------------------ navigation
  get count() {
    return this.entries.length;
  }

  select(i, { instant = false } = {}) {
    if (!this.entries.length) return;
    i = clamp(Math.round(i), 0, this.entries.length - 1);
    this.pTarget = i;
    this.gliding = true;
    if (instant) {
      this.p = i;
      this.pv.v = 0;
    }
    this.app.invalidate();
  }

  /** Bring a book face-out, moving to its shelf first if it stands on another. */
  selectById(id) {
    const ri = this.rows.findIndex((r) => r.entries.some((e) => e.meta.id === id));
    if (ri < 0) return false;
    if (ri !== this.r) this.goToRow(ri);
    this.select(this.entries.findIndex((e) => e.meta.id === id));
    return true;
  }

  step(dir) {
    const t = performance.now();
    if (t - this.lastStep < 150) return;
    this.lastStep = t;
    this.select(Math.round(this.pTarget) + dir);
  }

  wheel(delta) {
    if (!this.entries.length) return;
    this.gliding = false;
    this.pTarget = clamp(this.pTarget + delta * 0.0042, -0.35, this.entries.length - 1 + 0.35);
    clearTimeout(this.wheelTimer);
    this.wheelTimer = setTimeout(() => {
      this.select(Math.round(this.pTarget));
    }, 140);
    this.app.invalidate();
  }

  dragStart() {
    this.dragging = true;
    this.dragP0 = this.pTarget;
    this.gliding = false;
  }

  dragMove(dxPx) {
    if (!this.dragging) return;
    const worldPerPx = this.app.worldPerPx(SHELF_Z);
    const pitch = 3.06; // world units per spine
    this.pTarget = clamp(this.dragP0 - (dxPx * worldPerPx) / pitch, -0.45, this.entries.length - 1 + 0.45);
    this.app.invalidate();
  }

  dragEnd(vxPx) {
    if (!this.dragging) return;
    this.dragging = false;
    const worldPerPx = this.app.worldPerPx(SHELF_Z);
    const fling = (-vxPx * worldPerPx) / 3.06; // books per second
    this.select(Math.round(this.pTarget + fling * 0.22));
  }

  // the bookcase: up and down between shelves
  get rowCount() {
    return this.rows.length;
  }
  goToRow(ri) {
    ri = clamp(Math.round(ri), 0, this.rows.length - 1);
    if (ri === this.r) return;
    // the shelf we leave turns its face-out book back to its spine
    this.r = ri;
    this.gliding = true;
    this.onRowChange && this.onRowChange(this.row);
    const sel = clamp(Math.round(this.row.p), 0, Math.max(0, this.entries.length - 1));
    this.selected = -1; // re-announced by update
    this.row.pTarget = sel;
    this.app.invalidate();
  }
  stepRow(dir) {
    this.goToRow(this.r + dir);
  }
  rowDragStart() {
    this.rowDragging = true;
    this.rowPos0 = this.rowPos;
  }
  rowDragMove(dyPx) {
    if (!this.rowDragging) return;
    const wpp = this.app.worldPerPx(SHELF_Z);
    // the finger carries the bookcase: up shows the shelf below
    this.rowPos = clamp(this.rowPos0 - (dyPx * wpp) / this.rowSpacing, -0.35, this.rows.length - 1 + 0.35);
    this.app.invalidate();
  }
  rowDragEnd(vyPx) {
    if (!this.rowDragging) return;
    this.rowDragging = false;
    const wpp = this.app.worldPerPx(SHELF_Z);
    const fling = (-vyPx * wpp) / this.rowSpacing;
    // a fifth of a shelf, or a flick, is enough to go to the next one
    const moved = this.rowPos - this.r + clamp(fling * 0.25, -1, 1);
    const target = Math.abs(moved) > 0.2 ? this.r + Math.sign(moved) * Math.max(1, Math.round(Math.abs(moved))) : this.r;
    if (target !== this.r) this.goToRow(target);
    this.app.invalidate();
  }

  // ------------------------------------------------------------------ lifting a book to move it
  /** Press and hold: the book comes off the shelf and follows the finger along its row. */
  liftStart(entry, clientX) {
    const i = this.entries.indexOf(entry);
    if (i < 0) return false;
    this.lift = { entry, x: entry.x, edge: 0, start: i };
    this.gliding = false;
    this.app.invalidate();
    return true;
  }

  liftMove(clientX) {
    const L = this.lift;
    if (!L) return;
    const app = this.app;
    L.x = (clientX - app.width / 2) * app.worldPerPx(SHELF_Z);
    const f = clientX / app.width;
    L.edge = f < 0.12 ? -1 : f > 0.88 ? 1 : 0;
    this.reorderLifted();
    app.invalidate();
  }

  /**
   * Swap the lifted book past its neighbours as it is carried over them. It stays in its section, except on
   * your own shelves, where carrying it over a section's first (or last) book moves it into that section.
   */
  reorderLifted() {
    const L = this.lift;
    const list = this.entries;
    const secs = this.row.sections;
    const secOf = (i) => (secs ? secs.findIndex((s) => i >= s.from && i < s.to) : 0);
    const cross = this.row.editableSections && secs;
    const me = L.entry;
    for (let guard = 0; guard < 400; guard++) {
      const i = list.indexOf(me);
      const next = list[i + 1];
      const prev = list[i - 1];
      const a = secOf(i);
      if (next && secOf(i + 1) === a && L.x > next.x) [list[i], list[i + 1]] = [next, list[i]];
      else if (prev && secOf(i - 1) === a && L.x < prev.x) [list[i], list[i - 1]] = [prev, list[i]];
      else if (cross && next && secOf(i + 1) !== a && L.x > (me.x + me.footprint / 2 + next.x - next.footprint / 2) / 2) {
        // over the gap: it becomes the first book of the next section (skipping empty ones); one step a frame,
        // so the gap has moved before it can go further
        let b = a + 1;
        while (b < secs.length - 1 && secs[b].to <= secs[b].from) b++;
        secs[a].to--;
        for (let k = a + 1; k <= b; k++) secs[k].from = i;
        for (let k = a + 1; k < b; k++) secs[k].to = i;
        L.moved = true;
        break;
      } else if (cross && prev && secOf(i - 1) !== a && L.x < (me.x - me.footprint / 2 + prev.x + prev.footprint / 2) / 2) {
        let b = a - 1;
        while (b > 0 && secs[b].to <= secs[b].from) b--;
        secs[a].from++;
        for (let k = b; k < a; k++) secs[k].to = i + 1;
        for (let k = b + 1; k < a; k++) secs[k].from = i + 1;
        L.moved = true;
        break;
      } else break;
    }
  }

  /** The section (label) a book of the current row stands in. */
  sectionOf(entry) {
    const secs = this.row.sections;
    const i = this.entries.indexOf(entry);
    if (!secs || i < 0) return '';
    const s = secs.find((x) => i >= x.from && i < x.to);
    return s ? s.label : '';
  }

  /**
   * Put it down. Returns { entry, prev, next, section } (its neighbours in its section now, and the section's
   * name on your own shelves) if it moved.
   */
  liftEnd() {
    const L = this.lift;
    if (!L) return null;
    this.lift = null;
    const i = this.entries.indexOf(L.entry);
    this.select(i);
    this.app.invalidate();
    if (i === L.start && !L.moved) return null;
    const secs = this.row.sections;
    const sec = secs ? secs.find((x) => i >= x.from && i < x.to) : null;
    const inSec = (j) => !sec || (j >= sec.from && j < sec.to);
    return {
      entry: L.entry,
      prev: inSec(i - 1) ? this.entries[i - 1] || null : null,
      next: inSec(i + 1) ? this.entries[i + 1] || null : null,
      section: this.row.editableSections ? (sec ? sec.label : '') : undefined,
    };
  }

  // ------------------------------------------------------------------ frame
  update(dt, force = false) {
    let moving = force;
    const reduced = this.reducedMotion();
    const targetView = this.viewLevel === 'shelf' ? 0 : 1;
    const targetRoom = this.viewLevel === 'room' ? 1 : 0;

    if (dt > 0 && !reduced) {
      const prevV = this.viewT;
      this.viewT = smoothDamp(this.viewT, targetView, this.viewTV, 0.26, dt);
      if (Math.abs(this.viewT - targetView) < 0.0008 && Math.abs(this.viewTV.v) < 0.002) {
        this.viewT = targetView;
        this.viewTV.v = 0;
      }
      if (Math.abs(this.viewT - prevV) > 1e-6) moving = true;

      const prevR = this.roomT;
      this.roomT = smoothDamp(this.roomT, targetRoom, this.roomTV, 0.28, dt);
      if (Math.abs(this.roomT - targetRoom) < 0.0008 && Math.abs(this.roomTV.v) < 0.002) {
        this.roomT = targetRoom;
        this.roomTV.v = 0;
      }
      if (Math.abs(this.roomT - prevR) > 1e-6) moving = true;

      const prevSY = this.caseScrollY;
      this.caseScrollY = smoothDamp(this.caseScrollY, this.caseScrollTargetY, this.caseScrollYV, this.caseDragging ? 0.05 : 0.14, dt);
      if (Math.abs(this.caseScrollY - this.caseScrollTargetY) < 0.002 && Math.abs(this.caseScrollYV.v) < 0.005) {
        this.caseScrollY = this.caseScrollTargetY;
        this.caseScrollYV.v = 0;
      }
      if (Math.abs(this.caseScrollY - prevSY) > 1e-5) moving = true;

      const prevSX = this.roomScrollX;
      this.roomScrollX = smoothDamp(this.roomScrollX, this.roomScrollTargetX, this.roomScrollXV, this.roomDragging ? 0.05 : 0.14, dt);
      if (Math.abs(this.roomScrollX - this.roomScrollTargetX) < 0.002 && Math.abs(this.roomScrollXV.v) < 0.005) {
        this.roomScrollX = this.roomScrollTargetX;
        this.roomScrollXV.v = 0;
      }
      if (Math.abs(this.roomScrollX - prevSX) > 1e-5) moving = true;
    } else if (reduced || dt === 0) {
      if (this.viewT !== targetView) {
        this.viewT = targetView;
        this.viewTV.v = 0;
        moving = true;
      }
      if (this.roomT !== targetRoom) {
        this.roomT = targetRoom;
        this.roomTV.v = 0;
        moving = true;
      }
      this.caseScrollY = this.caseScrollTargetY;
      this.roomScrollX = this.roomScrollTargetX;
    }

    // the bookcase eases to its shelf
    if (!this.rowDragging) {
      const before = this.rowPos;
      this.rowPos = dt > 0 ? smoothDamp(this.rowPos, this.r, this.rowV, 0.26, dt) : this.r;
      if (Math.abs(this.rowPos - this.r) < 0.0008 && Math.abs(this.rowV.v) < 0.002) this.rowPos = this.r;
      if (Math.abs(this.rowPos - before) > 1e-6) moving = true;
    } else moving = true;
    // carrying a book to an edge scrolls the row under it
    if (this.lift && this.lift.edge && dt > 0) {
      this.pTarget = clamp(this.pTarget + this.lift.edge * dt * 7, 0, Math.max(0, this.entries.length - 1));
      this.reorderLifted();
      moving = true;
    }

    // Position and fade the 3D bookcase outer cabinets
    if (this.bookcases.length) {
      const vt = smoothstep(0, 1, this.viewT);
      const rt = smoothstep(0, 1, this.roomT);
      const activeAlpha = smoothstep(0.12, 0.88, this.viewT);
      const otherAlpha = activeAlpha * smoothstep(0.05, 0.85, this.roomT);
      for (let bi = 0; bi < this.bookcases.length; bi++) {
        const bc = this.bookcases[bi];
        if (!bc.cabinet) continue;
        const isActive = bi === this.activeBookcase;
        const alpha = isActive ? activeAlpha : otherAlpha;
        bc.cabinet.setOpacity(alpha);
        if (alpha > 0.005) {
          const x = this.caseX(bi);
          const yTarget = this.caseShelfY(bi, 0);
          let y = yTarget;
          let sy = 1;
          if (isActive && vt < 0.999 && bc.rowIndices.length) {
            const firstRi = bc.rowIndices[0];
            const yShelf0 = (this.rowPos - firstRi) * this.rowSpacing + BASE_Y;
            y = lerp(yShelf0, yTarget, vt);
            sy = lerp(this.rowSpacing / CASE_ROW_SPACING, 1, vt);
          }
          bc.cabinet.group.position.set(x, y, 0);
          bc.cabinet.group.scale.set(1, sy, 1);
        }
      }
    }

    for (let ri = 0; ri < this.rows.length; ri++) if (this.updateRow(this.rows[ri], ri, dt)) moving = true;
    if (this.manageBuilt()) moving = true;
    // arranged books glide in from where they stood
    for (const e of this.all.values())
      if (e.off) {
        e.off.multiplyScalar(dt > 0 ? Math.exp(-dt * 5.5) : 1);
        if (e.off.lengthSq() < 1e-4) e.off = null;
        else {
          e.slot.position.add(e.off);
          moving = true;
        }
      }
    // (how far it has gone since the last frame: books along it, shelves up or down)
    const gone = Math.abs(this.p - this.pWas) + 4 * Math.abs(this.rowPos - this.rowWas);
    this.pWas = this.p;
    this.rowWas = this.rowPos;
    if (this.app.stage) this.app.stage.rushing = dt > 0 && gone > 4 * dt;
    this.layBoxes(moving);
    return moving || this.dragging || this.caseDragging || this.roomDragging;
  }

  /**
   * Every book you can see as an upright box: what each takes of its neighbours' light (its gates), and what they all
   * take from the ground they stand on (stage.js).
   */
  layBoxes(force) {
    const { app } = this;
    if (!app.stage) return;
    const cam = app.cameraBase;
    const reach = (Math.tan((app.camera.fov * Math.PI) / 360) * (cam.z - SHELF_Z) * app.width) / app.height + 7;
    const all = [];
    let sum = 0;
    for (const row of this.rows) {
      const seen = [];
      for (const e of row.entries) {
        const p = e.slot.position;
        if (!e.slot.visible && e !== this.hiddenEntry) continue;
        const c = Math.cos(e.yaw);
        const s = Math.sin(e.yaw);
        const w = (e.d.closedW * S) / 2;
        const t = (e.d.T * S) / 2;
        const b = (e.box ||= { color: new THREE.Color() });
        const h = (e.d.Hc * S) / 2;
        Object.assign(b, { x: p.x, z: p.z, yaw: e.yaw, w, t, y0: p.y - h, y1: p.y + h, front: p.z + Math.abs(s) * w + Math.abs(c) * t });
        b.color.set(e.look.cloth).multiplyScalar(0.85);
        // its corners: (x, z) twice in each vector
        b.c = [p.x - w * c - t * s, p.z + w * s - t * c, p.x + w * c - t * s, p.z - w * s - t * c, p.x + w * c + t * s, p.z - w * s + t * c, p.x - w * c + t * s, p.z + w * s + t * c];
        if (e === this.hiddenEntry) continue; // (it's in your hands)
        seen.push(e);
        sum = (sum * 31 + p.x * 7.13 + p.y * 3.77 + p.z * 5.39 + e.yaw * 11.7 + h) % 1e9;
        // (the book in front stands a little before the others: no light gets through behind it)
        const behind = Math.max(0, Math.min(FACE_PULL, p.z - SHELF_Z - t + 0.6)) * Math.abs(c) * Math.abs(c);
        if (Math.abs(p.x) < reach) all.push(behind > 0.05 ? { ...b, z: p.z - behind / 2, t: t + behind / 2 } : b);
      }
      seen.forEach((e, i) => {
        if (!e.mats) return;
        const { gateC, gateT, foot } = e.mats.gates;
        const near = [seen[i - 1], seen[i + 1]].filter(Boolean);
        // … and one or two standing further forward, a little way off
        for (let k = 2; k < 5 && near.length < GATES; k++) for (const f of [seen[i - k], seen[i + k]]) if (f && near.length < GATES && f.box.front > e.box.front + 0.4) near.push(f);
        for (let k = 0; k < GATES; k++) {
          const f = near[k];
          if (!f) {
            gateT.value[k].set(0, 0);
            continue;
          }
          const { c } = f.box;
          gateC.value[2 * k].set(c[0], c[1], c[2], c[3]);
          gateC.value[2 * k + 1].set(c[4], c[5], c[6], c[7]);
          gateT.value[k].set(f.box.x < e.box.x ? -1 : 1, f.box.y1);
        }
        foot.value = this.lift && this.lift.entry === e ? -1e4 : e.box.y0;
      });
    }
    const h = this.hiddenEntry;
    if (h && h.mats) {
      for (const g of h.mats.gates.gateT.value) g.set(0, 0);
      h.mats.gates.foot.value = -1e4;
    }
    const lamps = app.lamps ? app.lamps.boxes() : [];
    for (const b of lamps) sum = (sum * 31 + Math.round(b.x * 100) * 7.13 + Math.round(b.z * 100) * 3.77 + Math.round(b.y1 * 100) * 5.39) % 1e9; // (a candle burns down a hair every frame)
    if (this.viewT > 0.15) {
      if (this.boxSum !== -1) {
        this.boxSum = -1;
        app.stage.lay([]);
        app.stage.stand({ rows: [], sweep: false, back: BACK_Z - 0.4, front: FRONT_Z, mirror: 0, ledge: 0 });
      }
      return;
    }
    if (!force && sum === this.boxSum) return;
    this.boxSum = sum;
    all.sort((a, b) => Math.abs(a.x) - Math.abs(b.x));
    const planks = this.rows.filter((r) => r.deco && r.deco.plank && r.deco.plank.visible).map((r) => r.deco.plank);
    const board = (y1, thick) => all.unshift({ x: 0, z: (BACK_Z + FRONT_Z) / 2, yaw: 0, w: 300, t: (FRONT_Z - BACK_Z) / 2, y0: y1 - thick, y1, color: BLACK });
    for (const p of planks) board(p.position.y, p.userData.thickness);
    const rows = this.rows.map((r, i) => (this.rowPos - i) * this.rowSpacing + BASE_Y).filter((y, i) => Math.abs(i - this.rowPos) < 1.75);
    const sweep = this.standing;
    const ledge = sweep || planks.length ? 0 : PLANK_T; // (a bookcase without planks: its boards come out of the wall)
    if (ledge) for (const y of rows) board(y, ledge);
    app.stage.lay(sweep ? [...lamps, ...all] : all);
    rows.sort((a, b) => Math.abs(a - BASE_Y) - Math.abs(b - BASE_Y));
    app.stage.stand({ rows, sweep, back: sweep ? SHELF_Z : BACK_Z - 0.4, front: FRONT_Z, mirror: sweep ? 0.6 : planks.length ? 1 : 0, ledge });
  }

  updateRow(row, ri, dt) {
    const n = row.entries.length;
    const current = ri === this.r;
    const rowY = (this.rowPos - ri) * this.rowSpacing;
    const vt = smoothstep(0, 1, this.viewT);
    const inOverview = this.mode === 'case' && vt > 0.0005 && this.bookcases.length > 0;
    let bcIdx = -1;
    let localK = 0;
    if (inOverview) {
      bcIdx = this.bookcases.findIndex((b) => b.rowIndices.includes(ri));
      if (bcIdx >= 0) localK = this.bookcases[bcIdx].rowIndices.indexOf(ri);
    }
    const isActiveBc = bcIdx === this.activeBookcase;
    // the shelf below peeks in at the bottom; the one above stays out of the header until you go to it. On a
    // tall screen the one below would run under the footer, so there it only shows while the bookcase moves;
    // while a book is open only its own shelf stands (the reader bar sits where the next would peek in)
    const rel = ri - this.rowPos;
    const app = this.app;
    const caseMoving = this.rowDragging || Math.abs(this.rowPos - this.r) > 0.02;
    const below = app.reader && app.reader.isOpen ? 0.55 : caseMoving || app.width > app.height ? 1.7 : 0.55;
    const shelfVisible = rel > -0.55 && rel < below;
    const ovVisible = inOverview && bcIdx >= 0 && (isActiveBc ? true : this.roomT > 0.02);
    const visible = inOverview ? ovVisible : shelfVisible;
    this.updateDeco(row, rowY, shelfVisible && vt < 0.25);
    if (!n) return false;
    let moving = false;
    if (current && this.viewLevel === 'shelf') {
      const before = row.p;
      if (dt > 0) row.p = smoothDamp(row.p, row.pTarget, row.pv, this.dragging ? 0.06 : this.gliding ? 0.22 : 0.12, dt);
      if (Math.abs(row.p - before) > 1e-5) moving = true;
      if (Math.abs(row.p - row.pTarget) < 0.0005 && Math.abs(row.pv.v) < 0.001) {
        row.p = row.pTarget;
        this.gliding = false;
      }
    }
    const pc = clamp(row.p, 0, n - 1);

    // selection follows the nearest book
    if (current && this.viewLevel === 'shelf') {
      const sel = clamp(Math.round(pc), 0, n - 1);
      if (sel !== row.selected) {
        row.selected = sel;
        this.onSelect && this.onSelect(row.entries[sel], sel);
      }
    }

    // yaws: face-out amount from distance to the continuous position (only on the current shelf, in shelf view,
    // and not while a book is being carried)
    const smoothT = this.gliding ? 0.36 : this.dragging ? 0.12 : 0.2;
    const faceAllowed = current && !this.lift && this.viewLevel === 'shelf';
    for (let i = 0; i < n; i++) {
      const e = row.entries[i];
      const f = faceAllowed ? smoothstep(0, 1, clamp(1 - Math.abs(i - pc), 0, 1)) : 0;
      const target = (Math.PI / 2) * (1 - f);
      const prev = e.yaw;
      e.yaw = dt > 0 ? smoothDamp(e.yaw, target, e.yawV, smoothT, dt) : target;
      if (Math.abs(e.yaw - prev) > 1e-5) moving = true;
      // lazily hold covers for books near the centre of the current shelf
      const dist = Math.abs(i - pc);
      if (this.viewLevel === 'shelf' && current && dist < 4.5) this.ensureCover(e);
      else if (e.coverState === 'ready' && (this.viewLevel !== 'shelf' || (current ? dist > 8 : Math.abs(ri - this.rowPos) > 1.2))) this.releaseCover(e);
    }

    // footprints, with a gap between sections
    const startsSection = new Set(row.sections ? row.sections.slice(1).map((s) => s.from) : []);
    let x = 0;
    const centers = new Array(n);
    for (let i = 0; i < n; i++) {
      const e = row.entries[i];
      if (startsSection.has(i)) x += SECTION_GAP;
      const c = Math.cos(e.yaw);
      const s = Math.sin(e.yaw);
      const face = c; // 1 when face-out
      const w = (Math.abs(c) * e.d.closedW + Math.abs(s) * e.d.T) * S + SPINE_GAP + (FACE_GAP - SPINE_GAP) * face;
      centers[i] = x + w / 2;
      x += w;
      e.footprint = w;
    }
    const i0 = Math.floor(pc);
    const i1 = Math.min(n - 1, i0 + 1);
    const fr = pc - i0;
    const cx = centers[i0] + (centers[i1] - centers[i0]) * fr;
    const gap = current && this.viewLevel === 'shelf' ? this.openGapWidth * this.openGap : 0;
    const sel = row.selected;

    // Precompute strictly bay-bounded spine-out X positions for bookcase/room views so no book ever pokes out the sides
    let bayXs = null;
    let fitCount = n;
    let bayBaseY = rowY + BASE_Y;
    if (inOverview && bcIdx >= 0) {
      const cxCase = this.caseX(bcIdx);
      const usableW = BAY_W - 2 * BAY_PAD;
      const leftEdge = cxCase - BAY_W / 2 + BAY_PAD;
      bayXs = new Array(n);
      let cursor = 0;
      fitCount = 0;
      for (let i = 0; i < n; i++) {
        const sw = row.entries[i].d.T * S + SPINE_GAP * 0.65;
        if (cursor + sw <= usableW) {
          bayXs[i] = leftEdge + cursor + sw / 2;
          cursor += sw;
          fitCount = i + 1;
        } else {
          bayXs[i] = leftEdge + Math.max(0, usableW - sw / 2);
        }
      }
      const targetCaseY = this.caseShelfY(bcIdx, localK);
      bayBaseY = isActiveBc ? lerp(rowY + BASE_Y, targetCaseY, vt) : targetCaseY;
    }

    for (let i = 0; i < n; i++) {
      const e = row.entries[i];
      e.row = ri;
      let xi = centers[i] - cx;
      if (gap > 0 && i !== sel) xi += i < sel ? -gap : gap;
      const face = Math.cos(e.yaw);
      const halfDepth = (Math.abs(Math.sin(e.yaw)) * e.d.closedW + Math.abs(face) * e.d.T) * 0.5 * S;
      const shelfZ = SHELF_Z + FACE_PULL * Math.max(0, face) - halfDepth;
      const bayZ = SHELF_Z - (e.d.closedW * 0.5) * S;

      let px = xi;
      let pz = shelfZ;
      let y = rowY + BASE_Y + (e.d.Hc * S) / 2;
      let bookVisible = visible && e !== this.hiddenEntry;

      if (inOverview && bayXs) {
        px = isActiveBc ? lerp(xi, bayXs[i], vt) : bayXs[i];
        pz = isActiveBc ? lerp(shelfZ, bayZ, vt) : bayZ;
        y = bayBaseY + (e.d.Hc * S) / 2;
        if (i >= fitCount && (!isActiveBc || vt > 0.35)) bookVisible = false;
      }

      e.x = px;
      e.z = pz;
      if (this.lift && this.lift.entry === e) {
        px = this.lift.x;
        y += 1.4;
        pz += 2.4;
        moving = true;
      }
      e.slot.position.set(px, y, pz);
      e.slot.rotation.y = e.yaw;
      e.slot.visible = bookVisible;
    }
    // section labels sit on the plank's edge under their sections (shelf mode only)
    const d = row.deco;
    const reading = !!(this.app.reader && this.app.reader.isOpen);
    if (d && d.labels.length) {
      const yL = rowY + BASE_Y - (d.plank ? d.plank.userData.thickness : 1.3) / 2;
      const placed = [];
      d.labels.forEach((m) => {
        const s = row.sections[m.userData.tab.section];
        if (!s || s.to <= s.from) return void (m.visible = false);
        const a = row.entries[s.from];
        const b = row.entries[s.to - 1];
        const x0 = a.x - a.footprint / 2;
        const x1 = b.x + b.footprint / 2;
        let mid = (x0 + x1) / 2;
        const pl = d.plate && d.plate.visible ? d.plate : null;
        let hide = false;
        if (pl) {
          const half = m.userData.width / 2;
          const clear = pl.position.x + pl.userData.width / 2 + 0.3 + half;
          if (mid < clear && mid + half > pl.position.x - pl.userData.width / 2 - 0.3) {
            if (clear - half < x1 - 0.4) mid = clear;
            else hide = true;
          }
        }
        m.position.set(mid, yL, FRONT_Z + 0.03);
        m.visible = shelfVisible && vt < 0.25 && !hide && !reading;
        if (m.visible) placed.push({ m, l: mid - m.userData.width / 2, r: mid + m.userData.width / 2, own: current && row.selected >= s.from && row.selected < s.to });
      });
      placed.sort((p, q) => (q.own ? 1 : 0) - (p.own ? 1 : 0) || Math.abs(p.l + p.r) - Math.abs(q.l + q.r));
      const shown = [];
      for (const p of placed) {
        if (shown.some((q) => p.l < q.r + 0.35 && p.r > q.l - 0.35)) p.m.visible = false;
        else shown.push(p);
      }
    }
    return moving;
  }

  updateDeco(row, rowY, visible) {
    const d = row.deco;
    if (!d) return;
    if (d.plank) {
      d.plank.position.y = rowY + BASE_Y;
      d.plank.visible = visible;
    }
    if (d.plate) {
      const app = this.app;
      const halfW = Math.tan(((app.camera.fov * Math.PI) / 180) / 2) * (app.cameraBase.z - FRONT_Z) * (app.width / app.height);
      const t = d.plank ? d.plank.userData.thickness : 1.3;
      d.plate.position.set(app.cameraBase.x - halfW * 0.9 + d.plate.userData.width / 2, rowY + BASE_Y - t / 2, FRONT_Z + 0.04);
      d.plate.visible = visible && Math.abs(this.rows.indexOf(row) - this.rowPos) < 0.6 && !(this.app.reader && this.app.reader.isOpen);
    }
    if (!row.entries.length) for (const b of d.ends) b.visible = false;
  }

  // ------------------------------------------------------------------ picking
  /** What is under the pointer: a bookcase ({ bookcase }), a shelf bay ({ bay }), a book ({ entry }), a section label ({ tab }) or a shelf's plate ({ plate }). */
  pick(ndc) {
    this.raycaster.setFromCamera(ndc, this.app.camera);
    if (this.viewLevel === 'room') {
      const objs = [];
      for (let bi = 0; bi < this.bookcases.length; bi++) {
        const bc = this.bookcases[bi];
        if (!bc.cabinet || !bc.cabinet.group.visible) continue;
        objs.push(...bc.cabinet.pickMeshes);
        for (const ri of bc.rowIndices) {
          for (const e of this.rows[ri].entries) if (e.slot.visible && e.model) objs.push(...e.model.pickables());
        }
      }
      const hit = this.raycaster.intersectObjects(objs, false)[0];
      if (!hit) return null;
      const u = hit.object.userData;
      if (u.bookcaseId) {
        const idx = this.bookcases.findIndex((b) => b.id === u.bookcaseId);
        if (idx >= 0) return { bookcase: { index: idx, id: u.bookcaseId } };
      }
      if (u.entry) {
        const idx = this.bookcases.findIndex((b) => b.rowIndices.includes(u.entry.row));
        if (idx >= 0) return { bookcase: { index: idx, id: this.bookcases[idx].id } };
      }
      return null;
    }
    if (this.viewLevel === 'bookcase') {
      const bc = this.bookcases[this.activeBookcase];
      if (!bc) return null;
      const objs = [];
      for (const ri of bc.rowIndices) {
        for (const e of this.rows[ri].entries) if (e.slot.visible && e.model) objs.push(...e.model.pickables());
      }
      if (bc.cabinet) objs.push(...bc.cabinet.bayPlanes);
      const hit = this.raycaster.intersectObjects(objs, false)[0];
      if (!hit) return null;
      const u = hit.object.userData;
      if (u.entry) return { bay: { rowIndex: u.entry.row, entry: u.entry } };
      if (u.bay) {
        const ri = bc.rowIndices[u.bay.localRow];
        if (ri != null) return { bay: { rowIndex: ri, entry: null } };
      }
      return null;
    }
    const objs = [];
    for (const row of this.rows) {
      for (const e of row.entries) if (e.slot.visible && e.model) objs.push(...e.model.pickables());
      if (row.deco) {
        for (const l of row.deco.labels) if (l.visible) objs.push(l);
        if (row.deco.plate && row.deco.plate.visible) objs.push(row.deco.plate);
      }
    }
    const hit = this.raycaster.intersectObjects(objs, false)[0];
    if (!hit) return null;
    const u = hit.object.userData;
    if (u.tab) {
      const row = this.rows.find((r) => r.deco && r.deco.labels.includes(hit.object));
      return { tab: { row, section: row.sections[u.tab.section] } };
    }
    if (u.plate) return { plate: u.plate };
    return { entry: u.entry, object: hit.object, point: hit.point };
  }

  /** Screen-space rectangle of the selected book's front cover. */
  coverRect(e) {
    if (!e || !e.model) return null;
    const d = e.d;
    const pts = [];
    const v = new THREE.Vector3();
    for (const sx of [d.jb, d.jb + d.Wc])
      for (const sy of [-d.Hc / 2, d.Hc / 2]) {
        v.set(sx, sy, d.tp + d.bt);
        e.model.group.localToWorld(v);
        v.project(this.app.camera);
        pts.push(v.clone());
      }
    const W = this.app.width;
    const H = this.app.height;
    const xs = pts.map((p) => (p.x * 0.5 + 0.5) * W);
    const ys = pts.map((p) => (-p.y * 0.5 + 0.5) * H);
    return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
  }

  entryIndex(e) {
    return this.entries.indexOf(e);
  }
}
