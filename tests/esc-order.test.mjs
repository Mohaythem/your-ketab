import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(rootDir, 'web/js', rel), 'utf8');

// Esc takes off one layer of the interface at a time and the book last: a popover, the panel, the tool in hand, a word
// picked up, the search, the zoom, then the book. The order is spread over three files, so it is pinned here: taking
// two layers at once, or letting one swallow the key, is how a stuck state gets in.

test('the reader takes off one layer per Esc, and the book last', () => {
  const block = read('reader.js').match(/case 'Escape':([\s\S]*?)return true;/);
  assert.ok(block, 'reader.js must answer Escape');

  const order = ['setTool', 'dropPicked', 'endSearch', 'home', 'close'];
  let at = -1;
  for (const step of order) {
    const i = block[1].indexOf(`this.${step}(`);
    assert.ok(i > at, `Esc should reach ${step} after the layer before it`);
    at = i;
  }
  assert.equal((block[1].match(/\belse /g) || []).length, order.length - 1, 'one layer per press: a single else-if chain');
});

test('the popover and the panel go before the reader, and a slider does not swallow Esc', () => {
  const src = read('main.js');
  const esc = src.indexOf("if (e.key === 'Escape' && !typed) {");
  const guard = src.indexOf('} else if (inField) return;');
  assert.ok(esc > 0 && guard > esc, 'Esc is answered before a control is let through');

  const branch = src.slice(esc, guard);
  assert.ok(branch.indexOf('this.ui.escape()') < branch.indexOf('this.clearPeek()'), 'the popover and the panel go before the reading glass');
  assert.match(src, /const PLAIN_INPUT = new Set\(\[[^\]]*'range'[^\]]*\]\)/, 'a slider is not a field of type, so Esc still closes what it stands in');
  assert.match(src, /const typed = tag === 'TEXTAREA' \|\| \(tag === 'INPUT' && !PLAIN_INPUT\.has/, 'a field of type keeps the key to itself (typing() blurs it first)');
  assert.match(src, /const inField = tag === 'INPUT' \|\| tag === 'TEXTAREA'/, 'a control still counts as a field for everything but Esc');
  assert.match(src, /if \(!inField && this\.reader\.isOpen && !READING_KEYS\.has\(e\.key\)\) this\.ui\.pokeChrome\(\);/, 'a key pressed in any control leaves the bars as they are');
});

test('the panel closes only once the popovers over it are gone', () => {
  const body = read('ui.js').match(/\n  escape\(\) \{([\s\S]*?)\n  \}/);
  assert.ok(body, 'ui.js must have escape()');
  const pop = body[1].indexOf('this.closePopovers()');
  const panel = body[1].indexOf('this.closePanel()');
  assert.ok(pop >= 0 && panel > pop, 'the popover goes before the panel under it');
});
