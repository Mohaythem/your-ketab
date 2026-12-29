// The old name is nowhere but where it is dealt with — and what was set right along with it (the fonts and their
// licences, the page size in pdf-lib, the first import, the service worker's cache) is as it should be.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const web = path.join(root, 'web');
const read = (p) => fs.readFileSync(path.join(root, p));
const text = (p) => read(p).toString();

const OLD = ['sparrr', 'Sparrr', 'SPARRR', 'SPARRRA'];
// where the old name is dealt with, and nowhere else
const DEALT = new Set([
  'web/js/legacy.js',
  'web/index.html', // (reads legacy theme key synchronously before first paint, ahead of legacy.js)
  'scripts/regress.mjs', // (it makes what the old version left, to see it carried over)
  'tests/boot-safety.test.mjs',
  'tests/legacy-settings.test.mjs',
  'tests/legacy-library.test.mjs',
  'tests/legacy-caches.test.mjs',
  'tests/legacy-references.test.mjs',
]);
const SKIP = new Set(['vendor', 'node_modules', 'dist']);

function* files(dir) {
  for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) {
      if (!SKIP.has(e.name)) yield* files(p);
    } else yield p;
  }
}

test('the old name is nowhere but where it is dealt with', () => {
  const found = [];
  for (const f of [...files('web'), ...files('scripts'), ...files('tests'), 'DESIGN.md']) {
    if (DEALT.has(f)) continue;
    const buf = read(f);
    for (const o of OLD) if (buf.includes(Buffer.from(o))) found.push(`${f}: ${o}`);
  }
  assert.deepEqual(found, []);
});

test('pdf-lib is as it comes: the Folio page size is where it always was', () => {
  const lib = read('web/vendor/pdf-lib/pdf-lib.esm.min.js');
  assert.ok(lib.includes(Buffer.from('Folio:[612,936]')));
  for (const o of OLD) assert.equal(lib.includes(Buffer.from(o)), false, o);
});

test('the fonts, and their licences, are the ones they always were', () => {
  const fonts = fs.readdirSync(path.join(web, 'fonts')).sort();
  assert.deepEqual(
    fonts,
    ['LICENSE-FolioDisplay.txt', 'LICENSE-FolioSerif.txt', 'folio-caps.woff2', 'folio-display-italic.woff2', 'folio-display.woff2', 'folio-serif-italic.woff2', 'folio-serif.woff2', 'ibm-plex-sans-arabic.woff2'],
  );
  const css = text('web/css/app.css');
  for (const [, f] of css.matchAll(/url\('\.\.\/fonts\/([^']+)'\)/g)) assert.ok(fonts.includes(f), f);
  for (const family of ['Folio Serif', 'Folio Display', 'Folio Caps']) assert.match(css, new RegExp(`font-family: '${family}'`));
  assert.match(text('web/index.html'), /href="fonts\/folio-serif\.woff2"/);
  assert.match(text('web/js/titles.js'), /"Folio Display"/);
  assert.match(text('web/js/textures.js'), /"Folio Caps"/);
  assert.match(text('web/js/main.js'), /document\.fonts\.load\('400 40px "Folio Serif"'\)/);
  assert.match(text('DESIGN.md'), /`folio-serif\.woff2`/);
});

test('legacy.js is what main.js takes first, before any module that reads a setting as it loads', () => {
  const first = text('web/js/main.js').match(/^import .*$/m);
  assert.match(first[0], /'\.\/legacy\.js'/);
  // (ink.js still reads its setting as it loads: the reason it has to be first)
  assert.match(text('web/js/ink.js'), /export const inkSettings = new InkSettings\(\)/);
});

test('the service worker keeps one cache: its own, made of the files there are', () => {
  const sw = text('web/sw.js');
  const list = JSON.parse(sw.match(/const FILES = (\[.*?\]);/)[1]);
  const version = sw.match(/const VERSION = '([0-9a-f]+)';/)[1];
  assert.equal(version, crypto.createHash('sha256').update(list.join('\n')).digest('hex').slice(0, 12), 'VERSION is the mark of the files it caches');
  assert.match(sw, /const CACHE = 'folio-' \+ VERSION/);
  assert.ok(list.includes('js/legacy.js'));
  assert.ok(list.includes('fonts/folio-serif.woff2'));
  assert.deepEqual(
    list.filter((f) => /^js\/[a-z0-9-]+\.js$/.test(f)).sort(),
    fs.readdirSync(path.join(web, 'js')).filter((f) => f.endsWith('.js')).map((f) => `js/${f}`).sort(),
    'every module is kept, for offline',
  );
  assert.match(sw, /keys\.filter\(\(k\) => k !== CACHE\)/, 'every cache but the current one goes, whatever it was called');
});

test('the library, its pages, its texts and a backup are kept under the names used now', () => {
  assert.match(text('web/js/store.js'), /const DB_NAME = 'folio-library'/);
  assert.match(text('web/js/pagestore.js'), /const NAME = 'folio-pages'/);
  assert.match(text('web/js/textstore.js'), /const NAME = 'folio-text'/);
  assert.match(text('web/js/main.js'), /localStorage\.getItem\('folio\.' \+ key\)/);
  assert.match(text('web/js/recent.js'), /RECENT_KEY = 'folio\.recentFiles'/);
  assert.match(text('web/js/backup.js'), /`Your Ketab \$\{day\}\.zip`/);
});
