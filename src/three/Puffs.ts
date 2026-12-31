/**
 * Puffs - particles that cost nothing once they are thrown: each is written once, and the graphics card works out
 * where it is from then on (start, speed, drag, gravity, age). Tens of thousands, one draw call, no work a frame.
 *
 * They are DRAWN, not photographed: smoke is a cluster of lit, two-toned balls whose edges are eaten away as they age,
 * a spark is a streak along the way it flies, a pow is a cartoon's burst: a few uneven points, two flat tones, hollowed out as it goes;
 * a hit is a pow with a way to it: drawn out along its speed (which hardly moves it, with a high drag), and open in the middle at once, so it never covers what was struck. Put the mesh in {@link Pipeline.fx}.
 */
import * as THREE from 'three';
import { ATMOS_PARS, type Atmosphere } from './ToyMaterial';
import type { Pipeline } from './Pipeline';

export type PuffKind = 'smoke' | 'spark' | 'ember' | 'ring' | 'star' | 'drop' | 'scrap' | 'pow' | 'hit';
const KIND: Record<PuffKind, number> = { smoke: 0, spark: 1, ember: 2, ring: 3, star: 4, drop: 5, scrap: 6, pow: 7, hit: 8 };
export interface Puff {
  kind: PuffKind; x: number; y: number; z: number; vx?: number; vy?: number; vz?: number;
  life: number; size: number; grow?: number; color: number; bright?: number; drag?: number; gravity?: number; delay?: number;
}

export class Puffs {
  readonly mesh: THREE.Mesh; readonly capacity: number;
  private geo: THREE.InstancedBufferGeometry; private a: Record<'p0' | 'v0' | 'c0' | 's0' | 'k0', THREE.InstancedBufferAttribute>;
  private next = 0; private high = 0; private c = new THREE.Color(); private lo = 1e9; private hi = -1; private wrap = false;
  private u: Record<string, THREE.IUniform>;
  time = 0;

  constructor(atmos: Atmosphere, pipe: Pipeline, capacity = 12000) {
    this.capacity = capacity;
    const g = new THREE.InstancedBufferGeometry(); this.geo = g;
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    const at = (): THREE.InstancedBufferAttribute => { const b = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4); b.setUsage(THREE.DynamicDrawUsage); return b; };
    this.a = { p0: at(), v0: at(), c0: at(), s0: at(), k0: at() };
    for (const n in this.a) g.setAttribute(n, this.a[n as 'p0']);
    g.instanceCount = 0;
    this.u = { ...atmos.u, ...pipe.depth, uNow: { value: 0 } };
    const m = new THREE.ShaderMaterial({
      transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
      uniforms: this.u,
      vertexShader: /* glsl */ `
attribute vec4 p0, v0, c0, s0, k0;   // place+birth · speed+life · colour+bright · size,grow,drag,gravity · kind,seed
uniform float uNow; varying vec2 vQ; varying vec4 vC; varying vec4 vK; varying float vZ; varying vec3 vW2; varying float vSize;
vec2 pivot;      // (on ground that is not flat: Relief.ts)
void main() {
  float t = uNow - p0.w, life = v0.w, a = t / life;
  vQ = position.xy; vC = c0; vK = vec4(k0.x, k0.y, a, 0.0); vZ = 0.0; vW2 = vec3(0.0); vSize = 1.0;
  if (a < 0.0 || a >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float dr = max(s0.z, 0.001), e = exp(-dr * t);
  vec3 p = p0.xyz + v0.xyz * (1.0 - e) / dr - vec3(0.0, 0.5 * s0.w * t * t, 0.0);
  vec3 vel = v0.xyz * e - vec3(0.0, s0.w * t, 0.0);
  float kind = k0.x, grow = 1.0 - pow(1.0 - a, 3.0);
  float size = s0.x * mix(1.0, s0.y, grow);
  if (kind < 0.5) size *= smoothstep(0.0, 0.08, a) * 0.6 + 0.4;
  if (p.y < 0.1 && kind > 4.5) p.y = 0.1;
  vec4 mv;
  if (kind > 2.5 && kind < 3.5) { mv = viewMatrix * vec4(p + vec3(position.x, 0.0, position.y) * size, 1.0); pivot = p.xz + position.xy * size; }      // flat on the ground: it lies over it
  else {
    pivot = p.xz;                                      // a card that faces the eye is stiff, or beside a cliff a corner of it is drawn up into a spike
    mv = viewMatrix * vec4(p, 1.0);
    if ((kind > 0.5 && kind < 1.5) || (kind > 4.5 && kind < 5.5)) {
      vec3 vv = (viewMatrix * vec4(vel, 0.0)).xyz; float sp = length(vv.xy);
      vec2 d = sp > 0.01 ? vv.xy / sp : vec2(0.0, 1.0);
      float len = size * (kind < 1.5 ? 1.0 + min(sp * 0.09, 7.0) : 1.0 + min(sp * 0.04, 2.0)), w = size * (1.0 - a * 0.7);
      mv.xy += d * position.y * len + vec2(-d.y, d.x) * position.x * w;
    } else if (kind > 7.5) {
      vec3 vv = (viewMatrix * vec4(v0.xyz, 0.0)).xyz; float sp = length(vv.xy); vec2 d = sp > 0.01 ? vv.xy / sp : vec2(0.0, 1.0);
      mv.xy += (d * (position.y + 0.25) * 1.5 + vec2(-d.y, d.x) * position.x * 0.78) * size;
    } else {
      float r = k0.y * 6.283 + (kind > 6.5 ? 0.0 : kind > 5.5 ? t * 7.0 * (k0.y - 0.5) : t * (k0.y - 0.5) * 0.8);
      vec2 q = position.xy; if (kind > 5.5 && kind < 6.5) q.y *= cos(t * 9.0 + k0.y * 20.0);
      mv.xy += mat2(cos(r), sin(r), -sin(r), cos(r)) * q * size;
      vQ = position.xy;
      vK.w = r;
    }
  }
  vZ = -mv.z; vW2 = p; vSize = size;
  gl_Position = projectionMatrix * mv;
}`,
      fragmentShader: /* glsl */ `
varying vec2 vQ; varying vec4 vC; varying vec4 vK; varying float vZ; varying vec3 vW2; varying float vSize;
uniform sampler2D tDepth; uniform vec2 uNearFar, uRes;
${ATMOS_PARS}
void main() {
  float d = texture2D(tDepth, gl_FragCoord.xy / uRes).x;
  float sz = uNearFar.x * uNearFar.y / (uNearFar.y - d * (uNearFar.y - uNearFar.x)), gap = sz - vZ;
  float kind = vK.x, seed = vK.y, a = vK.z; vec3 col = vC.rgb; float r = length(vQ);
  if (kind < 0.5) {
    // smoke: a ball made of balls, eaten from its edges
    if (r > 1.0 || gap < -vSize * 1.2) discard;          // off the ball, or all of it behind something
    if (0.94 - r - a * a * 0.62 < -0.12) discard;         // eaten already, whatever the noise says
    float close = smoothstep(0.85, 0.30, vSize / max(vZ, 0.01)); if (close < 0.01) discard;      // one that has blown up against the eye would be the whole picture: it is gone before it is
    float ca = cos(vK.w), sa = sin(vK.w); vec2 q = mat2(ca, sa, -sa, ca) * vQ;
    float n = fbm(q * 1.9 + seed * 71.0 + a * 0.5);
    float edge = 0.94 - r - n * 0.42 - a * a * 0.62;
    // dust never hides the one who must be seen: between the eye and them it thins to a veil, and a veil has no edge (so thin that forty of them, one behind another, still are one)
    float veil = 0.0;
    if (aPeep.w > 0.0) {
      vec3 ax = aPeep.xyz - cameraPosition; float L = length(ax); ax /= L; vec3 rel = vW2 - cameraPosition; float t = dot(rel, ax);
      float side = length(rel - ax * t) / (aPeep.w * 1.5 + vSize);
      veil = (1.0 - smoothstep(0.55, 1.1, side)) * smoothstep(L + aPeep.w * 0.3, L - aPeep.w * 0.4, t);
    }
    float al = smoothstep(0.0, 0.07 + 0.75 * veil, edge + 0.12) * (1.0 - 0.94 * veil) * close;
    // it meets the ground as the ball it stands for, with a ragged hem, not as a card cut straight across
    al *= smoothstep(0.0, 0.08 + vSize * 0.10, gap + vSize * (0.75 * sqrt(max(0.0, 1.0 - r * r)) + (n - 0.5) * 0.9 - 0.28));
    if (al < 0.01) discard;
    float bump = fbm(q * 2.6 + seed * 31.0) - 0.45;
    vec3 N = normalize(vec3(vQ + vec2(dFdx(bump), dFdy(bump)) * 0.0 + q * bump * 0.9, sqrt(max(0.05, 1.0 - r * r))));
    vec3 S = (viewMatrix * vec4(aSunDir, 0.0)).xyz;
    float lit = smoothstep(-0.05, 0.28, dot(N, S) + bump * 0.55);
    vec3 up = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
    vec3 c = col * (aSun * lit * 0.74 + mix(aGround, aSky, dot(N, up) * 0.5 + 0.5) * 1.0) + col * aEdge * lit * (1.0 - lit) * 0.7;
    c = toyHaze(mix(c, col * 3.0, clamp(vC.a, 0.0, 1.0) * (1.0 - smoothstep(0.0, 0.4, a))), vW2);
    gl_FragColor = vec4(c * al, al); return;
  }
  if (gap < (kind > 6.5 ? -vSize * 0.75 : 0.0) && !(kind > 2.5 && kind < 3.5)) discard;      // (a burst stands in front of what was struck)
  float br = vC.a, in1 = smoothstep(0.0, 0.06, a);
  if (kind < 1.5) { float k = max(0.0, 1.0 - abs(vQ.x)) * max(0.0, 1.0 - abs(vQ.y)); k = smoothstep(0.0, 0.35, k) * in1; gl_FragColor = vec4(mix(col, vec3(1.0, 0.95, 0.8), k * 0.5) * br * k, k * 0.35); return; }
  if (kind < 2.5) { float k = smoothstep(1.0, 0.0, r) * (1.0 - a) * in1; gl_FragColor = vec4(col * br * k * k, 0.0); return; }
  if (kind < 3.5) { if (gap < -0.8) discard; float w = 0.16 * (1.0 - a) + 0.015; float k = smoothstep(w, 0.0, abs(r - 0.92 + w * 0.5)) * (1.0 - a) * in1; gl_FragColor = vec4(col * br * k, k * 0.3); return; }
  if (kind < 4.5) { float an = atan(vQ.y, vQ.x) + seed * 6.0; float sp = pow(abs(cos(an * 2.5)), 6.0) * 0.75 + 0.25; float k = smoothstep(sp, sp * 0.3, r * (0.7 + a)) * (1.0 - a) * smoothstep(0.0, 0.2, a); gl_FragColor = vec4(col * br * k, k * 0.4); return; }
  if (kind < 5.5) { float k = smoothstep(1.0, 0.75, r); if (k < 0.01) discard; vec3 c = col * (aSky * 0.9 + aSun * 0.5) + smoothstep(0.55, 0.2, length(vQ - vec2(-0.3, 0.35))) * 0.8; gl_FragColor = vec4(c * k, k) * (1.0 - a * a); return; }
  if (kind > 7.5) {
    // the same with one long point before it, and hollowed from behind: by its third picture whoever was struck is seen through it
    vec2 q = vQ + vec2(0.0, 0.25); float rr = length(q), an = (atan(q.x, q.y) / 6.2832 + 0.5) * 7.0, i = floor(an), f = abs(fract(an) - 0.5) * 2.0, fore = smoothstep(0.2, 1.0, q.y / max(rr, 0.001));
    float tall = 0.52 + 0.20 * fract(sin(i * 12.9 + seed * 78.2) * 43758.5) + 0.58 * fore * fore, open = 0.5 + 0.5 * smoothstep(0.0, 0.22, a), w = max(fwidth(rr), 0.008);
    float edge = mix(tall, 0.34, pow(f, 0.7)) * open, hole = smoothstep(0.16, 1.0, a) * tall * 1.02;
    float al = smoothstep(edge + w, edge - w, rr) * smoothstep(hole - w, hole + w, rr) * smoothstep(0.0, 0.12, a); if (al < 0.01) discard;
    float in3 = smoothstep(edge * 0.58 + w, edge * 0.58 - w, rr), ln = smoothstep(edge * 0.86 - w, edge * 0.86 + w, rr);      // (an inked edge: it must be read on a pale street and on a dark one)
    gl_FragColor = vec4(mix(mix(col, mix(col, vec3(1.0, 0.95, 0.82), 0.85), in3) * br, vec3(0.020, 0.012, 0.045), ln) * al, al * 0.97); return;
  }
  if (kind > 6.5) {
    // the points: seven, no two alike; it opens in its first moments and is then eaten from the middle out
    float an = (atan(vQ.y, vQ.x) / 6.2832 + 0.5) * 7.0, i = floor(an), f = abs(fract(an) - 0.5) * 2.0, tall = 0.72 + 0.28 * fract(sin(i * 12.9 + seed * 78.2) * 43758.5);
    float open = 0.45 + 0.55 * smoothstep(0.0, 0.18, a), edge = mix(tall, 0.40, pow(f, 0.75)) * open, w = max(fwidth(r), 0.008), hole = smoothstep(0.30, 1.0, a) * tall * 0.95;
    float al = smoothstep(edge + w, edge - w, r) * smoothstep(hole - w, hole + w, r) * smoothstep(0.0, 0.10, a); if (al < 0.01) discard;
    float in2 = smoothstep(edge * 0.62 + w, edge * 0.62 - w, r); vec3 c = mix(col, mix(col, vec3(1.0, 0.95, 0.82), 0.75), in2);
    gl_FragColor = vec4(c * br * al, al * 0.96); return;
  }
  if (max(abs(vQ.x), abs(vQ.y)) > 0.8) discard;
  float al = 1.0 - smoothstep(0.8, 1.0, a);
  gl_FragColor = vec4(col * (aSun * 0.75 + aSky * 0.7) * al, al);
}`,
    });
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 2;
    pipe.fx.add(this.mesh); // (it is drawn with the effects, over the scene: a game that adds it itself does no harm)
  }
  add(p: Puff): void {
    const i = this.next; this.next++; if (this.next >= this.capacity) { this.next = 0; this.wrap = true; }
    this.high = Math.max(this.high, i + 1); this.lo = Math.min(this.lo, i); this.hi = Math.max(this.hi, i);
    this.c.setHex(p.color);
    this.a.p0.setXYZW(i, p.x, p.y, p.z, this.time + (p.delay ?? 0));
    this.a.v0.setXYZW(i, p.vx ?? 0, p.vy ?? 0, p.vz ?? 0, p.life);
    this.a.c0.setXYZW(i, this.c.r, this.c.g, this.c.b, p.bright ?? (p.kind === 'smoke' ? 0 : 1));
    this.a.s0.setXYZW(i, p.size, p.grow ?? 1, p.drag ?? 2, p.gravity ?? 0);
    this.a.k0.setXYZW(i, KIND[p.kind], Math.random(), 0, 0);
  }
  update(dt: number): void {
    this.time += dt; this.u.uNow.value = this.time;
    if (this.hi >= 0) {
      for (const n in this.a) {
        // three clears the ranges when it has sent them: until then they add up, so a step nobody drew loses nothing
        const b = this.a[n as 'p0'], all = this.wrap || b.updateRanges.length > 24;
        if (all) { b.clearUpdateRanges(); b.addUpdateRange(0, this.capacity * 4); } else b.addUpdateRange(this.lo * 4, (this.hi - this.lo + 1) * 4);
        b.needsUpdate = true;
      }
      this.geo.instanceCount = this.high; this.lo = 1e9; this.hi = -1; this.wrap = false;
    }
  }
  clear(): void { for (let i = 0; i < this.high * 4; i += 4) this.a.p0.array[i + 3] = -1e6; this.lo = 0; this.hi = Math.max(0, this.high - 1); }
}
