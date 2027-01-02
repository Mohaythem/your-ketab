// The pages that lie still while a leaf turns over them. The camera, their paper and their print don't change meanwhile, only
// the light on them does. So what each dot of the screen shows of such a page is worked out once, while nothing moves (`bake`),
// and with a leaf in the air the page is only lit anew (`lay`): the same dots, for a fraction of the work. That fraction is
// what a big screen has to spare: a third more pictures a second.
//
// It is only ever used where it is the same as what would be drawn otherwise: as soon as the view, the paper, the marks or the
// page change, its key doesn't fit any more, and the page is drawn as ever until a new one is ready.

import * as THREE from 'three';
import { fitPages, lightUniforms } from './bookmats.js';
import { roomUniforms } from './room.js';

const _v = new THREE.Vector3();
const _c = new THREE.Color();

export class Still {
  constructor(reader) {
    this.reader = reader;
    this.kept = new Map(); // leaf → { rt, key, x, y (where on the screen it begins) }
    this.spare = null; // the picture of a leaf put away, for the next one
    this.view = '';
    this.since = 0; // pictures drawn since the view last changed
    this.scene = new THREE.Scene();
    this.scene.matrixWorldAutoUpdate = false;
    this.ready = null; // what the paper asks of the shader (fitPages), once it is compiled for that
    this.shown = null; // … and once a picture has been drawn with it: a driver may take a third of a second over its first
    this.rehearse = false;
    this.lent = [];
    this.off = !/(Chrome|Firefox)\//.test(navigator.userAgent); // (Safari: measured on an iPad, it gains nothing there)
  }

  /** What a kept page depends on. */
  keyOf(leaf) {
    const { u } = leaf;
    const { model, paperStamp, app } = this.reader;
    const tex = ({ value: t }) => `${t.id}.${t.version}`;
    const { nightK, dusk } = lightUniforms; // (the light print of a dark page is brighter in weak light)
    const room = Object.values(roomUniforms).map(({ value: v }) => `${v.x.toFixed(3)} ${v.y.toFixed(3)} ${v.z.toFixed(3)}`); // (what ink and glossy paper mirror)
    return [this.view, leaf.k, leaf.key, leaf.stamp, tex(u.mapFront), tex(u.mapBack), tex(u.inkFront), tex(u.inkBack), model.lit, paperStamp, app.shared.paper.fitted, nightK.value.toFixed(4), dusk.value.toFixed(3), room].join('|');
  }

  look(camera) {
    const { model, app } = this.reader;
    const { width, height } = app.canvas;
    const view = [width, height, camera.zoom, ...camera.position.toArray(), ...model.group.matrixWorld.elements].map((v) => v.toFixed(6)).join();
    this.since = view === this.view ? this.since + 1 : 0;
    this.view = view;
  }

  get usable() {
    const r = this.reader;
    return !this.off && r.phase === 'reading' && !r.fan && !r.aside && !r.app.magnifier.enabled && this.since > 0;
  }

  /** Nothing moves: one page more is got ready. */
  step(renderer, camera) {
    const r = this.reader;
    if (this.off || r.phase !== 'reading' || r.aside) return;
    r.model.group.updateWorldMatrix(true, true);
    const leaves = r.dressed.filter((l) => l.resting && l.k >= 0);
    for (const leaf of leaves) leaf.still;
    fitPages(r.app.shared.paper);
    this.look(camera);
    if (!this.usable || r.flights.length || r.lifted || r.model.job || !this.compiled(renderer, camera)) return;
    for (const [leaf, { rt }] of this.kept)
      if (!leaves.includes(leaf)) {
        this.spare?.dispose();
        this.spare = rt;
        this.kept.delete(leaf);
      }
    for (const leaf of leaves) {
      if (leaf.close || r.sidesOf(leaf.k).some((n) => n && r.ink.layers.get(n)?.dirty)) continue; // (its marks are still being drawn)
      const key = this.keyOf(leaf);
      if (this.kept.get(leaf)?.key !== key) return this.bake(renderer, camera, leaf, key);
    }
    if (this.shown === this.ready || !this.kept.size) return;
    this.shown = this.ready;
    this.rehearse = true;
    r.app.invalidate();
  }

  /** Its shaders, for what the paper in use asks of them: compiled while nothing waits for them. → are they there? */
  compiled(renderer, camera) {
    const { shared, scene } = this.reader.app;
    const { fitted } = shared.paper;
    if (this.ready === fitted) return true;
    if (this.asked === fitted) return false;
    this.asked = fitted;
    const leaf = this.reader.ends[0];
    const { bake, lay } = leaf.still;
    fitPages(shared.paper);
    const group = (mats) => new THREE.Group().add(...mats.map((m) => new THREE.Mesh(leaf.geometry, m)));
    const target = new THREE.WebGLRenderTarget(4, 4, { count: 2, type: THREE.HalfFloatType });
    const jobs = [renderer.compileAsync(group(lay), camera, scene)];
    renderer.setRenderTarget(target);
    jobs.push(renderer.compileAsync(group(bake), camera, this.scene));
    renderer.setRenderTarget(null);
    Promise.all(jobs).then(
      () => {
        // (the graphics chip was taken away meanwhile: there is nobody to ask, and restore() begins anew)
        if (renderer.getContext().isContextLost()) return;
        // (asked for the first time a program tells how it went, and that waits for all that was asked of the chip before)
        for (const m of [...bake, ...lay]) renderer.properties.get(m).currentProgram?.getUniforms();
        if (this.asked === fitted) this.ready = fitted;
        target.dispose();
      },
      () => target.dispose(),
    );
    return false;
  }

  bake(renderer, camera, leaf, key) {
    const { width: W, height: H } = renderer.domElement;
    // the page's place on the screen
    const { mesh, P } = leaf;
    const box = [1e9, 1e9, -1e9, -1e9];
    for (let i = 0; i < P.length; i += 3) {
      const { x, y } = _v.fromArray(P, i).applyMatrix4(mesh.matrixWorld).project(camera);
      box[0] = Math.min(box[0], ((x + 1) / 2) * W);
      box[1] = Math.min(box[1], ((y + 1) / 2) * H);
      box[2] = Math.max(box[2], ((x + 1) / 2) * W);
      box[3] = Math.max(box[3], ((y + 1) / 2) * H);
    }
    // (from an even dot on: the chip works in squares of two by two, and in others it would choose another fineness for the print)
    const [x0, y0] = [box[0], box[1]].map((v) => Math.max(0, Math.floor(v) - 2) & ~1);
    const [w, h] = [Math.min(W, Math.ceil(box[2]) + 2) - x0, Math.min(H, Math.ceil(box[3]) + 2) - y0].map((v) => Math.max(4, Math.ceil(v / 32) * 32));
    let e = this.kept.get(leaf);
    if (!e) {
      this.kept.set(leaf, (e = { rt: this.spare || new THREE.WebGLRenderTarget(w, h, { count: 2, type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false }) }));
      this.spare = null;
    }
    if (e.rt.width !== w || e.rt.height !== h) e.rt.setSize(w, h);
    Object.assign(e, { key, x: x0, y: y0 });
    e.rt.viewport.set(-x0, -y0, W, H);
    const { material, visible } = mesh;
    const alpha = renderer.getClearAlpha();
    renderer.getClearColor(_c);
    renderer.setRenderTarget(e.rt);
    renderer.setClearColor(0, 0);
    renderer.clear();
    mesh.material = leaf.still.bake[leaf.side];
    mesh.visible = true;
    this.scene.children = [mesh]; // (only lent: it stays where it is in the book)
    renderer.render(this.scene, camera);
    this.scene.children = [];
    Object.assign(mesh, { material, visible });
    renderer.setRenderTarget(null);
    renderer.setClearColor(_c, alpha);
  }

  /** Before a picture with a leaf in the air (or only a light moving): the pages at rest that are kept need only be lit. */
  before(camera) {
    if (this.off) return;
    this.look(camera);
    const r = this.reader;
    if (!this.usable || !(r.flights.length || r.lifted || r.app.lightOnly || this.rehearse)) return;
    this.rehearse = false;
    for (const [leaf, e] of this.kept) {
      if (!leaf.resting || !leaf.mesh.visible || r.leafOf.get(leaf.k) !== leaf || e.key !== this.keyOf(leaf)) continue;
      const m = leaf.still.lay[leaf.side];
      m.uniforms.keep0.value = e.rt.textures[0];
      m.uniforms.keep1.value = e.rt.textures[1];
      m.uniforms.keepAt.value.set(e.x, e.y);
      this.lent.push([leaf.mesh, leaf.mesh.material]);
      leaf.mesh.material = m;
    }
  }
  after() {
    for (const [mesh, material] of this.lent) mesh.material = material;
    this.lent.length = 0;
  }

  clear() {
    for (const { rt } of this.kept.values()) rt.dispose();
    this.kept.clear();
    this.spare?.dispose();
    this.spare = null;
  }

  /** The graphics chip was taken away and has come back empty. */
  restore() {
    this.clear();
    this.ready = this.asked = this.shown = null;
  }
}
