import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

test('shelfStanding clears #boot after a safety timeout even if pendingBuilds stalls', async () => {
  const mainJs = read('web/js/main.js');
  const m = mainJs.match(/shelfStanding\([^)]*\)\s*\{[\s\S]*?\n  \}/);
  assert.ok(m, 'shelfStanding method must exist in web/js/main.js');
  assert.match(m[0], /maxWaitMs\s*=\s*8000/, 'shelfStanding must define a bounded safety timeout');

  // Execute the method body against a stalled shelf (pendingBuilds stuck at 5)
  const fn = new Function(
    'document',
    'performance',
    `return ({ ${m[0]} }).shelfStanding;`,
  )(
    { hidden: false },
    performance,
  );

  const t0 = performance.now();
  await fn.call({ shelf: { pendingBuilds: 5 } }, 120);
  const elapsed = performance.now() - t0;
  assert.ok(elapsed >= 100 && elapsed < 1000, `expected timeout ~120ms, got ${elapsed.toFixed(1)}ms`);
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
