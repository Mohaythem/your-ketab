// From a word as it stands in a text to its place in a dictionary. The list of forms (tools/dict/pack.mjs makes it) knows which
// entries each form may belong to, the likeliest first. What it doesn't know is tried with what the language joins to its words
// (l’homme, والكتاب), in Greek with the regular endings; and failing that, it is the place in the alphabet where the word would
// stand, as with any dictionary.
//
// The list, packed: a head (JSON); then the entries' words in the order of their letters, each with its page, column, line and
// size; then the forms, by letters too. Both in blocks of 32, each word told by what it doesn't share with the one before it,
// and before both, where each block begins. An entry is meant by how far it is, among the words, from where the form's own
// letters would stand. Only the blocks that are asked for are ever read: some lists have a million words.
import * as greek from './greek.js';
import * as any from './spell.js';

// what a word ends in in a text, and in the lexicon (letters only; tried in this order, the longest that fits first)
const ENDINGS = [
  ['ομενοσ ομενη ομενον ομενου ομενησ ομενω ομενοι ομεναι ομενα ομενων ομενοισ ομεναισ ομενουσ ομενασ', 'ω ομαι'],
  ['ουμενοσ ουμενη ουμενον ουμενου ουμενησ ουμενω ουμενοι ουμενα ουμενων ουμενοισ ουμενουσ ουμενασ', 'εω οω εομαι'],
  ['ωμενοσ ωμενη ωμενον ωμενου ωμενησ ωμενω ωμενοι ωμενα ωμενων ωμενοισ ωμενουσ', 'αω αομαι'],
  ['ουντοσ ουντι ουντα ουντεσ ουντων ουντασ ουσησ ουσαν ουσαι ουσων ουν', 'εω οω'],
  ['οντοσ οντι οντα οντεσ οντων οντασ ουσα ουσησ ουση ουσαν ουσαι ουσων ουσασ', 'ω'],
  ['ωντοσ ωντι ωντα ωντεσ ωντων ωντασ ωσα ωσησ ωση ωσαν', 'αω'],
  ['σαντοσ σαντι σαντα σαντεσ σαντων σαντασ σασα σασησ σασαν σασαι σασ σαι σαντ', 'ω ζω εω'],
  ['θεντοσ θεντι θεντα θεντεσ θεντων θεντασ θεισα θεισησ θεισαν θεισαι θεισων θηναι θεισ θεν', 'ω εω οω αω ζω'],
  ['ησεωσ ησει ησιν ησεισ ησεων ησεσι ησεσιν', 'ησισ'],
  ['εωσ ει ιν εισ εων εσι εσιν ι', 'ισ υσ ευσ'],
  ['εωσ εα ευ εισ εασ εων ευσι ευσιν', 'ευσ'],
  ['ματοσ ματι ματα ματων μασι μασιν ματοιν', 'μα'],
  ['οτητοσ οτητι οτητα οτητεσ οτητων οτησι οτησιν οτητασ', 'οτησ'],
  ['ιδοσ ιδι ιδα ιδεσ ιδων ισι ισιν ιδασ', 'ισ'],
  ['αδοσ αδι αδα αδεσ αδων ασι ασιν αδασ', 'ασ'],
  ['ορος ορι ορα ορεσ ορων ορσι ορσιν ορασ', 'ωρ'],
  ['ηροσ ηρι ηρα ηρεσ ηρων ηρσι ηρσιν ηρασ', 'ηρ'],
  ['ονοσ ονι ονα ονεσ ονων οσι οσιν ονασ ον', 'ων'],
  ['ωνοσ ωνι ωνα ωνεσ ωνων ωσι ωσιν ωνασ', 'ων'],
  ['κοσ κι κα κεσ κων ξι ξιν κασ', 'ξ'],
  ['γοσ γι γα γεσ γων ξι ξιν γασ', 'ξ'],
  ['ουσ ει η εων εσι εσιν εσ', 'οσ ησ'],
  ['οτεροσ οτερα οτερον οτερου οτερασ οτερω οτεροι οτερων οτεροισ οτερουσ οτατοσ οτατη οτατον οτατου οτατησ οτατω οτατοι οτατα οτατων οτατουσ', 'οσ'],
  ['ωτεροσ ωτερα ωτερον ωτερου ωτερασ ωτερω ωτεροι ωτερων ωτεροισ ωτερουσ ωτατοσ ωτατη ωτατον ωτατου ωτατησ ωτατω ωτατοι ωτατα ωτατων ωτατουσ', 'οσ'],
  ['ικωσ ωσ', 'οσ ησ υσ'],
  ['ου ω ον οι ων οισ οισι οισιν ουσ ε η ησ ην αι αισ αισι αισιν ασ α αν οιν', 'οσ ον η α'],
  ['ησ η ην αι ων αισ αισι αισιν ασ α αν', 'η α'],
  ['ου η ην αι ων αισ ασ α', 'ησ ασ'],
  ['εισ ει ομεν ετε ουσι ουσιν ειν οι οιεν ετω οντων εται ονται εσθαι ομεθα εσθε ηται ωνται οιτο οιντο ομαι ωσι ωσιν ησ η ητε ωμεν', 'ω ομαι'],
  ['ειν ει εισ ουμεν ειτε ουσι ουσιν οιη ειται ουνται εισθαι ουμεθα ησει ησειν ησαι ησασ ησω ησομεν ησουσι ησουσιν ηται ηθηναι ουμαι', 'εω εομαι'],
  ['αν α ασ ωμεν ατε ωσι ωσιν αται ωνται ασθαι ησει ησαι ησω ησειν ωμαι', 'αω αομαι'],
  ['ουν οι οισ ουμεν ουτε ουσι ουσιν ουται ουνται ουσθαι ωσαι ωσει ωθηναι', 'οω'],
].map(([from, to]) => [from.replace(/ς/g, 'σ').split(' ').sort((a, b) => b.length - a.length), to.split(' ')]);

const u16 = (b, i) => b[i] | (b[i + 1] << 8);
const u32 = (b, i) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16)) + b[i + 3] * 0x1000000;
const KEPT = 400; // blocks of words
// what is written together with a word, and isn't it
const BEFORE = { ar: ['وال', 'بال', 'فال', 'كال', 'لل', 'ال', 'و', 'ف', 'ب', 'ل', 'ك', 'س'], he: ['וה', 'שה', 'וב', 'ול', 'ומ', 'מה', 'ה', 'ו', 'ב', 'ל', 'מ', 'כ', 'ש'] };
const BEHIND = { la: ['que', 'ne', 've', 'cum'] };
/** Latin as others spell it: SENATVS, uideo, jam → senatus, video, iam. */
const latins = (s) => {
  const u = s.replace(/v/g, 'u').replace(/j/g, 'i');
  return [u, u.replace(/(?<![a-z])u(?=[aeiouāēīōū])|(?<=[aeioāēīō])u(?=[aeiouāēīōū])/g, 'v')].filter((t, i, all) => t !== s && all.indexOf(t) === i);
};
// languages that make one word of several
const JOINED = new Set(['de', 'nl', 'af', 'lb', 'fy', 'nds', 'sv', 'da', 'nb', 'nn', 'is', 'fo', 'fi', 'et', 'hu', 'gsw', 'bar', 'yi']);

/** Is it surely a German noun's plural or case? By an umlaut the noun has not, by -ern, or by -n after its -e: Häusern, Weibern, Sitten.
    (By a mere -e, -s or -en it is as often another word: Muse is not of Mus, Eis not of Ei, Reifen not of Reif.) */
const declined = (form, noun) => {
  const plain = (w) => w.toLowerCase().replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u');
  const [f, n] = [plain(form), plain(noun)];
  if (!f.startsWith(n)) return false;
  const end = f.slice(n.length);
  if (end === 'ern' || (end === 'n' && n.endsWith('e'))) return true;
  return /^(?:e|n|en|er)$/.test(end) && !form.toLowerCase().startsWith(noun.toLowerCase());
};

export class Finder {
  /** bytes: the list, unpacked. code: the language it is of. */
  constructor(bytes, code = '') {
    this.b = bytes;
    this.code = code;
    const n = u16(bytes, 0) | (bytes[2] << 16);
    const h = (this.head = JSON.parse(new TextDecoder().decode(bytes.subarray(3, 3 + n))));
    this.signs = Array.from(h.signs);
    this.words = h.words;
    this.wordAt = 3 + n; // the blocks' places, 4 bytes each; then the blocks
    this.formAt = this.wordAt + 4 * h.blocks[0] + h.long;
    this.kept = new Map();
    const { bareOf, formOf } = h.spell === 'grc' ? greek : any;
    this.bareOf = bareOf;
    this.formOf = formOf;
  }

  /** One word's signs from i on, after the one before it. Leaves this.i behind them. */
  told(i, was) {
    const { b, signs } = this;
    const out = was.slice(0, b[i++]);
    const num = () => {
      let v = 0;
      let sh = 0;
      let c;
      do {
        c = b[i++];
        v |= (c & 127) << sh;
        sh += 7;
      } while (c & 128);
      return v;
    };
    for (let m = num(); m > 0; m--) out.push(signs[num()]);
    this.i = i;
    return out;
  }

  /** A block of words: [{ word, bare, page, spot, size }]. */
  some(k) {
    let list = this.kept.get(k);
    if (list) return list;
    const { b, wordAt, head } = this;
    let i = wordAt + 4 * head.blocks[0] + u32(b, wordAt + 4 * k);
    list = [];
    let was = [];
    for (let q = 32 * k; q < Math.min(32 * k + 32, head.words); q++) {
      was = this.told(i, was);
      i = this.i;
      const word = was.join('');
      list.push({ word, bare: this.bareOf(word) || word, page: u16(b, i), spot: b[i + 2], size: b[i + 3] });
      i += 4;
    }
    if (this.kept.size > KEPT) this.kept.delete(this.kept.keys().next().value);
    this.kept.set(k, list);
    return list;
  }
  /** Word k. */
  get(k) {
    return k >= 0 && k < this.words ? this.some(k >> 5)[k & 31] : null;
  }

  /** Where letters stand among the words: the first that doesn't come before them. */
  at(bare) {
    let lo = 0;
    let hi = this.words;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (this.get(m).bare < bare) lo = m + 1;
      else hi = m;
    }
    return lo;
  }

  /** A block's forms: [form, where its entries are told]. */
  block(k) {
    const { b, head, formAt } = this;
    let i = formAt + 4 * head.blocks[1] + u32(b, formAt + 4 * k);
    const out = [];
    let was = [];
    for (let q = 32 * k; q < Math.min(32 * k + 32, head.forms); q++) {
      was = this.told(i, was);
      i = this.i;
      const to = [];
      for (let m = b[i++]; m > 0; m--) {
        let v = 0;
        let sh = 0;
        let c;
        do {
          c = b[i++];
          v |= (c & 127) << sh;
          sh += 7;
        } while (c & 128);
        to.push(v & 1 ? -((v + 1) >> 1) : v >> 1);
      }
      out.push([was.join(''), to]);
    }
    return out;
  }

  /** All forms with these letters: [form, [place among the words …]]. */
  forms(bare) {
    const many = this.head.blocks[1];
    if (!many) return [];
    let lo = 0;
    let hi = many - 1;
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1;
      if (this.bareOf(this.block(m)[0][0]) < bare) lo = m;
      else hi = m - 1;
    }
    const out = [];
    const at = this.at(bare);
    for (let k = lo; k < many; k++) {
      let past = false;
      for (const [f, to] of this.block(k)) {
        const l = this.bareOf(f);
        if (l === bare) out.push([f, to.map((d) => at + d)]);
        else if (l > bare) past = true;
      }
      if (past) break;
    }
    return out;
  }

  /** The words a form may be of, the likeliest first: places among the words. Empty: it isn't known. */
  known(form) {
    const bare = this.bareOf(form);
    if (!bare) return [];
    const all = this.forms(bare);
    const same = all.find(([f]) => f === form);
    const own = [];
    for (let k = this.at(bare); this.get(k)?.bare === bare; k++) own.push(k);
    if (same) return same[1];
    if (!all.length && own.length === 1 && this.formOf(this.get(own[0]).word) === form) return own; // (left out of the list: pack.mjs)
    if (this.head.spell !== 'grc') {
      // (first what is written just so, then what has the same letters)
      const like = (k) => this.get(k).size + (this.formOf(this.get(k).word) === form ? 1000 : 0);
      return [...new Set([...own.sort((a, b) => like(b) - like(a)), ...all.flatMap(([, to]) => to)])];
    }
    // (written with other accents, or none: or it's another word with the same letters, ὅλα and ὄλα)
    const some = new Set([...all.flatMap(([, to]) => to), ...own]);
    if (!some.size) return [];
    const rough = (s) => /^[^\u0370-\u03ff]*[\u0370-\u03ff]{1,2}[\u0300-\u036f]*\u0314/.test(s.normalize('NFD'));
    const is = rough(form);
    const like = (k) => this.get(k).size + (rough(this.get(k).word) === is ? 70 : 0);
    for (const k of this.guessed(bare)) if (rough(this.get(k).word) === is) some.add(k);
    return [...some].sort((a, b) => like(b) - like(a));
  }

  /** The same by the regular endings (Greek). */
  guessed(bare) {
    if (this.head.spell !== 'grc') return [];
    const found = new Map();
    for (const [from, to] of ENDINGS)
      for (const e of from) {
        if (!bare.endsWith(e) || bare.length - e.length < 2) continue;
        for (const t of to) {
          const l = bare.slice(0, -e.length) + t;
          for (let k = this.at(l); this.get(k)?.bare === l; k++) if (!found.has(k)) found.set(k, this.get(k).size + 14 * e.length);
        }
        break;
      }
    return [...found.keys()].sort((a, b) => found.get(b) - found.get(a)).slice(0, 3);
  }

  /** … and by what other languages write together. */
  parted(form) {
    const { code } = this;
    const tries = code === 'la' ? latins(form) : [];
    const cut = form.lastIndexOf('’');
    // (l’homme: what comes after; John’s: what comes before)
    if (cut > 0 && cut < form.length - 1) tries.push(...(form.length - cut > 3 ? [form.slice(cut + 1), form.slice(0, cut + 1), form.slice(0, cut)] : [form.slice(0, cut), form.slice(cut + 1)]));
    if (/[-‐‑]/.test(form)) tries.push(form.replace(/[-‐‑]/g, ''), ...form.split(/[-‐‑]/).sort((a, b) => b.length - a.length));
    tries.push(...any.inner(code, form));
    for (const t of BEFORE[code] || []) if (form.startsWith(t) && form.length > t.length + 1) tries.push(form.slice(t.length));
    for (const s of BEHIND[code] ? [form, ...tries] : []) for (const t of BEHIND[code]) if (s.endsWith(t) && s.length > t.length + 2) tries.push(s.slice(0, -t.length));
    for (const t of tries) {
      const got = t && this.known(t);
      if (got && got.length) return got;
    }
    return JOINED.has(code) ? this.joined(form) : [];
  }

  /** Two words made one, Meerluft: the second, which says what it is, and the first. The longest second one that leaves a word before it. */
  joined(form) {
    const s = [...form];
    for (let k = 3; k <= s.length - 3; k++) {
      const behind = this.known(s.slice(k).join(''));
      if (!behind.length) continue;
      const first = s.slice(0, k).join('');
      for (const t of [first, first.replace(/(?:es|en|er|s|n|e)$/, ''), first + 'e', first + 'en']) {
        const before = t.length > 2 ? this.known(t) : [];
        if (before.length) return [behind[0], before[0]];
      }
    }
    return [];
  }

  /** The first words that begin with these letters (Greek ones may be typed in ours: logos): their places. */
  begin(text, many) {
    const out = [];
    for (const bare of this.head.spell === 'grc' && !greek.isGreek(text) ? greek.typed(text) : [this.bareOf(this.formOf(text) || text)]) {
      if (!bare) continue;
      for (let k = this.at(bare); k < this.words && this.get(k).bare.startsWith(bare) && out.length < many * 8; k++) out.push(k);
    }
    // (the word itself, then the shorter, and those there is more to say of)
    const rank = (k) => ((w) => w.bare.length - 0.03 * w.size)(this.get(k));
    return out.length > many ? out.sort((a, b) => rank(a) - rank(b)).slice(0, many) : out;
  }

  /** Is it one it knows? (in any of its forms) */
  has(text) {
    const form = this.formOf(text);
    return !!form && (this.known(form).length > 0 || this.parted(form).length > 0);
  }

  /** A word of a text → { sure, places: [k …] }; not sure: only near where it would stand. */
  find(text) {
    const form = this.formOf(text);
    const bare = this.bareOf(form);
    if (!bare) return null;
    // (a word once, though it has several entries: they stand one below the other)
    const ok = (places) => {
      const had = new Set();
      const once = places.filter((k) => !had.has(this.get(k).word) && had.add(this.get(k).word));
      return { form, sure: true, places: once.slice(0, 4) };
    };
    let got = this.known(form);
    if (got.length && this.head.spell !== 'grc') {
      // (went is of go before it is somebody's name; and a small “dell’arte” is not the family Dell’Arte at all)
      const small = /^\P{Lu}*$/u.test(text);
      const named = (k) => /^\P{L}*\p{Lu}/u.test(this.get(k).word);
      if (small && got.every(named)) got = [...this.parted(form), ...got];
      if (this.code === 'en' && form.endsWith('’s')) got = [...new Set([...this.known(form.slice(0, -2)), ...got])];
      if (small) got = [...got.filter((k) => !named(k)), ...got.filter(named)];
      else if (this.code === 'de') got = [...got.filter(named), ...got.filter((k) => !named(k))];
    }
    if (got.length > 1 && this.head.spell !== 'grc') {
      // (a rare word that looks like a form of a common one: said is rather of say)
      const { size, word } = this.get(got[0]);
      const more = this.formOf(word) === form ? got.findIndex((k, i) => i && !/^\p{Lu}/u.test(this.get(k).word) && this.get(k).size > size + 48) : -1;
      if (more > 0) got.unshift(...got.splice(more, 1));
      // (Häusern is a village, but rather of Haus)
      else if (this.code === 'de' && this.formOf(word) === form && /^\p{Lu}/u.test(word)) {
        const noun = got.findIndex((k, i) => i && this.get(k).size > size + 35 && /^\p{Lu}/u.test(this.get(k).word) && declined(word, this.get(k).word));
        if (noun > 0) got.unshift(...got.splice(noun, 1));
      }
    }
    if (got.length) return ok(got);
    if (this.head.spell === 'grc') {
      if (form.endsWith('’')) {
        const cut = form.slice(0, -1).replace(/ς$/, 'σ');
        for (const v of ['ε', 'α', 'ο', 'ι', 'αι']) {
          got = this.known(this.formOf(cut.replace(/θ$/, 'τ').replace(/φ$/, 'π').replace(/χ$/, 'κ') + v));
          if (!got.length) got = this.known(this.formOf(cut + v));
          if (got.length) return ok(got);
        }
      }
      // (a verb's second accent, a -ν at its end, a word run together with τε or περ)
      for (const [end, to] of [[/ν$/, ''], [/(τε|περ|γε)$/, '']]) {
        if (!end.test(bare) || bare.length < 6) continue;
        const all = this.forms(bare.replace(end, to)).flatMap(([, t]) => t);
        if (all.length) return ok([...new Set(all)]);
      }
      got = this.guessed(bare);
    } else got = this.parted(form);
    if (got.length) return ok(got);
    // (of its two neighbours, the one that begins more like it)
    const k = Math.min(this.at(bare), this.words - 1);
    const like = (w) => {
      let n = 0;
      while (n < bare.length && w[n] === bare[n]) n++;
      return n;
    };
    return { form, sure: false, places: [k && like(this.get(k - 1).bare) > like(this.get(k).bare) ? k - 1 : k] };
  }

  /** An entry's place: { page (from 0, after what stands before the letters, through all volumes), vol, col, line, word }. */
  place(k) {
    const { word, bare, page, spot } = this.get(k);
    const { vols } = this.head;
    let vol = vols.length - 1;
    while (vol && vols[vol].from > page) vol--;
    return { page, vol, col: spot >> 7, line: spot & 127, word, bare };
  }
}
