// The simulation worker (ADR 0003). Owns the Runner, drives it from its own timer, and posts the
// newest state to the main thread after every batch of ticks. The main thread never runs a tick.

import { PHASE } from '../sim/index.ts'
import type { FromWorker, ToWorker } from './protocol.ts'
import { Runner, TICK_MS } from './runner.ts'

/** The title-screen demo starts over on a new seed after a game over or 90 seconds. */
const DEMO_MAX_TICKS = 90 * 60

let runner: Runner | null = null
let paused = false
let last = 0
let timer: ReturnType<typeof setTimeout> | undefined

function post(msg: FromWorker): void {
  self.postMessage(msg)
}

function schedule(): void {
  if (timer !== undefined) clearTimeout(timer)
  timer = undefined
  if (!runner || paused) return
  // Wake again when the next whole tick is due.
  const wait = Math.max(1, TICK_MS * (1 - runner.alpha))
  timer = setTimeout(loop, wait)
}

function loop(): void {
  timer = undefined
  if (!runner || paused) return
  const now = performance.now()
  const r = runner.advance(now - last)
  last = now
  if (r.steps > 0) {
    post({ type: 'frame', mode: runner.mode, state: runner.state, prevShipAngle: runner.prevShipAngle, events: r.events })
  }
  if (r.over) post({ type: 'over', run: r.over })
  // A finished demo restarts on a fresh seed so the title screen always has something to watch.
  if (runner.mode === 'demo' && (runner.state.phase === PHASE.GAME_OVER || runner.state.tick > DEMO_MAX_TICKS)) {
    runner = new Runner((runner.state.seed + 1) >>> 0, 'demo')
  }
  schedule()
}

function begin(seed: number, mode: 'play' | 'demo'): void {
  runner = new Runner(seed, mode)
  paused = false
  last = performance.now()
  post({ type: 'frame', mode, state: runner.state, prevShipAngle: runner.prevShipAngle, events: runner.state.events })
  schedule()
}

// A dedicated worker only receives messages from the page that created it, so there is no origin to
// check (CodeQL js/missing-origin-check does not apply). The shape is still validated, because the
// simulation must never run on malformed input.
const U32 = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 0xffffffff

function isToWorker(d: unknown): d is ToWorker {
  if (typeof d !== 'object' || d === null) return false
  const m = d as Record<string, unknown>
  switch (m.type) {
    case 'play':
    case 'demo':
      return U32(m.seed)
    case 'input':
      return U32(m.held)
    case 'pulse':
      return U32(m.bits)
    case 'pause':
    case 'resume':
      return true
    default:
      return false
  }
}

self.onmessage = (e: MessageEvent<unknown>) => {
  if (!isToWorker(e.data)) return
  const msg = e.data
  switch (msg.type) {
    case 'play':
    case 'demo':
      begin(msg.seed, msg.type)
      break
    case 'input':
      runner?.setHeld(msg.held)
      break
    case 'pulse':
      runner?.addPulse(msg.bits)
      break
    case 'pause':
      paused = true
      schedule()
      break
    case 'resume':
      if (paused) {
        paused = false
        // Time spent paused is not owed to the simulation.
        last = performance.now()
        schedule()
      }
      break
  }
}
