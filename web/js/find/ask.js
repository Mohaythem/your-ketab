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
/** The lists are fetched when somebody is about to need them. */
export const warm = () => void (worker || find({ text: '' }));
/** The lists take room: gone when the search is shut for good. */
export function forget() {
  if (worker) worker.terminate();
  worker = null;
  waiting.clear();
}
