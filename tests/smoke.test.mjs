import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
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
    'js/legacy.js',
    'js/renderqueue.js',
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
    'fonts/folio-serif.woff2',
    'fonts/folio-serif-italic.woff2',
    'fonts/folio-display.woff2',
    'fonts/folio-display-italic.woff2',
    'fonts/folio-caps.woff2',
    'fonts/ibm-plex-sans-arabic.woff2',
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
    'assets/ui/tables.webp',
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

test('web/index.html, manifest.webmanifest, and pdf.js have Raff branding and importmap', () => {
  const html = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');
  assert.match(html, /<title>Raff<\/title>/);
  assert.match(html, /<meta name="apple-mobile-web-app-title" content="Raff">/);
  assert.match(html, /<script type="importmap">[\s\S]*"three"\s*:\s*"\.\/vendor\/three\/three\.module\.min\.js"[\s\S]*<\/script>/);

  const manifest = JSON.parse(fs.readFileSync(path.join(webDir, 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.name, 'Raff');
  assert.equal(manifest.short_name, 'Raff');

  const pdfWriter = fs.readFileSync(path.join(webDir, 'js/type/pdf.js'), 'utf8');
  assert.match(pdfWriter, /\/Producer \(Raff\)/);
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
  assert.match(mainJs, /this\.addFolder\(files,\s*\(f\)\s*=>\s*pathMap\.get\(f\)(?:,\s*\{[^}]*\})?\)/);

  // 4) Raff backup branding while preserving font names & localStorage keys
  assert.match(mainJs, /giveFile\(file,\s*'Raff'\)/);
  assert.match(mainJs, /That is not a Raff backup/);
  assert.match(mainJs, /"Folio Serif"/);
  assert.match(mainJs, /'folio\.'/);
});

test('v0.2.9 contract: version sync, DESIGN.md, WebView2 pinch disable, smooth touchpad pinch/pan, every-open 3s #zone-hint, smart zoomed arrows, IBM Plex Sans Arabic, deferred zoom sharpen, and Settings updater UI', () => {
  const designPath = path.join(rootDir, 'DESIGN.md');
  assert.equal(fs.existsSync(designPath), true, 'DESIGN.md must exist');
  assert.ok(fs.readFileSync(designPath, 'utf8').length > 1000, 'DESIGN.md must be populated');

  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  assert.equal(pkg.name, 'raff', 'package.json name should be raff');
  assert.equal(pkg.version, '0.5.0', 'package.json version should be 0.5.0');

  const tauriConf = JSON.parse(fs.readFileSync(path.join(rootDir, 'src-tauri/tauri.conf.json'), 'utf8'));
  assert.equal(tauriConf.productName, 'Raff', 'src-tauri/tauri.conf.json productName should be Raff');
  assert.equal(tauriConf.version, '0.5.0', 'src-tauri/tauri.conf.json version should be 0.5.0');
  assert.equal(
    tauriConf.identifier,
    'com.yourketab.app',
    'src-tauri/tauri.conf.json must preserve identifier com.yourketab.app to keep existing users WebView2 IndexedDB libraries',
  );
  const win = tauriConf.app?.windows?.[0];
  assert.equal(win?.title, 'Raff', 'tauri.conf.json window title should be Raff');
  assert.ok(win && typeof win.additionalBrowserArgs === 'string' && win.additionalBrowserArgs.length > 0, 'tauri.conf.json window must define additionalBrowserArgs');
  assert.equal(win.zoomHotkeysEnabled, false, 'tauri.conf.json window must disable zoomHotkeysEnabled for touchpad pinch');

  const cargoToml = fs.readFileSync(path.join(rootDir, 'src-tauri/Cargo.toml'), 'utf8');
  assert.match(cargoToml, /^name\s*=\s*"raff"/m, 'src-tauri/Cargo.toml package name should be raff');
  assert.match(cargoToml, /^version\s*=\s*"0\.5\.0"/m, 'src-tauri/Cargo.toml version should be 0.5.0');
  assert.match(cargoToml, /\[target\.'cfg\(windows\)'\.dependencies\]/, 'src-tauri/Cargo.toml must declare Windows-only dependencies for WebView2 pinch control');
  assert.match(cargoToml, /webview2-com\s*=\s*"0\.39"/, 'src-tauri/Cargo.toml must depend on webview2-com 0.39 on Windows');

  const libRs = fs.readFileSync(path.join(rootDir, 'src-tauri/src/lib.rs'), 'utf8');
  assert.match(libRs, /#\[cfg\(target_os\s*=\s*"windows"\)\][\s\S]*SetIsPinchZoomEnabled\(false\)/, 'src-tauri/src/lib.rs must disable native WebView2 pinch zoom on Windows');

  const fontBuf = fs.readFileSync(path.join(webDir, 'fonts/ibm-plex-sans-arabic.woff2'));
  assert.equal(fontBuf.subarray(0, 4).toString('ascii'), 'wOF2', 'ibm-plex-sans-arabic.woff2 must be a valid wOF2 font');

  const appCss = fs.readFileSync(path.join(webDir, 'css/app.css'), 'utf8');
  assert.match(appCss, /font-family:\s*'IBM Plex Sans Arabic'/, 'web/css/app.css must declare @font-face for IBM Plex Sans Arabic');
  assert.match(appCss, /#zone-hint/, 'web/css/app.css must style #zone-hint');
  assert.doesNotMatch(appCss, /#zone-hint[\s\S]*?backdrop-filter/, 'web/css/app.css must not use backdrop-filter on #zone-hint');
  assert.doesNotMatch(appCss, /#zone-hint\s*\{[^}]*inset:\s*0/, 'web/css/app.css must not span #zone-hint full-screen with inset: 0');

  const readerFitJs = fs.readFileSync(path.join(webDir, 'js/reader-fit.js'), 'utf8');
  assert.match(readerFitJs, /openBookScreenBounds\(\)/, 'web/js/reader-fit.js must project 3D open book page bounds');

  const indexHtml = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');
  assert.match(indexHtml, /id="zone-hint"/, 'web/index.html must include #zone-hint overlay');

  const gesturesJs = fs.readFileSync(path.join(webDir, 'js/gestures.js'), 'utf8');
  assert.match(gesturesJs, /zoomZone\(/, 'web/js/gestures.js must dispatch top/bottom third taps to zoomZone()');
  assert.match(gesturesJs, /NOTCH \* Math\.tanh\(\(d \* 0\.01\) \/ NOTCH\)/, 'web/js/gestures.js must keep smooth bounded Ctrl+wheel zoom');

  const readerViewJs = fs.readFileSync(path.join(webDir, 'js/reader-view.js'), 'utf8');
  assert.match(readerViewJs, /zoomArrow\(dir\)/, 'web/js/reader-view.js must implement zoomArrow(dir)');
  assert.match(readerViewJs, /zoomZone\(side,\s*top\)/, 'web/js/reader-view.js must implement zoomZone(side, top)');

  const mainJs = fs.readFileSync(path.join(webDir, 'js/main.js'), 'utf8');
  assert.match(mainJs, /onResize\(\)\s*\{[\s\S]*?requestAnimationFrame/, 'web/js/main.js must coalesce resize events via onResize() + requestAnimationFrame');
  assert.match(mainJs, /window\.addEventListener\('resize',\s*\(\)\s*=>\s*this\.onResize\(\)\)/, 'web/js/main.js must bind window resize to onResize()');
  assert.match(mainJs, /_resizeSettleT\s*=\s*setTimeout/, 'web/js/main.js must debounce heavy resize settlement');
  assert.match(mainJs, /this\._resizing\s*\|\|/, 'web/js/main.js must keep stage rushing during interactive resize');
  assert.match(mainJs, /\{\s*passive:\s*false,\s*capture:\s*true\s*\}/, 'web/js/main.js must intercept pinch wheel events in capture phase on window');

  const readerJs = fs.readFileSync(path.join(webDir, 'js/reader.js'), 'utf8');
  assert.match(readerJs, /e\.code === 'KeyZ'/, 'web/js/reader.js must check e.code === \'KeyZ\' for Arabic-keyboard Ctrl+Z');
  assert.match(readerJs, /e\.code === 'KeyY'/, 'web/js/reader.js must check e.code === \'KeyY\' for Arabic-keyboard Ctrl+Y');
  assert.match(readerJs, /e\.code === 'KeyG'/, 'web/js/reader.js must check e.code === \'KeyG\' for Arabic-keyboard Ctrl+G');
  assert.match(readerJs, /e\.code === 'KeyC'/, 'web/js/reader.js must check e.code === \'KeyC\' for Arabic-keyboard Ctrl+C');
  assert.match(readerJs, /resize\(interactive\s*=\s*false\)/, 'web/js/reader.js resize() must support interactive debounced mode');
  assert.match(readerJs, /settleResize\(\)/, 'web/js/reader.js must expose settleResize() for debounced PDF texture re-rasterization');
  assert.match(readerJs, /scheduleZoomSharpen\(/, 'web/js/reader.js must defer post-zoom PDF sharpen via scheduleZoomSharpen()');
  assert.match(readerJs, /saveSpread\(\{\s*closing:\s*true\s*\}\)/, 'web/js/reader.js close() must pass closing: true to saveSpread() to reset finished books to Page 1');

  const uiJs = fs.readFileSync(path.join(webDir, 'js/ui.js'), 'utf8');
  assert.match(uiJs, /sliderToPage/, 'web/js/ui.js must map #goto-range slider values to logical RTL pages');
  assert.match(uiJs, /pageToSlider/, 'web/js/ui.js must map logical RTL pages back to #goto-range slider values');

  const uiPanelJs = fs.readFileSync(path.join(webDir, 'js/ui-panel.js'), 'utf8');
  assert.match(uiPanelJs, /!meta\.text\s*&&\s*meta\.pages\s*>\s*1\s*\?.*Read right to left/, 'web/js/ui-panel.js must expose Read right to left without !reading block');
  assert.doesNotMatch(uiPanelJs, /!meta\.text\s*&&\s*meta\.pages\s*>\s*1\s*&&\s*!reading/, 'web/js/ui-panel.js must not gate Read right to left on !reading');

  // Clean single-row Settings Updater UI inside Storage & Backup section, no Home Screen hint under any name
  assert.match(uiPanelJs, /APP_VERSION\s*=\s*'0\.5\.0'/, 'web/js/ui-panel.js APP_VERSION should be 0.5.0');
  assert.doesNotMatch(uiPanelJs, /_zoneHintShown/, 'web/js/ui-panel.js must show #zone-hint on every book open (no once-per-session gate)');
  assert.match(uiPanelJs, /setTimeout\(\(\)\s*=>\s*this\.dismissZoneHint\(false\),\s*3000\)/, 'web/js/ui-panel.js must keep #zone-hint visible for 3000ms');
  assert.match(uiPanelJs, /addEventListener\('pointerdown',\s*this\._zhDismiss,\s*\{\s*once:\s*true,\s*capture:\s*true\s*\}\)/, 'web/js/ui-panel.js must dismiss #zone-hint on first pointerdown');
  assert.match(uiPanelJs, /addEventListener\('keydown',\s*this\._zhDismiss,\s*\{\s*once:\s*true,\s*capture:\s*true\s*\}\)/, 'web/js/ui-panel.js must dismiss #zone-hint on first keydown');
  assert.match(uiPanelJs, /Storage[\s\S]*Backup[\s\S]*<div id="st-updates"/, 'web/js/ui-panel.js must place #st-updates inside the Storage & Backup section');
  assert.doesNotMatch(uiPanelJs, /<section id="st-updates">/, 'web/js/ui-panel.js must not render #st-updates as a separate orphaned section');
  assert.doesNotMatch(uiPanelJs, /Add (Folio|Your Ketab|Raff) to the Home Screen/, 'web/js/ui-panel.js must not contain a Home Screen install hint, under any name');
  assert.match(uiPanelJs, /class="ib"\s+id="up-check"[^>]*>\$\{ICON\.reset\}/, 'web/js/ui-panel.js should render sleek .ib icon Check button');
  assert.match(uiPanelJs, /id="up-install"\s+hidden/, 'web/js/ui-panel.js should keep Update button hidden until update is available');
  assert.doesNotMatch(uiPanelJs, /id="up-avail"/, 'web/js/ui-panel.js must not render a second stacked update row');
  assert.match(uiPanelJs, /checkBtn\.hidden\s*=\s*true/, 'web/js/ui-panel.js must hide #up-check when showing #up-install');
  assert.match(uiPanelJs, /class="meter"\s+id="up-meter"/, 'web/js/ui-panel.js should reuse .meter progress bar');
  assert.match(uiPanelJs, /invoke\('check_for_update'\)/, 'web/js/ui-panel.js must invoke check_for_update');
  assert.match(uiPanelJs, /invoke\('install_update'\)/, 'web/js/ui-panel.js must invoke install_update');
  assert.match(uiPanelJs, /window\.__TAURI__\?\.event\?\.listen/, 'web/js/ui-panel.js must safely guard Tauri event listener');
  assert.match(uiPanelJs, /listen\('update-progress'/, 'web/js/ui-panel.js must listen for update-progress events');
  assert.doesNotMatch(uiPanelJs, /auth_required|set_updater_settings|GitHub token/, 'public repo Settings Updater UI must stay zero-config without token inputs');

  const libraryJs = fs.readFileSync(path.join(webDir, 'js/library.js'), 'utf8');
  assert.match(libraryJs, /readsRightToLeft\(doc,\s*\[[^\]]*file\.name/, 'web/js/library.js must pass file.name to readsRightToLeft');

  const pdfdocJs = fs.readFileSync(path.join(webDir, 'js/pdfdoc.js'), 'utf8');
  assert.match(pdfdocJs, /r >= 3 && r >= l \* 0\.4/, 'web/js/pdfdoc.js must use smarter scanned-PDF RTL fallback ratio');

  const workflowYml = fs.readFileSync(path.join(rootDir, '.github/workflows/build.yml'), 'utf8');
  assert.match(workflowYml, /raff-windows-x86_64\.exe/, 'build.yml must stage raw Windows executable');
  assert.match(workflowYml, /raff-linux-x86_64/, 'build.yml must stage raw Linux executable');
  assert.match(workflowYml, /your-ketab-windows-x86_64\.exe/, 'build.yml must fall back to your-ketab-windows-x86_64.exe for v0.4.x deltas');
  assert.match(workflowYml, /your-ketab-linux-x86_64/, 'build.yml must fall back to your-ketab-linux-x86_64 for v0.4.x deltas');
  assert.match(workflowYml, /zstd\b.*--long=31\s+--patch-from=/, 'build.yml must generate zstd --long=31 --patch-from binary deltas');
  assert.match(workflowYml, /node scripts\/make-manifest\.mjs/, 'build.yml must generate latest.json via scripts/make-manifest.mjs');
});

test('RTL logical page numbering maps physical 144..1 to logical 1..144 and jumps accurately', async () => {
  const { Numbers } = await import('../web/js/text.js');

  const rtlMeta = { pages: 144, rtl: true };
  const rtlNums = new Numbers(rtlMeta);
  assert.equal(rtlNums.name(144), '1', 'RTL first physical page (144) must display as "1"');
  assert.equal(rtlNums.name(143), '2', 'RTL second physical page (143) must display as "2"');
  assert.equal(rtlNums.name(142), '3', 'RTL third physical page (142) must display as "3"');
  assert.equal(rtlNums.name(1), '144', 'RTL last physical page (1) must display as "144"');
  assert.equal(rtlNums.page('1', 144), 144, 'Jumping to "1" in RTL book must resolve to physical page 144');
  assert.equal(rtlNums.page('2', 144), 143, 'Jumping to "2" in RTL book must resolve to physical page 143');
  assert.equal(rtlNums.page('144', 144), 1, 'Jumping to "144" in RTL book must resolve to physical page 1');
  assert.equal(rtlNums.plain, true, 'Unmodified RTL 1..144 numbering should report plain = true');

  // Custom printed page calibration on RTL book (e.g. physical 140 / logical 5 is printed as "1")
  rtlNums.set(140, 1);
  assert.equal(rtlNums.name(140), '1', 'Calibrated RTL physical page 140 should display as "1"');
  assert.equal(rtlNums.name(139), '2', 'Following RTL physical page 139 should display as "2"');
  assert.equal(rtlNums.name(144), '1', 'Earlier RTL physical page 144 remains logical "1"');

  // LTR book remains standard 1..144
  const ltrNums = new Numbers({ pages: 144 });
  assert.equal(ltrNums.name(1), '1');
  assert.equal(ltrNums.name(144), '144');
  assert.equal(ltrNums.page('1', 1), 1);
  assert.equal(ltrNums.page('144', 1), 144);
  assert.equal(ltrNums.plain, true);
});

test('scripts/make-manifest.mjs generates valid latest.json with deltas and exact SHA-256 digests', async () => {
  const { buildManifest } = await import('../scripts/make-manifest.mjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'raff-manifest-'));

  try {
    const winBin = Buffer.from('MZ-simulated-windows-binary-payload-v0.5.0');
    const winSetup = Buffer.from('NSIS-installer-payload-v0.5.0');
    const winDelta = Buffer.from('zstd-windows-delta-0.4.1-to-0.5.0');
    const linBin = Buffer.from('ELF-simulated-linux-binary-payload-v0.5.0');
    const linAppImage = Buffer.from('AppImage-payload-v0.5.0');
    const linDelta = Buffer.from('zstd-linux-delta-0.4.1-to-0.5.0');

    fs.writeFileSync(path.join(tmpDir, 'raff-windows-x86_64.exe'), winBin);
    fs.writeFileSync(path.join(tmpDir, 'Raff_0.5.0_x64-setup.exe'), winSetup);
    fs.writeFileSync(path.join(tmpDir, 'delta-windows-x86_64-0.4.1-to-0.5.0.zst'), winDelta);
    fs.writeFileSync(path.join(tmpDir, 'raff-linux-x86_64'), linBin);
    fs.writeFileSync(path.join(tmpDir, 'raff_0.5.0_amd64.AppImage'), linAppImage);
    fs.writeFileSync(path.join(tmpDir, 'delta-linux-x86_64-0.4.1-to-0.5.0.zst'), linDelta);

    const sha = (buf) => createHash('sha256').update(buf).digest('hex');

    // 1) Direct JS export verification
    const manifest = buildManifest({
      version: 'v0.5.0',
      repo: 'Mohaythem/raff',
      dir: tmpDir,
      pubDate: '2026-12-25T18:00:00.000Z',
    });

    assert.equal(manifest.version, '0.5.0');
    assert.equal(manifest.pub_date, '2026-12-25T18:00:00.000Z');
    assert.equal(manifest.release_url, 'https://github.com/Mohaythem/raff/releases/tag/v0.5.0');

    const win = manifest.platforms['windows-x86_64'];
    assert.ok(win, 'manifest must include windows-x86_64');
    assert.equal(win.sha256, sha(winBin));
    assert.equal(win.size, winBin.length);
    assert.equal(win.binary_url, 'https://github.com/Mohaythem/raff/releases/download/v0.5.0/raff-windows-x86_64.exe');
    assert.equal(win.installer_url, 'https://github.com/Mohaythem/raff/releases/download/v0.5.0/Raff_0.5.0_x64-setup.exe');
    assert.deepEqual(win.deltas['0.4.1'], {
      url: 'https://github.com/Mohaythem/raff/releases/download/v0.5.0/delta-windows-x86_64-0.4.1-to-0.5.0.zst',
      size: winDelta.length,
      sha256: sha(winDelta),
    });

    const lin = manifest.platforms['linux-x86_64'];
    assert.ok(lin, 'manifest must include linux-x86_64');
    assert.equal(lin.sha256, sha(linBin));
    assert.equal(lin.size, linBin.length);
    assert.equal(lin.binary_url, 'https://github.com/Mohaythem/raff/releases/download/v0.5.0/raff-linux-x86_64');
    assert.equal(lin.installer_url, 'https://github.com/Mohaythem/raff/releases/download/v0.5.0/raff_0.5.0_amd64.AppImage');
    assert.deepEqual(lin.deltas['0.4.1'], {
      url: 'https://github.com/Mohaythem/raff/releases/download/v0.5.0/delta-linux-x86_64-0.4.1-to-0.5.0.zst',
      size: linDelta.length,
      sha256: sha(linDelta),
    });

    // 2) CLI execution verification
    const outFile = path.join(tmpDir, 'latest.json');
    execFileSync(
      process.execPath,
      [
        path.join(rootDir, 'scripts/make-manifest.mjs'),
        '--version',
        '0.5.0',
        '--tag',
        'v0.5.0',
        '--repo',
        'Mohaythem/raff',
        '--dir',
        tmpDir,
        '--out',
        outFile,
        '--pub-date',
        '2026-12-25T18:00:00.000Z',
      ],
      { cwd: rootDir, stdio: 'pipe' },
    );

    const parsed = JSON.parse(fs.readFileSync(outFile, 'utf8'));
    assert.deepEqual(parsed, manifest);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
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
      ['/fonts/folio-serif.woff2', 'font/woff2'],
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

test('Release Notes button invokes Tauri open_external_url command', () => {
  const uiPanel = fs.readFileSync(path.join(webDir, 'js/ui-panel.js'), 'utf8');
  assert.match(uiPanel, /invoke\('open_external_url',\s*\{\s*url\s*\}\)/);
  assert.match(uiPanel, /#up-notes.*openExternalUrl\(RELEASES_URL\)/);

  const libRs = fs.readFileSync(path.join(rootDir, 'src-tauri/src/lib.rs'), 'utf8');
  assert.match(libRs, /fn open_external_url\(url: String\)/);
  assert.match(libRs, /generate_handler!\[[\s\S]*open_external_url,/);
});
