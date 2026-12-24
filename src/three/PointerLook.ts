/**
 * PointerLook - the mouse turns the camera. Locked when the browser allows it; while it is not (a remote desktop, a
 * refused lock), dragging with a button held does the same. Movement is gathered and taken once a frame.
 */
export class PointerLook {
  sensitivity = 0.0023;
  private dx = 0; private dy = 0;
  private held = false;
  private off: (() => void)[] = [];
  enabled = true;
  onLockChange: (locked: boolean) => void = () => {};

  constructor(private el: HTMLElement) {
    const move = (e: MouseEvent) => {
      if (!this.enabled || !(this.locked || this.held)) return;
      // some browsers report one huge jump as the lock begins
      if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
      this.dx += e.movementX; this.dy += e.movementY;
    };
    const down = () => { this.held = true; };
    const up = () => { this.held = false; };
    const change = () => { this.dx = this.dy = 0; this.onLockChange(this.locked); };
    window.addEventListener('mousemove', move); el.addEventListener('mousedown', down); window.addEventListener('mouseup', up);
    document.addEventListener('pointerlockchange', change);
    this.off.push(() => { window.removeEventListener('mousemove', move); el.removeEventListener('mousedown', down); window.removeEventListener('mouseup', up); document.removeEventListener('pointerlockchange', change); });
  }
  get locked(): boolean { return document.pointerLockElement === this.el; }
  /** ask for the mouse: call it from a click */
  lock(): void {
    try { const p = this.el.requestPointerLock?.() as unknown; if (p instanceof Promise) p.catch(() => {}); } catch { /* not offered here */ }
  }
  unlock(): void { if (this.locked) document.exitPointerLock(); }
  /** what the mouse has moved since last asked, in radians */
  take(): { yaw: number; pitch: number } {
    const r = { yaw: -this.dx * this.sensitivity, pitch: this.dy * this.sensitivity };
    this.dx = this.dy = 0;
    return r;
  }
  destroy(): void { for (const f of this.off) f(); }
}
