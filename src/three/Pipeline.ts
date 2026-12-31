/**
 * Pipeline - from the scene to the picture, in HDR: the scene (MSAA) -> occlusion from its depth -> effects laid over
 * it (`fx`, a second scene that can read the depth: smoke that meets the ground softly) -> bloom -> one last pass that
 * does shafts of light, distance blur, ripples of force, the grade and the edges.
 *
 * Quality is a number, 0 to 2: phones get no occlusion and half-size effects, and nothing else in a game must know.
 */
import * as THREE from 'three';
import type { GpuTimer } from './GpuTimer';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

const VS = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const mat = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>, o: Partial<THREE.ShaderMaterialParameters> = {}): THREE.ShaderMaterial =>
  new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader, uniforms, depthTest: false, depthWrite: false, ...o });

export interface Ripple { x: number; y: number; z: number; t: number; dur: number; size: number; force: number }

export class Pipeline {
  /** effects: drawn after the scene, over it. Materials here output premultiplied colour (alpha 0 = light added) */
  readonly fx = new THREE.Scene();
  /** what an effect's shader may read: the scene's depth, and what it needs to undo it */
  readonly depth = { tDepth: { value: null as THREE.Texture | null }, uNearFar: { value: new THREE.Vector2() }, uRes: { value: new THREE.Vector2() } };
  readonly grade = {
    exposure: 1.0, saturation: 1.08, contrast: 1.06, vignette: 0.22, bloom: 0.4, threshold: 1.25, ao: 1.0, shafts: 0.35,
    /** distance blur: where it begins, where it is whole, and how much (0 = none) */
    blur: new THREE.Vector3(90, 220, 1.0),
    shadowTint: new THREE.Color(0.96, 0.95, 1.06), lightTint: new THREE.Color(1.03, 1.0, 0.96),
    /** the edges close in, toward this colour, by so much (a hurt, a blow) */
    close: 0, closeCol: new THREE.Color(0.12, 0.05, 0.16),
    /** drained of colour, 0 to 1 */
    drain: 0,
    fade: 0,
  };
  readonly sunDir = new THREE.Vector3(0, 1, 0);
  readonly sunCol = new THREE.Color(1, 0.8, 0.5);
  /** set one and every part of the frame is timed: shadows, scene, occlusion, effects, bloom, last */
  timer: GpuTimer | null = null;
  private ripples: Ripple[] = [];
  private rtScene!: THREE.WebGLRenderTarget; private rtAO!: THREE.WebGLRenderTarget; private rtAO2!: THREE.WebGLRenderTarget;
  private rtFx!: THREE.WebGLRenderTarget; private rtMix!: THREE.WebGLRenderTarget;
  private down: THREE.WebGLRenderTarget[] = [];
  private quad = new FullScreenQuad();
  private w = 0; private h = 0;
  private mAO: THREE.ShaderMaterial; private mAOBlur: THREE.ShaderMaterial; private mMix: THREE.ShaderMaterial;
  private mDown: THREE.ShaderMaterial; private mUp: THREE.ShaderMaterial; private mFinal: THREE.ShaderMaterial;
  private v = new THREE.Vector3();

  constructor(readonly renderer: THREE.WebGLRenderer, readonly scene: THREE.Scene, readonly camera: THREE.PerspectiveCamera, private quality: 0 | 1 | 2 = 2) {
    const lin = /* glsl */ `
uniform sampler2D tDepth; uniform vec2 uNearFar;
float viewZ(vec2 uv) { float d = texture2D(tDepth, uv).x; return uNearFar.x * uNearFar.y / (uNearFar.y - d * (uNearFar.y - uNearFar.x)); }`;
    this.mAO = mat(/* glsl */ `
varying vec2 vUv; uniform vec2 uTexel, uTan; uniform float uRadius; ${lin}
// (the depth is read whole pixels at a time: the place is taken to be the middle of the one that was read, or open ground is striped)
vec3 at(vec2 uv) { uv = (floor(uv / uTexel) + 0.5) * uTexel; float z = viewZ(uv); return vec3((uv * 2.0 - 1.0) * uTan * z, -z); }
void main() {
  vec2 c = vUv + uTexel * 0.25; float z = viewZ(c);
  if (z > 160.0) { gl_FragColor = vec4(1.0, z, 0.0, 1.0); return; }
  vec3 p = at(c);
  vec3 r = at(c + vec2(uTexel.x, 0.0)) - p, l = p - at(c - vec2(uTexel.x, 0.0));
  vec3 u = at(c + vec2(0.0, uTexel.y)) - p, d = p - at(c - vec2(0.0, uTexel.y));
  vec3 dx = abs(r.z) < abs(l.z) ? r : l, dy = abs(u.z) < abs(d.z) ? u : d;
  vec3 n = normalize(cross(dx, dy));
  float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float occ = 0.0;
  const int N = 12;
  float rad = uRadius / z;
  for (int i = 0; i < N; i++) {
    float a = (float(i) + ign) * 2.39996, s = sqrt((float(i) + 0.5) / float(N));
    vec2 o = vec2(cos(a), sin(a)) * s * rad / uTan * 0.5;
    vec3 q = at(c + o) - p;
    float len = length(q);
    float fall = max(0.0, 1.0 - len / (uRadius * 1.6));
    occ += max(0.0, dot(q / max(len, 1e-3), n) - 0.12) * fall;
  }
  gl_FragColor = vec4(clamp(1.0 - occ / float(N) * 2.6, 0.0, 1.0), z, 0.0, 1.0);
}`, { ...this.depth, uTexel: { value: new THREE.Vector2() }, uTan: { value: new THREE.Vector2() }, uRadius: { value: 2.2 } });
    // FOUR SMALL PASSES IN ONE PROGRAM, told apart by a number: occlusion smoothed, all laid together, bloom down, bloom up. (How many programs one picture uses has a limit: past about 93, Chrome on a Mac makes some of its
    // drawing setups again in every picture.) Each has every texture, also those it does not read: one left from the last pass could be the very one that is being written
    const four = /* glsl */ `
varying vec2 vUv; uniform int uPass; uniform sampler2D tMap, tAO, tFx; uniform vec2 uTexel; uniform float uAO, uFirst, uThresh;
vec3 s(vec2 o) { vec3 c = texture2D(tMap, vUv + o * uTexel).rgb; if (uFirst > 0.5) { float l = max(c.r, max(c.g, c.b)); c *= smoothstep(uThresh, uThresh + 0.9, l); c /= 1.0 + l * 0.12; } return c; }
void main() {
  if (uPass == 0) {
    vec2 c = texture2D(tAO, vUv).xy; float a = c.x, w = 1.0;
    for (int i = -3; i <= 3; i++) { if (i == 0) continue; vec2 q = texture2D(tAO, vUv + uTexel * float(i)).xy; float k = exp(-abs(q.y - c.y) * 1.4 / (1.0 + c.y * 0.03)); a += q.x * k; w += k; }
    gl_FragColor = vec4(a / w, c.y, 0.0, 1.0);
  } else if (uPass == 1) {
    vec3 c = texture2D(tMap, vUv).rgb;
    float ao = mix(1.0, texture2D(tAO, vUv).x, uAO);
    // the dark of a corner is violet, not black
    c *= mix(vec3(0.34, 0.27, 0.52), vec3(1.0), ao);
    vec4 f = texture2D(tFx, vUv);
    gl_FragColor = vec4(min(c * (1.0 - f.a) + f.rgb, vec3(24.0)), 1.0);
  } else if (uPass == 2) {
    gl_FragColor = vec4((s(vec2(0.0)) * 4.0 + s(vec2(-1.0)) + s(vec2(1.0)) + s(vec2(1.0, -1.0)) + s(vec2(-1.0, 1.0))) / 8.0, 1.0);
  } else {
    gl_FragColor = vec4((s(vec2(-2.0, 0.0)) + s(vec2(2.0, 0.0)) + s(vec2(0.0, 2.0)) + s(vec2(0.0, -2.0)) + 2.0 * (s(vec2(-1.0, 1.0)) + s(vec2(1.0)) + s(vec2(1.0, -1.0)) + s(vec2(-1.0)))) / 12.0 * 0.85, 1.0);
  }
}`, one = (pass: number, o: Partial<THREE.ShaderMaterialParameters> = {}): THREE.ShaderMaterial => mat(four, {
      uPass: { value: pass }, tMap: { value: null }, tAO: { value: null }, tFx: { value: null }, uTexel: { value: new THREE.Vector2() }, uAO: { value: 1 }, uFirst: { value: 0 }, uThresh: { value: 1 } }, o);
    this.mAOBlur = one(0); this.mMix = one(1); this.mDown = one(2); this.mUp = one(3, { blending: THREE.AdditiveBlending, transparent: true });
    this.mFinal = mat(/* glsl */ `
varying vec2 vUv; ${lin}
uniform sampler2D tMap, tBloom, tSoft; uniform vec2 uTexel, uSun; uniform vec3 uSunCol; uniform float uSunK, uAspect;
uniform float uExposure, uSat, uCon, uVig, uBloom, uClose, uDrain, uFade; uniform vec3 uCloseCol, uShTint, uLiTint, uBlur;
uniform vec4 uRip[4]; uniform vec2 uRipK[4];
vec3 curve(vec3 c) {
  // highlights roll off together, so a bright red stays red
  float p = max(c.r, max(c.g, c.b)); const float s = 0.72;
  if (p > s) { float n = 1.0 - (1.0 - s) * (1.0 - s) / (p + 1.0 - 2.0 * s); c *= n / p; float g = 1.0 - 1.0 / (0.16 * (p - n) + 1.0); c = mix(c, vec3(n), g); }
  return c;
}
void main() {
  vec2 uv = vUv;
  for (int i = 0; i < 4; i++) {
    if (uRipK[i].y <= 0.0) continue;
    vec2 d = (uv - uRip[i].xy) * vec2(uAspect, 1.0); float r = length(d);
    float b = 1.0 - smoothstep(0.0, uRipK[i].x, abs(r - uRip[i].z));
    uv -= (d / max(r, 1e-3)) * b * b * uRipK[i].y / vec2(uAspect, 1.0);
  }
  vec3 c = texture2D(tMap, uv).rgb;
  float z = viewZ(uv);
  float far = clamp((z - uBlur.x) / (uBlur.y - uBlur.x), 0.0, 1.0) * uBlur.z;
  if (far > 0.01) c = mix(c, texture2D(tSoft, uv).rgb, far * 0.75);
  c += texture2D(tBloom, uv).rgb * uBloom;
  if (uSunK > 0.001) {
    vec2 st = (uSun - uv) / 14.0; vec2 q = uv; float a = 0.0, k = 1.0;
    q += st * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    for (int i = 0; i < 12; i++) { a += smoothstep(200.0, 420.0, viewZ(clamp(q, 0.001, 0.999))) * k; k *= 0.9; q += st; }
    c += uSunCol * a / 9.0 * uSunK * pow(max(0.0, 1.0 - length((uv - uSun) * vec2(uAspect, 1.0)) * 0.8), 2.0);
  }
  c *= uExposure;
  c = curve(c);
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c *= mix(uShTint, uLiTint, smoothstep(0.05, 0.6, l));
  c = mix(vec3(l), c, uSat * (1.0 - uDrain));
  c = pow(max(c, 0.0), vec3(1.0 / 2.2)); c = mix(vec3(0.5), c, uCon); c = pow(max(c, 0.0), vec3(2.2));
  vec2 e = (vUv - 0.5) * vec2(mix(1.0, uAspect, 0.4), 1.0);
  float rim = smoothstep(0.38, 0.95, length(e) * 1.25);
  c *= 1.0 - rim * uVig;
  c = mix(c, uCloseCol, clamp(rim * 1.35, 0.0, 1.0) * uClose);
  c *= 1.0 - uFade;
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
  gl_FragColor.rgb += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
}`, {
      ...this.depth, tMap: { value: null }, tBloom: { value: null }, tSoft: { value: null }, uTexel: { value: new THREE.Vector2() }, uSun: { value: new THREE.Vector2() }, uSunCol: { value: this.sunCol }, uSunK: { value: 0 }, uAspect: { value: 1 },
      uExposure: { value: 1 }, uSat: { value: 1 }, uCon: { value: 1 }, uVig: { value: 0 }, uBloom: { value: 0 }, uClose: { value: 0 }, uDrain: { value: 0 }, uFade: { value: 0 },
      uCloseCol: { value: this.grade.closeCol }, uShTint: { value: this.grade.shadowTint }, uLiTint: { value: this.grade.lightTint }, uBlur: { value: this.grade.blur },
      uRip: { value: [0, 1, 2, 3].map(() => new THREE.Vector4()) }, uRipK: { value: [0, 1, 2, 3].map(() => new THREE.Vector2()) },
    });
  }

  setQuality(q: 0 | 1 | 2): void { if (q === this.quality) return; this.quality = q; if (!this.w) return; const { w, h } = this; this.w = 0; this.fit(w, h); }
  private own = false; private readonly buffer = new THREE.Vector2();
  /** Only for a size other than the canvas's, in real pixels: it follows the canvas by itself, until this is called once. From then on its size is yours. */
  resize(w: number, h: number): void { this.own = true; this.fit(w, h); }
  private follow(): void { if (this.own && this.w) return; const s = this.renderer.getDrawingBufferSize(this.buffer); this.fit(s.x, s.y); }
  private fit(w: number, h: number): void {
    w = Math.max(2, Math.round(w)); h = Math.max(2, Math.round(h));
    if (w === this.w && h === this.h) return;
    this.w = w; this.h = h;
    for (const t of [this.rtScene, this.rtAO, this.rtAO2, this.rtFx, this.rtMix, ...this.down]) { t?.depthTexture?.dispose(); t?.dispose(); }
    const HF = { type: THREE.HalfFloatType, depthBuffer: false } as const;
    const dt = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    this.rtScene = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: this.quality > 0 ? 4 : 2, depthTexture: dt });
    const aw = Math.ceil(w / 2), ah = Math.ceil(h / 2);
    this.rtAO = new THREE.WebGLRenderTarget(aw, ah, { ...HF, format: THREE.RGFormat }); this.rtAO2 = this.rtAO.clone();
    const fk = this.quality === 2 ? 1 : 2;
    this.rtFx = new THREE.WebGLRenderTarget(Math.ceil(w / fk), Math.ceil(h / fk), HF);
    this.rtMix = new THREE.WebGLRenderTarget(w, h, HF);
    this.down = [];
    for (let i = 0, a = w, b = h; i < 6; i++) { a = Math.max(2, a >> 1); b = Math.max(2, b >> 1); this.down.push(new THREE.WebGLRenderTarget(a, b, HF)); }
    this.depth.tDepth.value = dt; this.depth.uRes.value.set(this.rtFx.width, this.rtFx.height);
  }

  /** a ring of force that bends the picture as it goes out from a place in the world */
  ripple(x: number, y: number, z: number, size = 0.35, force = 0.02, dur = 0.5): void {
    if (this.ripples.length >= 4) this.ripples.shift();
    this.ripples.push({ x, y, z, t: 0, dur, size, force });
  }

  private pass(m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null, clear = false): void {
    this.quad.material = m; this.renderer.setRenderTarget(to); if (clear) this.renderer.clear(); this.quad.render(this.renderer);
  }

  /** the scene's own target, set: what is compiled now is compiled for it (`renderer.compileAsync`) */
  aim(): void { this.follow(); this.renderer.setRenderTarget(this.rtScene); }

  private held = false;
  /**
   * EVERY PROGRAM THE TWO SCENES CAN ASK FOR, MADE NOW: also those of things that are hidden, out of the picture or have nothing to show yet, and of
   * their shadows. A program made in the middle of play holds the picture for 10 to 300 ms, the first time each thing is seen. Call it when a new scene has been
   * built and something covers it: nothing is drawn meanwhile. The browser makes most of them beside the page's thread; after `most` ms the rest are made here.
   */
  async warm(most = 6000): Promise<void> {
    if (this.held) return;
    const r = this.renderer; this.held = true;
    try {
      this.aim(); const a = r.compileAsync(this.scene, this.camera); r.setRenderTarget(this.rtFx); const b = r.compileAsync(this.fx, this.camera); r.setRenderTarget(null);
      await Promise.race([Promise.all([a, b]), new Promise((ok) => setTimeout(ok, most))]);
    } catch { /* then they are made as they are met */ }
    this.held = false;
    // a shadow's program is only ever made by casting it: one picture with everything in it
    const was: [THREE.Object3D, boolean, boolean][] = [];
    for (const s of [this.scene, this.fx]) s.traverse((o) => { if ((o as THREE.Light).isLight) return; was.push([o, o.visible, o.frustumCulled]); o.visible = true; o.frustumCulled = false; });
    try { this.draw(); } finally { for (const [o, v, f] of was) { o.visible = v; o.frustumCulled = f; } }
  }

  /** One picture. Nothing is drawn while `window.__look.unseen` is true: a script that plays the game and only now and then takes a picture of it sets that */
  render(dt: number): void {
    if (this.held) return;
    this.ripples = this.ripples.filter((q) => (q.t += dt) < q.dur);
    if ((globalThis as { __look?: { unseen?: boolean } }).__look?.unseen !== true) this.draw();
  }
  private draw(): void {
    const r = this.renderer, cam = this.camera, g = this.grade, auto = r.autoClear;
    this.follow();
    this.depth.uNearFar.value.set(cam.near, cam.far);
    r.autoClear = true;
    const T = this.timer, sm = r.shadowMap, cast = sm.render;
    if (T) { T.mark('scene'); sm.render = (...a) => { T.mark('shadows'); cast.apply(sm, a); T.mark('scene'); }; }
    r.setRenderTarget(this.rtScene); r.render(this.scene, cam);
    if (T) sm.render = cast;
    const shadows = r.shadowMap.autoUpdate; r.shadowMap.autoUpdate = false;

    const useAO = this.quality > 0 && g.ao > 0;
    if (useAO) {
      T?.mark('occlusion');
      const tan = Math.tan((cam.fov * Math.PI) / 360);
      (this.mAO.uniforms.uTan.value as THREE.Vector2).set(tan * cam.aspect, tan);
      (this.mAO.uniforms.uTexel.value as THREE.Vector2).set(1 / this.w, 1 / this.h);
      this.pass(this.mAO, this.rtAO);
      this.mAOBlur.uniforms.tAO.value = this.rtAO.texture; (this.mAOBlur.uniforms.uTexel.value as THREE.Vector2).set(1 / this.rtAO.width, 0);
      this.pass(this.mAOBlur, this.rtAO2);
      this.mAOBlur.uniforms.tAO.value = this.rtAO2.texture; (this.mAOBlur.uniforms.uTexel.value as THREE.Vector2).set(0, 1 / this.rtAO.height);
      this.pass(this.mAOBlur, this.rtAO);
    }
    T?.mark('effects');
    const bg = this.fx.background; this.fx.background = null;
    const cc = r.getClearColor(new THREE.Color()), ca = r.getClearAlpha();
    r.setClearColor(0x000000, 0);
    r.setRenderTarget(this.rtFx); r.clear(); r.autoClear = false; r.render(this.fx, cam); r.autoClear = true;
    this.fx.background = bg;
    T?.mark('bloom');
    const m = this.mMix.uniforms;
    m.tMap.value = this.rtScene.texture; m.tAO.value = this.rtAO.texture; m.tFx.value = this.rtFx.texture; m.uAO.value = useAO ? g.ao : 0;
    this.pass(this.mMix, this.rtMix);

    let src: THREE.WebGLRenderTarget = this.rtMix;
    this.down.forEach((d, i) => {
      const u = this.mDown.uniforms; u.tMap.value = src.texture; (u.uTexel.value as THREE.Vector2).set(1 / src.width, 1 / src.height); u.uFirst.value = i === 0 ? 1 : 0; u.uThresh.value = g.threshold;
      this.pass(this.mDown, d); src = d;
    });
    r.autoClear = false;
    for (let i = this.down.length - 1; i > 0; i--) {
      const u = this.mUp.uniforms; u.tMap.value = this.down[i].texture; (u.uTexel.value as THREE.Vector2).set(0.5 / this.down[i].width, 0.5 / this.down[i].height);
      this.pass(this.mUp, this.down[i - 1]);
    }
    r.autoClear = true;

    const f = this.mFinal.uniforms;
    f.tMap.value = this.rtMix.texture; f.tBloom.value = this.down[0].texture; f.tSoft.value = this.softCopy();
    f.uAspect.value = this.w / this.h; f.uExposure.value = g.exposure; f.uSat.value = g.saturation; f.uCon.value = g.contrast; f.uVig.value = g.vignette; f.uBloom.value = g.bloom;
    f.uClose.value = g.close; f.uDrain.value = g.drain; f.uFade.value = g.fade;
    this.v.copy(cam.position).addScaledVector(this.sunDir, 500).project(cam);
    const facing = this.v.z < 1 && this.sunDir.dot(cam.getWorldDirection(new THREE.Vector3())) > 0.05;
    (f.uSun.value as THREE.Vector2).set(this.v.x * 0.5 + 0.5, this.v.y * 0.5 + 0.5);
    f.uSunK.value = facing && this.quality > 0 ? g.shafts * Math.max(0, 1 - Math.max(Math.abs(this.v.x), Math.abs(this.v.y)) * 0.5) : 0;
    const rip = f.uRip.value as THREE.Vector4[], rk = f.uRipK.value as THREE.Vector2[];
    for (let i = 0; i < 4; i++) {
      const q = this.ripples[i]; if (!q) { rk[i].set(1, 0); continue; }
      const t = q.t / q.dur; this.v.set(q.x, q.y, q.z).project(cam);
      if (this.v.z > 1) { rk[i].set(1, 0); continue; }
      rip[i].set(this.v.x * 0.5 + 0.5, this.v.y * 0.5 + 0.5, q.size * (1 - (1 - t) ** 2), 0); rk[i].set(0.03 + 0.09 * t, q.force * (1 - t) * Math.min(1, t * 8));
    }
    T?.mark('last'); this.pass(this.mFinal, null); T?.end();
    r.shadowMap.autoUpdate = shadows; r.setClearColor(cc, ca); r.autoClear = auto;
  }
  private rtSoft: THREE.WebGLRenderTarget | null = null;
  /** the picture at a quarter size, for what is far: made with the same small blur bloom goes down by, without its threshold */
  private softCopy(): THREE.Texture {
    const w = Math.max(2, this.w >> 2), h = Math.max(2, this.h >> 2);
    if (!this.rtSoft || this.rtSoft.width !== w || this.rtSoft.height !== h) { this.rtSoft?.dispose(); this.rtSoft = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false }); }
    const u = this.mDown.uniforms; u.tMap.value = this.rtMix.texture; (u.uTexel.value as THREE.Vector2).set(1.6 / this.w, 1.6 / this.h); u.uFirst.value = 0;
    this.pass(this.mDown, this.rtSoft);
    return this.rtSoft.texture;
  }
}
