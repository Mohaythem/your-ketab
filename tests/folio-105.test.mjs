import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { fromFor, fromOf, pagesAt, pagesFor, realPage, startOf } from '../web/js/leaves.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const webDir = path.join(rootDir, 'web');

const read = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

test('Folio 1.0.5 modules and assets exist while obsolete assets are removed', () => {
  const expectedFiles = [
    'assets/bindings/leather.webp',
    'assets/ui/tables.webp',
    'js/closeup.js',
    'js/note.js',
    'js/hand.js',
    'js/textmarks.js',
    'js/blank.js',
    'js/bookcase.js',
    'js/casebooks.js',
    'js/casework.js',
    'js/niche.js',
    'js/table.js',
    'js/haze.js',
    'js/marks.js',
    'js/places.js',
    'js/turned.js',
    'js/pdfcrypt.js',
    'js/wikisource.js',
    'js/lexicon.js',
    'js/ui-dicts.js',
    'js/dict/library.js',
    'js/dict/search.js',
    'js/find/worker.js',
    'js/type/tei.js',
    'js/type/plays.js',
    'js/type/prose.js',
  ];
  for (const rel of expectedFiles) {
    const full = path.join(webDir, rel);
    assert.equal(fs.existsSync(full), true, `Expected Folio 1.0.5 file web/${rel}`);
    assert.ok(fs.statSync(full).size > 0, `Expected non-empty file web/${rel}`);
  }

  for (const obsolete of ['assets/ui/boards.webp', 'js/shelfdeco.js', 'js/catalogue-worker.js']) {
    assert.equal(fs.existsSync(path.join(webDir, obsolete)), false, `Obsolete file should be removed: web/${obsolete}`);
  }
});

test('4x sharp zoom, closeup, real leather, and notes/highlights are wired into the reader', () => {
  const readerJs = read('web/js/reader.js');
  const readerViewJs = read('web/js/reader-view.js');
  const closeupJs = read('web/js/closeup.js');
  const inkJs = read('web/js/ink.js');
  const bindingJs = read('web/js/binding.js');

  assert.match(readerViewJs, /get closest\(\)\s*\{\s*return 4 \*/, 'reader-view.js should support up to 4x zoom');
  assert.match(readerJs, /closeup\.js/, 'reader.js should integrate closeup sharp zoom');
  assert.match(closeupJs, /export\s+class\s+CloseUp/, 'closeup.js should export CloseUp');
  assert.match(readerJs, /note\.js/, 'reader.js should integrate notes');
  assert.match(inkJs, /textmarks\.js/, 'ink.js should integrate text highlights');
  assert.match(bindingJs, /leather:\s*\{\s*label:\s*'Leather'/, 'binding.js should define real leather binding');
});

test('leaves.js realPage, pagesFor, fromFor, and startOf support turned RTL and standard books', () => {
  const ltr = { pages: 20, from: 1 };
  assert.equal(realPage(ltr, 5), 5);
  assert.equal(pagesFor(ltr), 20);
  assert.equal(startOf(ltr), 0);
  assert.deepEqual(pagesAt(fromOf(ltr), ltr.pages, 0), { left: null, right: 1 });

  const rtl = { pages: 10, rtl: true, from: 1 };
  assert.equal(realPage(rtl, 1), 1);
  assert.equal(startOf(rtl), 5);

  const turned = { pages: 10, turned: 10, rtl: true };
  assert.equal(realPage(turned, 1), 10);
  assert.equal(realPage(turned, 10), 1);
  assert.equal(pagesFor(turned), 10);
  assert.equal(fromFor(turned), 1);

  const turnedWithCover = { pages: 9, turned: 10, rtl: true, look: { coverMode: 'image' } };
  assert.equal(pagesFor(turnedWithCover), 9);

  // Legacy boolean meta.turned === true from v0.2.92/v0.3.0 must never produce negative page numbers
  const legacyTurned = { pages: 18, turned: true, rtl: true };
  assert.equal(realPage(legacyTurned, 10), 9);
  assert.equal(pagesFor(legacyTurned), 18);

  // pdfdoc.js must re-export makeCanvas for painter-worker.js
  assert.match(read('web/js/pdfdoc.js'), /export\s*\{\s*makeCanvas\s*\}/, 'pdfdoc.js must export makeCanvas for painter-worker.js');
});

test('Settings panel includes Release Notes button opening GitHub releases with Tauri + browser fallback', () => {
  const panelJs = read('web/js/ui-panel.js');
  assert.match(panelJs, /RELEASES_URL\s*=\s*'https:\/\/github\.com\/Mohaythem\/your-ketab\/releases'/);
  assert.match(panelJs, /id="up-notes"[^>]*>Release Notes<\/button>/);
  assert.match(panelJs, /window\.__TAURI__\?\.opener\?\.openUrl/);
  assert.match(panelJs, /window\.open\(url,\s*'_blank',\s*'noopener'\)/);
  assert.match(panelJs, /querySelector\('#up-notes'\)\?\.addEventListener\('click',\s*\(\)\s*=>\s*openExternalUrl\(RELEASES_URL\)\)/);
});

test('find/worker.js degrades cleanly when optional catalogue corpora are absent', () => {
  const workerJs = read('web/js/find/worker.js');
  assert.equal(fs.existsSync(path.join(webDir, 'assets/catalogue')), false, 'large catalogue corpora should not be bundled');
  assert.equal(fs.existsSync(path.join(webDir, 'assets/about')), false, 'large about corpora should not be bundled');
  assert.match(workerJs, /catch\s*(?:\([^)]*\))?\s*\{/, 'find/worker.js should handle missing optional assets gracefully');
});

test('Your Ketab UX invariants: panel light-dismiss, Recent in index, zoomed zone-hint guard, and empty shelf prune on delete', () => {
  const panelJs = read('web/js/ui-panel.js');
  const fitJs = read('web/js/reader-fit.js');
  const mainJs = read('web/js/main.js');

  assert.match(panelJs, /light-dismiss #panel on outside click[\s\S]*this\.closePanel\(\)/, 'ui-panel.js must dismiss open panel on outside click');
  assert.match(panelJs, /#recent-books[\s\S]*data-recent-path/, 'ui-panel.js openIndex must include Recent external files section');
  assert.match(panelJs, /if\s*\(this\.app\.reader\.nearSpot\s*\|\|\s*this\.app\.reader\.zoomed\)\s*return;/, 'ui-panel.js onOpened must suppress #zone-hint when opening zoomed');
  assert.match(fitJs, /this\.spreadPages\(this\.sTarget \?\? this\.s\)/, 'reader-fit.js openBookScreenBounds must project target spread');
  assert.match(mainJs, /Prune shelves that just became completely empty/, 'main.js putAside must prune shelves emptied by book deletion');
});

test('Recent CSS, bookcase exit before openExternal, and Dictionaries/Catalogue UI button removals', () => {
  const indexHtml = read('web/index.html');
  const appCss = read('web/css/app.css');
  const mainJs = read('web/js/main.js');

  assert.doesNotMatch(indexHtml, /id="dict-btn"/, 'web/index.html must not contain #dict-btn');
  assert.doesNotMatch(indexHtml, /id="add-catalogue"/, 'web/index.html must not contain #add-catalogue');
  assert.doesNotMatch(indexHtml, /id="empty-catalogue"/, 'web/index.html must not contain #empty-catalogue');

  assert.match(appCss, /\.recent-item\s*\{[\s\S]*?display:\s*flex;/, 'web/css/app.css must style .recent-item as flex row');
  assert.match(appCss, /\.recent-item\s*>\s*\.recent-open\s*\{[\s\S]*?flex:\s*1;[\s\S]*?min-width:\s*0;/, 'web/css/app.css must constrain .recent-open flex truncation');
  assert.match(appCss, /\.recent-open\s+\.w\s*>\s*\*\s*\{[\s\S]*?text-overflow:\s*ellipsis;/, 'web/css/app.css must truncate long recent filenames with ellipsis');
  assert.match(appCss, /\.rows\s+\.recent-rm\s*\{[\s\S]*?position:\s*absolute;/, 'web/css/app.css must position .recent-rm on the right of the single row');

  assert.match(mainJs, /if\s*\(this\.bookcase\s*&&\s*this\.bookcase\.on\)\s*this\.bookcase\.drop1\(\);[\s\S]*?this\.reader\.openExternal\(/, 'web/js/main.js must exit bookcase before openExternal');
});

test('Folio 1.1.0 bookcase drag-drop, undo doings, pre-turn wings, and GPU context-lost guards exist', () => {
  const expected110 = [
    'js/carry.js',
    'js/casemove.js',
    'js/clock.js',
    'js/doings.js',
    'js/facts.js',
    'js/manners.js',
    'js/naming.js',
    'js/parcels.js',
    'js/placing.js',
    'js/putaway.js',
    'js/sorting.js',
    'js/still.js',
    'js/find/folders.js',
  ];
  for (const rel of expected110) {
    const full = path.join(webDir, rel);
    assert.equal(fs.existsSync(full), true, `Expected Folio 1.1.0 file web/${rel}`);
  }
  assert.match(read('web/js/still.js'), /isContextLost/, 'still.js must guard against lost WebGL context (0b117f9)');
  assert.match(read('web/js/main.js'), /webglcontextlost/, 'main.js must guard against lost WebGL context');
  assert.match(read('web/js/main.js'), /repaint\(\)\s*\{[\s\S]*this\.haze\.drop\(\)/, 'main.js repaint() must drop haze GPU cache after context restore');
  assert.match(read('web/js/turning.js'), /readyWings/, 'turning.js must pre-dress adjacent leaves for instant page turning');
});
