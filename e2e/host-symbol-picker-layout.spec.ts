import { expect, test, type Page } from '@playwright/test'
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

test('the inline picker stays inside KeyEditor and uses ordinary Tab navigation at 360px', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 })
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
  await os.press('Tab')
  await expect(dialog.getByLabel('Left language column')).toBeFocused()
  const tap = dialog.getByRole('button', { name: /^Edit English tap/ })
  await dialog.locator('.adapt[data-from=ru][data-level="0"]').click()
  await expect(tap).toBeFocused()
  await expect(tap).toHaveAttribute('data-keysym', 'Cyrillic_ef')
  await expect(dialog.locator('.key-editor-count')).toContainText('1 OS character staged')
  await catalog.getByRole('button', { name: 'Clear level' }).click()
  await expect(tap).toHaveAttribute('data-keysym', 'NoSymbol')
  for (const selector of ['.key-editor-main', '.decode-table', '.catalog']) {
    expect(await dialog.locator(selector).evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  }
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(host.getByRole('button', { name: 'Profile English: System · OS built-in' })).toBeVisible()
})
