import { expect, test, type Locator } from '@playwright/test'
import { COACH_TOUR_STEPS } from '../apps/web/src/lib/coach-tour'
import { openSource, skipCoachAndOpenEditor } from './helpers'

async function checkForkLink(link: Locator) {
  await expect(link).toHaveAttribute('href', 'https://github.com/zmkee/keebart-zmk-config/fork')
  await expect(link).toHaveAttribute('target', '_blank')
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  await expect(link).toBeInViewport({ ratio: 1 })
  await checkControl(link)
  await expect(link).toHaveCSS('outline-color', await link.evaluate(el => getComputedStyle(el).color))
}

async function checkControl(control: Locator) {
  await expect(control).toBeFocused()
  await expect(control).not.toHaveCSS('outline-style', 'none')
  await checkContrast(control)
  await checkContrast(control, true)
  const box = await control.boundingBox()
  expect(box!.width).toBeGreaterThanOrEqual(24)
  expect(box!.height).toBeGreaterThanOrEqual(24)
}

async function checkPanel(panel: Locator) {
  await expect(panel).toBeInViewport({ ratio: 1 })
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
}

async function checkContrast(element: Locator, focus = false) {
  const ratio = await element.evaluate((el, focus) => {
    function luminance(rgb: string) {
      const [r, g, b] = rgb.match(/\d+/g)!.map(byte => {
        const c = Number(byte) / 255
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    let surface = focus ? el.parentElement! : el
    while (getComputedStyle(surface).backgroundColor === 'rgba(0, 0, 0, 0)') surface = surface.parentElement!
    const bg = luminance(getComputedStyle(surface).backgroundColor)
    const ink = luminance(getComputedStyle(el)[focus ? 'outlineColor' : 'color'])
    return (Math.max(ink, bg) + 0.05) / (Math.min(ink, bg) + 0.05)
  }, focus)
  expect(ratio).toBeGreaterThanOrEqual(focus ? 3 : 4.5)
}

const viewports = [{ width: 360, height: 640 }, { width: 412, height: 915 }, { width: 1280, height: 720 }]
const cases = viewports.flatMap(viewport => ['light', 'dark'].map(scheme => ({ viewport, scheme })))

for (const { viewport, scheme } of cases) {
  test(`Keebart fork guidance fits the tour and GitHub picker in ${scheme} mode at ${viewport.width}×${viewport.height}`, async ({ page, context }) => {
    await page.setViewportSize(viewport)
    await page.addInitScript(value => localStorage.setItem('color-scheme-preference', value), scheme)
    await context.grantPermissions(['clipboard-write', 'clipboard-read'])
    await page.route('**/github/installation', route => route.fulfill({ status: 401 }))
    await page.goto('/')
    await expect(page.locator('html')).toHaveAttribute('data-color-scheme', scheme)
    const tour = page.locator('.coach-tip')
    const total = COACH_TOUR_STEPS.length
    expect(await tour.evaluate(el => el.contains(document.activeElement))).toBe(true)
    for (let i = 1; i < total; i++) {
      const expected = COACH_TOUR_STEPS[i - 1]
      await expect(tour).toContainText(`${i} / ${total}`)
      await expect(tour.getByRole('heading')).toHaveText(expected.title)
      await expect(tour.getByRole('link')).toHaveCount(0)
      expect(await tour.evaluate(el => el.contains(document.activeElement))).toBe(true)
      await checkPanel(tour)
      await checkContrast(tour.locator('.coach-title'))
      await checkContrast(tour.locator('.coach-body'))
      for (const btn of await tour.locator('button').all()) {
        const box = await btn.boundingBox()
        expect(box!.width).toBeGreaterThanOrEqual(24)
        expect(box!.height).toBeGreaterThanOrEqual(24)
      }
      const hole = page.locator('.coach-hole')
      await expect(hole).toBeVisible()
      const [tipBox, holeBox] = await Promise.all([tour.boundingBox(), hole.boundingBox()])
      const overlaps =
        tipBox!.x < holeBox!.x + holeBox!.width &&
        tipBox!.x + tipBox!.width > holeBox!.x &&
        tipBox!.y < holeBox!.y + holeBox!.height &&
        tipBox!.y + tipBox!.height > holeBox!.y
      expect(overlaps).toBe(false)
      await page.keyboard.press('ArrowRight')
    }
    await expect(tour.getByRole('heading')).toHaveText('Bring your own keymap')
    await expect(tour).toContainText(`${total} / ${total}`)
    expect(await tour.evaluate(el => el.contains(document.activeElement))).toBe(true)
    await expect(tour).toContainText(/enable GitHub Actions.*install the ZMKee GitHub App/)
    await checkPanel(tour)
    await checkContrast(tour.locator('.coach-title'))
    for (const name of ['Back', 'Done', 'Paste .keymap', 'Connect GitHub']) {
      const btn = tour.getByRole('button', { name, exact: true })
      await expect(btn).toBeInViewport({ ratio: 1 })
      const box = await btn.boundingBox()
      expect(box!.width).toBeGreaterThanOrEqual(24)
      expect(box!.height).toBeGreaterThanOrEqual(24)
    }
    const tourLink = tour.getByRole('link', { name: 'Fork Keebart firmware repo ↗' })
    await tour.getByRole('button', { name: 'Paste .keymap' }).press('Shift+Tab')
    await checkForkLink(tourLink)
    await checkContrast(tour.locator('.coach-starter'))

    await page.keyboard.press('Escape')
    await expect(tour).toBeHidden()
    const reopen = page.getByRole('button', { name: 'Replay the short intro tour' })
    await reopen.focus()
    await reopen.press('Enter')
    await expect(tour).toBeVisible()
    await expect(tour).toContainText(`1 / ${total}`)
    await page.keyboard.press('Escape')
    await expect(tour).toBeHidden()
    await expect(reopen).toBeFocused()
    await reopen.press('Enter')
    for (let i = 1; i < total; i++) await page.keyboard.press('ArrowRight')
    await expect(tour.getByRole('heading')).toHaveText('Bring your own keymap')

    await tour.getByRole('button', { name: 'Connect GitHub' }).click()
    const picker = page.locator('.source-popover')
    const helper = picker.locator('.firmware-starter')
    await expect(helper).toContainText(/GitHub Actions.*ZMKee GitHub App/)
    const fork = helper.getByRole('link', { name: 'Fork zmkee/keebart-zmk-config ↗' })
    await picker.getByRole('button', { name: 'Login with GitHub' }).press('Tab')
    await checkForkLink(fork)
    await checkContrast(helper.locator('p'))
    await page.keyboard.press('Tab')
    const copy = helper.getByRole('button', { name: 'Copy git clone command' })
    await checkControl(copy)
    await copy.press('Space')
    await expect(helper.getByRole('status')).toHaveText('Copied git clone command.')
    await checkContrast(helper.getByRole('status'))
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('git clone https://github.com/zmkee/keebart-zmk-config.git')
    await checkPanel(picker)
  })
}

for (const installed of [false, true]) {
  test(`GitHub with ${installed ? 'no accessible repositories' : 'no App'} offers manual copying on mobile`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 })
    await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }))
    await page.route('**/github/installation', route => route.fulfill({
      json: { installations: installed ? [{ id: 1 }] : [], repositories: [], repoInstallationMap: {} }
    }))
    await skipCoachAndOpenEditor(page)
    await openSource(page, 'GitHub')
    const picker = page.locator('.source-popover')
    await expect(picker.getByRole('button', { name: 'Add Repository' })).toBeVisible()
    await expect(picker.getByRole('link', { name: 'Fork zmkee/keebart-zmk-config ↗' })).toBeVisible()
    await picker.getByRole('button', { name: 'Copy git clone command' }).click()
    const status = picker.getByRole('status')
    await expect(status).toContainText('Could not copy')
    await expect(status.locator('code')).toHaveText('git clone https://github.com/zmkee/keebart-zmk-config.git')
    await status.scrollIntoViewIfNeeded()
    await checkPanel(status)
    await checkPanel(picker)
  })
}
