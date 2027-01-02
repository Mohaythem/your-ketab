// What of the room's light, the window's and the lamps' reaches a place in a bookcase (bookcase.js). Nothing is worked out beforehand: a
// compartment is a box open in front, so what a place in it sees of the room is a rectangle, and how much light comes through a
// rectangle can be written down. Its upper edge is the board above, its lower one the books that stand in front, whose heights lie in a
// small picture, a row to a board. Every shelf has a lamp of its own under the board above it, and only the one you look at burns; by day
// the others lie in the shade. (Only what stands in a bookcase is compiled with it: NICHE, binding.js.)

import * as THREE from 'three';

export const AHEAD = 5; // cm (caseOut)
/** A case's own light, shared by all that is in it. */
export const makeNiche = () => ({
  caseOn: { value: 1 }, // 0 … 1: how much it counts (a book on its way out of the case: less and less)
  caseM: { value: new THREE.Matrix4() }, // the room → the case (cm)
  caseBox: { value: new THREE.Vector4() }, // its inside: from x, to x; where its boards end in front, where the spines stand (z)
  caseRow: { value: new THREE.Vector4() }, // where its topmost compartment ends above, from board to board, a board's thickness, how many boards there are
  caseTop: { value: 0 }, // the underside of the case's top
  caseLid: { value: 1e4 }, // over this it is hidden behind the top of the case (cm, in its own space)
  caseFrom: { value: 0 }, // which of its boards the topmost compartment is (a board with what stands on it has a space of its own)
  caseFocus: { value: 0 }, // the shelf you look at (also between two)
  caseOwn: { value: -1 }, // the shelf it belongs to, whatever height it is at now (a book on its way there, also between two; below 0: the one it is in)
  caseUp: { value: new THREE.Vector3() }, // from one shelf to the one over it, in the room
  caseOut: { value: new THREE.Vector3() }, // the lamp's light comes from so far before it: close to the books it would light little but their tops
  caseHeld: { value: 0 }, // what is held before the case is lit from further ahead: so many times that
  caseLift: { value: 0 }, // … and by a lamp hung higher by so many shelves: over its head, wherever it is carried
  caseShade: { value: 1 }, // so much of the day is left on the others
  tRow: { value: null }, // how high what stands there is, along each board, evened out over 1, 3 and 8 cm (r, g, b)
});

export const NICHE_GLSL = /* glsl */ `
uniform mat4 caseM;
uniform vec4 caseBox;
uniform vec4 caseRow;
uniform float caseFrom;
uniform float caseLid;
uniform float caseFocus;
uniform float caseOwn;
uniform vec3 caseUp;
uniform vec3 caseOut;
uniform float caseHeld;
uniform float caseLift;
uniform float caseShade;
uniform float caseTop;
uniform sampler2D tRow;
float standing(float x, float row, float wide) { // so high it stands there, cm; evened out over so wide (1, 3 or 8 cm: its three colours)
  vec3 h = texture2D(tRow, vec2((x - caseBox.x) / (caseBox.y - caseBox.x), (row + 0.5) / (caseRow.w + 1.0))).rgb; // (the last is empty)
  return caseRow.y * (wide < 3.0 ? mix(h.r, h.g, clamp((wide - 1.0) / 2.0, 0.0, 1.0)) : mix(h.g, h.b, clamp((wide - 3.0) / 5.0, 0.0, 1.0)));
}
vec3 sideOf(vec3 a, vec3 b) {
  vec3 c = cross(a, b);
  return c * (acos(clamp(dot(a, b), -1.0, 1.0)) / max(length(c), 1e-5));
}
// is a light seen that way (slopes), so large?
float seenAt(vec2 way, vec4 gap, vec2 soft) {
  vec2 a = smoothstep(gap.xy - soft, gap.xy + soft, way);
  vec2 b = smoothstep(gap.zw - soft, gap.zw + soft, way);
  return a.x * a.y * (1.0 - b.x) * (1.0 - b.y);
}
float lampSeen(vec4 lamp, vec3 half1, vec3 q, vec4 gap, float y0, float row, float depth, float behind) {
  vec3 l = (caseM * vec4(lamp.xyz, 1.0)).xyz;
  float h = length(mat3(caseM) * half1);
  l.x = clamp(q.x, l.x - h, l.x + h);
  vec3 d = l - q;
  if (d.z < 0.5) return 0.0;
  vec2 way = d.xy / d.z;
  if (behind > 0.0) gap.y = mix(gap.y, max(gap.y, (y0 + standing(q.x + way.x * depth, row, 0.25 * depth) - q.y) / max(depth, 0.15)), behind);
  float r = lamp.w * length(caseM[0].xyz);
  return seenAt(way, gap, vec2(0.06 + (r + 0.5 * h) / d.z * 0.5, 0.03 + r / d.z));
}
vec4 caseSees(vec3 p, vec3 N) {
  vec3 q = (caseM * vec4(p, 1.0)).xyz;
  vec3 n = normalize(mat3(caseM) * N);
  q += n * 0.07;
  float zo = caseBox.z;
  float at = caseFrom + (caseRow.x - q.y) / caseRow.y;
  // (the frame round them: the light fades along its posts, and little of the lamp gets round to its front)
  float lit = 1.0 - smoothstep(0.3, 1.0, abs((caseOwn < 0.0 ? max(at - 0.5, 0.0) : caseOwn) - caseFocus));
  vec4 much = vec4(mix(caseShade, 1.0, lit));
  much.z = 1.0;
  lampAt = flameP[1].xyz + caseOut * caseHeld + caseUp * caseLift;
  lampLit = 0.8 * lit;
  if (q.z > zo || q.x < caseBox.x - 0.4 || q.x > caseBox.y + 0.4 || q.y > caseRow.x) return much;
  float row = floor(at);
  // (from shelf to shelf it is handed over in the middle of the way)
  float own = caseOwn < 0.0 ? row : caseOwn;
  lampLit = 1.0 - smoothstep(0.22, 0.86, abs(own - caseFocus));
  much.xyw = vec3(mix(caseShade, 1.0, lampLit));
  lampAt = flameP[1].xyz + caseOut - caseUp * (own - caseFocus);
  float y0 = caseRow.x - (row - caseFrom + 1.0) * caseRow.y;
  float y1 = y0 + caseRow.y;
  y1 = row > 0.5 && y1 < caseTop - 0.05 ? y1 - caseRow.z : min(y1, caseTop); // (is there a board over it?)
  row = min(row, caseRow.w);
  if (q.y > y1) return much; // (a board's own rounded edge)
  float dz = max(zo - q.z, 0.12);
  vec4 gap = (vec4(caseBox.x, y0, caseBox.y, y1) - q.xyxy) / dz;
  // past what stands in front of it
  float depth = caseBox.w - q.z;
  float behind = smoothstep(0.9, 1.9, depth); // (a round back's own sides aren't behind it)
  vec4 g = gap;
  if (behind > 0.0) {
    float h = standing(q.x, row, 0.6 * depth);
    g.y = mix(g.y, max(g.y, (y0 + h - q.y) / max(depth, 0.15)), behind);
  }
  // only what lies before the surface
  if (n.x > 0.001) g.x = max(g.x, -n.z / n.x);
  else if (n.x < -0.001) g.z = min(g.z, -n.z / n.x);
  if (n.y > 0.001) g.y = max(g.y, -n.z / n.y);
  else if (n.y < -0.001) g.w = min(g.w, -n.z / n.y);
  float open = 0.0;
  if (g.z > g.x && g.w > g.y) {
    vec3 a = normalize(vec3(g.xy, 1.0));
    vec3 b = normalize(vec3(g.zy, 1.0));
    vec3 c = normalize(vec3(g.zw, 1.0));
    vec3 e = normalize(vec3(g.xw, 1.0));
    open = abs(dot(n, sideOf(a, b) + sideOf(b, c) + sideOf(c, e) + sideOf(e, a))) / 6.2831853;
  }
  vec4 vis = vec4(0.09 + 0.91 * open, 0.0, 0.0, 0.0); // (and what the boards give each other)
  vec3 k = mat3(caseM) * keyDir;
  if (k.z > 0.0) {
    vec2 way = k.xy / k.z;
    vec4 u = gap;
    if (behind > 0.0) u.y = mix(u.y, max(u.y, (y0 + standing(q.x + way.x * depth, row, 0.5 * depth) - q.y) / max(depth, 0.15)), behind);
    vis.y = seenAt(way, u, vec2(0.34));
  }
  if (flameC[1].x > 0.0) vis.z = lampSeen(vec4(lampAt, flameP[1].w), tube, q, gap, y0, row, depth, behind);
  if (flameC[0].x > 0.0) vis.w = lampSeen(flameP[0], vec3(0.0), q, gap, y0, row, depth, behind);
  return vis * much;
}
`;
