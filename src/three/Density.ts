/**
 * Density - how sharp a picture a device can keep up with. Told how long each frame took, it says what the pixel ratio should be.
 *
 * A frame is long over 21 ms and quick under 12: a second of one, or four of the other, moves the density a step. But a long frame is not
 * always the picture's fault: a display held at 30 a second (a power saver, a remote screen) or a busy processor is as slow at any density. So at
 * the bottom it asks whether giving it all up bought anything. If not, it goes back to where it was and stays, until frames get longer still.
 */
export class Density {
  /** what frames take when the density is not to blame (0: it may be) */
  private held = 0;
  private slow = 0; private quick = 0; private brisk = 0;
  private mean = 0;
  /** where the last way down began, and how long frames were there */
  private from = 0; private was = 0;
  private atFloor = 0;

  constructor(public value: number, public top: number, readonly floor = 0.7) {}

  /** one frame of `ms`. True when the density has changed */
  frame(ms: number): boolean {
    if (ms > 120) return false;                                     // a load or a hidden page, not a pace
    this.mean = this.mean ? this.mean + (ms - this.mean) * 0.04 : ms;
    this.brisk = ms < 20 ? this.brisk + ms : 0;
    if (this.brisk > 1000) { this.held = 0; if (this.value > this.floor) this.from = 0; }   // whatever held it has let go
    this.slow = ms > Math.max(21, this.held * 1.12) ? this.slow + ms : Math.max(0, this.slow - ms * 0.6);
    this.quick = ms < 12 ? this.quick + ms : 0;
    if (this.value <= this.floor && this.from && !this.held) {
      this.atFloor += ms;
      if (this.atFloor > 1500) {
        const to = this.from; this.from = this.atFloor = 0;
        if (this.mean > 21 && this.mean > this.was * 0.92) { this.held = this.mean; return this.set(Math.min(to, this.top)); }
      }
    }
    if (this.slow > 1000 && this.value > this.floor) {
      if (!this.from) { this.from = this.value; this.was = this.mean; }
      this.atFloor = 0; this.held = 0; return this.set(Math.max(this.floor, this.value * 0.82));
    }
    if (this.quick > 4000 && this.value < this.top) return this.set(Math.min(this.top, this.value * 1.12));
    return false;
  }
  private set(v: number): boolean { this.value = v; this.slow = this.quick = 0; return true; }
}
