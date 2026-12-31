// Many pages' text at once as it is compared (text.js: fold), to see quickly on which of them something stands at all. The same
// letters come out, but not where each came from; that is asked of `fold` for the few pages that have a find.
import { HAN, foldChar } from '../text.js';

const [NEW, SPACE, NONE, LONG] = [0, 1, 2, 3]; // (smaller than any letter)
const signs = new Uint16Array(65536); // what becomes of each: a letter, or one of these
let out = new Uint16Array(1 << 20);

/** pages: their texts → { all: one after the other, each ended by '\n'; from: where each begins }. */
export function foldAll(pages) {
  const from = [];
  let o = 0;
  const room = (n) => {
    const more = new Uint16Array(2 * out.length + n);
    more.set(out);
    out = more;
  };
  for (const s of pages) {
    from.push(o);
    if (o + 2 * s.length + 64 > out.length) room(2 * s.length + 64);
    let gap = true; // (as in fold)
    let broken = false;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      const x = signs[c];
      if (x > LONG) {
        out[o++] = x;
        gap = broken = false;
        continue;
      }
      if (c === 10 && (broken || (HAN.test(s[i - 1] || '') && HAN.test(s[i + 1] || '')))) continue;
      broken = c === 45 || c === 0x2010 || c === 0x2011 || c === 0xac || c === 0xad;
      if (x === SPACE) {
        if (!gap) out[o++] = 32;
        gap = true;
        continue;
      }
      if (x === NONE) continue;
      const sign = c >= 0xd800 && c < 0xdc00 ? String.fromCodePoint(s.codePointAt(i)) : s[i];
      const f = foldChar(sign);
      if (sign.length > 1) i++;
      else signs[c] = f === ' ' ? SPACE : !f ? NONE : f.length === 1 ? f.charCodeAt(0) : LONG;
      if (f === ' ') {
        if (!gap) out[o++] = 32;
        gap = true;
        continue;
      }
      if (o + f.length + 2 * (s.length - i) > out.length) room(f.length + 2 * s.length);
      for (let k = 0; k < f.length; k++) out[o++] = f.charCodeAt(k);
      if (f) gap = false;
    }
    out[o++] = 10;
  }
  return { all: new TextDecoder('utf-16le').decode(out.subarray(0, o)), from };
}
