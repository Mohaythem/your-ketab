import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

test('Tauri config and capabilities wire the frameless custom top frame', () => {
  const conf = JSON.parse(read('src-tauri/tauri.conf.json'));
  const [main] = conf.app.windows;
  assert.equal(main.decorations, false, 'main window must be frameless');
  assert.equal(main.visible, false, 'main window must start hidden until restored');

  const caps = JSON.parse(read('src-tauri/capabilities/default.json'));
  for (const perm of [
    'core:window:allow-minimize',
    'core:window:allow-toggle-maximize',
    'core:window:allow-is-maximized',
    'core:window:allow-close',
    'core:window:allow-start-dragging',
  ]) {
    assert.ok(caps.permissions.includes(perm), `capabilities must include ${perm}`);
  }
});

test('WindowFrame stays inactive in web browsers and wires controls in Tauri desktop', async () => {
  const { WindowFrame } = await import('../web/js/window-frame.js');

  const makeEl = () => {
    const listeners = new Map();
    const attrs = new Map();
    return {
      innerHTML: '',
      title: '',
      addEventListener(type, fn) {
        listeners.set(type, fn);
      },
      dispatch(type, evt = {}) {
        const fn = listeners.get(type);
        if (fn) fn(evt);
      },
      setAttribute(k, v) {
        attrs.set(k, v);
      },
      getAttribute(k) {
        return attrs.get(k);
      },
    };
  };

  const makeDoc = () => {
    const els = {
      'win-min': makeEl(),
      'win-max': makeEl(),
      'win-close': makeEl(),
      'win-drag': makeEl(),
    };
    return {
      els,
      body: { dataset: {} },
      getElementById: (id) => els[id] || null,
    };
  };

  const makeWinObj = () => {
    const listeners = new Map();
    return {
      addEventListener(type, fn) {
        listeners.set(type, fn);
      },
    };
  };

  // Web browser (no Tauri window)
  const webDoc = makeDoc();
  const webFrame = new WindowFrame({ win: null, doc: webDoc, winObj: makeWinObj() });
  assert.equal(webFrame.active, false);
  assert.equal(webDoc.body.dataset.customFrame, undefined);

  // Tauri desktop
  const calls = [];
  let maximized = false;
  const mockTauriWin = {
    minimize: async () => calls.push('minimize'),
    toggleMaximize: async () => {
      maximized = !maximized;
      calls.push('toggleMaximize');
    },
    isMaximized: async () => maximized,
    close: async () => calls.push('close'),
    startDragging: async () => calls.push('startDragging'),
  };

  const deskDoc = makeDoc();
  const frame = new WindowFrame({ win: mockTauriWin, doc: deskDoc, winObj: makeWinObj() });
  assert.equal(frame.active, true);
  assert.equal(deskDoc.body.dataset.customFrame, 'true');

  // Minimize & close
  deskDoc.els['win-min'].dispatch('click');
  deskDoc.els['win-close'].dispatch('click');
  // Single-click drag vs double-click maximize on drag strip
  deskDoc.els['win-drag'].dispatch('pointerdown', { button: 0, detail: 1 });
  deskDoc.els['win-drag'].dispatch('pointerdown', { button: 0, detail: 2 });
  // Non-primary mouse button must not drag
  deskDoc.els['win-drag'].dispatch('pointerdown', { button: 2, detail: 1 });
  await new Promise((r) => setTimeout(r, 20));

  assert.deepEqual(calls, ['minimize', 'close', 'startDragging', 'toggleMaximize']);
  assert.equal(deskDoc.body.dataset.maximized, 'true');
  assert.equal(deskDoc.els['win-max'].getAttribute('aria-label'), 'Restore');

  // Toggle back via button
  deskDoc.els['win-max'].dispatch('click');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(deskDoc.body.dataset.maximized, 'false');
  assert.equal(deskDoc.els['win-max'].getAttribute('aria-label'), 'Maximize');
});

test('browser right-click menu and WebView2 browser accelerator keys are disabled', () => {
  const mainJs = read('web/js/main.js');
  assert.match(
    mainJs,
    /document\.addEventListener\('contextmenu',\s*\(e\)\s*=>\s*\{\s*if\s*\(!e\.target\?\.closest\?\.\('input, textarea, \[contenteditable\]'\)\)\s*e\.preventDefault\(\);\s*\}\);/,
    'main.js must suppress browser contextmenu everywhere except text inputs',
  );
  const libRs = read('src-tauri/src/lib.rs');
  assert.match(
    libRs,
    /SetAreBrowserAcceleratorKeysEnabled\(false\)/,
    'lib.rs must disable WebView2 browser accelerator keys (Ctrl+R, F5, Ctrl+P, Alt+Left)',
  );
});
