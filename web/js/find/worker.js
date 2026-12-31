// The search (texts.js), out of the way of the page.   in: { id, ask: 'find' | 'list', q, lines }   out: { id, ...result | lost }
import { Finder, LISTS } from './texts.js';

let ready = null;
let more = null;
const get = async (n) => {
  const r = await fetch(new URL(`../../assets/about/${n}.txt`, import.meta.url));
  if (!r.ok) throw new Error(`${n}: ${r.status}`);
  return r.text();
};
/** Subjects and periods come after the lists, so that the first search needn't wait for them. */
function tell(f) {
  more ??= Promise.all([get('people'), get('about'), get('headings')]).then(([people, about, headings]) => {
    f.tell({ people, about, headings });
    self.postMessage({ news: 'told' });
  }).catch((e) => ((more = null), console.warn('subjects', e)));
}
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
    self.postMessage({ id, ...(ask === 'list' ? { lines: f.list(lines, q) } : f.find(q)) });
  } catch (e) {
    ready = null;
    if (e?.message !== 'lists') console.warn('search', e);
    self.postMessage({ id, lost: true, total: 0, rows: [], groups: [], langs: [], who: [], subs: [], eras: [], letters: [], lines: [] });
  }
};
