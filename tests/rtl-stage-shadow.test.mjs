import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('stage PASS shader does not shortcut behind-book pixels to a fixed 0.5 daylight slab', () => {
  const src = fs.readFileSync(path.join(root, 'web/js/stage.js'), 'utf8');
  assert.doesNotMatch(src, /bool\s+behind\s*\(/, 'stage.js should not use behind(v) early-out');
  assert.doesNotMatch(src, /outShare\s*=\s*vec4\(\s*0\.5\s*,/, 'stage.js should not write fixed 0.5 daylight into outShare');
});

test('shelf layBoxes aligns shadow box and neighbour gate yaw with RTL slot rotation', () => {
  const src = fs.readFileSync(path.join(root, 'web/js/shelf.js'), 'utf8');
  const start = src.indexOf('layBoxes(force)');
  const end = src.indexOf('updateRow(row, ri, dt)', start);
  assert.ok(start !== -1 && end > start, 'layBoxes method should exist');
  const body = src.slice(start, end);
  assert.match(body, /const\s+yaw\s*=\s*e\.meta\.rtl\s*\?\s*Math\.PI\s*-\s*e\.yaw\s*:\s*e\.yaw/, 'layBoxes must mirror yaw for RTL books');
  assert.match(body, /Math\.cos\(yaw\)/, 'layBoxes must use RTL-aware yaw for cos');
  assert.match(body, /Math\.sin\(yaw\)/, 'layBoxes must use RTL-aware yaw for sin');
  assert.match(body, /yaw,\s*w,\s*t/, 'layBoxes must store RTL-aware yaw on book shadow box');
});
