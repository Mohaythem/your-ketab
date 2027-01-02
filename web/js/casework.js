// The furniture of the bookcase (bookcase.js), in centimetres: a frame with a cornice, a foot and panelled ends, a back of tongued boards, the
// boards the books stand on, and over each shelf a small brass lamp on two arms. Bookcases with the same number of shelves are alike, so a frame is made once for
// each number; the boards are single pieces: only those near the shelf you look at are there.

import * as THREE from 'three';

export const DEEP = 20; // the case
export const PITCH = 25.4; // from board to board
export const THICK = 2.3; // a board
export const FOOT = 8.4;
export const HEAD = 5.2; // the rail over the topmost shelf
export const CROWN = 4.6;
export const STILE = 4.4; // the frame's posts
export const FRONT = DEEP / 2 - 0.55; // where the boards end …
export const SPINES = DEEP / 2 - 1.9; // … and where the spines stand
const LAMP = { up: 0.5, out: 7.5, half: 26.2, r: 1.15 }; // a shelf's lamp: over the middle of the board's edge, before it; half its length at the most (as long to the eye as the one that hung further out over the whole case)
export const RAIL = { up: 3.4, out: DEEP / 2 - 0.08 - FRONT }; // (that of the topmost shelf hangs on the frame's rail: so much higher, and further out)

// ------------------------------------------------------------------ shapes
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _n = new THREE.Matrix3();
export const put = (x = 0, y = 0, z = 0, ry = 0) => new THREE.Matrix4().makeRotationY(ry).setPosition(x, y, z);
const norm = (v) => {
  const l = Math.hypot(...v) || 1;
  return v.map((x) => x / l);
};

export class Shape {
  constructor() {
    this.pos = [];
    this.nor = [];
    this.uv = [];
    this.idx = [];
  }
  /** Four corners, their normals and places in the picture; seen from the side the normals point to. */
  quad(p, n, uv) {
    const i = this.pos.length / 3;
    for (let k = 0; k < 4; k++) {
      this.pos.push(...p[k]);
      this.nor.push(...n[k]);
      this.uv.push(...uv[k]);
    }
    _b.set(...p[0]);
    _c.set(...p[2]).sub(_b);
    _a.set(...p[1]).sub(_b);
    if (_a.lengthSq() < 1e-9) _a.set(...p[3]).sub(_b).negate();
    _a.cross(_c);
    const out = _a.x * (n[0][0] + n[2][0]) + _a.y * (n[0][1] + n[2][1]) + _a.z * (n[0][2] + n[2][2]) >= 0;
    this.idx.push(...(out ? [i, i + 1, i + 2, i, i + 2, i + 3] : [i, i + 2, i + 1, i, i + 3, i + 2]));
  }
  /** Another shape, or a geometry, put there. */
  add(o, at = null) {
    const g = o.isBufferGeometry ? { pos: o.attributes.position.array, nor: o.attributes.normal.array, uv: o.attributes.uv.array, idx: o.index.array } : o;
    const base = this.pos.length / 3;
    const n = at && _n.getNormalMatrix(at);
    for (let i = 0; i < g.pos.length; i += 3) {
      _a.set(g.pos[i], g.pos[i + 1], g.pos[i + 2]);
      _b.set(g.nor[i], g.nor[i + 1], g.nor[i + 2]);
      if (at) {
        _a.applyMatrix4(at);
        _b.applyMatrix3(n).normalize();
      }
      this.pos.push(_a.x, _a.y, _a.z);
      this.nor.push(_b.x, _b.y, _b.z);
    }
    for (const v of g.uv) this.uv.push(v);
    for (const i of g.idx) this.idx.push(i + base);
    return this;
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    return g;
  }
}

// each piece is cut from another place of the board
let seed = 3;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const GRAIN = [55, 24.7]; // the wood's picture: so long, so wide
const grain = (along, across, o) => [along / GRAIN[0] + o[0], across / GRAIN[1] + o[1]];

/** An outline's normals (2D points): smooth where it curves, not over its corners. → for every piece [at its start, at its end] */
function outline(pts) {
  const seg = pts.slice(1).map((q, i) => norm([q[1] - pts[i][1], -(q[0] - pts[i][0])]));
  const mix = (a, b) => (b && a[0] * b[0] + a[1] * b[1] > 0.72 ? norm([a[0] + b[0], a[1] + b[1]]) : a);
  return seg.map((n, i) => [mix(n, seg[i - 1]), mix(n, seg[i + 1])]);
}
const arc = (cx, cy, r, a0, a1, n = 7) =>
  Array.from({ length: n + 1 }, (_, i) => {
    const a = ((a0 + ((a1 - a0) * i) / n) * Math.PI) / 180;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  });

/** A moulding round the front and both ends: outline [out, up]. */
function moulding(w, d, y, pts) {
  const s = new Shape();
  const path = [[-w / 2, -d / 2], [-w / 2, d / 2], [w / 2, d / 2], [w / 2, -d / 2]];
  const out = [[-1, 0], [-1, 1], [1, 1], [1, 0]]; // (mitred at the corners)
  const face = [[-1, 0], [0, 1], [1, 0]];
  const N = outline(pts);
  for (let k = 0; k < 3; k++) {
    const o = [rnd(), rnd()];
    const [a, b] = [path[k], path[k + 1]];
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let v = 0;
    pts.slice(1).forEach((q, i) => {
      const p = pts[i];
      const at = (e, c, m) => [e[0] + m[0] * c[0], y + c[1], e[1] + m[1] * c[0]];
      const n = (m) => [face[k][0] * m[0], m[1], face[k][1] * m[0]];
      const v1 = v + Math.hypot(q[0] - p[0], q[1] - p[1]);
      s.quad([at(a, p, out[k]), at(b, p, out[k + 1]), at(b, q, out[k + 1]), at(a, q, out[k])], [n(N[i][0]), n(N[i][0]), n(N[i][1]), n(N[i][1])], [grain(0, v, o), grain(long, v, o), grain(long, v1, o), grain(0, v1, o)]);
      v = v1;
    });
  }
  return s;
}

/** A frame w × h that faces you, its outline [in from the edge, forward]; filled: with a panel in it. */
export function frame(w, h, pts, filled) {
  const s = new Shape();
  const N = outline(pts);
  const o = [0, 1, 2, 3, 4].map(() => [rnd(), rnd()]);
  const ring = ([a, z]) => [[-w / 2 + a, -h / 2 + a, z], [w / 2 - a, -h / 2 + a, z], [w / 2 - a, h / 2 - a, z], [-w / 2 + a, h / 2 - a, z]];
  const inn = [[0, 1], [-1, 0], [0, -1], [1, 0]];
  pts.slice(1).forEach((q, i) => {
    const [A, B] = [ring(pts[i]), ring(q)];
    for (let k = 0; k < 4; k++) {
      const j = (k + 1) % 4;
      const f = (m) => {
        const g = m[1] < 0 ? 1 : -1;
        return norm([inn[k][0] * m[0] * g, inn[k][1] * m[0] * g, Math.abs(m[1])]);
      };
      const uv = (p) => (k % 2 ? grain(p[1], p[0], o[k]) : grain(p[0], p[1], o[k]));
      s.quad([A[k], A[j], B[j], B[k]], [f(N[i][0]), f(N[i][0]), f(N[i][1]), f(N[i][1])], [uv(A[k]), uv(A[j]), uv(B[j]), uv(B[k])]);
    }
  });
  if (filled) {
    const R = ring(pts[pts.length - 1]);
    s.quad(R, R.map(() => [0, 0, 1]), R.map((p) => grain(p[1], p[0], o[4])));
  }
  return s;
}

/** A board w wide: outline [forward, up], from its back over its top and its front edge to its back. */
function board(w, pts) {
  const s = new Shape();
  const N = outline(pts);
  const o = [rnd(), rnd()];
  let v = 0;
  pts.slice(1).forEach((q, i) => {
    const p = pts[i];
    const v1 = v + Math.hypot(q[0] - p[0], q[1] - p[1]);
    const n = (m) => [0, -m[1], -m[0]];
    s.quad([[-w / 2, p[1], p[0]], [w / 2, p[1], p[0]], [w / 2, q[1], q[0]], [-w / 2, q[1], q[0]]], [n(N[i][0]), n(N[i][0]), n(N[i][1]), n(N[i][1])], [grain(0, v, o), grain(w, v, o), grain(w, v1, o), grain(0, v1, o)]);
    v = v1;
  });
  return s;
}
const shelfBoard = (w, y) => {
  const [z0, z1] = [-DEEP / 2 + 1, FRONT];
  return board(w, [[z0, y], [z1 - 0.7, y], ...arc(z1 - 0.7, y - 0.7, 0.7, 90, 0, 6), [z1, y - THICK + 0.5], ...arc(z1 - 0.5, y - THICK + 0.5, 0.5, 0, -90, 5), [z0, y - THICK]]);
};

// ------------------------------------------------------------------ what it is made of
/** The table's wood (table.js); where the table is none, oak. */
export function lookOf(table, dark) {
  if (table === 'painted') return dark ? { key: 'dark', paint: '#2d3331', inside: '#262b29', rough: 0.45, gloss: 0.7 } : { key: 'white', paint: '#efe9dd', inside: '#e7e0d1', rough: 0.5, gloss: 0.5 };
  if (table === 'walnut' || table === 'leather') return { key: 'walnut', wood: 'walnut', rough: 0.36, gloss: 0.9 };
  return { key: 'oak', wood: 'oak', rough: 0.42, gloss: 0.75 };
}

const woods = new Map(); // key → a promise of its picture
/** The oak of the shelf's board (tools/textures/oak.py), or walnut: the same tree, darker and redder. */
export function woodOf(look) {
  if (!look.wood) return Promise.resolve(null);
  if (!woods.has(look.wood)) {
    woods.set(
      look.wood,
      (async () => {
        const img = await createImageBitmap(await (await fetch('assets/oak.webp')).blob());
        const c = document.createElement('canvas');
        [c.width, c.height] = [img.width, 512]; // (under that is the board's front edge)
        const x = c.getContext('2d', { willReadFrequently: true });
        x.drawImage(img, 0, 0);
        img.close();
        if (look.wood === 'walnut') {
          const d = x.getImageData(0, 0, c.width, c.height);
          const [lo, hi] = [[30, 17, 11], [134, 88, 58]];
          for (let i = 0; i < d.data.length; i += 4) {
            const p = i / 4;
            const l = Math.min(1, Math.max(0, (0.3 * d.data[i] + 0.59 * d.data[i + 1] + 0.11 * d.data[i + 2] - 62) / 108));
            const band = 0.5 + 0.5 * Math.sin((p / c.width) * 0.045 + 1.2 * Math.sin((p % c.width) * 0.004));
            const k = Math.min(1, Math.pow(l, 1.15) * (0.72 + 0.3 * band));
            for (let e = 0; e < 3; e++) d.data[i + e] = lo[e] + (hi[e] - lo[e]) * k;
          }
          x.putImageData(d, 0, 0);
        }
        const t = new THREE.CanvasTexture(c);
        t.colorSpace = THREE.SRGBColorSpace;
        t.wrapS = THREE.RepeatWrapping;
        t.wrapT = THREE.MirroredRepeatWrapping;
        t.anisotropy = 8;
        return t;
      })(),
    );
    woods.get(look.wood).catch(() => woods.delete(look.wood));
  }
  return woods.get(look.wood);
}

/** The boards of its back, tongued and grooved; it repeats upwards with the grain. */
function backPicture(w, look, wood) {
  const px = 12;
  const wide = 9.5;
  const c = document.createElement('canvas');
  c.width = Math.round(w * px);
  c.height = Math.round(GRAIN[0] * px);
  const x = c.getContext('2d');
  if (wood) {
    const { image } = wood;
    const s = c.height / image.width;
    const bw = wide * px;
    for (let k = 0; k * bw < c.width; k++) {
      const rows = Math.ceil(bw / s);
      const from = (k * 137) % (image.height - rows);
      const along = (k * 733) % image.width;
      x.save();
      x.transform(0, 1, 1, 0, k * bw, 0); // (the grain runs up)
      for (let g = 0; g < 2; g++) x.drawImage(image, 0, from, image.width, rows, (g * image.width - along) * s, 0, image.width * s + 1, bw + 1);
      x.restore();
    }
    x.fillStyle = 'rgba(20,10,4,0.2)';
  } else x.fillStyle = look.inside;
  x.fillRect(0, 0, c.width, c.height);
  for (let a = wide; a < w; a += wide) {
    const g = x.createLinearGradient((a - 0.35) * px, 0, (a + 0.35) * px, 0);
    for (const [at, tone] of [[0, 'rgba(0,0,0,0)'], [0.32, 'rgba(0,0,0,0.2)'], [0.5, 'rgba(0,0,0,0.62)'], [0.62, 'rgba(255,255,255,0.14)'], [1, 'rgba(255,255,255,0)']]) g.addColorStop(at, tone);
    x.fillStyle = g;
    x.fillRect((a - 0.35) * px, 0, 0.7 * px, c.height);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/**
 * The lamp of a shelf, as over a picture: a brass tube, open below, on two arms that spring from the edge of the board above and arch over to it.
 * In the space of the board it lights. → { brass, bulb, lamp: { half (its length), y, z (where it burns) } }
 */
function lampOf(W) {
  const { r, up, out } = LAMP;
  const half = Math.min(LAMP.half, W * 0.3);
  const [y, z] = [PITCH - THICK / 2 + up, FRONT + out];
  const at = PITCH - 0.6; // (the arms spring from high up on that edge: behind the tube, as you see it)
  const brass = new Shape();
  brass.add(new THREE.CylinderGeometry(r, r, half * 2 + 1.8, 40, 1, true, -0.62, Math.PI * 1.3).rotateZ(Math.PI / 2), put(0, y, z));
  const way = new THREE.CatmullRomCurve3([[at, FRONT - 0.2], [at + 0.4, FRONT + 1.2], [y + r + 0.95, FRONT + out * 0.42], [y + r + 1.2, FRONT + out * 0.72], [y + r + 0.6, z - 0.25], [y + r - 0.15, z - 0.1]].map(([v, w]) => new THREE.Vector3(0, v, w)));
  for (const e of [-1, 1]) {
    brass.add(new THREE.SphereGeometry(r, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.34, 1).rotateZ((-e * Math.PI) / 2), put(e * (half + 0.9), y, z));
    brass.add(new THREE.SphereGeometry(0.27, 16, 12), put(e * (half + 1.4), y, z));
    brass.add(new THREE.TubeGeometry(way, 48, 0.23, 12), put(e * half * 0.42));
    brass.add(new THREE.CylinderGeometry(0.42, 0.52, 0.3, 28).rotateX(Math.PI / 2), put(e * half * 0.42, at, FRONT + 0.15));
  }
  return { brass: brass.geometry(), bulb: new THREE.CylinderGeometry(r * 0.74, r * 0.74, half * 2, 20).rotateZ(Math.PI / 2).translate(0, y - r * 0.23, z), lamp: { half, y: y - r * 0.23, z } };
}

/** What bookcases so wide have in common: { backMap (its picture), board (one, its top at 0), brass, bulb, lamp (over a shelf: lampOf) }. */
export function fittings(W, look, wood) {
  const open = W - 2 * STILE;
  return { backMap: backPicture(open + 1, look, wood), board: shelfBoard(open, 0).geometry(), ...lampOf(W) };
}

/** A frame W wide with room for so many boards: { front (the frame), inside (cheeks, and the board under its top), back }: geometries. */
export function joinery(W, rows) {
  const H = FOOT + rows * PITCH + HEAD;
  const D = DEEP;
  const open = W - 2 * STILE;
  const tall = rows * PITCH;
  const front = new Shape();

  // two posts, a rail above and a foot; their inner edge rounded over a bead
  const rim = [[0, 0], [STILE - 1.0, 0], [STILE - 0.92, -0.14], ...arc(STILE - 0.62, -0.16, 0.3, 180, 0, 6).map(([a, z]) => [a, z + 0.02]), [STILE - 0.3, -0.2], [STILE - 0.06, -0.28], [STILE, -0.6], [STILE, -2.2]];
  const N = outline(rim);
  for (const s of [-1, 1]) {
    const q = new Shape();
    const o = [rnd(), rnd()];
    const n = (m) => norm([s * m[0] * (m[1] > 0 ? -1 : 1), 0, Math.abs(m[1])]);
    rim.slice(1).forEach((b, k) => {
      const a = rim[k];
      const x = (v) => s * (W / 2 - v);
      const p = [[x(a[0]), 0, a[1]], [x(b[0]), 0, b[1]], [x(b[0]), H, b[1]], [x(a[0]), H, a[1]]];
      q.quad(p, [n(N[k][0]), n(N[k][1]), n(N[k][1]), n(N[k][0])], p.map((v) => grain(v[1], v[0], o)));
    });
    front.add(q, put(0, 0, D / 2));
  }
  const rail = (y0, y1) => front.add(board(open + 0.4, [[-2.4, y1], [-0.5, y1], [-0.2, y1 - 0.1], [-0.08, y1 - 0.4], [-0.08, y0 + 0.4], [-0.2, y0 + 0.1], [-0.5, y0], [-2.4, y0]]), put(0, 0, D / 2));
  rail(FOOT + tall, H + 0.1);
  rail(0, FOOT - 0.2);
  front.add(moulding(W, D, H - 0.2, [[0, 0], [0.55, 0], ...arc(0.55, 0.42, 0.42, -90, 90, 6), [0.4, 0.84], [0.4, 1.15], ...arc(3.3, 1.15, 2.9, 180, 118, 9), [2.2, 3.75], [2.75, 3.75], ...arc(2.75, 4.1, 0.35, -90, 60, 5), [2.6, CROWN], [0, CROWN]]));
  front.add(moulding(W, D, 0, [[1.1, 0], [1.1, 5.4], [0.95, 5.55], [0.75, 5.6], ...arc(0.05, 5.75, 0.7, -10, 80, 6), [0, 6.7]]));
  front.add(new THREE.PlaneGeometry(W + 5, D + 5).rotateX(-Math.PI / 2), put(0, H + CROWN - 0.3, 0));
  // its ends: panels in a frame
  const mid = H * 0.46;
  for (const s of [-1, 1])
    for (const [y0, y1] of [[6.2, mid + 1.6], [mid - 1.6, H]])
      front.add(frame(D, y1 - y0, [[0, 0], [3.2, 0], [3.35, -0.12], [3.55, -0.5], [3.9, -0.66], [4.5, -0.66], [6.1, -0.2], [6.2, -0.12]], true), put(s * (W / 2), (y0 + y1) / 2, 0, (s * Math.PI) / 2));

  // inside
  const inside = new Shape();
  const cheek = new THREE.PlaneGeometry(D, tall);
  const uv = cheek.attributes.uv;
  for (let e = 0; e < uv.count; e++) uv.setXY(e, ...grain(uv.getY(e) * tall, uv.getX(e) * D, [0.3, 0.2]));
  for (const s of [-1, 1]) inside.add(cheek, put(s * (open / 2 + 0.05), FOOT + tall / 2, -1.4, (-s * Math.PI) / 2));
  inside.add(shelfBoard(open, FOOT + tall + THICK));
  const back = new THREE.PlaneGeometry(open + 1, tall).translate(0, FOOT + tall / 2, -D / 2 + 1);
  const bv = back.attributes.uv;
  for (let e = 0; e < bv.count; e++) bv.setY(e, (bv.getY(e) * tall) / GRAIN[0]);

  return { front: front.geometry(), inside: inside.geometry(), back };
}
export function drop(made) {
  for (const x of Object.values(made)) x.dispose?.();
}
