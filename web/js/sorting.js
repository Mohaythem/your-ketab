// Where a book belongs, by the shelves you have made yourself: where the other volumes of its series stand, else the other books by its
// author, else those about the same in the same language. At least two of them, and most of them in one folder; otherwise nothing is said.
// No rules to be written, and no names of subjects made up: a place is always one that is there. (No page and no store: tools/test asks it by itself.)

import { byWhom, langOf, seriesOf, subjectOf } from './facts.js';
import { partsOf } from './places.js';

/** Where things are put for the time being: nothing belongs there. */
const PENDING = /^(?:\d+[\s._-]*)?(?:in-?box|unsorted|unsortiert|(?:to|zu) (?:sort|read|do)|new|neu|misc(?:ellaneous)?|various|verschiedenes|sonstiges|divers|downloads?|temp|tmp|scans?|desktop|documents?|dokumente)\b/i;
const NEED = { series: [2, 0.7], author: [2, 0.75], subject: [4, 0.7] }; // so many of them, and such a part of all of them in one place
const SURE = { series: [2, 0.75], author: [3, 0.9] }; // … before it goes there by itself

/** The library as witnesses: metas (all), shelves: [{ id, name }]. */
export function witnesses(metas, shelves) {
  const known = new Map(shelves.map((s) => [s.id, s]));
  const w = { series: seriesOf(metas), by: new Map(), of: new Map(), about: new Map(), inside: new Map() };
  const add = (map, key, m) => (map.get(key) || map.set(key, []).get(key)).push(m);
  for (const m of metas) {
    if (!known.has(m.shelf) || m.fresh || m.gone) continue;
    if ([known.get(m.shelf).name, ...partsOf(m.section)].some((n) => PENDING.test(n))) continue;
    const s = w.series.get(m.id);
    if (s) add(w.of, s.key, m);
    for (let p = partsOf(m.section); p.length; p = p.slice(0, -1)) {
      const key = [m.shelf, ...p].join('\n');
      w.inside.set(key, (w.inside.get(key) || 0) + 1);
    }
    for (const who of byWhom(m.author)) add(w.by, who, m);
    const sub = subjectOf(m);
    if (sub) add(w.about, `${sub} ${langOf(m)}`, m);
  }
  return w;
}

/**
 * Where most of these stand: { place, n (there), of }, or null. inside: how many books at all a folder has in it (key → count): then a folder that
 * is theirs, with several in it that share them, will do, too (Plato / Dialogues, Plato / Letters: Plato).
 */
function most(list, [need, part], inside = null) {
  if (list.length < need) return null;
  const at = new Map();
  const count = (key, m) => at.set(key, (at.get(key) || 0) + 1);
  for (const m of list) count([m.shelf, ...partsOf(m.section)].join('\n'), m);
  const [[key, n]] = [...at].sort((a, b) => b[1] - a[1]);
  const of = (k) => ({ shelfId: k.split('\n')[0], path: k.split('\n').slice(1) });
  if (n >= need && n / list.length >= part) return { place: of(key), n, of: list.length };
  if (!inside) return null;
  at.clear();
  for (const m of list) for (let p = partsOf(m.section); p.length; p = p.slice(0, -1)) count([m.shelf, ...p].join('\n'), m);
  const up = [...at].filter(([key, k]) => k >= 3 && k / list.length >= 0.85 && k / inside.get(key) >= 0.6).sort((a, b) => b[0].split('\n').length - a[0].split('\n').length)[0];
  return up ? { place: of(up[0]), n: up[1], of: list.length, above: true } : null;
}

/** → { place: { shelfId, path }, sure, by: 'series' | 'author' | 'subject' }, or null. */
export function placeFor(m, w) {
  const lang = langOf(m);
  const others = (list) => (list || []).filter((x) => x.id !== m.id);
  // (Plato in Greek may stand elsewhere than Plato in English)
  const like = (list) => {
    const same = lang ? list.filter((x) => langOf(x) === lang) : [];
    return same.length > 1 ? same : list;
  };
  const enough = (r, kind) => !!r && !r.above && !!SURE[kind] && r.n >= SURE[kind][0] && r.n / r.of >= SURE[kind][1];
  const s = w.series.get(m.id);
  if (s) {
    const r = most(like(others(w.of.get(s.key))), NEED.series);
    if (r) return { place: r.place, sure: enough(r, 'series'), by: 'series' };
  }
  const who = byWhom(m.author);
  for (const a of who) {
    const list = like(others(w.by.get(a)));
    const r = most(list, NEED.author, w.inside);
    if (r) return { place: r.place, sure: who.length === 1 && enough(r, 'author'), by: 'author' };
    // (an author whose books stand here and there: what they are about says no more)
    if (list.length > 2) return null;
  }
  const sub = subjectOf(m);
  if (sub && lang) {
    const list = others(w.about.get(`${sub} ${lang}`));
    const r = most(list, NEED.subject);
    // (a folder of Shakespeare's plays is no place for one by Ibsen)
    if (r && new Set(list.filter((x) => x.shelf === r.place.shelfId && partsOf(x.section).join('\n') === r.place.path.join('\n')).map((x) => byWhom(x.author)[0])).size > 2) return { place: r.place, sure: false, by: 'subject' };
  }
  return null;
}
