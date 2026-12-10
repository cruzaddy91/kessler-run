// Synthesized sound with the Web Audio API. No audio files. Every sound is built from oscillators and
// a noise buffer at play time.
//
// Intent. Browsers block audio until the user interacts, so the AudioContext is created on the first
// gesture (unlock), never at load. Mute is a gain of zero on the master bus, remembered across visits.
// Pausing the game suspends the context so nothing hangs mid-note.

type Ctx = AudioContext

const MUTE_KEY = 'kessler-run:muted'

function readMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1'
  } catch {
    return false
  }
}

export class Sound {
  private ctx: Ctx | null = null
  private master: GainNode | null = null
  private noise: AudioBuffer | null = null
  private engine: { src: AudioBufferSourceNode; gain: GainNode } | null = null
  muted = readMuted()

  /** Create the context. Call only from inside a user gesture handler. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume()
      return
    }
    const Ctor = window.AudioContext
    if (!Ctor) return
    const ctx = new Ctor()
    this.ctx = ctx
    this.master = ctx.createGain()
    this.master.gain.value = this.muted ? 0 : 0.5
    this.master.connect(ctx.destination)
    // One second of white noise, reused by every noisy sound.
    const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
    const data = buf.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
    this.noise = buf
  }

  setMuted(muted: boolean): void {
    this.muted = muted
    try {
      localStorage.setItem(MUTE_KEY, muted ? '1' : '0')
    } catch {
      // Storage can be unavailable (private mode); mute still works for this visit.
    }
    if (this.ctx && this.master) this.master.gain.setTargetAtTime(muted ? 0 : 0.5, this.ctx.currentTime, 0.02)
  }

  suspend(): void {
    this.setEngine(false)
    if (this.ctx?.state === 'running') void this.ctx.suspend()
  }

  resume(): void {
    if (this.ctx?.state === 'suspended') void this.ctx.resume()
  }

  private live(): { ctx: Ctx; out: GainNode } | null {
    if (!this.ctx || !this.master || this.ctx.state !== 'running') return null
    return { ctx: this.ctx, out: this.master }
  }

  /** A pitched blip, an oscillator with a frequency sweep and a fast decay. */
  private tone(type: OscillatorType, from: number, to: number, dur: number, vol: number, delay = 0): void {
    const a = this.live()
    if (!a) return
    const t = a.ctx.currentTime + delay
    const osc = a.ctx.createOscillator()
    const g = a.ctx.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(from, t)
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur)
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008)
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    osc.connect(g).connect(a.out)
    osc.start(t)
    osc.stop(t + dur + 0.02)
  }

  /** Filtered noise burst, for impacts. */
  private burst(freq: number, q: number, dur: number, vol: number): void {
    const a = this.live()
    if (!a || !this.noise) return
    const t = a.ctx.currentTime
    const src = a.ctx.createBufferSource()
    src.buffer = this.noise
    const f = a.ctx.createBiquadFilter()
    f.type = 'bandpass'
    f.frequency.setValueAtTime(freq, t)
    f.frequency.exponentialRampToValueAtTime(Math.max(40, freq * 0.35), t + dur)
    f.Q.value = q
    const g = a.ctx.createGain()
    g.gain.setValueAtTime(vol, t)
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    src.connect(f).connect(g).connect(a.out)
    src.start(t, Math.random() * 0.5)
    src.stop(t + dur + 0.02)
  }

  fire(): void {
    this.tone('triangle', 1250, 420, 0.09, 0.16)
  }

  /** Debris breaking. Bigger pieces sound lower and longer. size is 2 large, 1 medium, 0 small. */
  hit(size: number): void {
    const freq = [2400, 1300, 650][size] ?? 1300
    this.burst(freq, 1.4, 0.18 + size * 0.14, 0.5)
    this.tone('sine', 220 - size * 50, 60, 0.12 + size * 0.08, 0.12)
  }

  shipLost(): void {
    this.burst(500, 0.8, 1.1, 0.7)
    this.tone('sawtooth', 300, 40, 0.9, 0.12)
  }

  shield(): void {
    this.tone('sine', 300, 900, 0.25, 0.14)
  }

  shieldHit(): void {
    this.tone('square', 700, 350, 0.12, 0.06)
  }

  wave(): void {
    this.tone('triangle', 523, 523, 0.14, 0.12)
    this.tone('triangle', 784, 784, 0.22, 0.12, 0.12)
  }

  extraLife(): void {
    for (let i = 0; i < 3; i++) this.tone('triangle', 660 + i * 220, 660 + i * 220, 0.1, 0.1, i * 0.09)
  }

  gameOver(): void {
    this.tone('triangle', 392, 196, 0.7, 0.14)
    this.tone('triangle', 311, 155, 0.9, 0.1, 0.25)
  }

  /** Engine rumble while thrusting, from a looping noise source whose gain follows the thrust state. */
  setEngine(on: boolean): void {
    const a = this.live()
    if (!a || !this.noise) return
    if (!this.engine) {
      const src = a.ctx.createBufferSource()
      src.buffer = this.noise
      src.loop = true
      const f = a.ctx.createBiquadFilter()
      f.type = 'lowpass'
      f.frequency.value = 340
      const gain = a.ctx.createGain()
      gain.gain.value = 0
      src.connect(f).connect(gain).connect(a.out)
      src.start()
      this.engine = { src, gain }
    }
    this.engine.gain.gain.setTargetAtTime(on ? 0.32 : 0, a.ctx.currentTime, on ? 0.03 : 0.08)
  }
}
