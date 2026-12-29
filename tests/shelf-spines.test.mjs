import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shelfJs = fs.readFileSync(path.join(rootDir, 'web/js/shelf.js'), 'utf8');
const mainJs = fs.readFileSync(path.join(rootDir, 'web/js/main.js'), 'utf8');

test('spine-out shelf keeps spines balanced, unrevealed on scroll/drag, and pre-loads near covers', () => {
  assert.match(
    shelfJs,
    /!selectId && !this\.revealed && entries\.length > 1[\s\S]*?Math\.min\(\(entries\.length - 1\) \/ 2, 6\)/,
    'initial spine-out shelf should center symmetrically instead of leaving the left half empty',
  );
  assert.match(
    shelfJs,
    /this\.select\(Math\.round\(this\.pTarget\), \{ reveal: this\.revealed \}\)/,
    'wheel settle must not force a book face-out when browsing spines',
  );
  assert.match(
    shelfJs,
    /this\.select\(Math\.round\(this\.pTarget \+ fling \* 0\.22\), \{ reveal: this\.revealed \}\)/,
    'dragEnd must not force a book face-out when browsing spines',
  );
  assert.match(
    shelfJs,
    /const sel = this\.revealed \? clamp\(Math\.round\(pc\), 0, n - 1\) : -1;/,
    'no phantom book should be selected while all books are spine-out',
  );
  assert.match(
    shelfJs,
    /const reach = 4\.5;/,
    'near covers should be pre-stamped so clicking any visible spine turns a finished cover',
  );
  assert.match(
    mainJs,
    /async loadLibrary\(selectId, \{ animate = false, reveal = !!selectId \} = \{\}\)/,
    'loadLibrary should accept explicit reveal state so deletion preserves spine-out mode',
  );
});
