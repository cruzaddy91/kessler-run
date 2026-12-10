// Game state, tuning constants, and the initial state.
//
// Intent. The state is plain data made only of integers (and arrays of integer records), so it can be
// cloned, posted to the main thread, hashed, and ported to Python field by field. Every tuning value
// below is a raw Q16.16 or tick count written as an integer literal, never computed from a float, so
// the Python port copies the same numbers.

import { fx, HALF_FIELD } from './fixed.ts'

export const TICK_HZ = 60

// --- Input bits, one small integer per tick -------------------------------------------------------
export const INPUT = {
  LEFT: 1,
  RIGHT: 2,
  THRUST: 4,
  FIRE: 8,
  SHIELD: 16,
} as const
export const INPUT_MASK = 31

// --- Ship -----------------------------------------------------------------------------------------
export const SHIP_RADIUS = fx(11)
export const SHIP_NOSE = fx(14)
export const TURN_RATE = 1024 // binary angle per tick: one full turn in 64 ticks, about 1.07 s
export const THRUST = 6554 // 0.1 units per tick squared
export const DRAG_SHIFT = 6 // lose 1/64 of velocity per tick, terminal speed about 6.4 units per tick
export const START_ANGLE = 49152 // three quarters of a turn: pointing up the screen
export const START_LIVES = 3
export const MAX_LIVES = 5
export const EXTRA_LIFE_EVERY = 10000
export const RESPAWN_TICKS = 90
export const INVULN_TICKS = 150
export const SHIELD_TICKS = 90
export const SHIELD_RECHARGE_TICKS = 420

// --- Bullets --------------------------------------------------------------------------------------
export const BULLET_SPEED = fx(9)
export const BULLET_LIFE = 50
export const MAX_BULLETS = 5
export const FIRE_COOLDOWN = 9
export const BULLET_HIT_PAD = fx(2)

// --- Debris ---------------------------------------------------------------------------------------
/** Size classes are 2 large, 1 medium, and 0 small. */
export const DEBRIS_RADIUS = [fx(12), fx(24), fx(44)] as const
export const DEBRIS_SCORE = [100, 50, 25] as const
/** Speed multiplier per size class, in 1/256 steps. Smaller pieces fly faster. */
export const DEBRIS_SPEED_MUL = [544, 400, 256] as const
export const MAX_DEBRIS = 64
export const WAVE_BASE_COUNT = 3 // wave n spawns 3 + n large pieces
export const WAVE_MAX_COUNT = 11
export const WAVE_BASE_SPEED = 58982 // 0.9 units per tick
export const WAVE_SPEED_STEP = 6554 // plus 0.1 units per tick per wave
export const WAVE_MAX_SPEED = 131072 // 2.0 units per tick
export const WAVE_DELAY_TICKS = 120
export const SPAWN_SAFE_RADIUS = fx(260)
export const MAX_SPIN = 320 // binary angle per tick

// --- Phases and events ----------------------------------------------------------------------------
export const PHASE = { PLAYING: 0, GAME_OVER: 1 } as const
export type Phase = (typeof PHASE)[keyof typeof PHASE]

/** Things that happened during one tick, for sound and effects. Not part of the hash. */
export const EVENT = {
  FIRE: 1,
  DEBRIS_HIT: 2,
  SHIP_DESTROYED: 3,
  SHIP_SPAWNED: 4,
  WAVE_STARTED: 5,
  EXTRA_LIFE: 6,
  SHIELD_UP: 7,
  SHIELD_HIT: 8,
  GAME_OVER: 9,
} as const
export type EventKind = (typeof EVENT)[keyof typeof EVENT]

export type SimEvent = { kind: EventKind; x: number; y: number; size: number }

export type Ship = {
  x: number
  y: number
  vx: number
  vy: number
  angle: number
  /** 1 while flying, 0 while waiting to respawn. */
  alive: number
  /** Ticks until respawn (or game over) while not alive. */
  respawn: number
  invuln: number
  cooldown: number
  /** Ticks of shield left. */
  shield: number
  /** Ticks until the shield can be raised again. */
  shieldCooldown: number
  /** 1 on ticks where thrust was applied, for the flame and the engine sound. */
  thrusting: number
}

export type Bullet = { x: number; y: number; vx: number; vy: number; life: number }

export type Debris = {
  x: number
  y: number
  vx: number
  vy: number
  angle: number
  spin: number
  size: number
  /** Unsigned 32-bit seed for the outline. The renderer draws the polygon; the sim uses the radius. */
  shape: number
}

export type State = {
  seed: number
  tick: number
  phase: Phase
  /** mulberry32 state, unsigned 32-bit. */
  rng: number
  score: number
  lives: number
  wave: number
  waveTimer: number
  nextLife: number
  ship: Ship
  bullets: Bullet[]
  debris: Debris[]
  events: SimEvent[]
}

export function shipAtCenter(invuln: number): Ship {
  return {
    x: HALF_FIELD,
    y: HALF_FIELD,
    vx: 0,
    vy: 0,
    angle: START_ANGLE,
    alive: 1,
    respawn: 0,
    invuln,
    cooldown: 0,
    shield: 0,
    shieldCooldown: 0,
    thrusting: 0,
  }
}

export function cloneState(s: State): State {
  return {
    ...s,
    ship: { ...s.ship },
    bullets: s.bullets.map((b) => ({ ...b })),
    debris: s.debris.map((d) => ({ ...d })),
    events: [],
  }
}
