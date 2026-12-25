/**
 * ChaseCamera - a camera behind somebody, turned by the player. It keeps a place over the shoulder, lags a little when
 * they run, breathes out when they are quick, leans in for a blow, and never goes under the ground.
 * It does not pull in when a wall is behind it: with {@link Atmosphere}'s peephole the wall is cut away instead, so a
 * street full of buildings never throws the picture about.
 */
import * as THREE from 'three';

export interface ChaseConfig {
  distance?: number; height?: number; shoulder?: number; fov?: number;
  minPitch?: number; maxPitch?: number;
  /** how quickly the place it follows catches up, per second */
  follow?: number;
}

const damp = (a: number, b: number, k: number, dt: number): number => b + (a - b) * Math.exp(-k * dt);

export class ChaseCamera {
  yaw = 0; pitch = 0.2;
  distance: number; height: number; shoulder: number; fov: number;
  follow: number;
  minPitch: number; maxPitch: number;
  /** multiplies distance, height and shoulder: a target that grows keeps its size on the screen, or most of it */
  scale = 1;
  readonly focus = new THREE.Vector3();
  private at = new THREE.Vector3(); private started = false;
  private trauma = 0; private t = 0; private kick = new THREE.Vector3(); private punch = 0; private fovAdd = 0; private fovWant = 0;
  private scl = 1;
  /** the most the picture may move by a shake, in units at scale 1 */
  shakeAmount = 0.35;
  /** the lowest the eye may go at a place */
  floor: (x: number, z: number) => number = () => 0.6;
  /** how far it will climb to see over a bank behind the one it follows */
  over = 8; private climb = 0; private fresh = true;

  constructor(readonly camera: THREE.PerspectiveCamera, c: ChaseConfig = {}) {
    this.distance = c.distance ?? 14; this.height = c.height ?? 5; this.shoulder = c.shoulder ?? 1.5; this.fov = c.fov ?? 55;
    this.minPitch = c.minPitch ?? -0.45; this.maxPitch = c.maxPitch ?? 1.1; this.follow = c.follow ?? 12;
  }
  look(dYaw: number, dPitch: number): void {
    this.yaw += dYaw;
    this.pitch = Math.min(this.maxPitch, Math.max(this.minPitch, this.pitch + dPitch));
  }
  /** 0 to 1; does not add up past the largest one asked for */
  shake(by: number): void { this.trauma = Math.min(1, Math.max(this.trauma, by)); }
  /** a shove of the whole camera along a direction (a blow landed that way); it comes back by itself */
  shove(x: number, y: number, z: number): void { this.kick.x += x; this.kick.y += y; this.kick.z += z; }
  /** the lens closes by so many degrees and opens again */
  zoomPunch(deg: number): void { this.punch = Math.max(this.punch, deg); }
  /** a lens held wider (or, below zero, tighter) while something goes on */
  widen(deg: number): void { this.fovWant = deg; }
  snap(): void { this.started = false; this.fresh = true; }

  update(target: THREE.Vector3, dt: number): void {
    this.t += dt;
    this.scl = damp(this.scl, this.scale, 2.5, dt);
    if (!this.started) { this.at.copy(target); this.started = true; this.scl = this.scale; }
    this.at.x = damp(this.at.x, target.x, this.follow, dt);
    this.at.z = damp(this.at.z, target.z, this.follow, dt);
    this.at.y = damp(this.at.y, target.y, this.follow * 0.55, dt);
    this.kick.multiplyScalar(Math.exp(-9 * dt));
    this.punch *= Math.exp(-7 * dt);
    this.fovAdd = damp(this.fovAdd, this.fovWant, 5, dt);
    this.trauma = Math.max(0, this.trauma - dt * 1.9);
    const s = this.scl, cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    // forward is (sin yaw, 0, cos yaw); right of it is (-cos yaw, 0, sin yaw)
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw), rx = -fz, rz = fx;
    this.focus.set(this.at.x + rx * this.shoulder * s, this.at.y + this.height * s, this.at.z + rz * this.shoulder * s);
    const cam = this.camera, d = this.distance * s;
    cam.position.set(this.focus.x - fx * cp * d, this.focus.y + sp * d, this.focus.z - fz * cp * d);
    // a bank between the eye and the one it follows: the eye goes up, unhurried, until it sees over (no higher than `over`)
    let up = 0;
    for (const u of [0.35, 0.55, 0.8]) { const x = this.focus.x + (cam.position.x - this.focus.x) * u, z = this.focus.z + (cam.position.z - this.focus.z) * u; up = Math.max(up, this.focus.y + (this.floor(x, z) - this.focus.y) / u - cam.position.y); }
    this.climb = this.fresh ? Math.min(up, this.over * s) : damp(this.climb, Math.min(up, this.over * s), 3, dt); this.fresh = false; cam.position.y += this.climb;
    const lo = this.floor(cam.position.x, cam.position.z);
    if (cam.position.y < lo) cam.position.y = lo;
    const q = this.trauma * this.trauma * this.shakeAmount * s;
    cam.position.x += this.kick.x * s + Math.sin(this.t * 41) * q; cam.position.y += this.kick.y * s + Math.sin(this.t * 53 + 2) * q; cam.position.z += this.kick.z * s + Math.cos(this.t * 47 + 1) * q;
    cam.lookAt(this.focus.x + fx * cp * 4 * s, this.focus.y - sp * 4 * s, this.focus.z + fz * cp * 4 * s);
    const f = this.fov + this.fovAdd - this.punch;
    // a tall window sees less street: open the lens
    const want = f * Math.max(1, Math.min(1.35, 1.35 / Math.max(0.5, cam.aspect)));
    if (Math.abs(cam.fov - want) > 0.01) { cam.fov = want; cam.updateProjectionMatrix(); }
    cam.updateMatrixWorld();
  }
}
