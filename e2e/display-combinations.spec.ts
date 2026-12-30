import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import {
  applyDisplayConfigPatch, getPairedDisplayPresets, getSharpMipDisplayCatalog,
  isPairedDisplayPresetAvailable, type DisplayConfigPatch
} from '../packages/keymap-core/dist/index.js'
import { expect, test, type Page, type Locator } from '@playwright/test'
import { HEAD_SHA, REPO_FULL_NAME, installGithubMocks } from './github-mock'
import { clickAndDownload, openSource, skipCoachAndOpenEditor } from './helpers'

// The workspace has no mandatory axe dependency. Run the audit when the adapter is installed.
const loadDependency = createRequire(resolve('package.json'))
function optionalAxe() {
  try {
    loadDependency.resolve('@axe-core/playwright')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'MODULE_NOT_FOUND') return null
    throw error
  }
  return loadDependency('@axe-core/playwright').AxeBuilder
}
const AxeBuilder = optionalAxe()

test.beforeEach(async ({ context, baseURL }) => {
  const origin = new URL(baseURL!).origin
  await context.route(url => url.origin !== origin, route => route.abort('blockedbyclient'))
})

for (const viewport of [{ width: 1280, height: 720 }, { width: 360, height: 640 }]) {
  test(`Display gallery scrolls with persistent actions at ${viewport.width}×${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await skipCoachAndOpenEditor(page)
    const launcher = page.getByRole('button', { name: 'Displays', exact: true })
    await launcher.click()
    const panel = page.getByRole('dialog', { name: 'Display combinations' })
    const cancel = panel.getByRole('button', { name: 'Cancel', exact: true })
    const stage = panel.getByRole('button', { name: 'Stage display config' })
    await expect(cancel).toBeInViewport({ ratio: 1 })
    await expect(stage).toBeInViewport({ ratio: 1 })
    await expect(cancel).toBeEnabled()

    const gallery = panel.locator('.display-gallery')
    const fork = gallery.getByRole('link', { name: 'Fork zmkee/keebart-zmk-config ↗' })
    await expect(fork).toHaveAttribute('href', 'https://github.com/zmkee/keebart-zmk-config/fork')
    await expect(fork).toHaveAttribute('target', '_blank')
    await expect(fork).toHaveAttribute('rel', 'noopener noreferrer')
    await expect(gallery).toContainText(/GitHub Actions.*ZMKee GitHub App/)
    await expect(fork).toBeInViewport({ ratio: 1 })
    const target = await fork.boundingBox()
    expect(target!.width).toBeGreaterThanOrEqual(24)
    expect(target!.height).toBeGreaterThanOrEqual(24)
    const footer = panel.locator('.display-footer')
    await expect(footer).toBeInViewport({ ratio: 1 })
    await expect(footer.getByRole('link')).toHaveCount(0)
    await expect(stage).toBeDisabled()
    for (const name of ['Export .conf', 'Copy .conf']) {
      await expect(footer.getByRole('button', { name })).toBeInViewport({ ratio: 1 })
    }
    const footerBox = await footer.boundingBox()
    expect(await gallery.evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0)
    await expect(gallery).not.toHaveCSS('scrollbar-color', 'auto')
    const styles = panel.getByRole('group', { name: 'Central status style' })
    const selected = styles.getByRole('button', { pressed: true })
    await expect(selected.getByText('✓ Selected', { exact: true })).toBeVisible()
    await styles.getByRole('button', { name: 'Compact Available' }).click()
    await expect(styles.getByRole('button', { name: 'Compact Available', pressed: true })
      .getByText('✓ Selected', { exact: true })).toBeVisible()

    const overlay = panel.getByRole('checkbox', { name: /^RGB Control Overlay/ })
    await overlay.check()
    const overlayNote = panel.getByText(/Hides after the configured timeout/)
    await overlayNote.scrollIntoViewIfNeeded()
    await expect(overlayNote).toBeInViewport({ ratio: 1 })

    const caption = panel.locator('.mip-preview[data-role="peripheral"] .mip-caption-label')
    await expect(caption).toHaveText('Balloon / Mountain (Random boot)')
    await caption.scrollIntoViewIfNeeded()
    await expect(caption).toBeInViewport({ ratio: 1 })
    await expect(caption).toHaveCSS('white-space', 'normal')
    await expect(caption).toHaveCSS('text-overflow', 'clip')
    expect(await caption.evaluate(el => {
      const range = document.createRange()
      range.selectNodeContents(el)
      const box = el.getBoundingClientRect()
      const lines = [...range.getClientRects()]
      return lines.length > 1 && lines.every(line => line.left >= box.left && line.right <= box.right)
    })).toBe(true)
    expect(await gallery.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
    await expect(fork).not.toBeInViewport()
    expect(await footer.boundingBox()).toEqual(footerBox)

    await panel.getByRole('button', { name: /^Bongo Cat \(WPM Reactive\)/ }).click()
    await expect(panel.getByRole('button', { name: /^Hammerbeam Slideshow/ })).toBeDisabled()
    const central = panel.locator('.mip-preview[data-role="central"]')
    const cat = central.locator('path[data-frame-asset]')
    await expect(central).toHaveAttribute('data-frame-count', '4')
    await expect(central).toHaveAttribute('data-playing', 'false')
    await expect(cat).toHaveAttribute('data-frame-asset', 'bongo_cat_idle')
    await expect(central.getByRole('link', { name: 'MIT notice' })).toBeVisible()
    await panel.getByRole('button', { name: 'Play preview' }).click()
    await expect(cat).toHaveAttribute('data-frame-asset', /bongo_cat_(left|right|fast)/)
    await panel.getByRole('button', { name: 'Pause preview' }).click()
    await expect(central).toHaveAttribute('data-playing', 'false')
    const conf = await clickAndDownload(page, panel.getByRole('button', { name: 'Export .conf' }))
    expect(await readFile(await conf.path(), 'utf8')).toContain('CONFIG_SHARP_MIP_CENTRAL_BONGO_CAT=y\n')
    expect(await gallery.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)

    await expect(cancel).toBeInViewport({ ratio: 1 })
    await expect(stage).toBeInViewport({ ratio: 1 })
    if (viewport.width === 360) await cancel.click()
    else await cancel.press('Enter')
    await expect(panel).toBeHidden()
    await expect(launcher).toBeFocused()
  })
}

test('Piantor Pro BT fits two Sharp MiP screens between all 42 keys', async ({ page }) => {
  await skipCoachAndOpenEditor(page)
  await openSource(page, 'Start')
  await page.getByRole('option', { name: /^Piantor Pro BT layout/ }).click()
  const board = page.locator('.keyboard-canvas')
  await expect(board.locator('[data-display-driver="sharp_mip"] .mip-preview')).toHaveCount(2)
  await expect(board.locator('.key')).toHaveCount(42)
  await page.getByRole('button', { name: 'Displays' }).click()
  const panel = page.getByRole('dialog', { name: 'Display combinations' })
  await expect(panel.getByText(/160x68 · sharp_mip/)).toBeVisible()
  await expect(panel.getByRole('link', { name: /Fork zmkee/ })).toBeVisible()
  await expect(panel.getByText(/preview sandbox/)).toHaveCount(0)
})

for (const [board, scheme, count] of [['Corne', 'light', 42], ['Sofle', 'dark', 60]] as const) {
  test(`Wired ${board} Choc Pro previews OLED themes without ZMK output`, async ({ page }) => {
    await page.addInitScript(value => localStorage.setItem('color-scheme-preference', value), scheme)
    await page.emulateMedia({ reducedMotion: board === 'Corne' ? 'no-preference' : 'reduce' })
    await skipCoachAndOpenEditor(page)
    await openSource(page, 'Start')
    await page.getByRole('option', { name: new RegExp(`^${board} Choc Pro layout`) }).click()
    const screens = page.locator('.keyboard-canvas [data-display-driver="oled_64x128"] canvas[width="64"][height="128"]')
    await expect(screens).toHaveCount(2)
    await expect(page.locator('.keyboard-canvas .key')).toHaveCount(count)
    const boardPixels = () => screens.evaluateAll(canvases =>
      canvases.map(canvas => (canvas as HTMLCanvasElement).toDataURL()))
    const initialPixels = await boardPixels()
    // Horizon advances every 1200 ms. Even without reduced motion the idle board must stay still.
    await page.waitForTimeout(1500)
    expect(await boardPixels()).toEqual(initialPixels)
    await page.getByRole('button', { name: 'Displays' }).click()
    const panel = page.getByRole('dialog', { name: 'Display combinations' })
    await expect(panel.getByText('OLED 64×128 · Wired preview')).toBeVisible()
    await expect(panel.locator('a[href$="/fork"]')).toHaveCount(0)
    await expect(panel.getByText(/QMK.*ZMK Sharp MiP Kconfig/)).toBeVisible()
    await expect(panel.getByRole('article')).toHaveCount(5)
    const theme = panel.getByRole('button', { name: /Famyliar/ })
    await theme.press('Space')
    await expect(theme).toHaveAttribute('aria-pressed', 'true')
    await expect(panel.locator('.display-diff-pre')).toHaveCount(0)
    for (const name of ['Copy .conf', 'Export .conf', 'Stage display config']) {
      await expect(panel.getByRole('button', { name })).toBeDisabled()
    }
    await panel.getByRole('button', { name: 'Preview on keyboard' }).click()
    await expect(panel).toBeHidden()
    for (const screen of await screens.all()) {
      await expect(screen).toHaveAttribute('data-preset', 'famyliar')
      await expect(screen).toBeInViewport()
      expect(await screen.evaluate(canvas => {
        const box = canvas.getBoundingClientRect()
        const slot = canvas.closest('.display-slot-overlay')!.getBoundingClientRect()
        return box.width > 0 && box.height > 0 &&
          box.left >= slot.left && box.top >= slot.top && box.right <= slot.right && box.bottom <= slot.bottom
      })).toBe(true)
      expect(await screen.evaluate((canvas: HTMLCanvasElement) => {
        const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
        return new Set(pixels.filter((_, i) => i % 4 === 0)).size
      })).toBe(2)
    }
    if (board === 'Sofle') await page.getByRole('button', { name: 'Play preview' }).click()
    await expect(page.getByRole('button', { name: 'Pause preview' })).toBeVisible()
    const playingPixels = await boardPixels()
    await expect.poll(boardPixels).not.toEqual(playingPixels)
    await page.getByRole('button', { name: 'Return to themes' }).click()
    await panel.getByRole('button', { name: 'Cancel' }).click()
    await expect(screens.first()).toHaveAttribute('data-preset', 'keebart_horizon')
    expect(await boardPixels()).toEqual(initialPixels)
  })
}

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

async function loadDisplay(page: Page, rotation: 0 | 180, both = false) {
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
      default: [...(both ? [{
        role: 'central', driver: 'sharp_mip', width_px: 160, height_px: 68,
        orientation: 'portrait', rotation_deg: rotation, x: 0, y: 1, w: 1, h: 2
      }] : []), {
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

function measureContrast(panel: Locator, text: string[], controls: string[][]) {
  return panel.evaluate((root, { text, controls }) => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const ctx = canvas.getContext('2d')!
    function luminance(colors: string[]) {
      ctx.clearRect(0, 0, 1, 1)
      for (const color of colors) {
        ctx.fillStyle = color
        ctx.fillRect(0, 0, 1, 1)
      }
      const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, byte => {
        const value = byte / 255
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
      })
      return r * 0.2126 + g * 0.7152 + b * 0.0722
    }
    function ratio(selector: string, property = 'color') {
      const node = root.querySelector(selector)!
      const fills = []
      for (let el: Element | null = property === 'color' ? node : node.parentElement; el; el = el.parentElement) {
        fills.unshift(getComputedStyle(el).backgroundColor)
      }
      const ink = luminance([...fills, getComputedStyle(node).getPropertyValue(property)])
      const bg = luminance(fills)
      return (Math.max(ink, bg) + 0.05) / (Math.min(ink, bg) + 0.05)
    }
    return {
      text: text.map(selector => ratio(selector)),
      controls: controls.map(([selector, property]) => ratio(selector, property))
    }
  }, { text, controls })
}

const pairedThemes = getPairedDisplayPresets()
const availableThemes = pairedThemes.filter(isPairedDisplayPresetAvailable)

for (const scheme of ['light', 'dark']) {
  test(`Paired themes offer offline previews and credits in ${scheme} mode`, async ({ page }) => {
    await page.setViewportSize(scheme === 'light' ? { width: 360, height: 640 } : { width: 1280, height: 800 })
    await page.addInitScript(value => localStorage.setItem('color-scheme-preference', value), scheme)
    await page.emulateMedia({ reducedMotion: scheme === 'light' ? 'reduce' : 'no-preference' })
    await skipCoachAndOpenEditor(page)
    // Also cover a system preference change before the first paired preview mounts.
    if (scheme === 'dark') await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.getByRole('button', { name: 'Displays', exact: true }).click()
    const panel = page.getByRole('dialog', { name: 'Display combinations' })
    await panel.getByRole('button', { name: /Compact Available/ }).click()
    const rgb = panel.getByRole('checkbox', { name: /^RGB Control Overlay/ })
    await rgb.check()
    await panel.getByRole('button', { name: /Urchin Loop/ }).click()
    await panel.getByRole('textbox', { name: 'Total duration (ms)' }).fill('4800')
    const paired = panel.getByRole('button', { name: 'Paired Community Themes' })
    const origin = new URL(page.url()).origin
    const external: string[] = []
    page.on('request', request => {
      if (new URL(request.url()).origin !== origin) external.push(request.url())
    })
    await paired.press('Enter')
    await expect(paired).toHaveAttribute('aria-pressed', 'true')
    await expect(panel.getByRole('button', { name: 'Play preview', exact: true })).toBeVisible()
    const themes = panel.getByRole('group', { name: 'Keebart themes' })
    await expect(themes.getByRole('article')).toHaveCount(pairedThemes.length)
    await expect(themes.locator('canvas[width="68"][height="160"]')).toHaveCount(2 * pairedThemes.length)
    await expect(themes.getByText(/OLED 64×128 · Future wired support/))
      .toHaveCount(pairedThemes.filter(theme => theme.displays.oled_64x128.supported).length)
    await expect(themes.getByRole('link')).toHaveCount(pairedThemes.length)
    await expect(themes.locator('button div')).toHaveCount(0)
    await expect(themes.getByRole('button', { pressed: true })).not.toHaveAccessibleName(/✓/)
    await expect(themes.getByRole('link', { name: 'am-zed on GitHub' }).first()).toHaveAttribute('href', 'https://github.com/am-zed')
    await expect(themes.getByRole('link', { name: 'Kaaybi on GitHub' })).toHaveAttribute('href', 'https://github.com/kaybi-gh')
    for (const label of ['Battery saver', 'Balanced', 'Always animated', 'MIT']) {
      await expect(themes.getByText(label, { exact: true }).first()).toBeVisible()
    }
    await expect(panel.getByRole('button', { name: 'Stage display config' })).toBeDisabled()
    expect(availableThemes.map(theme => theme.id)).toEqual(expect.arrayContaining([
      'keebart_horizon', 'famyliar', 'forest_friends', 'frog_pond', 'keebart_worldwave',
      'keebart_worldwave_crab', 'rolling', 'unix', 'vim', 'z16068'
    ]))
    await expect(themes.getByText('Available', { exact: true })).toHaveCount(availableThemes.length)
    await expect(panel.getByRole('button', { name: 'Copy .conf' })).toBeEnabled()
    await expect(panel.getByRole('button', { name: 'Export .conf' })).toBeEnabled()
    await expect(panel.locator('.display-diff-pre')).toContainText('+ CONFIG_SHARP_MIP_KEEBART_PRESET=y')
    await expect(paired).toBeFocused()
    const contrast = await measureContrast(panel, [
      '.paired-theme .display-preset-title', '.paired-theme .display-preset-meta', '.paired-theme .display-chip',
      '.firmware-starter a', '.firmware-starter p', '.paired-theme a', '.paired-theme summary',
      '.display-mode button', '.display-diff-box .display-reflash-notice', '.display-diff-line.is-add'
    ], [
      ['.display-mode button:focus-visible', 'outline-color'],
      ['.paired-theme button[aria-pressed=false]', 'border-top-color'], ['.display-controls button', 'border-top-color']
    ])
    expect(Math.min(...contrast.text)).toBeGreaterThanOrEqual(4.5)
    expect(Math.min(...contrast.controls)).toBeGreaterThanOrEqual(3)
    for (const [name, credit] of [['Keebart Worldwave', /Orion Nebula.*CC BY 4.0/],
      ['Worldwave Crab Nebula', /NASA.*CC BY 4.0/], ['Z16068 Layer Strip', /Material Design Icons/]] as const) {
      const card = themes.getByRole('article', { name, exact: true })
      await card.getByRole('button').press('Space')
      await expect(card.getByRole('button')).toHaveAttribute('aria-pressed', 'true')
      await card.locator('summary').press('Enter')
      await expect(card.getByText(credit)).toBeVisible()
    }
    expect(await panel.locator('.display-gallery').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    if (AxeBuilder) {
      const audit = await new AxeBuilder({ page }).include('.display-combinations-panel')
        // Avoid axe fetching the app shell's external font stylesheet during the offline assertion.
        .options({ preload: false })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
      expect(audit.violations).toEqual([])
    }
    await panel.getByRole('button', { name: 'Play preview', exact: true }).click()
    await expect(themes.locator('canvas[data-preset="frog_pond"]').first()).toHaveAttribute('data-frame', /^[1-5]$/)
    expect(external).toEqual([])
    await panel.getByRole('button', { name: 'Mix & Match' }).click()
    await expect(rgb).toBeChecked()
    await expect(panel.getByRole('button', { name: /Compact Available/ })).toHaveAttribute('aria-pressed', 'true')
    await expect(panel.getByRole('button', { name: /Urchin Loop/ })).toHaveAttribute('aria-pressed', 'true')
    await expect(panel.getByRole('textbox', { name: 'Total duration (ms)' })).toHaveValue('4800')
  })
}

test('Both paired screens stay synchronized with the keyboard while paused, inverted and rotated', async ({ page }) => {
  await loadDisplay(page, 0, true)
  await page.getByRole('button', { name: 'Displays', exact: true }).click()
  const panel = page.getByRole('dialog', { name: 'Display combinations' })
  await panel.getByRole('button', { name: 'Paired Community Themes' }).click()
  await panel.getByRole('button', { name: 'Frog Pond' }).click()
  const screens = page.locator('canvas[data-preset="frog_pond"]')
  await expect(screens).toHaveCount(4)
  const pixels = () => screens.evaluateAll(nodes => nodes.map(node => {
    const canvas = node as HTMLCanvasElement
    const data = canvas.getContext('2d')!.getImageData(0, 0, 68, 160).data
    return Array.from(data.filter((_, i) => i % 4 === 0), byte => byte / 255).join('')
  }))
  const initial = await pixels()
  expect(initial[0]).toMatch(/01|10/)
  expect(initial[0]).not.toBe(initial[1])
  expect(initial.slice(0, 2)).toEqual(initial.slice(2))
  await panel.getByRole('button', { name: 'Dark background' }).click()
  const inverted = await pixels()
  expect(inverted.every((screen, i) => screen === initial[i].replace(/[01]/g, bit => bit === '1' ? '0' : '1'))).toBe(true)
  await panel.getByRole('button', { name: 'Rotate 180°' }).click()
  expect((await pixels()).every((screen, i) => screen === [...inverted[i]].reverse().join(''))).toBe(true)
  await expect(screens.first()).toHaveAttribute('data-frame', '0')
  await panel.getByRole('button', { name: 'Play preview' }).click()
  await expect(screens.first()).toHaveAttribute('data-frame', /^[1-5]$/)
  await panel.getByRole('button', { name: 'Pause preview' }).click()
  const frames = () => screens.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-frame')))
  const paused = await frames()
  expect(new Set(paused).size).toBe(1)
  await panel.getByRole('button', { name: 'Preview on keyboard' }).click()
  await expect(panel).toBeHidden()
  await expect(screens).toHaveCount(2)
  await page.waitForTimeout(450)
  expect(await frames()).toEqual(paused.slice(0, 2))
  await page.getByRole('button', { name: 'Return to themes' }).click()
  expect(await frames()).toEqual(paused)
  await panel.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.locator('.display-slot-overlay canvas')).toHaveCount(0)
})

async function openPairedGithub(page: Page, driver = 'sharp_mip') {
  const oled = driver === 'oled_64x128'
  const keymapPath = 'config/display.keymap'
  const github = await installGithubMocks(page, { paths: [keymapPath] })
  const catalog = getSharpMipDisplayCatalog()
  const slots = ['central', 'peripheral'].map((role, i) => ({
    role, driver, width_px: oled ? 128 : 160, height_px: oled ? 64 : 68, orientation: 'portrait',
    rotation_deg: 0, x: i * 2, y: 1, w: 1, h: 2
  }))
  const initialConf = 'CONFIG_SHARP_MIP_CENTRAL_STYLE_COMPACT=y'
  await page.route('**/github/keyboard-files/**', route => {
    if (route.request().method() !== 'GET') return route.fallback()
    const conf = github.commits.reduce<string>((previous, commit) => {
      const { displayConfig } = commit as { displayConfig: DisplayConfigPatch }
      return applyDisplayConfigPatch(catalog, previous, displayConfig)
    }, initialConf)
    return route.fulfill({ json: {
      info: {
        layouts: { default: { layout: [{ x: 0, y: 0, row: 0, col: 0 }] } },
        ...(oled ? { x_displays: { default: slots } } : {})
      },
      keymap: {
        keyboard: 'test', layer_names: ['base', 'Travel'],
        layers: ['A', 'B'].map(value => [{ value: '&kp', params: [{ value, params: [] }] }])
      },
      headSha: HEAD_SHA, keymapPath, ownershipMode: 'scoped', jsonChoiceRequired: false,
      displayConfig: {
        supported: true, driver, confPath: 'config/display.conf', slots, confLines: conf.split('\n')
      }
    } })
  })
  await skipCoachAndOpenEditor(page)
  await openSource(page, 'GitHub')
  await page.getByLabel('Keymap file', { exact: true }).selectOption(keymapPath)
  await expect(page.getByTestId('source-menu-trigger')).toHaveAccessibleName(`${REPO_FULL_NAME} · main`)
  const launcher = page.getByRole('button', { name: /^Displays/ })
  await launcher.click()
  const panel = page.getByRole('dialog', { name: 'Display combinations' })
  const stage = panel.getByRole('button', { name: 'Stage display config' })
  await expect(panel).toBeVisible()
  await expect(panel.locator('a[href$="/fork"]')).toHaveCount(0)
  return { github, launcher, panel, stage }
}

test('GitHub OLED declarations cannot stage Sharp MiP configuration', async ({ page }) => {
  const { panel, stage } = await openPairedGithub(page, 'oled_64x128')
  await expect(panel.getByText(/Unsupported display driver "oled_64x128"/)).toBeVisible()
  await expect(stage).toBeDisabled()
  await expect(panel.getByRole('button', { name: /Copy \.conf|Export \.conf/ })).toHaveCount(0)
  await expect(panel.locator('.display-diff-pre, .paired-theme')).toHaveCount(0)
  await expect(page.locator('.display-slot-overlay')).toHaveCount(0)
})

test('Pausing a staged theme keeps the same keyboard pixels after closing and reopening', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const { launcher, panel, stage } = await openPairedGithub(page)
  await panel.getByRole('button', { name: 'Paired Community Themes' }).click()
  await panel.getByRole('button', { name: 'Famyliar' }).click()
  const screens = page.locator('.display-slot-overlay canvas[data-preset="famyliar"]')
  await expect(screens).toHaveCount(2)
  await expect(screens.first()).toHaveAttribute('data-frame', /^[1-5]$/)
  await panel.getByRole('button', { name: 'Pause preview' }).click()
  const snapshot = () => screens.evaluateAll(nodes => nodes.map(node => ({
    frame: node.getAttribute('data-frame'), pixels: (node as HTMLCanvasElement).toDataURL()
  })))
  const paused = await snapshot()
  await stage.click()
  await panel.getByRole('button', { name: 'Done' }).click()
  await expect(panel).toBeHidden()
  expect(await snapshot()).toEqual(paused)
  await page.waitForTimeout(500)
  expect(await snapshot()).toEqual(paused)
  await launcher.click()
  await expect(panel.getByRole('button', { name: 'Play preview', exact: true })).toBeVisible()
  expect(await snapshot()).toEqual(paused)
  await panel.getByRole('button', { name: 'Play preview', exact: true }).click()
  await panel.getByRole('button', { name: 'Done' }).click()
  await expect(screens.first()).not.toHaveAttribute('data-frame', paused[0].frame!)
})

for (const theme of availableThemes) {
  test(`${theme.name} exports and commits through GitHub, then restores Mix & Match`, async ({ page, context }) => {
    const pairLines = [
      'CONFIG_SHARP_MIP_KEEBART_PRESET=y',
      `${theme.kconfigSymbol}=y`,
      'CONFIG_SHARP_MIP_ROTATE_180=y',
      'CONFIG_SHARP_MIP_WIDGET_INVERTED=y'
    ]
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const { github, launcher, panel, stage } = await openPairedGithub(page)
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin })
    await panel.getByRole('button', { name: /Urchin Loop/ }).click()
    await panel.getByRole('button', { name: 'Paired Community Themes' }).click()
    const card = panel.getByRole('article', { name: theme.name, exact: true }).getByRole('button')
    await card.click()
    await expect(stage).toBeEnabled()
    await expect(page.locator(`.display-slot-overlay canvas[data-preset="${theme.id}"]`)).toHaveCount(2)
    await panel.getByRole('button', { name: 'Dark background' }).click()
    await panel.getByRole('button', { name: 'Rotate 180°' }).click()
    const controls = panel.getByRole('group', { name: 'Preview controls' })
    const pressed = controls.getByRole('button', { pressed: true })
    await expect(pressed).toHaveCount(2)
    const gaps = await pressed.evaluateAll(buttons => buttons.map(button => getComputedStyle(button).columnGap))
    expect(gaps[0]).toBe(gaps[1])
    expect(parseFloat(gaps[0])).toBeGreaterThan(0)
    const diff = panel.locator('.display-diff-pre')
    await expect(diff).toContainText('- CONFIG_SHARP_MIP_CENTRAL_STYLE_COMPACT=y')
    for (const line of pairLines) await expect(diff).toContainText('+ ' + line)
    const download = await clickAndDownload(page, panel.getByRole('button', { name: 'Export .conf' }))
    const snippet = await readFile(await download.path(), 'utf8')
    expect(snippet.split('\n').filter(line => line.startsWith('CONFIG_')))
      .toEqual(['CONFIG_SHARP_MIP_CENTRAL_STYLE_COMPACT=n', ...pairLines])
    await panel.getByRole('button', { name: 'Copy .conf' }).click()
    await expect(panel.getByText('Copied .conf snippet.')).toBeVisible()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(snippet)
    await panel.getByRole('group', { name: 'Keebart themes' }).getByRole('button', { pressed: false }).first().click()
    await card.click()
    await expect(panel.getByText('Copied .conf snippet.')).toHaveCount(0)
    await stage.click()
    await expect(panel.getByRole('status', { name: 'Display config staged' })).toBeVisible()
    await panel.getByRole('button', { name: 'Done' }).click()
    await launcher.click()
    await expect(card).toHaveAttribute('aria-pressed', 'true')
    await panel.getByRole('button', { name: 'Mix & Match' }).click()
    await expect(panel.getByRole('button', { name: /Urchin Loop/, pressed: true })).toBeVisible()
    await panel.getByRole('button', { name: 'Paired Community Themes' }).click()
    await panel.getByRole('button', { name: 'Done' }).click()
    const commit = page.getByRole('button', { name: 'Commit', exact: true })
    await commit.click()
    await expect.poll(() => github.commits.length).toBe(1)
    expect((github.commits[0] as { displayConfig: unknown }).displayConfig).toEqual({
      confPath: 'config/display.conf', pairedPresetId: theme.id, inverted: true, rotate180: true
    })
    await expect(commit).toBeDisabled()
    await expect(launcher).toHaveAccessibleName('Displays')
    await launcher.click()
    await expect(card).toHaveAttribute('aria-pressed', 'true')
    await panel.getByRole('button', { name: 'Mix & Match' }).click()
    await panel.getByRole('button', { name: /Compact Available/ }).click()
    await expect(diff).toContainText('- CONFIG_SHARP_MIP_KEEBART_PRESET=y')
    await expect(diff).toContainText(`- ${theme.kconfigSymbol}=y`)
    await stage.click()
    await panel.getByRole('button', { name: 'Done' }).click()
    await launcher.click()
    await expect(panel.getByRole('button', { name: 'Mix & Match', pressed: true })).toBeVisible()
    await panel.getByRole('button', { name: 'Done' }).click()
    await commit.click()
    await expect.poll(() => github.commits.length).toBe(2)
    expect((github.commits[1] as { displayConfig: unknown }).displayConfig).toEqual({
      confPath: 'config/display.conf', presetId: 'random_boot_balloon_mountain', centralStyleId: 'compact',
      inverted: true, rotate180: true
    })
    await expect(launcher).toHaveAccessibleName('Displays')
    await expect(page.locator('.display-slot-overlay canvas')).toHaveCount(0)
    await launcher.click()
    await expect(panel.getByRole('button', { name: 'Mix & Match', pressed: true })).toBeVisible()
    await expect(panel.getByRole('button', { name: /Compact Available/, pressed: true })).toBeVisible()
    await expect(diff).not.toContainText('KEEBART_PRESET')
  })
}

for (const scheme of ['light', 'dark']) {
  test(`Live simulator loads one preset and reacts to the current keymap in ${scheme} mode`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.addInitScript(value => localStorage.setItem('color-scheme-preference', value), scheme)
    const requests: string[] = []
    page.on('request', request => {
      if (request.url().endsWith('.wasm')) requests.push(request.url())
    })
    const { panel } = await openPairedGithub(page)
    await page.setViewportSize(scheme === 'light' ? { width: 360, height: 640 } : { width: 1280, height: 720 })
    await panel.getByRole('button', { name: 'Paired Community Themes' }).click()
    await panel.getByRole('button', { name: /Horizon/ }).click()
    const toggle = panel.getByRole('button', { name: 'Live simulator' })
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(requests).toEqual([])
    await toggle.press('Enter')
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const simulator = panel.getByRole('region', { name: 'Display simulator' })
    await expect(simulator.locator('canvas[data-frame=live]')).toHaveCount(2)
    await expect(simulator.locator('canvas').first()).toBeInViewport({ ratio: 1 })
    await expect(panel.locator('.paired-themes canvas[data-frame=live]')).toHaveCount(0)
    const pixels = (side = 'left') => simulator.locator(`canvas[data-side=${side}]`)
      .evaluate(node => (node as HTMLCanvasElement).toDataURL())
    const before = await pixels()
    const typing = simulator.getByRole('textbox', { name: 'Live typing' })
    await typing.press('a')
    await expect(simulator.locator('canvas').last()).toBeInViewport({ ratio: 1 })
    await expect(simulator).toContainText('Last key A')
    const typed = await pixels()
    expect(typed).not.toEqual(before)
    await simulator.getByLabel('Active layer').selectOption({ label: 'Travel' })
    const layer = await pixels()
    expect(layer).not.toEqual(typed)
    await simulator.getByRole('checkbox', { name: 'Shift' }).press('Space')
    expect(await pixels()).not.toEqual(layer)
    const right = await pixels('right')
    const connected = simulator.getByLabel('Peripheral connected')
    await simulator.getByLabel('Peripheral charging').press('Tab')
    await expect(connected).toBeFocused()
    await expect(connected).toBeInViewport({ ratio: 1 })
    const focus = await connected.evaluate(node => {
      const style = getComputedStyle(node)
      const width = parseFloat(style.outlineWidth)
      const offset = parseFloat(style.outlineOffset)
      const box = node.getBoundingClientRect()
      const panel = node.closest('.display-combinations-panel')!
      const toolbar = panel.querySelector('.display-controls')!.getBoundingClientRect()
      const footer = panel.querySelector('.display-footer')!.getBoundingClientRect()
      return {
        visible: style.outlineStyle === 'solid' && width >= 2 && offset >= 2,
        clear: box.top - width - offset >= toolbar.bottom && box.bottom + width + offset <= footer.top
      }
    })
    expect(focus).toEqual({ visible: true, clear: true })
    const ring = await measureContrast(panel, [], [
      ['.simulation input[type=checkbox]:focus-visible', 'outline-color']
    ])
    expect(ring.controls[0]).toBeGreaterThanOrEqual(3)
    await connected.press('Space')
    expect(await pixels('right')).not.toEqual(right)
    await simulator.getByLabel('BLE profile').selectOption({ label: '5' })
    await simulator.getByLabel('Transport').selectOption('USB')
    await expect(simulator.getByLabel('BLE profile')).toBeDisabled()
    await expect(panel.locator('.display-gallery')).toBeVisible()
    expect(await panel.locator('.display-gallery').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    for (const name of ['Export .conf', 'Copy .conf', 'Cancel', 'Stage display config']) {
      await expect(panel.locator('.display-footer').getByRole('button', { name })).toBeInViewport({ ratio: 1 })
    }
    await toggle.press('Tab')
    await expect(typing).toBeFocused()
    const contrast = await measureContrast(panel, [
      '.simulation button', '.simulation p', '.simulation label', '.simulation select', '.simulation legend'
    ], [
      ['.simulation button', 'border-top-color'], ['.simulation select', 'border-top-color'],
      ['.simulation input:focus-visible', 'outline-color']
    ])
    expect(Math.min(...contrast.text)).toBeGreaterThanOrEqual(4.5)
    expect(Math.min(...contrast.controls)).toBeGreaterThanOrEqual(3)
    if (AxeBuilder) {
      const audit = await new AxeBuilder({ page }).include('.simulation').options({ preload: false })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
      expect(audit.violations).toEqual([])
    }
    expect(requests).toEqual([new URL('/display-previews/wasm/keebart_horizon.wasm', page.url()).href])
    await toggle.click()
    await expect(simulator).toHaveCount(0)
    await expect(panel.locator('.paired-themes canvas')).toHaveCount(20)
  })
}

for (const strict of [false, true]) {
  test(`Live simulator keeps recorded frames on ${strict ? 'strict CSP' : 'module failure'}`, async ({ page }) => {
    if (strict) {
      // Allow same-origin application scripts and the module fetch, but deny WASM compilation.
      await page.route(url => url.pathname === '/', async route => {
        const response = await route.fetch()
        await route.fulfill({
          response, headers: { ...response.headers(), 'Content-Security-Policy': "script-src 'self'" }
        })
      })
    } else {
      await page.route('**/*.wasm', route => route.fulfill({ status: 503 }))
    }
    await loadDisplay(page, 0, true)
    await page.getByRole('button', { name: 'Displays', exact: true }).click()
    const panel = page.getByRole('dialog', { name: 'Display combinations' })
    await panel.getByRole('button', { name: 'Paired Community Themes' }).click()
    await panel.getByRole('button', { name: 'Frog Pond' }).click()
    const response = page.waitForResponse('**/frog_pond.wasm')
    await panel.getByRole('button', { name: 'Live simulator' }).click()
    expect((await response).status()).toBe(strict ? 200 : 503)
    const simulator = panel.getByRole('region', { name: 'Display simulator' })
    await expect(simulator.getByRole('status')).toContainText('Showing recorded frames')
    await expect(simulator.locator('canvas[data-frame="0"]')).toHaveCount(2)
    const recorded = panel.locator('.paired-themes canvas[data-preset=frog_pond]')
    const pixels = (screens: Locator) => screens.evaluateAll(nodes => nodes.map(node =>
      (node as HTMLCanvasElement).toDataURL()))
    expect(await pixels(simulator.locator('canvas'))).toEqual(await pixels(recorded))
    await panel.getByRole('button', { name: 'Play preview' }).click()
    await expect(simulator.locator('canvas').first()).toHaveAttribute('data-frame', /^[1-5]$/)
    await expect(panel.getByRole('button', { name: 'Copy .conf' })).toBeEnabled()
  })
}
