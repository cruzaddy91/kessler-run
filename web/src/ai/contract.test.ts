// The browser pilot must be the Python pilot (ADR 0010). fixtures/ai/pilot-v1-contract.json was
// written by ai/scripts/export_web.py from the shipped ONNX file through ONNX Runtime. Here the
// TypeScript observation must match it bit for bit, the logits within 1e-4, the actions exactly,
// and the pilot flying on its own must produce the same input log, final hash, and score.

import { describe, expect, it } from 'vitest'
import { createInitialState, decodeRle, encodeRle, hashHex, hashState, PHASE, type RlePair, step } from '../sim/index.ts'
import { decodeF32, Policy, type WeightsFile } from './model.ts'
import { observe } from './observe.ts'
import { actionBits, createAiPilot } from './pilot.ts'
import weightsJson from './pilot-v1.weights.json'

type Sample = { tick: number; obs: number[]; logits: number[]; action: number[] }
type Game = { seed: number; ticks: number; score: number; finalHash: string; inputs: RlePair[]; samples: Sample[] }
type Contract = { schema: number; model: string; onnxSha256: string; frameSkip: number; maxTicks: number; games: Game[] }

const files = import.meta.glob<Contract>('../../../fixtures/ai/pilot-v1-contract.json', { eager: true, import: 'default' })
const contract = Object.values(files)[0]!
const weights = weightsJson as WeightsFile
const policy = new Policy(weights)

async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('')
}

describe('pilot-v1 weights', () => {
  it('come from the same ONNX file as the contract fixture', () => {
    expect(contract.schema).toBe(1)
    expect(weights.onnxSha256).toBe(contract.onnxSha256)
    expect(weights.frameSkip).toBe(contract.frameSkip)
  })

  it('decode to the bytes whose SHA-256 the exporter recorded', async () => {
    const parts = weights.layers.flatMap((L) => [decodeF32(L.weight), decodeF32(L.bias)])
    const total = parts.reduce((n, p) => n + p.length, 0)
    const all = new Float32Array(total)
    let at = 0
    for (const p of parts) {
      all.set(p, at)
      at += p.length
    }
    // Float32Array bytes are little-endian on every platform browsers and Node run on.
    expect(await sha256Hex(new Uint8Array(all.buffer))).toBe(weights.weightsSha256)
  })

  it('rejects a weights file whose sizes do not chain', () => {
    const broken = { ...weights, inputSize: weights.inputSize + 1 }
    expect(() => new Policy(broken)).toThrow()
  })
})

describe.each(contract.games.map((g) => [g.seed, g] as const))('contract game, seed %i', (_seed, game) => {
  it('rebuilds every sampled observation bit for bit, with matching logits and actions', () => {
    const inputs = decodeRle(game.inputs)
    const byTick = new Map(game.samples.map((s) => [s.tick, s]))
    let s = createInitialState(game.seed)
    let checked = 0
    for (let t = 0; t <= inputs.length; t++) {
      const sample = byTick.get(s.tick)
      if (sample) {
        const obs = observe(s)
        expect(Array.from(obs)).toEqual(sample.obs)
        const z = policy.logits(obs)
        for (let k = 0; k < z.length; k++) expect(Math.abs(z[k]! - sample.logits[k]!)).toBeLessThan(1e-4)
        expect(policy.act(obs)).toEqual(sample.action)
        checked += 1
      }
      if (t < inputs.length) s = step(s, inputs[t]!)
    }
    expect(checked).toBe(game.samples.length)
  })

  it('flies the same run on its own: input log, final hash, and score', () => {
    const pilot = createAiPilot(policy)
    let s = createInitialState(game.seed)
    const bits: number[] = []
    while (s.phase === PHASE.PLAYING && s.tick < contract.maxTicks) {
      const b = pilot(s)
      bits.push(b)
      s = step(s, b)
    }
    expect(encodeRle(bits)).toEqual(game.inputs)
    expect(s.tick).toBe(game.ticks)
    expect(s.score).toBe(game.score)
    expect(hashHex(hashState(s))).toBe(game.finalHash)
  })
})

describe('actionBits', () => {
  it('maps all 24 actions to distinct inputs, like kessler_ai.env.action_bits', () => {
    const seen = new Set<number>()
    for (let t = 0; t < 3; t++)
      for (let a = 0; a < 2; a++) for (let f = 0; f < 2; f++) for (let sh = 0; sh < 2; sh++) seen.add(actionBits([t, a, f, sh]))
    expect(seen.size).toBe(24)
    expect(actionBits([2, 1, 1, 1])).toBe(2 | 4 | 8 | 16)
  })
})
