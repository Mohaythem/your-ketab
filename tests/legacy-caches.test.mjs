// A book's pages and its words, kept under the old name, are not copied: what has not been made here yet is read from
// there. A book dropped here is dropped from there too, or a picture or a text of its old self would be served.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { dump, fakeIDB, fresh } from './helpers/fake-idb.mjs';

const pagesUrl = new URL('../web/js/pagestore.js', import.meta.url).href;
const textUrl = new URL('../web/js/textstore.js', import.meta.url).href;
const fake = fakeIDB();
let loads = 0;
const session = (url) => fresh(url, ++loads); // a storage module as a page loaded anew has it

const opened = (name, version, make) =>
  new Promise((done, no) => {
    const r = indexedDB.open(name, version);
    if (make) r.onupgradeneeded = () => make(r.result);
    r.onsuccess = () => done(r.result);
    r.onerror = () => no(r.error);
  });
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

// as an earlier version kept them
(await opened('sparrr-pages', 1, (d) => d.createObjectStore('pages', { keyPath: 'key' }).createIndex('at', 'at'))).close();
await wrote('sparrr-pages', 'pages', [
  { key: 'b1|1|1600|-', at: 1, size: 2, blob: new Blob(['p1']) },
  { key: 'b1|2|1600|pressA', at: 2, size: 2, blob: new Blob(['p2']) },
  { key: 'b1|5|1600', at: 3, size: 2, blob: new Blob(['p5']) }, // kept before its type was told apart
  { key: 'b9|1|1600|-', at: 4, size: 2, blob: new Blob(['q1']) },
]);
(await opened('sparrr-text', 1, (d) => {
  d.createObjectStore('text', { keyPath: 'id' });
  d.createObjectStore('thumbs', { keyPath: 'key' });
})).close();
await wrote('sparrr-text', 'text', [
  { id: 'b1', v: 2, pages: ['one', 'two'] },
  { id: 'bOld', v: 1, pages: ['read by another way'] },
]);
await wrote('sparrr-text', 'thumbs', [
  { key: 'b1|1', blob: new Blob(['t1']) },
  { key: 'b1|2', blob: new Blob(['t2 old']) },
]);

test('pages kept before are listed with the rest, and read when they are not here', async () => {
  const pages = await session(pagesUrl);
  assert.deepEqual(await pages.list('b1', 'pressA'), new Map([[1, 1600], [2, 1600], [5, 1600]]));
  assert.deepEqual(await pages.list('b9'), new Map([[1, 1600]]));
  assert.deepEqual(await pages.list('none'), new Map());
  // read from there as they are, by any of the keys a page may have; what is nowhere is not
  const one = await pages.get('b1', 1, 1600, 'pressA');
  assert.equal(one.typed, false);
  assert.equal(await one.blob.text(), 'p1');
  const two = await pages.get('b1', 2, 1600, 'pressA');
  assert.equal(two.typed, true);
  assert.equal(await two.blob.text(), 'p2');
  assert.equal(await (await pages.get('b1', 5, 1600, 'pressA')).blob.text(), 'p5');
  assert.equal(await pages.get('b1', 7, 1600, 'pressA'), null);
  // what is made since is what is read, and what was kept before stays as it was
  await pages.put('b1', 2, 2000, new Blob(['p2 new']), 'pressA');
  assert.equal(await (await pages.get('b1', 2, 2000, 'pressA')).blob.text(), 'p2 new');
  assert.deepEqual(await pages.list('b1', 'pressA'), new Map([[1, 1600], [2, 2000], [5, 1600]]));
  assert.equal(await dump(fake, 'sparrr-pages').pages['b1|2|1600|pressA'].blob.text(), 'p2');
});

test('a book dropped here is dropped from there too: nothing of its old pages is read again', async () => {
  const pages = await session(pagesUrl);
  await pages.drop('b1');
  assert.deepEqual(await pages.list('b1', 'pressA'), new Map());
  assert.equal(await pages.get('b1', 1, 1600, 'pressA'), null);
  assert.equal(await pages.get('b1', 5, 1600, 'pressA'), null);
  assert.deepEqual(Object.keys(dump(fake, 'sparrr-pages').pages), ['b9|1|1600|-']);
});

test('the words of a book kept before are read from there; its small pictures with those made since', async () => {
  const text = await session(textUrl);
  assert.deepEqual(await text.getText('b1'), ['one', 'two']);
  assert.equal(await text.getText('bOld'), null, 'kept by another way of reading: read anew');
  assert.equal(await text.getText('none'), null);
  assert.deepEqual(
    [...(await text.getThumbs('b1'))].map(([n, b]) => [n, b.size]),
    [[1, 2], [2, 6]],
  );
  // made since: read before what was kept
  await text.putText('b1', ['one', 'two', 'three']);
  await text.putThumb('b1', 2, new Blob(['t2 new']));
  assert.deepEqual(await text.getText('b1'), ['one', 'two', 'three']);
  const thumbs = await text.getThumbs('b1');
  assert.equal(await thumbs.get(2).text(), 't2 new');
  assert.equal(await thumbs.get(1).text(), 't1');
  assert.equal(dump(fake, 'sparrr-text').text.b1.pages.length, 2, 'what was kept before is as it was');
  // dropped here: not read from there either
  await text.drop('b1');
  assert.equal(await text.getText('b1'), null);
  assert.deepEqual(await text.getThumbs('b1'), new Map());
  assert.equal(dump(fake, 'sparrr-text').text.b1, undefined);
  assert.deepEqual(Object.keys(dump(fake, 'sparrr-text').thumbs), []);
  // and another book's, kept before, still are
  assert.equal(await text.getText('bOld'), null);
});
