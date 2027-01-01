// The bookcase while the library changes under it: the boards that stay as they are stay standing, the others are made anew out of sight, and
// when they are ready everything on them goes from where it stood to where it stands now. Nothing vanishes and comes back.
// Mixed into the bookcase (bookcase.js).

import { clamp, easeInOutCubic, lerp, smoothDamp } from './anim.js';
import { Board, findNode, homeOf, keyOf, plan, printOf, treeOf } from './casebooks.js';
import { HEAD, FOOT, PITCH, RAIL } from './casework.js';

const SOON = 420; // ms: so long the old boards are kept for the new ones
const AWAY = { x: 0, y: 0, z: 0, turn: 0, size: 1, open: 0 };
const PARTS = Object.keys(AWAY);
const calm = matchMedia('(prefers-reduced-motion: reduce)');

/** Is all that lies in this folder among those? */
const holds = (n, ids) => n.books.every((m) => ids.has(m.id)) && n.kids.every((k) => holds(k, ids));

export class CaseMove {
  // ------------------------------------------------------------------ things that don't stand in their place, or are on their way to it
  /** This thing on this board goes there (against its place; null: into it), like something on a spring; from: it is there now. */
  nudge(u, it, to, from = null, time = 0.13) {
    u.moves ||= new Map();
    let m = u.moves.get(it);
    if (!m) {
      if (!to && !from) return;
      u.moves.set(it, (m = { now: { ...AWAY }, v: Object.fromEntries(PARTS.map((k) => [k, { v: 0 }])) }));
    }
    if (from) m.now = { ...AWAY, ...from };
    m.to = { ...AWAY, ...(to || {}) };
    m.time = time;
    m.way = null;
    if (from) u.board.pose(it, m.now);
    this.app.invalidate();
  }
  /** It comes from there to its place, in one movement: what goes to another board passes before the case. */
  fly(u, it, from) {
    u.moves ||= new Map();
    const far = Math.hypot(from.x || 0, from.y || 0);
    const v = Object.fromEntries(PARTS.map((k) => [k, { v: 0 }]));
    u.moves.set(it, { now: { ...AWAY, ...from }, to: { ...AWAY }, v, way: { from: { ...AWAY, ...from }, t: 0, T: 0.34 + 0.3 * clamp(far / 60, 0, 1), arc: Math.abs(from.y || 0) > 6 ? 13 : clamp(far / 8, 0, 3) } });
    u.board.pose(it, { ...AWAY, ...from }); // (at once: not even one picture shows it where it isn't yet)
    this.app.invalidate();
  }
  /** Every thing a step further. True while something moves. */
  stirUp(c, dt) {
    let moving = false;
    for (const u of c.units.values()) {
      if (u.ride) {
        // (all that stands on it comes from another board, before the case)
        const r = u.ride;
        r.t = calm.matches ? 1 : Math.min(1, r.t + dt / r.T);
        u.dy = r.from * (1 - easeInOutCubic(r.t));
        u.dz = r.z * Math.sin(Math.PI * r.t);
        // (the light changes with the way, not at the edge of a board)
        u.niche.caseOwn.value = Math.max(0, u.i - u.dy / PITCH);
        if (r.t === 1) (u.ride = null), (u.niche.caseOwn.value = -1);
        this.outline(c, u.i);
        moving = true;
      }
      if (!u.moves) continue;
      let went = false;
      for (const [it, m] of u.moves) {
        const { now, to, v, way } = m;
        if (way) {
          way.t += dt / way.T;
          const k = way.t >= 1 || calm.matches ? 1 : easeInOutCubic(way.t);
          for (const p of PARTS) now[p] = lerp(way.from[p], to[p], k);
          now.z += way.arc * Math.sin(Math.PI * Math.min(1, way.t));
          if (k === 1) m.way = null;
        } else for (const p of PARTS) now[p] = calm.matches ? to[p] : smoothDamp(now[p], to[p], v[p], m.time || 0.13, dt);
        const there = !m.way && PARTS.every((p) => Math.abs(now[p] - to[p]) < (p === 'turn' || p === 'size' || p === 'open' ? 0.002 : 0.01) && Math.abs(v[p].v) < 0.05);
        if (there) {
          m.now = { ...to };
          if (PARTS.every((p) => to[p] === AWAY[p])) {
            u.board.pose(it, null);
            u.moves.delete(it);
            went = moving = true;
            continue;
          }
          if (m.still) continue;
        }
        m.still = there;
        u.board.pose(it, m.now);
        went = moving = true;
      }
      if (!u.moves.size) u.moves = null;
      if (went) this.outline(c, u.i); // (and the light with them)
    }
    return moving;
  }
  /** All that stands on this board comes from one so far (cm) over or under it. */
  ride(u, from) {
    u.dy = from;
    u.dz = 0;
    u.ride = Math.abs(from) < 0.01 ? null : { from, t: 0, T: 0.42 + 0.05 * Math.min(4, Math.abs(from) / PITCH), z: 12 };
  }
  /** All of it in its place at once. */
  settled(c) {
    for (const u of c.units.values()) {
      u.ride = null;
      u.niche.caseOwn.value = -1;
      u.dy = u.dz = 0;
      if (!u.moves) continue;
      for (const it of u.moves.keys()) u.board.pose(it, null);
      u.moves = null;
      this.outline(c, u.i);
    }
  }

  // ------------------------------------------------------------------ the library has changed while you stand before it
  /** What is to be seen now, and what of it has to be made for that. */
  renew() {
    const { app } = this;
    const root = treeOf(app.shelf);
    const node = this.goneTo(root);
    this.dropNew();
    const kids = node.up ? node.up.kids : [node];
    const work = [];
    for (const c of this.cases) {
      const n = kids.find((k) => k.key === c.node.key) || (c === this.now ? node : null);
      if (!n || !c.group || work.some((w) => w.node === n)) continue;
      work.push({ c, node: n, ...this.compare(c, n) });
    }
    this.newer = { root, node, kids, work, t0: performance.now() };
    app.invalidate();
  }
  /** The folder you are at, in the library as it is now: it may have another name, or be gone. */
  goneTo(root) {
    const was = this.now?.node;
    if (!was) return root.kids.length === 1 && root.kids[0].kids.length ? root.kids[0] : root;
    if (!was.up) return root;
    const same = findNode(root, was.key);
    if (same) return same;
    // (by its books: where most of them are, as deep as it was)
    const deep = (n) => (n.up ? 1 + deep(n.up) : 0);
    const votes = new Map();
    const each = (n) => (n.books.forEach((m) => { let h = homeOf(root, m.id); while (h && deep(h) > deep(was)) h = h.up; if (h?.up) votes.set(h, (votes.get(h) || 0) + 1); }), n.kids.forEach(each));
    each(was);
    const best = [...votes].sort((a, b) => b[1] - a[1])[0];
    if (best && best[1] > 0.6 * was.count && deep(best[0]) === deep(was)) return best[0];
    // (empty, it has another name: the one that wasn't there before)
    const up = was.up.up ? findNode(root, was.up.key) : root;
    const other = up && up.kids.filter((k) => !was.up.kids.some((w) => w.key === k.key));
    if (other?.length === 1 && up.kids.length === was.up.kids.length) return other[0];
    let n = was.up;
    while (n.up && !findNode(root, n.key)) n = n.up;
    const at = (n.up && findNode(root, n.key)) || root;
    return at === root && root.kids.length === 1 && root.kids[0].kids.length ? root.kids[0] : at;
  }
  /** Its boards as they are to be: those that are there already, and those that aren't. */
  compare(c, node) {
    const faces = new Set(c.boards.flatMap((b) => b.items.filter((it) => it.face && !it.late).map((it) => it.meta.id)));
    const boards = plan(this.app, node, { wide: this.inner, few: this.few, faces, late: this.lateOf(node) });
    const old = new Map();
    for (const u of c.units.values()) if (u.i < c.full) (old.get(u.print) || old.set(u.print, []).get(u.print)).push(u);
    const units = boards.map((b) => {
      b.print = printOf(this.app, b);
      return (old.get(b.print) || []).shift() || null;
    });
    // the shelf you look at stays where you look: it may be another one, counted from the top
    const at = Math.round(c.qTarget);
    const mine = c.units.get(at);
    // (what has just been given its name, or been made, stays in front of you)
    const is = c === this.now ? this.follow : null;
    const its = is ? boards.findIndex((b) => !b.late && b.items.some((it) => (is.id ? it.meta?.id === is.id : it.kind !== 'book') && (is.id || [it.top, it.node].some((n) => n?.place?.shelfId === is.shelfId && n.place.path.join('\n') === is.path.join('\n'))))) : -1;
    let to = is?.hand ? -1 : its;
    if (to < 0 && mine) to = units.indexOf(mine);
    if (to < 0) {
      const run = (b) => b?.items.find((it) => it.kind === 'mark')?.top?.key ?? null;
      const mark = run(c.boards[at]);
      const first = c.boards.findIndex((b) => run(b) === mark);
      to = at < c.full ? boards.findIndex((b) => run(b) === mark) : -1;
      if (to >= 0) to = Math.min(to + at - first, boards.length - 1);
      if (to < 0) to = at >= c.full ? boards.length : at;
    }
    // (what was let go here has its place on another shelf: there)
    const goes = is?.hand && its >= 0 && its !== to && (is.i == null || its !== is.i + to - at) ? its : null;
    return { boards, units, shift: to - at, goes, fresh: new Map() };
  }
  dropNew() {
    if (!this.newer) return;
    for (const w of this.newer.work) for (const b of w.fresh.values()) b.dispose();
    this.newer = null;
  }

  /** A little of that; when it is ready (or has taken too long), all of it takes the place of the old. */
  renewStep(ms) {
    const N = this.newer;
    if (!N || this.leaving || this.t < 1) return;
    const until = performance.now() + ms;
    const late = performance.now() - N.t0 > SOON && !this.app.stepping;
    let ready = true;
    for (const w of [...N.work].sort((a) => (a.c === this.now ? -1 : 1))) {
      const q = Math.round(w.c.qTarget) + w.shift;
      const near = w.boards.map((_, i) => i).filter((i) => !w.units[i] && Math.abs(i - q) <= this.reach).sort((a, b) => Math.abs(a - q) - Math.abs(b - q));
      for (const i of near) {
        if (!w.fresh.has(i)) w.fresh.set(i, this.boardOf(w.c, w.boards[i], i, w.boards.length + 1));
        const b = w.fresh.get(i);
        if (!b.done && !b.work(Math.max(0, until - performance.now())) && !(late && Math.abs(i - q) > 1)) ready = false;
        if (performance.now() > until && !this.app.stepping && !late) ready = ready && b.done;
      }
    }
    if (!ready) return void this.app.invalidate();
    this.newer = null;
    this.change(N);
  }
  /** Now: the old out, the new in, and every thing on its way from where it was. */
  change({ root, node, kids, work }) {
    const before = this.cases;
    const [p, here] = [this.p - this.pTarget, this.now];
    this.root = root;
    this.node = node;
    this.cases = kids.map((n, i) => {
      const w = work.find((x) => x.node === n);
      const c = w ? w.c : this.caseOf(n, i);
      Object.assign(c, { node: n, i });
      return c;
    });
    for (const c of before) if (!this.cases.includes(c)) this.lower(c);
    this.pTarget = Math.max(0, this.cases.findIndex((c) => c === here || c.node === node));
    this.p = this.pTarget + p;
    this.titles = kids.map((n) => ({ id: `~${n.key}`, title: this.nameOf(n) }));
    for (const w of work) this.alter(w, w.c === this.now);
    const far = work.find((w) => w.c === this.now && w.goes != null);
    if (far) {
      far.c.qTarget = clamp(far.goes, 0, far.c.most);
      if (!far.c.units.has(far.goes)) this.sendOn(far.c, far.goes);
    }
    this.landed();
    if (this.hand?.moved) (this.hand.target = null), this.aim(); // (what was under it may be gone)
    this.dropShown();
    this.follow = null;
    this.built++;
    this.grown = true;
    this.near = null;
    this.name();
    this.said();
    this.placeCases();
    this.app.invalidate();
  }
  /** One of them. show: it is the one in front, and what changes is seen to move. */
  alter({ c, boards, units, shift, fresh }, show) {
    const rowsWas = c.rows;
    // where everything stood (from the top of the case, in cm)
    const stood = new Map();
    if (show && !calm.matches) {
      for (const u of c.units.values())
        for (const it of u.board.b.items) {
          const at = u.moves?.get(it)?.now;
          const [x, y, z] = u.board.middle(it);
          stood.set(keyOf(it), { x: x + (at?.x || 0), y: y + (at?.y || 0) + (u.dy || 0) - (u.i + 1 + shift) * PITCH, z: z + (at?.z || 0) + (u.dz || 0), turn: (u.board.places.get(it.meta?.id)?.turned || 0) + (at?.turn || 0), size: at?.size ?? 1, open: at?.open || 0 });
        }
      for (const [key, at] of this.inHand(c, shift)) stood.set(key, at);
    }
    const old = [...c.units.values()];
    c.units = new Map();
    this.boarded(c, boards);
    c.q += shift;
    c.qTarget = clamp(c.qTarget + shift, 0, c.most);
    if (c.way) c.way = null;
    if (c.rows !== rowsWas) this.framed(c);
    c.boards.forEach((b, i) => this.outline(c, i));
    units.forEach((u, i) => {
      if (!u) return;
      // (the same board: what stands on it belongs to the folders as they are now)
      u.board.b.items.forEach((it, k) => ['node', 'top', 'in', 'run', 'meta'].forEach((n) => (it[n] = boards[i].items[k][n])));
      c.boards[i] = u.board.b;
      const dy = show && !calm.matches ? (i - shift - u.i) * PITCH : 0;
      this.unitAt(c, u, i);
      this.ride(u, (u.dy || 0) + dy);
      u.board.without(null);
      if (u.moves) for (const it of u.moves.keys()) this.nudge(u, it, null);
      c.units.set(i, u);
    });
    // (the empty boards under them are all alike)
    const bare = old.filter((u) => !u.board.b.items.length && ![...c.units.values()].includes(u));
    for (let i = c.full; i < c.rows && bare.length; i++) {
      const u = bare.shift();
      c.boards[i] = u.board.b;
      this.unitAt(c, u, i);
      c.units.set(i, u);
    }
    for (const u of old) if (![...c.units.values()].includes(u)) this.drop(u);
    const top = (b) => b.items.find((it) => it.kind === 'mark')?.top?.key ?? '';
    for (const [i, board] of fresh) {
      const u = this.unit(c, i, board);
      if (!show || calm.matches) continue;
      // (it takes the place of one that stood higher or lower: what is on it comes from there together)
      const from1 = old.find((o) => !o.gone && ![...c.units.values()].includes(o) && top(o.board.b) === top(board.b));
      if (from1) {
        from1.gone = true;
        this.ride(u, (from1.dy || 0) + (i - shift - from1.i) * PITCH);
      }
      // (what wasn't to be seen before: a few things come up out of the dark; a whole board of them simply stands there, and so does all on a shelf you don't look at)
      const few = i === Math.round(c.qTarget) && board.b.items.filter((it) => !stood.has(keyOf(it))).length < 4;
      for (const it of board.b.items) {
        const was = stood.get(keyOf(it));
        const [x, y, z] = board.middle(it);
        const turned = board.places.get(it.meta?.id)?.turned || 0;
        const from = was ? { x: was.x - x, y: was.y + (i + 1) * PITCH - y - u.dy, z: was.z - z, turn: was.turn - turned, size: was.size, open: was.open } : this.source(c, i, it, stood, few);
        if (from && (Math.hypot(from.x, from.y, from.z) > 0.03 || Math.abs(from.turn || 0) > 0.01 || from.size !== 1 || from.open)) this.fly(u, it, from);
      }
      this.outline(c, i);
    }
  }
  /** Where something comes from that wasn't to be seen: out of the card or the box it was in, or (few) up from below. null: it stands there. */
  source(c, i, it, stood, few) {
    const u = c.units.get(i);
    // (out of the box somebody has just put down)
    const hand = stood.get('hand');
    const L = this.landing;
    const from = (hand && (it.meta ? L.ids.has(it.meta.id) : it.node && L.ids.size && holds(it.node, L.ids)) && hand) || (it.kind === 'book' && it.in && (stood.get(`mark ${it.in.key}`) || stood.get(`box ${it.in.key}`)));
    if (from) {
      const [x, y, z] = u.board.middle(it);
      return { x: from.x - x, y: from.y + (i + 1) * PITCH - y - u.dy, z: Math.max(2, from.z - z), size: it.kind === 'box' && from === hand ? 0.9 : 0.62 };
    }
    if (!few || it.kind === 'mark') return null;
    return { x: 0, y: -34, z: 16, size: 1 };
  }

  // ------------------------------------------------------------------ the parts of a case (also when it is raised)
  caseOf(node, i) {
    return { node, i, group: null, units: new Map(), mats: [], q: 0, qTarget: 0, v: 0, way: null, f: 0, wake: 1 };
  }
  /** These are its boards now; under the last there is an empty one, where things can be put. */
  boarded(c, boards) {
    c.boards = boards;
    c.full = boards.length;
    c.most = Math.max(0, this.roomIn(c.node) ? c.full : c.full - 1);
    c.rows = Math.max(this.least, c.most + 1);
    c.H = FOOT + c.rows * PITCH + HEAD;
    while (c.boards.length < c.rows) c.boards.push({ items: [], wide: this.inner });
  }
  /** That unit is the i-th from the top now. */
  unitAt(c, u, i) {
    u.i = i;
    u.niche.caseFrom.value = i;
    u.niche.tRow.value = c.niche.tRow.value;
    u.niche.caseRow.value.set(PITCH, PITCH, c.niche.caseRow.value.z, c.boards.length);
    for (const m of [u.lamp, u.bulb]) m.position.set(0, i ? 0 : RAIL.up, i ? 0 : RAIL.out);
  }
  /** One of its boards, not yet standing in it. */
  boardOf(c, b, i, rows = c.boards.length, niche = this.nicheOf(c, i, rows)) {
    const board = new Board(this.app, b, { wide: this.inner, dots: this.dots, niche, maxPicture: Math.min(4096, this.app.renderer.capabilities.maxTextureSize) });
    board.niche = niche;
    return board;
  }
}
