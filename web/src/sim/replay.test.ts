import { describe, expect, it } from 'vitest'
import { hashFields, hashHex, hashState } from './hash.ts'
import { createPilot } from './pilot.ts'
import { decodeRle, encodeRle, InputRecorder, replay } from './replay.ts'
import { INPUT, PHASE } from './state.ts'
import { createInitialState, step } from './step.ts'

describe('run-length encoding', () => {
  it('round-trips', () => {
    const inputs = [0, 0, 0, 4, 4, 12, 12, 12, 1, 0, 0]
    const rle = encodeRle(inputs)
    expect(rle).toEqual([
      [0, 3],
      [4, 2],
      [12, 3],
      [1, 1],
      [0, 2],
    ])
    expect(decodeRle(rle)).toEqual(inputs)
  })

  it('masks stray bits and rejects bad counts', () => {
    expect(encodeRle([0xff])).toEqual([[31, 1]])
    expect(() => decodeRle([[0, 0]])).toThrow(RangeError)
  })

  it('the live recorder produces the same pairs as encodeRle', () => {
    const inputs = [1, 1, 2, 2, 2, 8, 0, 0, 8, 8]
    const rec = new InputRecorder(9)
    for (const b of inputs) rec.push(b)
    expect(rec.pairs).toEqual(encodeRle(inputs))
    expect(rec.ticks).toBe(inputs.length)
  })
})

describe('hashState', () => {
  it('is stable for a known state', () => {
    // Pinned: if this moves, the state layout or the hash changed and every replay must be rebuilt.
    expect(hashHex(hashState(createInitialState(1)))).toMatchInlineSnapshot(`"ca52283c"`)
  })

  it('changes when any hashed field changes', () => {
    const base = createInitialState(1)
    const h = hashState(base)
    const moved = step(base, 0)
    expect(hashState(moved)).not.toBe(h)
    const tweaked = { ...base, score: base.score + 1 }
    expect(hashState(tweaked)).not.toBe(h)
  })

  it('hashes integers only', () => {
    for (const v of hashFields(step(createInitialState(3), INPUT.THRUST))) expect(Number.isInteger(v)).toBe(true)
  })
})

describe('replay', () => {
  it('reproduces a live run exactly from its seed and inputs', () => {
    const pilot = createPilot(77, 4)
    let s = createInitialState(42)
    const rec = new InputRecorder(42)
    const liveHashes: number[] = []
    while (s.tick < 3000 && s.phase === PHASE.PLAYING) {
      const bits = pilot(s)
      rec.push(bits)
      s = step(s, bits)
      liveHashes.push(hashState(s))
    }
    const r = replay(rec.seed, decodeRle(rec.pairs))
    expect(r.hashes).toEqual(liveHashes)
    expect(r.score).toBe(s.score)
    expect(r.finalHash).toBe(hashState(s))
  })
})
