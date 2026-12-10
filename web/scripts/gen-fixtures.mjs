// Generate the golden replays and the trig table fixture at the repo root.
//
// Usage (from web/): npm run fixtures
//
// Intent. The fixtures are the contract between the TypeScript simulation and the Python port in
// Phase 2 (ADR 0001). Each replay stores a seed and the input bits for every tick, plus the expected
// state hash every HASH_EVERY ticks and at the end. Inputs come from the integer-only scripted pilot
// or an integer input generator, so running this script on any machine writes identical files.
// Regenerate only on purpose, because a change here means the rules changed.
//
// Node runs the TypeScript sources directly (built-in type stripping, Node 22.18 or newer).

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  createInitialState,
  createPilot,
  encodeRle,
  hashHex,
  hashState,
  INPUT,
  PHASE,
  replay,
  SIN_TABLE,
  step,
} from '../src/sim/index.ts'
import { mulberry32 } from '../src/rng.ts'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const REPLAY_DIR = join(ROOT, 'fixtures', 'replays')
const TRIG_DIR = join(ROOT, 'fixtures', 'trig')
const SCHEMA_VERSION = 1
const HASH_EVERY = 60

/** Record a run by asking `source(state, tick)` for each tick's bits until `done(state)` is true. */
function record(seed, source, done) {
  let s = createInitialState(seed)
  const inputs = []
  while (!done(s)) {
    const bits = source(s) & 31
    inputs.push(bits)
    s = step(s, bits)
  }
  return inputs
}

/** Held, sticky random inputs, like a person mashing keys, but from an integer generator. */
function masher(seed) {
  let rng = seed >>> 0
  let bits = 0
  let left = 0
  return () => {
    if (left === 0) {
      let r = mulberry32(rng)
      rng = r.state
      bits = r.value & 31
      r = mulberry32(rng)
      rng = r.state
      left = 1 + (r.value % 45)
    }
    left -= 1
    return bits
  }
}

const runs = [
  {
    name: 'pilot-steady',
    description: 'Skilled scripted pilot for one minute, with aiming, splits, and a wave clear.',
    seed: 1,
    inputs: record(1, createPilot(113, 6), (s) => s.tick >= 3600),
  },
  {
    name: 'pilot-reckless-game-over',
    description: 'Careless pilot until game over, then one second of drift in the game-over phase.',
    seed: 0xc0ffee,
    inputs: (() => {
      const pilot = createPilot(202, 2)
      let over = -1
      return record(
        0xc0ffee,
        (s) => (s.phase === PHASE.PLAYING ? pilot(s) : 0),
        (s) => {
          if (s.phase === PHASE.GAME_OVER && over < 0) over = s.tick
          return (over >= 0 && s.tick >= over + 60) || s.tick >= 60000
        },
      )
    })(),
  },
  {
    name: 'input-mash',
    description: 'Random held key combinations, including shield and simultaneous turns.',
    seed: 2026,
    inputs: record(2026, masher(303), (s) => s.tick >= 2400),
  },
  {
    name: 'idle-drift',
    description: 'No input at all. Debris drifts into the parked ship until the game ends.',
    seed: 19,
    inputs: record(19, () => 0, (s) => s.tick >= 2400 || s.phase === PHASE.GAME_OVER),
  },
  {
    name: 'turn-and-burn',
    description: 'Constant thrust while turning right and firing, crossing the wrap seams at speed.',
    seed: 99,
    inputs: record(99, () => INPUT.THRUST | INPUT.RIGHT | INPUT.FIRE, (s) => s.tick >= 1200),
  },
]

/** JSON with each [bits, count] pair and each checkpoint on one line, so diffs stay readable. */
function format(obj) {
  return (
    JSON.stringify(obj, null, 2)
      .replace(/\[\s+(-?\d+),\s+(-?\d+)\s+\]/g, '[$1, $2]')
      .replace(/\{\s+"tick": (\d+),\s+"hash": "([0-9a-f]{8})"\s+\}/g, '{ "tick": $1, "hash": "$2" }') + '\n'
  )
}

mkdirSync(REPLAY_DIR, { recursive: true })
mkdirSync(TRIG_DIR, { recursive: true })

for (const run of runs) {
  const r = replay(run.seed, run.inputs)
  const checkpoints = []
  for (let t = HASH_EVERY; t <= r.ticks; t += HASH_EVERY) checkpoints.push({ tick: t, hash: hashHex(r.hashes[t - 1]) })
  const fixture = {
    schema: SCHEMA_VERSION,
    name: run.name,
    description: run.description,
    seed: run.seed,
    ticks: r.ticks,
    hashEvery: HASH_EVERY,
    initialHash: hashHex(hashState(createInitialState(run.seed))),
    final: {
      score: r.score,
      wave: r.state.wave,
      lives: r.state.lives,
      gameOver: r.gameOver,
      hash: hashHex(r.finalHash),
    },
    checkpoints,
    inputs: encodeRle(run.inputs),
  }
  writeFileSync(join(REPLAY_DIR, `${run.name}.json`), format(fixture))
  console.log(
    `${run.name}: ${r.ticks} ticks, score ${r.score}, wave ${r.state.wave}, lives ${r.state.lives}, ` +
      `game over ${r.gameOver}, ${fixture.inputs.length} input runs, final ${fixture.final.hash}`,
  )
}

writeFileSync(
  join(TRIG_DIR, 'sin_q16_1024.json'),
  JSON.stringify({ description: 'sin(2 pi i / 1024) in Q16.16, i = 0..1023', table: Array.from(SIN_TABLE) }) + '\n',
)
console.log('trig table: 1024 entries')
