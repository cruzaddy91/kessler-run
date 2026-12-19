// The AI pilot's observation, the TypeScript twin of ai/src/kessler_ai/observe.py (ADR 0008).
//
// Intent. The trained policy only works if it sees exactly what it saw in training, so this builds
// the same 87 numbers in the same order with the same arithmetic: integer sine table, float64
// products and divisions, clip to [-1, 1], then round to float32 (Math.fround, like numpy's astype).
// Every expression mirrors the Python one term for term, because reordering a float sum can change
// the last bit. fixtures/ai/pilot-v1-contract.json checks the two builders agree bit for bit.

import {
  FIRE_COOLDOWN,
  HALF_FIELD,
  INVULN_TICKS,
  MAX_BULLETS,
  MAX_DEBRIS,
  MAX_LIVES,
  ONE,
  RESPAWN_TICKS,
  SHIELD_RECHARGE_TICKS,
  SHIELD_TICKS,
  WAVE_DELAY_TICKS,
  cos,
  fx,
  sin,
  type State,
  wrapDelta,
} from '../sim/index.ts'

export const NEAREST = 8
export const SHIP_FEATURES = 15
export const DEBRIS_FEATURES = 9
export const OBS_SIZE = SHIP_FEATURES + NEAREST * DEBRIS_FEATURES

const POS_SCALE = HALF_FIELD
const DIST_SCALE = HALF_FIELD * 1.4143
const VEL_SCALE = fx(8)
const WAVE_CAP = 20

const clip = (v: number): number => (v < -1 ? -1 : v > 1 ? 1 : v)

/** The observation for state `s`, written into `out` (allocated when omitted). */
export function observe(s: State, out: Float32Array = new Float32Array(OBS_SIZE)): Float32Array {
  const ship = s.ship
  const c = cos(ship.angle) / ONE
  const n = sin(ship.angle) / ONE
  const raw = [
    c,
    n,
    (ship.vx * c + ship.vy * n) / VEL_SCALE,
    (-ship.vx * n + ship.vy * c) / VEL_SCALE,
    ship.alive,
    ship.invuln / INVULN_TICKS,
    ship.cooldown / FIRE_COOLDOWN,
    ship.shield / SHIELD_TICKS,
    ship.shieldCooldown / (SHIELD_TICKS + SHIELD_RECHARGE_TICKS),
    Math.max(ship.respawn, 0) / RESPAWN_TICKS,
    s.bullets.length / MAX_BULLETS,
    s.lives / MAX_LIVES,
    Math.min(s.wave, WAVE_CAP) / WAVE_CAP,
    s.debris.length / MAX_DEBRIS,
    s.waveTimer / WAVE_DELAY_TICKS,
  ]
  out.fill(0)
  for (let i = 0; i < SHIP_FEATURES; i++) out[i] = Math.fround(clip(raw[i]!))

  // Nearest first by exact integer squared distance (below 2^53, so exact in a double), ties in
  // simulation order. Offsets are wrapped, so a piece just across an edge counts as close.
  const near = s.debris.map((d, i) => {
    const dx = wrapDelta(d.x - ship.x)
    const dy = wrapDelta(d.y - ship.y)
    return { dist2: dx * dx + dy * dy, i, dx, dy, d }
  })
  near.sort((a, b) => a.dist2 - b.dist2 || a.i - b.i)

  let base = SHIP_FEATURES
  for (const { dist2, dx, dy, d } of near.slice(0, NEAREST)) {
    const rvx = d.vx - ship.vx
    const rvy = d.vy - ship.vy
    const row = [
      1,
      (dx * c + dy * n) / POS_SCALE,
      (-dx * n + dy * c) / POS_SCALE,
      Math.sqrt(dist2) / DIST_SCALE,
      (rvx * c + rvy * n) / VEL_SCALE,
      (-rvx * n + rvy * c) / VEL_SCALE,
      d.size === 0 ? 1 : 0,
      d.size === 1 ? 1 : 0,
      d.size === 2 ? 1 : 0,
    ]
    for (let k = 0; k < DEBRIS_FEATURES; k++) out[base + k] = Math.fround(clip(row[k]!))
    base += DEBRIS_FEATURES
  }
  return out
}
