/**
 * Seen - only what the lens can see goes into the picture, and all that throws a shadow still goes into the shadows.
 *
 * three asks of a mesh whether any of it is in the picture, and then draws all of it. A thing drawn two hundred times is in the
 * picture if one of them is; and a mesh whose shader moves it about is mostly marked `frustumCulled = false` and never asked at all.
 * This asks of EACH ONE, with a ball round it, and draws those that can be seen:
 *
 *   Seen.able = weakMachine;                      // first of all: without it nothing below does anything, and everything is drawn as if it were not there
 *   Seen.watch(scene, () => sun);                 // once: from now on what is worn is looked at as the scene is drawn
 *   Seen.wear(mesh, { reach: 2 });                // a mesh, a body, or an InstancedMesh that is written afresh every picture
 *   Seen.wear(trees, { kept: true });             // instances written once, by their number, and touched now and then
 *   Seen.wear(outline, { as: mesh });             // its line: the same instances, in the same buffers
 *
 * HOW: three asks (`intersectsFrustum`) just before it sends a mesh's buffers. There the instances are put in order, the seen first, then
 * those only the shadow maps want, then the rest; the picture draws the first so many and each shadow map as many as it needs. So nothing is ever a
 * picture late, there is one draw as before, and the seen keep the order they had among themselves (what lies at the same depth comes out as it did).
 * Only the part that will be drawn is sent.
 * `kept` leaves the owner's numbers alone (a copy is put in order), and orders again only when one comes into the picture out of its turn, or enough would be drawn for nothing to be worth the sending. Given a `Seen.sight`,
 * what is kept is asked about only when that has looked again (the eye went somewhere), or its owner touched it.
 *
 * THE BALL is the geometry's own, carried by the matrix, and `reach` more: whatever the shader does to it must stay inside that. Wear it LAST: what
 * else hangs on the mesh's hooks (`Lod.wear`) is called as before. An instance scaled to nothing counts as seen (that is how a program is warmed), unless `nil`.
 * An instanced attribute that is the same for all of them may be called so (`attribute.name = 'same'`), and is left alone.
 */
import * as THREE from 'three';
import type { Sight } from './Sight';

export interface Worn {
  /** how much further than its own ball any of it may be drawn: what sways, flies apart, is blown up */ reach?: number;
  /** (instances) the same for one of them, by its owner's number: one that has been knocked loose goes further */ more?: (i: number) => number;
  /** (instances) where one of them is, when its shader puts it somewhere else than its matrix says */ at?: (i: number, into: THREE.Vector3) => void;
  /** the ball in the world, asked for each time it is needed: a body whose bones carry it, a thing whose corners are rewritten. It is then taken whole */ ball?: (into: THREE.Sphere) => void;
  /** (instances) written by number and not all of them every time */ kept?: boolean;
  /** (instances) those scaled to nothing are dead, and never drawn */ nil?: boolean;
  /** (instances) it shares the buffers of this one, which was worn and added to the scene before it */ as?: THREE.InstancedMesh;
  /** it is not lifted with the ground (Relief). Else its material says so: `defines: { LEVEL: '' }` */ level?: boolean;
}
/** so many triangles drawn for nothing cost as much as putting a kept thing in order again and sending it */
const WORTH = 4000;
const LENS = 0, NEAR = 1, FAR = 2, NONE = 3;

let live = false, step = 0, casts = 0, asked = -1;
const planes = new Float64Array(3 * 24), maps: (THREE.Frustum | null)[] = [null, null], ball = new THREE.Sphere(), spot = new THREE.Vector3();
const fill = (k: number, f: THREE.Frustum): void => { for (let i = 0; i < 6; i++) { const p = f.planes[i], o = k * 24 + i * 4; planes[o] = p.normal.x; planes[o + 1] = p.normal.y; planes[o + 2] = p.normal.z; planes[o + 3] = p.constant; } };
const inside = (k: number, x: number, y: number, z: number, r: number): boolean => { for (let o = k * 24, e = o + 24; o < e; o += 4) if (planes[o] * x + planes[o + 1] * y + planes[o + 2] * z + planes[o + 3] < -r) return false; return true; };

/** the instances of one mesh, and how they lie now */
class Rank {
  /** how many the picture draws · each shadow map · which it is being drawn for (-1: nobody asked, so all of them) */
  n0 = 0; private n1 = 0; private n2 = 0; pass = -1; private all = 0; step = -1;
  private at: THREE.InstancedBufferAttribute[] = []; private own: Float32Array[] = []; private out: Float32Array[] = []; private ver: number[] = []; private sent = 0; private n = -1;
  private order = new Uint16Array(0); private next = new Uint16Array(0); private kind = new Uint8Array(0); private readonly tris: number; private readonly c: THREE.Vector3; private readonly r: number; private readonly reach: number;
  /** (kept) a ball round each in the world, and for which look of the eye and which ground all of this is */ private balls = new Float32Array(0); private eye = -1; private ground = -1; /** as its owner left it: nobody is asking */ private bare = false;
  constructor(readonly m: THREE.InstancedMesh, private readonly o: Worn) {
    const g = m.geometry; if (!g.boundingSphere) g.computeBoundingSphere(); this.c = g.boundingSphere!.center; this.r = g.boundingSphere!.radius; this.reach = o.reach ?? 0;
    this.tris = Math.min(g.index ? g.index.count : g.attributes.position.count, g.drawRange.count) / 3;
  }
  /** its buffers, as they are now (a colour may come later) */
  private gather(): void {
    const { m, at } = this; let k = 0, same = true; const one = (a: THREE.InstancedBufferAttribute): void => { if (at[k] !== a) { same = false; at[k] = a; } k++; };
    one(m.instanceMatrix); if (m.instanceColor) one(m.instanceColor); const A = m.geometry.attributes; for (const name in A) if ((A[name] as THREE.InstancedBufferAttribute).isInstancedBufferAttribute && A[name].name !== 'same') one(A[name] as THREE.InstancedBufferAttribute);
    if (same && at.length === k) return; at.length = k; this.n = -1;
    this.own = at.map((a) => a.array as Float32Array); this.out = at.map((a) => new (a.array.constructor as Float32ArrayConstructor)(a.array.length)); this.ver = at.map(() => -1);
    const cap = m.instanceMatrix.count; this.order = new Uint16Array(cap); this.next = new Uint16Array(cap); this.kind = new Uint8Array(cap); if (this.o.kept && !this.o.at) this.balls = new Float32Array(cap * 4);
    // the owner's numbers are his own: the copy is in the buffer's place only while it is sent
    if (this.o.kept) at.forEach((a, i) => { const own = this.own[i]; a.onUpload(() => { a.array = own; }); });
  }
  /** what each of them is wanted for, and all put in order if that is worth it. Any for the picture? */
  look(): boolean {
    if (this.step === step) return this.n0 > 0; this.step = step; this.bare = false; this.gather(); if (this.o.kept) this.at.forEach((t, i) => { if (t.array !== this.own[i]) { t.array = this.own[i]; this.sent = 0; } });      // (it was never sent)
    const { m, at, order, next, kind, ver, o, c } = this, n = m.count, e = this.own[0], W = m.matrixWorld.elements, moved = !still(W), S = o.kept && !o.at && !moved ? Seen.sight : null, shade = (casts > 0 || !!S) && m.castShadow, B = this.balls; let fresh = false;
    for (let i = 0; i < at.length; i++) if (at[i].version !== ver[i]) { fresh = true; ver[i] = at[i].version; }
    if (n !== this.n) { fresh = true; this.n = n; for (let i = 0; i < n; i++) order[i] = i; } else if (fresh && !o.kept) for (let i = 0; i < n; i++) order[i] = i;
    if (fresh) this.sent = 0;
    if (S && !fresh && this.eye === S.version && this.ground === Seen.ground) return this.send(); const again = fresh || this.ground !== Seen.ground || this.eye < 0; this.eye = S ? S.version : -1; this.ground = Seen.ground;
    let n0 = 0, n1 = 0, n2 = 0, near = 0, far = 0, l0 = 0, l1 = 0, l2 = 0, last = -1, mixed = false;
    for (let j = 0; j < n; j++) {
      const i = o.kept ? order[j] : j, q = i * 16; if (S && !again) {
        const p = i * 4, x = B[p], y = B[p + 1], z = B[p + 2], r = B[p + 3]; let k = NONE; if (r < 0) { if (r > -2) { k = LENS; near++; far++; } } else { if (S.holds(0, x, y, z, r)) k = LENS; if (shade) { if (S.holds(2, x, y, z, r)) { far++; if (k > FAR) k = FAR; } if (S.holds(1, x, y, z, r)) { near++; if (k > NEAR) k = NEAR; } } }
        kind[i] = k; if (k === LENS) { n0++; l0 = j + 1; if (i < last) mixed = true; last = i; } if (k <= NEAR) { n1++; l1 = j + 1; } if (k <= FAR) { n2++; l2 = j + 1; } continue;
      }
      const s = Math.max(e[q] ** 2 + e[q + 1] ** 2 + e[q + 2] ** 2, e[q + 4] ** 2 + e[q + 5] ** 2 + e[q + 6] ** 2, e[q + 8] ** 2 + e[q + 9] ** 2 + e[q + 10] ** 2); let k = NONE;
      if (s === 0) { if (!o.nil) { k = LENS; near++; far++; } if (S) B[i * 4 + 3] = o.nil ? -9 : -1; }
      else {
        let x = e[q] * c.x + e[q + 4] * c.y + e[q + 8] * c.z + e[q + 12], y = e[q + 1] * c.x + e[q + 5] * c.y + e[q + 9] * c.z + e[q + 13], z = e[q + 2] * c.x + e[q + 6] * c.y + e[q + 10] * c.z + e[q + 14], r = this.r * Math.sqrt(s) + this.reach + (o.more ? o.more(i) : 0);
        if (o.at) { o.at(i, spot); x = spot.x; y = spot.y; z = spot.z; } else if (moved) { const a = x, b = y, d = z; x = W[0] * a + W[4] * b + W[8] * d + W[12]; y = W[1] * a + W[5] * b + W[9] * d + W[13]; z = W[2] * a + W[6] * b + W[10] * d + W[14]; r *= m.matrixWorld.getMaxScaleOnAxis(); }
        if (Seen.high > 0 && !o.level) { y += Seen.rise(x, z); r += Math.min(Seen.high, r * Seen.steep); }
        if (S) { const p = i * 4; B[p] = x; B[p + 1] = y; B[p + 2] = z; B[p + 3] = r; if (S.holds(0, x, y, z, r)) k = LENS; if (shade) { if (S.holds(2, x, y, z, r)) { far++; if (k > FAR) k = FAR; } if (S.holds(1, x, y, z, r)) { near++; if (k > NEAR) k = NEAR; } } }
        else if (inside(LENS, x, y, z, r)) k = LENS;
        if (shade && !S) { if (casts > 1 && inside(FAR, x, y, z, r)) { far++; if (k > FAR) k = FAR; } if (inside(NEAR, x, y, z, r)) { near++; if (k > NEAR) k = NEAR; } }
      }
      kind[i] = k; if (k === LENS) { n0++; l0 = j + 1; if (i < last) mixed = true; last = i; } if (k <= NEAR) { n1++; l1 = j + 1; } if (k <= FAR) { n2++; l2 = j + 1; }
    }
    const waste = (l0 - n0 + (near ? l1 - n1 : 0) + (far ? l2 - n2 : 0)) * this.tris;
    if (mixed || waste > (fresh ? 0 : WORTH)) {
      // the seen first, then what a shadow map wants, then the rest: each lot in its owner's order (of two at the same depth the later one shows)
      let first = -1, a = 0, b = n0, d = n1, f = n2; for (let i = 0; i < n; i++) { const k = kind[i]; next[k === LENS ? a++ : k === NEAR ? b++ : k === FAR ? d++ : f++] = i; } for (let j = 0; j < n && first < 0; j++) if (next[j] !== (o.kept ? order[j] : j)) first = j;
      if (first >= 0) { if (o.kept) { order.set(next); if (!fresh) this.write(first, n); } else this.shuffle(first, n); this.sent = Math.min(this.sent, first); }
      l0 = n0; l1 = n1; l2 = n2;
    }
    if (o.kept && fresh) this.write(0, n);
    this.n0 = l0; this.n1 = near ? l1 : 0; this.n2 = far ? l2 : 0; return this.send();
  }
  /** what will be drawn of it NOW and has not been sent. What only a shadow map wants waits until one is drawn: nobody would send it before that, and a copy left lying in the owner's place would swallow what he writes next */
  private send(): boolean {
    const { at, ver, o } = this, need = casts > 0 ? Math.max(this.n0, this.n1, this.n2) : this.n0;
    if (need > this.sent) {
      for (let i = 0; i < at.length; i++) { const t = at[i], k = t.itemSize; t.clearUpdateRanges(); t.addUpdateRange(this.sent * k, (need - this.sent) * k); t.needsUpdate = true; ver[i] = t.version; if (o.kept) { t.array = this.out[i]; } }
      this.sent = need;
    }
    return this.n0 > 0;
  }
  /** as if it were not worn: its owner's buffers, in his order, all of them sent once */
  plain(): void { if (this.bare) return; this.bare = true; this.n = -1; this.pass = -1; this.eye = -1; this.at.forEach((t, i) => { t.array = this.own[i]; t.clearUpdateRanges(); t.needsUpdate = true; }); }
  /** (kept) the copy, in order */
  private write(from: number, n: number): void { for (let i = 0; i < this.at.length; i++) { const a = this.own[i], b = this.out[i], k = this.at[i].itemSize; for (let j = from; j < n; j++) { const p = this.order[j] * k, q = j * k; for (let h = 0; h < k; h++) b[q + h] = a[p + h]; } } }
  /** (written afresh every time) in its own buffers */
  private shuffle(from: number, n: number): void { for (let i = 0; i < this.at.length; i++) { const a = this.own[i], b = this.out[i], k = this.at[i].itemSize; for (let h = from * k; h < n * k; h++) b[h] = a[h]; for (let j = from; j < n; j++) { const p = this.next[j] * k, q = j * k; if (p !== q) for (let h = 0; h < k; h++) a[q + h] = b[p + h]; } } }
  for(k: number): number { return k === LENS ? this.n0 : k === NEAR ? this.n1 : this.n2; }
  /** drawn now: so many, and then its own number back */
  few(m: THREE.InstancedMesh): void { if (this.pass < 0) return; this.all = m.count; m.count = this.for(this.pass); }
  back(m: THREE.InstancedMesh): void { if (this.pass < 0) return; m.count = this.all; this.pass = -1; }
}
const still = (e: number[]): boolean => e[0] === 1 && e[5] === 1 && e[10] === 1 && e[12] === 0 && e[13] === 0 && e[14] === 0 && e[1] === 0 && e[2] === 0 && e[4] === 0 && e[6] === 0 && e[8] === 0 && e[9] === 0;
/** who is asking: the lens, or one of the shadow maps */
const who = (f: THREE.Frustum): number => { if (f === maps[0]) return NEAR; if (f === maps[1]) return FAR; if (asked !== step) { asked = step; fill(LENS, f); } return LENS; };
/** (a body) how far from each bone its flesh goes */
const flesh = new WeakMap<THREE.BufferGeometry, Float32Array>();
function fleshOf(m: THREE.SkinnedMesh): Float32Array {
  const g = m.geometry, had = flesh.get(g); if (had) return had; const inv = m.skeleton.boneInverses, r = new Float32Array(inv.length).fill(-1), P = g.attributes.position, I = g.attributes.skinIndex, W = g.attributes.skinWeight, v = new THREE.Vector3(), q = new THREE.Vector3();
  for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i).applyMatrix4(m.bindMatrix); for (let k = 0; k < 4; k++) if (W.getComponent(i, k) > 0) { const b = I.getComponent(i, k), d = q.copy(v).applyMatrix4(inv[b]).lengthSq(); if (d > r[b]) r[b] = d; } }
  for (let b = 0; b < r.length; b++) if (r[b] > 0) r[b] = Math.sqrt(r[b]); flesh.set(g, r); return r;
}
const ranks = new WeakMap<THREE.Object3D, Rank>();

/** how many of them the picture draws (0), and each shadow map (1, 2): for whoever puts them in order himself */
export type Ranked = (k: 0 | 1 | 2) => number;

export const Seen = {
  /** where the scene was last drawn from */ eye: new THREE.Vector3(0, 1e3, 0),
  /** SAID FIRST, before anything is worn or watched: is any of this wanted at all? Not (as it begins): `wear`, `ranked` and `watch` leave everything as it is, and nothing is kept or worked out */ able: false,
  /** false: everything that is worn is drawn as if it were not, for now (to compare, while it runs) */ on: true,
  /** whoever looks for the whole game: what is `kept` goes by it, and is asked about only when it has looked again (`look`, once a picture, before the scene is drawn) */ sight: null as Sight | null, /** one more, whenever the ground has been lifted otherwise (`rise`) */ ground: 0,
  /** where the world is lifted as it is drawn (Relief): how high the ground is there, how steep at the most, and from its lowest to its highest (0: it is flat) */ rise: ((): number => 0) as (x: number, z: number) => number, steep: 1, high: 0,
  /** look, from now on, whenever this scene is drawn. `sun`: whoever throws the shadows (one map, or a SunLight's two); null: nobody */
  watch(scene: THREE.Scene, sun: () => THREE.Light | null): void {
    if (!Seen.able) return;
    scene.onBeforeRender = (r, _s, cam) => {
      Seen.eye.setFromMatrixPosition(cam.matrixWorld); if (!Seen.on) { live = false; return; } live = true; step++; casts = 0; maps[0] = maps[1] = null; const l = sun() as THREE.DirectionalLight | null, sh = l?.shadow, sm = (r as THREE.WebGLRenderer).shadowMap;
      if (!l || !sh || !l.visible || !l.castShadow || !sm.enabled || !(sm.autoUpdate || sm.needsUpdate) || !(sh.autoUpdate || sh.needsUpdate)) return;
      // where the shadow maps will be drawn from: they are placed again, in the same place, when they are drawn
      (sh as unknown as { updateMatrices(l: THREE.Light, c: THREE.Camera): void }).updateMatrices(l, cam); const many = Math.min(2, sh.getViewportCount());
      for (; casts < many; casts++) { const f = (sh as unknown as { getFrustum(i: number): THREE.Frustum }).getFrustum(casts); maps[casts] = f; fill(NEAR + casts, f); }
    };
    scene.onAfterRender = () => { live = false; };
  },
  /**
   * for `ball`: the ball round a body as its bones hold it now, however far they have reached (a clay's own ball knows only how it stood when it was made). Whoever is skinned to
   * the same bones may ask for the same one. On lifted ground a body goes up by the ground under its middle, and this has seen to that: wear it with `level`.
   */
  bones(m: THREE.SkinnedMesh, reach = 0): (into: THREE.Sphere) => void {
    const r = fleshOf(m), was = new THREE.Sphere(); let at = -1; return (b) => {
      if (at !== step) {
        at = step; let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9;
        for (let i = 0; i < r.length; i++) { if (r[i] < 0) continue; const w = m.skeleton.bones[i].matrixWorld, e = w.elements, k = r[i] * w.getMaxScaleOnAxis(); x0 = Math.min(x0, e[12] - k); x1 = Math.max(x1, e[12] + k); y0 = Math.min(y0, e[13] - k); y1 = Math.max(y1, e[13] + k); z0 = Math.min(z0, e[14] - k); z1 = Math.max(z1, e[14] + k); }
        was.center.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); was.radius = Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 + reach; if (Seen.high > 0) { was.center.y += Seen.rise(m.matrixWorld.elements[12], m.matrixWorld.elements[14]); was.radius += 2.5; }
      }
      b.copy(was);
    };
  },
  /** an InstancedMesh whose owner has put its instances in order (the seen, then the near map's, then the far one's) and says how many of them each wants */
  ranked(m: THREE.InstancedMesh, many: Ranked): THREE.InstancedMesh {
    if (!Seen.able) return m; const was = m.frustumCulled, ask = m.intersectsFrustum; m.frustumCulled = true; let pass = -1, all = 0; const { onBeforeRender: a, onAfterRender: b, onBeforeShadow: c, onAfterShadow: d } = m, few = (): void => { all = m.count; if (pass >= 0) m.count = many(pass as 0 | 1 | 2); }, back = (): void => { m.count = all; };
    m.intersectsFrustum = (f) => { if (m.boundingSphere === null) m.computeBoundingSphere(); pass = -1; if (!Seen.on) return was ? ask.call(m, f) : true; if (!live) return true; const k = who(f as THREE.Frustum); if (many(k as 0 | 1 | 2) <= 0) return false; pass = k; return true; };
    // (three asks for the picture first, then draws the shadows, then the picture)
    m.onBeforeRender = (...q) => { pass = live && m.frustumCulled ? LENS : -1; few(); a.apply(m, q); }; m.onAfterRender = (...q) => { b.apply(m, q); back(); }; m.onBeforeShadow = (...q) => { if (!m.frustumCulled) pass = -1; few(); c.apply(m, q); }; m.onAfterShadow = (...q) => { d.apply(m, q); back(); };
    return m;
  },
  wear<T extends THREE.Mesh>(m: T, o: Worn = {}): T {
    if (!Seen.able) return m; const was = m.frustumCulled, ask = m.intersectsFrustum; m.frustumCulled = true; o = { ...o, level: o.level ?? (m.material as THREE.Material).defines?.LEVEL !== undefined }; const many = (m as unknown as THREE.InstancedMesh).isInstancedMesh && !o.ball ? (m as unknown as THREE.InstancedMesh) : null;
    // (where three sorts it by is worked out when it is first met: that must not wait until it is first seen)
    const known = m as unknown as { boundingSphere?: THREE.Sphere | null; computeBoundingSphere?(): void };
    if (!many) {
      m.intersectsFrustum = (f) => {
        if (known.boundingSphere === null) known.computeBoundingSphere!(); if (!Seen.on) return was ? ask.call(m, f) : true; if (!live) return true; const k = who(f as THREE.Frustum);
        if (o.ball) o.ball(ball); else { const g = m.geometry; if (!g.boundingSphere) g.computeBoundingSphere(); ball.copy(g.boundingSphere!).applyMatrix4(m.matrixWorld); }
        let { x, y, z } = ball.center, r = ball.radius + (o.reach ?? 0); if (Seen.high > 0 && !o.level) { y += Seen.rise(x, z); r += Math.min(Seen.high, r * Seen.steep); } return inside(k, x, y, z, r);
      };
      return m;
    }
    const rank = o.as ? ranks.get(o.as)! : new Rank(many, o); ranks.set(m, rank);
    m.intersectsFrustum = (f) => { if (known.boundingSphere === null) known.computeBoundingSphere!(); if (!Seen.on) { rank.plain(); lens = false; return was ? ask.call(m, f) : true; } if (!live) return true; const k = who(f as THREE.Frustum); rank.look(); if (rank.for(k) <= 0) return false; if (k === LENS) lens = true; else rank.pass = k; return true; };
    let lens = false; const { onBeforeRender: a, onAfterRender: b, onBeforeShadow: c, onAfterShadow: d } = m;
    m.onBeforeRender = (...q) => { if (lens) { rank.pass = LENS; rank.few(many); } a.apply(m, q); }; m.onAfterRender = (...q) => { b.apply(m, q); if (lens) { rank.back(many); lens = false; } };
    m.onBeforeShadow = (...q) => { rank.few(many); c.apply(m, q); }; m.onAfterShadow = (...q) => { d.apply(m, q); rank.back(many); };
    return m;
  },
};
