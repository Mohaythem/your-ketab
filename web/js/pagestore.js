// Pages that take long to prepare (a scan's: unpacking one can take a second), kept as pictures once they are done, so
// that a book you know opens at once. In a store of its own: nothing here that couldn't be made again, so when anything
// goes wrong it just isn't there. What an earlier version kept under another name is read from there (legacy.js).

import { forgetPages, oldPage, oldPageKeys } from './legacy.js';

const NAME = 'folio-pages';
const LIMIT = 500e6; // all of them together (bytes): the ones longest unused go first
let dbp = null;

function open() {
  return (dbp ||= new Promise((resolve, reject) => {
    const req = indexedDB.open(NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('pages', { keyPath: 'key' }).createIndex('at', 'at');
    req.onsuccess = () => resolve(req.result);
    req.onerror = req.onblocked = () => reject(req.error || new Error('blocked'));
  }));
}
const done = (req) =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
const pages = async (mode) => (await open()).transaction('pages', mode).objectStore('pages');
const of = (book, page = '') => IDBKeyRange.bound(`${book}|${page}`, `${book}|${page}\uffff`);

// A key: book | page | how high | how its type was printed (press.js; NONE: there is no type on it). Those kept before that
// was done lack the last part.
const NONE = '-';

/** What there is of a book: Map(page → how many pixels high). press: how its type is printed now; older: those of old will do. */
export async function list(book, press = '', older = true) {
  try {
    const range = of(book);
    // (those kept before first, so that of a page made since, the newer one is what is listed)
    const keys = [...new Set([...(await oldPageKeys(range)), ...(await done((await pages('readonly')).getAllKeys(range)))])];
    const good = keys.map((k) => k.split('|').slice(1)).filter(([, , p]) => (p === undefined ? older : p === NONE || p === press));
    return new Map(good.map(([n, h]) => [+n, +h]));
  } catch {
    return new Map();
  }
}

/** One page's picture: { blob, typed: there is type on it }, or null. */
export async function get(book, page, h, press = '') {
  try {
    const s = await pages('readwrite');
    let rec = null;
    const tried = [];
    for (const end of ['|' + NONE, '|' + press, '']) {
      const key = `${book}|${page}|${h}${end}`;
      tried.push(key);
      if (!rec) rec = await done(s.get(key));
    }
    if (!rec) rec = await oldPage(tried); // (kept before: it stays there as it is, and is not touched)
    else if (Date.now() - rec.at > 864e5) s.put({ ...rec, at: Date.now() });
    if (!rec) return null;
    return { blob: rec.blob, typed: !rec.key.endsWith('|' + NONE) && rec.key.split('|').length > 3 };
  } catch {
    return null;
  }
}

/** Keep a page's picture, instead of a smaller one there may be. */
export async function put(book, page, h, blob, press = null) {
  try {
    const s = await pages('readwrite');
    s.delete(of(book, page + '|'));
    await done(s.put({ key: `${book}|${page}|${h}|${press === null ? NONE : press}`, at: Date.now(), size: blob.size, blob }));
    return true;
  } catch {
    return false;
  }
}

/** A book is gone, and its pages with it: here, and as they were kept before. */
export async function drop(book) {
  try {
    await done((await pages('readwrite')).delete(of(book)));
  } catch {}
  await forgetPages(book).catch(() => {});
}

/** Down to the limit again. */
export async function trim() {
  try {
    const s = await pages('readonly');
    const all = await new Promise((resolve, reject) => {
      const out = [];
      const req = s.index('at').openCursor(null, 'prev');
      req.onsuccess = () => {
        const c = req.result;
        if (!c) return resolve(out);
        out.push([c.primaryKey, c.value.size]);
        c.continue();
      };
      req.onerror = () => reject(req.error);
    });
    let sum = 0;
    const over = all.filter(([, size]) => (sum += size) > LIMIT);
    if (!over.length) return;
    const w = await pages('readwrite');
    for (const [key] of over) w.delete(key);
  } catch {}
}
