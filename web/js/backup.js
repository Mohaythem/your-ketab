// The whole library in one file, to keep somewhere safe or take to another device: a ZIP with every PDF as it is (it can
// be opened without Folio, too), the texts and EPUBs books were made from here, and library.json with everything Folio knows about them: titles, covers, shelves, where
// you were, bookmarks, all you marked and wrote, and the settings. Bringing one back never takes anything away.
import { exportBookcasesPayload, loadBookcases, loadShelves, migrateBookcasesAndShelves, restoreBookcasesAndShelves, saveBookcases, saveShelves } from './arrange.js';
import { fromOf, relay } from './leaves.js';
import { fixLook, isLibrary, isSetting, settingFrom } from './legacy.js';
import { openPdf } from './pdfdoc.js';
import * as store from './store.js';
import { carry, setAlike } from './textbook.js';
import { unzip, zip } from './zip.js';

const VERSION = 1;

/** → a File. `step(i, n, title)` as it goes. */
export async function makeBackup(metas, step = () => {}) {
  const files = [];
  const books = [];
  const marks = {};
  const names = new Set();
  for (const m of metas) {
    const kept = await store.getMade(m.id);
    const pdf = kept && kept.blob;
    // (one that hasn't come yet: where it is to come from is all there is of it)
    if (!pdf && m.wrap) books.push({ ...m });
    if (!pdf) continue;
    const base = [m.author, m.title].filter(Boolean).join(' - ').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 110) || m.id;
    let name = base;
    for (let k = 2; names.has(name.toLowerCase()); k++) name = `${base} (${k})`;
    names.add(name.toLowerCase());
    const cover = await store.getCover(m.id);
    files.push({ name: `PDFs/${name}.pdf`, blob: pdf, title: m.title });
    if (cover) files.push({ name: `covers/${m.id}.jpg`, blob: cover, title: m.title });
    const book = { ...m, file: `PDFs/${name}.pdf` };
    if (kept.src) {
      // (what it was made from, and where each line of it stands: to be set again in another way)
      const ext = (kept.srcName.match(/\.\w+$/) || ['.txt'])[0].toLowerCase();
      book.made = { src: `Texts/${name}${ext}`, srcName: kept.srcName, map: `texts/${m.id}.json` };
      files.push({ name: book.made.src, blob: kept.src, title: m.title }, { name: book.made.map, blob: new Blob([JSON.stringify(kept.map)], { type: 'application/json' }), title: m.title });
    }
    books.push(book);
    const its = await store.getMarks(m.id);
    if (its.size) marks[m.id] = [...its];
  }
  const settings = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (isSetting(k)) settings[k] = localStorage.getItem(k);
  }
  const made = new Date();
  const { bookcases, shelves } = exportBookcasesPayload(loadBookcases(), loadShelves());
  const json = new Blob([JSON.stringify({ folio: VERSION, made: made.toISOString(), books, marks, bookcases, shelves, settings })], { type: 'application/json' });
  const out = await zip([{ name: 'library.json', blob: json }, ...files], (i) => step(i, files.length + 1, i ? files[i - 1].title : ''));
  const day = [made.getFullYear(), made.getMonth() + 1, made.getDate()].map((x) => String(x).padStart(2, '0')).join('-');
  return new File([out], `Your Ketab ${day}.zip`, { type: 'application/zip' });
}

/** Is this file a backup? → what is in it, or null. */
export async function openBackup(file) {
  try {
    const parts = await unzip(file);
    const json = parts.get('library.json');
    if (!json) return null;
    const lib = JSON.parse(await json.text());
    return isLibrary(lib) && Array.isArray(lib.books) ? { parts, lib } : null; // (made under either name)
  } catch {
    return null;
  }
}

/**
 * Bring a backup back. Books that aren't here are added as they were. Those that are keep what they have, and get what is
 * only in the backup: marks on pages without any, bookmarks, their names; your place is the one you read at last. The
 * settings come along only into an empty library. `metas` are changed in place. → { added, joined, lost: titles of books
 * whose PDF is missing from the file, settings: true if they were taken over }
 */
export async function restoreBackup({ parts, lib }, metas, step = () => {}) {
  const fresh = !metas.length;
  const res = { added: [], joined: 0, lost: [], settings: false, marked: [] };
  const restored = restoreBookcasesAndShelves(lib, {
    bookcases: loadBookcases(),
    shelves: loadShelves(),
    fresh,
  });
  const { bookcases, shelves, shelfFor } = restored;
  const here = new Map(metas.filter((m) => m.fingerprint).map((m) => [m.fingerprint, m]));
  const ids = new Set(metas.map((m) => m.id));
  let i = 0;
  for (const { file, made, ...was } of lib.books) {
    fixLook(was.look); // (set under the old name: under the names it has now)
    step(i++, lib.books.length, was.title);
    const marks = new Map((lib.marks || {})[was.id] || []);
    const mine = here.get(was.fingerprint) || metas.find((m) => m.id === was.id && m.size === was.size);
    if (mine) {
      if (await join(mine, was, marks, { pdf: parts.get(file), map: made && parts.get(made.map) })) res.marked.push(mine.id);
      res.joined++;
      continue;
    }
    const pdf = parts.get(file);
    if (!pdf && !was.wrap) {
      res.lost.push(was.title);
      continue;
    }
    if (was.wrap && metas.some((m) => m.source === was.source)) continue;
    const s = shelfFor(was.shelf, was.shelfName);
    const meta = { ...was, shelf: s ? s.id : null, shelfName: s ? s.name : null };
    if (ids.has(meta.id)) meta.id = `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    ids.add(meta.id);
    if (was.wrap) {
      await store.putBook(meta);
      res.added.push(meta);
      continue;
    }
    const cover = parts.get(`covers/${was.id}.jpg`);
    // (copies: slices of the chosen file would be gone with it)
    await store.addBook(meta, new Blob([await pdf.arrayBuffer()], { type: 'application/pdf' }), cover && new Blob([await cover.arrayBuffer()], { type: 'image/jpeg' }), await madeOf(made, parts));
    for (const [page, strokes] of marks) await store.putMarks(meta.id, page, strokes);
    if (meta.fingerprint) here.set(meta.fingerprint, meta);
    res.added.push(meta);
  }
  if (fresh && res.added.length) {
    for (const [k, v] of Object.entries(lib.settings || {})) {
      const to = settingFrom(k);
      if (to) localStorage.setItem(to, v);
    }
    res.settings = true;
  }
  const final = migrateBookcasesAndShelves(bookcases, shelves);
  saveBookcases(final.bookcases);
  saveShelves(final.shelves);
  return res;
}

async function madeOf(made, parts) {
  const src = made && parts.get(made.src);
  const map = made && parts.get(made.map);
  return src && map ? { src: new Blob([await src.arrayBuffer()]), srcName: made.srcName, map: JSON.parse(await map.text()) } : null;
}

async function join(mine, was, marks, theirs) {
  if (mine.text && was.text && !setAlike(mine, was)) {
    // the same text, set in another way: its places and marks are where the words are here
    const own = await store.getMade(mine.id);
    if (!own || !own.map || !theirs.pdf || !theirs.map) return false;
    const doc = await openPdf(await own.blob.arrayBuffer());
    try {
      const gone = await carry({ meta: was, marks, blob: theirs.pdf, map: JSON.parse(await theirs.map.text()) }, { doc, map: own.map, rtl: !!mine.rtl, pages: mine.pages });
      marks = gone.marks || new Map();
      was = { ...was, spread: gone.spread ?? mine.spread, bookmarks: gone.bookmarks, flagNames: gone.flagNames };
    } finally {
      doc.destroy();
    }
  } else relay(was, fromOf(mine)); // (its places counted as they are here)
  const flags = new Set([...(mine.bookmarks || []), ...(was.bookmarks || [])]);
  mine.bookmarks = [...flags].sort((a, b) => a - b);
  const names = { ...(was.flagNames || {}), ...(mine.flagNames || {}) };
  if (Object.keys(names).length) mine.flagNames = names;
  if (!mine.own && was.own) mine.own = was.own;
  if ((was.openedAt || 0) > (mine.openedAt || 0)) {
    mine.spread = was.spread;
    mine.openedAt = was.openedAt;
  }
  await store.putBook(mine);
  let added = 0;
  if (marks.size) {
    const have = await store.getMarks(mine.id);
    for (const [page, strokes] of marks)
      if (!have.has(page)) {
        await store.putMarks(mine.id, page, strokes);
        added++;
      }
  }
  return added > 0;
}
