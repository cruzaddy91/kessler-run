// Cosmetic effects driven by simulation events, such as sparks, ship fragments, screen shake, and banners.
// Everything here is render-only, uses floats and Math.random freely, and never feeds back into the
// simulation.

export type Spark = {
  x: number
  y: number
  vx: number
  vy: number
  /** Seconds left, and the starting value for fading. */
  life: number
  maxLife: number
  /** Segment length and angle, for line sparks and hull fragments. */
  len: number
  angle: number
  spin: number
  amber: boolean
}

export type Banner = { text: string; sub: string; life: number; maxLife: number }

/** A floating score label that rises from where a piece was salvaged. */
export type Popup = { x: number; y: number; text: string; life: number; maxLife: number }

export class Effects {
  sparks: Spark[] = []
  popups: Popup[] = []
  shake = 0
  banner: Banner | null = null
  reducedMotion = false

  burst(x: number, y: number, count: number, speed: number, amber: boolean, len = 3): void {
    const n = this.reducedMotion ? Math.ceil(count / 2) : count
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2
      const v = speed * (0.35 + Math.random() * 0.65)
      const life = 0.45 + Math.random() * 0.6
      this.sparks.push({
        x,
        y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        life,
        maxLife: life,
        len: len * (0.5 + Math.random()),
        angle: Math.random() * Math.PI * 2,
        spin: (Math.random() - 0.5) * 8,
        amber,
      })
    }
    if (this.sparks.length > 600) this.sparks.splice(0, this.sparks.length - 600)
  }

  popup(x: number, y: number, text: string): void {
    this.popups.push({ x, y, text, life: 0.9, maxLife: 0.9 })
    if (this.popups.length > 24) this.popups.shift()
  }

  kick(amount: number): void {
    if (!this.reducedMotion) this.shake = Math.min(18, this.shake + amount)
  }

  announce(text: string, sub = '', seconds = 1.8): void {
    this.banner = { text, sub, life: seconds, maxLife: seconds }
  }

  /** Advance by dt seconds of real time. Positions are in field units. */
  update(dt: number): void {
    for (const s of this.sparks) {
      s.x += s.vx * dt
      s.y += s.vy * dt
      s.vx *= 1 - 1.6 * dt
      s.vy *= 1 - 1.6 * dt
      s.angle += s.spin * dt
      s.life -= dt
    }
    this.sparks = this.sparks.filter((s) => s.life > 0)
    for (const p of this.popups) {
      p.y -= (this.reducedMotion ? 10 : 28) * dt
      p.life -= dt
    }
    this.popups = this.popups.filter((p) => p.life > 0)
    this.shake = Math.max(0, this.shake - 40 * dt)
    if (this.banner) {
      this.banner.life -= dt
      if (this.banner.life <= 0) this.banner = null
    }
  }

  clear(): void {
    this.sparks = []
    this.popups = []
    this.shake = 0
    this.banner = null
  }
}
