// What must never break, tried in a real Chromium at 1280×800, in both themes: the room, what was kept under the old
// name, the reading of an Arabic book, … (one block per mission). Nothing outside Node and a Chromium is needed.
//
//   node scripts/regress.mjs                 everything
//   node scripts/regress.mjs --only=m1       those whose name starts with "m1"
//   node scripts/regress.mjs --shots=/tmp/x  screenshots of every scene, to look at
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, sleep, until } from './cdp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, fallback = null) => (process.argv.find((a) => a.startsWith(`--${name}=`)) || '').slice(name.length + 3) || fallback;
const ONLY = arg('only');
const SHOTS = arg('shots');
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

// ------------------------------------------------------------------ the room, served
async function freePort() {
  return new Promise((done, no) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close((e) => (e ? no(e) : done(port)));
    });
  });
}
async function serve() {
  const port = await freePort();
  const proc = spawn(process.execPath, [path.join(root, 'scripts/dev.mjs'), '--port', String(port)], { stdio: ['ignore', 'ignore', 'inherit'] });
  await until(async () => {
    try {
      return (await fetch(`http://localhost:${port}/index.html`)).ok ? true : undefined;
    } catch {}
  }, 'the dev server');
  return { url: `http://localhost:${port}`, close: () => proc.kill() };
}

// ------------------------------------------------------------------ what the tests say
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const VISIBLE = `(id) => { const e = document.getElementById(id); return !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden'; }`;

// What Chromium and three.js say on a machine without a GPU (software WebGL, and what is not to be had there): the
// machine's own words, set aside, and said once at the end so that nothing is hidden.
const ENVIRONMENT = [/GL Driver Message/, /KHR_parallel_shader_compile extension not supported/, /SwiftShader/];
const setAside = new Map();

/** Nothing in the console that should not be there: no error, nothing said about WebGL but the machine's own words. */
function quiet(page, when) {
  const bad = [];
  for (const m of page.console) {
    if (m.kind === 'error' || /webgl|three\.|shader|\bgl_/i.test(m.text)) {
      if (!ENVIRONMENT.some((re) => re.test(m.text))) {
        bad.push(`${m.kind}: ${m.text.slice(0, 300)} ${m.where}`);
        continue;
      }
    }
    if (m.kind !== 'log') {
      const said = m.text.replace(/\[\.WebGL-0x[0-9a-f]+\]/, '').replace(/ \(this message will no longer repeat\)/, '');
      setAside.set(said, (setAside.get(said) || 0) + 1);
    }
  }
  assert.deepEqual(bad, [], `${when}: errors in the console, or WebGL with something to say`);
  const said = page.chromiumLog().split('\n').filter((l) => /webgl/i.test(l) && !ENVIRONMENT.some((re) => re.test(l)));
  assert.deepEqual(said, [], `${when}: Chromium's own log speaks of WebGL`);
}
const open = async (theme, before = '', size = {}) => {
  const page = await launch(size);
  if (before || theme === 'dark') await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `${before}${theme === 'dark' && !before.includes("'folio.theme'") ? "localStorage.setItem('folio.theme','dark');" : ''}` });
  await page.goto(`${server.url}/index.html?dev`);
  await page.ready();
  return page;
};
const vis = (id) => `(${VISIBLE})(${JSON.stringify(id)})`;
const state = (page) =>
  page.evaluate(`({
    books: folio.metas.length,
    empty: ${vis('empty')},
    theme: document.body.dataset.theme,
    fonts: ['Folio Serif', 'Folio Display', 'Folio Caps', 'IBM Plex Sans Arabic'].map((f) => document.fonts.check('400 40px "' + f + '"')),
    drawn: document.querySelectorAll('canvas').length && document.getElementById('stage') instanceof HTMLCanvasElement,
  })`);
const shot = (page, name) => SHOTS && page.shot(path.join(SHOTS, `${name}.png`));

// ------------------------------------------------------------------ Mission 1: the room, and what the old version kept
for (const theme of ['light', 'dark'])
  test(`m1: the room comes up empty, ${theme}, with the three faces of its type`, async () => {
    const page = await open(theme);
    try {
      await sleep(800);
      const s = await state(page);
      assert.equal(s.books, 0);
      assert.equal(s.empty, true);
      assert.equal(s.theme, theme);
      assert.deepEqual(s.fonts, [true, true, true, true], 'Folio Serif, Display, Caps and IBM Plex Sans Arabic are all there');
      assert.ok(s.drawn > 0, 'the canvas is on the page');
      quiet(page, theme);
      await shot(page, `m1-room-${theme}`);
    } finally {
      await page.close();
    }
  });

/** A book to import: `pages` pages of a few lines. */
async function makePdf(file, pages = 3) {
  const { PDFDocument, StandardFonts } = await import(new URL('web/vendor/pdf-lib/pdf-lib.esm.min.js', `file://${root}/`).href);
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const p = doc.addPage([595, 842]);
    p.drawText(`Page ${i + 1}`, { x: 72, y: 760, size: 24, font });
    p.drawText('A book brought in to see that the library comes over from where it was kept.', { x: 72, y: 720, size: 11, font });
  }
  fs.writeFileSync(file, await doc.save());
}

const KEY = { books: 'id', files: 'id', covers: 'id', marks: 'key', pages: 'key', text: 'id', thumbs: 'key' };
const COUNTS = `(async () => { const out = {}; for (const { name } of await indexedDB.databases()) { const db = await new Promise((done, no) => { const r = indexedDB.open(name); r.onsuccess = () => done(r.result); r.onerror = () => no(r.error); }); out[name] = {}; for (const s of db.objectStoreNames) out[name][s] = await new Promise((done, no) => { const q = db.transaction(s).objectStore(s).count(); q.onsuccess = () => done(q.result); q.onerror = () => no(q.error); }); db.close(); } return out; })()`;
/** The library and its caches as an earlier version would have left them: under the old names, and no setting under the new. */
const AS_IT_WAS = `(async () => {
  const OLD = { 'folio-library': 'sparrr-library', 'folio-pages': 'sparrr-pages', 'folio-text': 'sparrr-text' };
  const data = {};
  for (const { name } of await indexedDB.databases()) {
    if (!OLD[name]) continue;
    const db = await new Promise((done, no) => { const r = indexedDB.open(name); r.onsuccess = () => done(r.result); r.onerror = () => no(r.error); });
    data[name] = {};
    for (const s of db.objectStoreNames) data[name][s] = await new Promise((done, no) => { const q = db.transaction(s).objectStore(s).getAll(); q.onsuccess = () => done(q.result); q.onerror = () => no(q.error); });
    db.close();
    await new Promise((done) => { const r = indexedDB.deleteDatabase(name); r.onsuccess = r.onerror = r.onblocked = done; });
  }
  for (const [name, stores] of Object.entries(data)) {
    const db = await new Promise((done, no) => {
      const r = indexedDB.open(OLD[name], 1);
      r.onupgradeneeded = () => { for (const s of Object.keys(stores)) { const st = r.result.createObjectStore(s, { keyPath: ${JSON.stringify(KEY)}[s] }); if (s === 'marks') st.createIndex('bookId', 'bookId'); if (s === 'pages') st.createIndex('at', 'at'); } };
      r.onsuccess = () => done(r.result);
      r.onerror = () => no(r.error);
    });
    for (const [s, rows] of Object.entries(stores)) await new Promise((done, no) => { const t = db.transaction(s, 'readwrite'); for (const row of rows) t.objectStore(s).put(row); t.oncomplete = done; t.onerror = () => no(t.error); });
    db.close();
  }
  for (const k of Object.keys(localStorage)) if (k.startsWith('folio.')) { localStorage.setItem('sparrr.' + k.slice(6), localStorage.getItem(k)); localStorage.removeItem(k); }
  localStorage.setItem('sparrr.theme', 'dark');
  localStorage.setItem('sparrr.ink.v1', JSON.stringify({ pen: { size: 2.5 } }));
  return Object.fromEntries(Object.entries(data).map(([n, s]) => [OLD[n], Object.fromEntries(Object.entries(s).map(([k, rows]) => [k, rows.length]))]));
})()`;

test('m1: what the old version kept is carried over whole, read as it was, and left where it was', async () => {
  const file = path.join(os.tmpdir(), 'yk-a-book.pdf');
  await makePdf(file);
  let page = await open('light');
  try {
    // a library made as it is made now
    await page.files('#file-input', [file]);
    await page.wait('folio.metas.length === 1');
    await page.wait(`${vis('empty')} === false`);
    await sleep(1200);
    // …left as the old version leaves it when it is closed: on a page of the same origin where the app is not running
    // (with its connections open, a database could not be deleted from under it)
    await page.goto(`${server.url}/nothing-here`);
    const was = await page.evaluate(AS_IT_WAS);
    page.console.length = 0; // (that page's own 404s are not the app's)
    assert.ok(was['sparrr-library'].books === 1, 'the book is where the old version kept it');
    // loaded as the new version, on what the old one left
    await page.goto(`${server.url}/index.html?dev`);
    await page.ready();
    await sleep(800);
    const now = await page.evaluate(COUNTS);
    assert.deepEqual(now['folio-library'], was['sparrr-library'], 'every record came over');
    assert.deepEqual(now['sparrr-library'], was['sparrr-library'], 'and the old library is as it was');
    const seen = await state(page);
    assert.equal(seen.books, 1, 'the book is on the shelf');
    assert.equal(seen.empty, false);
    assert.equal(seen.theme, 'dark', 'the setting saved under the old name is the one in use');
    const settings = await page.evaluate(`({ ink: localStorage.getItem('folio.ink.v1'), oldInk: localStorage.getItem('sparrr.ink.v1'), sort: [localStorage.getItem('folio.sort'), localStorage.getItem('sparrr.sort')] })`);
    assert.equal(settings.ink, settings.oldInk, 'a setting read as a module loads (ink.js) was carried over first');
    assert.equal(await page.evaluate(`import('./js/ink.js').then((m) => m.inkSettings.v.pen.size)`), 2.5, 'and read from under the new name');
    if (settings.sort[1] !== null) assert.equal(settings.sort[0], settings.sort[1]);
    quiet(page, 'light, after the carry-over');
    await shot(page, 'm1-carried-dark');
    // and again: nothing changes
    await page.goto(`${server.url}/index.html?dev`);
    await page.ready();
    await sleep(500);
    assert.deepEqual(await page.evaluate(COUNTS), now, 'a second run leaves everything as it is');
    assert.equal((await state(page)).books, 1);
    quiet(page, 'second run');
  } finally {
    await page.close();
    fs.rmSync(file, { force: true });
  }
});

// ------------------------------------------------------------------ Mission 2: what the performance audit set right (PERF_AUDIT.md)
// (a software frame is slow here: the opening is stepped by hand — advance — rather than frame by frame; where it
// ends is the same. A small window: these look at what the loop does, not at what it draws.)
const SMALL = { width: 640, height: 400 };
// asleep, no page still being made, and the pages named: reading the printed numbers is work that goes on after the text
// is in, and a room taken for still while it runs is the timing flake a slower machine hits (Coda, 2026-12-27)
const STILL = `(async () => { const q = (await import('./js/renderqueue.js')).renderQueue; const r = folio.reader; const named = !r.isOpen || !!(r.meta && r.meta.nums && r.meta.nums.v); return !!folio._nap && !q.jobs.length && !q.running.size && named; })()`;
const SPREAD = `(() => { const r = folio.reader; if (!r.isOpen || r.phase !== 'reading' || r.flights.length) return false; const l = 2 * r.s + r.d.from - 1; return [l, l + 1].every((n) => n < 1 || !!(r.pages.get(n) && r.pages.get(n).tex)); })()`;
const COUNT = `(() => { const M = (window.__count = { frames: 0, draws: 0 }); const f = folio.frame.bind(folio), d = folio.draw.bind(folio); folio.frame = (t) => { M.frames++; return f(t); }; folio.draw = (...a) => { M.draws++; return d(...a); }; return true; })()`;
async function opened(page, i = 0) {
  await page.evaluate(`(() => { folio.openBookById(folio.metas[${i}].id); return true; })()`);
  for (let n = 0; n < 80 && !(await page.evaluate('folio.reader.isOpen && folio.reader.phase === "reading"')); n++) {
    await sleep(250);
    await page.evaluate('folio.advance(0.5)');
  }
  await page.wait(SPREAD, 180000);
}
// An eye on the loop: every frame that finds something in motion, having woken with nothing having called for it since
// the frame before (no invalidate, no touch), is a start nobody woke.
const EYE = `(() => {
  const A = folio; const M = (window.__eye = { miss: [], frames: 0 });
  for (const e of ['pointermove', 'pointerdown', 'wheel', 'keydown', 'touchstart']) window.addEventListener(e, () => { M.input = (M.input || 0) + 1; }, { capture: true, passive: true });
  const inv = A.invalidate.bind(A); A.invalidate = function () { M.inv = (M.inv || 0) + 1; return inv(); };
  const busy = {}; M.busy = busy;
  for (const k of ['shelf', 'reader', 'palette', 'titles']) { const o = A[k].update; A[k].update = function (...a) { const r = o.apply(this, a); busy[k] = !!r; return r; }; }
  const frame = A.frame.bind(A);
  A.frame = function (t) {
    const woke = !M.armed, quiet = (M.inv || 0) === (M.invAtEnd || 0) && (M.input || 0) === (M.inputAtEnd || 0);
    for (const k in busy) delete busy[k];
    const r = frame(t);
    M.frames++;
    if (woke && quiet && Object.values(busy).some(Boolean)) M.miss.push(Object.keys(busy).filter((k) => busy[k]).join('+'));
    M.invAtEnd = M.inv || 0; M.inputAtEnd = M.input || 0;
    M.armed = !A._nap;
    return r;
  };
  return true;
})()`;

test('m2: a room where nothing happens is not gone over frame by frame — on the shelf, and in a book lying open', async () => {
  const file = path.join(os.tmpdir(), 'yk-still.pdf');
  await makePdf(file, 12);
  const page = await open('light', '', SMALL);
  try {
    // (the open book's parts are warmed, and their shaders made, a moment after the room comes up: that is work, not rest)
    await page.wait('!!folio.reader.model', 30000);
    await sleep(1500);
    await page.wait(STILL, 60000);
    await page.evaluate(COUNT);
    await sleep(3000);
    const shelf = await page.evaluate('window.__count');
    assert.ok(shelf.frames <= 20, `the shelf at rest, 3 s: ${shelf.frames} frames (a loop that never slept would be 180)`);
    assert.equal(shelf.draws, 0, 'nothing drawn');
    await page.files('#file-input', [file]);
    await page.wait('folio.metas.length === 1');
    await opened(page);
    await page.wait(STILL, 60000);
    await page.evaluate(COUNT);
    await sleep(3000);
    const book = await page.evaluate('window.__count');
    assert.ok(book.frames <= 20, `a book open and still, 3 s: ${book.frames} frames`);
    assert.equal(book.draws, 0, 'nothing drawn');
    assert.ok(await page.evaluate('folio.reader.isOpen'), 'and the book is still open');
    quiet(page, 'm2, at rest');
  } finally {
    await page.close();
    fs.rmSync(file, { force: true });
  }
});

test('m2: nothing starts moving while the loop sleeps: a touch wakes it, and what moves calls for it', async () => {
  const file = path.join(os.tmpdir(), 'yk-awake.pdf');
  await makePdf(file, 24);
  const page = await open('light', '', SMALL);
  const { width: W, height: H } = SMALL;
  const mouse = (type, x, y, extra = {}) => page.send('Input.dispatchMouseEvent', { type, x: Math.round(x), y: Math.round(y), ...extra });
  const wheel = (n, extra = {}) => {
    for (let i = 0; i < n; i++) mouse('mouseWheel', W / 2, H / 2, { deltaX: 0, deltaY: 80, ...extra });
    return sleep(400);
  };
  const arrow = async (k, code) => {
    await page.key(k, { code, windowsVirtualKeyCode: code === 'ArrowRight' ? 39 : 37 });
    return sleep(300);
  };
  const onPage = (front) => page.evaluate(`(() => { const r = folio.reader; for (let y = 16; y < folio.height - 16; y += 6) for (let x = 16; x < folio.width - 16; x += 6) { const h = r.hitPage(x, y); if (h && ${front ? 'h.front' : '!h.front'} && h.uvy > 0.4 && h.uvy < 0.6) return [x, y]; } return null; })()`);
  try {
    await page.files('#file-input', [file]);
    await page.wait('folio.metas.length === 1');
    await sleep(1500);
    await page.evaluate(EYE);
    const tour = [
      ['the pointer passes along the shelf', async () => {
        for (let i = 0; i <= 8; i++) {
          await mouse('mouseMoved', (W * (1 + i)) / 10, H * 0.6);
          await sleep(80);
        }
      }],
      ['the wheel', () => wheel(4)],
      ['a book opened', () => opened(page)],
      ['ArrowRight', () => arrow('ArrowRight', 'ArrowRight')],
      ['ArrowLeft', () => arrow('ArrowLeft', 'ArrowLeft')],
      ['a tap on the front page', async () => {
        const p = await onPage(true);
        assert.ok(p, 'a front page under the pointer');
        await mouse('mouseMoved', p[0], p[1]);
        await page.click(p[0], p[1]);
      }],
      ['a pinch, as a trackpad sends it', () => wheel(4, { deltaY: -40, modifiers: 2 })],
      ['the zoom put back', () => page.evaluate('folio.reader.setZoom(1)')],
      ['the index opened', async () => {
        await page.evaluate('folio.ui.openIndex()');
        await sleep(600);
      }],
      ['… and put away by a click outside it', async () => {
        await page.click(W - 60, H / 2); // (the index stands on the left, 392 px wide: this is beside it)
        assert.equal(await page.evaluate(vis('panel')), false, 'the panel is put away by a click outside it');
      }],
      ["the banker's lamp", () => page.evaluate("folio.lighting.toggle('desk')")],
      ['the lamp off', () => page.evaluate("folio.lighting.toggle('desk', false)")],
      ['the window resized', async () => {
        await page.send('Emulation.setDeviceMetricsOverride', { width: W - 40, height: H - 20, deviceScaleFactor: 1, mobile: false });
        await sleep(300);
        await page.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
      }],
      ['dark', () => page.evaluate("folio.setTheme('dark')")],
      ['light', () => page.evaluate("folio.setTheme('light')")],
      ['Esc closes the book', () => page.key('Escape', { code: 'Escape', windowsVirtualKeyCode: 27 })],
    ];
    for (const [name, step] of tour) {
      await step();
      await page.wait('!!folio._nap', 120000); // left alone until it sleeps
      const miss = await page.evaluate('window.__eye.miss');
      assert.deepEqual(miss, [], `${name}: something began to move with nobody having asked for a frame`);
    }
    assert.ok((await page.evaluate('window.__eye.frames')) > 60, 'the loop did run when there was something to see');
    assert.equal(await page.evaluate('folio.reader.isOpen'), false, 'and the book is closed at the end');
    quiet(page, 'm2, the tour');
  } finally {
    await page.close();
    fs.rmSync(file, { force: true });
  }
});

test('m2: a page no longer waited for is let go where it is, in the pdf.js at work, and what is in view is made after it', async () => {
  const file = path.join(os.tmpdir(), 'yk-let-go.pdf');
  await makePdf(file, 12);
  const page = await open('light', '', SMALL);
  try {
    await page.files('#file-input', [file]);
    await page.wait('folio.metas.length === 1');
    await opened(page);
    await page.wait(STILL, 60000);
    const gone = await page.evaluate(`(async () => {
      const q = (await import('./js/renderqueue.js')).renderQueue;
      const { renderPageToCanvas } = await import('./js/pdfdoc.js');
      const doc = folio.reader.doc;
      const p = q.push({ key: 'probe:1', page: 3, priority: 0, run: (lane, job) => renderPageToCanvas(doc, 3, 1200, 1700, { job }) });
      const atWork = q.running.size;
      q.cancelWhere((j) => j.key === 'probe:1');
      let message = null;
      try { await p; } catch (e) { message = e.message; }
      for (let i = 0; i < 400 && q.running.size; i++) await new Promise((ok) => setTimeout(ok, 5));
      return { atWork, message, lanes: q.running.size, jobs: q.jobs.length };
    })()`);
    assert.equal(gone.atWork, 1, 'the render was at work');
    assert.equal(gone.message, 'cancelled');
    assert.equal(gone.lanes, 0, 'and its lane was let go at once');
    assert.equal(gone.jobs, 0);
    // the pdf.js is as it was: the next page is made and put on its leaf
    const n = await page.evaluate('folio.reader.d.from + 2');
    await page.evaluate(`folio.reader.requestPage(${n}, 1)`);
    await page.wait(`!!(folio.reader.pages.get(${n}) && folio.reader.pages.get(${n}).tex)`, 120000);
    assert.ok(await page.evaluate('folio.reader.isOpen && folio.reader.phase === "reading"'), 'the book is open as before');
    quiet(page, 'm2, let go');
  } finally {
    await page.close();
    fs.rmSync(file, { force: true });
  }
});

// ------------------------------------------------------------------ Mission 3: Esc, and the touchpad
test('m3b: Esc closes the panel from a slider, and a key pressed in a control leaves the bars alone', async () => {
  const file = path.join(os.tmpdir(), 'yk-esc-slider.pdf');
  await makePdf(file, 6);
  const page = await open('light');
  try {
    await page.files('#file-input', [file]);
    await page.wait('folio.metas.length === 1');
    await opened(page);
    await page.evaluate(`(() => { const u = folio.ui; window.__pokes = 0; const p = u.pokeChrome.bind(u); u.pokeChrome = (...a) => { window.__pokes++; return p(...a); }; return true; })()`);

    // a key pressed with a slider focused is the slider's: the bars stay as they were, and the panel stays open
    await page.evaluate('document.getElementById("settings-btn").click()');
    await sleep(500);
    assert.equal(await page.evaluate(vis('panel')), true, 'the settings panel is open');
    assert.equal(
      await page.evaluate(`(() => { const r = document.querySelector('#panel input[type=range]'); if (!r) return 'no-slider'; r.focus(); return document.activeElement === r; })()`),
      true,
      'a slider has the focus',
    );
    await page.evaluate('window.__pokes = 0');
    await page.key('a', { code: 'KeyA', windowsVirtualKeyCode: 65 });
    await sleep(200);
    assert.equal(await page.evaluate('window.__pokes'), 0, 'a key pressed in a control does not wake the bars');
    assert.equal(await page.evaluate(vis('panel')), true, 'and it does not close the panel');

    // Esc, though, closes what the slider stands in
    await page.key('Escape', { code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(300);
    assert.equal(await page.evaluate(vis('panel')), false, 'Esc closes the panel with the focus on a slider');

    // (out of a control, a key does wake the bars over an open book)
    await page.evaluate('document.activeElement && document.activeElement.blur()');
    await page.evaluate('window.__pokes = 0');
    await page.key('a', { code: 'KeyA', windowsVirtualKeyCode: 65 });
    await sleep(200);
    assert.ok((await page.evaluate('window.__pokes')) > 0, 'a key pressed out of a control wakes the bars');
    quiet(page, 'm3b, Esc');
    await shot(page, 'm3b-esc-slider');
  } finally {
    await page.close();
    fs.rmSync(file, { force: true });
  }
});

test('m3b: a pinch is smooth, symmetric and anchored, the wheel keeps its notch, and a pan comes back', async () => {
  const file = path.join(os.tmpdir(), 'yk-pinch.pdf');
  await makePdf(file, 6);
  const page = await open('light');
  const W = 1280;
  const H = 800;
  const wheelAt = (x, y, deltaY, deltaX = 0, modifiers = 0) => page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: Math.round(x), y: Math.round(y), deltaX, deltaY, modifiers });
  // the page, and the place on it, under a place on the screen
  const under = (x, y) => page.evaluate(`(() => { const h = folio.reader.hitPage(${x}, ${y}); return h ? { n: h.n, u: h.uvx, v: h.uvy } : null; })()`);
  try {
    await page.files('#file-input', [file]);
    await page.wait('folio.metas.length === 1');
    await opened(page);

    // the step each kind of event asks for, from the reader itself (no page turned, nothing to settle)
    const pure = await page.evaluate(`(() => {
      const r = folio.reader;
      const at = (deltaY, ctrlKey) => r.wheelZoom({ deltaY, deltaMode: 0, ctrlKey });
      const notch = at(-100, false);
      return {
        notch,
        pinchSmall: at(-4, true),
        pinchBig: at(-100, true),
        wheelSmall: at(-4, false),
        symmetricNotch: Math.abs(notch + at(100, false)) < 1e-12,
        symmetricPinch: Math.abs(at(-4, true) + at(4, true)) < 1e-12,
        bounded: [[-1000, false], [-1000, true], [1000, true], [1000, false]].every(([d, c]) => Math.abs(at(d, c)) <= 0.35 + 1e-12),
      };
    })()`);
    const size = (x) => Math.abs(x).toFixed(4);
    console.log(
      `     one wheel notch: ${size(pure.notch)}; a pinch of 4: ${size(pure.pinchSmall)}; of 100: ${size(pure.pinchBig)}; the wheel at 4: ${size(pure.wheelSmall)}`,
    );
    assert.ok(pure.symmetricNotch, 'a notch in is the size of a notch out');
    assert.ok(pure.symmetricPinch, 'a pinch in is the size of the same pinch out');
    assert.ok(pure.bounded, 'no single event moves the zoom more than a third');
    assert.ok(Math.abs(pure.notch) > 0.1 && Math.abs(pure.notch) < 0.13, `the mouse wheel keeps its notch (${size(pure.notch)})`);
    assert.ok(Math.abs(pure.pinchSmall) < Math.abs(pure.notch), 'a small pinch moves the zoom less than a wheel notch');

    // ten small pinches in, at a place off the middle of the page: each moves the same way, and what is under the
    // fingers stays under them
    // (the reader writes down the zoom each step leads to, so the page is not asked between one event and the next)
    await page.evaluate(`(() => { const r = folio.reader; window.__z = []; const go = r.zoomAround.bind(r); r.zoomAround = (...a) => { const out = go(...a); window.__z.push(r.zoomTarget); return out; }; return true; })()`);
    const at = [W * 0.62, H * 0.4];
    await page.evaluate('folio.reader.setZoom(1)');
    await sleep(250);
    const before = await under(at[0], at[1]);
    const z0 = await page.evaluate('({ z: folio.reader.zoomTarget, seen: (window.__z = []).length })');
    for (let i = 0; i < 6; i++) {
      await wheelAt(at[0], at[1], -4, 0, 2);
      await sleep(30);
    }
    const steps = await page.evaluate('window.__z');
    const after = await under(at[0], at[1]);
    const z1 = steps[steps.length - 1];
    const ratios = steps.map((z, i) => z / (i ? steps[i - 1] : z0.z));
    console.log(`     six pinches in: zoom ${z0.z.toFixed(3)} -> ${z1.toFixed(3)}; largest single step ${(Math.max(...ratios) - 1).toFixed(4)}`);
    assert.equal(steps.length, 6, 'one step of the zoom for each pinch');
    assert.ok(z1 > z0.z * 1.2, `six small pinches do zoom in (${z0.z.toFixed(3)} -> ${z1.toFixed(3)})`);
    assert.ok(ratios.every((k) => k >= 1 - 1e-12), 'a pinch in never zooms out on the way');
    assert.ok(Math.max(...ratios) < 1.12, `no single pinch event jumps the zoom (largest step ${(Math.max(...ratios) - 1).toFixed(4)})`);
    assert.ok(before && after, 'a page under the fingers, before and after');
    assert.equal(after.n, before.n, 'the same page stays under the fingers');
    assert.ok(Math.abs(after.u - before.u) < 0.02 && Math.abs(after.v - before.v) < 0.02, `what is under the fingers stays under them (${JSON.stringify(before)} -> ${JSON.stringify(after)})`);

    // the same pinches back out: the zoom it started from
    await page.evaluate('window.__z = []');
    for (let i = 0; i < 6; i++) {
      await wheelAt(at[0], at[1], 4, 0, 2);
      await sleep(30);
    }
    const zBack = await page.evaluate('folio.reader.zoomTarget');
    console.log(`     six pinches out: ${z1.toFixed(3)} -> ${zBack.toFixed(3)}`);
    assert.ok(Math.abs(zBack - z0.z) < 1e-6, `the same pinches out come back to the zoom they left (${z0.z.toFixed(4)} -> ${zBack.toFixed(4)})`);

    // two fingers on a zoomed page: a pan one way and back is where it started
    await page.evaluate('folio.reader.setZoom(2)');
    await sleep(300);
    assert.equal(await page.evaluate('folio.reader.zoomed'), true, 'the page is zoomed in');
    const pan0 = await page.evaluate('({ x: folio.reader.panTarget.x, y: folio.reader.panTarget.y })');
    await wheelAt(W / 2, H / 2, 0, 40);
    await sleep(200);
    const pan1 = await page.evaluate('({ x: folio.reader.panTarget.x, y: folio.reader.panTarget.y })');
    await wheelAt(W / 2, H / 2, 0, -40);
    await sleep(200);
    const pan2 = await page.evaluate('({ x: folio.reader.panTarget.x, y: folio.reader.panTarget.y })');
    const wpp = await page.evaluate('folio.reader.worldPerPx(folio.reader.zoomTarget)');
    const want = 40 * wpp;
    const d1 = pan1.x - pan0.x;
    const d2 = pan2.x - pan1.x;
    console.log(`     a pan of 40 px moves the page ${d1.toFixed(5)} (asked for ${want.toFixed(5)}), and back ${d2.toFixed(5)}`);
    assert.ok(Math.abs(d1) > 0, 'a two-finger pan moves the page sideways');
    if (Math.abs(Math.abs(d1) - want) < want * 1e-3) {
      // (it went the whole way, so coming back the same distance has to leave the page where it was: to a thousandth)
      assert.ok(Math.abs(d1 + d2) < want * 1e-3, `and the same pan back leaves it where it was (${d1.toFixed(5)} and ${d2.toFixed(5)})`);
    } else {
      // (it ran into the edge of the page on the way: the clamp stopped it, and it comes back as far as it can)
      console.log('     (the pan reached the edge of the page, so the clamp kept it from going the whole way)');
      assert.ok(Math.abs(d2) > 0, 'a pan back still moves the page');
    }
    await page.evaluate('folio.reader.setZoom(1)');
    quiet(page, 'm3b, the touchpad');
    await shot(page, 'm3b-pinch');
  } finally {
    await page.close();
    fs.rmSync(file, { force: true });
  }
});

// ------------------------------------------------------------------ Mission 3: the first frames
// A cold start watched from the outside: the frame gaps the room makes while it comes up, and the ones it must not make.
const GAPS = `(() => {
  window.__gaps = [];
  window.__bootGone = 0;
  let last = 0;
  const tick = (t) => { if (last && t - last > 40) window.__gaps.push([Math.round(t), Math.round(t - last)]); last = t; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  // (a freeze behind the loading sign is a wait, not a stutter: what counts is what the room does once it is shown)
  const watch = setInterval(() => {
    const boot = document.getElementById('boot');
    if (!boot) { if (!window.__bootGone) window.__bootGone = Math.round(performance.now()); clearInterval(watch); return; }
    if (boot.classList.contains('gone') && !window.__bootGone) window.__bootGone = Math.round(performance.now());
  }, 30);
  return true;
})()`;

test('m3c: the room comes up without freezing for a second at a time', async () => {
  const page = await launch();
  try {
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: GAPS });
    const began = Date.now();
    await page.goto(`${server.url}/index.html?dev`);
    await page.ready(120000);
    const ready = Date.now() - began;
    await sleep(3000);
    const { gaps, bootGone } = await page.evaluate('({ gaps: window.__gaps, bootGone: window.__bootGone })');
    const seen = gaps.filter(([t]) => !bootGone || t >= bootGone);
    console.log(`     ready in ${ready} ms; the loading sign gone at ${bootGone || '?'} ms`);
    console.log(`     gaps over 40 ms, all: ${gaps.map(([t, g]) => `${g}ms@${t}`).join(', ') || 'none'}`);
    console.log(`     gaps over 40 ms, with the room in view: ${seen.map(([t, g]) => `${g}ms@${t}`).join(', ') || 'none'}`);
    assert.deepEqual(seen.filter(([, g]) => g >= 1000), [], 'no freeze of a second or more with the room in view');
    assert.ok(seen.length <= 8, `and not a stutter every other frame (${seen.length} gaps over 40 ms in view)`);
    quiet(page, 'm3c, the first frames');
    await shot(page, 'm3c-first-frames');
  } finally {
    await page.close();
  }
});

// The same, with a library already in the room: the near books are built a few a frame on the way up, never
// the whole handful in the frame the library appears (covers asked of every near book used to build their
// models on the spot, past the per-frame allowance) — and behind the loading sign, which leaves only once
// the shelf stands complete, so no book is seen arriving after it.
const BUILT = `(() => {
  window.__built = { models: 0, covers: 0, maxModels: 0, maxCovers: 0, atGone: null };
  const tick = () => {
    const f = window.folio;
    if (f && f.shelf) {
      const es = [...f.shelf.all.values()];
      const models = es.filter((e) => e.model).length;
      const covers = es.filter((e) => e.coverState === 'ready').length;
      window.__built.maxModels = Math.max(window.__built.maxModels, models - window.__built.models);
      window.__built.maxCovers = Math.max(window.__built.maxCovers, covers - window.__built.covers);
      window.__built.models = models;
      window.__built.covers = covers;
      const boot = document.getElementById('boot');
      if (window.__built.atGone === null && (!boot || boot.classList.contains('gone'))) window.__built.atGone = models;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return true;
})()`;

test('m3c: a library already there is built behind the loading sign, a few books a frame', async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'yk-regress-profile-'));
  const files = [];
  for (let i = 0; i < 16; i++) {
    const file = path.join(os.tmpdir(), `yk-seed-${i}.pdf`);
    await makePdf(file, 6 + i); // (each its own book: the same file sixteen times is one book, brought in once)
    files.push(file);
  }
  let page = await launch({ profile });
  try {
    await page.goto(`${server.url}/index.html?dev`);
    await page.ready(120000);
    await page.files('#file-input', files);
    await page.wait('folio.metas.length === 16', 120000);
    await sleep(3000); // (covers and tones settle: the library as it is left overnight)
  } finally {
    await page.close();
  }
  await sleep(1000); // (Chromium lets go of the profile)
  page = await launch({ profile });
  try {
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: BUILT });
    await page.goto(`${server.url}/index.html?dev`);
    await page.ready(120000);
    await page.wait(`!document.getElementById('boot')`, 30000); // the sign fades out after the shelf is presented
    await page.wait(`folio.shelf.pendingBuilds === 0 && folio.shelf.entries[folio.shelf.selected].coverState === 'ready'`, 120000);
    const built = await page.evaluate('window.__built');
    console.log(`     built ${built.models} models, ${built.covers} covers; most in one frame: ${built.maxModels} models, ${built.maxCovers} covers; ${built.atGone} standing when the loading sign left`);
    assert.ok(built.models >= 10, `the near books are built (${built.models})`);
    assert.ok(built.maxModels <= 2, `and never more than a few in one frame (${built.maxModels} at once)`);
    assert.equal(built.atGone, built.models, 'and every one of them before the loading sign left: none arrives in view');
    quiet(page, 'm3c, a library already there');
    await shot(page, 'm3c-seeded');
  } finally {
    await page.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
});

// The shelf opens as spines, on its first shelf: no book is brought face-out at launch (not even the one read
// last), a book turns face-out only when it is chosen — its cover stamped before the turn, so the turn shows a
// finished cover — and the shelf you leave turns its books back to spines.
test('m4: the shelf opens on its first shelf as spines, and a book turns face-out only when chosen', async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'yk-regress-profile-'));
  const files = [];
  for (let i = 0; i < 4; i++) {
    const file = path.join(os.tmpdir(), `yk-spine-${i}.pdf`);
    await makePdf(file, 5 + i);
    files.push(file);
  }
  let page = await launch({ profile });
  try {
    await page.goto(`${server.url}/index.html?dev`);
    await page.ready(120000);
    await page.files('#file-input', files);
    await page.wait('folio.metas.length === 4', 120000);
    await page.wait('folio.metas.every((m) => m.pages)', 60000);
    // two shelves of two books, and the last book read on the second one: the shelf a restart used to land on
    const made = await page.evaluate(`(async () => {
      const a = window.folio;
      const one = a.createShelf('One');
      const two = a.createShelf('Two');
      await a.setBookShelf(a.metas[0], one.id);
      await a.setBookShelf(a.metas[1], one.id);
      await a.setBookShelf(a.metas[2], two.id);
      await a.setBookShelf(a.metas[3], two.id);
      await a.setArrangement({ group: 'shelves' });
      return { shelves: a.shelves.length, rows: a.shelf.rows.length };
    })()`);
    assert.equal(made.rows, 2, 'two shelves stand as a bookcase');
    // (a book on the second shelf is the one read last: the book, and the shelf, a restart used to open on)
    await page.evaluate(`(async () => { const m = folio.metas[3]; m.openedAt = Date.now(); await (await import('./js/store.js')).putBook(m); return true; })()`);
    await sleep(500);
  } finally {
    await page.close();
  }
  await sleep(1000); // (Chromium lets go of the profile)
  page = await launch({ profile });
  try {
    await page.goto(`${server.url}/index.html?dev`);
    await page.ready(120000);
    await page.wait('folio.shelf.rows.length === 2', 60000);
    const spines = `folio.shelf.rows.every((r) => r.entries.every((e) => Math.abs(e.yaw - Math.PI / 2) < 0.02))`;
    await page.wait(spines, 60000);
    const opened = await page.evaluate(`({ r: folio.shelf.r, p: folio.shelf.row.pTarget, revealed: folio.shelf.revealed, covers: folio.shelf.rows.map((r) => r.entries.filter((e) => e.coverState === 'ready').length), yaws: folio.shelf.rows.map((r) => r.entries.map((e) => +e.yaw.toFixed(2))) })`);
    console.log(`     opened on row ${opened.r}, place ${opened.p}; revealed ${opened.revealed}; covers ready ${JSON.stringify(opened.covers)}; yaws ${JSON.stringify(opened.yaws)}`);
    assert.equal(opened.r, 0, 'the first shelf, not the one last read on');
    assert.equal(opened.p, 0, 'at its first book');
    assert.equal(opened.revealed, false, 'no book is face-out');
    await shot(page, 'm4-spines');

    // a tap on a spine: the book comes face-out, its cover ready before the turn is over
    const at = await page.evaluate(`(() => {
      const e = folio.shelf.entries[1];
      const v = e.slot.position.clone().project(folio.camera);
      return { x: (v.x * 0.5 + 0.5) * folio.width, y: (-v.y * 0.5 + 0.5) * folio.height };
    })()`);
    await page.click(at.x, at.y);
    await page.wait(`folio.shelf.revealed === true && folio.shelf.selected === 1`, 10000);
    await page.wait(`Math.abs(folio.shelf.entries[1].yaw) < 0.05`, 30000); // (software WebGL here: the turn takes seconds, not a third of one)
    await page.wait(`folio.shelf.entries[1].coverState === 'ready'`, 60000);
    await sleep(3500); // (the loop naps when nothing moves: a turn must not be left half-way by it)
    const still = await page.evaluate('folio.shelf.entries.map((e) => +e.yaw.toFixed(3))');
    console.log(`     yaws after 3.5 s of stillness: ${JSON.stringify(still)}`);
    assert.ok(Math.abs(still[1]) < 0.01, `the chosen book is all the way face-out (${still[1]})`);
    assert.ok(still.filter((y, i) => i !== 1).every((y) => Math.abs(y - Math.PI / 2) < 0.01), 'and the others are spines');
    // a second tap opens it, as a book face-out always did
    await page.click(at.x, at.y);
    await page.wait('folio.reader.isOpen', 60000);
    await page.evaluate('(() => { folio.reader.close(); return true; })()');
    await page.wait('!folio.reader.isOpen', 60000);
    await sleep(800);

    // a swipe up the bookcase: the shelf left behind goes back to spines, and the one come to opens as spines
    const x0 = 640;
    const y0 = 620;
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x0, y: y0, button: 'left', clickCount: 1 });
    for (let i = 1; i <= 6; i++) await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0, y: y0 - i * 30, button: 'left', buttons: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x0, y: y0 - 180, button: 'left', clickCount: 1 });
    await page.wait('folio.shelf.r === 1', 15000);
    await page.wait(spines, 30000);
    await sleep(3500); // (stillness again: the books turned back to spines must stay turned)
    const left = await page.evaluate(`({ r: folio.shelf.r, revealed: folio.shelf.revealed, yaws: folio.shelf.rows.map((r) => r.entries.map((e) => +e.yaw.toFixed(3))) })`);
    console.log(`     after the swipe: row ${left.r}, revealed ${left.revealed}, yaws ${JSON.stringify(left.yaws)}`);
    assert.equal(left.revealed, false, 'the shelf come to opens as spines');
    assert.ok(left.yaws.every((ys) => ys.every((y) => Math.abs(y - Math.PI / 2) < 0.01)), 'every book stands as a spine, on both shelves');
    await shot(page, 'm4-second-shelf');
    quiet(page, 'm4, the shelf as spines');
  } finally {
    await page.close();
    await sleep(500); // (Chromium goes on writing the profile for a moment after it is closed)
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
});

// ------------------------------------------------------------------ run
const server = await serve();
let failed = 0;
try {
  for (const t of tests) {
    if (ONLY && !t.name.startsWith(ONLY)) continue;
    const began = Date.now();
    try {
      await t.fn();
      console.log(`ok   ${t.name} (${Date.now() - began} ms)`);
    } catch (e) {
      failed++;
      console.log(`FAIL ${t.name}: ${String(e.message).split('\n').slice(0, 12).join('\n     ')}`);
    }
  }
} finally {
  server.close();
}
if (setAside.size) {
  console.log('\nset aside, as the machine\'s own words (no GPU here):');
  for (const [text, n] of setAside) console.log(`  ×${n}  ${text.slice(0, 200)}`);
}
console.log(failed ? `\n${failed} of ${tests.length} failed` : `\nall ${tests.length} passed`);
process.exit(failed ? 1 : 0);
