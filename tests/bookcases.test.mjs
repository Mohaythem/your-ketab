import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  BOOKCASE_FRAMES,
  BOOKCASES_KEY,
  DEFAULT_BOOKCASE_ID,
  DEFAULT_BOOKCASE_NAME,
  assignShelfToBookcase,
  createBookcase,
  deleteBookcase,
  exportBookcasesPayload,
  layout,
  loadBookcases,
  loadShelves,
  migrateBookcasesAndShelves,
  moveBookcase,
  moveShelfInBookcase,
  renameBookcase,
  restoreBookcasesAndShelves,
  saveBookcases,
  saveShelves,
  setBookcaseFrame,
  unassignBooksFromShelf,
} from '../web/js/arrange.js';
import { unzip, zip } from '../web/js/zip.js';

function makeMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
    clear() {
      map.clear();
    },
  };
}

function makeBook(id, title, extra = {}) {
  return {
    id,
    title,
    author: extra.author || 'Author',
    addedAt: extra.addedAt || 1000,
    pages: extra.pages || 200,
    ...extra,
  };
}

test('bookcase constants and injectable storage persistence', () => {
  assert.deepEqual(BOOKCASE_FRAMES, ['oak', 'painted', 'glass', 'none']);
  assert.equal(DEFAULT_BOOKCASE_ID, 'bc-default');
  assert.equal(DEFAULT_BOOKCASE_NAME, 'Main bookcase');
  assert.equal(BOOKCASES_KEY, 'sparrr.bookcases');

  const storage = makeMemoryStorage();
  assert.deepEqual(loadBookcases(storage), []);

  const list = [
    { id: 'bc-1', name: 'Study', frame: 'oak' },
    { id: 'bc-2', name: 'Living Room', frame: 'glass' },
  ];
  saveBookcases(list, storage);
  assert.deepEqual(loadBookcases(storage), list);

  const shelves = [{ id: 's-1', name: 'History', bookcaseId: 'bc-1' }];
  saveShelves(shelves, storage);
  assert.deepEqual(loadShelves(storage), shelves);
});

test('migrateBookcasesAndShelves is idempotent across 1..10 runs and deduplicates cleanly', () => {
  // 1) Legacy empty bookcases with shelves lacking bookcaseId
  const legacyShelves = [
    { id: 's-1', name: 'Fiction' },
    { id: 's-2', name: 'Philosophy' },
    { id: 's-1', name: 'Fiction duplicate' },
  ];

  const first = migrateBookcasesAndShelves([], legacyShelves, 'oak');
  assert.equal(first.changed, true);
  assert.deepEqual(first.bookcases, [
    { id: DEFAULT_BOOKCASE_ID, name: DEFAULT_BOOKCASE_NAME, frame: 'oak' },
  ]);
  assert.deepEqual(first.shelves, [
    { id: 's-1', name: 'Fiction', bookcaseId: DEFAULT_BOOKCASE_ID },
    { id: 's-2', name: 'Philosophy', bookcaseId: DEFAULT_BOOKCASE_ID },
  ]);

  // Run 10 more times: must be completely identical and report changed: false
  let curBc = first.bookcases;
  let curSh = first.shelves;
  for (let i = 0; i < 10; i++) {
    const again = migrateBookcasesAndShelves(curBc, curSh, 'oak');
    assert.equal(again.changed, false, `iteration ${i + 2} should not mutate`);
    assert.deepEqual(again.bookcases, first.bookcases);
    assert.deepEqual(again.shelves, first.shelves);
    curBc = again.bookcases;
    curSh = again.shelves;
  }

  // 2) Existing bookcases with duplicate IDs, invalid frames, and orphaned shelves
  const messyBc = [
    { id: 'bc-a', name: 'Oak Case', frame: 'oak' },
    { id: 'bc-a', name: 'Duplicate Oak', frame: 'glass' },
    { id: 'bc-b', name: 'Bad Frame', frame: 'marble' },
  ];
  const messySh = [
    { id: 's-1', name: 'Orphan', bookcaseId: 'bc-missing' },
    { id: 's-2', name: 'In B', bookcaseId: 'bc-b' },
  ];
  const cleaned = migrateBookcasesAndShelves(messyBc, messySh);
  assert.equal(cleaned.changed, true);
  assert.deepEqual(cleaned.bookcases, [
    { id: 'bc-a', name: 'Oak Case', frame: 'oak' },
    { id: 'bc-b', name: 'Bad Frame', frame: 'oak' },
  ]);
  assert.deepEqual(cleaned.shelves, [
    { id: 's-1', name: 'Orphan', bookcaseId: 'bc-a' },
    { id: 's-2', name: 'In B', bookcaseId: 'bc-b' },
  ]);
  assert.equal(migrateBookcasesAndShelves(cleaned.bookcases, cleaned.shelves).changed, false);
});

test('CRUD: create, rename, change frame, reorder bookcases, assign & reorder shelves', () => {
  let bcs = [{ id: DEFAULT_BOOKCASE_ID, name: DEFAULT_BOOKCASE_NAME, frame: 'oak' }];
  const created = createBookcase(bcs, 'Gallery', 'glass');
  bcs = created.bookcases;
  const galleryId = created.bookcase.id;
  assert.equal(bcs.length, 2);
  assert.equal(created.bookcase.name, 'Gallery');
  assert.equal(created.bookcase.frame, 'glass');

  // Rename
  bcs = renameBookcase(bcs, galleryId, 'Sunroom');
  assert.equal(bcs[1].name, 'Sunroom');
  assert.equal(renameBookcase(bcs, galleryId, '   ')[1].name, 'Sunroom');

  // Frame changes across all valid frames; invalid frame ignored
  for (const f of BOOKCASE_FRAMES) {
    bcs = setBookcaseFrame(bcs, galleryId, f);
    assert.equal(bcs[1].frame, f);
  }
  bcs = setBookcaseFrame(bcs, galleryId, 'painted');
  bcs = setBookcaseFrame(bcs, galleryId, 'invalid-material');
  assert.equal(bcs[1].frame, 'painted');

  // Reorder bookcases
  bcs = moveBookcase(bcs, galleryId, -1);
  assert.deepEqual(
    bcs.map((b) => b.id),
    [galleryId, DEFAULT_BOOKCASE_ID],
  );
  // Out-of-bounds move is a no-op
  bcs = moveBookcase(bcs, galleryId, -1);
  assert.deepEqual(
    bcs.map((b) => b.id),
    [galleryId, DEFAULT_BOOKCASE_ID],
  );
  bcs = moveBookcase(bcs, galleryId, 1);
  assert.deepEqual(
    bcs.map((b) => b.id),
    [DEFAULT_BOOKCASE_ID, galleryId],
  );

  // Assign shelves & reorder within a bookcase without affecting another bookcase
  let shelves = [
    { id: 's-1', name: 'A', bookcaseId: DEFAULT_BOOKCASE_ID },
    { id: 's-2', name: 'B', bookcaseId: galleryId },
    { id: 's-3', name: 'C', bookcaseId: DEFAULT_BOOKCASE_ID },
  ];
  shelves = moveShelfInBookcase(shelves, 's-3', -1);
  assert.deepEqual(
    shelves.filter((s) => s.bookcaseId === DEFAULT_BOOKCASE_ID).map((s) => s.id),
    ['s-3', 's-1'],
  );
  assert.deepEqual(
    shelves.filter((s) => s.bookcaseId === galleryId).map((s) => s.id),
    ['s-2'],
  );

  // Move shelf across bookcases
  shelves = assignShelfToBookcase(shelves, bcs, 's-1', galleryId);
  assert.equal(shelves.find((s) => s.id === 's-1').bookcaseId, galleryId);
  // Assigning to unknown bookcase is ignored
  shelves = assignShelfToBookcase(shelves, bcs, 's-1', 'bc-nonexistent');
  assert.equal(shelves.find((s) => s.id === 's-1').bookcaseId, galleryId);
});

test('empty bookcases persist; deleting bookcase or shelf NEVER deletes books', () => {
  const storage = makeMemoryStorage();
  let bcs = [{ id: 'bc-1', name: 'First', frame: 'oak' }];
  const emptyRes = createBookcase(bcs, 'Empty Case', 'none');
  bcs = emptyRes.bookcases;
  const emptyId = emptyRes.bookcase.id;

  const shelves = [
    { id: 's-1', name: 'Poetry', bookcaseId: 'bc-1' },
    { id: 's-2', name: 'Essays', bookcaseId: 'bc-1' },
  ];
  saveBookcases(bcs, storage);
  saveShelves(shelves, storage);

  // Empty bookcase survives load + migration
  const reloaded = migrateBookcasesAndShelves(loadBookcases(storage), loadShelves(storage));
  assert.equal(reloaded.bookcases.length, 2);
  assert.equal(reloaded.bookcases[1].id, emptyId);
  assert.equal(reloaded.shelves.filter((s) => s.bookcaseId === emptyId).length, 0);

  // Books on those shelves
  const metas = [
    makeBook('b-1', 'Poems', { shelf: 's-1', shelfName: 'Poetry', section: 'Modern' }),
    makeBook('b-2', 'Odes', { shelf: 's-1', shelfName: 'Poetry' }),
    makeBook('b-3', 'Montaigne', { shelf: 's-2', shelfName: 'Essays' }),
  ];

  // Deleting 'bc-1' moves its shelves to 'emptyId' in order and touches 0 books
  const del1 = deleteBookcase(reloaded.bookcases, reloaded.shelves, 'bc-1');
  assert.equal(del1.deleted, true);
  assert.deepEqual(
    del1.bookcases.map((b) => b.id),
    [emptyId],
  );
  assert.deepEqual(
    del1.shelves.map((s) => ({ id: s.id, bookcaseId: s.bookcaseId })),
    [
      { id: 's-1', bookcaseId: emptyId },
      { id: 's-2', bookcaseId: emptyId },
    ],
  );
  assert.equal(metas.length, 3);

  // Deleting the ONLY remaining bookcase keeps/recreates the default bookcase so no shelves are orphaned
  const delOnly = deleteBookcase(del1.bookcases, del1.shelves, emptyId);
  assert.equal(delOnly.bookcases.length, 1);
  assert.equal(delOnly.bookcases[0].id, DEFAULT_BOOKCASE_ID);
  assert.equal(delOnly.bookcases[0].name, DEFAULT_BOOKCASE_NAME);
  assert.equal(delOnly.shelves.length, 2);
  assert.ok(delOnly.shelves.every((s) => s.bookcaseId === DEFAULT_BOOKCASE_ID));
  assert.equal(metas.length, 3);

  // Deleting a shelf unassigns its books without deleting any books
  const changed = unassignBooksFromShelf(metas, 's-1');
  assert.equal(changed.length, 2);
  assert.equal(metas.length, 3);
  assert.equal('shelf' in metas[0], false);
  assert.equal('shelfName' in metas[0], false);
  assert.equal('section' in metas[0], false);
  assert.equal('shelf' in metas[1], false);
  assert.equal(metas[2].shelf, 's-2');
  assert.equal(metas[2].shelfName, 'Essays');
});

test("arrange.layout merges cleanly with mode:'case' and outputs unified layout.bookcases including empty bookcases", () => {
  const bookcases = [
    { id: 'bc-oak', name: 'Study', frame: 'oak' },
    { id: 'bc-empty', name: 'Spare', frame: 'glass' },
    { id: 'bc-paint', name: 'Bedroom', frame: 'painted' },
  ];
  const shelves = [
    { id: 's-b', name: 'Bedside', bookcaseId: 'bc-paint' },
    { id: 's-1', name: 'History', bookcaseId: 'bc-oak' },
    { id: 's-2', name: 'Science', bookcaseId: 'bc-oak' },
  ];
  const metas = [
    makeBook('b-1', 'Sapiens', { shelf: 's-1', shelfName: 'History', addedAt: 1 }),
    makeBook('b-2', 'Cosmos', { shelf: 's-2', shelfName: 'Science', addedAt: 2 }),
    makeBook('b-3', 'Meditations', { shelf: 's-b', shelfName: 'Bedside', addedAt: 3 }),
    makeBook('b-4', 'Loose Book', { addedAt: 4 }),
  ];

  const L = layout(metas, { group: 'shelves', order: 'added', shelves, bookcases });
  assert.equal(L.mode, 'case');
  assert.equal(L.bookcases.length, 3);

  // Bookcase order respected: Study (2 shelves + Unshelved row), Spare (0 rows - empty!), Bedroom (1 row)
  assert.deepEqual(
    L.bookcases.map((bc) => ({ id: bc.id, name: bc.name, frame: bc.frame, rowCount: bc.rows.length })),
    [
      { id: 'bc-oak', name: 'Study', frame: 'oak', rowCount: 3 },
      { id: 'bc-empty', name: 'Spare', frame: 'glass', rowCount: 0 },
      { id: 'bc-paint', name: 'Bedroom', frame: 'painted', rowCount: 1 },
    ],
  );

  // Rows are ordered by bookcase order, with Unshelved inside the first bookcase
  assert.deepEqual(
    L.rows.map((r) => ({
      key: r.key,
      label: r.label,
      shelfId: r.shelfId,
      unshelved: !!r.unshelved,
      bookcaseId: r.bookcaseId,
      bookcaseName: r.bookcaseName,
      bookcaseFrame: r.bookcaseFrame,
    })),
    [
      { key: 'shelf:s-1', label: 'History', shelfId: 's-1', unshelved: false, bookcaseId: 'bc-oak', bookcaseName: 'Study', bookcaseFrame: 'oak' },
      { key: 'shelf:s-2', label: 'Science', shelfId: 's-2', unshelved: false, bookcaseId: 'bc-oak', bookcaseName: 'Study', bookcaseFrame: 'oak' },
      { key: 'unshelved', label: 'Unshelved', shelfId: null, unshelved: true, bookcaseId: 'bc-oak', bookcaseName: 'Study', bookcaseFrame: 'oak' },
      { key: 'shelf:s-b', label: 'Bedside', shelfId: 's-b', unshelved: false, bookcaseId: 'bc-paint', bookcaseName: 'Bedroom', bookcaseFrame: 'painted' },
    ],
  );
  assert.deepEqual(
    L.rows[2].metas.map((m) => m.id),
    ['b-4'],
  );
});

test('unshelved books appear in layout.bookcases[0].rows and vanish automatically once all books are shelved', () => {
  const storage = makeMemoryStorage();
  const bookcases = [
    { id: 'bc-first', name: 'Main Study', frame: 'oak' },
    { id: 'bc-second', name: 'Gallery', frame: 'glass' },
  ];
  const shelves = [
    { id: 's-1', name: 'History', bookcaseId: 'bc-first' },
    { id: 's-2', name: 'Art', bookcaseId: 'bc-second' },
  ];
  saveBookcases(bookcases, storage);
  saveShelves(shelves, storage);

  // 1) Mix of shelved, unshelved, and orphaned-shelf books
  const metas = [
    makeBook('b-1', 'Sapiens', { shelf: 's-1', shelfName: 'History', addedAt: 1 }),
    makeBook('b-2', 'Loose One', { addedAt: 2 }),
    makeBook('b-3', 'Orphan Shelf Book', { shelf: 's-deleted', shelfName: 'Gone', addedAt: 3 }),
  ];

  const withUnshelved = layout(metas, { group: 'shelves', order: 'added', shelves, bookcases });
  assert.equal(withUnshelved.bookcases[0].rows.length, 2);
  const uRow = withUnshelved.bookcases[0].rows[1];
  assert.equal(uRow.key, 'unshelved');
  assert.equal(uRow.label, 'Unshelved');
  assert.equal(uRow.shelfId, null);
  assert.equal(uRow.unshelved, true);
  assert.equal(uRow.bookcaseId, 'bc-first');
  assert.equal(uRow.bookcaseName, 'Main Study');
  assert.equal(uRow.bookcaseFrame, 'oak');
  assert.deepEqual(
    uRow.metas.map((m) => m.id),
    ['b-2', 'b-3'],
  );
  // Second bookcase never gets an Unshelved row
  assert.equal(withUnshelved.bookcases[1].rows.length, 1);
  // Persisted shelves in storage remain completely untouched (no fake Unshelved shelf)
  assert.deepEqual(loadShelves(storage), shelves);

  // 2) Assign all unshelved books to real shelves -> Unshelved row vanishes automatically
  metas[1].shelf = 's-1';
  metas[1].shelfName = 'History';
  metas[2].shelf = 's-2';
  metas[2].shelfName = 'Art';
  const allShelved = layout(metas, { group: 'shelves', order: 'added', shelves, bookcases });
  assert.equal(allShelved.bookcases[0].rows.length, 1);
  assert.equal(allShelved.bookcases[0].rows[0].shelfId, 's-1');
  assert.equal(allShelved.rows.some((r) => r.key === 'unshelved' || r.unshelved), false);

  // 3) Zero shelves, only unshelved books -> books still appear in layout.bookcases[0].rows as Unshelved
  const noShelves = layout([makeBook('b-9', 'Solo', { addedAt: 9 })], { group: 'shelves', order: 'added', shelves: [], bookcases });
  assert.equal(noShelves.bookcases[0].rows.length, 1);
  assert.equal(noShelves.bookcases[0].rows[0].key, 'unshelved');
  assert.equal(noShelves.bookcases[0].rows[0].unshelved, true);
  assert.deepEqual(
    noShelves.bookcases[0].rows[0].metas.map((m) => m.id),
    ['b-9'],
  );
});

test('backup & restore round-trip for NEW backups (with bookcases + empty bookcase)', async () => {
  const bookcases = [
    { id: 'bc-1', name: 'Main Oak', frame: 'oak' },
    { id: 'bc-2', name: 'Glass Cabinet', frame: 'glass' },
    { id: 'bc-3', name: 'Empty Painted', frame: 'painted' },
  ];
  const shelves = [
    { id: 's-1', name: 'Classics', bookcaseId: 'bc-1' },
    { id: 's-2', name: 'Art', bookcaseId: 'bc-2' },
  ];
  const books = [
    makeBook('b-1', 'Iliad', { shelf: 's-1', shelfName: 'Classics' }),
    makeBook('b-2', 'Ways of Seeing', { shelf: 's-2', shelfName: 'Art' }),
  ];

  const payload = exportBookcasesPayload(bookcases, shelves);
  const libJson = new Blob([JSON.stringify({ sparrr: 1, books, ...payload })], { type: 'application/json' });
  const archive = await zip([{ name: 'library.json', blob: libJson }]);
  const parts = await unzip(archive);
  const parsed = JSON.parse(await parts.get('library.json').text());

  // Fresh restore
  const restored = restoreBookcasesAndShelves(parsed, { fresh: true });
  const restoredBooks = parsed.books.map((b) => {
    const s = restored.shelfFor(b.shelf, b.shelfName);
    return { ...b, shelf: s ? s.id : null, shelfName: s ? s.name : null };
  });
  const final = migrateBookcasesAndShelves(restored.bookcases, restored.shelves);

  assert.deepEqual(final.bookcases, bookcases);
  assert.deepEqual(final.shelves, shelves);
  assert.equal(restoredBooks.length, 2);
  assert.equal(restoredBooks[0].shelf, 's-1');
  assert.equal(restoredBooks[1].shelf, 's-2');
});

test('backup & restore round-trip for LEGACY backups (no bookcases field) preserves all shelves and books', async () => {
  // Legacy backup: NO `bookcases` key, shelves lack `bookcaseId`
  const legacyLib = {
    sparrr: 1,
    shelves: [
      { id: 's-old-1', name: 'History' },
      { id: 's-old-2', name: 'Travel' },
    ],
    books: [
      makeBook('b-1', 'Herodotus', { shelf: 's-old-1', shelfName: 'History' }),
      makeBook('b-2', 'Marco Polo', { shelf: 's-old-2', shelfName: 'Travel' }),
      makeBook('b-3', 'Unlisted Shelf Book', { shelf: 's-old-3', shelfName: 'Poetry' }),
      makeBook('b-4', 'Unshelved Book'),
    ],
  };

  const archive = await zip([{ name: 'library.json', blob: new Blob([JSON.stringify(legacyLib)], { type: 'application/json' }) }]);
  const parts = await unzip(archive);
  const parsed = JSON.parse(await parts.get('library.json').text());

  const restored = restoreBookcasesAndShelves(parsed, { fresh: true });
  const restoredBooks = parsed.books.map((b) => {
    const s = restored.shelfFor(b.shelf, b.shelfName);
    return { ...b, shelf: s ? s.id : null, shelfName: s ? s.name : null };
  });
  const final = migrateBookcasesAndShelves(restored.bookcases, restored.shelves);

  // Default bookcase created, all 3 shelves migrated into it, 0 shelves or books lost
  assert.deepEqual(final.bookcases, [
    { id: DEFAULT_BOOKCASE_ID, name: DEFAULT_BOOKCASE_NAME, frame: 'oak' },
  ]);
  assert.deepEqual(final.shelves, [
    { id: 's-old-1', name: 'History', bookcaseId: DEFAULT_BOOKCASE_ID },
    { id: 's-old-2', name: 'Travel', bookcaseId: DEFAULT_BOOKCASE_ID },
    { id: 's-old-3', name: 'Poetry', bookcaseId: DEFAULT_BOOKCASE_ID },
  ]);
  assert.equal(restoredBooks.length, 4);
  assert.equal(restoredBooks[0].shelf, 's-old-1');
  assert.equal(restoredBooks[1].shelf, 's-old-2');
  assert.equal(restoredBooks[2].shelf, 's-old-3');
  assert.equal(restoredBooks[3].shelf, null);

  // Also test merging a legacy backup into a non-empty library
  const merged = restoreBookcasesAndShelves(parsed, {
    fresh: false,
    bookcases: [{ id: 'bc-existing', name: 'Existing', frame: 'painted' }],
    shelves: [{ id: 's-keep', name: 'Keep', bookcaseId: 'bc-existing' }],
  });
  for (const b of parsed.books) merged.shelfFor(b.shelf, b.shelfName);
  const mergedFinal = migrateBookcasesAndShelves(merged.bookcases, merged.shelves);
  assert.equal(mergedFinal.bookcases.length, 1);
  assert.equal(mergedFinal.bookcases[0].id, 'bc-existing');
  assert.equal(mergedFinal.shelves.length, 4);
  assert.ok(mergedFinal.shelves.every((s) => s.bookcaseId === 'bc-existing'));
});

test('Arrange popover UI renders shelves only (no bookcase headers, new bookcase row, or frame swatches)', () => {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const uiShelfJs = fs.readFileSync(path.join(rootDir, 'web/js/ui-shelf.js'), 'utf8');
  const appCss = fs.readFileSync(path.join(rootDir, 'web/css/app.css'), 'utf8');

  // Bookcase UI chrome removed from Arrange popover
  assert.doesNotMatch(uiShelfJs, /New bookcase/);
  assert.doesNotMatch(uiShelfJs, /ap-new-bc/);
  assert.doesNotMatch(uiShelfJs, /data-bc-frame/);
  assert.doesNotMatch(uiShelfJs, /data-bc-rename/);
  assert.doesNotMatch(uiShelfJs, /bc-frames/);
  assert.doesNotMatch(appCss, /\.bc-frames/);

  // Shelves-only UI intact: shelf list, counts, up/down reorder, New shelf row
  assert.match(uiShelfJs, /id="ap-new-shelf"/);
  assert.match(uiShelfJs, /placeholder="New shelf"/);
  assert.match(uiShelfJs, /data-shelf="/);
  assert.match(uiShelfJs, /data-up="/);
  assert.match(uiShelfJs, /data-down="/);
});
