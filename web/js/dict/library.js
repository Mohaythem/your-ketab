// The dictionaries there are, and those you have. None comes with the app: each is fetched when it is wanted, and stays on the
// device until it is thrown away. They lie on a site of their own (tools/dict); its list, index.json, says for each of them
//   { id, v: edition, code: language, name: it, to: what it is explained in, title, author, n: articles, words: bytes,
//     at: where it lies, if not beside the list; vols: [bytes …], scripts: [what it is written in], often: its commonest little words, letters: its alphabet, look: its binding }
// The list is kept too: what you have opens without a network.
import * as store from '../store.js';

export const HOST = 'https://proclus381.github.io/folio-dictionaries/';
const AT = '~dict/';
let host = HOST;
/** Another place to fetch them from (the tests). */
export const from = (url) => {
  host = url;
  list = null;
  fresh = false;
};

// ------------------------------------------------------------------ which there are
let list = null;
let fresh = false; // is it the site's own, or the one kept from before?
/** All of them, the one kept if there is no network; [] if there never was one. */
export function index() {
  if (list && (fresh || navigator.onLine === false)) return list;
  const was = list;
  list = (async () => {
    try {
      const res = await fetch(host + 'index.json', { cache: 'no-cache', signal: AbortSignal.timeout ? AbortSignal.timeout(12000) : undefined });
      if (!res.ok) throw new Error(res.status);
      const blob = await res.blob();
      const { dicts } = JSON.parse(await blob.text());
      fresh = true;
      store.putFile(AT + 'index', blob).catch(() => {});
      return dicts;
    } catch {
      if (was) return was;
      const kept = await store.getFile(AT + 'index').catch(() => null);
      if (!kept) list = null; // (asked again next time)
      return kept ? JSON.parse(await kept.text()).dicts : [];
    }
  })();
  return list;
}
export const sizeOf = (d) => d.words + d.vols.reduce((a, b) => a + b, 0);

// ------------------------------------------------------------------ which you have
const key = (d, part) => `${AT}${d.id}/${d.v}/${part}`;
let have = null; // the names of all their files
const keys = async () => (have ||= new Set(await store.fileKeys(AT).catch(() => [])));
const partsOf = (d) => ['words', ...d.vols.map((_, i) => i + 1)];
/** Those that are here, all of each. */
export async function mine() {
  const k = await keys();
  return (await index()).filter((d) => partsOf(d).every((p) => k.has(key(d, p))));
}
/** … and those of which some is still to come: with its words here, one can be asked, and brings the volume it needs. */
export async function usable() {
  const k = await keys();
  return (await index()).filter((d) => k.has(key(d, 'words')));
}
export async function isHere(d) {
  const k = await keys();
  return partsOf(d).every((p) => k.has(key(d, p)));
}
export async function remove(d) {
  jobs.get(d.id)?.stop.abort();
  await store.dropFiles(`${AT}${d.id}/`);
  have = null;
}

// ------------------------------------------------------------------ fetching
const jobs = new Map(); // id → { p: how much of it is here (0 … 1), stop, done, parts: Map(part → promise), on: Set(told) }
export const jobOf = (d) => jobs.get(d.id) || null;

/** All of a dictionary, one part after the other; `first` is wanted soonest. step(p) hears how far it is. */
export function bring(d, step = null, first = null) {
  let job = jobs.get(d.id);
  if (job) {
    if (step) job.on.add(step), step(job.p);
    if (first !== null) job.first = first;
    return job;
  }
  job = { p: 0, stop: new AbortController(), on: new Set(step ? [step] : []), first, waiting: new Map() };
  jobs.set(d.id, job);
  const all = sizeOf(d);
  let sum = 0;
  const count = (n) => {
    sum += n;
    job.p = Math.min(1, sum / all);
    for (const f of job.on) f(job.p);
  };
  const { signal } = job.stop;
  job.done = (async () => {
    const left = partsOf(d);
    while (left.length) {
      // (the words, then the volume somebody waits for, then the others)
      const k = left[0] === 'words' ? 0 : Math.max(0, left.indexOf(job.first));
      const [part] = left.splice(k, 1);
      const id = key(d, part);
      let blob = await store.getFile(id).catch(() => null);
      if (blob) count(part === 'words' ? d.words : d.vols[part - 1]);
      else {
        const res = await fetch(`${host === HOST && d.at ? d.at : host}${d.id}/${part === 'words' ? 'words.bin' : `${part}.pdf`}?v=${d.v}`, { signal });
        if (!res.ok) throw Object.assign(new Error(`${d.title}: ${res.status}`), { status: res.status });
        const bits = [];
        const r = res.body.getReader();
        for (let x; !(x = await r.read()).done; ) bits.push(x.value), count(x.value.length);
        blob = new Blob(bits, { type: part === 'words' ? 'application/gzip' : 'application/pdf' });
        try {
          await store.putFile(id, blob);
          have?.add(id);
        } catch (e) {
          throw Object.assign(new Error('There is no room left for it.'), { full: true, cause: e });
        }
      }
      job.waiting.get(part)?.ok(blob);
    }
    // (an edition before this one is not wanted any more)
    for (const k of await store.fileKeys(`${AT}${d.id}/`)) if (!k.startsWith(`${AT}${d.id}/${d.v}/`)) store.dropFiles(k).catch(() => {}), have?.delete(k);
  })();
  job.done.catch((e) => {
    for (const w of job.waiting.values()) w.no(e);
  }).finally(() => jobs.delete(d.id));
  return job;
}

/** One part of it ('words', or a volume's number from 1): the file. Fetched with all the rest if it isn't here. */
export async function part(d, which, step = null) {
  const had = await store.getFile(key(d, which)).catch(() => null);
  if (had) return had;
  const job = bring(d, step, which);
  let w = job.waiting.get(which);
  if (!w) {
    w = {};
    w.file = new Promise((ok, no) => Object.assign(w, { ok, no }));
    w.file.catch(() => {});
    job.waiting.set(which, w);
    store.getFile(key(d, which)).then((b) => b && w.ok(b), () => {}); // (come in the meantime?)
  }
  return w.file.finally(() => step && job.on.delete(step));
}
/** … only if it is here. */
export const partHere = (d, which) => store.getFile(key(d, which)).catch(() => null);
/** Something made of it on this device, kept beside its files (its text: search-worker.js), and thrown away with them. */
export const keepPart = (d, which, blob) => store.putFile(key(d, which), blob);

// ------------------------------------------------------------------ which suits a text
const SCRIPTS = ['Latin', 'Greek', 'Cyrillic', 'Han', 'Hiragana', 'Katakana', 'Hangul', 'Arabic', 'Hebrew', 'Devanagari', 'Bengali', 'Gurmukhi', 'Gujarati', 'Oriya', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Sinhala', 'Thai', 'Lao', 'Tibetan', 'Myanmar', 'Khmer', 'Georgian', 'Armenian', 'Ethiopic', 'Coptic', 'Syriac', 'Gothic', 'Cherokee', 'Mongolian', 'Canadian_Aboriginal', 'Tifinagh', 'Thaana', 'Glagolitic', 'Runic', 'Cuneiform', 'Egyptian_Hieroglyphs', 'Javanese', 'Balinese', 'Avestan', 'Old_Persian', 'Ugaritic', 'Phoenician', 'Old_Italic', 'Linear_B', 'Meetei_Mayek', 'Ol_Chiki', 'Nko', 'Yi', 'Chakma', 'Ahom', 'New_Tai_Lue', 'Tai_Le', 'Tai_Tham', 'Tai_Viet', 'Caucasian_Albanian', 'Tangut', 'Kayah_Li', 'Cham', 'Buginese', 'Sundanese', 'Tagalog', 'Batak', 'Lepcha', 'Limbu', 'Lisu', 'Vai', 'Bamum', 'Adlam', 'Osage', 'Osmanya', 'Deseret', 'Shavian', 'Ogham', 'Old_Turkic', 'Old_Hungarian', 'Old_Permic', 'Manichaean', 'Mandaic', 'Samaritan', 'Imperial_Aramaic', 'Old_South_Arabian', 'Old_North_Arabian', 'Lycian', 'Lydian', 'Carian', 'Cypriot', 'Linear_A', 'Brahmi', 'Kharoshthi', 'Kaithi', 'Grantha', 'Tirhuta', 'Sharada', 'Siddham', 'Syloti_Nagri', 'Newa', 'Miao', 'Bopomofo', 'Hanunoo', 'Rejang', 'Saurashtra', 'Phags_Pa', 'Elbasan', 'Palmyrene', 'Nabataean'].map((s) => [s, new RegExp(`\\p{Script=${s}}`, 'u')]);
/** What a word is written in: the script of its first letter. */
export function scriptOf(text) {
  const c = (text.match(/\p{L}/u) || [''])[0];
  return c ? (SCRIPTS.find(([, r]) => r.test(c)) || [''])[0] : '';
}

/** How often each dictionary's commonest words stand in a text, a word more if fewer languages have it. */
function weigh(dicts, text) {
  const share = new Map();
  for (const d of dicts) for (const w of (d.set ||= new Set((d.often || '').split(' ').filter(Boolean)))) share.set(w, (share.get(w) || 0) + 1);
  const count = new Map();
  // (without the accents and vowel signs that books leave out, or not: the lists are without)
  text = text.normalize('NFD').replace(/[\u064b-\u0652\u0670\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5]|(?<=\p{Script=Cyrillic})[\u0300\u0301]/gu, '').normalize('NFC');
  for (const w of text.toLowerCase().match(/[\p{L}\p{M}]+/gu) || []) if (share.has(w)) count.set(w, (count.get(w) || 0) + 1);
  const all = Math.log(1 + dicts.length);
  // (Chinese and Japanese put no space between words: they are told by their signs)
  const share2 = (re) => (text.match(re) || []).length / Math.max(1, (text.match(/\p{L}/gu) || []).length);
  const east = share2(/[\u3040-\u30ff]/g) > 0.04 ? 'ja' : share2(/[\uac00-\ud7a3]/g) > 0.2 ? 'ko' : share2(/\p{Script=Han}/gu) > 0.5 ? 'zh' : '';
  if (east) return new Map(dicts.map((d) => [d, d.code === east ? 1 : 0]));
  // … and how many letters of the text its language doesn't have
  const abc = new Map();
  for (const c of text.toLowerCase().match(/\p{L}/gu) || []) abc.set(c, (abc.get(c) || 0) + 1);
  const letters = [...abc.values()].reduce((a, b) => a + b, 0) || 1;
  const strange = (d) => {
    if (!d.letters) return 0;
    d.abc ||= new Set(d.letters);
    let n = 0;
    for (const [c, k] of abc) if (!d.abc.has(c)) n += k;
    return n / letters;
  };
  return new Map(dicts.map((d) => [d, [...d.set].reduce((n, w) => n + (count.get(w) || 0) * (0.35 + all - Math.log(share.get(w))), 0) * Math.exp(-60 * strange(d))]));
}

/**
 * The dictionaries for a word with these lines around it, the likeliest first: [{ d, k: how well it suits (1: the best), here }].
 * chosen: the ids somebody has picked before, the last one first.
 */
export async function suited(word, around, chosen = []) {
  const script = scriptOf(word);
  if (!script) return [];
  const dicts = (await index()).filter((d) => d.scripts.includes(script));
  const w = weigh(dicts, around);
  // (two dictionaries of one language suit alike)
  for (const d of dicts) for (const e of dicts) if (e.code === d.code && w.get(e) > w.get(d)) w.set(d, w.get(e));
  const most = Math.max(...w.values(), 0);
  const here = new Set((await usable()).map((d) => d.id));
  const rank = (d) => (chosen.indexOf(d.id) >= 0 ? 0.3 - 0.01 * chosen.indexOf(d.id) : 0) + (d.first ? 0.2 : 0);
  return dicts
    .map((d) => ({ d, k: most ? w.get(d) / most : 0, here: here.has(d.id) }))
    .sort((a, b) => b.k + rank(b.d) - a.k - rank(a.d) || b.d.n - a.d.n);
}

/** … and for a word that stands alone: those whose language has all of its letters; yours before the others, the large before the small. */
export async function likely(word) {
  const all = await suited(word, word);
  const own = (navigator.languages || []).map((l) => l.split('-')[0]);
  const abc = new Set(word.toLowerCase().normalize('NFC').match(/\p{L}/gu) || []);
  const fits = all.filter(({ d }) => !d.letters || [...abc].every((c) => d.letters.includes(c)));
  const rank = ({ d, k }) => (d.first ? 4 : 0) + (own.includes(d.code) ? 2 : 0) + k - (/^(?:small|mul)$/.test(d.code) || /^w-(?:small|mul)$/.test(d.id) ? 8 : 0);
  return (fits.length ? fits : all).sort((a, b) => rank(b) - rank(a) || b.d.n - a.d.n).map(({ d, here }) => ({ d, here }));
}
