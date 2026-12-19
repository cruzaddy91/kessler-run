// Light and dark themes follow the device setting, and every word on every screen stays readable.
//
// Intent. Contrast is measured, not eyeballed: each visible text element's computed color against the
// color behind it, with translucent layers (the cards) blended down to the page background. 4.5 to 1
// is the Web Content Accessibility Guidelines AA minimum for body text, used here for all text.

import { expect, type Page, test } from '@playwright/test'
import { press, snapshot, startGame, watchErrors } from './helpers.ts'

const BG = { light: 'rgb(243, 245, 250)', dark: 'rgb(5, 7, 13)' } as const

/**
 * Answer the submit and the leaderboard here instead of on the shared test API. Its board lists ten
 * runs, and every idle run ties, so extra submissions would push another spec's run off the list.
 */
async function cannedBoard(page: Page): Promise<void> {
  const run = (n: number) => ({
    runId: String(n).repeat(16),
    name: `Theme ${n}`,
    score: 75,
    wave: 1,
    ticks: 1440,
    createdAt: '2026-12-19T12:00:00Z',
    rank: n,
  })
  await page.route('**/v1/runs', (route) => route.fulfill({ status: 201, json: { ...run(1), ranked: true, race: null } }))
  await page.route('**/v1/leaderboard*', (route) => route.fulfill({ json: { entries: [run(1), run(2)] } }))
}

/** Every visible text element under 4.5 to 1 or under 11 CSS pixels, plus how many were measured. */
async function hardToRead(page: Page): Promise<{ measured: number; low: string[] }> {
  return page.evaluate(() => {
    type C = [number, number, number, number]
    const parse = (s: string): C => {
      const n = (s.match(/[\d.]+/g) ?? []).map(Number)
      return [n[0] ?? 0, n[1] ?? 0, n[2] ?? 0, n[3] ?? 1]
    }
    const over = (a: C, b: C): C => [0, 1, 2].map((i) => a[i]! * a[3] + b[i]! * (1 - a[3])).concat(1) as C
    const lum = (c: C): number => {
      const [r, g, b] = c.slice(0, 3).map((v) => {
        const x = v / 255
        return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
    }
    const low: string[] = []
    let measured = 0
    for (const el of document.querySelectorAll<HTMLElement | SVGElement>('body *')) {
      const own = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim() !== '')
      const st = getComputedStyle(el)
      const box = el.getBoundingClientRect()
      if (!own || st.visibility === 'hidden' || box.width === 0 || box.height === 0 || el.closest('noscript')) continue
      const layers: C[] = []
      for (let p: Element | null = el; p; p = p.parentElement) layers.push(parse(getComputedStyle(p).backgroundColor))
      let bg = layers.pop()!
      while (layers.length) bg = over(layers.pop()!, bg)
      const fg = over(parse(el instanceof SVGElement ? st.fill : st.color), bg)
      const [a, b] = [lum(fg), lum(bg)]
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
      measured += 1
      // Chart labels are sized in view box units, so scale them to what the screen shows.
      const svg = el.closest('svg')
      const scale = svg?.viewBox.baseVal ? svg.getBoundingClientRect().width / svg.viewBox.baseVal.width : 1
      const size = parseFloat(st.fontSize) * scale
      if (size < 11) low.push(`${el.tagName}#${el.id}.${el.getAttribute('class') ?? ''} ${size.toFixed(1)}px`)
      if (ratio < 4.5) low.push(`${el.tagName}#${el.id}.${el.getAttribute('class') ?? ''} ${ratio.toFixed(2)}`)
    }
    return { measured, low }
  })
}

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} theme`, () => {
    test.use({ colorScheme: scheme })

    test('text is readable on every screen', async ({ page, isMobile }) => {
      test.setTimeout(120_000)
      const errors = watchErrors(page)
      await cannedBoard(page)
      const check = async (where: string): Promise<void> => {
        const r = await hardToRead(page)
        expect(r.measured, where).toBeGreaterThan(3)
        expect(r.low, where).toEqual([])
      }
      await startGame(page, isMobile)
      await expect(page.locator('body')).toHaveCSS('background-color', BG[scheme])
      await check('playing')
      await press(page, 'Pause', isMobile)
      await check('paused')
      // By id: the pause icon is also labeled Resume while the game is paused.
      const resume = page.locator('#btn-resume')
      await (isMobile ? resume.tap() : resume.click())
      await expect(page.locator('body')).toHaveAttribute('data-screen', 'over', { timeout: 60_000 })
      await check('over')
      await page.locator('#player-name').fill(`Theme ${scheme}`)
      await press(page, 'Submit', isMobile)
      await expect(page.locator('#submit-status')).toContainText('Verified', { timeout: 15_000 })
      await check('submitted')
      await press(page, 'Leaderboard', isMobile)
      // One row is the player's own, which has its own color.
      await expect(page.locator('.board-row')).toHaveCount(2)
      await expect(page.locator('.board-row.is-mine')).toHaveCount(1)
      await check('board')
      await page.goto('/')
      await check('title')
      await press(page, 'Stats', isMobile)
      await expect(page.locator('#stats-body')).toBeVisible()
      await check('stats')
      await page.goto('/?seed=19')
      await press(page, 'Race the AI', isMobile)
      await expect.poll(async () => (await snapshot(page)).ghost?.tick ?? 0).toBeGreaterThan(5)
      await check('race')
      expect(errors).toEqual([])
    })
  })
}
