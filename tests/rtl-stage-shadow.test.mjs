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

test('stage.mesh uses Early-Z far-plane depthTest and uniform feet guard before pastRims', () => {
  const src = fs.readFileSync(path.join(root, 'web/js/stage.js'), 'utf8');
  assert.match(src, /QUAD_FAR[\s\S]*0\.999/, 'stage.mesh must render at safe 16-bit/24-bit far depth 0.999');
  assert.match(src, /vertexShader:\s*QUAD_FAR,\s*transparent:\s*false,\s*depthTest:\s*true,\s*depthWrite:\s*false/, 'stage.mesh must stay opaque (transparent: false) with depthTest: true, depthWrite: false');
  assert.match(src, /this\.mesh\.renderOrder\s*=\s*1;/, 'stage.mesh must draw at renderOrder = 1 after opaque books/planks');
  const guardIdx = src.indexOf('if (feet[i].w <= 0.0) continue;');
  const rimsIdx = src.indexOf('pastRims(i, q)');
  assert.ok(guardIdx !== -1 && rimsIdx > guardIdx, 'uniform feet[i].w <= 0.0 guard must precede pastRims(i, q)');
});

test('lighting gates off-screen lamp feet[i].w on shelf.standing', () => {
  const src = fs.readFileSync(path.join(root, 'web/js/lighting.js'), 'utf8');
  assert.match(src, /this\.at\s*<\s*0\.5\s*&&\s*this\.app\.shelf\.standing\s*\?\s*s\.scale\s*:\s*0/, 'lighting.js must zero feet[i].w when shelf is not standing');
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

test('shelf separates geomMoving/rushing from asset streaming and main.js is sole stage.rushing owner', () => {
  const shelfSrc = fs.readFileSync(path.join(root, 'web/js/shelf.js'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(root, 'web/js/main.js'), 'utf8');
  assert.match(shelfSrc, /let\s+geomMoving\s*=\s*force;/, 'shelf.update must preserve force in geomMoving for setPlank()');
  assert.match(shelfSrc, /this\.rushing\s*=\s*dt\s*>\s*0\s*&&\s*rushingMotion;/, 'shelf must expose dt-normalized rushing flag');
  assert.doesNotMatch(shelfSrc, /this\.app\.stage\.rushing\s*=/, 'shelf.js must not write stage.rushing directly');
  assert.match(shelfSrc, /this\.layBoxes\(geomMoving\)/, 'shelf.update must pass geomMoving (not assetBusy) to layBoxes');
  assert.match(mainSrc, /this\.stage\.rushing\s*=\s*this\._resizing\s*\|\|\s*this\.shelf\.rushing\s*\|\|\s*\(this\.reader\.isOpen\s*&&\s*this\.reader\.phase\s*!==\s*'reading'\)/, 'main.js must be sole owner of stage.rushing covering resize, shelf motion, and book open/close');
  assert.match(mainSrc, /new THREE\.WebGLRenderer\(\{[\s\S]*alpha:\s*false/, 'main WebGLRenderer must use opaque alpha: false swapchain');
  assert.match(mainSrc, /e\.target\s*===\s*this\.canvas[\s\S]*_hoverRaf/, 'shelfHover must be gated on canvas target and rAF-coalesced');
});

test('book3d merges shut inner board fan into cloth group and enables spine frustum culling', () => {
  const src = fs.readFileSync(path.join(root, 'web/js/book3d.js'), 'utf8');
  assert.match(src, /export function boardGeometry\(W,\s*H,\s*bt,\s*fore,\s*hurt\s*=\s*null,\s*closed\s*=\s*false\)/, 'boardGeometry must support closed flag');
  assert.match(src, /if\s*\(closed\)\s*fan\(E,\s*h,\s*1,[\s\S]*groups\[0\],\s*false\)/, 'closed boards must route inner overhang fan into cloth groups[0]');
  assert.match(src, /boardGeometry\(d\.Wc,\s*d\.Hc,\s*d\.bt,\s*1,\s*null,\s*true\)/, 'BookModel back board must pass closed = true');
  assert.match(src, /boardGeometry\(d\.Wc,\s*d\.Hc,\s*d\.bt,\s*-1,\s*null,\s*true\)/, 'BookModel front board must pass closed = true');
  assert.match(src, /boardGeometry\(Wc,\s*Hc,\s*bt,\s*fore,\s*hurt,\s*true\)/, 'BookModel.setHurt must pass closed = true');
  assert.match(src, /this\.spine\.geometry\.computeBoundingSphere\(\)[\s\S]*this\.spine\.mesh\.frustumCulled\s*=\s*true/, 'BookModel must compute bounding sphere and enable frustum culling on shut spine');
});

test('tauri.conf.json requests high-performance GPU without risky zero-copy flag', () => {
  const conf = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8'));
  const args = conf.app.windows[0].additionalBrowserArgs || '';
  assert.match(args, /--force-high-performance-gpu/, 'additionalBrowserArgs must include --force-high-performance-gpu');
  assert.doesNotMatch(args, /--enable-zero-copy/, 'additionalBrowserArgs must not re-add --enable-zero-copy');
});
