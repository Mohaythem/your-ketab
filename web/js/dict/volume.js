// The words of a dictionary's volume, straight out of its file. pdf.js needs three to four times as long for a page of a dictionary, which
// makes ten minutes for the English one instead of two; but these PDFs are Folio's own (type/pdf.js): upright lines, a few kinds of sign. Who
// changes what is written there has to look here.
//
// The search finds with this (search-worker.js) and marks with this (Lexicon: the reader's words), so both count the same letters.
// Only the first half of the work is done anew, which makes pieces of text of the signs and their places, with pdf.js's own rules
// for where a space is and which way Hebrew and Arabic run; lines are made of those by text.js, as in any book. In one thing it
// does better than pdf.js, which holds any sign that has an accent with it for an accent, one without width (А́льпы, กัมพูชา), and
// tears those words apart.
import { readPage } from '../text.js';

const latin = new TextDecoder('latin1');
/** (Written into it by hand: by way of a Blob each page would wait 4 ms for the browser's other processes.) */
const inflate = async (bytes) => {
  const { readable, writable } = new DecompressionStream('deflate');
  const w = writable.getWriter();
  w.write(bytes).catch(() => {});
  w.close().catch(() => {});
  return new Uint8Array(await new Response(readable).arrayBuffer());
};

export class Volume {
  /** file: a Blob. Only what is asked for is read from it. */
  constructor(file) {
    this.file = file;
    this.kinds = new Map(); // a typeface's object → its signs
  }
  /** Where everything is in it. */
  open() {
    return (this.opened ||= this.look());
  }
  async look() {
    const { file } = this;
    const end = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(await file.slice(-64).text());
    if (!end) throw new Error('no PDF of ours');
    const table = latin.decode(await file.slice(+end[1]).arrayBuffer());
    const [, many] = /^xref\n0 (\d+)\n/.exec(table);
    const from = table.indexOf('\n', 5) + 1;
    this.where = new Float64Array(+many + 1);
    for (let i = 1; i < +many; i++) this.where[i] = +table.substr(from + 20 * i, 10);
    this.where[many] = +end[1];
    const top = await this.dict(+/\/Root (\d+) 0 R/.exec(table)[1]);
    const tree = await this.dict(+/\/Pages (\d+) 0 R/.exec(top)[1]);
    this.kids = /\/Kids \[([^\]]*)\]/.exec(tree)[1].match(/\d+(?= 0 R)/g).map(Number);
  }

  // ------------------------------------------------------------------ its objects
  /** An object's bytes; those of the pages at hand come out of one piece of the file (near). */
  async bytes(i) {
    const { where, near, file } = this;
    const [a, b] = [where[i], where[i + 1]];
    if (near && a >= near.at && b <= near.at + near.b.length) return near.b.subarray(a - near.at, b - near.at);
    return new Uint8Array(await file.slice(a, b).arrayBuffer());
  }
  async dict(i) {
    return latin.decode(await this.bytes(i));
  }
  async stream(i) {
    const b = await this.bytes(i);
    const head = latin.decode(b.subarray(0, 300));
    const from = head.indexOf('stream\n') + 7;
    return inflate(b.subarray(from, from + +/\/Length (\d+)/.exec(head)[1]));
  }

  /** What each sign of a typeface says, how wide it is, and what it is: 1 a space, 2 an accent, 3 nothing. */
  async kind(ref) {
    let k = this.kinds.get(ref);
    if (k) return k;
    const font = await this.dict(ref);
    const cid = await this.dict(+/\/DescendantFonts \[(\d+) 0 R/.exec(font)[1]);
    const map = latin.decode(await this.stream(+/\/ToUnicode (\d+) 0 R/.exec(font)[1]));
    const own = await this.dict(+/\/FontDescriptor (\d+) 0 R/.exec(cid)[1]);
    const [up, down] = ['Ascent', 'Descent'].map((w) => +new RegExp(`/${w} (-?\\d+)`).exec(own)[1] / 1000);
    const all = [...map.matchAll(/^<([0-9a-f]{4})> <([0-9a-f]*)>$/gm)].map(([, c, says]) => [parseInt(c, 16), says]);
    const many = all.reduce((n, [c]) => Math.max(n, c), 0) + 1;
    k = { says: new Array(many).fill(''), wide: new Float64Array(many).fill(+/\/DW (\d+)/.exec(cid)[1]), as: new Uint8Array(many), style: { fontFamily: 'sans-serif', ascent: up, descent: down } };
    for (const [code, says] of all) {
      let s = '';
      for (let i = 0; i < says.length; i += 4) s += String.fromCharCode(parseInt(says.substr(i, 4), 16));
      k.says[code] = s;
      k.as[code] = /^\s/.test(s) ? 1 : /^\p{Mn}+$/u.test(s) ? 2 : /^\P{Mn}*\p{Cf}$/u.test(s) ? 3 : 0;
    }
    for (const [, from, ws] of cid.slice(cid.indexOf('/W [') + 4).matchAll(/(\d+) \[([^\]]*)\]/g)) ws.split(' ').forEach((w, i) => (k.wide[+from + i] = +w));
    for (const [c] of all) if (!k.wide[c] && !k.as[c] && /\p{Mn}/u.test(k.says[c])) k.as[c] = 2;
    this.kinds.set(ref, k);
    return k;
  }

  // ------------------------------------------------------------------ its pages
  /** A page, as readPage wants one of pdf.js's documents to give it. */
  async getPage(n) {
    await this.open();
    const page = await this.dict(this.kids[n - 1]);
    const [W, H] = /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(page).slice(1).map(Number);
    const kinds = {};
    const styles = {};
    for (const [, name, ref] of page.matchAll(/\/(F\d+) (\d+) 0 R/g)) styles[name] = (kinds[name] = await this.kind(+ref)).style;
    const items = itemsOf(await this.stream(+/\/Contents (\d+) 0 R/.exec(page)[1]), kinds, W, H);
    return { getTextContent: () => ({ items, styles }), getViewport: () => ({ width: W, height: H, transform: [1, 0, 0, -1, 0, H] }), cleanup() {} };
  }

  /** Pages from … to (both included), one after the other: { n, str, lines } (as readPage has them). */
  async *pages(from, to) {
    await this.open();
    const { where, kids } = this;
    // (a page's words lie just before it)
    const at = where[kids[from - 1] - 1];
    this.near = { at, b: new Uint8Array(await this.file.slice(at, where[kids[to - 1] + 1]).arrayBuffer()) };
    try {
      for (let n = from; n <= to; n++) yield { n, ...(await readPage(this, n)) };
    } finally {
      this.near = null;
    }
  }
}

// ------------------------------------------------------------------ signs → pieces of text
/** What stands on a page, as pdf.js's getTextContent has it (its names for things stand in brackets, to compare). */
function itemsOf(b, kinds, W, H) {
  const items = [];
  // the piece at hand (textContentItem)
  let str = '';
  let on = false;
  let width = 0;
  let high = 0;
  let at = null; // its transform
  let [px, py, pw, ph] = [0, 0, 0, 0]; // (its place, and how wide and high its type is)
  let begun = false; // … that is, the last sign's (prevTransform)
  let size = 0;
  let face = '';
  let kind = null;
  let stretch = 1;
  let rise = 0;
  let [lx, ly, x] = [0, 0, 0]; // the line's beginning (textLineMatrix), and how far along it we are
  // the last two letters (twoLastChars): a space that is written is only told once there is something after it
  let [older, last] = [' ', ' '];
  let piece = 0; // the size the piece's limits go by
  const reset = () => (older = last = ' ');
  const now = () => [size * stretch, 0, 0, size, x, ly + rise];
  const flush = (hasEOL = false) => {
    if (!on) return;
    items.push({ str: readable(str), width: Math.abs(width), transform: at, fontName: face, hasEOL });
    on = false;
    str = '';
  };
  const lineEnd = () => {
    reset();
    if (on) flush(true);
    else items.push({ str: '', width: 0, transform: now(), fontName: face, hasEOL: true });
  };
  const space = (w) => items.push({ str: ' ', width: w, transform: [pw, 0, 0, ph, px, py], fontName: face, hasEOL: false });
  /** Where the next sign stands, against the last (compareWithLastPosition). False: beyond the page. */
  const next = (wide) => {
    const y = ly + rise;
    if (x + wide < 0 || x > W || y < 0 || y > H) return false;
    if (!begun || (px === x && py === y)) return true;
    const by = x - px;
    const up = Math.abs(y - py);
    const s = Math.sign(width);
    if (by < s * -0.2 * piece) {
      if (up > 0.5 * high) lineEnd();
      else {
        reset();
        flush();
      }
      return true;
    }
    if (up > high) {
      lineEnd();
      return true;
    }
    if (by <= s * 0.03 * piece) reset();
    if (by <= s * 0.102 * piece) {
      if (older !== ' ' && last === ' ') {
        reset();
        flush();
        space(Math.abs(by));
      } else width += by;
    } else if (by <= s * 0.6 * piece) {
      reset();
      if (on) {
        str += ' ';
        width += by;
      } else space(Math.abs(by));
    } else {
      flush();
      reset();
      space(Math.abs(by));
    }
    if (up > 0.25 * high) flush();
    return true;
  };
  /** A sign that says u, where we are. free: it stands on the one before it, wherever that is. */
  const letter = (u, wide, free = false) => {
    if (!free && !next(wide)) return;
    if (!on) {
      on = true;
      at = now();
      width = 0;
      high = piece = size;
    }
    if (wide) {
      width += wide;
      begun = true;
      px = x + wide;
      py = ly + rise;
      pw = size * stretch;
      ph = size;
    }
    if (older !== ' ' && last === ' ') str += ' ';
    older = last;
    last = u;
    str += u;
  };
  // (Hebrew's and Arabic's vowels come before their letter, in no width of their own, and say both; the letter itself comes
  // after them and says nothing)
  let vowel = '';
  const alone = () => {
    if (vowel) letter(vowel, 0, true);
    vowel = '';
  };
  /** Some signs, and the gap after them (buildTextContentItem). */
  const put = (codes, gap) => {
    for (let i = 0; i < codes.length; i++) {
      const c = codes[i];
      const as = kind.as[c];
      const wide = (kind.wide[c] * size * stretch) / 1000;
      const u = kind.says[c];
      if (as === 3) {
        if (!wide) {
          // (one more vowel)
        } else if (vowel) {
          letter(vowel, wide);
          vowel = '';
        } else if (on && x + wide > px && py === ly + rise) {
          // (a part of the sign before it: as far as it reaches, that one does)
          width += x + wide - px;
          px = x + wide;
        }
      } else {
        alone();
        if (as === 1) {
          older = last;
          last = ' ';
        } else if (as === 2 && !wide && /\P{Mn}/u.test(u)) vowel = u;
        else letter(u, as === 2 ? 0 : wide, as === 2);
      }
      x += wide;
    }
    x += gap * stretch;
  };

  let got = []; // the numbers before an operator
  let name = '';
  const N = b.length;
  let i = 0;
  const number = () => {
    const minus = b[i] === 45;
    if (minus) i++;
    let v = 0;
    let part = 0;
    for (; b[i] === 46 || (b[i] >= 48 && b[i] < 58); i++) {
      if (b[i] === 46) part = 1;
      else {
        v = v * 10 + b[i] - 48;
        part *= 10;
      }
    }
    if (part) v /= part;
    return minus ? -v : v;
  };
  while (i < N) {
    const c = b[i];
    if (c <= 32) i++;
    else if (c === 91) {
      // [<signs>gap<signs>…] TJ
      let codes = [];
      for (i++; b[i] !== 93 && i < N; ) {
        if (b[i] === 60) {
          for (i++; b[i] !== 62 && i < N; i += 4) codes.push((nib(b[i]) << 12) | (nib(b[i + 1]) << 8) | (nib(b[i + 2]) << 4) | nib(b[i + 3]));
          i++;
          continue;
        }
        const from = i;
        const gap = number();
        if (i === from) throw new Error('no gap between signs');
        if (gap) {
          put(codes, (-gap * size) / 1000);
          codes = [];
        }
      }
      i++;
      if (codes.length) put(codes, 0);
    } else if (c === 47) {
      const from = ++i;
      while (b[i] > 32) i++;
      name = latin.decode(b.subarray(from, i));
    } else if (c === 45 || c === 46 || (c >= 48 && c < 58)) got.push(number());
    else {
      let op = 0;
      for (; b[i] > 32 && b[i] !== 91 && b[i] !== 47; i++) op = (op << 8) | b[i];
      if (op === TF) {
        if (face !== name || size !== got[0]) {
          alone();
          flush();
          face = name;
          kind = kinds[name];
          [size] = got;
        }
      } else if (op === TD) [x, lx, ly] = [lx + got[0], lx + got[0], ly + got[1]];
      else if (op === TM) [x, lx, ly] = [got[4], got[4], got[5]];
      else if (op === TZ) stretch = got[0] / 100;
      else if (op === TS) [rise] = got;
      else if (op === BT) lx = ly = x = 0;
      else if (op === DO) flush();
      if (got.length) got = [];
    }
  }
  alone();
  flush();
  return items;
}
const [TF, TD, TM, TZ, TS, BT, DO] = ['Tf', 'Td', 'Tm', 'Tz', 'Ts', 'BT', 'Do'].map((o) => (o.charCodeAt(0) << 8) | o.charCodeAt(1));
const nib = (c) => (c < 58 ? c - 48 : (c | 32) - 87);

// ------------------------------------------------------------------ Hebrew and Arabic, which stand on the page from left to right
const OLD = /[\u00a0\u00b5\u037e\u0eb3\u2000-\u200a\u202f\u2126\ufb00-\ufb04\ufb06\ufb20-\ufb36\ufb38-\ufb3c\ufb3e\ufb40-\ufb41\ufb43-\ufb44\ufb46-\ufba1\ufba4-\ufba9\ufbae-\ufbb1\ufbd3-\ufbdc\ufbde-\ufbe7\ufbea-\ufbf8\ufbfc-\ufbfd\ufc00-\ufc5d\ufc64-\ufcf1\ufcf5-\ufd3d\ufd88\ufdf4\ufdfa-\ufdfb\ufe71\ufe77\ufe79\ufe7b\ufe7d]+/gu;
const AFAR = /[\u0590-\u08ac\ufb1d-\ufdff\ufe70-\ufeff\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u; // (and the old scripts pdf.js leaves as they stand)
const readable = (s) => {
  if (!/[^\x20-\x7e]/.test(s)) return s;
  s = s.replace(OLD, (t) => t.normalize('NFKC')).replace(/\ufb05/g, 'ſt');
  return AFAR.test(s) ? inOrder(s) : s;
};
// What each letter is for that (Unicode's names shortened: A Arabic letter, N Arabic number, E number, S T C what stands in and
// about numbers, M vowel sign, O neutral, W space), for the first 256 signs and Arabic's
const spelt = (t) => t.replace(/([A-Z])(\d+)/g, (_, c, n) => c.repeat(+n));
const FIRST = spelt('X9PBPWBX14B3PWO2T3O5SCSC2E10CO6L26O6L26O4X6BX26COT4O4LO2XO2T2E2OLO3ELO5L23OL31OL8');
const ARABIC = spelt('N6O2AT2ACAO2M11A48M21N10TN2A3MA101M7NOM6A2M2OM4A2E10A6');
const typeOf = (c) => (c < 256 ? FIRST[c] : (c >= 0x590 && c <= 0x5f4) || (c >= 0x10800 && c <= 0x10fff) || (c >= 0x1e800 && c <= 0x1efff) ? 'R' : c >= 0x600 && c <= 0x6ff ? ARABIC[c & 255] : (c >= 0x700 && c <= 0x8ac) || (c >= 0xfb50 && c <= 0xfdff) || (c >= 0xfe70 && c <= 0xfeff) ? 'A' : 'L');
/** From the order they stand in to the order they are read in (pdf.js: bidi). */
function inOrder(s) {
  const out = [...s];
  const n = out.length;
  const t = out.map((c) => typeOf(c.codePointAt(0)));
  const ours = t.filter((c) => c === 'R' || c === 'A' || c === 'N').length;
  if (!ours) return s;
  const base = ours / n < 0.3 && n > 4 ? 0 : 1;
  const e = base ? 'R' : 'L';
  let was = e;
  for (let i = 0; i < n; i++) t[i] === 'M' ? (t[i] = was) : (was = t[i]);
  was = e;
  for (let i = 0; i < n; i++) {
    if (t[i] === 'E') t[i] = was === 'A' ? 'N' : 'E';
    else if (/[RLA]/.test(t[i])) was = t[i];
  }
  for (let i = 0; i < n; i++) if (t[i] === 'A') t[i] = 'R';
  for (let i = 1; i < n - 1; i++) {
    if (t[i] === 'S' && t[i - 1] === 'E' && t[i + 1] === 'E') t[i] = 'E';
    if (t[i] === 'C' && (t[i - 1] === 'E' || t[i - 1] === 'N') && t[i + 1] === t[i - 1]) t[i] = t[i - 1];
  }
  for (let i = 0; i < n; i++) {
    if (t[i] !== 'E') continue;
    for (let k = i - 1; k >= 0 && t[k] === 'T'; k--) t[k] = 'E';
    for (let k = i + 1; k < n && t[k] === 'T'; k++) t[k] = 'E';
  }
  for (let i = 0; i < n; i++) if (/[WSTC]/.test(t[i])) t[i] = 'O';
  was = e;
  for (let i = 0; i < n; i++) {
    if (t[i] === 'E') t[i] = was === 'L' ? 'L' : 'E';
    else if (t[i] === 'R' || t[i] === 'L') was = t[i];
  }
  for (let i = 0; i < n; i++) {
    if (t[i] !== 'O') continue;
    let k = i + 1;
    while (k < n && t[k] === 'O') k++;
    const a = (i ? t[i - 1] : e) === 'L' ? 'L' : 'R';
    const z = (k + 1 < n ? t[k + 1] : e) === 'L' ? 'L' : 'R';
    if (a === z) t.fill(a, i, k);
    i = k - 1;
  }
  const deep = t.map((c) => {
    if (c === 'O') c = e;
    return base ? base + (c === 'L' || c === 'N' || c === 'E') : c === 'R' ? 1 : c === 'N' || c === 'E' ? 2 : 0;
  });
  for (let d = Math.max(...deep); d >= 1; d--) {
    for (let i = 0; i < n; i++) {
      if (deep[i] < d) continue;
      let k = i;
      while (k < n && deep[k] >= d) k++;
      out.splice(i, k - i, ...out.slice(i, k).reverse());
      i = k;
    }
  }
  return out.filter((c) => c !== '<' && c !== '>').join('');
}
