// What marks a section: a sheet of card standing between the books, a little taller than they are, as libraries have them. Of the sheet itself
// you see but the edge; so the strip at its top runs on past the edge and is folded towards you, over the first books behind it, and
// says what they are. On the table it stands before each section of a row, in the bookcase before each folder (and, a little lower,
// before the folders in that).

import * as THREE from 'three';
import { makeSkin } from './binding.js';
import { SHELF_SCALE as S } from './book3d.js';

export const CARD = new THREE.Color('#ece3cd');
const INK = '#2f2822';
const CAPS = '"Folio Caps", "Folio Serif", Georgia, serif';
const ITALIC = '"Folio Serif", Georgia, serif';
export const SHEET = { high: 23.75, thick: 0.11, deep: 15 }; // cm, beside a book of 23.3
export const STRIP = 1.45; // how high the strip is
const FOLD = 0.16; // the round it is folded over

const BOXED = 1.35; // so much room a box to tick takes before the words (of the letters' size)

let _pen = null;
const getPen = () => (_pen ||= document.createElement('canvas').getContext('2d'));
/**
 * How a strip so high is set: { name, sub (what the section lies in, smaller), fs, wide }. room: it has to do with so much (cm); null: it won't.
 * tick: before the smaller words there is a box, ticked (true) or not (false).
 */
export function setStrip(name, sub, high, room = Infinity, tick = null) {
  const fs = high * 0.66;
  const wide = (t, f) => {
    const pen = getPen();
    pen.font = `${f} 100px ${f ? ITALIC : CAPS}`;
    return pen.measureText(t).width / 100;
  };
  const all = (n, s, k = 1) => (wide(n, '') + (s ? (n ? 0.5 : 0) + (tick == null ? 0 : BOXED) + 0.8 * wide(s, 'italic') : 0)) * fs * k + 0.95 * high * k + 0.1;
  for (const s of sub ? [sub, ''] : [''])
    for (const k of [1, 0.9]) if (all(name, s, k) <= room) return { name, sub: s, fs: fs * k, wide: all(name, s, k), tick: s ? tick : null };
  return null;
}
/** … and shortened where it must be. */
export function setShort(name, high, room) {
  let t = name;
  let set = setStrip(t, '', high, room);
  while (!set && t.length > 3) {
    t = `${t.replace(/…$/, '').slice(0, -1).trimEnd()}…`;
    set = setStrip(t, '', high, room);
  }
  return set;
}

/** The strip's print, px to a centimetre. */
export function stripPicture({ name, sub, fs, wide, tick = null }, high, px, paper = CARD) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(wide * px));
  c.height = Math.max(1, Math.round(high * px));
  const x = c.getContext('2d');
  x.fillStyle = `#${paper.getHexString()}`;
  x.fillRect(0, 0, c.width, c.height);
  x.fillStyle = INK;
  x.textBaseline = 'alphabetic';
  let at = (0.42 * high + 0.1) * px;
  const base = (high * 0.5 + fs * 0.27) * px;
  x.font = `400 ${fs * px}px ${CAPS}`;
  x.fillText(name, at, base);
  if (sub) {
    at += name ? x.measureText(name).width + 0.5 * fs * px : 0;
    if (tick != null) {
      const e = 0.82 * fs * px; // (drawn with a pen: a box, and the tick a little out of it)
      const [l, t] = [at, base - 0.72 * fs * px];
      x.strokeStyle = INK;
      x.lineJoin = x.lineCap = 'round';
      x.lineWidth = 0.075 * fs * px;
      x.strokeRect(l, t, e, e);
      if (tick) {
        x.lineWidth = 0.13 * fs * px;
        x.beginPath();
        x.moveTo(l + 0.2 * e, t + 0.5 * e);
        x.lineTo(l + 0.45 * e, t + 0.8 * e);
        x.lineTo(l + 1.08 * e, t - 0.12 * e);
        x.stroke();
      }
      at += BOXED * fs * px;
    }
    x.font = `italic 400 ${fs * 0.8 * px}px ${ITALIC}`;
    x.fillText(sub, at, base);
  }
  return c;
}

/** The strip's shape: from the sheet's edge round the fold and over the books, its end a little back again. Its lower left corner at 0. */
export function stripShape(wide, high) {
  const pts = [];
  for (let i = 0; i <= 4; i++) {
    const a = (i / 4) * (Math.PI / 2);
    pts.push([FOLD - FOLD * Math.cos(a), FOLD * Math.sin(a)]);
  }
  const curl = Math.min(0.5, 0.012 * wide * wide);
  for (let i = 1; i <= 6; i++) pts.push([FOLD + ((wide - FOLD) * i) / 6, FOLD - curl * (i / 6) * (i / 6)]);
  let long = 0;
  const at = pts.map((p, i) => (long += i ? Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0));
  const out = { pos: [], nor: [], uv: [], idx: [] };
  pts.forEach(([x, z], i) => {
    const [a, b] = [pts[Math.max(0, i - 1)], pts[Math.min(pts.length - 1, i + 1)]];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    for (const v of [0, 1]) {
      out.pos.push(x, v * high, z);
      out.nor.push(-(b[1] - a[1]) / l, 0, (b[0] - a[0]) / l);
      out.uv.push(at[i] / long, v);
    }
    if (i) out.idx.push(2 * i - 2, 2 * i, 2 * i + 1, 2 * i - 2, 2 * i + 1, 2 * i - 1);
  });
  return out;
}

const PX = 62;
let sheet = null;
/** One for the table. Its place is that of the sheet's front edge, at its foot; `fit(room, own)`: how much room (cm) its name has. */
export class Mark {
  constructor(name, sub) {
    this.name = name;
    this.sub = sub;
    this.group = new THREE.Group();
    this.group.scale.setScalar(S);
    if (!sheet) {
      const { high, thick, deep } = SHEET;
      const all = high + STRIP;
      sheet = { geo: new THREE.BoxGeometry(thick, all, deep).translate(0, all / 2, -deep / 2), mat: makeSkin({ color: CARD, rough: 0.9, gloss: 0.2 }) };
    }
    this.group.add(new THREE.Mesh(sheet.geo, sheet.mat));
    this.strips = new Map(); // what it says → its mesh
    this.said = null;
  }
  fit(room, own) {
    const set = setStrip(this.name, this.sub, STRIP, own ? Infinity : room);
    const key = set ? `${set.name}|${set.sub}|${set.fs.toFixed(2)}` : '';
    if (key === this.said) return this.wide;
    this.said = key;
    this.wide = set ? set.wide : 0;
    for (const m of this.strips.values()) m.visible = false;
    if (!set) return 0;
    let m = this.strips.get(key);
    if (!m) {
      const t = new THREE.CanvasTexture(stripPicture(set, STRIP, PX));
      Object.assign(t, { colorSpace: THREE.SRGBColorSpace, anisotropy: 8 });
      const { pos, nor, uv, idx } = stripShape(set.wide, STRIP);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      m = new THREE.Mesh(g, makeSkin({ map: t, rough: 0.9, gloss: 0.2 }));
      m.position.set(-SHEET.thick / 2, SHEET.high, 0);
      m.userData.tab = this.group.userData.tab;
      this.strips.set(key, m);
      this.group.add(m);
    }
    m.visible = true;
    return this.wide;
  }
  dispose() {
    for (const m of this.strips.values()) {
      m.geometry.dispose();
      m.material.uniforms.art.value.dispose();
      m.material.dispose();
    }
  }
}
