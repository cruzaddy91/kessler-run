// The trained pilot as a tick-by-tick input source, the same shape as the scripted pilot.
//
// Intent. KesslerEnv decides on every tick that is a multiple of the frame skip (it starts at tick 0
// and always advances 4 ticks until game over) and holds the action in between. Deciding on
// `tick % frameSkip === 0` reproduces that exactly, so a run flown here is the run the same model
// flies in Python, input for input. The contract test checks the whole input log.

import {
  createInitialState,
  INPUT,
  InputRecorder,
  PHASE,
  type Pilot,
  type RlePair,
  type State,
  step,
} from '../sim/index.ts'
import { OBS_SIZE, observe } from './observe.ts'
import { Policy, type WeightsFile } from './model.ts'
import weights from './pilot-v1.weights.json'

const TURN_BITS = [0, INPUT.LEFT, INPUT.RIGHT] as const

/** The 5-bit input for a [turn, thrust, fire, shield] action, as kessler_ai.env.action_bits. */
export function actionBits(a: readonly number[]): number {
  return (
    (TURN_BITS[a[0]!] ?? 0) | (a[1] ? INPUT.THRUST : 0) | (a[2] ? INPUT.FIRE : 0) | (a[3] ? INPUT.SHIELD : 0)
  )
}

let shared: Policy | null = null

/** The shipped policy, decoded once per worker on first use. */
export function shippedPolicy(): Policy {
  shared ??= new Policy(weights as WeightsFile)
  return shared
}

/** A pilot that asks the policy every `frameSkip` ticks and holds its answer in between. */
export function createAiPilot(policy: Policy = shippedPolicy()): Pilot {
  const obs = new Float32Array(OBS_SIZE)
  let held = 0
  return (s: State): number => {
    if (s.tick % policy.frameSkip === 0) held = actionBits(policy.act(observe(s, obs)))
    return held
  }
}

/** The API's run cap (72,000 ticks, 20 minutes); a flown game never goes past it. */
export const AI_MAX_TICKS = 72_000

export type AiRun = { seed: number; inputs: RlePair[]; score: number; wave: number; ticks: number }

/**
 * Fly a whole game with the AI pilot, as fast as the CPU allows, and return it as a recorded run.
 * Race the AI uses this: the AI's game is flown up front (a few hundred milliseconds at most) and then
 * raced like any recorded ghost, so its final score is known when the player's game ends.
 */
export function flyAi(seed: number, maxTicks = AI_MAX_TICKS, policy: Policy = shippedPolicy()): AiRun {
  const pilot = createAiPilot(policy)
  const rec = new InputRecorder(seed)
  let state = createInitialState(seed)
  while (state.phase === PHASE.PLAYING && state.tick < maxTicks) {
    const bits = pilot(state)
    rec.push(bits)
    state = step(state, bits)
  }
  return { seed: rec.seed, inputs: rec.pairs.map(([b, n]) => [b, n]), score: state.score, wave: state.wave, ticks: rec.ticks }
}
