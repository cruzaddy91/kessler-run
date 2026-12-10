// Messages between the main thread and the simulation worker (ADR 0003).

import type { RlePair, SimEvent, State } from '../sim/index.ts'

/** A finished run, with everything a server needs to replay and verify it. */
export type RunRecord = {
  seed: number
  ticks: number
  score: number
  wave: number
  /** hashState after the last tick, 8 hex digits. */
  finalHash: string
  inputs: RlePair[]
}

export type ToWorker =
  | { type: 'play'; seed: number }
  | { type: 'demo'; seed: number }
  | { type: 'input'; held: number }
  /** Bits to hold for at least one tick, so a tap shorter than a tick is never lost. */
  | { type: 'pulse'; bits: number }
  | { type: 'pause' }
  | { type: 'resume' }

export type FromWorker =
  | {
      type: 'frame'
      mode: 'play' | 'demo'
      state: State
      /** Ship angle one tick earlier, for interpolating rotation. */
      prevShipAngle: number
      /** Events from every tick advanced since the last frame message. */
      events: SimEvent[]
    }
  | { type: 'over'; run: RunRecord }
