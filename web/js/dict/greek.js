// How a Greek word is spelt for looking it up. (tools/dict/forms.py has the same rules, for the lists it makes.)

const LENGTHS = /[\u0304\u0306]/g;
const MARKS = /[\u0300-\u036f]/g;

/** Is there Greek in it? */
export const isGreek = (s) => /[\u0370-\u03ff\u1f00-\u1fff]/.test(s);

/** The word in it, as it is looked up: small letters, no lengths, a grave accent is an acute, one accent, ’ for what is cut off. */
export function formOf(s) {
  let x = s.trim().replace(/[\u02bc\u1fbd\u1fbf'‘᾿]/g, '’').normalize('NFD');
  x = x.replace(/^[^\u0370-\u03ff]+/, '').replace(/[^\u0370-\u03ff\u0300-\u036f’]+$/, '').replace(/[()\[\]⟨⟩<>{}†|*\u00ad]/g, '');
  x = x.replace(/([βγδζθκλμνξπρσςτφχψ][αεηιουω]?)\u0313$/, '$1’').replace(LENGTHS, '').replace(/\u0300/g, '\u0301').toLowerCase();
  let had = false;
  x = x.replace(/[\u0301\u0342]/g, (c) => (had ? '' : ((had = true), c)));
  return x.replace(/σ$/, 'ς').normalize('NFC');
}

/** Its letters alone. */
export const bareOf = (s) => s.toLowerCase().normalize('NFD').replace(MARKS, '').replace(/ς/g, 'σ').replace(/[^α-ωϝ]/g, '');

const KEYS = { a: 'α', b: 'β', g: 'γ', d: 'δ', e: 'εη', z: 'ζ', ē: 'η', i: 'ι', k: 'κ', l: 'λ', m: 'μ', n: 'ν', x: 'ξ', o: 'οω', ō: 'ω', w: 'ω', p: 'π', r: 'ρ', s: 'σ', t: 'τ', u: 'υ', y: 'υ', f: 'φ', c: 'κχ', th: 'θ', ph: 'φ', ch: 'χ', kh: 'χ', ps: 'ψ', ks: 'ξ', rh: 'ρ', ng: 'γγ', nk: 'γκ', nx: 'γξ' };
/** Typed on a keyboard without Greek letters (logos, psyche, anthropos): all it may stand for, letters alone. */
export function typed(s) {
  let all = [''];
  const x = s.toLowerCase().normalize('NFC').replace(/ê/g, 'ē').replace(/ô/g, 'ō').normalize('NFC');
  for (let i = 0; i < x.length; ) {
    const two = KEYS[x.slice(i, i + 2)];
    const one = two || KEYS[x[i]] || KEYS[x[i].normalize('NFD')[0]];
    i += two ? 2 : 1;
    if (!one) continue; // (h: a breathing, and those are not written here)
    // (e and o may be either; two letters are two)
    const ways = two ? [one] : [...one];
    all = all.flatMap((a) => ways.map((w) => a + w)).slice(0, 256);
  }
  return all.filter(Boolean);
}
