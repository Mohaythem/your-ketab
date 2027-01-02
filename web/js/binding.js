// What everything on the shelf is made of: bookcloth and leather with titles and decorations stamped into them, and
// the plainer things beside them (silk, page edges, flags, paper cards). One shader draws them all, in the
// room's light (roomlight.js), mirroring the room where they are glossy (room.js).
//
// The cloth and the leather are real surfaces worked out thread by thread and pebble by pebble (tools/textures/
// bindings.py): their height and tone come as one grey picture, and the graphics chip makes their slopes from it once.
// An artwork's alpha says where foil or ink was stamped: the grain is pressed out there, the edge of the impression
// dips a tenth of a millimetre, and gold or copper foil (told by its colour) is metal.

import * as THREE from 'three';
import { COMMON } from './bookmats.js';
import { RUB_GLSL, scuffs, SCUFF_CM, YEARS_GLSL } from './years.js';
import { roomUniforms, ROOM_GLSL } from './room.js';
import { roomLight, ROOM_LIGHT_GLSL, OPEN } from './roomlight.js';
import { NICHE_GLSL } from './niche.js';

export const BINDINGS = {
  // tile, height: as bindings.py printed them (cm); relief, how much of its slope shows; tone, of its own colour;
  // rough; gloss, of what it mirrors; fuzz, the soft light on its fibres seen from the side; wear, along the edges
  cloth: { label: 'Cloth', tile: 5.4, height: 0.01942, relief: 0.8, tone: 1.5, rough: 0.72, gloss: 0.55, fuzz: 0.3, wear: 0.3 },
  leather: { label: 'Leather', tile: 6, height: 0.02693, relief: 0.9, tone: 1.0, rough: 0.36, gloss: 1.45, fuzz: 0, wear: 0.4 },
  // (no binding: the plain paper a book is wrapped in that hasn't come yet, parcels.js)
  paper: { label: 'Wrapped', wrap: true, tile: 6, height: 0, relief: 0, tone: 0, rough: 0.86, gloss: 0.22, fuzz: 0.1, wear: 0 },
};
/** A raised band on a leather spine: half as wide as it is, and how high (cm). */
const CORD = { wide: 0.25, high: 0.19 };
export const bindingKind = (look) => (look && BINDINGS[look.material] ? look.material : 'cloth');

/** What new books are bound in (the last "use for all books" choice). */
export function defaultBinding() {
  try {
    const k = localStorage.getItem('folio.binding');
    return BINDINGS[k] ? k : 'cloth';
  } catch {
    return 'cloth';
  }
}
export function setDefaultBinding(kind) {
  try {
    localStorage.setItem('folio.binding', kind);
  } catch {
    /* not remembered */
  }
}

// ------------------------------------------------------------------ the surfaces
const SLOPE = 1.5; // the slope a full step of the map stands for
const one = (rgba, srgb = false) => {
  const t = new THREE.DataTexture(new Uint8Array(rgba), 1, 1);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
};
const LEVEL = one([128, 128, 128, 128]);
const BLANK = one([255, 255, 255, 0], true);
const maps = {};
for (const [k, B] of Object.entries(BINDINGS)) maps[k] = { map: { value: LEVEL }, tile: B.tile };
/** A binding's surface: { map: { value: slope (rg), tone (b), height (a) }, tile (cm) }; the map arrives later. */
export const bindingMaps = (look) => maps[bindingKind(look)];

/** Load the surfaces and work out their slopes; `ready` when each is there. */
export async function loadBindings(renderer, ready) {
  const cam = new THREE.Camera();
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  await Promise.all(
    Object.entries(BINDINGS).filter(([, B]) => !B.wrap).map(async ([k, B]) => {
      const src = await new THREE.TextureLoader().loadAsync(`assets/bindings/${k}.webp`).catch(() => null);
      if (!src) return; // (they stay smooth)
      src.minFilter = src.magFilter = THREE.NearestFilter;
      src.generateMipmaps = false;
      const n = src.image.width;
      const to = new THREE.WebGLRenderTarget(n, n, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, anisotropy: 4 });
      quad.material = new THREE.ShaderMaterial({
        uniforms: { src: { value: src }, k: { value: (B.height * n) / (2 * B.tile) / SLOPE }, px: { value: 1 / n } },
        vertexShader: 'varying vec2 u;\nvoid main() { u = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
        fragmentShader: `uniform sampler2D src;
uniform float k;
uniform float px;
varying vec2 u;
float h(vec2 d) { vec2 q = fract(u + d * px); return texture2D(src, vec2(q.x, 0.5 + 0.5 * q.y)).r; }
void main() {
  vec2 g = vec2(h(vec2(1.0, 0.0)) - h(vec2(-1.0, 0.0)), h(vec2(0.0, 1.0)) - h(vec2(0.0, -1.0))) * k;
  gl_FragColor = vec4(0.5 + 0.5 * g, texture2D(src, vec2(u.x, 0.5 * u.y)).r, h(vec2(0.0)));
}`,
        depthTest: false,
        depthWrite: false,
      });
      const was = renderer.getRenderTarget();
      renderer.setRenderTarget(to);
      renderer.render(quad, cam);
      renderer.setRenderTarget(was);
      quad.material.dispose();
      src.dispose();
      maps[k].map.value = to.texture;
      if (ready) ready();
    }),
  );
}

// ------------------------------------------------------------------ the shader
const VERT = /* glsl */ `
attribute float folioOcc; // what a spine's own folds take of the light (book3d.js)
varying vec3 vP;
varying vec3 vN;
varying vec2 vUv;
varying float vOcc;
#ifdef TINTED
attribute vec3 color;
varying vec3 vTint;
#endif
#ifdef MERGED
// many books in one (casebooks.js): what is a uniform for one book, each of them brings along
attribute vec4 folioAt; // where on its face (cm), how large that is
attribute vec4 folioAge; // as years
attribute vec2 folioKind; // 0 cloth, 1 leather, 2 paper, 3 brass; 1: something is printed or stamped here
attribute vec4 folioCords;
varying vec4 vAt;
varying vec4 vAge;
varying vec2 vKind;
varying vec4 vCords;
#endif
void main() {
#ifdef MERGED
  vAt = folioAt;
  vAge = folioAge;
  vKind = folioKind;
  vCords = folioCords;
#endif
  vec4 w = modelMatrix * vec4(position, 1.0);
  vP = w.xyz;
  vN = mat3(modelMatrix) * normal;
  vUv = uv;
  vOcc = folioOcc;
#ifdef TINTED
  vTint = color;
#endif
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FRAG = /* glsl */ `
varying vec3 vP;
varying vec3 vN;
varying vec2 vUv;
varying float vOcc;
#ifdef TINTED
varying vec3 vTint;
#endif
${COMMON}
${ROOM_GLSL}
${ROOM_LIGHT_GLSL}
uniform vec3 tint;
uniform float opacity;
uniform sampler2D art;
uniform vec2 artPx; // one of its pixels
uniform vec2 artRepeat;
uniform sampler2D skin;
#ifdef MERGED
varying vec4 vAt;
varying vec4 vAge;
varying vec2 vKind;
varying vec4 vCords;
uniform sampler2D skin1; // leather, beside the cloth
uniform vec4 feel1;
uniform vec2 tiles;
uniform vec2 atlas; // how large the picture with all their spines is (cm)
uniform float inked; // 0: it isn't there yet
#define face vAt.zw
#else
uniform vec2 face; // the size of the face its uv spans (cm)
#endif
uniform float tile;
uniform vec4 feel; // relief, tone, rough, gloss
uniform vec3 more; // fuzz, wear, metal
#ifdef YEARS
#ifndef MERGED
uniform vec4 years; // the book's wear, its age, its number, and which part this is: 0 front, 1 back, 2 spine, 3 a board's edge
uniform vec3 dye; // the binding's own colour
uniform float leather;
uniform vec4 cords; // a leather spine's raised bands: how far up it they lie (cm; 0: none), over the cords the book is sewn on
#endif
${RUB_GLSL}
#endif
#ifdef BLOCK
uniform vec4 past; // toning, foxing, wear, how many leaves
uniform vec3 page; // a page's size, the book's number
${YEARS_GLSL}
#endif
#ifdef NICHE
${NICHE_GLSL}#endif
vec2 brdf(float f0, float r, float nv) { // the share of the room a surface mirrors (Karis)
  vec4 q = r * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
  float a = min(q.x * q.x, exp2(-9.28 * nv)) * q.x + q.y;
  vec2 ab = vec2(-1.04, 1.04) * a + q.zw;
  return vec2(ab.x, ab.y);
}
void main() {
#ifdef NICHE
  if ((caseM * vec4(vP, 1.0)).y > caseLid) discard;
#endif
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vP);
#ifdef MERGED
  // (what is asked of one book below is asked of the one this belongs to)
  #define years vAge
  #define dye vTint
  #define leather hide
  #define cords vCords
  vec2 cm = vAt.xy;
  vec4 a = texture2D(art, vUv);
  a.a *= vKind.y * inked;
  vec3 base = mix(vTint, a.rgb, vKind.y * inked);
  float hide = step(abs(vKind.x - 1.0), 0.5);
  float plain = step(1.5, vKind.x);
  float brassy = step(2.5, vKind.x);
  vec4 s = mix(texture2D(skin, cm / tiles.x, 0.7), texture2D(skin1, cm / tiles.y, 0.7), hide);
  s = mix(s, vec4(0.5), plain);
  vec4 felt = mix(mix(feel, feel1, hide), vec4(0.0, 0.0, mix(0.85, 0.32, brassy), mix(0.3, 0.6, brassy)), plain);
  vec3 more1 = vec3(more.xy * (1.0 - hide) * (1.0 - plain), brassy);
  #define feel felt
  #define more more1
#else
  vec2 cm = vUv * face;
  vec4 a = texture2D(art, vUv * artRepeat);
  vec3 base = tint * a.rgb;
#ifdef TINTED
  base *= vTint;
#endif
  vec4 s = texture2D(skin, cm / tile, 0.7); // (a little soft: threads about as wide as a pixel would shimmer)
#endif
  float stamp = 0.0;
#ifdef STAMPED
  stamp = a.a;
#endif
#ifdef BLOCK
  if (past.x + past.y + past.z > 0.0) {
    float l = a.r / 0.74;
    float l0 = l;
    float which = N.y > 0.5 ? 0.0 : N.y < -0.5 ? 1.0 : 2.0;
    base *= folioEdges(cm.x / face.x * 12.0, past.w - vUv.y * 128.0, which, page.xy, past, page.z, l);
    base *= l / max(l0, 0.05);
  }
#endif
  float matt = 0.0;
  float flat1 = 0.0;
#ifdef YEARS
  if (years.x + years.y > 0.0) {
    vec4 z = texture2D(tScuff, cm / ${SCUFF_CM.toFixed(1)} + years.z * vec2(7.3, 3.1) + years.w * 0.37);
    float broad = texture2D(tScuff, cm / 53.0 + years.z * vec2(2.7, 9.1) + years.w * 0.21).r;
    vec2 in1 = min(cm, face - cm);
    float d = in1.y, c = 9.0, extra = 0.0, sun = 0.0;
    if (years.w < 1.5) {
      float fore = years.w < 0.5 ? face.x - cm.x : cm.x;
      float hinge = face.x - fore;
      d = min(fore, in1.y);
      c = length(vec2(fore, in1.y));
      // hands hold it by the fore-edge, it slides about on its back
      extra = 0.5 * exp(-hinge / 0.12) + 0.75 * smoothstep(0.45, 0.9, broad) * z.r + (years.w > 0.5 ? 0.3 * z.g : 0.0);
      sun = 0.55 * exp(-min(hinge, in1.y) / (0.5 + 1.2 * broad)) + 0.18 * broad;
    } else if (years.w < 2.5) {
      // pulled off the shelf by its head, set down on its tail; the ridges along the joints
      c = 1.5 * in1.y + 0.25 * in1.x;
      extra = 0.6 * exp(-pow((in1.x - 0.72) / 0.13, 2.0)) * (0.3 + z.r) + 0.55 * smoothstep(0.4, 0.9, broad) * z.r;
      sun = 0.75 + 0.5 * (broad - 0.5);
    } else {
      d = 0.03;
      extra = 0.35 * z.r;
      sun = 0.3;
    }
    // stamped letters lose their foil in flakes, or their colour
    float gone = smoothstep(-0.16, 0.16, years.x * (0.35 + 0.8 * broad + 0.9 * exp(-d / 0.5)) + 0.25 * years.y * broad + 0.4 * years.x * z.g - 1.42 + 0.75 * z.a) * stamp;
    base = mix(base, dye * 0.72, gone);
    stamp *= 1.0 - gone;
    // light, damp and dust
    float dull = years.y * (0.35 + 0.65 * z.r);
    float gold = stamp * smoothstep(0.18, 0.32, base.r) * step(base.g * 1.2, base.r) * step(base.b * 1.5, base.g);
    base = mix(base, folioSunned(base, years.y * sun), 1.0 - gold);
    base *= mix(vec3(1.0), vec3(0.74, 0.62, 0.45), gold * dull);
    base *= mix(vec3(1.0), vec3(0.9, 0.82, 0.66), years.y * (0.3 + 0.5 * z.r) * (1.0 - gold)); // (and the brown of old dust)
    base *= 1.0 - (0.09 * years.y + 0.08 * years.x) * smoothstep(0.35, 0.95, z.r) * (1.0 - gold);
    base = mix(base, base * 1.25 + vec3(0.05, 0.046, 0.038), years.y * 0.45 * z.b * (1.0 - stamp));
    // rubbed
    vec2 rub = folioRub(years.x, d, c, extra, s.a, z);
    rub.x *= 1.0 - 0.5 * stamp;
    base = mix(base, folioUnder(dye, leather) * (0.72 + 0.4 * z.a + 0.3 * (s.a - 0.5)), rub.x * (0.62 + 0.3 * z.a));
    base = mix(base, FOLIO_BOARD * (0.75 + 0.5 * z.a), rub.y);
    stamp *= 1.0 - rub.y;
    matt = max(rub.y, rub.x * leather * 0.7);
    flat1 = 0.45 * rub.x;
  }
#endif
  // gold or copper foil is metal, any other colour a pigment
  float metal = stamp * smoothstep(0.18, 0.32, base.r) * step(base.g * 1.2, base.r) * step(base.b * 1.5, base.g);
  // (it lies over the threads and shows them, and misses the deepest gaps between them)
  float miss = metal * smoothstep(0.34, 0.14, s.a);
  float iron = mix(0.8, 0.42, metal);
#ifdef YEARS
  // (a hot iron has pressed the grain of a skin flat before the gold went on)
  miss *= 1.0 - 0.9 * leather;
  iron = mix(iron, 0.86, leather);
#endif
  metal *= 1.0 - 0.7 * miss;
  vec2 slope = (s.rg * 2.0 - 1.0) * ${SLOPE.toFixed(1)} * feel.x * (1.0 - iron * stamp) * (1.0 - flat1);
#ifdef STAMPED
  // the edge of an impression, no finer than what a pixel shows
  vec2 e = max(artPx, fwidth(vUv));
  vec2 d = vec2(texture2D(art, vUv + vec2(e.x, 0.0)).a - texture2D(art, vUv - vec2(e.x, 0.0)).a, texture2D(art, vUv + vec2(0.0, e.y)).a - texture2D(art, vUv - vec2(0.0, e.y)).a);
#ifdef MERGED
  slope -= 0.0035 * d / (2.0 * e * atlas);
#else
  slope -= 0.0035 * d / (2.0 * e * face);
#endif
#endif
#ifdef YEARS
  // over a cord the skin is stretched smooth, and pressed down on either side of it
  float cord = 0.0;
  if (cords.x > 0.0) {
    vec4 q = cm.y - cords;
    vec4 on = step(abs(q), vec4(${CORD.wide.toFixed(3)}));
    vec4 t = q / ${CORD.wide.toFixed(3)};
    cord = dot(on, (1.0 - t * t) * (1.0 - t * t));
    slope.y = slope.y * (1.0 - 0.35 * cord) + dot(on, -4.0 * t * (1.0 - t * t)) * ${(CORD.high / CORD.wide).toFixed(3)};
    vec4 foot = (abs(q) - ${(CORD.wide * 1.02).toFixed(3)}) / 0.05;
    base *= 1.0 - 0.34 * dot(exp(-foot * foot), vec4(1.0));
    base *= 1.0 + 0.10 * cord;
  }
#endif
  // the face's own directions, from how its place changes across the picture
  vec3 p1 = dFdx(vP);
  vec3 p2 = dFdy(vP);
  vec2 u1 = dFdx(cm);
  vec2 u2 = dFdy(cm);
  vec3 q2 = cross(p2, N);
  vec3 q1 = cross(N, p1);
  vec3 T = q2 * u1.x + q1 * u2.x;
  vec3 B = q2 * u1.y + q1 * u2.y;
  float k = max(dot(T, T), dot(B, B));
  vec3 n = k > 0.0 ? normalize(N - (T * slope.x + B * slope.y) * inversesqrt(k)) : N;

  base *= (1.0 + (s.b - 0.5) * 2.0 * feel.y * (1.0 - 0.8 * stamp)) * (1.0 - 0.45 * miss);
  // rubbed paler along the edges, where the grain stands proud
  vec2 rim = min(cm, face - cm);
  float worn = more.y * (1.0 - smoothstep(0.0, 0.22, min(rim.x, rim.y))) * smoothstep(0.45, 0.85, s.a) * (1.0 - stamp);
  base = mix(base, base * 1.25 + 0.03, worn);

  float shine = max(metal, more.z);
  float rough = mix(mix(mix(feel.z, 0.55, stamp), 0.24, metal), 0.85, matt);
#ifdef YEARS
  rough += 0.2 * metal * years.y;
#endif
  vec2 gate;
  vec3 glint;
#ifdef NICHE
  if (caseOn > 0.0) caseVis = mix(vec4(1.0), caseSees(vP, N), caseOn);
#endif
  vec3 E = roomLightAt(vP, n, N, V, max(rough, 0.3), gate, glint);
  float keep = 1.0 - vOcc;
  E *= keep;
#ifdef BY_THE_PAGE
  float strong = max(E.r, max(E.g, E.b));
  E = folioAdapt(E);
  glint *= max(E.r, max(E.g, E.b)) / max(strong, 1e-3);
#endif
  vec3 c = base * E;
  float nv = clamp(dot(N, V), 0.02, 1.0);
  c += E * (0.5 * base + 0.03) * more.x * pow(1.0 - nv, 3.0);

  // what it mirrors, as far as the neighbours leave it to be seen
  vec3 R = reflect(-V, n);
  float ar = atan(R.x, R.z + 1e-5);
  float seen = smoothstep(gate.x - 0.2, gate.x + 0.2, ar) * (1.0 - smoothstep(gate.y - 0.2, gate.y + 0.2, ar)) * keep;
  vec3 mirror = folioRoomEnv(R, rough) * mix(0.25, 1.0, seen);
#ifdef NICHE
  mirror *= caseVis.x;
#endif
  vec2 f = brdf(0.04, rough, nv);
  c += (mirror * (0.04 * f.x + f.y) + 0.04 * glint) * mix(feel.w, 0.45, stamp) * (1.0 - shine);
  if (shine > 0.0) c = mix(c, base * (0.58 * E + 0.8 * mirror + 1.2 * glint), shine);
  gl_FragColor = vec4(folioOut(c), opacity);
}`;

/**
 * A material for something on the shelf.
 * @param binding 'cloth' | 'leather' | null (plain)
 * @param color   its colour (multiplies `map`)
 * @param map     its artwork; `stamped`: whose alpha says where it was pressed in
 * @param face    the size its uv spans, in centimetres
 * @param gates   what stands beside it (roomlight.makeGates)
 * @param part     worn and bleached with the book's years: 0 its front, 1 its back, 2 its spine, 3 a board's edge
 * @param block    the page block's edges, browned and soiled
 * @param byThePage it lies on the open book: beside a lamp the eye adjusts to it as to the page
 * @param niche    it stands in a bookcase: that one's light (niche.makeNiche)
 * @param merged   many books in one mesh, each with its own colour, years and binding (casebooks.js)
 */
export function makeSkin({ binding = null, color = 0xffffff, map = null, stamped = false, repeat = [1, 1], face = [16, 24], rough = 0.8, gloss = 0.6, metal = 0, wear = false, tinted = false, opacity = 1, gates = OPEN, byThePage = false, part = -1, block = false, niche = null, merged = false } = {}) {
  const u = {
    ...roomUniforms,
    ...roomLight,
    ...gates,
    tint: { value: new THREE.Color(color) },
    opacity: { value: opacity },
    art: { value: map || BLANK },
    artPx: { value: new THREE.Vector2(1 / 768, 1 / 1024) },
    artRepeat: { value: new THREE.Vector2(...repeat) },
    skin: { value: LEVEL },
    tile: { value: 1 },
    face: { value: new THREE.Vector2(...face) },
    feel: { value: new THREE.Vector4(0, 0, rough, gloss) },
    more: { value: new THREE.Vector3(0, 0, metal) },
    ...(part >= 0 && { years: { value: new THREE.Vector4(0, 0, 0, part) }, dye: { value: new THREE.Color(color) }, leather: { value: 0 }, cords: { value: new THREE.Vector4() }, tScuff: scuffs }),
    ...niche,
    ...(merged && { inked: { value: 0 }, atlas: { value: new THREE.Vector2(1, 1) }, skin: maps.cloth.map, skin1: maps.leather.map, tiles: { value: new THREE.Vector2(BINDINGS.cloth.tile, BINDINGS.leather.tile) }, feel1: { value: feelOf(BINDINGS.leather) }, tScuff: scuffs }),
    ...(block && { past: { value: new THREE.Vector4(0, 0, 0, 1) }, page: { value: new THREE.Vector3(15, 22, 0) } }),
  };
  const m = new THREE.ShaderMaterial({ uniforms: u, vertexShader: VERT, fragmentShader: FRAG, defines: { ...(niche && { NICHE: 1 }), ...(merged && { MERGED: 1, YEARS: 1 }), ...(tinted && { TINTED: 1 }), ...(stamped && { STAMPED: 1 }), ...(byThePage && { BY_THE_PAGE: 1 }), ...(part >= 0 && { YEARS: 1 }), ...(block && { BLOCK: 1 }) }, transparent: opacity < 1, depthWrite: opacity >= 1 });
  m.userData.wear = wear;
  Object.defineProperty(m, 'color', { get: () => u.tint.value }); // (as three's own materials have it)
  if (merged) {
    const B = BINDINGS.cloth;
    u.feel.value.copy(feelOf(B));
    u.more.value.set(B.fuzz, B.wear, 0);
  } else if (binding) setBindingKind(m, binding);
  return m;
}
const feelOf = (B) => new THREE.Vector4(B.relief, B.tone, B.rough, B.gloss);

/** Put it into a bookcase's light, or (null) take it out of it. */
export function setNiche(m, niche) {
  if (niche) Object.assign(m.uniforms, niche);
  if (!!niche === !!m.defines.NICHE) return;
  if (niche) m.defines.NICHE = 1;
  else delete m.defines.NICHE;
  m.needsUpdate = true;
}

/** Put a material into cloth or leather. */
export function setBindingKind(m, kind) {
  if (m.userData.kind === kind) return;
  m.userData.kind = kind;
  const B = BINDINGS[kind];
  const u = m.uniforms;
  u.skin = maps[kind].map; // (shared: it fills in when the picture has arrived)
  u.tile.value = B.tile;
  u.feel.value.set(B.relief, B.tone, B.rough, B.gloss);
  u.more.value.set(B.fuzz, m.userData.wear ? B.wear : 0, 0);
  if (u.leather) u.leather.value = kind === 'leather' ? 1 : 0;
}

/** Set (or clear) the artwork of a material. */
export function setBindingArt(m, tex) {
  m.uniforms.art.value = tex || BLANK;
  if (tex && tex.image) m.uniforms.artPx.value.set(1 / tex.image.width, 1 / tex.image.height);
}
