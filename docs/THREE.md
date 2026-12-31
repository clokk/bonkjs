# 3D: `bonkjs/three`

The same loop, input, sound and chance as in 2D, with a three.js stage. three.js is used directly; what is here saves the parts every game needs again. `npm install three` beside it (0.185 or later). Import everything from `bonkjs/three`, `Input`, `Sound`, `Rng` and `Time` too, and nothing from `bonkjs`.

![A small scene: somebody hopping on an island at dusk, with shadows and text](img/three-stage.jpg)

## The least of it

A light with a shadow, a floor, somebody on it, a camera, and text.

```ts
import { Atmosphere, ChaseCamera, Game3D, Input, Sun, Time, ToyMaterial } from 'bonkjs/three';
import * as THREE from 'three';

const game = new Game3D().init({ parent: document.getElementById('app')!, fov: 45, background: 0xff9d78, antialias: true });
const { scene, camera } = game;

const atmos = new Atmosphere();                       // the light and the air, one for the whole game
const sun = new Sun(scene, atmos, { reach: 16 });     // its shadow, 16 units round whoever it follows

function put(shape: THREE.BufferGeometry, color: number) {
  const m = new THREE.Mesh(shape, new ToyMaterial(atmos, { color }));
  m.castShadow = m.receiveShadow = true;              // both, or there is no shadow
  scene.add(m); return m;
}
put(new THREE.PlaneGeometry(60, 60).rotateX(-Math.PI / 2), 0x6fbf73);
const hero = put(new THREE.CapsuleGeometry(0.5, 0.8).translate(0, 0.9, 0), 0x4fb0f0);

const view = new ChaseCamera(camera, { distance: 13, height: 1.6, shoulder: 0, fov: 45 });
view.pitch = 0.42;

game.onFixedUpdate(() => {                            // the camera looks along +z, so its left is +x
  hero.position.x -= Input.getAxisRaw('horizontal') * 7 * Time.fixedDeltaTime;
  hero.position.z -= Input.getAxisRaw('vertical') * 7 * Time.fixedDeltaTime;
});
game.onLateUpdate(() => { view.update(hero.position, Time.deltaTime); sun.follow(hero.position); });

await game.warm();                                    // no stutter the first time a thing is seen
game.start();
```

**Text** is HTML over the canvas: a `position: fixed; inset: 0; pointer-events: none` layer with the score in it. It is sharp at every size and costs nothing to draw. To hold a word over somebody's head, project the point: `p.clone().project(camera)` gives -1 to 1 across the screen.

**Which way is which:** yaw 0 faces +z, and forward is `(sin yaw, 0, cos yaw)`. Model things facing +z.

## How should it look?

![The same scene four ways](img/three-looks.jpg)

| | What it is for | What it costs |
|---|---|---|
| `MeshStandardMaterial` | Metal, glass, anything that mirrors. three's own; `Sun` lights it too, but its shade is black without a `HemisphereLight` | Nothing more to learn |
| `ToyMaterial` | Painted toys: two tones with a soft coloured edge, coloured shade, haze far off. **Start here** | Little, phones too |
| `+ inkMaterial` | A comic. Add a second mesh of the same shape as a child: `mesh.add(new THREE.Mesh(shape, inkMaterial(atmos)))`. Lines are whole on round shapes and break at hard edges, so round the corners | Each outlined thing is drawn twice |
| `+ Pipeline` | Darkening where things meet, glow, light shafts, colour grading, a vignette. `Puffs` need it | The most. Quality 2, 1 or 0 |

Mix them freely, but light them with one `Atmosphere`.

**Colours come out brighter than you type them** with `ToyMaterial`, since sun and sky are added up. Take large surfaces, like the ground, a step darker than you want to see them. `Pipeline` brings the brightest ones back down.

```ts
new ToyMaterial(atmos, { color: 0x5fa8e8, surf: [0.4, 0, 1, 0] });  // gloss, glow, occlusion (1 = none), skin: 0 to 1
new ToyMaterial(atmos, { vertexColor: true, vertexSurf: true });    // reads both from the shape: for what Sculpt bakes
material.flash = 1;                                                 // hit! Let it fall back to 0
atmos.set({ sunDir, sun, sky, ground, haze, hazeSun, night });      // another hour, for everything at once
```

### Shadows

`ToyMaterial` takes its light from the `Atmosphere` and its shadow from a three.js light. `Sun` is that light, kept pointing the same way. If there is no shadow, look here first:

- a `Sun` exists, and `sun.follow(...)` is called with whoever is watched
- the thing has `castShadow`, and what is under it has `receiveShadow`
- it is within `reach`. Smaller is sharper: 10 to 20 for a room or a street, more for a valley
- `init({ shadows: false })` was not asked for

## Pictures through the pipeline

```ts
const pipe = new Pipeline(game.renderer, scene, camera, 2);
pipe.sunDir.copy(atmos.u.aSunDir.value);
game.render = () => pipe.render(Time.deltaTime);      // instead of three's own
pipe.grade.bloom = 0.5; pipe.grade.vignette = 0.2;    // what there is to turn: `pipe.grade`
await pipe.warm();                                    // here, instead of game.warm()
```

It follows the canvas when the window changes. (`pipe.resize(w, h)` is only for a size of its own, in real pixels; from then on you look after it.)

## Thumbs

On a phone a game needs a stick and buttons. `TouchPad` puts them over the canvas and presses real keys, so what plays with arrows and Space plays with thumbs as it is.

```ts
import { Keys, TouchPad } from 'bonkjs/three';

const pad = new TouchPad({ parent, buttons: [{ key: Keys.Space, label: 'Jump' }, { key: Keys.E, label: 'Hit', color: '#ffb45c' }] });
```

- `parent` is the same element as for `Game3D`. The stick appears where the left thumb comes down; the first button is the one nearest the right thumb.
- `pad.x` and `pad.y`, -1 to 1, right and down, say how far it is pushed, for walking slowly. The stick holds the arrow keys down as well: move by one or the other, not by both at once.
- It shows itself to those who touch and goes at the first key. `pad.hide()` in menus, `pad.show()` in play.
- `stick: false` leaves the stick out; `position: [0.9, 0.5]` and `size` put a button elsewhere; `pad.element` holds plain page elements to restyle.
- `TouchControls` is the 2D one, drawn with PixiJS. It isn't in here.
- Making your own? Listen for `touchstart`, not `pointerdown`: Safari leaves the second out while another finger is moving. The top of `TouchPad.ts` has the rest of what phones taught.

## Puffs: smoke, sparks and blows

![The nine kinds](img/three-puffs.jpg)

```ts
const puffs = new Puffs(atmos, pipe);
puffs.add({ kind: 'smoke', x, y, z, vy: 2, life: 0.8, size: 0.4, grow: 1.5, color: 0xffffff });
game.onUpdate(() => puffs.update(Time.deltaTime));
```

`ring` lies flat on the ground; `pow` and `hit` are one big shape each; the rest want a handful at once. Lumps that fall and stay are `Debris`.

## Making things out of code

`Sculpt` is clay: balls, limbs, eggs and boxes that melt together into one smooth mesh, colours and all.

```ts
const clay = new Sculpt();
clay.lump({ k: 0.25, gloss: 0.35 })                              // k: how far they melt into one another
  .egg('body', [0, 0.7, 0], [0.6, 0.7, 0.55], 0x4fb0f0)          // bone, middle, half sizes, colour
  .limb('body', [0.4, 0.8, 0], [0.9, 0.5, 0.2], 0.16, 0.12, 0x4fb0f0);
clay.lump({ k: 0.02, gloss: 1 }).ball('body', [0.2, 0.9, 0.5], 0.1, 0x15161a);   // a hard part: a lump of its own
const { geometry } = clay.bake({ cell: 0.05 });                  // smaller is finer and slower
```

With `bones` it is skinned, for a `Rig`: `playKeys` for poses, `rig.reach` for hands and feet, `Chain` for tails and scarves.

## Trying it without playing it

`game.tick(dt)` is one whole frame, **and in 3D that draws the picture**, unlike in 2D. Leave it out when only the rules matter:

```ts
for (let i = 0; i < 600; i++) game.tick(1 / 60, { draw: false });   // ten seconds, at once
game.tick(0);                                                       // and one picture
```

A script that opens the page, plays, and only now and then takes a picture can set `window.__look = { unseen: true }` in between: `Pipeline` then draws nothing, which is most of the time a frame takes where there is no graphics card.

## The first time a thing is seen

A browser makes a shader when it first draws with it, and the picture waits: 10 to 300 ms at the first enemy or the first spark. That is three.js and the browser, not your loop. `await game.warm()` makes them all beforehand. Give it one of each thing that comes later: `await game.warm(new Bunny().mesh, new Boss().mesh)`. Await it before `start()` or behind a fade, for nothing is drawn meanwhile.

## The rest

| | |
|---|---|
| `PointerLook` | the mouse turns the camera: `const { yaw, pitch } = look.take(); view.look(yaw, pitch)` |
| `Sound` | the same as in 2D, with `every` for music that keeps time: [SOUND.md](SOUND.md) |
| `ChaseCamera` | also `shake(0..1)`, `shove(x, y, z)`, `zoomPunch(degrees)`, `snap()` |
| `peep: true` on a `ToyMaterial` | walls between the camera and the player are cut away (`atmos.u.aPeep`) |
| `Relief` | hills and pits under a game whose rules stay flat |
| `Seen`, `Sight`, `Lod` | large worlds: draw what the lens sees, and far things more coarsely |
| `Density` | what makes `Game3D` lower its resolution by itself when frames run long |
| `GpuTimer` | what the graphics card spends on each part of a frame |
