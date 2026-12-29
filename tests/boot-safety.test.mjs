import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

test('no blocking #boot loading overlay exists on startup', () => {
  const html = read('web/index.html');
  const css = read('web/css/app.css');
  const mainJs = read('web/js/main.js');
  assert.doesNotMatch(html, /id="boot"/, 'index.html must not render a blocking #boot loading overlay');
  assert.doesNotMatch(css, /#boot\b/, 'app.css must not keep dead #boot styles');
  assert.doesNotMatch(mainJs, /shelfStanding\s*\(/, 'main.js must not block startup on shelfStanding()');
});

test('dark theme is applied before first paint in index.html and app.css', () => {
  const html = read('web/index.html');
  const css = read('web/css/app.css');
  assert.match(
    html,
    /localStorage\.getItem\('folio\.theme'\)\s*\|\|\s*localStorage\.getItem\('sparrr\.theme'\)/,
    'index.html must read saved folio.theme or sparrr.theme before first paint',
  );
  assert.match(
    html,
    /document\.documentElement\.dataset\.theme\s*=\s*'dark'/,
    'index.html must set data-theme="dark" on documentElement before body renders',
  );
  assert.match(
    css,
    /:root\[data-theme='dark'\]\s*\{[\s\S]*?--bg:\s*#000000;[\s\S]*?--fg:\s*#f4f4f0;/,
    'app.css must define dark --bg and --fg on :root[data-theme="dark"] for first paint',
  );
});
