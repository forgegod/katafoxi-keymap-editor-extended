import { expect, test, type Locator, type Page } from '@playwright/test'
import { pickHostCatalogGlyph } from './helpers'

/** Check painted text as well as boxes, before Playwright can auto-scroll a click. */
async function expectReachable(control: Locator, hasText = true) {
  await expect(control).toBeVisible()
  const measure = () => control.evaluate(element => {
    const box = (rect: DOMRect) => ({
      left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom
    })
    type Box = ReturnType<typeof box>
    const contains = (outer: Box, inner: Box, axis: 'x' | 'y') => axis === 'x'
      ? inner.left >= outer.left - 0.5 && inner.right <= outer.right + 0.5
      : inner.top >= outer.top - 0.5 && inner.bottom <= outer.bottom + 0.5
    const viewport = { left: 0, top: 0, right: innerWidth, bottom: innerHeight }
    const border = box(element.getBoundingClientRect())
    const text: Box[] = []
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const value = node.textContent ?? ''
      if (!value.trim()) continue
      const range = document.createRange()
      range.setStart(node, value.length - value.trimStart().length)
      range.setEnd(node, value.trimEnd().length)
      text.push(...Array.from(range.getClientRects(), box))
    }
    const issues: string[] = []
    const scrollers: string[] = []
    const painted = [border, ...text]
    for (const axis of ['x', 'y'] as const) {
      if (!painted.every(rect => contains(viewport, rect, axis))) issues.push(`viewport ${axis}`)
      if (!text.every(rect => contains(border, rect, axis))) issues.push(`text outside control ${axis}`)
    }
    for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
      const style = getComputedStyle(ancestor)
      const rect = ancestor.getBoundingClientRect()
      const port = {
        left: rect.left + ancestor.clientLeft, top: rect.top + ancestor.clientTop,
        right: rect.left + ancestor.clientLeft + ancestor.clientWidth,
        bottom: rect.top + ancestor.clientTop + ancestor.clientHeight
      }
      const name = `${ancestor.tagName}.${ancestor.className}`

      for (const axis of ['x', 'y'] as const) {
        const overflow = axis === 'x' ? style.overflowX : style.overflowY
        const canScroll = axis === 'x'
          ? ancestor.scrollWidth > ancestor.clientWidth
          : ancestor.scrollHeight > ancestor.clientHeight
        if (/^(auto|scroll)$/.test(overflow) && canScroll &&
          contains(viewport, port, 'x') && contains(viewport, port, 'y')) {
          scrollers.push(`${name} ${axis}`)
        }
        if (/^(hidden|clip|auto|scroll)$/.test(overflow) &&
          !painted.every(bounds => contains(port, bounds, axis))) issues.push(`${name} clips ${axis}`)
      }
      // Chromium reports no offsetParent for viewport-fixed menus. Their own
      // scrollport clips items, but outer DOM ancestors do not; the viewport
      // checks above still apply. A transformed containing block is not exempt.
      if (style.position === 'fixed' && ancestor.offsetParent === null) break
    }
    return { border, text, issues, scrollers }
  })

  const before = await measure()
  if (hasText) expect(before.text.length, 'control has measurable text').toBeGreaterThan(0)
  if (before.issues.length) {
    expect(before.scrollers.length, `No viewport-contained auto/scroll ancestor: ${JSON.stringify(before)}`)
      .toBeGreaterThan(0)
  }
  await control.evaluate(element => element.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' }))
  await expect.poll(async () => (await measure()).issues, `Full box/text must be exposed: ${JSON.stringify(before)}`)
    .toEqual([])
  await expect.poll(() => control.evaluate(element => {
    const rect = element.getBoundingClientRect()
    return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
  }), 'Exposed control must be painted and hit-testable').toBe(true)
}

async function contrast(sample: Locator, property: 'color' | 'borderTopColor' | 'backgroundColor' = 'color') {
  return sample.evaluate((element, property) => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const ctx = canvas.getContext('2d')!
    const styles: CSSStyleDeclaration[] = []
    for (let layer: Element | null = element; layer; layer = layer.parentElement) {
      styles.unshift(getComputedStyle(layer))
    }

    const paint = (color: string) => {
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 1, 1)
    }
    const luminance = () => {
      const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, channel => {
        const srgb = channel / 255
        return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }

    const backgrounds = property === 'color' ? styles : styles.slice(0, -1)
    backgrounds.forEach(style => paint(style.backgroundColor))
    const background = luminance()
    paint(getComputedStyle(element)[property])
    const foreground = luminance()
    return {
      ratio: (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05),
      opaque: styles.every(style => style.opacity === '1')
    }
  }, property)
}

async function expectReadable(sample: Locator) {
  await expect(sample).toBeVisible()
  const { ratio, opaque } = await contrast(sample)
  expect(opaque, 'Text and its ancestors are opaque').toBe(true)
  expect(ratio, `Text contrast for ${await sample.innerText()}`).toBeGreaterThanOrEqual(4.5)
  expect(await sample.evaluate(element => parseFloat(getComputedStyle(element).fontSize))).toBeGreaterThanOrEqual(11)
}

async function expectAccessibleTarget(control: Locator, hasText = true) {
  await expectReachable(control, hasText)
  const { width, height } = (await control.boundingBox())!
  expect(Math.min(width, height)).toBeGreaterThanOrEqual(24)
  if (hasText) await expectReadable(control)
  expect((await contrast(control, 'borderTopColor')).ratio).toBeGreaterThanOrEqual(3)
}

async function expectSingleHeaderRow(lane: Locator) {
  const rows = await lane.evaluate(element => {
    const controls = Array.from(element.querySelectorAll('.lane-label, button'))
      .filter(control => control.checkVisibility())
    return new Set(controls.map(control => {
      const { top, height } = control.getBoundingClientRect()
      return Math.round(top + height / 2)
    })).size
  })
  expect(rows, 'ZMKee, workspace panels and Undo/Redo sit on one row').toBe(1)
}

function columnPositions(table: Locator) {
  return table.locator('thead tr:last-child th').evaluateAll(cells => cells.map(cell => {
    const { left, right } = cell.getBoundingClientRect()
    const scrollLeft = cell.closest('.legend-scroll')!.scrollLeft
    return [left + scrollLeft, right + scrollLeft]
  }))
}

async function expectReadableLayerBadge(slot: Locator) {
  const behavior = slot.locator('.zmk-beh')
  const code = slot.locator('.code')
  await expect(behavior).toHaveText('&mo')
  for (const part of [behavior, code]) {
    await expect(part).toBeVisible()
    const { ratio, opaque } = await contrast(part)
    expect(opaque, 'Badge text and its ancestors must be opaque').toBe(true)
    expect(ratio, `Text contrast for ${await part.innerText()}`).toBeGreaterThanOrEqual(4.5)
  }

  const sizes = await slot.evaluate(button => {
    const canvas = button.closest('.keyboard-canvas')!
    const scale = new DOMMatrix(getComputedStyle(canvas).transform).a
    const size = (el: Element) => parseFloat(getComputedStyle(el).fontSize) * scale
    // A fitted row can use fractional key units. Compare to another firmware legend.
    const neighbor = canvas.querySelector('.key .layer-slot:not([aria-label^="&mo "]) .zmk-row')!
    const row = button.querySelector('.zmk-row')!
    const behavior = row.querySelector('.zmk-beh')!
    const code = row.querySelector('.code')!
    const fits = [behavior, code].every(part => {
      const range = document.createRange()
      range.selectNodeContents(part)
      const text = range.getBoundingClientRect()
      return text.width > 0 && text.height > 0 && [button, row].every(clip => {
        const bounds = clip.getBoundingClientRect()
        return text.left >= bounds.left - 0.5 && text.top >= bounds.top - 0.5 &&
          text.right <= bounds.right + 0.5 && text.bottom <= bounds.bottom + 0.5
      })
    })
    return { fits, neighbor: size(neighbor), behavior: size(behavior), code: size(code) }
  })
  expect(sizes.fits, 'Both labels fit inside the stacked row and key slot').toBe(true)
  expect(sizes.neighbor).toBeGreaterThan(0)
  expect(sizes.code).toBeCloseTo(sizes.neighbor, 1)
  expect(sizes.behavior).toBeCloseTo(sizes.neighbor * 0.91, 1)
}

for (const viewport of [{ width: 360, height: 640 }, { width: 1280, height: 720 }]) {
  test(`Clipboard source menu stays fully exposed after switching from Demo · ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.addInitScript(() => localStorage.setItem('coachTourDone', '1'))
    await page.goto('/')
    const trigger = page.getByTestId('source-menu-trigger')
    await expect(trigger).toHaveAccessibleName('Start with layout: Corne')
    await trigger.click()
    await page.getByRole('radio', { name: /^Clipboard/ }).click()

    const menu = page.locator('.source-popover')
    const load = menu.getByRole('button', { name: 'Load', exact: true })
    const keymap = menu.getByPlaceholder(/Paste your board \.keymap/)
    for (const reopen of [false, true]) {
      if (reopen) await trigger.click()
      await expect(keymap).toBeVisible()
      await expect(menu).toHaveCSS('position', 'fixed')
      // Check the painted bounds before Playwright scrolls any menu content.
      await expect.poll(() => menu.evaluate(element => {
        const { left, top, right, bottom } = element.getBoundingClientRect()
        return left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight &&
          [[left + 6, top + 6], [right - 6, bottom - 6]].every(([x, y]) =>
            element.contains(document.elementFromPoint(x, y)))
      })).toBe(true)
      await expectReachable(keymap, false)
      await expectReachable(load)
      await page.keyboard.press('Escape')
      await expect(menu).toBeHidden()
      await expect(trigger).toBeFocused()
    }
  })
}

async function openDifferenceMarks(page: Page, board: 'Corne' | 'Sofle') {
  await page.addInitScript(() => localStorage.setItem('coachTourDone', '1'))
  await page.goto('/')
  const trigger = page.getByTestId('source-menu-trigger')
  await expect(trigger).toHaveAccessibleName('Start with layout: Corne')
  if (board === 'Sofle') {
    await trigger.click()
    await page.getByRole('option', { name: /^Sofle layout\b/ }).click()
    await expect(trigger).toHaveAccessibleName('Start with layout: Sofle')
    await expect(page.locator('.keyboard-stage + section.encoder-bar')).toBeVisible()
  }
  const host = page.getByRole('group', { name: 'What the OS types' })
  await host.getByRole('button', { name: 'Add language', exact: true }).click()
  await host.getByRole('option', { name: 'German', exact: true }).click()
  const marks = page.getByRole('region', { name: 'Symbol difference marks' })
  await expect(marks.locator('.compared')).toHaveText('EN ↔ DE')
  await page.evaluate(() => document.fonts.ready)
  expect(await marks.evaluate(legend => {
    const stage = legend.closest('.keyboard-stage')
    const fit = stage?.querySelector('.keyboard-fit')
    return {
      legendFirst: stage?.firstElementChild === legend,
      fitNext: legend.nextElementSibling === fit,
      fitLast: stage?.lastElementChild === fit
    }
  })).toEqual({ legendFirst: true, fitNext: true, fitLast: true })
  return marks
}

for (const width of [360, 481, 560, 640]) {
  test(`Sofle difference marks leave the sensor dock reachable at ${width}×640`, async ({ page }) => {
    await page.setViewportSize({ width, height: 640 })
    const marks = await openDifferenceMarks(page, 'Sofle')
    const dock = page.getByRole('region', { name: 'Sensor bindings' })
    const explanations = marks.getByRole('button', { name: 'Explanations', exact: true })
    await expect(marks).toHaveCSS('position', 'sticky')
    await expect(marks).toHaveCSS('top', 'auto')
    for (const expanded of [false, true]) {
      if (expanded) await explanations.click()
      await expect(explanations).toHaveAttribute('aria-expanded', String(expanded))
      await marks.scrollIntoViewIfNeeded()
      await expect(marks).toBeInViewport({ ratio: 1 })
      expect(await marks.evaluate(el => el.getBoundingClientRect().left)).toBeCloseTo(8, 1)

      await dock.scrollIntoViewIfNeeded()
      await expect(dock.locator('.sensor-cards')).toBeInViewport({ ratio: 1 })
      await expect.poll(() => dock.evaluate(el => {
        const column = el.parentElement!.getBoundingClientRect()
        const stage = el.previousElementSibling!
        const keys = stage.querySelector('.keyboard-fit')!.getBoundingClientRect()
        const legend = stage.querySelector('.align-key')!.getBoundingClientRect()
        const box = el.getBoundingClientRect()
        const root = document.documentElement
        return {
          ordered: legend.bottom <= keys.top && keys.bottom <= box.top,
          adjacent: stage.getBoundingClientRect().bottom === box.top,
          // Scrolling rounds the dock's fractional outer padding to whole pixels.
          inColumn: box.top >= column.top - 1 && box.bottom <= column.bottom + 1,
          clipped: [stage, el, ...el.querySelectorAll('.sensor-card, .sensor-row')]
            .some(node => node.scrollHeight > node.clientHeight + 1),
          overflow: root.scrollWidth > root.clientWidth
        }
      })).toEqual({ ordered: true, adjacent: true, inColumn: true, clipped: false, overflow: false })
    }
  })
}

for (const board of ['Corne', 'Sofle'] as const) {
  test(`difference marks stay aligned above ${board} at 2560×1080`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.setViewportSize({ width: 2560, height: 1080 })
    const marks = await openDifferenceMarks(page, board)

    const measure = () => marks.evaluate(async legend => {
      const stage = legend.parentElement!
      const fit = stage.querySelector('.keyboard-fit')!
      const dock = stage.parentElement!.querySelector('section.encoder-bar')
      const frames = new Set<string>()
      for (let i = 0; i < 6; i++) {
        await new Promise(resolve => requestAnimationFrame(resolve))
        frames.add([legend, fit, dock].map(el => el?.getBoundingClientRect().height).join())
      }
      const chrome = document.querySelector('.chrome-editor')!.getBoundingClientRect()
      const box = legend.getBoundingClientRect()
      const keys = fit.getBoundingClientRect()
      const dockTop = dock?.getBoundingClientRect().top
      const root = document.documentElement
      return {
        stable: frames.size === 1,
        chromeWidth: chrome.width,
        offset: Math.abs(box.left - chrome.left),
        marksTop: box.top,
        appBottom: document.querySelector('.app-top')!.getBoundingClientRect().bottom,
        gap: keys.top - box.bottom,
        adjacent: dockTop === undefined || (stage.getBoundingClientRect().bottom === dockTop &&
          keys.bottom <= dockTop && dockTop - keys.bottom <= 13),
        overflow: root.scrollWidth - root.clientWidth,
        anchors: [legend, ...legend.querySelectorAll('.compared, .mark-details, .mini-keycap.moved')]
          .map(el => {
            const { x, y } = el.getBoundingClientRect()
            return { x, y }
          }),
        top: keys.top,
        height: keys.height
      }
    })
    async function settledLayout() {
      await expect.poll(async () => (await measure()).stable).toBe(true)
      const layout = await measure()
      expect(layout.stable).toBe(true)
      if (board === 'Sofle') expect(layout.chromeWidth).toBeGreaterThan(1264)
      expect(layout.marksTop).toBeGreaterThanOrEqual(layout.appBottom)
      expect(layout.offset).toBeLessThanOrEqual(2)
      expect(layout.gap).toBeCloseTo(6, 1)
      expect(layout.adjacent).toBe(true)
      expect(layout.overflow).toBeLessThanOrEqual(0)
      return layout
    }

    const explanations = marks.getByRole('button', { name: 'Explanations', exact: true })
    const initial = await settledLayout()
    await explanations.click()
    await expect(explanations).toHaveAttribute('aria-expanded', 'true')
    const expanded = await settledLayout()
    expect(expanded.top).toBeGreaterThan(initial.top)
    expect(expanded.height).toBeLessThan(initial.height)
    await explanations.click()
    await expect(explanations).toHaveAttribute('aria-expanded', 'false')
    const collapsed = await settledLayout()
    expect(collapsed.height).toBeCloseTo(initial.height, 1)
    for (const [i, anchor] of initial.anchors.entries()) {
      for (const axis of ['x', 'y'] as const) {
        const positions = [anchor[axis], expanded.anchors[i][axis], collapsed.anchors[i][axis]]
        expect(Math.max(...positions) - Math.min(...positions)).toBeLessThanOrEqual(0.5)
      }
    }
    expect(errors).toEqual([])
  })
}

for (const theme of ['light', 'dark'] as const) {
  for (const viewport of [
    { width: 360, height: 640 }, { width: 390, height: 844 },
    { width: 1280, height: 720 }, { width: 2560, height: 1080 }
  ]) {
    test(`difference mark anchors stay fixed · ${theme} ${viewport.width}x${viewport.height}`, async ({ page }) => {
      await page.setViewportSize(viewport)
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
      await page.addInitScript(scheme => localStorage.setItem('color-scheme-preference', scheme), theme)
      const marks = await openDifferenceMarks(page, 'Corne')
      await expect(page.locator('html')).toHaveAttribute('data-color-scheme', theme)
      const explanations = marks.getByRole('button', { name: 'Explanations', exact: true })
      const chevron = explanations.locator('svg.chevron')
      const sample = marks.locator('.mini-keycap').first()
      const narrow = viewport.width <= 640
      await explanations.scrollIntoViewIfNeeded()
      await expect(chevron).toHaveCSS('transition-duration', '0s')

      async function readLayout(expanded: boolean) {
        await expect(explanations).toHaveAttribute('aria-expanded', String(expanded))
        await expect(chevron).toHaveCSS('transform', expanded ? 'matrix(-1, 0, 0, -1, 0, 0)' : 'none')
        if (expanded || !narrow) await expect(sample).toBeVisible()
        else await expect(sample).toBeHidden()
        const layout = await marks.evaluate(legend => ({
          anchors: [legend, ...legend.querySelectorAll('.compared, .mark-details, .mini-keycap.moved')]
            .map(el => {
              const { x, y, width, height } = el.getBoundingClientRect()
              return width && height ? { x, y } : null
            }),
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
        }))
        expect(layout.overflow).toBeLessThanOrEqual(0)
        return layout.anchors
      }

      const states = [await readLayout(false)]
      for (const activate of [() => explanations.click(), () => explanations.press('Enter')]) {
        await activate()
        states.push(await readLayout(true))
        await activate()
        states.push(await readLayout(false))
      }
      for (const [index, selector] of ['.align-key', '.compared', '.mark-details', '.mini-keycap'].entries()) {
        const anchors = states.flatMap(state => state[index] ?? [])
        expect(anchors).toHaveLength(narrow && index === 3 ? 2 : 5)
        for (const axis of ['x', 'y'] as const) {
          const positions = anchors.map(anchor => anchor[axis])
          expect(Math.max(...positions) - Math.min(...positions), `${selector} ${axis} positions: ${positions}`)
            .toBeLessThanOrEqual(0.5)
        }
      }
    })
  }
}

for (const theme of ['light', 'dark'] as const) {
  for (const viewport of [{ width: 360, height: 640 }, { width: 390, height: 844 }, { width: 1280, height: 720 }]) {
    const compactDesktop = viewport.width >= 1200 && viewport.width <= 1440
    test(`Demo Corne legend controls are reachable · ${theme} ${viewport.width}x${viewport.height}`, async ({ page }, info) => {
      await page.setViewportSize(viewport)
      await page.addInitScript(() => localStorage.setItem('coachTourDone', '1'))
      await page.goto('/')
      const sourceTrigger = page.getByTestId('source-menu-trigger')
      await expect(sourceTrigger).toHaveAccessibleName('Start with layout: Corne')
      if (theme === 'light') await page.getByRole('button', { name: 'Color theme: Dark' }).click()
      await expect(page.locator('html')).toHaveAttribute('data-color-scheme', theme)
      await page.evaluate(() => document.fonts.ready)
      const legend = page.getByRole('region', { name: 'Layer', exact: true })
      await expect(page.locator('.chrome-lane')).toHaveCount(1)
      if (compactDesktop) {
        const label = sourceTrigger.locator('.source-trigger-label')
        await expect(label).toHaveText('Start · Corne')
        const chevronGap = await label.evaluate(element => {
          const trigger = element.closest('.source-trigger')!
          const chevron = getComputedStyle(trigger, '::after')
          const chevronLeft = trigger.getBoundingClientRect().right -
            parseFloat(getComputedStyle(trigger).borderRightWidth) -
            parseFloat(chevron.right) - parseFloat(chevron.width)
          return chevronLeft - element.getBoundingClientRect().right
        })
        expect(chevronGap, 'Source label ends before the chevron area').toBeGreaterThan(0)
        await expectSingleHeaderRow(page.locator('.chrome-lane'))
      }

      const release = await contrast(page.locator('.app-release'))
      expect(release.opaque, 'Release text and its ancestors must be opaque').toBe(true)
      expect(release.ratio, 'Release text contrast').toBeGreaterThanOrEqual(4.5)
      const badges = [1, 2].map(layer =>
        page.getByRole('button', { name: `&mo ${layer}, layer 0`, exact: true }))
      for (const [index, badge] of badges.entries()) {
        await expect(badge.locator('.code')).toHaveText(`L${index + 1}`)
        await expectReadableLayerBadge(badge)
      }

      const demoStatus = page.locator('.chrome-lane .demo-status')
      await expect(demoStatus).toHaveText('Browser only')
      await expectReadable(demoStatus)
      if (viewport.width <= 768) {
        await expectAccessibleTarget(page.getByRole('button', { name: 'Zoom', exact: true }))
        await expectReadable(page.locator('.board-tools span'))
      }
      await expect(page.locator('.app-top').getByRole('region', { name: 'Layer', exact: true })).toHaveCount(1)
      await expect(page.locator('.board-stack').getByRole('region', { name: 'Layer', exact: true })).toHaveCount(0)
      const host = page.getByRole('group', { name: 'What the OS types' })
      await expect(host.getByRole('button', { name: 'Stack languages' })).toHaveCount(0)
      await expectReachable(host.getByRole('button', { name: 'Highlight symbol differences' }))
      await expectAccessibleTarget(legend.getByRole('button', { name: 'Layer colors' }))
      for (const control of [
        legend.getByRole('button', { name: 'Show matrix scheme' }),
        page.locator('.chrome-lane').getByRole('button', { name: /^Edit ZMK combos/ })
      ]) {
        await expectAccessibleTarget(control)
      }
      const unfold = legend.getByRole('button', { name: 'Manage layers & rules', expanded: false })
      await expect(unfold).toHaveAttribute('aria-expanded', 'false')
      await expect(legend.locator('table')).toHaveCount(0)
      const board = page.locator('.keyboard-fit')
      const beforeHover = await board.boundingBox()
      const disclosureOffset = () => legend.locator('.fold-details').evaluate(button => {
        const strip = button.closest('.layer-strip')!.getBoundingClientRect()
        const rect = button.getBoundingClientRect()
        return strip.right - rect.right
      })
      expect(Math.abs(await disclosureOffset())).toBeLessThan(1)
      const switches = await legend.locator('.layer-switch').all()
      expect(switches.length).toBeGreaterThan(1)
      for (const layerSwitch of switches) {
        await expectAccessibleTarget(layerSwitch)
        await layerSwitch.hover()
        await expect(unfold).toHaveAttribute('aria-expanded', 'false')
        expect(await board.boundingBox()).toEqual(beforeHover)
      }
      for (const layerSwitch of switches.slice(0, 2)) {
        const pressed = await layerSwitch.getAttribute('aria-pressed')
        await layerSwitch.click()
        await expect(layerSwitch).toHaveAttribute('aria-pressed', String(pressed !== 'true'))
        await expect(layerSwitch).toHaveCSS('border-top-style', pressed === 'true' ? 'dashed' : 'solid')
        await expectAccessibleTarget(layerSwitch)
        await layerSwitch.click()
        await expect(layerSwitch).toHaveAttribute('aria-pressed', pressed!)
      }
      await page.screenshot({ path: info.outputPath('legend-resting.png') })

      await unfold.press('Enter')
      const fold = legend.getByRole('button', { name: 'Manage layers & rules', expanded: true })
      await expect(fold).toHaveAttribute('aria-expanded', 'true')
      const table = legend.locator('table')
      await expect(table.getByRole('columnheader', { name: 'Priority & actions' })).toBeVisible()
      await expect(legend.locator('.action-list')).toHaveCount(0)
      if (viewport.width <= 480) {
        // Check the unfold result before Playwright scrolls to any table controls.
        await expect(table.getByRole('columnheader', { name: 'Layer', exact: true })).toBeInViewport({ ratio: 1 })
        const scroll = legend.locator('.legend-scroll')
        expect(await scroll.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
        await expectReachable(table.getByRole('button', { name: /^Rename layer / }).first(), false)
        await expectReachable(table.getByRole('button', { name: /^Delete layer / }).first(), false)
        const appTop = page.locator('.app-top')
        const { scrollTop, scrollHeight, clientHeight } = await appTop.evaluate(el => ({
          scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight
        }))
        if (viewport.height <= 640 || scrollHeight > clientHeight) expect(scrollTop).toBeGreaterThan(0)
        await expect(appTop).not.toHaveCSS('scrollbar-color', 'auto')
      }
      for (const badge of badges) await expectReadableLayerBadge(badge)
      await expect(table).toHaveCSS('table-layout', 'fixed')
      const groups = table.locator('thead tr:first-child th')
      await expect(groups).toHaveText(['Layer', 'Priority & actions'])
      await expect(table).not.toContainText(/OS keyboard layout|Sample key/)
      for (const heading of await groups.all()) await expectReadable(heading)
      const pairs = host.getByRole('button', { name: /^Pairs:/ })
      await pairs.click()
      const savePair = host.getByRole('button', { name: 'Save layout pair', exact: true })
      await expectAccessibleTarget(savePair)
      await expect(savePair).toHaveAccessibleDescription('Keep these language and layout choices.')
      await page.keyboard.press('Escape')
      await expect(pairs).toBeFocused()
      const columnsBefore = await columnPositions(table)
      const controls = ['Show English AltGr', 'Show English AltGr+Shift', 'Add language'].map(name =>
        host.getByRole('button', { name, exact: true }))
      for (const control of controls) await expectAccessibleTarget(control)
      for (const control of controls.slice(0, 2)) await expect(control).toHaveCSS('transform', 'none')
      await page.screenshot({ path: info.outputPath('legend-scrolled.png') })

      // Keyboard and pointer paths must both keep the table fixed.
      for (const control of controls.slice(0, 2)) {
        const pressed = await control.getAttribute('aria-pressed')
        await control.focus()
        await expectReachable(control)
        await control.click()
        await expect(control).toHaveAttribute('aria-pressed', String(pressed !== 'true'))
        await control.press('Space')
        await expect(control).toHaveAttribute('aria-pressed', pressed!)
      }
      await controls[2].focus()
      await expectReachable(controls[2])
      await expect(controls[2]).toBeEnabled()
      await expect(controls[2]).toBeFocused()
      // Open-menu coverage below uses a second host language.
      await expect(controls[2]).toHaveAttribute('aria-expanded', 'false')
      const alignment = await legend.locator('table').evaluate(table => {
        const headers = Array.from(table.querySelectorAll('thead tr:last-child th'), cell => cell.getBoundingClientRect())
        return Array.from(table.querySelectorAll('tbody tr'), row =>
          Array.from(row.children).every((cell, index) => {
            const rect = cell.getBoundingClientRect()
            return Math.abs(rect.left - headers[index].left) < 1 && Math.abs(rect.right - headers[index].right) < 1
          }))
      })
      expect(alignment.length).toBeGreaterThan(1)
      expect(alignment.every(Boolean)).toBe(true)
      expect(await columnPositions(table)).toEqual(columnsBefore)
      const tableRect = (await table.boundingBox())!
      const footer = legend.locator('.layer-action-footer')
      expect((await footer.boundingBox())!.y).toBeGreaterThanOrEqual(tableRect.y + tableRect.height)
      await expect(footer.getByRole('button', { name: 'Add conditional layer' })).toHaveCount(0)
      await expectReachable(footer.getByRole('status'))
      await expect(table.locator('.row-actions')).toHaveCount(switches.length)
      await expectReachable(page.getByRole('button', { name: '&kp E, layer 0', exact: true }), false)
      await page.getByRole('button', { name: /^Edit ZMK combos/ }).click()
      const combos = page.getByRole('complementary', { name: 'Combos' })
      await expectReachable(combos.getByRole('button', { name: 'Done editing combos' }))
      await combos.getByRole('button', { name: 'Done editing combos' }).click()
      await expect(combos).toHaveCount(0)
      await expect(fold).toHaveAttribute('aria-expanded', 'true')
      await page.screenshot({ path: info.outputPath('legend-expanded.png') })
      await fold.click()
      await expect(table).toHaveCount(0)
      await unfold.click()
      expect(await columnPositions(table)).toEqual(columnsBefore)
      await table.getByRole('button', { name: /^Rename layer / }).first().click()
      const layerName = table.getByRole('textbox', { name: 'Layer name' })
      expect(await columnPositions(table)).toEqual(columnsBefore)
      await layerName.fill('A long firmware layer name that must leave the columns exactly in place')
      await layerName.press('Enter')
      await expect(table.getByRole('button', { name: /^Rename layer A long firmware layer name/ })).toBeVisible()
      expect(Math.abs(await disclosureOffset())).toBeLessThan(1)
      expect(await columnPositions(table)).toEqual(columnsBefore)
      const { y, height } = (await page.locator('.app-top').boundingBox())!
      expect((await page.locator('.board-stack').boundingBox())!.y).toBeGreaterThanOrEqual(y + height)
      await fold.click()
      if (viewport.width <= 480) {
        const scroller = page.locator('.keyboard-column')
        expect(await scroller.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
        const code = badges[1].locator('.code')
        await code.scrollIntoViewIfNeeded()
        await expect(code).toBeInViewport({ ratio: 1 })
        expect(await scroller.evaluate(el => el.scrollLeft)).toBe(0)
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width)
      }
    })

    test(`second-language legend menus are reachable · ${theme} ${viewport.width}x${viewport.height}`, async ({ page }, info) => {
      await page.setViewportSize(viewport)
      await page.addInitScript(() => localStorage.setItem('coachTourDone', '1'))
      await page.goto('/')
      await expect(page.getByTestId('source-menu-trigger')).toHaveAccessibleName('Start with layout: Corne')
      if (theme === 'light') await page.getByRole('button', { name: 'Color theme: Dark' }).click()
      await expect(page.locator('html')).toHaveAttribute('data-color-scheme', theme)
      await page.evaluate(() => document.fonts.ready)
      const legend = page.getByRole('region', { name: 'Layer', exact: true })
      await legend.getByRole('button', { name: 'Manage layers & rules', expanded: false }).click()
      const table = legend.locator('table')
      const oneLanguage = await columnPositions(table)
      const host = page.getByRole('group', { name: 'What the OS types' })
      await host.getByRole('button', { name: 'Add language', exact: true }).click()
      await host.getByRole('option', { name: 'German', exact: true }).click()
      await expect(table.getByRole('columnheader')).toHaveCount(2)
      expect(await columnPositions(table)).toEqual(oneLanguage)
      const profile = host.getByRole('button', { name: /^Profile German:/ })
      await expect(profile).toHaveAccessibleName('Profile German: System · OS built-in')
      await expect(profile).toHaveText('OS built-in')
      expect(await profile.locator('.trigger-label').evaluate(label => label.scrollWidth <= label.clientWidth)).toBe(true)
      await expect(host.getByRole('button', { name: /^Profile / })).toHaveCount(2)
      await expectAccessibleTarget(profile)
      await profile.click()
      const menu = host.getByRole('menu', { name: 'Profile German', exact: true })
      await expect(menu).toBeVisible()
      await expect(menu).toHaveAccessibleDescription(/Match your PC's active OS layout/)
      const orientation = host.locator('.profile-orientation')
      await expectReachable(orientation)
      await expectReadable(orientation)
      await expect(host.locator('.profile-popover')).toBeInViewport({ ratio: 1 })
      await page.screenshot({ path: info.outputPath('legend-profile-open.png') })
      const items = menu.getByRole('menuitem')
      await expect(items).toHaveCount(47) // 23 system profiles, their Copy actions and one unified import.
      for (const item of await items.all()) {
        // Copy actions paint an SVG rather than a text node; still check their full boxes.
        await expectReachable(item, !(await item.getAttribute('aria-label'))?.startsWith('Copy '))
      }
      await expectAccessibleTarget(menu.getByRole('menuitem', { name: 'Copy System', exact: true }), false)
      await page.screenshot({ path: info.outputPath('legend-profile-scrolled.png') })
      const lastProfile = menu.getByRole('menuitem', { name: 'noted', exact: true })
      await expectReachable(lastProfile)
      await lastProfile.click()
      await expect(menu).toHaveCount(0)
      await expect(profile).toHaveAccessibleName('Profile German: noted · OS built-in')
      await expect(profile).toHaveText('noted')
      await expectReachable(profile)
      await profile.press('Enter')
      await expect(menu.getByRole('menuitem', { name: 'noted', exact: true })).toHaveAttribute('aria-current', 'true')
      await expectReachable(menu.getByRole('menuitem', { name: 'System', exact: true }))
      await menu.getByRole('menuitem', { name: 'System', exact: true }).press('Enter')
      await expect(profile).toHaveAccessibleName('Profile German: System · OS built-in')
      await profile.click()
      await page.keyboard.press('Escape')
      await expect(menu).toHaveCount(0)
      await expect(profile).toBeFocused()
      await expect(legend.getByRole('button', { name: 'Manage layers & rules', expanded: true })).toHaveAttribute('aria-expanded', 'true')

      // The far-right Add language trigger moves further out once German is present.
      const add = host.getByRole('button', { name: 'Add language', exact: true })
      await expectReachable(add)
      await add.click()
      const languages = host.getByRole('listbox', { name: 'Language', exact: true })
      await expect(languages.getByRole('option')).toHaveCount(18)
      await expect(languages.getByRole('option', { name: 'Bulgarian', exact: true })).toBeFocused()
      await page.screenshot({ path: info.outputPath('legend-add-language-open.png') })
      for (const option of await languages.getByRole('option').all()) await expectReachable(option)
      await page.screenshot({ path: info.outputPath('legend-add-language-scrolled.png') })
      await page.keyboard.press('Escape')
      await expect(languages).toHaveCount(0)
      await expect(add).toHaveAttribute('aria-expanded', 'false')

      const language = host.getByRole('button', { name: 'Language German', exact: true })
      await expectReachable(language, false)
      await language.click()
      await expect(languages.getByRole('option')).toHaveCount(20)
      const selected = languages.getByRole('option', { name: 'German', exact: true })
      await expect(selected).toBeDisabled()
      await expect(selected).toHaveAttribute('aria-selected', 'true')
      await expect(languages.getByRole('option', { name: 'Bulgarian', exact: true })).toBeFocused()
      await page.screenshot({ path: info.outputPath('legend-language-open.png') })
      for (const option of await languages.getByRole('option').all()) await expectReachable(option)
      await page.screenshot({ path: info.outputPath('legend-language-scrolled.png') })
      await page.mouse.click(0, 0)
      await expect(languages).toHaveCount(0)
      await expect(profile).toHaveAccessibleName('Profile German: System · OS built-in')
      await language.click()
      const remove = languages.getByRole('option', { name: 'Remove language', exact: true })
      await expectReachable(remove)
      await remove.click()
      await expect(languages).toHaveCount(0)
      await expect(profile).toHaveCount(0)
      await expect(host.getByRole('button', { name: 'Profile English: System · OS built-in', exact: true })).toBeVisible()
      expect(await columnPositions(table)).toEqual(oneLanguage)
      await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled()
    })

    test(`custom layouts explain the firmware boundary and guide installation · ${theme} ${viewport.width}x${viewport.height}`, async ({ page }) => {
      await page.setViewportSize(viewport)
      await page.addInitScript(() => localStorage.setItem('coachTourDone', '1'))
      await page.goto('/')
      await expect(page.getByTestId('source-menu-trigger')).toHaveAccessibleName('Start with layout: Corne')
      if (theme === 'light') await page.getByRole('button', { name: 'Color theme: Dark' }).click()
      await page.evaluate(() => document.fonts.ready)

      const pipeline = page.locator('.host-pipeline')
      await expect(pipeline.locator('.chrome-status')).toHaveText('Ready (OS built-in)')
      await expectReadable(pipeline.locator('.chrome-status'))
      await expect(pipeline.locator('.os-support')).toHaveCount(0)
      const icons = pipeline.locator('.os-icon:visible')
      await expect(icons).toHaveCount(compactDesktop ? 0 : 3)

      const legend = page.getByRole('region', { name: 'Layer', exact: true })
      const firmwareOnly = page.getByRole('button', { name: '&mo 1, layer 0', exact: true })
      await firmwareOnly.hover()
      await expect(page.locator('.legend-decode')).toHaveCount(0)
      await firmwareOnly.click()
      const keyEditor = page.getByRole('dialog', { name: 'Edit key' })
      await keyEditor.getByRole('tab', { name: /^OS Characters/ }).click()
      const hint = keyEditor.getByText('Choose an underlined OS-mapped character key on Firmware to edit its OS layout.')
      await expectReachable(hint)
      await expectReadable(hint)
      await expect(hint.locator('.key-editor-mapped')).toHaveCSS('text-decoration-line', 'underline')
      expect(await hint.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      await keyEditor.getByRole('button', { name: 'Cancel' }).click()
      const key = page.getByRole('button', { name: '&kp E, layer 0', exact: true })
      await key.hover()
      await expect(page.locator('.legend-decode')).toHaveCount(0)
      await legend.getByRole('button', { name: 'Manage layers & rules', expanded: false }).click()
      const actions = legend.getByRole('columnheader', { name: 'Priority & actions' })
      const actionPosition = () => actions.evaluate(panel => {
        const { x, width } = panel.getBoundingClientRect()
        return { x, width }
      })
      const beforeEdit = await actionPosition()
      await pickHostCatalogGlyph(page, key, 'α Greek_alpha')
      await expect(pipeline.locator('.chrome-status')).toHaveText('Custom (export for OS) Changed')
      if (compactDesktop) {
        await expectSingleHeaderRow(page.locator('.chrome-lane'))
        await expectReachable(pipeline.locator('.chrome-status'))
      }
      await expectReadable(pipeline.locator('.chrome-status'))
      await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled()

      const disclosure = 'Custom OS layout is saved in this browser only (.keymap unchanged). Use Host → Export (Linux / Windows / macOS) and install it in your OS to type these characters.'
      const cue = pipeline.locator('.layout-cue')
      await expect(cue).toHaveText(disclosure)
      expect(await actionPosition()).toEqual(beforeEdit)
      await expectReachable(cue)
      await expectReadable(cue)
      const profile = pipeline.getByRole('button', { name: /^Profile English: .+ · Custom · browser-local$/ })
      await expectAccessibleTarget(profile)
      await expect(profile).toHaveText('System 2')
      expect(await profile.locator('.trigger-label').evaluate(label => label.scrollWidth <= label.clientWidth)).toBe(true)
      expect((await contrast(profile.locator('.custom-dot'), 'backgroundColor')).ratio).toBeGreaterThanOrEqual(3)
      await profile.click()
      await expect(pipeline.locator('.profile-orientation')).toContainText('System 2 — Custom · browser-local')
      const guide = pipeline.getByText('Select the profile first, then use Host → Export for Linux (.xkb), Windows (.klc) or macOS (.keylayout).')
      await expectReachable(guide)
      await expectReadable(guide)
      await page.keyboard.press('Escape')
      await expect(profile).toBeFocused()
      for (const os of ['Linux', 'Windows', 'macOS']) {
        const install = pipeline.getByRole('button', { name: `Install host layout on ${os}`, exact: true })
        await expectAccessibleTarget(install)
        await install.click()
        const dialog = page.getByRole('dialog', { name: `Install on ${os}` })
        await expect(dialog).toBeInViewport({ ratio: 1 })
        await dialog.getByRole('button', { name: 'Close', exact: true }).click()
      }
      await legend.getByRole('button', { name: 'Manage layers & rules', expanded: true }).click()
      await expect(pipeline.locator('.profile-note .layout-cue')).toHaveText(disclosure)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width)
      if (compactDesktop) {
        await page.setViewportSize({ ...viewport, width: 1440 })
        await expect(icons).toHaveCount(0)
        await page.setViewportSize({ ...viewport, width: 1441 })
        await expect(icons).toHaveCount(3)
      }
    })

    test(`difference marks stay on the keyboard stage · ${theme} ${viewport.width}x${viewport.height}`, async ({ page }, info) => {
      await page.setViewportSize(viewport)
      await page.addInitScript(() => localStorage.setItem('coachTourDone', '1'))
      await page.goto('/')
      await expect(page.getByTestId('source-menu-trigger')).toHaveAccessibleName('Start with layout: Corne')
      if (theme === 'light') await page.getByRole('button', { name: 'Color theme: Dark' }).click()
      const host = page.getByRole('group', { name: 'What the OS types' })
      const add = host.getByRole('button', { name: 'Add language', exact: true })
      await add.click()
      await host.getByRole('option', { name: 'German', exact: true }).click()
      await expect(page.locator('.align-key .compared')).toHaveText('EN ↔ DE')
      await expect(page.locator('.align-key .win')).toHaveCount(0)
      await add.click()
      await host.getByRole('option', { name: 'Ukrainian', exact: true }).click()
      await expect(host.getByRole('button', { name: 'Stack languages' })).toBeEnabled()
      await host.getByRole('button', { name: 'Profile English: System · OS built-in', exact: true }).click()
      await host.getByRole('menu', { name: 'Profile English', exact: true })
        .getByRole('menuitem', { name: 'Import layout…', exact: true }).click()
      const profileImport = host.getByRole('dialog', { name: 'Import layout', exact: true })
      await profileImport.getByRole('textbox', { name: 'Layout text' }).fill(`
        xkb_symbols "altgr-test" {
          key <AD01> { [ q, Q, section ] };
          key <AD03> { [ e, E, cent ] };
        };
      `)
      await expect(profileImport.getByRole('status')).toContainText('Detected Linux XKB')
      await profileImport.getByRole('button', { name: 'Import', exact: true }).click()
      await expect(profileImport).toHaveCount(0)
      const differences = page.getByRole('button', { name: 'Highlight symbol differences' })
      if (await differences.getAttribute('aria-pressed') === 'false') await differences.click()

      const marks = page.locator('.keyboard-stage').getByRole('region', { name: 'Symbol difference marks' })
      const explanations = marks.getByRole('button', { name: 'Explanations', exact: true })
      await expect(marks).toBeVisible()
      await expect(marks.locator('.compared')).toHaveText('EN ↔ UK')
      const gap = await marks.evaluate(el => {
        const fit = el.parentElement!.querySelector('.keyboard-fit')!
        return fit.getBoundingClientRect().top - el.getBoundingClientRect().bottom
      })
      expect(gap).toBeCloseTo(6, 1)
      if (viewport.width <= 480) {
        await expect(marks).toHaveCSS('top', 'auto')
        const column = page.locator('.keyboard-column')
        await column.evaluate(el => { el.scrollLeft = el.scrollWidth })
        expect(await marks.evaluate(el => el.getBoundingClientRect().left)).toBe(8)
        await column.evaluate(el => { el.scrollLeft = 0 })
        await expect(marks.locator('.samples')).toBeHidden()
        await explanations.click()
      } else {
        const tops = await marks.locator('.sample').evaluateAll(items => items.map(el => el.getBoundingClientRect().top))
        expect(new Set(tops).size).toBe(1)
      }
      await expect(page.locator('.chrome-lane .align-key')).toHaveCount(0)
      for (const mini of await marks.locator('.mini-keycap').all()) {
        await expect(mini).toHaveCSS('width', '28px')
        await expect(mini).toHaveCSS('height', '28px')
      }
      await expect(marks.locator('.moved')).toHaveCSS('border-bottom-style', 'dashed')
      await expect(marks.locator('.basic')).toHaveCSS('background-image', /repeating-linear-gradient/)
      await expect(marks.locator('.win')).toHaveCSS('border-top-style', 'solid')
      const positionMark = page.locator('.keyboard-stage .layer-slot.symbol-moved').first()
      const basicMark = page.locator('.keyboard-stage .layer-slot.symbol-basic').first()
      const windowsMark = page.locator('.keyboard-stage .layer-slot.altgr-conflict').first()
      await expect(basicMark).toHaveCSS('background-image', /repeating-linear-gradient\(45deg/)
      await expect(basicMark).toHaveCSS('box-shadow', /-3px| -5px/)
      await expect(windowsMark).toHaveCSS('box-shadow', /0px 0px 0px 2px inset/)
      await expect.poll(() => positionMark.evaluate(slot => {
        const style = getComputedStyle(slot, '::before')
        return [style.content, style.borderBottomStyle, style.pointerEvents]
      })).toEqual(['"●"', 'dashed', 'none'])
      await expect.poll(() => windowsMark.evaluate(slot => {
        const style = getComputedStyle(slot, '::after')
        const font = parseFloat(style.fontSize)
        const right = parseFloat(style.right)
        const top = parseFloat(style.top)
        return {
          glyph: style.content,
          pointerEvents: style.pointerEvents,
          inside: right >= 0 && top >= 0 && top + font <= slot.clientHeight,
          gutter: right + parseFloat(style.width) <= parseFloat(getComputedStyle(slot).paddingRight)
        }
      })).toEqual({ glyph: '"!"', pointerEvents: 'none', inside: true, gutter: true })
      await page.screenshot({ path: info.outputPath('keyboard-difference-marks.png') })
      if (viewport.width > 480) {
        await expectReachable(explanations)
        await explanations.press('Enter')
      }
      await expect(explanations).toHaveAttribute('aria-expanded', 'true')
      await expect(marks.getByText(/paired Windows layout keeps/)).toBeVisible()
      await explanations.click()
      await expect(explanations).toHaveAttribute('aria-expanded', 'false')
      await differences.click()
      await expect(marks).toHaveCount(0)
    })

    test(`layer delete confirmation escapes the legend scroller · ${theme} ${viewport.width}x${viewport.height}`, async ({ page }, info) => {
      await page.setViewportSize(viewport)
      await page.addInitScript(() => localStorage.setItem('coachTourDone', '1'))
      await page.goto('/')
      await expect(page.getByTestId('source-menu-trigger')).toHaveAccessibleName('Start with layout: Corne')
      if (theme === 'light') await page.getByRole('button', { name: 'Color theme: Dark' }).click()
      const legend = page.getByRole('region', { name: 'Layer', exact: true })
      await legend.getByRole('button', { name: 'Manage layers & rules', expanded: false }).click()
      const remove = legend.getByRole('button', { name: /^Delete layer / }).last()
      await remove.click()
      const confirmation = page.getByRole('alertdialog', { name: 'Delete layer', exact: true })
      const confirm = confirmation.getByRole('button', { name: 'Delete', exact: true })
      await expect(confirm).toBeFocused()
      // Measure before scrolling or focusing the confirmation can hide the regression.
      const painted = await confirm.evaluate(button => {
        const rect = button.getBoundingClientRect()
        return button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
      })
      expect(painted, 'auto-focused Delete must be painted, not clipped below the scrollport').toBe(true)
      await expectReachable(confirm)
      await expectReachable(confirmation.getByRole('button', { name: 'Cancel', exact: true }))
      await page.screenshot({ path: info.outputPath('legend-delete-confirmation.png') })
      await page.keyboard.press('Escape')
      await expect(confirmation).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled()
    })
  }
}
