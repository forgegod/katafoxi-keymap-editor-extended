import { expect, test, type Page } from '@playwright/test'
import { openSource, skipCoachAndOpenEditor } from './helpers'

async function loadDisplay(page: Page, rotation: 0 | 180) {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await skipCoachAndOpenEditor(page)
  await openSource(page, 'Clipboard')
  const picker = page.getByRole('dialog', { name: /Paste a \.keymap/ })
  await picker.getByPlaceholder(/Paste your board/).fill(`
    / {
      keymap {
        compatible = "zmk,keymap";
        default_layer { bindings = <&kp A>; };
      };
    };
  `)
  await picker.getByPlaceholder(/rectangular board/).fill(JSON.stringify({
    layouts: { default: { layout: [{ x: 0, y: 0, row: 0, col: 0 }] } },
    x_displays: {
      default: [{
        role: 'peripheral', driver: 'sharp_mip', width_px: 160, height_px: 68,
        orientation: 'portrait', rotation_deg: rotation, x: 2, y: 1, w: 1, h: 2
      }]
    }
  }))
  await picker.getByRole('button', { name: 'Load' }).click()
}

test('A 180° mount stays upright until firmware compensation is disabled', async ({ page }) => {
  await loadDisplay(page, 180)
  const overlay = page.locator('.display-slot-overlay')
  await expect(overlay).toHaveAttribute('data-declared-rotation', '180')
  await expect(overlay.locator('.mip-screen-inner')).toHaveCSS('transform', 'none')
  await page.getByRole('button', { name: 'Displays' }).click()
  const panel = page.getByRole('dialog', { name: 'Display combinations' })
  const preview = panel.locator('.mip-preview[data-role="peripheral"]')
  const screen = preview.locator('.mip-screen-inner')
  await expect(preview).toHaveAttribute('data-firmware-rotation', '180')
  await expect(screen).toHaveCSS('transform', 'none')
  await panel.getByRole('button', { name: 'Rotate 180°' }).click()
  await expect(preview).toHaveAttribute('data-firmware-rotation', '0')
  await expect(screen).toHaveCSS('transform', 'matrix(-1, 0, 0, -1, 0, 0)')
})

test('Clipboard display previews paint extracted pixels and honor reduced motion', async ({ page }) => {
  await loadDisplay(page, 0)
  await page.getByRole('button', { name: 'Displays' }).click()
  const panel = page.getByRole('dialog', { name: 'Display combinations' })
  const preview = panel.locator('.mip-preview[data-role="peripheral"]')
  const path = preview.locator('path')
  await expect(path).toHaveAttribute('data-frame-asset', 'balloon')
  await expect(preview.getByRole('link', { name: 'MIT notice' })).toHaveAttribute('href', '/licenses/sharp-mip-artwork-LICENSE.txt')
  await expect(path).toBeVisible()
  await expect(preview.locator('svg')).toHaveCSS('width', '68px')
  await expect(preview.locator('svg')).toHaveCSS('height', '160px')
  const ink = await path.evaluate(node => getComputedStyle(node).fill)
  await panel.getByRole('button', { name: 'Dark background' }).click()
  await expect(preview.locator('.mip-screen')).toHaveCSS('background-color', ink)
  await panel.getByRole('button', { name: 'Rotate 180°' }).click()
  await expect(preview.locator('.mip-screen-inner')).toHaveCSS('transform', 'matrix(-1, 0, 0, -1, 0, 0)')
  await panel.getByRole('button', { name: /Urchin Loop/ }).click()
  await expect(preview).toHaveAttribute('data-playing', 'false')
  await expect(path).toHaveAttribute('data-frame-asset', 'corro01')
  await panel.getByRole('button', { name: 'Play preview' }).click()
  await expect(preview).toHaveAttribute('data-playing', 'true')
  await expect(path).toHaveAttribute('data-frame-asset', /^corro(0[2-9]|1[0-2])$/)
})
