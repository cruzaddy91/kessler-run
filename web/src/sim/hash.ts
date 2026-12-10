// A stable 32-bit fingerprint of the game state, for replay verification.
//
// Intent: two implementations agree on a run when they agree on this hash at every checkpoint. The
// hash is FNV-1a (32-bit) over a fixed sequence of integers, each fed as 4 bytes, least significant
// byte first. The field order below is the contract with the Python port and the golden replays; it
// is documented in fixtures/replays/README.md. Events are derived output and are not hashed.

import type { State } from './state.ts'

const FNV_OFFSET = 0x811c9dc5
const FNV_PRIME = 0x01000193

/** Fold one 32-bit integer (any sign) into the running hash, low byte first. */
function mix(h: number, v: number): number {
  let x = v >>> 0
  for (let i = 0; i < 4; i++) {
    h = Math.imul(h ^ (x & 0xff), FNV_PRIME) >>> 0
    x >>>= 8
  }
  return h
}

/** The integers hashed for a state, in contract order. Exported so tests and docs can inspect it. */
export function hashFields(s: State): number[] {
  const out = [s.seed, s.tick, s.phase, s.rng, s.score, s.lives, s.wave, s.waveTimer, s.nextLife]
  const p = s.ship
  out.push(p.x, p.y, p.vx, p.vy, p.angle, p.alive, p.respawn, p.invuln, p.cooldown, p.shield, p.shieldCooldown, p.thrusting)
  out.push(s.bullets.length)
  for (const b of s.bullets) out.push(b.x, b.y, b.vx, b.vy, b.life)
  out.push(s.debris.length)
  for (const d of s.debris) out.push(d.x, d.y, d.vx, d.vy, d.angle, d.spin, d.size, d.shape)
  return out
}

export function hashState(s: State): number {
  let h = FNV_OFFSET
  for (const v of hashFields(s)) h = mix(h, v)
  return h
}

/** Hash as 8 lowercase hex digits, the form stored in fixtures. */
export function hashHex(h: number): string {
  return (h >>> 0).toString(16).padStart(8, '0')
}
