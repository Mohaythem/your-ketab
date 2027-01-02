// The search (texts.js), out of the way of the page.   in: { id, ask: 'find' | 'list' | 'know' | 'open' | 'gather', q, lines }   out: { id, ...result | lost }
import { Folders } from './folders.js';
import { Finder, LISTS } from './texts.js';

let ready = null;
let more = null;
let folders = null;
const get = async (n) => {
  const r = await fetch(new URL(`../../assets/about/${n}.txt`, import.meta.url));
  if (!r.ok) return null;
  return r.text();
};
/** Subjects and periods come after the lists, so that the first search needn't wait for them. */
function tell(f) {
  return (more ??= Promise.all([get('people'), get('about'), get('headings')]).then(([people, about, headings]) => {
    if (!people || !about || !headings) return null;
    f.tell({ people, about, headings });
    self.postMessage({ news: 'told' });
    return f;
  }).catch(() => ((more = null), null)));
}
/** The libraries as folders, once it is known what each has to say of its books (degrades cleanly when folders.txt is absent). */
const shelves = (f) => (folders ??= Promise.all([tell(f), get('folders')]).then(([, text]) => {
  const all = new Folders(f);
  if (text) all.tell(text);
  return all;
}).catch(() => ((folders = null), new Folders(f))));
function open() {
  return (ready ??= Promise.allSettled(LISTS.map(async (n) => {
    const r = await fetch(new URL(`../../assets/catalogue/${n}.txt`, import.meta.url));
    if (!r.ok) throw new Error(`${n}: ${r.status}`);
    return [n, await r.text()];
  })).then((got) => {
    const all = got.filter((g) => g.status === 'fulfilled').map((g) => g.value);
    // (one that is missing is asked for again the next time)
    if (all.length < LISTS.length) ready = null;
    if (!all.length) throw new Error('lists');
    const f = new Finder().load(Object.fromEntries(all));
    more = null;
    setTimeout(() => tell(f), 0);
    return f;
  }));
}

self.onmessage = async ({ data: { id, ask, q, lines } }) => {
  try {
    const f = await open();
    if (ask === 'open' || ask === 'gather') return self.postMessage({ id, got: (await shelves(f))[ask](q.lib, q.path, q.mine) });
    if (ask === 'know') return self.postMessage({ id, known: (await tell(f)) ? f.know(lines) : null });
    self.postMessage({ id, ...(ask === 'list' ? { lines: f.list(lines, q) } : f.find(q)) });
  } catch (e) {
    ready = null;
    if (e?.message !== 'lists') console.warn('search', e);
    if (ask === 'open') return self.postMessage({ id, lost: true, got: null });
    if (ask === 'gather') return self.postMessage({ id, lost: true, got: [] });
    if (ask === 'know') return self.postMessage({ id, lost: true, known: null });
    self.postMessage({ id, lost: true, total: 0, rows: [], groups: [], langs: [], who: [], subs: [], eras: [], letters: [], lines: [] });
  }
};
