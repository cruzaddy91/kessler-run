import './style.css'
import {
  DEBRIS_SCORE,
  EVENT,
  type SimEvent,
  SHIELD_RECHARGE_TICKS,
  SHIELD_TICKS,
  type State,
  toFloat,
  waveCount,
} from './sim/index.ts'
import { Sound } from './game/audio.ts'
import { Effects } from './game/effects.ts'
import { Input } from './game/input.ts'
import type { FromWorker, RunRecord, ToWorker } from './game/protocol.ts'
import { computeLayout, Renderer } from './game/render.ts'
import { TICK_MS } from './game/runner.ts'

// The main thread owns input, sound, DOM screens, and rendering. The simulation runs in a worker (ADR 0003);
// this file only sends input bits and draws the snapshots that come back.

type Screen = 'title' | 'playing' | 'paused' | 'over'

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id)
  if (!el) throw new Error(`missing #${id}`)
  return el as T
}

const canvas = $<HTMLCanvasElement>('field')
const hud = $('hud')
const pads = $('pads')
const ui = {
  score: $('score'),
  wave: $('wave'),
  lives: $('lives'),
  shieldMeter: $('shield-meter'),
  shieldFill: $('shield-fill'),
  title: $('title'),
  paused: $('paused'),
  over: $('over'),
  best: $('best'),
  finalScore: $('final-score'),
  finalWave: $('final-wave'),
  finalBest: $('final-best'),
  newBest: $('new-best'),
  mute: $('btn-mute'),
  pause: $('btn-pause'),
}

const renderer = new Renderer(canvas)
const effects = new Effects()
const sound = new Sound()
const worker = new Worker(new URL('./game/sim.worker.ts', import.meta.url), { type: 'module' })

const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
const coarseQuery = window.matchMedia('(pointer: coarse)')

let screen: Screen = 'title'
let latest: State | null = null
let prevShipAngle = 0
let receivedAt = 0
let lastRun: RunRecord | null = null
const BEST_KEY = 'kessler-run:best'

function send(msg: ToWorker): void {
  worker.postMessage(msg)
}

function readBest(): number {
  try {
    return Number(localStorage.getItem(BEST_KEY)) || 0
  } catch {
    return 0
  }
}

function writeBest(v: number): void {
  try {
    localStorage.setItem(BEST_KEY, String(v))
  } catch {
    // Without storage the best score lasts for this visit only.
  }
}

let best = readBest()

function setScreen(next: Screen): void {
  screen = next
  document.body.dataset.screen = next
  ui.title.hidden = next !== 'title'
  ui.paused.hidden = next !== 'paused'
  ui.over.hidden = next !== 'over'
  ui.pause.setAttribute('aria-label', next === 'paused' ? 'Resume' : 'Pause')
}

function pickSeed(): number {
  const param = new URLSearchParams(location.search).get('seed')
  if (param !== null && /^\d+$/.test(param)) return Number(param) >>> 0
  return crypto.getRandomValues(new Uint32Array(1))[0]!
}

function start(): void {
  sound.unlock()
  sound.resume()
  effects.clear()
  latest = null
  input.releaseAll()
  send({ type: 'play', seed: pickSeed() })
  setScreen('playing')
  // A button that started the game keeps focus otherwise, and Space would click it again.
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
}

function togglePause(): void {
  if (screen === 'playing') pause()
  else if (screen === 'paused') resume()
}

function pause(): void {
  if (screen !== 'playing') return
  send({ type: 'pause' })
  input.releaseAll()
  sound.suspend()
  setScreen('paused')
}

function resume(): void {
  if (screen !== 'paused') return
  sound.unlock()
  sound.resume()
  send({ type: 'resume' })
  setScreen('playing')
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
}

function toggleMute(): void {
  sound.unlock()
  sound.setMuted(!sound.muted)
  ui.mute.setAttribute('aria-pressed', String(sound.muted))
  ui.mute.setAttribute('aria-label', sound.muted ? 'Unmute sound' : 'Mute sound')
}

const input = new Input(
  {
    bits: (held) => send({ type: 'input', held }),
    pulse: (bits) => send({ type: 'pulse', bits }),
    confirm: () => {
      if (screen === 'title' || screen === 'over') start()
      else if (screen === 'paused') resume()
    },
    pause: togglePause,
    mute: toggleMute,
    active: () => screen === 'playing',
  },
  pads,
)

// --- Events from the simulation drive effects and sound only ---------------------------------------

function onEvents(events: SimEvent[], audible: boolean): void {
  for (const e of events) {
    const x = toFloat(e.x)
    const y = toFloat(e.y)
    switch (e.kind) {
      case EVENT.FIRE:
        if (audible) sound.fire()
        break
      case EVENT.DEBRIS_HIT:
        effects.burst(x, y, [7, 11, 16][e.size] ?? 8, [140, 110, 80][e.size] ?? 100, false, [2, 3, 5][e.size] ?? 3)
        if (e.size === 2) effects.kick(4)
        if (audible) effects.popup(x, y, `+${DEBRIS_SCORE[e.size] ?? 0}`)
        if (audible) sound.hit(e.size)
        break
      case EVENT.SHIP_DESTROYED:
        effects.burst(x, y, 26, 120, true, 6)
        effects.kick(16)
        if (audible) sound.shipLost()
        break
      case EVENT.SHIELD_UP:
        if (audible) sound.shield()
        break
      case EVENT.SHIELD_HIT:
        effects.burst(x, y, 6, 90, true, 2)
        if (audible) sound.shieldHit()
        break
      case EVENT.WAVE_STARTED:
        if (audible) {
          effects.announce(`Wave ${e.size}`, `${waveCount(e.size)} large pieces inbound`)
          sound.wave()
        }
        break
      case EVENT.EXTRA_LIFE:
        if (audible) {
          effects.announce('Extra tug', 'Salvage bonus')
          sound.extraLife()
        }
        break
      case EVENT.GAME_OVER:
        if (audible) sound.gameOver()
        break
    }
  }
}

// --- HUD, written only when a value changes ------------------------------------------------------

const shown = { score: -1, wave: -1, lives: -1, shield: '' }

function tugIcon(): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(NS, 'svg')
  svg.setAttribute('viewBox', '-20 -20 40 40')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(NS, 'path')
  // The renderer's tug outline, turned to point up. Hull first, then the two grapple arms.
  path.setAttribute('d', 'M-6 -7L-8 7L-4 11L4 11L8 7L6 -7ZM-6 -7L-9 -15L-4 -18M6 -7L9 -15L4 -18')
  path.setAttribute('fill', 'none')
  path.setAttribute('stroke', 'currentColor')
  path.setAttribute('stroke-width', '3')
  path.setAttribute('stroke-linejoin', 'round')
  svg.append(path)
  return svg
}

function updateHud(s: State): void {
  if (s.score !== shown.score) {
    shown.score = s.score
    ui.score.textContent = s.score.toLocaleString('en-US')
  }
  if (s.wave !== shown.wave) {
    shown.wave = s.wave
    ui.wave.textContent = String(s.wave)
  }
  if (s.lives !== shown.lives) {
    shown.lives = s.lives
    ui.lives.replaceChildren(...Array.from({ length: Math.max(0, s.lives) }, tugIcon))
    ui.lives.setAttribute('aria-label', `${s.lives} ${s.lives === 1 ? 'tug' : 'tugs'} left`)
  }
  const sh = s.ship
  let fill = 1
  let cls = ''
  if (sh.shield > 0) {
    fill = sh.shield / SHIELD_TICKS
    cls = 'is-active'
  } else if (sh.shieldCooldown > 0) {
    fill = 1 - sh.shieldCooldown / (SHIELD_TICKS + SHIELD_RECHARGE_TICKS)
    cls = 'is-charging'
  }
  const key = `${cls}:${Math.round(fill * 40)}`
  if (key !== shown.shield) {
    shown.shield = key
    ui.shieldMeter.className = `meter ${cls}`
    // CSSOM writes are allowed under the strict CSP; only style attributes and tags are blocked.
    ui.shieldFill.style.transform = `scaleX(${Math.max(0, Math.min(1, fill)).toFixed(3)})`
  }
}

function showGameOver(run: RunRecord): void {
  lastRun = run
  const isBest = run.score > best
  if (isBest) {
    best = run.score
    writeBest(best)
  }
  ui.finalScore.textContent = run.score.toLocaleString('en-US')
  ui.finalWave.textContent = String(run.wave)
  ui.finalBest.textContent = best.toLocaleString('en-US')
  ui.best.textContent = best.toLocaleString('en-US')
  ui.newBest.hidden = !isBest || run.score === 0
  input.releaseAll()
  sound.setEngine(false)
  setScreen('over')
}

worker.onmessage = (e: MessageEvent<FromWorker>) => {
  const msg = e.data
  if (msg.type === 'over') {
    if (screen === 'playing' || screen === 'paused') showGameOver(msg.run)
    return
  }
  // Ignore stale demo frames that arrive after a game has started, and the reverse.
  const wantPlay = screen !== 'title'
  if ((msg.mode === 'play') !== wantPlay) return
  latest = msg.state
  prevShipAngle = msg.prevShipAngle
  receivedAt = performance.now()
  onEvents(msg.events, msg.mode === 'play' && screen === 'playing')
  if (msg.mode === 'play') {
    updateHud(msg.state)
    sound.setEngine(screen === 'playing' && msg.state.ship.thrusting === 1)
  }
}

worker.onerror = (e) => {
  console.error('simulation worker failed', e.message)
}

// --- Layout, touch mode, and the frame loop ---------------------------------------------------

function isTouch(): boolean {
  return coarseQuery.matches || (navigator.maxTouchPoints > 0 && window.matchMedia('(hover: none)').matches)
}

function layout(): void {
  document.body.classList.toggle('touch', isTouch())
  const w = window.innerWidth
  const h = window.innerHeight
  const portrait = h >= w
  const top = hud.offsetHeight
  const bottom = document.body.classList.contains('touch') && portrait ? pads.offsetHeight : 0
  renderer.resize(computeLayout(w, h, Math.min(window.devicePixelRatio || 1, 2), top, bottom))
}

window.addEventListener('resize', layout)
window.addEventListener('orientationchange', layout)
// The HUD and pads can change size after the first layout (WebKit can run this module before the
// stylesheet applies, and touch mode can switch on later), so re-measure whenever they do.
new ResizeObserver(layout).observe(hud)
new ResizeObserver(layout).observe(pads)
coarseQuery.addEventListener('change', layout)
window.addEventListener(
  'touchstart',
  () => {
    if (!document.body.classList.contains('touch')) {
      document.body.classList.add('touch')
      layout()
    }
  },
  { passive: true, once: true },
)

let lastFrame = performance.now()

function frame(now: number): void {
  const dt = Math.min(0.1, (now - lastFrame) / 1000)
  lastFrame = now
  const reducedMotion = reducedMotionQuery.matches
  effects.reducedMotion = reducedMotion
  if (screen !== 'paused') effects.update(dt)
  const alpha = screen === 'paused' ? 1 : Math.min(1, (now - receivedAt) / TICK_MS)
  renderer.draw(
    { state: latest, prevShipAngle, alpha, time: now / 1000, reducedMotion, demo: screen === 'title' },
    effects,
  )
  requestAnimationFrame(frame)
}

// --- Buttons and lifecycle -----------------------------------------------------------------------

$('btn-start').addEventListener('click', start)
$('btn-again').addEventListener('click', start)
$('btn-resume').addEventListener('click', resume)
ui.pause.addEventListener('click', togglePause)
ui.mute.addEventListener('click', toggleMute)
ui.mute.setAttribute('aria-pressed', String(sound.muted))

// A hidden tab pauses the game, so nobody loses a tug while looking elsewhere.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pause()
})

/** Read-only view of the game for end-to-end tests and the curious. Never writes state. */
const debug = {
  snapshot: () => ({
    screen,
    tick: latest?.tick ?? 0,
    score: latest?.score ?? 0,
    lives: latest?.lives ?? 0,
    wave: latest?.wave ?? 0,
    ship: latest ? { ...latest.ship } : null,
    debris: latest?.debris.length ?? 0,
    bullets: latest?.bullets.length ?? 0,
    muted: sound.muted,
  }),
  lastRun: () => lastRun,
}
Object.defineProperty(window, 'kessler', { value: Object.freeze(debug) })

ui.best.textContent = best.toLocaleString('en-US')
setScreen('title')
layout()
send({ type: 'demo', seed: 20261210 })
requestAnimationFrame(frame)
