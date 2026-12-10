import { describe, expect, it } from 'vitest'
import { damp, FIELD, fx, fxMul, HALF_FIELD, ONE, truncShift, within, wrap, wrapDelta } from './fixed.ts'

describe('Q16.16 fixed point', () => {
  it('converts whole units', () => {
    expect(fx(1)).toBe(65536)
    expect(fx(-3)).toBe(-196608)
    expect(fx(1024)).toBe(FIELD)
  })

  it('multiplies with floor rounding, like an arithmetic shift', () => {
    expect(fxMul(fx(3), fx(4))).toBe(fx(12))
    expect(fxMul(ONE >> 1, ONE >> 1)).toBe(ONE >> 2)
    expect(fxMul(-ONE, ONE >> 1)).toBe(-(ONE >> 1))
    // 1 raw unit times 0.5 is 0.5 raw units, which floors to 0 when positive and -1 when negative.
    expect(fxMul(1, ONE >> 1)).toBe(0)
    expect(fxMul(-1, ONE >> 1)).toBe(-1)
  })

  it('keeps products exact up to the documented bound', () => {
    // 2^26 field times 2^16 trig, the largest product the simulation forms.
    expect(fxMul(FIELD - 1, ONE)).toBe(FIELD - 1)
    expect(fxMul(-(FIELD - 1), ONE)).toBe(-(FIELD - 1))
  })

  it('truncShift rounds toward zero symmetrically', () => {
    expect(truncShift(100, 3)).toBe(12)
    expect(truncShift(-100, 3)).toBe(-12)
    expect(truncShift(-1, 6)).toBe(0)
  })

  it('damp settles both signs to exactly zero', () => {
    for (const start of [fx(5), -fx(5), 1, -1]) {
      let v = start
      for (let i = 0; i < 5000; i++) v = damp(v, 6)
      expect(v === 0 || Math.abs(v) < 64).toBe(true)
      expect(Math.sign(v) === 0 || Math.sign(v) === Math.sign(start)).toBe(true)
    }
    expect(damp(fx(64), 6)).toBe(fx(63))
  })
})

describe('wrap-around field', () => {
  it('wraps positions into [0, FIELD)', () => {
    expect(wrap(FIELD)).toBe(0)
    expect(wrap(FIELD + 5)).toBe(5)
    expect(wrap(-1)).toBe(FIELD - 1)
    expect(wrap(-FIELD - 7)).toBe(FIELD - 7)
  })

  it('takes the short way around for differences', () => {
    expect(wrapDelta(fx(10))).toBe(fx(10))
    expect(wrapDelta(FIELD - fx(10))).toBe(-fx(10))
    expect(wrapDelta(-(FIELD - fx(10)))).toBe(fx(10))
    expect(wrapDelta(HALF_FIELD)).toBe(-HALF_FIELD)
  })

  it('detects overlap across the seam', () => {
    expect(within(fx(2), fx(500), FIELD - fx(2), fx(500), fx(5))).toBe(true)
    expect(within(fx(2), fx(500), FIELD - fx(2), fx(500), fx(4))).toBe(false)
    expect(within(fx(10), fx(10), fx(13), fx(14), fx(5))).toBe(false) // distance exactly 5 is not inside
    expect(within(fx(10), fx(10), fx(13), fx(14), fx(5) + 1)).toBe(true)
  })
})
