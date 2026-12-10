// Guard for ADR 0001: the simulation sources must stay free of anything that could make two runs
// disagree. This reads the source text, so a forbidden call fails CI even if no test exercises it.

import { describe, expect, it } from 'vitest'

const sources = import.meta.glob<string>(['./*.ts', '!./*.test.ts'], { eager: true, query: '?raw', import: 'default' })

const FORBIDDEN: [RegExp, string][] = [
  [/Math\.(sin|cos|tan|atan2?|sqrt|hypot|random|pow|exp|log)\b/, 'float math or unseeded randomness'],
  [/\b(Date|performance)\b/, 'wall clock'],
  [/\b(window|document|navigator|globalThis|self)\b/, 'host globals'],
  [/\b(setTimeout|setInterval|requestAnimationFrame)\b/, 'timers'],
  [/\bfrom '\.\.\/(?!rng\.ts')/, 'imports from outside sim (only ../rng.ts is allowed)'],
]

describe('simulation purity', () => {
  it('found the simulation sources', () => {
    expect(Object.keys(sources).length).toBeGreaterThanOrEqual(7)
  })

  for (const [path, text] of Object.entries(sources)) {
    it(`${path} uses only deterministic building blocks`, () => {
      // Comments may mention the forbidden names to explain why they are absent.
      const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
      for (const [pattern, why] of FORBIDDEN) expect(code, `${path}: ${why}`).not.toMatch(pattern)
    })
  }
})
