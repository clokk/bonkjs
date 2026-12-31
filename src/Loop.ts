/**
 * Loop - the fixed/variable timestep loop, with no renderer in it.
 * `Game` (PixiJS) and `Game3D` (three.js, `bonkjs/three`) are both this loop with a renderer around it.
 */

import { Time } from './Time';
import { Input } from './Input';

export type UpdateCallback = () => void;

export class Loop {
  private fixedUpdateCallbacks: UpdateCallback[] = [];
  private updateCallbacks: UpdateCallback[] = [];
  private lateUpdateCallbacks: UpdateCallback[] = [];

  private running = false;
  private paused = false;
  private animFrameId: number | null = null;
  private lastTime = 0;
  private fixedAccumulator = 0;
  private pendingSteps = 0;
  private _maxDeltaTime = 0.25;

  /** Largest frame dt (seconds) the `start()` loop passes to {@link Game.tick}; longer real-time gaps are
   *  clamped to it (default 0.25). The clamp bounds how many fixed ticks one frame can run
   *  (`maxDeltaTime / Time.fixedDeltaTime` — 15 at the defaults), which is what stops a slow frame from
   *  snowballing; the cost is that the sim falls behind wall-clock time by whatever was clamped off. Raise it
   *  when staying on the clock matters more (e.g. `1` for a 20Hz sim = at most 20 catch-up ticks). Must be > 0. */
  get maxDeltaTime(): number {
    return this._maxDeltaTime;
  }
  set maxDeltaTime(value: number) {
    if (!(value > 0)) throw new Error(`Game.maxDeltaTime must be a positive number (got ${value})`);
    this._maxDeltaTime = value;
  }

  /** Asked at every display refresh the `start()` loop is given, with that refresh's own timestamp (ms): answer
   *  `false` and the refresh is left out whole (no tick, no draw). No time is lost: the next frame's dt covers it.
   *  For a frame-rate limit: count refreshes and let every n-th through, so that frames stay evenly spaced.
   *  `null` (default): every refresh is a frame. */
  pace: ((timestamp: number) => boolean) | null = null;

  /** Register a callback for fixed-timestep updates (every {@link Time.fixedDeltaTime}, default 1/60s). */
  onFixedUpdate(cb: UpdateCallback): () => void {
    this.fixedUpdateCallbacks.push(cb);
    return () => {
      const i = this.fixedUpdateCallbacks.indexOf(cb);
      if (i !== -1) this.fixedUpdateCallbacks.splice(i, 1);
    };
  }

  /** Register a callback for per-frame updates. */
  onUpdate(cb: UpdateCallback): () => void {
    this.updateCallbacks.push(cb);
    return () => {
      const i = this.updateCallbacks.indexOf(cb);
      if (i !== -1) this.updateCallbacks.splice(i, 1);
    };
  }

  /** Register a callback for late updates (after main update). */
  onLateUpdate(cb: UpdateCallback): () => void {
    this.lateUpdateCallbacks.push(cb);
    return () => {
      const i = this.lateUpdateCallbacks.indexOf(cb);
      if (i !== -1) this.lateUpdateCallbacks.splice(i, 1);
    };
  }

  /** Start the game loop. The first frame runs synchronously, so an error thrown by a callback on that frame
   *  propagates out of `start()` — the loop is already scheduled and keeps running regardless. */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.paused = false;
    this.lastTime = performance.now();
    this.fixedAccumulator = 0;
    this.loop();
  }

  /** Stop the game loop. */
  stop(): void {
    this.running = false;
    if (this.animFrameId !== null) {
      cancelAnimationFrame(this.animFrameId);
      this.animFrameId = null;
    }
  }

  /** Pause the game (loop continues but updates are skipped). */
  pause(): void {
    this.paused = true;
  }

  /** Resume a paused game. */
  resume(): void {
    if (this.paused) {
      this.paused = false;
      this.lastTime = performance.now();
    }
  }

  /** Manually advance `steps` fixed-update ticks on the next frame, regardless of {@link Time.timeScale}.
   *
   *  Pairs with `Time.timeScale = 0` (freeze the simulation) for frame-by-frame debugging: the fixed update
   *  is frozen, and each `step()` nudges it forward exactly one tick. The variable update (render) keeps
   *  running every frame either way, so the stepped frame draws and you can inspect/screenshot it. Note this
   *  differs from {@link Game.pause}, which halts the WHOLE loop (render included) — step() needs the loop
   *  live, i.e. freeze via `Time.timeScale = 0`, not `pause()`. */
  step(steps = 1): void {
    this.pendingSteps += Math.max(0, Math.floor(steps));
  }

  /** Advance the game by `dt` seconds of real time: one full frame of the loop — fixed ticks (as many as the
   *  accumulator allows), manual {@link Game.step}s, `onUpdate`, `onLateUpdate`, the picture, then per-frame
   *  input clear.
   *
   *  THE PICTURE: in 2D it is not part of this (Pixi's own ticker draws). In 3D (`Game3D`) it is: every tick
   *  draws, which is what costs time when a test runs many of them. `{ draw: false }` leaves it out:
   *  `for (let i = 0; i < 600; i++) game.tick(1 / 60, { draw: false }); game.tick(0);` is ten seconds and one picture.
   *
   *  `start()` calls this from requestAnimationFrame with dt clamped to {@link Game.maxDeltaTime}. Call it
   *  yourself to drive the loop from your own clock — headless tests, replays, a host engine's loop — WITHOUT
   *  calling `start()`. `dt` is not clamped here; it ignores {@link Game.pause} (pause just stops the rAF loop
   *  from calling it).
   *
   *  If a callback throws, the rest of that frame's callbacks are skipped and the error propagates to the
   *  caller, but per-frame input state is still cleared — so a "pressed this frame" flag can't stay latched
   *  across frames while something keeps throwing. */
  tick(dt: number, { draw = true }: { draw?: boolean } = {}): void {
    try {
      this.runFrame(dt, draw);
    } finally {
      // Clear per-frame input state
      Input.update();
    }
  }

  private runFrame(dt: number, draw: boolean): void {
    Time.update(dt);

    // Fixed timestep loop — accumulate SCALED time (Time.deltaTime = clamped dt × Time.timeScale), so
    // `Time.timeScale = 0` freezes the simulation and 0.5 = slow-mo. The variable update below still runs
    // every frame, so render + input keep going even while the sim is frozen.
    this.fixedAccumulator += Time.deltaTime;
    while (this.fixedAccumulator >= Time.fixedDeltaTime) {
      this.fixedAccumulator -= Time.fixedDeltaTime;
      for (const cb of this.fixedUpdateCallbacks) cb();
    }

    // Manual frame-steps — advance fixed ticks on demand regardless of timeScale (frame-by-frame stepping
    // while frozen; see step()).
    while (this.pendingSteps > 0) {
      this.pendingSteps--;
      for (const cb of this.fixedUpdateCallbacks) cb();
    }

    // How far between the last fixed tick and the next this frame renders — for interpolating sim state.
    Time.alpha = this.fixedAccumulator / Time.fixedDeltaTime;

    // Variable timestep update — ALWAYS runs (render/input live even when the sim is frozen or slowed).
    for (const cb of this.updateCallbacks) cb();

    // Late update
    for (const cb of this.lateUpdateCallbacks) cb();

    if (draw) this.draw();
  }

  /** Called last in every frame. A renderer that is driven by the loop draws here; Pixi's own ticker does not need it. */
  protected draw(): void {}

  private loop = (timestamp?: number): void => {
    if (!this.running) return;

    // Request the next frame BEFORE ticking: a callback that throws surfaces as an uncaught error for this
    // frame only, instead of silently ending the loop for good. (It also means stop()/destroy() called from
    // inside a callback cancel the frame that's actually pending.)
    this.animFrameId = requestAnimationFrame(this.loop);

    const now = performance.now();
    if (this.pace && !this.pace(timestamp ?? now)) return;

    let dt = (now - this.lastTime) / 1000;
    this.lastTime = now;

    // Clamp to prevent spiral of death
    if (dt > this._maxDeltaTime) dt = this._maxDeltaTime;

    if (!this.paused) this.tick(dt);
  };
}
