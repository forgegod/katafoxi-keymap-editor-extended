import { expect, test, type Locator } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { parseKeyBinding } from '../packages/keymap-core/dist/index.js'
import { fsLog, installFilesystemDoubles } from './filesystem-doubles'
import { clickAndDownload, openSource, skipCoachAndOpenEditor } from './helpers'
import { installGithubMocks, REPO_FULL_NAME } from './github-mock'

async function checkDialog(dialog: Locator) {
  const result = await dialog.evaluate(async root => {
    await document.fonts.ready
    function luminance(rgb: string) {
      const [r, g, b] = rgb.match(/[\d.]+/g)!.map(Number).map(byte => {
        const c = byte / 255
        return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4
      })
      return .2126 * r + .7152 * g + .0722 * b
    }
    function contrast(color: string, element: Element, background?: string) {
      let bg = background ?? getComputedStyle(element).backgroundColor
      while (bg === 'rgba(0, 0, 0, 0)') {
        element = element.parentElement!
        bg = getComputedStyle(element).backgroundColor
      }
      const a = luminance(color), b = luminance(bg)
      return (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
    }
    const ink: number[] = [], edges: number[] = [], sizes: number[] = []
    for (const el of root.querySelectorAll('button, input, select, summary, label, small, h2, h3, p, pre, span, legend')) {
      const rect = el.getBoundingClientRect()
      if (!rect.width || !rect.height || el.matches(':disabled')) continue
      const style = getComputedStyle(el)
      ink.push(contrast(style.color, el))
      if (el.matches('button, input, select, summary')) {
        sizes.push(rect.height, rect.width)
        if (!el.matches('summary')) edges.push(contrast(style.borderTopColor, el.parentElement!))
      }
    }
    const clipped: string[] = []
    const svgSizes: number[] = []
    const svg = root.querySelector('svg[role="img"]')
    if (svg) {
      const page = svg.getBoundingClientRect()
      for (const text of svg.querySelectorAll('text')) {
        if (!text.textContent) continue
        const rect = text.parentElement!.querySelector('rect')
        const style = getComputedStyle(text)
        ink.push(contrast(style.fill, svg, rect ? getComputedStyle(rect).fill : undefined))
        const bounds = text.getBoundingClientRect()
        const local = text.getBBox()
        const matrix = text.getScreenCTM()!
        svgSizes.push(parseFloat(style.fontSize) * Math.hypot(matrix.a, matrix.b))
        if (!bounds.width || !bounds.height || bounds.left < page.left - 1 || bounds.right > page.right + 1 ||
            bounds.top < page.top - 1 || bounds.bottom > page.bottom + 1 ||
            (rect && (local.x < -1 || local.y < -1 || local.x + local.width > rect.width.baseVal.value + 1 ||
              local.y + local.height > rect.height.baseVal.value + 1))) {
          clipped.push(text.textContent)
        }
      }
    }
    const active = document.activeElement!
    const style = getComputedStyle(active)
    const scroller = root.querySelector('.board-scroll')!
    return { clipped, svgMin: svg ? (svgSizes.length ? Math.min(...svgSizes) : 0) : null,
      zoom: svg?.parentElement?.classList.contains('zoom'),
      ink: Math.min(...ink), edges: Math.min(...edges), size: Math.min(...sizes),
      focus: style.outlineStyle === 'none' ? 0 : contrast(style.outlineColor, active.parentElement!),
      overflow: Math.max(root.scrollWidth - root.clientWidth, scroller.scrollWidth - scroller.clientWidth,
        root.getBoundingClientRect().right - innerWidth, root.getBoundingClientRect().bottom - innerHeight) }
  })
  expect(result.clipped).toEqual([])
  if (result.svgMin != null) expect(result.svgMin).toBeGreaterThan(result.zoom ? 12 : 0)
  expect(result.overflow).toBeLessThanOrEqual(1)
  expect(result.size).toBeGreaterThanOrEqual(24)
  expect(result.ink).toBeGreaterThanOrEqual(4.5)
  expect(result.edges).toBeGreaterThanOrEqual(3)
  expect(result.focus).toBeGreaterThanOrEqual(3)
  return result
}

for (const theme of ['light', 'dark']) {
  for (const viewport of [{ width: 360, height: 640 }, { width: 412, height: 915 }, { width: 1280, height: 720 }]) {
    test.describe(theme + ' ' + viewport.width, () => {
      test.use({ viewport, hasTouch: true })
      test('checks Board settings and PDF controls, contrast and keyboard focus', async ({ page }, info) => {
        const errors: string[] = []
        page.on('pageerror', error => errors.push(error.message))
        await skipCoachAndOpenEditor(page)
        if (theme === 'light') await page.getByRole('button', { name: 'Color theme: Dark' }).click()
        await expect(page.locator('html')).toHaveAttribute('data-color-scheme', theme)
        const settings = page.getByRole('button', { name: 'Board settings' })
        await settings.press('Enter')
        const dialog = page.getByRole('dialog', { name: 'Board settings' })
        await expect(dialog).toBeVisible()
        await page.keyboard.press('Tab')
        const board = await checkDialog(dialog)
        await dialog.getByRole('checkbox', { name: /^Deep sleep/ }).check()
        await dialog.getByLabel('Sleep timeout').fill('100')
        await expect(dialog.getByRole('status')).toContainText('at least')
        await dialog.getByLabel('Sleep timeout').fill('60000')
        await dialog.getByRole('button', { name: /Keyboard, Macros/ }).tap()
        await expect(dialog.getByText('Optional Tier B modules')).toBeVisible()
        await page.keyboard.press('Tab')
        const modules = await checkDialog(dialog)
        await dialog.getByLabel('BLE keyboard name').fill('Клавиатура Софле')
        await expect(dialog.getByRole('status')).toContainText('16 UTF-8 bytes')
        await dialog.getByLabel('BLE keyboard name').fill('Board')
        await dialog.getByLabel('Macro wait').fill('')
        await expect(dialog.getByRole('status')).not.toContainText('whole number')
        await expect(dialog.locator('pre')).not.toContainText('MACRO_DEFAULT_WAIT')
        await dialog.getByLabel('Macro wait').fill('67')
        await expect(dialog.locator('pre')).toContainText('CONFIG_ZMK_MACRO_DEFAULT_WAIT_MS=67')
        await page.keyboard.press('Escape')
        await expect(settings).toBeFocused()

        const pdfButton = page.getByRole('button', { name: 'Export PDF' })
        const requests: string[] = []
        page.on('request', request => {
          if (request.method() !== 'GET' || request.resourceType() === 'font') requests.push(request.url())
        })
        await pdfButton.press('Enter')
        const pdf = page.getByRole('dialog', { name: 'Export keymap PDF' })
        await expect(pdf).toBeVisible()
        await page.keyboard.press('Tab')
        const print = await checkDialog(pdf)
        await expect(pdf.getByText(/Dense print advisory/)).toHaveCount(0)
        await pdf.screenshot({ path: info.outputPath('preview.png') })
        await pdf.getByText('Other system layouts').tap()
        for (const code of ['EN', 'DE', 'RU']) {
          const option = pdf.getByRole('checkbox', { name: new RegExp('^' + code + ' ·') })
          if (!await option.isChecked()) await option.check()
        }
        await expect(pdf.getByText(/Dense print advisory/)).toContainText('printing. Try A3')
        await pdf.getByText('Read page as text').tap()
        await expect(pdf.getByText(/^Key #0 · FW/)).toBeVisible()
        const zoom = pdf.getByRole('button', { name: 'Zoom preview' })
        await zoom.press('Enter')
        await expect(zoom).toHaveAttribute('aria-pressed', 'true')
        const dense = await checkDialog(pdf)
        expect(dense.zoom).toBe(true)
        await page.keyboard.press('Tab')
        const paper = pdf.getByRole('region', { name: 'Scrollable print preview' })
        await expect(paper).toBeFocused()
        await page.keyboard.press('ArrowRight')
        await expect.poll(() => paper.evaluate(el => el.scrollLeft)).toBeGreaterThan(0)
        await zoom.press('Enter')
        await pdf.getByText('Other system layouts').tap()
        await pdf.getByLabel('Paper size').selectOption('a3')
        await pdf.getByRole('checkbox', { name: 'Reference Appendix' }).check()
        await expect(pdf.getByLabel('Macro bodies')).not.toBeChecked()
        for (const tag of ['FW', 'EN', 'DE', 'RU']) await expect(pdf.locator('svg').getByText(tag, { exact: true }).first()).toBeAttached()
        const download = await clickAndDownload(page, pdf.getByRole('button', { name: 'Download .pdf' }))
        expect(download.suggestedFilename()).toMatch(/\.pdf$/)
        const bytes = await readFile(await download.path())
        expect(bytes.toString('ascii', 0, 8)).toBe('%PDF-1.7')
        expect(bytes.includes('/ToUnicode')).toBe(true)
        expect(bytes.includes('/MediaBox [0 0 1190.55 841.89]')).toBe(true)
        await download.saveAs(info.outputPath('print.pdf'))
        await pdf.getByRole('button', { name: /P\d+ · Reference Appendix/ }).first().press('Enter')
        await expect(pdf.getByRole('img')).toHaveAccessibleName(/Reference Appendix/)
        await zoom.press('Enter')
        const appendix = await checkDialog(pdf)
        expect(appendix.zoom).toBe(true)
        const checks = { board, modules, print, dense, appendix }
        await info.attach('contrast', { body: JSON.stringify(checks), contentType: 'application/json' })
        if (viewport.width === 1280) console.log(theme, 'minimum contrast and target size', checks)
        await page.keyboard.press('Escape')
        await expect(pdfButton).toBeFocused()
        expect(errors).toEqual([])
        expect(requests).toEqual([])
      })
    })
  }
}

test('shows complete chords and relevant density advice on large paper', async ({ page }) => {
  const layout = Array.from({ length: 32 }, (_, x) => ({ x, y: 0, row: 0, col: x }))
  await installGithubMocks(page, {
    keyboard: {
      info: { id: 'wide', layouts: { default_layout: { layout } } },
      keymap: { keyboard: 'wide', layers: [layout.map(() => parseKeyBinding('&kp LG(LS(Z))'))] }
    },
    paths: ['config/wide.keymap']
  })
  await skipCoachAndOpenEditor(page)
  await openSource(page, 'GitHub')
  await page.getByLabel('Keymap file', { exact: true }).selectOption('config/wide.keymap')
  await expect(page.getByTestId('source-menu-trigger')).toHaveAccessibleName(REPO_FULL_NAME + ' · main')
  await page.getByRole('button', { name: 'Export PDF' }).click()
  const pdf = page.getByRole('dialog', { name: 'Export keymap PDF' })
  await pdf.getByLabel('Paper size').selectOption('a3')
  const notice = pdf.getByText(/Dense print advisory/)
  await expect(notice).toContainText('Some firmware labels remain compact')
  await pdf.getByText('Read page as text').click()
  await expect(pdf.getByText(/^Key #0 · FW/)).toContainText('EN ⌘⇧Z')
  await pdf.getByText('Other system layouts').click()
  await pdf.getByRole('checkbox', { name: /^DE ·/ }).check()
  await expect(pdf.getByText(/^Key #0 · FW/)).toContainText('EN ⌘⇧Z · DE ⌘⇧Y')
  await expect(notice).toContainText('Select fewer host languages')
  await pdf.getByLabel('Paper size').selectOption('tabloid')
  await pdf.getByRole('checkbox', { name: /^DE ·/ }).uncheck()
  await pdf.getByRole('checkbox', { name: /^EN ·/ }).uncheck()
  await expect(notice).toContainText('Some firmware labels remain compact')
})

test('stages and commits a non-display GitHub companion only on explicit commit', async ({ page }) => {
  const mock = await installGithubMocks(page, {
    keyboard: {
      info: { id: 'plain', layouts: { default_layout: { layout: [{ x: 0, y: 0, row: 0, col: 0 }] } } },
      keymap: { keyboard: 'plain', layers: ['&trans', '&trans', '&none'].map(value => [{ value, params: [] }]) }
    },
    paths: ['config/plain.keymap'],
    displayConfig: { supported: false, confPath: 'config/plain.conf', board: {
      lines: ['CONFIG_ZMK_RGB_UNDERGLOW=y', 'CONFIG_ZMK_RGB_UNDERGLOW_BRT_STEP=7'], defaults: []
    } }
  })
  await skipCoachAndOpenEditor(page)
  await openSource(page, 'GitHub')
  await page.getByLabel('Keymap file', { exact: true }).selectOption('config/plain.keymap')
  await expect(page.getByTestId('source-menu-trigger')).toHaveAccessibleName(REPO_FULL_NAME + ' · main')
  await page.getByRole('button', { name: 'Export PDF' }).click()
  const pdf = page.getByRole('dialog', { name: 'Export keymap PDF' })
  await expect(pdf.getByRole('checkbox', { name: /^L1 / })).toBeDisabled()
  await expect(pdf.getByRole('checkbox', { name: /^L2 / })).toBeChecked()
  await pdf.getByRole('checkbox', { name: /^L2 / }).uncheck()
  await pdf.getByLabel('Paper size').selectOption('letter')
  const download = await clickAndDownload(page, pdf.getByRole('button', { name: 'Download .pdf' }))
  const bytes = await readFile(await download.path())
  expect(bytes.includes('/MediaBox [0 0 792 612]')).toBe(true)
  expect(bytes.includes('/Count 1 ')).toBe(true)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Board settings' }).click()
  const dialog = page.getByRole('dialog', { name: 'Board settings' })
  const step = dialog.getByLabel(/Brightness step.*RGB_UNDERGLOW/)
  await expect(step).toHaveValue('7')
  await step.fill('0')
  await dialog.getByRole('button', { name: 'Stage .conf changes' }).click()
  expect(mock.commits).toHaveLength(0)
  await page.getByRole('button', { name: 'Commit', exact: true }).click()
  await expect.poll(() => mock.commits.length).toBe(1)
  expect(mock.commits[0]).toMatchObject({
    displayConfig: { confPath: 'config/plain.conf', board: { CONFIG_ZMK_RGB_UNDERGLOW_BRT_STEP: 0 } }
  })
})

test('restoring SSD1306 display blanking removes the implicit override', async ({ page }) => {
  await skipCoachAndOpenEditor(page)
  await page.getByRole('button', { name: 'Board settings' }).click()
  const dialog = page.getByRole('dialog', { name: 'Board settings' })
  await dialog.getByLabel('Load .conf').setInputFiles({
    name: 'settings.conf', mimeType: 'text/plain', buffer: Buffer.from('CONFIG_ZMK_DISPLAY=y\nCONFIG_SSD1306=y')
  })
  const blank = dialog.getByLabel('Blank display when idle')
  await expect(dialog.getByText(/default on SSD1306 OLEDs/)).toBeVisible()
  await expect(blank).toBeChecked()
  await blank.uncheck()
  await expect(dialog.locator('pre')).toContainText('CONFIG_ZMK_DISPLAY_BLANK_ON_IDLE=n')
  await blank.check()
  await expect(dialog.locator('pre')).toHaveText('No changes')
  await expect(dialog.getByRole('button', { name: 'Download .conf' })).toBeDisabled()
})

test('exports a loaded local companion without changing Studio, comments or CRLF', async ({ page }) => {
  await skipCoachAndOpenEditor(page)
  await page.getByRole('button', { name: 'Board settings' }).click()
  const original = 'CONFIG_ZMK_DISPLAY=y\r\nCONFIG_ZMK_STUDIO=y\r\nCONFIG_ZMK_BACKLIGHT=y\r\nCONFIG_ZMK_BACKLIGHT_BRT_STEP=10 # step'
  const dialog = page.getByRole('dialog', { name: 'Board settings' })
  await dialog.getByLabel('Load .conf').setInputFiles({
    name: 'settings.conf', mimeType: 'text/plain', buffer: Buffer.from(original)
  })
  const blank = dialog.getByLabel('Blank display when idle')
  await blank.check()
  await blank.uncheck()
  await dialog.getByLabel(/Brightness step.*BACKLIGHT/).fill('16')
  const download = await clickAndDownload(page, dialog.getByRole('button', { name: 'Download .conf' }))
  expect(download.suggestedFilename()).toBe('settings.conf')
  expect(await readFile(await download.path(), 'utf8')).toBe(original.replace('=10', '=16') + '\r\nCONFIG_ZMK_DISPLAY_BLANK_ON_IDLE=n')
})

for (const source of ['Filesystem', 'Clipboard', 'Local']) {
  test('exports the ' + source + ' keymap without writes', async ({ page }) => {
    const text = '/ { keymap { compatible = "zmk,keymap"; base { bindings = < &kp Q &kp J >; }; }; };'
    if (source === 'Filesystem') {
      await installFilesystemDoubles(page, { entries: { 'plain.keymap': { text } }, fileQueue: [{ name: 'plain.keymap' }] })
    }
    await skipCoachAndOpenEditor(page)
    await openSource(page, source)
    const trigger = page.getByTestId('source-menu-trigger')
    if (source === 'Filesystem') {
      await page.getByRole('button', { name: 'Open file', exact: true }).click()
      await page.getByRole('button', { name: 'Open without layout' }).click()
      await expect(trigger).toHaveAccessibleName(/Filesystem file:/)
    } else if (source === 'Clipboard') {
      const picker = page.getByRole('dialog', { name: /Paste a .keymap/ })
      await picker.getByRole('textbox', { name: /Paste your board/ }).fill(text)
      await picker.getByRole('button', { name: 'Load' }).click()
      await expect(trigger).toHaveAccessibleName(/Clipboard keyboard/)
    } else {
      await expect(trigger).toHaveAccessibleName('Local files')
      if (await page.getByRole('dialog', { name: 'Local files' }).isVisible()) await trigger.click()
    }
    const before = source === 'Filesystem' ? await fsLog(page) : []
    const requests: string[] = []
    page.on('request', request => { if (request.method() !== 'GET') requests.push(request.url()) })
    await page.getByRole('button', { name: 'Export PDF' }).press('Enter')
    const dialog = page.getByRole('dialog', { name: 'Export keymap PDF' })
    const download = await clickAndDownload(page, dialog.getByRole('button', { name: 'Download .pdf' }))
    expect(download.suggestedFilename()).toMatch(/\.pdf$/)
    expect(requests).toEqual([])
    if (source === 'Filesystem') expect(await fsLog(page)).toEqual(before)
  })
}
