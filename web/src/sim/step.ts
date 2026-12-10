// The deterministic tick. step(state, input) returns the next state.
//
// Intent. One pure function owns every rule of the game. It never reads the clock, the DOM, or
// Math.random, and it never mutates its argument, so the same state and the same input bits always
// produce the same next state. The browser, the replay verifier, and the Python port all run this
// exact sequence, so the order of the phases below is part of the contract. Change it only together
// with the golden replays.
//
// The order within one tick is fixed as follows.
//   1. ship controls (turn, thrust, shield), then ship motion and drag
//   2. bullets move and expire, then the ship may fire
//   3. debris moves and spins
//   4. bullets against debris, then the ship against debris
//   5. hit debris is replaced by its children (survivors first, then children in hit order)
//   6. timers, respawn or game over, wave clear and next wave, extra life

import { damp, FIELD, fxMul, wrap, within } from './fixed.ts'
import { mulberry32 } from '../rng.ts'
import {
  BULLET_HIT_PAD,
  BULLET_LIFE,
  BULLET_SPEED,
  cloneState,
  DEBRIS_RADIUS,
  DEBRIS_SCORE,
  DEBRIS_SPEED_MUL,
  type Debris,
  DRAG_SHIFT,
  EVENT,
  type EventKind,
  EXTRA_LIFE_EVERY,
  FIRE_COOLDOWN,
  INPUT,
  INVULN_TICKS,
  MAX_BULLETS,
  MAX_DEBRIS,
  MAX_LIVES,
  MAX_SPIN,
  PHASE,
  RESPAWN_TICKS,
  SHIELD_RECHARGE_TICKS,
  SHIELD_TICKS,
  SHIP_NOSE,
  SHIP_RADIUS,
  shipAtCenter,
  SPAWN_SAFE_RADIUS,
  START_LIVES,
  type State,
  THRUST,
  TURN_RATE,
  WAVE_BASE_COUNT,
  WAVE_BASE_SPEED,
  WAVE_DELAY_TICKS,
  WAVE_MAX_COUNT,
  WAVE_MAX_SPEED,
  WAVE_SPEED_STEP,
} from './state.ts'
import { cos, FULL_TURN, normAngle, sin } from './trig.ts'

/** Draw an unsigned 32-bit value from the state's generator, advancing it. */
function draw(s: State): number {
  const r = mulberry32(s.rng)
  s.rng = r.state
  return r.value
}

/** Integer in [0, bound) from the state's generator. */
function drawInt(s: State, bound: number): number {
  return draw(s) % bound
}

function emit(s: State, kind: EventKind, x: number, y: number, size = 0): void {
  s.events.push({ kind, x, y, size })
}

/** Large-piece speed for a wave. It grows linearly, then holds at the cap. */
export function waveSpeed(wave: number): number {
  return Math.min(WAVE_BASE_SPEED + WAVE_SPEED_STEP * (wave - 1), WAVE_MAX_SPEED)
}

/** Number of large pieces a wave starts with. */
export function waveCount(wave: number): number {
  return Math.min(WAVE_BASE_COUNT + wave, WAVE_MAX_COUNT)
}

/**
 * A new piece of debris at (x, y) heading in a random direction. Draw order (direction, speed jitter,
 * spin, shape) is fixed because it consumes the generator.
 */
function makeDebris(s: State, x: number, y: number, size: number): Debris {
  const dir = drawInt(s, FULL_TURN)
  const sizeSpeed = (waveSpeed(s.wave) * DEBRIS_SPEED_MUL[size]!) >> 8
  const speed = (sizeSpeed * (192 + drawInt(s, 128))) >> 8 // 0.75x to 1.25x
  const spin = drawInt(s, MAX_SPIN * 2 + 1) - MAX_SPIN
  const shape = draw(s)
  return { x, y, vx: fxMul(cos(dir), speed), vy: fxMul(sin(dir), speed), angle: 0, spin, size, shape }
}

/** Spawn a full wave of large debris, keeping clear of the ship's position. */
function spawnWave(s: State): void {
  const count = waveCount(s.wave)
  for (let i = 0; i < count; i++) {
    let x = 0
    let y = 0
    let placed = false
    // Up to eight tries for a spot outside the safe radius; then fall back to the far side.
    for (let attempt = 0; attempt < 8 && !placed; attempt++) {
      x = drawInt(s, FIELD)
      y = drawInt(s, FIELD)
      placed = !within(x, y, s.ship.x, s.ship.y, SPAWN_SAFE_RADIUS)
    }
    if (!placed) {
      x = wrap(s.ship.x + (FIELD >> 1))
      y = wrap(s.ship.y + (FIELD >> 1))
    }
    s.debris.push(makeDebris(s, x, y, 2))
  }
  emit(s, EVENT.WAVE_STARTED, s.ship.x, s.ship.y, s.wave)
}

/** The state at tick 0 for a seed, with wave 1 already spawned. */
export function createInitialState(seed: number): State {
  const s: State = {
    seed: seed >>> 0,
    tick: 0,
    phase: PHASE.PLAYING,
    rng: seed >>> 0,
    score: 0,
    lives: START_LIVES,
    wave: 1,
    waveTimer: 0,
    nextLife: EXTRA_LIFE_EVERY,
    ship: shipAtCenter(INVULN_TICKS),
    bullets: [],
    debris: [],
    events: [],
  }
  spawnWave(s)
  return s
}

function moveDebris(s: State): void {
  for (const d of s.debris) {
    d.x = wrap(d.x + d.vx)
    d.y = wrap(d.y + d.vy)
    d.angle = normAngle(d.angle + d.spin)
  }
}

export function step(prev: State, rawInput: number): State {
  const s = cloneState(prev)
  s.tick += 1

  // After game over the field keeps drifting behind the score screen, but nothing else happens.
  if (s.phase === PHASE.GAME_OVER) {
    moveDebris(s)
    return s
  }

  const input = rawInput | 0
  const ship = s.ship

  // 1. Ship controls and motion.
  ship.thrusting = 0
  if (ship.alive) {
    if (input & INPUT.LEFT) ship.angle = normAngle(ship.angle - TURN_RATE)
    if (input & INPUT.RIGHT) ship.angle = normAngle(ship.angle + TURN_RATE)
    if (input & INPUT.THRUST) {
      ship.vx += fxMul(cos(ship.angle), THRUST)
      ship.vy += fxMul(sin(ship.angle), THRUST)
      ship.thrusting = 1
    }
    if (input & INPUT.SHIELD && ship.shield === 0 && ship.shieldCooldown === 0) {
      ship.shield = SHIELD_TICKS
      ship.shieldCooldown = SHIELD_TICKS + SHIELD_RECHARGE_TICKS
      emit(s, EVENT.SHIELD_UP, ship.x, ship.y)
    }
    ship.vx = damp(ship.vx, DRAG_SHIFT)
    ship.vy = damp(ship.vy, DRAG_SHIFT)
    ship.x = wrap(ship.x + ship.vx)
    ship.y = wrap(ship.y + ship.vy)
  }

  // 2. Bullets move and expire; then the ship may fire.
  const live = []
  for (const b of s.bullets) {
    b.x = wrap(b.x + b.vx)
    b.y = wrap(b.y + b.vy)
    b.life -= 1
    if (b.life > 0) live.push(b)
  }
  s.bullets = live
  if (ship.alive && input & INPUT.FIRE && ship.cooldown === 0 && s.bullets.length < MAX_BULLETS) {
    const c = cos(ship.angle)
    const n = sin(ship.angle)
    s.bullets.push({
      x: wrap(ship.x + fxMul(c, SHIP_NOSE)),
      y: wrap(ship.y + fxMul(n, SHIP_NOSE)),
      vx: ship.vx + fxMul(c, BULLET_SPEED),
      vy: ship.vy + fxMul(n, BULLET_SPEED),
      life: BULLET_LIFE,
    })
    ship.cooldown = FIRE_COOLDOWN
    emit(s, EVENT.FIRE, ship.x, ship.y)
  }

  // 3. Debris drifts.
  moveDebris(s)

  // 4. Collisions. Each piece of debris can be hit once per tick; the first bullet in order wins.
  const hit: boolean[] = s.debris.map(() => false)
  const hitOrder: number[] = []
  const survivors = []
  for (const b of s.bullets) {
    let target = -1
    for (let j = 0; j < s.debris.length; j++) {
      const d = s.debris[j]!
      if (!hit[j] && within(b.x, b.y, d.x, d.y, DEBRIS_RADIUS[d.size]! + BULLET_HIT_PAD)) {
        target = j
        break
      }
    }
    if (target < 0) {
      survivors.push(b)
      continue
    }
    const d = s.debris[target]!
    hit[target] = true
    hitOrder.push(target)
    s.score += DEBRIS_SCORE[d.size]!
    emit(s, EVENT.DEBRIS_HIT, d.x, d.y, d.size)
  }
  s.bullets = survivors

  if (ship.alive && (ship.shield > 0 || ship.invuln === 0)) {
    for (let j = 0; j < s.debris.length; j++) {
      const d = s.debris[j]!
      if (hit[j] || !within(ship.x, ship.y, d.x, d.y, DEBRIS_RADIUS[d.size]! + SHIP_RADIUS)) continue
      // The debris breaks either way and still counts as salvage.
      hit[j] = true
      hitOrder.push(j)
      s.score += DEBRIS_SCORE[d.size]!
      emit(s, EVENT.DEBRIS_HIT, d.x, d.y, d.size)
      if (ship.shield > 0) {
        emit(s, EVENT.SHIELD_HIT, ship.x, ship.y)
        continue
      }
      ship.alive = 0
      ship.respawn = RESPAWN_TICKS
      ship.vx = 0
      ship.vy = 0
      ship.shield = 0
      ship.thrusting = 0
      s.lives -= 1
      emit(s, EVENT.SHIP_DESTROYED, ship.x, ship.y)
      break
    }
  }

  // 5. Replace hit debris with its children.
  if (hitOrder.length > 0) {
    const next = s.debris.filter((_, j) => !hit[j])
    for (const j of hitOrder) {
      const d = s.debris[j]!
      if (d.size === 0) continue
      for (let k = 0; k < 2 && next.length < MAX_DEBRIS; k++) next.push(makeDebris(s, d.x, d.y, d.size - 1))
    }
    s.debris = next
  }

  // 6. Timers.
  if (ship.cooldown > 0) ship.cooldown -= 1
  if (ship.invuln > 0) ship.invuln -= 1
  if (ship.shield > 0) ship.shield -= 1
  if (ship.shieldCooldown > 0) ship.shieldCooldown -= 1
  if (!ship.alive) {
    ship.respawn -= 1
    if (ship.respawn <= 0) {
      if (s.lives > 0) {
        const cooldown = ship.shieldCooldown
        s.ship = shipAtCenter(INVULN_TICKS)
        s.ship.shieldCooldown = cooldown
        emit(s, EVENT.SHIP_SPAWNED, s.ship.x, s.ship.y)
      } else {
        s.phase = PHASE.GAME_OVER
        s.bullets = []
        emit(s, EVENT.GAME_OVER, ship.x, ship.y)
      }
    }
  }

  if (s.phase === PHASE.PLAYING) {
    if (s.debris.length === 0 && s.waveTimer === 0) s.waveTimer = WAVE_DELAY_TICKS
    if (s.waveTimer > 0) {
      s.waveTimer -= 1
      if (s.waveTimer === 0) {
        s.wave += 1
        spawnWave(s)
      }
    }
  }

  while (s.score >= s.nextLife) {
    s.nextLife += EXTRA_LIFE_EVERY
    if (s.lives < MAX_LIVES && s.phase === PHASE.PLAYING) {
      s.lives += 1
      emit(s, EVENT.EXTRA_LIFE, s.ship.x, s.ship.y)
    }
  }

  return s
}
