// Input recording and headless replay.
//
// Intent. A run is fully described by its seed and the input bits for every tick. That is all a
// client has to submit for a score to be verified, and all the golden fixtures store. Inputs change
// rarely between ticks, so they are stored run-length encoded as [bits, count] pairs.

import { hashState } from './hash.ts'
import { INPUT_MASK, PHASE, type State } from './state.ts'
import { createInitialState, step } from './step.ts'

export type RlePair = [bits: number, count: number]

export function encodeRle(inputs: readonly number[]): RlePair[] {
  const out: RlePair[] = []
  for (const raw of inputs) {
    const bits = raw & INPUT_MASK
    const last = out[out.length - 1]
    if (last && last[0] === bits) last[1] += 1
    else out.push([bits, 1])
  }
  return out
}

export function decodeRle(pairs: readonly RlePair[]): number[] {
  const out: number[] = []
  for (const [bits, count] of pairs) {
    if (!Number.isInteger(count) || count < 1) throw new RangeError(`bad run length ${count}`)
    for (let i = 0; i < count; i++) out.push(bits & INPUT_MASK)
  }
  return out
}

/** Append-only recorder used by the live game. Keeps the RLE form as it goes, so memory stays small. */
export class InputRecorder {
  readonly seed: number
  readonly pairs: RlePair[] = []
  ticks = 0

  constructor(seed: number) {
    this.seed = seed >>> 0
  }

  push(bits: number): void {
    const b = bits & INPUT_MASK
    const last = this.pairs[this.pairs.length - 1]
    if (last && last[0] === b) last[1] += 1
    else this.pairs.push([b, 1])
    this.ticks += 1
  }
}

export type ReplayResult = {
  score: number
  ticks: number
  gameOver: boolean
  /** hashState after each tick, so hashes[0] is after tick 1. */
  hashes: number[]
  finalHash: number
  state: State
}

/** Run a whole recording headlessly from its seed. Pure, with no clock, DOM, or randomness. */
export function replay(seed: number, inputs: readonly number[]): ReplayResult {
  let s = createInitialState(seed)
  const hashes: number[] = []
  for (const bits of inputs) {
    s = step(s, bits)
    hashes.push(hashState(s))
  }
  return {
    score: s.score,
    ticks: s.tick,
    gameOver: s.phase === PHASE.GAME_OVER,
    hashes,
    finalHash: hashState(s),
    state: s,
  }
}
