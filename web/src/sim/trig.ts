// Integer sine and cosine from a lookup table (ADR 0001).
//
// Intent. Math.sin can differ in the last bit between engines and languages, so the simulation never
// calls it. Instead this module builds a 1024-entry Q16.16 sine table once, at load, with BigInt
// arithmetic only (a Taylor series over a 45-digit constant for pi). BigInt math is exact, so every
// engine builds the identical table. The table is also written to fixtures/trig for the Python port,
// and a unit test pins its checksum.
//
// Angles are binary angles, where one full turn is 65536, so an angle is a Q16.16 count of turns with the
// whole-turn part masked off. 0 points along +x, and because screen y grows downward, increasing the
// angle turns clockwise on screen. The table index is the top 10 bits of the angle.

export const ANGLE_BITS = 16
export const FULL_TURN = 1 << ANGLE_BITS
export const ANGLE_MASK = FULL_TURN - 1
export const TABLE_BITS = 10
export const TABLE_SIZE = 1 << TABLE_BITS
const QUARTER = TABLE_SIZE >> 2
const INDEX_SHIFT = ANGLE_BITS - TABLE_BITS

// pi with 45 decimal places, scaled by 10^45.
const SCALE = 10n ** 45n
const PI_SCALED = 3141592653589793238462643383279502884197169399n

/** sin(2 * pi * i / TABLE_SIZE) for i in [0, QUARTER], rounded to Q16.16, integer math only. */
function quarterSine(i: number): number {
  const theta = (PI_SCALED * BigInt(i) * 2n) / BigInt(TABLE_SIZE)
  const theta2 = (theta * theta) / SCALE
  let term = theta
  let sum = theta
  // Each Taylor term is the previous one times -theta^2 / ((2k)(2k + 1)). BigInt division truncates
  // toward zero; the error stays near 10^-40, far below the 2^-16 the result keeps.
  for (let k = 1n; term !== 0n; k++) {
    term = -((term * theta2) / SCALE) / (2n * k * (2n * k + 1n))
    sum += term
  }
  // Round half up to Q16.16. The sum is never negative in the first quarter.
  return Number((sum * 65536n * 2n + SCALE) / (2n * SCALE))
}

function buildTable(): Int32Array {
  const quarter: number[] = []
  for (let i = 0; i <= QUARTER; i++) quarter.push(quarterSine(i))
  const table = new Int32Array(TABLE_SIZE)
  for (let i = 0; i < TABLE_SIZE; i++) {
    // Fold every quadrant onto the first one using the sine symmetries.
    const q = i >> 8
    const r = i & (QUARTER - 1)
    const v = q === 0 ? quarter[r]! : q === 1 ? quarter[QUARTER - r]! : q === 2 ? -quarter[r]! : -quarter[QUARTER - r]!
    table[i] = v
  }
  return table
}

/** The Q16.16 sine table, 1024 entries over one turn. Read only by convention. */
export const SIN_TABLE: Int32Array = buildTable()

/** Sine of a binary angle, Q16.16 in [-65536, 65536]. */
export function sin(angle: number): number {
  return SIN_TABLE[(angle >> INDEX_SHIFT) & (TABLE_SIZE - 1)]!
}

/** Cosine of a binary angle, Q16.16 in [-65536, 65536]. */
export function cos(angle: number): number {
  return SIN_TABLE[((angle >> INDEX_SHIFT) + QUARTER) & (TABLE_SIZE - 1)]!
}

/** Normalize any integer angle into [0, FULL_TURN). */
export function normAngle(angle: number): number {
  return angle & ANGLE_MASK
}
