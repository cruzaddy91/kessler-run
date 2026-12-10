import { describe, expect, it } from 'vitest'
import { createRng } from './rng'
import { FIELD_SIZE, makeStars } from './stars'

describe('createRng', () => {
  it('is deterministic for a seed', () => {
    const a = createRng(42)
    const b = createRng(42)
    const seqA = Array.from({ length: 100 }, () => a.nextU32())
    const seqB = Array.from({ length: 100 }, () => b.nextU32())
    expect(seqA).toEqual(seqB)
  })

  it('matches the golden sequence the Python port must reproduce', () => {
    // Pinned values. If these change, every recorded replay breaks, so change them only on purpose.
    const rng = createRng(1)
    expect([rng.nextU32(), rng.nextU32(), rng.nextU32()]).toMatchInlineSnapshot(`
      [
        2693262067,
        11749833,
        2265367787,
      ]
    `)
  })

  it('stays in unsigned 32-bit range', () => {
    const rng = createRng(0xdeadbeef)
    for (let i = 0; i < 10_000; i++) {
      const v = rng.nextU32()
      expect(Number.isInteger(v) && v >= 0 && v <= 0xffffffff).toBe(true)
    }
  })

  it('rejects a bad bound', () => {
    expect(() => createRng(1).nextInt(0)).toThrow(RangeError)
    expect(() => createRng(1).nextInt(1.5)).toThrow(RangeError)
  })
})

describe('makeStars', () => {
  it('keeps every star inside the field', () => {
    for (const s of makeStars(7, 500)) {
      expect(s.x).toBeGreaterThanOrEqual(0)
      expect(s.x).toBeLessThan(FIELD_SIZE)
      expect(s.y).toBeGreaterThanOrEqual(0)
      expect(s.y).toBeLessThan(FIELD_SIZE)
    }
  })

  it('is the same field on every load', () => {
    expect(makeStars(7, 50)).toEqual(makeStars(7, 50))
  })
})
