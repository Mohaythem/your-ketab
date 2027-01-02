// What the table is made of: the ground the books stand on (stage.js), and lie on when they are open (bookmats.js). It is no piece of furniture,
// only a plane without an end: towards you it runs on past the screen, and behind the books it goes over into the wall. Of itself it has the
// wall's colour; or it is of oak or walnut boards, of leather, or painted. The bookcase is made of the same (casework.js).

import * as THREE from 'three';
import { bindingMaps } from './binding.js';
import { lookOf, woodOf } from './casework.js';

export const TABLES = [
  { key: 'none', label: 'None' },
  { key: 'painted', label: 'Painted' },
  { key: 'oak', label: 'Oak' },
  { key: 'walnut', label: 'Walnut' },
  { key: 'leather', label: 'Leather' },
];
const HIDE = 0x365a49; // the leather

/** Both grounds have these (the same objects: what is set here is set there). */
export const topUniforms = {
  top: { value: 0 }, // 0 the wall's colour, 1 painted, 2 boards, 3 leather
  topMap: { value: null },
  topPaint: { value: new THREE.Vector3(1, 1, 1) },
};
/** GLSL: `topAt(p, paint)`: its colour p cm from the middle; paint: the wall's. */
export const TOP_GLSL = /* glsl */ `
uniform float top;
uniform sampler2D topMap;
uniform vec3 topPaint;
vec3 topAt(vec2 p, vec3 paint) {
  if (top < 0.5) return paint;
  if (top < 1.5) return topPaint;
  if (top > 2.5) { // (its pebbles catch the light from the upper left)
    vec4 s = FOLIO_TEX(topMap, p / 6.0);
    return topPaint * (1.0 + (s.b - 0.5) * 0.35 + dot(s.rg * 2.0 - 1.0, vec2(0.5, -0.6)) * 0.55);
  }
  // boards beside each other, each from another place of the tree
  vec2 size = vec2(55.0, 24.7);
  vec2 q = p / size + vec2(0.0, 0.5);
  float n = floor(q.y);
  vec3 c = FOLIO_GRAD(topMap, vec2(q.x + fract(sin(n * 12.9898) * 437.5), q.y - n), dFdx(p) / size, dFdy(p) / size).rgb;
  float seam = min(q.y - n, n + 1.0 - q.y) * size.y;
  float w = fwidth(p.y);
  return c * (1.0 - 0.6 * (1.0 - smoothstep(0.0, max(0.05, w), seam)) * min(1.0, 0.12 / max(w, 0.12)));
}
`;

export class Table {
  constructor(app) {
    this.app = app;
    this.style = 'none';
    this.dark = false;
  }
  set(style, dark) {
    if (!TABLES.some((t) => t.key === style)) style = 'none'; // (a board from before there were tables)
    if (style === this.style && dark === this.dark) return;
    Object.assign(this, { style, dark });
    const { top, topMap, topPaint } = topUniforms;
    const paint = (c) => topPaint.value.setFromColor(_c.set(c));
    const look = (this.look = lookOf(style, dark));
    if (style === 'none') top.value = 0;
    else if (style === 'painted') {
      paint(look.paint);
      top.value = 1;
    } else if (style === 'leather') {
      paint(HIDE);
      topMap.value = bindingMaps({ material: 'leather' }).map.value;
      top.value = 3;
    } else {
      paint(style === 'walnut' ? 0x5a3a26 : 0xaf865b);
      top.value = 1; // (until its picture is there)
      woodOf(look).then(
        (map) => {
          if (this.look !== look || !map) return;
          topMap.value = map;
          top.value = 2;
          this.app.invalidate();
        },
        () => {},
      );
    }
    this.app.invalidate();
  }
  /** Leather's surface comes a little after the first picture. */
  refresh() {
    if (this.style === 'leather') topUniforms.topMap.value = bindingMaps({ material: 'leather' }).map.value;
  }
}
const _c = new THREE.Color();
