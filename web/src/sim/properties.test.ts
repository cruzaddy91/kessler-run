// Property tests check invariants that must hold for any seed and any input sequence, not just the cases
// written by hand. fast-check generates the seeds and inputs and shrinks any failure to a minimal one.

import fc from 'fast-check'
import { describe, it } from 'vitest'
import { FIELD } from './fixed.ts'
import { replay } from './replay.ts'
import { MAX_BULLETS, MAX_DEBRIS, MAX_LIVES, type State } from './state.ts'
import { createInitialState, step } from './step.ts'
import { FULL_TURN } from './trig.ts'

const seed = fc.integer({ min: 0, max: 0xffffffff })
// Inputs are sticky in real play, so generate runs of held bits rather than independent noise.
const inputs = fc
  .array(fc.tuple(fc.integer({ min: 0, max: 31 }), fc.integer({ min: 1, max: 90 })), { maxLength: 40 })
  .map((runs) => runs.flatMap(([bits, n]) => Array<number>(n).fill(bits)))

const inField = (v: number): boolean => Number.isInteger(v) && v >= 0 && v < FIELD
const isInt32 = (v: number): boolean => Number.isInteger(v) && v === (v | 0)

function checkInvariants(s: State): void {
  if (!inField(s.ship.x) || !inField(s.ship.y)) throw new Error(`ship outside field at tick ${s.tick}`)
  for (const b of s.bullets) if (!inField(b.x) || !inField(b.y)) throw new Error('bullet outside field')
  for (const d of s.debris) {
    if (!inField(d.x) || !inField(d.y)) throw new Error('debris outside field')
    if (d.angle < 0 || d.angle >= FULL_TURN) throw new Error('debris angle out of range')
    if (!isInt32(d.vx) || !isInt32(d.vy)) throw new Error('debris velocity not int32')
  }
  if (!isInt32(s.ship.vx) || !isInt32(s.ship.vy)) throw new Error('ship velocity not int32')
  if (s.ship.angle < 0 || s.ship.angle >= FULL_TURN) throw new Error('ship angle out of range')
  if (s.bullets.length > MAX_BULLETS) throw new Error('too many bullets')
  if (s.debris.length > MAX_DEBRIS) throw new Error('too much debris')
  if (s.lives < 0 || s.lives > MAX_LIVES) throw new Error('lives out of range')
}

describe('simulation properties', () => {
  it('is deterministic: the same seed and inputs give the same hash at every tick', () => {
    fc.assert(
      fc.property(seed, inputs, (sd, ins) => {
        const a = replay(sd, ins)
        const b = replay(sd, ins)
        return a.finalHash === b.finalHash && a.hashes.every((h, i) => h === b.hashes[i])
      }),
      { numRuns: 60 },
    )
  })

  it('keeps every position inside the field and every entity count bounded', () => {
    fc.assert(
      fc.property(seed, inputs, (sd, ins) => {
        let s = createInitialState(sd)
        checkInvariants(s)
        for (const bits of ins) {
          s = step(s, bits)
          checkInvariants(s)
        }
      }),
      { numRuns: 60 },
    )
  })

  it('never lets the score go down', () => {
    fc.assert(
      fc.property(seed, inputs, (sd, ins) => {
        let s = createInitialState(sd)
        for (const bits of ins) {
          const before = s.score
          s = step(s, bits)
          if (s.score < before) return false
        }
        return true
      }),
      { numRuns: 60 },
    )
  })

  it('different seeds lay out different fields', () => {
    fc.assert(
      fc.property(seed, seed, (a, b) => {
        fc.pre(a !== b)
        const da = createInitialState(a).debris
        const db = createInitialState(b).debris
        return da.some((d, i) => d.x !== db[i]?.x || d.y !== db[i]?.y)
      }),
      { numRuns: 100 },
    )
  })
})
