// Manners. The catalogue fetches one book when somebody taps on it; a whole folder of them (parcels.js, and Galley) asks for hundreds, from libraries that
// are free and mostly run by few people. Every request to one of them goes through its door: so many at a time, so long between two,
// and when it says it is busy everybody waits as long as it asks. (catalogue.js needs to know nothing of it.)
import { gone, sleep } from './clock.js';

// many: requests under way at once (quick: of a search somebody waits for); gap: ms between two; tries: again after "busy"; rest: don't ask at all for so long after it (the
// catalogue has a mirror to go to then)
const DOORS = [
  [/(?:^|\.)archive\.org$/, { many: 3, gap: 150, tries: 4 }],
  [/\.wikisource\.org$/, { many: 1, quick: 4, gap: 60, tries: 5 }],
  [/^raw\.githubusercontent\.com$/, { many: 6, gap: 25, rest: 60e3 }],
  [/^api\.github\.com$/, { many: 1, gap: 100, rest: 15 * 60e3 }],
  [/(?:^|\.)jsdelivr\.net$/, { many: 6, gap: 25, tries: 2 }],
  [/(?:^|\.)upsaclay\.fr$/, { many: 1, gap: 400, tries: 4 }],
  [/(?:^|\.)idealismedition\.com$/, { many: 1, gap: 5000, tries: 2 }],
];
const doors = new Map();
const own = window.fetch.bind(window);

// A server that says nothing any more, before or in the middle of a file, would keep a book waiting for ever.
const SILENT = 75e3;
const live = new Set();
let watching = false;
async function watch() {
  if (watching) return;
  watching = true;
  while (live.size) {
    await sleep(5e3);
    for (const x of live) if (Date.now() - x.heard > SILENT) live.delete(x), x.stop.abort(new TypeError('nothing came any more'));
  }
  watching = false;
}
/** fetch, given up after SILENT ms without a byte. */
async function listen(input, init) {
  const me = { heard: Date.now(), stop: new AbortController() };
  const { signal } = init;
  const abort = () => (live.delete(me), me.stop.abort(gone()));
  const done = () => (live.delete(me), signal && signal.removeEventListener('abort', abort));
  if (signal) signal.addEventListener('abort', abort, { once: true });
  live.add(me);
  watch();
  try {
    const r = await own(input, { ...init, signal: me.stop.signal });
    me.heard = Date.now();
    if (!r.body) return done(), r;
    const from = r.body.getReader();
    const body = new ReadableStream({
      async pull(c) {
        try {
          const { done: end, value } = await from.read();
          me.heard = Date.now();
          if (end) return done(), c.close();
          c.enqueue(value);
        } catch (e) {
          done();
          // (what a stream says when it is stopped differs from browser to browser: the reason it was given counts)
          c.error(me.stop.signal.aborted ? me.stop.signal.reason : e);
        }
      },
      cancel: (why) => (done(), from.cancel(why)),
    });
    return new Response(body, { status: r.status, statusText: r.statusText, headers: r.headers });
  } catch (e) {
    done();
    throw me.stop.signal.aborted ? me.stop.signal.reason : e;
  }
}

class Door {
  constructor(rule) {
    Object.assign(this, { many: 2, gap: 200, tries: 0, rest: 0 }, rule);
    this.inside = 0;
    this.next = 0; // when the next one may go in
    this.shut = 0; // until when it answers nobody
    this.line = [];
  }
  /** Wait for a turn. first: somebody is looking at the screen for it (a search). */
  async enter(first, signal) {
    if (signal && signal.aborted) throw gone();
    if (this.inside >= ((first && this.quick) || this.many))
      await new Promise((ok, no) => {
        const me = { ok };
        const leave = () => {
          this.line = this.line.filter((x) => x !== me);
          no(gone());
        };
        me.ok = () => {
          if (signal) signal.removeEventListener('abort', leave);
          ok();
        };
        if (signal) signal.addEventListener('abort', leave, { once: true });
        if (first) this.line.unshift(me);
        else this.line.push(me);
      });
    else this.inside++;
    // (whoever is let in from the line takes over the place of the one who left)
    try {
      const now = Date.now();
      const at = Math.max(now, this.next);
      this.next = at + this.gap;
      if (at > now) await sleep(at - now, signal);
    } catch (e) {
      this.leave();
      throw e;
    }
  }
  leave() {
    const next = this.inside <= this.many && this.line.shift();
    if (next) next.ok();
    else this.inside--;
  }
}

// What was asked for on behalf of a book and never came, however often it was tried. The catalogue leaves out a chapter it can't get
// (Wikisource); a book somebody will only open months later must not lack one without a word.
const missed = new WeakMap();
export const lostFor = (signal) => missed.get(signal) || 0;

// Somebody waits before the screen for what is asked for with this signal: it is tried once, and they are told.
const hurried = new WeakSet();
export const hurry = (signal) => void (signal && hurried.add(signal));

const asked = (r) => {
  const v = r && r.headers.get('retry-after');
  if (!v) return 0;
  return /^\d+$/.test(v) ? +v * 1000 : Math.max(0, Date.parse(v) - Date.now()) || 0;
};

window.fetch = async (input, init = {}) => {
  const url = new URL(input.url || input, location.href);
  const found = url.origin !== location.origin && /^https?:$/.test(url.protocol) && DOORS.find(([re]) => re.test(url.hostname));
  if (!found) return own(input, init);
  if (!doors.has(found)) doors.set(found, new Door(found[1]));
  const door = doors.get(found);
  const { signal } = init;
  const first = /[?&]generator=search\b/.test(url.href);
  for (let n = 0; ; n++) {
    if (door.rest && Date.now() < door.shut) return new Response('', { status: 429 });
    let r = null;
    let err = null;
    await door.enter(first, signal);
    try {
      r = await listen(input, init);
    } catch (e) {
      err = e;
    } finally {
      door.leave();
    }
    if (err && err.name === 'AbortError') throw err;
    // (a wiki answers 200 and says in a header that it didn't: too much asked of it, or there is no such page)
    const wiki = r && r.ok && r.headers.get('mediawiki-api-error');
    const busy = !r || [429, 500, 502, 503, 504].includes(r.status) || (wiki && !/missing|nosuch|invalid|bad/i.test(wiki)) || (door.rest && r.status === 403);
    if (!busy) return r;
    if (door.rest && r) door.shut = Date.now() + Math.max(door.rest, asked(r));
    if (n >= door.tries || navigator.onLine === false || hurried.has(signal)) {
      if (signal) missed.set(signal, lostFor(signal) + 1);
      if (err) throw err;
      return wiki ? new Response('', { status: 503 }) : r;
    }
    const wait = Math.min(120e3, asked(r) || 1500 * 2.5 ** n) * (1 + Math.random() * 0.2);
    // (busy is said to everybody, not only to the one who asked)
    if (r) door.next = Math.max(door.next, Date.now() + wait);
    await sleep(wait, signal);
  }
};
