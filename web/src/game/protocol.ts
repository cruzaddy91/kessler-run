// Messages between the main thread and the simulation worker (ADR 0003).

import type { Phase, RlePair, Ship, SimEvent, State } from '../sim/index.ts'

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

/** The ghost in a ghost race, as much of its replayed state as the main thread draws. */
export type GhostView = {
  ship: Ship
  /** Ghost ship angle one tick earlier, for interpolating rotation. */
  prevShipAngle: number
  phase: Phase
  score: number
  tick: number
}

export type ToWorker =
  /** Start a game. `ghost` is another run's input log on the same seed, replayed alongside. */
  | { type: 'play'; seed: number; ghost?: RlePair[] }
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
      ghost: GhostView | null
    }
  | { type: 'over'; run: RunRecord }
