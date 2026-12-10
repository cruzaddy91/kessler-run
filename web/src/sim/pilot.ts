// A simple scripted pilot that turns a state into input bits.
//
// Intent. The golden replays need long, eventful runs (splits, deaths, wave clears) that a script can
// regenerate on any machine, and the title screen needs a demo. This pilot aims at the nearest piece
// of debris and fires when it is lined up. It uses integer math only, so `npm run fixtures` writes the
// same files everywhere. It is an input source, not part of the rules, since replays store its output bits,
// never the pilot itself.

import { wrapDelta } from './fixed.ts'
import { INPUT, type State } from './state.ts'
import { cos, sin } from './trig.ts'
import { mulberry32 } from '../rng.ts'

export type Pilot = (s: State) => number

/**
 * Build a pilot. `seed` drives its small random habits (when to thrust, when to raise the shield), so
 * different seeds fly differently. `skill` in [0, 8] trades careful aim for wild flying.
 */
export function createPilot(seed: number, skill = 6): Pilot {
  let rng = seed >>> 0
  const roll = (bound: number): number => {
    const r = mulberry32(rng)
    rng = r.state
    return r.value % bound
  }

  return (s: State): number => {
    const ship = s.ship
    if (!ship.alive) return 0
    // Nearest debris on the torus, compared in whole units to keep products small.
    let best = -1
    let bestDist = 0
    let tx = 0
    let ty = 0
    for (let j = 0; j < s.debris.length; j++) {
      const d = s.debris[j]!
      const dx = wrapDelta(d.x - ship.x) >> 16
      const dy = wrapDelta(d.y - ship.y) >> 16
      const dist = dx * dx + dy * dy
      if (best < 0 || dist < bestDist) {
        best = j
        bestDist = dist
        tx = dx
        ty = dy
      }
    }
    let bits = 0
    if (best < 0) {
      // Nothing to shoot, so drift and turn slowly while the next wave arrives.
      return roll(4) === 0 ? INPUT.RIGHT : 0
    }
    const hx = cos(ship.angle) >> 8 // heading in Q8, small enough for exact products
    const hy = sin(ship.angle) >> 8
    const cross = hx * ty - hy * tx
    const dot = hx * tx + hy * ty
    // Positive cross means the target is clockwise from the heading, which is an angle increase.
    const slack = (Math.abs(dot) * (9 - skill)) >> 4
    if (cross > slack) bits |= INPUT.RIGHT
    else if (cross < -slack) bits |= INPUT.LEFT
    if (dot > 0 && Math.abs(cross) <= Math.abs(dot) >> 2) bits |= INPUT.FIRE
    // Thrust toward far targets now and then; back off from very close ones with the shield.
    if (bestDist > 300 * 300 && roll(8) < 2) bits |= INPUT.THRUST
    if (bestDist < 70 * 70 && roll(16) < skill) bits |= INPUT.SHIELD
    if (roll(64) === 0) bits |= INPUT.THRUST
    return bits
  }
}
