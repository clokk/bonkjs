/**
 * The shell's SAVE FILE for bonkjs/desktop (`createGameShell({ store })`).
 *
 * A web game keeps its saves in localStorage. In the shell that works too
 * (the `app://` scheme is a real origin), but it lands inside Chromium's
 * LevelDB under userData: nothing a player can back up, and nothing Steam
 * Auto-Cloud can sync. This module gives the game one plain JSON file instead:
 *
 *   <userData>/save.json   { "v": 1, "keys": { "<key>": "<string value>", ... } }
 *
 * The MAIN process owns it. The page gets the keys synchronously at load
 * (`window.__bonkShell.store`, injected into index.html, so a game's storage
 * reads stay synchronous) and sends each write as it happens
 * (`PUT|DELETE /__shell/store/<key>`). Durability is here, not in the page:
 * writes are debounced, written to a temp file and renamed over the save
 * (never a half-written file), and flushed synchronously when the app quits.
 *
 * A save that will not parse is NEVER overwritten: it is moved aside
 * (`save.json.bad-<time>`) and the game starts empty.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

export interface SaveStore {
  /** Absolute path of the save file. */
  readonly file: string;
  /** Every key (a live view: do not mutate). */
  all(): Readonly<Record<string, string>>;
  set(key: string, value: string): void;
  del(key: string): void;
  /** Write now if anything changed. Safe to call any time; called on quit. */
  flush(): void;
}

export function openSaveStore(file: string, log: (msg: string) => void = () => {}, delayMs = 200): SaveStore {
  let keys: Record<string, string> = {};
  let dirty = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  let raw: string | null = null;
  try { raw = fs.readFileSync(file, 'utf8'); } catch { /* no save yet */ }
  if (raw !== null) {
    try {
      const parsed = JSON.parse(raw) as { v?: unknown; keys?: unknown };
      if (!parsed || typeof parsed.keys !== 'object' || parsed.keys === null) throw new Error('no keys');
      for (const [k, v] of Object.entries(parsed.keys as Record<string, unknown>)) if (typeof v === 'string') keys[k] = v;
    } catch (err) {
      const aside = `${file}.bad-${Date.now()}`;
      try { fs.renameSync(file, aside); } catch { /* leave it: flush() will fail loudly rather than lose it silently */ }
      log(`save file unreadable (${String(err)}), moved to ${path.basename(aside)}; starting empty`);
      keys = {};
    }
  }

  const flush = (): void => {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!dirty) return;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ v: 1, keys }));
      fs.renameSync(tmp, file);
      dirty = false;
    } catch (err) {
      log(`save file NOT written: ${String(err)}`);
    }
  };
  const touch = (): void => {
    dirty = true;
    timer ??= setTimeout(() => { timer = null; flush(); }, delayMs);
  };

  return {
    file,
    all: () => keys,
    set(key, value) { if (keys[key] !== value) { keys[key] = value; touch(); } },
    del(key) { if (Object.prototype.hasOwnProperty.call(keys, key)) { delete keys[key]; touch(); } },
    flush,
  };
}

/**
 * Put `window.__bonkShell = <payload>` on the page before any of its scripts
 * run: an inline classic script right after `<head>` (or at the very top of a
 * page with no head). `<`, U+2028 and U+2029 are escaped so no save value can
 * close the script tag or break the literal.
 */
export function injectShell(html: string, payload: unknown): string {
  const json = JSON.stringify(payload)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  const tag = `<script>window.__bonkShell=${json};</script>`;
  const head = /<head[^>]*>/i.exec(html);
  return head ? html.slice(0, head.index + head[0].length) + tag + html.slice(head.index + head[0].length) : tag + html;
}
