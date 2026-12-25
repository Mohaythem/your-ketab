// 3D open-back bookcase cabinets for Bookcase and Room overview modes.
// Supports all 4 architectural frame styles ('oak', 'painted', 'glass', 'none') with NO solid back panel
// so the room wall and light shine cleanly behind the books.

import * as THREE from 'three';
import { makeSkin } from './binding.js';
import { pictureFrom } from './bookmats.js';
import { FONTS } from './textures.js';
import { labelText } from './shelfdeco.js';

export const BAY_W = 46; // interior clear width between left and right uprights
export const BAY_PAD = 0.85; // inner horizontal margin so books never touch the uprights
export const CASE_ROW_SPACING = 22.0; // compressed vertical shelf-to-shelf pitch in bookcase/room views
export const CASE_OUTER_W = 49.4; // nominal outer width including uprights & crown overhang
export const CASE_GAP = 11.0; // breathing room between adjacent bookcases in room view
export const CASE_PITCH = CASE_OUTER_W + CASE_GAP;
export const CASE_FRONT_Z = -34.6; // just in front of spine plane (-36)
export const CASE_BACK_Z = -50.2; // aligned with shelf BACK_Z
export const CASE_DEPTH = CASE_FRONT_Z - CASE_BACK_Z;

const RTL_RE = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufe7f\ufe80-\ufeff]/;

let sharedOakTex = null;
function getOakTexture(onLoad) {
  if (sharedOakTex) return sharedOakTex;
  sharedOakTex = pictureFrom('assets/oak.webp', '#af865b', onLoad);
  sharedOakTex.colorSpace = THREE.SRGBColorSpace;
  sharedOakTex.wrapS = THREE.RepeatWrapping;
  sharedOakTex.wrapT = THREE.RepeatWrapping;
  sharedOakTex.anisotropy = 8;
  return sharedOakTex;
}

/** Create a BoxGeometry whose UVs are scaled in world units so oak grain never stretches. */
function makeBox(w, h, d, tile = 32) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  const nor = g.attributes.normal;
  const pos = g.attributes.position;
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(nor.getX(i));
    const ny = Math.abs(nor.getY(i));
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    if (nx > 0.5) uv.setXY(i, (z + d / 2) / tile, (y + h / 2) / tile);
    else if (ny > 0.5) uv.setXY(i, (x + w / 2) / tile, (z + d / 2) / tile);
    else uv.setXY(i, (x + w / 2) / tile, (y + h / 2) / tile);
  }
  uv.needsUpdate = true;
  return g;
}

function makeGlassEdgeTexture() {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 32;
  const ctx = c.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 0, 32);
  for (const [at, tone] of [
    [0, '#f2fffa'],
    [0.12, '#cfe9de'],
    [0.24, '#6fa593'],
    [0.5, '#4d8a76'],
    [0.78, '#7db09f'],
    [0.9, '#bfe0d3'],
    [1, '#e9fbf4'],
  ]) {
    grad.addColorStop(at, tone);
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 4, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Crisp bookcase title texture above the crown using Sparrr Serif + IBM Plex Sans Arabic, RTL-aware. */
function drawTitleTexture(text, fgHex) {
  const clean = String(text || 'Bookcase').trim() || 'Bookcase';
  const rtl = RTL_RE.test(clean);
  const W = 1024;
  const H = 160;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = fgHex || '#1a1917';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if ('direction' in ctx) ctx.direction = rtl ? 'rtl' : 'ltr';

  let fontSize = 68;
  const family = `${FONTS.serif}, "IBM Plex Sans Arabic", Georgia, serif`;
  ctx.font = `400 ${fontSize}px ${family}`;
  const maxW = W - 48;
  let measured = ctx.measureText(clean).width;
  if (measured > maxW) {
    fontSize = Math.max(36, Math.floor((fontSize * maxW) / measured));
    ctx.font = `400 ${fontSize}px ${family}`;
  }
  let shown = clean;
  while (shown.length > 4 && ctx.measureText(shown).width > maxW) {
    shown = shown.slice(0, -2).trimEnd() + '…';
  }
  ctx.fillText(shown, W / 2, H / 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return { tex, aspect: W / H };
}

/** Small architectural shelf label plate rendered on the front plank edge in bookcase view. */
function drawShelfTagTexture(text, style, dark) {
  const clean = labelText(text) || String(text || '').trim();
  const rtl = RTL_RE.test(clean);
  const W = 512;
  const H = 72;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, W, H);

  if (style === 'oak' || style === 'painted') {
    // subtle cream/parchment card with brass hairline border
    ctx.fillStyle = dark && style === 'painted' ? 'rgba(34,31,27,0.92)' : 'rgba(241,235,220,0.94)';
    ctx.fillRect(6, 6, W - 12, H - 12);
    ctx.strokeStyle = 'rgba(199,154,78,0.85)';
    ctx.lineWidth = 4;
    ctx.strokeRect(8, 8, W - 16, H - 16);
    ctx.fillStyle = dark && style === 'painted' ? '#ede7da' : '#2b2723';
  } else {
    // glass / none: quiet translucent pill
    ctx.fillStyle = dark ? 'rgba(22,20,18,0.68)' : 'rgba(242,239,232,0.78)';
    ctx.fillRect(10, 8, W - 20, H - 16);
    ctx.fillStyle = dark ? '#ece8df' : '#24221f';
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if ('direction' in ctx) ctx.direction = rtl ? 'rtl' : 'ltr';
  const fontFamily = rtl ? `${FONTS.serif}, "IBM Plex Sans Arabic", serif` : `${FONTS.caps}, ${FONTS.serif}, serif`;
  let fs = rtl ? 36 : 34;
  ctx.font = `400 ${fs}px ${fontFamily}`;
  const maxW = W - 44;
  let shown = clean;
  while (shown.length > 4 && ctx.measureText(shown).width > maxW) {
    shown = shown.slice(0, -2).trimEnd() + '…';
  }
  ctx.fillText(shown, W / 2, H / 2 + (rtl ? 0 : 1));
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export class BookcaseCabinet {
  /**
   * @param {object} opts
   * @param {string} opts.id
   * @param {string} opts.name
   * @param {'oak'|'painted'|'glass'|'none'} opts.frame
   * @param {number} opts.rowCount
   * @param {string[]} opts.rowLabels
   * @param {boolean} opts.dark
   * @param {string} opts.fgHex
   * @param {object} opts.app
   */
  constructor({ id, name, frame = 'oak', rowCount = 1, rowLabels = [], dark = false, fgHex = '#1a1917', app }) {
    this.id = id;
    this.name = name || 'Bookcase';
    this.frame = frame;
    this.rowCount = rowCount;
    this.displayRows = Math.max(1, rowCount);
    this.rowLabels = rowLabels;
    this.dark = !!dark;
    this.fgHex = fgHex || (dark ? '#f4f4f0' : '#1a1917');
    this.app = app;

    this.group = new THREE.Group();
    this.group.name = `bookcase:${id}`;
    this.geoms = [];
    this.mats = []; // { mat, baseOpacity, role }
    this.textures = []; // per-instance textures only (never shared oak)
    this.pickMeshes = [];
    this.bayPlanes = [];
    this.titleMesh = null;
    this.opacity = 0;

    this.build();
    this.setOpacity(0);
  }

  trackGeom(g) {
    this.geoms.push(g);
    return g;
  }

  trackMat(mat, baseOpacity = 1, role = 'frame') {
    this.mats.push({ mat, baseOpacity, role });
    return mat;
  }

  trackTex(tex) {
    this.textures.push(tex);
    return tex;
  }

  addBox(w, h, d, mat, x, y, z, { renderOrder = 0, pickable = false } = {}) {
    const g = this.trackGeom(makeBox(w, h, d));
    const m = new THREE.Mesh(g, mat);
    m.position.set(x, y, z);
    if (renderOrder) m.renderOrder = renderOrder;
    if (pickable) {
      m.userData.bookcaseId = this.id;
      this.pickMeshes.push(m);
    }
    this.group.add(m);
    return m;
  }

  build() {
    const n = this.displayRows;
    const style = this.frame;
    const zMid = (CASE_BACK_Z + CASE_FRONT_Z) / 2;
    const D = CASE_DEPTH;

    const topInnerY = CASE_ROW_SPACING - 0.6; // clearance above shelf 0 books
    const bottomShelfY = -(n - 1) * CASE_ROW_SPACING;

    let sideW = 1.6;
    let crownH = 2.0;
    let plinthH = 2.6;
    let plankT = 1.25;

    if (style === 'oak') {
      const oakTex = getOakTexture(() => this.app && this.app.invalidate());
      const mat = this.trackMat(makeSkin({ map: oakTex, rough: 0.44, gloss: 0.72 }), 1, 'oak');
      const totalUprightH = topInnerY - (bottomShelfY - plankT - plinthH);
      const uprightMidY = (topInnerY + (bottomShelfY - plankT - plinthH)) / 2;

      // Left & right solid oak uprights (open back: NO back panel!)
      this.addBox(sideW, totalUprightH, D, mat, -(BAY_W / 2 + sideW / 2), uprightMidY, zMid, { pickable: true });
      this.addBox(sideW, totalUprightH, D, mat, BAY_W / 2 + sideW / 2, uprightMidY, zMid, { pickable: true });

      // Beveled oak top crown / cap (overhanging cornice + lower trim)
      const capW = BAY_W + sideW * 2 + 1.4;
      const capD = D + 0.65;
      this.addBox(capW, crownH * 0.58, capD, mat, 0, topInnerY + crownH * 0.71, zMid + 0.28, { pickable: true });
      this.addBox(BAY_W + sideW * 2 + 0.45, crownH * 0.44, D + 0.2, mat, 0, topInnerY + crownH * 0.22, zMid + 0.08, { pickable: true });

      // Bottom plinth / base (recessed slightly at the front toe-kick)
      this.addBox(BAY_W + sideW * 2, plinthH, D - 0.45, mat, 0, bottomShelfY - plankT - plinthH / 2, zMid - 0.22, { pickable: true });

      // Interior oak shelf planks spanning strictly between uprights
      for (let k = 0; k < n; k++) {
        const yTop = -k * CASE_ROW_SPACING;
        this.addBox(BAY_W, plankT, D - 0.15, mat, 0, yTop - plankT / 2, zMid - 0.05);
      }
    } else if (style === 'painted') {
      sideW = 1.5;
      crownH = 1.8;
      plinthH = 2.4;
      plankT = 1.2;
      const col = this.dark ? 0x26241f : 0xd8d4c8;
      const mat = this.trackMat(makeSkin({ color: col, rough: 0.56, gloss: 0.45 }), 1, 'painted');
      const totalUprightH = topInnerY - (bottomShelfY - plankT - plinthH);
      const uprightMidY = (topInnerY + (bottomShelfY - plankT - plinthH)) / 2;

      // Left & right architectural painted uprights (open back!)
      this.addBox(sideW, totalUprightH, D, mat, -(BAY_W / 2 + sideW / 2), uprightMidY, zMid, { pickable: true });
      this.addBox(sideW, totalUprightH, D, mat, BAY_W / 2 + sideW / 2, uprightMidY, zMid, { pickable: true });

      // Architectural top cap
      this.addBox(BAY_W + sideW * 2 + 0.7, crownH, D + 0.35, mat, 0, topInnerY + crownH / 2, zMid + 0.14, { pickable: true });

      // Bottom plinth
      this.addBox(BAY_W + sideW * 2, plinthH, D - 0.35, mat, 0, bottomShelfY - plankT - plinthH / 2, zMid - 0.16, { pickable: true });

      // Interior painted planks
      for (let k = 0; k < n; k++) {
        const yTop = -k * CASE_ROW_SPACING;
        this.addBox(BAY_W, plankT, D - 0.15, mat, 0, yTop - plankT / 2, zMid - 0.05);
      }
    } else if (style === 'glass') {
      sideW = 0.7;
      crownH = 0.7;
      plinthH = 1.4;
      plankT = 0.38;
      const brassMat = this.trackMat(makeSkin({ color: 0xc79a4e, metal: 1, rough: 0.3 }), 1, 'brass');
      const glassMat = this.trackMat(makeSkin({ color: 0xd9ece4, rough: 0.18, gloss: 1, opacity: 0.4 }), 0.4, 'glass');
      const edgeTex = this.trackTex(makeGlassEdgeTexture());
      const edgeMat = this.trackMat(makeSkin({ map: edgeTex, rough: 0.2, gloss: 1, opacity: 0.92 }), 0.92, 'glass-edge');

      const post = 0.62;
      const rail = 0.5;
      const bottomY = bottomShelfY - plankT - plinthH;
      const totalH = topInnerY + crownH - bottomY;
      const midY = (topInnerY + crownH + bottomY) / 2;
      const xOuter = BAY_W / 2 + post / 2;
      const zF = CASE_FRONT_Z - post / 2;
      const zB = CASE_BACK_Z + post / 2;

      // 4 slender brushed brass vertical uprights (open back & open sides!)
      for (const sx of [-1, 1]) {
        this.addBox(post, totalH, post, brassMat, sx * xOuter, midY, zF, { pickable: true });
        this.addBox(post, totalH, post, brassMat, sx * xOuter, midY, zB, { pickable: true });
      }

      // Top & bottom brushed brass perimeter rails (front, back, left, right)
      const railW = BAY_W + post * 2;
      for (const ry of [topInnerY + crownH - rail / 2, bottomY + rail / 2]) {
        this.addBox(railW, rail, rail, brassMat, 0, ry, zF, { pickable: true });
        this.addBox(railW, rail, rail, brassMat, 0, ry, zB, { pickable: true });
        this.addBox(rail, rail, D, brassMat, -xOuter, ry, zMid, { pickable: true });
        this.addBox(rail, rail, D, brassMat, xOuter, ry, zMid, { pickable: true });
      }

      // Interior translucent tempered glass shelves + green-edge front lip + side brass bars
      for (let k = 0; k < n; k++) {
        const yTop = -k * CASE_ROW_SPACING;
        this.addBox(BAY_W, plankT, D - 0.5, glassMat, 0, yTop - plankT / 2, zMid, { renderOrder: 2 });
        const lipG = this.trackGeom(new THREE.PlaneGeometry(BAY_W, plankT));
        const lip = new THREE.Mesh(lipG, edgeMat);
        lip.position.set(0, yTop - plankT / 2, CASE_FRONT_Z - 0.24);
        lip.renderOrder = 3;
        this.group.add(lip);
        // Side brass support bars under each glass shelf
        this.addBox(rail * 0.85, rail * 0.85, D, brassMat, -xOuter, yTop - plankT - rail * 0.4, zMid);
        this.addBox(rail * 0.85, rail * 0.85, D, brassMat, xOuter, yTop - plankT - rail * 0.4, zMid);
      }
    } else {
      // 'none': ultra-thin minimalist architectural hairline frame / subtle shadow guide rails
      sideW = 0.26;
      crownH = 0.26;
      plinthH = 0.5;
      plankT = 0.24;
      const col = this.dark ? 0x4b4740 : 0xb3ada1;
      const railMat = this.trackMat(makeSkin({ color: col, rough: 0.72, gloss: 0.25, opacity: 0.52 }), 0.52, 'hairline');
      const thin = 0.24;
      const bottomY = bottomShelfY - plankT - plinthH;
      const totalH = topInnerY + crownH - bottomY;
      const midY = (topInnerY + crownH + bottomY) / 2;
      const xOuter = BAY_W / 2 + thin / 2;
      const zF = CASE_FRONT_Z - 0.2;
      const zB = CASE_BACK_Z + 0.2;

      for (const sx of [-1, 1]) {
        this.addBox(thin, totalH, thin, railMat, sx * xOuter, midY, zF);
        this.addBox(thin, totalH, thin, railMat, sx * xOuter, midY, zB);
      }
      this.addBox(BAY_W + thin * 2, thin, thin, railMat, 0, topInnerY + crownH / 2, zF);
      this.addBox(BAY_W + thin * 2, thin, thin, railMat, 0, bottomY + thin / 2, zF);
      for (let k = 0; k < n; k++) {
        const yTop = -k * CASE_ROW_SPACING;
        this.addBox(BAY_W, plankT, thin, railMat, 0, yTop - plankT / 2, zF);
      }
    }

    this.topY = topInnerY + crownH;
    this.bottomY = bottomShelfY - plankT - plinthH;
    this.outerW = BAY_W + sideW * 2;
    this.totalH = this.topY - this.bottomY;

    // Crisp bookcase title floating cleanly above the crown
    const { tex: titleTex, aspect } = drawTitleTexture(this.name, this.fgHex);
    this.trackTex(titleTex);
    const titleH = 4.6;
    const titleW = titleH * aspect;
    const titleMat = this.trackMat(
      new THREE.MeshBasicMaterial({ map: titleTex, transparent: true, depthWrite: false, opacity: 1 }),
      1,
      'title',
    );
    const titleG = this.trackGeom(new THREE.PlaneGeometry(titleW, titleH));
    this.titleMesh = new THREE.Mesh(titleG, titleMat);
    this.titleMesh.position.set(0, this.topY + 3.2, CASE_FRONT_Z - 0.3);
    this.titleMesh.renderOrder = 4;
    this.titleMesh.userData.bookcaseId = this.id;
    this.pickMeshes.push(this.titleMesh);
    this.group.add(this.titleMesh);

    // Subtle shelf name tags on each shelf plank edge (when labels exist)
    for (let k = 0; k < this.rowCount; k++) {
      const lbl = this.rowLabels[k];
      if (!lbl) continue;
      const tagTex = this.trackTex(drawShelfTagTexture(lbl, style, this.dark));
      const tagMat = this.trackMat(
        new THREE.MeshBasicMaterial({ map: tagTex, transparent: true, depthWrite: false, opacity: 0.94 }),
        0.94,
        'tag',
      );
      const tagH = style === 'glass' || style === 'none' ? 1.45 : 1.3;
      const tagW = tagH * (512 / 72);
      const tagG = this.trackGeom(new THREE.PlaneGeometry(tagW, tagH));
      const tag = new THREE.Mesh(tagG, tagMat);
      const yTop = -k * CASE_ROW_SPACING;
      const tagY = style === 'glass' || style === 'none' ? yTop - plankT - tagH * 0.45 : yTop - plankT * 0.5;
      tag.position.set(-BAY_W / 2 + tagW / 2 + 1.1, tagY, CASE_FRONT_Z + 0.14);
      tag.renderOrder = 5;
      tag.userData.bay = { bookcaseId: this.id, localRow: k };
      tag.userData.bookcaseId = this.id;
      this.group.add(tag);
      this.bayPlanes.push(tag);
    }

    // Invisible bay hit planes for reliable click-to-expand on any shelf bay (even empty shelves)
    const hitMat = this.trackMat(new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }), 0, 'hit');
    for (let k = 0; k < this.displayRows; k++) {
      const bayG = this.trackGeom(new THREE.PlaneGeometry(BAY_W, CASE_ROW_SPACING - 0.4));
      const bay = new THREE.Mesh(bayG, hitMat);
      bay.position.set(0, -k * CASE_ROW_SPACING + CASE_ROW_SPACING / 2 - 0.4, CASE_FRONT_Z + 0.05);
      bay.userData.bay = { bookcaseId: this.id, localRow: Math.min(k, Math.max(0, this.rowCount - 1)) };
      bay.userData.bookcaseId = this.id;
      this.group.add(bay);
      this.bayPlanes.push(bay);
      this.pickMeshes.push(bay);
    }
  }

  /** Update theme-adaptive materials (painted cabinet, hairline frame, title ink) without rebuilding geometry. */
  setTheme(dark, fgHex) {
    const nextDark = !!dark;
    const nextFg = fgHex || (nextDark ? '#f4f4f0' : '#1a1917');
    if (nextDark === this.dark && nextFg === this.fgHex) return;
    this.dark = nextDark;
    this.fgHex = nextFg;
    for (const item of this.mats) {
      if (item.role === 'painted' && item.mat.color) item.mat.color.setHex(nextDark ? 0x26241f : 0xd8d4c8);
      if (item.role === 'hairline' && item.mat.color) item.mat.color.setHex(nextDark ? 0x4b4740 : 0xb3ada1);
    }
    if (this.titleMesh) {
      const oldTex = this.titleMesh.material.map;
      const { tex } = drawTitleTexture(this.name, this.fgHex);
      this.titleMesh.material.map = tex;
      this.titleMesh.material.needsUpdate = true;
      this.textures.push(tex);
      if (oldTex) {
        const idx = this.textures.indexOf(oldTex);
        if (idx >= 0) this.textures.splice(idx, 1);
        oldTex.dispose();
      }
    }
  }

  /** Smoothly fade the cabinet in/out (0 = invisible in shelf mode, 1 = full bookcase/room mode). */
  setOpacity(alpha) {
    const a = Math.max(0, Math.min(1, alpha));
    this.opacity = a;
    this.group.visible = a > 0.005;
    if (!this.group.visible) return;
    for (const item of this.mats) {
      if (item.role === 'hit') continue;
      const target = item.baseOpacity * a;
      if (item.mat.uniforms && item.mat.uniforms.opacity) {
        item.mat.uniforms.opacity.value = target;
      } else if ('opacity' in item.mat) {
        item.mat.opacity = target;
      }
      const solidRole = item.role === 'oak' || item.role === 'painted' || item.role === 'brass';
      const needTrans = !solidRole || target < 0.995;
      const needDepthWrite = solidRole ? target > 0.5 : false;
      if (item.mat.transparent !== needTrans || item.mat.depthWrite !== needDepthWrite) {
        item.mat.transparent = needTrans;
        item.mat.depthWrite = needDepthWrite;
        item.mat.needsUpdate = true;
      }
    }
  }

  dispose() {
    for (const g of this.geoms) g.dispose();
    for (const item of this.mats) item.mat.dispose();
    for (const t of this.textures) t.dispose();
    this.geoms = [];
    this.mats = [];
    this.textures = [];
    this.pickMeshes = [];
    this.bayPlanes = [];
    this.titleMesh = null;
  }
}
