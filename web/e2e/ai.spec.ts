// The trained AI pilot in the browser (ADR 0010): Watch the AI and Race the AI, in Chromium and
// WebKit at phone and desktop sizes. Console errors are asserted empty, as in every spec.

import { expect, test } from '@playwright/test'
import { expectNoHorizontalOverflow, press, snapshot, watchErrors } from './helpers.ts'

test.describe('AI pilot', () => {
  test('Watch the AI flies the tug with no input, and the title screen is one click away', async ({ page, isMobile }) => {
    const errors = watchErrors(page)
    await page.goto('/?seed=10000')
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'title')
    await press(page, 'Watch the AI', isMobile)
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'playing')
    await expect(page.locator('body')).toHaveClass(/\bwatch\b/)
    await expect(page.locator('.hud-ai')).toBeVisible()
    const first = await snapshot(page)
    expect(first.game).toBe('watch')
    // Nobody touches anything, yet the ship turns and the AI scores.
    await expect.poll(async () => (await snapshot(page)).score, { timeout: 15_000 }).toBeGreaterThan(0)
    const later = await snapshot(page)
    expect(later.seed).toBe(10_000)
    expect(later.ship?.angle).not.toBe(first.ship?.angle)
    await expectNoHorizontalOverflow(page)

    await press(page, 'Pause', isMobile)
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'paused')
    await press(page, 'Title screen', isMobile)
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'title')
    await expect(page.locator('body')).not.toHaveClass(/\bwatch\b/)
    // The demo flies again behind the title.
    const t0 = (await snapshot(page)).tick
    await expect.poll(async () => (await snapshot(page)).tick, { timeout: 5000 }).not.toBe(t0)
    expect(errors).toEqual([])
  })

  test('Watch the AI ends on its own game over screen, unranked', async ({ page, isMobile }) => {
    test.setTimeout(90_000)
    const errors = watchErrors(page)
    // Seed 1187 is the AI's shortest game in the first 1,500 seeds: 1,296 ticks, about 22 seconds.
    await page.goto('/?seed=1187')
    await press(page, 'Watch the AI', isMobile)
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'over', { timeout: 60_000 })
    expect(await snapshot(page)).toMatchObject({ game: 'watch', score: 3200 })
    await expect(page.locator('#submit-form')).toBeHidden()
    await expect(page.locator('#submit-status')).toHaveText('AI runs are never ranked.')
    await expectNoHorizontalOverflow(page)
    expect(errors).toEqual([])
  })

  test('Race the AI flies the AI as a ghost and compares scores at game over, unranked', async ({ page, isMobile }) => {
    test.setTimeout(90_000)
    const errors = watchErrors(page)
    // Seed 19 is the idle-drift replay: a player who does nothing loses every tug in about 24 seconds.
    await page.goto('/?seed=19')
    await press(page, 'Race the AI', isMobile)
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'playing')
    await expect(page.locator('#hud-ghost')).toBeVisible()
    await expect(page.locator('#ghost-label')).toHaveText('AI')
    expect((await snapshot(page)).game).toBe('ai-race')
    await expect.poll(async () => (await snapshot(page)).ghost?.score ?? 0, { timeout: 15_000 }).toBeGreaterThan(0)
    await expectNoHorizontalOverflow(page)

    await expect(page.locator('body')).toHaveAttribute('data-screen', 'over', { timeout: 60_000 })
    await expect(page.locator('#over-kicker')).toHaveText('Race the AI')
    await expect(page.locator('#race-result')).toHaveText(/AI/)
    await expect(page.locator('#submit-form')).toBeHidden()
    await expect(page.locator('#submit-status')).toHaveText(/not ranked/)
    expect(errors).toEqual([])
  })
})
