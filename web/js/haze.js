// What is out of focus. It is drawn by itself into a small picture (the softer, the smaller), blurred there across and up, and laid over what
// is behind it. The bookcases beside yours; and yours itself over and under the shelf you look at, going out of focus from there.

import * as THREE from 'three';
import { clamp } from './anim.js';

export const SEAM = 0.25; // so much of the way out of focus the one picture goes over into the other: what is in focus, and what is drawn small
const VERTEX = 'varying vec2 at;\nvoid main() { at = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const FRAGMENT = `uniform sampler2D map;
uniform vec2 step;
uniform float mist;
uniform vec3 air;
uniform float much;
uniform float dim;
uniform vec2 part; // so much of the picture is used …
uniform vec4 area; // … and only this of that is new
uniform vec2 rim; // half a dot
uniform vec4 focus; // in focus from, to (0 … 1 up the screen), so far from there it is quite out of it (below 0: it is so everywhere), and so much of it is gone there
uniform vec3 sky; // from here to there, up the screen, it goes; and whether it is laid over the picture now (or only blurred)
varying vec2 at;
void main() {
  vec4 s = vec4(0.0);
  float w = 0.0;
  float off = max(focus.x - at.y, at.y - focus.y) / max(abs(focus.z), 1e-4);
  vec2 far = focus.z > 0.0 ? step * smoothstep(-0.1, 1.0, off) : step;
  for (int i = -5; i <= 5; i++) {
    float t = float(i) / 5.0;
    vec2 c = at + far * t;
    vec2 in1 = stepIn(c);
    vec4 q = texture2D(map, clamp(c, rim, 1.0 - rim) * part) * in1.x * in1.y; // (beyond the screen's edge it goes on as it is there)
    float g = exp(-2.6 * t * t) * (1.0 + 1.6 * smoothstep(0.75, 1.0, max(q.r, q.g))); // (what shines spreads)
    s += g * q;
    w += g;
  }
  s /= w;
  s.rgb = mix(s.rgb, air * s.a, mist);
  s.rgb *= dim;
  float there = much;
  if (sky.z > 0.5) {
    // (what is gone has the colour of the air: it still hides what is behind it)
    s.rgb = mix(s.rgb, air * s.a, focus.w * smoothstep(0.25, 1.5, off));
    // (in focus it is drawn as it is, by itself, and the small picture comes over that little by little: no edge where it begins)
    if (focus.z > 0.0) there *= smoothstep(0.0, ${SEAM.toFixed(2)}, off);
    there *= 1.0 - smoothstep(sky.x, sky.y, at.y);
  }
  gl_FragColor = s * there;
}`.replace('void main() {', 'vec2 stepIn(vec2 c) {\n  return vec2(greaterThan(c, area.xy)) * vec2(lessThan(c, area.zw));\n}\nvoid main() {');

const NO_FOCUS = [0, 0, 0, 0];
const NO_SKY = [8, 9];

export class Haze {
  constructor(renderer) {
    this.renderer = renderer;
    this.at = new THREE.Vector2();
    this.blur = new THREE.ShaderMaterial({
      uniforms: { map: { value: null }, step: { value: new THREE.Vector2() }, mist: { value: 0 }, air: { value: new THREE.Color() }, much: { value: 1 }, dim: { value: 1 }, part: { value: new THREE.Vector2(1, 1) }, area: { value: new THREE.Vector4(0, 0, 1, 1) }, rim: { value: new THREE.Vector2() }, focus: { value: new THREE.Vector4() }, sky: { value: new THREE.Vector3(8, 9, 0) } },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });
    this.over = this.blur.clone();
    Object.assign(this.over, { transparent: true, premultipliedAlpha: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.blur);
    this.quad.frustumCulled = false;
    this.flat = new THREE.Scene();
    this.flat.add(this.quad);
    // nearer than anything: where it lies nothing is drawn
    this.lid = new THREE.Mesh(this.quad.geometry, new THREE.ShaderMaterial({ uniforms: { from: { value: new THREE.Vector2() } }, vertexShader: 'uniform vec2 from;\nvoid main() { gl_Position = vec4(position.x, mix(from.x, from.y, uv.y) * 2.0 - 1.0, -1.0, 1.0); }', fragmentShader: 'void main() { gl_FragColor = vec4(0.0); }', colorWrite: false, depthFunc: THREE.AlwaysDepth }));
    this.lid.frustumCulled = false;
    this.cover = new THREE.Scene();
    this.cover.add(this.lid);
    this.eye = new THREE.Camera();
    // layers kept from picture to picture (same)
    this.copy = new THREE.ShaderMaterial({ uniforms: { map: { value: null } }, vertexShader: VERTEX, fragmentShader: 'uniform sampler2D map;\nvarying vec2 at;\nvoid main() { gl_FragColor = texture2D(map, at); }', depthTest: false, depthWrite: false });
    Object.assign(this.copy, { transparent: true, premultipliedAlpha: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor });
    this.into = null;
    this.known = '';
    this.rt = null;
  }

  /** Room for the pictures, as large as the canvas is now asks for. */
  size() {
    this.renderer.getDrawingBufferSize(this.at);
    const [w, h] = [Math.ceil(this.at.x / 2), Math.ceil(this.at.y / 2)];
    if (this.rt && this.rt[0].width === w && this.rt[0].height === h) return;
    this.drop();
    const o = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    this.rt = [new THREE.WebGLRenderTarget(w, h, { ...o, samples: 4 }), new THREE.WebGLRenderTarget(w, h, { ...o, depthBuffer: false }), new THREE.WebGLRenderTarget(w, h, { ...o, depthBuffer: false })];
  }
  drop() {
    this.rt?.forEach((t) => t.dispose());
    this.rt = null;
    this.known = '';
  }

  /** What `draw` lays down in layers, over what is on the canvas; as long as `key` stays the same, as it was drawn the last time. */
  same(key, draw) {
    this.size();
    const { renderer, copy } = this;
    const room = this.rt[2];
    if (key !== this.known) {
      this.known = key;
      room.scissorTest = false;
      renderer.setRenderTarget(room);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, false, false);
      this.into = room;
      draw();
      this.into = null;
      renderer.setRenderTarget(null);
    }
    this.quad.material = copy;
    copy.uniforms.map.value = room.texture;
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.render(this.flat, this.eye);
    renderer.autoClear = auto;
  }

  /**
   * What is visible in the scene now, over what is on the canvas. soft: how far it spreads (of the canvas's width); mist: how much of the
   * air's colour (bg) lies over it; much: how much of it is there; dim: how bright; area: where it is, its blur included [left, bottom, right, top], 0 … 1.
   * focus: [from, to, so far until it is quite out of it, how much is gone there]: between from and to it is left out, for there it is drawn as it is
   * (the third below 0: it is not left out, and out of focus everywhere); sky: [from, to]: up there it fades away.
   */
  layer(scene, cam, { soft, mist = 0, much = 1, dim = 1, bg, area, focus = NO_FOCUS, sky = NO_SKY }) {
    this.size();
    const { renderer, rt, at } = this;
    const [x0, y0, x1] = area;
    const y1 = Math.min(area[3], sky[1]); // (over that it is gone)
    if (y1 <= y0) return;
    const part = clamp(5 / Math.max(1e-3, soft * at.x) / 0.5, 0.3, 1);
    const [w, h] = [Math.round(rt[0].width * part), Math.round(rt[0].height * part)];
    const box = [Math.floor(x0 * w), Math.floor(y0 * h), Math.ceil(x1 * w), Math.ceil(y1 * h)];
    // (what is left out in the middle needn't be drawn, nor blurred: only the strips under and over it are)
    const hole = focus[2] > 0;
    const strips = hole ? [[y0, Math.min(focus[0], y1)], [Math.max(focus[1], y0), y1]].filter(([a, b]) => b > a) : [[y0, y1]];
    for (const t of rt.slice(0, 2)) {
      t.viewport.set(0, 0, w, h);
      t.scissorTest = true;
    }
    rt[0].scissor.set(box[0], box[1], box[2] - box[0], box[3] - box[1]);
    const auto = renderer.autoClear;
    renderer.autoClear = true;
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(rt[0]);
    if (hole) {
      this.lid.material.uniforms.from.value.set(focus[0] + 4 / h, focus[1] - 4 / h);
      if (focus[1] - focus[0] > 8 / h) {
        renderer.render(this.cover, this.eye);
        renderer.autoClear = false;
      }
    }
    renderer.render(scene, cam);
    const pass = (mat, map, x, y) => {
      const u = mat.uniforms;
      this.quad.material = mat;
      u.map.value = map;
      u.focus.value.set(...focus);
      u.sky.value.set(...sky, mat === this.over ? 1 : 0);
      u.step.value.set(x, y);
      u.part.value.set(w / rt[0].width, h / rt[0].height);
      // (outside there is what was drawn there before: half a dot in from the edge)
      const inner = (v, n, d) => (v <= 0 ? -9 : v >= n ? 9 : (v + d) / n);
      u.area.value.set(inner(box[0], w, 0.5), inner(box[1], h, 0.5), inner(box[2], w, -0.5), inner(box[3], h, -0.5));
      u.rim.value.set(0.5 / w, 0.5 / h);
    };
    pass(this.blur, rt[0].texture, soft, 0);
    renderer.autoClear = false;
    for (const [a, b] of strips) {
      const [lo, hi] = [Math.max(box[1], Math.floor(a * h) - 3), Math.min(box[3], Math.ceil(b * h) + 3)];
      rt[1].scissor.set(box[0], lo, box[2] - box[0], hi - lo);
      renderer.setRenderTarget(rt[1]);
      renderer.render(this.flat, this.eye);
    }
    pass(this.over, rt[1].texture, 0, (soft * at.x) / at.y);
    const o = this.over.uniforms;
    o.mist.value = mist;
    o.much.value = much;
    o.dim.value = dim;
    o.air.value.copy(bg).convertLinearToSRGB();
    const { into } = this;
    const pr = renderer.getPixelRatio();
    if (into) into.scissorTest = true;
    else {
      renderer.setRenderTarget(null);
      renderer.setScissorTest(true);
    }
    for (const [a, b] of strips) {
      if (into) {
        into.scissor.set(Math.floor(x0 * into.width), Math.floor(a * into.height), Math.ceil((x1 - x0) * into.width), Math.ceil((b - a) * into.height));
        renderer.setRenderTarget(into);
      } else renderer.setScissor((x0 * at.x) / pr, (a * at.y) / pr, ((x1 - x0) * at.x) / pr, ((b - a) * at.y) / pr);
      renderer.render(this.flat, this.eye);
    }
    renderer.setRenderTarget(null);
    renderer.autoClear = auto;
    renderer.setScissorTest(false);
    renderer.setClearColor(bg, 1);
  }
}
