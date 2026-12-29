// The shelf opens as spines: no book is face-out until one is chosen, and a shelf you leave turns its books
// back to spines. The books' art needs a canvas, so the models are left out here; the yaws, the row and the
// reveal are what these read.
import assert from 'node:assert/strict';
import test from 'node:test';
import './helpers/three.mjs';

const { Shelf } = await import('../web/js/shelf.js');

const SPINE = Math.PI / 2;

function room() {
  const scene = {
    add(o) {
      this.children.push(o);
    },
    remove(o) {
      const i = this.children.indexOf(o);
      if (i >= 0) this.children.splice(i, 1);
    },
    children: [],
  };
  return {
    scene,
    width: 1280,
    height: 800,
    camera: { fov: 50 },
    cameraBase: { x: 0, y: 0, z: 40 },
    worldPerPx: () => 0.05,
    reader: { isOpen: false },
    maxAniso: 4,
    invalidate() {},
    paperFor: () => ({ calRel: 0, edge: null, edgeColor: 0xffffff, wear: 0, settings: { age: 0 }, type: 'wove' }),
    shared: {},
  };
}

const book = (id) => ({ id, title: id, author: 'A', pages: 200, aspect: 0.66, look: { cloth: '#333333', ink: '#f4efe4', accent: '#d9ab5f' } });

const layout = () => ({
  mode: 'case',
  rows: [
    { key: 's1', label: 'One', shelfId: 's1', metas: ['a1', 'a2', 'a3', 'a4'].map(book), sections: null },
    { key: 's2', label: 'Two', shelfId: 's2', metas: ['b1', 'b2', 'b3'].map(book), sections: null },
  ],
});

function shelfOn(l = layout(), selectId = null) {
  const s = new Shelf(room());
  s.buildModel = () => {}; // (spine and cover art are stamped on a canvas: the yaws don't need them)
  s.ensureCover = () => {};
  s.setLayout(l, selectId);
  return s;
}

const spines = (row) => row.entries.every((e) => Math.abs(e.yaw - SPINE) < 1e-9);
const faceOut = (row, i) => Math.abs(row.entries[i].yaw) < 1e-9;

test('a shelf opens on its first row, centered symmetrically, every book a spine and none selected', () => {
  const s = shelfOn();
  assert.equal(s.r, 0, 'the first shelf');
  assert.equal(s.row.pTarget, 1.5, 'centered across the 4 books instead of leaving the left half empty');
  assert.equal(s.revealed, false);
  assert.equal(s.selected, -1, 'no phantom book is selected while all books are spines');
  for (const row of s.rows) assert.ok(spines(row), `row ${row.key} stands as spines`);
  assert.ok(s.rows[1].entries.every((e) => e.yaw === SPINE), 'and the shelf below, too');
});

test('scrolling or dragging across spines keeps them spine-out without flipping a book face-out', async () => {
  const s = shelfOn();
  s.dragStart();
  s.dragMove(-40);
  s.dragEnd(0);
  s.update(0, true);
  assert.equal(s.revealed, false, 'dragEnd keeps books as spines');
  assert.equal(s.selected, -1);
  assert.ok(spines(s.rows[0]));

  s.wheel(120);
  await new Promise((res) => setTimeout(res, 200));
  s.update(0, true);
  assert.equal(s.revealed, false, 'wheel settle keeps books as spines');
  assert.equal(s.selected, -1);
  assert.ok(spines(s.rows[0]));
});

test('choosing a book turns it face-out, and only it', () => {
  const s = shelfOn();
  s.select(2, { instant: true });
  s.update(0, true);
  assert.equal(s.revealed, true);
  assert.equal(s.selected, 2);
  assert.ok(faceOut(s.row, 2), 'the chosen book is face-out');
  assert.ok(s.rows[0].entries.filter((e, i) => i !== 2).every((e) => e.yaw === SPINE), 'the others stay spines');
});

test('the shelf you leave goes back to spines, and coming back finds it at the place it was left', () => {
  const s = shelfOn();
  s.select(3, { instant: true });
  s.update(0, true);
  assert.ok(faceOut(s.row, 3));
  s.goToRow(1);
  s.update(0, true);
  assert.equal(s.revealed, false, 'leaving the shelf puts the books back to spines');
  assert.ok(spines(s.rows[0]), 'the shelf left stands as spines');
  assert.ok(spines(s.rows[1]), 'and the one come to opens as spines');
  s.goToRow(0);
  s.update(0, true);
  assert.ok(spines(s.rows[0]), 'coming back finds it as spines, at the place it was left');
  assert.equal(s.row.pTarget, 3);
});

test('a book asked for by name still brings its own shelf forward, face-out, once the shelf shows faces', () => {
  const s = shelfOn();
  s.revealed = true; // (what loadLibrary does for a book asked for by name: it is chosen)
  s.setLayout(layout(), 'b2');
  s.update(0, true);
  assert.equal(s.r, 1, 'the shelf that holds it');
  assert.equal(s.row.pTarget, 1);
  assert.ok(faceOut(s.row, 1));
  assert.ok(spines(s.rows[0]), 'the shelf above stays spines');
});

test('the near books build a few a frame, and pendingBuilds counts what is left', () => {
  const s = new Shelf(room());
  s.buildModel = (e) => (e.model = {}); // (the art is stamped on a canvas: the counting does not need it)
  s.ensureCover = () => {};
  s.setLayout(layout());
  const built = () => [...s.all.values()].filter((e) => e.model).length;
  assert.equal(built(), 2, 'the first frame builds its few');
  assert.equal(s.pendingBuilds, 5, 'and the rest are counted as waiting');
  for (let i = 0; i < 10 && s.pendingBuilds; i++) {
    const before = built();
    s.update(0, true);
    assert.ok(built() - before <= 2, 'never more than a few in one frame');
  }
  assert.equal(s.pendingBuilds, 0, 'until the shelf stands complete');
  assert.equal(built(), 7);
});

test('standing the books again does not reveal a book that was not chosen', () => {
  const s = shelfOn();
  s.setLayout(layout(), 'a3'); // (a relayout keeps the book at the middle: it is not a choice)
  s.update(0, true);
  assert.equal(s.revealed, false);
  assert.ok(spines(s.rows[0]), 'still spines');
  assert.equal(s.row.pTarget, 2, 'at the place it was left');
});
