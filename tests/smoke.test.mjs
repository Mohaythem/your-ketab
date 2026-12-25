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
