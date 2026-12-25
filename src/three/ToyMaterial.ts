/**
 * ToyMaterial - one lighting model for a whole game: painted-toy light. Two tones with a soft, coloured edge between
 * them, a shadow that is a hue, sky and ground bounce, a clean plastic highlight, a rim off the sky, and distance haze
 * that takes the sun's colour toward the sun.
 *
 * Every material shares one {@link Atmosphere}, so a change of the hour is a change of one object.
 * Works on plain, instanced and skinned meshes. A geometry may carry:
 *   color (rgb)  · surf (vec4: gloss, glow, occlusion, skin) - see {@link Sculpt}, which writes both.
 * `albedo` is GLSL that may change `col`, `gloss`, `glow`, `ao`, `N` before the light falls on them, so a
 * wall's windows or a road's paint are a few lines and not another material.
 */
import * as THREE from 'three';

type U<T> = { value: T };

/**
 * THE GRAIN: `hash12` of every whole number pair from 0 to 255, worked out once. `vnoise` reads it with one look where it
 * used to work out four hashes for every octave of every pixel, and gets the same numbers.
 */
let grain: THREE.DataTexture | null = null;
function grainSheet(): THREE.DataTexture {
  if (grain) return grain;
  const N = 256, d = new Uint16Array(N * N), fr = (v: number): number => v - Math.floor(v);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let a = fr(x * 0.1031), b = fr(y * 0.1031), c = a; const k = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33); a += k; b += k; c += k;
    d[y * N + x] = THREE.DataUtils.toHalfFloat(fr((a + b) * c));
  }
  grain = new THREE.DataTexture(d, N, N, THREE.RedFormat, THREE.HalfFloatType, THREE.UVMapping, THREE.RepeatWrapping, THREE.RepeatWrapping, THREE.LinearFilter, THREE.LinearFilter);
  grain.needsUpdate = true; return grain;
}

export class Atmosphere {
  readonly u = {
    aSunDir: { value: new THREE.Vector3(-0.5, 0.7, 0.5).normalize() } as U<THREE.Vector3>,
    aSun: { value: new THREE.Color(1.06, 0.9, 0.68) } as U<THREE.Color>,
    /** what fills a shadow from above, and from below */
    aSky: { value: new THREE.Color(0.33, 0.36, 0.68) } as U<THREE.Color>,
    aGround: { value: new THREE.Color(0.36, 0.25, 0.32) } as U<THREE.Color>,
    /** the thin warm band where light turns to shadow */
    aEdge: { value: new THREE.Color(0.9, 0.28, 0.12) } as U<THREE.Color>,
    aHaze: { value: new THREE.Color(0.72, 0.82, 0.98) } as U<THREE.Color>,
    aHazeSun: { value: new THREE.Color(1.1, 0.88, 0.66) } as U<THREE.Color>,
    /** haze: density by distance, where it begins, the most of it, and how fast it thins with height */
    aHazeK: { value: new THREE.Vector4(0.0046, 30, 0.86, 0.012) } as U<THREE.Vector4>,
    aTime: { value: 0 } as U<number>,
    /** THE PEEPHOLE: who must be seen (xyz) and how wide a hole is cut in what stands before them (w, 0 = none) */
    aPeep: { value: new THREE.Vector4(0, 0, 0, 0) } as U<THREE.Vector4>,
    /** 0 by day, 1 at night: windows, lamps and signs read it */
    aNight: { value: 0 } as U<number>,
    aGrain: { value: grainSheet() } as U<THREE.Texture>,
  };
  set(v: Partial<{ sunDir: THREE.Vector3; sun: THREE.Color; sky: THREE.Color; ground: THREE.Color; edge: THREE.Color; haze: THREE.Color; hazeSun: THREE.Color; night: number }>): this {
    if (v.sunDir) this.u.aSunDir.value.copy(v.sunDir).normalize();
    if (v.sun) this.u.aSun.value.copy(v.sun);
    if (v.sky) this.u.aSky.value.copy(v.sky);
    if (v.ground) this.u.aGround.value.copy(v.ground);
    if (v.edge) this.u.aEdge.value.copy(v.edge);
    if (v.haze) this.u.aHaze.value.copy(v.haze);
    if (v.hazeSun) this.u.aHazeSun.value.copy(v.hazeSun);
    if (v.night !== undefined) this.u.aNight.value = v.night;
    return this;
  }
}

/** GLSL: the declarations, and `toyHaze`, for any other shader that wants to stand in the same air */
/** cuts the peephole at `vP`, where a point is seen (GLSL, for a material with `defines.PEEP`) */
const PEEPHOLE = /* glsl */ `#ifdef PEEP
    // a hole is cut in whatever stands between the eye and the one who must be seen
    if (aPeep.w > 0.0) {
      vec3 ax = aPeep.xyz - cameraPosition; float L = length(ax); ax /= L;
      float t = dot(vP - cameraPosition, ax);
      if (t < L - aPeep.w * 0.6) {
        float r = length(vP - cameraPosition - ax * t) / (aPeep.w * (0.35 + 0.65 * t / L));
        if (smoothstep(0.62, 1.0, r) * 1.02 < bayer4(gl_FragCoord.xy)) discard;
      }
    }
  #endif
`;
export const ATMOS_PARS = /* glsl */ `
uniform vec3 aSunDir, aSun, aSky, aGround, aEdge, aHaze, aHazeSun;
uniform vec4 aHazeK, aPeep;
uniform float aTime, aNight;
uniform sampler2D aGrain;
vec3 toyHaze(vec3 col, vec3 wpos) {
  vec3 ray = wpos - cameraPosition;
  float d = length(ray);
  float f = 1.0 - exp(-max(0.0, d - aHazeK.y) * aHazeK.x);
  f *= exp(-max(0.0, wpos.y) * aHazeK.w) * aHazeK.z;
  float s = pow(max(0.0, dot(ray / max(d, 0.001), aSunDir)), 5.0);
  return mix(col, mix(aHaze, aHazeSun, s), f);
}
float bayer4(vec2 p) {
  ivec2 q = ivec2(mod(p, 4.0));
  int i = q.x + q.y * 4;
  int m[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
  return (float(m[i]) + 0.5) / 16.0;
}
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float hash13(vec3 p3) { p3 = fract(p3 * .1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return textureLod(aGrain, (i + f + 0.5) / 256.0, 0.0).x;
}
float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
`;

const VERT = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
#include <shadowmap_pars_vertex>
varying vec3 vCol; varying vec4 vSurf; varying vec3 vN; varying vec3 vW; varying vec3 vL; varying float vLift;
#ifdef HAS_COLOR
attribute vec3 color;
#endif
#ifdef HAS_SURF
attribute vec4 surf;
#endif
uniform vec3 uColor; uniform vec4 uSurf;
#ifdef USE_UV2D
varying vec2 vUv2;
#endif
//VERT_PARS
void main() {
  vCol = uColor; vSurf = uSurf;
  #ifdef HAS_COLOR
    vCol *= color;
  #endif
  #ifdef HAS_SURF
    vSurf = surf;
  #endif
  #ifdef USE_INSTANCING_COLOR
    vCol *= instanceColor.rgb;
  #endif
  #ifdef USE_UV2D
    vUv2 = uv;
  #endif
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  vL = position;
  //VERT_MAIN
  #include <defaultnormal_vertex>
  #include <skinning_vertex>
  #include <project_vertex>
  vec4 worldPosition = vec4( transformed, 1.0 );
  #ifdef USE_INSTANCING
    worldPosition = instanceMatrix * worldPosition;
  #endif
  worldPosition = modelMatrix * worldPosition;
  vW = worldPosition.xyz;
  vN = transformNormalByInverseViewMatrix( transformedNormal, viewMatrix );
  vLift = 0.0;
  // on ground that is not flat (Relief.ts) vW is still the place as the rules know it: what is painted on a thing does not slide as it is lifted
  #if defined( RELIEF ) && ! defined( LEVEL )
    #ifdef USE_SKINNING
      vLift = reliefBody(vW); worldPosition.y += vLift;
    #else
    vLift = reliefAt(worldPosition.xz); worldPosition.y += vLift;
    { vec2 sl = reliefSlope(vW.xz); vN = vec3(vN.x - sl.x * vN.y, vN.y, vN.z - sl.y * vN.y); }
    #endif
  #endif
  #include <shadowmap_vertex>
}`;

const FRAG = /* glsl */ `
#include <common>
#include <packing>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>
varying vec3 vCol; varying vec4 vSurf; varying vec3 vN; varying vec3 vW; varying vec3 vL; varying float vLift;
#ifdef USE_UV2D
varying vec2 vUv2;
#endif
uniform float uFlash; uniform vec3 uFlashCol; uniform float uOpacity; uniform float uRim; uniform float uFade;
${ATMOS_PARS}
//FRAG_PARS
void main() {
  vec3 vP = vec3(vW.x, vW.y + vLift, vW.z);   // where it is seen
  ${PEEPHOLE}  if (uFade < 1.0 && uFade < bayer4(gl_FragCoord.xy)) discard;
  vec3 col = vCol;
  float gloss = vSurf.x, glow = vSurf.y, ao = vSurf.z, skin = vSurf.w;
  vec3 N = normalize(vN) * (gl_FrontFacing ? 1.0 : -1.0);
  vec3 V = normalize(cameraPosition - vP), N0 = N;
  //ALBEDO
  float ndl = dot(N, aSunDir);
  float sh = getShadowMask();
  // two tones: the turn from light to shade is quick, and a little of the form is kept inside the light
  float w = mix(0.10, 0.30, skin);
  float lit = smoothstep(-w * 0.4, w, ndl) * sh;
  float form = 0.80 + 0.20 * clamp(ndl, 0.0, 1.0);
  float band = lit * (1.0 - lit) * 4.0;
  vec3 amb = mix(aGround, aSky, N.y * 0.5 + 0.5) * mix(0.35, 1.0, ao);
  vec3 c = col * (aSun * lit * form * mix(0.72, 1.0, ao) + amb);
  c += col * aEdge * band * mix(0.12, 0.34, skin);
  // plastic: a tight highlight with a clean edge, and the sky lying along the far side of the form
  vec3 H = normalize(aSunDir + V);
  // on skin the highlight lies on the form, not on each moulded scale: broken up by them it reads as dirt
  float sp = pow(max(0.0, dot(normalize(mix(N, N0, skin * 0.8)), H)), mix(12.0, 120.0, gloss));
  c += aSun * smoothstep(mix(0.35, 0.15, skin), mix(0.65, 0.95, skin), sp) * gloss * mix(0.55, 0.40, skin) * lit;
  float fr = pow(1.0 - max(0.0, dot(N, V)), 3.0);
  c += (aSky * 0.9 + aHaze * 0.25) * fr * (0.25 + 0.75 * max(0.0, N.y * 0.6 + 0.4)) * uRim * mix(0.4, 1.0, ao);
  c += aSun * fr * lit * uRim * 0.35;
  c = mix(c, col * (1.0 + glow * 2.4), clamp(glow, 0.0, 1.0));
  c = mix(c, uFlashCol, uFlash);
  c = toyHaze(c, vP);
  //FINAL
  gl_FragColor = vec4(c, uOpacity);
  #include <colorspace_fragment>
}`;

export interface ToyOptions {
  color?: number;
  /** gloss, glow, occlusion, skin: used where the geometry has no `surf` */
  surf?: [number, number, number, number];
  /** the geometry has a `color` / a `surf` attribute / `uv`s the albedo code reads as `vUv2` */
  vertexColor?: boolean; vertexSurf?: boolean; uv?: boolean;
  /** cut away in front of the one who must be seen */
  peep?: boolean;
  rim?: number;
  side?: THREE.Side;
  transparent?: boolean;
  vertPars?: string; vert?: string; fragPars?: string; albedo?: string; final?: string;
  uniforms?: Record<string, THREE.IUniform>;
}

export class ToyMaterial extends THREE.ShaderMaterial {
  constructor(atmos: Atmosphere, o: ToyOptions = {}) {
    const defines: Record<string, string> = {};
    if (o.vertexColor) defines.HAS_COLOR = '';
    if (o.vertexSurf) defines.HAS_SURF = '';
    if (o.uv) defines.USE_UV2D = '';
    if (o.peep) defines.PEEP = '';
    super({
      defines,
      lights: true,
      side: o.side ?? THREE.FrontSide,
      transparent: o.transparent ?? false,
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.lights),
        uColor: { value: new THREE.Color(o.color ?? 0xffffff) },
        uSurf: { value: new THREE.Vector4(...(o.surf ?? [0, 0, 1, 0])) },
        uFlash: { value: 0 }, uFlashCol: { value: new THREE.Color(1.6, 1.3, 1.0) },
        uOpacity: { value: 1 }, uRim: { value: o.rim ?? 0.5 }, uFade: { value: 1 },
        ...atmos.u, ...(o.uniforms ?? {}),
      },
      vertexShader: VERT.replace('//VERT_PARS', o.vertPars ?? '').replace('//VERT_MAIN', o.vert ?? ''),
      fragmentShader: FRAG.replace('//FRAG_PARS', o.fragPars ?? '').replace('//ALBEDO', o.albedo ?? '').replace('//FINAL', o.final ?? ''),
    });
  }
  /** a blow landed: 0 to 1 toward the flash colour */
  get flash(): number { return this.uniforms.uFlash.value as number; }
  set flash(v: number) { this.uniforms.uFlash.value = v; }
  /** 1 whole, 0 gone (screen-door, so it needs no sorting) */
  get fade(): number { return this.uniforms.uFade.value as number; }
  set fade(v: number) { this.uniforms.uFade.value = v; }
}

/** An ink line round a body: its back faces, pushed out by a width that holds on the screen. Skinned and instanced too. */
export function inkMaterial(atmos: Atmosphere, o: { color?: number; width?: number; min?: number; /** cut away with the body it is round (see ToyMaterial's `peep`) */ peep?: boolean } = {}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide, defines: o.peep ? { PEEP: '' } : {},
    uniforms: { ...atmos.u, uInk: { value: new THREE.Color(o.color ?? 0x1c1433) }, uWidth: { value: o.width ?? 0.0022 }, uMin: { value: o.min ?? 0.012 }, uFade: { value: 1 } },
    vertexShader: /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
uniform float uWidth, uMin; varying vec3 vW;
void main() {
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <defaultnormal_vertex>
  #include <skinning_vertex>
  #include <project_vertex>
  vec3 n = -normalize(transformedNormal);   // three turns the normals of a back side round: turn them out again
  // as wide on the screen near and at middle distance; far off it thins away, or small shapes clog to a black blot
  float far = -mvPosition.z; mvPosition.xyz += n * max(uMin, min(far, 42.0) * uWidth) * (1.0 - 0.85 * smoothstep(48.0, 130.0, far));
  vW = (inverse(viewMatrix) * mvPosition).xyz;
  gl_Position = projectionMatrix * mvPosition;
}`,
    fragmentShader: /* glsl */ `
#include <common>
uniform vec3 uInk; uniform float uFade; varying vec3 vW;
${ATMOS_PARS}
void main() {
  vec3 vP = vW;
  ${PEEPHOLE}
  if (uFade < 1.0 && uFade < bayer4(gl_FragCoord.xy)) discard;
  gl_FragColor = vec4(toyHaze(uInk, vW), 1.0);
  #include <colorspace_fragment>
}`,
  });
}
