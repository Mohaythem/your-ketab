// Words, as they are compared: without accents, capitals, and the ways of writing that differ from one printer to the next.
/** “L’Étranger” → “l etranger” (words with one space between them). */
export const fold = (s) =>
  /^[\x20-\x7e]*$/.test(s) ? s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() : foldAll(s);
const foldAll = (s) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f\u0591-\u05c7\u064b-\u065f\u0670]/g, '')
    .toLowerCase()
    .replace(/ς/g, 'σ')
    .replace(/ß/g, 'ss')
    .replace(/æ/g, 'ae')
    .replace(/œ/g, 'oe')
    .replace(/ø/g, 'o')
    .replace(/ł/g, 'l')
    .replace(/þ/g, 'th')
    .replace(/ð/g, 'd')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** How far apart two words are: letters changed, left out, put in, or two of them swapped; more than `most`: most + 1. */
export function apart(a, b, most) {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let before = null;
  let last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let least = i;
    for (let k = 1; k <= b.length; k++) {
      let v = Math.min(last[k] + 1, row[k - 1] + 1, last[k - 1] + (a[i - 1] === b[k - 1] ? 0 : 1));
      if (before && i > 1 && k > 1 && a[i - 1] === b[k - 2] && a[i - 2] === b[k - 1]) v = Math.min(v, before[k - 2] + 1);
      row.push(v);
      if (v < least) least = v;
    }
    if (least > most) return most + 1;
    before = last;
    last = row;
  }
  return last[b.length];
}
/** The letters of a word, as bits: words that share too few need no closer look. */
export const letters = (w) => {
  let m = 0;
  for (let i = 0; i < w.length; i++) m |= 1 << (w.charCodeAt(i) & 31);
  return m;
};
export function differ(a, b) {
  let x = a ^ b;
  let n = 0;
  while (x) (x &= x - 1), n++;
  return n;
}
/** How many slips are forgiven in a word this long. */
export const slips = (w) => (w.length < 4 ? 0 : w.length < 7 ? 1 : 2);

const ROMAN = { i: 1, v: 5, x: 10, l: 50, c: 100 };
const roman = (w) => [...w].reduce((n, c, i) => n + (ROMAN[c] < (ROMAN[w[i + 1]] || 0) ? -ROMAN[c] : ROMAN[c]), 0);
const VOLUME = /\b(vol(?:ume)?s?|tomes?|tomo|band|bd|parts?|partie|parte|teil|theil|books?|buch|livre|libro|deel|osa|del) ([ivxlc]+|\d+)\b/g;
/** A title as it is put in order: without its article, volume IX after volume VIII. */
export const inOrder = (folded) => folded.replace(/^(?:the|a|an|der|die|das|ein|eine|le|la|les|l|un|une|il|lo|gli|i|el|los|las|o|os|as|de|het|een) (?=.)/, '').replace(VOLUME, (_, w, n) => `${w} ${/^\d/.test(n) ? n : roman(n)}`);
/** The volume it is of a work: “2”, or nothing. */
export const volumeOf = (folded) => [...folded.matchAll(VOLUME)].map((m) => (/^\d/.test(m[2]) ? m[2] : roman(m[2]))).join('.');
