// What was kept while the app went by another name ("sparrr": settings in localStorage, the library and its pages and
// texts in IndexedDB, the look of books set here, the mark inside a backup) is read under the names it has now, and what
// is missing is added. Nothing of the old is given up to make the new — only what is deleted here is deleted there too,
// so that it is not brought back as missing. This is the one module that knows that name.

const OLD = 'sparrr';
const FROM = OLD + '.';
const NOW = 'folio.';
const OLD_LIBRARY = OLD + '-library';
const OLD_PAGES = OLD + '-pages';
const OLD_TEXT = OLD + '-text';
const BATCH = 25; // (small enough that the bar at the foot of the screen moves with the work, not in leaps)
const FILE_BATCH = 10; // (a book's file can be hundreds of megabytes: a few at a time, never all of them at once)
/** The records that make the library itself: small, and read before the room is shown. */
export const LIBRARY_STORES = ['books', 'covers', 'marks'];
/** The books' own files: what takes the time, copied once the library is already in place. */
export const FILE_STORES = ['files'];
const TRANSIENT = /^folio\.(hint\.|test)/; // not worth carrying in a backup

// ------------------------------------------------------------------ settings
// Once, here, before any module reads a setting (main.js imports this one first): every old key is put under its new
// name, unless that one is taken already (a setting saved since is the newer one).
try {
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k || !k.startsWith(FROM)) continue;
    const to = NOW + k.slice(FROM.length);
    if (localStorage.getItem(to) === null) localStorage.setItem(to, localStorage.getItem(k));
  }
} catch {}

/** Whether a key is a setting worth carrying in a backup, as it is kept now. */
export const isSetting = (k) => k.startsWith(NOW) && !TRANSIENT.test(k);

/** A setting as a backup has it, under the name it is kept under now; null if it is none. */
export function settingFrom(k) {
  if (k.startsWith(NOW)) return isSetting(k) ? k : null;
  return k.startsWith(FROM) ? settingFrom(NOW + k.slice(FROM.length)) : null;
}

/** Whether what was opened is a library of this app, by the name it called itself when it was made. */
export const isLibrary = (lib) => !!(lib && (lib.folio || lib[OLD]));

/** A book's look as it was set under the old name, under the names it has now. Whether anything changed. */
export function fixLook(look) {
  if (!look || typeof look !== 'object') return false;
  let changed = false;
  if (look.head === OLD) {
    look.head = 'folio';
    changed = true;
  }
  const lining = OLD + 'Lining';
  if (lining in look) {
    if (!('folioLining' in look)) look.folioLining = look[lining];
    delete look[lining];
    changed = true;
  }
  return changed;
}

// ------------------------------------------------------------------ what is kept in databases
const settled = (req) =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
const opened = new Map(); // old database → Promise<IDBDatabase | null>, kept open for as long as the page lives

/** A database an earlier version kept, if there is one; null if there is not, or it cannot be told. */
export function oldDatabase(name) {
  if (!opened.has(name)) {
    opened.set(
      name,
      Promise.resolve(indexedDB.databases ? indexedDB.databases() : null)
        .then((all) => {
          if (all && !all.some((d) => d.name === name)) return null;
          const req = indexedDB.open(name);
          req.onupgradeneeded = () => req.transaction.abort(); // (not there before: it is not made now either)
          return settled(req);
        })
        .then((db) => {
          if (db && !db.objectStoreNames.length) db.close(); // (opened to look, and empty: nothing is kept in it)
          return db && db.objectStoreNames.length ? db : null;
        })
        .catch(() => null),
    );
  }
  return opened.get(name);
}

const keysOf = (db, store) => settled(db.transaction(store, 'readonly').objectStore(store).getAllKeys());
// (a list of keys is not a query a browser answers: each is asked for by itself, all in one transaction)
function rowsOf(db, store, keys) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, 'readonly');
    const s = t.objectStore(store);
    const rows = [];
    for (const k of keys) {
      const q = s.get(k);
      q.onsuccess = () => q.result && rows.push(q.result);
    }
    t.oncomplete = () => resolve(rows);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('aborted'));
  });
}
function put(db, store, rows) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, 'readwrite');
    const s = t.objectStore(store);
    for (const r of rows) s.put(r);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('aborted'));
  });
}

let told = null;
/** `fn(done, total)` as records are carried over. */
export const onCarry = (fn) => (told = fn);

/**
 * Into the library as it is kept now, whatever an earlier version has that it lacks: every record of the old library
 * whose key the new one doesn't have. So nothing newer is written over, a run that was cut short goes on where it
 * stopped, a second run adds nothing, and books added by an older version since turn up too. → the database to use:
 * the new one; or, with nothing in it yet and the old one not to be read in time, the old one itself, so that the
 * library is never seen empty.
 */
export async function carryLibrary(db, stores = [...LIBRARY_STORES, ...FILE_STORES]) {
  const old = await oldDatabase(OLD_LIBRARY);
  if (!old) return db;
  let empty = true;
  try {
    empty = (await settled(db.transaction('books', 'readonly').objectStore('books').count())) === 0;
    const missing = [];
    for (const s of stores) {
      if (!old.objectStoreNames.contains(s) || !db.objectStoreNames.contains(s)) continue;
      const have = new Set(await keysOf(db, s));
      for (const k of await keysOf(old, s)) if (!have.has(k)) missing.push([s, k]);
    }
    // (how much there is to copy is known before the copying: the bar can show it from the first moment, not from
    // the end of the first batch)
    if (missing.length && told) told(0, missing.length);
    for (let i = 0; i < missing.length; i += BATCH) {
      const part = missing.slice(i, i + BATCH);
      const by = new Map();
      for (const [s, k] of part) {
        if (!by.has(s)) by.set(s, []);
        by.get(s).push(k);
      }
      for (const [s, keys] of by) await put(db, s, await rowsOf(old, s, keys));
      if (told) told(Math.min(i + BATCH, missing.length), missing.length);
    }
  } catch (e) {
    if (!empty) return db; // (what is here stays; the rest comes when it can be read)
    console.warn('The library from before is read as it is: its copy could not be made.', e);
    db.close();
    return old;
  }
  return db;
}

/**
 * The books' files, carried over behind the library (which is already in place when this runs), a few at a time. A file
 * that has not been copied yet is read where it was kept (oldFile), so a book opens while its copy is still to come.
 */
export async function carryFiles(db, told) {
  const old = await oldDatabase(OLD_LIBRARY);
  if (!old || !old.objectStoreNames.contains('files') || !db.objectStoreNames.contains('files')) return;
  try {
    const have = new Set(await keysOf(db, 'files'));
    const missing = (await keysOf(old, 'files')).filter((k) => !have.has(k));
    for (let i = 0; i < missing.length; i += FILE_BATCH) {
      await put(db, 'files', await rowsOf(old, 'files', missing.slice(i, i + FILE_BATCH)));
      if (told) told(Math.min(i + FILE_BATCH, missing.length), missing.length);
    }
  } catch (e) {
    console.warn('A book kept before could not be copied; it is read where it was kept.', e);
  }
}

/** A book's file as an earlier version kept it, for a copy that has not reached it yet; null if there is none. */
export async function oldFile(id) {
  const db = await oldDatabase(OLD_LIBRARY);
  if (!db || !db.objectStoreNames.contains('files')) return null;
  return settled(db.transaction('files', 'readonly').objectStore('files').get(id)).catch(() => null);
}

function gone(db, store, keys) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, 'readwrite');
    const s = t.objectStore(store);
    for (const k of keys) s.delete(k);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('aborted'));
  });
}

/**
 * Rows deleted from the library as it is kept now (`[store, key]` each) are deleted from the old one as well, so that
 * the next time the library is carried over they are not found missing and brought back.
 */
export async function forget(rows) {
  try {
    const db = await oldDatabase(OLD_LIBRARY);
    if (!db) return;
    const by = new Map();
    for (const [s, k] of rows) {
      if (!db.objectStoreNames.contains(s)) continue;
      if (!by.has(s)) by.set(s, []);
      by.get(s).push(k);
    }
    for (const [s, keys] of by) await gone(db, s, keys);
  } catch (e) {
    // (what was deleted here stays deleted here; there it is skipped when this library is carried over again is for
    // the one who looks after it to see)
    console.warn('Could not delete from the library kept under the old name.', e);
  }
}

// ------------------------------------------------------------------ pages and texts, as they were kept
// Neither is copied: both are only what could be made again, and what is not here yet is simply read from there. A book
// dropped here is dropped from there too (its pages could be made anew, and a picture of the old ones would be wrong).
const one = async (name, store, key) => {
  const db = await oldDatabase(name);
  if (!db || !db.objectStoreNames.contains(store)) return null;
  return settled(db.transaction(store, 'readonly').objectStore(store).get(key));
};
const all = async (name, store, query, keys) => {
  const db = await oldDatabase(name);
  if (!db || !db.objectStoreNames.contains(store)) return [];
  const s = db.transaction(store, 'readonly').objectStore(store);
  return settled(keys ? s.getAllKeys(query) : s.getAll(query));
};

/** A page's picture kept before, by any of the keys it may have had; null if there is none. */
export async function oldPage(keys) {
  for (const k of keys) {
    const rec = await one(OLD_PAGES, 'pages', k).catch(() => null);
    if (rec) return rec;
  }
  return null;
}
export const oldPageKeys = (query) => all(OLD_PAGES, 'pages', query, true).catch(() => []);
export const oldText = (id) => one(OLD_TEXT, 'text', id).catch(() => null);
export const oldThumbs = (query) => all(OLD_TEXT, 'thumbs', query, false).catch(() => []);

/** A book's pages, as they were kept: gone. */
export async function forgetPages(book) {
  const db = await oldDatabase(OLD_PAGES);
  if (db && db.objectStoreNames.contains('pages')) await gone(db, 'pages', [IDBKeyRange.bound(`${book}|`, `${book}|\uffff`)]);
}
/** A book's words and small pictures, as they were kept: gone. */
export async function forgetText(id) {
  const db = await oldDatabase(OLD_TEXT);
  if (!db) return;
  if (db.objectStoreNames.contains('text')) await gone(db, 'text', [id]);
  if (db.objectStoreNames.contains('thumbs')) await gone(db, 'thumbs', [IDBKeyRange.bound(`${id}|`, `${id}|\uffff`)]);
}
