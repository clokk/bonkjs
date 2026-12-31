# Input System

bonkjs provides a Unity-familiar input system with named axes and buttons, plus raw keyboard and mouse access.

## Axes

Axes return a value between -1 and 1, useful for continuous movement.

```typescript
import { Input } from 'bonkjs';

// Smoothed value (accelerates/decelerates)
const moveX = Input.getAxis('horizontal');

// Raw value (instant -1, 0, or 1)
const moveX = Input.getAxisRaw('horizontal');
```

### Default Axes

| Name | Negative | Positive |
|------|----------|----------|
| `horizontal` | A / ArrowLeft | D / ArrowRight |
| `vertical` | W / ArrowUp | S / ArrowDown |

### Custom Axes

```typescript
import { Input } from 'bonkjs';

Input.setAxis('strafe', {
  positive: ['KeyE'],
  negative: ['KeyQ'],
  smoothing: 10,
});
```

`smoothing` controls how fast the value ramps from 0 to 1. Higher = snappier.

## Buttons

Buttons are for discrete actions (jump, fire, interact).

```typescript
import { Input } from 'bonkjs';

// Held down right now
if (Input.getButton('jump')) { ... }

// Pressed this frame (single-frame true)
if (Input.getButtonDown('fire')) { ... }

// Released this frame
if (Input.getButtonUp('jump')) { ... }
```

### Default Buttons

| Name | Keys |
|------|------|
| `jump` | Space |
| `fire` | X, Left Mouse |

### Custom Buttons

```typescript
Input.setButton('interact', {
  keys: ['KeyE'],
});
```

## Raw Keys

Access any key directly using [KeyboardEvent.code](https://developer.mozilla.org/en-US/docs/Web/API/KeyboardEvent/code) values:

> **Warning:** All key strings must use [`KeyboardEvent.code`](https://developer.mozilla.org/en-US/docs/Web/API/KeyboardEvent/code) format — the physical key position, not the character produced. Use the `Keys` constants to avoid mistakes.
>
> | Wrong (`event.key`) | Right (`event.code`) | Constant |
> |---|---|---|
> | `'g'` | `'KeyG'` | `Keys.G` |
> | `' '` (space char) | `'Space'` | `Keys.Space` |
> | `'w'` | `'KeyW'` | `Keys.W` |
> | `'Shift'` | `'ShiftLeft'` | `Keys.ShiftLeft` |
>
> `event.key` strings silently fail — `Input.getKey('g')` always returns `false`.

```typescript
import { Input, Keys } from 'bonkjs';

if (Input.getKey('ShiftLeft')) { ... }       // held
if (Input.getKeyDown('KeyP')) { ... }        // pressed this frame
if (Input.getKeyUp('Escape')) { ... }        // released this frame
```

## One Button

For a game that is played with one button, whatever that is on the device it is played on: any key, the left mouse button, a finger anywhere, a gamepad button.

```typescript
if (Input.getPressDown()) charge = 0;                  // this frame it began
if (Input.getPress()) charge += Time.deltaTime;        // held
if (Input.getPressUp()) fire(charge);                  // let go
```

Two held at once are one press, which ends when the last is let go. Tab, Escape, Shift, F-keys and shortcuts don't count, nor does a click on a button or link over the game. When the window loses focus the press ends, with `getPressUp()` true for a frame, so nothing stays charged. Read Down and Up in `onUpdate`. For touch, give what holds the canvas `touch-action: none`, or the browser takes a drag for scrolling.

## Mouse

```typescript
import { Input } from 'bonkjs';

// Position relative to canvas
const [mx, my] = Input.mousePosition;

// Mouse buttons: 0=left, 1=middle, 2=right, 3=back, 4=forward
if (Input.getMouseButton(0)) { ... }         // held
if (Input.getMouseButtonDown(2)) { ... }     // right-click this frame
if (Input.getMouseButton(3)) { ... }         // back/thumb button held (MB4)
```

The **back (3) / forward (4) thumb buttons** have their default browser history
navigation suppressed, so they're usable as game inputs without the page navigating
away mid-press. Bind them like any other button (e.g. `'Mouse3'` / `'Mouse4'` codes in
axis/button configs, or read directly via `getMouseButton(3 | 4)`).

## Debugging Held Keys

Sometimes you need to ask "what's held *right now*?" without knowing the codes in advance — e.g. tracking down a stuck virtual key, a phantom press, or a binding that fires unexpectedly. These return **sorted snapshots** (new arrays, safe to log or keep):

```typescript
import { Input } from 'bonkjs';

Input.heldKeys();          // union of everything held
Input.heldPhysicalKeys();  // physical keyboard only
Input.heldVirtualKeys();   // virtual injections only (gamepad/touch via setVirtualKey)
```

The split matters for diagnosis: a code in `heldPhysicalKeys()` is a real keypress, while a code in `heldVirtualKeys()` with no controller/touch active is a **stuck `setVirtualKey` injection**. Example one-liner probe:

```typescript
console.log('held →', { phys: Input.heldPhysicalKeys(), virt: Input.heldVirtualKeys() });
```

## Focus Loss & Stuck Keys

When the window loses focus — alt-tab, clicking another app/window, opening devtools, or the tab being backgrounded — the OS stops delivering `keyup`, so any key held at that moment would otherwise stay wedged in `keysHeld` forever (and edge-triggered toggles that read the held state would never re-arm). Input listens for `blur` and `visibilitychange` (→ hidden) and flushes held keyboard + mouse state automatically; you don't need to wire anything.

Physical keys are dropped only when no virtual key is also holding the same code, and pending per-frame edges (`getKeyDown`/`getKeyUp`) are cleared so a phantom press/release can't survive the focus gap (`update()` may not run while the tab is hidden). Virtual keys injected by `GamepadControls`/touch are owned by their source and released there on the same blur.

You can also flush manually (e.g. on a custom pause that should drop all held input):

```typescript
Input.clearHeldInput();   // release all held keyboard + mouse, respecting virtual keys
```

## Using Input in Game Code

All input methods are static on the `Input` class. Your game uses them however it wants — bonkjs doesn't impose any entity or component system:

```typescript
import { Input, Keys } from 'bonkjs';

// Simple approach: read input directly where you need it
function updatePlayer(player: Player, dt: number) {
  const dx = Input.getAxisRaw('horizontal') * player.speed * dt;
  player.x += dx;

  if (Input.getButtonDown('jump') && player.grounded) {
    player.vy = -player.jumpForce;
  }
}

// Class approach: same idea, different structure
class PlayerController {
  speed = 200;
  jumpForce = 400;

  update(player: Player, dt: number): void {
    player.x += Input.getAxisRaw('horizontal') * this.speed * dt;

    if (Input.getButtonDown('jump')) {
      player.vy = -this.jumpForce;
    }
  }
}
```

## Replacing the Entire Config

```typescript
Input.setConfig({
  axes: {
    horizontal: { positive: ['KeyD', 'ArrowRight'], negative: ['KeyA', 'ArrowLeft'], smoothing: 10 },
    vertical: { positive: ['KeyS', 'ArrowDown'], negative: ['KeyW', 'ArrowUp'], smoothing: 10 },
  },
  buttons: {
    jump: { keys: ['Space'] },
    fire: { keys: ['KeyX'] },
    interact: { keys: ['KeyE'] },
  },
});
```

## Frame Timing

`Input.update()` is called at the end of each frame by the game loop. This means:
- `getButtonDown()` returns true for exactly one frame
- `getAxisRaw()` reflects the current key state
- `getAxis()` smoothly interpolates toward the target value

The game loop handles this automatically — you don't need to call `Input.update()` yourself.
