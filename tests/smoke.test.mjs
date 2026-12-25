import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const webDir = path.join(rootDir, 'web');
const distDir = path.join(rootDir, 'dist');

function walkFiles(dir, base = dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, base, out);
    else if (entry.isFile()) out.push(path.relative(base, full).replace(/\\/g, '/'));
  }
  return out;
}

test('all critical web/ files, assets, fonts, and vendor bundles exist', () => {
  const required = [
    'index.html',
    'manifest.webmanifest',
    'sw.js',
    'css/app.css',
    'js/main.js',
    'js/shelf.js',
    'js/reader.js',
    'js/library.js',
    'js/bookmats.js',
    'js/stamping.js',
    'js/papermaps.js',
    'js/type/pdf.js',
    'js/type/worker.js',
    'vendor/three/three.module.min.js',
    'vendor/pdf-lib/pdf-lib.esm.min.js',
    'vendor/pdfjs/pdf.min.mjs',
    'vendor/pdfjs/pdf.worker.min.mjs',
    'fonts/sparrr-serif.woff2',
    'fonts/sparrr-serif-italic.woff2',
    'fonts/sparrr-display.woff2',
    'fonts/sparrr-display-italic.woff2',
    'fonts/sparrr-caps.woff2',
    'icons/icon-180.png',
    'icons/icon-192.png',
    'icons/icon-512.png',
    'assets/oak.webp',
    'assets/paper/wove.webp',
    'assets/type/garamond-r.bin',
    'assets/type/arabic-r.bin',
    'assets/book/edges.webp',
    'assets/bindings/cloth.webp',
    'assets/bindings/leather.webp',
    'assets/light/candle-front.webp',
    'assets/light/candle-table.webp',
    'assets/light/desk-front.webp',
    'assets/light/oil-front.webp',
    'assets/light/oil-table.webp',
    'assets/light/rain.webp',
    'assets/light/sun.webp',
    'assets/ui/bindings.webp',
    'assets/ui/boards.webp',
    'assets/ui/faces.webp',
    'assets/ui/lights.webp',
    'assets/ui/papers.webp',
    'assets/ui/skins.webp',
    'assets/ui/tray.webp',
  ];

  for (const rel of required) {
    assert.equal(fs.existsSync(path.join(webDir, rel)), true, `Missing required file: web/${rel}`);
  }

  assert.ok(fs.readdirSync(path.join(webDir, 'assets/paper')).length > 0, 'assets/paper should be populated');
  assert.ok(fs.readdirSync(path.join(webDir, 'assets/type')).length > 0, 'assets/type should be populated');
  assert.ok(fs.readdirSync(path.join(webDir, 'vendor/pdfjs/cmaps')).length > 0, 'pdfjs cmaps should be populated');
  assert.ok(fs.readdirSync(path.join(webDir, 'vendor/pdfjs/standard_fonts')).length > 0, 'pdfjs standard_fonts should be populated');

  // Verify papermaps.js loads real paper relief & skins (no temporary guard).
  const papermapsJs = fs.readFileSync(path.join(webDir, 'js/papermaps.js'), 'utf8');
  assert.doesNotMatch(papermapsJs, /HAS_PAPER_MAPS/, 'web/js/papermaps.js should not have HAS_PAPER_MAPS guard');
  assert.match(papermapsJs, /assets\/paper\/\$\{name\}\.webp/);

  // Verify sw.js precache manifest only lists files that exist in web/.
  const swText = fs.readFileSync(path.join(webDir, 'sw.js'), 'utf8');
  const match = swText.match(/const FILES = (\[.*?\]);/s);
  assert.ok(match, 'web/sw.js must define FILES array');
  const swFiles = JSON.parse(match[1]);
  assert.ok(swFiles.length > 100, 'web/sw.js FILES should include app assets');
  for (const entry of swFiles) {
    if (entry === './') continue;
    assert.equal(fs.existsSync(path.join(webDir, entry)), true, `web/sw.js references missing file: ${entry}`);
  }
});

test('every .js and .mjs file under web/js/ passes node --check syntax validation', async () => {
  const jsFiles = walkFiles(path.join(webDir, 'js')).filter((rel) => /\.(?:js|mjs)$/i.test(rel));
  assert.ok(jsFiles.length >= 80, `Expected at least 80 JS modules in web/js/, found ${jsFiles.length}`);

  const failures = [];
  const concurrency = 8;
  for (let i = 0; i < jsFiles.length; i += concurrency) {
    const batch = jsFiles.slice(i, i + concurrency);
    await Promise.all(
      batch.map(async (rel) => {
        try {
          await execFileAsync(process.execPath, ['--check', path.join(webDir, 'js', rel)]);
        } catch (err) {
          failures.push(`${rel}: ${(err.stderr || err.message || String(err)).trim()}`);
        }
      }),
    );
  }
  assert.deepEqual(failures, [], `Syntax errors found:\n${failures.join('\n')}`);
});

test('web/index.html, manifest.webmanifest, and pdf.js have Your Ketab branding and importmap', () => {
  const html = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');
  assert.match(html, /<title>Your Ketab<\/title>/);
  assert.match(html, /<meta name="apple-mobile-web-app-title" content="Your Ketab">/);
  assert.match(html, /<script type="importmap">[\s\S]*"three"\s*:\s*"\.\/vendor\/three\/three\.module\.min\.js"[\s\S]*<\/script>/);

  const manifest = JSON.parse(fs.readFileSync(path.join(webDir, 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.name, 'Your Ketab');
  assert.equal(manifest.short_name, 'Your Ketab');

  const pdfWriter = fs.readFileSync(path.join(webDir, 'js/type/pdf.js'), 'utf8');
  assert.match(pdfWriter, /\/Producer \(Your Ketab\)/);
});

test('the 4 surgical Tauri v2 desktop hooks exist in web/js/main.js', () => {
  const mainJs = fs.readFileSync(path.join(webDir, 'js/main.js'), 'utf8');

  // 1) Service worker guard outside Tauri
  assert.match(mainJs, /!window\.__TAURI__\s*&&\s*!window\.__TAURI_INTERNALS__\s*&&\s*'serviceWorker' in navigator/);

  // 2) Native Tauri Save in giveFile()
  assert.match(mainJs, /window\.__TAURI__\?\.dialog\?\.save\s*&&\s*window\.__TAURI__\?\.core\?\.invoke/);
  assert.match(mainJs, /invoke\('write_file_bytes'/);

  // 3) Native Tauri Folder Picker in pickFolder()
  assert.match(mainJs, /window\.__TAURI__\?\.dialog\?\.open\s*&&\s*window\.__TAURI__\?\.core\?\.invoke/);
  assert.match(mainJs, /invoke\('scan_book_folder'/);
  assert.match(mainJs, /invoke\('read_file_bytes'/);
  assert.match(mainJs, /this\.addFolder\(files,\s*\(f\)\s*=>\s*pathMap\.get\(f\)\)/);

  // 4) Your Ketab backup branding while preserving font names & localStorage keys
  assert.match(mainJs, /giveFile\(file,\s*'Your Ketab'\)/);
  assert.match(mainJs, /That is not a Your Ketab backup/);
  assert.match(mainJs, /"Sparrr Serif"/);
  assert.match(mainJs, /'sparrr\.'/);
});

test('v0.2.2 contract: DESIGN.md, Arabic-keyboard shortcuts, open-book RTL toggle, and Tauri GPU args', () => {
  const designPath = path.join(rootDir, 'DESIGN.md');
  assert.equal(fs.existsSync(designPath), true, 'DESIGN.md must exist');
  assert.ok(fs.readFileSync(designPath, 'utf8').length > 1000, 'DESIGN.md must be populated');

  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  assert.equal(pkg.version, '0.2.2', 'package.json version should be 0.2.2');

  const tauriConf = JSON.parse(fs.readFileSync(path.join(rootDir, 'src-tauri/tauri.conf.json'), 'utf8'));
  assert.equal(tauriConf.version, '0.2.2', 'src-tauri/tauri.conf.json version should be 0.2.2');
  const win = tauriConf.app?.windows?.[0];
  assert.ok(win && typeof win.additionalBrowserArgs === 'string' && win.additionalBrowserArgs.length > 0, 'tauri.conf.json window must define additionalBrowserArgs');

  const readerJs = fs.readFileSync(path.join(webDir, 'js/reader.js'), 'utf8');
  assert.match(readerJs, /e\.code === 'KeyZ'/, 'web/js/reader.js must check e.code === \'KeyZ\' for Arabic-keyboard Ctrl+Z');
  assert.match(readerJs, /e\.code === 'KeyY'/, 'web/js/reader.js must check e.code === \'KeyY\' for Arabic-keyboard Ctrl+Y');
  assert.match(readerJs, /e\.code === 'KeyG'/, 'web/js/reader.js must check e.code === \'KeyG\' for Arabic-keyboard Ctrl+G');
  assert.match(readerJs, /e\.code === 'KeyC'/, 'web/js/reader.js must check e.code === \'KeyC\' for Arabic-keyboard Ctrl+C');

  const uiPanelJs = fs.readFileSync(path.join(webDir, 'js/ui-panel.js'), 'utf8');
  assert.match(uiPanelJs, /!meta\.text\s*&&\s*meta\.pages\s*>\s*1\s*\?.*Read right to left/, 'web/js/ui-panel.js must expose Read right to left without !reading block');
  assert.doesNotMatch(uiPanelJs, /!meta\.text\s*&&\s*meta\.pages\s*>\s*1\s*&&\s*!reading/, 'web/js/ui-panel.js must not gate Read right to left on !reading');

  const libraryJs = fs.readFileSync(path.join(webDir, 'js/library.js'), 'utf8');
  assert.match(libraryJs, /readsRightToLeft\(doc,\s*\[[^\]]*file\.name/, 'web/js/library.js must pass file.name to readsRightToLeft');

  const pdfdocJs = fs.readFileSync(path.join(webDir, 'js/pdfdoc.js'), 'utf8');
  assert.match(pdfdocJs, /r >= 3 && r >= l \* 0\.4/, 'web/js/pdfdoc.js must use smarter scanned-PDF RTL fallback ratio');
});

test('typesetter auto-detects Arabic RTL books in physical RTL order and keeps English books LTR', async () => {
  const { readTxt } = await import('../web/js/type/txt.js');
  const { lookFor } = await import('../web/js/type/styles.js');
  const { prepare } = await import('../web/js/type/load.js');
  const { Book } = await import('../web/js/type/compose.js');

  const bin = async (n) => new Uint8Array(fs.readFileSync(path.join(webDir, `assets/type/${n}.bin`)));
  const text = async (n) => fs.readFileSync(path.join(webDir, `assets/type/${n}.txt`), 'utf8');

  const arabicMd = `# مقدمة في تاريخ الكتاب

## الفصل الأول: نشأة الكتابة

هذا كتاب تجريبي باللغة العربية يختبر الطباعة العربية والتصفح من اليمين إلى اليسار بشكل طبيعي ومتكامل في جميع الصفحات.

## الفصل الثاني: فنون التجليد

ازدهرت صناعة الورق والتجليد في المكتبات الكبرى وحفظت التراث الإنساني عبر العصور.
`;
  const arStory = readTxt(arabicMd, 'arabic-sample.md');
  const arLook = lookFor({}, arStory);
  const arPrep = await prepare(arLook, arStory, { bin, text });
  const arMade = new Book(arStory, arLook, arPrep.type, arPrep.hyphens).make();
  const arBytes = await arMade.pdf.save();

  assert.equal(arMade.rtl, true, 'Predominantly Arabic book should typeset with rtl: true');
  assert.equal(arMade.pages % 2, 0, 'Full RTL typeset book should have an even number of pages');
  assert.equal(arMade.places.length, arMade.pages);
  assert.equal(arMade.spots.length, arMade.pages);
  assert.ok(arMade.pdf.outline.length >= 2, 'Arabic book outline should contain both chapters');
  assert.ok(arMade.pdf.outline[0].page > arMade.pdf.outline[1].page, 'RTL outline targets should descend in physical PDF order');
  assert.equal(arMade.pdf.labels.length, arMade.pages, 'RTL book should emit per-page descending labels');
  assert.equal(new TextDecoder().decode(arBytes.slice(0, 8)), '%PDF-1.7');

  const englishMd = `# History of Books

## Chapter One

This is an English test book with a brief Arabic word مرحبا that must remain left-to-right because Latin text dominates.

## Chapter Two

Libraries preserved manuscripts and printed volumes across generations.
`;
  const enStory = readTxt(englishMd, 'english-sample.md');
  const enLook = lookFor({}, enStory);
  const enPrep = await prepare(enLook, enStory, { bin, text });
  const enMade = new Book(enStory, enLook, enPrep.type, enPrep.hyphens).make();

  assert.equal(enMade.rtl, false, 'Predominantly English book should stay LTR (rtl: false)');
  assert.ok(enMade.pdf.outline[0].page < enMade.pdf.outline[1].page, 'LTR outline targets should ascend');
});

test('scripts/build.mjs produces a clean dist/ mirroring web/', () => {
  execFileSync(process.execPath, [path.join(rootDir, 'scripts/build.mjs')], {
    cwd: rootDir,
    stdio: 'pipe',
  });

  const webFiles = walkFiles(webDir).sort();
  const distFiles = walkFiles(distDir).sort();
  assert.deepEqual(distFiles, webFiles, 'dist/ file list should mirror web/ 1:1');

  const webIndex = fs.readFileSync(path.join(webDir, 'index.html'));
  const distIndex = fs.readFileSync(path.join(distDir, 'index.html'));
  assert.equal(Buffer.compare(webIndex, distIndex), 0, 'dist/index.html should match web/index.html byte-for-byte');
});

test('scripts/dev.mjs serves web/ with accurate MIME types and Cache-Control: no-store', async () => {
  const child = spawn(process.execPath, [path.join(rootDir, 'scripts/dev.mjs'), '--port', '0'], {
    cwd: rootDir,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    const port = await new Promise((resolve, reject) => {
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => reject(new Error(`dev.mjs startup timed out. stderr: ${stderr}`)), 5000);
      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString();
        const m = stdout.match(/http:\/\/localhost:(\d+)/);
        if (m) {
          clearTimeout(timer);
          resolve(Number(m[1]));
        }
      });
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
      });
      child.on('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`dev.mjs exited early (${code}): ${stderr}`));
      });
    });

    const checks = [
      ['/', 'text/html'],
      ['/css/app.css', 'text/css'],
      ['/js/main.js', 'javascript'],
      ['/vendor/pdfjs/pdf.min.mjs', 'javascript'],
      ['/manifest.webmanifest', 'application/manifest+json'],
      ['/assets/oak.webp', 'image/webp'],
      ['/assets/paper/wove.webp', 'image/webp'],
      ['/assets/type/garamond-r.bin', 'application/octet-stream'],
      ['/assets/type/hyph-en.txt', 'text/plain; charset=utf-8'],
      ['/fonts/sparrr-serif.woff2', 'font/woff2'],
      ['/icons/icon-192.png', 'image/png'],
    ];

    for (const [reqPath, expectedMime] of checks) {
      const res = await fetch(`http://localhost:${port}${reqPath}`);
      assert.equal(res.status, 200, `Expected 200 for ${reqPath}, got ${res.status}`);
      assert.ok(
        (res.headers.get('content-type') || '').includes(expectedMime),
        `Expected content-type for ${reqPath} to include ${expectedMime}, got ${res.headers.get('content-type')}`,
      );
      assert.equal(res.headers.get('cache-control'), 'no-store', `Expected Cache-Control: no-store for ${reqPath}`);
      await res.arrayBuffer();
    }

    const missingRes = await fetch(`http://localhost:${port}/does-not-exist.xyz`);
    assert.equal(missingRes.status, 404);
  } finally {
    child.kill('SIGTERM');
    await new Promise((resolve) => child.once('exit', resolve));
  }
});
