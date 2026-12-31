/**
 * Game3D - bonk's loop with a three.js renderer around it. You get the raw three objects; nothing is wrapped.
 *
 * The frame is drawn at the very end of the loop (after `onLateUpdate`), by `game.render`: replace it to draw through
 * a {@link Pipeline}. The canvas fills its parent, at the display's own density up to `maxPixelRatio`, and with
 * `autoResolution` it gives up density, not frames, when a device cannot keep up ({@link Density}).
 */
import * as THREE from 'three';
import { Loop } from '../Loop';
import { Time } from '../Time';
import { Input } from '../Input';
import { Density } from './Density';

export interface Game3DConfig {
  canvas?: HTMLCanvasElement;
  /** what the canvas fills (default `document.body`) */
  parent?: HTMLElement;
  fov?: number;
  near?: number;
  far?: number;
  background?: number;
  /** MSAA on the default framebuffer. Leave it off when drawing through a Pipeline, which has its own. */
  antialias?: boolean;
  shadows?: boolean;
  maxPixelRatio?: number;
  /** lower the pixel ratio while frames run long, raise it again when there is room (default true) */
  autoResolution?: boolean;
  fixedDeltaTime?: number;
}

export class Game3D extends Loop {
  renderer!: THREE.WebGLRenderer;
  scene!: THREE.Scene;
  camera!: THREE.PerspectiveCamera;
  canvas!: HTMLCanvasElement;
  /** draw one frame. Default: `renderer.render(scene, camera)` */
  render: () => void = () => this.renderer.render(this.scene, this.camera);

  width = 1; height = 1;
  private parent!: HTMLElement;
  private maxPR = 2; private pr = 1; private auto = true;
  private density = new Density(1, 1);
  private resizers: ((w: number, h: number, pr: number) => void)[] = [];
  private off: (() => void)[] = [];

  init(c: Game3DConfig = {}): this {
    if (c.fixedDeltaTime !== undefined) Time.fixedDeltaTime = c.fixedDeltaTime;
    this.parent = c.parent ?? document.body;
    this.renderer = new THREE.WebGLRenderer({
      canvas: c.canvas, antialias: c.antialias ?? false, powerPreference: 'high-performance', stencil: false,
    });
    this.canvas = this.renderer.domElement;
    if (!this.canvas.parentElement) this.parent.appendChild(this.canvas);
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.enabled = c.shadows ?? true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.info.autoReset = false;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(c.background ?? 0x000000);
    this.camera = new THREE.PerspectiveCamera(c.fov ?? 55, 1, c.near ?? 0.3, c.far ?? 900);
    this.maxPR = c.maxPixelRatio ?? 2;
    this.auto = c.autoResolution ?? true;
    this.pr = Math.min(window.devicePixelRatio || 1, this.maxPR);
    Input.initialize(this.canvas);
    const onSize = () => this.resize();
    window.addEventListener('resize', onSize);
    this.off.push(() => window.removeEventListener('resize', onSize));
    this.resize();
    return this;
  }

  get pixelRatio(): number { return this.pr; }
  set pixelRatio(v: number) { this.pr = v; this.resize(); }

  onResize(cb: (w: number, h: number, pr: number) => void): () => void {
    this.resizers.push(cb);
    cb(this.width, this.height, this.pr);
    return () => { this.resizers = this.resizers.filter((x) => x !== cb); };
  }

  resize(): void {
    const w = this.parent === document.body ? window.innerWidth : this.parent.clientWidth;
    const h = this.parent === document.body ? window.innerHeight : this.parent.clientHeight;
    if (w <= 0 || h <= 0) return;
    this.width = w; this.height = h;
    this.renderer.setPixelRatio(this.pr);
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    for (const cb of this.resizers) cb(w, h, this.pr);
  }

  private adapt(): void {
    if (document.hidden) return;
    this.density.value = this.pr; this.density.top = Math.min(window.devicePixelRatio || 1, this.maxPR);
    if (this.density.frame(Time.unscaledDeltaTime * 1000)) { this.pr = this.density.value; this.resize(); }
  }

  private held = false;
  /**
   * Makes every shader the scene can ask for, now. Made in the middle of play, each one holds the picture for a moment the first time
   * its thing is seen: the first enemy, the first spark. Await it before `start()`, or behind a title or a fade: nothing is drawn meanwhile.
   * `extra` is what isn't in the scene yet (one of each enemy, say): put in for this only. Hidden things are counted too.
   * For the plain renderer. A game that draws through a `Pipeline` calls `pipeline.warm()`.
   */
  async warm(...extra: THREE.Object3D[]): Promise<void> {
    if (this.held) return;
    const { scene, camera, renderer } = this, was: [THREE.Object3D, boolean, boolean][] = [], put = extra.filter((o) => !o.parent);
    this.held = true;
    try {
      if (put.length) scene.add(...put);
      await renderer.compileAsync(scene, camera).catch(() => { /* then they are made as they are met */ });
      // a shadow's shader is only ever made by casting it: one picture with everything in it. (Lights stay as they are: their number is part of every shader)
      scene.traverse((o) => { if ((o as THREE.Light).isLight) return; was.push([o, o.visible, o.frustumCulled]); o.visible = true; o.frustumCulled = false; });
      renderer.render(scene, camera);
    } finally {
      for (const [o, v, f] of was) { o.visible = v; o.frustumCulled = f; }
      if (put.length) scene.remove(...put);
      this.held = false;
    }
  }

  protected override draw(): void {
    if (!this.renderer || this.held) return;
    if (this.auto) this.adapt();
    this.renderer.info.reset();
    this.render();
  }

  destroy(): void {
    this.stop();
    for (const f of this.off) f();
    Input.destroy();
    this.renderer.dispose();
  }
}
