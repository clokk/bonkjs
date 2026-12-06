/**
 * Gamepad/controller support for bonkjs.
 * Polls the browser Gamepad API and injects virtual keys via Input.setVirtualKey().
 * All game logic, multiplayer networking, and input systems work with zero changes.
 */

import { Input } from './Input';

// ==================== Standard Button Constants ====================

export const GamepadButtons = {
  A: 0, B: 1, X: 2, Y: 3,
  LB: 4, RB: 5, LT: 6, RT: 7,
  Back: 8, Start: 9, LS: 10, RS: 11,
  DpadUp: 12, DpadDown: 13, DpadLeft: 14, DpadRight: 15,
  Home: 16,
} as const;

// ==================== Config Types ====================

export interface GamepadStickConfig {
  /** Key codes for each direction. Default: arrow keys */
  keys?: { up?: string; down?: string; left?: string; right?: string };
  /** Scaled radial deadzone (0–1). Default: 0.25 */
  deadzone?: number;
  /** Enable 8-way input (diagonals). Default: true */
  eightWay?: boolean;
}

export interface GamepadButtonMapping {
  /** Standard gamepad button index (use GamepadButtons constants). */
  button: number;
  /** Key code to inject (e.g. 'Space'). */
  key: string;
}

export interface GamepadControlsConfig {
  /** Left stick config, or false to disable. Default: arrow keys */
  leftStick?: GamepadStickConfig | false;
  /** Right stick config, or false to disable. Default: disabled */
  rightStick?: GamepadStickConfig | false;
  /** Button mappings. Default: none */
  buttons?: GamepadButtonMapping[];
  /** D-pad key mappings, or false to disable. Default: same keys as left stick */
  dpad?: { up?: string; down?: string; left?: string; right?: string } | false;
  /**
   * Preferred gamepad slot. Default: 0.
   *
   * Acts as a preference, not a hard requirement: when a gamepad arrives at
   * this slot it takes priority, but if no controller is currently latched
   * the first connected standard-mapped gamepad at any slot is adopted. This
   * handles browser quirks where bluetooth controllers can land at non-zero
   * slots (e.g., when a previous wired session left slot 0 in a stale state).
   */
  gamepadIndex?: number;
  /** Auto-switch input mode when gamepad input detected. Default: true */
  autoSwitchMode?: boolean;
  /**
   * Adopt gamepads the browser reports with a NON-'standard' mapping, provided
   * they have the standard button/axis SHAPE (≥16 buttons, ≥4 axes). Default: true.
   *
   * Chromium only tags a pad `mapping === 'standard'` when it recognizes the device;
   * unrecognized pads — built-in controllers on Android handhelds (AYN Thor / Odin,
   * Retroid), some Bluetooth pads — fall back to the generic mapping and report
   * `mapping: ''` even though Chromium already lays their buttons/axes out in standard
   * order. Refusing them leaves the game keyboard-only on exactly the devices most
   * likely to run it from a browser. Set `false` to restore strict standard-only
   * adoption (e.g. when flight sticks / wheels with many buttons share the machine).
   */
  acceptNonStandardMapping?: boolean;
}

// ==================== Defaults ====================

const DEFAULT_STICK_KEYS = {
  up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight',
};

const DEFAULT_DEADZONE = 0.25;
const STICK_DIGITAL_THRESHOLD = 0.4;
/** The standard-mapping shape: buttons 0..15 + two stick axis pairs. */
const STANDARD_MIN_BUTTONS = 16;
const STANDARD_MIN_AXES = 4;

/**
 * Whether a gamepad slot holds a pad GamepadControls can drive. `'standard'` pads
 * always qualify. With `acceptNonStandard`, a pad reporting any other mapping
 * qualifies too when it has the standard button/axis shape — Chromium's generic
 * fallback mapping already orders buttons/axes in standard positions, so reading
 * it as standard is correct for every controller-shaped device. One known shape
 * that is NOT in standard order also qualifies: an unmapped Xbox Bluetooth report
 * (15 buttons, 10 axes), which `readStandardGamepad` re-orders. Pure: safe to
 * unit-test without a DOM.
 */
export function isAdoptableGamepad(
  gp: Gamepad | null | undefined,
  acceptNonStandard: boolean,
): gp is Gamepad {
  if (!gp || !gp.connected) return false;
  if (gp.mapping === 'standard') return true;
  if (!acceptNonStandard) return false;
  if (isXboxHidShape(gp)) return true;
  return gp.buttons.length >= STANDARD_MIN_BUTTONS && gp.axes.length >= STANDARD_MIN_AXES;
}

// ==================== Reading a pad in standard order ====================

/** How a pad's raw buttons/axes were turned into standard order. */
export type GamepadLayout = 'standard' | 'xbox-hid';

/** A pad's state in standard-mapping order (`GamepadButtons` indices; axes = LX, LY, RX, RY). */
export interface StandardGamepadState {
  layout: GamepadLayout;
  buttons: { pressed: boolean; value: number }[];
  axes: [number, number, number, number];
}

/**
 * Where the standard places are in an Xbox pad's raw Bluetooth HID report — what a
 * browser hands over (`mapping: ''`, 15 buttons, 10 axes) for an Xbox controller newer
 * than its device list, e.g. the 045e:0b4e pad that shipped after Chromium's table was
 * written. Same indices Chromium's own Xbox-Bluetooth mapper uses for the pads it knows:
 * face buttons with gaps, the right stick on axes 2/5, triggers as axes 3/4 resting at
 * -1, and the d-pad as a hat switch on axis 9.
 */
const XBOX_HID = {
  A: 0, B: 1, X: 3, Y: 4, LB: 6, RB: 7, Back: 10, Start: 11, Home: 12, LS: 13, RS: 14,
  LX: 0, LY: 1, RX: 2, RY: 5, LT: 3, RT: 4, Hat: 9,
} as const;
const XBOX_HID_BUTTONS = 15;
const XBOX_HID_MIN_AXES = 10;
/** Chromium reports an analog button `pressed` past roughly this much travel. */
const TRIGGER_PRESSED = 0.12;

function isXboxHidShape(gp: Gamepad): boolean {
  return gp.mapping !== 'standard'
    && gp.buttons.length === XBOX_HID_BUTTONS
    && gp.axes.length >= XBOX_HID_MIN_AXES
    && /045e|xbox/i.test(gp.id);
}

/**
 * Decode a hat-switch axis into [up, right, down, left]. A hat is one axis: eight
 * positions clockwise from up at -1 in steps of 2/7. Anything outside [-1, 1] is the
 * neutral position (9/7 by convention; some pads report garbage like 1227133568).
 */
export function hatToDpad(value: number): [boolean, boolean, boolean, boolean] {
  if (!(value >= -1.01 && value <= 1.01)) return [false, false, false, false];
  const n = Math.round((value + 1) * 3.5) % 8;
  return [n === 7 || n === 0 || n === 1, n >= 1 && n <= 3, n >= 3 && n <= 5, n >= 5 && n <= 7];
}

/**
 * Read a pad into standard order, whatever the browser called its mapping. Returns
 * null for a pad `isAdoptableGamepad` would refuse. Standard pads (and standard-SHAPED
 * unmapped ones) pass through as they are; an unmapped Xbox Bluetooth report is
 * re-ordered via `XBOX_HID`. Pure: safe to unit-test without a DOM, and usable by games
 * that poll the Gamepad API themselves instead of going through GamepadControls.
 */
export function readStandardGamepad(
  gp: Gamepad | null | undefined,
  acceptNonStandard = true,
): StandardGamepadState | null {
  if (!isAdoptableGamepad(gp, acceptNonStandard)) return null;
  if (!isXboxHidShape(gp)) {
    return {
      layout: 'standard',
      buttons: gp.buttons.map((b) => ({ pressed: b.pressed, value: b.value })),
      axes: [gp.axes[0] ?? 0, gp.axes[1] ?? 0, gp.axes[2] ?? 0, gp.axes[3] ?? 0],
    };
  }
  const H = XBOX_HID;
  const raw = (i: number) => ({ pressed: gp.buttons[i].pressed, value: gp.buttons[i].value });
  const digital = (on: boolean) => ({ pressed: on, value: on ? 1 : 0 });
  const trigger = (axis: number) => {
    const value = Math.min(1, Math.max(0, (axis + 1) / 2));
    return { pressed: value > TRIGGER_PRESSED, value };
  };
  const [up, right, down, left] = hatToDpad(gp.axes[H.Hat]);
  const buttons: StandardGamepadState['buttons'] = [];
  buttons[GamepadButtons.A] = raw(H.A);
  buttons[GamepadButtons.B] = raw(H.B);
  buttons[GamepadButtons.X] = raw(H.X);
  buttons[GamepadButtons.Y] = raw(H.Y);
  buttons[GamepadButtons.LB] = raw(H.LB);
  buttons[GamepadButtons.RB] = raw(H.RB);
  buttons[GamepadButtons.LT] = trigger(gp.axes[H.LT]);
  buttons[GamepadButtons.RT] = trigger(gp.axes[H.RT]);
  buttons[GamepadButtons.Back] = raw(H.Back);
  buttons[GamepadButtons.Start] = raw(H.Start);
  buttons[GamepadButtons.LS] = raw(H.LS);
  buttons[GamepadButtons.RS] = raw(H.RS);
  buttons[GamepadButtons.DpadUp] = digital(up);
  buttons[GamepadButtons.DpadDown] = digital(down);
  buttons[GamepadButtons.DpadLeft] = digital(left);
  buttons[GamepadButtons.DpadRight] = digital(right);
  buttons[GamepadButtons.Home] = raw(H.Home);
  return { layout: 'xbox-hid', buttons, axes: [gp.axes[H.LX], gp.axes[H.LY], gp.axes[H.RX], gp.axes[H.RY]] };
}

// ==================== GamepadControls Class ====================

export class GamepadControls {
  private readonly config: Required<Pick<GamepadControlsConfig, 'gamepadIndex' | 'autoSwitchMode' | 'acceptNonStandardMapping'>>;
  private leftStickConfig: { keys: NonNullable<GamepadStickConfig['keys']>; deadzone: number; eightWay: boolean } | null;
  private readonly rightStickConfig: { keys: NonNullable<GamepadStickConfig['keys']>; deadzone: number; eightWay: boolean } | null;
  private buttonMappings: GamepadButtonMapping[];
  private readonly dpadKeys: { up?: string; down?: string; left?: string; right?: string } | null;

  // Active key tracking — separate sets per source to avoid conflicts
  private activeStickKeys = new Set<string>();
  private activeDpadKeys = new Set<string>();
  private activeRightStickKeys = new Set<string>();
  private activeButtonKeys = new Set<string>();

  // Previous button states for edge detection
  private prevButtonStates = new Map<number, boolean>();

  // Raw analog stick values (post-deadzone, cached during update)
  private _leftStickValue = { x: 0, y: 0 };
  private _rightStickValue = { x: 0, y: 0 };
  private _leftStickDeadzone: number;
  private _rightStickDeadzone: number;

  private _enabled = false;
  private _connected = false;
  // Slot we've actually latched onto — may differ from config.gamepadIndex when
  // the preferred slot is empty but another slot has an adoptable controller.
  private _currentIndex: number | null = null;
  private destroyed = false;

  // Event handler refs for cleanup
  private onGamepadConnected: ((e: GamepadEvent) => void) | null = null;
  private onGamepadDisconnected: ((e: GamepadEvent) => void) | null = null;
  private onWindowBlur: (() => void) | null = null;
  private onVisibilityChange: (() => void) | null = null;
  private unsubscribeInputMode: (() => void) | null = null;

  constructor(config?: GamepadControlsConfig) {
    this.config = {
      gamepadIndex: config?.gamepadIndex ?? 0,
      autoSwitchMode: config?.autoSwitchMode ?? true,
      acceptNonStandardMapping: config?.acceptNonStandardMapping ?? true,
    };

    // Left stick
    if (config?.leftStick === false) {
      this.leftStickConfig = null;
    } else {
      const stickCfg = config?.leftStick ?? {};
      this.leftStickConfig = {
        keys: stickCfg.keys ? { ...stickCfg.keys } : { ...DEFAULT_STICK_KEYS },
        deadzone: stickCfg.deadzone ?? DEFAULT_DEADZONE,
        eightWay: stickCfg.eightWay ?? true,
      };
    }

    // Right stick
    if (!config?.rightStick) {
      this.rightStickConfig = null;
    } else {
      const stickCfg = config.rightStick;
      this.rightStickConfig = {
        keys: stickCfg.keys ? { ...stickCfg.keys } : { ...DEFAULT_STICK_KEYS },
        deadzone: stickCfg.deadzone ?? DEFAULT_DEADZONE,
        eightWay: stickCfg.eightWay ?? true,
      };
    }

    // Buttons
    this.buttonMappings = config?.buttons ?? [];

    // D-pad — defaults to same keys as left stick
    if (config?.dpad === false) {
      this.dpadKeys = null;
    } else if (config?.dpad) {
      this.dpadKeys = config.dpad;
    } else if (this.leftStickConfig) {
      this.dpadKeys = { ...this.leftStickConfig.keys };
    } else {
      this.dpadKeys = null;
    }

    // Cache deadzones for raw value processing (used even if digital injection is disabled)
    this._leftStickDeadzone = this.leftStickConfig?.deadzone ?? DEFAULT_DEADZONE;
    this._rightStickDeadzone = this.rightStickConfig?.deadzone ?? DEFAULT_DEADZONE;

    // Connection detection — prefer config.gamepadIndex when it arrives, else
    // accept any adoptable gamepad if we don't already have one latched.
    this.onGamepadConnected = (e: GamepadEvent) => {
      if (!this.isAdoptable(e.gamepad)) return;
      if (e.gamepad.index === this.config.gamepadIndex || this._currentIndex === null) {
        this._currentIndex = e.gamepad.index;
        this._connected = true;
        console.log(`[GamepadControls] connected: ${this.describe(e.gamepad)}`);
      }
    };
    this.onGamepadDisconnected = (e: GamepadEvent) => {
      if (e.gamepad.index !== this._currentIndex) return;
      console.log(`[GamepadControls] disconnected: ${e.gamepad.id} (slot ${e.gamepad.index})`);
      this._currentIndex = null;
      this._connected = false;
      this.releaseAllKeys();
      // Another controller may still be present at a different slot — migrate.
      if (this.adoptAvailableGamepad()) {
        const gp = navigator.getGamepads()[this._currentIndex!];
        console.log(`[GamepadControls] adopted: ${gp ? this.describe(gp) : `slot ${this._currentIndex}`}`);
      }
    };
    window.addEventListener('gamepadconnected', this.onGamepadConnected);
    window.addEventListener('gamepaddisconnected', this.onGamepadDisconnected);

    // Focus loss — the Gamepad API stops updating while the window is unfocused
    // or the tab is hidden, so the last-injected virtual keys + edge-detection
    // state would freeze. Release everything so input can't "stick" (e.g. a held
    // sprint toggle wedging because no release edge ever lands) and re-syncs
    // cleanly from the live pad state once focus returns.
    this.onWindowBlur = () => this.releaseAllKeys();
    window.addEventListener('blur', this.onWindowBlur);
    this.onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        this.releaseAllKeys();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibilityChange);
    }

    // Check if already connected
    this.checkInitialConnection();

    // Subscribe to input mode changes — release keys when mode switches away from gamepad
    if (this.config.autoSwitchMode) {
      this.unsubscribeInputMode = Input.onInputModeChange((mode) => {
        if (mode !== 'gamepad') {
          this.releaseAllKeys();
        }
      });
    }
  }

  // ==================== Polling ====================

  /** Poll gamepad state and inject virtual keys. Call once per frame in onUpdate(). */
  update(): void {
    if (!this._enabled || this.destroyed) return;

    const gamepad = this.getGamepad();
    if (!gamepad) {
      this._leftStickValue.x = 0; this._leftStickValue.y = 0;
      this._rightStickValue.x = 0; this._rightStickValue.y = 0;
      return;
    }

    // Everything below reads the pad in standard order (an unmapped pad is re-ordered here).
    const state = readStandardGamepad(gamepad, this.config.acceptNonStandardMapping);
    if (!state) return;
    const [lx, ly, rx, ry] = state.axes;

    let hadInput = false;

    // Cache raw analog values (always, regardless of digital config).
    // Does NOT contribute to hadInput — prevents idle stick drift from triggering mode switch.
    this._leftStickValue = this.applyRadialDeadzone(lx, ly, this._leftStickDeadzone);
    this._rightStickValue = this.applyRadialDeadzone(rx, ry, this._rightStickDeadzone);

    // Left stick — digital key injection
    if (this.leftStickConfig) {
      const result = this.pollStick(lx, ly, this.leftStickConfig, this.activeStickKeys, 'stick');
      if (result) hadInput = true;
    }

    // Right stick — digital key injection
    if (this.rightStickConfig) {
      const result = this.pollStick(rx, ry, this.rightStickConfig, this.activeRightStickKeys, 'rightStick');
      if (result) hadInput = true;
    }

    // D-pad
    if (this.dpadKeys) {
      const result = this.pollDpad(state.buttons, this.dpadKeys);
      if (result) hadInput = true;
    }

    // Buttons
    const buttonResult = this.pollButtons(state.buttons);
    if (buttonResult) hadInput = true;

    // Switch input mode on any gamepad input
    if (hadInput && this.config.autoSwitchMode) {
      Input.setInputMode('gamepad');
    }
  }

  // ==================== Stick Polling ====================

  private pollStick(
    rawX: number, rawY: number,
    config: { keys: NonNullable<GamepadStickConfig['keys']>; deadzone: number; eightWay: boolean },
    activeKeys: Set<string>,
    source: 'stick' | 'rightStick',
  ): boolean {
    // Scaled radial deadzone
    const magnitude = Math.sqrt(rawX * rawX + rawY * rawY);
    let nx = 0, ny = 0;

    if (magnitude > config.deadzone) {
      // Rescale [deadzone..1] to [0..1]
      const rescaled = Math.min((magnitude - config.deadzone) / (1 - config.deadzone), 1);
      nx = (rawX / magnitude) * rescaled;
      ny = (rawY / magnitude) * rescaled;
    }

    // Convert to digital keys
    const newKeys = new Set<string>();
    if (magnitude > config.deadzone) {
      if (config.eightWay) {
        if (nx < -STICK_DIGITAL_THRESHOLD && config.keys.left) newKeys.add(config.keys.left);
        if (nx > STICK_DIGITAL_THRESHOLD && config.keys.right) newKeys.add(config.keys.right);
        if (ny < -STICK_DIGITAL_THRESHOLD && config.keys.up) newKeys.add(config.keys.up);
        if (ny > STICK_DIGITAL_THRESHOLD && config.keys.down) newKeys.add(config.keys.down);
      } else {
        // 4-way: strongest axis wins
        if (Math.abs(nx) > Math.abs(ny)) {
          if (nx < 0 && config.keys.left) newKeys.add(config.keys.left);
          if (nx > 0 && config.keys.right) newKeys.add(config.keys.right);
        } else {
          if (ny < 0 && config.keys.up) newKeys.add(config.keys.up);
          if (ny > 0 && config.keys.down) newKeys.add(config.keys.down);
        }
      }
    }

    // Diff: release old, press new
    for (const key of activeKeys) {
      if (!newKeys.has(key)) {
        activeKeys.delete(key);
        if (this.shouldReleaseKey(key, source)) {
          Input.setVirtualKey(key, false);
        }
      }
    }
    for (const key of newKeys) {
      if (!activeKeys.has(key)) {
        activeKeys.add(key);
        Input.setVirtualKey(key, true);
      }
    }

    // Only report input when digital keys are active (intentional deflection, not idle drift)
    return newKeys.size > 0;
  }

  // ==================== D-pad Polling ====================

  private pollDpad(
    buttons: readonly { pressed: boolean }[],
    dpadKeys: { up?: string; down?: string; left?: string; right?: string },
  ): boolean {
    const newKeys = new Set<string>();
    let hadInput = false;

    if (buttons[GamepadButtons.DpadUp]?.pressed && dpadKeys.up) { newKeys.add(dpadKeys.up); hadInput = true; }
    if (buttons[GamepadButtons.DpadDown]?.pressed && dpadKeys.down) { newKeys.add(dpadKeys.down); hadInput = true; }
    if (buttons[GamepadButtons.DpadLeft]?.pressed && dpadKeys.left) { newKeys.add(dpadKeys.left); hadInput = true; }
    if (buttons[GamepadButtons.DpadRight]?.pressed && dpadKeys.right) { newKeys.add(dpadKeys.right); hadInput = true; }

    // Diff: release old, press new
    for (const key of this.activeDpadKeys) {
      if (!newKeys.has(key)) {
        this.activeDpadKeys.delete(key);
        if (this.shouldReleaseKey(key, 'dpad')) {
          Input.setVirtualKey(key, false);
        }
      }
    }
    for (const key of newKeys) {
      if (!this.activeDpadKeys.has(key)) {
        this.activeDpadKeys.add(key);
        Input.setVirtualKey(key, true);
      }
    }

    return hadInput;
  }

  // ==================== Button Polling ====================

  private pollButtons(buttons: readonly { pressed: boolean }[]): boolean {
    let hadInput = false;

    // Edge state is per BUTTON, but one button may map to several keys. Snapshot
    // every button's previous state before any mapping updates it, so all of a
    // button's mappings see the same press/release edge this poll.
    const prevStates = new Map(this.prevButtonStates);
    // Keys some currently-pressed button maps to — a key held by two buttons
    // stays down until both are released.
    const heldKeys = new Set<string>();

    for (const mapping of this.buttonMappings) {
      const btn = buttons[mapping.button];
      if (!btn) continue;

      const wasPressed = prevStates.get(mapping.button) ?? false;
      const isPressed = btn.pressed;
      this.prevButtonStates.set(mapping.button, isPressed);

      if (isPressed) {
        heldKeys.add(mapping.key);
        if (!wasPressed) {
          // Button just pressed
          this.activeButtonKeys.add(mapping.key);
          Input.setVirtualKey(mapping.key, true);
        }
        hadInput = true;
      } else if (wasPressed) {
        // Button just released — key is released below once nothing holds it
        hadInput = true;
      }
    }

    // Release keys no pressed button holds any more
    for (const key of this.activeButtonKeys) {
      if (!heldKeys.has(key)) {
        this.activeButtonKeys.delete(key);
        if (this.shouldReleaseKey(key, 'button')) {
          Input.setVirtualKey(key, false);
        }
      }
    }

    return hadInput;
  }

  // ==================== Key Conflict Resolution ====================

  /** Check if a key can be released — only if no other source still holds it. */
  private shouldReleaseKey(key: string, excludeSource: 'stick' | 'dpad' | 'button' | 'rightStick'): boolean {
    if (excludeSource !== 'stick' && this.activeStickKeys.has(key)) return false;
    if (excludeSource !== 'dpad' && this.activeDpadKeys.has(key)) return false;
    if (excludeSource !== 'button' && this.activeButtonKeys.has(key)) return false;
    if (excludeSource !== 'rightStick' && this.activeRightStickKeys.has(key)) return false;
    return true;
  }

  /** Release all virtual keys held by gamepad. */
  private releaseAllKeys(): void {
    for (const key of this.activeStickKeys) Input.setVirtualKey(key, false);
    for (const key of this.activeDpadKeys) Input.setVirtualKey(key, false);
    for (const key of this.activeRightStickKeys) Input.setVirtualKey(key, false);
    for (const key of this.activeButtonKeys) Input.setVirtualKey(key, false);
    this.activeStickKeys.clear();
    this.activeDpadKeys.clear();
    this.activeRightStickKeys.clear();
    this.activeButtonKeys.clear();
    this.prevButtonStates.clear();
  }

  // ==================== Connection ====================

  private getGamepad(): Gamepad | null {
    if (this._currentIndex === null && !this.adoptAvailableGamepad()) return null;
    const gp = navigator.getGamepads()[this._currentIndex!];
    if (this.isAdoptable(gp)) return gp;
    // Latched slot went stale without a disconnect event firing (controller slept
    // or idled out — common while sitting on a pause screen). Release injected keys
    // + reset edge state so we don't leak a stuck virtual key or a stale prevButton
    // state that swallows the next press edge; re-sync from whatever pad is present.
    this.releaseAllKeys();
    this._currentIndex = null;
    this._connected = false;
    if (this.adoptAvailableGamepad()) {
      return navigator.getGamepads()[this._currentIndex!];
    }
    return null;
  }

  /** `isAdoptableGamepad` bound to this instance's `acceptNonStandardMapping`. */
  private isAdoptable(gp: Gamepad | null | undefined): gp is Gamepad {
    return isAdoptableGamepad(gp, this.config.acceptNonStandardMapping);
  }

  /** Log line for a pad — surfaces a non-standard mapping so field reports say why it worked. */
  private describe(gp: Gamepad): string {
    const layout = readStandardGamepad(gp, true)?.layout ?? 'standard';
    const mapping = gp.mapping === 'standard' ? '' : ` · mapping '${gp.mapping}' read as ${layout}`;
    return `${gp.id} (slot ${gp.index}${mapping})`;
  }

  /**
   * Find a connected adoptable gamepad and latch onto its slot.
   * Prefers `config.gamepadIndex` when that slot has a controller; otherwise
   * scans all slots and adopts the first match. Mutates `_currentIndex` and
   * `_connected`. Returns true on adoption, false if no gamepad is available.
   */
  private adoptAvailableGamepad(): boolean {
    const gamepads = navigator.getGamepads();
    const preferred = gamepads[this.config.gamepadIndex];
    if (this.isAdoptable(preferred)) {
      this._currentIndex = this.config.gamepadIndex;
      this._connected = true;
      return true;
    }
    for (let i = 0; i < gamepads.length; i++) {
      if (this.isAdoptable(gamepads[i])) {
        this._currentIndex = i;
        this._connected = true;
        return true;
      }
    }
    return false;
  }

  /** Apply scaled radial deadzone — returns processed {x, y} with smooth 0→1 ramp. */
  private applyRadialDeadzone(rawX: number, rawY: number, deadzone: number): { x: number; y: number } {
    const magnitude = Math.sqrt(rawX * rawX + rawY * rawY);
    if (magnitude < deadzone) return { x: 0, y: 0 };
    const rescaled = Math.min((magnitude - deadzone) / (1 - deadzone), 1);
    return { x: (rawX / magnitude) * rescaled, y: (rawY / magnitude) * rescaled };
  }

  private checkInitialConnection(): void {
    if (this.adoptAvailableGamepad()) {
      const gp = navigator.getGamepads()[this._currentIndex!];
      console.log(`[GamepadControls] already connected: ${gp ? this.describe(gp) : `slot ${this._currentIndex}`}`);
    }
  }

  /** Whether a gamepad is currently connected. */
  get connected(): boolean {
    return this._connected;
  }

  // ==================== Analog Stick Values ====================

  /** Left stick analog value (post-deadzone). x/y range: -1 to 1. Updated during update(). */
  get leftStickValue(): Readonly<{ x: number; y: number }> {
    return this._leftStickValue;
  }

  /** Right stick analog value (post-deadzone). x/y range: -1 to 1. Updated during update(). */
  get rightStickValue(): Readonly<{ x: number; y: number }> {
    return this._rightStickValue;
  }

  // ==================== Button State Queries ====================

  /**
   * Whether the standard gamepad button at this index is currently pressed.
   * Reads live from `navigator.getGamepads()` on the latched slot — no need to
   * call `update()` first. Returns false if no gamepad is currently latched.
   *
   * General-purpose API for combo detection (e.g., LB+RB super), analog-shoulder
   * thresholding, or any case where the buttonMappings auto-injection isn't enough.
   */
  isPressed(button: number): boolean {
    if (this._currentIndex === null) return false;
    const gp = navigator.getGamepads()[this._currentIndex];
    return readStandardGamepad(gp, this.config.acceptNonStandardMapping)?.buttons[button]?.pressed ?? false;
  }

  // ==================== Visibility ====================

  /** Enable gamepad polling (e.g. entering gameplay). */
  show(): void {
    this._enabled = true;
  }

  /** Disable gamepad polling and release all keys (e.g. entering menu). */
  hide(): void {
    this._enabled = false;
    this.releaseAllKeys();
  }

  /** Whether gamepad polling is enabled. */
  get isVisible(): boolean {
    return this._enabled;
  }

  // ==================== Dynamic Mapping ====================

  /** Swap button mappings at runtime (e.g. different mappings for menus vs gameplay).
   *  Releases all currently active button keys and resets edge detection state. */
  setButtons(mappings: GamepadButtonMapping[]): void {
    // Release all active button keys cleanly
    for (const key of this.activeButtonKeys) {
      if (this.shouldReleaseKey(key, 'button')) {
        Input.setVirtualKey(key, false);
      }
    }
    this.activeButtonKeys.clear();
    this.prevButtonStates.clear();
    this.buttonMappings = mappings;
  }

  /** Swap left stick config at runtime (e.g. movement-only during aiming, full 8-way during DI).
   *  Releases all currently active left stick keys. Pass false to disable. */
  setLeftStick(config: GamepadStickConfig | false): void {
    for (const key of this.activeStickKeys) {
      if (this.shouldReleaseKey(key, 'stick')) {
        Input.setVirtualKey(key, false);
      }
    }
    this.activeStickKeys.clear();
    if (config === false) {
      this.leftStickConfig = null;
    } else {
      this.leftStickConfig = {
        keys: config.keys ? { ...config.keys } : { ...DEFAULT_STICK_KEYS },
        deadzone: config.deadzone ?? this.leftStickConfig?.deadzone ?? DEFAULT_DEADZONE,
        eightWay: config.eightWay ?? this.leftStickConfig?.eightWay ?? true,
      };
    }
  }

  // ==================== Vibration ====================

  /** Trigger gamepad vibration. Silently fails on unsupported browsers/gamepads. */
  vibrate(duration: number, weakMagnitude = 0.5, strongMagnitude = 0.5): void {
    const gamepad = this.getGamepad();
    if (!gamepad?.vibrationActuator) return;
    try {
      gamepad.vibrationActuator.playEffect('dual-rumble', {
        startDelay: 0,
        duration,
        weakMagnitude,
        strongMagnitude,
      });
    } catch {
      // Unsupported — silent fail
    }
  }

  // ==================== Cleanup ====================

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;

    this.releaseAllKeys();

    if (this.onGamepadConnected) {
      window.removeEventListener('gamepadconnected', this.onGamepadConnected);
    }
    if (this.onGamepadDisconnected) {
      window.removeEventListener('gamepaddisconnected', this.onGamepadDisconnected);
    }
    if (this.onWindowBlur) {
      window.removeEventListener('blur', this.onWindowBlur);
    }
    if (this.onVisibilityChange && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
    if (this.unsubscribeInputMode) {
      this.unsubscribeInputMode();
    }
  }
}
