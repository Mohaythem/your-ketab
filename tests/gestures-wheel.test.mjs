import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/three.mjs';
const { Gestures } = await import('../web/js/gestures.js');

const zoom = (e) => Gestures.prototype.wheelZoom.call({ app: {} }, { deltaMode: 0, ...e });

test('Ctrl+wheel zoom is smooth, symmetric, and bounded to one notch', () => {
  const inStep = zoom({ deltaY: -100, ctrlKey: true });
  const outStep = zoom({ deltaY: 100, ctrlKey: true });
  assert.equal(inStep, -outStep);
  assert.ok(Math.abs(inStep) > 0.11 && Math.abs(inStep) <= 0.12);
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

test('mouse wheel notch turns one page and respects cooldown', async () => {
  const r = reader();
  scroll(r, 100);
  scroll(r, 100);
  assert.equal(r.turns, 1);
  await new Promise((res) => setTimeout(res, 400));
  scroll(r, -100);
  assert.equal(r.turns, 0);
});
