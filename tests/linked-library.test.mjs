import './helpers/three.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  createFileMissingError,
  diffLinkedFolder,
  isDesktopLinkedEnv,
  isFileMissingError,
  normalizePath,
  yieldToFrame,
} from '../web/js/linked-folders.js';
import { dump, fakeIDB, fakeStorage, fresh } from './helpers/fake-idb.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const webDir = path.join(rootDir, 'web');

// ------------------------------------------------------------------ 1. Pure helpers (linked-folders.js)

test('normalizePath handles POSIX, Windows, repeated/trailing slashes, root, and invalid inputs', () => {
  assert.equal(normalizePath(''), '');
  assert.equal(normalizePath('   '), '');
  assert.equal(normalizePath(null), '');
  assert.equal(normalizePath(undefined), '');
  assert.equal(normalizePath(42), '');

  assert.equal(normalizePath('/'), '/');
  assert.equal(normalizePath('///'), '/');
  assert.equal(normalizePath('  /Users/Alice//Books/Novel.pdf/  '), '/Users/Alice/Books/Novel.pdf');
  assert.equal(normalizePath('/Users/Alice/Books/'), '/Users/Alice/Books');

  // Windows paths are lowercased and normalized to forward slashes
  assert.equal(normalizePath('C:\\Users\\Alice\\Books\\Novel.PDF'), 'c:/users/alice/books/novel.pdf');
  assert.equal(normalizePath('C:/Users/Alice//Books\\Sub/'), 'c:/users/alice/books/sub');
  assert.equal(normalizePath('D:/Library/'), 'd:/library');
  assert.equal(normalizePath('\\\\Server\\Share\\Book.pdf'), '/server/share/book.pdf');

  // Windows extended-length UNC prefixes (\\?\ and //?/) are stripped
  assert.equal(normalizePath('\\\\?\\C:\\Users\\Alice\\Books\\Novel.pdf'), 'c:/users/alice/books/novel.pdf');
  assert.equal(normalizePath('//?/D:/Library/Sub/Book.PDF'), 'd:/library/sub/book.pdf');
});

test('isDesktopLinkedEnv reflects window.__TAURI__.core.invoke availability', () => {
  const prevWindow = globalThis.window;
  try {
    delete globalThis.window;
    assert.equal(isDesktopLinkedEnv(), false);

    globalThis.window = {};
    assert.equal(isDesktopLinkedEnv(), false);

    globalThis.window = { __TAURI__: { core: {} } };
    assert.equal(isDesktopLinkedEnv(), false);

    globalThis.window = { __TAURI__: { core: { invoke: async () => null } } };
    assert.equal(isDesktopLinkedEnv(), true);
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }
});

test('createFileMissingError and isFileMissingError construct and detect structured errors', () => {
  const cause = new Error('ENOENT');
  const err = createFileMissingError('/books/missing.pdf', cause);
  assert.ok(err instanceof Error);
  assert.equal(err.code, 'FILE_MISSING');
  assert.equal(err.filePath, '/books/missing.pdf');
  assert.equal(err.cause, cause);
  assert.match(err.message, /\/books\/missing\.pdf/);

  assert.equal(isFileMissingError(err), true);
  assert.equal(isFileMissingError({ code: 'FILE_MISSING' }), true);
  assert.equal(isFileMissingError(new Error('other')), false);
  assert.equal(isFileMissingError(null), false);
  assert.equal(isFileMissingError(undefined), false);
});

test('diffLinkedFolder computes added, missing (never trashed), and restored books purely', () => {
  const diskPaths = [
    'C:\\Books\\Existing.pdf',
    'C:\\Books\\Restored.pdf',
    'C:\\Books\\NewOne.pdf',
    'c:/books/newone.pdf', // duplicate in different casing/separators
    'C:\\Books\\Sub\\NewTwo.epub',
  ];
  const shelfBooks = [
    { id: 'b-existing', externalPath: 'c:/books/existing.pdf', missing: false },
    { id: 'b-restored', externalPath: 'C:/Books/Restored.PDF', missing: true },
    { id: 'b-missing-now', externalPath: 'C:\\Books\\Renamed.pdf', missing: false },
    { id: 'b-already-missing', externalPath: 'C:\\Books\\GoneLongAgo.pdf', missing: true },
    { id: 'b-legacy-no-path', title: 'Legacy IndexedDB book' },
  ];

  const diff = diffLinkedFolder(diskPaths, shelfBooks);
  assert.deepEqual(diff.addedPaths, ['C:\\Books\\NewOne.pdf', 'C:\\Books\\Sub\\NewTwo.epub']);
  assert.deepEqual(diff.missingBookIds, ['b-missing-now']);
  assert.deepEqual(diff.restoredBookIds, ['b-restored']);

  // Pure function: does not mutate shelfBooks
  assert.equal(shelfBooks[1].missing, true);
  assert.equal(shelfBooks[2].missing, false);

  // Empty/invalid inputs handled safely
  assert.deepEqual(diffLinkedFolder(null, null), { addedPaths: [], missingBookIds: [], restoredBookIds: [] });
});

test('yieldToFrame yields via requestAnimationFrame when available and falls back to setTimeout', async () => {
  const prevRaf = globalThis.requestAnimationFrame;
  try {
    delete globalThis.requestAnimationFrame;
    await yieldToFrame();

    let rafCalls = 0;
    globalThis.requestAnimationFrame = (cb) => {
      rafCalls++;
      setTimeout(() => cb(performance.now()), 0);
      return 1;
    };
    await yieldToFrame();
    assert.equal(rafCalls, 1);
  } finally {
    if (prevRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = prevRaf;
  }
});

// ------------------------------------------------------------------ 2. Storage layer (store.js)

const storeUrl = new URL('../web/js/store.js', import.meta.url).href;
let storeLoadSeq = 0;

function withTauriMock(invokeImpl, fn) {
  const prevWindow = globalThis.window;
  globalThis.window = invokeImpl ? { __TAURI__: { core: { invoke: invokeImpl } } } : {};
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      if (prevWindow === undefined) delete globalThis.window;
      else globalThis.window = prevWindow;
    });
}

test('store.js: linked PDF skips IndexedDB files store, reads from disk via Tauri, and throws FILE_MISSING when absent', async () => {
  const fake = fakeIDB();
  fakeStorage({});
  const store = await fresh(storeUrl, ++storeLoadSeq);

  const meta = {
    id: 'linked-1',
    title: 'Linked Volume',
    pages: 20,
    externalPath: '/library/linked-volume.pdf',
    linked: true,
    missing: false,
    spread: 4,
    bookmarks: [7],
  };
  const cover = new Blob(['jpeg-cover'], { type: 'image/jpeg' });

  // Adding a linked PDF with fileBlob = null must NOT write to IndexedDB 'files'
  await store.addBook(meta, null, cover);
  const snap = dump(fake, 'folio-library');
  assert.ok(snap.books['linked-1'], 'book metadata is stored');
  assert.ok(snap.covers['linked-1'], 'cover thumbnail is stored');
  assert.equal(snap.files['linked-1'], undefined, 'PDF bytes are NOT copied into IndexedDB files');

  // getBook reads back the single record
  const got = await store.getBook('linked-1');
  assert.equal(got.id, 'linked-1');
  assert.equal(got.externalPath, '/library/linked-volume.pdf');

  // In non-desktop web env, getFile returns undefined (no Tauri invoke)
  await withTauriMock(null, async () => {
    assert.equal(await store.getFile('linked-1'), undefined);
  });

  // In desktop Tauri env, getFile invokes read_file_bytes and returns a PDF Blob
  const calls = [];
  await withTauriMock(
    async (cmd, args) => {
      calls.push({ cmd, args });
      return new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]); // "%PDF-1.7"
    },
    async () => {
      const blob = await store.getFile('linked-1');
      assert.ok(blob instanceof Blob);
      assert.equal(blob.type, 'application/pdf');
      assert.equal(await blob.text(), '%PDF-1.7');
      assert.deepEqual(calls, [{ cmd: 'read_file_bytes', args: { filePath: '/library/linked-volume.pdf' } }]);
    },
  );

  // When read_file_bytes fails (file moved/deleted), getFile throws structured FILE_MISSING error
  await withTauriMock(
    async () => {
      throw new Error('No such file or directory');
    },
    async () => {
      await assert.rejects(
        () => store.getFile('linked-1'),
        (err) => isFileMissingError(err) && err.filePath === '/library/linked-volume.pdf',
      );
    },
  );
});

test('store.js: getFile validates Tauri IPC byte types, rejects empty/invalid payloads, and honors fallbackPath', async () => {
  fakeIDB();
  fakeStorage({});
  const store = await fresh(storeUrl, ++storeLoadSeq);

  await store.addBook({ id: 'linked-types', title: 'IPC Types', pages: 1, externalPath: '/books/types.pdf', linked: true }, null, null);

  // Accepts ArrayBuffer, ArrayBuffer.isView (Int8Array), and plain Array
  for (const payload of [
    new Uint8Array([0x25, 0x50, 0x44, 0x46]).buffer,
    new Int8Array([0x25, 0x50, 0x44, 0x46]),
    [0x25, 0x50, 0x44, 0x46],
  ]) {
    await withTauriMock(
      async () => payload,
      async () => {
        const blob = await store.getFile('linked-types');
        assert.ok(blob instanceof Blob);
        assert.equal(await blob.text(), '%PDF');
      },
    );
  }

  // Rejects 0-byte payloads and unexpected object types as FILE_MISSING
  for (const bad of [new Uint8Array(0), [], { unexpected: true }, null]) {
    await withTauriMock(
      async () => bad,
      async () => {
        await assert.rejects(
          () => store.getFile('linked-types'),
          (err) => isFileMissingError(err) && err.filePath === '/books/types.pdf',
        );
      },
    );
  }

  // Uses fallbackPath when book is not stored in IndexedDB yet
  const calls = [];
  await withTauriMock(
    async (cmd, args) => {
      calls.push({ cmd, args });
      return new Uint8Array([0x25, 0x50, 0x44, 0x46]);
    },
    async () => {
      const blob = await store.getFile('unindexed-id', '/fallback/path.pdf');
      assert.equal(await blob.text(), '%PDF');
      assert.deepEqual(calls, [{ cmd: 'read_file_bytes', args: { filePath: '/fallback/path.pdf' } }]);
    },
  );
});

test('store.js: putBooks skips lent entries and putBooks/putNote/addBook commit transactions immediately', async () => {
  const fake = fakeIDB();
  fakeStorage({});
  const store = await fresh(storeUrl, ++storeLoadSeq);

  await store.putBooks([
    { id: 'owned-1', title: 'Owned', pages: 5, missing: false },
    { id: 'lent-1', title: 'Lent', pages: 5, lent: true },
  ]);
  const snap = dump(fake, 'folio-library');
  assert.ok(snap.books['owned-1'], 'owned book persisted');
  assert.equal(snap.books['lent-1'], undefined, 'lent book skipped by putBooks');

  // Contract check: putBooks, addBook, and putNote explicitly call commit(t)
  const storeJs = fs.readFileSync(path.join(webDir, 'js/store.js'), 'utf8');
  const putBooksBlock = storeJs.slice(storeJs.indexOf('export function putBooks('), storeJs.indexOf('export async function addBook('));
  const addBookBlock = storeJs.slice(storeJs.indexOf('export async function addBook('), storeJs.indexOf('export async function deleteBook('));
  const putNoteBlock = storeJs.slice(storeJs.indexOf('export function putNote('), storeJs.indexOf('export async function getNote('));
  assert.match(putBooksBlock, /commit\(t\)/);
  assert.match(addBookBlock, /commit\(t\)/);
  assert.match(putNoteBlock, /commit\(t\)/);
});

test('store.js: legacy PDF and EPUB/TXT/MD made books stay in IndexedDB files and bypass Tauri disk reads', async () => {
  const fake = fakeIDB();
  fakeStorage({});
  const store = await fresh(storeUrl, ++storeLoadSeq);

  await store.addBook({ id: 'legacy-1', title: 'Legacy PDF', pages: 10 }, new Blob(['legacy-pdf']), null);
  await store.addBook(
    { id: 'epub-1', title: 'Typeset EPUB', pages: 50, externalPath: '/books/novel.epub' },
    new Blob(['typeset-pdf']),
    null,
    { src: new Blob(['epub-src']), srcName: 'novel.epub', map: [] },
  );

  const snap = dump(fake, 'folio-library');
  assert.ok(snap.files['legacy-1'], 'legacy PDF stored in files');
  assert.ok(snap.files['epub-1'], 'typeset EPUB stored in files');

  let invokeCalls = 0;
  await withTauriMock(
    async () => {
      invokeCalls++;
      throw new Error('should not invoke disk read for IndexedDB-backed books');
    },
    async () => {
      assert.equal(await (await store.getFile('legacy-1')).text(), 'legacy-pdf');
      assert.equal(await (await store.getFile('epub-1')).text(), 'typeset-pdf');
      assert.equal(invokeCalls, 0);
    },
  );
});

test('store.js: getLinkedFolders / putLinkedFolders persist cleanly and relinking preserves marks & bookmarks', async () => {
  fakeIDB();
  fakeStorage({});
  const store = await fresh(storeUrl, ++storeLoadSeq);

  assert.deepEqual(await store.getLinkedFolders(), {});

  const mapping = {
    'shelf-1': { path: '/Users/me/Books', lastSyncAt: 1700000000000 },
    'shelf-2': { path: 'D:\\Papers', lastSyncAt: 1700000005000 },
  };
  await store.putLinkedFolders(mapping);
  assert.deepEqual(await store.getLinkedFolders(), mapping);

  // Relink contract: marks, bookmarks, and spread survive missing -> relinked transition
  const book = {
    id: 'relink-1',
    title: 'Annotated Paper',
    pages: 30,
    externalPath: '/old/path/paper.pdf',
    linked: true,
    missing: true,
    spread: 6,
    bookmarks: [2, 11],
  };
  await store.addBook(book, null, null);
  await store.putMarks('relink-1', 4, [{ kind: 'pen', pts: [0, 0, 10, 10] }]);

  // Relink to new path
  book.externalPath = '/new/path/paper-renamed.pdf';
  book.missing = false;
  await store.putBook(book);

  const reloaded = await store.getBook('relink-1');
  assert.equal(reloaded.externalPath, '/new/path/paper-renamed.pdf');
  assert.equal(reloaded.missing, false);
  assert.equal(reloaded.spread, 6);
  assert.deepEqual(reloaded.bookmarks, [2, 11]);
  assert.deepEqual(await store.getMarks('relink-1'), new Map([[4, [{ kind: 'pen', pts: [0, 0, 10, 10] }]]]));

  await withTauriMock(
    async (_cmd, { filePath }) => {
      assert.equal(filePath, '/new/path/paper-renamed.pdf');
      return new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);
    },
    async () => {
      const blob = await store.getFile('relink-1');
      assert.equal(await blob.text(), '%PDF-');
    },
  );
});

// ------------------------------------------------------------------ 3. Path-first dedup in library.js

test('library.js: importFiles skips already-linked paths BEFORE reading bytes or calling loadFile', async () => {
  fakeIDB();
  fakeStorage({});
  const { importFiles } = await import(new URL('../web/js/library.js', import.meta.url).href);

  let loadFileCalls = 0;
  let arrayBufferCalls = 0;

  const existing = [
    {
      id: 'existing-win',
      title: 'Already On Shelf',
      externalPath: 'C:\\Books\\Algebra.pdf',
      fingerprint: 'fp-1:100',
    },
  ];

  // 1) Lazy stub matching existing Windows path in normalized POSIX form
  const lazyStub = {
    name: 'Algebra.pdf',
    externalPath: 'c:/books/algebra.pdf',
    async loadFile() {
      loadFileCalls++;
      throw new Error('loadFile must NOT be called for path-matched duplicate');
    },
  };

  // 2) Standard file-like object matching existing path
  const fileLike = {
    name: 'Algebra.pdf',
    type: 'application/pdf',
    externalPath: 'C:\\Books\\Algebra.pdf/',
    async arrayBuffer() {
      arrayBufferCalls++;
      throw new Error('arrayBuffer must NOT be called for path-matched duplicate');
    },
  };

  const res = await importFiles([lazyStub, fileLike], existing);
  assert.equal(loadFileCalls, 0, 'lazyStub.loadFile was never invoked');
  assert.equal(arrayBufferCalls, 0, 'fileLike.arrayBuffer was never invoked');
  assert.equal(res.added.length, 0);
  assert.equal(res.failed.length, 0);
  assert.equal(res.skipped.length, 2);
  assert.equal(res.known.length, 2);
  assert.equal(res.known[0].meta.id, 'existing-win');
  assert.equal(res.known[0].externalPath, 'c:/books/algebra.pdf');
  assert.equal(res.known[1].meta.id, 'existing-win');
  assert.equal(res.known[1].externalPath, 'C:\\Books\\Algebra.pdf/');
});

test('library.js: importFiles exposes externalPath on fingerprint-matched res.known entries for rename auto-relink', async () => {
  fakeIDB();
  fakeStorage({});
  const { importFiles } = await import(new URL('../web/js/library.js', import.meta.url).href);

  // Build a deterministic dummy PDF buffer and compute its printOf-compatible fingerprint:
  // printOf uses size + sha256(first 64k + last 64k), so let's import once via a mock or check contract + path mismatch
  const libraryJs = fs.readFileSync(path.join(webDir, 'js/library.js'), 'utf8');
  const alreadyMatches = libraryJs.match(/already\.push\(\{[^}]+\}\)/g) || [];
  assert.ok(alreadyMatches.length >= 3, 'all already.push sites present');
  for (const m of alreadyMatches) {
    assert.match(m, /externalPath:\s*extPath/, `expected externalPath on ${m}`);
  }
});

// ------------------------------------------------------------------ 4. Integration & 60fps contracts

test('main.js, reader.js, and ui-panel.js honor hybrid linked-library, non-destructive missing, and 60fps contracts', () => {
  const mainJs = fs.readFileSync(path.join(webDir, 'js/main.js'), 'utf8');
  const readerJs = fs.readFileSync(path.join(webDir, 'js/reader.js'), 'utf8');
  const uiPanelJs = fs.readFileSync(path.join(webDir, 'js/ui-panel.js'), 'utf8');
  const libraryJs = fs.readFileSync(path.join(webDir, 'js/library.js'), 'utf8');

  // Startup sync is deferred (never blocks initial render / 3D motion)
  assert.match(mainJs, /setTimeout\(\(\)\s*=>\s*\{[\s\S]*?syncAllLinkedFolders\(\)/);
  assert.match(mainJs, /requestIdleCallback/);

  // Multi-file loops yield to frame to preserve 60fps motion
  assert.match(libraryJs, /await yieldToFrame\(\)/);
  assert.match(mainJs, /await yieldToFrame\(\)/);

  // Path-first folder import filters known paths before readDesktopFile / read_file_bytes
  assert.match(mainJs, /knownByPath\.get\(normalizePath\(p\)\)/);
  assert.match(mainJs, /registerLinkedFolder/);

  // Tauri native drag-drop path capture is wired and guarded
  assert.match(mainJs, /onDragDropEvent/);
  assert.match(mainJs, /tauri:\/\/drag-drop/);

  // saveExternalToLibrary links desktop PDFs without copying bytes
  assert.match(mainJs, /await store\.addBook\(saved,\s*null,\s*null\)/);

  // syncLinkedFolder marks missing books without auto-trashing (no .gone or deleteBook inside syncLinkedFolder)
  const syncBlock = mainJs.slice(mainJs.indexOf('async syncLinkedFolder('), mainJs.indexOf('async syncAllLinkedFolders('));
  assert.match(syncBlock, /m\.missing = true/);
  assert.match(syncBlock, /m\.missing = false/);
  assert.doesNotMatch(syncBlock, /\.gone\s*=/);
  assert.doesNotMatch(syncBlock, /deleteBook\(/);
  assert.doesNotMatch(syncBlock, /removeBook\(/);

  // Reader handles FILE_MISSING cleanly via abortOpen + onBookFileMissing
  assert.match(readerJs, /isFileMissingError\(err\)/);
  assert.match(readerJs, /this\.abortOpen\(\)/);
  assert.match(readerJs, /app\.onBookFileMissing/);

  // UI panel exposes Sync, Unlink folder, Missing badge, and Locate file… relink controls
  assert.match(uiPanelJs, /data-act="sync-folder"/);
  assert.match(uiPanelJs, /data-act="unlink-folder"/);
  assert.match(uiPanelJs, /badge-missing/);
  assert.match(uiPanelJs, /data-act="relink"/);
  assert.match(uiPanelJs, /Locate file…/);
});

test('bugfix contracts: right-click opens About this book without opening reader, and Locate file… is visible in details, index, and shelf panel', () => {
  const mainJs = fs.readFileSync(path.join(webDir, 'js/main.js'), 'utf8');
  const bookcaseJs = fs.readFileSync(path.join(webDir, 'js/bookcase.js'), 'utf8');
  const uiPanelJs = fs.readFileSync(path.join(webDir, 'js/ui-panel.js'), 'utf8');

  // Right-click (button === 2) is ignored by pointer down/up in main.js and bookcase.js
  assert.match(mainJs, /c\.addEventListener\('contextmenu',\s*\(e\)\s*=>\s*this\.onContextMenu\(e\)\)/);
  const ctxBlock = mainJs.slice(mainJs.indexOf('onContextMenu(e) {'), mainJs.indexOf('onPointerDown(e) {'));
  assert.match(ctxBlock, /e\.preventDefault\(\)/);
  assert.match(ctxBlock, /this\.ui\.openDetails\(meta\)/);
  assert.doesNotMatch(ctxBlock, /openBook\(|reader\.open\(/);

  const ptrDownBlock = mainJs.slice(mainJs.indexOf('onPointerDown(e) {'), mainJs.indexOf('onPointerDown(e) {') + 120);
  const ptrUpBlock = mainJs.slice(mainJs.indexOf('onPointerUp(e) {'), mainJs.indexOf('onPointerUp(e) {') + 120);
  assert.match(ptrDownBlock, /if \(e\.button === 2\) return;/);
  assert.match(ptrUpBlock, /if \(e\.button === 2\) return;/);

  const bcDownBlock = bookcaseJs.slice(bookcaseJs.indexOf('down(e) {'), bookcaseJs.indexOf('down(e) {') + 120);
  const bcUpBlock = bookcaseJs.slice(bookcaseJs.indexOf('up(e) {'), bookcaseJs.indexOf('up(e) {') + 120);
  assert.match(bcDownBlock, /if \(e\.button === 2\) return;/);
  assert.match(bcUpBlock, /if \(e\.button === 2\) return;/);

  // onBookFileMissing defers openDetails via rAF and PanelUI guards light-dismiss for 80ms
  const missingDefIdx = mainJs.indexOf('  onBookFileMissing(');
  const missingHandler = mainJs.slice(missingDefIdx, missingDefIdx + 500);
  assert.match(missingHandler, /requestAnimationFrame\(\(\)\s*=>\s*\{[\s\S]*?this\.ui\.openDetails\(target/);
  assert.match(uiPanelJs, /performance\.now\(\)\s*-\s*\(this\._panelOpenedAt \|\| 0\)\s*<\s*80/);

  // Locate file… controls in all three views:
  // 1) Details panel: missing banner (data-act="relink") + subtle path relink (data-act="relink-path")
  assert.match(uiPanelJs, /data-act="relink"/);
  assert.match(uiPanelJs, /data-act="relink-path"/);
  // 2) Index panel: direct Locate… button next to Missing badge
  const indexBlock = uiPanelJs.slice(uiPanelJs.indexOf('  openIndex() {'), uiPanelJs.indexOf('  openShelfPanel(row) {'));
  assert.match(indexBlock, /class="btn-locate" data-relink-id=/);
  assert.match(indexBlock, /e\.target\.closest\('\[data-relink-id\]'\)/);
  // 3) Shelf panel: Missing files section with Locate… buttons
  const shelfDefIdx = uiPanelJs.indexOf('  openShelfPanel(row) {');
  const shelfPanelBlock = uiPanelJs.slice(shelfDefIdx, shelfDefIdx + 6500);
  assert.match(shelfPanelBlock, /class="shelf-missing"><h3>Missing files<\/h3>/);
  assert.match(shelfPanelBlock, /\.shelf-missing \[data-relink-id\]/);
});

test('bugfix contracts: auto-relink on rename in linked folder, desktop pickFiles with externalPath, and reader clean error handling', () => {
  const mainJs = fs.readFileSync(path.join(webDir, 'js/main.js'), 'utf8');
  const readerJs = fs.readFileSync(path.join(webDir, 'js/reader.js'), 'utf8');

  // Auto-relink renamed/restored missing books inside syncLinkedFolder + throttled focus sync
  const syncBlock = mainJs.slice(mainJs.indexOf('async syncLinkedFolder('), mainJs.indexOf('async syncAllLinkedFolders('));
  assert.match(syncBlock, /meta\.missing === true/);
  assert.match(syncBlock, /meta\.externalPath = filePath/);
  assert.match(syncBlock, /meta\.linked = true/);
  assert.match(syncBlock, /meta\.missing = false/);
  assert.match(mainJs, /window\.addEventListener\('focus',[\s\S]*?syncAllLinkedFolders\(\)/);

  // Desktop pickFiles uses Tauri dialog.open + readDesktopFile (preserving externalPath) and restores missing matches
  const pickBlock = mainJs.slice(mainJs.indexOf('async pickFiles() {'), mainJs.indexOf('async pickFiles() {') + 2200);
  assert.match(pickBlock, /window\.__TAURI__\?\.dialog\?\.open/);
  assert.match(pickBlock, /this\.readDesktopFile\(filePath\)/);
  assert.match(pickBlock, /knownByPath\.get\(normalizePath\(filePath\)\)/);
  assert.match(pickBlock, /existing\.missing = false/);
  assert.match(pickBlock, /await store\.putBooks\(restored\)/);

  // Reader clean error handling: listKept guarded, fallbackPath passed, abortOpen on non-FILE_MISSING, null-guarded finishClose
  assert.match(readerJs, /this\.listKept\(\)[\s\S]*?\.catch\(\(\)\s*=>\s*\{\}\)/);
  assert.match(readerJs, /store\.getFile\(this\.meta\.id,\s*this\.meta && this\.meta\.externalPath\)/);
  assert.match(readerJs, /app\.onBookRestored/);
  const catchBlock = readerJs.slice(readerJs.indexOf('isFileMissingError(err)'), readerJs.indexOf('isFileMissingError(err)') + 700);
  assert.match(catchBlock, /this\.abortOpen\(\);\s*app\.ui\.toast\(/);
  const finishCloseBlock = readerJs.slice(readerJs.indexOf('finishClose(again = false)'), readerJs.indexOf('finishClose(again = false)') + 1500);
  assert.match(finishCloseBlock, /this\.closeup && this\.closeup\.clear\(\)/);
  assert.match(finishCloseBlock, /if \(this\.model\)/);
  assert.match(finishCloseBlock, /this\.ink && this\.ink\.dispose\(\)/);
});
