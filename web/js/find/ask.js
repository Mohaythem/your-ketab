// The page's end of the search in the lists (worker.js).
let worker = null;
let told = () => {};
/** Calls back when subjects and periods have arrived, too. */
export const whenTold = (fn) => (told = fn);
let count = 0;
const waiting = new Map();
const mine = (navigator.languages || []).map((l) => l.slice(0, 2));

function ask(msg) {
  if (!worker) {
    worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      if (data.news === 'told') return told();
      const done = waiting.get(data.id);
      waiting.delete(data.id);
      if (done) done(data);
    };
  }
  const id = ++count;
  return new Promise((done) => {
    waiting.set(id, done);
    worker.postMessage({ id, ...msg });
  });
}
export const find = (q) => ask({ ask: 'find', q: { mine, ...q } });
export const findAll = (lines, q) => ask({ ask: 'list', lines, q: { mine, ...q } });
/** What they know of these books (texts.js: know); null: they aren't to be had now. */
export const know = (books) => ask({ ask: 'know', lines: books }).then((r) => r.known || null);
/** A library as folders (folders.js): what lies in one of them, and what of it is among `mine` (keys); and all the books in it, at any depth. null: not to be had now. */
export const folder = (lib, path, mine = []) => ask({ ask: 'open', q: { lib, path, mine } }).then((r) => r.got || null);
export const gather = (lib, path) => ask({ ask: 'gather', q: { lib, path } }).then((r) => r.got || null);
/** The lists are fetched when somebody is about to need them. */
export const warm = () => void (worker || find({ text: '' }));
/** The lists take room: gone when the search is shut for good. */
export function forget() {
  if (waiting.size) return void setTimeout(forget, 3000); // (somebody still waits for an answer)
  if (worker) worker.terminate();
  worker = null;
  waiting.clear();
}
