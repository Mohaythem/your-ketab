import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

// The window used to reopen at the fixed 1280x840 from tauri.conf.json on
// every launch because nothing saved its geometry. The window-state plugin
// is what remembers it, so guard all three pieces of the wiring.
test('window geometry is remembered between launches', () => {
  const cargo = read('src-tauri/Cargo.toml');
  assert.match(
    cargo,
    /\[target\.'cfg\(not\(any\(target_os = "android", target_os = "ios"\)\)\)'\.dependencies\][\s\S]*?tauri-plugin-window-state = "2"/,
    'window-state plugin must be a desktop-only dependency',
  );

  const lib = read('src-tauri/src/lib.rs');
  assert.match(lib, /tauri_plugin_window_state::Builder::default\(\)/);
  for (const flag of ['SIZE', 'POSITION', 'MAXIMIZED']) {
    assert.match(
      lib,
      new RegExp(`tauri_plugin_window_state::StateFlags::${flag}`),
      `StateFlags::${flag} must be restored`,
    );
  }

  // The config size stays as the first-launch default the plugin overrides,
  // and the window starts hidden until its saved geometry is restored to avoid a startup jump.
  const conf = JSON.parse(read('src-tauri/tauri.conf.json'));
  const [main] = conf.app.windows;
  assert.equal(main.width, 1280);
  assert.equal(main.height, 840);
  assert.equal(main.visible, false);
  assert.match(lib, /window\.restore_state\(/);
  assert.match(lib, /window\.show\(\)/);
});
