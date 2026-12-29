// The shelf opens with its active book face-out on the current shelf while neighbours and other shelves stand
// as spines. Leaving a shelf turns its face-out book back to a spine, and near books build a few a frame.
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
  s.buildModel = () => {};
  s.ensureCover = () => {};
  s.setLayout(l, selectId);
  return s;
}

const spines = (row) => row.entries.every((e) => Math.abs(e.yaw - SPINE) < 1e-9);
const faceOut = (row, i) => Math.abs(row.entries[i].yaw) < 1e-9;

test('a shelf opens with its selected book face-out and other books and rows as spines', () => {
  const s = shelfOn();
  assert.equal(s.r, 0, 'the first shelf');
  assert.equal(s.selected, 0);
  assert.ok(faceOut(s.rows[0], 0), 'the first book stands face-out');
  assert.ok(s.rows[0].entries.slice(1).every((e) => e.yaw === SPINE), 'its neighbours stand as spines');
  assert.ok(spines(s.rows[1]), 'other shelves stand as spines');
});

test('choosing a book turns it face-out, and only it', () => {
  const s = shelfOn();
  s.select(2, { instant: true });
  s.update(0, true);
  assert.equal(s.selected, 2);
  assert.ok(faceOut(s.row, 2), 'the chosen book is face-out');
  assert.ok(s.rows[0].entries.filter((e, i) => i !== 2).every((e) => e.yaw === SPINE), 'the others stay spines');
});

test('leaving a shelf turns its book back to a spine, and the new shelf brings its own book face-out', () => {
  const s = shelfOn();
  s.select(3, { instant: true });
  s.update(0, true);
  assert.ok(faceOut(s.rows[0], 3));
  s.goToRow(1);
  s.update(0, true);
  assert.ok(spines(s.rows[0]), 'the shelf left turns back to spines');
  assert.ok(faceOut(s.rows[1], 0), 'the shelf arrived at shows its selected book face-out');
  s.goToRow(0);
  s.update(0, true);
  assert.equal(s.row.pTarget, 3, 'coming back finds the place it was left');
  assert.ok(faceOut(s.rows[0], 3));
});

test('a book asked for by name opens its own shelf with that book face-out', () => {
  const s = shelfOn(layout(), 'b2');
  s.update(0, true);
  assert.equal(s.r, 1, 'the shelf that holds it');
  assert.equal(s.row.pTarget, 1);
  assert.ok(faceOut(s.row, 1));
  assert.ok(spines(s.rows[0]), 'the shelf above stays spines');
});

test('the near books build a few a frame, and pendingBuilds counts what is left', () => {
  const s = new Shelf(room());
  s.buildModel = (e) => (e.model = {});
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
