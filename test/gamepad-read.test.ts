import { describe, it, expect } from 'vitest';
import { GamepadButtons as B, hatToDpad, isAdoptableGamepad, readStandardGamepad } from '../src/GamepadControls';

// The pad from the field report (2026-12-06): a new Xbox controller Chromium had no mapping
// for. `mapping: ''`, 15 buttons, 10 axes; these are its axes at rest, as the browser gave them.
const REST = [-0.0157, 0.00444, 0.01466, -1, -1, -0.01534, 0, 0, 0, 1227133568];

function xboxHid(over: { down?: number[]; axes?: Record<number, number>; id?: string } = {}): Gamepad {
  const axes = [...REST];
  for (const [i, v] of Object.entries(over.axes ?? {})) axes[Number(i)] = v;
  return {
    id: over.id ?? 'XBOX Controller (Vendor: 045e Product: 0b4e)', index: 0, connected: true, mapping: '', timestamp: 0,
    buttons: Array.from({ length: 15 }, (_, i) => {
      const on = (over.down ?? []).includes(i);
      return { pressed: on, touched: on, value: on ? 1 : 0 };
    }),
    axes,
  } as unknown as Gamepad;
}

const pressed = (gp: Gamepad): number[] =>
  readStandardGamepad(gp)!.buttons.map((b, i) => (b?.pressed ? i : -1)).filter((i) => i >= 0);

describe('readStandardGamepad: an unmapped Xbox Bluetooth pad', () => {
  it('is adopted (it was refused for having 15 buttons), unless strict', () => {
    expect(isAdoptableGamepad(xboxHid(), true)).toBe(true);
    expect(isAdoptableGamepad(xboxHid(), false)).toBe(false);
    expect(readStandardGamepad(xboxHid(), false)).toBeNull();
  });

  it('at rest has nothing pressed and neither stick pushed', () => {
    const s = readStandardGamepad(xboxHid())!;
    expect(s.layout).toBe('xbox-hid');
    expect(pressed(xboxHid())).toEqual([]);
    expect(Math.hypot(s.axes[0], s.axes[1])).toBeLessThan(0.05);
    // the triggers rest at -1 on raw axes 3/4: they must not be read as the right stick
    expect(Math.hypot(s.axes[2], s.axes[3])).toBeLessThan(0.05);
  });

  it('puts each raw button in its standard place', () => {
    const places: [number, number][] = [
      [0, B.A], [1, B.B], [3, B.X], [4, B.Y], [6, B.LB], [7, B.RB],
      [10, B.Back], [11, B.Start], [12, B.Home], [13, B.LS], [14, B.RS],
    ];
    for (const [raw, place] of places) expect(pressed(xboxHid({ down: [raw] }))).toEqual([place]);
  });

  it('reads the right stick from raw axes 2 and 5, the triggers from 3 and 4', () => {
    const s = readStandardGamepad(xboxHid({ axes: { 2: 0.8, 5: -0.6, 3: 1, 4: 0 } }))!;
    expect(s.axes).toEqual([REST[0], REST[1], 0.8, -0.6]);
    expect(s.buttons[B.LT]).toEqual({ pressed: true, value: 1 });
    expect(s.buttons[B.RT]).toEqual({ pressed: true, value: 0.5 });
  });

  it('reads the hat as the d-pad', () => {
    const at = (v: number) => pressed(xboxHid({ axes: { 9: v } }));
    expect(at(-1)).toEqual([B.DpadUp]);
    expect(at(-1 + 4 / 7)).toEqual([B.DpadRight]);
    expect(at(-1 + 8 / 7)).toEqual([B.DpadDown]);
    expect(at(-1 + 12 / 7)).toEqual([B.DpadLeft]);
    expect(at(-1 + 2 / 7)).toEqual([B.DpadUp, B.DpadRight]);
    expect(at(1)).toEqual([B.DpadUp, B.DpadLeft]);
    expect(at(9 / 7)).toEqual([]);
  });

  it('does not re-order a 15-button pad that is not an Xbox one', () => {
    expect(readStandardGamepad(xboxHid({ id: 'Some Flight Stick (Vendor: 1234 Product: 5678)' }))).toBeNull();
  });
});

describe('readStandardGamepad: standard pads pass through', () => {
  it('keeps buttons and the first four axes as they are', () => {
    const gp = {
      id: 'Xbox 360 Controller (XInput STANDARD GAMEPAD)', index: 0, connected: true, mapping: 'standard', timestamp: 0,
      buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === 9, touched: false, value: i === 9 ? 1 : 0 })),
      axes: [0.1, 0.2, 0.3, 0.4],
    } as unknown as Gamepad;
    const s = readStandardGamepad(gp)!;
    expect(s.layout).toBe('standard');
    expect(s.axes).toEqual([0.1, 0.2, 0.3, 0.4]);
    expect(s.buttons.map((b, i) => (b.pressed ? i : -1)).filter((i) => i >= 0)).toEqual([B.Start]);
  });

  it('returns null for an empty slot', () => {
    expect(readStandardGamepad(null)).toBeNull();
  });
});

describe('hatToDpad', () => {
  it('treats anything outside [-1, 1] as neutral', () => {
    expect(hatToDpad(1227133568)).toEqual([false, false, false, false]);
    expect(hatToDpad(NaN)).toEqual([false, false, false, false]);
  });
});
