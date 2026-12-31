import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Input } from '../src/Input';

/** The whole game on one button: any key, the mouse, a finger. The listeners are called as the window would. */
describe('Input.getPress', () => {
  const on: Record<string, (e: unknown) => void> = {};
  const key = (code: string, more = {}) => ({ code, repeat: false, ctrlKey: false, metaKey: false, altKey: false, ...more });
  const point = (pointerId: number, more = {}) => ({ pointerId, pointerType: 'touch', button: 0, target: null, ...more });
  const now = () => [Input.getPressDown(), Input.getPress(), Input.getPressUp()];
  class El { constructor(private sel: string) {} closest(s: string) { return s.split(', ').includes(this.sel) ? this : null; } }

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.stubGlobal('Element', El);
    vi.stubGlobal('window', { addEventListener: (k: string, f: (e: unknown) => void) => { on[k] = f; }, removeEventListener: () => {} });
    Input.initialize();
  });
  afterEach(() => { Input.destroy(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('is down for a frame, held, and up for a frame', () => {
    on.keydown(key('KeyG')); expect(now()).toEqual([true, true, false]);
    Input.update(); expect(now()).toEqual([false, true, false]);
    on.keydown(key('KeyG', { repeat: true })); expect(now()).toEqual([false, true, false]);
    on.keyup(key('KeyG')); expect(now()).toEqual([false, false, true]);
    Input.update(); expect(now()).toEqual([false, false, false]);
  });
  it('is one press as long as anything is held, and a quick tap is both', () => {
    on.pointerdown(point(1)); Input.update(); on.keydown(key('Space')); expect(Input.getPressDown()).toBe(false);
    on.pointerup(point(1)); expect(now()).toEqual([false, true, false]);
    on.keyup(key('Space')); expect(now()).toEqual([false, false, true]); Input.update();
    on.pointerdown(point(2)); on.pointercancel(point(2)); expect(now()).toEqual([true, false, true]);
  });
  it('leaves the browser its keys, and buttons over the game their clicks', () => {
    for (const c of ['Tab', 'Escape', 'F5', 'ShiftLeft', 'MetaRight', 'AudioVolumeUp', '']) on.keydown(key(c));
    on.keydown(key('KeyR', { metaKey: true })); on.pointerdown(point(1, { target: new El('button') })); on.pointerdown(point(2, { pointerType: 'mouse', button: 2 }));
    expect(now()).toEqual([false, false, false]);
    on.pointerdown(point(3, { target: new El('canvas') })); expect(Input.getPress()).toBe(true);
  });
  it('lets go when the window is left, so nothing stays charged', () => {
    on.keydown(key('Space')); Input.update(); on.blur({}); expect(now()).toEqual([false, false, true]);
    on.keyup(key('Space')); Input.update(); expect(now()).toEqual([false, false, false]);
  });
  it('hears a gamepad and touch controls too', () => {
    Input.setVirtualKey('Space', true); expect(now()).toEqual([true, true, false]); Input.update();
    Input.clearAllVirtualKeys(); expect(now()).toEqual([false, false, true]);
  });
});
