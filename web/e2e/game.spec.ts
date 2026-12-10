// End-to-end checks of the built game in Chromium and WebKit, at phone and desktop sizes.
//
// Console errors are collected from page load and asserted empty at the end of every test. These
// tests never take screenshots. Playwright injects an inline style to take one, the strict CSP
// blocks it, and that harness noise would look like a product error (error log E2 and E7).

import { expect, type Page, test } from '@playwright/test'
import idleDrift from '../../fixtures/replays/idle-drift.json' with { type: 'json' }

type Snapshot = {
  screen: string
  tick: number
  score: number
  lives: number
  wave: number
  debris: number
  bullets: number
  muted: boolean
  ship: { x: number; y: number; vx: number; vy: number; angle: number; alive: number } | null
}

type RunRecord = { seed: number; ticks: number; score: number; finalHash: string }

declare global {
  interface Window {
    kessler: { snapshot(): Snapshot; lastRun(): RunRecord | null }
  }
}

const snapshot = (page: Page): Promise<Snapshot> => page.evaluate(() => window.kessler.snapshot())

function watchErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('pageerror', (e) => errors.push(String(e)))
  return errors
}

/** Tap on touch devices, click elsewhere. */
async function press(page: Page, name: string, isMobile: boolean): Promise<void> {
  const button = page.getByRole('button', { name, exact: true })
  if (isMobile) await button.tap()
  else await button.click()
}

/** Hold a pad down with a pointer for a while (touch pads listen to pointer events). */
async function holdPad(page: Page, name: string, ms: number): Promise<void> {
  const box = await page.getByRole('button', { name, exact: true }).boundingBox()
  if (!box) throw new Error(`pad ${name} not visible`)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(ms)
  await page.mouse.up()
}

async function startGame(page: Page, isMobile: boolean, query = ''): Promise<void> {
  await page.goto(`/${query}`)
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'title')
  await press(page, 'Launch', isMobile)
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'playing')
  await expect.poll(async () => (await snapshot(page)).tick, { timeout: 5000 }).toBeGreaterThan(10)
}

/** No horizontal scroll, and no visible element pokes past either side of the viewport. */
async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const report = await page.evaluate(() => {
    const vw = window.innerWidth
    const offenders: string[] = []
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      const r = el.getBoundingClientRect()
      const style = getComputedStyle(el)
      if (r.width === 0 || style.visibility === 'hidden' || style.display === 'none') continue
      if (r.left < -1 || r.right > vw + 1) offenders.push(`${el.tagName}.${el.className} ${r.left}..${r.right}`)
    }
    return {
      vw,
      scrollWidth: document.documentElement.scrollWidth,
      visual: window.visualViewport ? Math.round(window.visualViewport.width) : vw,
      offenders,
    }
  })
  expect(report.offenders).toEqual([])
  expect(report.scrollWidth).toBeLessThanOrEqual(report.vw)
  expect(report.visual).toBe(report.vw)
}

test.describe('Kessler Run', () => {
  test('title screen loads with the demo running behind it', async ({ page }) => {
    const errors = watchErrors(page)
    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'Kessler Run' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Launch' })).toBeVisible()
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'title')
    // The worker is alive, so demo frames keep arriving.
    await expect.poll(async () => (await snapshot(page)).tick, { timeout: 5000 }).toBeGreaterThan(30)
    await expectNoHorizontalOverflow(page)
    expect(errors).toEqual([])
  })

  test('starting a game shows the HUD with three tugs on wave 1', async ({ page, isMobile }) => {
    const errors = watchErrors(page)
    await startGame(page, isMobile)
    const s = await snapshot(page)
    expect(s.screen).toBe('playing')
    expect(s.lives).toBe(3)
    expect(s.wave).toBe(1)
    expect(s.debris).toBeGreaterThan(0)
    await expect(page.locator('#score')).toHaveText('0')
    await expect(page.locator('#lives svg')).toHaveCount(3)
    if (isMobile) await expect(page.getByRole('button', { name: 'Fire', exact: true })).toBeVisible()
    await expectNoHorizontalOverflow(page)
    expect(errors).toEqual([])
  })

  test('the ship turns, thrusts, and fires on input', async ({ page, isMobile }) => {
    const errors = watchErrors(page)
    await startGame(page, isMobile, '?seed=4242')
    const before = await snapshot(page)

    if (isMobile) {
      for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Turn left', exact: true }).tap()
    } else {
      await page.keyboard.down('ArrowLeft')
      await page.waitForTimeout(250)
      await page.keyboard.up('ArrowLeft')
    }
    await expect.poll(async () => (await snapshot(page)).ship?.angle).not.toBe(before.ship?.angle)

    const turned = await snapshot(page)
    if (isMobile) await holdPad(page, 'Thrust', 500)
    else {
      await page.keyboard.down('ArrowUp')
      await page.waitForTimeout(500)
      await page.keyboard.up('ArrowUp')
    }
    const moved = await snapshot(page)
    expect(Math.abs(moved.ship!.vx) + Math.abs(moved.ship!.vy)).toBeGreaterThan(0)
    expect(moved.ship!.x !== turned.ship!.x || moved.ship!.y !== turned.ship!.y).toBe(true)

    if (isMobile) await page.getByRole('button', { name: 'Fire', exact: true }).tap()
    else await page.keyboard.press('Space')
    await expect.poll(async () => (await snapshot(page)).bullets, { timeout: 2000 }).toBeGreaterThan(0)
    expect(errors).toEqual([])
  })

  test('pause stops the simulation and resume continues it', async ({ page, isMobile }) => {
    const errors = watchErrors(page)
    await startGame(page, isMobile)
    if (isMobile) await press(page, 'Pause', true)
    else await page.keyboard.press('KeyP')
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'paused')
    await expect(page.getByRole('heading', { name: 'Paused' })).toBeVisible()
    const frozen = (await snapshot(page)).tick
    await page.waitForTimeout(500)
    expect((await snapshot(page)).tick).toBe(frozen)

    // While paused, the HUD toggle is also labeled Resume; use the overlay's button.
    if (isMobile) await page.locator('#btn-resume').tap()
    else await page.keyboard.press('KeyP')
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'playing')
    await expect.poll(async () => (await snapshot(page)).tick).toBeGreaterThan(frozen + 10)
    expect(errors).toEqual([])
  })

  test('a hidden tab pauses the game automatically', async ({ page, isMobile }) => {
    const errors = watchErrors(page)
    await startGame(page, isMobile)
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'paused')
    expect(errors).toEqual([])
  })

  test('mute toggles and is remembered', async ({ page, isMobile }) => {
    const errors = watchErrors(page)
    await startGame(page, isMobile)
    const mute = page.locator('#btn-mute')
    if (isMobile) await mute.tap()
    else await page.keyboard.press('KeyM')
    await expect(mute).toHaveAttribute('aria-pressed', 'true')
    await page.reload()
    await expect(page.locator('#btn-mute')).toHaveAttribute('aria-pressed', 'true')
    expect((await snapshot(page)).muted).toBe(true)
    expect(errors).toEqual([])
  })

  test('reduced motion still plays cleanly', async ({ page, isMobile }) => {
    const errors = watchErrors(page)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await startGame(page, isMobile)
    await expect.poll(async () => (await snapshot(page)).tick).toBeGreaterThan(60)
    expect(errors).toEqual([])
  })

  test('a browser run matches the golden replay, then game over and play again', async ({ page, isMobile }) => {
    test.skip(isMobile, 'one engine-wide run per browser is enough; it takes about 30 seconds')
    test.setTimeout(90_000)
    const errors = watchErrors(page)
    // The idle-drift fixture. This seed with no input loses all three tugs on its own.
    await startGame(page, false, `?seed=${idleDrift.seed}`)
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'over', { timeout: 60_000 })
    const run = await page.evaluate(() => window.kessler.lastRun())
    expect(run).not.toBeNull()
    expect(run!.ticks).toBe(idleDrift.ticks)
    expect(run!.score).toBe(idleDrift.final.score)
    expect(run!.finalHash).toBe(idleDrift.final.hash)
    await expect(page.locator('#final-score')).toHaveText(String(idleDrift.final.score))
    await expect(page.getByRole('heading', { name: 'Tug lost' })).toBeVisible()
    await expectNoHorizontalOverflow(page)

    await page.getByRole('button', { name: 'Play again' }).click()
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'playing')
    await expect.poll(async () => (await snapshot(page)).lives).toBe(3)
    expect(errors).toEqual([])
  })
})
