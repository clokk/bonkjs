import { beforeEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { SunLight } from 'three/examples/jsm/lights/SunLight.js';
import { Seen, type Worn } from '../src/three/Seen';

/** what three does with a scene, without a card: who is asked, in what order, and how many are drawn for the lens and for each shadow map */
function rig(sun = false) {
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(60, 1, 0.5, 300), light = sun ? new SunLight(0xffffff, 1) : null, f = new THREE.Frustum(), sent = new Map<THREE.BufferAttribute, { v: number; data: Float32Array }>();
  if (light) { light.castShadow = true; light.position.set(0.4, 1, 0.3); light.shadow.camera.far = 120; scene.add(light); }
  Seen.watch(scene, () => light as unknown as THREE.Light);
  const send = (a: THREE.BufferAttribute): void => { const h = sent.get(a); if (h && h.v === a.version) return; if (!h) sent.set(a, { v: a.version, data: (a.array as Float32Array).slice() }); else { h.v = a.version; const r = a.updateRanges.length ? a.updateRanges : [{ start: 0, count: a.array.length }]; for (const { start, count } of r) h.data.set((a.array as Float32Array).subarray(start, start + count), start); a.clearUpdateRanges(); } a.onUploadCallback(); };
  const upload = (m: THREE.InstancedMesh): void => { for (const a of Object.values(m.geometry.attributes)) if ((a as THREE.InstancedBufferAttribute).isInstancedBufferAttribute) send(a as THREE.BufferAttribute); send(m.instanceMatrix); };
  const xs = (m: THREE.InstancedMesh): number[] => [...Array(m.count).keys()].map((i) => sent.get(m.instanceMatrix)!.data[i * 16 + 12]);
  const draw = (shade = true): { lens: Map<THREE.Object3D, number[]>; maps: Map<THREE.Object3D, number[]>[] } => {
    scene.updateMatrixWorld(); cam.updateMatrixWorld(); const r = { shadowMap: { enabled: sun, autoUpdate: shade, needsUpdate: false } } as unknown as THREE.WebGLRenderer, none = null as never;
    scene.onBeforeRender(r, scene, cam, none, none, none); f.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    const list: THREE.InstancedMesh[] = [], out = { lens: new Map<THREE.Object3D, number[]>(), maps: [new Map<THREE.Object3D, number[]>(), new Map<THREE.Object3D, number[]>()] };
    scene.traverse((o) => { const m = o as THREE.InstancedMesh; if (m.isMesh && (!m.frustumCulled || m.intersectsFrustum(f))) { if (m.isInstancedMesh) upload(m); list.push(m); } });
    if (light && shade) for (const k of [0, 1]) { light.shadow.updateMatrices(light, cam); const g = light.shadow.getFrustum(k); scene.traverse((o) => { const m = o as THREE.InstancedMesh; if (!m.isInstancedMesh || !m.castShadow || (m.frustumCulled && !m.intersectsFrustum(g))) return; upload(m); m.onBeforeShadow(r, m, cam, light.shadow.getCamera(k), m.geometry, none, none); out.maps[k].set(m, xs(m)); m.onAfterShadow(r, m, cam, light.shadow.getCamera(k), m.geometry, none, none); }); }
    for (const m of list) { m.onBeforeRender(r, scene, cam, m.geometry, none, none); out.lens.set(m, m.isInstancedMesh ? xs(m) : []); m.onAfterRender(r, scene, cam, m.geometry, none, none); }
    scene.onAfterRender(r, scene, cam, none, none, none); return out;
  };
  /** a row of balls ten off, at these places across */
  const row = (at: number[], o: Worn = {}): THREE.InstancedMesh => { const g = new THREE.SphereGeometry(0.5, 8, 6), m = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial(), 16); g.setAttribute('num', new THREE.InstancedBufferAttribute(new Float32Array(16), 1)); lay(m, at); scene.add(m); return Seen.wear(m, o); };
  const lay = (m: THREE.InstancedMesh, at: number[]): void => { m.count = at.length; at.forEach((x, i) => { m.setMatrixAt(i, new THREE.Matrix4().setPosition(x, 0, -10)); (m.geometry.attributes.num.array as Float32Array)[i] = x; }); m.instanceMatrix.needsUpdate = true; m.geometry.attributes.num.needsUpdate = true; };
  return { scene, cam, draw, row, lay, sent };
}

describe('Seen', () => {
  beforeEach(() => { Seen.able = Seen.on = true; Seen.sight = null; Seen.high = 0; Seen.rise = () => 0; });
  it('draws those the lens can see, in the order they had, and gives the number back', () => {
    const r = rig(), m = r.row([90, 1, -80, 2, 0, 70, 3]); expect(r.draw().lens.get(m)).toEqual([1, 2, 0, 3]); expect(m.count).toBe(7);
    // every buffer went the same way
    expect([...r.sent.get(m.geometry.attributes.num as THREE.BufferAttribute)!.data.slice(0, 4)]).toEqual([1, 2, 0, 3]);
  });
  it('is never a picture late: turned round, what comes in is there at once', () => {
    const r = rig(), m = r.row([90, 1, -80, 2]); r.draw(); r.cam.lookAt(90, 0, -10); expect(r.draw().lens.get(m)).toContain(90); r.cam.lookAt(-80, 0, -10); expect(r.draw().lens.get(m)).toContain(-80); r.cam.lookAt(0, 0, 100); expect(r.draw().lens.has(m)).toBe(false);
  });
  it('does not draw a mesh at all when none can be seen, nor send its buffers', () => { const r = rig(), m = r.row([90, 80]); expect(r.draw().lens.has(m)).toBe(false); expect(r.sent.has(m.instanceMatrix)).toBe(false); });
  it('takes in what the shader does to it', () => { const r = rig(), m = r.row([14]); expect(r.draw().lens.has(m)).toBe(false); const far = r.row([14], { reach: 9 }); expect(r.draw().lens.get(far)).toEqual([14]); });
  it('keeps the owner\'s numbers when told to', () => {
    const r = rig(), m = r.row([90, 1, -80, 2, 0], { kept: true }); (m.geometry as THREE.BufferGeometry).setDrawRange(0, Infinity); expect(r.draw().lens.get(m)).toEqual([1, 2, 0]);
    expect([0, 1, 2, 3, 4].map((i) => m.instanceMatrix.array[i * 16 + 12])).toEqual([90, 1, -80, 2, 0]);
    m.setMatrixAt(3, new THREE.Matrix4().setPosition(4, 0, -10)); m.instanceMatrix.needsUpdate = true; expect(r.draw().lens.get(m)).toEqual([1, 4, 0]);
    r.cam.lookAt(90, 0, -10); expect(r.draw().lens.get(m)).toContain(90);
  });
  it('leaves nothing out of a shadow that a shadow map has in it', () => {
    const at = [60, 1, -50, 2, 25, 0, -20, 200], plain = rig(true), p = plain.row(at); Seen.on = false; const all = plain.draw(); Seen.on = true; expect(all.lens.get(p)).toHaveLength(8);
    const r = rig(true), m = r.row(at), few = r.draw(); m.castShadow = true; const out = r.draw(); expect(few.maps[0].size).toBe(0); expect(out.lens.get(m)).toEqual([1, 2, 0]);
    r.scene.updateMatrixWorld(); const sun = r.scene.children[0] as unknown as SunLight; for (const k of [0, 1]) { const want = at.filter((x) => sun.shadow.getFrustum(k).intersectsSphere(new THREE.Sphere(new THREE.Vector3(x, 0, -10), 0.5))), got = out.maps[k].get(m) ?? []; for (const x of want) expect(got).toContain(x); expect(got).not.toContain(200); }
  });
  it('sends the rest when a shadow map wants it, a picture after it was not wanted', () => {
    const r = rig(true), m = r.row([1, 25, 2, -20]); m.castShadow = true; expect(r.draw(false).lens.get(m)).toEqual([1, 2]); const out = r.draw(true); expect(new Set(out.maps[1].get(m))).toEqual(new Set([1, 2, 25, -20]));
  });
  it('a line goes where its body goes', () => {
    const r = rig(), m = r.row([90, 1, 2]), line = new THREE.InstancedMesh(m.geometry, new THREE.MeshBasicMaterial(), 1); line.instanceMatrix = m.instanceMatrix; line.count = 3; r.scene.add(line); Seen.wear(line, { as: m });
    const o = r.draw(); expect(o.lens.get(line)).toEqual([1, 2]); expect(line.count).toBe(3);
  });
  it('a body is asked about by the ball it is given, and lifted with the ground', () => {
    const r = rig(), m = new THREE.Mesh(new THREE.SphereGeometry(0.5), new THREE.MeshBasicMaterial()); r.scene.add(m); m.position.set(0, -40, -10); Seen.wear(m); expect(r.draw().lens.has(m)).toBe(false); Seen.high = 60; Seen.rise = () => 40; expect(r.draw().lens.has(m)).toBe(true);
    Seen.high = 0; const b = new THREE.Mesh(m.geometry, m.material); r.scene.add(b); let z = 10; Seen.wear(b, { ball: (s) => { s.center.set(0, 0, z); s.radius = 1; } }); expect(r.draw().lens.has(b)).toBe(false); z = -10; expect(r.draw().lens.has(b)).toBe(true);
  });
  it('goes by a body\'s bones, wherever they have reached', () => {
    const g = new THREE.BoxGeometry(1, 4, 1, 1, 8, 1), n = g.attributes.position.count, si = new Uint16Array(n * 4), sw = new Float32Array(n * 4); for (let i = 0; i < n; i++) { const u = (g.attributes.position.getY(i) + 2) / 4; si[i * 4 + 1] = 1; sw[i * 4] = 1 - u; sw[i * 4 + 1] = u; }
    g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4)); const a = new THREE.Bone(), b = new THREE.Bone(), m = new THREE.SkinnedMesh(g, new THREE.MeshBasicMaterial()), o = new THREE.Group(); a.position.y = -2; b.position.y = 4; a.add(b); o.add(a, m); o.updateMatrixWorld(true); m.bind(new THREE.Skeleton([a, b]));
    const ball = Seen.bones(m), s = new THREE.Sphere(), v = new THREE.Vector3(), r = rig(); r.scene.add(o); Seen.wear(m, { ball }); for (let k = 0; k < 40; k++) { a.rotation.set(k * 0.3, k * 0.17, 0); b.position.set(Math.sin(k) * 3, 4 + k * 0.4, 0); b.rotation.z = k; o.position.set(k, 0, -12); o.scale.setScalar(1 + k * 0.05); r.draw(); ball(s); for (let i = 0; i < n; i++) { m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld); expect(s.containsPoint(v) || v.distanceTo(s.center) < s.radius + 1e-4).toBe(true); } }
  });
  it('does nothing at all unless it was asked for first', () => {
    Seen.able = false; const r = rig(true), at = [90, 1, -80, 2], g = new THREE.SphereGeometry(0.5, 8, 6), m = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial(), 4); m.frustumCulled = false; const { onBeforeRender, onBeforeShadow, intersectsFrustum } = m;
    expect(Seen.wear(m, { kept: true })).toBe(m); Seen.ranked(m, () => 0); expect(m.frustumCulled).toBe(false); expect(Object.hasOwn(m, 'intersectsFrustum')).toBe(false); expect([m.onBeforeRender, m.onBeforeShadow, m.intersectsFrustum]).toEqual([onBeforeRender, onBeforeShadow, intersectsFrustum]); expect(Object.hasOwn(r.scene, 'onBeforeRender')).toBe(false);
    const q = r.row(at); expect(r.draw().lens.get(q)).toEqual(at);
  });
  it('can be put off and on while it runs: then all are there, in the order their owner gave them', () => {
    for (const kept of [true, false]) { const at = [90, 1, -80, 2, 0], r = rig(), m = r.row(at, { kept }); expect(r.draw().lens.get(m)).toEqual([1, 2, 0]); Seen.on = false; r.lay(m, at); expect(r.draw().lens.get(m)).toEqual(at); r.draw(); expect(r.draw().lens.get(m)).toEqual(at); Seen.on = true; expect(r.draw().lens.get(m)).toEqual([1, 2, 0]); }
  });
  it('loses nothing its owner writes in a picture where only a shadow wanted it and the maps were not drawn', async () => {
    const { Sight } = await import('../src/three/Sight'); const r = rig(true), at = [14, 90, 15], m = r.row(at, { kept: true }), sun = r.scene.children[0] as unknown as SunLight, S = (Seen.sight = new Sight()); m.castShadow = true;
    const look = (): void => { r.cam.updateMatrixWorld(); sun.updateMatrixWorld(); S.look(r.cam, sun); }; look(); expect(r.draw(false).lens.has(m)).toBe(false);
    m.setMatrixAt(1, new THREE.Matrix4().setPosition(1, 0, -10)); m.instanceMatrix.needsUpdate = true; look();
    expect(r.draw(false).lens.get(m)).toEqual([1]); expect([0, 1, 2].map((i) => m.instanceMatrix.array[i * 16 + 12])).toEqual([14, 1, 15]);
  });
  it('asks about what is kept only when the eye has gone somewhere, and misses nothing by it', async () => {
    const { Sight } = await import('../src/three/Sight'); const r = rig(true), at = [...Array(16).keys()].map((i) => (i - 8) * 6), m = r.row(at, { kept: true }), sun = r.scene.children[0] as unknown as SunLight, S = (Seen.sight = new Sight()), f = new THREE.Frustum(), b = new THREE.Sphere(new THREE.Vector3(), 0.5); m.castShadow = true; let holds = 0; const was = S.holds.bind(S); S.holds = (...q) => { holds++; return was(...q); };
    for (let i = 0; i < 200; i++) {
      r.cam.position.set(Math.sin(i * 0.03) * 12, 0, 0); r.cam.rotation.y = Math.sin(i * 0.05) * 2; r.scene.updateMatrixWorld(); S.look(r.cam, sun as unknown as THREE.Light); if (i === 90) { at[3] = 2; m.setMatrixAt(3, new THREE.Matrix4().setPosition(2, 0, -10)); m.instanceMatrix.needsUpdate = true; }
      const o = r.draw(i % 2 === 0); f.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(r.cam.projectionMatrix, r.cam.matrixWorldInverse)); const got = o.lens.get(m) ?? []; for (const x of at) { b.center.set(x, 0, -10); if (f.intersectsSphere(b)) expect(got).toContain(x); if (i % 2 === 0) for (const k of [0, 1]) if (sun.shadow.getFrustum(k).intersectsSphere(b)) expect(o.maps[k].get(m) ?? []).toContain(x); }
    }
    const before = holds; for (let i = 0; i < 10; i++) { S.look(r.cam, sun as unknown as THREE.Light); r.draw(); } expect(holds).toBe(before); expect(S.version).toBeLessThan(190);
  });
  it('one scaled to nothing warms its program, unless it is dead', () => {
    const r = rig(), m = r.row([1]), d = r.row([1], { nil: true }); for (const q of [m, d]) { q.setMatrixAt(0, new THREE.Matrix4().makeScale(0, 0, 0)); q.instanceMatrix.needsUpdate = true; } const o = r.draw(); expect(o.lens.has(m)).toBe(true); expect(o.lens.has(d)).toBe(false);
  });
});

describe('Sight', () => {
  it('knows what may throw a shadow into the sun\'s maps until it looks again', async () => {
    const { Sight } = await import('../src/three/Sight'); const cam = new THREE.PerspectiveCamera(55, 1.6, 0.5, 300), sun = new SunLight(0xffffff, 1), s = new Sight(), b = new THREE.Sphere(new THREE.Vector3(), 1); sun.position.set(0.5, 1, 0.2); sun.shadow.camera.far = 120;
    let missed = 0, kept = 0, looks = 0; for (let i = 0; i < 160; i++) {
      cam.position.set(Math.sin(i * 0.05) * 20, 8, i * 0.12); cam.rotation.set(-0.2, i * 0.021, 0, 'YXZ'); if (s.look(cam, sun as unknown as THREE.Light)) looks++; cam.updateMatrixWorld(); sun.updateMatrixWorld(); sun.shadow.updateMatrices(sun, cam); { const was = sun.shadow.getMatrix(0).clone(); cam.position.x += 9; new Sight().look(cam, sun as unknown as THREE.Light); expect(sun.shadow.getMatrix(0).equals(was)).toBe(true); cam.position.x -= 9; cam.updateMatrixWorld(); }
      for (let x = -120; x <= 120; x += 15) for (let z = -120; z <= 120; z += 15) for (const k of [0, 1]) { b.center.set(x, 4, z); const may = s.casts(k, x, 4, z, 1); if (sun.shadow.getFrustum(k).intersectsSphere(b)) { if (!may) missed++; } else if (may) kept++; }
    }
    expect(missed).toBe(0); expect(looks).toBeLessThan(100); expect(kept).toBeGreaterThan(0);
  });
});
