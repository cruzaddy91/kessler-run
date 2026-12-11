// The stats screen and client events, against the real API (in-memory repository, fixed seed 19).
//
// Intent. Stats must only ever reflect verified runs, render with no inline style (the strict CSP
// blocks it), fit a phone screen, and leave the game playable when the API is down.

import { expect, test } from '@playwright/test'
import idleDrift from '../../fixtures/replays/idle-drift.json' with { type: 'json' }
import { expectNoHorizontalOverflow, press, startGame, watchApiDown, watchErrors } from './helpers.ts'

test.describe('Stats screen', () => {
  test('opens from the title, draws charts after a verified run, and goes back', async ({ page, isMobile }, info) => {
    test.setTimeout(120_000)
    const errors = watchErrors(page)
    const events: string[] = []
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().endsWith('/v1/events')) events.push(r.postData() ?? '')
    })

    // Verify one run first, so the screen has something to show.
    await startGame(page, isMobile)
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'over', { timeout: 60_000 })
    const [engine, size] = info.project.name.split('-')
    await page.locator('#player-name').fill(`Stat ${engine!.slice(0, 5)} ${size!.slice(0, 2)}`)
    await press(page, 'Submit', isMobile)
    await expect(page.locator('#submit-status')).toContainText('Verified', { timeout: 15_000 })

    await page.goto('/')
    await press(page, 'Stats', isMobile)
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'stats')
    await expect(page.locator('#stats-body')).toBeVisible()
    await expect(page.locator('#stat-grid')).toContainText('Best score')
    await expect(page.locator('#stat-grid')).toContainText(idleDrift.final.score.toLocaleString('en-US'))
    await expect(page.locator('#chart-waves rect.bar:not(.is-zero)')).not.toHaveCount(0)
    await expect(page.locator('#chart-daily rect')).toHaveCount(14)
    // No inline style anywhere on the screen: the Content Security Policy forbids it.
    await expect(page.locator('#stats [style]')).toHaveCount(0)
    await expectNoHorizontalOverflow(page)

    await press(page, 'Back', isMobile)
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'title')
    expect(events.some((e) => e.includes('"screen":"stats"'))).toBe(true)
    expect(errors).toEqual([])
  })

  test('says so when the API is down, and the game still launches', async ({ page, isMobile }) => {
    const { errors } = watchApiDown(page)
    await page.route('**/v1/**', (route) => route.abort('connectionrefused'))
    await page.goto('/')
    await press(page, 'Stats', isMobile)
    await expect(page.locator('#stats-status')).toContainText('unreachable')
    await expect(page.locator('#stats-body')).toBeHidden()
    await press(page, 'Back', isMobile)
    await press(page, 'Launch', isMobile)
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'playing')
    expect(errors).toEqual([])
  })
})
