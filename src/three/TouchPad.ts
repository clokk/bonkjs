/**
 * TouchPad - a thumb stick and buttons for a 3D game on a phone, as page elements over the canvas: nothing for the renderer to draw.
 *
 * It presses real keys (`Input.setVirtualKey`), so a game that plays with arrows and Space plays with thumbs as it is. The stick appears wherever the left
 * thumb comes down and goes along with it; `pad.x` and `pad.y` say how far it is pushed, for walking slowly. Shown to those who touch, and gone at the first key.
 * (In 2D: `TouchControls`, drawn with PixiJS.)
 *
 * What real phones taught (Main Street, on an iPhone):
 * - Safari leaves out a finger's `pointerdown` while another finger moves and the picture is late. Its `touchstart` always comes, so fingers are heard by that.
 * - A release may never come. Whoever isn't on the glass any more holds nothing, whatever was said of it.
 * - A tap a little beside a button was meant for it. And buttons close to the glass's edge cramp the thumb.
 * - A listener for `touchend` that isn't passive makes Safari hold back taps on the whole page. What has to be refused, zooming by quick taps, is refused at `touchstart`.
 */
import { Input } from '../Input';

export interface TouchPadButton {
  /** the key it holds down, as in `Keys.Space` */
  key: string;
  /** a short word or a sign */
  label?: string;
  color?: string;
  /** across, in CSS pixels. Default: a sixth of the screen's short side, 56 to 96 */
  size?: number;
  /** its middle, from 0 to 1 across and down. Default: in reach of the right thumb, the first one nearest */
  position?: [number, number];
}
export interface TouchPadConfig {
  /** what it lies over (default `document.body`). The same as for `Game3D` */
  parent?: HTMLElement;
  /** false: no stick. `keys` to press other keys than the arrows, `deadzone` 0 to 1 (default 0.2), `area` how much of the width is the stick's (default 0.5) */
  stick?: false | { keys?: { up?: string; down?: string; left?: string; right?: string }; deadzone?: number; area?: number };
  buttons?: TouchPadButton[];
  /** how strongly it is seen while it isn't used. Default 0.5 */
  alpha?: number;
}
/** where the buttons go when nobody says: from the corner, in button sizes, and `EDGE` pixels more from the right */
const REACH: [number, number][] = [[0.6, 0.85], [1.85, 0.7], [0.75, 2.1], [2.0, 1.95]], EDGE = 36;
/** so many pixels past its rim a button still hears a tap */
const NEAR = 16;
/** a mouse's and a pen's numbers begin here, so that they are nobody's finger */
const PEN = 1e9;
const PRESSED = 'button, a, input, select, textarea, label, [role=button]';

export class TouchPad {
  /** how far the stick is pushed: -1 to 1, right and down */
  x = 0; y = 0;
  /** the layer. Restyle what is in it as you like: `.stick`, `.knob` and `button` */
  readonly element: HTMLElement;
  private readonly parent: HTMLElement; private readonly base: HTMLElement; private readonly knob: HTMLElement;
  private readonly keys: Record<'up' | 'down' | 'left' | 'right', string | undefined>; private readonly dead: number; private readonly area: number; private readonly alpha: number;
  private thumb: { id: number; x: number; y: number } | null = null; private held = new Set<string>();
  private readonly buttons: { el: HTMLElement; key: string; id: number | null }[] = [];
  private on = true; private readonly off: (() => void)[] = [];

  constructor(c: TouchPadConfig = {}) {
    const stick = c.stick || {}; this.parent = c.parent ?? document.body; this.alpha = c.alpha ?? 0.5;
    this.keys = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', ...stick.keys }; this.dead = stick.deadzone ?? 0.2; this.area = c.stick === false ? 0 : stick.area ?? 0.5;
    const make = (tag: string, name: string, css: string): HTMLElement => { const e = document.createElement(tag); if (name) e.className = name; e.style.cssText = css; return e; };
    const round = 'position:absolute;box-sizing:border-box;border-radius:50%;translate:-50% -50%;';
    this.element = make('div', 'touch-pad', 'position:fixed;overflow:hidden;pointer-events:none;user-select:none;-webkit-user-select:none;z-index:5');
    this.base = make('div', 'stick', `${round}border:3px solid #ffffff80;background:#ffffff14;transition:opacity .15s`); this.knob = make('div', 'knob', `${round}left:50%;top:50%;width:42%;height:42%;background:#ffffffc0`);
    this.base.append(this.knob); if (this.area) this.element.append(this.base);
    (c.buttons ?? []).forEach((b, i) => {
      const el = make('button', '', `${round}pointer-events:auto;touch-action:none;padding:0;border:3px solid;color:${b.color ?? '#fff'};background:#ffffff1c;font:600 16px system-ui,sans-serif;-webkit-tap-highlight-color:transparent;-webkit-touch-callout:none`) as HTMLButtonElement;
      el.type = 'button'; el.tabIndex = -1; el.textContent = b.label ?? ''; if (!b.label) el.setAttribute('aria-label', b.key);
      const mine = { el, key: b.key, id: null as number | null }; this.buttons.push(mine); this.element.append(el);
      this.listen(el, 'contextmenu', (e) => e.preventDefault());
      this.places.push(() => { const s = b.size ?? this.unit; el.style.width = el.style.height = `${s}px`; el.style.fontSize = `${Math.round(s * (b.label && b.label.length > 2 ? 0.24 : 0.4))}px`; const [x, y] = REACH[i % REACH.length], u = this.unit; if (b.position) { el.style.left = `${b.position[0] * 100}%`; el.style.top = `${b.position[1] * 100}%`; } else { el.style.left = `calc(100% - ${x * u + EDGE}px - env(safe-area-inset-right, 0px))`; el.style.top = `calc(100% - ${y * u}px - env(safe-area-inset-bottom, 0px))`; } });
    });
    this.parent.append(this.element);
    const glass = 'ontouchstart' in window; let last = -999;
    this.listen(window, 'touchstart', (e) => {
      const t = e as unknown as TouchEvent; let mine = false; this.there(t);
      for (const q of t.changedTouches) mine = this.down(q.identifier, q.clientX, q.clientY, q.target) || mine;
      const quick = this.on && t.timeStamp - last < 400 && !(t.target as Element | null)?.closest?.(PRESSED); last = t.timeStamp;
      if ((mine || quick) && t.cancelable && (window.visualViewport?.scale ?? 1) < 1.02) t.preventDefault(); // (zoomed all the same: let them out again)
    }, false);
    this.listen(window, 'touchmove', (e) => { for (const q of (e as unknown as TouchEvent).changedTouches) this.move(q.identifier, q.clientX, q.clientY); });
    for (const n of ['touchend', 'touchcancel']) this.listen(window, n, (e) => { const t = e as unknown as TouchEvent; for (const q of t.changedTouches) this.up(q.identifier); this.there(t); });
    // a pen where there is no glass, and a mouse on the buttons
    this.listen(window, 'pointerdown', (e) => { if (e.pointerType === 'mouse' ? this.buttons.some((b) => b.el === e.target) : !glass) this.down(PEN + e.pointerId, e.clientX, e.clientY, e.target); });
    this.listen(window, 'pointermove', (e) => this.move(PEN + e.pointerId, e.clientX, e.clientY));
    for (const n of ['pointerup', 'pointercancel']) this.listen(window, n, (e) => this.up(PEN + e.pointerId));
    this.listen(window, 'blur', () => this.release()); this.listen(window, 'resize', () => this.place());
    this.listen(document, 'visibilitychange', () => { if (document.hidden) this.release(); });
    this.off.push(Input.onInputModeChange((m) => { if (m !== 'touch') this.release(); this.draw(); }));
    const was = this.parent.style.touchAction; this.parent.style.touchAction = 'none'; this.off.push(() => { this.parent.style.touchAction = was; });
    if (Input.hasTouchSupport && matchMedia('(pointer: coarse)').matches) Input.setInputMode('touch');
    if (typeof ResizeObserver !== 'undefined') { const o = new ResizeObserver(() => this.place()); o.observe(this.parent); this.off.push(() => o.disconnect()); }
    this.place();
  }

  /** for play. Seen only by those who touch */
  show(): void { this.on = true; this.draw(); }
  /** for menus: everything is let go */
  hide(): void { this.on = false; this.release(); this.draw(); }
  destroy(): void { this.release(); for (const f of this.off) f(); this.off.length = 0; this.element.remove(); }

  private unit = 64; private readonly places: (() => void)[] = [];
  private listen(on: EventTarget, name: string, f: (e: PointerEvent) => void, passive = name.startsWith('touch')): void { on.addEventListener(name, f as EventListener, { passive }); this.off.push(() => on.removeEventListener(name, f as EventListener)); }
  /** a finger comes down. True: it is ours */
  private down(id: number, cx: number, cy: number, target: EventTarget | null): boolean {
    Input.setInputMode('touch'); if (!this.on) return false; this.up(id); // (its number come round again: whoever had it has gone)
    const other = (target as Element | null)?.closest?.(PRESSED); if (other && !this.element.contains(other)) return false;
    const r = this.parent.getBoundingClientRect(), x = cx - r.left, y = cy - r.top; if (x < 0 || y < 0 || x > r.width || y > r.height) return false;
    let best = NEAR, to: (typeof this.buttons)[number] | null = null;
    for (const b of this.buttons) { const q = b.el.getBoundingClientRect(), d = Math.hypot(cx - q.left - q.width / 2, cy - q.top - q.height / 2) - q.width / 2; if (d < best) { best = d; to = b; } }
    if (to) { if (to.id !== null) { to.id = null; this.press(to.key, false); } to.id = id; this.press(to.key, true); this.draw(); return true; } // (the latest finger has it)
    if (this.thumb || x > r.width * this.area) return false;
    this.thumb = { id, x, y }; this.draw(); return true;
  }
  private move(id: number, cx: number, cy: number): void { if (this.thumb?.id !== id) return; const r = this.parent.getBoundingClientRect(); this.lean(cx - r.left, cy - r.top); }
  private up(id: number): void {
    let any = false; if (this.thumb?.id === id) { this.drop(); any = true; } for (const b of this.buttons) if (b.id === id) { b.id = null; this.press(b.key, false); any = true; } if (any) this.draw();
  }
  /** who isn't on the glass holds nothing */
  private there(e: TouchEvent): void { const on = new Set(Array.from(e.touches, (t) => t.identifier)); for (const id of [this.thumb?.id, ...this.buttons.map((b) => b.id)]) if (id != null && id < PEN && !on.has(id)) this.up(id); }
  /** two things may hold the same key: it is let go with the last of them */
  private press(key: string, down: boolean): void {
    if (down) { if (!Input.isVirtualKeyHeld(key)) Input.setVirtualKey(key, true); }
    else if (!this.held.has(key) && !this.buttons.some((b) => b.id !== null && b.key === key)) Input.setVirtualKey(key, false);
  }
  private get reach(): number { return this.unit * 0.8; }
  private lean(x: number, y: number): void {
    const t = this.thumb!, r = this.reach; let dx = x - t.x, dy = y - t.y; const l = Math.hypot(dx, dy);
    if (l > r * 1.4) { t.x = x - (dx / l) * r * 1.4; t.y = y - (dy / l) * r * 1.4; dx = x - t.x; dy = y - t.y; } // it goes along with the thumb, so that turning back is quick
    const far = Math.min(1, l / r), k = far <= this.dead ? 0 : (far - this.dead) / (1 - this.dead) / (l || 1); this.x = dx * k; this.y = dy * k; this.steer(); this.draw();
  }
  private steer(): void {
    const l = Math.hypot(this.x, this.y), nx = l ? this.x / l : 0, ny = l ? this.y / l : 0, want = new Set<string>(), k = this.keys;
    for (const [is, key] of [[nx < -0.4, k.left], [nx > 0.4, k.right], [ny < -0.4, k.up], [ny > 0.4, k.down]] as const) if (is && key) want.add(key);
    const was = this.held; this.held = want; for (const key of was) if (!want.has(key)) this.press(key, false); for (const key of want) if (!was.has(key)) this.press(key, true);
  }
  private drop(): void { this.thumb = null; this.x = this.y = 0; this.steer(); }
  private release(): void { this.drop(); for (const b of this.buttons) if (b.id !== null) { b.id = null; this.press(b.key, false); } this.draw(); }
  private place(): void {
    const r = this.parent.getBoundingClientRect(); if (!r.width) return; Object.assign(this.element.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    this.unit = Math.max(56, Math.min(96, Math.min(r.width, r.height) / 6)); this.base.style.width = this.base.style.height = `${this.reach * 2}px`; for (const f of this.places) f(); this.draw();
  }
  private draw(): void {
    this.element.style.display = this.on && Input.inputMode === 'touch' ? '' : 'none'; const t = this.thumb, r = this.reach, b = this.base.style;
    b.left = t ? `${t.x}px` : `calc(${r * 1.6}px + env(safe-area-inset-left, 0px))`; b.top = t ? `${t.y}px` : `calc(100% - ${r * 1.6}px - env(safe-area-inset-bottom, 0px))`; b.opacity = String(t ? 1 : this.alpha);
    const l = Math.max(1, Math.hypot(this.x, this.y)); this.knob.style.transform = `translate(${(this.x / l) * r}px, ${(this.y / l) * r}px)`;
    for (const { el, id } of this.buttons) { el.style.opacity = String(id !== null ? 1 : Math.min(1, this.alpha + 0.2)); el.style.background = id !== null ? '#ffffff50' : '#ffffff1c'; el.style.scale = id !== null ? '0.94' : '1'; }
  }
}
