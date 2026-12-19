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
import {
  api,
  cleanName,
  type Ghost,
  type LeaderboardEntry,
  NAME_MAX,
  type RunResult,
  type Session,
  type Stats,
} from './game/api.ts'
import type { FromWorker, GhostView, RunRecord, ToWorker } from './game/protocol.ts'
import { computeLayout, Renderer } from './game/render.ts'
import { TICK_MS } from './game/runner.ts'

// The main thread owns input, sound, DOM screens, rendering, and the leaderboard API. The simulation runs
// in a worker (ADR 0003); this file only sends input bits and draws the snapshots that come back.
//
// The leaderboard is optional by design (ADR 0004). Every API call can fail, and the game never waits
// on one for longer than a short timeout. When the API is unreachable the run is simply unranked.

type Screen = 'title' | 'playing' | 'paused' | 'over' | 'board' | 'stats'

/** The AI's own result in Race the AI, flown up front in the worker; null until the worker says. */
type AiResult = { score: number; wave: number; ticks: number }

/**
 * What the current game counts for. Ranked games use a server seed; races replay a ghost's seed.
 * AI games (ADR 0010) are never ranked: watching the AI submits nothing, and racing it is practice.
 */
type Game =
  | { kind: 'ranked'; session: Session }
  | { kind: 'race'; session: Session; ghost: Ghost }
  | { kind: 'unranked'; reason: 'custom-seed' | 'offline' }
  | { kind: 'watch' }
  | { kind: 'ai-race'; ai: AiResult | null }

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
  ghostScore: $('ghost-score'),
  ghostLabel: $('ghost-label'),
  quit: $<HTMLButtonElement>('btn-quit'),
  overKicker: $('over-kicker'),
  raceResult: $('race-result'),
  submitForm: $<HTMLFormElement>('submit-form'),
  nameInput: $<HTMLInputElement>('player-name'),
  submitBtn: $<HTMLButtonElement>('btn-submit'),
  submitStatus: $('submit-status'),
  board: $('board'),
  boardStatus: $('board-status'),
  boardList: $('board-list'),
  stats: $('stats'),
  statsStatus: $('stats-status'),
  statsBody: $('stats-body'),
  statGrid: $('stat-grid'),
  chartWaves: document.getElementById('chart-waves') as unknown as SVGSVGElement,
  chartDaily: document.getElementById('chart-daily') as unknown as SVGSVGElement,
}

const renderer = new Renderer(canvas)
const effects = new Effects()
const sound = new Sound()
const worker = new Worker(new URL('./game/sim.worker.ts', import.meta.url), { type: 'module' })

const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
const coarseQuery = window.matchMedia('(pointer: coarse)')

// The page colors switch in CSS; the canvas has to be told. Follows the device setting live.
const lightQuery = window.matchMedia('(prefers-color-scheme: light)')
renderer.setTheme(lightQuery.matches)
lightQuery.addEventListener('change', () => renderer.setTheme(lightQuery.matches))

let screen: Screen = 'title'
let latest: State | null = null
let prevShipAngle = 0
let receivedAt = 0
let lastRun: RunRecord | null = null
let lastSubmit: RunResult | null = null
let ghost: GhostView | null = null
let game: Game = { kind: 'unranked', reason: 'offline' }
let boardFrom: 'title' | 'over' = 'title'
const DEMO_SEED = 20261210
const BEST_KEY = 'kessler-run:best'
const NAME_KEY = 'kessler-run:name'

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

function readName(): string {
  try {
    return localStorage.getItem(NAME_KEY)?.slice(0, NAME_MAX) ?? ''
  } catch {
    return ''
  }
}

function writeName(v: string): void {
  try {
    localStorage.setItem(NAME_KEY, v)
  } catch {
    // The name is simply asked for again next time.
  }
}

function setScreen(next: Screen): void {
  screen = next
  document.body.dataset.screen = next
  ui.title.hidden = next !== 'title'
  ui.paused.hidden = next !== 'paused'
  ui.over.hidden = next !== 'over'
  ui.board.hidden = next !== 'board'
  ui.stats.hidden = next !== 'stats'
  if (next === 'title' || next === 'over' || next === 'board' || next === 'stats') api.track({ name: 'screen_view', screen: next })
  ui.pause.setAttribute('aria-label', next === 'paused' ? 'Resume' : 'Pause')
}

/** A `?seed=` in the address plays that field, unranked, so a run can be repeated on purpose. */
function customSeed(): number | null {
  const param = new URLSearchParams(location.search).get('seed')
  return param !== null && /^\d+$/.test(param) ? Number(param) >>> 0 : null
}

function localSeed(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0]!
}

// --- Sessions: fetched ahead of time, so Launch never waits on the network -----------------------

/** A session must have this long left to be worth playing on (runs are capped at 20 minutes). */
const SESSION_MARGIN_MS = 30 * 60 * 1000
/** After a failed request, leave the API alone for a minute instead of retrying every game. */
const BACKOFF_MS = 60_000
/** Launch waits at most this long for a session still in flight, then plays unranked. */
const LAUNCH_WAIT_MS = 1500

let pendingSession: Promise<Session | null> | null = null
let backoffUntil = 0

function prefetchSession(): void {
  if (pendingSession || customSeed() !== null || performance.now() < backoffUntil) return
  pendingSession = api.createSession().then((r) => {
    if (r.ok) return r.value
    backoffUntil = performance.now() + BACKOFF_MS
    return null
  })
}

async function takeSession(): Promise<Session | null> {
  prefetchSession()
  const pending = pendingSession
  pendingSession = null
  if (!pending) return null
  const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), LAUNCH_WAIT_MS))
  const s = await Promise.race([pending, timeout])
  return s && s.expiresAt - Date.now() > SESSION_MARGIN_MS ? s : null
}

let starting = false

async function start(race?: { session: Session; ghost: Ghost }): Promise<void> {
  if (starting) return
  starting = true
  // Inside the click or key press, before any await, so browsers allow the audio to start.
  sound.unlock()
  sound.resume()
  try {
    const custom = customSeed()
    let seed: number
    if (race) {
      game = { kind: 'race', session: race.session, ghost: race.ghost }
      seed = race.session.seed
    } else if (custom !== null) {
      game = { kind: 'unranked', reason: 'custom-seed' }
      seed = custom
    } else {
      const session = await takeSession()
      game = session ? { kind: 'ranked', session } : { kind: 'unranked', reason: 'offline' }
      seed = session ? session.seed : localSeed()
    }
    beginGame(game.kind === 'race' ? { type: 'play', seed, ghost: game.ghost.inputs } : { type: 'play', seed })
    api.track({ name: 'run_start', mode: game.kind === 'race' ? 'race' : 'solo' })
  } finally {
    starting = false
  }
}

/** Watch the AI fly, or race it. Local seed (or ?seed=), no session: neither is ever ranked. */
function startAi(kind: 'watch' | 'ai-race'): void {
  if (starting) return
  sound.unlock()
  sound.resume()
  const seed = customSeed() ?? localSeed()
  game = kind === 'watch' ? { kind: 'watch' } : { kind: 'ai-race', ai: null }
  beginGame(kind === 'watch' ? { type: 'watch', seed } : { type: 'play', seed, aiGhost: true })
}

function beginGame(msg: ToWorker): void {
  effects.clear()
  latest = null
  ghost = null
  shown.ghost = -1
  input.releaseAll()
  send(msg)
  document.body.classList.toggle('race', game.kind === 'race' || game.kind === 'ai-race')
  document.body.classList.toggle('watch', game.kind === 'watch')
  ui.ghostLabel.textContent = game.kind === 'ai-race' ? 'AI' : 'Ghost'
  ui.quit.hidden = game.kind !== 'watch'
  setScreen('playing')
  // A button that started the game keeps focus otherwise, and Space would click it again.
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  // The next game's session, fetched while this one is played.
  prefetchSession()
}

/** Leave a watched AI game for the title screen, where the demo flies again. */
function quitToTitle(): void {
  game = { kind: 'unranked', reason: 'offline' }
  document.body.classList.remove('race', 'watch')
  ui.quit.hidden = true
  sound.setEngine(false)
  latest = null
  ghost = null
  send({ type: 'demo', seed: DEMO_SEED })
  setScreen('title')
}

function togglePause(): void {
  if (screen === 'playing') pause()
  else if (screen === 'paused') resume()
  else if (screen === 'board') closeBoard()
  else if (screen === 'stats') closeStats()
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
      if (screen === 'title' || screen === 'over') void start()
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

const shown = { score: -1, wave: -1, lives: -1, shield: '', ghost: -1 }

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

function updateHud(s: State, g: GhostView | null): void {
  if (g && g.score !== shown.ghost) {
    shown.ghost = g.score
    ui.ghostScore.textContent = g.score.toLocaleString('en-US')
  }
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

function setStatus(el: HTMLElement, text: string, tone: '' | 'ok' | 'error' = ''): void {
  el.textContent = text
  el.classList.toggle('is-ok', tone === 'ok')
  el.classList.toggle('is-error', tone === 'error')
}

function showGameOver(run: RunRecord): void {
  lastRun = run
  lastSubmit = null
  // The AI's score is not the player's, so a watched game never touches the saved best.
  const isBest = game.kind !== 'watch' && run.score > best
  if (isBest) {
    best = run.score
    writeBest(best)
  }
  ui.finalScore.textContent = run.score.toLocaleString('en-US')
  ui.finalWave.textContent = String(run.wave)
  ui.finalBest.textContent = best.toLocaleString('en-US')
  ui.best.textContent = best.toLocaleString('en-US')
  ui.newBest.hidden = !isBest || run.score === 0

  ui.overKicker.textContent =
    game.kind === 'race' ? 'Ghost race' : game.kind === 'ai-race' ? 'Race the AI' : game.kind === 'watch' ? 'AI pilot' : 'Game over'
  ui.raceResult.hidden = game.kind !== 'race' && !(game.kind === 'ai-race' && game.ai)
  if (game.kind === 'ai-race' && game.ai) {
    // The AI's whole game was flown up front, so this is its final score, not the HUD's score at the
    // tick the player's game ended. Saying so keeps the two numbers from looking contradictory.
    const ai = game.ai.score.toLocaleString('en-US')
    const diff = run.score - game.ai.score
    ui.raceResult.textContent =
      diff > 0
        ? `The AI finished on ${ai}. You win by ${diff.toLocaleString('en-US')}`
        : diff < 0
          ? `The AI finished on ${ai} and wins by ${(-diff).toLocaleString('en-US')}`
          : `Dead heat with the AI at ${ai}`
  }
  if (game.kind === 'race') {
    const g = game.ghost
    const diff = run.score - g.score
    ui.raceResult.textContent =
      diff > 0
        ? `You beat ${g.name} by ${diff.toLocaleString('en-US')}`
        : diff < 0
          ? `${g.name} wins by ${(-diff).toLocaleString('en-US')}`
          : `Dead heat with ${g.name}`
  }

  ui.submitBtn.disabled = false
  if (game.kind === 'watch' || game.kind === 'ai-race') {
    ui.submitForm.hidden = true
    setStatus(ui.submitStatus, game.kind === 'watch' ? 'AI runs are never ranked.' : 'Races against the AI are practice, not ranked.')
  } else if (game.kind === 'unranked') {
    ui.submitForm.hidden = true
    setStatus(
      ui.submitStatus,
      game.reason === 'custom-seed'
        ? 'Custom seed runs are not ranked.'
        : 'Leaderboard offline. Your best is saved on this device.',
    )
  } else {
    ui.submitForm.hidden = false
    if (!ui.nameInput.value) ui.nameInput.value = readName()
    setStatus(ui.submitStatus, game.kind === 'race' ? 'Ghost races are verified but not ranked.' : '')
  }
  input.releaseAll()
  sound.setEngine(false)
  setScreen('over')
}

let submitting = false

async function submitRun(): Promise<void> {
  const run = lastRun
  // Only games with a server session can be submitted; AI games never are (ADR 0010).
  if (!run || (game.kind !== 'ranked' && game.kind !== 'race') || submitting || lastSubmit) return
  const name = cleanName(ui.nameInput.value)
  if (!name) {
    setStatus(ui.submitStatus, 'Use 1 to 16 letters, digits, spaces, or . _ ! ? -', 'error')
    ui.nameInput.focus()
    return
  }
  writeName(name)
  submitting = true
  ui.submitBtn.disabled = true
  setStatus(ui.submitStatus, 'Verifying your run on the server...')
  const r = await api.submitRun({
    sessionId: game.session.sessionId,
    name,
    ticks: run.ticks,
    score: run.score,
    finalHash: run.finalHash,
    inputs: run.inputs,
  })
  submitting = false
  ui.submitBtn.disabled = false
  // A new game may have started while the request was in flight.
  if (run !== lastRun) return
  if (!r.ok) {
    api.track({ name: 'submit_failed', code: /^[a-z_]{1,32}$/.test(r.code) ? r.code : 'http_error' })
    setStatus(ui.submitStatus, r.message, 'error')
    return
  }
  lastSubmit = r.value
  ui.submitForm.hidden = true
  const v = r.value
  let text = 'Verified and saved.'
  if (v.race) text = v.race.beat ? `Verified. You beat ${v.race.name}.` : `Verified. ${v.race.name} keeps the lead.`
  else if (v.rank) text = `Verified. Rank ${v.rank} on the leaderboard.`
  setStatus(ui.submitStatus, text, 'ok')
}

// --- Leaderboard and ghost races ------------------------------------------------------------------

/** The title demo keeps playing behind the leaderboard when it was opened from the title screen. */
function demoVisible(): boolean {
  return screen === 'title' || ((screen === 'board' || screen === 'stats') && boardFrom === 'title')
}

function closeBoard(): void {
  setScreen(boardFrom)
}

async function openBoard(): Promise<void> {
  boardFrom = screen === 'over' ? 'over' : 'title'
  setScreen('board')
  ui.boardList.replaceChildren()
  setStatus(ui.boardStatus, 'Loading verified runs...')
  const r = await api.leaderboard(10)
  if (screen !== 'board') return
  if (!r.ok) {
    setStatus(ui.boardStatus, r.message, 'error')
    return
  }
  if (r.value.length === 0) {
    setStatus(ui.boardStatus, 'No verified runs yet. Be the first.')
    return
  }
  setStatus(ui.boardStatus, '')
  ui.boardList.replaceChildren(...r.value.map(boardRow))
}

function boardRow(e: LeaderboardEntry): HTMLLIElement {
  // textContent only, never innerHTML: names come from other players.
  const li = document.createElement('li')
  li.className = 'board-row'
  if (lastSubmit && lastSubmit.runId === e.runId) li.classList.add('is-mine')
  const cell = (cls: string, text: string): HTMLSpanElement => {
    const span = document.createElement('span')
    span.className = cls
    span.textContent = text
    return span
  }
  const race = document.createElement('button')
  race.type = 'button'
  race.className = 'board-race'
  race.textContent = 'Race'
  race.setAttribute('aria-label', `Race the ghost of ${e.name}`)
  race.addEventListener('click', () => void raceGhost(e))
  li.append(
    cell('board-rank', String(e.rank)),
    cell('board-name', e.name),
    cell('board-score', e.score.toLocaleString('en-US')),
    cell('board-wave', `W${e.wave}`),
    race,
  )
  return li
}

// --- Stats ---------------------------------------------------------------------------------------

const SVG_NS = 'http://www.w3.org/2000/svg'

/** Bars as SVG attributes only. The strict CSP blocks inline style, so no style="" anywhere. */
function drawBars(svg: SVGSVGElement, points: { label: string; value: number }[], every: number): void {
  const W = 300
  const H = 80
  const base = H - 14
  const top = 8
  const max = Math.max(1, ...points.map((p) => p.value))
  const slot = W / Math.max(1, points.length)
  const kids: SVGElement[] = []
  points.forEach((p, i) => {
    const h = p.value === 0 ? 1 : Math.max(2, ((base - top) * p.value) / max)
    const rect = document.createElementNS(SVG_NS, 'rect')
    rect.setAttribute('class', p.value === 0 ? 'bar is-zero' : 'bar')
    rect.setAttribute('x', String(i * slot + slot * 0.15))
    rect.setAttribute('width', String(slot * 0.7))
    rect.setAttribute('y', String(base - h))
    rect.setAttribute('height', String(h))
    const title = document.createElementNS(SVG_NS, 'title')
    title.textContent = `${p.label}: ${p.value}`
    rect.append(title)
    kids.push(rect)
    if (i % every === 0) {
      const t = document.createElementNS(SVG_NS, 'text')
      t.setAttribute('x', String(i * slot + slot / 2))
      t.setAttribute('y', String(H - 2))
      t.setAttribute('text-anchor', 'middle')
      t.textContent = p.label
      kids.push(t)
    }
  })
  svg.replaceChildren(...kids)
}

function renderStats(s: Stats): void {
  const fmt = (n: number): string => n.toLocaleString('en-US')
  const pct = (n: number): string => `${Math.round(n * 100)}%`
  const cells: [string, string][] = [
    ['Verified runs', fmt(s.runs)],
    ['Best score', fmt(s.bestScore)],
    ['Average score', fmt(s.averageScore)],
    ['Average length', `${Math.round(s.averageTicks / 60)} s`],
    ['Ghost races', fmt(s.raceRuns)],
    ['Thrust, fire, turn', `${pct(s.inputShare.thrust)}, ${pct(s.inputShare.fire)}, ${pct(s.inputShare.turn)}`],
  ]
  ui.statGrid.replaceChildren(
    ...cells.map(([label, value]) => {
      const div = document.createElement('div')
      const dt = document.createElement('dt')
      dt.textContent = label
      const dd = document.createElement('dd')
      dd.textContent = value
      div.append(dt, dd)
      return div
    }),
  )
  // Every wave from 1 to the highest reached, so a gap shows as a short bar rather than a skipped label.
  const byWave = new Map(s.waves.map((w) => [w.wave, w.runs]))
  const top = Math.max(1, ...s.waves.map((w) => w.wave))
  const waves = Array.from({ length: top }, (_, i) => ({ label: String(i + 1), value: byWave.get(i + 1) ?? 0 }))
  drawBars(ui.chartWaves, waves, Math.max(1, Math.ceil(top / 10)))
  drawBars(
    ui.chartDaily,
    s.daily.map((d) => ({ label: d.date.slice(5), value: d.runs })),
    3,
  )
}

async function openStats(): Promise<void> {
  boardFrom = screen === 'over' ? 'over' : 'title'
  setScreen('stats')
  ui.statsBody.hidden = true
  setStatus(ui.statsStatus, 'Loading statistics...')
  const r = await api.stats()
  if (screen !== 'stats') return
  if (!r.ok) {
    setStatus(ui.statsStatus, r.message, 'error')
    return
  }
  if (r.value.runs === 0) {
    setStatus(ui.statsStatus, 'No verified runs yet. Play one and submit it.')
    return
  }
  setStatus(ui.statsStatus, '')
  renderStats(r.value)
  ui.statsBody.hidden = false
}

function closeStats(): void {
  setScreen(boardFrom)
}

async function raceGhost(e: LeaderboardEntry): Promise<void> {
  sound.unlock()
  for (const b of ui.boardList.querySelectorAll('button')) b.disabled = true
  setStatus(ui.boardStatus, `Loading the ghost of ${e.name}...`)
  const [g, s] = await Promise.all([api.ghost(e.runId), api.createSession(e.runId)])
  if (screen !== 'board') return
  for (const b of ui.boardList.querySelectorAll('button')) b.disabled = false
  if (!g.ok) {
    setStatus(ui.boardStatus, g.message, 'error')
    return
  }
  if (!s.ok) {
    setStatus(ui.boardStatus, s.message, 'error')
    return
  }
  if (g.value.seed !== s.value.seed) {
    setStatus(ui.boardStatus, 'That ghost could not be loaded.', 'error')
    return
  }
  await start({ session: s.value, ghost: g.value })
}

worker.onmessage = (e: MessageEvent<FromWorker>) => {
  const msg = e.data
  if (msg.type === 'over') {
    if (screen === 'playing' || screen === 'paused') showGameOver(msg.run)
    return
  }
  if (msg.type === 'ai-ghost') {
    if (game.kind === 'ai-race') game.ai = { score: msg.score, wave: msg.wave, ticks: msg.ticks }
    return
  }
  // Ignore stale demo frames that arrive after a game has started, and the reverse. A watched AI
  // game draws like a played one.
  const wantPlay = !demoVisible()
  if ((msg.mode !== 'demo') !== wantPlay) return
  latest = msg.state
  prevShipAngle = msg.prevShipAngle
  ghost = msg.ghost
  receivedAt = performance.now()
  onEvents(msg.events, msg.mode !== 'demo' && screen === 'playing')
  if (msg.mode !== 'demo') {
    updateHud(msg.state, msg.ghost)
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
    { state: latest, prevShipAngle, ghost, alpha, time: now / 1000, reducedMotion, demo: demoVisible() },
    effects,
  )
  requestAnimationFrame(frame)
}

// --- Buttons and lifecycle -----------------------------------------------------------------------

$('btn-start').addEventListener('click', () => void start())
$('btn-again').addEventListener('click', () => void start())
$('btn-resume').addEventListener('click', resume)
$('btn-watch').addEventListener('click', () => startAi('watch'))
$('btn-race-ai').addEventListener('click', () => startAi('ai-race'))
ui.quit.addEventListener('click', quitToTitle)
$('btn-board-title').addEventListener('click', () => void openBoard())
$('btn-board-over').addEventListener('click', () => void openBoard())
$('btn-board-back').addEventListener('click', closeBoard)
$('btn-stats-title').addEventListener('click', () => void openStats())
$('btn-stats-back').addEventListener('click', closeStats)
ui.submitForm.addEventListener('submit', (e) => {
  // Handled in script; the strict CSP (form-action 'none') would block a real form submission anyway.
  e.preventDefault()
  void submitRun()
})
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
    game: game.kind,
    seed: latest?.seed ?? null,
    ghost: ghost
      ? { tick: ghost.tick, score: ghost.score, phase: ghost.phase, alive: ghost.ship.alive, x: ghost.ship.x, y: ghost.ship.y }
      : null,
  }),
  lastRun: () => lastRun,
  lastSubmit: () => lastSubmit,
}
Object.defineProperty(window, 'kessler', { value: Object.freeze(debug) })

ui.best.textContent = best.toLocaleString('en-US')
setScreen('title')
layout()
send({ type: 'demo', seed: DEMO_SEED })
requestAnimationFrame(frame)
prefetchSession()
