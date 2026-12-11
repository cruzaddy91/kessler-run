import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, checks, cleanName, testing } from './api.ts'

const RUN = 'AbCdEfGh_-123456'

function reply(status: number, body: unknown): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('cleanName', () => {
  it('trims and accepts names the server accepts', () => {
    expect(cleanName('  Ace Pilot ')).toBe('Ace Pilot')
    expect(cleanName('a.b_c!d?e-f')).toBe('a.b_c!d?e-f')
    expect(cleanName('x'.repeat(16))).toBe('x'.repeat(16))
  })

  it('refuses names the server would refuse', () => {
    for (const bad of ['', '   ', 'x'.repeat(17), '<script>', 'naïve', 'a\nb', 'semi;colon']) {
      expect(cleanName(bad)).toBeNull()
    }
  })
})

describe('response shape checks', () => {
  it('accepts a session and parses its expiry', () => {
    const s = checks.session({ sessionId: 's'.repeat(24), seed: 19, expiresAt: '2026-12-10T12:00:00Z', maxTicks: 72000, race: null })
    expect(s?.expiresAt).toBe(Date.parse('2026-12-10T12:00:00Z'))
  })

  it('rejects malformed sessions', () => {
    expect(checks.session(null)).toBeNull()
    expect(checks.session({ sessionId: 's', seed: -1, expiresAt: '2026-12-10T12:00:00Z', maxTicks: 1 })).toBeNull()
    expect(checks.session({ sessionId: 's', seed: 1, expiresAt: 'soon', maxTicks: 1 })).toBeNull()
    expect(checks.session({ sessionId: 's', seed: 1, expiresAt: '2026-12-10T12:00:00Z', maxTicks: 1, race: { runId: 'x' } })).toBeNull()
  })

  it('rejects ghosts with out-of-range input pairs', () => {
    const base = { runId: RUN, name: 'A', score: 1, wave: 1, ticks: 3, seed: 19 }
    expect(checks.ghost({ ...base, inputs: [[0, 3]] })?.inputs).toEqual([[0, 3]])
    expect(checks.ghost({ ...base, inputs: [] })).toBeNull()
    expect(checks.ghost({ ...base, inputs: [[32, 1]] })).toBeNull()
    expect(checks.ghost({ ...base, inputs: [[0, 0]] })).toBeNull()
    expect(checks.ghost({ ...base, inputs: [[0, 1.5]] })).toBeNull()
    expect(checks.ghost({ ...base, inputs: [[0, 1, 2]] })).toBeNull()
  })

  it('rejects leaderboards that are too long or carry a bad entry', () => {
    const e = { rank: 1, runId: RUN, name: 'A', score: 5, wave: 1, ticks: 9 }
    expect(checks.leaderboard({ entries: [e] })).toHaveLength(1)
    expect(checks.leaderboard({ entries: Array.from({ length: 101 }, () => e) })).toBeNull()
    expect(checks.leaderboard({ entries: [{ ...e, runId: 'short' }] })).toBeNull()
    expect(checks.leaderboard({ entries: [{ ...e, name: 'x'.repeat(17) }] })).toBeNull()
  })
})

describe('transport never throws', () => {
  it('maps a refused connection to the offline message', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))))
    const r = await api.leaderboard()
    expect(r).toMatchObject({ ok: false, status: 0, code: 'offline' })
    if (!r.ok) expect(r.message).toMatch(/keep playing/)
  })

  it('maps a 5xx without a JSON body to unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(reply(503, '<html>busy</html>'))))
    expect(await api.createSession()).toMatchObject({ ok: false, status: 503, code: 'unavailable' })
  })

  it('uses the friendly text for a documented error code', async () => {
    const body = { error: { code: 'session_used', message: 'server text', requestId: 'r' } }
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(reply(409, body))))
    const r = await api.submitRun({ sessionId: 's', name: 'A', ticks: 1, score: 0, finalHash: '00000000', inputs: [[0, 1]] })
    expect(r).toMatchObject({ ok: false, code: 'session_used', message: 'This run was already submitted.' })
  })

  it('treats a 200 with the wrong shape as a bad response', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(reply(200, { entries: 'nope' }))))
    expect(await api.leaderboard()).toMatchObject({ ok: false, code: 'bad_response' })
  })

  it('refuses a malformed run id without touching the network', async () => {
    const f = vi.fn()
    vi.stubGlobal('fetch', f)
    expect(await api.ghost('../../etc')).toMatchObject({ ok: false, code: 'run_not_found' })
    expect(f).not.toHaveBeenCalled()
  })

  it('sends JSON to the same-origin path', async () => {
    const calls: [string, RequestInit][] = []
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      calls.push([url, init])
      return Promise.resolve(reply(201, { sessionId: 's'.repeat(24), seed: 7, expiresAt: '2026-12-10T12:00:00Z', maxTicks: 72000, race: null }))
    })
    const r = await api.createSession(RUN)
    expect(r.ok).toBe(true)
    const [url, init] = calls[0]!
    expect(url).toBe('/v1/sessions')
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toEqual({ raceRunId: RUN })
  })
})

describe('stats', () => {
  const good = {
    schemaVersion: 1,
    runs: 3,
    rankedRuns: 2,
    raceRuns: 1,
    totalTicks: 4000,
    averageScore: 900,
    averageTicks: 1333,
    bestScore: 2000,
    inputShare: { thrust: 0.2, fire: 0.1, turn: 0.4 },
    waves: [{ wave: 1, runs: 2 }, { wave: 3, runs: 1 }],
    daily: [{ date: '2026-12-10', runs: 3 }],
  }

  it('accepts a well formed body', () => {
    expect(checks.stats(good)?.bestScore).toBe(2000)
  })

  it('rejects wrong versions, bad shares, and bad buckets', () => {
    expect(checks.stats({ ...good, schemaVersion: 2 })).toBeNull()
    expect(checks.stats({ ...good, inputShare: { thrust: 2, fire: 0, turn: 0 } })).toBeNull()
    expect(checks.stats({ ...good, waves: [{ wave: 0, runs: 1 }] })).toBeNull()
    expect(checks.stats({ ...good, daily: [{ date: 'yesterday', runs: 1 }] })).toBeNull()
    expect(checks.stats({ ...good, runs: -1 })).toBeNull()
    expect(checks.stats(null)).toBeNull()
  })

  it('loads through the client and fails soft offline', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(200, good)))
    const r = await api.stats()
    expect(r.ok && r.value.runs).toBe(3)
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('down')))
    const off = await api.stats()
    expect(off).toMatchObject({ ok: false, code: 'offline' })
  })
})

describe('track', () => {
  it('sends nothing until the API has answered once, and stops after a failure', async () => {
    testing.setReachable(false)
    const f = vi.fn().mockResolvedValue(new Response(null, { status: 503 }))
    vi.stubGlobal('fetch', f)
    api.track({ name: 'run_start', mode: 'solo' })
    expect(f).not.toHaveBeenCalled()
    testing.setReachable(true)
    api.track({ name: 'run_start', mode: 'solo' })
    expect(f).toHaveBeenCalledTimes(1)
    await Promise.resolve()
    await Promise.resolve()
    api.track({ name: 'run_start', mode: 'solo' })
    expect(f).toHaveBeenCalledTimes(1)
  })

  it('posts a versioned batch with keepalive and never throws', () => {
    testing.setReachable(true)
    const f = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', f)
    api.track({ name: 'screen_view', screen: 'stats' })
    const [url, init] = f.mock.calls[0]!
    expect(url).toBe('/v1/events')
    expect(init.keepalive).toBe(true)
    expect(JSON.parse(init.body)).toEqual({ schemaVersion: 1, events: [{ name: 'screen_view', screen: 'stats' }] })
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('down')))
    expect(() => api.track({ name: 'run_start', mode: 'solo' })).not.toThrow()
    vi.stubGlobal('fetch', vi.fn(() => { throw new Error('sync') }))
    expect(() => api.track({ name: 'run_start', mode: 'solo' })).not.toThrow()
  })
})
