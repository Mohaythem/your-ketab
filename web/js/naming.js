// Names are written where they stand: on the card of a folder, on the label of a box, or as the large name over the bookcase. The paper is the
// one in the bookcase; the letters, while they are being written, are an ordinary field right before it, set just as the card is, so that the
// keyboard, the caret and the clipboard are the ones you know. Mixed into the bookcase (bookcase.js).

import * as THREE from 'three';
import { Board, BOX, keyOf, labelSet, stripAt } from './casebooks.js';
import { FRONT, SPINES } from './casework.js';
import { STRIP, setStrip } from './marks.js';

const CAPS = '"Folio Caps", "Folio Serif", Georgia, serif';
const LARGE = '"Folio Display", "Folio Serif", Georgia, serif';
const _v = new THREE.Vector3();
const ruler = document.createElement('canvas').getContext('2d');
/** Where the letters' line is in a field so high, set in that size: px from its upper edge. */
function lineIn(high, fs, face) {
  ruler.font = `400 100px ${face}`;
  const m = ruler.measureText('x');
  return high / 2 + ((m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 200) * fs;
}

export class Naming {
  /** A folder's card or box: which thing on the boards it is. */
  writeOn(key) {
    const c = this.now;
    for (const u of c.units.values()) {
      const it = u.board.b.items.find((x) => keyOf(x) === key);
      if (!it) continue;
      if (it.more) return;
      // (a card that tells a folder and the one in it: the inner one's name is written)
      const node = it.node;
      if (u.i !== c.qTarget) this.roll(u.i - c.qTarget);
      if (!node.place?.shelfId) return this.writeLoose(u, it);
      return this.write({ u, it: { ...it }, key, value: node.name, label: node.place.path.length ? 'Name of the folder' : 'Name of the shelf', done: (v) => this.rename(node, v) });
    }
  }
  rename(node, name) {
    const { app } = this;
    const { shelfId, path } = node.place;
    if (path.length) return app.renameFolder(shelfId, path, name);
    return app.renameShelf(shelfId, name);
  }
  /** A card with nothing on it yet, on board i: a new shelf, or a folder in the one at hand. with: books that go into it. */
  writeNew(i, { shelf, at, x = 2.2, with: metas = [], level = 0 }) {
    const { app } = this;
    const u = this.unit(this.now, i);
    if (!u) return;
    if (i !== this.now.qTarget) this.roll(i - this.now.qTarget);
    if (this.landing) this.landing.waits = true;
    this.write({
      u,
      key: null,
      it: { kind: 'mark', level, name: '', node: null, x, w: 0.12 },
      value: '',
      label: shelf ? 'Name of a new shelf' : 'Name of a new folder',
      done: (v) => {
        if (this.landing) Object.assign(this.landing, { waits: false, t: 0 });
        if (!v) return void this.homeward();
        const count = app.doings.count;
        if (metas.length) app.placeInNew(metas, shelf ? null : at.place, v);
        else if (shelf) app.createShelf(v, u.i < this.now.full ? this.shelfAfter(u) : null);
        else app.makeFolder(at.place, v);
        if (this.landing && app.doings.count === count) this.homeward();
      },
    });
  }
  /** The books that stand on no shelf get one. */
  writeLoose(u, it) {
    const { app } = this;
    this.write({ u, it: { ...it }, key: keyOf(it), value: '', label: 'Name of a new shelf', done: (v) => v && app.placeInNew(it.node.books, null, v) });
  }
  shelfAfter(u) {
    const ids = this.app.shelves.map((s) => s.id);
    const last = u.board.b.items.filter((it) => it.kind === 'mark' && !it.level && it.top?.place?.shelfId).at(-1);
    return last ? ids[ids.indexOf(last.top.place.shelfId) + 1] ?? null : null;
  }
  /** The large name itself. */
  writeName() {
    const { node } = this.now;
    if (!node.place?.shelfId || !this.mayPlace) return false;
    this.write({ large: `~${node.key}`, value: node.name, label: node.place.path.length ? 'Name of the folder' : 'Name of the shelf', done: (v) => this.rename(node, v) });
    return true;
  }

  // ------------------------------------------------------------------ the field
  /** W: { u, it (a card or a box on that board) } or { large (whose name) }; value; done(what is written there, or null). */
  write(W) {
    this.endWriting(false);
    const box = W.it?.kind === 'box';
    const f = document.createElement(box ? 'textarea' : 'input');
    f.className = `on-card${W.large ? ' large' : ''}`;
    f.value = W.value;
    f.setAttribute('aria-label', W.label);
    Object.assign(f, { autocomplete: 'off', spellcheck: false, enterKeyHint: 'done' });
    f.setAttribute('autocapitalize', 'words');
    Object.assign(W, { f, box });
    this.written = W;
    document.body.append(f);
    f.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        this.endWriting(true);
      } else if (e.key === 'Escape') this.endWriting(false);
    });
    f.addEventListener('input', () => this.layWriting());
    f.addEventListener('blur', () => this.written === W && this.endWriting(true));
    if (W.large) this.app.titles.mute = W.large;
    this.layWriting();
    this.tend();
    f.focus({ preventScroll: true });
    f.select();
    this.app.invalidate();
  }
  /** The card as wide as its name needs; the field right before it. */
  layWriting() {
    const W = this.written;
    if (!W) return;
    if (W.u) {
      const was = W.board;
      const it = { ...W.it, name: W.f.value || ' ', blank: true };
      W.board = this.boardOf(this.now, { items: [it], wide: this.inner, two: W.u.board.b.two }, W.u.i, 0, W.u.niche);
      W.board.work(50);
      W.u.group.add(W.board.mesh);
      if (was) {
        W.u.group.remove(was.mesh);
        was.dispose();
      }
    }
    this.placeWriting();
    this.app.invalidate();
  }
  /** (the bookcase may still be on its way there) */
  placeWriting() {
    const W = this.written;
    if (!W) return;
    const { app } = this;
    const { style } = W.f;
    if (W.large) {
      const { titles, width } = app;
      const text = W.f.value || ' ';
      ruler.font = `400 100px ${LARGE}`;
      const wide = (ruler.measureText(text).width * titles.em) / 100;
      const fs = titles.em * Math.min(1, (width * 0.92) / wide);
      const high = fs * 1.5;
      Object.assign(style, { left: '4vw', width: '92vw', height: `${high}px`, fontSize: `${fs}px`, top: `${titles.line - lineIn(high, fs, LARGE)}px`, color: `#${app.palette.fg.getHexString()}` });
      return;
    }
    const { u, it, box } = W;
    const px = (x, y, z) => {
      _v.set(x, y, z).applyMatrix4(u.group.matrixWorld).project(app.camera);
      return [((_v.x + 1) / 2) * app.width, ((1 - _v.y) / 2) * app.height];
    };
    const x0 = -this.inner / 2 + it.x;
    if (box) {
      const [ix, iy, less, high] = BOX.label;
      const z = SPINES + 0.35;
      const [l, t] = px(x0 + ix, iy + high, z);
      const [r, b] = px(x0 + it.w - less + ix, iy, z);
      const cm = (b - t) / high;
      const set = labelSet(W.f.value || ' ', it.w - less, high);
      const line = set.fs * 1.06 * cm;
      const in1 = 0.42 * cm; // (it goes on in the next line where the label does)
      Object.assign(style, { left: `${l + in1}px`, width: `${r - l - 2 * in1}px`, height: `${line * set.lines.length + 2}px`, fontSize: `${set.fs * cm}px`, lineHeight: `${line}px`, top: `${t + set.y * cm - lineIn(line, set.fs * cm, CAPS)}px` });
      return;
    }
    const y = stripAt(u.board.b, it);
    const [l, t] = px(x0, y + STRIP, FRONT - 0.2);
    const [, b] = px(x0, y, FRONT - 0.2);
    const cm = (b - t) / STRIP;
    const fs = (setStrip(W.f.value || ' ', '', STRIP)?.fs || STRIP * 0.66) * cm;
    const wide = W.board?.b.items[0].set?.wide || 7;
    const high = STRIP * cm;
    Object.assign(style, { left: `${l + (0.42 * STRIP + 0.1) * cm}px`, width: `${(wide - 0.5) * cm}px`, height: `${high}px`, fontSize: `${fs}px`, lineHeight: `${high}px`, top: `${t + high * 0.5 + fs * 0.27 - lineIn(high, fs, CAPS)}px` });
  }
  /** The boards have it now. */
  dropShown() {
    const S = this.shown;
    if (!S) return;
    this.shown = null;
    S.u.group.remove(S.board.mesh);
    S.board.dispose();
  }
  /** Done (or, keep false: left as it was). */
  endWriting(keep) {
    const W = this.written;
    if (!W) return false;
    this.written = null;
    this.wroteAt = performance.now();
    const v = W.f.value.replace(/\s+/g, ' ').trim();
    W.f.remove();
    if (this.app.titles.mute) this.app.titles.mute = null;
    const count = this.app.doings.count;
    W.done(keep && v !== W.value ? v : W.value === '' ? null : W.value);
    if (W.board) {
      W.u.group.remove(W.board.mesh);
      W.board.dispose();
      // (the board with the new name is being made: until it is there, a card with that name stays)
      if (this.app.doings.count !== count && v) {
        const board = this.boardOf(this.now, { items: [{ ...W.it, name: v }], wide: this.inner, two: W.u.board.b.two }, W.u.i, 0, W.u.niche);
        board.work(50);
        W.u.group.add(board.mesh);
        this.shown = { u: W.u, key: W.key, board };
      }
    }
    this.tend();
    this.app.invalidate();
    return true;
  }
}
