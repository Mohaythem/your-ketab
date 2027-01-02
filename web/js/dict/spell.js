// How a word is spelt for looking it up in a dictionary, whatever its script (tools/dict/wikt has its lists made with the same
// rules). The Greek of the big lexicon has rules of its own: greek.js.

const VOWELS = /[\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u0640]/g; // (Hebrew's and Arabic's, which are written or not)
const MARKS = /[\u0300-\u036f\u0483-\u0487\u1dc0-\u1dff]/g;
const OTHER = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', đ: 'd', ð: 'd', ł: 'l', þ: 'th', ı: 'i', ſ: 's', ς: 'σ', ё: 'е', ٱ: 'ا', ك: 'ک', ي: 'ی', ى: 'ی', ة: 'ه' };
const ODD = new RegExp(`[${Object.keys(OTHER).join('')}]`, 'g');

/** As it is looked up: small letters, plain apostrophes, nothing around it. */
export function formOf(s) {
  return s.normalize('NFC').replace(/[\u200b-\u200f\u00ad\u2060\ufeff]/g, '').replace(/[\u02bc\u2018\u2032\u0060\u00b4\u201b]/g, '’').replace(/'/g, '’').toLowerCase()
    .replace(/^[^\p{L}\p{N}]+/u, '').replace(/[^\p{L}\p{M}\p{N}’]+$/u, '').replace(/^’+|(?<=\s)’+$/g, '').normalize('NFC');
}
/** Its letters alone, without accents and vowel signs. */
export function bareOf(s) {
  return s.toLowerCase().normalize('NFD').replace(MARKS, '').replace(VOWELS, '').normalize('NFC').replace(ODD, (c) => OTHER[c]).replace(/[^\p{L}\p{M}\p{N}]/gu, '');
}

/** What a word may be without an ending that any of its forms can take: Finnish “talossani”, my house in, → talossa. */
export function inner(code, form) {
  if (code !== 'fi') return [];
  const m = form.match(/^(.{2,})(?:ni|si|mme|nne|ns[aä])$/) || form.match(/^(.{2,}[aeiouyäö])n$/);
  if (!m) return [];
  const all = [m[1], m[1] + 'n'];
  if (/([aeiouyäö])\1n$/.test(form)) all.push(m[1].slice(0, -1)); // (taloaan → taloa)
  return [...all, ...all.filter((b) => b.endsWith('kse')).map((b) => b.slice(0, -1) + 'i')].filter((x) => x !== form);
}
