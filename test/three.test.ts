import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Sculpt } from '../src/three/Sculpt';
import { Chain, Rig, playKeys } from '../src/three/Rig';
import { ChaseCamera } from '../src/three/ChaseCamera';

describe('Sculpt', () => {
  const ball = (): Sculpt => { const s = new Sculpt(); s.lump({ cell: 0.12 }).ball('a', [0, 0, 0], 1, 0xff0000); return s; };
  it('bakes a ball to a closed surface that lies on the ball', () => {
    const { geometry: g, triangles } = ball().bake();
    const p = g.attributes.position; let worst = 0;
    for (let i = 0; i < p.count; i++) worst = Math.max(worst, Math.abs(Math.hypot(p.getX(i), p.getY(i), p.getZ(i)) - 1));
    expect(worst).toBeLessThan(0.03);
    // a closed surface: every edge is shared by exactly two triangles
    const ix = g.index!, edges = new Map<string, number>();
    for (let i = 0; i < ix.count; i += 3) for (let e = 0; e < 3; e++) { const a = ix.getX(i + e), b = ix.getX(i + ((e + 1) % 3)); const k = a < b ? `${a}_${b}` : `${b}_${a}`; edges.set(k, (edges.get(k) ?? 0) + 1); }
    expect([...edges.values()].every((n) => n === 2)).toBe(true);
    expect(triangles).toBe(ix.count / 3);
  });
  it('winds its triangles outward', () => {
    const { geometry: g } = ball().bake(); const p = g.attributes.position, ix = g.index!; const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]; let out = 0, n = 0;
    for (let i = 0; i < ix.count; i += 3) { v.forEach((q, e) => q.fromBufferAttribute(p, ix.getX(i + e))); const c = v[1].clone().sub(v[0]).cross(v[2].clone().sub(v[0])); n++; if (c.dot(v[0]) > 0) out++; }
    expect(out / n).toBeGreaterThan(0.99);
  });
});

describe('Rig', () => {
  const rig = (): Rig => new Rig([{ name: 'hip', at: [0, 2, 0] }, { name: 'knee', at: [0, 1, 0.1], parent: 'hip' }, { name: 'foot', at: [0, 0, 0], parent: 'knee' }]);
  const at = (r: Rig, n: string): THREE.Vector3 => { r.root.updateMatrixWorld(true); return new THREE.Vector3().setFromMatrixPosition(r.bone(n).matrixWorld); };
  it('reaches a place with two bones, the knee on the side it is told', () => {
    const r = rig(), t = new THREE.Vector3(0.4, 0.5, 0.3); r.reach('hip', 'knee', 'foot', t, new THREE.Vector3(0, 0, 1));
    expect(at(r, 'foot').distanceTo(t)).toBeLessThan(0.01); expect(at(r, 'knee').z).toBeGreaterThan(0.15);
  });
  it('does not stretch toward what is too far', () => {
    const r = rig(); r.reach('hip', 'knee', 'foot', new THREE.Vector3(0, -9, 0), new THREE.Vector3(0, 0, 1));
    expect(at(r, 'foot').y).toBeGreaterThan(-0.05); expect(Number.isFinite(at(r, 'foot').y)).toBe(true);
  });
  it('refuses a bone whose parent is not there', () => { expect(() => new Rig([{ name: 'a', at: [0, 0, 0], parent: 'nobody' }])).toThrow(); });
  it('plays keys from one pose to the next', () => {
    const r = rig(); playKeys(r, [{ t: 0, p: { hip: [0, 0, 0] } }, { t: 1, p: { hip: [1, 0, 0] } }], 1);
    expect(2 * Math.acos(Math.min(1, r.bone('hip').quaternion.w))).toBeCloseTo(1, 1);
  });
});

describe('Chain', () => {
  // a tail of three behind a ball, and the ball's own turn throws it against the ball
  const swing = (solid: boolean): number => {
    const r = new Rig([{ name: 'hip', at: [0, 2, 0] }, { name: 'a', at: [0, 2, -1], parent: 'hip' }, { name: 'b', at: [0, 2, -2], parent: 'a' }, { name: 'c', at: [0, 2, -3], parent: 'b' }]);
    const c = new Chain(r, ['a', 'b', 'c'], { stiff: 60, tipStiff: 20, floor: null, ...(solid ? { solids: [{ bone: 'hip', at: [0, 0, 0] as const, r: 1 }], fat: [0.2, 0.2] as const } : {}) });
    let near = 9; for (let i = 0; i < 90; i++) { r.clear(); r.root.rotation.y = i * 0.25; r.turn('a', 0, 2.6 * Math.sin(i * 0.3), 0); r.root.updateMatrixWorld(true); c.update(1 / 60); if (i > 5) near = Math.min(near, c.point(2).distanceTo(new THREE.Vector3(0, 2, 0))); }
    return near;
  };
  it('goes round a solid it hangs on, where without one it goes through', () => { expect(swing(false)).toBeLessThan(0.9); expect(swing(true)).toBeGreaterThan(1.1); });
});

describe('ChaseCamera', () => {
  it('stands behind, looks the way it is turned, and never goes under the floor', () => {
    const c = new THREE.PerspectiveCamera(55, 1.6, 0.1, 100), k = new ChaseCamera(c, { distance: 10, height: 4, shoulder: 0 });
    k.yaw = Math.PI / 2; k.pitch = 0.1; k.update(new THREE.Vector3(), 1 / 60);
    expect(c.position.x).toBeLessThan(-8); expect(c.getWorldDirection(new THREE.Vector3()).x).toBeGreaterThan(0.9);
    k.look(0, -9); k.update(new THREE.Vector3(), 1 / 60); expect(c.position.y).toBeGreaterThan(0);
  });
});
