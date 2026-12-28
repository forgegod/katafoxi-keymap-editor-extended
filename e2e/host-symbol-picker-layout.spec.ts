import { expect, test, type Locator, type Page } from '@playwright/test'
import { openSource } from './helpers'

const SOURCE = `#include <behaviors.dtsi>
#include <dt-bindings/zmk/keys.h>
/ { keymap { compatible = "zmk,keymap"; base { bindings = <&kp A>; }; }; };`

async function loadClipboard(page: Page) {
  await openSource(page, 'Clipboard')
  const picker = page.getByRole('dialog').filter({
    has: page.getByRole('textbox', { name: /Paste your board \.keymap/ })
  })
  await picker.getByRole('textbox', { name: /Paste your board \.keymap/ }).fill(SOURCE)
  await picker.getByRole('button', { name: 'Load', exact: true }).click()
  await expect(picker).toBeHidden()
}

async function openOsCharacters(page: Page) {
  await page.addInitScript(() => localStorage.setItem('coachTourDone', '1'))
  await page.goto('/')
  await loadClipboard(page)
  const host = page.getByRole('group', { name: 'What the OS types' })
  await host.getByRole('button', { name: 'Add language' }).click()
  await host.getByRole('option', { name: 'Russian', exact: true }).click()
  await page.getByRole('button', { name: '&kp A, layer 0', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Edit key' })
  await dialog.getByRole('tab', { name: /^Firmware/ }).press('ArrowRight')
  const os = dialog.getByRole('tab', { name: /^OS Characters/ })
  await expect(os).toBeFocused()
  await os.press('Enter')
  await expect(dialog.locator('[aria-modal=true]')).toHaveCount(0)
  const catalog = dialog.getByRole('region', { name: 'Host symbol catalog' })
  await expect(catalog).toBeVisible()
  return { dialog, host, os, catalog }
}

async function expectNoOverflow(dialog: Locator) {
  for (const selector of ['.key-editor-main', '.decode-table', '.catalog']) {
    expect(await dialog.locator(selector).evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  }
}

async function height(locator: Locator) {
  return locator.evaluate(el => el.getBoundingClientRect().height)
}

test('the inline picker stays inside KeyEditor and uses ordinary Tab navigation at 360px', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 })
  const { dialog, host, os, catalog } = await openOsCharacters(page)
  await os.press('Tab')
  await expect(dialog.getByLabel('Left language column')).toBeFocused()
  const tap = dialog.getByRole('button', { name: /^Edit English tap/ })
  await dialog.locator('.adapt[data-from=ru][data-level="0"]').click()
  await expect(tap).toBeFocused()
  await expect(tap).toHaveAttribute('data-keysym', 'Cyrillic_ef')
  await expect(dialog.locator('.key-editor-count')).toContainText('1 OS character staged')
  await catalog.getByRole('button', { name: 'Clear level' }).click()
  await expect(tap).toHaveAttribute('data-keysym', 'NoSymbol')
  await expectNoOverflow(dialog)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(host.getByRole('button', { name: 'Profile English: System · OS built-in' })).toBeVisible()
})

for (const theme of ['light', 'dark']) {
  for (const viewport of [{ width: 1280, height: 720 }, { width: 360, height: 640 }]) {
    test(`tall math symbols stay contained in ${theme} at ${viewport.width}x${viewport.height}`, async ({ page }) => {
      await page.setViewportSize(viewport)
      await page.addInitScript(scheme => localStorage.setItem('color-scheme-preference', scheme), theme)
      const { dialog, catalog } = await openOsCharacters(page)
      await expect(page.locator('html')).toHaveAttribute('data-color-scheme', theme)
      const chrome = catalog.locator('.picker-chrome')
      const preview = chrome.locator('bdi')
      const slot = dialog.locator('.slot[aria-pressed=true]')
      const paren = catalog.getByRole('button', { name: '⎛ topleftparens', exact: true })
      const brace = catalog.getByRole('button', { name: '⎨ leftmiddlecurlybrace', exact: true })
      await page.evaluate(() => document.fonts.ready)
      const tileHeight = await height(catalog.getByRole('button', { name: '! exclam', exact: true }))
      const restingHeight = await height(chrome)
      const slotHeight = await height(slot)
      expect(restingHeight).toBe(40)

      // Simulate oversized fallback font metrics even on hosts with compact math glyphs.
      await page.addStyleTag({ content: `
        .catalog .glyph[aria-label$=" topleftparens"],
        .catalog .glyph[aria-label$=" leftmiddlecurlybrace"],
        .picker-chrome bdi, .slot[data-keysym="topleftparens"] bdi { font-size-adjust: 1; }
      ` })
      for (const tile of [paren, brace]) {
        const size = await tile.evaluate(el => {
          const { width, height } = el.getBoundingClientRect()
          return { width, height }
        })
        expect(size.width).toBeGreaterThanOrEqual(24)
        expect(size.height).toBeGreaterThanOrEqual(24)
        expect(Math.abs(size.height - tileHeight)).toBeLessThanOrEqual(1)
        await expect(tile).toHaveCSS('overflow', /^(hidden|clip)$/)

        await tile.evaluate(el => el.scrollIntoView({ block: 'center' }))
        await tile.hover()
        await expect(preview).toHaveText(await tile.innerText())
        await expect(preview).toHaveCSS('overflow', /^(hidden|clip)$/)
        expect(await height(preview)).toBeLessThanOrEqual(restingHeight)
        expect(Math.abs(await height(chrome) - restingHeight)).toBeLessThanOrEqual(1)
        await expectNoOverflow(dialog)
      }

      await page.mouse.move(0, 0)
      await expect(preview).toHaveCount(0)
      await paren.focus()
      await expect(preview).toHaveText('⎛')
      expect(Math.abs(await height(chrome) - restingHeight)).toBeLessThanOrEqual(1)
      await paren.press('Enter')
      await expect(slot).toHaveAttribute('data-keysym', 'topleftparens')
      await expect(slot).toBeFocused()
      await expect(slot).toHaveCSS('overflow', /^(hidden|clip)$/)
      expect(Math.abs(await height(slot) - slotHeight)).toBeLessThanOrEqual(1)
      await expectNoOverflow(dialog)
    })

    test(`the catalog header covers scrolled glyphs in ${theme} at ${viewport.width}x${viewport.height}`, async ({ page }) => {
      await page.setViewportSize(viewport)
      await page.addInitScript(scheme => localStorage.setItem('color-scheme-preference', scheme), theme)
      const { dialog } = await openOsCharacters(page)
      await expect(page.locator('html')).toHaveAttribute('data-color-scheme', theme)
      const scrollport = dialog.locator('.catalog')
      const result = await scrollport.evaluate(async el => {
        await document.fonts.ready
        const chrome = el.querySelector('.picker-chrome')!
        const glyph = el.querySelector('.glyph')!
        // The entire catalog is taller than the editor's visible area on mobile.
        chrome.scrollIntoView({ block: 'center' })
        const port = el.getBoundingClientRect()
        el.scrollTop = 1
        const firstGap = chrome.getBoundingClientRect().top - port.top

        // Put a real button across the scrollport edge, even if the row height changes.
        const row = glyph.getBoundingClientRect()
        el.scrollTop += row.top + row.height / 2 - port.top
        const tile = glyph.getBoundingClientRect()
        const header = chrome.getBoundingClientRect()
        const x = tile.left + tile.width / 2
        return {
          firstGap,
          gap: header.top - port.top,
          crossesEdge: tile.top < port.top && tile.bottom > port.top + 4,
          covered: [1, 3].map(dy => chrome.contains(document.elementFromPoint(x, port.top + dy))),
          background: getComputedStyle(chrome).backgroundColor,
          paper: getComputedStyle(el.closest('.key-editor-main')!).backgroundColor
        }
      })
      expect(result.crossesEdge).toBe(true)
      expect(result.gap).toBeLessThanOrEqual(0.5)
      expect(result.covered).toEqual([true, true])
      expect(result.firstGap).toBeLessThanOrEqual(0.5)
      expect(result.background).toBe(result.paper)
      expect(result.background).toMatch(/^rgb\(/)

      // Tabbing from the sticky controls must reveal the hidden row and its focus ring.
      await scrollport.getByRole('button', { name: 'Clear level' }).press('Tab')
      const firstGlyph = scrollport.locator('.glyph').first()
      await expect(firstGlyph).toBeFocused()
      const clearance = await firstGlyph.evaluate(el => {
        const header = el.closest('.catalog')!.querySelector('.picker-chrome')!
        const style = getComputedStyle(el)
        const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset)
        return el.getBoundingClientRect().top - ring - header.getBoundingClientRect().bottom
      })
      expect(clearance).toBeGreaterThanOrEqual(0)
      await expectNoOverflow(dialog)
    })
  }
}
