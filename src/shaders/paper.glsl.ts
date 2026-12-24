import * as THREE from 'three';

export interface PaperShaderUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  uFrontMap: THREE.IUniform<THREE.Texture>;
  uHasFront: THREE.IUniform<number>;
  uBackMap: THREE.IUniform<THREE.Texture>;
  uHasBack: THREE.IUniform<number>;
  uFlipU: THREE.IUniform<number>;
  uTint: THREE.IUniform<THREE.Color>;
  uGrain: THREE.IUniform<number>;
  uLaidLines: THREE.IUniform<number>;
  uAge: THREE.IUniform<number>;
  uSeed: THREE.IUniform<number>;
  uPageIndex: THREE.IUniform<number>;
  uShineThrough: THREE.IUniform<number>;
  uDarkPages: THREE.IUniform<number>;
  uLightColor: THREE.IUniform<THREE.Color>;
  uLightDir: THREE.IUniform<THREE.Vector3>;
  uAmbientColor: THREE.IUniform<THREE.Color>;
  uLightIntensity: THREE.IUniform<number>;
  uIsRightPage: THREE.IUniform<number>;
}

export interface PaperMaterialOptions {
  isRightPage: boolean;
  side?: THREE.Side;
  flipU?: boolean;
  polygonOffset?: boolean;
  seed?: number;
  pageIndex?: number;
}

let sharedFallbackTexture: THREE.DataTexture | null = null;

export function getPaperFallbackTexture(): THREE.DataTexture {
  if (!sharedFallbackTexture) {
    const data = new Uint8Array([246, 240, 226, 255]);
    const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    sharedFallbackTexture = tex;
  }
  return sharedFallbackTexture;
}

const VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorldNormal;

void main() {
  vUv = uv;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D uFrontMap;
uniform float uHasFront;
uniform sampler2D uBackMap;
uniform float uHasBack;
uniform float uFlipU;
uniform vec3 uTint;
uniform float uGrain;
uniform float uLaidLines;
uniform float uAge;
uniform float uSeed;
uniform float uPageIndex;
uniform float uShineThrough;
uniform float uDarkPages;
uniform vec3 uLightColor;
uniform vec3 uLightDir;
uniform vec3 uAmbientColor;
uniform float uLightIntensity;
uniform float uIsRightPage;

varying vec2 vUv;
varying vec3 vWorldNormal;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 3; i++) {
    v += amp * valueNoise(p);
    p *= 2.07;
    amp *= 0.5;
  }
  return v;
}

vec3 srgbToLinear(vec3 c) {
  return pow(max(c, vec3(0.0)), vec3(2.2));
}

void main() {
  vec2 uv = vec2(mix(vUv.x, 1.0 - vUv.x, uFlipU), vUv.y);
  float spineDist = uIsRightPage > 0.5 ? uv.x : (1.0 - uv.x);

  // Sample front page (in sRGB)
  vec3 frontSrgb = uHasFront > 0.5 ? texture2D(uFrontMap, uv).rgb : vec3(0.965, 0.941, 0.886);
  float frontLuma = dot(frontSrgb, vec3(0.299, 0.587, 0.114));

  // Procedural paper fiber grain & laid lines
  vec2 seedOffset = vec2(uSeed * 19.7 + uPageIndex * 3.13, uSeed * 43.1 + uPageIndex * 7.19);
  float fineGrain = (valueNoise(uv * vec2(260.0, 340.0) + seedOffset) - 0.5) * 2.0;
  float coarseFiber = (fbm(uv * vec2(42.0, 56.0) + seedOffset * 0.3) - 0.5) * 2.0;
  float grainDelta = (fineGrain * 0.65 + coarseFiber * 0.35) * uGrain * 0.06;

  float laidHoriz = (sin(uv.y * 540.0) * 0.5 + 0.5) - 0.5;
  float chainVert = smoothstep(0.94, 1.0, cos(uv.x * 50.0));
  float laidDelta = (laidHoriz * 0.024 + chainVert * 0.022) * uLaidLines;

  // Deterministic aging: edge browning, foxing spots, corner thumb wear
  float edgeX = min(uv.x, 1.0 - uv.x);
  float edgeY = min(uv.y, 1.0 - uv.y);
  float minEdge = min(edgeX, edgeY);
  float outerEdgeBias = smoothstep(0.4, 1.0, spineDist);
  float edgeYellow = (1.0 - smoothstep(0.0, 0.22, minEdge)) * (0.65 + 0.35 * outerEdgeBias);

  float foxingField = fbm(uv * vec2(18.0, 24.0) + seedOffset * 0.7) *
                      valueNoise(uv * vec2(65.0, 88.0) + seedOffset * 1.3);
  float foxing = smoothstep(0.46, 0.72, foxingField);

  // Lower-outer corner thumb smudge
  vec2 thumbCorner = vec2(uIsRightPage > 0.5 ? 0.96 : 0.04, 0.06);
  float thumbWear = 1.0 - smoothstep(0.02, 0.24, length((uv - thumbCorner) * vec2(1.0, 1.3)));

  // Back-page shine-through (horizontally mirrored reverse side of the leaf)
  float backInk = 0.0;
  if (uHasBack > 0.5 && uShineThrough > 0.001) {
    vec2 backUv = vec2(1.0 - uv.x, uv.y);
    vec3 backSrgb = texture2D(uBackMap, backUv).rgb;
    float backLuma = dot(backSrgb, vec3(0.299, 0.587, 0.114));
    backInk = clamp(1.0 - backLuma, 0.0, 1.0);
  }

  vec3 baseColor;

  if (uDarkPages > 0.5) {
    // Cozy warm dark-charcoal reading page with soft cream ink
    float ink = clamp((0.92 - frontLuma) / 0.85, 0.0, 1.0);
    vec3 darkPaper = vec3(0.026, 0.023, 0.019) + vec3(grainDelta * 0.18 + laidDelta * 0.14);
    darkPaper = mix(darkPaper, vec3(0.036, 0.028, 0.020), (edgeYellow * 0.45 + thumbWear * 0.3) * uAge);
    vec3 creamInk = vec3(0.74, 0.68, 0.57);
    baseColor = mix(darkPaper, creamInk, pow(ink, 0.88));
    // Subtle reverse-page ghosting on dark pages
    baseColor += vec3(0.028, 0.024, 0.019) * backInk * uShineThrough * 0.65;
  } else {
    vec3 frontLin = srgbToLinear(frontSrgb);
    baseColor = frontLin * uTint;

    // Apply paper grain and laid lines
    baseColor += vec3(grainDelta + laidDelta);

    // Apply aging: warm sepia edge browning, foxing speckles, thumb wear
    vec3 sepiaEdge = vec3(0.48, 0.34, 0.17);
    vec3 foxColor = vec3(0.42, 0.25, 0.12);
    vec3 thumbColor = vec3(0.38, 0.31, 0.22);
    baseColor = mix(baseColor, baseColor * sepiaEdge * 1.45, edgeYellow * uAge * 0.58);
    baseColor = mix(baseColor, foxColor, foxing * uAge * 0.36);
    baseColor = mix(baseColor, baseColor * thumbColor * 1.65, thumbWear * uAge * 0.32);

    // Apply back-page shine-through
    baseColor = mix(baseColor, baseColor * vec3(0.64, 0.62, 0.59), backInk * uShineThrough * 0.52);
  }

  // Soft center-fold gutter crease shadow
  float gutterShadow = 0.72 + 0.28 * smoothstep(0.0, 0.17, spineDist);

  // Directional warm lighting response
  vec3 N = normalize(vWorldNormal);
  if (!gl_FrontFacing) {
    N = -N;
  }
  vec3 L = normalize(uLightDir);
  float ndl = max(dot(N, L), 0.0);

  vec3 lightAccum = uAmbientColor + uLightColor * (0.44 + 0.56 * ndl) * uLightIntensity;
  // Keep lighting balanced for readability across bright daylight & cozy candle modes
  vec3 litColor = baseColor * lightAccum * gutterShadow;

  gl_FragColor = vec4(max(litColor, vec3(0.0)), 1.0);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export type PaperShaderMaterial = THREE.ShaderMaterial & {
  uniforms: PaperShaderUniforms;
};

/**
 * Creates a custom GLSL ShaderMaterial for book pages supporting paper stock presets,
 * procedural aging/foxing, laid lines, reverse-page shine-through, dark reading mode,
 * gutter crease shading, and dynamic scene lighting.
 */
export function createPaperMaterial(options: PaperMaterialOptions): PaperShaderMaterial {
  const fallback = getPaperFallbackTexture();
  const uniforms: PaperShaderUniforms = {
    uFrontMap: { value: fallback },
    uHasFront: { value: 0 },
    uBackMap: { value: fallback },
    uHasBack: { value: 0 },
    uFlipU: { value: options.flipU ? 1 : 0 },
    uTint: { value: new THREE.Color('#f7f1e3') },
    uGrain: { value: 0.35 },
    uLaidLines: { value: 0.0 },
    uAge: { value: 0.12 },
    uSeed: { value: options.seed ?? 0.42 },
    uPageIndex: { value: options.pageIndex ?? 1 },
    uShineThrough: { value: 0.18 },
    uDarkPages: { value: 0 },
    uLightColor: { value: new THREE.Color('#fff3de') },
    uLightDir: { value: new THREE.Vector3(0.38, 0.62, 0.68).normalize() },
    uAmbientColor: { value: new THREE.Color('#6b6358') },
    uLightIntensity: { value: 0.95 },
    uIsRightPage: { value: options.isRightPage ? 1 : 0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    side: options.side ?? THREE.FrontSide,
    polygonOffset: options.polygonOffset ?? false,
    polygonOffsetFactor: options.polygonOffset ? 1 : 0,
    polygonOffsetUnits: options.polygonOffset ? 1 : 0,
  }) as PaperShaderMaterial;

  return material;
}
