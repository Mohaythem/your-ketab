// IndexedDB persistence. Everything stays on the device: PDF bytes, covers, reading position, annotations.
//
// stores
//   books  { id, title, author, pages, aspect, size, fileName, addedAt, openedAt, spread (leaves on the left), from, cut (leaves.js), bookmarks[], look{}, outline?,
//            shelf?, shelfName? (one of your shelves), order? (your own order) }
//   files  { id, blob, src?, srcName?, map? } — the PDF; for a book made here (textbook.js) also the text or EPUB it was made
//            from, and where each line of it went
//   covers { id, blob }                 — JPEG of page 1, rendered once at import; under "<id>|own" a picture you chose yourself; under "|<name>"
//            { id, note }: something small to be kept safely (your shelves)
//   marks  { key:"<id>|<page>", bookId, page, strokes[] }

import { carryFiles, carryLibrary, forget, LIBRARY_STORES, oldFile } from './legacy.js';
import { createFileMissingError, isDesktopLinkedEnv } from './linked-folders.js';
import { drop } from './pagestore.js';
import { drop as dropText } from './textstore.js';

const DB_NAME = 'folio-library';
const DB_VERSION = 1;
let dbp = null;
let copying = Promise.resolve(); // the books' files being carried over behind the library (legacy.js)

/** When the books' files kept under the old name have all been copied (the library itself is up before that). */
export const copied = () => copying;

function open() {
  if (dbp) return dbp;
  // (what an earlier version kept under another name is carried over before anything reads it: the library's own
  // records first, which is quick, and the books' files after, which is not: see legacy.js)
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('books')) db.createObjectStore('books', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('covers')) db.createObjectStore('covers', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('marks')) {
        const s = db.createObjectStore('marks', { keyPath: 'key' });
        s.createIndex('bookId', 'bookId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      // a newer version of the database (from a newer Folio) still opens, at its own version
      if (req.error && req.error.name === 'VersionError') {
        const again = indexedDB.open(DB_NAME);
        again.onsuccess = () => resolve(again.result);
        again.onerror = () => reject(again.error);
      } else reject(req.error);
    };
  })
    .then((db) => carryLibrary(db, LIBRARY_STORES))
    .then((db) => {
      // (the books' files are copied behind the library, not in front of it: the room is up while they come)
      copying = carryFiles(db).catch(() => {});
      return db;
    });
  return dbp;
}

function tx(storeNames, mode, fn) {
  return open().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction(storeNames, mode);
        let result;
        Promise.resolve(fn(t)).then((r) => (result = r));
        t.oncomplete = () => resolve(result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error || new Error('transaction aborted'));
      }),
  );
}

const reqP = (req) =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

export async function persist() {
  try {
    if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist();
  } catch {}
  return false;
}

const allBooks = () => tx(['books'], 'readonly', (t) => reqP(t.objectStore('books').getAll()));

export const listBooks = () => allBooks().then((all) => all.filter((m) => !m.gone));

/** Read a single book record by id. */
export function getBook(id) {
  return tx(['books'], 'readonly', (t) => reqP(t.objectStore('books').get(id)));
}

/** Books that were removed (meta.gone: when), and are kept for as long as that can be taken back. */
export const goneBooks = () => allBooks().then((all) => all.filter((m) => m.gone));

// (`commit`: written even if the app is closed the next moment)
const commit = (t) => t.commit && t.commit();

export function putBook(book) {
  if (book.lent) return Promise.resolve(); // (the lexicon stands on no shelf)
  return tx(['books'], 'readwrite', (t) => {
    t.objectStore('books').put(book);
    commit(t);
  });
}

/** Save several books in one transaction. */
export function putBooks(books) {
  if (!books.length) return Promise.resolve();
  return tx(['books'], 'readwrite', (t) => {
    const s = t.objectStore('books');
    for (const b of books) if (!b.lent) s.put(b);
    commit(t);
  });
}

/** made: { src, srcName, map }, for a book made here. */
export async function addBook(book, fileBlob, coverBlob, made = null) {
  const storeFile = fileBlob != null || Boolean(made);
  const stores = storeFile ? ['books', 'files', 'covers'] : ['books', 'covers'];
  const add = () =>
    tx(stores, 'readwrite', (t) => {
      t.objectStore('books').put(book);
      if (storeFile) t.objectStore('files').put({ id: book.id, blob: fileBlob, ...(made || {}) });
      if (coverBlob) t.objectStore('covers').put({ id: book.id, blob: coverBlob });
      commit(t);
    });
  try {
    return await add();
  } catch (err) {
    // no room left: what lies in the bin makes some
    const gone = err && err.name === 'QuotaExceededError' ? await goneBooks() : [];
    if (!gone.length) throw err;
    for (const m of gone) await deleteBook(m.id);
    return add();
  }
}

/** A file that is no book of the shelf's (a dictionary's). */
export function putFile(id, blob) {
  return tx(['files'], 'readwrite', (t) => void t.objectStore('files').put({ id, blob }));
}

/** The names of the files that begin so (the dictionaries'). */
export function fileKeys(prefix) {
  return tx(['files'], 'readonly', (t) => reqP(t.objectStore('files').getAllKeys(IDBKeyRange.bound(prefix, prefix + '\uffff'))));
}
export function dropFiles(prefix) {
  return tx(['files'], 'readwrite', (t) => void t.objectStore('files').delete(IDBKeyRange.bound(prefix, prefix + '\uffff')));
}

export async function getFile(id, fallbackPath = null) {
  const r = await tx(['files'], 'readonly', (t) => reqP(t.objectStore('files').get(id)));
  const blob = (r && r.blob) || (await oldFile(id))?.blob || undefined; // (one still being copied: read where it was kept)
  if (blob) return blob;

  const book = await getBook(id);
  const filePath = (book && book.externalPath) || fallbackPath || null;
  if (filePath && isDesktopLinkedEnv()) {
    try {
      const raw = await window.__TAURI__.core.invoke('read_file_bytes', { filePath });
      if (raw == null) throw new Error('Empty file response');
      let bytes;
      if (raw instanceof Uint8Array) bytes = raw;
      else if (raw instanceof ArrayBuffer) bytes = new Uint8Array(raw);
      else if (ArrayBuffer.isView(raw)) bytes = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
      else if (Array.isArray(raw)) bytes = new Uint8Array(raw);
      else throw new Error('Unexpected file response type');
      if (bytes.byteLength === 0) throw new Error('Empty file response');
      return new Blob([bytes], { type: 'application/pdf' });
    } catch (err) {
      throw createFileMissingError(filePath, err);
    }
  }
  return undefined;
}

/** … with what it was made from, if it was made here. */
export function getMade(id) {
  return tx(['files'], 'readonly', (t) => reqP(t.objectStore('files').get(id)))
    .then(async (r) => r || (await oldFile(id))); // (one still being copied: read where it was kept)
}

/** The same book, set anew: its PDF, its places and all its marks (Map(page → strokes), or null: as they are) at once. */
export async function resetBook(book, fileBlob, made, marks = null, coverBlob = null) {
  drop(book.id);
  dropText(book.id);
  const keys = marks
    ? await tx(['marks'], 'readonly', (t) => reqP(t.objectStore('marks').index('bookId').getAllKeys(IDBKeyRange.only(book.id))))
    : [];
  await tx(['books', 'files', 'covers', 'marks'], 'readwrite', (t) => {
    t.objectStore('books').put(book);
    t.objectStore('files').put({ id: book.id, blob: fileBlob, ...made });
    if (coverBlob) t.objectStore('covers').put({ id: book.id, blob: coverBlob });
    const m = t.objectStore('marks');
    for (const k of keys) m.delete(k);
    if (marks) for (const [page, strokes] of marks) if (strokes.length) m.put({ key: `${book.id}|${page}`, bookId: book.id, page, strokes });
    commit(t);
  });
  if (marks) await forget([['marks', marksOf(book.id)]]); // (not brought back from the old library, legacy.js)
}

const marksOf = (id) => IDBKeyRange.bound(`${id}|`, `${id}|\uffff`);

/** The same PDF, read from its other end: its places, and its marks for the pages as they are called now. */
export async function turnBook(book, marks) {
  drop(book.id);
  dropText(book.id);
  const keys = await tx(['marks'], 'readonly', (t) => reqP(t.objectStore('marks').index('bookId').getAllKeys(IDBKeyRange.only(book.id))));
  await tx(['books', 'marks'], 'readwrite', (t) => {
    t.objectStore('books').put(book);
    const m = t.objectStore('marks');
    for (const k of keys) m.delete(k);
    for (const [page, strokes] of marks) if (strokes.length) m.put({ key: `${book.id}|${page}`, bookId: book.id, page, strokes });
    commit(t);
  });
  await forget([['marks', marksOf(book.id)]]); // (not brought back from the old library, legacy.js)
}

export function getCover(id) {
  return tx(['covers'], 'readonly', (t) => reqP(t.objectStore('covers').get(id))).then((r) => r && r.blob);
}

/** Something small, kept at once: what is only in localStorage may be lost when the app is closed a moment later. */
export function putNote(name, note) {
  return tx(['covers'], 'readwrite', (t) => {
    t.objectStore('covers').put({ id: `|${name}`, note });
    commit(t);
  });
}
export async function getNote(name) {
  const r = await tx(['covers'], 'readonly', (t) => reqP(t.objectStore('covers').get(`|${name}`)));
  return r ? r.note : null;
}

/** Map of linked folders keyed by shelfId: { [shelfId]: { path, lastSyncAt? } }. */
export async function getLinkedFolders() {
  const saved = await getNote('linkedFolders');
  return saved && typeof saved === 'object' ? saved : {};
}

/** Persist the linked folders map. */
export function putLinkedFolders(map) {
  return putNote('linkedFolders', map || {});
}

/** The picture you put on a book yourself. */
export const getOwnCover = (id) => getCover(`${id}|own`);
export function putOwnCover(id, blob) {
  return tx(['covers'], 'readwrite', (t) => {
    t.objectStore('covers').put({ id: `${id}|own`, blob });
    commit(t);
  });
}

export async function deleteBook(id) {
  drop(id);
  dropText(id);
  const keys = await tx(['marks'], 'readonly', (t) =>
    reqP(t.objectStore('marks').index('bookId').getAllKeys(IDBKeyRange.only(id))),
  );
  await tx(['books', 'files', 'covers', 'marks'], 'readwrite', (t) => {
    t.objectStore('books').delete(id);
    t.objectStore('files').delete(id);
    t.objectStore('covers').delete(id);
    t.objectStore('covers').delete(`${id}|own`);
    const m = t.objectStore('marks');
    for (const k of keys) m.delete(k);
  });
  // (deleted here, deleted in the old library too, or it would be brought back as missing; legacy.js)
  await forget([
    ['books', id],
    ['files', id],
    ['covers', id],
    ['marks', marksOf(id)],
  ]);
}

export async function getMarks(bookId) {
  const rows = await tx(['marks'], 'readonly', (t) =>
    reqP(t.objectStore('marks').index('bookId').getAll(IDBKeyRange.only(bookId))),
  );
  const map = new Map();
  for (const r of rows) if (r.strokes && r.strokes.length) map.set(r.page, r.strokes);
  return map;
}

export function putMarks(bookId, page, strokes) {
  const key = `${bookId}|${page}`;
  return tx(['marks'], 'readwrite', (t) => {
    const s = t.objectStore('marks');
    if (!strokes || !strokes.length) s.delete(key);
    else s.put({ key, bookId, page, strokes });
    commit(t);
  }).then(() => (strokes && strokes.length ? undefined : forget([['marks', key]]))); // (erased here: erased there too)
}

/** How many pages of each book carry marks: Map(bookId → count). Keys only, so it stays cheap. */
export async function countMarks() {
  const keys = await tx(['marks'], 'readonly', (t) => reqP(t.objectStore('marks').getAllKeys()));
  const out = new Map();
  for (const k of keys) {
    const id = String(k).split('|')[0];
    out.set(id, (out.get(id) || 0) + 1);
  }
  return out;
}
