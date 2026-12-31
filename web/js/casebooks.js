// What stands in a bookcase (bookcase.js): the arrangement the table shows, as folders in folders; how they fill the boards; and the books
// themselves, a mesh to a board. From so far off a book needs no leaves: a round back, two boards, the paper seen from above. But its
// cloth, its lettering, its age and wear are those it has on the table, for that is where it goes when you take it.

import * as THREE from 'three';
import { clamp } from './anim.js';
import { bindingKind, makeSkin } from './binding.js';
import { SHELF_SCALE as S, bookDims, spineCurve } from './book3d.js';
import { PAGE_EDGE } from './bookmats.js';
import { FRONT, PITCH, SPINES, Shape, put } from './casework.js';
import { fromOf } from './leaves.js';
import { bare, partsOf } from './places.js';
import { CARD, setShort, setStrip, STRIP, stripPicture, stripShape } from './marks.js';
import { cordsOf, coverArt, spineArt } from './stamping.js';
import * as store from './store.js';
import { coverPicture } from './textures.js';
import { seedOf } from './years.js';

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

// ------------------------------------------------------------------ folders in folders
const newNode = (name, up, more = {}) => ({ name, up, kids: [], books: [], count: 0, key: up ? `${up.key}\n${name}` : '', ...more });

/** The library as the table has it: your shelves and their folders, or the sections of the one row. → its root */
export function treeOf(shelf) {
  const root = newNode('', null);
  const rows = shelf.rows.filter((r) => r.entries.length || r.shelfId);
  const one = rows.length === 1 && !rows[0].shelfId;
  for (const row of rows) {
    const metas = row.entries.map((e) => e.meta);
    if (shelf.mode === 'case' && !one) {
      const n = newNode(row.label, root, { key: `\n${row.key}`, row: row.key });
      root.kids.push(n);
      const known = new Map([['', n]]);
      for (const m of metas) {
        let at = n;
        let way = '';
        for (const p of row.shelfId ? partsOf(m.section) : []) {
          way += `\n${p}`;
          if (!known.has(way)) {
            const k = newNode(p, at, { row: row.key });
            at.kids.push(k);
            known.set(way, k);
          }
          at = known.get(way);
        }
        at.books.push(m);
      }
    } else if (row.sections && row.sections.length > 1) {
      for (const s of row.sections) root.kids.push(newNode(s.label, root, { row: row.key, books: metas.slice(s.from, s.to) }));
    } else root.books = metas;
  }
  const tally = (n) => {
    if (n.up && n.up.up) n.up.kids.sort((a, b) => collator.compare(a.name, b.name));
    n.count = n.books.length + n.kids.reduce((s, k) => s + tally(k), 0);
    return n.count;
  };
  for (const n of root.kids) n.kids.sort((a, b) => collator.compare(a.name, b.name));
  tally(root);
  return root;
}
export function findNode(root, key) {
  if (root.key === key) return root;
  for (const k of root.kids) {
    const n = findNode(k, key);
    if (n) return n;
  }
  return null;
}
/** The folder a book lies in. */
export function homeOf(root, id) {
  if (root.books.some((m) => m.id === id)) return root;
  for (const k of root.kids) {
    const n = homeOf(k, id);
    if (n) return n;
  }
  return null;
}
/** A folder with nothing in it but one folder is told with that one. → { node, name } */
function chain(n) {
  const names = [bare(n.name)];
  while (!n.books.length && n.kids.length === 1) names.push(bare((n = n.kids[0]).name));
  return { node: n, name: names.join(' › ') };
}
/** Do the books that lie in this folder itself stand in that one's bookcase, where they can be seen? */
export function seenIn(n, home) {
  if (n === home) return true;
  for (const k of n.kids) {
    const at = k.kids.length === 1 && !k.kids[0].kids.length ? k : chain(k).node;
    if (at === home) return true;
    for (const g of at.kids) {
      const c = chain(g).node;
      if (c === home) return !c.kids.length && c.count <= MANY;
    }
  }
  return false;
}
/** The bookcase a folder is seen in: the largest one its own books stand in. */
export function caseFor(home) {
  const way = [];
  for (let n = home; n; n = n.up) way.unshift(n);
  // (root, shelf, folder …: a shelf without folders is a board among the other shelves)
  if (way.length <= 2) return home.kids.length && way.length === 2 ? home : way[0];
  return way.slice(1).find((n) => seenIn(n, home)) || home;
}

// ------------------------------------------------------------------ what goes where
const GAP = 0.16; // between two books
const SIDE = 2.2; // before the first
const END = 1.6; // after the last
const LEAD = 1.3; // before a card between two runs of books
const boxWide = (count) => Math.min(16, 8.2 + Math.sqrt(count) * 1.35);
const MANY = 18; // so many books in a folder of a folder go into a box

export const sizeOf = (app, m) => bookDims(m.pages, m.aspect, app.paperFor(m).calRel, fromOf(m));

/**
 * node → [{ items: [{ kind: 'book' | 'mark' | 'box', x, w, … }] }], from the top. wide: the boards'; few: how many can be seen at once. A mark
 * is a card (marks.js): level 0 before each folder, 1 before the folders in it.
 */
export function plan(app, node, { wide, few }) {
  const runs = [];
  if (node.books.length) runs.push({ name: '', node, items: node.books.map((meta) => ({ meta })) });
  for (const k of node.kids) {
    const { node: n, name } = k.kids.length === 1 && !k.kids[0].kids.length ? { node: k, name: bare(k.name) } : chain(k);
    const items = n.books.map((meta) => ({ meta }));
    for (const g of n.kids) {
      const c = chain(g);
      if (c.node.kids.length || c.node.count > MANY) items.push({ kind: 'box', node: c.node, name: c.name, count: c.node.count, w: boxWide(c.node.count) });
      else c.node.books.forEach((meta, i) => items.push({ meta, slip: i ? null : c.name, in: c.node }));
    }
    runs.push({ name, node: n, items });
  }
  for (const r of runs)
    for (const it of r.items) {
      if (it.kind) continue;
      it.kind = 'book';
      it.d = sizeOf(app, it.meta);
      it.w = it.d.T * S;
      it.more = it.d.closedW * S - it.w + 1.3; // (so much more if it shows its cover)
    }
  const lay = (share) => {
    const boards = [];
    let b = null;
    const spare = wide > 45 ? 12.6 : 0; // (room for one that shows its cover)
    const fresh = () => {
      b = { items: [], x: SIDE, books: 0 };
      boards.push(b);
    };
    const room = () => wide - END - b.x - (b.books ? spare : 0);
    for (const r of runs) {
      const all = r.items.reduce((s, it) => s + it.w + GAP + (it.slip ? LEAD : 0) + (it.kind === 'box' ? 1.4 : 0), 0);
      if (b && share && b.items.length && b.x + 4 + Math.max(all, 9) < wide - END - spare) b.x = Math.max(b.x + 4, (b.from || 0) + 13);
      else fresh();
      b.from = b.x;
      if (r.name) b.items.push({ kind: 'mark', level: 0, name: r.name, node: r.node, x: b.x, w: 0.12, run: r });
      for (const it of r.items) {
        const first = !b.items.some((x) => x.kind !== 'mark');
        const lead = (it.slip || it.kind === 'box') && !first ? LEAD : it.slip ? 0.2 : 0;
        if (!first && lead + it.w > room()) fresh();
        else b.x += lead;
        if (it.slip) b.items.push({ kind: 'mark', level: 1, name: it.slip, node: it.in, x: b.x, w: 0.12, run: r });
        else if (!b.items.length) b.x = SIDE;
        b.items.push({ ...it, x: b.x, run: r });
        b.x += it.w + (it.kind === 'box' ? 0.2 : GAP);
        if (it.kind === 'book') b.books++;
      }
    }
    return boards;
  };
  let boards = lay(false);
  if (boards.length > Math.max(8, 2 * few)) boards = lay(true); // (many small folders: several to a board)
  // one book on a board shows its cover: the one read last, or (none read yet) one of them
  boards.forEach((b, i) => {
    b.wide = wide;
    b.two = b.items.some((it) => it.kind === 'mark' && it.level);
    const can = b.items.filter((it) => it.kind === 'book' && b.x + it.more < wide - END);
    if (!can.length) return;
    const read = can.filter((it) => it.meta.openedAt).sort((p, q) => q.meta.openedAt - p.meta.openedAt)[0];
    turn(b, read || can[Math.min(can.length - 1, [2, 0, 1, 1][i % 4])], 1);
  });
  return boards;
}
/** A book turns its cover to you (1), or its back again (-1). */
function turn(b, it, way) {
  it.face = way > 0;
  it.w += way * (it.more - 1.3);
  it.x += way * 0.4;
  for (let at = b.items.indexOf(it) + 1; at < b.items.length; at++) b.items[at].x += way * it.more;
  b.x += way * it.more;
}
/** This one shows its cover instead (it is in front on the table). Whether anything changed. */
export function showCover(b, id) {
  const it = b.items.find((x) => x.meta && x.meta.id === id);
  const was = b.items.find((x) => x.face);
  if (!it || it === was) return false;
  if (b.x - (was ? was.more : 0) + it.more > b.wide - END) return false;
  if (was) turn(b, was, -1);
  turn(b, it, 1);
  return true;
}

// ------------------------------------------------------------------ a mesh of many books
/** Corners with all that the shader wants to know of each (binding.js, MERGED). */
class Mass {
  constructor() {
    for (const k of ['pos', 'nor', 'uv', 'occ', 'col', 'at', 'age', 'kind', 'cords', 'idx']) this[k] = [];
    this.parts = []; // what each piece of idx belongs to: [thing, from, to]
  }
  get n() {
    return this.occ.length;
  }
  /** One corner. part: 0 front, 1 back, 2 spine, 3 a board's edge. kind: 0 cloth, 1 leather, 2 paper, 3 brass. */
  put(p, n, uv, at, face, { tint, age = [0, 0, 0], part = 3, kind = 0, printed = 0, occ = 0, cords = [0, 0, 0, 0] }) {
    this.pos.push(...p);
    this.nor.push(...n);
    this.uv.push(...uv);
    this.at.push(...at, ...face);
    this.age.push(...age, part);
    this.kind.push(kind, printed);
    this.col.push(tint.r, tint.g, tint.b);
    this.cords.push(...cords);
    this.occ.push(occ);
  }
  /** Four corners, seen so that they go round against the clock. uv, at: of each corner. */
  quad(p, n, o, uv = NO, at = NO, face = [9, 9]) {
    const i = this.n;
    for (let k = 0; k < 4; k++) this.put(p[k], n, uv[k], at[k], face, o);
    this.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  shape(q, at, o) {
    const s = new Shape().add(q, at);
    const i = this.n;
    for (let k = 0; k < s.pos.length / 3; k++) this.put(s.pos.slice(3 * k, 3 * k + 3), s.nor.slice(3 * k, 3 * k + 3), s.uv.slice(2 * k, 2 * k + 2), [5, 5], [9, 9], o);
    for (const v of s.idx) this.idx.push(i + v);
  }
  /** What comes now belongs to this. */
  of(thing, make) {
    const from = this.idx.length;
    make();
    this.parts.push([thing, from, this.idx.length]);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    for (const [name, k, size] of [['position', 'pos', 3], ['normal', 'nor', 3], ['uv', 'uv', 2], ['folioOcc', 'occ', 1], ['color', 'col', 3], ['folioAt', 'at', 4], ['folioAge', 'age', 4], ['folioKind', 'kind', 2], ['folioCords', 'cords', 4]]) g.setAttribute(name, new THREE.Float32BufferAttribute(this[k], size));
    g.setIndex(this.idx);
    return g;
  }
}
const NO = [[0, 0], [0, 0], [0, 0], [0, 0]];
const BRASS = new THREE.Color(0xc9a05a);
const BOXES = ['#5d2a27', '#2b453d', '#2c3a55', '#5b4a2c', '#433350', '#37452b'].map((c) => new THREE.Color(c));
const hashOf = (s) => [...s].reduce((a, c) => (Math.imul(a, 31) + c.charCodeAt(0)) >>> 0, 7);

/**
 * A shut book round its own middle (cm, as large as it stands), its spine to the left: to be turned and put where it stands.
 * spine, cover: where in the picture they are [u, v, wide, high], or null.
 */
function shutBook(to, app, it, at, spine, cover) {
  const { meta, d } = it;
  const { look } = meta;
  const r = app.paperFor(meta);
  const cloth = new THREE.Color(look.cloth);
  const kind = bindingKind(look) === 'leather' ? 1 : 0;
  const age = [r.worn, r.settings.age, seedOf(meta)];
  const gilt = r.edge === 'gilt';
  const paper = gilt ? new THREE.Color(0.86, 0.6, 0.24) : PAGE_EDGE.clone().multiply(r.edgeColor);
  const P = new THREE.Vector3();
  const place = (x, y, z) => (P.set(x - d.center.x, y, z - d.center.z).multiplyScalar(S).applyMatrix4(at), [P.x, P.y, P.z]);
  const turn = (x, y, z) => (P.set(x, y, z).transformDirection(at), [P.x, P.y, P.z]);
  const top = d.Hc / 2;
  const side = (p, n, o, uv, cm, face) => to.quad(p.map((q) => place(...q)), turn(...n), { tint: cloth, age, kind, ...o }, uv, cm, face);

  // the spine, over its two joints
  const { pts, tans, arc, L, dips } = spineCurve(d, Math.PI, 0);
  const ring = [];
  for (let i = 0; i < pts.length; i += 2) ring.push([pts[i][0] - tans[i][1] * (d.bt / 2 - dips[i]), pts[i][1] + tans[i][0] * (d.bt / 2 - dips[i]), arc[i] / L, dips[i]]);
  const n0 = to.n;
  const at1 = cordsOf(look, d.Hc, d.T + 0.35);
  const cords = at1 ? at1.map((y) => d.Hc - y) : [0, 0, 0, 0];
  const [u, v, uw, vh] = spine || [0, 0, 0, 0];
  for (const [f, inn, up] of [[0, 0, 0], [0.994, 0, 0], [1, 0.14, 1]])
    ring.forEach(([x, z, a, dip], i) => {
      const [p, q] = [ring[Math.max(0, i - 1)], ring[Math.min(ring.length - 1, i + 1)]];
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      const [nx, nz] = [-(q[1] - p[1]) / l, (q[0] - p[0]) / l];
      const o = { tint: cloth, age, kind, part: 2, printed: spine ? 1 : 0, occ: Math.min(0.6, dip * 4.2), cords };
      const k = 1 / Math.hypot(1, up);
      to.put(place(x - nx * inn, (f - 0.5) * d.Hc, z - nz * inn), turn(nx * k, up * k, nz * k), [u + uw * a, v + vh * f], [a * d.arc, f * d.Hc], [d.arc, d.Hc], o);
    });
  const C = ring.length;
  for (let j = 0; j < 2; j++)
    for (let i = 0; i < C - 1; i++) {
      const [a, b, c, e] = [j * C + i, j * C + i + 1, (j + 1) * C + i + 1, (j + 1) * C + i].map((k) => n0 + k);
      to.idx.push(a, b, c, a, c, e);
    }

  // the boards: outside, above and at the fore-edge
  const [x0, x1] = [d.jb, d.jb + d.Wc];
  const face = [d.Wc, d.Hc];
  const flat = (z, out, part, art) => {
    // (seen from its own side its left edge is the joint in front, the fore-edge behind)
    const [a, b] = out > 0 ? [x0, x1] : [x1, x0];
    const w = art || [0, 0, 0, 0];
    side([[a, -top, z], [b, -top, z], [b, top, z], [a, top, z]], [0, 0, out], { part, printed: art ? 1 : 0 }, [[w[0], w[1]], [w[0] + w[2], w[1]], [w[0] + w[2], w[1] + w[3]], [w[0], w[1] + w[3]]], [[0, 0], [d.Wc, 0], [d.Wc, d.Hc], [0, d.Hc]], face);
  };
  const [front, back] = meta.rtl ? [null, cover] : [cover, null];
  flat(d.tp + d.bt, 1, 0, front);
  flat(-d.bt, -1, 1, back);
  const edge = [3, d.Hc];
  const strip = [[1, 1], [2, 1], [2, 2], [1, 2]];
  for (const [z0, z1] of [[-d.bt, 0], [d.tp, d.tp + d.bt]]) {
    side([[x0, top, z1], [x1, top, z1], [x1, top, z0], [x0, top, z0]], [0, 1, 0], {}, NO, strip, edge);
    side([[x1, -top, z1], [x1, -top, z0], [x1, top, z0], [x1, top, z1]], [1, 0, 0], {}, NO, strip, edge);
  }
  side([[x0, -top, d.tp + 0], [x1, -top, d.tp], [x1, top, d.tp], [x0, top, d.tp]].reverse(), [0, 0, -1], { occ: 0.5 });
  side([[x0, -top, 0], [x1, -top, 0], [x1, top, 0], [x0, top, 0]], [0, 0, 1], { occ: 0.5 });
  // the paper between them, a little lower
  const leaf = { tint: paper, age: [0, 0, 0], kind: gilt ? 3 : 2, occ: 0.12 };
  const [px, py] = [Math.min(x1 - 0.2, d.Wp), d.Hp / 2];
  side([[0.1, py, d.tp], [px, py, d.tp], [px, py, 0], [0.1, py, 0]], [0, 1, 0], leaf);
  side([[px, -py, d.tp], [px, -py, 0], [px, py, 0], [px, py, d.tp]], [1, 0, 0], leaf);
}

// ------------------------------------------------------------------ the picture of a board: every spine, cover, name on it, side by side
/** An image as large as it is wanted: { data (rgba), width, height, up (its rows from below) }. */
function fit({ data, width: w0, height: h0, up }, w, h) {
  if (w === w0 && h === h0) return { data, width: w, height: h, up };
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const [ya, yb] = [(y * h0) / h, Math.max(((y + 1) * h0) / h, (y * h0) / h + 0.01)];
    for (let x = 0; x < w; x++) {
      const [xa, xb] = [(x * w0) / w, Math.max(((x + 1) * w0) / w, (x * w0) / w + 0.01)];
      const sum = [0, 0, 0, 0];
      let all = 0;
      for (let j = Math.floor(ya); j < yb && j < h0; j++)
        for (let i = Math.floor(xa); i < xb && i < w0; i++) {
          const k = (Math.min(yb, j + 1) - Math.max(ya, j)) * (Math.min(xb, i + 1) - Math.max(xa, i));
          const o = 4 * (j * w0 + i);
          all += k;
          for (let e = 0; e < 4; e++) sum[e] += k * data[o + e];
        }
      const o = 4 * (y * w + x);
      for (let e = 0; e < 4; e++) out[o + e] = sum[e] / all + 0.5;
    }
  }
  return { data: out, width: w, height: h, up };
}
/** A canvas, printed: nothing on it is stamped. */
function printed(cv, w, h) {
  const t = document.createElement('canvas');
  [t.width, t.height] = [w, h];
  const x = t.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high';
  x.drawImage(cv, 0, 0, w, h);
  const { data } = x.getImageData(0, 0, w, h);
  for (let i = 3; i < data.length; i += 4) data[i] = 0;
  t.width = t.height = 1;
  return { data, width: w, height: h };
}

const CAPS = '"Folio Caps", "Folio Serif", Georgia, serif';
/** The paper label on a box. */
function cardPicture(name, count, w, h) {
  const px = 56;
  const cv = document.createElement('canvas');
  cv.width = w * px;
  cv.height = h * px;
  const g = cv.getContext('2d');
  g.fillStyle = '#efe7d6';
  g.fillRect(0, 0, cv.width, cv.height);
  // (two fine lines round it, as such labels have them)
  g.strokeStyle = 'rgba(60,44,28,.55)';
  g.lineWidth = 3;
  g.strokeRect(17, 17, cv.width - 34, cv.height - 34);
  g.lineWidth = 1.5;
  g.strokeRect(25, 25, cv.width - 50, cv.height - 50);
  g.fillStyle = '#2b2520';
  g.textAlign = 'center';
  let fs = 1.72 * px;
  const wrap = () => {
    const lines = [];
    let s = '';
    g.font = `400 ${fs}px ${CAPS}`;
    for (const q of name.split(' ')) {
      if (s && g.measureText(`${s} ${q}`).width > cv.width - 50) {
        lines.push(s);
        s = q;
      } else s = `${s} ${q}`.trim();
    }
    lines.push(s);
    return lines;
  };
  let lines = wrap();
  while ((lines.length > 3 || lines.some((l) => g.measureText(l).width > cv.width - 44)) && fs > 26) {
    fs *= 0.93;
    lines = wrap();
  }
  if (lines.length > 2) {
    fs *= 0.9;
    g.font = `400 ${fs}px ${CAPS}`;
  }
  const y = cv.height * 0.4 - ((lines.length - 1) * fs * 1.06) / 2 + fs * 0.3;
  lines.forEach((l, k) => g.fillText(l, cv.width / 2, y + k * fs * 1.06));
  g.font = `400 ${1.25 * px}px "Folio Serif", Georgia, serif`;
  g.globalAlpha = 0.6;
  g.fillText(String(count), cv.width / 2, cv.height * 0.88);
  return cv;
}

const BOX = { h: 20.2, d: 14.5, lid: 0.8 };
/** Where the strips of the cards are: over the books, those of the folders over those of the folders in them. */
const stripAt = (b, it) => (it.level ? 18.95 : b.two ? 20.65 : 19.15);

/** How high it stands along a board (0 … 1 of the way to the next), evened out over 1, 3 and 8 cm: niche.js. */
export function heightsOf(b, wide) {
  const sharp = new Float32Array(256);
  for (const it of b.items) {
    if (it.kind === 'mark') continue;
    const h = (it.kind === 'box' ? BOX.h : it.d.Hc * S) / PITCH;
    for (let k = Math.max(0, Math.round((it.x / wide) * 256)); k < Math.min(256, Math.round(((it.x + it.w) / wide) * 256)); k++) sharp[k] = Math.max(sharp[k], h);
  }
  return [1, 3, 8].map((cm) => {
    const half = Math.max(1, Math.round((cm / 2) * (256 / wide)));
    let line = sharp;
    for (let pass = 0; pass < 2; pass++) {
      const from = line;
      line = from.map((_, k) => {
        let sum = 0;
        for (let d = -half; d <= half; d++) sum += from[clamp(k + d, 0, 255)];
        return sum / (2 * half + 1);
      });
    }
    return line;
  });
}

/**
 * One board and what stands on it: its mesh at once, in the colours of the cloth; what is printed and stamped on it a piece at a time (work),
 * for that takes longest. Its own space: the middle of the board, its top at 0.
 */
export class Board {
  constructor(app, b, { wide, dots, niche, maxPicture }) {
    this.app = app;
    this.b = b;
    this.wide = wide;
    this.done = false;
    this.places = new Map(); // book → where it stands: { x, y (its middle), z, yaw }
    this.jobs = [];
    const X0 = -wide / 2;

    // room in the picture: names, spines and covers side by side
    let at = 6;
    const room = (w, h, y = 0) => {
      const r = { x: at, y, w: Math.max(1, Math.round(w * dots)), h: Math.max(1, Math.round(h * dots)) };
      at += r.w + 2;
      return r;
    };
    const tall = Math.ceil(19.6 * dots);
    const rooms = new Map();
    for (const it of b.items) {
      if (it.kind === 'mark') {
        // (as much of its name as there is room for before the next like it)
        const next = b.items.find((o) => o.kind === 'mark' && o.x > it.x + 0.5 && (o.level === it.level || (!it.level && !o.level)));
        const free = (next ? next.x : wide - 0.8) - it.x - 0.4;
        it.set = setStrip(it.name, '', STRIP, free) || setShort(it.name, STRIP, free);
        rooms.set(it, [room(it.set ? it.set.wide : 0.1, STRIP)]);
      } else if (it.kind === 'box') rooms.set(it, [room(it.w - 2.6, 7.2)]);
      else rooms.set(it, it.face ? [room(it.d.arc * S, it.d.Hc * S), room(it.d.Wc * S, it.d.Hc * S)] : [room(it.d.arc * S, it.d.Hc * S)]);
    }
    const W = (this.W = Math.min(maxPicture, at));
    const H = (this.H = tall + 2);
    const where = (r) => [r.x / W, r.y / H, r.w / W, r.h / H];

    const mass = new Mass();
    for (const it of b.items) {
      const x = X0 + it.x;
      const [r, r2] = rooms.get(it);
      if (it.kind === 'mark') {
        const y = stripAt(b, it);
        mass.of(it, () => {
          const card = { tint: CARD, kind: 2 };
          // (as far forward as the board goes: out of the shade of the one above)
          const z = FRONT - 0.3;
          this.crate(mass, x, x + 0.12, 0, y + STRIP, z, SPINES - 11, card);
          if (!it.set) return;
          const g = stripShape(it.set.wide, STRIP);
          const [u, v, uw, vh] = where(r);
          for (let k = 0; k < g.uv.length; k += 2) (g.uv[k] = u + uw * g.uv[k]), (g.uv[k + 1] = v + vh * g.uv[k + 1]);
          mass.shape(g, put(x, y, z), { ...card, printed: 1 });
        });
        if (it.set) this.jobs.push(() => this.lay(printed(stripPicture(it.set, STRIP, Math.max(40, dots * 1.5)), r.w, r.h), r));
      } else if (it.kind === 'box') {
        mass.of(it, () => this.box(mass, x, it, where(r)));
        this.jobs.push(() => this.lay(printed(cardPicture(it.name, it.count, it.w - 2.6, 7.2), r.w, r.h), r));
      } else {
        const { d, meta, face } = it;
        const h = d.Hc * S;
        const yaw = face ? 0 : Math.PI / 2;
        const turned = meta.rtl ? Math.PI - yaw : yaw;
        const z = face ? SPINES + 0.9 - (d.T * S) / 2 : SPINES - (d.closedW * S) / 2 - 0.25 * ((hashOf(meta.title) % 7) / 7);
        const place = { x: x + it.w / 2, y: h / 2, z, yaw, turned };
        this.places.set(meta.id, place);
        mass.of(it, () => shutBook(mass, app, it, put(place.x, place.y, place.z, turned), where(r), face ? where(r2) : null));
        this.jobs.push(() => {
          const t = spineArt(meta, meta.look, d.arc, d.Hc, d.T + 0.35, 1, dots * S);
          this.lay(fit({ ...t.image, up: true }, r.w, r.h), r);
          t.dispose();
        });
        if (face) this.jobs.push(() => this.cover(it, r2));
      }
    }
    this.mat = makeSkin({ stamped: true, tinted: true, merged: true, niche });
    this.mat.uniforms.atlas.value.set(W / dots / S, H / dots / S);
    this.geometry = mass.geometry();
    this.index = Uint32Array.from(mass.idx);
    this.parts = mass.parts;
    this.mesh = new THREE.Mesh(this.geometry, this.mat);
    this.mesh.frustumCulled = false;
    this.data = null;
  }

  /** A block of card: its front with a picture, if it has one. */
  crate(to, x0, x1, y0, y1, zf, zb, o, art = null) {
    const [u, v, w, h] = art || [0, 0, 0, 0];
    to.quad([[x0, y0, zf], [x1, y0, zf], [x1, y1, zf], [x0, y1, zf]], [0, 0, 1], { ...o, printed: art ? 1 : 0 }, [[u, v], [u + w, v], [u + w, v + h], [u, v + h]]);
    to.quad([[x1, y0, zf], [x1, y0, zb], [x1, y1, zb], [x1, y1, zf]], [1, 0, 0], o);
    to.quad([[x0, y0, zb], [x0, y0, zf], [x0, y1, zf], [x0, y1, zb]], [-1, 0, 0], o);
    to.quad([[x0, y1, zf], [x1, y1, zf], [x1, y1, zb], [x0, y1, zb]], [0, 1, 0], o);
  }
  /** A folder with folders in it: a box of cloth with a lid, a paper label, a ring to draw it out by. */
  box(to, x, it, art) {
    const { h, d, lid } = BOX;
    const { w } = it;
    const zf = SPINES + 0.3;
    const o = { tint: BOXES[hashOf(it.name) % BOXES.length] };
    const at = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    const part = (y0, y1, out) => {
      const e = 0.12;
      const [a, b, z] = [x - out, x + w + out, zf + out];
      const size = [w + 9, h + 9]; // (its own edges aren't rubbed)
      const cm = at(a - x + 4, y0 + 4, b - x + 4, y1 + 4);
      const k = Math.SQRT1_2;
      to.quad([[a + e, y0 + e, z], [b - e, y0 + e, z], [b - e, y1 - e, z], [a + e, y1 - e, z]], [0, 0, 1], o, NO, cm, size);
      to.quad([[a + e, y1 - e, z], [b - e, y1 - e, z], [b, y1, z - e], [a, y1, z - e]], [0, k, k], o, NO, cm, size);
      to.quad([[a, y0, z - e], [b, y0, z - e], [b - e, y0 + e, z], [a + e, y0 + e, z]], [0, -k, k], o, NO, cm, size);
      to.quad([[a, y0, z - e], [a + e, y0 + e, z], [a + e, y1 - e, z], [a, y1, z - e]], [-k, 0, k], o, NO, cm, size);
      to.quad([[b - e, y0 + e, z], [b, y0, z - e], [b, y1, z - e], [b - e, y1 - e, z]], [k, 0, k], o, NO, cm, size);
      to.quad([[b, y0, z - e], [b, y0, z - d], [b, y1, z - d], [b, y1, z - e]], [1, 0, 0], o, NO, cm, size);
      to.quad([[a, y0, z - d], [a, y0, z - e], [a, y1, z - e], [a, y1, z - d]], [-1, 0, 0], o, NO, cm, size);
      to.quad([[a, y1, z - e], [b, y1, z - e], [b, y1, z - d], [a, y1, z - d]], [0, 1, 0], o, NO, cm, size);
    };
    part(0, h * lid, 0);
    part(h * lid + 0.06, h, 0.14);
    const [lw, lh] = [w - 2.6, 7.2];
    const [u, v, uw, vh] = art;
    to.quad(at(x + 1.3, 5.5, x + 1.3 + lw, 5.5 + lh).map((p) => [...p, zf + 0.05]), [0, 0, 1], { tint: CARD, kind: 2, printed: 1 }, at(u, v, u + uw, v + vh));
    const brass = { tint: BRASS, kind: 3 };
    to.shape(new THREE.TorusGeometry(0.82, 0.13, 10, 32), put(x + w / 2, 2.6, zf + 0.2), brass);
    to.shape(new THREE.SphereGeometry(0.3, 14, 10), put(x + w / 2, 3.4, zf + 0.1), brass);
  }

  /** A picture into the board's, there. */
  lay({ data, width, height, up }, r) {
    this.data ||= new Uint8Array(this.W * this.H * 4);
    const w = Math.min(width, this.W - r.x);
    if (w <= 0) return;
    for (let y = 0; y < height && r.y + y < this.H; y++) {
      const from = (up ? y : height - 1 - y) * width * 4;
      this.data.set(data.subarray(from, from + w * 4), ((r.y + y) * this.W + r.x) * 4);
    }
  }
  async cover(it, r) {
    const { meta, d } = it;
    const { look } = meta;
    const mine = look.coverMode === 'own' ? store.getOwnCover(meta.id) : look.coverMode === 'image' ? store.getCover(meta.id) : null;
    const img = mine && (await mine.then((b) => b && createImageBitmap(b)).catch(() => null));
    if (this.gone) return;
    if (img) {
      const c = coverPicture(img, d.Wc / d.Hc);
      this.lay(printed(c, r.w, r.h), r);
      img.close?.();
      return;
    }
    const t = coverArt(meta, look, d.Wc, d.Hc, 1, this.app.bookcase.dots * S * 1.2);
    this.lay(fit({ ...t.image, up: true }, r.w, r.h), r);
    t.dispose();
  }

  /** A little of what there is to do. True when the board is as it should be. */
  work(ms) {
    if (this.done || this.gone) return true;
    if (this.waits) return false;
    const until = performance.now() + ms;
    while (this.jobs.length && performance.now() < until) {
      const p = this.jobs.shift()();
      if (!p || !p.then) continue;
      this.waits = true;
      p.catch(() => {}).then(() => {
        this.waits = false;
        this.app.bookcase.stir();
      });
      return false;
    }
    if (this.jobs.length) return false;
    this.show();
    return true;
  }
  show() {
    const t = new THREE.DataTexture(this.data || new Uint8Array(this.W * this.H * 4), this.W, this.H, THREE.RGBAFormat);
    Object.assign(t, { colorSpace: THREE.SRGBColorSpace, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, anisotropy: this.app.maxAniso, needsUpdate: true });
    const u = this.mat.uniforms;
    u.art.value = t;
    u.artPx.value.set(1 / this.W, 1 / this.H);
    u.inked.value = 1;
    this.data = null;
    this.done = true;
  }

  /** Without these books (they are on their way to the table, or from it); null: with all. */
  without(ids) {
    const g = this.geometry;
    if (!ids || !ids.size) {
      if (this.whole === false) g.setIndex(new THREE.BufferAttribute(this.index, 1));
      this.whole = true;
      return;
    }
    const keep = this.parts.filter(([it]) => !(it.meta && ids.has(it.meta.id)));
    const out = new Uint32Array(keep.reduce((n, [, a, b]) => n + b - a, 0));
    let n = 0;
    for (const [, a, b] of keep) {
      out.set(this.index.subarray(a, b), n);
      n += b - a;
    }
    g.setIndex(new THREE.BufferAttribute(out, 1));
    this.whole = false;
  }
  /** One of them by itself, to fly: a mesh that shares all but which corners it is made of. */
  one(id) {
    const part = this.parts.find(([it]) => it.meta && it.meta.id === id);
    if (!part) return null;
    const g = new THREE.BufferGeometry();
    for (const k in this.geometry.attributes) g.setAttribute(k, this.geometry.attributes[k]);
    g.setIndex(new THREE.BufferAttribute(this.index.slice(part[1], part[2]), 1));
    return g;
  }

  /** What is there, so many cm from the middle and up: an item, or null. */
  at(x, y) {
    const at = x + this.wide / 2;
    // (a card's strip reaches over the books behind it)
    const strip = this.b.items.filter((it) => it.kind === 'mark' && it.set && at > it.x && at < it.x + it.set.wide && y > stripAt(this.b, it) && y < stripAt(this.b, it) + STRIP);
    if (strip.length) return strip[0];
    return (y < 20.4 && this.b.items.find((it) => it.kind !== 'mark' && at > it.x - 0.15 && at < it.x + it.w + 0.15)) || null;
  }
  dispose() {
    this.gone = true;
    this.geometry.dispose();
    if (this.done) this.mat.uniforms.art.value.dispose();
    this.mat.dispose();
    this.jobs = [];
    this.data = null;
  }
}
