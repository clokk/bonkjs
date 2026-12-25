/**
 * Sight - what the camera can see, for things drawn a thousand at a time (three asks only about whole meshes). It looks a
 * little wider than the lens and answers the same until the camera has used that margin up: `version` says when the answers may
 * have changed, so whoever keeps a list of what is seen need not make it again every frame.
 */
import * as THREE from 'three';

export class Sight {
  version = 0;
  readonly at = new THREE.Vector3();
  private dir = new THREE.Vector3(); private d = new THREE.Vector3(); private fov = 0; private aspect = 0; private far = 0;
  private f = new THREE.Frustum(); private m = new THREE.Matrix4(); private lens = new THREE.PerspectiveCamera(); private s = new THREE.Sphere();
  /** how far the camera may go, and turn (radians), before it looks again */
  constructor(readonly slack = 1.5, readonly turn = 0.06) {}
  /** once a frame, when the camera is where it will be drawn from. True when it looked again */
  look(cam: THREE.PerspectiveCamera): boolean {
    cam.updateMatrixWorld(); cam.getWorldDirection(this.d); const p = this.s.center.setFromMatrixPosition(cam.matrixWorld);
    if (this.version && p.distanceToSquared(this.at) < this.slack ** 2 && this.d.dot(this.dir) > Math.cos(this.turn) && Math.abs(cam.fov - this.fov) < 0.5 && cam.aspect === this.aspect && cam.far === this.far) return false;
    this.version++; this.at.copy(p); this.dir.copy(this.d); this.fov = cam.fov; this.aspect = cam.aspect; this.far = cam.far;
    const L = this.lens, wide = (this.turn * 180) / Math.PI; L.fov = Math.min(170, cam.fov + wide * 2.6 + 1); L.aspect = cam.aspect; L.near = cam.near; L.far = cam.far; L.updateProjectionMatrix();
    this.f.setFromProjectionMatrix(this.m.multiplyMatrices(L.projectionMatrix, cam.matrixWorldInverse)); return true;
  }
  /** how high the ground is there (a game that lifts its world as it draws it: Relief) */
  rise: (x: number, z: number) => number = () => 0;
  /** any of a ball of radius `r` there? Let `r` take in its shadow, if that matters */
  sees(x: number, y: number, z: number, r: number): boolean { this.s.center.set(x, y + this.rise(x, z), z); this.s.radius = r + this.slack; return this.f.intersectsSphere(this.s); }
  /** how far off, along the ground */
  dist(x: number, z: number): number { return Math.hypot(x - this.at.x, z - this.at.z); }
}
