// Paints a PDF's pages in a thread of its own, so that the one which moves the book never waits for a page (painter.js asks
// for them). pdf.js wants a document for two things: its typefaces, which a worker has too, and filters, which it hasn't: a
// page that needs one (a see-through picture with a mask of greys) is handed back, to be painted on the main thread.
import { canvasToBlob, innerMargin, makeCanvas, marginTone, openBookPdf, renderPageToCanvas } from './pdfdoc.js';

let doc = null;
let filtered = false;
const none = () => ((filtered = true), 'none');
class Filters {
  addFilter = (maps) => (maps ? none() : 'none');
  addHCMFilter = none;
  addAlphaFilter = none;
  addLuminosityFilter = none;
  addHighlightHCMFilter = none;
  destroy() {}
}
const ownerDocument = { fonts: self.fonts, createElement: () => makeCanvas(1, 1) };

async function unpacked(blob) {
  const img = await createImageBitmap(blob);
  const canvas = makeCanvas(img.width, img.height);
  canvas.getContext('2d', { willReadFrequently: true }).drawImage(img, 0, 0);
  img.close();
  return canvas;
}

const jobs = {
  async open({ file, turned }) {
    // Run pdf.js in-worker (LoopbackPort) instead of spawning a nested module Worker:
    // painter-worker.js is already off the main thread, and nested Workers stall on WebView2 custom schemes.
    doc = await openBookPdf(await file.arrayBuffer(), { turned }, { ownerDocument, FilterFactory: Filters, useWorkerFetch: true });
    return [{}];
  },

  /**
   * sample: also what the page says about its book; right: it lies on the right; thumb: how high a small picture; heavy: … and one of it as it is.
   * kept: its picture from another time (pagestore.js), only to be unpacked
   */
  async page({ n, W, H, press, part, sample, right, thumb, heavy, kept }, id) {
    const t = performance.now();
    if (!kept) filtered = false; // (unpacking goes on beside the painting of another page)
    const canvas = kept ? await unpacked(kept) : await renderPageToCanvas(doc, n, W, H, { press, part });
    if (!canvas || (filtered && !kept)) {
      if (canvas) canvas.width = canvas.height = 1;
      return [{ filtered: true }];
    }
    const { width, height } = canvas;
    const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
    const took = performance.now() - t;
    const out = { width, height, data, typed: canvas.typed, words: canvas.words, native: canvas.native, piece: canvas.piece, took };
    if (sample) {
      out.tone = marginTone(canvas);
      out.inner = innerMargin(canvas, right);
    }
    // (its small picture, and the one to be kept, aren't waited for)
    setTimeout(async () => {
      const more = { id, more: true };
      try {
        if (thumb) {
          const small = makeCanvas(Math.round((thumb * width) / height), thumb);
          const x = small.getContext('2d', { willReadFrequently: true });
          x.imageSmoothingQuality = 'high';
          x.drawImage(canvas, 0, 0, small.width, thumb);
          more.thumb = await canvasToBlob(small, 'image/jpeg', 0.8);
        }
        if (heavy && took > heavy) more.whole = await canvasToBlob(canvas, 'image/jpeg', 0.93);
      } catch {}
      canvas.width = canvas.height = 1;
      self.postMessage(more);
    });
    return [out, [data.buffer]];
  },
};

self.onmessage = async ({ data: { id, what, ...how } }) => {
  try {
    const [out, over = []] = await jobs[what](how, id);
    self.postMessage({ id, ...out }, over);
  } catch (e) {
    self.postMessage({ id, error: String((e && e.stack) || e) });
  }
};
