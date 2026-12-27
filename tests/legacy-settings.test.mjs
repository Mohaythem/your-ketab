// What was kept under the app's old name, in localStorage and inside backups, is read under the names used now.
// legacy.js is taken again for every test, as a page loaded anew has it: its pass over the settings runs as it loads.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { fakeIDB, fakeStorage, fresh } from './helpers/fake-idb.mjs';
import './helpers/three.mjs';

const legacyUrl = new URL('../web/js/legacy.js', import.meta.url).href;
const backupUrl = new URL('../web/js/backup.js', import.meta.url).href;
let loads = 0;
const load = () => fresh(legacyUrl, ++loads);

// settings as an earlier version left them: some it wrote by name, some it made as it went; one seen once
const OLD = {
  'sparrr.ink.v1': '{"pen":{"w":2,"c":"#101010"}}',
  'sparrr.theme': 'dark',
  'sparrr.sort': 'title',
  'sparrr.shelves': '[{"id":"s1","name":"Shelf"}]',
  'sparrr.someSetting.madeLater': 'kept all the same',
  'sparrr.hint.ink': '1',
};

test('every setting kept under the old name is put under the new one, exactly as it was; other keys stay put', async () => {
  const s = fakeStorage({ ...OLD, 'folio.theme': 'color', 'another.app': 'not ours' });
  await load();
  assert.equal(s.getItem('folio.ink.v1'), OLD['sparrr.ink.v1']);
  assert.equal(s.getItem('folio.sort'), 'title');
  assert.equal(s.getItem('folio.shelves'), OLD['sparrr.shelves']);
  assert.equal(s.getItem('folio.someSetting.madeLater'), 'kept all the same');
  assert.equal(s.getItem('folio.hint.ink'), '1');
  // a setting saved since is the newer one: it stays
  assert.equal(s.getItem('folio.theme'), 'color');
  // nothing of the old is taken away, and what is not ours is not touched
  for (const k of Object.keys(OLD)) assert.equal(s.getItem(k), OLD[k]);
  assert.equal(s.getItem('another.app'), 'not ours');
});

test('loaded again, it writes nothing: a setting is only ever put where none is', async () => {
  const s = fakeStorage({ ...OLD });
  await load();
  const wrote = s.writes;
  assert.equal(wrote, Object.keys(OLD).length);
  s.setItem('folio.sort', 'author'); // saved since, by the app
  await load();
  assert.equal(s.writes, wrote + 1);
  assert.equal(s.getItem('folio.sort'), 'author');
});

test('with nothing to keep settings in, it loads all the same', async () => {
  delete globalThis.localStorage;
  await load();
  const { isSetting } = await load();
  assert.equal(isSetting('folio.sort'), true);
});

test('what a backup carries, and how what it kept is read, under either name', async () => {
  const { isSetting, settingFrom, isLibrary } = await load();
  assert.equal(isSetting('folio.ink.v1'), true);
  assert.equal(isSetting('folio.hint.ink'), false); // a hint seen once is not worth carrying
  assert.equal(isSetting('sparrr.ink.v1'), false); // the old name is not what is kept now
  assert.equal(settingFrom('folio.sort'), 'folio.sort');
  assert.equal(settingFrom('sparrr.sort'), 'folio.sort');
  assert.equal(settingFrom('sparrr.hint.ink'), null);
  assert.equal(settingFrom('folio.hint.ink'), null);
  assert.equal(settingFrom('someone.elses.key'), null);
  assert.equal(isLibrary({ folio: 1, books: [] }), true);
  assert.equal(isLibrary({ sparrr: 1, books: [] }), true);
  assert.equal(isLibrary({ books: [] }), false);
  assert.equal(isLibrary(null), false);
});

test('the look of a book set under the old name is as it is set now', async () => {
  const { fixLook } = await load();
  const look = { head: 'sparrr', sparrrLining: true, type: 2 };
  assert.equal(fixLook(look), true);
  assert.deepEqual(look, { head: 'folio', folioLining: true, type: 2 });
  assert.equal(fixLook(look), false); // again: nothing to do
  // set again since, under the new name: what was set since stays
  const since = { head: 'title', folioLining: false, sparrrLining: true };
  fixLook(since);
  assert.deepEqual(since, { head: 'title', folioLining: false });
  assert.equal(fixLook(undefined), false);
});

test('a backup made under the old name opens, and comes back under the names used now', async () => {
  fakeIDB();
  const s = fakeStorage({});
  const { zip } = await import(new URL('../web/js/zip.js', import.meta.url).href);
  const backup = await fresh(backupUrl, 1);
  const lib = {
    sparrr: 1,
    made: new Date().toISOString(),
    books: [{ id: 'b1', title: 'A book', file: 'PDFs/A book.pdf', size: 3, look: { head: 'sparrr', sparrrLining: true } }],
    marks: { b1: [[2, [[1, 1]]]] },
    settings: { 'sparrr.sort': 'title', 'sparrr.hint.ink': '1', 'not.ours': 'x' },
  };
  const file = new File([await zip([{ name: 'library.json', blob: new Blob([JSON.stringify(lib)]) }, { name: 'PDFs/A book.pdf', blob: new Blob(['abc']) }])], 'Sparrr 2026-12-27.zip');
  const opened = await backup.openBackup(file);
  assert.ok(opened, 'a backup made under the old name is a backup');
  // (and one made as they are made now, and something that is not one)
  assert.ok(await backup.openBackup(new File([await zip([{ name: 'library.json', blob: new Blob([JSON.stringify({ folio: 1, books: [] })]) }])], 'x.zip')));
  assert.equal(await backup.openBackup(new File([await zip([{ name: 'library.json', blob: new Blob(['{"books":[]}']) }])], 'x.zip')), null);

  const metas = [];
  const res = await backup.restoreBackup(opened, metas);
  assert.deepEqual(res.added.map((b) => b.id), ['b1']);
  // the settings come under their new names, the hint does not, nothing else does
  assert.equal(s.getItem('folio.sort'), 'title');
  assert.equal(s.getItem('folio.hint.ink'), null);
  assert.equal(s.getItem('not.ours'), null);
  assert.equal([...s.rows.keys()].some((k) => k.startsWith('sparrr.')), false);
  // the book, with its look as it is set now, and its marks
  const store = await import(new URL('../web/js/store.js', import.meta.url).href);
  const [book] = await store.listBooks();
  assert.equal(book.id, 'b1');
  assert.deepEqual(book.look, { head: 'folio', folioLining: true });
  assert.deepEqual(await store.getMarks('b1'), new Map([[2, [[1, 1]]]]));
  assert.equal(await (await store.getFile('b1')).text(), 'abc');
});
