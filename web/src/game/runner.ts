// Fixed-timestep driver for the simulation (ADR 0003).
//
// Intent. Wall-clock time arrives in uneven chunks (timer jitter, a busy tab), but the simulation
// must advance in exact 1/60 s ticks so a run means the same thing everywhere. An accumulator collects
// elapsed time and spends it one whole tick at a time; leftover time waits for the next call. The
// backlog is capped so a long stall never triggers a burst of catch-up ticks (the spiral of death).
// This class has no timers or messaging, so it is unit tested directly; the worker only wires it up.

import {
  createInitialState,
  createPilot,
  hashHex,
  hashState,
  InputRecorder,
  PHASE,
  type Pilot,
  type RlePair,
  type SimEvent,
  type State,
  step,
  TICK_HZ,
} from '../sim/index.ts'
import { createAiPilot } from '../ai/pilot.ts'
import type { GhostView, RunRecord } from './protocol.ts'

export const TICK_MS = 1000 / TICK_HZ
const EPSILON_MS = 1e-6
/** At most this many ticks per advance call; older backlog is dropped. */
export const MAX_CATCH_UP = 8

/** play: the player flies. demo: the scripted pilot, title screen. watch: the trained AI pilot flies. */
export type Mode = 'play' | 'demo' | 'watch'

/**
 * A ghost in a ghost race: another player's recorded run on the same seed, stepped one tick for every
 * tick of the live game. It is a full second simulation, so it collides with its own debris, not
 * the player's, and it stops on the tick its recording ends (its game over).
 */
class Ghost {
  state: State
  prevShipAngle: number
  private readonly pairs: readonly RlePair[]
  private pair = 0
  private used = 0

  constructor(seed: number, pairs: readonly RlePair[]) {
    this.state = createInitialState(seed)
    this.prevShipAngle = this.state.ship.angle
    this.pairs = pairs
  }

  get done(): boolean {
    return this.pair >= this.pairs.length
  }

  step(): void {
    if (this.done) return
    const [bits, count] = this.pairs[this.pair]!
    this.prevShipAngle = this.state.ship.angle
    this.state = step(this.state, bits)
    this.used += 1
    if (this.used >= count) {
      this.pair += 1
      this.used = 0
    }
  }

  view(): GhostView {
    const s = this.state
    return { ship: s.ship, prevShipAngle: this.prevShipAngle, phase: s.phase, score: s.score, tick: s.tick }
  }
}

export type Advance = {
  steps: number
  events: SimEvent[]
  /** Set once, on the call where a played run reaches game over. */
  over: RunRecord | null
}

export class Runner {
  readonly mode: Mode
  state: State
  prevShipAngle: number
  private acc = 0
  private held = 0
  private pulse = 0
  private readonly recorder: InputRecorder
  private readonly pilot: Pilot | null
  private reported = false
  private readonly ghost: Ghost | null

  constructor(seed: number, mode: Mode, ghost?: readonly RlePair[]) {
    this.mode = mode
    this.state = createInitialState(seed)
    this.prevShipAngle = this.state.ship.angle
    this.recorder = new InputRecorder(seed)
    this.pilot = mode === 'demo' ? createPilot(seed ^ 0x9e3779b9, 5) : mode === 'watch' ? createAiPilot() : null
    this.ghost = mode === 'play' && ghost && ghost.length > 0 ? new Ghost(seed, ghost) : null
  }

  /** The ghost's current state for drawing, or null outside a ghost race. */
  ghostView(): GhostView | null {
    return this.ghost ? this.ghost.view() : null
  }

  setHeld(bits: number): void {
    this.held = bits
  }

  addPulse(bits: number): void {
    this.pulse |= bits
  }

  /** Fraction of a tick already accumulated, in [0, 1). */
  get alpha(): number {
    return this.acc / TICK_MS
  }

  /** Spend elapsed wall time on whole ticks. */
  advance(elapsedMs: number): Advance {
    this.acc = Math.min(this.acc + Math.max(0, elapsedMs), TICK_MS * MAX_CATCH_UP)
    const events: SimEvent[] = []
    let steps = 0
    let over: RunRecord | null = null
    // TICK_MS is 16.666..., so repeated subtraction leaves rounding dust; the epsilon keeps a full
    // tick's worth of time from being read as slightly less than one tick.
    while (this.acc >= TICK_MS - EPSILON_MS) {
      this.acc = Math.max(0, this.acc - TICK_MS)
      const playing = this.state.phase === PHASE.PLAYING
      let bits = 0
      if (playing) bits = this.pilot ? this.pilot(this.state) : this.held | this.pulse
      this.pulse = 0
      // Only ticks that can change the outcome are recorded; the post-game drift is not. A watched AI
      // game is recorded too, so its result reads like any run (it is never submitted).
      const recorded = this.mode !== 'demo'
      if (playing && recorded) this.recorder.push(bits)
      this.prevShipAngle = this.state.ship.angle
      this.state = step(this.state, bits)
      this.ghost?.step()
      events.push(...this.state.events)
      steps += 1
      if (recorded && !this.reported && this.state.phase === PHASE.GAME_OVER) {
        this.reported = true
        over = this.record()
      }
    }
    return { steps, events, over }
  }

  /** The run so far as a replayable record. */
  record(): RunRecord {
    return {
      seed: this.recorder.seed,
      ticks: this.recorder.ticks,
      score: this.state.score,
      wave: this.state.wave,
      finalHash: hashHex(hashState(this.state)),
      inputs: this.recorder.pairs.map(([b, n]) => [b, n]),
    }
  }
}
