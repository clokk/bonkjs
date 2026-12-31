import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Sun } from '../src/three/Sun';
import { Atmosphere } from '../src/three/ToyMaterial';
import { Game3D } from '../src/three/Game3D';

describe('Sun', () => {
  it('shines the way the atmosphere says, over the one it follows, a whole pixel of shadow at a time', () => {
    const a = new Atmosphere(), sun = new Sun(new THREE.Scene(), a, { reach: 16, size: 1024 }), px = 32 / 1024;
    const way = () => sun.light.position.clone().sub(sun.light.target.position).normalize();
    for (const d of [[-0.5, 0.7, 0.5], [0.9, 0.2, -0.1], [0, 1, 0]]) {
      a.set({ sunDir: new THREE.Vector3(...d) });
      for (const p of [new THREE.Vector3(), new THREE.Vector3(31.007, 2.5, -88.2)]) {
        sun.follow(p); expect(way().dot(a.u.aSunDir.value)).toBeCloseTo(1, 6);
        expect(sun.light.target.position.distanceTo(p)).toBeLessThan(px);
        const was = sun.light.target.position.clone(), to = p.clone().addScaledVector(a.u.aSunDir.value, 0); sun.follow(to); expect(sun.light.target.position.equals(was)).toBe(true);
      }
    }
  });
});

describe('Game3D', () => {
  /** a game whose renderer only counts */
  const game = () => {
    const g = new Game3D(), seen: string[][] = []; g.scene = new THREE.Scene(); g.camera = new THREE.PerspectiveCamera(); (g as any).auto = false;
    const names = () => { const l: string[] = []; g.scene.traverseVisible((o) => { if (o.name) l.push(o.name); }); return l.sort(); };
    g.renderer = { info: { reset() {} }, compileAsync: vi.fn(async () => {}), render: () => { seen.push(names()); } } as never; return { g, seen };
  };
  it('draws each tick, or not when it is told so', () => {
    const { g, seen } = game(); let n = 0; g.onUpdate(() => { n++; });
    g.tick(1 / 60); for (let i = 0; i < 9; i++) g.tick(1 / 60, { draw: false }); expect([n, seen.length]).toEqual([10, 1]);
  });
  it('warms up with everything in one picture, and leaves the scene as it was', async () => {
    const { g, seen } = game(), named = (name: string, visible = true) => Object.assign(new THREE.Object3D(), { name, visible }); g.scene.add(named('hero'), named('hidden', false));
    const p = g.warm(named('enemy')); g.tick(1 / 60); expect(seen.length).toBe(0); await p;
    expect(seen).toEqual([['enemy', 'hero', 'hidden']]); g.tick(1 / 60); expect(seen[1]).toEqual(['hero']); expect(g.scene.children.length).toBe(2);
  });
});
