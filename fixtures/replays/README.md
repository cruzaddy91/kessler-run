# Golden replays

Recorded runs that every implementation of the simulation must reproduce exactly. The TypeScript
simulation in `web/src/sim/` checks them in `golden.test.ts`. The Python port (Phase 2) runs the same
files. If an implementation disagrees with any hash here, that implementation is wrong. See
[ADR 0001](../../docs/adr/0001-deterministic-simulation.md).

Regenerate with `npm run fixtures` from `web/`, and only when the rules change on purpose. The
generator uses integer math only, so it writes identical files on every machine.

## Files

| File | What it exercises |
| :-- | :-- |
| `pilot-steady.json` | Skilled scripted pilot for one minute, with aiming, splits, and a wave clear |
| `pilot-reckless-game-over.json` | Careless pilot through several waves to game over, then 60 ticks of drift |
| `input-mash.json` | Random held key combinations, shield, opposite turns pressed together |
| `idle-drift.json` | No input. Debris drifts into the parked ship until the game ends |
| `turn-and-burn.json` | Constant thrust, right turn, and fire, crossing the wrap seams at speed |

## Schema, version 1

An abridged example. The values are illustrative, not taken from a real file.

```json
{
  "schema": 1,
  "name": "pilot-steady",
  "description": "free text",
  "seed": 1,
  "ticks": 3600,
  "hashEvery": 60,
  "initialHash": "ca52283c",
  "final": { "score": 2500, "wave": 2, "lives": 3, "gameOver": false, "hash": "2bdc9591" },
  "checkpoints": [{ "tick": 60, "hash": "54311c81" }],
  "inputs": [[0, 12], [8, 3]]
}
```

| Field | Type | Meaning |
| :-- | :-- | :-- |
| `schema` | integer | Format version. Readers reject versions they do not know |
| `seed` | unsigned 32-bit integer | Passed to `createInitialState(seed)` |
| `ticks` | integer | Number of ticks simulated, equal to the decoded input length |
| `hashEvery` | integer | Spacing of `checkpoints` |
| `initialHash` | 8 hex digits | `hashState` of the initial state, before any tick |
| `final` | object | Score, wave, lives, game-over flag, and `hashState` after the last tick |
| `checkpoints` | array | `hashState` after tick `hashEvery`, `2 * hashEvery`, and so on |
| `inputs` | array of `[bits, count]` | Run-length encoded input, one entry per run of identical ticks |

## Input bits

| Bit | Value | Action |
| :-- | :-- | :-- |
| 0 | 1 | Turn left (angle decreases) |
| 1 | 2 | Turn right (angle increases) |
| 2 | 4 | Thrust |
| 3 | 8 | Fire |
| 4 | 16 | Shield |

Bits above 4 are masked off. Tick `n` (counting from 1) uses the `n`th decoded input value.

## The state hash

`hashState` is 32-bit FNV-1a (offset basis `0x811c9dc5`, prime `0x01000193`). Each value below is
taken as a 32-bit two's complement integer and fed as 4 bytes, least significant byte first, in this
exact order.

1. `seed, tick, phase, rng, score, lives, wave, waveTimer, nextLife`
2. Ship: `x, y, vx, vy, angle, alive, respawn, invuln, cooldown, shield, shieldCooldown, thrusting`
3. Bullet count, then for each bullet in order: `x, y, vx, vy, life`
4. Debris count, then for each piece in order: `x, y, vx, vy, angle, spin, size, shape`

Events are not hashed. Hashes are written as 8 lowercase hex digits.

## Numeric rules a port must mirror

- Positions and velocities are Q16.16 integers. Angles are binary angles where 65536 is one turn.
- Q16.16 multiply is `floor(a * b / 65536)`, which is `(a * b) >> 16` in Python.
- Drag rounds toward zero, so `damp(v, 6)` is `v - trunc(v / 64)`.
- Wrap is `v & (2**26 - 1)`; the field is 1024 units square.
- Randomness is mulberry32 (see `web/src/rng.ts`), drawn in the order `step.ts` documents.
- Sine and cosine come from the 1024-entry table in [`../trig/sin_q16_1024.json`](../trig/sin_q16_1024.json),
  indexed by `angle >> 6`. Cosine is the entry a quarter table (256 entries) ahead.
