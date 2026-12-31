/**
 * Input system for bonkjs.
 * Unity-style input handling with axes, buttons, and raw key access.
 */

import type { Vector2, AxisConfig, ButtonConfig, InputConfig } from './types';
import { Time } from './Time';

/** Active input device mode — keyboard, touch, or gamepad. */
export type InputMode = 'keyboard' | 'touch' | 'gamepad';

/** Default input configuration */
const DEFAULT_CONFIG: InputConfig = {
  axes: {
    horizontal: {
      negative: ['KeyA', 'ArrowLeft'],
      positive: ['KeyD', 'ArrowRight'],
      smoothing: 10,
    },
    vertical: {
      negative: ['KeyW', 'ArrowUp'],
      positive: ['KeyS', 'ArrowDown'],
      smoothing: 10,
    },
  },
  buttons: {
    jump: { keys: ['Space'] },
    fire: { keys: ['KeyX', 'Mouse0'] },
  },
};

export class Input {
  // ==================== Input Mode ====================

  /** Current input device mode. */
  private static _inputMode: InputMode = 'keyboard';

  /** Listeners notified when input mode changes. */
  private static inputModeListeners: Array<(mode: InputMode) => void> = [];

  /** Get the current input mode. */
  static get inputMode(): InputMode {
    return this._inputMode;
  }

  /** Set the active input mode. No-op if already the same mode. Notifies listeners on change. */
  static setInputMode(mode: InputMode): void {
    if (this._inputMode === mode) return;
    this._inputMode = mode;
    for (const listener of this.inputModeListeners) {
      listener(mode);
    }
  }

  /** Subscribe to input mode changes. Returns an unsubscribe function. */
  static onInputModeChange(listener: (mode: InputMode) => void): () => void {
    this.inputModeListeners.push(listener);
    return () => {
      const idx = this.inputModeListeners.indexOf(listener);
      if (idx >= 0) this.inputModeListeners.splice(idx, 1);
    };
  }

  // ==================== Key State ====================

  /** Keys currently held down (union of physical + virtual) */
  private static keysHeld: Set<string> = new Set();

  /** Keys pressed this frame */
  private static keysDown: Set<string> = new Set();

  /** Keys released this frame */
  private static keysUp: Set<string> = new Set();

  /** Physical keyboard keys currently held */
  private static physicalKeysHeld: Set<string> = new Set();

  /** Virtual (touch) keys currently held */
  private static virtualKeysHeld: Set<string> = new Set();

  // ==================== Device Detection ====================

  /** Whether the device supports touch input */
  static readonly hasTouchSupport: boolean =
    typeof window !== 'undefined' &&
    ('ontouchstart' in window || navigator.maxTouchPoints > 0);

  /** Whether a physical keyboard has been detected (set on first keydown) */
  private static _hasKeyboard: boolean = false;

  static get hasKeyboard(): boolean {
    return this._hasKeyboard;
  }

  // ==================== Mouse State ====================

  /** Mouse buttons currently held (0=left, 1=middle, 2=right, 3=back, 4=forward) */
  private static mouseButtonsHeld: Set<number> = new Set();

  /** Mouse buttons pressed this frame */
  private static mouseButtonsDown: Set<number> = new Set();

  /** Mouse buttons released this frame */
  private static mouseButtonsUp: Set<number> = new Set();

  /** Current mouse position relative to canvas */
  private static _mousePosition: Vector2 = [0, 0];

  // ==================== One Button ====================

  /** What is held of "any key, the mouse, a finger" (see {@link getPress}) */
  private static pressing: Set<string> = new Set();
  private static pressDown = false;
  private static pressUp = false;

  /** Keys that are the browser's or the system's, or only change another key */
  private static readonly NOT_A_PRESS = /^(Tab|Escape|F\d+|(Shift|Control|Alt|Meta|OS)(Left|Right)|CapsLock|NumLock|ScrollLock|ContextMenu|PrintScreen|Pause|(Audio|Media|Volume|Browser|Launch|Lang).*|)$/;

  private static press(id: string): void {
    if (!Input.pressing.size) Input.pressDown = true;
    Input.pressing.add(id);
  }

  private static unpress(id: string): void {
    if (Input.pressing.delete(id) && !Input.pressing.size) Input.pressUp = true;
  }

  private static onPointerDown = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    // a mute button over the game is not the game
    const on = event.target;
    if (on instanceof Element && on.closest('button, a, input, select, textarea, label')) return;
    Input.press(`pointer ${event.pointerId}`);
  };

  private static onPointerUp = (event: PointerEvent): void => {
    Input.unpress(`pointer ${event.pointerId}`);
  };

  // ==================== Axis State ====================

  /** Smoothed axis values */
  private static axisValues: Map<string, number> = new Map();

  // ==================== Configuration ====================

  /** Current input configuration */
  private static config: InputConfig = DEFAULT_CONFIG;

  /** Canvas element for mouse position calculation */
  private static canvas: HTMLCanvasElement | null = null;

  /** Whether input is initialized */
  private static initialized: boolean = false;

  // ==================== Event Handlers ====================

  private static onKeyDown = (event: KeyboardEvent): void => {
    Input._hasKeyboard = true;
    Input.setInputMode('keyboard');
    if (!Input.keysHeld.has(event.code)) {
      Input.keysDown.add(event.code);
    }
    Input.keysHeld.add(event.code);
    Input.physicalKeysHeld.add(event.code);
    if (!event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey && !Input.NOT_A_PRESS.test(event.code)) Input.press(event.code);
  };

  private static onKeyUp = (event: KeyboardEvent): void => {
    Input.physicalKeysHeld.delete(event.code);
    Input.unpress(event.code);
    // Only remove from keysHeld if virtual isn't also holding this key
    if (!Input.virtualKeysHeld.has(event.code)) {
      Input.keysHeld.delete(event.code);
      Input.keysUp.add(event.code);
    }
  };

  private static onMouseDown = (event: MouseEvent): void => {
    // Buttons 3 (back) / 4 (forward) trigger browser history navigation by default —
    // suppress it so the side/thumb buttons can be used as game inputs without the page
    // navigating away mid-input. (Left/middle/right are left untouched.)
    if (event.button === 3 || event.button === 4) event.preventDefault();
    if (!Input.mouseButtonsHeld.has(event.button)) {
      Input.mouseButtonsDown.add(event.button);
    }
    Input.mouseButtonsHeld.add(event.button);
  };

  private static onMouseUp = (event: MouseEvent): void => {
    if (event.button === 3 || event.button === 4) event.preventDefault();
    Input.mouseButtonsHeld.delete(event.button);
    Input.mouseButtonsUp.add(event.button);
  };

  private static onMouseMove = (event: MouseEvent): void => {
    if (Input.canvas) {
      const rect = Input.canvas.getBoundingClientRect();
      Input._mousePosition = [
        event.clientX - rect.left,
        event.clientY - rect.top,
      ];
    } else {
      Input._mousePosition = [event.clientX, event.clientY];
    }
  };

  private static onContextMenu = (event: MouseEvent): void => {
    // Prevent right-click menu on canvas
    if (Input.canvas && event.target === Input.canvas) {
      event.preventDefault();
    }
  };

  // Window lost focus (alt-tab, clicking another app/window, devtools) — the OS
  // stops delivering keyup, so any key held at that moment would "stick" in
  // keysHeld forever. Flush held input so edge-triggered consumers (toggles) can
  // re-arm cleanly when focus returns.
  private static onWindowBlur = (): void => {
    Input.clearHeldInput();
  };

  // Tab backgrounded — same risk as blur (no keyup arrives while hidden).
  private static onVisibilityChange = (): void => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      Input.clearHeldInput();
    }
  };

  /**
   * Release all currently-held keyboard + mouse input, as if every key/button
   * were lifted. Called automatically on window blur / tab-hide so input can't
   * "stick" when a keyup is never delivered (focus left mid-press). Physical
   * keys are dropped from {@link keysHeld} only when no virtual key is also
   * holding them; virtual keys (gamepad/touch) are owned by their source and
   * cleared there (e.g. GamepadControls releases on the same blur). Pending
   * per-frame edges are dropped too, so a phantom press/release can't survive
   * the focus gap (update() may not run while the tab is hidden).
   */
  static clearHeldInput(): void {
    for (const code of this.physicalKeysHeld) {
      if (!this.virtualKeysHeld.has(code)) this.keysHeld.delete(code);
    }
    this.physicalKeysHeld.clear();
    this.mouseButtonsHeld.clear();
    this.keysDown.clear();
    this.keysUp.clear();
    this.mouseButtonsDown.clear();
    this.mouseButtonsUp.clear();
    // a press that is lost this way was let go: whatever it was charging must not hang
    if (this.pressing.size) { this.pressing.clear(); this.pressUp = true; }
    this.pressDown = false;
  }

  // ==================== Lifecycle ====================

  /**
   * Initialize the input system.
   * Call once at startup.
   */
  static initialize(canvas?: HTMLCanvasElement): void {
    if (this.initialized) {
      console.warn('Input system already initialized');
      return;
    }

    this.canvas = canvas ?? null;

    // Keyboard events
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);

    // Mouse events
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('contextmenu', this.onContextMenu);
    window.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);

    // Focus loss — flush held input so keys don't stick (no keyup while unfocused)
    window.addEventListener('blur', this.onWindowBlur);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibilityChange);
    }

    // Initialize axis values
    for (const axis of Object.keys(this.config.axes)) {
      this.axisValues.set(axis, 0);
    }

    this.initialized = true;
    console.log('Input system initialized');
  }

  /**
   * Update input state.
   * Call at the end of each frame.
   */
  static update(): void {
    // Clear per-frame state from previous frame
    this.keysDown.clear();
    this.keysUp.clear();
    this.mouseButtonsDown.clear();
    this.mouseButtonsUp.clear();
    this.pressDown = this.pressUp = false;

    // Update smoothed axis values
    this.updateAxes();
  }

  /**
   * Destroy the input system and remove all listeners.
   */
  static destroy(): void {
    if (!this.initialized) return;

    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('contextmenu', this.onContextMenu);
    window.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    window.removeEventListener('blur', this.onWindowBlur);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }

    this.keysHeld.clear();
    this.keysDown.clear();
    this.keysUp.clear();
    this.physicalKeysHeld.clear();
    this.virtualKeysHeld.clear();
    this.mouseButtonsHeld.clear();
    this.mouseButtonsDown.clear();
    this.mouseButtonsUp.clear();
    this.axisValues.clear();
    this.pressing.clear();
    this.pressDown = this.pressUp = false;

    this.inputModeListeners.length = 0;
    this._inputMode = 'keyboard';
    this.canvas = null;
    this.initialized = false;
    console.log('Input system destroyed');
  }

  // ==================== Axis Updates ====================

  private static updateAxes(): void {
    const dt = Time.deltaTime || 1 / 60; // fallback before first Time.update()

    for (const [name, axisConfig] of Object.entries(this.config.axes)) {
      const rawValue = this.getAxisRaw(name);
      const currentValue = this.axisValues.get(name) ?? 0;
      const smoothing = axisConfig.smoothing ?? 10;

      if (smoothing === 0) {
        // Instant
        this.axisValues.set(name, rawValue);
      } else {
        // Smooth interpolation
        const lerpFactor = Math.min(1, smoothing * dt);
        const newValue = currentValue + (rawValue - currentValue) * lerpFactor;
        // Snap to zero if close enough
        this.axisValues.set(name, Math.abs(newValue) < 0.001 ? 0 : newValue);
      }
    }
  }

  // ==================== Axis API ====================

  /**
   * Get a smoothed axis value between -1 and 1.
   */
  static getAxis(name: string): number {
    return this.axisValues.get(name) ?? 0;
  }

  /**
   * Get raw axis value: -1, 0, or 1 (no smoothing).
   */
  static getAxisRaw(name: string): number {
    const axisConfig = this.config.axes[name];
    if (!axisConfig) return 0;

    let value = 0;

    // Check negative keys
    for (const key of axisConfig.negative) {
      if (this.isKeyOrMouseHeld(key)) {
        value -= 1;
        break;
      }
    }

    // Check positive keys
    for (const key of axisConfig.positive) {
      if (this.isKeyOrMouseHeld(key)) {
        value += 1;
        break;
      }
    }

    return value;
  }

  // ==================== Button API ====================

  /**
   * Check if a button is currently held.
   */
  static getButton(name: string): boolean {
    const buttonConfig = this.config.buttons[name];
    if (!buttonConfig) return false;

    for (const key of buttonConfig.keys) {
      if (this.isKeyOrMouseHeld(key)) return true;
    }
    return false;
  }

  /**
   * Check if a button was pressed this frame.
   */
  static getButtonDown(name: string): boolean {
    const buttonConfig = this.config.buttons[name];
    if (!buttonConfig) return false;

    for (const key of buttonConfig.keys) {
      if (this.isKeyOrMouseDown(key)) return true;
    }
    return false;
  }

  /**
   * Check if a button was released this frame.
   */
  static getButtonUp(name: string): boolean {
    const buttonConfig = this.config.buttons[name];
    if (!buttonConfig) return false;

    for (const key of buttonConfig.keys) {
      if (this.isKeyOrMouseUp(key)) return true;
    }
    return false;
  }

  // ==================== Raw Key API ====================

  /**
   * Check if a key is currently held.
   * @param code KeyboardEvent.code (e.g., 'KeyW', 'Space', 'ArrowUp')
   */
  static getKey(code: string): boolean {
    return this.keysHeld.has(code);
  }

  /**
   * Check if a key was pressed this frame.
   * @param code KeyboardEvent.code (e.g., 'KeyW', 'Space', 'ArrowUp')
   */
  static getKeyDown(code: string): boolean {
    return this.keysDown.has(code);
  }

  /**
   * Check if a key was released this frame.
   * @param code KeyboardEvent.code (e.g., 'KeyW', 'Space', 'ArrowUp')
   */
  static getKeyUp(code: string): boolean {
    return this.keysUp.has(code);
  }

  // ==================== One Button API ====================

  /**
   * THE WHOLE GAME ON ONE BUTTON: is anything held? Any key, the left mouse button, a finger anywhere, or a
   * virtual key (gamepad, touch controls). Not Tab, Escape, Shift and the like, and not a click on a button or
   * link over the game. Two at once are one press: it ends when the last is let go.
   *
   * Losing focus lets go: {@link getPressUp} is true for a frame then, so nothing stays charged.
   */
  static getPress(): boolean {
    return this.pressing.size > 0;
  }

  /** Did it begin this frame? A tap shorter than a frame is both down and up in the same one. */
  static getPressDown(): boolean {
    return this.pressDown;
  }

  /** Was it let go this frame? */
  static getPressUp(): boolean {
    return this.pressUp;
  }

  // ==================== Mouse API ====================

  /**
   * Current mouse position relative to canvas (or window if no canvas).
   */
  static get mousePosition(): Vector2 {
    return [...this._mousePosition] as Vector2;
  }

  /**
   * Check if a mouse button is currently held.
   * @param button 0=left, 1=middle, 2=right, 3=back, 4=forward (back/forward have their
   *   default browser navigation suppressed so they're usable as game inputs)
   */
  static getMouseButton(button: number): boolean {
    return this.mouseButtonsHeld.has(button);
  }

  /**
   * Check if a mouse button was pressed this frame.
   */
  static getMouseButtonDown(button: number): boolean {
    return this.mouseButtonsDown.has(button);
  }

  /**
   * Check if a mouse button was released this frame.
   */
  static getMouseButtonUp(button: number): boolean {
    return this.mouseButtonsUp.has(button);
  }

  // ==================== Virtual Key API ====================

  /**
   * Set a virtual key state (for touch controls, on-screen buttons, etc.).
   * Virtual keys merge with physical keyboard state — releasing a virtual key
   * won't drop a physical key that's still held, and vice versa.
   */
  static setVirtualKey(code: string, pressed: boolean): void {
    if (pressed) {
      Input.virtualKeysHeld.add(code);
      if (!Input.keysHeld.has(code)) {
        Input.keysDown.add(code);
      }
      Input.keysHeld.add(code);
      if (!Input.NOT_A_PRESS.test(code)) Input.press(`virtual ${code}`);
    } else {
      Input.virtualKeysHeld.delete(code);
      Input.unpress(`virtual ${code}`);
      // Only remove from keysHeld if physical keyboard isn't also holding this key
      if (!Input.physicalKeysHeld.has(code)) {
        Input.keysHeld.delete(code);
        Input.keysUp.add(code);
      }
    }
  }

  /**
   * Release all virtual keys, respecting physical keyboard state.
   */
  static clearAllVirtualKeys(): void {
    for (const code of Input.virtualKeysHeld) {
      if (!Input.physicalKeysHeld.has(code)) {
        Input.keysHeld.delete(code);
        Input.keysUp.add(code);
      }
      Input.unpress(`virtual ${code}`);
    }
    Input.virtualKeysHeld.clear();
  }

  /**
   * Check if a virtual key is currently held.
   */
  static isVirtualKeyHeld(code: string): boolean {
    return Input.virtualKeysHeld.has(code);
  }

  // ==================== Debug / Introspection ====================

  /**
   * Snapshot of every key currently held — the union of physical keyboard keys and
   * virtual keys (gamepad/touch injections via {@link setVirtualKey}). Returns a new
   * sorted array (safe to keep or log; not a live reference).
   *
   * Read-only debugging aid: answers "what's held right now?" without having to know
   * the codes in advance — e.g. catching a stuck virtual key or a stray physical
   * press. Use {@link heldPhysicalKeys} / {@link heldVirtualKeys} for source attribution.
   */
  static heldKeys(): string[] {
    return [...this.keysHeld].sort();
  }

  /** Snapshot of physical keyboard keys currently held (excludes virtual injections). */
  static heldPhysicalKeys(): string[] {
    return [...this.physicalKeysHeld].sort();
  }

  /** Snapshot of virtual keys currently held — gamepad/touch injections via {@link setVirtualKey}. */
  static heldVirtualKeys(): string[] {
    return [...this.virtualKeysHeld].sort();
  }

  // ==================== Configuration ====================

  /**
   * Configure an axis.
   */
  static setAxis(name: string, config: AxisConfig): void {
    this.config.axes[name] = config;
    if (!this.axisValues.has(name)) {
      this.axisValues.set(name, 0);
    }
  }

  /**
   * Configure a button.
   */
  static setButton(name: string, config: ButtonConfig): void {
    this.config.buttons[name] = config;
  }

  /**
   * Set the entire input configuration.
   */
  static setConfig(config: InputConfig): void {
    this.config = config;
    // Reset axis values
    this.axisValues.clear();
    for (const axis of Object.keys(config.axes)) {
      this.axisValues.set(axis, 0);
    }
  }

  // ==================== Helpers ====================

  private static isKeyOrMouseHeld(key: string): boolean {
    if (key.startsWith('Mouse')) {
      const button = parseInt(key.slice(5), 10);
      return this.mouseButtonsHeld.has(button);
    }
    return this.keysHeld.has(key);
  }

  private static isKeyOrMouseDown(key: string): boolean {
    if (key.startsWith('Mouse')) {
      const button = parseInt(key.slice(5), 10);
      return this.mouseButtonsDown.has(button);
    }
    return this.keysDown.has(key);
  }

  private static isKeyOrMouseUp(key: string): boolean {
    if (key.startsWith('Mouse')) {
      const button = parseInt(key.slice(5), 10);
      return this.mouseButtonsUp.has(button);
    }
    return this.keysUp.has(key);
  }
}
