import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { getComputedParams, getKeyBoundingBox, layoutKeyGeometry } from '../apps/web/src/lib/key-units'
import { lightDisplayRgb, type LayoutKey } from '../packages/keymap-core/dist/index.js'
import { installGithubMocks, REPO_FULL_NAME } from './github-mock'
import { openSource, skipCoachAndOpenEditor } from './helpers'

async function openColors(page: Page) {
  await page.getByRole('button', { name: 'Color animations', exact: true }).press('Enter')
  const panel = page.getByRole('dialog', { name: 'Color animations' })
  await expect(panel).toBeVisible()
  return panel
}

test('swaps and resets the four cycle slots and operates key pulse and paint with the keyboard', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 360, height: 640 })
  await skipCoachAndOpenEditor(page)
  const panel = await openColors(page)
  const slots = panel.locator('.color-slot')
  await expect(slots).toHaveCount(4)
  await expect(slots.locator('span')).toHaveText(['Solid', 'Breathe', 'Spectrum', 'Swirl'])
  await panel.getByRole('button', { name: 'Click to swap effect for Slot 2' }).press('Enter')
  await panel.getByRole('button', { name: 'Reactive', exact: true }).press('Enter')
  await panel.getByRole('button', { name: 'Preview Typing heatmap', exact: true }).press('Enter')
  await expect(slots.nth(2)).toContainText('Spectrum')

  const canvas = panel.locator('.color-main-canvas')
  const pixels = () => canvas.evaluate((element: HTMLCanvasElement) => element.toDataURL())
  const blank = await pixels()
  const key = panel.getByRole('combobox', { name: 'Preview key' })
  await key.press('ArrowDown')
  await expect(key).toHaveValue('1')
  await panel.getByRole('button', { name: 'Pulse', exact: true }).press('Enter')
  await expect(panel.getByRole('status')).toHaveText('Pulsed Key #1.')
  expect(await pixels()).not.toBe(blank)
  const pulsed = await pixels()
  await panel.getByRole('button', { name: 'Paint', exact: true }).press('Enter')
  await expect(panel.getByRole('status')).toContainText('Painted Key #1')
  expect(await pixels()).not.toBe(pulsed)
  await panel.getByRole('button', { name: 'Apply to Slot 2' }).press('Enter')
  await expect(slots.nth(2)).toContainText('Typing heatmap')
  await panel.getByRole('button', { name: 'Set start Slot 2' }).press('Enter')
  await expect(panel.getByRole('button', { name: '★ Start Slot 2' })).toHaveAttribute('aria-pressed', 'true')
  await panel.getByRole('button', { name: 'Reset to ZMK defaults' }).press('Enter')
  await expect(slots.locator('span')).toHaveText(['Solid', 'Breathe', 'Spectrum', 'Swirl'])
  await expect(panel.getByRole('button', { name: '★ Start Slot 0' })).toHaveAttribute('aria-pressed', 'true')
  await expect(panel.getByText('ZMK loads saved NVS RGB state', { exact: false })).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Stage .conf changes' })).toBeDisabled()
})

test('updates mounted gallery buttons and pauses on visibility and reduced motion', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await skipCoachAndOpenEditor(page)
  const panel = await openColors(page)
  const effect = panel.getByRole('button', { name: 'Preview Spectrum', exact: true })
  const thumbnail = effect.locator('canvas')
  const pixels = () => thumbnail.evaluate((element: HTMLCanvasElement) => element.toDataURL())
  await effect.focus()
  const original = await effect.elementHandle()
  const current = await pixels()
  await expect.poll(pixels).not.toBe(current)
  await expect(effect).toBeFocused()
  expect(await original!.evaluate(element => element.isConnected)).toBe(true)
  await effect.press('Enter')
  await expect(effect).toHaveAttribute('aria-pressed', 'true')

  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  const hidden = await pixels()
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 120)))
  expect(await pixels()).toBe(hidden)
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'visibilityState')
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect.poll(pixels).not.toBe(hidden)

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(panel.getByRole('button', { name: 'Animate preview' })).toBeDisabled()
  await expect(panel.getByText('Animation paused by your reduced-motion setting.')).toBeVisible()
})

for (const rgbSlots of [4, 0] as const) {
  test(`uses the pinned GitHub capability for custom slots (${rgbSlots})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const info = JSON.parse(readFileSync('packages/keymap-core/fixtures/demo/sofle_choc_pro/info.json', 'utf8'))
    info.id = 'sofle_choc_pro_de_art'
    const layout: LayoutKey[] = info.layouts.default_layout.layout
    const mock = await installGithubMocks(page, {
      keyboard: { info, keymap: { keyboard: 'unknown', layers: [layout.map(() => ({ value: '&none', params: [] }))] } },
      paths: ['config/color.keymap'],
      displayConfig: { supported: false, confPath: 'config/color.conf', underglow: {
        ledStrip: true, rgbSlots,
        confLines: ['CONFIG_ZMK_RGB_UNDERGLOW_EFF_START=1', 'CONFIG_ZMK_RGB_UNDERGLOW_BRT_START=20'],
        inheritedLines: ['CONFIG_ZMK_RGB_UNDERGLOW_BRT_MAX=30']
      } }
    })
    await skipCoachAndOpenEditor(page)
    await openSource(page, 'GitHub')
    await page.getByLabel('Keymap file', { exact: true }).selectOption('config/color.keymap')
    await expect(page.getByTestId('source-menu-trigger')).toHaveAccessibleName(`${REPO_FULL_NAME} · main`)
    const panel = await openColors(page)
    await expect(panel.getByRole('button', { name: '★ Start Slot 1' })).toHaveAttribute('aria-pressed', 'true')
    await expect(panel.getByText('GitHub · sofle_choc_pro_de_art')).toBeVisible()
    await panel.getByRole('button', { name: 'Click to swap effect for Slot 3' }).click()
    const canvas = panel.locator('.color-main-canvas')
    const bounds = layout.map(key => {
      const { position, size, rotation } = layoutKeyGeometry(key)
      return getKeyBoundingBox(position, size, rotation)
    })
    for (const index of [42, 43]) {
      const geometry = layoutKeyGeometry(layout[index])
      const key = getComputedParams(geometry.position, geometry.size, geometry.rotation)
      const pixel = await canvas.evaluate((element: HTMLCanvasElement, { bounds, key }) => {
        const minX = Math.min(...bounds.map(box => box.min.x))
        const maxX = Math.max(...bounds.map(box => box.max.x))
        const minY = Math.min(...bounds.map(box => box.min.y))
        const maxY = Math.max(...bounds.map(box => box.max.y))
        const scale = Math.min((element.width - 14) / (maxX - minX), (element.height - 14) / (maxY - minY))
        const angle = key.a * Math.PI / 180
        const localX = key.u / 2 - key.rx, localY = key.h / 2 - key.ry
        const x = key.x + key.rx + localX * Math.cos(angle) - localY * Math.sin(angle)
        const y = key.y + key.ry + localX * Math.sin(angle) + localY * Math.cos(angle)
        const canvasX = element.width / 2 + (x - (minX + maxX) / 2) * scale
        const canvasY = element.height / 2 + (y - (minY + maxY) / 2) * scale
        return Array.from(element.getContext('2d')!.getImageData(canvasX, canvasY, 1, 1).data).slice(0, 3)
      }, { bounds, key })
      // The reference chain starts both halves at these thumb keys.
      expect(pixel).toEqual(lightDisplayRgb([1.8, 0, 0]))
    }
    await panel.getByRole('button', { name: 'Click to swap effect for Slot 1' }).click()
    const brightness = panel.getByRole('slider', { name: 'Brightness', exact: true })
    await expect(brightness).toHaveAttribute('min', '0')
    await expect(brightness).toHaveAttribute('max', '30')
    await expect(brightness).toHaveAccessibleDescription('0–30% range')
    await brightness.press('End')
    await expect(brightness).toHaveValue('30')
    await panel.getByRole('button', { name: 'Reactive', exact: true }).click()
    await panel.getByRole('button', { name: 'Use in Slot 1: Typing heatmap' }).click()
    await expect(panel.locator('.color-slot').nth(1)).toContainText('Typing heatmap')
    const stage = panel.getByRole('button', { name: 'Stage .conf changes' })
    if (!rgbSlots) {
      await expect(panel.getByText('Custom slots are preview only.', { exact: false })).toBeVisible()
      await expect(stage).toBeDisabled()
      await expect(panel.getByRole('button', { name: 'Copy .conf' })).toBeDisabled()
      await panel.getByRole('button', { name: 'Reset to ZMK defaults' }).click()
    }
    await panel.getByRole('button', { name: 'Set start Slot 3' }).click()
    await panel.locator('summary').click()
    await expect(panel.locator('pre')).toContainText('CONFIG_ZMK_RGB_UNDERGLOW_EFF_START=3')
    await expect(panel.locator('pre')).toContainText('CONFIG_ZMK_RGB_UNDERGLOW_BRT_START=30')
    if (rgbSlots) await expect(panel.locator('pre')).toContainText('CONFIG_KEEBART_RGB_SLOT_1=29')
    else await expect(panel.locator('pre')).not.toContainText('CONFIG_KEEBART')
    await stage.click()
    await expect(panel).toBeHidden()
    const commit = page.getByRole('button', { name: 'Commit', exact: true })
    await commit.click()
    await expect.poll(() => mock.commits.length).toBe(1)
    expect(mock.commits[0]).toMatchObject({
      displayConfig: { confPath: 'config/color.conf', underglow: { start: 3, brightness: 30, ...(rgbSlots ? { slots: [2, 29, 13, 14] } : {}) } }
    })
    await expect(commit).toBeDisabled()
    const reopened = await openColors(page)
    await expect(reopened.getByRole('button', { name: '★ Start Slot 3' })).toHaveAttribute('aria-pressed', 'true')
  })
}
