import { describe, expect, it } from 'vitest'
import { decodeRle, hashHex, INPUT, replay } from '../sim/index.ts'
import { AI_MAX_TICKS, flyAi } from '../ai/pilot.ts'
import { MAX_CATCH_UP, Runner, TICK_MS } from './runner.ts'

describe('Runner fixed timestep', () => {
  it('advances one tick per 1/60 s and carries the remainder', () => {
    const r = new Runner(1, 'play')
    expect(r.advance(TICK_MS * 0.5).steps).toBe(0)
    expect(r.advance(TICK_MS * 0.6).steps).toBe(1)
    expect(r.alpha).toBeCloseTo(0.1, 5)
    expect(r.advance(TICK_MS * 3).steps).toBe(3)
    expect(r.state.tick).toBe(4)
  })

  it('caps catch-up after a long stall instead of spiraling', () => {
    const r = new Runner(1, 'play')
    expect(r.advance(5000).steps).toBe(MAX_CATCH_UP)
    expect(r.advance(0).steps).toBe(0)
  })

  it('ignores negative elapsed time', () => {
    const r = new Runner(1, 'play')
    expect(r.advance(-100).steps).toBe(0)
    expect(r.state.tick).toBe(0)
  })

  it('holds a pulse for exactly one tick', () => {
    const r = new Runner(1, 'play')
    const start = r.state.ship.angle
    r.addPulse(INPUT.RIGHT)
    r.advance(TICK_MS * 3)
    // Turned once from the pulse, not three times.
    expect(r.state.ship.angle).toBe((start + 1024) & 0xffff)
  })

  it('applies held bits on every tick', () => {
    const r = new Runner(1, 'play')
    const start = r.state.ship.angle
    r.setHeld(INPUT.LEFT)
    r.advance(TICK_MS * 4)
    expect(r.state.ship.angle).toBe((start - 4 * 1024) & 0xffff)
  })

  it('records a run that replays to the same hash, and reports game over once', () => {
    // Seed 19 with no input reaches game over on its own (see fixtures/replays/idle-drift.json).
    const r = new Runner(19, 'play')
    let over = null
    let reports = 0
    for (let i = 0; i < 400 && !over; i++) {
      const a = r.advance(TICK_MS * MAX_CATCH_UP)
      if (a.over) {
        over = a.over
        reports += 1
      }
    }
    expect(over).not.toBeNull()
    for (let i = 0; i < 20; i++) if (r.advance(TICK_MS * MAX_CATCH_UP).over) reports += 1
    expect(reports).toBe(1)
    const rep = replay(over!.seed, decodeRle(over!.inputs))
    expect(hashHex(rep.finalHash)).toBe(over!.finalHash)
    expect(rep.score).toBe(over!.score)
    expect(rep.ticks).toBe(over!.ticks)
  })

  it('demo mode flies itself and records nothing', () => {
    const r = new Runner(5, 'demo')
    r.setHeld(INPUT.THRUST)
    for (let i = 0; i < 100; i++) r.advance(TICK_MS * MAX_CATCH_UP)
    expect(r.state.tick).toBe(800)
    expect(r.record().ticks).toBe(0)
  })

  it('steps a ghost in lockstep with the live game and stops it when its recording ends', () => {
    // Record an idle run on seed 19, then race it with the same (empty) input: both must match.
    const solo = new Runner(19, 'play')
    let over = null
    for (let i = 0; i < 400 && !over; i++) over = solo.advance(TICK_MS * MAX_CATCH_UP).over
    expect(over).not.toBeNull()
    const race = new Runner(19, 'play', over!.inputs)
    race.setHeld(INPUT.LEFT)
    for (let i = 0; i < 10; i++) race.advance(TICK_MS * MAX_CATCH_UP)
    const g = race.ghostView()!
    expect(g.tick).toBe(race.state.tick)
    // The player turned and the ghost did not, so they differ even though they share a seed.
    expect(g.ship.angle).not.toBe(race.state.ship.angle)

    // Past the end of its recording the ghost freezes on its last tick.
    for (let i = 0; i < 400; i++) race.advance(TICK_MS * MAX_CATCH_UP)
    expect(race.ghostView()!.tick).toBe(over!.ticks)
    expect(race.ghostView()!.score).toBe(over!.score)
  })

  it('has no ghost in solo play or demo mode', () => {
    expect(new Runner(1, 'play').ghostView()).toBeNull()
    expect(new Runner(1, 'demo', [[0, 10]]).ghostView()).toBeNull()
    expect(new Runner(1, 'play', []).ghostView()).toBeNull()
  })
})

describe('Runner with the AI pilot (ADR 0010)', () => {
  it('watch mode flies the AI, ignores held keys, and reports a run that replays', () => {
    const r = new Runner(10_000, 'watch')
    r.setHeld(INPUT.LEFT | INPUT.THRUST)
    let over = null
    for (let i = 0; i < 80_000 && !over; i++) over = r.advance(TICK_MS * MAX_CATCH_UP).over
    expect(over).not.toBeNull()
    const run = over!
    // Same seed, same model: the browser AI flies exactly the run flyAi records.
    const flown = flyAi(10_000)
    expect(run.inputs).toEqual(flown.inputs)
    expect(run.score).toBe(flown.score)
    const rep = replay(run.seed, decodeRle(run.inputs))
    expect(hashHex(rep.finalHash)).toBe(run.finalHash)
  })

  it('flies a whole AI game up front fast enough for Race the AI', () => {
    const t0 = performance.now()
    const ai = flyAi(10_001)
    const ms = performance.now() - t0
    expect(ai.ticks).toBeGreaterThan(1000)
    expect(ai.ticks).toBeLessThanOrEqual(AI_MAX_TICKS)
    expect(ms).toBeLessThan(2000)
    // Recorded as an ordinary ghost: it replays to the score the race result compares against.
    expect(replay(10_001, decodeRle(ai.inputs)).score).toBe(ai.score)
  })
})
