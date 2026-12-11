// The TypeScript simulation as an oracle for the Python port's property tests.
//
// Usage: node scripts/sim-oracle.mjs   (from web/, or any directory; paths resolve from this file)
//
// Intent. The golden fixtures cover five hand-picked runs. The Python port must also agree with the
// TypeScript simulation on runs nobody picked, so sim-py's Hypothesis tests generate random seeds and
// input logs, send each one here as one line of JSON, and compare the answer with their own replay.
// One long-lived process answers every request, so a test session pays Node's start-up cost once.
//
// Request, one JSON object per line: {"id": 1, "seed": 7, "inputs": [[bits, count], ...], "hashEvery": 60}
// Response, one JSON object per line: {"id": 1, "ticks", "score", "wave", "lives", "gameOver",
//   "initialHash", "finalHash", "hashes": {"<tick>": "<hex>"}} or {"id": 1, "error": "message"}

import { createInterface } from 'node:readline'
import { createInitialState, decodeRle, hashHex, hashState, replay } from '../src/sim/index.ts'

function answer(req) {
  const inputs = decodeRle(req.inputs)
  const r = replay(req.seed >>> 0, inputs)
  const hashes = {}
  const every = req.hashEvery | 0
  if (every > 0) for (let t = every; t <= r.ticks; t += every) hashes[t] = hashHex(r.hashes[t - 1])
  return {
    id: req.id,
    ticks: r.ticks,
    score: r.score,
    wave: r.state.wave,
    lives: r.state.lives,
    gameOver: r.gameOver,
    initialHash: hashHex(hashState(createInitialState(req.seed >>> 0))),
    finalHash: hashHex(r.finalHash),
    hashes,
  }
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })
rl.on('line', (line) => {
  if (!line.trim()) return
  let id = null
  try {
    const req = JSON.parse(line)
    id = req.id ?? null
    process.stdout.write(JSON.stringify(answer(req)) + '\n')
  } catch (err) {
    process.stdout.write(JSON.stringify({ id, error: String(err) }) + '\n')
  }
})
