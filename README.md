# bonkjs

![The bonkjs logo: "js" falls on the o's head, and a game opens](docs/img/splash.gif)

A lean game toolkit for the web, in 2D and 3D. [PixiJS](https://pixijs.com) draws the 2D, [three.js](https://threejs.org) draws the 3D, and bonkjs is the plumbing both kinds of game need: the loop, input, camera, sound, chance, and dev tools.

It gives you the 5% every game needs, then gets out of the way. You write game code directly against PixiJS or three. No scene graph of its own, no entity system, no opinions about how your game should work.

| `bonkjs` | `bonkjs/three` |
|---|---|
| ![A small 2D scene: a blue blob hopping for a star at dusk](docs/img/stage-2d.jpg) | ![The same scene in 3D, with shadows](docs/img/three-stage.jpg) |
| 2D, on PixiJS | 3D, on three.js |

Built for making games with AI: everything is TypeScript, so the code *is* the scene. No editor, no scene files, nothing Claude can't read or change.

## Pick a stage

Each has its own entry and its own renderer. Neither loads the other's.

### 2D

```bash
npm install bonkjs pixi.js
```

```typescript
import { Camera, Game, Input, Time } from 'bonkjs';
import { Graphics } from 'pixi.js';

const game = new Game();
const { canvas, world } = await game.init({
  width: 1280, height: 720, backgroundColor: 0x1a1a2e,
  scaleMode: 'fit',                       // fills the window, sharp on every screen
});
document.body.appendChild(canvas);

// Raw PixiJS objects: build whatever you want
const hero = world.addChild(new Graphics().roundRect(-24, -48, 48, 48, 12).fill(0x4fb0f0));

const camera = new Camera(world, { viewport: { width: 1280, height: 720 }, followSmoothing: 5 });
camera.follow(() => [hero.x, hero.y]);

game.onFixedUpdate(() => { hero.x += Input.getAxisRaw('horizontal') * 300 * Time.fixedDeltaTime; });
game.onLateUpdate(() => camera.update());
game.start();
```

### 3D

```bash
npm install bonkjs three
```

```typescript
import { Atmosphere, ChaseCamera, Game3D, Input, Sun, Time, ToyMaterial } from 'bonkjs/three';
import * as THREE from 'three';

const game = new Game3D().init({ parent: document.body, fov: 45, background: 0xff9d78, antialias: true });
const { scene, camera } = game;

const atmos = new Atmosphere();                    // the light and the air, one for the whole game
const sun = new Sun(scene, atmos, { reach: 16 });  // its shadow

// Raw three.js objects: build whatever you want
const add = (shape: THREE.BufferGeometry, color: number) => {
  const m = new THREE.Mesh(shape, new ToyMaterial(atmos, { color }));
  m.castShadow = m.receiveShadow = true;
  return scene.add(m), m;
};
add(new THREE.PlaneGeometry(60, 60).rotateX(-Math.PI / 2), 0x6fbf73);
const hero = add(new THREE.CapsuleGeometry(0.5, 0.8).translate(0, 0.9, 0), 0x4fb0f0);

const view = new ChaseCamera(camera, { distance: 13, height: 1.6, shoulder: 0, fov: 45 });
view.pitch = 0.42;

game.onFixedUpdate(() => { hero.position.x -= Input.getAxisRaw('horizontal') * 7 * Time.fixedDeltaTime; });
game.onLateUpdate(() => { view.update(hero.position, Time.deltaTime); sun.follow(hero.position); });

await game.warm();                                 // no stutter the first time something is seen
game.start();
```

**[The 3D guide](docs/THREE.md)** goes on from here: the looks to choose from in pictures, shadows, sculpting characters, and effects. `three` has to be 0.185 or later.

## What's included

**In both.** From `bonkjs` in 2D, from `bonkjs/three` in 3D.

| | |
|---|---|
| **The loop** | Fixed steps for the rules, every frame for the picture. Drive it by hand with `game.tick(dt)`, for tests and bots |
| **Input** | Keys, mouse, named buttons, smoothed axes, gamepads. `getPress()` for games with one button: any key, a click or a finger |
| **Keys** | Typed key names: `Keys.Space` instead of `'Space'` |
| **Time** | Delta and elapsed time, slow motion, FPS |
| **Sound** | Small synthesized sounds from a line of numbers, files if you have them, and a beat that keeps time |
| **Rng** | Chance with a seed: the same game twice |
| **Tweaker** | Drag your constants while the game runs. Free when hidden |
| **splash** | The logo up there, if you like it: `await splash()`. [One line, easy to leave out](docs/SPLASH.md) |

**In 2D**

| | |
|---|---|
| **Game** | Sets up PixiJS and hands you `{ canvas, app, world, ui }`, all real PixiJS objects |
| **Camera** | Smooth follow, shake, bounds, deadzone, zoom |
| **Particles** | Pooled, with glow |
| **TouchControls** | On-screen sticks and buttons |
| **vec2** | Vector math on plain tuples; nothing is mutated |

**In 3D**

| | |
|---|---|
| **Game3D** | Sets up three.js; lowers the resolution by itself on a slow machine, and brings it back |
| **TouchPad** | A thumb stick and buttons for phones, over the canvas |
| **Atmosphere, ToyMaterial, Sun** | One light for the whole game: two-tone toys, coloured shade, haze, shadows, comic ink lines |
| **Sculpt, Rig, Chain** | Characters made in code: clay that blends, bones, key poses, tails that swing |
| **ChaseCamera, PointerLook** | Behind somebody, or through their eyes |
| **Pipeline, Puffs, Debris** | Glow, light shafts, grading; smoke and sparks; lumps that fall and heap |
| **Lod, Seen, Sight, Relief** | For big worlds: draw less, further off, over hills |

**On the desktop:** `bonkjs/desktop` wraps your game as a Mac app (Electron), with saves and Steam. [Guide](docs/DESKTOP.md).

## What's not included

Physics, UI, scene formats, entity systems, state machines, networking, a 3D model pipeline.

You don't need an engine for those. Use whatever library fits your game, or let PixiJS and three do what they do well.

## Philosophy

Most engines give you too much, and you end up fighting the framework instead of building your game. bonkjs goes the other way:

- **The renderer is the renderer.** No layer over PixiJS or three, and no pretending they are the same thing. What you get back are their own objects.
- **Your code is the architecture.** An ECS, a state machine, or one big loop: whatever this game needs.
- **Toolkit, not framework.** Import what you use, leave the rest.
- **What both sides share is small on purpose.** A 2D game and a 3D game have a clock, a player and a sound in common. They don't have a camera in common, so there are two.

## The game loop

The same in 2D and 3D.

```typescript
game.onFixedUpdate(() => {
  // 60 times a second, whatever the screen does (init({ fixedDeltaTime }) to change)
  // the rules: movement, collisions, score, AI
});

game.onUpdate(() => {
  // every frame, at the screen's own rate. Time.deltaTime is the time since the last one
  // the picture: animation, particles, UI. Time.alpha blends between fixed steps
});

game.onLateUpdate(() => {
  // every frame, after the rest: the camera, which needs final positions
});
```

## Input

```typescript
import { Input, Keys } from 'bonkjs';                // or 'bonkjs/three'

if (Input.getKeyDown(Keys.Escape)) pause();          // a key
if (Input.getPressDown()) jump();                    // any key, a click or a finger
if (Input.getButtonDown('fire')) shoot();            // a named button, with bindings you choose
const h = Input.getAxis('horizontal');               // -1 to 1, smoothed; getAxisRaw for the bare value
```

Read `...Down` and `...Up` in `onUpdate`: they are true for one frame.

## Tweaker

Press backtick and drag the numbers while you play.

```typescript
import { Tweaker } from 'bonkjs';                    // or 'bonkjs/three'

const PHYSICS = { GRAVITY: 980, JUMP_FORCE: 500, FRICTION: 0.8 };

if (import.meta.env.DEV) {
  Tweaker.init();
  Tweaker.register('Physics', PHYSICS);              // PHYSICS.GRAVITY now follows the slider
}
```

## Documentation

[Everything in one list](docs/README.md). The guides ship inside the package, so an AI working on your game can read them in `node_modules/bonkjs/docs/`.

## License

MIT
