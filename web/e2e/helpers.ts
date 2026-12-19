// Shared end-to-end helpers. Console errors are collected from page load and asserted empty at the end
// of every test. No test takes a screenshot. Playwright injects an inline style to take one, the
// strict CSP blocks it, and that harness noise would look like a product error (error log E2 and E7).

import { expect, type Page } from '@playwright/test'

export type Snapshot = {
  screen: string
  tick: number
  score: number
  lives: number
  wave: number
  debris: number
  bullets: number
  muted: boolean
  ship: { x: number; y: number; vx: number; vy: number; angle: number; alive: number } | null
  game: 'ranked' | 'race' | 'unranked' | 'watch' | 'ai-race'
  seed: number | null
  ghost: { tick: number; score: number; phase: number; alive: number; x: number; y: number } | null
}

export type RunRecord = { seed: number; ticks: number; score: number; finalHash: string }
export type RunResult = { runId: string; name: string; score: number; ranked: boolean; rank: number | null }

declare global {
  interface Window {
    kessler: { snapshot(): Snapshot; lastRun(): RunRecord | null; lastSubmit(): RunResult | null }
  }
}

export const snapshot = (page: Page): Promise<Snapshot> => page.evaluate(() => window.kessler.snapshot())

/** Collect console errors and uncaught exceptions from page load on. */
export function watchErrors(page: Page): string[] {
  return watchApiDown(page).errors
}

/**
 * Like watchErrors, but the browser's own network lines for failed /v1 requests go to `network`.
 * Chromium and WebKit print "Failed to load resource" for any failed or non-2xx fetch, and no page
 * script can suppress that. The API-down tests assert those lines stay few (the client backs off)
 * and that nothing else is ever logged.
 */
export function watchApiDown(page: Page): { errors: string[]; network: string[] } {
  const errors: string[] = []
  const network: string[] = []
  page.on('console', (m) => {
    if (m.type() !== 'error') return
    if (m.text().startsWith('Failed to load resource') && m.location().url.includes('/v1/')) network.push(m.text())
    else errors.push(m.text())
  })
  page.on('pageerror', (e) => errors.push(String(e)))
  return { errors, network }
}

/** Tap on touch devices, click elsewhere. */
export async function press(page: Page, name: string, isMobile: boolean): Promise<void> {
  const button = page.getByRole('button', { name, exact: true })
  if (isMobile) await button.tap()
  else await button.click()
}

/** Hold a pad down with a pointer for a while (touch pads listen to pointer events). */
export async function holdPad(page: Page, name: string, ms: number): Promise<void> {
  const box = await page.getByRole('button', { name, exact: true }).boundingBox()
  if (!box) throw new Error(`pad ${name} not visible`)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(ms)
  await page.mouse.up()
}

export async function startGame(page: Page, isMobile: boolean, query = ''): Promise<void> {
  await page.goto(`/${query}`)
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'title')
  await press(page, 'Launch', isMobile)
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'playing')
  await expect.poll(async () => (await snapshot(page)).tick, { timeout: 5000 }).toBeGreaterThan(10)
}

/** No horizontal scroll, and no visible element pokes past either side of the viewport. */
export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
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

