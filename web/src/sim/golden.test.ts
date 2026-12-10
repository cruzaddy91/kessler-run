// Golden replays are the cross-implementation contract (ADR 0001). Every file in fixtures/replays is
// replayed from its seed and inputs, and every checkpoint hash, the final hash, and the final score
// must match exactly. The Python port in Phase 2 runs the same files.

import { describe, expect, it } from 'vitest'
import { hashHex, hashState } from './hash.ts'
import { decodeRle, type RlePair, replay } from './replay.ts'
import { createInitialState } from './step.ts'
import { SIN_TABLE } from './trig.ts'

type ReplayFixture = {
  schema: number
  name: string
  seed: number
  ticks: number
  hashEvery: number
  initialHash: string
  final: { score: number; wave: number; lives: number; gameOver: boolean; hash: string }
  checkpoints: { tick: number; hash: string }[]
  inputs: RlePair[]
}

// Vite resolves the glob at transform time, so the test needs no Node file APIs.
const fixtures = import.meta.glob<ReplayFixture>('../../../fixtures/replays/*.json', { eager: true, import: 'default' })
const trig = import.meta.glob<{ table: number[] }>('../../../fixtures/trig/sin_q16_1024.json', {
  eager: true,
  import: 'default',
})

describe('golden replays', () => {
  const entries = Object.entries(fixtures)

  it('has at least three fixtures', () => {
    expect(entries.length).toBeGreaterThanOrEqual(3)
  })

  for (const [path, fx] of entries) {
    it(`replays ${path.split('/').pop()} exactly`, () => {
      expect(fx.schema).toBe(1)
      expect(hashHex(hashState(createInitialState(fx.seed)))).toBe(fx.initialHash)
      const inputs = decodeRle(fx.inputs)
      expect(inputs).toHaveLength(fx.ticks)
      const r = replay(fx.seed, inputs)
      for (const cp of fx.checkpoints) expect(hashHex(r.hashes[cp.tick - 1]!), `tick ${cp.tick}`).toBe(cp.hash)
      expect(hashHex(r.finalHash)).toBe(fx.final.hash)
      expect(r.score).toBe(fx.final.score)
      expect(r.state.wave).toBe(fx.final.wave)
      expect(r.state.lives).toBe(fx.final.lives)
      expect(r.gameOver).toBe(fx.final.gameOver)
    })
  }

  it('ships the same trig table the simulation builds', () => {
    const files = Object.values(trig)
    expect(files).toHaveLength(1)
    expect(files[0]!.table).toEqual(Array.from(SIN_TABLE))
  })
})
