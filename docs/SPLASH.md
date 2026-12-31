# The splash

![The bonkjs logo: "js" falls on the o's head, and the game opens](img/splash.gif)

```ts
import { splash } from 'bonkjs';   // or 'bonkjs/three'

await splash();                    // the logo. Delete the line and it is gone
game.start();
```

You don't have to show it. It's there because it is fun, and because it covers the moment your game needs to get ready.

- **The same in 2D and 3D.** It draws on a canvas of its own over the page. There is no font to load, no file, and nothing to update or clean up.
- **It never stands in the way.** It goes on after 1.8 seconds, any key, click or finger skips it, and the press that skips it isn't also a move in the game. It never fails: where it can't be drawn, the game just starts.
- **Once a visit.** A reload while you work doesn't play it again.
- **Calm when asked.** For whoever has asked their system for less motion, the logo stands still and fades.

Do the slow things before it: in 3D, `await game.warm()` first and `await splash()` after.

| Option | |
|---|---|
| `background` | What is behind the logo. Default `#1b1230` |
| `sound` | Your game's `Sound`: then the bonk is heard, where the browser allows sound already |
| `always` | Play it on every load |

For tests and pictures, set `window.__nosplash = true` before the page's own code runs. The canvas carries `data-splash`, for whoever takes pictures of the page.

## `BonkSplash`, the older one

A 2D logo you wire in by hand: a PixiJS `Container` that needs the Black Ops One font. It still works as it did, for games that use it. New games take `splash()`.

```ts
const splash = new BonkSplash(ui, { width: 1920, height: 1080, bgColor: 0x07070d });   // last, so it is on top
game.onUpdate(() => { if (splash.isActive()) splash.update(Time.unscaledDeltaTime); });
game.start();                                                                          // never wait for the font before this
await Promise.race([document.fonts.load("140px 'Black Ops One'"), new Promise((r) => setTimeout(r, 1500))]).catch(() => {});
splash.buildLetters();
splash.start(() => splash.destroy());
```

It doesn't take the input. While it plays, keep running your own input code every frame and hold back only what it does. If you stop reading input instead, a button that is still down when the splash ends counts as a new press.
