import { createRng } from './rng'

export type Star = { x: number; y: number; size: 1 | 2; layer: 0 | 1 | 2 }

// Background starfield, generated from a seed so it is identical on every load and every device.
// Positions are in a fixed 1000 x 1000 virtual space; the renderer scales them to the canvas.
export const FIELD_SIZE = 1000

export function makeStars(seed: number, count: number): Star[] {
  const rng = createRng(seed)
  const stars: Star[] = []
  for (let i = 0; i < count; i++) {
    stars.push({
      x: rng.nextInt(FIELD_SIZE),
      y: rng.nextInt(FIELD_SIZE),
      size: rng.nextInt(10) === 0 ? 2 : 1,
      layer: rng.nextInt(3) as 0 | 1 | 2,
    })
  }
  return stars
}
