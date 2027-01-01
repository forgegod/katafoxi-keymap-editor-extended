import { readFile } from 'node:fs/promises'
import {
  applyDisplayConfigPatch, getPairedDisplayPresets, getSharpMipDisplayCatalog,
  isPairedDisplayPresetAvailable, type DisplayConfigPatch
} from '../packages/keymap-core/dist/index.js'
import { expect, test, type Page, type Locator } from '@playwright/test'
import { HEAD_SHA, REPO_FULL_NAME, installGithubMocks } from './github-mock'
import { clickAndDownload, openSource, skipCoachAndOpenEditor } from './helpers'

test.beforeEach(async ({ context, baseURL }) => {
  const origin = new URL(baseURL!).origin
  await context.route(url => url.origin !== origin, route => route.abort('blockedbyclient'))
})

async function jump(panel: Locator, name: string) {
  await panel.getByRole('navigation', { name: 'Lookbook sections' })
    .getByRole('button', { name: new RegExp(`^${name}(?: |$)`) }).click()
}

async function showTune(panel: Locator) {
  if ((panel.page().viewportSize()?.width ?? 960) < 960) await jump(panel, 'Tune')
}

async function openShowroom(page: Page) {
  await skipCoachAndOpenEditor(page)
  const launcher = page.getByRole('button', { name: 'Displays', exact: true })
  await launcher.press('Enter')
  const panel = page.getByRole('dialog', { name: 'Display combinations' })
  await expect(panel).toBeVisible()
  return { launcher, panel }
}

function pixels(canvas: Locator) {
  return canvas.evaluate((node: HTMLCanvasElement) => node.toDataURL())
}

for (const scheme of ['light', 'dark']) {
  for (const viewport of [{ width: 1280, height: 720 }, { width: 960, height: 720 }, { width: 360, height: 640 }]) {
    test(`Showroom geometry at ${viewport.width}×${viewport.height} in ${scheme}`, async ({ page }) => {
      await page.setViewportSize(viewport)
      await page.addInitScript(value => localStorage.setItem('color-scheme-preference', value), scheme)
      const { launcher, panel } = await openShowroom(page)
      const mobile = viewport.width < 960
      const stage = panel.locator('.live-stage-box')
      const tune = panel.locator('#tune-dock')
      const tabs = panel.getByRole('navigation', { name: 'Lookbook sections' })
      await expect(stage.locator('canvas[width="68"][height="160"]')).toHaveCount(2)
      const stageCanvases = await stage.locator('canvas').evaluateAll(nodes => nodes.map(node => {
        const rect = node.getBoundingClientRect()
        return { width: rect.width, height: rect.height, rendering: getComputedStyle(node).imageRendering }
      }))
      expect(stageCanvases).toHaveLength(2)
      for (const canvas of stageCanvases) {
        expect(Math.abs(canvas.width - 68)).toBeLessThanOrEqual(0.5)
        expect(Math.abs(canvas.height - 160)).toBeLessThanOrEqual(0.5)
        expect(canvas.rendering).toBe('pixelated')
      }
      if (mobile) {
        const visibleChoice = await panel.evaluate(() => {
          const workspace = document.querySelector('.display-workspace')!.getBoundingClientRect()
          const card = document.querySelector('#shelf-left .look-card')!.getBoundingClientRect()
          return Math.min(card.bottom, workspace.bottom) - Math.max(card.top, workspace.top)
        })
        expect(visibleChoice).toBeGreaterThanOrEqual(24)
        for (const [tabName, selector] of [
          ['Left screen', '#shelf-left canvas'],
          ['Right artwork', '#shelf-right canvas'],
          ['Matched sets', '#shelf-sets canvas']
        ] as const) {
          await jump(panel, tabName)
          const canvases = await panel.locator(selector).evaluateAll(nodes =>
            nodes.map(node => {
              const rect = node.getBoundingClientRect()
              return { width: rect.width, height: rect.height, rendering: getComputedStyle(node).imageRendering }
            })
          )
          expect(canvases.length).toBeGreaterThan(0)
          for (const canvas of canvases) {
            expect(Math.abs(canvas.width - 68)).toBeLessThanOrEqual(0.5)
            expect(Math.abs(canvas.height - 160)).toBeLessThanOrEqual(0.5)
            expect(canvas.rendering).toBe('pixelated')
          }
        }
        await jump(panel, 'Left screen')
      } else {
        const lookCanvases = await panel.locator('#shelf-left canvas, #shelf-right canvas, #shelf-sets canvas').evaluateAll(nodes =>
          nodes.map(node => {
            const rect = node.getBoundingClientRect()
            return { width: rect.width, height: rect.height, rendering: getComputedStyle(node).imageRendering }
          })
        )
        expect(lookCanvases.length).toBeGreaterThan(0)
        for (const canvas of lookCanvases) {
          expect(Math.abs(canvas.width - 68)).toBeLessThanOrEqual(0.5)
          expect(Math.abs(canvas.height - 160)).toBeLessThanOrEqual(0.5)
          expect(canvas.rendering).toBe('pixelated')
        }
      }
      await expect(panel.locator('.stage-toolbar button')).toHaveCount(3)
      await expect(stage.getByLabel('RGB Control Overlay')).toHaveCount(0)
      await expect(stage.getByRole('button', { name: 'Test RGB' })).toHaveCount(0)
      await expect(tabs.getByRole('button')).toHaveCount(mobile ? 4 : 3)
      await expect(panel.getByRole('button', { name: 'Keebart Mod', pressed: true })).toBeVisible()
      await expect(panel.getByRole('group', { name: 'Keebart Mod group' })).toContainText('One variant at a time')
      if (mobile) {
        const disclosure = stage.getByText('Test typing & layer', { exact: true })
        await expect(disclosure).toHaveCSS('display', 'list-item')
        await disclosure.click()
      }
      await stage.getByText('More inputs', { exact: true }).click()
      const header = stage.locator('.wpm-head')
      const [label, value] = await Promise.all([header.locator('label').boundingBox(), header.locator('strong').boundingBox()])
      expect(Math.abs(label!.y - value!.y)).toBeLessThanOrEqual(2)
      expect((await header.boundingBox())!.height).toBeLessThan(24)
      const inline = await stage.locator('.inline-checks label').evaluateAll(labels => labels.map(label => {
        const bounds = label.getBoundingClientRect()
        const input = label.querySelector('input')!.getBoundingClientRect()
        return { x: bounds.x, difference: (input.y + input.height / 2) - (bounds.y + bounds.height / 2) }
      }))
      expect(inline).toHaveLength(5)
      expect(inline.every(item => Math.abs(item.difference) <= 2)).toBe(true)
      expect(new Set(inline.map(item => item.x)).size).toBeGreaterThan(1)
      if (mobile) {
        await stage.getByRole('button', { name: 'Browse Right artwork' }).click()
        await expect(panel.getByRole('group', { name: 'Balloon & Mountain group' })).toBeVisible()
        await stage.getByRole('button', { name: 'Browse Left screen' }).click()
        await expect(panel.getByRole('button', { name: 'Keebart Mod' })).toBeVisible()
      }
      await showTune(panel)
      if (mobile) {
        await expect(tune).toBeFocused()
        const [dock, nav] = await Promise.all([tune.boundingBox(), tabs.boundingBox()])
        expect(dock!.y).toBeGreaterThanOrEqual(nav!.y + nav!.height)
      }
      const rgb = tune.getByRole('checkbox', { name: 'RGB Control Overlay' })
      const tuneY = () => tune.evaluate(node => node.getBoundingClientRect().top +
        (node.closest('.display-workspace')?.scrollTop ?? 0))
      const before = await tuneY()
      await tune.locator('.rgb-feature-card .tune-card-hit').click({ position: { x: 25, y: 25 } })
      await expect(rgb).toBeChecked()
      expect(await tuneY()).toBe(before)
      const rgbButton = stage.locator('.stage-slot[data-side=left]').getByRole('button', { name: 'Test RGB' })
      await expect(rgbButton).toBeVisible()
      expect((await rgbButton.boundingBox())!.y).toBeGreaterThan(
        (await stage.locator('canvas[data-side=left]').boundingBox())!.y)
      const columns = await tune.locator('.tune-card').evaluateAll(cards => cards.map(card => ({
        checkbox: card.querySelector('input')!.getBoundingClientRect().left,
        title: card.querySelector('.tune-card-title')!.getBoundingClientRect().left,
        bezel: card.querySelector('.mip-bezel')!.getBoundingClientRect().right
      })))
      expect(columns).toHaveLength(4)
      for (const card of columns.slice(1)) {
        for (const key of ['checkbox', 'title', 'bezel'] as const) {
          expect(Math.abs(card[key] - columns[0][key])).toBeLessThanOrEqual(2)
        }
      }
      const runtimeChecks = await tune.locator('.runtime-item .check-label').evaluateAll(labels => labels.map(label => {
        const bounds = label.getBoundingClientRect()
        const input = label.querySelector('input')!.getBoundingClientRect()
        return {
          height: bounds.height,
          difference: Math.abs((input.y + input.height / 2) - (bounds.y + bounds.height / 2)),
          inputWidth: input.width,
          labelWidth: bounds.width
        }
      }))
      expect(runtimeChecks.length).toBeGreaterThanOrEqual(2)
      expect(runtimeChecks.every(item => item.difference <= 2 && item.height <= 30 && item.labelWidth > item.inputWidth + 40)).toBe(true)
      const rgbPreview = await tune.locator('.rgb-tune-preview').evaluate(root => {
        const bezel = root.querySelector('.mip-bezel')!
        const canvas = root.querySelector('canvas')!
        const bezelRect = bezel.getBoundingClientRect()
        const canvasRect = canvas.getBoundingClientRect()
        return {
          bezelOverflow: getComputedStyle(bezel).overflow,
          bezelWidth: bezelRect.width,
          bezelHeight: bezelRect.height,
          canvasWidth: canvasRect.width,
          canvasHeight: canvasRect.height,
          rendering: getComputedStyle(canvas).imageRendering
        }
      })
      expect(rgbPreview.bezelOverflow).toBe('hidden')
      expect(rgbPreview.bezelWidth).toBeLessThanOrEqual(76.5)
      expect(rgbPreview.bezelHeight).toBeLessThanOrEqual(104.5)
      expect(Math.abs(rgbPreview.canvasWidth - 68)).toBeLessThanOrEqual(0.5)
      expect(Math.abs(rgbPreview.canvasHeight - 160)).toBeLessThanOrEqual(0.5)
      expect(rgbPreview.rendering).toBe('pixelated')
      const stripCanvases = await tune.locator('.strip-card .addon-strip canvas').evaluateAll(nodes =>
        nodes.map(node => {
          const rect = node.getBoundingClientRect()
          return {
            width: rect.width,
            height: rect.height,
            attrHeight: Number(node.getAttribute('height')),
            rendering: getComputedStyle(node).imageRendering
          }
        })
      )
      expect(stripCanvases).toHaveLength(3)
      for (const strip of stripCanvases) {
        expect(Math.abs(strip.width - 68)).toBeLessThanOrEqual(0.5)
        expect(Math.abs(strip.height - strip.attrHeight)).toBeLessThanOrEqual(0.5)
        expect(strip.rendering).toBe('pixelated')
      }
      const timeout = tune.getByRole('spinbutton', { name: 'Timeout (ms)' })
      await tune.getByText('Timeout (ms)', { exact: true }).click()
      await expect(rgb).toBeChecked()
      await timeout.fill('499')
      await expect(timeout).toHaveAttribute('aria-invalid', 'true')
      await expect(timeout).toHaveAccessibleDescription(/whole number from 500 to 10000/)
      await expect(panel.getByRole('button', { name: 'Stage display config' })).toBeDisabled()
      await timeout.fill('2000')
      await expect(timeout).toHaveAttribute('aria-invalid', 'false')
      expect(await panel.locator('.display-workspace, .lookbook-content, .display-footer').evaluateAll(nodes =>
        nodes.every(el => el.scrollWidth <= el.clientWidth + 1))).toBe(true)
      const fork = panel.getByRole('link', { name: /Fork zmkee/ })
      await expect(fork).toHaveAttribute('href', 'https://github.com/zmkee/keebart-zmk-config/fork')
      await expect(panel).not.toContainText('#include <behaviors/')
      await panel.getByRole('button', { name: 'Cancel' }).click()
      await expect(launcher).toBeFocused()
    })
  }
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
  await expect(panel.getByText(/68×160 · sharp_mip/)).toBeVisible()
  await expect(panel.getByRole('link', { name: /Fork zmkee/ })).toBeVisible()
  await expect(panel.getByText(/preview sandbox/)).toHaveCount(0)
})

for (const [board, scheme, count] of [['Corne', 'light', 42], ['Sofle', 'dark', 60]] as const) {
  test(`Wired ${board} OLEDs share the stacked board without covering keys`, async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 915 })
    await skipCoachAndOpenEditor(page)
    await openSource(page, 'Start')
    await page.getByRole('option', { name: new RegExp(`^${board} Choc Pro layout`) }).click()
    const fit = page.locator('.keyboard-fit')
    const displays = fit.locator('[data-display-driver="oled_64x128"]')
    await expect(displays.locator('canvas')).toHaveCount(2)
    await expect(fit.locator('.key')).toHaveCount(count)
    for (const width of [412, 700]) {
      await page.setViewportSize({ width, height: 915 })
      await expect.poll(() => fit.evaluate(board => {
        const rect = board.getBoundingClientRect()
        const boxes = [...board.querySelectorAll('.key, .display-slot-overlay')].map(el => el.getBoundingClientRect())
        return rect.width <= innerWidth && boxes.every((box, i) =>
          box.left >= rect.left - 0.1 && box.right <= rect.right + 0.1 &&
          box.top >= rect.top && box.bottom <= rect.bottom &&
          !boxes.slice(i + 1).some(other => box.left < other.right && box.right > other.left &&
            box.top < other.bottom && box.bottom > other.top))
      })).toBe(true)
      for (const canvas of await displays.locator('canvas').all()) {
        await canvas.scrollIntoViewIfNeeded()
        await expect(canvas).toBeInViewport({ ratio: 0.99 })
      }
    }
  })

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
    await expect(panel.getByText(/QMK.*preview only/)).toBeVisible()
    await expect(panel.getByRole('article')).toHaveCount(5)
    await expect(panel.getByText(/Custom Split|RGB Control Overlay/)).toHaveCount(0)
    for (const theme of pairedThemes.filter(theme => theme.displays.oled_64x128.supported)) {
      const card = panel.getByRole('article', { name: theme.name, exact: true })
      await expect(card).toContainText(theme.description)
      await expect(card).toContainText(theme.tagline)
    }
    const theme = panel.getByRole('button', { name: /Famyliar/ })
    await theme.press('Space')
    await expect(theme).toHaveAttribute('aria-pressed', 'true')
    await expect(panel.locator('.display-diff-pre')).toHaveCount(0)
    for (const name of ['Copy .conf', 'Export .conf', 'Stage display config']) {
      await expect(panel.getByRole('button', { name })).toHaveCount(0)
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
    await page.getByRole('button', { name: 'Return to displays' }).click()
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

  await panel.getByRole('button', { name: 'Compact' }).click()
  await panel.getByRole('button', { name: /Urchin Loop/ }).click()
  await panel.getByRole('button', { name: 'Dark bg' }).click()
  await panel.getByRole('button', { name: 'Rotate 180°' }).click()
  await panel.getByRole('textbox', { name: 'Total duration (ms)' }).fill('4800')
  await expect(panel.locator('.live-stage-box canvas[data-frame=live]')).toHaveCount(2)
  await expect(panel.locator('.live-stage-box .mip-preview[data-inverted=true][data-rotation="180"]')).toHaveCount(2)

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
  const board = overlay.locator('canvas')
  const upright = await pixels(board)
  await page.getByRole('button', { name: 'Displays' }).click()
  const panel = page.getByRole('dialog', { name: 'Display combinations' })
  const preview = panel.locator('.live-stage-box canvas[data-side=right]')
  expect(await pixels(preview)).toBe(upright)
  await panel.getByRole('button', { name: 'Rotate 180°' }).click()
  expect(await pixels(preview)).not.toBe(upright)
  expect(await pixels(preview)).toBe(await pixels(board))
})

test('Individual screen looks paint all styles and artwork on the keyboard and respects playback', async ({ page }) => {
  await loadDisplay(page, 0, true)
  await page.getByRole('button', { name: 'Displays', exact: true }).click()
  const panel = page.getByRole('dialog', { name: 'Display combinations' })
  const left = panel.locator('.live-stage-box canvas[data-side=left]')
  const right = panel.locator('.live-stage-box canvas[data-side=right]')
  const board = page.locator('.keyboard-canvas .display-slot-overlay canvas')
  const initial = await pixels(left)
  const styles = new Set<string>()
  for (const style of ['Strata', 'Compact', 'WPM Gauge', 'Battery Minimal', 'Bold Type', 'Keebart Mod']) {
    await panel.getByRole('button', { name: style, exact: true }).click()
    styles.add(await pixels(left))
    expect(await pixels(board.first())).toEqual(await pixels(left))
  }
  expect(styles.size).toBe(6)
  await panel.getByRole('button', { name: 'Bongo Cat', exact: true }).click()
  expect(await pixels(left)).not.toBe(initial)
  await panel.getByLabel('Modifiers', { exact: true }).check()
  await panel.getByLabel('HID locks', { exact: true }).check()
  await panel.getByLabel('Computer info (USB)').check()
  await panel.getByRole('button', { name: 'Dark bg' }).click()
  await panel.getByRole('button', { name: 'Rotate 180°' }).click()
  const art = new Set<string>()
  for (const name of ['Mountain', 'Balloon', 'Balloon / Mountain', 'Urchin Loop']) {
    await panel.getByRole('button', { name, exact: true }).click()
    art.add(await pixels(right))
    expect(await pixels(board.last())).toEqual(await pixels(right))
  }
  expect(art.size).toBe(3)
  await panel.getByLabel('Total duration (ms)').fill('1200')
  const paused = await pixels(right)
  await page.waitForTimeout(250)
  expect(await pixels(right)).toBe(paused)
  await panel.getByRole('button', { name: 'Play preview' }).click()
  await expect.poll(() => pixels(right)).not.toBe(paused)
  await panel.getByRole('button', { name: 'Pause preview' }).click()
  const central = await pixels(left)
  await panel.getByRole('button', { name: 'Preview on keyboard' }).click()
  await expect(panel).toBeHidden()
  expect(await pixels(board.first())).toBe(central)
  await page.getByRole('button', { name: 'Return to displays' }).click()
  await expect(panel.getByRole('button', { name: 'Bongo Cat', pressed: true })).toBeVisible()
  await panel.getByRole('button', { name: 'Cancel' }).click()
  expect(await pixels(board.first())).toBe(initial)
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

test('Matched sets offer stationary offline previews and credits', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 })
  await page.route('**/*.wasm', route => route.fulfill({ status: 503 }))
  const { panel } = await openShowroom(page)
  await jump(panel, 'Matched sets')
  const themes = panel.getByRole('group', { name: 'Keebart themes' })
  await expect(themes.getByRole('article')).toHaveCount(pairedThemes.length)
  await expect(themes.locator('canvas[width="68"][height="160"]')).toHaveCount(2 * pairedThemes.length)
  await expect(themes.locator('[class~="matched-link"]')).toHaveCount(pairedThemes.length)
  const sample = themes.locator('canvas[data-preset="frog_pond"]').first()
  const initial = await pixels(sample)
  await themes.getByRole('button', { name: 'Frog Pond', exact: true }).press('Enter')
  await expect(panel.locator('.live-stage-box canvas[data-side=left]')).toHaveAttribute('data-frame', /^[1-5]$/)
  expect(await pixels(sample)).toBe(initial)
  await expect(sample).toHaveAttribute('data-frame', '0')
  await expect(themes.getByRole('link', { name: 'Kaaybi on GitHub' })).toHaveAttribute('href', 'https://github.com/kaybi-gh')
  for (const [name, credit] of [['Keebart Worldwave', /Orion Nebula.*CC BY 4.0/],
    ['Worldwave Crab Nebula', /NASA.*CC BY 4.0/], ['Z16068 Layer Strip', /Material Design Icons/]] as const) {
    const card = themes.getByRole('article', { name, exact: true })
    await card.locator('summary').press('Enter')
    await expect(card.getByText(credit)).toBeVisible()
  }
  await expect(panel.getByRole('button', { name: 'Copy .conf' })).toBeEnabled()
  await expect(panel.getByRole('button', { name: 'Stage display config' })).toBeDisabled()
})

test('Both paired screens stay synchronized with the keyboard while paused, inverted and rotated', async ({ page }) => {
  await loadDisplay(page, 0, true)
  await page.getByRole('button', { name: 'Displays', exact: true }).click()
  const panel = page.getByRole('dialog', { name: 'Display combinations' })
  await panel.getByRole('button', { name: 'Frog Pond' }).click()
  const screens = page.locator('.display-slot-overlay canvas[data-preset=frog_pond], .paired-themes canvas[data-preset=frog_pond]')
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
  await panel.getByRole('button', { name: 'Dark bg' }).click()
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
  expect(paused.slice(0, 2)).toEqual([paused[0], paused[0]])
  expect(paused.slice(2)).toEqual(['0', '0'])
  await panel.getByRole('button', { name: 'Preview on keyboard' }).click()
  await expect(panel).toBeHidden()
  await expect(screens).toHaveCount(2)
  await page.waitForTimeout(450)
  expect(await frames()).toEqual(paused.slice(0, 2))
  await page.getByRole('button', { name: 'Return to displays' }).click()
  expect(await frames()).toEqual(paused)
  await panel.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.locator('.display-slot-overlay canvas[data-frame=live]')).toHaveCount(2)
})

async function openPairedGithub(page: Page, driver = 'sharp_mip', runtime = false, confText?: string) {
  const oled = driver === 'oled_64x128'
  const keymapPath = 'config/display.keymap'
  const github = await installGithubMocks(page, { paths: [keymapPath] })
  const catalog = getSharpMipDisplayCatalog()
  const slots = ['central', 'peripheral'].map((role, i) => ({
    role, driver, width_px: oled ? 128 : 160, height_px: oled ? 64 : 68, orientation: 'portrait',
    rotation_deg: 0, x: i * 2, y: 1, w: 1, h: 2
  }))
  const initialConf = confText ?? 'CONFIG_SHARP_MIP_CENTRAL_STYLE_COMPACT=y'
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
        supported: true, driver, confPath: 'config/display.conf', slots, confLines: conf.split('\n'),
        runtimeCycleSubsets: runtime, runtimeCycleOrder: runtime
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

for (const viewport of [{ width: 360, height: 640 }, { width: 1280, height: 720 }]) {
  test(`Expanded .conf review stays above the actions at ${viewport.width}×${viewport.height}`, async ({ page }) => {
    await page.addInitScript(scheme => localStorage.setItem('color-scheme-preference', scheme),
      viewport.width === 360 ? 'dark' : 'light')
    const { panel, stage } = await openPairedGithub(page)
    await page.setViewportSize(viewport)
    await showTune(panel)
    await panel.getByLabel('RGB Control Overlay').check()
    if (viewport.width < 960) await jump(panel, 'Matched sets')
    await panel.getByRole('button', { name: /Worldwave Crab Nebula/ }).click()
    await panel.locator('.display-diff-box summary').click()
    const diff = panel.locator('.display-diff-pre')
    await expect(diff).toContainText('CONFIG_SHARP_MIP_CENTRAL_RGB_CONTROL_OVERLAY_TIMEOUT_MS')
    await expect(diff).toHaveCSS('overflow-y', 'auto')
    await expect(diff).toHaveCSS('overflow-wrap', 'anywhere')
    await expect(diff.locator('.is-add').first()).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    const contrast = await measureContrast(panel, ['.display-diff-line.is-add', '.display-diff-line.is-remove'], [])
    expect(Math.min(...contrast.text)).toBeGreaterThanOrEqual(4.5)
    expect(await panel.locator('.display-footer, .display-diff-box, .display-diff-pre').evaluateAll(nodes =>
      nodes.every(el => el.scrollWidth <= el.clientWidth))).toBe(true)
    expect(await diff.evaluate(el => {
      el.scrollTop = el.scrollHeight
      return el.scrollTop > 0 && el.lastElementChild!.getBoundingClientRect().bottom <= el.getBoundingClientRect().bottom
    })).toBe(true)
    const actions = panel.locator('.display-footer-actions')
    const bounds = await diff.boundingBox()
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual((await actions.boundingBox())!.y)
    await expect(actions).toBeInViewport({ ratio: 1 })
    await stage.click()
    await expect(panel.getByRole('status', { name: 'Display config staged' })).toBeVisible()
  })
}

test('Display options and review reflow at the CSS viewport of 200% desktop zoom', async ({ page }) => {
  const { panel, stage } = await openPairedGithub(page)
  await page.setViewportSize({ width: 640, height: 360 })
  await showTune(panel)
  await panel.getByLabel('RGB Control Overlay').check()
  await jump(panel, 'Matched sets')
  await panel.getByRole('button', { name: /Worldwave Crab Nebula/ }).click()
  await panel.locator('.display-diff-box summary').click()
  await expect(panel.locator('.display-diff-pre')).toContainText('CONFIG_SHARP_MIP_CENTRAL_RGB_CONTROL_OVERLAY=y')
  await panel.locator('.display-diff-box summary').click()
  await stage.click()
  for (const name of ['Export .conf', 'Copy .conf', 'Cancel', 'Done', 'Stage display config']) {
    await expect(panel.getByRole('button', { name })).toBeInViewport({ ratio: 1 })
  }
  expect(await panel.locator('.display-workspace, .display-footer').evaluateAll(nodes =>
    nodes.every(el => el.scrollWidth <= el.clientWidth))).toBe(true)
  await panel.getByRole('button', { name: 'Cancel' }).click()
})

test('GitHub OLED declarations cannot stage Sharp MiP configuration', async ({ page }) => {
  const { panel, stage } = await openPairedGithub(page, 'oled_64x128')
  await expect(panel.locator('.display-unavailable ul')).toHaveCSS('padding-left', '18px')
  await expect(panel.getByText(/Unsupported display driver "oled_64x128"/)).toBeVisible()
  await expect(stage).toBeDisabled()
  await expect(panel.getByRole('button', { name: /Copy \.conf|Export \.conf/ })).toHaveCount(0)
  await expect(panel.locator('.display-diff-pre, .paired-theme')).toHaveCount(0)
  await expect(page.locator('.display-slot-overlay')).toHaveCount(0)
})

test('Pausing a staged theme keeps the same keyboard pixels after closing and reopening', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const { launcher, panel, stage } = await openPairedGithub(page)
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

test('Shared RGB survives selection and a paired GitHub commit without custom symbols', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const { github, launcher, panel, stage } = await openPairedGithub(page)
  const rgb = panel.getByRole('checkbox', { name: 'RGB Control Overlay' })
  const timeout = panel.getByRole('spinbutton', { name: 'Timeout (ms)' })
  await expect(timeout).toHaveCount(0)
  await rgb.check()
  await expect(panel.getByText('CONFIG_ZMK_RGB_UNDERGLOW=y')).toBeVisible()
  await timeout.fill('900')
  const testOverlay = panel.getByRole('button', { name: 'Test RGB' })
  await testOverlay.click()
  await expect(panel.getByRole('status', { name: 'RGB on' })).toBeVisible()
  const paired = panel.getByRole('button', { name: /Famyliar/ })
  await paired.click()
  await expect(panel.getByText(/updated .*shield/)).toBeVisible()
  await expect(timeout).toHaveValue('900')
  await testOverlay.click()
  await expect(panel.getByRole('status', { name: 'RGB on' })).toBeVisible()
  await expect(panel.getByRole('status', { name: 'RGB on' })).toHaveCount(0)
  await panel.getByRole('button', { name: 'Compact' }).click()
  await expect(rgb).toBeChecked()
  await expect(timeout).toHaveValue('900')
  await paired.click()
  await stage.click()
  await panel.getByRole('button', { name: 'Done' }).click()
  await page.getByRole('button', { name: 'Commit', exact: true }).click()
  await expect.poll(() => github.commits.length).toBe(1)
  expect((github.commits[0] as { displayConfig: unknown }).displayConfig).toEqual({
    confPath: 'config/display.conf', pairedPresetId: 'famyliar', inverted: false, rotate180: false,
    rgbControlOverlay: true, rgbControlOverlayTimeoutMs: 900
  })
  await expect(launcher).toHaveAccessibleName('Displays')
  await launcher.click()
  await expect(paired).toHaveAttribute('aria-pressed', 'true')
  await expect(timeout).toHaveValue('900')
  await rgb.uncheck()
  await expect(timeout).toHaveCount(0)
  await expect(panel.locator('.display-diff-pre')).toContainText('CONFIG_SHARP_MIP_CENTRAL_RGB_CONTROL_OVERLAY=n')
})

for (const theme of availableThemes) {
  test(`${theme.name} exports and commits through GitHub, then restores individual screens`, async ({ page, context }) => {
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
    const card = panel.getByRole('article', { name: theme.name, exact: true }).getByRole('button')
    await card.click()
    await expect(stage).toBeEnabled()
    await expect(card.locator('.theme-tagline')).toHaveText(theme.tagline)
    await expect(panel.locator('#tune-dock')).toContainText(theme.description)
    for (const text of [card.locator('.theme-tagline'), panel.locator('#tune-dock p').last()]) {
      expect(await text.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true)
    }
    await expect(page.locator(`.display-slot-overlay canvas[data-preset="${theme.id}"]`)).toHaveCount(2)
    await panel.getByRole('button', { name: 'Dark bg' }).click()
    await panel.getByRole('button', { name: 'Rotate 180°' }).click()
    const controls = panel.getByRole('group', { name: 'Preview controls' })
    const pressed = controls.getByRole('button', { pressed: true })
    await expect(pressed).toHaveCount(2)
    const gaps = await pressed.evaluateAll(buttons => buttons.map(button => getComputedStyle(button).columnGap))
    expect(gaps[0]).toBe(gaps[1])
    expect(parseFloat(gaps[0])).toBeGreaterThan(0)
    await panel.locator('.display-diff-box summary').click()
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
    await panel.getByRole('button', { name: 'Compact', exact: true }).click()
    await expect(panel.getByRole('button', { name: /Urchin Loop/, pressed: true })).toBeVisible()
    await card.click()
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
    await panel.getByRole('button', { name: 'Compact', exact: true }).click()
    await expect(diff).toContainText('- CONFIG_SHARP_MIP_KEEBART_PRESET=y')
    await expect(diff).toContainText(`- ${theme.kconfigSymbol}=y`)
    await stage.click()
    await panel.getByRole('button', { name: 'Done' }).click()
    await launcher.click()
    await expect(panel.getByRole('button', { name: 'Compact', pressed: true })).toBeVisible()
    await panel.getByRole('button', { name: 'Done' }).click()
    await commit.click()
    await expect.poll(() => github.commits.length).toBe(2)
    expect((github.commits[1] as { displayConfig: unknown }).displayConfig).toEqual({
      confPath: 'config/display.conf', presetId: 'random_boot_balloon_mountain', centralStyleId: 'compact',
      inverted: true, rotate180: true
    })
    await expect(launcher).toHaveAccessibleName('Displays')
    await expect(page.locator('.display-slot-overlay canvas[data-frame=live]')).toHaveCount(2)
    await launcher.click()
    await expect(panel.getByRole('button', { name: 'Compact', pressed: true })).toBeVisible()
    await expect(diff).not.toContainText('KEEBART_PRESET')
  })
}

test('Live simulator uses current layers and reacts to typing and modifiers', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const requests: string[] = []
  page.on('request', request => { if (request.url().endsWith('.wasm')) requests.push(request.url()) })
  const { panel } = await openPairedGithub(page)
  await panel.getByRole('button', { name: 'Keebart Horizon', exact: true }).click()
  const simulator = panel.getByRole('region', { name: 'Live display simulator' })
  const left = simulator.locator('canvas[data-side=left]')
  await expect(left).toHaveAttribute('data-frame', 'live')
  const before = await pixels(left)
  const typing = simulator.getByRole('textbox', { name: 'Live typing' })
  await typing.press('a')
  await expect(simulator).toContainText('Last key A')
  expect(await pixels(left)).not.toBe(before)
  const typed = await pixels(left)
  await simulator.getByRole('combobox', { name: 'Layer', exact: true }).selectOption({ label: 'Travel' })
  expect(await pixels(left)).not.toBe(typed)
  await simulator.getByText('More inputs', { exact: true }).click()
  const shift = simulator.getByRole('checkbox', { name: 'Shift' })
  await shift.press('Space')
  await expect(shift).toBeChecked()
  await expect(shift).toBeFocused()
  expect(requests).toEqual([new URL('/display-previews/wasm/keebart_horizon.wasm', page.url()).href])
})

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
    const response = page.waitForResponse('**/frog_pond.wasm')
    await panel.getByRole('button', { name: 'Frog Pond' }).click()
    expect((await response).status()).toBe(strict ? 200 : 503)
    const simulator = panel.getByRole('region', { name: 'Live display simulator' })
    await expect(simulator.getByRole('status')).toContainText('Showing recorded frames')
    await expect(simulator.locator('canvas[data-frame="0"]')).toHaveCount(2)
    const recorded = panel.locator('.paired-themes canvas[data-preset=frog_pond]')
    const pixels = (screens: Locator) => screens.evaluateAll(nodes => nodes.map(node =>
      (node as HTMLCanvasElement).toDataURL()))
    expect(await pixels(simulator.locator('canvas'))).toEqual(await pixels(recorded))
    await panel.getByLabel('RGB Control Overlay').check()
    await panel.getByLabel('Timeout (ms)').fill('500')
    await simulator.getByRole('button', { name: 'Test RGB' }).click()
    await expect(simulator.locator('canvas[data-side=left]')).toHaveAttribute('data-frame', 'live')
    await expect(simulator.locator('canvas[data-frame="0"]')).toHaveCount(2)
    expect(await pixels(simulator.locator('canvas'))).toEqual(await pixels(recorded))
    await panel.getByRole('button', { name: 'Play preview' }).click()
    await expect(simulator.locator('canvas').first()).toHaveAttribute('data-frame', /^[1-5]$/)
    await expect(panel.getByRole('button', { name: 'Copy .conf' })).toBeEnabled()
  })
}

test('Left and Right press order stage exact subsets and keep trial Start independent', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const { panel, github, stage } = await openPairedGithub(page, 'sharp_mip', true,
    'CONFIG_SHARP_MIP_CENTRAL_STYLE_COMPACT=y\nCONFIG_ZMK_RGB_UNDERGLOW=y')
  await panel.getByRole('button', { name: 'Key switching ↓' }).click()
  const tune = panel.locator('#tune-dock')
  await expect(tune.locator('.runtime-box')).toBeFocused()
  await tune.getByRole('checkbox', { name: 'Cycle Left screens by key' }).check()
  await tune.getByRole('checkbox', { name: 'Cycle Right artwork by key' }).check()
  for (const remember of await tune.getByLabel('Remember after reboot').all()) await expect(remember).toBeChecked()
  await expect(tune.getByText('&sharp_mip_central_style_next', { exact: true })).toBeVisible()
  await expect(tune.getByText('&sharp_mip_art_next', { exact: true })).toBeVisible()
  await expect(panel).not.toContainText('#include <behaviors/')
  await panel.getByLabel('RGB Control Overlay').check()
  await expect(panel.getByRole('button', { name: 'Test RGB' })).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Next Left screen' })).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Next Right artwork' })).toBeVisible()
  await expect(tune.getByText('CONFIG_ZMK_RGB_UNDERGLOW=y')).toHaveCount(0)

  const left = panel.locator('#shelf-left')
  const bold = left.getByRole('checkbox', { name: 'Include Bold Type in Left key cycle' })
  const chooseLeft = (name: string) => left.getByRole('button', { name, exact: true })
  const leftStrip = left.getByRole('group', { name: 'Left screen press order' })
  await bold.uncheck()
  await chooseLeft('Bold Type').click()
  await expect(left.locator('.card-head .start-badge')).toHaveText('1st · Start')
  const moveStrata = leftStrip.getByRole('button', { name: 'Move Strata later in Left screen cycle' })
  await moveStrata.press('Enter')
  await expect(moveStrata).toBeFocused()
  await expect(leftStrip.locator('[aria-live="polite"]')).toContainText('Strata moved to position')
  await chooseLeft('Compact').click()
  await expect(bold).not.toBeChecked()
  await expect(left.locator('.card-head .start-badge')).toHaveCount(1)
  await expect(left.locator('.cycle-toggle.start-badge, .group-cycle > .start-badge')).toHaveCount(1)
  for (const name of ['Keebart Mod group', 'WPM Gauge', 'Battery Minimal']) {
    await left.getByRole('checkbox', { name: `Include ${name} in Left key cycle` }).uncheck()
  }
  const strata = left.getByRole('checkbox', { name: 'Include Strata in Left key cycle' })
  await strata.click()
  await expect(strata).toBeChecked()
  await expect(panel.locator('.cycle-notice')).toContainText('Keep at least 2 Left screens')

  await jump(panel, 'Right artwork')
  const right = panel.locator('#shelf-right')
  await expect(right.getByRole('group', { name: 'Balloon & Mountain group' })).toContainText('Random combo or single')
  const random = right.getByRole('button', { name: 'Balloon / Mountain', exact: true })
  await expect(random.locator('canvas')).toHaveCount(2)
  await expect(random.getByText('or', { exact: true })).toBeVisible()
  const rightStrip = right.getByRole('group', { name: 'Right artwork press order' })
  await expect(rightStrip.locator('li').first()).not.toContainText('1.')
  await expect(right.getByRole('checkbox', { name: 'Include Urchin Loop in Right key cycle' })).toBeChecked()
  await right.getByRole('button', { name: 'Mountain', exact: true }).click()
  await rightStrip.getByRole('button', { name: 'Move Urchin Loop later in Right artwork cycle' }).press('Enter')
  await expect(rightStrip.getByRole('button', { name: 'Move Urchin Loop earlier in Right artwork cycle' })).toBeFocused()
  await expect(rightStrip.locator('li').nth(2)).toContainText('3. Urchin Loop')
  await expect(rightStrip.locator('[aria-live="polite"]')).toContainText('Urchin Loop moved to position 3')
  await panel.getByRole('button', { name: 'Next Right artwork' }).click()
  await expect(panel.locator('.stage-slot[data-side=right] .slot-name')).toHaveText('Balloon')
  await expect(right.getByRole('button', { name: 'Mountain', pressed: true })).toBeVisible()
  await stage.click()
  await panel.getByRole('button', { name: 'Done' }).click()
  await page.getByRole('button', { name: 'Commit', exact: true }).click()
  await expect.poll(() => github.commits.length).toBe(1)
  expect((github.commits[0] as { displayConfig: unknown }).displayConfig).toMatchObject({
    centralRuntimeSwitch: true, centralRuntimePersist: true, centralRuntimeCycleIds: ['compact', 'strata'],
    runtimeArtSwitch: true, runtimeArtPersist: true, runtimeArtAnim: true,
    runtimeArtCycleIds: ['static_mountain', 'static_balloon', 'anim_urchin_loop'], durationMs: 9600
  })
})

test('Legacy firmware shows fixed cycling and preserves explicitly disabled persistence and animation', async ({ page }) => {
  const { panel } = await openPairedGithub(page, 'sharp_mip', false, [
    'CONFIG_SHARP_MIP_CENTRAL_RUNTIME_PERSIST=n', 'CONFIG_SHARP_MIP_RUNTIME_ART_PERSIST=n',
    'CONFIG_SHARP_MIP_RUNTIME_ART_ANIM=n'
  ].join('\n'))
  await panel.getByRole('button', { name: 'Key switching ↓' }).click()
  await panel.getByRole('checkbox', { name: 'Cycle Left screens by key' }).check()
  await panel.getByRole('checkbox', { name: 'Cycle Right artwork by key' }).check()
  for (const remember of await panel.getByLabel('Remember after reboot').all()) await expect(remember).not.toBeChecked()
  await expect(panel.getByLabel('Include Urchin Loop', { exact: true })).not.toBeChecked()
  await expect(panel.locator('.press-order')).toHaveCount(0)
  await expect(panel.locator('.look-item input[type=checkbox]')).toHaveCount(0)
  await expect(panel.locator('.display-diff-pre')).not.toContainText(/_INCLUDE_|_ORDER/)
})

test('KeyEditor offers display switch bindings on declared Sharp MiP layouts', async ({ page }) => {
  await skipCoachAndOpenEditor(page)
  const key = page.locator('.keyboard-canvas .key').first()
  await key.click()
  const editor = page.getByRole('dialog', { name: 'Edit key' })
  await expect(editor.getByRole('button', { name: '&sharp_mip_art_next', exact: true })).toHaveCount(0)
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click()
  await loadDisplay(page, 0, true)
  await key.click()
  const left = editor.getByRole('button', { name: '&sharp_mip_central_style_next', exact: true })
  await expect(left).toHaveAttribute('title', /behaviors\/sharp_mip_central_style_next\.dtsi/)
  await expect(editor.getByRole('button', { name: '&sharp_mip_art_next', exact: true })).toBeVisible()
  await left.click()
  await expect(editor.getByText(/Enable key switching.*sharp_mip_central_style_next\.dtsi/)).toBeVisible()
  await editor.getByRole('button', { name: 'Apply', exact: true }).click()
  await expect(editor).toBeHidden()
  await page.getByRole('button', { name: 'Displays', exact: true }).click()
  const panel = page.getByRole('dialog', { name: 'Display combinations' })
  await panel.getByRole('button', { name: 'Famyliar', exact: true }).click()
  await expect(panel.locator('.showroom-warning')).toContainText('&sharp_mip_central_style_next')
  await expect(panel).not.toContainText('#include <behaviors/')
})

test('Moving across slot one on either shelf preserves membership, focus and staged order', async ({ page }) => {
  const { panel, github, stage } = await openPairedGithub(page, 'sharp_mip', true, [
    'CONFIG_SHARP_MIP_CENTRAL_STYLE_COMPACT=y',
    'CONFIG_SHARP_MIP_DISPLAY_PRESET_BALLOON=y'
  ].join('\n'))
  await panel.getByLabel('Cycle Left screens by key').check()
  await panel.getByLabel('Cycle Right artwork by key').check()
  const diff = panel.locator('.display-diff-pre')

  for (const shelf of [
    { id: 'left', name: 'Left screen', start: 'Compact', second: 'WPM Gauge', count: 6,
      include: 'CONFIG_SHARP_MIP_CENTRAL_RUNTIME_INCLUDE_COMPACT',
      order: 'CONFIG_SHARP_MIP_CENTRAL_RUNTIME_ORDER="wpm_gauge,compact,battery_minimal,bold_type,default,strata"' },
    { id: 'right', name: 'Right artwork', start: 'Balloon', second: 'Mountain', count: 3,
      include: 'CONFIG_SHARP_MIP_RUNTIME_ART_INCLUDE_BALLOON',
      order: 'CONFIG_SHARP_MIP_RUNTIME_ART_ORDER="mountain,balloon,urchin_loop"' }
  ]) {
    await jump(panel, shelf.name)
    const strip = panel.locator('#shelf-' + shelf.id).getByRole('group', { name: shelf.name + ' press order' })
    const later = strip.getByRole('button', { name: `Move ${shelf.start} later in ${shelf.name} cycle` })
    const earlier = strip.getByRole('button', { name: `Move ${shelf.start} earlier in ${shelf.name} cycle` })
    const items = strip.getByRole('listitem')
    await expect(items.first()).toContainText('1. ' + shelf.start)

    await later.press('Enter')
    await expect(items).toHaveCount(shelf.count)
    await expect(items.first()).toContainText('1. ' + shelf.second)
    await expect(items.nth(1)).toContainText('2. ' + shelf.start)
    await expect(later).toBeFocused()
    await expect(strip.locator('[aria-live="polite"]')).toHaveText(`${shelf.start} moved to position 2 of ${shelf.count}.`)
    await expect(diff).not.toContainText(shelf.include + '=n')
    await expect(diff).toContainText('+ ' + shelf.order)
    await stage.click()

    await earlier.press('Enter')
    await expect(items).toHaveCount(shelf.count)
    await expect(items.first()).toContainText('1. ' + shelf.start)
    await expect(later).toBeFocused()
    await expect(strip.locator('[aria-live="polite"]')).toHaveText(`${shelf.start} moved to position 1 of ${shelf.count}.`)
    await expect(diff).not.toContainText(shelf.include + '=n')
  }

  await stage.click()
  await panel.getByRole('button', { name: 'Done' }).click()
  await page.getByRole('button', { name: 'Commit', exact: true }).click()
  await expect.poll(() => github.commits.length).toBe(1)
  expect((github.commits[0] as { displayConfig: unknown }).displayConfig).toMatchObject({
    centralRuntimeCycleIds: ['compact', 'wpm_gauge', 'battery_minimal', 'bold_type', 'default', 'strata'],
    runtimeArtCycleIds: ['static_balloon', 'static_mountain', 'anim_urchin_loop']
  })
})

test('Startup badges follow persistence and the excluded Keebart Mod group clears Cat', async ({ page }) => {
  const { panel } = await openPairedGithub(page, 'sharp_mip', true, [
    'CONFIG_SHARP_MIP_CENTRAL_STYLE_DEFAULT=y',
    'CONFIG_SHARP_MIP_CENTRAL_BONGO_CAT=y',
    'CONFIG_SHARP_MIP_DISPLAY_PRESET_MOUNTAIN=y'
  ].join('\n'))
  const tune = panel.locator('#tune-dock')
  await tune.getByLabel('Cycle Left screens by key').check()
  await tune.getByLabel('Cycle Right artwork by key').check()
  for (const control of await tune.getByLabel('Remember after reboot').all()) await control.uncheck()
  const left = panel.locator('#shelf-left')
  const right = panel.locator('#shelf-right')
  const group = left.getByRole('group', { name: 'Keebart Mod group' })
  const cat = group.getByRole('button', { name: 'Bongo Cat', exact: true })
  const chart = group.getByRole('button', { name: 'Keebart Mod', exact: true })
  await expect(left.locator('.card-head .start-badge')).toHaveText('1st · Boot')
  await expect(group.locator('.group-cycle .start-badge')).toHaveText('★ 1st · Boot')
  await expect(right.locator('.card-head .start-badge')).toHaveText('1st · Boot')
  await expect(right.locator('.cycle-toggle.start-badge')).toHaveText('★ 1st · Boot')
  await expect(chart.locator('.mip-bezel')).toHaveCSS('opacity', '0.42')
  await expect(cat.locator('.mip-bezel')).toHaveCSS('opacity', '1')

  await left.getByRole('button', { name: 'Compact', exact: true }).click()
  const membership = group.getByRole('checkbox', { name: 'Include Keebart Mod group in Left key cycle' })
  await expect(membership).toBeChecked()
  await right.getByRole('button', { name: 'Balloon', exact: true }).click()
  await expect(right.getByRole('checkbox', { name: 'Include Mountain in Right key cycle' })).toBeChecked()
  await membership.uncheck()
  await expect(cat).toBeDisabled()
  await expect(group.getByRole('button', { name: 'Cat', exact: true })).toBeDisabled()
  await expect(panel.locator('.display-diff-pre')).toContainText('+ CONFIG_SHARP_MIP_CENTRAL_BONGO_CAT=n')
  await membership.check()
  await expect(cat).toBeEnabled()
  await expect(cat.locator('.mip-bezel')).toHaveCSS('opacity', '0.42')
  await expect(chart.locator('.mip-bezel')).toHaveCSS('opacity', '1')
})

test('Enabling Right cycling keeps a typed or staged Urchin duration', async ({ page }) => {
  const { panel, stage, launcher } = await openPairedGithub(page, 'sharp_mip', true)
  await panel.getByRole('button', { name: 'Urchin Loop', exact: true }).click()
  const duration = panel.getByLabel('Total duration (ms)')
  const cycle = panel.getByLabel('Cycle Right artwork by key')
  await duration.fill('4800')
  await cycle.check()
  await expect(duration).toHaveValue('4800')
  await expect(panel.locator('.display-diff-pre')).toContainText('CONFIG_SHARP_MIP_ART_DURATION_MS=4800')
  await cycle.uncheck()
  await stage.click()
  await panel.getByRole('button', { name: 'Done' }).click()
  await launcher.click()
  await cycle.check()
  await expect(duration).toHaveValue('4800')
})

test('Tune frames the strip canvases and shows its shadow only when the dock can scroll', async ({ page }) => {
  for (const viewport of [{ width: 1280, height: 720 }, { width: 960, height: 720 }]) {
    await page.setViewportSize(viewport)
    const { panel } = await openShowroom(page)
    const tune = panel.locator('#tune-dock')
    const strips = tune.locator('.strip-card .addon-strip')
    const bezel = tune.locator('.rgb-feature-card .mip-bezel')
    const surface = await bezel.evaluate(el => getComputedStyle(el).backgroundColor)
    const edge = await bezel.evaluate(el => getComputedStyle(el).borderTopColor)
    await expect(strips).toHaveCount(3)
    for (const strip of await strips.all()) {
      await expect(strip).toHaveCSS('background-color', surface)
      await expect(strip).toHaveCSS('border-top-color', edge)
      await expect(strip).toHaveCSS('border-top-width', '1px')
    }
    expect(await tune.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true)
    await expect(tune).not.toHaveCSS('box-shadow', 'none')
    await panel.getByRole('button', { name: 'Famyliar', exact: true }).click()
    expect(await tune.evaluate(el => el.scrollHeight <= el.clientHeight)).toBe(true)
    await expect(tune).toHaveCSS('box-shadow', 'none')
    await tune.locator('.rgb-feature-card .tune-card-hit').click({ position: { x: 25, y: 25 } })
    expect(await tune.evaluate(el => el.scrollHeight <= el.clientHeight)).toBe(true)
    await panel.getByRole('button', { name: 'Cancel' }).click()
  }
})

test('Bongo Cat exits a Matched set and rejoins the Left cycle as Start', async ({ page }) => {
  const { panel } = await openPairedGithub(page, 'sharp_mip', true, 'CONFIG_SHARP_MIP_CENTRAL_STYLE_DEFAULT=y')
  await panel.getByLabel('Cycle Left screens by key').check()
  const left = panel.locator('#shelf-left')
  const group = left.getByRole('group', { name: 'Keebart Mod group' })
  const cat = group.getByRole('button', { name: 'Bongo Cat', exact: true })
  await left.getByRole('button', { name: 'Compact', exact: true }).click()
  await group.getByLabel('Include Keebart Mod group in Left key cycle').uncheck()
  await expect(cat).toBeDisabled()

  const matched = panel.getByRole('button', { name: 'Famyliar', exact: true })
  await matched.click()
  await expect(matched).toHaveAttribute('aria-pressed', 'true')
  await expect(cat).toBeEnabled()
  await cat.click()

  await expect(matched).toHaveAttribute('aria-pressed', 'false')
  await expect(cat).toHaveAttribute('aria-pressed', 'true')
  await expect(cat.locator('.start-badge')).toHaveText('1st · Start')
  const order = left.getByRole('group', { name: 'Left screen press order' })
  await expect(order.getByRole('listitem').first()).toContainText('1. Bongo Cat')
  const diff = panel.locator('.display-diff-pre')
  await expect(diff).toContainText('+ CONFIG_SHARP_MIP_CENTRAL_BONGO_CAT=y')
  await expect(diff).not.toContainText('CONFIG_SHARP_MIP_CENTRAL_RUNTIME_INCLUDE_DEFAULT=n')
})
