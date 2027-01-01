import { expect, test, type Locator, type Page } from '@playwright/test'
import { openSource } from './helpers'

test.use({ actionTimeout: 5000 })

test.beforeEach(async ({ context, baseURL }) => {
  const origin = new URL(baseURL!).origin
  await context.route(url => url.origin !== origin, route => route.abort('blockedbyclient'))
})

const combos = [
  [0, 1], [0, 2], [0, 3], [0, 4], [1, 2], [1, 3], [1, 4], [2, 3], [2, 4], [3, 4],
  [0, 1, 2], [0, 1, 3]
].map((positions, index) => `chord_${index} {
  key-positions = <${positions.join(' ')}>;
  bindings = <&kp C>;
};`).join('\n')

const SOURCE = `#include <behaviors.dtsi>
#include <dt-bindings/zmk/keys.h>
/ {
  behaviors {
    volume: volume {
      compatible = "zmk,behavior-sensor-rotate";
      #binding-cells = <0>;
      bindings = <&kp C_VOL_UP>, <&kp C_VOL_DN>;
      tap-ms = <5>;
    };
  };
  combos {
    compatible = "zmk,combos";
    ${combos}
  };
  keymap {
    compatible = "zmk,keymap";
    base {
      bindings = <&kp A &mo 1 &kp B &kp C &kp D>;
      sensor-bindings = <&inc_dec_kp PG_UP PG_DN &inc_dec_kp C_VOL_UP C_VOL_DN>;
    };
    raise {
      bindings = <&kp F1 &trans &trans &trans &trans>;
      sensor-bindings = <&volume &inc_dec_kp C_MUTE C_VOL_DN>;
    };
    extra {
      bindings = <&kp G &trans &trans &trans &trans>;
      sensor-bindings = <&inc_dec_kp UP DOWN &inc_dec_kp LEFT RIGHT>;
    };
    adjust_layer {
      bindings = <&kp H &trans &trans &trans &trans>;
    };
  };
};`

const geometry = {
  layouts: {
    default: { layout: Array.from({ length: 5 }, (_, x) => ({ x, y: 0 })) }
  },
  sensors: [
    { label: 'Right encoder', compatible: 'vendor,other' },
    { label: 'Left encoder', compatible: 'alps,ec11' }
  ]
}

async function loadClipboard(page: Page, info: unknown, keymap = SOURCE) {
  await openSource(page, 'Clipboard')
  const source = page.getByRole('textbox', { name: /Paste your board \.keymap/ })
  const picker = page.getByRole('dialog').filter({ has: source })
  await source.fill(keymap)
  await picker.getByRole('textbox', { name: /rectangular board from binding count/ }).fill(JSON.stringify(info))
  await picker.getByRole('button', { name: 'Load', exact: true }).click()
  await expect(picker).toBeHidden()
}

function contrast(label: Locator, background: string, property: 'color' | 'outlineColor' | 'borderTopColor' = 'color') {
  return label.evaluate((element, { background, property }) => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    const luminance = (color: string) => {
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 1, 1)
      const pixels = Array.from(ctx.getImageData(0, 0, 1, 1).data)
      if (pixels[3] !== 255) throw new Error(`Expected an opaque color, got ${color}`)
      const [r, g, b] = pixels.slice(0, 3).map(byte => {
        const channel = byte / 255
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const ink = luminance(getComputedStyle(element)[property])
    const fill = luminance(getComputedStyle(element.closest(background)!).backgroundColor)
    return (Math.max(ink, fill) + 0.05) / (Math.min(ink, fill) + 0.05)
  }, { background, property })
}

async function turnSize(turn: Locator) {
  return turn.evaluate(el => ({
    height: el.getBoundingClientRect().height,
    minHeight: parseFloat(getComputedStyle(el).minHeight)
  }))
}

async function checkEncoderEditor(editor: Locator) {
  const issues = await editor.evaluate(dialog => {
    const issues: string[] = []
    const selected = dialog.querySelector('.key-editor-tabs [aria-selected=true]')!
    const panel = document.getElementById(selected.getAttribute('aria-controls')!)!
    if (panel.getAttribute('role') !== 'tabpanel' || panel.getAttribute('aria-labelledby') !== selected.id) {
      issues.push('Layer tab does not label the active panel')
    }
    for (const el of dialog.querySelectorAll('button, input, [role=tab]')) {
      const { width, height } = el.getBoundingClientRect()
      if (!width || !height) continue
      if (width < 24 || height < 24) issues.push(`Small target: ${el.outerHTML.slice(0, 100)}`)
      if (parseFloat(getComputedStyle(el).fontSize) < 11) issues.push(`Small text: ${el.textContent}`)
    }
    for (const el of dialog.querySelectorAll('.key-editor, .key-editor-body, .key-editor-tabs, .key-editor-footer')) {
      if (el.scrollWidth > el.clientWidth) issues.push(`Overflow: ${el.className}`)
    }
    if (document.documentElement.scrollWidth > innerWidth) issues.push('Page overflow')
    return issues
  })
  expect(issues).toEqual([])
  const selected = editor.locator('.key-editor-tabs [aria-selected=true]')
  expect(await contrast(selected, 'button')).toBeGreaterThanOrEqual(4.5)
  expect(await contrast(selected, 'button', 'borderTopColor')).toBeGreaterThanOrEqual(3)
}

for (const theme of ['light', 'dark']) {
  for (const viewport of [{ width: 1280, height: 720 }, { width: 360, height: 640 }]) {
    test(`sensor cards in ${theme} at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize(viewport)
      await page.addInitScript(() => localStorage.setItem('coachTourDone', '1'))
      await page.goto('/')
      if (theme === 'light') await page.getByRole('button', { name: 'Color theme: Dark' }).click()
      await expect(page.locator('html')).toHaveAttribute('data-color-scheme', theme)
      await loadClipboard(page, geometry)
      await page.evaluate(() => document.fonts.ready)

      const dock = page.getByRole('region', { name: 'Sensor bindings' })
      const cards = dock.locator('.sensor-card')
      const left = cards.nth(0)
      const right = cards.nth(1)
      const row = (card: Locator, layer: number) => card.locator(`.sensor-row[data-layer="${layer}"]`)
      await expect(left).toHaveAttribute('data-encoder', '1')
      await expect(right).toHaveAttribute('data-encoder', '0')
      await expect(left.getByRole('heading')).toHaveText('Left encoder')
      await expect(right.getByRole('heading')).toHaveText('Right encoder')
      await expect(left.locator('svg[aria-hidden="true"]')).toHaveAttribute('width', '13')
      await expect(right.locator('svg')).toHaveCount(0)
      await expect(left.locator('.layer-tag')).toHaveText(['L0', 'L1', 'L2', 'L3'])
      await expect(right.locator('.layer-tag')).toHaveText(['L0', 'L1', 'L2', 'L3'])
      await expect(row(right, 1)).toContainText('&volume')
      await expect(row(right, 1)).toContainText('0 args · Behaviors')
      await expect(row(right, 1).getByRole('button')).toHaveAccessibleName(/&volume/)
      const emptyTurn = row(left, 3).getByRole('button', { name: /no binding on adjust_layer/ })
      await expect(emptyTurn).toBeVisible()
      expect((await turnSize(emptyTurn)).height).toBeGreaterThanOrEqual(24)

      await dock.scrollIntoViewIfNeeded()
      const layout = await dock.evaluate(el => {
        const stage = el.previousElementSibling!
        const dictionary = el.nextElementSibling!
        const stageBox = stage.getBoundingClientRect()
        const dockBox = el.getBoundingClientRect()
        const scrollBox = el.parentElement!.getBoundingClientRect()
        // The narrow keyboard stage can be wider than its visible scrollport.
        const visibleStageLeft = Math.max(stageBox.left, scrollBox.left)
        const visibleStageRight = Math.min(stageBox.right, scrollBox.right)
        const cardsBox = el.querySelector('.sensor-cards')!.getBoundingClientRect()
        const [left, right] = Array.from(el.querySelectorAll('.sensor-card'), card => card.getBoundingClientRect())
        const elements = Array.from(el.querySelectorAll<HTMLElement>('.sensor-card, .sensor-row, .turn-btn, code, .sensor-empty'))
        return {
          ordered: stage.matches('.keyboard-stage') && dictionary.matches('.dictionary-slot') &&
            stageBox.bottom === dockBox.top && dockBox.bottom === dictionary.getBoundingClientRect().top,
          centered: Math.abs((cardsBox.left + cardsBox.right - visibleStageLeft - visibleStageRight) / 2),
          sideBySide: left.right < right.left && left.top === right.top && left.height === right.height,
          dockEdges: [dockBox.top, dockBox.bottom],
          scrollEdges: [scrollBox.top, scrollBox.bottom],
          inViewport: cardsBox.left >= 0 && cardsBox.right <= innerWidth &&
            dockBox.top >= scrollBox.top - 1 && dockBox.bottom <= scrollBox.bottom + 1,
          clipped: elements.filter(node => node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1)
            .map(node => node.textContent),
          radius: getComputedStyle(el.querySelector('.sensor-card')!).borderRadius,
          minFont: Math.min(...Array.from(el.querySelectorAll('.layer-tag, .turn-btn, .sensor-hint, .sensor-empty'),
            node => parseFloat(getComputedStyle(node).fontSize)))
        }
      })
      expect(layout).toMatchObject({ ordered: true, sideBySide: true, clipped: [], radius: '8px' })
      expect(layout.inViewport, `Dock ${layout.dockEdges} in scroll area ${layout.scrollEdges}`).toBe(true)
      expect(layout.centered).toBeLessThan(1)
      expect(layout.minFont).toBeGreaterThanOrEqual(11)

      const sizes = () => dock.evaluate(el => [
        el.previousElementSibling!, el, ...el.querySelectorAll('.sensor-row'), el.nextElementSibling!
      ].map(node => node.getBoundingClientRect().height))
      const initial = await sizes()
      const baseSlot = page.getByRole('button', { name: '&kp A, layer 0', exact: true })
      const raiseSlot = page.getByRole('button', { name: '&kp F1, layer 1', exact: true })
      const highlightedRows = dock.locator('.sensor-row.highlighted')
      const boardLink = page.getByRole('button', { name: '&mo 1, layer 0', exact: true })
      const keyHighlight = boardLink.locator('.legend-hit')
      const cw = row(left, 1).getByRole('button', { name: /^CW C_MUTE/ })
      const ccw = row(left, 1).getByRole('button', { name: /^CCW C_VOL_DN/ })
      const base = row(left, 0).getByRole('button', { name: /^CW C_VOL_UP/ })
      const target = await turnSize(cw)
      expect(target.minHeight).toBeGreaterThanOrEqual(24)
      expect(target.height).toBeGreaterThanOrEqual(24)
      expect(await sizes()).toEqual(initial)
      expect(new Set(initial.slice(2, -1)).size).toBe(1)

      await baseSlot.hover()
      await expect(highlightedRows).toHaveCount(0)
      await expect(keyHighlight).toHaveCount(0)
      await raiseSlot.hover()
      await expect(keyHighlight).toHaveCount(1)
      await expect(highlightedRows).toHaveCount(0)
      expect(await sizes()).toEqual(initial)

      await page.mouse.move(0, 0)
      await expect(keyHighlight).toHaveCount(0)
      await baseSlot.press('Tab')
      await expect(raiseSlot).toBeFocused()
      await expect(keyHighlight).toHaveCount(1)
      await expect(highlightedRows).toHaveCount(0)
      await raiseSlot.blur()

      await page.getByRole('button', { name: 'Show L1 raise', exact: true }).hover()
      await expect(row(left, 1)).toHaveClass(/highlighted/)
      await expect(row(right, 1)).toHaveClass(/highlighted/)
      await expect(keyHighlight).toHaveCount(1)
      expect(await sizes()).toEqual(initial)

      await raiseSlot.hover()
      await expect(highlightedRows).toHaveCount(0)
      await expect(keyHighlight).toHaveCount(1)
      for (const turn of [ccw, cw]) {
        await turn.hover()
        await expect(keyHighlight).toHaveCount(1)
        await expect(row(left, 1)).toHaveClass(/highlighted/)
        await expect(row(right, 1)).toHaveClass(/highlighted/)
        expect(await sizes()).toEqual(initial)
      }
      const hover = await contrast(cw, '.turn-btn')
      await page.mouse.move(0, 0)
      await expect(row(left, 1)).not.toHaveClass(/highlighted/)
      await expect(keyHighlight).toHaveCount(0)

      await cw.focus()
      await page.keyboard.press('Tab')
      await expect(ccw).toBeFocused()
      await expect(keyHighlight).toHaveCount(1)
      await expect(row(right, 1)).toHaveClass(/highlighted/)
      expect(await sizes()).toEqual(initial)
      const focused = await contrast(ccw, '.turn-btn')
      const tags = await Promise.all([0, 1, 2, 3].map(layer => contrast(row(left, layer).locator('.layer-tag'), '.sensor-row')))
      const adapter = await contrast(row(right, 1).locator('.sensor-hint'), '.sensor-row')
      await ccw.evaluate(el => (el as HTMLElement).blur())
      await expect(keyHighlight).toHaveCount(0)
      await emptyTurn.hover()
      const empty = await contrast(emptyTurn, '.turn-btn')
      expect(await contrast(emptyTurn, '.sensor-row', 'borderTopColor')).toBeGreaterThanOrEqual(3)
      expect(Math.min(...tags), 'Layer tag contrast').toBeGreaterThanOrEqual(4.5)
      expect(adapter, 'Zero-argument hint contrast').toBeGreaterThanOrEqual(4.5)
      expect(hover, 'Hovered turn button contrast').toBeGreaterThanOrEqual(4.5)
      expect(focused, 'Focused turn button contrast').toBeGreaterThanOrEqual(4.5)
      expect(empty, 'Empty binding contrast').toBeGreaterThanOrEqual(4.76)

      await cw.press('Enter')
      const editor = page.getByRole('dialog', { name: 'Edit encoder', exact: true })
      await expect(editor).toBeVisible()
      const layers = editor.getByRole('tablist', { name: 'Encoder layers' })
      const tabs = layers.getByRole('tab')
      const choose = async (code: string) => {
        await editor.getByPlaceholder('Filter values…').fill(code)
        await editor.locator(`button[title^="${code} —"]`).click()
      }
      const behavior = (name: string) => editor.getByRole('button', { name, exact: true })
      await expect(tabs).toHaveCount(4)
      await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true')
      await choose('C_VOL_UP')
      await tabs.nth(2).click()
      await behavior('&trans').click()
      await expect(tabs.nth(2)).toContainText('● Edited')
      await behavior('Revert L2 extra').click()
      await expect(tabs.nth(2)).toContainText('&inc_dec_kp LEFT RIGHT')
      await expect(tabs.nth(2)).not.toContainText('Edited')
      await tabs.nth(2).press('End')
      await expect(tabs.nth(3)).toBeFocused()
      await expect(tabs.nth(3)).toContainText('&trans (passes L0)')
      await expect(editor.locator('.key-editor-identity')).toContainText('Left encoder · L3 adjust_layer')
      await expect(editor.getByRole('tab', { name: /^OS Characters/ })).toHaveCount(0)
      await expect(tabs.nth(3)).toHaveCSS('outline-style', 'solid')
      expect(await contrast(tabs.nth(3), '.key-editor', 'outlineColor')).toBeGreaterThanOrEqual(3)
      expect(await contrast(tabs.nth(3).locator('i'), 'button')).toBeGreaterThanOrEqual(4.5)
      await checkEncoderEditor(editor)
      await behavior('&inc_dec_kp').click()
      await expect(editor.getByRole('tab', { name: /^OS Characters/ })).toBeVisible()
      await choose('PG_UP')
      await expect(behavior('Apply all')).toHaveAccessibleDescription(/CW and CCW.*L3 adjust_layer/)
      const reason = editor.locator('.encoder-reason')
      await expect(reason).toBeInViewport()
      expect(await contrast(reason, '.key-editor')).toBeGreaterThanOrEqual(4.5)
      await checkEncoderEditor(editor)
      await behavior('Counter-clockwise').click()
      await choose('PG_DN')
      await expect(editor.locator('.key-editor-count')).toContainText('2 layers · 0 OS characters staged')
      await expect(tabs.nth(3)).toContainText('&inc_dec_kp PG_UP PG_DN')
      await checkEncoderEditor(editor)
      await tabs.nth(3).press('Home')
      await expect(editor.locator('.key-editor-identity')).toContainText('L0 base · CCW')
      await behavior('Apply all').click()
      await expect(editor).toBeHidden()
      await expect(row(left, 1).getByRole('button', { name: /^CW C_VOL_UP/ })).toBeVisible()
      await expect(ccw).toHaveText(/C_VOL_DN/)
      await expect(base).toHaveText(/C_VOL_UP/)
      await expect(row(right, 1)).toContainText('&volume')
      await expect(row(left, 3).getByRole('button', { name: /^CW PG_UP/ })).toBeVisible()
      await expect(row(left, 3).getByRole('button', { name: /^CCW PG_DN/ })).toBeVisible()
      await row(right, 3).getByRole('button', { name: /&trans/ }).click()
      await expect(tabs.nth(3)).toHaveAttribute('aria-selected', 'true')
      await page.keyboard.press('Escape')
      await page.mouse.move(0, 0)
      await page.getByRole('button', { name: 'Undo', exact: true }).click()
      await expect(cw).toBeVisible()
      await emptyTurn.click()
      await expect(tabs.nth(3)).toHaveAttribute('aria-selected', 'true')
      await page.keyboard.press('Escape')
      await expect(emptyTurn).toBeFocused()

      // Applying a change of arity replaces the control that opened the dialog.
      await emptyTurn.press('Enter')
      await behavior('&inc_dec_kp').click()
      await choose('PG_UP')
      await behavior('Counter-clockwise').click()
      await choose('PG_DN')
      await behavior('Apply all').press('Enter')
      const newTurn = row(left, 3).getByRole('button', { name: /^CW PG_UP/ })
      await expect(newTurn).toBeFocused()
      await newTurn.press('Enter')
      await behavior('&trans').click()
      await behavior('Apply all').press('Enter')
      await expect(emptyTurn).toBeFocused()
    })
  }
}

test('cleared encoder cards survive copy and reopen, then splice back into the correct slot', async ({ context, page }) => {
  await page.addInitScript(() => localStorage.setItem('coachTourDone', '1'))
  await page.goto('/')
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin })
  await loadClipboard(page, geometry, `#include <behaviors.dtsi>
#include <dt-bindings/zmk/keys.h>
/ {
  keymap {
    compatible = "zmk,keymap";
    base {
      bindings = <&kp A &mo 1 &kp B &kp C &kp D>;
      sensor-bindings = <&trans &inc_dec_kp C_VOL_UP C_VOL_DN>;
    };
    raise {
      bindings = <&kp F1 &trans &trans &trans &trans>;
    };
  };
};`)
  const dock = page.getByRole('region', { name: 'Sensor bindings' })
  const editor = page.getByRole('dialog', { name: 'Edit encoder', exact: true })
  const button = (name: string) => editor.getByRole('button', { name, exact: true })
  const copy = async () => {
    await page.getByRole('button', { name: 'Copy .keymap', exact: true }).click()
    const sheet = page.getByRole('dialog', { name: 'Exported keymap' })
    await expect(sheet.getByRole('status')).toContainText('Copied to the system clipboard')
    const text = await page.evaluate(() => navigator.clipboard.readText())
    await sheet.getByRole('button', { name: 'Close', exact: true }).click()
    return text
  }
  const expectEmptyCards = async () => {
    await expect(dock.getByRole('heading', { level: 3 })).toHaveText(['Left encoder', 'Right encoder'])
    await expect(dock.getByRole('button', { name: /no binding on/ })).toHaveCount(4)
  }
  await dock.getByRole('button', { name: /^CW C_VOL_UP/ }).click()
  await button('&trans').click()
  await button('Apply all').click()
  const cleared = await copy()
  expect(cleared).not.toContain('sensor-bindings')
  await expectEmptyCards()

  await loadClipboard(page, { layouts: geometry.layouts }, cleared)
  await expect(dock).toHaveCount(0)
  await loadClipboard(page, geometry, cleared)
  await expectEmptyCards()
  await dock.getByRole('button', { name: /Edit Left encoder, layer 1, .*no binding/ }).click()
  await button('&inc_dec_kp').click()
  await editor.getByPlaceholder('Filter values…').fill('PG_UP')
  await editor.locator('button[title^="PG_UP —"]').click()
  await button('Counter-clockwise').click()
  await editor.getByPlaceholder('Filter values…').fill('PG_DN')
  await editor.locator('button[title^="PG_DN —"]').click()
  await button('Apply all').click()
  const rebound = await copy()
  expect(rebound.match(/sensor-bindings/g)).toHaveLength(1)
  expect(rebound).toMatch(/raise\s*\{[^}]*sensor-bindings = <&trans &inc_dec_kp PG_UP PG_DN>;/)
  await expect(dock.getByRole('button', { name: /^CW PG_UP .*Left encoder, layer 1/ })).toBeVisible()
})

test('discovery labels and mismatched metadata keep the same card shape', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('coachTourDone', '1'))
  await page.goto('/')
  const { layouts } = geometry
  await loadClipboard(page, { layouts, discovery: { sensorLabels: ['right_hint', 'left_hint'] } })
  const dock = page.getByRole('region', { name: 'Sensor bindings' })
  await expect(dock.getByRole('heading', { level: 3 })).toHaveText(['left_hint', 'right_hint'])
  await expect(dock.locator('.rotary-icon')).toHaveCount(0)
  await loadClipboard(page, { layouts, sensors: [geometry.sensors[0]] })
  await expect(dock.getByRole('heading', { level: 3 })).toHaveText(['Encoder 1', 'Encoder 2'])
  await expect(dock.locator('[data-side="neutral"]')).toHaveCount(2)
  for (const [layer, count] of [['L3 adjust_layer', 3], ['L2 extra', 2], ['L1 raise', 1]] as const) {
    await page.getByRole('button', { name: `Show ${layer}`, exact: true }).click()
    await expect(dock.locator('.sensor-card').first().locator('.sensor-row')).toHaveCount(count)
    await expect(dock.locator('.sensor-card').first()).toHaveCSS('border-radius', '8px')
  }
})

test('sensor cards follow the board on tall and wide screens without resizing in a loop', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.addInitScript(() => localStorage.setItem('coachTourDone', '1'))
  await page.goto('/')
  await loadClipboard(page, geometry)
  await page.evaluate(() => document.fonts.ready)
  const dock = page.locator('section.encoder-bar')
  await expect(dock).toBeVisible()

  const measure = () => dock.evaluate(async el => {
    const column = el.parentElement!
    const stage = el.previousElementSibling!
    const fit = stage.querySelector('.keyboard-fit')!
    const cards = el.querySelector('.sensor-cards')!
    const turn = el.querySelector('.turn-btn')!
    const frames = new Set<string>()
    for (let i = 0; i < 6; i++) {
      await new Promise<number>(resolve => requestAnimationFrame(resolve))
      frames.add([fit.getBoundingClientRect().width, cards.getBoundingClientRect().width,
        el.getBoundingClientRect().top, el.getBoundingClientRect().height].join())
    }
    const board = fit.getBoundingClientRect()
    const bar = el.getBoundingClientRect()
    const grid = cards.getBoundingClientRect()
    const header = document.querySelector('.app-top')!
    const root = document.documentElement
    const nodes = [root, header, column, stage, el, cards, ...el.querySelectorAll('.sensor-card, .sensor-row, .turn-btn, code')]
    return {
      stable: frames.size === 1,
      headerWidth: header.querySelector('.chrome-editor')!.clientWidth,
      dictionaryBottom: el.nextElementSibling!.getBoundingClientRect().bottom,
      gap: bar.top - board.bottom,
      adjacent: stage.getBoundingClientRect().bottom === bar.top &&
        bar.bottom === el.nextElementSibling!.getBoundingClientRect().top,
      contained: grid.left >= board.left - 1 && grid.right <= board.right + 1 &&
        board.top >= column.getBoundingClientRect().top && bar.bottom <= column.getBoundingClientRect().bottom,
      overflow: nodes.filter(node => node.scrollWidth > node.clientWidth).map(node => node.className),
      clipped: [...el.querySelectorAll('.sensor-card, .sensor-row, .turn-btn, code')]
        .filter(node => node.scrollHeight > node.clientHeight + 1).map(node => node.textContent),
      width: grid.width,
      font: parseFloat(getComputedStyle(turn).fontSize),
      target: turn.getBoundingClientRect().height
    }
  })

  async function settledLayout() {
    await expect.poll(measure).toMatchObject({
      stable: true, adjacent: true, contained: true, overflow: [], clipped: []
    })
    const layout = await measure()
    expect(layout.stable).toBe(true)
    expect(layout.gap).toBeGreaterThanOrEqual(0)
    expect(layout.gap).toBeLessThanOrEqual(13)
    expect(layout.dictionaryBottom).toBeLessThanOrEqual(page.viewportSize()!.height)
    return layout
  }

  const baseline = await settledLayout()
  for (const viewport of [{ width: 1440, height: 1400 }, { width: 2560, height: 1080 }]) {
    await page.setViewportSize(viewport)
    const dictionary = page.getByRole('button', { name: /Chord dictionary/ })
    for (const open of [true, false]) {
      if (await dictionary.getAttribute('aria-expanded') !== String(open)) await dictionary.click()
      await expect(dictionary).toHaveAttribute('aria-expanded', String(open))
      const layout = await settledLayout()
      if (viewport.width === 2560) {
        // Even when the five-key board is tiny, the controls have room to stay on one row.
        expect(layout.headerWidth).toBeGreaterThanOrEqual(baseline.headerWidth)
        expect(layout.width).toBeGreaterThan(baseline.width)
        expect(layout.font).toBeGreaterThan(baseline.font)
        expect(layout.target).toBeGreaterThan(baseline.target)
      }
    }
  }
  expect(errors).toEqual([])
})

test('two encoder cards fit side by side when a four-row board shrinks below their minimum width', async ({ page }) => {
  const layout = Array.from({ length: 48 }, (_, index) => ({ x: index % 12, y: Math.floor(index / 12) }))
  const layers = Array.from({ length: 4 }, (_, index) => `layer_${index} {
    bindings = <${layout.map(() => '&kp A').join(' ')}>;
    sensor-bindings = <&inc_dec_kp PG_UP PG_DN &inc_dec_kp C_VOL_UP C_VOL_DN>;
  };`)
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.addInitScript(() => localStorage.setItem('coachTourDone', '1'))
  await page.goto('/')
  await loadClipboard(page, { ...geometry, layouts: { default: { layout } } },
    `/ { keymap { compatible = "zmk,keymap"; ${layers.join('\n')} }; };`)
  const dock = page.locator('section.encoder-bar')
  await expect(dock.locator('.sensor-card')).toHaveCount(2)
  await expect(dock.locator('.sensor-row')).toHaveCount(8)
  await page.evaluate(() => document.fonts.ready)

  // This height-limited board fits between the old and new header width floors.
  await expect.poll(() => page.evaluate(() => {
    const fit = document.querySelector('.keyboard-fit')!.getBoundingClientRect()
    const editor = document.querySelector('.chrome-editor')!.getBoundingClientRect()
    const intro = document.querySelector('.site-intro')!.getBoundingClientRect()
    const corner = document.querySelector('.chrome-corner')!.getBoundingClientRect()
    return fit.width > 1264 && fit.width < 1584 &&
      Math.abs(intro.left - fit.left) <= 1 && Math.abs(corner.right - fit.right) <= 1 &&
      Math.abs(editor.left - fit.left) <= 1 && Math.abs(editor.right - fit.right) <= 1
  })).toBe(true)

  await page.getByRole('button', { name: 'Manage layers & rules' }).click()
  for (const viewport of [{ width: 1280, height: 720 }, { width: 360, height: 640 }]) {
    await page.setViewportSize(viewport)
    const board = page.locator('.keyboard-fit')
    if (viewport.width <= 768) {
      await expect.poll(() => board.evaluate(el => el.clientWidth)).toBe(viewport.width - 16)
    } else {
      await expect.poll(() => board.evaluate(el => el.clientWidth)).toBeLessThan(308)
    }
    await dock.scrollIntoViewIfNeeded()
    await expect.poll(() => dock.evaluate(el => {
      const [left, right] = Array.from(el.querySelectorAll('.sensor-card'), card => card.getBoundingClientRect())
      const column = el.parentElement!.getBoundingClientRect()
      const bar = el.getBoundingClientRect()
      const nodes = [el, ...el.querySelectorAll('.sensor-cards, .sensor-card, .sensor-row, .turn-btn, code')]
      const header = document.querySelector('.app-top')!
      const root = document.documentElement
      return {
        sideBySide: left.right < right.left && left.top === right.top,
        fits: bar.top >= column.top - 1 && bar.bottom <= column.bottom + 1 &&
          left.left >= column.left && right.right <= column.right,
        overflow: root.scrollWidth > root.clientWidth || header.scrollWidth > header.clientWidth,
        clipped: nodes.filter(node => node.scrollWidth > node.clientWidth || node.scrollHeight > node.clientHeight + 1)
          .map(node => node.className)
      }
    })).toEqual({ sideBySide: true, fits: true, overflow: false, clipped: [] })
  }
})
