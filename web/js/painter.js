// Someone else to paint the pages to come: a worker with the PDF open for itself (painter-worker.js). Painting one takes the
// processor a tenth of a second or two, more for a scan, and on the main thread the book would stand still meanwhile. Only
// where that is needed (PAINTS_ITSELF); and where it doesn't work out, pages are painted here as they always were (pages.js).
import { PAINTS_ITSELF } from './pdfdoc.js';

const LARGE = 150e6; // (it has the file in memory once more)

export class Painter {
  /** One for this book, or null. */
  static async hire(file, meta) {
    if (!PAINTS_ITSELF || !file || file.size > LARGE || typeof OffscreenCanvas === 'undefined') return null;
    let painter = null;
    try {
      painter = new Painter();
      await painter.ask('open', { file, turned: !!(meta && meta.turned) }, null, 10000);
      return painter;
    } catch (e) {
      console.warn('painter', e);
      if (painter) painter.leave();
      return null;
    }
  }

  constructor() {
    this.asked = new Map(); // number → { resolve, reject, more, timer }
    this.count = 0;
    this.worker = new Worker(new URL('./painter-worker.js', import.meta.url), { type: 'module' });
    this.worker.onmessage = ({ data: { id, more, error, ...out } }) => {
      const job = this.asked.get(id);
      if (!job) return;
      if (more) {
        this.asked.delete(id);
        return job.more(out);
      }
      clearTimeout(job.timer);
      if (error || out.filtered || !job.more) this.asked.delete(id);
      if (error) job.reject(new Error(error));
      else job.resolve(out);
    };
    this.worker.onerror = (e) => {
      e.preventDefault();
      this.leave(new Error(e.message || 'painter'));
    };
  }

  ask(what, how, more = null, timeoutMs = 20000) {
    return new Promise((resolve, reject) => {
      if (!this.worker) return reject(new Error('gone'));
      const id = ++this.count;
      const timer = setTimeout(() => {
        const job = this.asked.get(id);
        if (!job) return;
        this.asked.delete(id);
        if (job.more) job.more({});
        job.reject(new Error(`painter timeout (${what})`));
      }, timeoutMs);
      this.asked.set(id, { resolve, reject, more, timer });
      this.worker.postMessage({ id, what, ...how });
    });
  }

  /**
   * A page's picture: { width, height, data (RGBA), typed, took (ms), tone, inner, later: a promise of { thumb, whole } }; null
   * when it can't be painted there.
   */
  async page(how) {
    if (!this.worker) return null;
    let more;
    const later = new Promise((r) => (more = r));
    const out = await this.ask('page', how, more, 20000).catch((e) => (console.warn('painter', how.n, e), null));
    return out && !out.filtered ? { ...out, later } : null;
  }

  leave(why = new Error('gone')) {
    if (this.worker) this.worker.terminate();
    this.worker = null;
    for (const { reject, more, timer } of this.asked.values()) {
      clearTimeout(timer);
      reject(why);
      if (more) more({});
    }
    this.asked.clear();
  }
}
