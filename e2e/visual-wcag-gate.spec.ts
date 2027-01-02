import { mkdir, writeFile } from 'node:fs/promises'
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import { parseDtsKeymap, parseKeymap } from '../packages/keymap-core/dist/index.js'
import { HEAD_SHA, REPO_FULL_NAME, installGithubMocks } from './github-mock'
import { openSource, skipCoachAndOpenEditor } from './helpers'

const TARGET_SIZE = 24
const FONT_FLOOR = 11
const UI_CONTRAST = 3
const TEXT_CONTRAST = 4.5
const encoderKeymap = parseKeymap(parseDtsKeymap(`
  / {
    conditional_layers {
      compatible = "zmk,conditional-layers";
      tri_layer {
        if-layers = <1 2>;
        then-layer = <3>;
      };
    };
    keymap {
      compatible = "zmk,keymap";
      base {
        bindings = <&kp Q &kp E &mo 1 &mo 2 &mo 3>;
        sensor-bindings = <&inc_dec_kp C_VOL_UP E>;
      };
      raise {
        bindings = <&kp N1 &trans &trans &trans &trans>;
        sensor-bindings = <&inc_dec_kp C_MUTE C_VOL_DN>;
      };
      adjust { bindings = <&kp N2 &trans &trans &trans &trans>; };
      extra { bindings = <&kp N3 &trans &trans &trans &trans>; };
    };
  };
`))

test.use({ reducedMotion: 'reduce', deviceScaleFactor: 1, serviceWorkers: 'block' })

async function capture(page: Page, directory: string, name: string) {
  await page.evaluate(() => document.fonts.ready)
  let previous: Buffer | undefined
  await expect.poll(async () => {
    const current = await page.screenshot({ animations: 'disabled', caret: 'hide', scale: 'css' })
    const settled = previous?.equals(current)
    previous = current
    return settled
  }, { message: `${name} capture should settle after layout and scrolling` }).toBe(true)
  const output = `test-results/visual-wcag-gate/${directory}`
  await mkdir(output, { recursive: true })
  await writeFile(`${output}/${name}.png`, previous!)
}

async function audit(surface: Locator, state: string, info: TestInfo, textOnly = false) {
  const result = await surface.evaluate((root, limits) => {
    type Color = [r: number, g: number, b: number, alpha: number]
    const transparent: Color = [0, 0, 0, 0]
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const context = canvas.getContext('2d', { willReadFrequently: true })!
    const colors = new Map<string, Color>()
    const styles = new Map<Element, CSSStyleDeclaration>()
    const css = (element: Element) => {
      if (!styles.has(element)) styles.set(element, getComputedStyle(element))
      return styles.get(element)!
    }
    const color = (value: string): Color => {
      if (!colors.has(value)) {
        context.clearRect(0, 0, 1, 1)
        context.fillStyle = value
        context.fillRect(0, 0, 1, 1)
        const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data
        colors.set(value, [r / 255, g / 255, b / 255, a / 255])
      }
      return colors.get(value)!
    }
    function over(ink: Color, fill: Color): Color {
      const alpha = ink[3] + fill[3] * (1 - ink[3])
      const channel = (i: 0 | 1 | 2) => (ink[i] * ink[3] + fill[i] * fill[3] * (1 - ink[3])) / alpha
      return alpha === 0 ? transparent : [channel(0), channel(1), channel(2), alpha]
    }
    const opacity = (value: Color, multiplier: number): Color =>
      [value[0], value[1], value[2], value[3] * multiplier]

    // Compose inside each ancestor's opacity group, then over its parent's paint.
    // Transparent backgrounds therefore use the actual surface behind them.
    function painted(element: Element, foreground: Color, outside = false): Color {
      let paint = foreground
      let ancestor = outside ? element.parentElement : element
      if (outside) paint = opacity(paint, Number(css(element).opacity))
      for (; ancestor; ancestor = ancestor.parentElement) {
        const style = css(ancestor)
        paint = opacity(over(paint, color(style.backgroundColor)), Number(style.opacity))
      }
      return over(paint, color('Canvas'))
    }

    function luminance(value: Color) {
      const [r, g, b] = value.slice(0, 3).map(channel =>
        channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    function contrast(ink: Color, fill: Color) {
      const a = luminance(ink)
      const b = luminance(fill)
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
    }

    const controls = 'button, .drag-handle[draggable="true"], a[href], input:not([type="hidden"]), select, textarea, summary, ' +
      '[role="button"], [role="tab"], [role="link"], [role="checkbox"], [role="switch"], ' +
      '[role="radio"], [role="option"], [role^="menuitem"], [contenteditable="true"], [tabindex]:not([tabindex="-1"])'
    const inactive = ':disabled, [aria-disabled="true"], [inert]'
    const visible = (el: Element) =>
      el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
      !el.closest('.sr-only, .visually-hidden')
    const describe = (el: Element, text?: string) => {
      const label = text || el.getAttribute('aria-label') || el.getAttribute('title') ||
        (el instanceof HTMLInputElement && el.labels?.[0]?.textContent) || el.textContent
      const selector = el.classList.value.split(/\s+/).filter(name => name && !/^(?:svelte-|s-[\w-]{11,}$)/.test(name)).join('.')
      return `${el.localName}${selector ? '.' + selector : ''} "${label?.replace(/\s+/g, ' ').trim().slice(0, 90) ?? ''}"`
    }
    const minimumRatio = { text: 21, ui: 21 }
    const violations = {
      textContrast: new Set<string>(), uiContrast: new Set<string>(), targetSize: new Set<string>(),
      fontSize: new Set<string>(), aria: new Set<string>(), focus: new Set<string>()
    }
    const coverage = { text: 0, activeText: 0, targets: 0, aria: 0, ui: 0, focus: 0 }
    const all = [root, ...root.querySelectorAll('*')]
    const ids = new Map<string, number>()
    for (const element of document.querySelectorAll('[id]')) ids.set(element.id, (ids.get(element.id) ?? 0) + 1)

    function checkText(el: Element, text: string, style = css(el)) {
      const size = parseFloat(style.fontSize)
      const label = describe(el, text)
      coverage.text++
      const badge = el.matches('.keyboard-canvas .layer-slot[aria-label^="&mo "] .zmk-row :is(.zmk-beh, .code)')
      if (badge) {
        // Canvas legends scale with the board. Only these two tokens use the row as their reference.
        const row = el.closest('.zmk-row')!
        const expected = parseFloat(css(row).fontSize) * (el.matches('.zmk-beh') ? 0.91 : 1)
        if (Math.abs(size - expected) > 0.05) violations.fontSize.add(`${label}: ${size}px vs ${expected}px`)
        if (color(style.color)[3] !== 1) violations.textContrast.add(`${label}: translucent ink`)
        for (let parent: Element | null = el; parent; parent = parent.parentElement) {
          if (css(parent).opacity !== '1') violations.textContrast.add(`${label}: translucent label or ancestor`)
        }
      } else if (size < limits.font) violations.fontSize.add(`${label}: ${size}px`)
      if (el.closest(inactive)) return
      coverage.activeText++
      const large = size >= 24 || (size >= 56 / 3 && Number(style.fontWeight) >= 700)
      const minimum = large && !badge ? limits.ui : limits.text
      const ratio = contrast(painted(el, color(style.color)), painted(el, transparent))
      minimumRatio.text = Math.min(minimumRatio.text, ratio)
      if (ratio < minimum) violations.textContrast.add(`${label}: ${ratio.toFixed(2)}:1 < ${minimum}:1`)
    }

    function checkUI(ratio: number, label: string) {
      minimumRatio.ui = Math.min(minimumRatio.ui, ratio)
      coverage.ui++
      if (ratio < limits.ui) violations.uiContrast.add(`${label}: ${ratio.toFixed(2)}:1 < ${limits.ui}:1`)
    }

    for (const el of all) {
      if (el.closest('svg') || !visible(el)) continue
      for (const node of el.childNodes) {
        if (node instanceof Text && node.data.trim()) {
          const range = document.createRange()
          range.selectNodeContents(node)
          if ([...range.getClientRects()].some(rect => rect.width > 0 && rect.height > 0)) checkText(el, node.data.trim())
        }
      }
      if (el instanceof HTMLInputElement && !['checkbox', 'radio', 'hidden', 'color', 'range'].includes(el.type)) {
        if (el.value) checkText(el, el.value)
        else if (el.placeholder) checkText(el, el.placeholder, getComputedStyle(el, '::placeholder'))
      }
      if (el instanceof HTMLSelectElement && el.selectedOptions[0]?.text) checkText(el, el.selectedOptions[0].text)
      if (limits.textOnly) continue

      if (el.matches('tr.highlighted')) {
        const outline = css(el).outlineStyle === 'solid' ? color(css(el).outlineColor) : transparent
        checkUI(contrast(painted(el, outline), painted(el, transparent)), `Preview edge ${describe(el)}`)
      }

      if (el.matches('.mini-keycap')) {
        const style = css(el)
        const edge = el.matches('.win') ? style.borderTopColor : style.borderBottomColor
        checkUI(contrast(painted(el, color(edge)), painted(el, transparent)), `Mark ${describe(el)}`)
      }

      for (const attribute of [
        'aria-expanded', 'aria-pressed', 'aria-controls', 'aria-describedby', 'aria-labelledby',
        'aria-owns', 'aria-activedescendant', 'aria-details', 'aria-errormessage'
      ]) {
        const value = el.getAttribute(attribute)
        if (value === null) continue
        coverage.aria++
        const valid = attribute === 'aria-expanded' ? ['true', 'false', 'undefined']
          : attribute === 'aria-pressed' ? ['true', 'false', 'mixed', 'undefined'] : null
        if (valid ? !valid.includes(value) : !value.trim() || value.trim().split(/\s+/).some(id => ids.get(id) !== 1)) {
          violations.aria.add(`${describe(el)}: ${attribute}="${value}"`)
        }
      }

      if (!el.matches(controls) || el.closest(inactive)) continue
      coverage.targets++
      const boxes = [el.getBoundingClientRect()]
      // Native checkbox/radio labels activate their control and contribute real hit area.
      if (el instanceof HTMLInputElement && ['radio', 'checkbox'].includes(el.type)) {
        for (const label of el.labels ?? []) if (visible(label)) boxes.push(label.getBoundingClientRect())
      }
      if (!boxes.some(box => box.width >= limits.target && box.height >= limits.target)) {
        const sizes = boxes.map(box => `${box.width.toFixed(2)}×${box.height.toFixed(2)}px`)
        violations.targetSize.add(`${describe(el)}: ${sizes.join(' or ')}`)
      }

      const style = css(el)
      if (el.matches('select, textarea, input:not([type="checkbox"], [type="radio"], [type="range"], [type="color"])')) {
        const outside = painted(el, transparent, true)
        const fill = painted(el, transparent)
        const border = color(style.borderTopColor)
        const edge = parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle !== 'none'
          ? painted(el, border, !style.backgroundClip.startsWith('border-box')) : fill
        checkUI(Math.max(contrast(fill, outside), contrast(edge, outside)), `Field boundary ${describe(el)}`)
      }
      if (el.matches('#inspector button, .display-combinations-panel button[aria-pressed], .color-dialog button, .os-characters button, .key-editor-modes button, .chrome-draft .restore-draft, .chrome-draft .discard-changes')) {
        const edge = color(style.borderTopColor)
        checkUI(contrast(painted(el, edge), painted(el, transparent, true)), 'Control edge ' + describe(el))
        if (!el.getAttribute('aria-label') && !el.textContent?.trim()) violations.aria.add(describe(el))
      }

      if (el.matches('[data-host-edit].diff[aria-pressed="true"]')) {
        // Split shadow layers without splitting the channels inside rgb()/rgba().
        const inset = style.boxShadow.split(/,(?![^()]*\))/).find(layer => /\binset\b/.test(layer))
        const ring = inset?.match(/rgba?\([^)]+\)/)?.[0]
        const ink = ring ? color(ring) : transparent
        checkUI(contrast(painted(el, ink), painted(el, transparent)), 'Selected modified level ring ' + describe(el))
      }

      if (el.matches('.layer-switch')) {
        const border = color(style.borderTopColor)
        checkUI(contrast(painted(el, border), painted(el, transparent)), `Eye border inside ${describe(el)}`)
        checkUI(contrast(painted(el, border), painted(el, transparent, true)), `Eye border outside ${describe(el)}`)
      }

      // An icon-only control needs its graphic to identify the action. SVG text
      // embedded in the Sharp MiP illustrations belongs to the artwork.
      if (!el.textContent?.trim() || el.matches('.layer-switch, .fold-details')) {
        for (const shape of el.querySelectorAll('svg :is(path, line, polyline, polygon, rect, circle, use)')) {
          if (!visible(shape)) continue
          const icon = css(shape)
          for (const [ink, alpha] of [[icon.fill, icon.fillOpacity], [icon.stroke, icon.strokeOpacity]]) {
            if (ink === 'none') continue
            const ratio = contrast(painted(shape, opacity(color(ink), Number(alpha))), painted(shape, transparent))
            checkUI(ratio, `Icon ${describe(el)}`)
          }
        }
      }
      const focused = el.matches(':focus-visible')
      if (focused || el.matches('.key-editor-choice.active')) {
        if (focused) coverage.focus++
        if (focused && el.closest('.host-legend-strip') &&
          (style.outlineWidth !== '2px' || style.outlineStyle !== 'solid' ||
            color(style.outlineColor).some((value, i) => value !== color(style.getPropertyValue('--accent'))[i]))) {
          violations.focus.add(`Expected 2px solid accent focus on ${describe(el)}`)
        }
        if (style.outlineStyle === 'auto') {
          const indicator = focused ? 'focus' : 'selection'
          violations.focus.add(`Missing authored ${indicator} style on ${describe(el)} (outline-style: auto)`)
        } else if (['none', 'hidden'].includes(style.outlineStyle) || parseFloat(style.outlineWidth) === 0) {
          violations.focus.add(`Missing ${focused ? 'focus' : 'selection'} outline on ${describe(el)}`)
        } else {
          const outside = parseFloat(style.outlineOffset) >= 0
          const ratio = contrast(painted(el, color(style.outlineColor), outside), painted(el, transparent, outside))
          checkUI(ratio, `${focused ? 'Focus' : 'Selection'} outline ${describe(el)}`)
        }
      }
    }

    return {
      minimumRatio, coverage,
      violations: Object.fromEntries(Object.entries(violations).map(([name, issues]) => [name, [...issues].sort()]))
    }
  }, { target: TARGET_SIZE, font: FONT_FLOOR, ui: UI_CONTRAST, text: TEXT_CONTRAST, textOnly })

  await info.attach(state, { body: JSON.stringify(result, null, 2), contentType: 'application/json' })
  expect(result.coverage.activeText, `${state} active text samples`).toBeGreaterThan(0)
  if (!textOnly) expect(result.coverage.targets, `${state} active targets`).toBeGreaterThan(0)
  for (const [kind, violations] of Object.entries(result.violations)) {
    expect.soft(violations, `${state} · ${kind}`).toEqual([])
  }
}

async function noPageOverflow(page: Page, state: string) {
  const layout = await page.evaluate(() => {
    const root = document.documentElement
    const viewport = { width: root.clientWidth, height: root.clientHeight }
    const dialog = 'dialog, [role="dialog"]'
    const sensorColumn = '.keyboard-column.with-sensors'

    function ownerWidths(element: Element) {
      const readWidths = () => ({ scrollWidth: element.scrollWidth, clientWidth: element.clientWidth })
      const stage = element.matches(sensorColumn) ? element.querySelector<HTMLElement>(':scope > .keyboard-stage') : null
      const stageMinimum = stage ? parseFloat(getComputedStyle(stage).minWidth) || 0 : 0
      if (!stage || stageMinimum <= element.clientWidth ||
        !['auto', 'scroll'].includes(getComputedStyle(element).overflowX)) return readWidths()

      // The sensor column also provides the narrow board's horizontal scrollport.
      // Measure with just the stage's intentional minimum width removed so it cannot mask other overflow.
      const style = stage.getAttribute('style')
      const scrollPositions = [element, stage].map(node => ({ node, left: node.scrollLeft, top: node.scrollTop }))
      try {
        stage.style.setProperty('min-width', '0', 'important')
        return readWidths()
      } finally {
        if (style === null) stage.removeAttribute('style')
        else stage.setAttribute('style', style)
        for (const { node, left, top } of scrollPositions) node.scrollTo({ left, top, behavior: 'instant' })
      }
    }

    // The narrow keyboard stage has its own horizontal scrollport.
    const owners = document.querySelectorAll(
      `.app-top, .legend-scroll, .assemblies, ${sensorColumn}, ${dialog}, ` +
      '.modal-wrapper > .modal-content, .modal-wrapper > .modal-content > *, .modal-content .key-editor-body, .key-editor-main.paper'
    )
    const horizontalOverflow: string[] = []
    const outsideViewport: string[] = []
    for (const element of owners) {
      if (!element.checkVisibility({ visibilityProperty: true })) continue
      const label = element.classList[0] ? `.${element.classList[0]}` : element.localName
      const { scrollWidth, clientWidth } = ownerWidths(element)
      if (scrollWidth > clientWidth) {
        horizontalOverflow.push(`${label}: ${scrollWidth}px > ${clientWidth}px`)
      }
      const wrapper = element.closest(dialog)
      if (wrapper && getComputedStyle(wrapper).position === 'fixed') {
        const { top, right, bottom, left } = element.getBoundingClientRect()
        if (top < 0 || left < 0 || bottom > viewport.height || right > viewport.width) {
          outsideViewport.push(`${label}: (${left}, ${top})–(${right}, ${bottom})`)
        }
      }
    }
    return { viewport, pageWidth: Math.max(root.scrollWidth, document.body.scrollWidth), horizontalOverflow, outsideViewport }
  })
  expect.soft(layout.pageWidth, `${state} page width`).toBeLessThanOrEqual(layout.viewport.width)
  expect.soft(layout.horizontalOverflow, `${state} owning container width`).toEqual([])
  expect.soft(layout.outsideViewport, `${state} fixed dialog bounds in ${layout.viewport.width}×${layout.viewport.height}`).toEqual([])
}

async function focusWithKeyboard(page: Page, control: Locator) {
  await page.keyboard.press('Tab')
  await control.focus()
  await expect(control).toBeFocused()
  expect(await control.evaluate(element => element.matches(':focus-visible'))).toBe(true)
}

async function enableDifferences(page: Page, host: Locator, info: TestInfo) {
  await host.getByRole('button', { name: 'Add language', exact: true }).click()
  await host.getByRole('option', { name: 'Ukrainian', exact: true }).click()
  await host.getByRole('button', { name: 'Profile English: System · OS built-in', exact: true }).click()
  await host.getByRole('menu', { name: 'Profile English', exact: true })
    .getByRole('menuitem', { name: 'Import layout…', exact: true }).click()
  const profile = host.getByRole('dialog', { name: 'Import layout', exact: true })
  await profile.getByRole('textbox', { name: 'Layout text' }).fill(`
    xkb_symbols "alternative" { key <AD01> { [ a, A ] }; };
    xkb_symbols "visual-gate" {
      key <AD01> { [ q, Q, section ] };
      key <AD03> { [ e, E, cent ] };
    };
  `)
  await expect(profile.getByRole('status')).toContainText('Detected Linux XKB')
  const section = profile.getByRole('combobox', { name: 'XKB section' })
  await focusWithKeyboard(page, section)
  await section.selectOption('visual-gate')
  await audit(profile, 'Import layout preview', info)
  await noPageOverflow(page, 'Import layout preview')
  await profile.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(profile).toBeHidden()

  const differences = page.getByRole('button', { name: 'Highlight symbol differences' })
  await expect(differences).toBeEnabled()
  if (await differences.getAttribute('aria-pressed') === 'false') await differences.click()
  await expect(differences).toHaveAttribute('aria-pressed', 'true')
}

async function loadMockBoard(page: Page) {
  await openSource(page, 'GitHub')
  const files = page.getByLabel('Keymap file', { exact: true })
  await files.selectOption('config/gate.keymap')
  await expect(page.getByTestId('source-menu-trigger')).toHaveAccessibleName(`${REPO_FULL_NAME} · main`)
}

async function checkConditionalPreview(page: Page, layer: Locator, dock: Locator, info: TestInfo) {
  const pills = layer.locator('.layer-switch')
  for (const index of [1, 2, 3]) {
    const pill = pills.nth(index)
    if (await pill.getAttribute('aria-pressed') === 'false') await pill.click()
  }
  await expect(dock.locator('.sensor-row[data-layer="3"]')).toBeVisible()
  const slot = page.getByRole('button', { name: '&kp N3, layer 3', exact: true })
  const activators = page.locator('.layer-slot[aria-label^="&mo "] .zmk-row.legend-hit')
  const highlighted = layer.locator('.layer-switch.highlighted .layer-index')
  const rows = layer.locator('tr.highlighted .layer-index')
  const indices = ['L1', 'L2', 'L3']
  const expectPreview = async () => {
    await expect(activators.locator('.code')).toHaveText(indices)
    await expect(highlighted).toHaveText(indices)
    await expect(dock.locator('.sensor-row.highlighted')).toHaveCount(0)
  }

  await slot.hover()
  await expectPreview()
  await page.mouse.move(0, 0)
  await expect(activators).toHaveCount(0)
  await expect(highlighted).toHaveCount(0)

  const manage = layer.getByRole('button', { name: 'Manage layers & rules' })
  await manage.click()
  await expect(layer.locator('tr.when-then[data-layer="3"]')).toBeVisible()
  const geometry = () => layer.locator('.layer-switch, tr[data-layer]').evaluateAll(items =>
    items.map(item => {
      const { x, y, width, height } = item.getBoundingClientRect()
      return [x + scrollX, y + scrollY, width, height]
    }))
  const before = await geometry()
  await slot.hover()
  await expectPreview()
  await expect(rows).toHaveText(indices)
  await expect(layer.locator('tr.when-peer .layer-index')).toHaveText(['L1', 'L2'])
  expect(await geometry()).toEqual(before)
  await audit(layer, 'Conditional layer preview', info)
  await noPageOverflow(page, 'Conditional layer preview')

  await page.mouse.move(0, 0)
  await expect(rows).toHaveCount(0)
  await focusWithKeyboard(page, slot)
  await expectPreview()
  await expect(rows).toHaveText(indices)
  await slot.blur()
  await expect(activators).toHaveCount(0)
  await expect(layer.locator('.highlighted, .when-peer')).toHaveCount(0)

  const lower = pills.nth(1)
  await lower.click()
  await expect(lower).toHaveAttribute('aria-pressed', 'false')
  await slot.hover()
  await expectPreview()
  await expect(layer.locator('tr.off.highlighted[data-layer="1"]')).toBeVisible()
  await audit(layer, 'Conditional preview with hidden activation layer', info)
  await lower.click()
  await expect(lower).toHaveAttribute('aria-pressed', 'true')

  const colors = layer.getByRole('button', { name: 'Layer colors' })
  await colors.click()
  await expect(colors).toHaveAttribute('aria-pressed', 'true')
  await slot.hover()
  await expectPreview()
  await expect(layer.locator('.layer-switch.toned.highlighted .layer-index')).toHaveText(indices)
  await expect(rows).toHaveText(indices)
  await audit(layer, 'Conditional preview with layer colors', info)
  await colors.click()
  await expect(colors).toHaveAttribute('aria-pressed', 'false')
  await manage.click()
  await page.mouse.move(0, 0)
  await expect(activators).toHaveCount(0)
  await expect(highlighted).toHaveCount(0)
}

async function expectPinnedFooter(panel: Locator, feedback: Locator) {
  const gallery = panel.locator((panel.page().viewportSize()?.width ?? 960) >= 960 ? '.lookbook-content' : '.display-workspace')
  const footer = panel.locator('.display-footer')
  const cancel = footer.getByRole('button', { name: 'Cancel', exact: true })
  const stage = footer.getByRole('button', { name: 'Stage display config' })
  for (const edge of ['top', 'bottom'] as const) {
    const scrollTop = await gallery.evaluate((el, edge) => {
      el.scrollTop = edge === 'top' ? 0 : el.scrollHeight
      return el.scrollTop
    }, edge)
    if (edge === 'bottom') expect(scrollTop).toBeGreaterThan(0)
    await expect(feedback).toBeInViewport({ ratio: 1 })
    await expect(cancel).toBeInViewport({ ratio: 1 })
    await expect(stage).toBeInViewport({ ratio: 1 })
    await cancel.click({ trial: true })
    for (const action of await footer.getByRole('button', { disabled: false }).all()) {
      await expect(action).toBeInViewport({ ratio: 1 })
      await action.click({ trial: true })
    }
    expect(await gallery.evaluate(el => el.scrollTop)).toBe(scrollTop)
  }
}

async function checkExplanations(page: Page, marks: Locator, directory: string, info: TestInfo) {
  const explanations = marks.getByRole('button', { name: 'Explanations', exact: true })
  const chevron = explanations.locator('svg.chevron')
  const sample = marks.locator('.mini-keycap').first()
  const narrow = page.viewportSize()!.width <= 640

  async function expectDisclosureState(expanded: boolean) {
    await expect(explanations).toHaveAttribute('aria-expanded', String(expanded))
    await expect(chevron).toHaveCSS('transform', expanded ? 'matrix(-1, 0, 0, -1, 0, 0)' : 'none')
  }

  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.evaluate(() => document.fonts.ready)
  await explanations.scrollIntoViewIfNeeded()
  await expect(chevron).toHaveCSS('transition-property', 'transform')
  await expect(chevron).toHaveCSS('transition-duration', '0.15s')
  await expectDisclosureState(false)
  if (narrow) await expect(sample).toBeHidden()
  else await expect(sample).toBeVisible()
  await audit(marks, 'Symbol difference marks collapsed', info)

  const readAnchors = () => marks.evaluate(legend => [
    legend, legend.querySelector('.compared')!, legend.querySelector('.mark-details')!,
    legend.querySelector('.mini-keycap')!
  ].map(el => {
    const { x, y, width, height } = el.getBoundingClientRect()
    return width && height ? { x, y } : null
  }))

  const states = [await readAnchors()]
  await explanations.click()
  await expectDisclosureState(true)
  await expect(sample).toBeVisible()
  states.push(await readAnchors())
  await explanations.click()
  await expectDisclosureState(false)
  states.push(await readAnchors())

  await focusWithKeyboard(page, explanations)
  await explanations.press('Enter')
  await expectDisclosureState(true)
  await expect(explanations).toBeFocused()
  await expect(sample).toBeVisible()
  states.push(await readAnchors())
  await audit(marks, 'Symbol difference marks expanded with keyboard focus', info)
  await noPageOverflow(page, 'Symbol difference marks expanded')
  await capture(page, directory, '03a-symbol-difference-marks-expanded')
  await explanations.press('Enter')
  await expectDisclosureState(false)
  states.push(await readAnchors())
  await noPageOverflow(page, 'Symbol difference marks collapsed')
  await page.emulateMedia({ reducedMotion: 'reduce' })

  for (const [index, selector] of ['.align-key', '.compared', '.mark-details', '.mini-keycap'].entries()) {
    const anchors = states.flatMap(state => state[index] ?? [])
    expect(anchors).toHaveLength(narrow && index === 3 ? 2 : 5)
    for (const axis of ['x', 'y'] as const) {
      const positions = anchors.map(anchor => anchor[axis])
      expect(Math.max(...positions) - Math.min(...positions), `${selector} ${axis} positions: ${positions}`)
        .toBeLessThanOrEqual(0.5)
    }
  }
}

for (const theme of ['light', 'dark'] as const) {
  for (const viewport of [{ width: 390, height: 844 }, { width: 2560, height: 1080 }]) {
    const directory = `${theme}-${viewport.width}x${viewport.height}`
    test(`symbol difference disclosure WCAG gate · ${directory}`, async ({ page }, info) => {
      await page.setViewportSize(viewport)
      await page.emulateMedia({ colorScheme: theme })
      await page.addInitScript(scheme => localStorage.setItem('color-scheme-preference', scheme), theme)
      await skipCoachAndOpenEditor(page)
      await expect(page.locator('html')).toHaveAttribute('data-color-scheme', theme)
      await enableDifferences(page, page.getByRole('group', { name: 'What the OS types' }), info)
      const marks = page.getByRole('region', { name: 'Symbol difference marks' })
      await checkExplanations(page, marks, directory, info)
    })
  }

  for (const viewport of [{ width: 1280, height: 720 }, { width: 360, height: 640 }]) {
    const directory = `${theme}-${viewport.width}x${viewport.height}`
    test(`visual and WCAG gate · ${directory}`, async ({ page, context, baseURL }, info) => {
      await page.setViewportSize(viewport)
      await page.emulateMedia({ colorScheme: theme })
      await page.addInitScript(scheme => localStorage.setItem('color-scheme-preference', scheme), theme)
      const origin = new URL(baseURL!).origin
      await context.route(url => url.origin !== origin, route => route.abort('blockedbyclient'))
      await installGithubMocks(page, { paths: ['config/gate.keymap'] })
      await page.route(url => url.pathname.startsWith('/github/') && url.pathname.includes('/keyboard-files/'), route =>
        route.request().method() === 'GET' ? route.fulfill({ json: {
          info: {
            layouts: { default: { layout: Array.from({ length: 5 }, (_, x) => ({ x, y: 0, row: 0, col: x })) } },
            sensors: [{ label: 'Left encoder', compatible: 'alps,ec11' }]
          },
          keymap: encoderKeymap,
          headSha: HEAD_SHA,
          keymapPath: 'config/gate.keymap',
          ownershipMode: 'scoped',
          jsonChoiceRequired: false,
          displayConfig: {
            supported: true, driver: 'sharp_mip', confPath: 'config/gate.conf', slots: null,
            confLines: ['CONFIG_SHARP_MIP_DISPLAY_PRESET_BALLOON=y']
          }
        } }) : route.fallback())

      await skipCoachAndOpenEditor(page)
      await expect(page.locator('html')).toHaveAttribute('data-color-scheme', theme)
      await expect(page.getByTestId('source-menu-trigger')).toHaveAccessibleName('Start with layout: Corne')
      const toolbar = page.getByRole('group', { name: 'ZMK editor controls' })
      const layer = page.getByRole('region', { name: 'Layer', exact: true })
      const unfold = layer.getByRole('button', { name: 'Manage layers & rules', expanded: false })
      const fold = layer.getByRole('button', { name: 'Manage layers & rules', expanded: true })
      await expect(toolbar.getByText('ZMKee', { exact: true })).toBeVisible()
      await expect(unfold).toHaveAttribute('aria-expanded', 'false')
      await expect(unfold).toHaveAttribute('aria-controls', 'layer-details-area')
      await focusWithKeyboard(page, page.getByTestId('source-menu-trigger'))
      await audit(toolbar, 'ZMKee lane', info)
      const tools = page.getByRole('region', { name: 'Legend tools' })
      const host = tools.getByRole('group', { name: 'What the OS types' })
      await audit(host, 'Host pipeline', info)
      const pairs = host.getByRole('button', { name: /^Pairs:/ })
      await pairs.press('Enter')
      await audit(host.getByRole('group', { name: 'Saved layout pairs' }), 'Pairs', info)
      await noPageOverflow(page, 'Pairs')
      await page.keyboard.press('Escape')
      await expect(pairs).toBeFocused()
      await audit(layer, 'Layer folded', info)
      await audit(page.locator('.app-release'), 'Release label', info, true)
      for (const index of [1, 2]) {
        const row = page.getByRole('button', { name: `&mo ${index}, layer 0`, exact: true }).locator('.zmk-row')
        await expect(row.locator('.code')).toHaveText(`L${index}`)
        await expect(row.locator('.zmk-beh')).toHaveText('&mo')
        await audit(row, `Layer key badge for &mo ${index}`, info, true)
      }
      await noPageOverflow(page, 'Layer folded')
      await capture(page, directory, '01-layer-folded')

      const eye = layer.locator('.layer-switch').nth(1)
      await eye.press('Space')
      await expect(eye).toHaveAttribute('aria-pressed', 'false')
      await audit(layer, 'Layer hidden', info)
      await unfold.press('Enter')
      await expect(fold).toHaveAttribute('aria-expanded', 'true')
      await focusWithKeyboard(page, layer.locator('.drag-handle[draggable="true"]').first())
      await audit(layer, 'Muted row and drag handle', info)
      const colors = layer.getByRole('button', { name: 'Layer colors' })
      await colors.press('Space')
      await expect(colors).toHaveAttribute('aria-pressed', 'true')
      await expect(page.locator('.keyboard-stage .layer-slot.toned').first()).toBeVisible()
      await audit(layer, 'Layer colors on with hidden layer', info)
      await noPageOverflow(page, 'Layer colors on')
      await capture(page, directory, '01a-layer-colors')
      await colors.press('Space')
      await eye.press('Space')
      await expect(layer.getByRole('button', { name: 'Add conditional layer' })).toHaveCount(0)
      await layer.getByRole('button', { name: 'Add Layer', exact: true }).click()
      const addRule = layer.getByRole('button', { name: 'Add conditional layer' })
      await addRule.press('Enter')
      const held = layer.getByRole('group', { name: 'Conditional layers' }).locator('.when-chip:not(.then)')
      await expect(held.first()).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(addRule).toBeFocused()
      await addRule.press('Enter')
      await expect(held.first()).toBeFocused()
      await held.nth(0).press('Space')
      await held.nth(1).press('Space')
      await layer.locator('.when-chip.then').nth(2).press('Space')
      await audit(layer, 'Conditional layer choices', info)
      await layer.locator('.when-commit').press('Enter')
      await expect(addRule).toHaveCount(0)
      await expect(layer.locator('.when-note[role="status"]')).toContainText('No conditional pairs')
      await expect(layer.locator('.when-remove')).toBeFocused()
      await focusWithKeyboard(page, layer.locator('.when-remove').first())
      await audit(layer, 'Conditional rule removal', info)
      await toolbar.getByRole('button', { name: 'Undo', exact: true }).click()
      await expect(layer.locator('.when-remove')).toHaveCount(0)
      await layer.getByRole('button', { name: /^Delete layer / }).last().press('Enter')
      const confirmation = layer.getByRole('alertdialog', { name: 'Delete layer' })
      await expect(confirmation.locator('.confirm-delete')).toBeFocused()
      await audit(confirmation, 'Layer deletion', info)
      await page.keyboard.press('Escape')
      await expect(confirmation).toBeHidden()
      await toolbar.getByRole('button', { name: 'Undo', exact: true }).click()
      await enableDifferences(page, host, info)
      await audit(host, 'Host with two languages', info)
      await audit(layer, 'Layer unfolded', info)
      await noPageOverflow(page, 'Layer unfolded')
      await capture(page, directory, '02-layer-unfolded')
      await fold.click()

      const marks = page.getByRole('region', { name: 'Symbol difference marks' })
      await expect(marks.locator('.mini-keycap')).toHaveCount(3)
      await expect(marks.locator('.mini-keycap.moved')).toHaveCSS('border-bottom-style', 'dashed')
      await expect(marks.locator('.mini-keycap.basic')).toHaveCSS('background-image', /repeating-linear-gradient/)
      await expect(marks.locator('.mini-keycap.win')).toHaveCSS('border-top-style', 'solid')
      const realMarks = page.locator('.keyboard-stage')
      const positionMark = realMarks.locator('.layer-slot.symbol-moved').first()
      await expect(positionMark).toBeVisible()
      expect(await positionMark.evaluate(el => getComputedStyle(el, '::before').borderBottomStyle)).toBe('dashed')
      await expect(realMarks.locator('.layer-slot.symbol-basic').first()).toHaveCSS('background-image', /repeating-linear-gradient/)
      const conflictMark = realMarks.locator('.layer-slot.altgr-conflict').first()
      await expect(conflictMark).toHaveCSS('box-shadow', /inset/)
      expect(await conflictMark.evaluate(el => getComputedStyle(el, '::after').content)).toBe('"!"')
      await page.mouse.move(0, 0)
      if (viewport.width === 360) await expect(marks.locator('.samples')).toBeHidden()
      else await marks.locator('.mini-keycap.moved').scrollIntoViewIfNeeded()
      await expect(positionMark).toBeInViewport()
      await capture(page, directory, '03-symbol-difference-marks')
      await checkExplanations(page, marks, directory, info)

      await page.getByRole('button', { name: '&kp E, layer 0', exact: true }).click()
      const boardEditor = page.getByRole('dialog', { name: 'Edit key', exact: true })
      const osTab = boardEditor.getByRole('tab', { name: /^OS Characters/ })
      await boardEditor.getByRole('tab', { name: /^Firmware/ }).press('ArrowRight')
      await expect(osTab).toBeFocused()
      await expect(boardEditor.getByRole('region', { name: 'Host symbol catalog' })).toBeVisible()
      await audit(boardEditor, 'Board KeyEditor OS Characters', info)
      await noPageOverflow(page, 'OS Characters')
      await capture(page, directory, '03b-key-editor-os')
      const copy = boardEditor.locator('.adapt[data-from=en][data-level="0"]')
      await copy.press('Enter')
      const destination = boardEditor.locator('[data-host-edit][data-language=uk][data-level="0"]')
      await expect(destination).toBeFocused()
      await expect(destination).toHaveClass(/\bdiff\b/)
      await expect(destination).toHaveAttribute('aria-pressed', 'true')
      await expect(copy).toHaveCount(0)
      await audit(boardEditor, 'OS Characters after Adapt', info)
      await noPageOverflow(page, 'Adapt')
      await page.keyboard.press('Escape')
      await expect(boardEditor).toBeHidden()

      await loadMockBoard(page)
      const dock = page.getByRole('region', { name: 'Sensor bindings' })
      const turn = dock.getByRole('button', { name: /^CW C_VOL_UP/ })
      await expect(turn).toBeVisible()
      await checkConditionalPreview(page, layer, dock, info)
      await turn.scrollIntoViewIfNeeded()
      await focusWithKeyboard(page, turn)
      await audit(dock, 'Sensor bindings', info)
      await noPageOverflow(page, 'Sensor bindings')
      await capture(page, directory, '04-sensor-bindings')

      await turn.press('Enter')
      const editor = page.getByRole('dialog', { name: 'Edit encoder', exact: true })
      const encoderHeader = editor.locator('.key-editor-context')
      await expect(encoderHeader).toContainText(/Left encoder.*L0.*CW/)
      await expect(encoderHeader.locator('.binding')).toHaveText('&inc_dec_kp C_VOL_UP E')
      const encoderFirmware = editor.getByRole('tab', { name: /^Firmware/ })
      const encoderOS = editor.getByRole('tab', { name: /^OS Characters/ })
      await expect(encoderFirmware).toBeFocused()
      await expect(editor.getByRole('tab', { name: 'Consumer', exact: true })).toHaveAttribute('aria-selected', 'true')
      const selected = editor.locator('.key-editor-choice.active[title^="C_VOL_UP —"]')
      await expect(selected).toBeInViewport()
      await audit(editor, 'KeyEditor Consumer C_VOL_UP at rest', info)
      const filter = editor.getByPlaceholder('Filter values…')
      await focusWithKeyboard(page, filter)
      await audit(filter, 'KeyEditor filter keyboard focus', info)
      await noPageOverflow(page, 'KeyEditor')
      await capture(page, directory, '05-key-editor-consumer')
      await encoderFirmware.press('ArrowRight')
      await expect(encoderOS).toBeFocused()
      await expect(editor.locator('.os-characters .key-editor-mapped')).toHaveText('OS-mapped')
      await audit(editor, 'Encoder CW without OS levels', info)
      await noPageOverflow(page, 'Encoder CW without OS levels')
      await page.keyboard.press('Escape')
      await expect(turn).toBeFocused()

      const reverse = dock.getByRole('button', { name: /^CCW E / })
      await turn.press('Tab')
      await expect(reverse).toBeFocused()
      await reverse.press('Enter')
      await expect(encoderHeader).toContainText(/Left encoder.*L0.*CCW/)
      await expect(editor.locator('.key-editor-values .active.os-mapped')).toBeVisible()
      await audit(editor, 'Encoder CCW Firmware', info)
      await noPageOverflow(page, 'Encoder CCW Firmware')
      await encoderFirmware.press('ArrowRight')
      await expect(encoderOS).toBeFocused()
      await expect(editor.getByRole('region', { name: 'Host symbol catalog' })).toBeVisible()
      await expect(editor.locator('.os-characters')).toContainText('Affects every key that sends E')
      await audit(editor, 'Encoder CCW OS Characters', info)
      await noPageOverflow(page, 'Encoder CCW OS Characters')
      await capture(page, directory, '05a-encoder-os')
      await encoderOS.press('ArrowLeft')
      await expect(encoderFirmware).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(reverse).toBeFocused()

      const launcher = toolbar.getByRole('button', { name: 'Displays', exact: true })
      const editorModule = '/src/lib/editor.svelte.ts'
      await page.evaluate(async editorModule => {
        const { editor } = await import(editorModule)
        editor.hasPendingFirmwareRecovery = true
      }, editorModule)
      const recovery = toolbar.locator('.chrome-draft')
      const restore = recovery.getByRole('button', { name: 'Restore draft', exact: true })
      const discard = recovery.getByRole('button', { name: 'Discard changes', exact: true })
      await expect(restore).toBeEnabled()
      await expect(discard).toBeEnabled()
      await expect(toolbar.getByRole('button', { name: 'Commit', exact: true })).toBeDisabled()
      await focusWithKeyboard(page, restore)
      await audit(recovery, 'ZMKee recovery', info)
      await noPageOverflow(page, 'ZMKee recovery')
      await capture(page, directory, '05b-firmware-recovery')
      await discard.hover()
      expect(await discard.evaluate(el => el.matches('.chrome-draft .discard-changes:hover'))).toBe(true)
      await audit(discard, 'ZMKee recovery · Discard changes hover', info)
      await page.mouse.move(0, 0)
      await focusWithKeyboard(page, discard)
      await audit(discard, 'ZMKee recovery · Discard changes keyboard focus', info)
      await page.evaluate(async editorModule => {
        const { editor } = await import(editorModule)
        editor.hasPendingFirmwareRecovery = false
      }, editorModule)
      await launcher.press('Enter')
      const panel = page.getByRole('dialog', { name: 'Display combinations' })
      const footer = panel.locator('.display-footer')
      const stage = footer.getByRole('button', { name: 'Stage display config' })
      await expect(stage).toBeEnabled()
      if (viewport.width < 960) await panel.getByRole('button', { name: 'Tune', exact: true }).click()
      const overlay = panel.getByRole('checkbox', { name: /^RGB Control Overlay/ })
      await overlay.check()
      await expect(overlay).toBeChecked()
      await expect(overlay).toHaveAccessibleDescription(/adjust RGB lighting/)
      await focusWithKeyboard(page, footer.getByRole('button', { name: 'Cancel', exact: true }))
      await audit(panel, 'Display combinations', info)
      await noPageOverflow(page, 'Display combinations')
      await panel.locator('.lookbook-content, .display-workspace, .tune-dock').evaluateAll(nodes => nodes.forEach(el => { el.scrollTop = 0 }))
      await capture(page, directory, '06-display-combinations')
      const mip = panel.locator('.live-stage-box canvas[data-side=right]')
      await expect(panel.getByRole('button', { name: 'Play preview' })).toBeVisible()
      await mip.scrollIntoViewIfNeeded()
      await expect(mip).toBeInViewport({ ratio: 1 })
      await capture(page, directory, '06a-display-mip-preview')

      // The public staging action delegates to a synchronous editor callback.
      // Inject one failure there and let the application render its real feedback.
      const stageError = 'Synthetic companion config could not be staged.'
      await page.evaluate(async ({ editorModule, stageError }) => {
        const { editor } = await import(editorModule)
        const stage = editor.stageDisplayConfig
        editor.stageDisplayConfig = () => {
          editor.stageDisplayConfig = stage
          throw new Error(stageError)
        }
      }, { editorModule, stageError })
      await stage.click()
      const error = footer.getByRole('alert').filter({ hasText: stageError })
      await expectPinnedFooter(panel, error)
      await audit(footer, 'Display staging error', info)
      await noPageOverflow(page, 'Display staging error')
      await capture(page, directory, '07-display-staging-error')

      await stage.click()
      const success = footer.getByRole('status', { name: 'Display config staged' })
      await expectPinnedFooter(panel, success)
      await panel.getByRole('button', { name: 'Rotate 180°', exact: true }).click()
      const unstaged = footer.getByRole('status').filter({ hasText: /Unstaged changes/ })
      await expectPinnedFooter(panel, unstaged)
      await audit(footer, 'Display unstaged feedback', info)
      await noPageOverflow(page, 'Display unstaged feedback')
      await capture(page, directory, '08-display-unstaged')

      await page.evaluate(async editorModule => {
        const { editor } = await import(editorModule)
        editor.hasPendingFirmwareRecovery = true
      }, editorModule)
      const blocker = footer.getByRole('alert').filter({ hasText: /Firmware editing is blocked.*recovery/ })
      await expect(stage).toBeDisabled()
      await expectPinnedFooter(panel, blocker)
      await audit(footer, 'Display staging blocker', info)
      await noPageOverflow(page, 'Display staging blocker')
      await capture(page, directory, '09-display-staging-blocker')

      await page.evaluate(async editorModule => {
        const { editor } = await import(editorModule)
        editor.hasPendingFirmwareRecovery = false
      }, editorModule)
      await stage.click()
      await footer.getByRole('button', { name: 'Done', exact: true }).click()
      await expect(panel).toBeHidden()
      await expect(toolbar.getByRole('button', { name: 'Displays · Staged' })).toBeFocused()
      const publish = toolbar.locator('[data-variant="publish"].ready')
      await expect(publish).toBeEnabled()
      await audit(toolbar, 'ZMKee publish ready', info)
      await noPageOverflow(page, 'ZMKee publish ready')
      await capture(page, directory, '10-publish-ready')
      await publish.hover()
      await audit(publish, 'Publish ready hover', info)
    })
  }
}

for (const theme of ['light', 'dark'] as const) {
  for (const viewport of [{ width: 1280, height: 720 }, { width: 360, height: 640 }, { width: 640, height: 360 }]) {
    const directory = `showroom-${theme}-${viewport.width}x${viewport.height}`
    test(`Display showroom WCAG gate · ${directory}`, async ({ page }, info) => {
      await page.setViewportSize(viewport)
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
      await page.addInitScript(scheme => localStorage.setItem('color-scheme-preference', scheme), theme)
      await skipCoachAndOpenEditor(page)
      await page.getByRole('button', { name: 'Displays', exact: true }).press('Enter')
      const panel = page.getByRole('dialog', { name: 'Display combinations' })
      const mobile = viewport.width < 960
      const tune = panel.locator('#tune-dock')
      const tabs = panel.getByRole('navigation', { name: 'Lookbook sections' })
      if (mobile) await tabs.getByRole('button', { name: 'Tune', exact: true }).click()
      await tune.getByRole('checkbox', { name: 'RGB Control Overlay' }).check()
      await tune.getByRole('button', { name: 'Key switching ↓' }).click()
      await tune.getByRole('checkbox', { name: 'Cycle Left screens by key' }).check()
      await tune.getByRole('checkbox', { name: 'Cycle Right artwork by key' }).check()
      await focusWithKeyboard(page, tune.getByRole('spinbutton', { name: 'Timeout (ms)' }))
      await audit(panel, 'RGB Tune and runtime switches', info)
      await noPageOverflow(page, 'RGB Tune')
      await capture(page, directory, '01-rgb-tune')

      await tabs.getByRole('button', { name: /Left screen/ }).click()
      const left = panel.locator('#shelf-left')
      await left.getByRole('checkbox', { name: 'Include Bold Type in Left key cycle' }).uncheck()
      const arrow = left.getByRole('button', { name: 'Move Compact later in Left screen cycle' })
      await focusWithKeyboard(page, arrow)
      await audit(panel, 'Left showroom order and excluded screen', info)
      await noPageOverflow(page, 'Left showroom')
      await capture(page, directory, '02-left-order')

      await tabs.getByRole('button', { name: /Right artwork/ }).click()
      await audit(panel, 'Right showroom order and Random Start', info)
      await capture(page, directory, '03-right-order')
      await tabs.getByRole('button', { name: /Matched sets/ }).click()
      await panel.getByRole('button', { name: 'Famyliar', exact: true }).click()
      await audit(panel, 'Matched sets with RGB', info)
      await noPageOverflow(page, 'Matched sets')
      await capture(page, directory, '04-matched-sets')
    })
  }
}

for (const theme of ['light', 'dark'] as const) {
  for (const viewport of [{ width: 1280, height: 720 }, { width: 360, height: 640 }, { width: 320, height: 640 }]) {
    const directory = `color-animations-${theme}-${viewport.width}x${viewport.height}`
    test(`Color animations WCAG gate · ${directory}`, async ({ page }, info) => {
      await page.setViewportSize(viewport)
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
      await page.addInitScript(scheme => localStorage.setItem('color-scheme-preference', scheme), theme)
      await skipCoachAndOpenEditor(page)
      const launcher = page.getByRole('button', { name: 'Color animations', exact: true })
      await launcher.press('Enter')
      const panel = page.getByRole('dialog', { name: 'Color animations' })
      await expect(panel).toBeVisible()
      await expect(page.locator('html')).toHaveAttribute('data-color-scheme', theme)
      await expect(panel.getByRole('button', { name: 'Animate preview' })).toBeDisabled()
      await focusWithKeyboard(page, panel.getByRole('button', { name: 'Set start Slot 2' }))
      await page.keyboard.press('Enter')
      await expect(panel.getByRole('button', { name: '★ Start Slot 2' })).toBeFocused()
      await audit(panel, 'Color animation slots, preview, gallery and footer', info)
      const bounds = await panel.boundingBox()
      expect(bounds!.x).toBeGreaterThanOrEqual(0)
      expect(bounds!.y).toBeGreaterThanOrEqual(0)
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(viewport.width)
      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(viewport.height)
      expect(await panel.locator('.color-body').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(
        await panel.locator('.color-body').evaluate(element => element.clientWidth)
      )
      await noPageOverflow(page, 'Color animations')
      await capture(page, directory, '01-cycle-slots')
      await panel.getByRole('button', { name: 'Reactive', exact: true }).click()
      await focusWithKeyboard(page, panel.getByRole('button', { name: 'Preview Typing heatmap' }))
      await page.keyboard.press('Enter')
      await audit(panel, 'Reactive gallery and keyboard focus', info)
      await capture(page, directory, '02-reactive-gallery')
      await page.keyboard.press('Escape')
      await expect(panel).toBeHidden()
      await expect(launcher).toBeFocused()
    })
  }
}

for (const theme of ['light', 'dark']) {
  for (const width of [360, 412, 1280]) {
    test(`Inspector WCAG gate · ${theme} ${width}`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: width === 360 ? 640 : width === 412 ? 915 : 720 })
      await page.addInitScript(scheme => localStorage.setItem('color-scheme-preference', scheme), theme)
      await skipCoachAndOpenEditor(page)
      await expect(page.locator('html')).toHaveAttribute('data-color-scheme', theme)
      await openSource(page, 'Clipboard')
      const paste = page.getByRole('textbox', { name: /Paste your board \.keymap/ })
      await paste.fill(`#include <behaviors.dtsi>
#include <dt-bindings/zmk/keys.h>
#include <dt-bindings/zmk/modifiers.h>
/ {
  combos {
    compatible = "zmk,combos";
    first { key-positions = <0 1>; bindings = <&kp ESC>; };
    warning { key-positions = <1 2>; bindings = <&kp LA(TAB)>; };
  };
  keymap {
    compatible = "zmk,keymap";
    base { bindings = <&kp A &kp B &kp C>; };
  };
};`)
      await page.getByRole('dialog').getByRole('button', { name: 'Load', exact: true }).click()
      await expect(paste).toBeHidden()
      await page.getByRole('button', { name: 'Inspector', exact: true }).press('Enter')
      const dock = page.locator('#inspector')
      const check = async (label: string) => {
        await audit(dock, `Inspector ${theme} ${width} · ${label}`, info)
        expect(await dock.evaluate(el => [el, ...el.querySelectorAll('.macro-panel,.combo-panel')].every(node => node.scrollWidth <= node.clientWidth))).toBe(true)
      }
      const action = (name: string) => dock.getByRole('button', { name, exact: true })
      const key = (code: string) => page.getByRole('button', { name: `&kp ${code}, layer 0`, exact: true })
      await expect(dock.locator('.combo-item.soft-warn .combo-warning')).toContainText('Hint')
      await check('Combos list')
      await action('New').click()
      await key('A').press('Space')
      await key('B').press('Space')
      await expect(dock.locator('.combo-item.invalid:not(.active) .combo-warning')).toContainText('Same keys')
      await check('Combos conflict')
      await action('Delete').click()

      await dock.getByRole('tab', { name: 'Macros' }).press('Enter')
      await action('New macro').click()
      await check('Macro')
      await action('+ Step').press('Enter')
      await check('Picker')
      await dock.getByLabel('Binding with arguments').fill('&kp B')
      await action('Apply element').click()
      await action('Preview changes').press('Enter')
      await expect(action('Confirm changes')).toBeFocused()
      await check('Macro confirmation')
      await action('Confirm changes').press('Enter')
      await expect(action('Edit &new_macro')).toBeVisible()
      await check('Macros list')

      await dock.getByRole('tab', { name: 'Behaviors' }).press('Enter')
      await action('New behavior').click()
      await check('Tap Dance')
      await dock.getByLabel('Behavior type').selectOption('zmk,behavior-hold-tap')
      await check('Hold-Tap')
      await action('Pick positions on board').press('Enter')
      await key('A').press('Space')
      await expect(key('A')).toHaveAttribute('aria-pressed', 'true')
      const badge = page.locator('.position-check')
      await expect(badge).toHaveText('✓')
      await audit(badge, `Inspector ${theme} ${width} · Position check`, info, true)
      await check('Trigger positions')
      await page.keyboard.press('Escape')

      await dock.getByLabel('Behavior type').selectOption('zmk,behavior-mod-morph')
      for (const name of ['Trigger modifiers', 'Keep triggered modifiers']) {
        const flag = dock.getByRole('group', { name, exact: true }).getByRole('button', { name: 'MOD_RGUI' })
        await flag.click()
        await expect(flag).toHaveAttribute('aria-pressed', 'true')
      }
      await check('Mod-Morph')
      await action('Preview changes').press('Enter')
      await expect(action('Apply changes')).toBeFocused()
      await check('Behavior confirmation')
      await action('Apply changes').press('Enter')
      await expect(action('Edit &new_behavior')).toBeVisible()
      await check('Behaviors list')
    })
  }
}
