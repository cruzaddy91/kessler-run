import './style.css'
import { FIELD_SIZE, makeStars } from './stars'

// Phase 0 "hello canvas": a seeded, slowly drifting starfield that proves the build, the deploy, and
// the render loop. The game loop proper (fixed timestep in a Web Worker) arrives in Phase 1.

const STAR_SEED = 2026
const stars = makeStars(STAR_SEED, 260)
const LAYER_SPEED = [4, 9, 18] // virtual units per second, far to near
const LAYER_ALPHA = [0.35, 0.6, 0.95]

const canvas = document.querySelector<HTMLCanvasElement>('#field')
const ctx = canvas?.getContext('2d')
if (!canvas || !ctx) throw new Error('canvas 2d context unavailable')

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')

// Match the backing store to device pixels so lines stay sharp on high-density screens.
function resize(): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  canvas!.width = Math.round(window.innerWidth * dpr)
  canvas!.height = Math.round(window.innerHeight * dpr)
}

function draw(timeMs: number): void {
  const w = canvas!.width
  const h = canvas!.height
  const scale = Math.max(w, h) / FIELD_SIZE
  const t = reducedMotion.matches ? 0 : timeMs / 1000

  ctx!.fillStyle = '#05070d'
  ctx!.fillRect(0, 0, w, h)
  for (const s of stars) {
    // Wrap each layer independently so the field drifts with parallax and never runs out.
    const y = (s.y + t * LAYER_SPEED[s.layer]!) % FIELD_SIZE
    ctx!.globalAlpha = LAYER_ALPHA[s.layer]!
    ctx!.fillStyle = '#e8ecf5'
    ctx!.fillRect(s.x * scale, y * scale, s.size * scale, s.size * scale)
  }
  ctx!.globalAlpha = 1
  requestAnimationFrame(draw)
}

window.addEventListener('resize', resize)
resize()
requestAnimationFrame(draw)
