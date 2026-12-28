/**
 * Sight - what the camera can see, for things drawn a thousand at a time (three asks only about whole meshes). It looks a
 * little wider than the lens and answers the same until the camera has used that margin up: `version` says when the answers may
 * have changed, so whoever keeps a list of what is seen need not make it again every frame. Told of the sun too, it knows what may
 * throw a shadow into each of its maps (`casts`), for as long.
 */
import * as THREE from 'three';

/** a light's shadow, one map or several */
interface Shade { camera: THREE.OrthographicCamera; mapSize: THREE.Vector2; radius: number; clone(): Shade; getViewportCount(): number; getFrustum(i: number): THREE.Frustum; updateMatrices(l: THREE.Light, c: THREE.Camera): void }

export class Sight {
  version = 0;
  readonly at = new THREE.Vector3();
  private dir = new THREE.Vector3(); private d = new THREE.Vector3(); private fov = 0; private aspect = 0; private far = 0;
  private f = new THREE.Frustum(); private m = new THREE.Matrix4(); private lens = new THREE.PerspectiveCamera(); private s = new THREE.Sphere();
  /** how far the camera may go, and turn (radians), before it looks again */
  constructor(readonly slack = 1.5, readonly turn = 0.06) {}
  private sun: THREE.Light | null = null; private own: Shade | null = null; private maps: THREE.Frustum[] = []; private many = 0; private wide = 0;
  /** once a frame, when the camera is where it will be drawn from. True when it looked again. `sun`: whoever throws the shadows */
  look(cam: THREE.PerspectiveCamera, sun: THREE.Light | null = null): boolean {
    cam.updateMatrixWorld(); cam.getWorldDirection(this.d); const p = this.s.center.setFromMatrixPosition(cam.matrixWorld);
    if (this.version && sun === this.sun && p.distanceToSquared(this.at) < this.slack ** 2 && this.d.dot(this.dir) > Math.cos(this.turn) && Math.abs(cam.fov - this.fov) < 0.5 && cam.aspect === this.aspect && cam.far === this.far) return false;
    this.version++; this.at.copy(p); this.dir.copy(this.d); this.fov = cam.fov; this.aspect = cam.aspect; this.far = cam.far;
    const L = this.lens, wide = (this.turn * 180) / Math.PI; L.fov = Math.min(170, cam.fov + wide * 2.6 + 1); L.aspect = cam.aspect; L.near = cam.near; L.far = cam.far; L.updateProjectionMatrix();
    this.f.setFromProjectionMatrix(this.m.multiplyMatrices(L.projectionMatrix, cam.matrixWorldInverse));
    const sh = (sun as THREE.DirectionalLight | null)?.shadow as unknown as Shade | undefined; if (sun !== this.sun) { this.sun = sun; this.own = sh ? sh.clone() : null; } this.many = 0;
    if (sun && sh) {      // on a copy: the sun's own stay where its maps were last drawn from (they are not drawn in every picture). A map goes with the camera: by the time it is looked at again it has gone this far
      const o = this.own!; o.camera.copy(sh.camera, false); o.mapSize.copy(sh.mapSize); o.radius = sh.radius; sun.updateWorldMatrix(true, false); o.updateMatrices(sun, cam); this.wide = this.slack + this.turn * Math.min(cam.far, sh.camera.far) + 1; this.many = o.getViewportCount();
      for (let i = 0; i < this.many; i++) (this.maps[i] ??= new THREE.Frustum()).copy(o.getFrustum(i));
    }
    return true;
  }
  /** how high the ground is there (a game that lifts its world as it draws it: Relief) */
  rise: (x: number, z: number) => number = () => 0;
  /** any of a ball of radius `r` there? Let `r` take in its shadow, if that matters */
  sees(x: number, y: number, z: number, r: number): boolean { this.s.center.set(x, y + this.rise(x, z), z); this.s.radius = r + this.slack; return this.f.intersectsSphere(this.s); }
  /** may any of that ball throw a shadow into the sun's map `i` (0: the near one)? */
  casts(i: number, x: number, y: number, z: number, r: number): boolean { if (i >= this.many) return !this.many; this.s.center.set(x, y + this.rise(x, z), z); this.s.radius = r + this.wide; return this.maps[i].intersectsSphere(this.s); }
  /** the same of a ball that has been lifted already, for whoever keeps it: 0 the lens, 1 and 2 the sun's maps */
  holds(k: number, x: number, y: number, z: number, r: number): boolean { if (k > this.many) return !this.many; this.s.center.set(x, y, z); this.s.radius = r + (k ? this.wide : this.slack); return (k ? this.maps[k - 1] : this.f).intersectsSphere(this.s); }
  /** how far off, along the ground */
  dist(x: number, z: number): number { return Math.hypot(x - this.at.x, z - this.at.z); }
}
