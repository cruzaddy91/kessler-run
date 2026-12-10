import { describe, expect, it } from 'vitest'
import { ONE } from './fixed.ts'
import { cos, FULL_TURN, normAngle, sin, SIN_TABLE, TABLE_SIZE } from './trig.ts'

function checksum(table: Int32Array): number {
  let h = 0x811c9dc5
  for (const v of table) h = Math.imul(h ^ (v >>> 0), 0x01000193) >>> 0
  return h
}

describe('integer sine table', () => {
  it('has the cardinal values exactly', () => {
    expect(SIN_TABLE.length).toBe(TABLE_SIZE)
    expect([SIN_TABLE[0], SIN_TABLE[256], SIN_TABLE[512], SIN_TABLE[768]]).toEqual([0, ONE, 0, -ONE])
  })

  it('equals correctly rounded sine at every entry', () => {
    // Math.sin is allowed here because this is a test, not the simulation.
    for (let i = 0; i < TABLE_SIZE; i++) {
      const expected = Math.round(Math.sin((2 * Math.PI * i) / TABLE_SIZE) * ONE)
      expect(Math.abs(SIN_TABLE[i]! - expected)).toBeLessThanOrEqual(1)
    }
  })

  it('is odd-symmetric', () => {
    for (let i = 1; i < TABLE_SIZE; i++) expect(SIN_TABLE[TABLE_SIZE - i]).toBe(-SIN_TABLE[i]! | 0)
  })

  it('matches the pinned checksum the Python port must reproduce', () => {
    expect(checksum(SIN_TABLE)).toMatchInlineSnapshot(`1782092213`)
  })
})

describe('sin and cos of binary angles', () => {
  it('cos is sin shifted a quarter turn', () => {
    for (let a = 0; a < FULL_TURN; a += 97) expect(cos(a)).toBe(sin(normAngle(a + FULL_TURN / 4)))
  })

  it('keeps sin^2 + cos^2 within rounding of one', () => {
    for (let a = 0; a < FULL_TURN; a += 64) {
      const s = sin(a) / ONE
      const c = cos(a) / ONE
      expect(Math.abs(s * s + c * c - 1)).toBeLessThan(1e-4)
    }
  })

  it('normalizes negative and oversized angles', () => {
    expect(normAngle(-1)).toBe(FULL_TURN - 1)
    expect(normAngle(FULL_TURN + 5)).toBe(5)
    expect(sin(-FULL_TURN / 4)).toBe(-ONE)
  })
})
