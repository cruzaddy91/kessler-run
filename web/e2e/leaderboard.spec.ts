// The verified leaderboard and ghost races, end to end, against the real API.
//
// playwright.config.ts starts the FastAPI service with the in-memory repository and a fixed seed of
// 19, so a game left alone ends by itself in 1,414 ticks (the idle-drift golden replay). The server
// replays every submission, so these tests prove the browser's recording verifies in Python.

import { expect, type Page, test } from '@playwright/test'
import idleDrift from '../../fixtures/replays/idle-drift.json' with { type: 'json' }
import { expectNoHorizontalOverflow, press, snapshot, startGame, watchApiDown, watchErrors } from './helpers.ts'

/** A display name unique to the browser project, so parallel projects do not collide. */
function nameFor(project: string): string {
  const [engine, size] = project.split('-')
  return `E2E ${engine!.slice(0, 6)} ${size!.slice(0, 2)}`
}

async function playIdleToGameOver(page: Page, isMobile: boolean): Promise<void> {
  await startGame(page, isMobile)
  const s = await snapshot(page)
  expect(s.game).toBe('ranked')
  expect(s.seed).toBe(idleDrift.seed)
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'over', { timeout: 60_000 })
}

test.describe('Verified leaderboard', () => {
  test('a finished run is verified, listed, and raced as a ghost', async ({ page, isMobile }, info) => {
    test.setTimeout(120_000)
    const errors = watchErrors(page)
    const name = nameFor(info.project.name)

    await playIdleToGameOver(page, isMobile)
    await expect(page.locator('#final-score')).toHaveText(String(idleDrift.final.score))
    const form = page.locator('#submit-form')
    await expect(form).toBeVisible()
    await page.locator('#player-name').fill(name)
    await press(page, 'Submit', isMobile)
    await expect(page.locator('#submit-status')).toContainText('Verified. Rank', { timeout: 15_000 })
    await expect(form).toBeHidden()
    const result = await page.evaluate(() => window.kessler.lastSubmit())
    expect(result).toMatchObject({ name, score: idleDrift.final.score, ranked: true })
    await expectNoHorizontalOverflow(page)

    // The leaderboard lists the run, marked as ours.
    await press(page, 'Leaderboard', isMobile)
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'board')
    const row = page.locator('.board-row', { hasText: name })
    await expect(row).toHaveCount(1)
    await expect(row).toHaveClass(/is-mine/)
    await expect(row.locator('.board-score')).toHaveText(String(idleDrift.final.score))
    await expectNoHorizontalOverflow(page)

    // Race our own ghost. With no input from either side, the ghost flies exactly where we do.
    const race = row.getByRole('button', { name: `Race the ghost of ${name}` })
    if (isMobile) await race.tap()
    else await race.click()
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'playing')
    await expect(page.locator('body')).toHaveClass(/race/)
    await expect(page.locator('#hud-ghost')).toBeVisible()
    await expect.poll(async () => (await snapshot(page)).ghost?.tick ?? 0, { timeout: 5000 }).toBeGreaterThan(30)
    const s = await snapshot(page)
    expect(s.game).toBe('race')
    expect(s.seed).toBe(idleDrift.seed)
    expect(s.ghost!.tick).toBe(s.tick)
    expect([s.ghost!.x, s.ghost!.y]).toEqual([s.ship!.x, s.ship!.y])
    await expectNoHorizontalOverflow(page)
    expect(errors).toEqual([])
  })

  test('a bad name is refused in the page before any request', async ({ page, isMobile }) => {
    test.skip(isMobile, 'one engine-wide check per browser is enough; it takes about 25 seconds')
    test.setTimeout(90_000)
    const errors = watchErrors(page)
    let posts = 0
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().endsWith('/v1/runs')) posts += 1
    })
    await playIdleToGameOver(page, false)
    await page.locator('#player-name').fill('<b>bold</b>')
    await page.locator('#player-name').press('Enter')
    await expect(page.locator('#submit-status')).toHaveText(/letters, digits/)
    await expect(page.locator('#submit-status')).toHaveClass(/is-error/)
    // Typing in the field never reached the game: Enter did not restart it.
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'over')
    expect(posts).toBe(0)
    expect(errors).toEqual([])
  })

  test('the leaderboard opens from the title screen and goes back', async ({ page, isMobile }) => {
    const errors = watchErrors(page)
    await page.goto('/')
    await press(page, 'Leaderboard', isMobile)
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'board')
    await expect(page.getByRole('heading', { name: 'Leaderboard' })).toBeVisible()
    await expect(page.locator('#board-status')).not.toHaveText('Loading verified runs...')
    // The title demo keeps running behind the board.
    const t = (await snapshot(page)).tick
    await expect.poll(async () => (await snapshot(page)).tick).toBeGreaterThan(t)
    await expectNoHorizontalOverflow(page)
    await press(page, 'Back', isMobile)
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'title')
    expect(errors).toEqual([])
  })
})

test.describe('API down', () => {
  for (const mode of ['refused', '503'] as const) {
    test(`the game still plays when the API is ${mode === 'refused' ? 'unreachable' : 'failing'}`, async ({
      page,
      isMobile,
    }) => {
      const { errors, network } = watchApiDown(page)
      let apiCalls = 0
      await page.route('**/v1/**', (route) => {
        apiCalls += 1
        return mode === 'refused'
          ? route.abort('connectionrefused')
          : route.fulfill({ status: 503, contentType: 'text/plain', body: 'Service Unavailable' })
      })
      await page.goto('/')
      await press(page, 'Launch', isMobile)
      await expect(page.locator('body')).toHaveAttribute('data-screen', 'playing', { timeout: 5000 })
      await expect.poll(async () => (await snapshot(page)).tick, { timeout: 5000 }).toBeGreaterThan(30)
      expect((await snapshot(page)).game).toBe('unranked')

      if (isMobile) await press(page, 'Pause', true)
      else await page.keyboard.press('KeyP')
      await expect(page.locator('body')).toHaveAttribute('data-screen', 'paused')

      await page.goto('/')
      await press(page, 'Leaderboard', isMobile)
      await expect(page.locator('#board-status')).toHaveText(/unreachable/)
      await expect(page.locator('#board-status')).toHaveClass(/is-error/)
      await press(page, 'Back', isMobile)
      await expect(page.locator('body')).toHaveAttribute('data-screen', 'title')
      expect(errors).toEqual([])
      // Two page loads: one session attempt each (then back off), plus one leaderboard request.
      expect(apiCalls).toBeLessThanOrEqual(3)
      expect(network.length).toBeLessThanOrEqual(apiCalls)
    })
  }
})
