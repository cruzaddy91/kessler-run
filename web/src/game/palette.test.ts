// The words drawn on the canvas (wave banner, its subtitle, score popups) must read at 4.5 to 1 in both
// themes, over the open field and over the planet. e2e/theme.spec.ts measures the page's own text; it
// cannot see inside the canvas, so the palettes are checked here.

import { describe, expect, it } from 'vitest'
import { DARK, LIGHT, type Palette } from './render.ts'

type Rgb = [number, number, number]

const PLANET_ALPHA = 0.55 // the planet's opacity in drawField

function parse(c: string): { rgb: Rgb; a: number } {
  if (c.startsWith('#')) return { rgb: [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) as Rgb, a: 1 }
  const n = c.match(/[\d.]+/g)!.map(Number)
  return { rgb: [n[0]!, n[1]!, n[2]!], a: n[3] ?? 1 }
}

const blend = (top: Rgb, a: number, under: Rgb): Rgb => top.map((v, i) => v * a + under[i]! * (1 - a)) as Rgb

function luminance(c: Rgb): number {
  const [r, g, b] = c.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi! + 0.05) / (lo! + 0.05)
}

describe.each<[string, Palette]>([['dark', DARK], ['light', LIGHT]])('%s canvas palette', (_name, p) => {
  const f = parse(p.field)
  const field = blend(f.rgb, f.a, parse(p.bg).rgb)
  const planet = blend(parse(p.planet).rgb, PLANET_ALPHA, field)

  it.each(['amber', 'debris'] as const)('%s text is readable over the field and the planet', (key) => {
    expect(contrast(parse(p[key]).rgb, field)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(parse(p[key]).rgb, planet)).toBeGreaterThanOrEqual(4.5)
  })
})
