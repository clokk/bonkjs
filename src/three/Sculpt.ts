/**
 * Sculpt - a body made in code, the way one is made in clay. You press primitives together (balls, tapered limbs, eggs,
 * boxes), each hung on a bone and each with a colour; where two meet they melt into one another, and so do their
 * colours and their hold on the bones. What comes out is ONE smooth skinned mesh with normals, painted colour, gloss,
 * glow and baked occlusion: a vinyl toy, not a stack of spheres.
 *
 *   const s = new Sculpt();
 *   s.lump({ k: 0.5 })                      // a lump of clay: everything in it melts together
 *     .ball('chest', [0, 4, 0], 1.6, BLUE)
 *     .limb('arm', [1.2, 4.5, 0], [2, 3, 0.4], 0.6, 0.4, BLUE)
 *     .dent('chest', [0, 4, 1.8], 0.8);     // pressed in
 *   s.lump({ k: 0.05, gloss: 0.9 }).horn('head', [0, 6, 0], [0, 7.5, -0.4], 0.4, BONE);  // a hard part of its own
 *   const { geometry } = s.bake({ cell: 0.1, bones: rig.names });
 *
 * Meshed with surface nets over only the blocks the surface passes through, then every vertex is pulled exactly onto
 * the surface, so a coarse grid still gives a clean form. A body of 20,000 vertices takes a few tenths of a second.
 */
import * as THREE from 'three';

export type V3 = readonly [number, number, number];
type Kind = 0 | 1 | 2 | 3;   // ball, limb (round cone), egg, box

interface Prim {
  kind: Kind; add: boolean;
  bone: string; bone2: string | null;
  a: V3; b: V3; ra: number; rb: number;
  r: V3; q: number[] | null;    // egg and box: half sizes and the inverse turn (3x3, row major)
  k: number; round: number;
  col: [number, number, number];
  // a sphere it is inside of, to skip it by
  cx: number; cy: number; cz: number; cr: number;
}

export interface LumpOptions {
  /** how far the pieces of this lump melt into one another (units) */
  k?: number;
  gloss?: number; glow?: number;
  /** 0 hard (horn, tin) to 1 soft (skin): how wide and warm the edge of its shadow is */
  skin?: number;
  /** grow the whole lump by this much: scales, pebbles. Kept under a cell's width of slope or it breaks up */
  bump?: (x: number, y: number, z: number) => number;
  /** paint over the melted colour: change `c` in place (linear rgb). `n` is the way the surface faces */
  paint?: (c: [number, number, number], p: V3, n: V3) => void;
  /** a finer or coarser grid than the rest */
  cell?: number;
}

const tmpC = new THREE.Color();
export const linear = (hex: number): [number, number, number] => { tmpC.setHex(hex); return [tmpC.r, tmpC.g, tmpC.b]; };

function invTurn(e: V3): number[] {
  const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(e[0], e[1], e[2])).elements;
  // the inverse of a turn is its transpose; three keeps columns, so read them as rows
  return [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]];
}

function dist(p: Prim, x: number, y: number, z: number): number {
  if (p.kind === 0) return Math.hypot(x - p.a[0], y - p.a[1], z - p.a[2]) - p.ra;
  if (p.kind === 1) {
    const bx = p.b[0] - p.a[0], by = p.b[1] - p.a[1], bz = p.b[2] - p.a[2];
    const px = x - p.a[0], py = y - p.a[1], pz = z - p.a[2];
    const l2 = bx * bx + by * by + bz * bz, rr = p.ra - p.rb, a2 = l2 - rr * rr, il2 = 1 / l2;
    const yy = px * bx + py * by + pz * bz, zz = yy - l2;
    const vx = px * l2 - bx * yy, vy = py * l2 - by * yy, vz = pz * l2 - bz * yy;
    const x2 = vx * vx + vy * vy + vz * vz, y2 = yy * yy * l2, z2 = zz * zz * l2;
    const k = Math.sign(rr) * rr * rr * x2;
    if (Math.sign(zz) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - p.rb;
    if (Math.sign(yy) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - p.ra;
    return (Math.sqrt(x2 * a2 * il2) + yy * rr) * il2 - p.ra;
  }
  let dx = x - p.a[0], dy = y - p.a[1], dz = z - p.a[2];
  if (p.q) {
    const q = p.q, ax = dx, ay = dy, az = dz;
    dx = q[0] * ax + q[1] * ay + q[2] * az; dy = q[3] * ax + q[4] * ay + q[5] * az; dz = q[6] * ax + q[7] * ay + q[8] * az;
  }
  if (p.kind === 2) {
    const k0 = Math.hypot(dx / p.r[0], dy / p.r[1], dz / p.r[2]);
    if (k0 < 1e-4) return -Math.min(p.r[0], p.r[1], p.r[2]);
    const k1 = Math.hypot(dx / (p.r[0] * p.r[0]), dy / (p.r[1] * p.r[1]), dz / (p.r[2] * p.r[2]));
    return k0 * (k0 - 1) / k1;
  }
  const ex = Math.abs(dx) - p.r[0] + p.round, ey = Math.abs(dy) - p.r[1] + p.round, ez = Math.abs(dz) - p.r[2] + p.round;
  return Math.hypot(Math.max(ex, 0), Math.max(ey, 0), Math.max(ez, 0)) + Math.min(Math.max(ex, ey, ez), 0) - p.round;
}

export class Lump {
  readonly prims: Prim[] = [];
  private mir = false;
  constructor(readonly o: LumpOptions) {}

  /** everything pressed on inside `f` is pressed on again on the other side (x to -x; a bone `armL` becomes `armR`) */
  mirror(f: (l: this) => void): this { this.mir = true; f(this); this.mir = false; return this; }

  private push(p: Omit<Prim, 'cx' | 'cy' | 'cz' | 'cr'>, e: V3 | null): this {
    const put = (q: Omit<Prim, 'cx' | 'cy' | 'cz' | 'cr'>): void => {
      let cx = q.a[0], cy = q.a[1], cz = q.a[2], cr = q.ra;
      if (q.kind === 1) {
        cx = (q.a[0] + q.b[0]) / 2; cy = (q.a[1] + q.b[1]) / 2; cz = (q.a[2] + q.b[2]) / 2;
        cr = Math.hypot(q.a[0] - q.b[0], q.a[1] - q.b[1], q.a[2] - q.b[2]) / 2 + Math.max(q.ra, q.rb);
      } else if (q.kind === 2) cr = Math.max(q.r[0], q.r[1], q.r[2]);
      else if (q.kind === 3) cr = Math.hypot(q.r[0], q.r[1], q.r[2]);
      this.prims.push({ ...q, cx, cy, cz, cr });
    };
    put(p);
    if (this.mir) {
      const m = (v: V3): V3 => [-v[0], v[1], v[2]];
      const other = (b: string | null): string | null => b && b.replace(/L(\d*)$/, 'R$1');
      put({ ...p, a: m(p.a), b: m(p.b), bone: other(p.bone)!, bone2: other(p.bone2), q: e ? invTurn([e[0], -e[1], -e[2]]) : null });
    }
    return this;
  }
  private base(bone: string | [string, string], col: number, k?: number): Pick<Prim, 'bone' | 'bone2' | 'col' | 'k' | 'add' | 'b' | 'rb' | 'r' | 'q' | 'round'> {
    return { bone: Array.isArray(bone) ? bone[0] : bone, bone2: Array.isArray(bone) ? bone[1] : null, col: linear(col), k: k ?? this.o.k ?? 0.3, add: true, b: [0, 0, 0], rb: 0, r: [0, 0, 0], q: null, round: 0 };
  }
  ball(bone: string, c: V3, r: number, col: number, k?: number): this { return this.push({ ...this.base(bone, col, k), kind: 0, a: c, ra: r }, null); }
  /** a tapered limb. Two bones: its hold runs from the first at `a` to the second at `b` */
  limb(bone: string | [string, string], a: V3, b: V3, ra: number, rb: number, col: number, k?: number): this { return this.push({ ...this.base(bone, col, k), kind: 1, a, b, ra, rb }, null); }
  /** a limb that comes to a point */
  horn(bone: string, a: V3, b: V3, ra: number, col: number, k?: number): this { return this.limb(bone, a, b, ra, Math.max(0.015, ra * 0.06), col, k); }
  /** half sizes, and a turn (radians, x then y then z) */
  egg(bone: string, c: V3, r: V3, col: number, turn?: V3, k?: number): this { return this.push({ ...this.base(bone, col, k), kind: 2, a: c, ra: 0, r, q: turn ? invTurn(turn) : null }, turn ?? null); }
  box(bone: string, c: V3, r: V3, col: number, turn?: V3, round = 0.08, k?: number): this { return this.push({ ...this.base(bone, col, k), kind: 3, a: c, ra: 0, r, round: Math.min(round, r[0], r[1], r[2]), q: turn ? invTurn(turn) : null }, turn ?? null); }
  /** pressed in: a ball, an egg (give three sizes) taken away */
  dent(bone: string, c: V3, r: number | V3, k?: number, turn?: V3): this {
    const b = { ...this.base(bone, 0, k), add: false };
    return typeof r === 'number' ? this.push({ ...b, kind: 0, a: c, ra: r }, null) : this.push({ ...b, kind: 2, a: c, ra: 0, r, q: turn ? invTurn(turn) : null }, turn ?? null);
  }
  /** cut off by a limb-shaped groove: a mouth line, a seam */
  groove(bone: string, a: V3, b: V3, r: number, k?: number): this { return this.push({ ...this.base(bone, 0, k), add: false, kind: 1, a, b, ra: r, rb: r * 0.98 }, null); }

  /** the distance to the lump, over a chosen few of its pieces */
  d(ps: Prim[], x: number, y: number, z: number): number {
    let d = 1e9;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i], e = dist(p, x, y, z), k = p.k;
      if (p.add) {
        const h = k > 0 ? Math.max(k - Math.abs(d - e), 0) / k : 0;
        d = Math.min(d, e) - h * h * k * 0.25;
      } else {
        const h = k > 0 ? Math.max(k - Math.abs(d + e), 0) / k : 0;
        d = Math.max(d, -e) + h * h * k * 0.25;
      }
    }
    return this.o.bump ? d - this.o.bump(x, y, z) : d;
  }
}

export interface BakeOptions {
  cell?: number;
  /** every cell, a lump's own too, this many times wider: 1.2 is a third fewer triangles. For smaller machines */
  coarser?: number;
  /** bone names in the order of the skeleton; left out, the mesh is not skinned */
  bones?: string[];
  /** how far the darkening of creases reaches (units) */
  occlusion?: number;
}
export interface Baked { geometry: THREE.BufferGeometry; vertices: number; triangles: number; ms: number }

const B = 6;    // a block is this many cells a side

export class Sculpt {
  readonly lumps: Lump[] = [];
  lump(o: LumpOptions = {}): Lump { const l = new Lump(o); this.lumps.push(l); return l; }

  bake(o: BakeOptions = {}): Baked {
    const t0 = performance.now();
    const cell = o.cell ?? 0.12, reach = o.occlusion ?? 0.9;
    const P: number[] = [], N: number[] = [], C: number[] = [], S: number[] = [], SI: number[] = [], SW: number[] = [], I: number[] = [];
    const boneOf = new Map<string, number>((o.bones ?? []).map((n, i) => [n, i]));
    for (const l of this.lumps) this.mesh(l, (l.o.cell ?? cell) * (o.coarser ?? 1), boneOf, P, N, C, S, SI, SW, I);

    // occlusion: walk out along the normal; where the body is nearer than it should be, it is a crease
    const nv = P.length / 3;
    const all = this.lumps.flatMap((l) => l.prims.filter((p) => p.add));
    for (let v = 0; v < nv; v++) {
      const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2], nx = N[v * 3], ny = N[v * 3 + 1], nz = N[v * 3 + 2];
      let occ = 0, wt = 1;
      for (let s = 1; s <= 4; s++) {
        const h = (reach * s) / 4, px = x + nx * h, py = y + ny * h, pz = z + nz * h;
        let d = h;
        for (const p of all) {
          if (Math.hypot(px - p.cx, py - p.cy, pz - p.cz) - p.cr > d) continue;
          const e = dist(p, px, py, pz);
          if (e < d) d = e;
        }
        occ += ((h - Math.max(d, 0)) / h) * wt; wt *= 0.7;
      }
      S[v * 4 + 2] = Math.max(0.12, 1 - occ * 0.52);
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
    g.setAttribute('surf', new THREE.Float32BufferAttribute(S, 4));
    if (o.bones) {
      g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(SI, 4));
      g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(SW, 4));
    }
    g.setIndex(nv > 65535 ? new THREE.Uint32BufferAttribute(I, 1) : new THREE.Uint16BufferAttribute(I, 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return { geometry: g, vertices: nv, triangles: I.length / 3, ms: performance.now() - t0 };
  }

  private mesh(l: Lump, h: number, boneOf: Map<string, number>, P: number[], N: number[], C: number[], S: number[], SI: number[], SW: number[], I: number[]): void {
    const ps = l.prims, adds = ps.filter((p) => p.add);
    if (!adds.length) return;
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    const pad = h * 2.5 + (l.o.k ?? 0.3) * 0.3;
    for (const p of adds) {
      const c = [p.cx, p.cy, p.cz];
      for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], c[i] - p.cr - pad); hi[i] = Math.max(hi[i], c[i] + p.cr + pad); }
    }
    const nx = Math.ceil((hi[0] - lo[0]) / h / B), ny = Math.ceil((hi[1] - lo[1]) / h / B), nz = Math.ceil((hi[2] - lo[2]) / h / B);
    const GX = nx * B + 1, GY = ny * B + 1;
    const vert = new Map<number, number>();         // cell -> vertex
    const near = new Map<number, Prim[]>();         // block -> the pieces that matter there
    const val = new Map<number, Float32Array>();    // block -> its (B+1)^3 corners
    const M = B + 1, rad = (B * h * Math.sqrt(3)) / 2;
    const key = (i: number, j: number, k: number): number => i + (GX + 1) * (j + (GY + 1) * k);
    const maxK = Math.max(...ps.map((p) => p.k));

    for (let bz = 0; bz < nz; bz++) for (let by = 0; by < ny; by++) for (let bx = 0; bx < nx; bx++) {
      const cx = lo[0] + (bx + 0.5) * B * h, cy = lo[1] + (by + 0.5) * B * h, cz = lo[2] + (bz + 0.5) * B * h;
      let least = 1e9;
      for (const p of adds) least = Math.min(least, Math.hypot(cx - p.cx, cy - p.cy, cz - p.cz) - p.cr);
      if (least > rad + maxK) continue;
      const here = ps.filter((p) => Math.hypot(cx - p.cx, cy - p.cy, cz - p.cz) - p.cr < rad + p.k + h * 2 + 0.05);
      if (!here.some((p) => p.add)) continue;
      const d0 = l.d(here, cx, cy, cz);
      if (Math.abs(d0) > rad * 2.2 + maxK) continue;
      const v = new Float32Array(M * M * M);
      let neg = false, pos = false;
      for (let k = 0, n = 0; k < M; k++) for (let j = 0; j < M; j++) for (let i = 0; i < M; i++, n++) {
        const d = l.d(here, lo[0] + (bx * B + i) * h, lo[1] + (by * B + j) * h, lo[2] + (bz * B + k) * h);
        v[n] = d; if (d < 0) neg = true; else pos = true;
      }
      if (!neg || !pos) continue;
      const bk = bx + nx * (by + ny * bz);
      near.set(bk, here); val.set(bk, v);
    }

    const w: number[] = new Array(8);
    const base0 = P.length / 3;
    const wBone = new Map<number, number>();
    for (const [bk, v] of val) {
      const bx = bk % nx, by = Math.floor(bk / nx) % ny, bz = Math.floor(bk / (nx * ny));
      const here = near.get(bk)!;
      for (let k = 0; k < B; k++) for (let j = 0; j < B; j++) for (let i = 0; i < B; i++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) { w[c] = v[(i + (c & 1)) + M * ((j + ((c >> 1) & 1)) + M * (k + (c >> 2)))]; if (w[c] < 0) mask |= 1 << c; }
        if (mask === 0 || mask === 255) continue;
        let sx = 0, sy = 0, sz = 0, n = 0;
        for (let a = 0; a < 8; a++) for (let ax = 0; ax < 3; ax++) {
          const b = a | (1 << ax);
          if (b === a || ((mask >> a) & 1) === ((mask >> b) & 1)) continue;
          const t = w[a] / (w[a] - w[b]);
          sx += (a & 1) + (ax === 0 ? t : 0); sy += ((a >> 1) & 1) + (ax === 1 ? t : 0); sz += (a >> 2) + (ax === 2 ? t : 0); n++;
        }
        const gi = bx * B + i, gj = by * B + j, gk = bz * B + k;
        let x = lo[0] + (gi + sx / n) * h, y = lo[1] + (gj + sy / n) * h, z = lo[2] + (gk + sz / n) * h;
        // onto the surface itself, but never out of its own cell by more than half of one
        const x0 = x, y0 = y, z0 = z, e = h * 0.2;
        let gx = 0, gy = 1, gz = 0;
        for (let it = 0; it < 3; it++) {
          const d = l.d(here, x, y, z);
          gx = l.d(here, x + e, y, z) - l.d(here, x - e, y, z);
          gy = l.d(here, x, y + e, z) - l.d(here, x, y - e, z);
          gz = l.d(here, x, y, z + e) - l.d(here, x, y, z - e);
          const gl = Math.hypot(gx, gy, gz) || 1;
          if (it === 2) { gx /= gl; gy /= gl; gz /= gl; break; }
          const slope = gl / (2 * e), step = Math.max(-h * 0.5, Math.min(h * 0.5, d / Math.max(slope, 0.35)));
          x -= (gx / gl) * step; y -= (gy / gl) * step; z -= (gz / gl) * step;
        }
        if (Math.abs(x - x0) > h * 0.8 || Math.abs(y - y0) > h * 0.8 || Math.abs(z - z0) > h * 0.8) { x = x0; y = y0; z = z0; }

        // colour and hold: every piece near here has a say, the nearer the more
        let cr = 0, cg = 0, cb = 0, cw = 0, best = 1e9;
        for (const p of here) if (p.add) best = Math.min(best, dist(p, x, y, z));
        wBone.clear();
        const soft = Math.max(0.05, l.o.k ?? 0.3);
        for (const p of here) {
          if (!p.add) continue;
          const d = dist(p, x, y, z) - best;
          const c = Math.exp(-(d * d) / (soft * soft * 0.08));
          cr += p.col[0] * c; cg += p.col[1] * c; cb += p.col[2] * c; cw += c;
          const hw = Math.exp(-(d * d) / (soft * soft * 0.5));
          const i0 = boneOf.get(p.bone) ?? 0;
          if (p.bone2 !== null) {
            const ex = p.b[0] - p.a[0], ey = p.b[1] - p.a[1], ez = p.b[2] - p.a[2];
            let t = ((x - p.a[0]) * ex + (y - p.a[1]) * ey + (z - p.a[2]) * ez) / (ex * ex + ey * ey + ez * ez);
            t = t < 0 ? 0 : t > 1 ? 1 : t; t = t * t * (3 - 2 * t);
            const i1 = boneOf.get(p.bone2) ?? 0;
            wBone.set(i0, (wBone.get(i0) ?? 0) + hw * (1 - t)); wBone.set(i1, (wBone.get(i1) ?? 0) + hw * t);
          } else wBone.set(i0, (wBone.get(i0) ?? 0) + hw);
        }
        const c: [number, number, number] = [cr / cw, cg / cw, cb / cw];
        l.o.paint?.(c, [x, y, z], [gx, gy, gz]);
        vert.set(key(gi, gj, gk), P.length / 3);
        P.push(x, y, z); N.push(gx, gy, gz); C.push(c[0], c[1], c[2]);
        S.push(l.o.gloss ?? 0.35, l.o.glow ?? 0, 1, l.o.skin ?? 0.6);
        const top = [...wBone.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
        let tw = 0; for (const t of top) tw += t[1];
        for (let q = 0; q < 4; q++) { SI.push(top[q]?.[0] ?? 0); SW.push(top[q] ? top[q][1] / tw : 0); }
      }
    }

    // a square for every crossed edge, between the four cells round it
    for (const [bk, v] of val) {
      const bx = bk % nx, by = Math.floor(bk / nx) % ny, bz = Math.floor(bk / (nx * ny));
      for (let k = 0; k < B; k++) for (let j = 0; j < B; j++) for (let i = 0; i < B; i++) {
        const a = v[i + M * (j + M * k)] < 0;
        const gi = bx * B + i, gj = by * B + j, gk = bz * B + k;
        for (let ax = 0; ax < 3; ax++) {
          const b = v[(i + (ax === 0 ? 1 : 0)) + M * ((j + (ax === 1 ? 1 : 0)) + M * (k + (ax === 2 ? 1 : 0)))] < 0;
          if (a === b) continue;
          let q0: number | undefined, q1: number | undefined, q2: number | undefined, q3: number | undefined;
          if (ax === 0) { q0 = vert.get(key(gi, gj, gk)); q1 = vert.get(key(gi, gj - 1, gk)); q2 = vert.get(key(gi, gj - 1, gk - 1)); q3 = vert.get(key(gi, gj, gk - 1)); }
          else if (ax === 1) { q0 = vert.get(key(gi, gj, gk)); q1 = vert.get(key(gi, gj, gk - 1)); q2 = vert.get(key(gi - 1, gj, gk - 1)); q3 = vert.get(key(gi - 1, gj, gk)); }
          else { q0 = vert.get(key(gi, gj, gk)); q1 = vert.get(key(gi - 1, gj, gk)); q2 = vert.get(key(gi - 1, gj - 1, gk)); q3 = vert.get(key(gi, gj - 1, gk)); }
          if (q0 === undefined || q1 === undefined || q2 === undefined || q3 === undefined) continue;
          if (q0 < base0 || q1 < base0 || q2 < base0 || q3 < base0) continue;
          if (a) I.push(q0, q1, q2, q0, q2, q3); else I.push(q0, q2, q1, q0, q3, q2);
        }
      }
    }
  }
}
