import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Sound } from '../src/Sound';

/** Notes at an exact moment. A pretend audio clock, moved by hand; what matters is when each sound is told to start. */
describe('Sound on time', () => {
  let ctx: any; const started: number[] = [], doc = { hidden: false };
  class Ctx {
    currentTime = 0; state = 'running'; sampleRate = 8000; destination = {};
    constructor() { ctx = this; }
    private node = () => ({ gain: { value: 1 }, pan: { value: 0 }, threshold: {}, knee: {}, ratio: {}, attack: {}, release: {}, playbackRate: { value: 1 }, connect() {}, start: (at: number) => { started.push(at); } });
    createGain = this.node; createDynamicsCompressor = this.node; createBufferSource = this.node; createStereoPanner = this.node;
    createBuffer = (_: number, n: number) => ({ getChannelData: () => new Float32Array(n) });
  }
  /** time passes: the clock and the timers together, looked at every 25 ms, or only at the end when the page is stuck */
  const pass = (ms: number, stuck = false) => { if (stuck) { ctx.currentTime += ms / 1000; vi.advanceTimersByTime(25); return; } for (let t = 0; t < ms; t += 25) { ctx.currentTime += 0.025; vi.advanceTimersByTime(25); } };
  let sound: Sound;
  beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('AudioContext', Ctx); vi.stubGlobal('document', doc); doc.hidden = false; started.length = 0; sound = new Sound(); sound.register('tick', { duration: 0.01 }); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('starts a sound at the moment it is given, and never holds such a one back', () => {
    ctx.currentTime = 2; expect(sound.now).toBe(2);
    for (const at of [2.5, 2.5, 2.51]) sound.play('tick', { at }); expect(started).toEqual([2.5, 2.5, 2.51]);
    sound.play('tick'); sound.play('tick'); expect(started.length).toBe(4); // (two at once, and no moment given: one of them, as ever)
  });
  it('keeps a beat even though it is looked at only now and then', () => {
    const at: number[] = []; const stop = sound.every(0.1, (i, t) => { expect(i).toBe(at.length); expect(t).toBeGreaterThanOrEqual(ctx.currentTime); at.push(t); });
    pass(1000); expect(at.length).toBeGreaterThanOrEqual(10); for (let i = 1; i < at.length; i++) expect(at[i] - at[i - 1]).toBeCloseTo(0.1, 9);
    stop(); const n = at.length; pass(500); expect(at.length).toBe(n);
  });
  it('leaves out what it is too late for, stays in time, and never catches up in a burst', () => {
    const got: [number, number][] = []; sound.every(0.1, (i, t) => { got.push([i, t]); }); pass(300); const [i0, t0] = got[0], n = got.length;
    pass(2000, true); expect(got.length - n).toBeLessThanOrEqual(2); pass(300); for (const [i, t] of got) expect(t - t0).toBeCloseTo((i - i0) * 0.1, 6);
  });
  it('is quiet in a hidden tab, and in time when it is back', () => {
    const got: [number, number][] = []; sound.every(0.1, (i, t) => { got.push([i, t]); }); pass(300); doc.hidden = true; const n = got.length; pass(1000); expect(got.length).toBe(n);
    doc.hidden = false; pass(300); expect(got.length).toBeGreaterThan(n); const [i, t] = got.at(-1)!; expect(t - got[0][1]).toBeCloseTo((i - got[0][0]) * 0.1, 6);
  });
  it('waits for sound to be unlocked, follows a tempo that changes, and outlives a beat that fails', () => {
    ctx.state = 'suspended'; const at: number[] = []; let step = 0.1; sound.every(() => step, (i, t) => { at.push(t); if (i === 3) step = 0.2; }); pass(500); expect(at.length).toBe(0);
    ctx.state = 'running'; pass(1500); expect(at[2] - at[1]).toBeCloseTo(0.1, 6); expect(at.at(-1)! - at.at(-2)!).toBeCloseTo(0.2, 6);
    let n = 0; sound.every(0.1, () => { n++; throw new Error('mine'); }); // (thrown at the page, as from any timer)
    for (let k = 0; k < 20; k++) try { pass(25); } catch (e) { expect((e as Error).message).toBe('mine'); } expect(n).toBeGreaterThan(3); expect(n).toBeLessThan(8);
  });
  it('does nothing where there is no sound', () => { vi.stubGlobal('AudioContext', undefined); const s = new Sound(); expect(s.now).toBe(0); s.every(0.1, () => { throw new Error('no'); })(); s.play('x', { at: 3 }); });
});
