// The hand in the bookcase. Held for a moment, a book comes out of its row; carried, the books make room for it where it would stand, a box opens its
// lid, and a line says where it goes. At the edges the next shelf or bookcase comes. A folder is carried by its card, or as the box it is.
// Let go without having been carried, a book stays drawn out, and those tapped then come out too: they are carried together. The card and the
// box can be written on instead (naming.js). Every step can be taken back (doings.js). Mixed into the bookcase (bookcase.js).

import * as THREE from 'three';
import { clamp, lerp, smoothDamp, smoothstep } from './anim.js';
import { sortBooks } from './arrange.js';
import { BOX, Board, boxWide, keyOf, loneItem, stripAt } from './casebooks.js';
import { DEEP, FOOT, PITCH, SPINES } from './casework.js';
import { ICON } from './icons.js';
import { STRIP } from './marks.js';
import { AHEAD, makeNiche } from './niche.js';
import { bare } from './places.js';
import { esc } from './ui-common.js';

export const HOLD = 400; // ms: so long a touch is held until it takes what is under it
export const PULL = { mouse: 5, touch: 8 }; // px: moved so far, it is carried
const DRAWN = { z: 4.2, y: 1.7 }; // cm: so far a book stands out of its row, and over it, when it is meant
const BEFORE = 1.6; // cm: so far before the case it is carried
const EDGE = { side: 0.055, high: 0.11, first: 0.42, next: 0.72 }; // of the screen; s
const OPENS = 1.05; // s over a box: then it is gone into
const MANY = 5; // so many books are seen side by side in the hand
const STILL = 14; // px: a finger that hasn't gone further than that hasn't asked for anything new

const _v = new THREE.Vector3();
const _q = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _r = new THREE.Matrix4();
const buzz = (ms) => navigator.vibrate && navigator.vibrate(ms);
const isIn = (n, f) => {
  for (; n; n = n.up) if (n === f) return true;
  return false;
};
/** The folder a thing on a board belongs to. */
const folderOf = (it) => it.node || it.in || it.run?.node;
const placed = (n) => n?.place || null;
const samePlace = (a, b) => !!a && !!b && (a.shelfId || null) === (b.shelfId || null) && a.path.join('\n') === b.path.join('\n');

export class Carry {
  // =============================================================== what can be taken
  /** Do the books stand where you have put them? (By author, say, they stand where that puts them.) */
  get mayPlace() {
    return ['none', 'shelves'].includes(this.app.group);
  }
  roomIn() {
    return this.mayPlace;
  }
  canTake(hit) {
    const it = hit?.item;
    if (!it || !this.mayPlace || hit.board.i >= this.now.full || it.kind === 'tip') return false;
    return !!it.meta || (!!placed(it.top) && !!it.top.place.shelfId);
  }

  /** Taken into the hand: this, and what is drawn out already, if this is. */
  take(g, hit) {
    const it = hit.item;
    const c = this.now;
    const H = (this.hand = { id: g.id, type: g.type, x: g.lx, y: g.ly, x0: g.x0, y0: g.y0, moved: false, things: [], keys: new Set(), view: `${c.node.key} ${c.qTarget}`, came: null, off: false, kind: it.meta ? 'books' : it.kind === 'box' ? 'box' : 'card', target: null, edge: null, t: 0, vx: 0, tilt: 0, line: '' });
    if (H.kind === 'books') {
      this.grasp(c, hit.board, it);
      if (this.picked.has(it.meta.id)) for (const id of this.picked) if (id !== it.meta.id) this.graspBook(id);
    } else {
      // (a card may tell a folder and the one in it: the outer one is carried, with all there is in it)
      H.card = keyOf(it);
      H.folder = it.top;
      H.from = it.top.place;
      this.grasp(c, hit.board, it);
      H.ids = new Set();
      const all = (n) => (n.books.forEach((m) => H.ids.add(m.id)), n.kids.forEach(all));
      all(it.top);
    }
    g.taken = true;
    buzz(8);
    this.app.canvas.style.cursor = 'grabbing';
    this.tend();
    this.app.invalidate();
    return H;
  }
  /** A thing on a board comes into the hand: it is made once more by itself, so that it can go anywhere. */
  grasp(c, u, it) {
    const H = this.hand;
    const niche = { ...makeNiche(), caseOwn: { value: c.q }, caseHeld: { value: 2.2 } };
    const board = new Board(this.app, { items: [{ ...it, more: false }], wide: this.inner, two: u.board.b.two }, { wide: this.inner, dots: this.dots, niche, maxPicture: 4096 });
    board.work(60);
    const mid = board.middle(board.b.items[0]);
    const at = u.moves?.get(it)?.now;
    const thing = { it: board.b.items[0], key: keyOf(it), meta: it.meta || null, board, niche, mid, home: { key: c.node.key, i: u.i, x: mid[0], y: mid[1], z: mid[2] }, p: this.toRoom(c, mid[0] + (at?.x || 0), FOOT + (c.rows - u.i - 1) * PITCH + mid[1], mid[2] + (at?.z || 0)), v: [{ v: 0 }, { v: 0 }, { v: 0 }], size: 1, way: null };
    board.mesh.matrixAutoUpdate = false;
    this.inFront.add(board.mesh);
    H.things.push(thing);
    H.keys.add(thing.key);
    return thing;
  }
  /** … a book of which only the name is known. */
  graspBook(id) {
    const c = this.now;
    for (const u of c.units.values()) {
      const it = u.board.b.items.find((x) => x.meta?.id === id && !x.late);
      if (it) return this.grasp(c, u, it);
    }
    // (it stands on a board that isn't there now, or in another bookcase: it comes from below)
    const meta = this.app.metas.find((m) => m.id === id);
    if (!meta) return null;
    const some = [...c.units.values()][0];
    const it = loneItem(this.app, meta);
    const t = this.grasp(c, some, it);
    t.home = null;
    t.p.y -= 60;
    return t;
  }

  /** A place in a bookcase, in the room. */
  toRoom(c, x, y, z) {
    return new THREE.Vector3(x, y, z).applyMatrix4(c.body.matrixWorld);
  }

  // =============================================================== on the way
  handMove(x, y) {
    const H = this.hand;
    H.x = x;
    H.y = y;
    if (!H.moved && Math.hypot(x - H.x0, y - H.y0) > (PULL[H.type] || PULL.touch)) {
      H.moved = true;
      H.gather = null;
      if (H.kind === 'card') this.pack();
      this.app.ui.closePanel();
    }
    if (H.moved) this.aim();
    this.app.invalidate();
  }

  /** A folder that is carried off by its card: its books go into a box with its name on it, and that is what you carry. */
  pack() {
    const H = this.hand;
    const [card] = H.things;
    const c = this.now;
    const w = boxWide(H.folder.count);
    const u = [...c.units.values()].find((x) => x.i === card.home.i) || [...c.units.values()][0];
    const box = this.grasp(c, u, { kind: 'box', node: H.folder, name: bare(H.folder.name), count: H.folder.count, x: card.it.x, w, run: null });
    H.things = [box];
    H.gather = 0;
    Object.assign(box, { home: { ...card.home, y: BOX.h / 2 }, size: 0.5 });
    box.p.copy(card.p);
    this.throwAway([card]);
  }

  /** px on the screen → cm in the bookcase in front, in the plane of the spines. */
  inCase(x, y, z = this.zf - (DEEP / 2 - SPINES) * this.k) {
    const { app } = this;
    const wpp = (2 * Math.tan((app.camera.fov * Math.PI) / 360) * (app.cameraBase.z - z)) / app.height;
    return [((x - app.width / 2) * wpp) / this.k, (app.cameraBase.y - (y - app.height / 2) * wpp - this.floorOf(this.now)) / this.k];
  }

  /** Where would it go, let go here? */
  aim() {
    const H = this.hand;
    const { app } = this;
    const c = this.now;
    let t = null;
    H.aimed = this.seenFrom();
    if (H.came && !this.leaving && Math.hypot(H.x - H.came.x, H.y - H.came.y) > STILL) H.came = null;
    // (a finger lies under what it carries)
    const y = H.y - (H.type === 'mouse' ? 0 : this.raised * 0.6);
    const name = app.titles.nameAt(H.x, H.y);
    if (H.came?.into) {
      // (the box it was held over has opened, and it is still held there: into that, not into what happens to stand here now)
      const { node, place } = H.came.into;
      t = { kind: 'place', u: null, node, place, key: `into ${node.key}` };
    } else if (name >= 0 && this.cases[name]) {
      const n = this.cases[name].node;
      t = { kind: 'name', at: name, place: placed(n), node: n, key: `name ${name}` };
    } else if (y > this.head && this.t === 1 && !this.leaving && c?.group) {
      const [px, py] = this.inCase(H.x, y);
      const top = FOOT + c.rows * PITCH;
      const i = Math.floor((top - py) / PITCH);
      // (where the finger took it, it is over its own place, however high it was taken)
      const { home } = H.things[0];
      const gone = Math.hypot(H.x - H.x0, H.y - H.y0);
      if (gone > STILL) H.off = true;
      const u = H.view === `${c.node.key} ${c.q}` && home && gone < 2 * STILL && c.units.get(home.i);
      if (u) t = this.aimOn(c, u, (H.folder && this.slotOf(u)?.mid) || px + this.inner / 2, PITCH / 2);
      else if (Math.abs(px) < this.W / 2 && i >= 0 && i < c.rows && c.units.get(i)) t = this.aimOn(c, c.units.get(i), px + this.inner / 2, py - (top - (i + 1) * PITCH));
    }
    if (t && !this.allowed(t)) t = { kind: 'home', key: 'home' };
    if ((t?.key ?? null) === (H.target?.key ?? null)) return;
    H.target = t;
    H.over = 0;
    this.tend();
    this.tell();
  }
  /** All that a target depends on but how the things have made room for it. */
  seenFrom() {
    const { hand: H, now: c } = this;
    return [H.x, H.y, c?.node.key, c && Math.round(c.q * 50), this.t === 1 && !this.leaving].join();
  }
  /** The place on a board that what is carried has left: { from, to, mid (cm along it), k (the first thing of it) }, or null. */
  slotOf(u) {
    const H = this.hand;
    const key = H.things[0].key;
    const { items } = u.board.b;
    const its = H.folder ? items.filter((it) => u.out?.has(it)) : items.filter((it) => keyOf(it) === key);
    if (!its.length || u.board.b.late) return null;
    const [from, to] = [its[0].x, Math.max(...its.map((it) => it.x + (it.set ? it.set.wide : it.w)))];
    return { from, to, mid: (from + to) / 2, k: items.indexOf(its[0]) };
  }
  /** On that board, so far along it and so high. */
  aimOn(c, u, x, up) {
    const H = this.hand;
    const books = H.kind === 'books';
    const items = u.board.b.items.map((it, k) => ({ it, k })).filter(({ it }) => !u.out?.has(it));
    const shelf = H.folder && !H.from.path.length;
    // (the books have made room: they aren't quite where they have their places)
    const at = (it) => it.x + (u.moves?.get(it)?.to.x || 0);
    if (u.board.b.late) return null;
    if (shelf && !c.node.up) {
      // a shelf among the others: over or under one, or (in the middle of it) into it
      const first = items.find(({ it }) => it.kind === 'mark' && !it.level && it.top?.place?.shelfId);
      const below = c.units.get(u.i + 1)?.board.b.items.find((it) => it.kind === 'mark' && !it.level);
      const ids = this.app.shelves.map((s) => s.id);
      const after = (id) => ids[ids.indexOf(id) + 1] ?? null;
      if (u.i >= c.full) return { kind: 'order', before: null, u, key: 'order end', side: 0 };
      if (first && !first.it.more && up > PITCH * 0.74) return { kind: 'order', before: first.it.top.place.shelfId, u, side: 1, key: `order ${first.it.top.place.shelfId}` };
      if (first && !(below && below.more) && up < PITCH * 0.2) return { kind: 'order', before: after(items.filter(({ it }) => it.top?.place?.shelfId && it.kind === 'mark' && !it.level).at(-1).it.top.place.shelfId), u, side: -1, key: `order ${u.i}-` };
    }
    if (u.i >= c.full || !u.board.b.items.length) {
      if (books) return { kind: 'new', u, place: placed(c.node), node: c.node, key: `new ${u.i}` };
      return { kind: 'place', u, index: 0, place: c.node.up ? placed(c.node) : { shelfId: null, path: [] }, node: c.node, own: !c.node.up, key: `end ${u.i}` };
    }
    // over its own place, it goes back: that of a folder stays free as long as it is carried. Books close up: a book's is its own until it is carried off …
    const own = this.slotOf(u);
    let back = own && (books ? !H.off : x > own.from - 0.3 && x < own.to + 0.3) ? own : null;
    if (back && !books) return { kind: 'home', key: 'home' };
    const box = !back && items.find(({ it }) => it.kind === 'box' && x > at(it) - 0.2 && x < at(it) + it.w + 0.2 && up < BOX.h + 1);
    // (one that is open stays so where it stood when it was: the others close up, and it may have moved away under the finger)
    const open = !back && H.target?.kind === 'box' && H.target.u === u && up < BOX.h + 1 && x > H.target.span[0] && x < H.target.span[1] ? items.find(({ it }) => it === H.target.it) : null;
    if (open || box) {
      const { it } = open || box;
      return { kind: 'box', u, it, node: it.node, place: placed(it.node), key: `box ${it.node.key}`, span: [at(it) - 0.2, at(it) + it.w + 0.2] };
    }
    // on a card: into that folder itself, before all that lies in it
    const card = !back && items.find(({ it }) => it.kind === 'mark' && it.set && x > at(it) - 0.5 && x < at(it) + it.set.wide + 0.3 && up > stripAt(u.board.b, it) - 0.4 && up < stripAt(u.board.b, it) + STRIP + 1.4);
    if (card && placed(folderOf(card.it))) {
      const node = folderOf(card.it);
      const first = books && this.app.sort === 'manual' ? node.books.find((m) => !H.things.some((h) => h.meta.id === m.id)) : null;
      const between = first ? { prev: null, next: first } : null;
      return { kind: 'place', u, node, place: placed(node), index: card.k + 1, between, stays: this.stays(node, between), key: `card ${node.key}` };
    }
    // … and then as far as there is nothing else under it but the one that stood beside it
    if (own && books && !back && x > own.from - 0.3 && x < own.from + H.things[0].it.d.T * this.scale + 0.3) {
      const seen = items.find(({ it }) => it.kind === 'book' && x >= at(it) && x < at(it) + it.w);
      if (!seen || seen === items.find(({ k }) => k > own.k) || seen === items.filter(({ k }) => k < own.k).at(-1)) back = own;
    }
    // between two things there: in the folder of the one before it
    let k = 0;
    while (k < items.length && (back ? items[k].k < back.k : x > at(items[k].it) + (items[k].it.kind === 'mark' ? 0 : items[k].it.w / 2))) k++;
    const before = items[k - 1]?.it || items[0]?.it;
    if (!before) return { kind: 'home', key: 'home' };
    const node = before.kind === 'box' ? before.run.node : folderOf(before);
    const place = placed(node);
    if (!books) {
      // (a folder has its place among the others by its name)
      const name = bare(H.folder.name);
      const kids = items.filter(({ it }) => (it.kind === 'mark' && it.level && it.run.node === node) || (it.kind === 'box' && it.run.node === node));
      const next = kids.find(({ it }) => it.name.localeCompare(name, undefined, { sensitivity: 'base', numeric: true }) > 0);
      const last = items.filter(({ it }) => isIn(folderOf(it), node)).at(-1);
      return { kind: 'place', u, node, place, index: next ? next.k : last ? last.k + 1 : u.board.b.items.length, key: `in ${u.i} ${node.key}` };
    }
    const mine = new Set(H.things.map((x) => x.meta.id));
    const list = node.books.filter((m) => !mine.has(m.id));
    const all = H.things.every(({ meta }) => node.books.some((m) => m.id === meta.id));
    const has = (it) => it.kind === 'book' && folderOf(it) === node;
    if (!all && this.app.sort !== 'manual') {
      // it comes to where the order of the shelves puts it
      const m = H.things[0].meta;
      const sorted = sortBooks([...list, m], this.app.sort, this.app.reverse, this.app.marks);
      const s = sorted.indexOf(m);
      const p = items.filter(({ it }) => has(it) && sorted.indexOf(it.meta) < s).at(-1);
      const n = items.find(({ it }) => has(it) && sorted.indexOf(it.meta) > s);
      const mark = items.filter(({ it }) => it.kind === 'mark' && it.node === node).at(-1);
      const index = p ? p.k + 1 : n ? n.k : mark ? mark.k + 1 : before === items[0].it ? 0 : items[k - 1].k + 1;
      return { kind: 'place', u, node, place, index, between: null, key: `in ${u.i} ${node.key}` };
    }
    let [l, r] = [k - 1, k];
    while (l >= 0 && !has(items[l].it)) l = isIn(folderOf(items[l].it), node) && items[l].it.kind !== 'mark' ? l - 1 : -1;
    let prev = l >= 0 ? items[l].it.meta : null;
    let next = null;
    if (prev) next = list[list.indexOf(prev) + 1] || null;
    else {
      next = r < items.length && has(items[r].it) ? items[r].it.meta : list[0] || null;
      prev = next ? list[list.indexOf(next) - 1] || null : null;
    }
    const between = { prev, next };
    return { kind: 'place', u, node, place, index: k ? items[k - 1].k + 1 : 0, between, stays: this.stays(node, between), key: `in ${u.i} ${node.key} ${k}` };
  }
  /** Would the books in the hand stand there just as they stood? */
  stays(node, between) {
    if (!between) return false;
    const mine = this.hand.things.map((x) => x.meta);
    const all = node.books.filter((m) => !mine.some((x) => x.id === m.id));
    if (all.length + mine.length !== node.books.length) return false;
    all.splice(between.next ? all.indexOf(between.next) : between.prev ? all.indexOf(between.prev) + 1 : all.length, 0, ...mine);
    return all.every((m, i) => m.id === node.books[i].id);
  }
  /** Is there something to be done there? */
  allowed(t) {
    const H = this.hand;
    if (t.kind === 'home') return false;
    if (t.kind === 'order') return t.before !== H.from.shelfId && this.app.shelves[this.app.shelves.findIndex((s) => s.id === H.from.shelfId) + 1]?.id !== t.before && !(t.before === null && this.app.shelves.at(-1).id === H.from.shelfId);
    if (H.kind === 'books') {
      if (t.kind === 'new' || t.between) return !!t.place;
      return !!t.place && !H.things.every(({ meta }) => samePlace(t.place, this.placeOf(meta)));
    }
    if (isIn(t.node, H.folder)) return false;
    if (t.own) return H.from.path.length > 0;
    return !!t.place?.shelfId && !samePlace(t.place, H.from.path.length ? { shelfId: H.from.shelfId, path: H.from.path.slice(0, -1) } : null);
  }
  placeOf(meta) {
    return { shelfId: this.app.shelfOf(meta.shelf) ? meta.shelf : null, path: this.app.shelfOf(meta.shelf) ? String(meta.section || '').split(/\s+\/\s+/).map((s) => s.trim()).filter(Boolean) : [] };
  }

  /** The line under it: what is carried, and to where. */
  tell() {
    const H = this.hand;
    const t = H.target;
    const what = H.kind !== 'books' ? `${ICON.shelf}<span>${esc(bare(H.folder.name))}</span>` : H.things.length > 1 ? `${ICON.book}<b>${H.things.length}</b>` : `<span>${esc(H.things[0].meta.title)}</span>`;
    let to = '';
    if (t && t.kind !== 'home' && !t.stays) {
      if (t.kind === 'order') {
        const s = this.app.shelfOf(t.before);
        to = s ? `over ${s.name}` : 'to the end';
      } else if (t.kind === 'new') to = t.node.up ? 'New folder' : 'New shelf';
      else if (t.own) to = 'A shelf of its own';
      else to = this.app.sayAt(t.place);
    }
    this.app.ui.carrying(`${what}${to ? `<span>→ ${esc(to)}</span>` : ''}`);
  }

  // =============================================================== how everything else stands meanwhile
  /**
   * Where each thing on the boards goes to while something is in the hand, is drawn out, or is being written on: room is made for what would stand there,
   * the gap it left closes, a box it is over opens.
   */
  tend() {
    const H = this.hand;
    const c = this.now;
    for (const o of this.cases) {
      if (!o.group) continue;
      for (const u of o.units.values()) this.tendTo(o === c ? H : null, u);
    }
    this.app.ui?.syncInfo();
    this.app.invalidate();
  }
  tendTo(H, u) {
    const { items } = u.board.b;
    const land = this.landing;
    const keys = H ? H.keys : land ? land.keys : null;
    const folder = (H || land)?.folder;
    const gone = H ? H.moved && (H.gather == null || H.gather >= 1) : !!land;
    const out = new Set();
    const pen = this.written || this.shown; // (its card is on its own while it is written on)
    for (const it of items) if (keys?.has(keyOf(it)) || (keys && gone && folder && isIn(folderOf(it), folder)) || (pen?.u === u && pen.key === keyOf(it))) out.add(it);
    if ([...out].join() !== [...(u.out || [])].join() || out.size !== (u.out?.size || 0) || [...out].some((it) => !u.out?.has(it))) {
      u.out = out.size ? out : null;
      u.board.without(u.out);
      const c = this.cases.find((o) => o.units.get(u.i) === u);
      if (c?.rowPic) this.outline(c, u.i);
    }
    const t = H ? H.target : land?.target;
    const here = t && t.u === u;
    const gap = here && t.kind === 'place' ? this.gapOf(H || land) : 0;
    let dx = 0;
    let left = null; // (where the first of what is gone stood)
    let end = 0;
    const to = new Map();
    items.forEach((it, k) => {
      const mine = out.has(it) && pen?.u !== u;
      if (gap && t.index === k) {
        if (left != null) dx -= it.x - left;
        left = null;
        dx += gap;
      }
      if (mine) {
        // (a folder leaves its place free: what stands beside it doesn't slip under the finger; and what is on its way there finds room)
        if (!folder && !land?.sent && (H ? H.moved : !land?.home)) left ??= it.x;
        return;
      }
      if (left != null) {
        dx -= it.x - left - (it.kind === 'mark' && k ? 1.2 : 0);
        left = null;
      }
      to.set(it, { x: dx, after: gap > 0 && k >= t.index });
      end = Math.max(end, it.x + it.w + dx);
    });
    // (no more room on it: they stand closer to the gap)
    const over = end - (u.board.wide - 0.7);
    if (over > 0 && gap) for (const p of to.values()) if (p.after) p.x -= Math.min(over, gap * 0.7);
    const gather = H && H.gather != null && H.gather < 1 ? H.things[0] : null;
    for (const [it, p] of to) {
      let pose = null;
      const drawnOut = it.meta && !it.late && (this.picked.has(it.meta.id) || this.found === it.meta.id);
      const open = !!t && ((here && t.kind === 'box' && t.it === it) || (t.kind === 'open' && t.box === keyOf(it)));
      if (gather && isIn(folderOf(it), folder)) {
        const [x, y] = u.board.middle(it);
        pose = { x: gather.home.x - x, y: gather.home.y + (u.i - gather.home.i) * PITCH - y, z: 5, size: 0.12 };
      } else if (Math.abs(p.x) > 0.01 || drawnOut || open) pose = { x: p.x, y: drawnOut ? DRAWN.y : 0, z: open ? 4.5 : drawnOut ? DRAWN.z : 0, open: open ? 0.19 : 0 };
      this.nudge(u, it, pose, null, gather ? 0.07 : 0.11);
    }
  }
  /** So much room it takes, in cm along a board. */
  gapOf(H) {
    return H.things.reduce((s, { it }) => s + (it.meta ? it.d.T * this.scale : it.w) + 0.16, 0) + (H.folder ? 1 : 0);
  }

  /** A step further with what is in the hand, or on its way out of it. True while something moves. */
  handStep(dt) {
    const H = this.hand;
    const L = this.landing;
    let moving = false;
    const { app } = this;
    if (H) {
      moving = true;
      const c = this.now;
      if (H.gather != null && H.gather < 1 && (H.gather += dt / 0.2) >= 1) this.tend();
      H.vx = lerp(H.vx, dt > 0 ? (H.x - (H.lx ?? H.x)) / dt : 0, 0.3);
      H.lx = H.x;
      H.tilt = lerp(H.tilt, clamp(-H.vx * 0.00016, -0.13, 0.13), 1 - Math.exp(-dt * 9));
      const z = this.zf + BEFORE;
      const wpp = app.worldPerPx(z);
      const [hx, hy] = [(H.x - app.width / 2) * wpp + app.cameraBase.x, app.cameraBase.y - (H.y - app.height / 2) * wpp];
      let along = 0;
      H.things.forEach((th, k) => {
        const w = (th.it.meta ? (th.it.face ? th.it.w : th.it.d.T * this.scale) : th.it.kind === 'box' ? th.it.w : 0.5) * this.k;
        let to;
        if (!H.moved) {
          // (only lifted a little yet)
          to = th.home && th.home.key === c.node.key ? this.toRoom(c, th.home.x, FOOT + (c.rows - th.home.i - 1) * PITCH + th.home.y + 0.5, th.home.z + 3.4) : _v.set(hx, hy, z);
        } else {
          if (!k) {
            // held where it was taken; by a finger so that it is seen over it
            H.grab ||= { x: th.p.x - ((H.x0 - app.width / 2) * wpp + app.cameraBase.x), y: th.p.y - (app.cameraBase.y - (H.y0 - app.height / 2) * wpp) };
            const g = H.type === 'mouse' ? 0 : 1 - Math.exp(-(H.t += dt) * 7);
            H.gx = lerp(H.grab.x, 0, g);
            H.gy = lerp(H.grab.y, this.raised * wpp, g);
          } else along += w / 2;
          const far = k < MANY ? along : H.reach + (k - MANY) * 0.12 * this.k;
          if (k === MANY - 1) H.reach = along + w / 2;
          to = _v.set(hx + H.gx + far, hy + H.gy, z - k * 0.35);
          along += w / 2 + 0.1 * this.k;
        }
        const time = H.moved ? 0.035 + 0.018 * Math.min(k, 6) : 0.09;
        for (const [n, a] of ['x', 'y', 'z'].entries()) th.p[a] = smoothDamp(th.p[a], to[a], th.v[n], a === 'z' ? 0.09 : time, dt);
        th.size = lerp(th.size, 1.03, 1 - Math.exp(-dt * 12));
        this.stood(th, H.tilt);
      });
      // (the shelves go by under a finger that lies still)
      if (H.moved && H.aimed !== this.seenFrom()) this.aim();
      if (H.moved) this.edges(dt);
    }
    if (L) {
      let there = true;
      L.t += dt;
      for (const th of L.things) {
        const w = th.way;
        w.t = Math.min(1, w.t + dt / w.T);
        const k = smoothstep(0, w.half ? 0.6 : 1, w.t);
        th.p.lerpVectors(w.from, w.to(_q), k);
        th.inside = !!w.half && w.t > 0.45;
        th.p.z += w.arc * Math.sin(Math.PI * k);
        th.size = w.sized ? w.sized(w.t) : lerp(w.size0, w.size, k);
        th.ahead = w.half ? 2.2 : 0;
        this.stood(th, L.tilt * (1 - k));
        if (w.t < 1) there = false;
      }
      // (the boards that are made for it take over as soon as they stand: landed. While its new shelf is being given a name, it waits on that)
      if (!there || !L.waits) moving = true;
      const ready = !L.sent || this.now.units.get(L.sent.i)?.board.done || L.t > 4;
      if (there && ready && (L.home || L.passing || (L.t > 1.6 && !L.waits))) this.landed(true);
    }
    return moving;
  }
  /** Its shape goes there. */
  stood({ board, mid, p, size, niche, ahead = 2.2, inside = false }, tilt) {
    const { mesh } = board;
    const c = this.now;
    if (inside && mesh.parent !== c.body) c.body.add(mesh);
    mesh.matrix.makeTranslation(p.x, p.y, p.z);
    const s = this.k * size;
    mesh.matrix.multiply(_r.makeRotationZ(tilt)).scale(_v.set(s, s, s)).multiply(_m.makeTranslation(-mid[0], -mid[1], -mid[2]));
    if (inside) mesh.matrix.premultiply(c.niche.caseM.value);
    mesh.matrixWorldNeedsUpdate = true;
    if (!board.done) board.work(4);
    // (it has the light of the shelf you look at, over the lamp as well as under it: as if it stood on a shelf of its own just where it is)
    const by = (this.litBy = this.lights);
    const from = by.niche;
    const q = from.caseFocus.value;
    niche.caseOwn.value = q;
    _q.copy(p).applyMatrix4(from.caseM.value);
    niche.caseLift.value = Math.max(0, (_q.y - mid[1] - FOOT) / PITCH - (by.rows - q - 1));
    // (and always comes from before it, also when the case draws back behind it on its way up or down)
    const rest = DEEP / 2 + BEFORE / this.k;
    niche.caseHeld.value = Math.max(ahead, _q.z > rest ? 2.2 + (_q.z - rest) / AHEAD : lerp(1, 2.2, clamp((_q.z - mid[2]) / (rest - mid[2]), 0, 1)));
    for (const k in from) {
      if (k === 'caseOwn' || k === 'caseOn' || k === 'caseHeld' || k === 'caseLift') continue;
      if (k !== 'tRow' && niche[k].value?.copy) niche[k].value.copy(from[k].value);
      else niche[k].value = from[k].value;
    }
  }
  /** The bookcase whose lamp what is in the hand has its light from: yours; on the way into another the one you leave, until that is to be seen. */
  get lights() {
    const { now: c, leaving: L } = this;
    return (L && !c.group?.visible && L.cases[Math.round(L.p)]) || c;
  }
  /** px: so high over a finger it is held. */
  get raised() {
    return 34 + (0.32 * PITCH * this.k) / this.wpp;
  }

  /** At the edges the next shelf comes, or the next bookcase; over a box, it is gone into; up in the bar, you step up. */
  edges(dt) {
    const H = this.hand;
    const { app } = this;
    const { width: W, height: H0 } = app;
    const c = this.now;
    let what = null;
    if (this.leaving || this.dragging) return;
    if (H.y < app.titles.line - app.titles.em * 0.85 && c.node.up && (c.node.up !== this.root || this.roomy)) what = 'up';
    else if (H.x < W * EDGE.side && this.pTarget > 0) what = 'left';
    else if (H.x > W * (1 - EDGE.side) && this.pTarget < this.cases.length - 1) what = 'right';
    else if (H.y > H0 * (1 - EDGE.high) && c.qTarget < c.most) what = 'down';
    else if (H.y > this.head - 8 && H.y < this.head + H0 * EDGE.high * 0.7 && c.qTarget > 0) what = 'over';
    // (one that came under a finger lying still wasn't meant)
    else if (H.target?.kind === 'box' && !H.came) what = `box ${H.target.key}`;
    if (!what || H.edge?.what !== what) {
      H.edge = what && { what, t: 0, n: 0 };
      return;
    }
    const e = H.edge;
    e.t += dt;
    const wait = what.startsWith('box') ? OPENS : what === 'up' ? 0.7 : e.n ? EDGE.next * (what === 'left' || what === 'right' ? 1.4 : 1) : EDGE.first;
    if (e.t < wait) return;
    e.t = 0;
    e.n++;
    H.came = { x: H.x, y: H.y, into: null };
    if (what === 'up') this.into(null);
    else if (what === 'left' || what === 'right') this.go(what === 'left' ? -1 : 1);
    else if (what === 'down' || what === 'over') this.roll(what === 'down' ? 1 : -1);
    else {
      const { node, place } = H.target;
      H.came.into = { node, place };
      this.into(node);
      H.edge = { what: 'been', t: 0, n: 0 };
      this.aim();
    }
    buzz(5);
  }

  // =============================================================== let go
  /** Put down where it is. */
  letGo() {
    const H = this.hand;
    if (!H) return;
    if (!H.moved) return this.leaveOut(H);
    // (what has been shown is what is done)
    if (!H.target || H.aimed !== this.seenFrom()) this.aim();
    const t = H.target;
    if (!t || t.kind === 'home' || t.stays) return this.putBack();
    const { app } = this;
    const count = app.doings.count;
    const metas = H.things.map((x) => x.meta).filter(Boolean);
    this.picked.clear();
    this.setDown(H, t);
    if (t.kind === 'new') return this.writeNew(t.u.i, { shelf: !t.node.up, with: metas, at: t.node });
    // (its place may be on a shelf you don't see: then you go there with it)
    const at = { hand: true, i: t.u ? t.u.i : null };
    if (H.kind === 'books') this.follow = { ...at, id: metas[0].id };
    else if (t.kind !== 'order' && !t.own) this.follow = { ...at, shelfId: t.place.shelfId, path: [...t.place.path, H.from.path.at(-1) ?? app.shelfOf(H.from.shelfId).name] };
    let done;
    if (t.kind === 'order') done = app.placeShelf(H.from.shelfId, t.before);
    else if (H.kind === 'books') done = app.placeBooks(metas, t.place, t.between || null);
    else done = app.placeFolder(H.from, t.own ? { shelfId: null, path: [] } : t.place);
    if (app.doings.count === count) (this.follow = null), this.homeward();
    return done;
  }
  /** From the hand to where it will stand: there it waits until the boards are made anew. */
  setDown(H, t) {
    this.hand = null;
    this.app.canvas.style.cursor = '';
    const L = (this.landing = { ...H, t: 0, target: t });
    let along = 0;
    let base = 0;
    const row = (t.kind === 'place' || t.kind === 'new') && t.u;
    if (row) {
      // (at the left edge of the gap; on a new shelf right behind its card)
      const { items } = t.u.board.b;
      const left = items.slice(0, t.index).filter((it) => !t.u.out?.has(it)).at(-1);
      base = t.kind === 'new' ? 2.5 : left ? left.x + left.w + (t.u.moves?.get(left)?.to.x || 0) + (left.kind === 'mark' ? 0 : 0.16) : 2.2;
    }
    for (const th of L.things) {
      const w = th.it.meta ? th.it.d.T * this.scale : th.it.kind === 'box' ? th.it.w : 0.12;
      const way = { t: 0, T: 0.24, from: th.p.clone(), size0: th.size, size: 1, arc: 0 };
      if (row) {
        const x = -this.inner / 2 + base + along + (t.kind === 'new' ? th.it.w / 2 : th.it.meta && th.it.face ? 0 : th.it.meta ? w / 2 : 0);
        const { u } = t;
        way.to = (v) => v.set(x, th.mid[1], th.mid[2]).applyMatrix4(u.group.matrixWorld);
        along += (t.kind === 'new' ? th.it.w : w) + 0.16;
      } else if (t.kind === 'box') {
        // to the slit under its lid, growing smaller, and in through that: there the box itself hides it (stood: it is drawn among what stands there)
        const c = this.now;
        const key = keyOf(t.it);
        const slit = [0, 0];
        // (wherever that is just now: the others close up, and the boards may be made anew meanwhile)
        const seek = () => {
          for (const u of c.units.values()) {
            const it = u.board.b.items.find((o) => o.kind === 'box' && keyOf(o) === key);
            if (!it) continue;
            const at = u.moves?.get(it)?.now;
            slit[0] = -this.inner / 2 + it.x + it.w / 2 + (at?.x || 0);
            slit[1] = FOOT + (c.rows - u.i - 1) * PITCH + (u.dy || 0) + (at?.y || 0) + BOX.h * BOX.lid + 1.6;
            return;
          }
        };
        const { d } = th.it;
        const deep = (th.it.meta ? (th.it.face ? d.T : d.closedW) * this.scale : BOX.d) / 2;
        const front = SPINES + 5.2; // (it has been drawn forward)
        way.to = (v) => (seek(), v.set(slit[0], slit[1], lerp(front + deep * 0.42 + 0.8, front - deep * 0.3 - 1, smoothstep(0.55, 1, way.t)))).applyMatrix4(c.body.matrixWorld);
        way.sized = (k) => lerp(way.size0, 0.42, smoothstep(0, 0.6, k)) * lerp(1, 0.6, smoothstep(0.55, 1, k));
        Object.assign(way, { T: 0.5, half: true });
        t.box = key;
      } else if (t.kind === 'row') {
        const c = this.now;
        way.to = (v) => v.set(-this.inner / 4, FOOT + (c.rows - t.row - 1) * PITCH + 10, SPINES).applyMatrix4(c.body.matrixWorld);
        Object.assign(way, { size: 0.5, arc: 8, T: 0.5 });
      } else if (t.kind === 'name') {
        const [x, y] = this.app.titles.middleOf(t.at);
        const z = this.zf - 4;
        const wpp = this.app.worldPerPx(z);
        way.to = (v) => v.set((x - this.app.width / 2) * wpp, this.app.cameraBase.y - (y - this.app.height / 2) * wpp, z);
        Object.assign(way, { size: 0.03, T: 0.34 });
      } else {
        const at = th.p.clone();
        way.to = (v) => v.copy(at);
        way.size = 0.6;
      }
      th.way = way;
    }
    this.tend();
  }
  /** Back to where it was taken from. */
  putBack() {
    const H = this.hand;
    if (!H) return;
    this.app.ui.hideToast();
    this.setDown(H, { kind: 'none' });
    this.homeward();
  }
  homeward() {
    const L = this.landing;
    if (!L) return;
    const c = this.now;
    L.home = true;
    L.target = null;
    for (const th of L.things) {
      const h = th.home;
      th.way = { t: 0, T: 0.32, from: th.p.clone(), size0: th.size, size: h && h.key === c.node.key ? 1 : 0.1, arc: 0, to: h && h.key === c.node.key ? (v) => v.set(h.x, FOOT + (c.rows - h.i - 1) * PITCH + h.y, h.z).applyMatrix4(c.body.matrixWorld) : ((at) => (v) => v.copy(at))(th.p.clone().add(new THREE.Vector3(0, -30, -10))) };
    }
    this.tend();
    this.app.invalidate();
  }
  /** Its place is on a shelf that isn't in view: the bookcase goes there, and it goes along, to where it will stand. */
  sendOn(c, i) {
    const L = this.landing;
    const { items } = c.boards[i];
    const its = L && !L.home && !L.waits && (L.folder ? items.filter((it) => !it.meta && [it.top, it.node].some((n) => samePlace(n?.place, this.follow))) : items.filter((it) => L.keys.has(keyOf(it))));
    if (!its?.length) return;
    // (the folder it is now: it may lie in another)
    if (L.folder) L.folder = [its[0].top, its[0].node].find((n) => samePlace(n?.place, this.follow));
    L.target = null;
    L.passing = true;
    L.t = 0;
    const far = Math.abs(i - c.q);
    L.sent = { i, x: its[0].x + (L.folder ? L.things[0].it.w / 2 : 0) - this.inner / 2, box: its[0].kind === 'box' };
    L.things.forEach((th, k) => {
      const it = L.folder ? its[0] : items.find((o) => keyOf(o) === th.key);
      const x = it ? it.x + (L.folder ? th.it.w : it.w) / 2 - this.inner / 2 : L.sent.x + k;
      const to = (v) => v.set(x, FOOT + (c.rows - i - 1) * PITCH + th.mid[1], th.mid[2]).applyMatrix4(c.body.matrixWorld);
      th.way = { t: 0, T: 0.5 + 0.09 * Math.min(6, far), from: th.p.clone(), size0: th.size, size: 1, arc: 0, to };
    });
  }
  /** What was on its way out of the hand is where it belongs: the boards have it. */
  landed(home = false) {
    const L = this.landing;
    const c = this.now;
    if (L?.sent && !home) return this.tend();
    // (into a box, or to a shelf far from here: nothing is seen of it there, so it flies on to its end)
    if (L && !home && !L.waits && ['row', 'box', 'name'].includes(L.target?.kind)) {
      const here = new Set([...c.units.values()].flatMap((u) => u.board.b.items.map(keyOf)));
      const [there, on] = [L.things.filter((t) => here.has(t.key)), L.things.filter((t) => !here.has(t.key))];
      this.throwAway(there);
      L.things = on;
      L.keys = new Set();
      L.folder = null;
      // (a box stays open until it is in)
      L.target = L.target.box ? { kind: 'open', box: L.target.box } : null;
      if (on.length) return void ((L.passing = true), this.tend());
    }
    if (L && (home || !L.waits)) {
      this.landing = null;
      // (the books of a folder that came back come out of its card again)
      const from = L.sent ? { ...L.sent, y: BOX.h / 2 } : L.things[0]?.home;
      if (home && L.folder && (L.sent ? !L.sent.box : L.kind === 'card') && from)
        for (const u of c.units.values())
          for (const it of u.board.b.items) {
            if (!u.out?.has(it) || keyOf(it) === L.card || (L.sent && it.kind === 'mark')) continue;
            const [x, y] = u.board.middle(it);
            this.nudge(u, it, null, { x: from.x - x, y: from.y + (u.i - from.i) * PITCH - y, z: 4, size: L.sent ? 0.6 : 0.15 }, 0.1);
          }
      // (… and a book that went along turns as it stands there)
      if (home && L.sent && !L.folder)
        for (const th of L.things) {
          const u = c.units.get(L.sent.i);
          const it = u?.board.b.items.find((o) => keyOf(o) === th.key);
          const turn = it ? this.turnedOf(th) - (u.board.places.get(it.meta.id)?.turned || 0) : 0;
          if (Math.abs(turn) > 0.01) this.nudge(u, it, null, { turn, z: th.mid[2] - u.board.middle(it)[2] }, 0.1);
        }
      this.throwAway(L.things);
    }
    this.tend();
  }
  throwAway(things) {
    for (const { board } of things) {
      board.mesh.parent?.remove(board.mesh);
      board.dispose();
    }
  }
  /** At once, nothing in the hand any more (you go elsewhere). */
  empty() {
    if (this.hand) this.throwAway(this.hand.things);
    if (this.landing) this.throwAway(this.landing.things);
    if (this.hand) this.app.ui.hideToast();
    this.hand = this.landing = null;
    clearTimeout(this.holdT);
  }
  /** What is on its way out of the hand, in the bookcase's own measure (casemove.js). */
  inHand(c, shift) {
    const L = this.landing;
    if (!L || L.home) return [];
    const top = FOOT + c.rows * PITCH;
    return L.things.map((th) => {
      const v = _v.copy(th.p).applyMatrix4(c.niche.caseM.value);
      const at = { x: v.x, y: v.y - top - shift * PITCH, z: v.z, turn: this.turnedOf(th), size: th.size };
      return [L.folder ? 'hand' : `book ${th.meta.id}`, at];
    });
  }
  turnedOf(th) {
    return th.meta ? th.board.places.get(th.meta.id).turned : 0;
  }

  /** Held and let go, but not carried: a book stays drawn out of its row (or goes in again); a card and a box are written on. */
  leaveOut(H) {
    this.hand = null;
    this.app.canvas.style.cursor = '';
    const [th] = H.things;
    this.landing = { ...H, t: 0, target: null, tilt: 0 };
    this.homeward();
    if (th.meta) {
      this.landing.things.forEach((x) => (x.way.T = 0.12));
      this.pickUp(th.meta.id);
      return;
    }
    this.throwAway(this.landing.things);
    this.landing = null;
    this.tend();
    this.writeOn(th.key);
  }
  /** A slip that looks out of a new book was tapped: the book goes where it says. */
  send(it) {
    const { app } = this;
    const c = this.now;
    const u = [...c.units.values()].find((x) => x.board.b.items.includes(it));
    const p = app.tips?.get(it.meta.id)?.place;
    if (!u || !p) return;
    this.take({ id: null, type: 'mouse', x0: 0, y0: 0, lx: 0, ly: 0 }, { item: it, board: u });
    const H = this.hand;
    H.moved = true;
    // it flies to its shelf, if that is in this bookcase, else up to the names
    const row = c.boards.findIndex((b) => !b.late && b.items.some((x) => x.kind !== 'book' && x.top?.place && x.top.place.shelfId === p.shelfId && x.top.place.path.every((s, i) => s === p.path[i])));
    this.setDown(H, row >= 0 ? { kind: 'row', row } : { kind: 'name', at: c.i });
    app.putAway([it.meta]);
  }
  /** Drawn out of its row, to be carried with others; or in again. */
  pickUp(id) {
    if (!this.picked.delete(id)) this.picked.add(id);
    this.found = null;
    this.tend();
  }
  putIn() {
    if (!this.picked.size && !this.found) return false;
    const any = this.picked.size > 0;
    this.picked.clear();
    this.found = null;
    this.tend();
    return any;
  }
  /** Another one is tapped while something is carried: it comes along. */
  join(x, y) {
    const H = this.hand;
    const hit = this.pick(x, y);
    if (!hit?.item?.meta || H.kind !== 'books' || H.keys.has(keyOf(hit.item)) || H.things.some((t) => t.meta.id === hit.item.meta.id)) return;
    this.grasp(this.now, hit.board, hit.item);
    buzz(5);
    this.tend();
    this.tell();
  }
}
