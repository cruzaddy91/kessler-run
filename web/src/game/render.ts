// Canvas renderer. Reads simulation snapshots and never writes them (ADR 0001).
//
// Intent. The simulation only knows integer positions at 60 Hz ticks. The screen refreshes at its own
// rate, so each frame draws every object part of the way through the current tick. Motion within a
// tick is linear (position += velocity), so the in-between position is the current position minus the
// remaining fraction of one velocity step. Objects near an edge are also drawn on the opposite side so
// wrap-around looks continuous.

import { makeStars, FIELD_SIZE as STAR_SPACE } from '../stars.ts'
import { FIELD_UNITS, PHASE, type Ship, type State, toFloat } from '../sim/index.ts'
import type { Effects } from './effects.ts'
import type { GhostView } from './protocol.ts'
import { outline } from './shapes.ts'

export const DARK = {
  bg: '#05070d',
  field: 'rgba(5, 9, 20, 0.55)',
  amber: '#f2a541',
  amberDim: 'rgba(242, 165, 65, 0.16)',
  flame: '#ffd59a',
  debris: '#b3c2d9',
  debrisFill: 'rgba(12, 18, 32, 0.85)',
  seam: '#5f6f8a',
  star: '#e8ecf5',
  planet: '#0b1838',
  limb: '#2c5597',
  spark: '#d7e0ee',
  ghost: '#8fd3ff',
  ghostAlpha: 0.42,
}

export type Palette = typeof DARK

/** The canvas side of the light theme in style.css: dark ink on a pale sky, same hues. */
export const LIGHT: Palette = {
  bg: '#f3f5fa',
  field: 'rgba(255, 255, 255, 0.6)',
  amber: '#8f4700',
  amberDim: 'rgba(143, 71, 0, 0.3)',
  flame: '#c45f00',
  debris: '#36425a',
  debrisFill: 'rgba(222, 228, 239, 0.9)',
  seam: '#6d7a93',
  star: '#8d99b3',
  planet: '#c3d6f2',
  limb: '#3f74bd',
  spark: '#4a5874',
  ghost: '#0b5c8f',
  ghostAlpha: 0.6,
}

const TAU = Math.PI * 2
const FONT = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace'
const STAR_LAYER_SPEED = [4, 9, 18]
const STAR_LAYER_ALPHA = [0.35, 0.6, 0.95]
const DEBRIS_RADIUS_UNITS = [12, 24, 44]
const stars = makeStars(2026, 260)

/** Where the square field sits on screen, in CSS pixels. */
export type Layout = { w: number; h: number; dpr: number; x: number; y: number; size: number }

export type View = {
  state: State | null
  prevShipAngle: number
  /** The ghost's tug in a ghost race, drawn translucent under the player's. */
  ghost: GhostView | null
  /** Fraction of the current tick that has elapsed, in [0, 1]. */
  alpha: number
  /** Seconds since page load, for cosmetic animation only. */
  time: number
  reducedMotion: boolean
  /** True on the title screen, where the demo plays dimmed behind the menu. */
  demo: boolean
}

/** Largest square that fits between the HUD and any reserved space for touch controls. */
export function computeLayout(w: number, h: number, dpr: number, top: number, bottom: number): Layout {
  const pad = 8
  const availW = Math.max(120, w - pad * 2)
  const availH = Math.max(120, h - top - bottom - pad * 2)
  const size = Math.floor(Math.min(availW, availH))
  return { w, h, dpr, x: Math.floor((w - size) / 2), y: Math.floor(top + pad + (availH - size) / 2), size }
}

/** Shortest signed angle step between two binary angles, in binary-angle units. */
function angleStep(from: number, to: number): number {
  return ((to - from + 32768) & 65535) - 32768
}

const toRad = (binaryAngle: number): number => (binaryAngle / 65536) * TAU
const mod = (v: number, m: number): number => ((v % m) + m) % m

export class Renderer {
  private readonly canvas: HTMLCanvasElement
  private readonly ctx: CanvasRenderingContext2D
  private colors: Palette = DARK
  private layout: Layout = { w: 1, h: 1, dpr: 1, x: 0, y: 0, size: 1 }

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('canvas 2d context unavailable')
    this.ctx = ctx
  }

  get current(): Layout {
    return this.layout
  }

  setTheme(light: boolean): void {
    this.colors = light ? LIGHT : DARK
  }

  resize(layout: Layout): void {
    this.layout = layout
    this.canvas.width = Math.round(layout.w * layout.dpr)
    this.canvas.height = Math.round(layout.h * layout.dpr)
  }

  draw(view: View, fx: Effects): void {
    const { ctx } = this
    const L = this.layout
    ctx.setTransform(L.dpr, 0, 0, L.dpr, 0, 0)
    ctx.fillStyle = this.colors.bg
    ctx.fillRect(0, 0, L.w, L.h)
    this.drawStars(view)

    const k = L.size / FIELD_UNITS
    const shakeX = fx.shake > 0 ? (Math.random() - 0.5) * fx.shake : 0
    const shakeY = fx.shake > 0 ? (Math.random() - 0.5) * fx.shake : 0
    ctx.save()
    ctx.translate(L.x + shakeX, L.y + shakeY)
    ctx.scale(k, k)
    const px = 1 / k // one CSS pixel in field units
    this.drawFieldBackdrop(px)
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, FIELD_UNITS, FIELD_UNITS)
    ctx.clip()
    ctx.globalAlpha = view.demo ? 0.55 : 1
    if (view.state) {
      this.drawDebris(view, px)
      this.drawBullets(view, px)
      this.drawGhost(view, px)
      this.drawShip(view, px)
    }
    this.drawSparks(fx, px)
    ctx.globalAlpha = 1
    if (fx.banner && !view.demo) this.drawBanner(fx, px)
    ctx.restore()
    this.drawFrame(px)
    ctx.restore()
  }

  private drawStars(view: View): void {
    const { ctx } = this
    const L = this.layout
    const scale = Math.max(L.w, L.h) / STAR_SPACE
    const speed = view.reducedMotion ? 0.15 : 1
    for (const s of stars) {
      const y = mod(s.y + view.time * STAR_LAYER_SPEED[s.layer]! * speed, STAR_SPACE)
      ctx.globalAlpha = STAR_LAYER_ALPHA[s.layer]! * (view.reducedMotion ? 0.7 : 1)
      ctx.fillStyle = this.colors.star
      ctx.fillRect(s.x * scale, y * scale, s.size, s.size)
    }
    ctx.globalAlpha = 1
  }

  /** A dim planet limb along the bottom of the field, the low orbit the tug works in. */
  private drawFieldBackdrop(px: number): void {
    const { ctx } = this
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, FIELD_UNITS, FIELD_UNITS)
    ctx.clip()
    ctx.fillStyle = this.colors.field
    ctx.fillRect(0, 0, FIELD_UNITS, FIELD_UNITS)
    const cx = FIELD_UNITS / 2
    const cy = FIELD_UNITS + 1500
    const r = 1640
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, TAU)
    ctx.fillStyle = this.colors.planet
    ctx.globalAlpha = 0.55
    ctx.fill()
    ctx.globalAlpha = 0.18
    ctx.lineWidth = 14 * px
    ctx.strokeStyle = this.colors.limb
    ctx.beginPath()
    ctx.arc(cx, cy, r + 6 * px, 0, TAU)
    ctx.stroke()
    ctx.globalAlpha = 0.7
    ctx.lineWidth = 1.2 * px
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, TAU)
    ctx.stroke()
    ctx.globalAlpha = 1
    ctx.restore()
  }

  /** Thin frame with amber corner brackets, so the wrap edges are visible. */
  private drawFrame(px: number): void {
    const { ctx } = this
    const F = FIELD_UNITS
    ctx.lineWidth = px
    ctx.strokeStyle = this.colors.amberDim
    ctx.strokeRect(0, 0, F, F)
    const c = 26 * px + 10
    ctx.strokeStyle = this.colors.amber
    ctx.globalAlpha = 0.75
    ctx.lineWidth = 1.5 * px
    ctx.beginPath()
    for (const [x, y, dx, dy] of [
      [0, 0, 1, 1],
      [F, 0, -1, 1],
      [0, F, 1, -1],
      [F, F, -1, -1],
    ] as const) {
      ctx.moveTo(x + dx * c, y)
      ctx.lineTo(x, y)
      ctx.lineTo(x, y + dy * c)
    }
    ctx.stroke()
    ctx.globalAlpha = 1
  }

  /** Call `draw` at (x, y) and at each wrapped copy that could be visible. */
  private wrapped(x: number, y: number, r: number, draw: (x: number, y: number) => void): void {
    const F = FIELD_UNITS
    const xs = [x]
    const ys = [y]
    if (x < r) xs.push(x + F)
    else if (x > F - r) xs.push(x - F)
    if (y < r) ys.push(y + F)
    else if (y > F - r) ys.push(y - F)
    for (const wx of xs) for (const wy of ys) draw(wx, wy)
  }

  private drawDebris(view: View, px: number): void {
    const { ctx } = this
    const rest = 1 - view.alpha
    ctx.lineJoin = 'round'
    for (const d of view.state!.debris) {
      const x = mod(toFloat(d.x) - toFloat(d.vx) * rest, FIELD_UNITS)
      const y = mod(toFloat(d.y) - toFloat(d.vy) * rest, FIELD_UNITS)
      const a = toRad(d.angle - d.spin * rest)
      const r = DEBRIS_RADIUS_UNITS[d.size]!
      const o = outline(d.shape)
      this.wrapped(x, y, r + 2, (wx, wy) => {
        ctx.save()
        ctx.translate(wx, wy)
        ctx.rotate(a)
        ctx.scale(r, r)
        ctx.lineWidth = (1.3 * px) / r
        ctx.beginPath()
        for (let i = 0; i < o.points.length; i += 2) {
          if (i === 0) ctx.moveTo(o.points[i]!, o.points[i + 1]!)
          else ctx.lineTo(o.points[i]!, o.points[i + 1]!)
        }
        ctx.closePath()
        ctx.fillStyle = this.colors.debrisFill
        ctx.fill()
        ctx.strokeStyle = this.colors.debris
        ctx.stroke()
        ctx.beginPath()
        for (let i = 0; i < o.seams.length; i += 4) {
          ctx.moveTo(o.seams[i]!, o.seams[i + 1]!)
          ctx.lineTo(o.seams[i + 2]!, o.seams[i + 3]!)
        }
        ctx.strokeStyle = this.colors.seam
        ctx.stroke()
        ctx.restore()
      })
    }
  }

  private drawBullets(view: View, px: number): void {
    const { ctx } = this
    const rest = 1 - view.alpha
    ctx.strokeStyle = this.colors.amber
    ctx.lineWidth = 2 * px
    ctx.lineCap = 'round'
    ctx.beginPath()
    for (const b of view.state!.bullets) {
      const vx = toFloat(b.vx)
      const vy = toFloat(b.vy)
      const x = mod(toFloat(b.x) - vx * rest, FIELD_UNITS)
      const y = mod(toFloat(b.y) - vy * rest, FIELD_UNITS)
      const len = Math.hypot(vx, vy) || 1
      const tx = (vx / len) * 5
      const ty = (vy / len) * 5
      this.wrapped(x, y, 6, (wx, wy) => {
        ctx.moveTo(wx - tx, wy - ty)
        ctx.lineTo(wx + tx, wy + ty)
      })
    }
    ctx.stroke()
    ctx.lineCap = 'butt'
  }

  /** The salvage tug, with a squat hull, two forward grapple arms, and a rear engine block. */
  private drawShip(view: View, px: number): void {
    const s = view.state!
    const ship = s.ship
    const { ctx } = this
    if (s.phase === PHASE.GAME_OVER) return
    if (!ship.alive) {
      if (s.lives > 0 && !view.demo) {
        // Mark the respawn point so the player knows where the tug will appear.
        const t = 1 - ship.respawn / 90
        ctx.strokeStyle = this.colors.amber
        ctx.globalAlpha = 0.25 + 0.35 * t
        ctx.lineWidth = px
        ctx.setLineDash([4 * px, 6 * px])
        ctx.beginPath()
        ctx.arc(FIELD_UNITS / 2, FIELD_UNITS / 2, 34 - 16 * t, 0, TAU)
        ctx.stroke()
        ctx.setLineDash([])
        ctx.globalAlpha = 1
      }
      return
    }
    let alpha = 1
    if (ship.invuln > 0) alpha = view.reducedMotion ? 0.55 : Math.floor(view.time * 9) % 2 ? 0.3 : 1
    this.drawTug(view, px, ship, view.prevShipAngle, alpha, this.colors.amber, true)
  }

  /** The ghost's tug: same outline, pale blue, translucent, no flame flicker or shield ring. */
  private drawGhost(view: View, px: number): void {
    const g = view.ghost
    if (!g || g.phase === PHASE.GAME_OVER || !g.ship.alive) return
    this.drawTug(view, px, g.ship, g.prevShipAngle, this.colors.ghostAlpha, this.colors.ghost, false)
  }

  /** Draw a tug at its interpolated position and angle. */
  private drawTug(view: View, px: number, ship: Ship, prevAngle: number, alpha: number, color: string, live: boolean): void {
    const { ctx } = this
    const rest = 1 - view.alpha
    const x = mod(toFloat(ship.x) - toFloat(ship.vx) * rest, FIELD_UNITS)
    const y = mod(toFloat(ship.y) - toFloat(ship.vy) * rest, FIELD_UNITS)
    const a = toRad(prevAngle + angleStep(prevAngle, ship.angle) * view.alpha)
    // Drawn a little larger than its collision radius so the tug reads clearly on a phone; the
    // generous hitbox also feels fair. Purely visual.
    const scale = this.layout.size < 520 ? 1.45 : 1.2
    const lpx = px / scale // one CSS pixel in the scaled ship space
    this.wrapped(x, y, 22 * scale, (wx, wy) => {
      ctx.save()
      ctx.translate(wx, wy)
      ctx.rotate(a)
      ctx.scale(scale, scale)
      ctx.globalAlpha *= alpha
      ctx.strokeStyle = color
      ctx.lineWidth = 1.6 * lpx
      ctx.lineJoin = 'round'
      ctx.beginPath()
      // Hull.
      ctx.moveTo(6, -6)
      ctx.lineTo(-7, -7)
      ctx.lineTo(-11, -4)
      ctx.lineTo(-11, 4)
      ctx.lineTo(-7, 7)
      ctx.lineTo(6, 6)
      ctx.closePath()
      // Grapple arms, two open jaws reaching forward past the nose.
      ctx.moveTo(6, -6)
      ctx.lineTo(13, -10)
      ctx.lineTo(19, -7)
      ctx.lineTo(19, -3)
      ctx.moveTo(6, 6)
      ctx.lineTo(13, 10)
      ctx.lineTo(19, 7)
      ctx.lineTo(19, 3)
      // Cockpit window.
      ctx.moveTo(2, -3)
      ctx.lineTo(2, 3)
      ctx.lineTo(-2, 3)
      ctx.lineTo(-2, -3)
      ctx.closePath()
      ctx.stroke()
      if (ship.thrusting) {
        const flicker = view.reducedMotion || !live ? 0.6 : Math.random()
        ctx.beginPath()
        ctx.moveTo(-11, -3)
        ctx.lineTo(-17 - flicker * 7, 0)
        ctx.lineTo(-11, 3)
        ctx.strokeStyle = live ? this.colors.flame : color
        ctx.stroke()
      }
      if (live && ship.shield > 0) {
        const fade = Math.min(1, ship.shield / 20)
        ctx.globalAlpha = alpha * (0.35 + 0.45 * fade)
        ctx.setLineDash([5 * lpx, 4 * lpx])
        ctx.lineDashOffset = view.reducedMotion ? 0 : -view.time * 30
        ctx.beginPath()
        ctx.arc(0, 0, 20, 0, TAU)
        ctx.strokeStyle = color
        ctx.stroke()
        ctx.setLineDash([])
      }
      ctx.restore()
    })
  }

  private drawSparks(fx: Effects, px: number): void {
    const { ctx } = this
    ctx.lineWidth = 1.3 * px
    for (const s of fx.sparks) {
      ctx.globalAlpha = Math.max(0, s.life / s.maxLife)
      ctx.strokeStyle = s.amber ? this.colors.amber : this.colors.spark
      const dx = Math.cos(s.angle) * s.len
      const dy = Math.sin(s.angle) * s.len
      ctx.beginPath()
      ctx.moveTo(s.x - dx, s.y - dy)
      ctx.lineTo(s.x + dx, s.y + dy)
      ctx.stroke()
    }
    ctx.globalAlpha = 1
    // Score popups stay at least 11 CSS pixels tall so they are legible on a phone.
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = `600 ${Math.max(20, 11 * px)}px ${FONT}`
    ctx.fillStyle = this.colors.amber
    for (const p of fx.popups) {
      ctx.globalAlpha = Math.min(1, (p.life / p.maxLife) * 1.6)
      ctx.fillText(p.text, p.x, p.y)
    }
    ctx.globalAlpha = 1
  }

  /** Centered announcement, sized in field units so it scales with the field. */
  private drawBanner(fx: Effects, px: number): void {
    const { ctx } = this
    const b = fx.banner!
    const t = b.life / b.maxLife
    // Fade in over the first fifth and out over the last third.
    ctx.globalAlpha = Math.min(1, (1 - t) * 5, t * 3)
    ctx.fillStyle = this.colors.amber
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = `600 52px ${FONT}`
    ctx.fillText(b.text, FIELD_UNITS / 2, FIELD_UNITS * 0.38)
    if (b.sub) {
      ctx.fillStyle = this.colors.debris
      // At least 13 CSS pixels, so a phone's small field does not shrink it out of reach.
      const size = Math.max(24, 13 * px)
      ctx.font = `${size}px ${FONT}`
      ctx.fillText(b.sub, FIELD_UNITS / 2, FIELD_UNITS * 0.38 + 26 + size)
    }
    ctx.globalAlpha = 1
  }
}
