import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { clickAndDownload, openSource, skipCoachAndOpenEditor } from './helpers'

test('Start previews and exports Sharp MiP settings without putting displays on the keyboard', async ({ page, context }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await skipCoachAndOpenEditor(page)
  await expect(page.getByTestId('source-menu-trigger')).toHaveAccessibleName('Start with layout: Corne')
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin })

  const canvas = page.locator('.keyboard-canvas')
  await expect(canvas).toBeVisible()
  await page.getByRole('button', { name: 'Displays' }).click()
  const panel = page.getByRole('dialog', { name: 'Display combinations' })
  await expect(panel.getByText(/preview sandbox .* no verified x_displays coordinates/)).toBeVisible()
  const overlays = canvas.locator('.display-slot-overlay')
  await expect(overlays).toHaveCount(0)
  await expect(panel.getByRole('button', { name: 'Stage display config' })).toBeDisabled()

  await panel.getByRole('button', { name: /Compact Available/ }).click()
  await panel.getByRole('button', { name: /Urchin Loop/ }).click()
  await panel.getByRole('button', { name: 'Dark background' }).click()
  await panel.getByRole('button', { name: 'Rotate 180°' }).click()
  await panel.getByRole('textbox', { name: 'Total duration (ms)' }).fill('4800')
  await expect(panel.getByRole('img', { name: 'Central status preview, Compact, dark background' })).toBeVisible()
  const peripheral = panel.locator('.mip-preview[data-role="peripheral"]')
  await expect(peripheral.locator('path')).toHaveAttribute('data-frame-asset', 'corro01')
  await expect(peripheral).toHaveAttribute('data-firmware-rotation', '180')

  const download = await clickAndDownload(page, panel.getByRole('button', { name: 'Export .conf' }))
  expect(download.suggestedFilename()).toBe('corne.display.conf')
  const snippet = await readFile(await download.path(), 'utf8')
  expect(snippet).toBe([
    '# Sharp MiP display settings',
    '# Peripheral: Urchin Loop (12 frames)',
    '# Central: Compact',
    '# Rebuild and reflash firmware to apply.',
    '',
    'CONFIG_SHARP_MIP_ART_DURATION_MS=4800',
    'CONFIG_SHARP_MIP_CENTRAL_STYLE_COMPACT=y',
    'CONFIG_SHARP_MIP_DISPLAY_PRESET_URCHIN_LOOP=y',
    'CONFIG_SHARP_MIP_ROTATE_180=y',
    'CONFIG_SHARP_MIP_WIDGET_INVERTED=y',
    ''
  ].join('\n'))
  await panel.getByRole('button', { name: 'Copy .conf' }).click()
  await expect(panel.getByRole('status')).toHaveText('Copied .conf snippet.')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(snippet)

  await panel.getByRole('button', { name: 'Cancel' }).click()
  await expect(panel).toBeHidden()
  await expect(overlays).toHaveCount(0)
})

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
  await page.getByRole('button', { name: 'Displays', exact: true }).click()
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
