// Waiting that is kept to in a tab nobody looks at: browsers let the timers of a hidden page run once a minute, a worker's as asked.
const src = 'const t=new Map();onmessage=({data:[id,ms]})=>{clearTimeout(t.get(id));t.delete(id);if(ms>=0)t.set(id,setTimeout(()=>{t.delete(id);postMessage(id)},ms))}';
let worker = null;
let count = 0;
const waiting = new Map();

/** Resolves after ms; rejects with an AbortError when the signal says so. */
export function sleep(ms, signal = null) {
  if (signal && signal.aborted) return Promise.reject(gone());
  if (ms <= 0) return Promise.resolve();
  if (!worker) {
    const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
    worker = new Worker(url);
    worker.onmessage = ({ data }) => {
      const done = waiting.get(data);
      waiting.delete(data);
      if (done) done();
    };
  }
  const id = ++count;
  return new Promise((ok, no) => {
    const stop = () => {
      waiting.delete(id);
      worker.postMessage([id, -1]);
      no(gone());
    };
    waiting.set(id, () => {
      if (signal) signal.removeEventListener('abort', stop);
      ok();
    });
    if (signal) signal.addEventListener('abort', stop, { once: true });
    worker.postMessage([id, ms]);
  });
}
export const gone = () => new DOMException('stopped', 'AbortError');
