import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/three.mjs';
const { Gestures } = await import('../web/js/gestures.js');

const zoom = (ctrlDown, e) => Gestures.prototype.wheelZoom.call({ app: { ctrlDown } }, { deltaMode: 0, ...e });

test('pinch zooms responsively even when Windows synthesizes a Ctrl keydown', () => {
  // WebView2 touchpad pinch: ctrlKey wheel AND ctrlDown true. Small deltas are a pinch, not a Ctrl-scroll.
  assert.ok(Math.abs(zoom(true, { deltaY: -4, ctrlKey: true })) > 0.05);
  assert.equal(zoom(true, { deltaY: -4, ctrlKey: true }), zoom(false, { deltaY: -4, ctrlKey: true }));
  // a real Ctrl+wheel notch stays gentle
  assert.ok(Math.abs(zoom(true, { deltaY: -100, ctrlKey: true })) <= 0.25);
});

function reader() {
  return {
    active: true,
    phase: 'reading',
    zoomed: false,
    turns: 0,
    next() { this.turns++; },
    prev() { this.turns--; },
  };
}
const scroll = (r, deltaY) => Gestures.prototype.wheel.call(r, { deltaX: 0, deltaY, ctrlKey: false, preventDefault() {} });

test('one two-finger scroll with inertia turns exactly one page', async () => {
  const r = reader();
  // a flick: many events, then decaying inertia, all <250ms apart
  for (let i = 0; i < 40; i++) scroll(r, 30);
  assert.equal(r.turns, 1);
  // after a quiet pause the next gesture turns again
  await new Promise((res) => setTimeout(res, 300));
  for (let i = 0; i < 5; i++) scroll(r, 30);
  assert.equal(r.turns, 2);
  await new Promise((res) => setTimeout(res, 300));
  for (let i = 0; i < 40; i++) scroll(r, -30);
  assert.equal(r.turns, 1);
});
