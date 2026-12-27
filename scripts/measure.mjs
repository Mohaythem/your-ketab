// What the app costs, measured in a real Chromium over CDP (with what Node has): the graphics resources it holds, its
// memory after a collection, its frames and long tasks, and how its page renders go. For scripts like the performance
// audit (PERF_AUDIT.md): run before a change and after it, and compare.
//
//   node scripts/measure.mjs [--out=/tmp/before.json] [--only=flip] [--shots=/tmp/x]
//
// On a machine without a GPU WebGL runs in software: frame times say what changed relative to another run here, not
// what a graphics card would do. The counts (textures, geometries, renders, bytes of heap) are the same anywhere.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sleep } from './cdp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name) => (process.argv.find((a) => a.startsWith(`--${name}=`)) || '').slice(name.length + 3) || null;
const OUT = arg('out');
const ONLY = arg('only');
const SHOTS = arg('shots');
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

// The dev server and the page, as regress.mjs has them (that file is where the tests are; these lines are the same).
const { launch } = await import('./cdp.mjs');
import net from 'node:net';
import { spawn } from 'node:child_process';
const port = await new Promise((done) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => {
    const { port } = s.address();
    s.close(() => done(port));
  });
});
const server = spawn(process.execPath, [path.join(root, 'scripts/dev.mjs'), '--port', String(port)], { stdio: 'ignore' });
for (let ok = false; !ok; ) {
  try {
    ok = (await fetch(`http://localhost:${port}/index.html`)).ok;
  } catch {
    await sleep(100);
  }
}

const { PDFDocument, StandardFonts } = await import(`file://${root}/web/vendor/pdf-lib/pdf-lib.esm.min.js`);
async function makePdf(file, pages, title) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.TimesRoman);
  for (let i = 0; i < pages; i++) {
    const p = doc.addPage([595.28, 841.89]);
    for (let k = 0; k < 34; k++) p.drawText(`${title}, page ${i + 1}, line ${k + 1}: the quick brown fox jumps over the lazy dog.`, { x: 64, y: 780 - k * 22, size: 11, font });
  }
  fs.writeFileSync(file, await doc.save());
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yk-measure-'));
const small = Array.from({ length: 12 }, (_, i) => path.join(dir, `book-${i}.pdf`));
await Promise.all(small.map((f, i) => makePdf(f, 8 + i, `Book ${i + 1}`)));
const big = path.join(dir, 'big.pdf');
await makePdf(big, 600, 'Big');

// ------------------------------------------------------------------ what is read from the page
const METRICS = `({ geometries: folio.renderer.info.memory.geometries, textures: folio.renderer.info.memory.textures, programs: folio.renderer.info.programs.length, pages: folio.reader.pages ? folio.reader.pages.size : 0, canvases: document.querySelectorAll('canvas').length, nodes: document.getElementsByTagName('*').length })`;
// Every render is written down with how far its page lies from the spread at the end of it (0 and 1: on view; one past
// either side: the next to be seen; further: spent on a page nobody looks at any more).
const START = `(async () => {
  const q = (await import('./js/pdfdoc.js')).renderQueue;
  const M = (window.__m = { frames: [], long: [], draws: 0, drawMs: 0, simMs: 0, renders: { started: 0, done: 0, failed: 0, cancelled: 0, ms: 0, where: [] } });
  M.app = folio;
  M.origFrame = folio.frame.bind(folio); M.origDraw = folio.draw.bind(folio);
  folio.draw = (...a) => { const t = performance.now(); const r = M.origDraw(...a); M.drawMs += performance.now() - t; M.draws++; return r; };
  folio.frame = (t) => { const t0 = performance.now(); M.origFrame(t); M.simMs += performance.now() - t0; M.frameN = (M.frameN || 0) + 1; };
  M.raf = true; M.t0 = performance.now();
  (function loop(t) { if (!M.raf) return; M.frames.push(t); requestAnimationFrame(loop); })(M.t0);
  try { M.obs = new PerformanceObserver((l) => { for (const e of l.getEntries()) M.long.push(e.duration); }); M.obs.observe({ type: 'longtask' }); } catch {}
  M.push = q.push.bind(q);
  q.push = (job) => { M.renders.started++; const run = job.run; const page = job.page; job.run = async (...a) => { const t0 = performance.now(); try { const r = await run(...a); M.renders.done++; M.renders.ms += performance.now() - t0; M.renders.where.push(page + '@' + (page - (2 * folio.reader.s + folio.reader.d.from - 1))); return r; } catch (e) { if (e && e.message === 'cancelled') M.renders.cancelled++; else M.renders.failed++; M.renders.where.push(page + '!' + (e && (e.message === 'cancelled' ? 'cancelled' : e.name))); throw e; } }; return M.push(job); };
  return q.jobs.length;
})()`;
const STOP = `(() => { const M = window.__m; M.raf = false; M.obs && M.obs.disconnect(); const f = M.frames.slice(1); const d = f.map((t, i) => t - M.frames[i]).filter((x) => x > 0 && x < 250); d.sort((a, b) => a - b); const at = (p) => d.length ? +d[Math.min(d.length - 1, Math.floor(d.length * p))].toFixed(1) : null; return { seconds: +((performance.now() - M.t0) / 1000).toFixed(2), frames: M.frameN || 0, draws: M.draws, drawMs: +M.drawMs.toFixed(0), simMs: +M.simMs.toFixed(0), frameMs: { p50: at(0.5), p95: at(0.95), max: d.length ? +d[d.length - 1].toFixed(1) : null, over34ms: d.filter((x) => x > 34).length }, longTasks: { n: M.long.length, ms: +M.long.reduce((a, b) => a + b, 0).toFixed(0) }, renders: { started: M.renders.started, done: M.renders.done, failed: M.renders.failed, cancelled: M.renders.cancelled, ms: +M.renders.ms.toFixed(0), where: M.renders.where.join(' ') } }; })()`;

// (a small window: in software WebGL every frame is drawn by the processor, and the counts are the same at any size)
const page = await launch({ width: 320, height: 200 });
const report = { chromium: true, scenarios: {} };
async function heap() {
  await page.send('HeapProfiler.enable');
  await page.send('HeapProfiler.collectGarbage');
  await sleep(300);
  return (await page.send('Runtime.getHeapUsage')).usedSize;
}
async function metrics() {
  return page.evaluate(METRICS);
}
const read = async (s, more = {}) => {
  Object.assign(s, await page.evaluate(STOP), more);
  const far = s.renders.where.split(' ').filter((w) => w.includes('@')).map((w) => +w.slice(w.indexOf('@') + 1)).filter((d) => d < -1 || d > 2).length;
  s.renders.unseen = far;
};
const scenario = async (name, fn) => {
  if (ONLY && name !== ONLY) return;
  console.log(`… ${name}`);
  const s = (report.scenarios[name] = {});
  // (a scenario that cannot be finished is written down as such: the others still run, and the report is still made)
  try {
    await fn(s);
  } catch (e) {
    s.error = String(e && e.message).split('\n')[0].slice(0, 240);
  }
  console.log(`${name}: ${JSON.stringify(s)}`);
  if (OUT) fs.writeFileSync(OUT, JSON.stringify(report, null, 1)); // (as far as it got, should a later one not end)
};
const wheel = async (n, dy = 80, dx = 0) => {
  for (let i = 0; i < n; i++) {
    await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 160, y: 100, deltaX: dx, deltaY: dy });
    await sleep(40);
  }
};
// The spread on view, every page of it in its place. Page 0 is the paper inside the cover, not a page: it has no
// picture of its own. No leaf may be in the air.
const settled = async (ms = 180000) =>
  page.wait(`(() => { const r = folio.reader; if (!r.isOpen || r.phase !== 'reading') return false; if (r.flights.length) return false; const l = 2 * r.s + r.d.from - 1; for (const n of [l, l + 1]) { if (n < 1) continue; const rec = r.pages.get(n); if (!rec || !rec.tex) return false; } return true; })()`, ms);
const shut = async () => {
  await page.evaluate('folio.reader.isOpen && folio.reader.close()');
  await page.wait('!folio.reader.isOpen && folio.reader.phase === null', 180000);
};

try {
  await page.goto(`http://localhost:${port}/index.html?dev`);
  await page.ready();
  await page.files('#file-input', [...small, big]);
  await page.wait('folio.metas.length === 13', 120000);
  await sleep(2500);
  report.scenarios.library = await metrics();
  report.scenarios.heapAfterImport = await heap();

  await scenario('idle-shelf', async (s) => {
    await page.evaluate(START);
    await sleep(4000);
    await read(s, { before: report.scenarios.library });
  });

  await scenario('scroll-shelf', async (s) => {
    const before = await metrics();
    await page.evaluate(START);
    await wheel(40);
    await sleep(1500);
    await read(s, { before, after: await metrics() });
    if (SHOTS) await page.shot(path.join(SHOTS, 'shelf.png'));
  });

  await scenario('open-close', async (s) => {
    const id = await page.evaluate('folio.metas[3].id');
    const open = async () => {
      await page.evaluate(`folio.openBookById(${JSON.stringify(id)})`);
      await page.wait('folio.reader.isOpen && folio.reader.phase === "reading"', 180000);
      await sleep(400);
    };
    try {
      // (the parts of an open book are made the first time one opens, and kept for the next: not counted)
      await open();
      await shut();
      await sleep(1500);
      const before = await metrics();
      const heapBefore = await heap();
      await page.evaluate(START);
      // two rounds of five: what the first leaves behind, the second must leave behind too, or something is kept that is not reused
      for (const round of [1, 2]) {
        for (let i = 0; i < 5; i++) {
          await open();
          await shut();
        }
        await sleep(1500);
        s[`round${round}`] = { after: await metrics(), heapAfter: await heap() };
      }
      await read(s, { opens: 10, before, heapBefore });
    } finally {
      await shut();
    }
  });

  // (a book open and nothing moving: the loop that goes over the room is the same one as on the shelf)
  await scenario('idle-reading', async (s) => {
    const id = await page.evaluate('folio.metas[3].id');
    await page.evaluate(`folio.openBookById(${JSON.stringify(id)})`);
    await page.wait('folio.reader.isOpen && folio.reader.phase === "reading"', 180000);
    await settled();
    await sleep(1500);
    try {
      await page.evaluate(START);
      await sleep(4000);
      await read(s, { before: await metrics() });
    } finally {
      await shut();
    }
  });

  await scenario('resize', async (s) => {
    const before = await metrics();
    await page.evaluate(START);
    for (let i = 0; i < 10; i++) {
      const w = 320 - (i % 5) * 20;
      await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: 200 - (i % 3) * 15, deviceScaleFactor: 1, mobile: false });
      await sleep(300);
    }
    await page.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 200, deviceScaleFactor: 1, mobile: false });
    await sleep(800);
    await read(s, { before, after: await metrics(), heapAfter: await heap() });
  });

  await scenario('flip', async (s) => {
    const id = await page.evaluate('folio.metas.find((m) => m.pages === 600).id');
    await page.evaluate(`folio.openBookById(${JSON.stringify(id)})`);
    await page.wait('folio.reader.isOpen', 180000);
    await settled();
    await sleep(1200);
    try {
      const before = await metrics();
      const heapBefore = await heap();
      await page.evaluate(START);
      const pagesBefore = await page.evaluate('folio.reader.pages.size');
      let peak = pagesBefore;
      for (let i = 0; i < 16; i++) {
        await page.key('ArrowRight', { code: 'ArrowRight', windowsVirtualKeyCode: 39 });
        await sleep(200);
        peak = Math.max(peak, await page.evaluate('folio.reader.pages.size'));
      }
      const t0 = Date.now();
      await settled();
      const settleMs = Date.now() - t0;
      await sleep(1500);
      await read(s, { before, after: await metrics(), heapBefore, heapAfter: await heap(), pagesBefore, pagesPeak: peak, settleMs, place: await page.evaluate('folio.reader.s') });
      if (SHOTS) await page.shot(path.join(SHOTS, 'reading.png'));
    } finally {
      await shut();
    }
  });

  report.scenarios.final = await metrics();
  report.scenarios.heapFinal = await heap();
  report.console = page.console.filter((m) => m.kind !== 'log').map((m) => `${m.kind}: ${m.text.slice(0, 160)}`);
} finally {
  await page.close();
  server.kill();
  fs.rmSync(dir, { recursive: true, force: true });
}
if (OUT) fs.writeFileSync(OUT, JSON.stringify(report, null, 1));
const brief = (s) => {
  if (!s || s.error) return s;
  const { renders, ...rest } = s;
  return { ...rest, renders: { ...renders, where: undefined } };
};
for (const [name, s] of Object.entries(report.scenarios)) console.log(`${name}: ${JSON.stringify(name === 'library' || name.startsWith('heap') ? s : brief(s))}`);
console.log(`\nconsole: ${report.console.length} message(s) not log${report.console.length ? '\n  ' + [...new Set(report.console)].join('\n  ') : ''}`);
