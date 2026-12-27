// The cover readback cache (cover.js pixels): read once however often looked at, read afresh when the canvas
// changes size, and — since a canvas cannot say it was redrawn at the same size — read afresh when told so
// with forgetPixels. Without that, a redrawn canvas would have its old cover judged again.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyseCover, forgetPixels } from '../web/js/cover.js';

// A canvas of one flat colour, counting how often it is read back.
function fakeCanvas(width, height, rgb) {
  const canvas = {
    width,
    height,
    rgb,
    reads: 0,
    getContext() {
      return {
        getImageData: (x, y, w, h) => {
          canvas.reads++;
          const data = new Uint8ClampedArray(w * h * 4);
          for (let i = 0; i < data.length; i += 4) data.set([...canvas.rgb, 255], i);
          return { data };
        },
      };
    },
  };
  return canvas;
}

test('a cover canvas is read back once however often it is looked at', () => {
  const canvas = fakeCanvas(96, 128, [180, 40, 40]);
  const first = analyseCover(canvas);
  const again = analyseCover(canvas);
  assert.equal(canvas.reads, 1);
  assert.deepEqual(again, first);
});

test('a canvas redrawn at the same size is judged by its new cover once forgetPixels says so', () => {
  const canvas = fakeCanvas(96, 128, [180, 40, 40]);
  assert.equal(analyseCover(canvas).edge, '#b42828');
  canvas.rgb = [40, 60, 180]; // drawn on again, same size: nothing about the canvas itself says so
  forgetPixels(canvas);
  assert.equal(analyseCover(canvas).edge, '#283cb4');
  assert.equal(canvas.reads, 2);
});

test('a canvas that changes size is read afresh without being told', () => {
  const canvas = fakeCanvas(96, 128, [180, 40, 40]);
  analyseCover(canvas);
  canvas.width = 48;
  canvas.height = 64;
  canvas.rgb = [40, 60, 180];
  assert.equal(analyseCover(canvas).edge, '#283cb4');
  assert.equal(canvas.reads, 2);
});
