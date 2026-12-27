// The look, kept: the same scenes taken before a change and after it, compared pixel for pixel — in the browser itself,
// which has the only decoder needed. For work that must not alter what is seen (PERF_AUDIT.md).
//
//   node scripts/parity.mjs capture /tmp/parity-before
//   …the change…
//   node scripts/parity.mjs capture /tmp/parity-after
//   node scripts/parity.mjs compare  /tmp/parity-before /tmp/parity-after
//
// The scenes are still ones (daylight, no flame), taken once nothing is left to draw; the pages of the books are always
// the same words, and their bindings are set the same, so nothing but the change can differ.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { launch, sleep } from './cdp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [mode, a, b] = process.argv.slice(2);

const SCENES = ['empty', 'shelf', 'reading', 'panel', 'zoomed'];

async function still(page) {
  // nothing left to draw, nothing moving, and no page still being made, for half a second
  for (let calm = 0, end = Date.now() + 240000; calm < 6 && Date.now() < end; ) {
    const quiet = await page.evaluate(`(async () => { const r = folio.reader; const q = (await import('./js/pdfdoc.js')).renderQueue; return folio.dirty === 0 && !folio._resizing && r.phase !== 'opening' && r.phase !== 'closing' && !q.jobs.length && !q.running.size; })()`);
    calm = quiet ? calm + 1 : 0;
    await sleep(100);
  }
  await sleep(400);
}

async function capture(dir) {
  fs.mkdirSync(dir, { recursive: true });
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
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yk-parity-'));
  const files = [];
  for (let i = 0; i < 3; i++) {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(i === 1 ? StandardFonts.TimesRoman : StandardFonts.Helvetica);
    for (let p = 0; p < 12; p++) {
      const page = doc.addPage(p % 2 ? [595.28, 841.89] : [612, 792]);
      for (let k = 0; k < 30; k++) page.drawText(`Volume ${i + 1}, page ${p + 1}, line ${k + 1}: The quick brown fox jumps over the lazy dog.`, { x: 64, y: 760 - k * 22, size: 11, font });
    }
    const f = path.join(tmp, `volume-${i}.pdf`);
    fs.writeFileSync(f, await doc.save());
    files.push(f);
  }
  const page = await launch();
  const take = async (theme, scene, setup) => {
    // every scene from a page loaded anew with that theme, so that nothing of an earlier one can linger
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('folio.theme', ${JSON.stringify(theme)}); localStorage.removeItem('folio.light.v1');` });
    await page.goto(`http://localhost:${port}/index.html?dev`);
    await page.ready();
    await setup();
    await still(page);
    const file = path.join(dir, `${scene}-${theme}.png`);
    await page.shot(file);
    console.log(`took ${path.relative(dir, file)}`);
  };
  const withBooks = async () => {
    await page.files('#file-input', files);
    await page.wait('folio.metas.length === 3', 60000);
    // (a book's foil and its ornament come from an id made as it is brought in, different every time: set, so that
    // the two takings show the same books)
    await page.evaluate(`(() => { const foils = ['#e2c48a', '#f0ece2', '#d9ab5f']; const motifs = ['rings', 'grid', 'waves']; folio.metas.forEach((m, i) => folio.setLook(m, { accent: foils[i % 3], motif: motifs[i % 3] })); return true; })()`);
    await sleep(1500);
  };
  // (the opening is stepped by hand — advance — rather than frame by slow software frame: where it ends is the same)
  const openBook = async (i) => {
    await page.evaluate(`(() => { folio.openBookById(folio.metas[${i}].id); return true; })()`);
    for (let n = 0; n < 80 && !(await page.evaluate('folio.reader.isOpen && folio.reader.phase === "reading"')); n++) {
      await sleep(250);
      await page.evaluate('folio.advance(0.5)');
    }
    await page.wait('folio.reader.isOpen && folio.reader.phase === "reading"', 240000);
    // every page of the spread in its place
    await page.wait(`(() => { const r = folio.reader; const l = 2 * r.s + r.d.from - 1; return [l, l + 1].every((n) => n < 1 || !!(r.pages.get(n) && r.pages.get(n).tex)); })()`, 240000);
  };
  try {
    for (const theme of ['light', 'dark']) {
      if (SCENES.includes('empty')) await take(theme, 'empty', async () => {});
      if (SCENES.includes('shelf')) await take(theme, 'shelf', withBooks);
      if (SCENES.includes('reading')) await take(theme, 'reading', async () => {
        await withBooks();
        await openBook(0);
      });
      if (SCENES.includes('panel')) await take(theme, 'panel', async () => {
        await withBooks();
        await openBook(1);
        await page.evaluate('folio.ui.openIndex()');
        await sleep(700);
      });
      if (SCENES.includes('zoomed')) await take(theme, 'zoomed', async () => {
        await withBooks();
        await openBook(2);
        await page.evaluate('folio.reader.setZoom(2); folio.advance(1.5)');
      });
    }
  } finally {
    await page.close();
    server.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

async function compare(before, after) {
  const page = await launch();
  try {
    await page.goto('about:blank');
    const names = fs.readdirSync(before).filter((f) => f.endsWith('.png'));
    let worst = 0;
    for (const name of names) {
      if (!fs.existsSync(path.join(after, name))) {
        console.log(`${name}: taken before only (the library of the first taking was empty): not compared`);
        continue;
      }
      const A = fs.readFileSync(path.join(before, name)).toString('base64');
      const B = fs.readFileSync(path.join(after, name)).toString('base64');
      const r = await page.evaluate(`(async () => {
        const load = (b64) => new Promise((done, no) => { const im = new Image(); im.onload = () => done(im); im.onerror = no; im.src = 'data:image/png;base64,' + b64; });
        const [a, b] = await Promise.all([load(${JSON.stringify(A)}), load(${JSON.stringify(B)})]);
        if (a.width !== b.width || a.height !== b.height) return { size: [a.width, a.height, b.width, b.height] };
        const read = (im) => { const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const x = c.getContext('2d'); x.drawImage(im, 0, 0); return x.getImageData(0, 0, c.width, c.height).data; };
        const [pa, pb] = [read(a), read(b)];
        let differing = 0, far = 0, worst = 0;
        for (let i = 0; i < pa.length; i += 4) {
          const d = Math.max(Math.abs(pa[i] - pb[i]), Math.abs(pa[i + 1] - pb[i + 1]), Math.abs(pa[i + 2] - pb[i + 2]));
          if (d) { differing++; if (d > worst) worst = d; if (d > 8) far++; }
        }
        return { pixels: a.width * a.height, differing, far, worst };
      })()`);
      if (r.size) console.log(`${name}: SIZES DIFFER ${r.size.join(' vs ')}`);
      else {
        worst = Math.max(worst, r.differing);
        console.log(`${name}: ${r.differing} of ${r.pixels} pixels differ${r.differing ? ` (far apart: ${r.far}, worst channel step ${r.worst})` : ''}`);
      }
    }
    console.log(worst ? `\nNOT the same picture (${worst} pixels differ at most)` : '\nthe same picture, pixel for pixel');
    process.exitCode = worst ? 1 : 0;
  } finally {
    await page.close();
  }
}

if (mode === 'capture' && a) await capture(a);
else if (mode === 'compare' && a && b) await compare(a, b);
else console.log('usage: parity.mjs capture <dir> | parity.mjs compare <before> <after>');
