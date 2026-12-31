/**
 * Sun - the light of an {@link Atmosphere} and the shadow it throws, as one thing.
 *
 * `ToyMaterial` takes its light from the Atmosphere and its shadow from a three.js light, and the two have to point the same way.
 * This is that light. It stays over whoever is watched, so a small sharp shadow map is enough for a world of any size.
 *
 *   const atmos = new Atmosphere(), sun = new Sun(scene, atmos, { reach: 18 });
 *   mesh.castShadow = mesh.receiveShadow = true;
 *   game.onLateUpdate(() => sun.follow(hero.position));
 *
 * three's own materials (MeshStandardMaterial) are lit by it as well, but want a HemisphereLight beside it to fill their shade.
 */
import * as THREE from 'three';
import type { Atmosphere } from './ToyMaterial';

export interface SunConfig {
  /** how far from the one it follows there are shadows, in units. Smaller is sharper. Default 20 */
  reach?: number;
  /** pixels along a side of the shadow map. Default 2048 */
  size?: number;
  /** how soft the edge is. Default 3 */
  soft?: number;
}

export class Sun {
  readonly light = new THREE.DirectionalLight(0xffffff, 2.5);
  readonly reach: number;
  private to = new THREE.Vector3(); private right = new THREE.Vector3(); private up = new THREE.Vector3(); private at = new THREE.Vector3();

  constructor(scene: THREE.Scene, private atmos: Atmosphere, c: SunConfig = {}) {
    const l = this.light, s = l.shadow, r = this.reach = c.reach ?? 20;
    l.castShadow = true;
    s.mapSize.setScalar(c.size ?? 2048); s.radius = c.soft ?? 3;
    Object.assign(s.camera, { left: -r, right: r, top: r, bottom: -r, near: 0.5, far: r * 5 });
    s.camera.updateProjectionMatrix();
    s.normalBias = (r / s.mapSize.x) * 3; s.bias = -0.0004;
    scene.add(l, l.target);
    this.follow(this.at);
  }

  /** The light goes where this is, a whole shadow pixel at a time: moved by less, the edges of still things would crawl. Reads the Atmosphere's `sunDir`, so the hour may change. */
  follow(p: THREE.Vector3): void {
    const d = this.atmos.u.aSunDir.value, px = (this.reach * 2) / this.light.shadow.mapSize.x, { to, right, up } = this;
    right.set(Math.abs(d.y) > 0.99 ? 1 : d.z, 0, Math.abs(d.y) > 0.99 ? 0 : -d.x).normalize(); up.crossVectors(d, right);
    const a = Math.round(p.dot(right) / px) * px, b = Math.round(p.dot(up) / px) * px;
    to.copy(right).multiplyScalar(a).addScaledVector(up, b).addScaledVector(d, p.dot(d));
    this.light.target.position.copy(to); this.light.position.copy(to).addScaledVector(d, this.reach * 2.5);
    this.light.color.copy(this.atmos.u.aSun.value);
    this.light.target.updateMatrixWorld(); this.light.updateMatrixWorld();
  }
}
