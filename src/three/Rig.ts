/**
 * Rig - a skeleton made of names and places. Every bone rests with no turn of its own, so in a pose x, y, z always mean
 * the world's axes at rest: x tips it forward (+) or back, y turns it, z leans it. A body faces +z.
 *
 * Three tools for a body that has weight: {@link Rig.reach} (two bones to a point: a leg to where its foot is planted),
 * {@link Chain} (a tail, a frill, an antenna that follows), and poses blended by name.
 */
import * as THREE from 'three';
import type { V3 } from './Sculpt';

export interface BoneSpec { name: string; at: V3; parent?: string }
/** bone -> turn [x, y, z] and, if it is moved as well, [x, y, z, dx, dy, dz] */
export type Pose = Record<string, readonly number[]>;

const q0 = new THREE.Quaternion(), q1 = new THREE.Quaternion(), v0 = new THREE.Vector3(), v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), e0 = new THREE.Euler();

export class Rig {
  readonly names: string[];
  readonly bones: THREE.Bone[] = [];
  readonly skeleton: THREE.Skeleton;
  readonly rest = new Map<string, THREE.Vector3>();     // where each is at rest, in the body's own space
  private byName = new Map<string, THREE.Bone>();
  private local = new Map<string, THREE.Vector3>();
  readonly root = new THREE.Group();

  constructor(specs: BoneSpec[]) {
    this.names = specs.map((s) => s.name);
    for (const s of specs) {
      const b = new THREE.Bone(); b.name = s.name;
      const at = new THREE.Vector3(...s.at);
      this.rest.set(s.name, at);
      const p = s.parent ? this.byName.get(s.parent) : null;
      if (s.parent && !p) throw new Error(`Rig: ${s.name} hangs on ${s.parent}, which is not there yet`);
      const lp = p ? at.clone().sub(this.rest.get(s.parent!)!) : at.clone();
      b.position.copy(lp); this.local.set(s.name, lp.clone());
      (p ?? this.root).add(b);
      this.byName.set(s.name, b); this.bones.push(b);
    }
    this.root.updateMatrixWorld(true);
    this.skeleton = new THREE.Skeleton(this.bones);
  }
  bone(name: string): THREE.Bone { const b = this.byName.get(name); if (!b) throw new Error(`Rig: no bone ${name}`); return b; }
  has(name: string): boolean { return this.byName.has(name); }

  /** back to rest */
  clear(): void { for (const n of this.names) { const b = this.byName.get(n)!; b.quaternion.identity(); b.position.copy(this.local.get(n)!); b.scale.set(1, 1, 1); } }

  /** add a pose on top of what is there, by a weight */
  add(p: Pose, w = 1): void {
    if (w === 0) return;
    for (const n in p) {
      const b = this.byName.get(n); if (!b) continue;
      const t = p[n];
      q0.setFromEuler(e0.set(t[0] * w, t[1] * w, t[2] * w));
      b.quaternion.multiply(q0);
      if (t.length > 3) { b.position.x += t[3] * w; b.position.y += t[4] * w; b.position.z += t[5] * w; }
    }
  }
  turn(name: string, x: number, y = 0, z = 0): void { const b = this.byName.get(name); if (b) b.quaternion.multiply(q0.setFromEuler(e0.set(x, y, z))); }
  move(name: string, x: number, y: number, z: number): void { const b = this.byName.get(name); if (b) { b.position.x += x; b.position.y += y; b.position.z += z; } }

  /**
   * Bend `upper` and `lower` so that `end` comes to a place in the world; the knee goes toward `pole` (a direction in
   * the world). The bones' own rest directions are read from the rig, so any proportions work. Call after posing what
   * they hang on; it updates the matrices it needs.
   */
  reach(upper: string, lower: string, end: string, target: THREE.Vector3, pole: THREE.Vector3, w = 1): void {
    const U = this.bone(upper), L = this.bone(lower), E = this.bone(end);
    U.updateWorldMatrix(true, false); L.updateWorldMatrix(false, false); E.updateWorldMatrix(false, false);
    const a = v0.setFromMatrixPosition(U.matrixWorld), sc = U.getWorldScale(v3).x;
    const lu = this.local.get(lower)!.length() * sc, ll = this.local.get(end)!.length() * sc;
    const to = v1.copy(target).sub(a);
    const d = Math.min(Math.max(to.length(), Math.abs(lu - ll) + 1e-3), (lu + ll) * 0.9995);
    to.normalize();
    const ca = Math.min(1, Math.max(-1, (lu * lu + d * d - ll * ll) / (2 * lu * d))), sa = Math.sqrt(1 - ca * ca);
    const side = v2.copy(pole).addScaledVector(to, -pole.dot(to)).normalize();
    const knee = v3.copy(to).multiplyScalar(ca).addScaledVector(side, sa).multiplyScalar(lu);   // from the hip
    const foot = to.multiplyScalar(d).sub(knee);                                                // from the knee
    this.aim(U, this.local.get(lower)!, knee, w);
    U.updateWorldMatrix(false, false); L.updateWorldMatrix(false, false);
    this.aim(L, this.local.get(end)!, foot, w);
    L.updateWorldMatrix(false, true);
  }
  /** turn a bone so that its child's rest direction points along `dir` in the world */
  private aim(b: THREE.Bone, childLocal: THREE.Vector3, dir: THREE.Vector3, w: number): void {
    const pq = b.parent!.getWorldQuaternion(new THREE.Quaternion());
    const want = dir.clone().normalize().applyQuaternion(pq.invert());
    q1.setFromUnitVectors(childLocal.clone().normalize(), want);
    if (w >= 1) b.quaternion.copy(q1); else b.quaternion.slerp(q1, w);
  }
  /** hold a bone level with the world, or turned to a yaw, whatever the bones above it do */
  level(name: string, world: THREE.Quaternion, w = 1): void {
    const b = this.bone(name); b.parent!.updateWorldMatrix(true, false);
    const pq = b.parent!.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(world);
    b.quaternion.slerp(pq, w);
  }
}

/**
 * A line of bones that follows: a tail, a gill, an antenna. Each joint is a point with a memory of where it was, kept
 * its bone's length from the one before, pulled toward where the pose would have it (`stiff`, falling along the line)
 * and never under the ground. Pose the bones first; then `update` bends them to where the points went.
 *
 * SOLIDS: give it the balls its own body is made of (a bone, an offset at rest, how big) and how thick it is itself (`fat`, first joint to
 * last), and it slides round the body instead of through it. A joint that rests inside one is left alone by as much as it rests in it:
 * that is where the tail grows out.
 */
export interface Solid { bone: string; at: readonly [number, number, number]; r: number }
export class Chain {
  private solids: { s: Solid; keep: number[]; w: THREE.Vector3 }[] = [];
  private p: THREE.Vector3[] = []; private old: THREE.Vector3[] = [];
  private len: number[] = []; private was: THREE.Vector3[] = []; private started = false; private h = 0;
  stiff: number; tipStiff: number; drag: number; gravity: number; floor: number | null;
  constructor(private rig: Rig, private names: string[], o: { stiff?: number; tipStiff?: number; drag?: number; gravity?: number; floor?: number | null; solids?: readonly Solid[]; fat?: readonly [number, number] } = {}) {
    this.stiff = o.stiff ?? 60; this.tipStiff = o.tipStiff ?? 14; this.drag = o.drag ?? 5; this.gravity = o.gravity ?? 0; this.floor = o.floor ?? 0;
    for (let i = 0; i < names.length; i++) { this.p.push(new THREE.Vector3()); this.old.push(new THREE.Vector3()); this.was.push(new THREE.Vector3()); }
    for (let i = 1; i < names.length; i++) this.len.push(rig.rest.get(names[i])!.distanceTo(rig.rest.get(names[i - 1])!));
    const fat = o.fat ?? [0, 0], n = names.length;
    this.solids = (o.solids ?? []).map((s) => { const c = rig.rest.get(s.bone)!.clone().add(new THREE.Vector3(...s.at)); return { s, w: new THREE.Vector3(), keep: names.map((b, i) => Math.min(rig.rest.get(b)!.distanceTo(c), s.r + fat[0] + ((fat[1] - fat[0]) * i) / Math.max(1, n - 1))) }; });
  }
  reset(): void { this.started = false; this.h = 0; }
  /** where a joint is now, in the world */
  point(i: number): THREE.Vector3 { return this.p[i]; }
  update(dt: number): void {
    const bones = this.names.map((n) => this.rig.bone(n));
    bones[0].updateWorldMatrix(true, true);
    const want = bones.map((b) => new THREE.Vector3().setFromMatrixPosition(b.matrixWorld));
    if (!this.started) { want.forEach((w, i) => { this.p[i].copy(w); this.old[i].copy(w); this.was[i].copy(w); }); this.started = true; return; }
    const sc = bones[0].getWorldScale(v3).x, n = bones.length;
    for (const q of this.solids) q.w.set(...q.s.at).applyMatrix4(this.rig.bone(q.s.bone).matrixWorld);
    // a picture may follow another in no time at all (a fast screen, a clock that counts in whole milliseconds): then nothing moves, but the bones are still bent.
    // (Speed is a distance over the step it was made in: with a step of 0 it was not a number, and a tail that is not a number never comes back)
    const steps = dt > 1e-6 ? Math.max(1, Math.ceil(dt / (1 / 90))) : 0, h = Math.min(dt, 0.1) / Math.max(1, steps), was = this.h || h; if (steps) this.h = h;
    for (let s = 0; s < steps; s++) {
      // what it hangs on moves evenly through the substeps: moved all at once, each step's catching up became a shake
      const f = (s + 1) / steps;
      this.p[0].copy(this.was[0]).lerp(want[0], f); this.old[0].copy(this.p[0]);
      for (let i = 1; i < n; i++) {
        const t = i / (n - 1), k = this.stiff + (this.tipStiff - this.stiff) * t, p = this.p[i], o = this.old[i];
        const g = s ? h : was, vx = (p.x - o.x) / g, vy = (p.y - o.y) / g, vz = (p.z - o.z) / g, dr = Math.exp(-this.drag * h);
        o.copy(p); const w = v3.copy(this.was[i]).lerp(want[i], f);
        p.x += (vx * dr + (w.x - p.x) * k * h) * h; p.y += (vy * dr + (w.y - p.y) * k * h - this.gravity * h) * h; p.z += (vz * dr + (w.z - p.z) * k * h) * h;
        if (this.floor !== null && p.y < this.floor) p.y = this.floor;
      }
      for (let it = 0; it < 2; it++) for (let i = 1; i < n; i++) {
        v0.copy(this.p[i]).sub(this.p[i - 1]); const L = v0.length() || 1e-3;
        this.p[i].copy(this.p[i - 1]).addScaledVector(v0, (this.len[i - 1] * sc) / L);
        for (const q of this.solids) { v0.copy(this.p[i]).sub(q.w); const d = v0.length() || 1e-3, k = q.keep[i] * sc; if (d < k) this.p[i].addScaledVector(v0, (k - d) / d); }
      }
    }
    want.forEach((w, i) => this.was[i].copy(w));
    for (let i = 0; i < n - 1; i++) {
      const b = bones[i];
      b.updateWorldMatrix(true, false);
      const child = bones[i + 1];
      const from = v1.copy(child.position).applyQuaternion(b.getWorldQuaternion(q1)).normalize();
      const to = v2.copy(this.p[i + 1]).sub(this.p[i]).normalize();
      const dq = new THREE.Quaternion().setFromUnitVectors(from, to);
      const pq = b.parent!.getWorldQuaternion(new THREE.Quaternion());
      b.quaternion.copy(pq.invert().multiply(dq.multiply(q1)));
      b.updateWorldMatrix(false, false);
    }
    bones[n - 1].updateWorldMatrix(false, true);
  }
}

/** curves for a blow: slow to gather, quick to land, long to settle */
export const ease = {
  in2: (t: number): number => t * t,
  in3: (t: number): number => t * t * t,
  out2: (t: number): number => 1 - (1 - t) * (1 - t),
  out3: (t: number): number => 1 - (1 - t) ** 3,
  out5: (t: number): number => 1 - (1 - t) ** 5,
  io: (t: number): number => t * t * (3 - 2 * t),
  back: (t: number): number => { const c = 1.9; return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2; },
};
export const clamp01 = (t: number): number => (t < 0 ? 0 : t > 1 ? 1 : t);

/** a track of poses at times (0 to 1), blended with the ease each one names */
export interface Key { t: number; p: Pose; e?: (t: number) => number }
export function playKeys(rig: Rig, keys: Key[], t: number, w = 1): void {
  let i = 0;
  while (i < keys.length - 1 && keys[i + 1].t <= t) i++;
  const a = keys[i], b = keys[i + 1];
  if (!b) { rig.add(a.p, w); return; }
  const f = (b.e ?? ease.io)(clamp01((t - a.t) / (b.t - a.t)));
  // blend the two as numbers, not one on top of the other: the turns are small enough and it never double-bends
  const out: Record<string, number[]> = {};
  for (const n in a.p) out[n] = a.p[n].map((x) => x * (1 - f));
  for (const n in b.p) { const o = out[n] ?? (out[n] = []); b.p[n].forEach((x, k) => { o[k] = (o[k] ?? 0) + x * f; }); while (o.length < 3) o.push(0); if (o.length > 3) while (o.length < 6) o.push(0); }
  rig.add(out, w);
}
