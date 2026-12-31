# bonkjs — AI Collaboration Context

## What This Is

A game toolkit for AI collaboration: 2D on PixiJS (`bonkjs`), 3D on three.js (`bonkjs/three`). TypeScript-first. Provides the core runtime tools (game loop, input, cameras, sound, math, devtools) and gets out of the way — Claude picks the architecture per game.

**Core thesis:** The game code IS the scene. No JSON intermediary, no scene hierarchy. bonkjs uses PixiJS and three.js directly; it is not a renderer-agnostic engine, and never wraps the two in one interface.

## Project Structure

```
bonkjs/
├── src/
│   ├── Game.ts        # PixiJS bootstrap + fixed/variable timestep loop
│   ├── Time.ts        # Delta time, elapsed time, time scaling
│   ├── Camera.ts      # 2D camera with smoothing, shake, deadzone (operates on PixiJS Container)
│   ├── Input.ts       # Unity-style input (axes, buttons, raw keys, mouse)
│   ├── Keys.ts        # Typed KeyboardEvent.code constants
│   ├── splash.ts      # `await splash()`: the logo, for 2D and 3D (its own canvas, no font, no renderer)
│   ├── vec2.ts        # Functional vector2 math (immutable tuples)
│   ├── types.ts       # Vector2, Color, input config types
│   ├── index.ts       # Barrel export
│   └── devtools/      # Tweaker runtime constant editor
│       ├── Tweaker.ts
│       ├── TweakerOverlay.ts
│       ├── tweaker-styles.ts
│       ├── types.ts
│       └── index.ts
└── docs/
```

## bonkjs/three (the 3D side, `src/three/`)

Its own entry; no PixiJS in it (`three` is an optional peer, 0.185 or later: `Lod` needs its `meshopt_simplifier`). `Loop.ts` is the clock both sides share: `Game` (Pixi) and `Game3D` (three) extend it.

- `Game3D` canvas, WebGL2 renderer, resize, and a resolution that steps down by itself when frames run long, and comes back up when that bought nothing (`Density`)
- `Sun` the shadow for an `Atmosphere`'s light, over whoever it follows. `game.warm(...extra)` makes every shader before play
- `game.tick(dt)` draws in 3D (not in 2D): `{ draw: false }` leaves the picture out
- [docs/THREE.md](docs/THREE.md) is the guide, with pictures; it ships in the npm package, as all of `docs/` does, for whoever builds a game to read
- `ToyMaterial` + `Atmosphere` one lighting model for a whole game: two-step light, coloured shadow, gloss, haze, night, and the peephole that cuts away what hides the player. `albedo` takes GLSL. `inkMaterial` is the outline hull
- `Sculpt` clay: smooth-blended balls, limbs, eggs, boxes, baked to ONE skinned mesh with painted colour and baked occlusion (~0.5 s for 60k triangles)
- `Rig`, `Chain`, `playKeys` bones that rest untwisted, two-bone reach, things that follow (`solids`: a chain goes round the body it hangs on), key poses
- `Pipeline` HDR: MSAA scene, half-size occlusion, an effects scene that reads depth, bloom, shafts, grade
- `GpuTimer` what the card spends on each part of a frame (`pipe.timer = new GpuTimer(gl)`); on tile-based cards the parts overlap
- `Lod` coarser cuts of a mesh kept in its own index (`await Lod.ready`, `cut`, `wear`): for far off, and for its shadow. Whoever reads a cut mesh's whole index gets the cuts too
- `Sight` what the camera can see, with slack and a `version`, for culling many things by hand
- `Seen` draws only the instances the lens can see, while whatever throws a shadow still reaches the shadow maps (`Seen.able = true` first, then `watch`, `wear`)
- `Relief` hills, pits and cliffs under a game whose rules stay flat: lifts everything as it is drawn, by the height of the ground there
- `Puffs` GPU particles (smoke, spark, ember, ring, star, drop, scrap, pow: a cartoon burst); `Debris` lumps with weight that heap; `ChaseCamera`, `PointerLook`
- `TouchPad` a thumb stick and buttons over the canvas, as page elements that press real keys. (2D's `TouchControls` needs PixiJS)

Yaw 0 faces +z everywhere; forward is (sin yaw, cos yaw). three flips normals on BackSide materials (the ink hull negates them back).

## Conventions

### Naming
- TypeScript strict mode everywhere
- PascalCase for classes, camelCase for functions/variables
- `Vector2 = [number, number]` tuple convention throughout

### Code Style
- Prefer composition over inheritance
- No forced base classes — games structure code however they want
- PixiJS and three.js used directly — no abstraction layer

## How Games Use bonkjs

```typescript
import { Game, Camera, Time, Input } from 'bonkjs';

const game = new Game();
const { canvas, app, world, ui } = await game.init({
  width: 1920, height: 1080, backgroundColor: 0x000000,
});
document.getElementById('app')!.appendChild(canvas);

const camera = new Camera(world, {
  viewport: { width: 1920, height: 1080 },
  zoom: 0.75,
  followSmoothing: 5,
});

game.onFixedUpdate(() => { /* deterministic gameplay at Time.fixedDeltaTime (default 1/60s) */ });
game.onUpdate(() => { /* visuals at native refresh rate */ });
game.onLateUpdate(() => { camera.update(); });

game.start();
```

Games access raw PixiJS objects (Application, Container, Renderer) directly. No escape hatches needed.

## Key Runtime Capabilities

### Game Loop (Game.ts)
- Creates PixiJS Application, returns `{ canvas, app, world, ui }`
- Fixed timestep (60Hz default, `init({ fixedDeltaTime })`) with accumulator pattern; `Time.alpha` for render interpolation
- Public `game.tick(dt)` to drive one loop frame from your own clock
- Variable timestep rendering at native refresh rate
- Max delta time clamp (`maxDeltaTime`, default 0.25s, configurable) to prevent spiral of death
- Next frame is requested before ticking — a throwing callback loses that frame, not the loop
- `onFixedUpdate()`, `onUpdate()`, `onLateUpdate()` callbacks

### Camera (Camera.ts)
- Operates directly on a PixiJS Container (no renderer abstraction)
- Function-based follow target: `camera.follow(() => [x, y])`
- Screen shake with intensity decay
- Bounds clamping, deadzone, zoom
- Config requires `viewport: { width, height }` for bounds calculation

### Input (Input.ts)
- Named axes and buttons with configurable bindings
- Raw key/mouse access via KeyboardEvent.code
- `getPress` / `getPressDown` / `getPressUp`: any key, click or finger, for one-button games
- Smoothed and raw axis variants

### Sound (Sound.ts)
- Sounds made in code, no files. `play(name, { at })` at an exact moment of the audio clock (`sound.now`); `every(step, (i, at) => …)` is a beat that doesn't wobble

### Math (vec2.ts)
- Functional vector math — all operations return new tuples, never mutate

### Dev Tools (devtools/)
- Tweaker: live-edit constants at runtime, saves to localStorage
- Zero overhead when hidden

## PixiJS Gotchas

### autoDensity (default `scaleMode: 'fixed'`)

`Game.init()` passes `autoDensity: true` and `resolution: window.devicePixelRatio` to PixiJS **in the default `scaleMode: 'fixed'`**. Do not remove these there. Without `autoDensity`, PixiJS sets the canvas CSS dimensions to `width * devicePixelRatio` (e.g., 3840x2160 on Retina instead of 1920x1080). Game-side viewport scaling assumes the canvas CSS size matches the logical size — wrong CSS dimensions cause a blank/black screen.

**Exception — `scaleMode: 'fit'`** (v0.5.5+): this mode intentionally sets `autoDensity: false` and **owns the canvas CSS box itself** (`applyFit` writes `canvas.style.width/height` to the letterbox-contained size and sets `renderer.resolution` to the physical pixel density). That's the supported way to render at native resolution across displays (Steam Deck → 4K) — it does NOT cause the blank-screen issue above, because bonkjs sets the correct CSS size rather than leaving Pixi to. See ARCHITECTURE.md → "Resolution / `scaleMode`".

## Commands

```bash
npm run dev          # Hot-reload dev server (port 3000)
npm run build        # Library build (ESM bundle + declarations → dist/)
npm run build:watch  # Library build with file watching (for npm link workflow)
npm run typecheck    # Type check only
npm test             # vitest (test/*.test.ts — pure-logic units, e.g. gamepad adoption and reading an unmapped pad)
```

## Versioning & Publishing

Published to npm as [`bonkjs`](https://www.npmjs.com/package/bonkjs). Only peer dependency: `pixi.js`.

```bash
cd ~/bonkjs
npm run build && npm run typecheck
npm version patch|minor|major
npm publish --access public
git push origin main --tags
```

### After Publishing — Update Game Projects

Current consumers: `~/afterlight`, `~/otherway`, `~/griddie-golf`. The registry can lag a minute after publish, so bypass the
local cache:

```bash
cd ~/afterlight && npm install bonkjs@^X.Y.Z --prefer-online && npm run typecheck
cd ~/otherway && npm install bonkjs@^X.Y.Z --prefer-online && npm run typecheck
cd ~/griddie-golf && npm install bonkjs@^X.Y.Z --prefer-online && npm run typecheck
```

(geometry-blast is frozen on `^0.4.3` — `^` on a 0.x version never crosses a minor, so `npm update` won't move it.)

## Dual-Dev Workflow (npm link)

```bash
# Terminal 1: engine — rebuild on changes
cd ~/bonkjs && npm link && npm run build:watch

# Terminal 2: game — link to local engine
cd ~/my-game && npm link bonkjs && npm run dev
```

> **Important:** Game projects import from `dist/`, not `src/`. Engine source changes are invisible to linked games until rebuilt. Always keep `npm run build:watch` running.

**Consumer's `vite.config.ts`** needs pixi.js alias when npm-linked:

```typescript
const bonkEngine = path.resolve(__dirname, '../bonkjs');
const isLinked = fs.existsSync(bonkEngine);

export default defineConfig({
  resolve: {
    dedupe: ['pixi.js'],
    ...(isLinked && {
      alias: {
        'pixi.js': path.resolve(bonkEngine, 'node_modules/pixi.js'),
      },
    }),
  },
});
```
