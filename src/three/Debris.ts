/**
 * Debris - hundreds of lumps of a thing that has been broken, each with weight: they fly, tumble, bounce, are kicked
 * by whoever wades through them, and come to rest FLAT ON THE HEAP. The heap is the trick: the ground remembers how
 * much has come down on each square of it, so later pieces land on earlier ones and a fallen building leaves a mound,
 * without one piece ever asking about another. Then they sink away, oldest first, when the pool needs them.
 */
import * as THREE from 'three';

export interface DebrisOptions { capacity?: number; gravity?: number; /** the square of ground the heap is kept over: half sizes, and a square's side */ halfX?: number; halfZ?: number; square?: number; groundAt?: (x: number, z: number) => number }

const S = 14;   // x y z, vx vy vz, spin axis xyz, spin speed, sx sy sz, state time
export class Debris {
  readonly mesh: THREE.InstancedMesh;
  readonly capacity: number;
  private d: Float32Array; private q: Float32Array; private state: Uint8Array;   // 0 none, 1 flying, 2 lying, 3 sinking
  private next = 0; private live = 0;
  private g: number; private hx: number; private hz: number; private sq: number; private nx: number; private nz: number;
  private heap: Float32Array; private ground: (x: number, z: number) => number;
  private m = new THREE.Matrix4(); private p = new THREE.Vector3(); private qq = new THREE.Quaternion(); private q2 = new THREE.Quaternion(); private s = new THREE.Vector3(); private a = new THREE.Vector3(); private c = new THREE.Color();
  /** a piece struck the ground: for a tap of dust or a sound (speed, place, size) */
  onLand: ((x: number, y: number, z: number, speed: number, size: number) => void) | null = null;

  constructor(geometry: THREE.BufferGeometry, material: THREE.Material, o: DebrisOptions = {}) {
    this.capacity = o.capacity ?? 2000; this.g = o.gravity ?? 34;
    this.hx = o.halfX ?? 200; this.hz = o.halfZ ?? 100; this.sq = o.square ?? 1.5;
    this.nx = Math.ceil((this.hx * 2) / this.sq); this.nz = Math.ceil((this.hz * 2) / this.sq);
    this.heap = new Float32Array(this.nx * this.nz); this.ground = o.groundAt ?? (() => 0);
    this.d = new Float32Array(this.capacity * S); this.q = new Float32Array(this.capacity * 4); this.state = new Uint8Array(this.capacity);
    this.mesh = new THREE.InstancedMesh(geometry, material, this.capacity);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * 3), 3);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.mesh.frustumCulled = false; this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.m.makeScale(0, 0, 0); for (let i = 0; i < this.capacity; i++) this.mesh.setMatrixAt(i, this.m);
    this.mesh.count = 0;
  }
  private cell(x: number, z: number): number {
    const i = Math.floor((x + this.hx) / this.sq), j = Math.floor((z + this.hz) / this.sq);
    return i < 0 || j < 0 || i >= this.nx || j >= this.nz ? -1 : i + j * this.nx;
  }
  /** how high the heap stands at a place, above the ground */
  heapAt(x: number, z: number): number { const c = this.cell(x, z); return c < 0 ? 0 : this.heap[c]; }

  add(x: number, y: number, z: number, vx: number, vy: number, vz: number, sx: number, sy: number, sz: number, color: number, spin = 6): void {
    const i = this.next; this.next = (this.next + 1) % this.capacity;
    if (this.state[i] >= 2) this.unheap(i);
    const o = i * S, d = this.d;
    d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = vx; d[o + 4] = vy; d[o + 5] = vz;
    const ax = Math.random() - 0.5, ay = Math.random() - 0.5, az = Math.random() - 0.5, l = Math.hypot(ax, ay, az) || 1;
    d[o + 6] = ax / l; d[o + 7] = ay / l; d[o + 8] = az / l; d[o + 9] = spin * (0.4 + Math.random());
    d[o + 10] = sx; d[o + 11] = sy; d[o + 12] = sz; d[o + 13] = 0;
    this.q[i * 4] = this.q[i * 4 + 1] = this.q[i * 4 + 2] = 0; this.q[i * 4 + 3] = 1;
    this.state[i] = 1; this.live = Math.max(this.live, i + 1);
    this.c.setHex(color); this.mesh.setColorAt(i, this.c); this.mesh.instanceColor!.needsUpdate = true;
  }
  private vol(i: number): number { const o = i * S; return (this.d[o + 10] * this.d[o + 11] * this.d[o + 12]) / (this.sq * this.sq) * 0.8; }
  private unheap(i: number): void { const c = this.cell(this.d[i * S], this.d[i * S + 2]); if (c >= 0) this.heap[c] = Math.max(0, this.heap[c] - this.vol(i)); }

  /** somebody goes through: what lies or flies within `r` is thrown out of the way */
  kick(x: number, y: number, z: number, r: number, vx: number, vz: number, up = 3): void {
    const d = this.d, r2 = r * r;
    for (let i = 0; i < this.live; i++) {
      if (this.state[i] === 0 || this.state[i] === 3) continue;
      const o = i * S, dx = d[o] - x, dz = d[o + 2] - z, q = dx * dx + dz * dz;
      if (q > r2 || d[o + 1] > y + r * 1.4) continue;
      if (this.state[i] === 2) { this.unheap(i); this.state[i] = 1; d[o + 13] = 0; d[o + 9] = 5 + Math.random() * 6; }
      const l = Math.sqrt(q) || 1, k = 1 - l / r;
      d[o + 3] += (dx / l) * 9 * k + vx * (0.25 + 0.35 * Math.random()); d[o + 5] += (dz / l) * 9 * k + vz * (0.25 + 0.35 * Math.random()); d[o + 4] += up * (0.4 + Math.random()) * k;
    }
  }
  clear(): void { this.state.fill(0); this.heap.fill(0); this.live = 0; this.next = 0; this.mesh.count = 0; }

  update(dt: number): void {
    const d = this.d, h = Math.min(dt, 1 / 20);
    let moved = false;
    for (let i = 0; i < this.live; i++) {
      const st = this.state[i]; if (st === 0 || st === 2) continue;
      moved = true;
      const o = i * S; d[o + 13] += h;
      if (st === 3) { d[o + 1] -= h * 0.8; if (d[o + 13] > 2.5) { this.state[i] = 0; this.m.makeScale(0, 0, 0); this.mesh.setMatrixAt(i, this.m); continue; } }
      else {
        d[o + 4] -= this.g * h;
        d[o] += d[o + 3] * h; d[o + 1] += d[o + 4] * h; d[o + 2] += d[o + 5] * h;
        this.a.set(d[o + 6], d[o + 7], d[o + 8]);
        this.qq.fromArray(this.q, i * 4); this.q2.setFromAxisAngle(this.a, d[o + 9] * h); this.qq.premultiply(this.q2).normalize(); this.qq.toArray(this.q, i * 4);
        const thin = Math.min(d[o + 10], d[o + 11], d[o + 12]) * 0.5;
        const fl = this.ground(d[o], d[o + 2]) + this.heapAt(d[o], d[o + 2]) + thin;
        if (d[o + 1] < fl && d[o + 4] < 0) {
          const sp = -d[o + 4];
          if (sp > 7) this.onLand?.(d[o], fl, d[o + 2], sp, d[o + 10]);
          d[o + 1] = fl; d[o + 4] = sp > 2.5 ? sp * (0.2 + 0.16 * Math.random()) : 0; d[o + 3] *= 0.55; d[o + 5] *= 0.55; d[o + 9] *= 0.5;
          if (d[o + 4] === 0 || Math.hypot(d[o + 3], d[o + 5]) < 0.6) {
            // at rest: down on its broad side, turned as it fell, a little askew
            const y = Math.atan2(2 * (this.qq.w * this.qq.y + this.qq.x * this.qq.z), 1 - 2 * (this.qq.y * this.qq.y + this.qq.x * this.qq.x));
            const sx = d[o + 10], sy = d[o + 11], sz = d[o + 12];
            this.qq.setFromEuler(new THREE.Euler(sz <= sx && sz <= sy ? Math.PI / 2 + (Math.random() - 0.5) * 0.5 : (Math.random() - 0.5) * 0.5, y, sx < sz && sx < sy ? Math.PI / 2 : (Math.random() - 0.5) * 0.5));
            this.qq.toArray(this.q, i * 4);
            this.state[i] = 2; const c = this.cell(d[o], d[o + 2]); if (c >= 0) this.heap[c] = Math.min(4, this.heap[c] + this.vol(i));
          }
        }
      }
      this.p.set(d[o], d[o + 1], d[o + 2]); this.s.set(d[o + 10], d[o + 11], d[o + 12]); this.qq.fromArray(this.q, i * 4);
      this.mesh.setMatrixAt(i, this.m.compose(this.p, this.qq, this.s));
    }
    this.mesh.count = this.live;
    if (moved) this.mesh.instanceMatrix.needsUpdate = true;
  }
  /** let what has lain there longest sink away: call now and then with how many */
  sweep(n: number): void { for (let k = 0, i = this.next; k < this.capacity && n > 0; k++, i = (i + 1) % this.capacity) if (this.state[i] === 2) { this.unheap(i); this.state[i] = 3; this.d[i * S + 13] = 0; n--; } }
}
