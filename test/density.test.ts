import { describe, expect, it } from 'vitest';
import { Density } from '../src/three/Density';

/** run `seconds` of a device: `cost(density)` is what a frame takes it */
function run(d: Density, seconds: number, cost: (pr: number) => number): { least: number; changes: number } {
  let t = 0, least = d.value, changes = 0;
  while (t < seconds * 1000) { const ms = cost(d.value); t += ms; if (d.frame(ms)) changes++; least = Math.min(least, d.value); }
  return { least, changes };
}
/** shown on a 60 Hz display: a frame waits for the next refresh */
const at60 = (ms: number): number => Math.ceil(ms / 16.667 - 1e-6) * 16.667;

describe('Density', () => {
  it('gives up density when that is what a frame costs, and keeps it given up', () => {
    const d = new Density(2, 2); run(d, 60, (p) => at60(3 + p * p * 9));
    expect(d.value).toBeLessThan(1.3); expect(at60(3 + d.value ** 2 * 9)).toBeLessThan(17);
  });
  it('goes back to full when the display is held at 30, and stays there', () => {
    const d = new Density(1.6, 1.6); run(d, 12, () => 33.3); expect(d.value).toBe(1.6);
    expect(run(d, 120, () => 33.3 + (Math.random() - 0.5) * 2).changes).toBe(0);
  });
  it('still steps down if a held display turns out to be slow as well', () => {
    const d = new Density(1.6, 1.6); run(d, 12, () => 33.3); run(d, 8, (p) => 20 + p * p * 14); expect(d.value).toBeLessThan(1.2);
  });
  it('keeps the low density of a device that is slow even there but better for it', () => {
    const d = new Density(2, 2); run(d, 60, (p) => 20 + p * p * 12); expect(d.value).toBe(0.7);
  });
  it('comes back up when there is room', () => {
    const d = new Density(0.7, 1.6); run(d, 60, () => 8.3); expect(d.value).toBe(1.6);
  });
});
