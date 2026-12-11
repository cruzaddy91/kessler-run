// Client for the Kessler Run API (api/, ADR 0004). Same origin under /v1, so the Content Security
// Policy keeps connect-src 'self'.
//
// Intent. The game must stay fully playable when the API is slow, down, or answers with something
// unexpected. Nothing here throws. Every call resolves to either { ok: true, value } or
// { ok: false, code, message } with a message fit to show a player, every call has a timeout, and every
// response body is checked against the shape the game relies on before it is used.

import type { RlePair } from '../sim/index.ts'

export type GhostSummary = { runId: string; name: string; score: number; wave: number; ticks: number }

export type Session = {
  sessionId: string
  seed: number
  /** Milliseconds since the epoch. */
  expiresAt: number
  maxTicks: number
  race: GhostSummary | null
}

export type RunResult = {
  runId: string
  name: string
  score: number
  wave: number
  ticks: number
  ranked: boolean
  rank: number | null
  race: { runId: string; name: string; score: number; beat: boolean } | null
}

export type LeaderboardEntry = { rank: number; runId: string; name: string; score: number; wave: number; ticks: number }

export type Stats = {
  runs: number
  rankedRuns: number
  raceRuns: number
  totalTicks: number
  averageScore: number
  averageTicks: number
  bestScore: number
  inputShare: { thrust: number; fire: number; turn: number }
  waves: { wave: number; runs: number }[]
  daily: { date: string; runs: number }[]
}

/** Events the server accepts (schema version 1). Every field is allowlisted on both sides. */
export type ClientEvent =
  | { name: 'screen_view'; screen: 'title' | 'board' | 'stats' | 'over' }
  | { name: 'run_start'; mode: 'solo' | 'race' }
  | { name: 'submit_failed'; code: string }

export type Ghost = GhostSummary & { seed: number; inputs: RlePair[] }

export type Submission = {
  sessionId: string
  name: string
  ticks: number
  score: number
  finalHash: string
  inputs: RlePair[]
}

export type Failure = { ok: false; status: number; code: string; message: string }
export type Result<T> = { ok: true; value: T } | Failure

/** Display names the server accepts. Kept identical to NAME_RE in api/src/kessler_api/models.py. */
export const NAME_RE = /^[A-Za-z0-9 ._!?-]{1,16}$/
export const NAME_MAX = 16
const RUN_ID_RE = /^[A-Za-z0-9_-]{16}$/

const OFFLINE = 'The leaderboard is unreachable right now. You can keep playing.'

// --- Shape checks for response bodies --------------------------------------------------------------

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const isInt = (v: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): v is number =>
  Number.isInteger(v) && (v as number) >= min && (v as number) <= max
const isStr = (v: unknown, max = 200): v is string => typeof v === 'string' && v.length <= max
const isRunId = (v: unknown): v is string => typeof v === 'string' && RUN_ID_RE.test(v)

function summary(v: unknown): GhostSummary | null {
  if (!isObj(v) || !isRunId(v.runId) || !isStr(v.name, NAME_MAX)) return null
  if (!isInt(v.score) || !isInt(v.wave) || !isInt(v.ticks)) return null
  return { runId: v.runId, name: v.name, score: v.score, wave: v.wave, ticks: v.ticks }
}

function session(v: unknown): Session | null {
  if (!isObj(v) || !isStr(v.sessionId, 64) || !isInt(v.seed, 0, 0xffffffff) || !isInt(v.maxTicks, 1)) return null
  const expires = isStr(v.expiresAt) ? Date.parse(v.expiresAt) : NaN
  if (!Number.isFinite(expires)) return null
  const race = v.race === null || v.race === undefined ? null : summary(v.race)
  if (v.race && !race) return null
  return { sessionId: v.sessionId, seed: v.seed, expiresAt: expires, maxTicks: v.maxTicks, race }
}

function runResult(v: unknown): RunResult | null {
  const s = summary(v)
  if (!s || !isObj(v) || typeof v.ranked !== 'boolean') return null
  if (v.rank !== null && !isInt(v.rank, 1)) return null
  let race: RunResult['race'] = null
  if (v.race !== null && v.race !== undefined) {
    const r = v.race
    if (!isObj(r) || !isRunId(r.runId) || !isStr(r.name, NAME_MAX) || !isInt(r.score) || typeof r.beat !== 'boolean') {
      return null
    }
    race = { runId: r.runId, name: r.name, score: r.score, beat: r.beat }
  }
  return { ...s, ranked: v.ranked, rank: v.rank as number | null, race }
}

function leaderboard(v: unknown): LeaderboardEntry[] | null {
  if (!isObj(v) || !Array.isArray(v.entries) || v.entries.length > 100) return null
  const out: LeaderboardEntry[] = []
  for (const e of v.entries) {
    const s = summary(e)
    if (!s || !isObj(e) || !isInt(e.rank, 1)) return null
    out.push({ ...s, rank: e.rank })
  }
  return out
}

function ghost(v: unknown): Ghost | null {
  const s = summary(v)
  if (!s || !isObj(v) || !isInt(v.seed, 0, 0xffffffff) || !Array.isArray(v.inputs)) return null
  if (v.inputs.length === 0 || v.inputs.length > 72_000) return null
  const inputs: RlePair[] = []
  for (const p of v.inputs) {
    if (!Array.isArray(p) || p.length !== 2 || !isInt(p[0], 0, 31) || !isInt(p[1], 1, 72_000)) return null
    inputs.push([p[0], p[1]])
  }
  return { ...s, seed: v.seed, inputs }
}

const share = (v: unknown): v is number => typeof v === 'number' && v >= 0 && v <= 1

function stats(v: unknown): Stats | null {
  if (!isObj(v) || v.schemaVersion !== 1) return null
  const { runs, rankedRuns, raceRuns, totalTicks, averageScore, averageTicks, bestScore } = v
  if (![runs, rankedRuns, raceRuns, totalTicks, averageScore, averageTicks, bestScore].every((n) => isInt(n))) return null
  const mix = v.inputShare
  if (!isObj(mix) || !share(mix.thrust) || !share(mix.fire) || !share(mix.turn)) return null
  if (!Array.isArray(v.waves) || v.waves.length > 50 || !Array.isArray(v.daily) || v.daily.length > 31) return null
  const waves: Stats['waves'] = []
  for (const w of v.waves) {
    if (!isObj(w) || !isInt(w.wave, 1, 50) || !isInt(w.runs)) return null
    waves.push({ wave: w.wave, runs: w.runs })
  }
  const daily: Stats['daily'] = []
  for (const d of v.daily) {
    if (!isObj(d) || !isStr(d.date, 10) || !/^\d{4}-\d\d-\d\d$/.test(d.date) || !isInt(d.runs)) return null
    daily.push({ date: d.date, runs: d.runs })
  }
  return {
    runs: runs as number,
    rankedRuns: rankedRuns as number,
    raceRuns: raceRuns as number,
    totalTicks: totalTicks as number,
    averageScore: averageScore as number,
    averageTicks: averageTicks as number,
    bestScore: bestScore as number,
    inputShare: { thrust: mix.thrust, fire: mix.fire, turn: mix.turn },
    waves,
    daily,
  }
}

// --- Transport -------------------------------------------------------------------------------------

/** Friendly text for the error codes the API documents (api/openapi.json). */
const MESSAGES: Record<string, string> = {
  session_expired: 'This run took too long to submit. Scores are kept on this device.',
  session_used: 'This run was already submitted.',
  verification_failed: 'The server could not verify this run, so it was not ranked.',
  run_too_long: 'Runs over 20 minutes cannot be verified.',
  run_not_found: 'That run is no longer available.',
  invalid_request: 'The name was not accepted. Use letters, digits, spaces, and . _ ! ? -',
}

/**
 * True once any API call has succeeded, false again after a telemetry failure. Telemetry only talks to an
 * API already known to be up, so a dead API is never probed by events and keeps its request budget.
 */
let reachable = false

async function call<T>(
  method: 'GET' | 'POST',
  path: string,
  body: unknown,
  check: (v: unknown) => T | null,
  timeoutMs: number,
): Promise<Result<T>> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), timeoutMs)
  try {
    const res = await fetch(path, {
      method,
      headers: body === undefined ? { accept: 'application/json' } : { 'content-type': 'application/json', accept: 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
      credentials: 'same-origin',
      signal: ctl.signal,
    })
    let data: unknown = null
    try {
      data = await res.json()
    } catch {
      data = null
    }
    if (!res.ok) {
      const err = isObj(data) && isObj(data.error) ? data.error : {}
      const code = isStr(err.code, 64) ? err.code : res.status >= 500 ? 'unavailable' : 'http_error'
      const message = MESSAGES[code] ?? (res.status >= 500 || res.status === 0 ? OFFLINE : 'The request was not accepted.')
      return { ok: false, status: res.status, code, message }
    }
    reachable = true
    const value = check(data)
    if (value === null) return { ok: false, status: res.status, code: 'bad_response', message: OFFLINE }
    return { ok: true, value }
  } catch {
    // Network failure, timeout, or a blocked request. Never rethrown: the game goes on offline.
    return { ok: false, status: 0, code: 'offline', message: OFFLINE }
  } finally {
    clearTimeout(timer)
  }
}

export const api = {
  createSession(raceRunId?: string): Promise<Result<Session>> {
    return call('POST', '/v1/sessions', raceRunId ? { raceRunId } : {}, session, 5000)
  },
  submitRun(sub: Submission): Promise<Result<RunResult>> {
    // A capped run replays in a few seconds on the server, so this waits longer than the reads.
    return call('POST', '/v1/runs', sub, runResult, 30_000)
  },
  leaderboard(limit = 10): Promise<Result<LeaderboardEntry[]>> {
    return call('GET', `/v1/leaderboard?limit=${limit}`, undefined, leaderboard, 8000)
  },
  stats(): Promise<Result<Stats>> {
    return call('GET', '/v1/stats', undefined, stats, 8000)
  },
  /**
   * Fire and forget, and only while the API is known to be up. Never awaited, never throws, and drops the event on any failure: telemetry must not
   * slow the game or surface an error to a player.
   */
  track(event: ClientEvent): void {
    if (!reachable) return
    try {
      void fetch('/v1/events', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ schemaVersion: 1, events: [event] }),
        keepalive: true,
        credentials: 'same-origin',
      }).then(
        (res) => {
          if (!res.ok) reachable = false
        },
        () => {
          reachable = false
        },
      )
    } catch {
      // A browser without fetch keepalive support simply sends nothing.
    }
  },
  ghost(runId: string): Promise<Result<Ghost>> {
    if (!RUN_ID_RE.test(runId)) return Promise.resolve({ ok: false, status: 0, code: 'run_not_found', message: MESSAGES.run_not_found! })
    return call('GET', `/v1/runs/${runId}/ghost`, undefined, ghost, 8000)
  },
}

/** Normalize and check a display name. Returns the trimmed name, or null when the server would refuse it. */
export function cleanName(raw: string): string | null {
  const name = raw.trim()
  return NAME_RE.test(name) ? name : null
}

/** Exported for unit tests. */
/** Exported for unit tests. */
export const testing = { setReachable: (v: boolean): void => { reachable = v } }

export const checks = { session, runResult, leaderboard, ghost, stats }
