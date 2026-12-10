// Q16.16 fixed-point helpers for the deterministic simulation (ADR 0001).
//
// Intent. Every number in the game state is an integer that fits in 32 bits. A Q16.16 value stores
// a real number times 65536, so 1.5 units is 98304. Integer add and subtract are exact on every
// engine and in Python, so the only care needed is multiplication (the product of two Q16.16 values
// has 32 fraction bits and can exceed 32 bits) and shifts of negative numbers (which floor).
//
// The Python port must mirror these rules exactly.
//   - fxMul floors (a * b) / 65536, the same as Python's (a * b) >> 16.
//   - truncShift rounds toward zero, so damping is symmetric for positive and negative values.
//   - wrap masks with (2^26 - 1); for negative numbers this equals a true modulo in both languages.

export const FRAC_BITS = 16
/** 1.0 in Q16.16. */
export const ONE = 1 << FRAC_BITS

/** Whole units to Q16.16. Only for integer inputs, so no rounding is involved. */
export function fx(units: number): number {
  return (units * ONE) | 0
}

/**
 * Q16.16 multiply. The callers keep |a * b| below 2^53, where a JavaScript number is still an exact
 * integer, so the product is exact and the division by a power of two is exact too. Math.floor then
 * matches an arithmetic right shift by 16, and `| 0` returns a 32-bit integer.
 */
export function fxMul(a: number, b: number): number {
  return Math.floor((a * b) / ONE) | 0
}

/** Shift right, rounding toward zero instead of toward minus infinity. */
export function truncShift(v: number, shift: number): number {
  // `| 0` turns a negative zero into a plain zero so no -0 ever reaches the state.
  return v < 0 ? -(-v >> shift) | 0 : v >> shift
}

/** Drag removes 1 / 2^shift of the value, symmetric around zero so motion settles to exactly 0. */
export function damp(v: number, shift: number): number {
  return v - truncShift(v, shift)
}

/** Q16.16 to a float. Rendering only; the simulation never calls this. */
export function toFloat(v: number): number {
  return v / ONE
}

// --- The field ------------------------------------------------------------------------------------
// A power-of-two square, so wrap-around is a single bit mask. 1024 units is 2^26 in Q16.16, far
// inside the 32-bit range, and the largest squared distance (2 * 2^50) is still an exact double.

export const FIELD_UNITS = 1024
export const FIELD = FIELD_UNITS << FRAC_BITS
export const FIELD_MASK = FIELD - 1
export const HALF_FIELD = FIELD >> 1

/** Wrap a position into [0, FIELD). */
export function wrap(v: number): number {
  return v & FIELD_MASK
}

/** Shortest signed difference on the torus, in [-FIELD / 2, FIELD / 2). */
export function wrapDelta(d: number): number {
  return ((d + HALF_FIELD) & FIELD_MASK) - HALF_FIELD
}

/** True when two points on the torus are closer than r (all Q16.16). Exact integer comparison. */
export function within(ax: number, ay: number, bx: number, by: number, r: number): boolean {
  const dx = wrapDelta(ax - bx)
  const dy = wrapDelta(ay - by)
  return dx * dx + dy * dy < r * r
}
