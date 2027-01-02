// The search in the libraries' lists, Folio's and Galley's. All of it happens on the device (worker.js); nothing here knows about a
// page, so it can be measured by itself (galley/test/search.mjs).
//
// A word is looked for as a whole word, in the title, the author and the translator; in the ways its name is spelt (names.js); as the
// beginning of a word if there is no such word; and, if all that finds nothing, as the word it was probably meant to be. A work that
// two libraries number alike (Perseus and The Greek Library do) is found by all the titles it has in either.
import { formsOf, people as peopleOf, person as personOf, sound } from './names.js';
import { ancient, ERAS, erasOf, IDEALISTS, mostOf } from './subjects.js';
import { apart, differ, fold, inOrder, letters, slips, volumeOf } from './words.js';

/** Asked the same thing again and again (89,000 texts, by a quarter as many authors): once is enough. */
const memo = (fn) => {
  let had = new Map();
  const ask = (x) => {
    let y = had.get(x);
    if (y === undefined) had.set(x, (y = fn(x)));
    return y;
  };
  ask.forget = () => (had = new Map());
  return ask;
};
const people = memo(peopleOf);
const [anyone, ancients] = [memo((name) => personOf(name)), memo((name) => personOf(name, true))];
const person = (name, classic = false) => (classic ? ancients : anyone)(name);
const folded = memo(fold); // (of authors)
const forgetNames = () => [people, anyone, ancients, folded].forEach((f) => f.forget());

export const LISTS = ['standard', 'gutenberg', 'idealism', 'perseus', 'greeklibrary', 'eulogikon'];
const CLASSIC = new Set(['perseus', 'greeklibrary', 'eulogikon']);
// (of two that fit equally well: the one set with more care, or proofread)
const FIRST = { standard: 3, gutenberg: 2, idealism: 2, perseus: 1.5, eulogikon: 1, greeklibrary: 0.5 };
// words that say little: asked for only if there is nothing else, or in a phrase
const SMALL = new Set('a an the of by and in on to from for with s l d o y e i el la le les los las il lo gli der die das des dem den und von zu et du de un une ein eine en van het vol volume'.split(' '));
const LANGUAGES = { english: 'en', french: 'fr', german: 'de', italian: 'it', spanish: 'es', latin: 'la', greek: 'grc', dutch: 'nl', portuguese: 'pt', finnish: 'fi', swedish: 'sv', danish: 'da', polish: 'pl', russian: 'ru', chinese: 'zh', japanese: 'ja', hungarian: 'hu', hebrew: 'he', deutsch: 'de', francais: 'fr', italiano: 'it', espanol: 'es', englisch: 'en', griechisch: 'grc', lateinisch: 'la', franzosisch: 'fr' };
const LATIN = /^[^\u0370-\u03ff\u0400-\u04ff\u0590-\u06ff\u1f00-\u1fff\u3000-\u9fff]*$/;
const HAN = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
const natural = new Intl.Collator('en', { numeric: true });

// ------------------------------------------------------------------ what is asked for
/** `"exact words" -without author:name title:word tr:name` and plain words. */
export function read(q) {
  const out = { words: '', phrases: [], not: [], author: '', title: '', tr: '' };
  const KEYS = { author: 'author', by: 'author', title: 'title', translator: 'tr', tr: 'tr' };
  out.words = q
    .replace(/(^|\s)(-?)(?:(author|by|title|translator|tr):\s*)?(?:["“”„«»]([^"“”„«»]+)["“”„«»]|(\S+))/giu, (all, gap, minus, key, phrase, word) => {
      const said = phrase ?? word;
      if (minus && /[\p{L}\p{N}]/u.test(said[0])) return out.not.push(fold(said)), ' ';
      if (key) return (out[KEYS[key.toLowerCase()]] += ` ${said}`), ' ';
      if (phrase) return out.phrases.push(fold(phrase)), ' ';
      return all;
    })
    .trim();
  return out;
}

/** A link to a text, or Project Gutenberg's number of it: { lib, n | key }. */
export function pointed(q) {
  const s = q.trim();
  let m = s.match(/^(?:pg|#|no\.?|№)?\s*(\d{1,5})$/i) || s.match(/gutenberg\.(?:org|net)\/(?:ebooks|etext|files|cache\/epub)\/(\d+)/i);
  if (m) return { lib: 'gutenberg', n: m[1], sure: !/^\d+$/.test(s) };
  m = s.match(/standardebooks\.org\/ebooks\/([\w/-]+)/i);
  if (m) return { lib: 'standard', key: m[1].replace(/\/+$/, '').replace(/\/(?:text|downloads).*$/, '').replace(/\//g, '_'), sure: true };
  m = s.match(/\/\/([a-z-]{2,12})\.(?:m\.)?wikisource\.org\/wiki\/([^?#\s]+)/i);
  if (m) {
    const title = decodeURIComponent(m[2]).replace(/_/g, ' ').split('/')[0];
    return { lib: 'wikisource', sure: true, row: { lib: 'wikisource', title, author: '', lang: m[1], key: `${m[1]}:${title}`, more: '' } };
  }
  return null;
}

/** A pasted list: its lines, without bullets and numbers. */
export const lines = (text) => [...new Set(text.split(/\r?\n/).map((l) => l.replace(/^\s*(?:[-*•·–—▪◦]+|\(?\d{1,3}[.):]|\[[ x]?\])\s+/i, '').trim()).filter((l) => /[\p{L}\p{N}]/u.test(l)))];

// ------------------------------------------------------------------ the lists
export class Finder {
  constructor() {
    this.rows = [];
    this.libs = new Map(); // name → [from, to)
    this.numbers = new Map(); // Project Gutenberg's number → row
    this.names = new Map(); // how it sounds → the words of authors' names that do
    this.known = new Set(); // the words of authors' names
    this.told = false; // are subjects and periods known (tell)
  }

  /** lists: { name: its text } */
  load(lists) {
    const works = new Map(); // a work's number → { titles, by, name }
    for (const lib of LISTS) {
      if (lists[lib] === undefined) continue;
      const from = this.rows.length;
      for (const line of lists[lib].replace(/\r/g, '').split('\n')) {
        if (!line) continue;
        const [title, by, lang, key, more = ''] = line.split('\t');
        const author = by.replace(/\s*\($/, '');
        const r = { lib, title, author, lang, key, more, t: fold(title), a: folded(author), m: more ? folded(more) : '' };
        if (lib === 'perseus' || lib === 'greeklibrary') {
          const w = /((?:tlg|phi|stoa)\w+)\/((?:tlg|phi|stoa|abo)\w+)/.exec(key);
          if (w) {
            r.work = `${w[1]}/${w[2]}`;
            const x = works.get(r.work) || works.set(r.work, { titles: new Set(), by: new Set(), name: '' }).get(r.work);
            x.titles.add(r.t);
            x.by.add(r.a);
            if (lib === 'greeklibrary' && more) x.titles.add(r.m);
            if (LATIN.test(title) && (!x.name || (lang === 'en' && !x.english) || (lang === 'en' && title.length < x.name.length))) (x.name = title), (x.english = lang === 'en');
          }
        }
        if (/['’]/.test(by)) r.a += ` ${fold(by.replace(/(?<=\bo)['’](?=\p{L})/giu, ''))}`; // (O'Connor, oconnor)
        if (lib === 'gutenberg') this.numbers.set(key.split(' ', 1)[0], r);
        this.rows.push(r);
      }
      this.libs.set(lib, [from, this.rows.length]);
    }
    const many = new Map(); // a work, in whatever language and library → { how often it is there, its lowest number, is it at Standard Ebooks }
    for (const r of this.rows) {
      const x = r.work && works.get(r.work);
      if (x) {
        const also = [...x.titles, ...x.by].filter((s) => s && s !== r.t && s !== r.a && s !== r.m);
        if (also.length) r.also = also.join(' | ');
        if (x.name && !LATIN.test(r.title)) r.aka = x.name;
      }
      for (const w of r.a.split(' ')) if (!SMALL.has(w)) this.known.add(w);
      const main = (r.aka ? fold(r.aka) : fold(r.title.split(/[:;(/]|,? or,|, or /i, 1)[0]) || r.t).trim();
      r.main = inOrder(main).replace(/(?:^|\s)(?:vol(?:ume)?|tome|tomo|band|part|teil|theil|osa|parte|partie|deel|books?|buch|livre|libro) \d+.*$/, '').trim() || main;
      r.vol = volumeOf(r.t);
      const who = this.whoOf(r)[0] || '';
      r.id = `${who}|${r.main}`;
      const x2 = many.get(r.id) || many.set(r.id, { n: 0, no: 1e6, cared: false }).get(r.id);
      x2.n++;
      if (r.lib === 'gutenberg') x2.no = Math.min(x2.no, parseInt(r.key, 10));
      if (r.lib === 'standard') x2.cared = true;
      // (the names they are called by: Goethe, Plato of Athens)
      r.last = ` ${people(r.author).map((n) => fold(n.replace(/\s+(?:of|the)\s.*$/i, '')).split(' ').pop()).join(' ')} `;
      // (as one string, its fields apart: a word is looked for with the spaces around it)
      r.s = ` ${r.t} | ${r.a} | ${r.m} | ${r.also || ''} `;
      r.i1 = r.t.length + 3;
      r.i2 = r.i1 + r.a.length + 3;
      r.i3 = r.i2 + r.m.length + 3;
      // (the same letters are not kept twice)
      r.t = r.s.slice(1, r.i1 - 2);
      r.m = r.m && r.s.slice(r.i2 + 1, r.i3 - 2);
    }
    // (a work many have, that was among the first to be typed, or that somebody took more care with, is a work many want)
    for (const r of this.rows) {
      const { n, no, cared } = many.get(r.id);
      r.fame = 8 * Math.log2(1 + Math.min(n, 8)) + 12 * Math.max(0, 1 - no / 6000) + (cared ? 9 : 0);
    }
    for (const w of this.known) {
      const k = sound(w);
      if (k.length > 3) this.names.get(k)?.push(w) || this.names.set(k, [w]);
    }
    forgetNames();
    return this;
  }
  /**
   * What the lists know of books on a shelf: [{ source ('library:key', if it came from one), title, author }] → for each { sub, era, lang, sure (it is
   * this very book) } or null. (After tell.)
   */
  know(books) {
    if (!this.byKey) {
      this.byKey = new Map();
      this.byWork = new Map();
      this.bySurname = new Map();
      for (const r of this.rows) {
        this.byKey.set(`${r.lib}:${r.key}`, r);
        const [a] = people(r.author);
        const k = `${a ? person(a, CLASSIC.has(r.lib)) : ''}|${r.main}`;
        if (r.sub && a && !this.byWork.has(k)) this.byWork.set(k, r);
        // (Goethe, and no more: whoever of that name has written the most)
        for (const last of r.last.trim().split(' ')) if (last) {
          const all = this.bySurname.get(last) || this.bySurname.set(last, new Map()).get(last);
          const n = all.get(a) || all.set(a, { n: 0, r }).get(a);
          n.n++;
        }
      }
    }
    const era = (r) => {
      const [who] = this.whoOf(r);
      const x = who && this.lives.get(who);
      if (!r.eras?.length) return null;
      if (!x || r.eras.length === 1) return r.eras[0];
      return mostOf(...x.d) || r.eras[0];
    };
    return books.map(({ source, title, author }) => {
      const r = source && this.byKey.get(source);
      if (r) return { sub: r.sub || '', era: era(r), lang: r.lang, sure: true };
      let [a] = people(author || '');
      if (!a) return null;
      if (!/\s/.test(a.trim())) a = [...(this.bySurname.get(fold(a)) || [])].sort((x, y) => y[1].n - x[1].n)[0]?.[0] || a;
      const t = fold(title || '');
      const main = inOrder(fold(String(title).split(/[:;(/]| — | – /, 1)[0]) || t).replace(/(?:^|\s)(?:vol(?:ume)?|tome|tomo|band|part|teil|theil) \d+.*$/, '').trim();
      const w = this.byWork.get(`${person(a)}|${main}`) || this.byWork.get(`${person(a, true)}|${main}`);
      if (w) return { sub: w.sub, era: era(w), sure: false };
      // (another work by somebody the lists know: when that was, and what it is about if all he wrote was of one kind)
      const like = { lib: 'other', author: a, title: '' };
      const who = this.one(a, like);
      const x = who && this.lives.get(who);
      const old = ancient(a);
      const known = x && [...x.names.keys()].some((n) => n === fold(a) || (n.split(' ').at(-1) === fold(a).split(' ').at(-1) && n[0] === fold(a)[0]));
      if (known) return { sub: '', era: mostOf(...x.d), sure: false };
      return old.sub && a.split(' ').length < 4 ? { sub: old.sub.length === 1 ? old.sub : '', era: old.eras[0], sure: false } : null;
    });
  }
  whoOf(r) {
    return (r.who ??= people(r.author).map((n) => this.one(n, r)).filter(Boolean));
  }

  // ---------------------------------------------------------------- what else is known about them
  /** about: { people, about, headings }: the files of assets/about. */
  tell({ people: names, about, headings }) {
    this.dates = new Map(); // a name → [born, died, active]
    this.same = new Map(); // how a name is known (person()) → the lives behind it: Map(born or active → { d, names: Map(folded → books) })
    const num = (x) => (x === undefined || x === '' ? null : +x);
    const life = (p) => (p[0] === 'a' ? [num(p[1]), num(p[2]), true] : [num(p[0]), num(p[1]), false]);
    for (const l of names.trimEnd().split('\n')) {
      const [name, ...p] = l.split('\t');
      const d = life(p);
      if (d[0] !== null || d[1] !== null) this.dates.set(name, d);
    }
    this.heads = headings.trimEnd().split('\n').map((h) => ` ${fold(h)} `);
    let n = 0;
    for (const l of about.replace(/\n$/, '').split('\n')) {
      const [more, sub = '', heads = '', other] = l.split('\t');
      n += +more || 1;
      const r = this.numbers.get(String(n));
      if (!r) continue;
      r.sub = sub;
      r.heads = heads ? heads.split(' ').map((x) => parseInt(x, 36)) : [];
      if (other) {
        const [name, p] = other.split('=');
        r.other = [name, life(p.split(','))];
      }
    }
    const [from, to] = this.libs.get('gutenberg') || [0, 0];
    for (let i = from; i < to; i++) for (const name of people(this.rows[i].author)) {
      const d = this.lifeOf(name, this.rows[i]);
      if (!d) continue;
      const k = person(name);
      const lives = this.same.get(k) || this.same.set(k, new Map()).get(k);
      const x = lives.get(d[0] ?? d[1]) || lives.set(d[0] ?? d[1], { d, names: new Map(), n: 0 }).get(d[0] ?? d[1]);
      x.names.set(fold(name), (x.names.get(fold(name)) || 0) + 1);
      x.n++;
    }
    // what a work is, by those that are known; what an author mostly wrote
    const works = new Map();
    const wrote = new Map();
    const twins = new Map(); // how a name is known that several had → their books
    for (let i = from; i < to; i++) {
      const r = this.rows[i];
      r.who = undefined;
      const [who] = this.whoOf(r);
      const x = who && this.lives.get(who);
      r.eras = x ? erasOf(...x.d) : /J/.test(r.sub || '') ? this.printed(r.title) : [];
      if (r.sub && !works.has(r.id)) works.set(r.id, { sub: r.sub, who });
      const k = who && person(people(r.author)[0]);
      if (k && this.same.get(k)?.size > 1) (twins.get(k) || twins.set(k, []).get(k)).push(r);
      if (who && r.sub) {
        const w = wrote.get(who) || wrote.set(who, { n: 0, of: new Map() }).get(who);
        w.n++;
        for (const c of r.sub) w.of.set(c, (w.of.get(c) || 0) + 1);
      }
    }
    const mostly = (who) => {
      const w = wrote.get(who);
      return w ? [...w.of].filter(([, k]) => k >= 0.5 * w.n).map(([c]) => c).join('') : '';
    };
    for (const r of this.rows) {
      if (r.lib === 'gutenberg') continue;
      // (the same work is by the same man: Hudibras isn't by the Samuel Butler who wrote Erewhon)
      const same = works.get(r.id);
      r.who = undefined;
      if (!CLASSIC.has(r.lib) && people(r.author).length === 1) {
        const like = same?.who ? null : (twins.get(person(r.author)) || []).find((y) => y.main.startsWith(r.main) || r.main.startsWith(y.main));
        if (same?.who || like) r.who = [same?.who || this.whoOf(like)[0]];
      }
      const [who] = this.whoOf(r);
      const x = who && this.lives.get(who);
      if (CLASSIC.has(r.lib)) {
        const a = ancient(r.author);
        r.sub = a.sub || (x ? mostly(who) : '');
        r.eras = a.eras[0] === 'med' || !x ? a.eras : erasOf(...x.d);
        continue;
      }
      r.eras = x ? erasOf(...x.d) : [];
      r.sub = same?.sub || (r.lib === 'idealism' ? (IDEALISTS.test(r.author) ? 'h' : '') : r.main === 'poetry' ? 'p' : r.main === 'short fiction' ? 's' : mostly(who));
    }
    this.told = true;
    forgetNames();
    return this;
  }
  lives = new Map(); // a person, as whoOf names them → their life
  lifeOf(name, r) {
    return r.other && r.other[0] === name ? r.other[1] : this.dates.get(name) || null;
  }
  /** Who a name is. Several of one name are told apart by when they lived: the two Samuel Butlers. */
  one(name, r) {
    const k = person(name, CLASSIC.has(r.lib));
    const lives = k && this.same && this.same.get(k);
    if (!lives) return k;
    const own = r.lib === 'gutenberg' && this.lifeOf(name, r);
    let at = own ? own[0] ?? own[1] : null;
    if (at === null) {
      // (from a library that doesn't tell: whoever has the name, or the most books by a name that may be the same)
      const f = fold(name);
      const [first] = f.split(' ');
      const fits = [...lives].map(([b, x]) => [b, x.names.has(f) ? 2 : [...x.names.keys()].some((y) => ((z) => z === first || z.length === 1 || first.length === 1 || sound(z) === sound(first))(y.split(' ')[0])) ? 1 : 0, x.n]).filter((x) => x[1]).sort((a, b) => b[1] - a[1] || b[2] - a[2]);
      if (!fits.length) return `${k} ${f}`;
      at = fits[0][0];
    }
    const id = lives.size > 1 ? `${k} ${at}` : k;
    if (!this.lives.has(id)) this.lives.set(id, lives.get(at));
    return id;
  }
  /** “The Atlantic Monthly, February, 1860”: when a magazine came out. */
  printed(title) {
    const y = +(title.match(/\b1[5-9]\d\d\b/) || [0])[0];
    return y ? erasOf(y, y, true) : [];
  }

  // ---------------------------------------------------------------- words
  /** A word, and what else it is written like. */
  ways(w) {
    const all = [w];
    for (const f of formsOf(w) || []) all.push(f);
    if (w.length > 4) for (const f of all.slice()) for (const x of this.names.get(sound(f)) || []) if (x[0] === f[0] || sound(x[0] + 'aaa')[0] === sound(f[0] + 'aaa')[0]) all.push(x);
    // (Hebrew and Arabic write “and”, “the”, “in” together with the word)
    if (/^[\u05d0-\u05ea]{2,}$/.test(w)) for (const p of 'הובלמשכ') all.push(p + w);
    if (/^[\u0621-\u064a]{2,}$/.test(w)) all.push(`ال${w}`, `و${w}`);
    return [...new Set(all)];
  }
  /** Where in a row a word is: 0 nowhere, else how good that is; `at` says in which field (t a m x). */
  static in(r, ways, han) {
    let best = 0;
    for (let k = 0; k < ways.length; k++) {
      const i = han ? r.s.indexOf(ways[k]) : r.s.indexOf(` ${ways[k]} `);
      if (i < 0) continue;
      const v = (i < r.i1 - 1 ? 1000 : i < r.i2 - 1 ? 2000 : i < r.i3 - 1 ? 3000 : 4000) + (k ? 8 : 10);
      if (!best || v % 1000 > best % 1000) best = v;
      if (!k) break;
    }
    return best;
  }

  /**
   * q: { text (as typed), title, author, tr, exact, not (the fields), lib, lang, who (whoOf), sub, era (subjects.js), letter, sort, one, from,
   *      many, any (if nothing is asked for: all there is), loose (with words that only begin like it), about (with those that are about it) }
   * → { total, rows or groups, langs, who, subs, eras, letters, more, about (how many of those there would be), instead (what was looked for
   *     instead), lang, told (are subjects and periods known yet) }
   */
  find(q) {
    const p = pointed(q.text || '');
    const direct = p && (p.row || (p.n ? this.numbers.get(p.n) : this.row(p.lib, p.key)));
    if (p && p.sure) return this.give(direct ? [[1, direct]] : [], q);
    const ask = read(q.text || '');
    const want = { words: fold(ask.words), phrases: [...ask.phrases, ...[fold(q.exact || '')].filter(Boolean)], not: [...ask.not, ...(q.not ? read(q.not.replace(/(^|\s)-/g, ' ')).words.split(/[,\s]+/).map(fold) : [])].filter(Boolean), title: fold(`${ask.title} ${q.title || ''}`), author: fold(`${ask.author} ${q.author || ''}`), tr: fold(`${ask.tr} ${q.tr || ''}`) };
    let got = this.match(want, q);
    let instead = null;
    let lang = null;
    // (“german philosophy”, “whaling”: what no title says, the subject headings do)
    const about = this.told && want.words && !want.title && !want.author && !want.tr && !want.phrases.length ? this.concerned(want, q, got) : [];
    if (!got.whole.length && !got.loose.length && about.length) got = { ...got, whole: about };
    if (!got.whole.length && !got.loose.length && !direct) {
      const words = want.words.split(' ').filter(Boolean);
      // (“les miserables french”)
      const l = words.findIndex((w) => LANGUAGES[w]);
      if (l >= 0 && words.length > 1 && !q.lang) {
        const g = this.match({ ...want, words: words.filter((_, i) => i !== l && !(i === l - 1 && words[i] === 'in')).join(' ') }, { ...q, lang: LANGUAGES[words[l]] });
        if (g.whole.length || g.loose.length) (got = g), (lang = LANGUAGES[words[l]]);
      }
      if (!lang) {
        for (const k of ['words', 'title', 'author', 'tr']) {
          const w = want[k] && this.meant(want, k, q);
          if (!w) continue;
          const g = this.match({ ...want, [k]: w }, q);
          if (!g.whole.length && !g.loose.length) continue; // (that isn't there either)
          got = g;
          instead = w;
          break;
        }
      }
    }
    // whole words are what was asked for; what only begins like it is a tap away, unless it is most of it (somebody is still typing)
    const { whole, loose } = got;
    const all = q.loose || !whole.length || (!got.name && whole.length < 0.2 * (whole.length + loose.length));
    let hits = all ? whole.concat(loose) : whole.slice();
    if (q.about && whole !== about) hits = hits.concat(about);
    if (direct && !hits.some(([, r]) => r === direct)) hits.push([1e6, direct]);
    else if (direct) hits.find(([, r]) => r === direct)[0] = 1e6;
    return { ...this.give(hits, q, lang), more: all ? 0 : this.kept(loose, q).length, about: q.about || whole === about ? 0 : this.kept(about, q).length, instead, lang };
  }
  row(lib, key) {
    const [a, b] = this.libs.get(lib) || [0, 0];
    for (let i = a; i < b; i++) if (this.rows[i].key.split('@')[0] === key) return this.rows[i];
    return null;
  }

  /** Rows with all that is wanted: { whole, loose: [[score, row]], name (a word of it is somebody's name) } */
  match(want, q) {
    const split = (s) => {
      const all = s.split(' ').filter(Boolean);
      const big = all.filter((w) => !SMALL.has(w));
      return big.length ? big : all;
    };
    const terms = [];
    for (const [k, field] of [['words', 0], ['title', 1], ['author', 2], ['tr', 3]]) for (const w of split(want[k])) terms.push({ w, field, ways: this.ways(w), han: HAN.test(w) });
    const whole = [];
    const loose = [];
    const name = terms.some((t) => t.ways.some((w) => this.known.has(w)));
    const plain = split(want.words);
    const titled = [...plain, ...split(want.title)];
    const said = inOrder(want.title || want.words);
    const nothing = !terms.length && !want.phrases.length;
    if (nothing && !q.any && !q.lib && !q.lang && !q.who && !q.sub && !q.era) return { whole, loose, name };
    const [from, to] = q.lib ? this.libs.get(q.lib) || [0, 0] : [0, this.rows.length];
    for (let i = from; i < to; i++) {
      const r = this.rows[i];
      let sum = 0;
      let part = false;
      let by = 0; // … words that are in the author's name
      let ok = true;
      for (const { w, field, ways, han } of terms) {
        let v = Finder.in(r, ways, han);
        if (field && v) {
          // (asked for in one field: there, not elsewhere)
          const f = field === 1 ? ` ${r.t} | ${r.also || ''} ` : field === 2 ? ` ${r.a} | ${r.work ? r.also || '' : ''} ` : ` ${CLASSIC.has(r.lib) && r.lib !== 'perseus' ? '' : r.m} `;
          v = ways.some((x) => (han ? f.includes(x) : f.includes(` ${x} `))) ? field * 1000 + 10 : 0;
        }
        if (!v) {
          const f = field === 1 ? ` ${r.t} | ${r.also || ''} ` : field === 2 ? ` ${r.a} ` : field === 3 ? ` ${r.m} ` : r.s;
          if (w.length > 1 && f.includes(` ${w}`)) (v = 4), (part = true);
          else {
            ok = false;
            break;
          }
        }
        if (v >= 2000 && v < 3000) by++;
        sum += v % 1000;
      }
      if (!ok) continue;
      if (want.phrases.some((x) => !r.s.includes(HAN.test(x) ? x : ` ${x} `))) continue;
      if (want.not.some((x) => r.s.includes(HAN.test(x) ? x : ` ${x} `))) continue;
      let s = terms.length ? (4 * sum) / terms.length : 0; // (spelt as it was typed: a little better, no more)
      const n = plain.length;
      const theirs = n > 0 && by >= n;
      // (theirs, before what is about them; but Emma is Jane Austen's, not Emma Goldman's)
      if (theirs) s += (terms.some((t) => t.ways.some((w) => r.last.includes(` ${w} `))) ? 110 : 30) + (n > 1 && (r.named ??= people(r.author).map((x) => ` ${fold(x)} `)).some((x) => terms.every((t) => t.ways.some((w) => x.includes(` ${w} `)))) ? 25 : 0); // (one John Smith, not a John and a Smith)
      if (titled.length && !(theirs && !want.title)) {
        // how much of the title was said
        const w = r.main.split(' ');
        const hit = w.filter((x) => titled.includes(x) || terms.some((t) => t.ways.includes(x))).length;
        s += (45 * hit) / w.length + (by ? 25 : 0);
        if (r.main === said || inOrder(r.t) === said || (r.also && r.also.split(' | ').some((x) => inOrder(x) === said))) s += 45;
        else if (r.main.startsWith(`${said} `)) s += 12;
      }
      s += r.fame;
      if (/^index of the project gutenberg/.test(r.t)) s -= 90;
      (part ? loose : whole).push([s - (part ? 60 : 0), r]);
    }
    return { whole, loose, name };
  }

  /** Books whose subject headings have the words, or the headings some and the title the rest. */
  concerned(want, q, got) {
    const small = new Set(['history', 'fiction']);
    const words = want.words.split(' ').filter((w) => w.length > 2 && !SMALL.has(w));
    if (!words.length || words.every((w) => small.has(w))) return [];
    const there = new Set([...got.whole, ...got.loose].map((x) => x[1]));
    const terms = words.map((w) => {
      const ways = [...this.ways(w), `${w}s`, ...(w.length > 4 && w.endsWith('s') ? [w.slice(0, -1)] : [])].map((x) => ` ${x} `);
      const flags = new Uint8Array(this.heads.length);
      for (let i = 0; i < flags.length; i++) for (const x of ways) if (this.heads[i].includes(x)) { flags[i] = 1; break; }
      return { ways, flags };
    });
    const out = [];
    const [from, to] = q.lib ? this.libs.get(q.lib) || [0, 0] : [0, this.rows.length];
    for (let i = from; i < to; i++) {
      const r = this.rows[i];
      if (!r.heads || there.has(r) || want.not.some((x) => r.s.includes(` ${x} `))) continue;
      let heads = 0;
      if (!terms.every((t) => (r.heads.some((h) => t.flags[h]) ? ++heads : t.ways.some((x) => r.s.includes(x))))) continue;
      if (!heads) continue;
      const one = r.heads.some((h) => terms.every((t) => t.flags[h]));
      out.push([r.fame + (one ? 40 : 0), r]);
    }
    return out;
  }

  // ---------------------------------------------------------------- slips of the pen
  /** What the words of one field were probably meant to be, or null. */
  meant(want, field, q) {
    const words = want[field].split(' ').filter(Boolean);
    const anywhere = { ...q, lang: null, lib: null, who: null, sub: null, era: null, letter: null, loose: true };
    const count = (ws) => {
      const g = this.match({ ...want, [field]: ws.join(' ') }, anywhere);
      return g.whole.length + g.loose.length;
    };
    let best = null;
    // one word against the rest of them: only the words that stand beside the others come into question
    for (let i = 0; i < words.length; i++) {
      if (SMALL.has(words[i])) continue;
      const rest = words.filter((_, k) => k !== i);
      const beside = rest.some((w) => !SMALL.has(w)) || field !== 'words' ? this.match({ ...want, [field]: rest.join(' ') }, anywhere).whole.map((x) => x[1]) : this.rows;
      const near = this.near(words[i], beside);
      if (near && (!best || near.d < best.d || (near.d === best.d && near.n > best.n))) best = { ...near, ws: words.map((w, k) => (k === i ? near.w : w)) };
    }
    if (best) return best.ws.join(' ');
    // several of them: each by itself, if nobody writes it so
    const all = this.all();
    const ws = words.map((w) => (SMALL.has(w) || all.has(w) || w.length < 4 ? w : this.near(w, this.rows)?.w || w));
    return ws.join(' ') !== words.join(' ') && count(ws) ? ws.join(' ') : null;
  }
  /** The word nearest to one, among those of these rows: { w, d, n }. */
  near(w, rows) {
    const most = slips(w);
    if (!most) return null;
    let words = null;
    if (rows === this.rows) words = this.all();
    else {
      words = new Map();
      for (const r of rows) for (const x of r.s.split(' ')) if (x.length > 1) (words.get(x) || words.set(x, { n: 0, m: letters(x) }).get(x)).n++;
    }
    let best = null;
    const own = sound(w);
    const mask = letters(w);
    for (const [x, { n, m }] of words) {
      if (x === w || Math.abs(x.length - w.length) > most || differ(m, mask) > 2 * most) continue;
      let d = apart(w, x, most);
      if (d > most) continue;
      if (sound(x) === own) d -= 0.5;
      if (x[0] !== w[0]) d += 0.6; // (the first letter is seldom the wrong one)
      if (!best || d < best.d || (d === best.d && n > best.n)) best = { w: x, d, n };
    }
    return best && best.d <= most ? best : null;
  }
  /** Every word there is, and how often. */
  all() {
    if (!this.words) {
      this.words = new Map();
      for (const r of this.rows) for (const x of r.s.split(' ')) if (x.length > 2) (this.words.get(x) || this.words.set(x, { n: 0, m: letters(x) }).get(x)).n++;
    }
    return this.words;
  }

  // ---------------------------------------------------------------- giving it out
  letterOf(r) {
    return (r.letter ??= this.initial(r));
  }
  initial(r) {
    const who = people(r.author)[0] || '';
    const w = fold(who.replace(/\s+(?:of|the)\s.*$/i, '')).split(' ').filter(Boolean);
    const c = (w[/\s(?:of|the)\s/i.test(who) ? 0 : w.length - 1] || '')[0] || '';
    return /[a-z]/.test(c) ? c : '';
  }
  /** What was chosen and a row is not: a bit for each kind. */
  missing(r, q) {
    return (q.lang && r.lang !== q.lang ? 1 : 0) | (q.who && !this.whoOf(r).includes(q.who) ? 2 : 0) | (q.letter && this.letterOf(r) !== q.letter ? 4 : 0) | (q.sub && !(r.sub || '').includes(q.sub) ? 8 : 0) | (q.era && !(r.eras || []).includes(q.era) ? 16 : 0);
  }
  kept(hits, q) {
    return q.lang || q.who || q.letter || q.sub || q.era ? hits.filter(([, r]) => !this.missing(r, q)) : hits;
  }
  /** Each work once for a language and volume: the first of them. */
  static once(hits) {
    const seen = new Set();
    return hits.filter(([, r]) => {
      const k = `${r.id}|${r.vol}|${r.lang}`;
      return !seen.has(k) && seen.add(k);
    });
  }

  give(hits, { lib = null, lang = null, who = null, letter = null, sub = null, era = null, sort = '', one = false, from = 0, many = 60, mine = [], ...rest }, read = null) {
    const q = { lang: lang || read, who, letter, sub, era };
    // what there is of each kind, given all that was chosen of the others
    const counts = [new Map(), new Map(), new Map(), new Map(), new Map()];
    const add = (m, x) => m.set(x, (m.get(x) || 0) + 1);
    let list = [];
    const by = [];
    for (const h of hits) {
      const r = h[1];
      const no = this.missing(r, q);
      if (!no) list.push(h);
      if (!(no & ~1)) add(counts[0], r.lang);
      if (!(no & ~2)) by.push(h);
      if (!(no & ~4)) add(counts[2], this.letterOf(r));
      if (!(no & ~8)) for (const c of r.sub || '') add(counts[3], c);
      if (!(no & ~16)) for (const e of r.eras || []) add(counts[4], e);
    }
    const count = (some, of) => {
      const m = new Map();
      for (const [, r] of some) for (const x of of(r)) add(m, x);
      return m;
    };
    const most = (m) => [...m].sort((a, b) => b[1] - a[1]);
    const langs = most(counts[0]);
    // people: by the name most of the lists give them; those who were asked for by name before others
    const names = new Map();
    const asked = fold(`${rest.text || ''} ${rest.author || ''}`).split(' ').flatMap((w) => (w.length > 2 ? this.ways(w) : []));
    for (const [, r] of by) {
      const ids = this.whoOf(r);
      if (ids.length) people(r.author).forEach((n, i) => ids[i] && ((names.get(ids[i]) || names.set(ids[i], new Map()).get(ids[i])).set(n, (names.get(ids[i]).get(n) || 0) + 1)));
    }
    const persons = [...count(by, (r) => new Set(this.whoOf(r)))]
      .map(([id, n]) => {
        const all = [...(names.get(id) || [[id, 1]])].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length);
        return [id, n, all[0][0], all.some(([x]) => fold(x).split(' ').some((w) => asked.includes(w)))];
      })
      .sort((a, b) => b[3] - a[3] || b[1] - a[1])
      .slice(0, 40)
      .map((x) => x.slice(0, 3));
    // (two of one name: with the years they lived)
    const called = count(persons.map((x) => [0, x]), (x) => [x[2]]);
    for (const x of persons) {
      const d = called.get(x[2]) > 1 && this.lives.get(x[0])?.d;
      if (d) x[2] += ` ${d[2] ? 'c. ' : ''}${[d[0], d[1]].map((y) => (y === null ? '' : y < 0 ? `${-y} BC` : y)).join('–')}`;
    }
    const extra = (r) => FIRST[r.lib] + (mine.includes(r.lang) ? 5 : 0);
    const title = (r) => (r.sortTitle ??= inOrder(r.aka ? fold(r.aka) : r.t));
    const last = (r) => (r.sortName ??= ((w) => (w ? `${this.letterOf(r) || '~'}${/\s(?:of|the)\s/i.test(people(r.author)[0] || '') ? w : w.split(' ').reverse().join(' ')}` : '~~'))(fold(people(r.author)[0] || '')));
    const said = !!(rest.text || rest.title || rest.author || rest.tr || rest.exact);
    if (sort === 'title') list.sort((a, b) => natural.compare(title(a[1]), title(b[1])) || natural.compare(last(a[1]), last(b[1])));
    else if (!said) list = list.slice(); // (the lists stand in the order of their authors)
    else if (sort === 'author') list.sort((a, b) => natural.compare(last(a[1]), last(b[1])) || natural.compare(title(a[1]), title(b[1])));
    else list.sort((a, b) => Math.round(b[0] + extra(b[1])) - Math.round(a[0] + extra(a[1])) || natural.compare(title(a[1]), title(b[1])));
    if (one) list = Finder.once(list);
    // two that look the same in the list are told apart by their numbers
    const looks = (r) => `${r.lib}|${r.t}|${r.a}|${r.lang}|${r.m}`;
    const out = (some) => {
      const alike = new Map();
      for (const [, r] of list) alike.set(looks(r), (alike.get(looks(r)) || 0) + 1);
      return some.map(([, r]) => ({ lib: r.lib, title: r.title, author: r.author, lang: r.lang, key: r.key, more: r.more, ...(r.aka && fold(r.aka) !== r.m && { aka: r.aka }), ...(r.lib === 'gutenberg' && alike.get(looks(r)) > 1 && { no: r.key.split(' ', 1)[0] }) }));
    };
    const result = { total: list.length, langs, who: persons, subs: most(counts[3]), eras: Object.keys(ERAS).filter((e) => counts[4].has(e)).map((e) => [e, counts[4].get(e)]), letters: !said && lib ? [...counts[2].keys()].filter(Boolean).sort() : [], told: this.told };
    if (lib || rest.flat) return { ...result, rows: out(list.slice(from, from + many)) };
    const groups = new Map();
    for (const x of list) (groups.get(x[1].lib) || groups.set(x[1].lib, []).get(x[1].lib)).push(x);
    return { ...result, groups: [...groups].map(([name, l]) => ({ lib: name, total: l.length, rows: out(l.slice(0, many)) })) };
  }

  /** A pasted list: the best for each line. */
  list(all, q) {
    return all.map((line) => {
      // (“Plato, Republic (Jowett, 1888)”: the words count, not the year)
      const text = pointed(line)?.sure ? line : line.replace(/\(\s*(?:c(?:a|irca)?\.?\s*)?\d{3,4}(?:\s*[-–]\s*\d{2,4})?\s*\)|,?\s+\b1[5-9]\d\d\b\.?$/g, ' ').replace(/["“”„«»]|(?:^|\s)-(?=\S)/g, ' ');
      const r = this.find({ ...q, text, from: 0, many: 4, flat: true });
      return { line, rows: r.rows, total: r.total, instead: r.instead };
    });
  }
}
