// Seeded pseudo-random number generator (mulberry32).
//
// Intent: every random choice in the game comes from a seed, so a run can be replayed exactly, in the
// browser and later on the server. Math.random() cannot be seeded, so it is never used for game state.
// All arithmetic is 32-bit integer math (Math.imul and >>> 0), which every JavaScript engine and the
// Python port compute identically. No floating point touches the state.

export type Rng = {
  /** Next unsigned 32-bit integer. */
  nextU32(): number
  /** Integer in [0, bound). */
  nextInt(bound: number): number
}

/** The Weyl increment added to the state before each output. */
const WEYL = 0x6d2b79f5

/**
 * One pure mulberry32 step. Takes the current unsigned 32-bit state and returns the next state and
 * the output drawn from it. The simulation keeps the state as a plain field so it can be cloned and
 * hashed; createRng below wraps the same step in a closure for code that does not need that.
 */
export function mulberry32(state: number): { state: number; value: number } {
  // Advance the state by a fixed odd constant (Weyl sequence), then scramble it.
  const next = (state + WEYL) >>> 0
  let t = next
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return { state: next, value: (t ^ (t >>> 14)) >>> 0 }
}

export function createRng(seed: number): Rng {
  let state = seed >>> 0

  function nextU32(): number {
    const r = mulberry32(state)
    state = r.state
    return r.value
  }

  function nextInt(bound: number): number {
    if (!Number.isInteger(bound) || bound <= 0) {
      throw new RangeError(`bound must be a positive integer, got ${bound}`)
    }
    return nextU32() % bound
  }

  return { nextU32, nextInt }
}
