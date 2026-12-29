// The library an earlier version kept under another name is carried into the one used now: whole, a batch at a time,
// never over what was saved since, and never seen empty. One device for the file (the fake keeps what was written),
// and store.js taken again for every page loaded anew.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { dump, fakeIDB, fakeStorage, fresh } from './helpers/fake-idb.mjs';

const storeUrl = new URL('../web/js/store.js', import.meta.url).href;
const fake = fakeIDB();
fakeStorage({});
const legacy = await import(new URL('../web/js/legacy.js', import.meta.url).href); // the one store.js has too
let loads = 0;
const session = () => fresh(storeUrl, ++loads);

const opened = (name, version, make) =>
  new Promise((done, no) => {
    const r = indexedDB.open(name, version);
    if (make) r.onupgradeneeded = () => make(r.result);
    r.onsuccess = () => done(r.result);
    r.onerror = () => no(r.error);
  });

/** Written into a database as an earlier version would have. */
async function wrote(name, store, rows) {
  const db = await opened(name);
  await new Promise((done, no) => {
    const t = db.transaction(store, 'readwrite');
    for (const r of rows) t.objectStore(store).put(r);
    t.oncomplete = done;
    t.onerror = () => no(t.error);
  });
  db.close();
}

const BOOKS = [
  { id: 'a', title: 'One', pages: 12 },
  { id: 'b', title: 'Two', pages: 300 },
];
const FILES = [
  { id: 'a', blob: new Blob(['pdf-a']) },
  { id: 'b', blob: new Blob(['pdf-b']) },
];
const COVERS = [{ id: 'a', blob: new Blob(['jpg-a']) }];
const MARKS = [{ key: 'a|3', bookId: 'a', page: 3, strokes: [[1, 2]] }, ...Array.from({ length: 232 }, (_, i) => ({ key: `b|${i + 1}`, bookId: 'b', page: i + 1, strokes: [[i + 1]] }))];

test('with nothing here yet and the copy not to be made, the library is read from where it was', async () => {
  (await opened('sparrr-library', 1, (d) => {
    d.createObjectStore('books', { keyPath: 'id' });
    d.createObjectStore('files', { keyPath: 'id' });
    d.createObjectStore('covers', { keyPath: 'id' });
    d.createObjectStore('marks', { keyPath: 'key' }).createIndex('bookId', 'bookId', { unique: false });
  })).close();
  await wrote('sparrr-library', 'books', BOOKS);
  await wrote('sparrr-library', 'files', FILES);
  await wrote('sparrr-library', 'covers', COVERS);
  await wrote('sparrr-library', 'marks', MARKS);

  // the disk gives way as the second store is written
  const said = [];
  const warn = console.warn;
  console.warn = (m) => said.push(String(m));
  fake.failPuts('folio-library', 'books', 1);
  try {
    const store = await session();
    assert.deepEqual((await store.listBooks()).map((b) => b.id), ['a', 'b'], 'the library is there, all of it');
  } finally {
    console.warn = warn;
  }
  assert.match(said.join('\n'), /library from before is read as it is/);
  assert.deepEqual(Object.keys(dump(fake, 'folio-library').files), [], 'and it was the old one that was read');
});

test('loaded again, the library kept under the old name is carried over whole; the old one stays as it was', async () => {
  const before = dump(fake, 'sparrr-library');
  const progress = [];
  legacy.onCarry((done, total) => progress.push([done, total]));
  const store = await session();
  assert.deepEqual((await store.listBooks()).map((b) => b.id), ['a', 'b']);
  // (the library's own records come before the room is shown; the books' files follow behind it)
  assert.deepEqual(Object.keys(dump(fake, 'folio-library').files), [], 'the files are not in front of the library');
  assert.equal(await (await store.getFile('a')).text(), 'pdf-a', 'and one not yet copied is read where it was kept');
  await store.copied();
  assert.deepEqual(dump(fake, 'folio-library'), before, 'every record of every store, as it was');
  assert.deepEqual(dump(fake, 'sparrr-library'), before, 'and the old library is still there, as it was');
  // what the copy could not make before is the rest: files, covers and marks, a batch at a time
  assert.equal(progress.at(-1)[1], 2 + 1 + MARKS.length); // (books, covers and marks: the files follow, uncounted here)
  assert.ok(progress.length >= Math.ceil((2 + 1 + MARKS.length) / 100), 'more than one batch');
  assert.equal(progress.at(-1)[0], progress.at(-1)[1], 'and it got to the end');
  // the bar at the foot of the screen: the count comes before the copying, and the bar moves in small steps rather than
  // jumping a hundred records at a time
  assert.deepEqual(progress[0], [0, progress[0][1]], 'the count itself is the first thing said');
  const total = progress[0][1];
  for (let i = 1; i < progress.length; i++) {
    if (progress[i][1] !== total) continue; // (another store's copy counts its own)
    const step = progress[i][0] - progress[i - 1][0];
    assert.ok(step >= 0 && step <= 25, `no leap in the bar: ${step} records at once`);
  }
  // read as the app reads it
  assert.equal(await (await store.getFile('a')).text(), 'pdf-a');
  assert.equal(await (await store.getCover('a')).text(), 'jpg-a');
  assert.deepEqual(await store.getMarks('a'), new Map([[3, [[1, 2]]]]));
  assert.deepEqual(await store.getMarks('b'), new Map(MARKS.slice(1).map((m) => [m.page, m.strokes])));
  assert.deepEqual(await store.countMarks(), new Map([['a', 1], ['b', 232]]));
});

test('and again: nothing is written, and what was saved since is not written over', async () => {
  const store = await session();
  await store.putBook({ id: 'a', title: 'One, named again', pages: 12 });
  await store.putMarks('a', 3, [[9, 9]]);
  const wroteBefore = fake.writes;
  const again = await session();
  const books = await again.listBooks();
  assert.equal(fake.writes, wroteBefore, 'a second run writes nothing');
  assert.equal(books.find((b) => b.id === 'a').title, 'One, named again');
  assert.deepEqual(await again.getMarks('a'), new Map([[3, [[9, 9]]]]));
});

test('what an older version added since turns up too; its changes to what is here do not', async () => {
  await wrote('sparrr-library', 'books', [
    { id: 'c', title: 'Three', pages: 9 },
    { id: 'a', title: 'One', pages: 12 },
  ]);
  await wrote('sparrr-library', 'files', [{ id: 'c', blob: new Blob(['pdf-c']) }]);
  await wrote('sparrr-library', 'marks', [{ key: 'a|8', bookId: 'a', page: 8, strokes: [[4]] }]);
  const store = await session();
  const books = await store.listBooks();
  assert.deepEqual(books.map((b) => b.id), ['a', 'b', 'c']);
  assert.equal(books.find((b) => b.id === 'a').title, 'One, named again', 'saved since, by this version');
  assert.equal(await (await store.getFile('c')).text(), 'pdf-c');
  await store.copied();
  assert.deepEqual(await store.getMarks('a'), new Map([[3, [[9, 9]]], [8, [[4]]]]));
});

test('deleted here, it is not brought back from there on the next run', async () => {
  const store = await session();
  await store.deleteBook('b');
  await store.putMarks('a', 8, []); // the page's writing erased
  const again = await session();
  assert.deepEqual((await again.listBooks()).map((b) => b.id), ['a', 'c']);
  assert.equal(await again.getFile('b'), undefined);
  assert.deepEqual(await again.getMarks('a'), new Map([[3, [[9, 9]]]]));
  // gone from the old library as well: it would be found missing otherwise
  const old = dump(fake, 'sparrr-library');
  assert.equal(old.books.b, undefined);
  assert.equal(old.files.b, undefined);
  assert.equal(Object.keys(old.marks).some((k) => k.startsWith('b|') || k === 'a|8'), false);
});
