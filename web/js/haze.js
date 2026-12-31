// What is out of focus. It is drawn by itself into a small picture (the softer, the smaller), blurred there across and up, and laid over what
// is behind it. The bookcases beside yours, a shelf that sinks back into the dark, a row of books on its way from the table.

import * as THREE from 'three';
import { clamp } from './anim.js';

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
varying vec2 at;
void main() {
  vec4 s = vec4(0.0);
  float w = 0.0;
  for (int i = -5; i <= 5; i++) {
    float t = float(i) / 5.0;
    vec2 c = at + step * t;
    vec2 in1 = stepIn(c);
    vec4 q = texture2D(map, clamp(c, rim, 1.0 - rim) * part) * in1.x * in1.y; // (beyond the screen's edge it goes on as it is there)
    float g = exp(-2.6 * t * t) * (1.0 + 1.6 * smoothstep(0.75, 1.0, max(q.r, q.g))); // (what shines spreads)
    s += g * q;
    w += g;
  }
  s /= w;
  s.rgb = mix(s.rgb, air * s.a, mist);
  s.rgb *= dim;
  gl_FragColor = s * much;
}`.replace('void main() {', 'vec2 stepIn(vec2 c) {\n  return vec2(greaterThan(c, area.xy)) * vec2(lessThan(c, area.zw));\n}\nvoid main() {');

export class Haze {
  constructor(renderer) {
    this.renderer = renderer;
    this.at = new THREE.Vector2();
    this.blur = new THREE.ShaderMaterial({
      uniforms: { map: { value: null }, step: { value: new THREE.Vector2() }, mist: { value: 0 }, air: { value: new THREE.Color() }, much: { value: 1 }, dim: { value: 1 }, part: { value: new THREE.Vector2(1, 1) }, area: { value: new THREE.Vector4(0, 0, 1, 1) }, rim: { value: new THREE.Vector2() } },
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
    this.eye = new THREE.Camera();
    this.rt = null;
  }

  /** Room for the pictures, as large as the canvas is now asks for. */
  size() {
    this.renderer.getDrawingBufferSize(this.at);
    const [w, h] = [Math.ceil(this.at.x / 2), Math.ceil(this.at.y / 2)];
    if (this.rt && this.rt[0].width === w && this.rt[0].height === h) return;
    this.drop();
    const o = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    this.rt = [new THREE.WebGLRenderTarget(w, h, { ...o, samples: 4 }), new THREE.WebGLRenderTarget(w, h, { ...o, depthBuffer: false })];
  }
  drop() {
    this.rt?.forEach((t) => t.dispose());
    this.rt = null;
  }

  /**
   * What is visible in the scene now, over what is on the canvas. soft: how far it spreads (of the canvas's width); mist: how much of the
   * air's colour (bg) lies over it; much: how much of it is there; dim: how bright; area: where it is, its blur included [left, bottom, right, top], 0 … 1.
   */
  layer(scene, cam, { soft, mist = 0, much = 1, dim = 1, bg, area }) {
    this.size();
    const { renderer, rt, at } = this;
    const [x0, y0, x1, y1] = area;
    const part = clamp(5 / Math.max(1e-3, soft * at.x) / 0.5, 0.3, 1);
    const [w, h] = [Math.round(rt[0].width * part), Math.round(rt[0].height * part)];
    const box = [Math.floor(x0 * w), Math.floor(y0 * h), Math.ceil(x1 * w), Math.ceil(y1 * h)];
    for (const t of rt) {
      t.viewport.set(0, 0, w, h);
      t.scissor.set(box[0], box[1], box[2] - box[0], box[3] - box[1]);
      t.scissorTest = true;
    }
    const auto = renderer.autoClear;
    renderer.autoClear = true;
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(rt[0]);
    renderer.render(scene, cam);
    const pass = (mat, map, x, y) => {
      const u = mat.uniforms;
      this.quad.material = mat;
      u.map.value = map;
      u.step.value.set(x, y);
      u.part.value.set(w / rt[0].width, h / rt[0].height);
      // (outside there is what was drawn there before: half a dot in from the edge)
      const inner = (v, n, d) => (v <= 0 ? -9 : v >= n ? 9 : (v + d) / n);
      u.area.value.set(inner(box[0], w, 0.5), inner(box[1], h, 0.5), inner(box[2], w, -0.5), inner(box[3], h, -0.5));
      u.rim.value.set(0.5 / w, 0.5 / h);
    };
    pass(this.blur, rt[0].texture, soft, 0);
    renderer.setRenderTarget(rt[1]);
    renderer.render(this.flat, this.eye);
    pass(this.over, rt[1].texture, 0, (soft * at.x) / at.y);
    const o = this.over.uniforms;
    o.mist.value = mist;
    o.much.value = much;
    o.dim.value = dim;
    o.air.value.copy(bg).convertLinearToSRGB();
    renderer.setRenderTarget(null);
    const pr = renderer.getPixelRatio();
    renderer.setScissor((x0 * at.x) / pr, (y0 * at.y) / pr, ((x1 - x0) * at.x) / pr, ((y1 - y0) * at.y) / pr);
    renderer.setScissorTest(true);
    renderer.autoClear = false;
    renderer.render(this.flat, this.eye);
    renderer.autoClear = auto;
    renderer.setScissorTest(false);
    renderer.setClearColor(bg, 1);
  }
}
