// Which entry of a dictionary a letter on its pages belongs to: the last one that begins at or before it. The list of words says
// for each its page, column and line; the page's own lines say where that is in its text. (A column that wasn't quite full has
// its lines a little further apart, by two lines at the most: so an entry begins at the line there that begins with its word.)

/** Of a page before the entries its heading, as it stands beside the page's number: “Preface 1925”. '' where there is none. */
function headingOf({ str, lines }) {
  const some = lines.slice(0, 2).map((l) => str.slice(l.a, l.b).trim());
  const number = (x) => /^[ivxlc]+$/.test(x);
  const s = some.find((x) => !number(x)) || '';
  return some.some(number) || s === 'Abbreviations' ? s : '';
}

export class Entries {
  /** finder: its words (find.js). */
  constructor(finder) {
    const { b, wordAt, head } = (this.finder = finder);
    const { words, blocks, vols } = head;
    const v = vols[vols.length - 1];
    const pages = v.from + v.pages - v.lead;
    this.spot = new Uint8Array(words); // the column, and the line in it (as Finder.place has them)
    this.first = new Uint32Array(pages + 2); // page → where its entries begin in `order`
    this.order = new Uint32Array(words); // all of them as they stand in the book
    this.sorted = new Set();
    this.opens = new Set(head.opens);
    // (there may be 800,000: their letters are passed over)
    const page = new Uint16Array(words);
    let i = wordAt + 4 * blocks[0];
    for (let k = 0; k < words; k++) {
      i++;
      let many = 0;
      let sh = 0;
      do many |= (b[i] & 127) << sh, (sh += 7);
      while (b[i++] & 128);
      while (many--) while (b[i++] & 128);
      page[k] = b[i] | (b[i + 1] << 8);
      this.spot[k] = b[i + 2];
      i += 4;
      this.first[page[k] + 1]++;
    }
    for (let p = 0; p <= pages; p++) this.first[p + 1] += this.first[p];
    const at = this.first.slice();
    for (let k = 0; k < words; k++) this.order[at[page[k]]++] = k;
  }

  /** The entries that begin on a page (from 0, through all volumes), in their order. */
  on(p) {
    const some = this.order.subarray(this.first[p], this.first[p + 1]);
    if (!this.sorted.has(p)) some.sort((a, b) => this.spot[a] - this.spot[b] || a - b);
    this.sorted.add(p);
    return some;
  }
  /** The last one that begins before it; -1: none. */
  before(p) {
    if (!this.first[p]) return -1;
    while (this.first[p] === this.first[p - 1]) p--;
    const some = this.on(p - 1);
    return some[some.length - 1];
  }

  /**
   * A page's text (volume.js) in the parts that belong to an entry each: [from which letter, which entry, …]. -1: to none, its
   * running head and the letter down its edge. On the pages before the entries, in place of one, their heading.
   */
  parts(vol, page) {
    const { head } = this.finder;
    const v = head.vols[vol];
    const p = page.n - v.lead + v.from - 1;
    if (page.n <= v.lead) return [0, headingOf(page)];
    const { str, lines } = page;
    const [inner, wide, gut] = head.x;
    const x0 = page.n % 2 ? inner : 1 - inner - 2 * wide - gut; // (odd pages lie on the right)
    const top = head.top + (this.opens.has(p) ? head.open : 0) * head.line;
    const body = lines.map((l) => (l.base < top - 0.5 * head.line || l.x1 < x0 || l.x0 > x0 + 2 * wide + gut ? -1 : l.x0 > x0 + wide ? 1 : 0));
    // each entry's own line: in its column, where a paragraph begins (hanging out, in the big lexicon drawn in), at the height told or
    // up to two lines lower. That grows evenly from entry to entry down the column
    const begins = new Map();
    let next = 0; // … is after the last one's
    let col = -1;
    let [low, many] = [0, 0]; // so much lower was the last one, and so many there were, but for one at the very top
    for (const k of this.on(p)) {
      const q = this.spot[k] >> 7;
      const line = this.spot[k] & 127;
      if (q !== col) low = many = 0;
      col = q;
      if (line) many++;
      const told = top + line * head.line;
      const likely = told + (many > 1 ? (low * many) / (many - 1) : 0);
      const left = x0 + q * (wide + gut) + (head.spell === 'grc' ? 0.0137 : 0);
      const { word, bare } = this.finder.get(k);
      let best = -1;
      let far = Infinity;
      for (let i = next; i < lines.length; i++) {
        const l = lines[i];
        const by = (l.base - told) / head.line;
        if (body[i] !== q || by < -0.3 || by > 2.3 || Math.abs(l.x0 - left) > 0.03) continue;
        let d = Math.abs(l.base - likely) / head.line + (Math.abs(l.x0 - left) < 0.005 ? 0 : 3);
        if (d >= far) continue;
        const text = str.slice(l.a, l.b);
        if (!text.startsWith(word.slice(0, 5)) && !this.finder.bareOf(text).startsWith(bare.slice(0, 5))) d += 3;
        if (d < far) [far, best] = [d, i];
      }
      if (best < 0) continue;
      begins.set(best, k);
      next = best + 1;
      if (line) low = lines[best].base - told;
    }
    const out = [];
    let now = this.before(p);
    let was = null;
    lines.forEach((l, i) => {
      if (begins.has(i)) now = begins.get(i);
      const is = body[i] < 0 ? -1 : now;
      if (is !== was) out.push(l.a, is);
      was = is;
    });
    return out;
  }
}
