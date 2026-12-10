// Debris outlines, drawn from each piece's shape seed.
//
// Intent: debris should read as wreckage (torn hull plates, panel fragments), not as rocks. Each piece
// carries a 32-bit shape seed in the simulation; the renderer turns it into an angular polygon with
// parallel plating lines. The outline is cosmetic, so it is built with plain floats and cached. The
// simulation collides on the size class radius only.

import { createRng } from '../rng.ts'

export type Outline = {
  /** Polygon points on a unit circle scale, (x, y) pairs. */
  points: number[]
  /** Interior seam segments, (x1, y1, x2, y2) groups. */
  seams: number[]
}

const cache = new Map<number, Outline>()

export function outline(shape: number): Outline {
  const hit = cache.get(shape)
  if (hit) return hit
  const rng = createRng(shape)
  const unit = (): number => rng.nextU32() / 0x100000000
  // Few vertices and hard notches give torn, angular plates rather than rounded rocks.
  const n = 5 + rng.nextInt(4)
  const points: number[] = []
  for (let i = 0; i < n; i++) {
    const a = ((i + unit() * 0.6) / n) * Math.PI * 2
    const notch = rng.nextInt(3) === 0 ? 0.5 : 0.82
    const r = notch + unit() * (1 - notch)
    points.push(Math.cos(a) * r, Math.sin(a) * r)
  }
  // Two or three parallel lines across the piece read as hull plating or a torn solar panel.
  const seams: number[] = []
  const lines = 2 + rng.nextInt(2)
  const tilt = unit() * Math.PI
  const ux = Math.cos(tilt)
  const uy = Math.sin(tilt)
  for (let k = 0; k < lines; k++) {
    const off = (k - (lines - 1) / 2) * 0.28
    const half = 0.5 - Math.abs(off) * 0.6
    const cx = -uy * off
    const cy = ux * off
    seams.push(cx - ux * half, cy - uy * half, cx + ux * half, cy + uy * half)
  }
  const result = { points, seams }
  if (cache.size > 512) cache.clear()
  cache.set(shape, result)
  return result
}
