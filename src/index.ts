/**
 * bonkjs — PixiJS game toolkit
 */

// Types
export type { Vector2, Vector3, Color, HexColor, ColorValue, AxisConfig, ButtonConfig, InputConfig } from './types';

// Core
export { Game, type GameInitConfig, type GameInitResult, type ResizeInfo } from './Game';
export { Time } from './Time';
export { Camera, type CameraConfig } from './Camera';

// Input
export { Input, type InputMode } from './Input';
export { Keys } from './Keys';
export { TouchControls, type TouchControlsConfig, type TouchJoystickConfig, type TouchButtonConfig } from './TouchControls';
export { GamepadControls, GamepadButtons, isAdoptableGamepad, readStandardGamepad, hatToDpad, type GamepadControlsConfig, type GamepadStickConfig, type GamepadButtonMapping, type GamepadLayout, type StandardGamepadState } from './GamepadControls';

// Math
export { vec2 } from './vec2';
export { Rng } from './Rng';

// Particles — pooled 2D particle system (NORMAL + ADD blend channels)
export { Particles, type Particle, type ParticleBlend, type ParticleShape, type ParticlesConfig } from './Particles';

// Sound — zero-asset WebAudio SFX (parametric synth baked to buffers + bus gains + autoplay unlock)
export { Sound, type SfxDef, type SfxWave, type SoundPlayOptions, type SoundConfig } from './Sound';

// Splash — BonkJS crash-in logo animation for page load
export { splash, type SplashOptions } from './splash';
export { BonkSplash, type BonkSplashOptions } from './BonkSplash';

// Dev Tools
export { Tweaker, type TweakerConfig, type RegisterOptions, type FieldHint, type TweakerTheme } from './devtools';
