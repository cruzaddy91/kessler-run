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

export function createRng(seed: number): Rng {
  let state = seed >>> 0

  function nextU32(): number {
    // Advance the state by a fixed odd constant (Weyl sequence), then scramble it.
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return (t ^ (t >>> 14)) >>> 0
  }

  function nextInt(bound: number): number {
    if (!Number.isInteger(bound) || bound <= 0) {
      throw new RangeError(`bound must be a positive integer, got ${bound}`)
    }
    return nextU32() % bound
  }

  return { nextU32, nextInt }
}
