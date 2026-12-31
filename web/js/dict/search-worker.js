// The search through all the text of a dictionary, in all its volumes, out of the way of the page (search.js asks).
//
// There may be 18,000 pages. They are gone through in pieces of 64, from the one that lies open on, round to it again; so
// what is near comes at once, and there are never more than a few pieces in memory. The first time a piece is read out of the
// volume's file (volume.js), and which entry its lines belong to is found out (entries.js); both are kept, packed, beside the dictionary's
// files, and the next search takes them from there, some twenty times as fast.
//
// in:  { turn, dict, vols, q, at: { vol, n }, most }   look for q, from there on; an earlier search ends
//      { turn }                                       … or none any more
//      { vol, file }                                  a volume that was asked for; null: it can't be had
// out: { turn, hits: [{ vol, n, a, b (as BookText.find has them), k: its entry, or the heading of a front part, round: the words about it }], done: 0 … 1, more: there are more than were wanted }
//      { want: vol }                                  a volume that isn't on the device yet
import { BookText, foldQuery } from '../text.js';
import { Entries } from './entries.js';
import { Finder } from './find.js';
import { foldAll } from './folded.js';
import * as library from './library.js';
import { Volume } from './volume.js';

const STEP = 64; // pages in a piece
const KEPT = 1; // (the way they are read: pieces kept by another are read anew)
const AHEAD = 2;
const NEAR = 8; // so many pieces from where you are stay at hand, for the next letter you type

let now = 0;
let dict = null;
let vols = [];
const near = new Map(); // 'volume/piece' → a promise of it: { str: [each page's text], of: [each page's parts: Entries.parts] }

// ------------------------------------------------------------------ the pieces
const nameOf = (vol, i) => `text/${vol + 1}/${i + 1}`;
const through = (blob, how) => new Response(blob.stream().pipeThrough(how));

function piece(vol, i) {
  const name = nameOf(vol, i);
  let p = near.get(name);
  if (!p) {
    near.set(name, (p = kept(name).then((had) => had || read(vol, i))));
    p.then((it) => it || near.delete(name), () => near.delete(name)); // (what can't be had is asked for again)
  }
  return p;
}
const soon = new Map(); // (one that is kept is fetched while those before it are searched)
function kept(name) {
  let p = soon.get(name);
  if (!p) {
    p = (async () => {
      const blob = await library.partHere(dict, name);
      const had = blob && (await through(blob, new DecompressionStream('gzip')).json().catch(() => null));
      return had && had.v === KEPT ? had : null;
    })();
  } else soon.delete(name);
  return p;
}
async function read(vol, i) {
  const book = await volume(vol);
  if (!book) return null;
  const e = await entries();
  const { lead, pages } = vols[vol];
  const p = { v: KEPT, str: [], of: [] };
  let heading = '';
  for await (const page of book.pages(STEP * i + 1, Math.min(pages, STEP * (i + 1)))) {
    // (what stands before the entries is the same in every volume)
    const again = vol > 0 && page.n <= lead;
    const of = again ? [] : e.parts(vol, page);
    if (!vol && page.n <= lead) heading = of[1] ||= heading; // (it stands over the first page of a list only)
    // (nor is a page's head looked through: blank, so that all the rest keeps its place)
    let str = again ? '' : page.str;
    for (let k = 0; k < of.length; k += 2) if (of[k + 1] === -1) str = str.slice(0, of[k]) + ' '.repeat((of[k + 2] ?? str.length) - of[k]) + str.slice(of[k + 2] ?? str.length);
    p.str.push(str);
    p.of.push(of);
  }
  through(new Blob([JSON.stringify(p)]), new CompressionStream('gzip')).blob().then((b) => library.keepPart(dict, nameOf(vol, i), b)).catch(() => {}); // (no room: then not)
  return p;
}

let open = null; // { vol, book }: only one at a time
const asked = new Map();
async function volume(vol) {
  if (open?.vol === vol) return open.book;
  const mine = (open = { vol, book: null });
  mine.book = (async () => {
    let file = await library.partHere(dict, vol + 1);
    if (!file) {
      file = await new Promise((ok) => {
        asked.set(vol, ok);
        postMessage({ want: vol });
      });
    }
    if (!file && open === mine) open = null; // (the next search asks again)
    return file && new Volume(file);
  })();
  return mine.book;
}
let words = null;
function entries() {
  if (!words) {
    words = library.partHere(dict, 'words').then(async (b) => new Entries(new Finder(new Uint8Array(await through(b, new DecompressionStream('gzip')).arrayBuffer()))));
    words.catch(() => (words = null));
  }
  return words;
}

// ------------------------------------------------------------------ the search
function search(p, vol, first, q, most) {
  const f = foldQuery(q);
  const { all, from } = (p.folded ||= foldAll(p.str));
  // on which of its pages it stands; there it is looked for as in any book
  const book = new BookText({ pages: p.str.length }, 0);
  book.pages = p.str.map(() => null);
  book.done = p.str.length;
  for (let i = all.indexOf(f), n = 0; i >= 0; i = all.indexOf(f, from[n])) {
    while (from[n + 1] <= i) n++;
    book.pages[n] = p.str[n];
    if (++n >= from.length) break;
  }
  const hits = [];
  for (const h of book.find(q, most)) {
    const of = p.of[h.n - 1];
    let k = -1;
    for (let i = 0; i < of.length && of[i] <= h.a; i += 2) k = of[i + 1];
    if (k !== -1) hits.push({ vol, n: first + h.n, a: h.a, b: h.b, k, round: book.around(h) });
  }
  return hits.slice(0, most);
}

async function run({ turn, q, at, most }) {
  const way = vols.flatMap((v, vol) => Array.from({ length: Math.ceil(v.pages / STEP) }, (_, i) => [vol, i]));
  way.unshift(...way.splice(way.findIndex(([vol, i]) => vol === at.vol && i === Math.floor((at.n - 1) / STEP))));
  const stay = new Set(way.slice(0, NEAR).map(([vol, i]) => nameOf(vol, i)));
  for (const name of near.keys()) if (!stay.has(name)) near.delete(name);
  soon.clear();
  let left = most;
  if (!foldQuery(q)) return postMessage({ turn, hits: [], done: 1 });
  for (let i = 0; i < way.length && left > 0; i++) {
    const [vol, no] = way[i];
    for (const [v, k] of way.slice(i + 1, i + 1 + AHEAD)) {
      const name = nameOf(v, k);
      if (!near.has(name) && !soon.has(name)) soon.set(name, kept(name));
    }
    const p = await piece(vol, no);
    if (turn !== now) return;
    const name = nameOf(vol, no);
    if (!stay.has(name)) near.delete(name);
    const hits = p ? search(p, vol, STEP * no, q, left) : [];
    left -= hits.length;
    postMessage({ turn, hits, done: (i + 1) / way.length, more: left <= 0 });
  }
  if (left > 0) words = open = null; // (all of it is kept now: neither is needed any more)
}

onmessage = ({ data }) => {
  if ('file' in data) {
    asked.get(data.vol)?.(data.file);
    asked.delete(data.vol);
    return;
  }
  now = data.turn;
  if (!data.q) return;
  ({ dict, vols } = data);
  run(data).catch((e) => postMessage({ turn: data.turn, error: String((e && e.stack) || e) }));
};
