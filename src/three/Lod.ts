/**
 * Lod - coarser cuts of a mesh, kept behind its own triangles in the one index: near it is drawn whole, far off with a
 * quarter of them, and its shadow with a tenth. No second copy of anything: a cut is a range of the index.
 *
 *   await Lod.ready;  Lod.cut(geometry);  Lod.wear(mesh, () => (far() ? 1 : 0));
 *
 * Before `ready`, or where there is no WebAssembly, `cut` does nothing and everything is drawn whole. The cutting is meshoptimizer's
 * (Arseny Kapoulkine, MIT; it comes with three).
 */
/// <reference path="./meshopt.d.ts" />
import * as THREE from 'three';
import { MeshoptSimplifier } from 'three/examples/jsm/libs/meshopt_simplifier.module.js';

export interface Cut { /** the share of the triangles to keep */ keep: number; /** how far the surface may move, as a share of its size */ error: number; /** colours and normals do not matter (a shadow) */ blind?: boolean; /** a thing put together from many small hard-edged parts: their edges may be joined across, or hardly a triangle can go */ loose?: boolean; /** the attribute that says which part a corner is of: every part (and every colour) is cut by itself, so none runs into another */ parts?: string }
/** [0] is the whole thing; the last is for its shadow */
export type Cuts = [start: number, count: number][];
let able = false;
/** the usual two: for far off, and for the shadow */
const USUAL: readonly Cut[] = [{ keep: 0.25, error: 0.012 }, { keep: 0.1, error: 0.02, blind: true }];

/** its triangles, sorted by the part they are of (and by colour, where colour matters) */
function apart(ix: Uint32Array, g: THREE.BufferGeometry, name: string, hues: boolean): Uint32Array[] {
  const a = g.getAttribute(name), c = hues ? g.getAttribute('color') : null, by = new Map<string, number[]>(); if (!a) return [ix];
  for (let t = 0; t < ix.length; t += 3) {
    const i = ix[t]; let k = `${a.getX(i)}`; if (hues) { for (let q = 1; q < a.itemSize; q++) k += `,${a.getComponent(i, q)}`; if (c) k += `/${c.getX(i).toFixed(2)},${c.getY(i).toFixed(2)},${c.getZ(i).toFixed(2)}`; }
    let l = by.get(k); if (!l) by.set(k, l = []); l.push(ix[t], ix[t + 1], ix[t + 2]);
  }
  return [...by.values()].map((l) => new Uint32Array(l));
}

export const Lod = {
  ready: (MeshoptSimplifier.supported ? MeshoptSimplifier.ready.then(() => { able = true; }) : Promise.resolve()) as Promise<void>,
  cut(g: THREE.BufferGeometry, cuts: readonly Cut[] = USUAL): Cuts | null {
    if (g.userData.cuts) return g.userData.cuts as Cuts; const ix = g.index, pos = g.getAttribute('position') as THREE.BufferAttribute;
    if (!able || !ix || ix.count < 360 || !(pos.array instanceof Float32Array)) return null;
    const whole = ix.array instanceof Uint32Array ? ix.array : new Uint32Array(ix.array), P = pos.array, n = pos.count, nor = g.getAttribute('normal'), col = g.getAttribute('color');
    const seen = new Float32Array(n * 6); for (let i = 0; i < n; i++) { if (nor) { seen[i * 6] = nor.getX(i); seen[i * 6 + 1] = nor.getY(i); seen[i * 6 + 2] = nor.getZ(i); } if (col) { seen[i * 6 + 3] = col.getX(i); seen[i * 6 + 4] = col.getY(i); seen[i * 6 + 5] = col.getZ(i); } }
    const at: Cuts = [[0, whole.length]], all: Uint32Array[] = [whole]; let end = whole.length;
    for (const c of cuts) {
      const want = Math.floor((whole.length * c.keep) / 3) * 3;
      const how = [...(c.loose ? ['Permissive'] : []), ...(c.loose && !c.blind ? [] : ['Prune'])], n = c.blind ? 0 : c.loose ? 0.25 : 0.4, h = c.blind ? 0 : 0.8;
      const some = (ix: Uint32Array, to: number): Uint32Array => MeshoptSimplifier.simplifyWithAttributes(ix, P, 3, seen, 6, [n, n, n, h, h, h], null, to, c.error, how)[0];
      const outs = c.parts ? apart(whole, g, c.parts, !c.blind).map((ix) => (ix.length <= 36 ? ix : some(ix, Math.floor((ix.length * c.keep) / 3) * 3))) : [some(whole, want)];
      const from = end; for (const o of outs) { all.push(o); end += o.length; } at.push([from, end - from]);
    }
    const big = n > 65535 ? new Uint32Array(end) : new Uint16Array(end); let o = 0; for (const a of all) { big.set(a, o); o += a.length; }
    g.setIndex(new THREE.BufferAttribute(big, 1)); return Lod.mark(g, at);
  },
  /** a geometry whose index already holds these cuts (cut on another thread, say) */
  mark(g: THREE.BufferGeometry, at: Cuts): Cuts { g.userData.cuts = at; g.setDrawRange(...at[0]); return at; },
  /** drawn from now on by whichever cut `which` says, and its shadow from the last */
  wear(m: THREE.Mesh, which: () => number = () => 0): void {
    const g = m.geometry, at = g.userData.cuts as Cuts | undefined; if (!at) return;
    m.onBeforeRender = () => { g.setDrawRange(...at[Math.min(which(), at.length - 1)]); }; m.onAfterRender = () => { g.setDrawRange(...at[0]); };
    m.onBeforeShadow = () => { g.setDrawRange(...at[at.length - 1]); }; m.onAfterShadow = () => { g.setDrawRange(...at[0]); };
  },
};
