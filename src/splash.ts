/**
 * THE BONKJS SPLASH, in one line, for 2D and 3D alike:
 *
 *   await splash();   // the logo. Delete the line and it is gone
 *   game.start();
 *
 * Four letters stand there minding their own business, and "js" lands on one's head. It is drawn on a canvas of its own over the page, so it needs no
 * renderer, no font and no file. It is ready to go on after 1.8 seconds, any press skips it, and it is shown once a visit: a reload while you work doesn't play it again.
 */
import type { Sound } from './Sound';

export interface SplashOptions {
  /** What is behind the logo. Default `#1b1230`. */
  background?: string;
  /** Your game's sounds: then the bonk is heard too, where the browser allows sound already. */
  sound?: Sound;
  /** Show it on every load, also after a reload. */
  always?: boolean;
}

const HIT = 0.62, LANDS = 1.14, OPENS = 1.8, OPENING = 0.42;           // seconds
const WIDE = 622, O = 202, INK = '#22142f';                            // the word's width, and where its "o" is, in its own units
const CREAM = ['#fff3df', '#c79b86'], BLUE = ['#4fb0f0', '#2a74b5'], AMBER = ['#ffc02e', '#c4790c'];

const clamp = (x: number) => Math.max(0, Math.min(1, x));
const pop = (x: number) => { const k = clamp(x) - 1; return 1 + 2.7 * k * k * k + 1.7 * k * k; };                   // goes past its end, and comes back
const wobble = (u: number, fast: number, dies: number) => (u < 0 ? 0 : Math.exp(-dies * u) * Math.cos(fast * u));   // 1 at once, then swings out

/** the letters, as lines to go over with a thick round pen: [path, left edge of the pen, middle]. The ground is y = 0 */
const LETTERS: [string, number, number][] = [
  ['M0-190V-62M0-62A44 44 0 1 1 88-62A44 44 0 1 1 0-62', 18, 71],
  ['M0-106V-18M0-62A44 44 0 0 1 88-62V-18', 298, 342],
  ['M0-190V-18M62-106L8-62L68-18', 436, 471],
];

/** Shows the logo. Goes on the moment it begins to open onto your game: start the game then. */
export function splash(options: SplashOptions = {}): Promise<void> {
  const seen = 'bonkjs:splash';
  if (typeof document === 'undefined' || (globalThis as { __nosplash?: unknown }).__nosplash) return Promise.resolve();
  if (!options.always) try { if (sessionStorage.getItem(seen)) return Promise.resolve(); sessionStorage.setItem(seen, '1'); } catch { /* then it is shown again next time */ }

  const canvas = document.createElement('canvas'), g = canvas.getContext('2d');
  if (!g) return Promise.resolve();
  canvas.dataset.splash = '';
  canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:2147483647;display:block;touch-action:none';
  document.body.appendChild(canvas);
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches, { sound } = options, paths = LETTERS.map(([d]) => new Path2D(d));
  sound?.register('bonkjs:bonk', { wave: 'triangle', freq: 560, freqEnd: 120, duration: 0.17, volume: 0.5 });
  sound?.register('bonkjs:lands', { wave: 'triangle', freq: 300, freqEnd: 210, duration: 0.07, volume: 0.3 });

  return new Promise((goOn) => {
    let t = 0, out = -1, last = performance.now(), hit = false, landed = false;
    const open = () => { if (out >= 0) return; out = 0; canvas.style.pointerEvents = 'none'; goOn(); };

    // The press that skips it is not also a move in the game: not when it goes down, and not when it is held and comes up later
    const held = new Set<string>(), downs = ['keydown', 'pointerdown', 'mousedown'] as const;
    const press = (e: Event) => {
      const key = e instanceof KeyboardEvent ? e.code : 'pointer';
      if (e instanceof KeyboardEvent && (e.metaKey || e.ctrlKey || e.altKey)) return;
      if (out >= 0 && !held.has(key)) return;
      held.add(key); e.stopImmediatePropagation(); open();
    };
    const lift = (e: Event) => { held.delete(e instanceof KeyboardEvent ? e.code : 'pointer'); if (out >= OPENING) leave(); };
    const leave = () => { if (held.size) return; for (const d of downs) removeEventListener(d, press, true); removeEventListener('keyup', lift, true); removeEventListener('mouseup', lift, true); removeEventListener('pointercancel', lift, true); removeEventListener('blur', drop); };
    const drop = () => { held.clear(); if (out >= OPENING) leave(); };
    for (const d of downs) addEventListener(d, press, true);
    addEventListener('keyup', lift, true); addEventListener('mouseup', lift, true); addEventListener('pointercancel', lift, true); addEventListener('blur', drop);

    const frame = (now: number) => {
      const dt = Math.min(1 / 30, Math.max(0, (now - last) / 1000)); last = now;   // (a page that is busy loading holds it up, and never makes it jump)
      t += dt; if (out >= 0) out += dt;
      if (!hit && t >= HIT) { hit = true; if (!calm) sound?.play('bonkjs:bonk'); }
      if (!landed && t >= LANDS) { landed = true; if (!calm) sound?.play('bonkjs:lands'); }
      if (t >= (calm ? 1.2 : OPENS)) open();
      if (out >= OPENING) { canvas.remove(); leave(); return; }
      draw(calm ? 9 : t);
      requestAnimationFrame(frame);
    };

    function draw(t: number) {
      const dpr = Math.min(2, devicePixelRatio || 1), w = innerWidth, h = innerHeight, W = Math.round(w * dpr), H = Math.round(h * dpr);
      if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
      const k = Math.min((w * 0.78) / WIDE, (h * 0.34) / 190, 1.15), u = t - HIT, far = Math.max(0, u - (LANDS - HIT));
      const g = canvas.getContext('2d')!; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.globalCompositeOperation = 'source-over';
      g.fillStyle = options.background ?? '#1b1230'; g.fillRect(0, 0, w, h);
      const shake = u > 0 ? 7 * wobble(u, 60, 11) : 0;
      g.translate(w / 2 - (WIDE / 2) * k, h / 2 + 80 * k); g.scale(k, k); g.translate(0, shake); g.lineCap = g.lineJoin = 'round';

      /** draw `f` standing at x: how high off the ground, how much squashed, how far tipped over, how far grown */
      const stand = (x: number, up: number, flat: number, tip: number, f: () => void, grown = 1) => { g.save(); g.translate(x, -up); g.rotate(tip); g.scale((1 + flat * 0.55) * (0.6 + 0.4 * grown), (1 - flat) * grown); f(); g.restore(); };
      const shade = (x: number, r: number, up: number) => { const s = 1 / (1 + Math.max(0, up) / 120); g.fillStyle = `rgba(0,0,0,${0.3 * s})`; g.beginPath(); g.ellipse(x, 12, r * s, 9 * s, 0, 0, 7); g.fill(); };
      const thick = (c: string[], f: (color: string) => void, tip = 0) => { g.save(); g.translate(Math.sin(tip) * 11, Math.cos(tip) * 11); f(c[1]); g.restore(); f(c[0]); };

      // the burst, behind everything: a star that grows, and is eaten from the inside
      if (u > 0 && u < 0.3) {
        const star = (r: number) => { g.beginPath(); for (let i = 0; i < 24; i++) { const a = (i / 24) * Math.PI * 2 + 0.1, q = i % 2 ? r * 0.62 : r * (1 + 0.14 * Math.sin(i * 5)); g.lineTo(O + Math.cos(a) * q, -96 + Math.sin(a) * q); } g.closePath(); };
        const grown = 1 - Math.pow(1 - clamp(u / 0.2), 3); star(70 + 165 * grown); g.fillStyle = '#ff7a59'; g.fill();
        const eaten = clamp((u - 0.05) / 0.25); if (eaten > 0) { star(245 * eaten); g.fillStyle = options.background ?? '#1b1230'; g.fill(); }
      }

      LETTERS.forEach(([, x, mid], i) => {
        const grow = pop((t - i * 0.06 - (i ? 0.06 : 0)) / 0.32), side = Math.sign(mid - O), v = u - Math.abs(mid - O) / 1900;   // the knock travels along the word
        const up = v > 0 && v < 0.26 ? 26 * Math.sin((v / 0.26) * Math.PI) : i === 2 && far > 0 && far < 0.16 ? 9 * Math.sin((far / 0.16) * Math.PI) : 0;
        const flat = (v > 0.26 ? 0.13 * wobble(v - 0.26, 26, 10) : 0), tip = v > 0 ? side * 0.1 * Math.sin(Math.min(v, 0.5) * Math.PI * 2) * Math.exp(-5 * v) : 0;
        if (grow <= 0.02) return;
        shade(mid, 54 * Math.min(1, grow), up);
        stand(mid, up, flat, tip, () => { g.translate(x - mid, 0); thick(CREAM, (c) => { g.strokeStyle = c; g.lineWidth = 36; g.stroke(paths[i]); }); }, grow);
      });

      // the "o" is somebody. It sees it coming, too late
      const born = pop((t - 0.06) / 0.32), flat = 0.52 * wobble(u, 21, 6.5) + (u < 0 ? 0.08 * clamp((t - 0.46) / 0.14) : 0);
      if (born > 0.02) {
        shade(O, 62 * (1 + Math.max(0, flat) * 0.6), 0);
        stand(O, 0, flat, 0, () => {
          thick(BLUE, (c) => { g.fillStyle = c; g.beginPath(); g.roundRect(-64, -124, 128, 124, 57); g.fill(); });
          const shut = u > 0 && u < 0.36, blink = !shut && ((t > 0.26 && t < 0.33) || (t > 1.5 && t < 1.58)) ? 0.12 : 1;
          const up = u < 0 ? clamp((t - 0.36) / 0.08) : 0, right = u > 0.36 ? clamp((u - 0.36) / 0.1) : u < 0 ? 0.35 * (1 - up) : 0;
          for (const s of [-1, 1]) {
            const x = 4 + s * 24, y = -72;
            if (shut) { g.strokeStyle = INK; g.lineWidth = 8; g.beginPath(); g.moveTo(x + s * 10, y - 11); g.lineTo(x - s * 9, y); g.lineTo(x + s * 10, y + 11); g.stroke(); continue; }
            g.fillStyle = '#fff'; g.beginPath(); g.ellipse(x, y, 18, 18 * blink, 0, 0, 7); g.fill();
            g.fillStyle = INK; g.beginPath(); g.ellipse(x + 7 * right, y - 8 * up + 1, 9, 9 * blink, 0, 0, 7); g.fill();
          }
        }, born);
      }

      // crumbs
      if (u > 0 && u < 0.5) for (let i = 0; i < 10; i++) {
        const a = -Math.PI * (0.06 + (i / 9) * 0.88), v = 330 + ((i * 137) % 200), r = (5 + (i % 3) * 3) * (1 - u / 0.5);
        g.fillStyle = i % 2 ? CREAM[0] : AMBER[0]; g.beginPath(); g.arc(O + Math.cos(a) * (50 + v * u), -118 + Math.sin(a) * v * u + 620 * u * u, r, 0, 7); g.fill();
      }

      // "js": falls, bonks, and tumbles to the end of the word
      const fall = clamp((t - 0.34) / (HIT - 0.34)), p = clamp(u / (LANDS - HIT)), x = O + (583 - O) * p;
      const up = u < 0 ? 85 + (1 - fall * fall) * 900 : 85 * (1 - p) + 4 * 205 * p * (1 - p), rest = far > 0 ? 0.32 * wobble(far, 24, 9) : 0;
      if (t > 0.34) {
        if (p > 0.7) shade(583, 40, up);
        const tip = u < 0 ? -0.2 : p < 1 ? -0.2 + p * (Math.PI * 2 + 0.28) : 0.08;
        stand(x, up, u < 0 ? -0.18 * fall : rest, tip, () => {
          g.translate(0, -39);
          thick(AMBER, (c) => { g.fillStyle = c; g.beginPath(); g.roundRect(-39, -39, 78, 78, 17); g.fill(); }, tip);
          g.strokeStyle = INK; g.lineWidth = 9; g.stroke(JS); g.fillStyle = INK; g.beginPath(); g.arc(-9, -21, 5.6, 0, 7); g.fill();
        });
      }

      // and it opens onto the game, from the "o"
      if (out >= 0) {
        if (calm) { canvas.style.opacity = String(1 - clamp(out / OPENING)); return; }
        const q = clamp(out / OPENING), cx = w / 2 + (O - WIDE / 2) * k, cy = h / 2 + (80 - 62) * k, r = q * q * (Math.hypot(Math.max(cx, w - cx), Math.max(cy, h - cy)) + 40);
        g.setTransform(dpr, 0, 0, dpr, 0, 0); g.beginPath(); g.arc(cx, cy, r + 14 * k, 0, 7); g.fillStyle = BLUE[0]; g.fill();
        g.globalCompositeOperation = 'destination-out'; g.beginPath(); g.arc(cx, cy, r, 0, 7); g.fill();
      }
    }
    draw(calm ? 9 : 0); requestAnimationFrame(frame);
  });
}
const JS = typeof Path2D === 'undefined' ? (null as unknown as Path2D) : new Path2D('M-9-4V14Q-9 22-18 21M21-5Q7-9 7 0Q7 6 14 8Q22 10 21 16Q19 23 6 20');
