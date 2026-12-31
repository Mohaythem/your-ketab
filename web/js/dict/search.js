// A search through all the text of the dictionary that lies on the desk by itself: search-worker.js goes through its volumes, and
// what it finds is put together here, in the order of the book, while it comes. To the interface it is what a book's search is
// (words.js: { q, hits, at }), but that there is more of it from one moment to the next.
import * as library from './library.js';

const MOST = 10000; // finds
const OFTEN = 150; // ms: the list isn't told of every few

export class Searcher {
  /** tell(search): there is more. fail(error): a volume can't be had. */
  constructor(dict, head, tell, fail) {
    Object.assign(this, { dict, head, tell, fail, turn: 0, search: null });
    this.worker = new Worker(new URL('./search-worker.js', import.meta.url), { type: 'module' });
    this.worker.onmessage = ({ data }) => this.heard(data);
    this.worker.onerror = (e) => {
      e.preventDefault();
      this.heard({ turn: this.turn, error: e.message || 'search' });
    };
  }

  /** Look for q, from this place on. An earlier search ends. */
  look(q, at) {
    const { dict, head } = this;
    clearTimeout(this.wait);
    this.wait = 0;
    // (at: the find you are at; before: so many of them stand before the page it began at)
    this.search = { q, hits: [], at: -1, dict, before: 0, from: at, done: 0, more: false, over: false };
    this.worker.postMessage({ turn: ++this.turn, dict: { id: dict.id, v: dict.v }, vols: head.vols, q, at, most: MOST });
    return this.search;
  }
  stop() {
    this.search = null;
    this.worker.postMessage({ turn: ++this.turn });
    clearTimeout(this.wait);
    this.wait = 0;
  }
  leave() {
    this.stop();
    this.worker.terminate();
  }

  heard({ want, turn, hits, done, more, error }) {
    if (want !== undefined) {
      library.part(this.dict, want + 1).then(
        (file) => this.worker.postMessage({ vol: want, file }),
        (e) => {
          this.worker.postMessage({ vol: want, file: null });
          if (!this.search) return;
          this.search.lacks = true; // (asked again, it is looked through once more)
          if (e.name !== 'AbortError') this.fail(e);
        },
      );
      return;
    }
    const s = this.search;
    if (!s || turn !== this.turn) return;
    if (error) {
      s.over = true;
      this.fail(new Error(error));
    } else {
      this.add(s, hits);
      s.done = done;
      s.more = more;
      s.over = more || done >= 1;
    }
    // the first at once; if there are only some before the page you are at, those after it are waited for a little (the list opens there)
    const now = () => {
      this.wait = 0;
      if (this.search === s) this.tell(s);
    };
    const here = s.hits.length > s.before;
    if (s.over || (here && !s.here)) {
      clearTimeout(this.wait);
      now();
    } else this.wait ||= setTimeout(now, here ? OFTEN : 4 * OFTEN);
    s.here = here;
  }

  /** They come from the page it began at on, to the end of the last volume, and then from the beginning. */
  add(s, hits) {
    if (!hits.length) return;
    const all = s.hits;
    const comes = (a, b) => a.vol < b.vol || (a.vol === b.vol && a.n < b.n);
    let at = 0;
    let end = all.length;
    while (at < end) {
      const m = (at + end) >> 1;
      if (comes(all[m], hits[0])) at = m + 1;
      else end = m;
    }
    all.splice(at, 0, ...hits);
    s.before += hits.filter((h) => comes(h, s.from)).length;
    if (s.at >= at) s.at += hits.length;
  }
}
