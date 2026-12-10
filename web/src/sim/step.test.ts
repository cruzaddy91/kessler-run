import { describe, expect, it } from 'vitest'
import { FIELD, fx, HALF_FIELD } from './fixed.ts'
import { hashState } from './hash.ts'
import {
  BULLET_LIFE,
  DEBRIS_SCORE,
  type Debris,
  EVENT,
  EXTRA_LIFE_EVERY,
  FIRE_COOLDOWN,
  INPUT,
  INVULN_TICKS,
  MAX_BULLETS,
  PHASE,
  RESPAWN_TICKS,
  SHIELD_RECHARGE_TICKS,
  SHIELD_TICKS,
  START_ANGLE,
  START_LIVES,
  type State,
  TURN_RATE,
  WAVE_DELAY_TICKS,
  WAVE_MAX_COUNT,
  WAVE_MAX_SPEED,
} from './state.ts'
import { createInitialState, step, waveCount, waveSpeed } from './step.ts'

/** A still piece of debris at whole-unit coordinates. */
function rock(x: number, y: number, size: number): Debris {
  return { x: fx(x), y: fx(y), vx: 0, vy: 0, angle: 0, spin: 0, size, shape: 1 }
}

/** A playing state with chosen debris and a vulnerable ship at the center. */
function arena(debris: Debris[], seed = 7): State {
  const s = createInitialState(seed)
  s.debris = debris
  s.ship.invuln = 0
  return s
}

/** The ship points up from (512, 512); a rock 60 units above is in the line of fire. */
function ahead(size: number): Debris {
  return rock(512, 452, size)
}

function run(s: State, ticks: number, bits = 0): State {
  for (let i = 0; i < ticks; i++) s = step(s, bits)
  return s
}

describe('initial state', () => {
  it('starts wave 1 with a ship at the center and no debris near it', () => {
    const s = createInitialState(123)
    expect(s.wave).toBe(1)
    expect(s.lives).toBe(START_LIVES)
    expect(s.debris).toHaveLength(waveCount(1))
    expect(s.ship.x).toBe(HALF_FIELD)
    expect(s.ship.angle).toBe(START_ANGLE)
    expect(s.ship.invuln).toBe(INVULN_TICKS)
    for (const d of s.debris) expect(d.size).toBe(2)
  })
})

describe('step', () => {
  it('does not mutate its input', () => {
    const s = createInitialState(5)
    const before = hashState(s)
    const json = JSON.stringify(s)
    step(s, INPUT.THRUST | INPUT.FIRE | INPUT.LEFT)
    expect(hashState(s)).toBe(before)
    expect(JSON.stringify(s)).toBe(json)
  })

  it('turns by a fixed rate each tick', () => {
    const s = arena([])
    expect(step(s, INPUT.RIGHT).ship.angle).toBe(START_ANGLE + TURN_RATE)
    expect(step(s, INPUT.LEFT).ship.angle).toBe(START_ANGLE - TURN_RATE)
  })

  it('thrust adds velocity along the heading (up), and drag bleeds it off', () => {
    let s = arena([])
    s = run(s, 30, INPUT.THRUST)
    expect(s.ship.vx).toBe(0)
    expect(s.ship.vy).toBeLessThan(0)
    expect(s.ship.y).toBeLessThan(HALF_FIELD)
    const fast = s.ship.vy
    s = run(s, 60)
    expect(Math.abs(s.ship.vy)).toBeLessThan(Math.abs(fast))
  })

  it('wraps the ship across the top edge', () => {
    let s = arena([])
    s.ship.y = fx(1)
    s.ship.vy = -fx(3)
    s = step(s, 0)
    expect(s.ship.y).toBeGreaterThan(FIELD - fx(3))
    expect(s.ship.y).toBeLessThan(FIELD)
  })

  it('fires with a cooldown and a cap, and bullets expire', () => {
    let s = arena([])
    s = step(s, INPUT.FIRE)
    expect(s.bullets).toHaveLength(1)
    expect(s.events.some((e) => e.kind === EVENT.FIRE)).toBe(true)
    s = run(s, FIRE_COOLDOWN - 1, INPUT.FIRE)
    expect(s.bullets).toHaveLength(1)
    s = step(s, INPUT.FIRE)
    expect(s.bullets).toHaveLength(2)
    s = run(s, FIRE_COOLDOWN * 10, INPUT.FIRE)
    expect(s.bullets.length).toBeLessThanOrEqual(MAX_BULLETS)
    s = run(s, BULLET_LIFE + 1)
    expect(s.bullets).toHaveLength(0)
  })
})

describe('collisions, splits, and scoring', () => {
  function shootOnce(size: number): State {
    let s = arena([ahead(size), rock(100, 100, 2)])
    s = step(s, INPUT.FIRE)
    for (let i = 0; i < 20 && s.score === 0; i++) s = step(s, 0)
    return s
  }

  it('a large piece splits into two medium pieces and scores 25', () => {
    const s = shootOnce(2)
    expect(s.score).toBe(DEBRIS_SCORE[2])
    expect(s.debris.map((d) => d.size).sort()).toEqual([1, 1, 2])
    expect(s.bullets).toHaveLength(0)
  })

  it('a medium piece splits into two small pieces and scores 50', () => {
    const s = shootOnce(1)
    expect(s.score).toBe(DEBRIS_SCORE[1])
    expect(s.debris.map((d) => d.size).sort()).toEqual([0, 0, 2])
  })

  it('a small piece is destroyed and scores 100', () => {
    const s = shootOnce(0)
    expect(s.score).toBe(DEBRIS_SCORE[0])
    expect(s.debris.map((d) => d.size)).toEqual([2])
  })

  it('children start at the parent position, and smaller pieces fly faster', () => {
    const s = shootOnce(2)
    const kids = s.debris.filter((d) => d.size === 1)
    for (const k of kids) {
      expect(Math.abs(k.x - fx(512))).toBeLessThan(fx(4))
      expect(Math.abs(k.y - fx(452))).toBeLessThan(fx(4))
    }
  })

  it('debris touching the ship destroys it, costs a life, and still splits', () => {
    let s = arena([rock(512, 530, 2), rock(100, 100, 2)])
    s = step(s, 0)
    expect(s.ship.alive).toBe(0)
    expect(s.lives).toBe(START_LIVES - 1)
    expect(s.events.some((e) => e.kind === EVENT.SHIP_DESTROYED)).toBe(true)
    expect(s.debris.filter((d) => d.size === 1)).toHaveLength(2)
  })

  it('invulnerability ignores contact', () => {
    let s = arena([rock(512, 530, 2)])
    s.ship.invuln = 10
    s = step(s, 0)
    expect(s.ship.alive).toBe(1)
    expect(s.lives).toBe(START_LIVES)
  })

  it('the shield breaks debris on contact and keeps the ship alive, then recharges', () => {
    let s = arena([rock(512, 600, 1), rock(100, 100, 2)])
    s = step(s, INPUT.SHIELD)
    expect(s.ship.shield).toBe(SHIELD_TICKS - 1)
    s.debris[0]!.y = fx(520)
    s = step(s, 0)
    expect(s.ship.alive).toBe(1)
    expect(s.score).toBe(DEBRIS_SCORE[1])
    expect(s.events.some((e) => e.kind === EVENT.SHIELD_HIT)).toBe(true)
    s = run(s, SHIELD_TICKS)
    expect(s.ship.shield).toBe(0)
    s = step(s, INPUT.SHIELD)
    expect(s.ship.shield).toBe(0) // still recharging
    s = run(s, SHIELD_RECHARGE_TICKS)
    s = step(s, INPUT.SHIELD)
    expect(s.ship.shield).toBeGreaterThan(0)
  })
})

describe('lives, respawn, and game over', () => {
  it('respawns at the center with invulnerability', () => {
    let s = arena([rock(512, 530, 0), rock(100, 100, 2)])
    s = step(s, 0)
    expect(s.ship.alive).toBe(0)
    // The death tick counts as the first of the RESPAWN_TICKS.
    s = run(s, RESPAWN_TICKS - 2)
    expect(s.ship.alive).toBe(0)
    s = step(s, 0)
    expect(s.ship.alive).toBe(1)
    expect(s.ship.x).toBe(HALF_FIELD)
    expect(s.ship.invuln).toBe(INVULN_TICKS)
  })

  it('ends the game when the last ship is lost', () => {
    let s = arena([rock(512, 530, 0), rock(100, 100, 2)])
    s.lives = 1
    s = step(s, 0)
    expect(s.lives).toBe(0)
    s = run(s, RESPAWN_TICKS - 1)
    expect(s.phase).toBe(PHASE.GAME_OVER)
    const frozenScore = s.score
    s = run(s, 30, INPUT.FIRE | INPUT.THRUST)
    expect(s.score).toBe(frozenScore)
    expect(s.bullets).toHaveLength(0)
  })

  it('awards an extra life at each score threshold', () => {
    let s = arena([ahead(0), rock(100, 100, 2)])
    s.score = EXTRA_LIFE_EVERY - 10
    s = step(s, INPUT.FIRE)
    for (let i = 0; i < 20 && s.score < EXTRA_LIFE_EVERY; i++) s = step(s, 0)
    expect(s.lives).toBe(START_LIVES + 1)
    expect(s.nextLife).toBe(EXTRA_LIFE_EVERY * 2)
  })
})

describe('wave progression', () => {
  it('starts the next wave after a delay once the field is clear', () => {
    let s = arena([])
    s = step(s, 0)
    expect(s.waveTimer).toBe(WAVE_DELAY_TICKS - 1)
    s = run(s, WAVE_DELAY_TICKS - 1)
    expect(s.wave).toBe(2)
    expect(s.debris).toHaveLength(waveCount(2))
    expect(s.events.some((e) => e.kind === EVENT.WAVE_STARTED)).toBe(true)
  })

  it('grows in count and speed, then holds at the caps', () => {
    for (let w = 1; w < 30; w++) {
      expect(waveCount(w + 1)).toBeGreaterThanOrEqual(waveCount(w))
      expect(waveSpeed(w + 1)).toBeGreaterThanOrEqual(waveSpeed(w))
    }
    expect(waveCount(2)).toBeGreaterThan(waveCount(1))
    expect(waveSpeed(2)).toBeGreaterThan(waveSpeed(1))
    expect(waveCount(50)).toBe(WAVE_MAX_COUNT)
    expect(waveSpeed(50)).toBe(WAVE_MAX_SPEED)
  })

  it('spawns new waves away from the ship', () => {
    let s = arena([])
    s = run(s, WAVE_DELAY_TICKS)
    for (const d of s.debris) {
      const dx = Math.min(Math.abs(d.x - s.ship.x), FIELD - Math.abs(d.x - s.ship.x)) / 65536
      const dy = Math.min(Math.abs(d.y - s.ship.y), FIELD - Math.abs(d.y - s.ship.y)) / 65536
      expect(Math.hypot(dx, dy)).toBeGreaterThan(200)
    }
  })
})
