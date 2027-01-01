// The free libraries as folders, each in its own order: what they themselves say of their books (assets/about/folders.txt, made by
// tools/catalogue/folders.py), else author and work. Asked for a folder it tells what lies in it; asked to gather one, all the books in it, of a work
// in several editions one for each language. (In the worker, beside the search; it knows nothing of a page.)
import { person, people } from './names.js';
import { SUBJECTS, mainOf } from './subjects.js';
import { fold } from './words.js';

const natural = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const EDITIONS = [[/^WA I\b/, 'Weimarer Ausgabe I: Werke'], [/^WA II\b/, 'Weimarer Ausgabe II: Naturwissenschaftliche Schriften'], [/^WA III\b/, 'Weimarer Ausgabe III: Tagebücher'], [/^WA IV\b/, 'Weimarer Ausgabe IV: Briefe'], [/^SWS\b/, 'Sämmtliche Werke (Suphan)'], [/^GW\b/, 'Gesammelte Werke'], [/^SW\b/, 'Sämmtliche Werke'], [/^SA\b/, 'Säkular-Ausgabe'], [/^NW\b/, 'Nachgelassene Werke'], [/^W\b/, 'Werke'], [/^Jonas\b/, 'Briefe (Jonas)'], [/^Musen-Almanach/, 'Musen-Almanach']];
const FIELDS = { h: 'Philosophy', i: 'History', d: 'Drama', p: 'Poetry', e: 'Oratory and rhetoric', m: 'Medicine', x: 'Science', r: 'Theology', j: 'Grammar and scholia', t: 'Geography', n: 'Fiction', b: 'Biography', g: 'Mythology' };
const FIRST = 'dphimxrjetnbg';
const LETTERS = 150; // more folders than that side by side are parted by their first letters
// KB of a book, where nothing better is known: as it comes from there, and what a page of it takes once it is set
const USUAL = { gutenberg: 620, standard: 700, idealism: 1500, perseus: 300, greeklibrary: 300, eulogikon: 140 };
export const FOLDERED = ['eulogikon', 'perseus', 'greeklibrary', 'standard', 'idealism', 'gutenberg'];

const clean = (s) => s.replace(/\s*\/\s*/g, ', ').replace(/\s+/g, ' ').trim();
const letterOf = (name) => {
  const c = fold(name).charAt(0).toUpperCase();
  return /\p{L}/u.test(c) ? c : '#';
};
/** By the family name: Doyle, De Quincey; Lucian of Samosata under L. */
const lastOf = (name) => {
  const w = name.replace(/\s+(?:of|the)\s.*$/i, '').replace(/,?\s*(?:jr|sr|ii|iii|iv)\.?$/i, '').split(' ');
  return `${w.at(-1)} ${w.slice(0, -1).join(' ')}`;
};

export class Folders {
  constructor(finder) {
    this.f = finder;
    this.trees = new Map();
    this.more = new Map(); // library → what folders.txt says, a line for each row
  }
  tell(text) {
    let now = null;
    for (const l of text.replace(/\n$/, '').split('\n')) {
      if (l.startsWith('# ')) this.more.set(l.slice(2), (now = []));
      else now.push(l.split('\t'));
    }
    this.trees.clear();
  }

  /** Where a row lies in its library: [[folder, folder in it …], …]; and what is known of its size. */
  ways(r, more) {
    const by = this.nameOf(r);
    if (r.lib === 'eulogikon') return [[more?.[0] || 'Other', by]];
    if (r.lib === 'perseus') return [[r.key[0] === 'l' ? 'Latin' : 'Greek', by]];
    if (r.lib === 'greeklibrary') {
      const sub = [...(r.sub || '')].sort((a, b) => FIRST.indexOf(a) - FIRST.indexOf(b))[0];
      return [[FIELDS[sub] || 'Other fields', by]];
    }
    if (r.lib === 'standard') {
      const its = (more?.[0] || '').split('|').filter(Boolean).map((s) => s.split('#'));
      return [...its.map(([n, no]) => [n[0] === '*' ? 'Series' : 'Collections', clean(n.replace(/^\*/, '')), +no || null]), ['Authors', by]].map(([a, b, no]) => Object.assign([a, b], { no }));
    }
    if (r.lib === 'idealism') {
      const at = r.more || '';
      return [[by, (EDITIONS.find(([re]) => re.test(at)) || [0, /Horen/.test(r.title) ? 'Die Horen' : 'Einzelne Schriften'])[1]]];
    }
    const c = mainOf(r.sub);
    return [[c ? SUBJECTS[c] : 'Other', by]];
  }
  /** How somebody is called, however a row spells it: as most of them do, in Latin letters if there are any. */
  nameOf(r) {
    const all = people(r.author);
    if (!all.length || /^(?:various|anonymous|unknown)$/i.test(all[0])) return all[0] || 'No author';
    const own = r.lib === 'gutenberg' || r.lib === 'standard' || r.lib === 'idealism';
    if (own) return clean(all.join(', ').length < 60 ? all.join(', ') : all[0]);
    const k = `${r.lib} ${/^(?:tlg|phi|stoa)\w+/.exec(r.work || '')?.[0] || person(all[0], true)}`;
    if (!this.called) this.called = new Map();
    return this.called.get(k) || clean(all[0]);
  }

  tree(lib) {
    if (this.trees.has(lib)) return this.trees.get(lib);
    const [from, to] = this.f.libs.get(lib) || [0, 0];
    const more = this.more.get(lib);
    // (what each author is mostly called)
    if (lib === 'perseus' || lib === 'greeklibrary') {
      const votes = new Map();
      this.called ||= new Map();
      for (let i = from; i < to; i++) {
        const r = this.f.rows[i];
        const [a] = people(r.author);
        if (!a) continue;
        const k = `${lib} ${/^(?:tlg|phi|stoa)\w+/.exec(r.work || '')?.[0] || person(a, true)}`;
        const v = votes.get(k) || votes.set(k, new Map()).get(k);
        v.set(a, (v.get(a) || 0) + (/^[\x20-\u024f]+$/.test(a) ? 100 : 1));
      }
      for (const [k, v] of votes) this.called.set(k, clean([...v].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0][0]));
    }
    const root = { name: '', kids: new Map(), rows: [], n: 0, kb: 0 };
    for (let i = from; i < to; i++) {
      const r = this.f.rows[i];
      const said = more?.[i - from];
      const kb = parseInt(said?.at(-1), 10) || USUAL[lib];
      for (const way of this.ways(r, said)) {
        let at = root;
        for (const name of way) at = at.kids.get(name) || at.kids.set(name, { name, kids: new Map(), rows: [], n: 0, kb: 0 }).get(name);
        at.rows.push({ r, kb, no: way.no ?? null, raw: /r$/.test(said?.at(-1) || '') && lib === 'greeklibrary' });
      }
    }
    this.order(root, 0, lib);
    this.trees.set(lib, root);
    return root;
  }
  /** Folders by name (people by their family names), books by number or title, and of many folders side by side a floor of letters. */
  order(at, deep, lib) {
    at.rows = this.oneEach(at.rows, lib).sort((a, b) => (a.no ?? 1e9) - (b.no ?? 1e9) || natural.compare(a.r.more && lib === 'idealism' ? a.r.more : a.r.main || a.r.title, b.r.more && lib === 'idealism' ? b.r.more : b.r.main || b.r.title) || (a.r.lang === 'grc' || a.r.lang === 'la' ? -1 : 1));
    const men = at.name === 'Authors' || (deep > 0 && !['Series', 'Collections'].includes(at.name) && lib !== 'idealism') || (deep === 0 && lib === 'idealism');
    let kids = [...at.kids.values()].sort((a, b) => /^(?:Other|No author)/.test(a.name) - /^(?:Other|No author)/.test(b.name) || (men ? natural.compare(lastOf(a.name), lastOf(b.name)) : natural.compare(a.name.replace(/^The /, ''), b.name.replace(/^The /, ''))));
    for (const k of kids) this.order(k, deep + 1, lib);
    if (kids.length > LETTERS) {
      const floors = new Map();
      for (const k of kids) {
        const l = letterOf(men ? lastOf(k.name) : k.name.replace(/^The /, ''));
        const f = floors.get(l) || floors.set(l, { name: l, kids: [], rows: [], n: 0, kb: 0, letter: true }).get(l);
        f.kids.push(k);
        f.n += k.n;
        f.kb += k.kb;
      }
      kids = [...floors.values()].sort((a, b) => (a.name === '#') - (b.name === '#') || natural.compare(a.name, b.name));
    }
    at.kids = kids;
    at.n = at.rows.length + kids.reduce((s, k) => s + k.n, 0);
    at.kb = at.rows.reduce((s, x) => s + x.kb, 0) + kids.reduce((s, k) => s + k.kb, 0);
  }
  /** Of a work in several editions one for each language: the newest of them, and none a machine has read if there is another. */
  oneEach(rows, lib) {
    if (lib !== 'perseus' && lib !== 'greeklibrary') return rows;
    const best = new Map();
    const age = (x) => +(/(\d+)$/.exec(x.r.key)?.[1] || 0);
    for (const x of rows) {
      const k = `${x.r.work || x.r.key} ${x.r.lang}`;
      const y = best.get(k);
      if (!y || (y.raw && !x.raw) || (x.raw === y.raw && lib === 'perseus' && age(x) > age(y))) best.set(k, x);
      if (y || rows.length === 1) best.get(k).others = (y?.others || 0) + 1;
    }
    return [...best.values()];
  }

  at(lib, path) {
    let at = this.tree(lib);
    for (const p of path) at = at?.kids.find((k) => k.name === p);
    return at || null;
  }
  /**
   * What lies in a folder: { path, folders: [{ name, n, kb, letter, has }], rows, n, kb, has }. A book in several collections counts once. mine: keys of
   * books; has: those of them in that folder (null: none).
   */
  open(lib, path, mine = []) {
    const at = this.at(lib, path);
    const [from, to] = this.f.libs.get(lib) || [0, 0];
    const some = new Set(mine);
    const about = (at) => {
      if (!some.size && lib !== 'standard') return { n: at.n, kb: at.kb, has: null };
      const all = new Map();
      const walk = (x) => (x.rows.forEach(({ r, kb }) => all.set(r.key, kb)), x.kids.forEach(walk));
      walk(at);
      const has = [...some].filter((k) => all.has(k));
      return { n: all.size, kb: [...all.values()].reduce((s, kb) => s + kb, 0), has: has.length ? has : null };
    };
    return at && { path, ...(path.length ? about(at) : { n: to - from, kb: at.kb, has: null }), folders: at.kids.map((k) => ({ name: k.name, letter: k.letter || false, ...about(k) })), rows: at.rows.map((x) => this.row(x)) };
  }
  /** All of a folder's books: [{ row, path (the folders from the library's own down, no letters), kb, no }] */
  gather(lib, path) {
    const at = this.at(lib, path);
    if (!at) return [];
    const out = [];
    const seen = new Set(); // (a book in several collections comes once)
    const walk = (n, way) => {
      for (const x of n.rows) {
        const key = `${x.r.lib}:${x.r.key}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ row: this.row(x), path: way, kb: x.kb, no: x.no });
      }
      for (const k of n.kids) walk(k, k.letter ? way : [...way, k.name]);
    };
    let t = this.tree(lib);
    const way = [];
    for (const p of path) {
      t = t.kids.find((k) => k.name === p);
      if (!t.letter) way.push(p);
    }
    walk(at, way);
    return out;
  }
  row({ r, raw, others = 0 }) {
    return { lib: r.lib, title: r.title, author: r.author, lang: r.lang, key: r.key, more: r.more, ...(r.aka ? { aka: r.aka } : {}), ...(raw ? { raw: true } : {}), ...(others ? { others } : {}) };
  }
}
