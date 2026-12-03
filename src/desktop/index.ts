/**
 * bonkjs/desktop — the Electron main-process shell for bonk games.
 *
 * Every bonk game is a pixi 2D vite bundle, so the desktop shell is identical
 * across games; only identity (appId/icon/electron-builder config) is per-game.
 * This module owns the shared logic and its hard-won gotchas so they never
 * drift per-game (rationale + research record: docs/DESKTOP.md):
 *
 *  - serves the bundle over a privileged `app://` scheme — vite emits
 *    `<script type="module" crossorigin>` and module scripts are CORS-blocked
 *    on file:// (silent white screen); a standard scheme also gives a real
 *    origin (localStorage, future COOP/COEP headers for SharedArrayBuffer)
 *  - opaque window (transparency/vibrancy kills Chromium's fast composite path)
 *  - backgroundThrottling OFF — the fixed-step sim + websockets survive alt-tab
 *  - gestureless audio (autoplay-policy switch; webPreferences alone is unreliable)
 *  - a smoke mode (BONK_SMOKE=1): boots the game, waits, reports a JSON probe +
 *    collected renderer console errors to stdout, exits — CI/agent verification
 *    without a human at the window
 *  - opt-in (0.6.16): a SAVE FILE the shell owns (`store`), STEAM (`steam`,
 *    through the game's own steamworks.js) and an API PROXY (`proxy`) — all
 *    reached by the page as `window.__bonkShell` + `/__shell/*`, no preload
 *
 * Usage (the game's whole main.mjs — Electron ≥28 runs ESM mains):
 *
 *   import { createGameShell } from 'bonkjs/desktop';
 *   createGameShell({ width: 1600, height: 900 });
 *
 * `electron` is NOT a bonkjs dependency — this entry is only ever imported
 * inside an Electron main process (the game's devDependency provides it), so
 * it's externalized from the build and imported dynamically at runtime.
 */

import { resolveServedBundle, checkForBundleUpdate, type RemoteBundleOptions } from './remote-bundle';
import { openSaveStore, injectShell, type SaveStore } from './save-store';

export type { RemoteBundleOptions, BundleManifest } from './remote-bundle';
export type { SaveStore } from './save-store';

/** What `steam` reports to the page (`window.__bonkShell.steam`, `GET /__shell/steam`). */
export interface ShellSteam {
  /** Steam is up and the API initialised. When false, `error` says why. */
  on: boolean;
  appId: number;
  /** The signed-in user's 64-bit SteamID, as a decimal string. A CLAIM, not proof: verify a ticket server-side. */
  id?: string;
  /** Their persona name. */
  name?: string;
  error?: string;
}

/** What the shell puts on the page before its scripts run, when `store` or `steam` is set. */
export interface ShellPage {
  desktop: true;
  platform: string;
  /** The save file's keys (null without `store`). Write through `PUT|DELETE /__shell/store/<key>`. */
  store: Record<string, string> | null;
  steam: ShellSteam | null;
}

export interface GameShellOptions {
  /**
   * Hot content updates for DIRECT-DOWNLOAD builds (dmg/zip from your site or
   * itch): serve the newest local bundle instantly, background-fetch the
   * deploy's manifest.json, download only changed files (hash-verified),
   * serve on next launch. The ~100MB shell itself never re-downloads.
   *
   * STEAM BUILDS MUST OMIT THIS — Steam delta-patches through its own depot
   * system and players expect patches to arrive through Steam; self-updating
   * content outside Steam's pipeline is policy-gray. Package per channel:
   * the Steam electron-builder config leaves `remoteBundle` out.
   */
  remoteBundle?: RemoteBundleOptions;
  /** Absolute path to the built web bundle. Default: `<appPath>/dist-web`. */
  webDir?: string;
  /**
   * Initial window size. Default 1600×900. This sizes the WEB CONTENT area
   * (useContentSize), not the outer frame — so a 16:9 default is a true 16:9
   * render surface with no letterbox gutters (the title bar would otherwise
   * make the frame's content area wider than the size implies).
   */
  width?: number;
  height?: number;
  /**
   * Lock the window to this width/height aspect ratio while the user resizes,
   * so a fit-scaled game never shows letterbox gutters at any window size.
   * Default: derived from width/height (16:9 at the defaults). Pass `0` to
   * allow free-aspect resizing (gutters will appear off-ratio, by design).
   */
  aspectRatio?: number;
  /** Window background. Keep it OPAQUE. Default '#000000'. */
  backgroundColor?: string;
  /** Absolute path to a preload script (contextIsolation stays on). */
  preload?: string;
  /** Privileged scheme name. Default 'app'. */
  scheme?: string;
  /**
   * Windows only: the App User Model ID — set it to your electron-builder
   * `appId` so the running window groups/pins with the installer's Start-menu
   * shortcut (electron-builder's NSIS installer stamps shortcuts with appId)
   * and toast notifications attribute correctly. Ignored on other platforms.
   */
  appUserModelId?: string;
  /**
   * A SAVE FILE the shell owns: `<userData>/save.json` (or `{ file }`), plain
   * JSON a player can back up and Steam Auto-Cloud can sync. The page reads it
   * synchronously as `window.__bonkShell.store` (injected into index.html
   * before any script) and writes with `PUT|DELETE /__shell/store/<key>`
   * (body = the string value); `GET /__shell/store` returns it whole. The main
   * process debounces, writes atomically, and flushes on quit. See save-store.ts.
   */
  store?: boolean | { file?: string };
  /**
   * STEAM, through the game's own `steamworks.js` dependency (the shell
   * requires it from the app's root; it is not a bonkjs dependency). On launch
   * the shell initialises the API for `appId` and reports who is signed in as
   * `window.__bonkShell.steam`; `POST /__shell/steam/ticket?identity=<name>`
   * returns `{ ticket }` (hex, from GetAuthTicketForWebApi) for a server to
   * verify. Steam not running, or the module missing, is NOT an error: the
   * game runs with `steam.on === false`.
   *
   *  - `appId: 480` (Spacewar) works for development before you have your own.
   *    NEVER ship it.
   *  - `overlay` (default true): enable the Steam overlay where it works in
   *    Electron: Windows only (which is also what Steam Deck runs, via Proton).
   *  - `enforce` (default false): relaunch through Steam when started outside
   *    it (SteamAPI_RestartAppIfNecessary). For the shipped Steam build only.
   */
  steam?: { appId: number; overlay?: boolean; enforce?: boolean };
  /**
   * Forward paths on the app scheme to a real server from the MAIN process (no
   * CORS, no absolute URLs in the game): `{ '/api': 'https://example.com/api' }`
   * sends `app://bundle/api/e?x=1` to `https://example.com/api/e?x=1` with the
   * request's method, content-type and body. The same job a vite dev proxy or
   * a host rewrite does for the web build, so the game fetches `/api/...`
   * everywhere. Longest prefix wins.
   */
  proxy?: Record<string, string>;
  /**
   * Smoke-mode probe: a JS expression evaluated in the page after `delayMs`
   * (default 8000). Its JSON result + collected renderer console errors print
   * to stdout as `[smoke] {...}`, then the app quits. Smoke mode runs when
   * BONK_SMOKE=1 is set in the environment.
   * Default probe: `({ canvas: !!document.querySelector('canvas'), title: document.title })`.
   */
  smokeProbe?: string;
  smokeDelayMs?: number;
}

/** Create the game window + serving. Call at the top of the Electron main module. */
export async function createGameShell(opts: GameShellOptions = {}): Promise<void> {
  // Runtime-only import — see module docs. Non-literal specifier: electron is
  // resolved by the game's Electron install at runtime; typecheck/bundle must
  // not try (and no ambient `declare module 'electron'` may ship in our types —
  // it would clash with the game's real electron types).
  const electronSpecifier = 'electron';
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const electron: any = await import(/* @vite-ignore */ electronSpecifier);
  const { app, BrowserWindow, protocol, net, screen } = electron;
  const path = await import('node:path');
  const fsp = (await import('node:fs')).promises;
  const { pathToFileURL } = await import('node:url');
  const log = (msg: string): void => console.log('[shell]', msg);

  const scheme = opts.scheme ?? 'app';
  const smoke = !!process.env.BONK_SMOKE;
  const rendererErrors: string[] = [];

  app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

  if (process.platform === 'win32' && opts.appUserModelId) {
    app.setAppUserModelId(opts.appUserModelId);
  }

  // Must run before app 'ready' — Electron delays 'ready' until the ESM main
  // module (including this await chain) finishes evaluating, so top-of-main is safe.
  protocol.registerSchemesAsPrivileged([
    { scheme, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  ]);

  // STEAM: before 'ready', because the overlay works by command-line switches.
  // The binding is the GAME's dependency: required from the app's root, so it is
  // found wherever bonkjs itself is installed from (a symlinked `file:` install
  // would otherwise look beside bonkjs). Any failure leaves the game running
  // without Steam.
  let steam: ShellSteam | null = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let steamClient: any = null;
  if (opts.steam) {
    const { appId } = opts.steam;
    steam = { on: false, appId };
    try {
      const { createRequire } = await import('node:module');
      const sw = createRequire(path.join(app.getAppPath(), 'package.json'))('steamworks.js');
      if (opts.steam.enforce && sw.restartAppIfNecessary(appId)) {
        log('not started by Steam: relaunching through it');
        app.exit(0);
        return;
      }
      steamClient = sw.init(appId);
      steam = {
        on: true,
        appId,
        id: String(steamClient.localplayer.getSteamId().steamId64),
        name: String(steamClient.localplayer.getName()),
      };
      if (opts.steam.overlay !== false && process.platform === 'win32') sw.electronEnableSteamOverlay();
      log(`steam on: app ${appId}, ${steam.name} (${steam.id})`);
    } catch (err) {
      steamClient = null;
      steam.error = String((err as Error)?.message ?? err).slice(0, 300);
      log(`steam off: ${steam.error}`);
    }
  }

  await app.whenReady();

  const webDir = opts.webDir ?? path.join(app.getAppPath(), 'dist-web');

  // THE SAVE FILE (see save-store.ts): read once here, owned here.
  let saves: SaveStore | null = null;
  if (opts.store) {
    const file = (typeof opts.store === 'object' && opts.store.file) || path.join(app.getPath('userData'), 'save.json');
    saves = openSaveStore(file, log);
    log(`save file ${file} (${Object.keys(saves.all()).length} keys)`);
    const s = saves;
    app.on('before-quit', () => s.flush());
  }
  const pageInfo = (): ShellPage => ({ desktop: true, platform: process.platform, store: saves ? { ...saves.all() } : null, steam });
  const json = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const proxies = Object.entries(opts.proxy ?? {}).sort((a, b) => b[0].length - a[0].length);

  // remoteBundle: pick the newest LOCAL bundle for this launch (never blocks
  // on the network); the update check runs in the background after the window
  // is up and stages new versions for the NEXT launch.
  let servedDir = webDir;
  let servedManifest = null as import('./remote-bundle').BundleManifest | null;
  let cacheDir = '';
  if (opts.remoteBundle) {
    cacheDir = opts.remoteBundle.cacheDir ?? path.join(app.getPath('userData'), 'bundle-cache');
    const served = await resolveServedBundle(webDir, cacheDir);
    servedDir = served.dir;
    servedManifest = served.manifest;
    console.log(`[shell] serving ${served.source} bundle${served.manifest ? ` ${served.manifest.version.slice(0, 8)}` : ''}`);
  }

  // Update state the /__shell/* endpoints report. `staged` is set when a
  // background check lands a new version (serves NEXT launch) — the game reads
  // it and offers the player a restart; the shell never forces one.
  const servedVersion = servedManifest?.version ?? null;
  let stagedVersion: string | null = null;
  // Assigned below once the update-check closure exists (remoteBundle only).
  let triggerUpdateCheck: (() => Promise<void>) | null = null;
  const statusResponse = () => new Response(
    JSON.stringify({
      desktop: true,
      served: servedVersion,
      staged: stagedVersion,
      updateReady: !!stagedVersion && stagedVersion !== servedVersion,
      platform: process.platform,
    }),
    { headers: { 'content-type': 'application/json' } },
  );

  protocol.handle(scheme, (req: Request) => {
    const url = new URL(req.url);
    let p = decodeURIComponent(url.pathname);

    // Virtual shell endpoints — the renderer↔shell bridge over the scheme the
    // shell already owns (no preload/IPC; contextIsolation stays untouched).
    //   GET  /__shell/status   → { desktop, served, staged, updateReady, platform }
    //   POST /__shell/check    → run a manifest check NOW, respond with status after
    //   POST /__shell/relaunch → relaunch the app (picks up a staged update)
    if (p === '/__shell/status') return statusResponse();
    if (p === '/__shell/check' && req.method === 'POST') {
      const run = triggerUpdateCheck;
      return (async () => { if (run) await run(); return statusResponse(); })();
    }
    if (p === '/__shell/relaunch' && req.method === 'POST') {
      console.log('[shell] relaunch requested by the game');
      setTimeout(() => { app.relaunch(); app.exit(0); }, 50);
      return new Response('ok');
    }

    // The save file: GET it whole, PUT / DELETE one key (the raw path segment,
    // decoded once, is the key; the body is the value).
    if (saves && p === '/__shell/store' && req.method === 'GET') return json({ v: 1, keys: saves.all() });
    if (saves && url.pathname.startsWith('/__shell/store/')) {
      const key = decodeURIComponent(url.pathname.slice('/__shell/store/'.length));
      const s = saves;
      if (!key) return json({ error: 'no key' }, 400);
      if (req.method === 'PUT') return (async () => { s.set(key, await req.text()); return json({ ok: true }); })();
      if (req.method === 'DELETE') { s.del(key); return json({ ok: true }); }
      return json({ error: 'PUT or DELETE' }, 405);
    }

    // Steam: who is signed in, and a ticket a server can verify.
    if (p === '/__shell/steam') return json(steam ?? { on: false });
    if (p === '/__shell/steam/ticket' && req.method === 'POST') {
      if (!steamClient) return json({ error: steam?.error ?? 'steam is off' }, 503);
      const identity = url.searchParams.get('identity') ?? '';
      if (!identity) return json({ error: 'identity is required: the name of the service that will verify the ticket' }, 400);
      return (async () => {
        try {
          const ticket = await steamClient.auth.getAuthTicketForWebApi(identity);
          return json({ ticket: Buffer.from(ticket.getBytes()).toString('hex'), appId: steam?.appId, identity });
        } catch (err) {
          return json({ error: String((err as Error)?.message ?? err).slice(0, 300) }, 502);
        }
      })();
    }

    // The API proxy: the main process makes the request, so there is no CORS
    // and the game keeps its relative `/api/...` URLs.
    for (const [prefix, target] of proxies) {
      if (p !== prefix && !p.startsWith(prefix.endsWith('/') ? prefix : `${prefix}/`)) continue;
      const method = req.method ?? 'GET';
      const type = req.headers.get('content-type');
      return (async () => {
        try {
          return await net.fetch(target + url.pathname.slice(prefix.length) + url.search, {
            method,
            headers: type ? { 'content-type': type } : {},
            body: method === 'GET' || method === 'HEAD' ? undefined : await req.arrayBuffer(),
          });
        } catch (err) {
          return json({ error: `proxy: ${String((err as Error)?.message ?? err).slice(0, 200)}` }, 502);
        }
      })();
    }

    if (p === '/' || p === '') p = '/index.html';
    const abs = path.resolve(servedDir, `.${p}`);
    if (!abs.startsWith(path.resolve(servedDir) + path.sep)) {
      return new Response('forbidden', { status: 403 });
    }
    // With a save file or Steam, the page is told BEFORE its scripts run
    // (window.__bonkShell): storage reads stay synchronous, no preload needed.
    if ((saves || steam) && p === '/index.html') {
      return (async () => {
        try {
          return new Response(injectShell(await fsp.readFile(abs, 'utf8'), pageInfo()), {
            headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
          });
        } catch {
          return new Response('not found', { status: 404 });
        }
      })();
    }
    return net.fetch(pathToFileURL(abs).toString());
  });

  const winW = opts.width ?? 1600;
  const winH = opts.height ?? 900;
  const ratio = opts.aspectRatio ?? winW / winH;
  const win = new BrowserWindow({
    width: winW,
    height: winH,
    // Size the WEB CONTENT, not the frame — otherwise the title bar shrinks the
    // content area's height and a fit-scaled game pillarboxes at launch.
    useContentSize: true,
    backgroundColor: opts.backgroundColor ?? '#000000',
    show: false, // shown below, after the work-area fit — avoids a visible resize hop
    webPreferences: {
      ...(opts.preload ? { preload: opts.preload } : {}),
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Fit the requested CONTENT size into the display's WORK AREA, preserving ratio.
  // Windows display scaling (125–150% is the OS default on most modern PCs) shrinks
  // the logical work area — e.g. 1080p at 125% leaves ~864 logical px of height, so
  // a 1600×900 request doesn't fit; the OS clamps the frame's height off-ratio and
  // the fit-scaled game gutters at first launch. Measure this window's real frame
  // overhead (title bar + borders vary per platform/theme), scale the content down
  // on-ratio, re-center. Full screen / maximize behave as before.
  if (ratio > 0) {
    const wa = screen.getPrimaryDisplay().workAreaSize;
    const [outerW, outerH] = win.getSize();
    const [cw, ch] = win.getContentSize();
    const fit = Math.min(1, (wa.width - (outerW - cw)) / winW, (wa.height - (outerH - ch)) / winH);
    if (fit < 1) {
      const h = Math.floor(winH * fit);
      win.setContentSize(Math.round(h * ratio), h);
      win.center();
    }
  }
  win.show();

  // Keep the CONTENT area on-ratio during manual resize (no gutters at any size).
  if (ratio > 0) win.setAspectRatio(ratio, { width: 0, height: 0 });

  // External links (window.open / target=_blank — e.g. a game's Discord invite) go to the
  // SYSTEM browser; the shell never spawns a second Electron window. Non-http(s) schemes
  // are dropped outright. In-app navigation stays on the app scheme untouched.
  win.webContents.setWindowOpenHandler(({ url }: { url: string }) => {
    if (/^https?:\/\//i.test(url)) void electron.shell.openExternal(url);
    return { action: 'deny' };
  });

  win.webContents.on('console-message', (_e: unknown, level: number, message: string) => {
    if (level >= 3) rendererErrors.push(String(message).slice(0, 200));
    if (smoke) console.log('[renderer]', message);
  });

  void win.loadURL(`${scheme}://bundle/`);

  const display = screen.getPrimaryDisplay();
  console.log('[shell] display', display.size, `${display.displayFrequency}Hz`, `scale ${display.scaleFactor}`);

  app.on('window-all-closed', () => app.quit());

  if (opts.remoteBundle) {
    const rb = opts.remoteBundle;
    const runUpdateCheck = () => checkForBundleUpdate({
      // Compose onUpdateReady so /__shell/status sees the staged version too.
      opts: { ...rb, onUpdateReady: (v: string) => { stagedVersion = v; rb.onUpdateReady?.(v); } },
      packagedDir: webDir,
      cacheDir,
      served: servedManifest,
      servedDir,
      fetch: (url: string) => net.fetch(url),
      log,
    });
    triggerUpdateCheck = runUpdateCheck;
    void runUpdateCheck();
    // Desktop sessions are long-lived (backgroundThrottling off — people leave the
    // app open); re-check so a mid-session deploy still gets noticed and offered.
    // (/__shell/check also triggers one on demand — the game checks at its menu.)
    setInterval(() => void runUpdateCheck(), 15 * 60_000);
  }

  if (smoke) {
    const probe = opts.smokeProbe
      ?? `({ canvas: !!document.querySelector('canvas'), title: document.title })`;
    setTimeout(async () => {
      try {
        const info = await win.webContents.executeJavaScript(probe);
        console.log('[smoke]', JSON.stringify({ ...info, rendererErrors }));
      } catch (err) {
        console.log('[smoke] FAILED', String(err));
        process.exitCode = 1;
      }
      app.quit();
    }, opts.smokeDelayMs ?? 8000);
  }
}
