import { expect, test, type Locator } from '@playwright/test'
import { openSource, skipCoachAndOpenEditor } from './helpers'

// Transport/RPC boundary only: the real Svelte UI, adapter, core validation and
// native leave warning run in Chromium. No physical keyboard is certified.
const studioMock = `
let current = 4, saved = 4;
export async function connect() { return { label: 'Mock USB', abortController: new AbortController() }; }
export function create_rpc_connection(_transport, options) {
  return { notification_readable: new ReadableStream({ start(controller) {
    options.signal.addEventListener('abort', () => { try { controller.close(); } catch {} });
  } }) };
}
export async function call_rpc(_connection, request) {
  const method = Object.keys(request.core || request.behaviors || request.keymap)[0];
  const replies = {
    getDeviceInfo: { core: { getDeviceInfo: { name: 'Browser test keyboard', serialNumber: new Uint8Array([1]) } } },
    getLockState: { core: { getLockState: 1 } },
    listAllBehaviors: { behaviors: { listAllBehaviors: { behaviors: [7] } } },
    getBehaviorDetails: { behaviors: { getBehaviorDetails: { id: 7, displayName: 'Test behavior', metadata: [{ param1: [{ name: 'Value', range: { min: 0, max: 10 } }], param2: [{ name: 'Unused', nil: {} }] }] } } },
    getPhysicalLayouts: { keymap: { getPhysicalLayouts: { activeLayoutIndex: 0, layouts: [{ name: 'Test', keys: [{ x: 0, y: 0, width: 100, height: 100, r: 0, rx: 0, ry: 0 }] }] } } },
    getKeymap: { keymap: { getKeymap: { layers: [{ id: 9, name: 'Base', bindings: [{ behaviorId: 7, param1: current, param2: 0 }] }], availableLayers: 1, maxLayerNameLength: 16 } } },
    checkUnsavedChanges: { keymap: { checkUnsavedChanges: current !== saved } }
  };
  if (method === 'setLayerBinding') { current = request.keymap.setLayerBinding.binding.param1; return { keymap: { setLayerBinding: 0 } }; }
  if (method === 'saveChanges') { saved = current; return { keymap: { saveChanges: { ok: true } } }; }
  if (method === 'discardChanges') { current = saved; return { keymap: { discardChanges: true } }; }
  if (method === 'resetSettings') { current = saved = 4; return { core: { resetSettings: true } }; }
  return replies[method];
}
`

for (const theme of ['light', 'dark'] as const) {
  for (const viewport of [{ width: 1280, height: 720 }, { width: 360, height: 640 }]) {
    test(`USB settings controls and leave warning in ${theme} at ${viewport.width}x${viewport.height}`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'serial', { value: { requestPort() {} }, configurable: true })
      })
      await page.route(url => url.pathname.includes('zmk-studio-ts-client'), route => route.fulfill({ contentType: 'application/javascript', body: studioMock }))
      await skipCoachAndOpenEditor(page)
      if (theme === 'light') await page.getByRole('button', { name: 'Color theme: Dark' }).click()
      await openSource(page, 'USB')
      await page.getByRole('button', { name: 'Connect USB', exact: true }).click()
      await expect(page.locator('.publish-status')).toHaveText('USB settings')
      const colorsButton = page.getByRole('button', { name: 'Color animations', exact: true })
      await expect(colorsButton).toBeEnabled()
      await colorsButton.click()
      const colors = page.getByRole('dialog', { name: 'Color animations' })
      await expect(colors).toContainText('USB ZMK Studio supports lighting preview')
      await colors.getByRole('button', { name: 'Pulse', exact: true }).press('Enter')
      await expect(colors.getByRole('status')).toHaveText('Pulsed Key #0.')
      await expect(colors.getByRole('button', { name: 'Stage .conf changes' })).toBeDisabled()
      await page.keyboard.press('Escape')
      await expect(colorsButton).toBeFocused()
      await page.getByTestId('source-menu-trigger').click()
      const panel = page.getByRole('region', { name: 'USB keyboard' })
      await expect(panel).toContainText('not a .keymap, GitHub or Clipboard save')
      await expect(page.locator('#usb-limits')).toBeInViewport({ ratio: 1 })
      const parameter = panel.getByRole('spinbutton', { name: 'Parameter 1', exact: true })
      await parameter.fill('11')
      await panel.getByRole('button', { name: 'Write binding' }).click()
      await expect(panel).toContainText('metadata-refusal')
      await parameter.fill('5')
      const write = panel.getByRole('button', { name: 'Write binding' })
      await write.focus()
      await expect(write).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(page.locator('.publish-status')).toHaveText('USB unsaved')
      await expect(panel).toContainText('not saved')

      for (const control of await panel.locator('button, input, select').all()) {
        // The source popover owns scrolling; expose controls without page scrolling.
        await control.scrollIntoViewIfNeeded()
        expect(await control.evaluate(element => {
          const rect = element.getBoundingClientRect()
          const port = element.closest('.source-popover')!.getBoundingClientRect()
          const style = getComputedStyle(element)
          return { inside: rect.left >= 0 && rect.right <= innerWidth && rect.top >= Math.max(0, port.top) && rect.bottom <= Math.min(innerHeight, port.bottom),
            font: style.fontFamily, background: style.backgroundColor, border: style.borderTopWidth }
        })).toMatchObject({ inside: true, border: '1px' })
      }
      await parameter.scrollIntoViewIfNeeded()
      await parameter.focus()
      expect(await parameter.evaluate(element => ({ outline: getComputedStyle(element).outlineWidth, fontSize: getComputedStyle(element).fontSize, theme: document.documentElement.dataset.colorScheme }))).toEqual({ outline: '2px', fontSize: '12px', theme })
      await page.screenshot({ path: testInfo.outputPath('usb-settings.png') })

      const leave = page.waitForEvent('dialog')
      await page.close({ runBeforeUnload: true })
      const dialog = await leave
      expect(dialog.type()).toBe('beforeunload')
      await dialog.dismiss()
      await expect(page.locator('.publish-status')).toHaveText('USB unsaved')
      await panel.getByRole('button', { name: 'Save USB' }).click()
      await expect(page.locator('.publish-status')).toHaveText('USB settings')
      await expect(panel).toContainText('Keyboard settings saved')
      await expect(panel.getByRole('button', { name: 'Save USB' })).toBeDisabled()
      page.once('dialog', dialog => dialog.accept())
      await panel.getByRole('button', { name: 'Restore stock' }).click()
      await expect(panel).toContainText('Stock keyboard settings restored')
      await panel.getByRole('button', { name: 'Disconnect USB' }).click()
      await expect(page.locator('.publish-status')).toHaveText('USB disconnected')
      await expect(write).toBeDisabled()
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('source-menu-trigger')).toBeFocused()
    })
  }
}

// These USB surfaces use opaque text, controls and outlines. Resolve the
// nearest painted background for the transparent label and action wrappers.
async function measureContrast(target: Locator) {
  return target.evaluate(element => {
    const context = document.createElement('canvas').getContext('2d')!
    function luminance(color: string) {
      context.fillStyle = color
      context.fillRect(0, 0, 1, 1)
      const [r, g, b] = Array.from(context.getImageData(0, 0, 1, 1).data, byte => {
        const c = byte / 255
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    function contrast(ink: string, background: string) {
      const a = luminance(ink), b = luminance(background)
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
    }
    const style = getComputedStyle(element)
    let parent = element.parentElement!
    while (getComputedStyle(parent).backgroundColor === 'rgba(0, 0, 0, 0)') parent = parent.parentElement!
    const outside = getComputedStyle(parent).backgroundColor
    return {
      text: contrast(style.color, style.backgroundColor),
      edge: contrast(style.borderTopColor, outside),
      focus: style.outlineStyle === 'none' ? 0 : contrast(style.outlineColor, outside)
    }
  })
}

// Non-sequential layer IDs and two sets sharing the same behavior exercise
// the distinction between the selected row, the wire ID and the typed cells.
const decodedMock = `
const hid = { name: 'Key', hidUsage: { keyboardMax: 0x67, consumerMax: 233 } };
const scalar = { min: 0, max: 0x10ffff };
const details = [
  ['Key Press', [{ param1: [hid], param2: [] }]],
  ['Momentary Layer', [{ param1: [{ name: 'Target', layerId: {} }], param2: [] }]],
  ['Bluetooth', [0, 5].map(constant => ({ param1: [{ name: constant ? 'BT_CLR' : 'BT_NXT', constant }], param2: [] }))],
  ['Transparent', [{ param1: [{ name: '', nil: {} }], param2: [] }]],
  ['None', []],
  ['Unicode', [{ param1: [{ name: 'Normal', range: scalar }], param2: [{ name: 'Shift', range: scalar }] }]],
  ['Mod-Tap', [{ param1: [hid], param2: [hid] }]],
  ['Layer-Tap', [{ param1: [{ name: 'Target', layerId: {} }], param2: [hid] }]],
  ['Toggle Layer', [{ param1: [{ name: 'Target', layerId: {} }], param2: [] }]],
  ['Sticky Key', [{ param1: [hid], param2: [] }]]
].map(([displayName, metadata], id) => ({ id, displayName, metadata }));
const row = [[0, 0x70004], [0, 0x2070005], [0, 0xc00e9], [1, 21], [2, 5], [3], [4], [5, 94, 176],
  [0, 0x700e1], [0, 0x700e0], [0, 0x700e7], [6, 0x700e1, 0x70004], [7, 21, 0x7001c], [8, 21], [9, 0x70004]]
  .map(([behaviorId, param1 = 0, param2 = 0]) => ({ behaviorId, param1, param2 }));
const layers = [{ id: 8, name: 'Base', bindings: row }, { id: 21, name: 'Raise', bindings: structuredClone(row) }];
const keys = row.map((_, i) => ({ x: (i % 8) * 100, y: Math.floor(i / 8) * 100, width: 100, height: 100, r: 0, rx: 0, ry: 0 }));
window.writes = [];
export async function connect() {
  await new Promise(resolve => window.finishConnecting = resolve);
  return { label: 'Mock USB', abortController: new AbortController() };
}
export function create_rpc_connection() { return { notification_readable: new ReadableStream() }; }
export async function call_rpc(_connection, request) {
  const write = request.keymap?.setLayerBinding;
  if (write) {
    window.writes.push(write);
    layers.find(layer => layer.id === write.layerId).bindings[write.keyPosition] = write.binding;
    return { keymap: { setLayerBinding: 0 } };
  }
  return {
    getDeviceInfo: { core: { getDeviceInfo: { name: 'Synthetic Studio' } } },
    getLockState: { core: { getLockState: 1 } },
    listAllBehaviors: { behaviors: { listAllBehaviors: { behaviors: details.map(d => d.id) } } },
    getBehaviorDetails: { behaviors: { getBehaviorDetails: details[request.behaviors?.getBehaviorDetails?.behaviorId] } },
    getPhysicalLayouts: { keymap: { getPhysicalLayouts: { activeLayoutIndex: 0, layouts: [{ name: 'Test', keys }] } } },
    getKeymap: { keymap: { getKeymap: { layers: structuredClone(layers), availableLayers: 0, maxLayerNameLength: 16 } } },
    checkUnsavedChanges: { keymap: { checkUnsavedChanges: window.writes.length > 0 } }
  }[Object.keys(request.core || request.behaviors || request.keymap)[0]];
}
`

for (const theme of ['light', 'dark']) {
  test(`Decoded USB keycaps and firmware limits in ${theme}`, async ({ page }, info) => {
    await page.addInitScript(() => Object.defineProperty(navigator, 'serial', { value: { requestPort() {} } }))
    await page.route(url => url.pathname.includes('zmk-studio-ts-client'), route =>
      route.fulfill({ contentType: 'application/javascript', body: decodedMock }))
    await skipCoachAndOpenEditor(page)
    if (theme === 'light') await page.getByRole('button', { name: 'Color theme: Dark' }).click()
    const notice = page.locator('#usb-limits')
    const manage = page.getByRole('button', { name: 'Manage layers & rules' })
    await expect(manage).toBeEnabled()
    await expect(page.getByRole('button', { name: 'Inspector' })).toBeEnabled()
    await openSource(page, 'USB')
    await page.getByRole('button', { name: 'Connect USB', exact: true }).click()
    await expect(notice).toBeInViewport({ ratio: 1 })
    await expect(notice).toContainText('Raw HID telemetry')
    await page.keyboard.press('Escape')
    await expect(notice).toBeVisible()
    await page.evaluate(() => (window as unknown as { finishConnecting(): void }).finishConnecting())
    await expect(page.locator('.publish-status')).toHaveText('USB settings')
    for (const name of ['Inspector', 'Displays', 'Encoders', 'Manage layers & rules']) {
      const button = page.getByRole('button', { name, exact: true })
      await expect(button).toBeDisabled()
      await expect(button).toHaveAccessibleDescription(/individual compiled layer bindings.*reflash/)
    }
    const desktop = page.viewportSize()!
    await page.setViewportSize({ width: 412, height: 915 })
    const scheme = page.getByRole('region', { name: 'Layer', exact: true }).getByRole('button', { name: /matrix scheme/ })
    await scheme.press('Space')
    await expect(scheme).toHaveAccessibleName('Hide matrix scheme')
    await expect(scheme).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.matrix-scheme .rail.row').first()).toBeVisible()
    await expect(page.locator('.matrix-scheme .tag')).toHaveCount(15)
    await page.getByRole('button', { name: 'Pan right' }).press('Enter')
    await expect.poll(() => page.locator('.keyboard-column').evaluate(el => el.scrollLeft)).toBeGreaterThan(0)
    await scheme.click()
    await expect(scheme).toHaveAccessibleName('Show matrix scheme')
    await expect(manage).toBeDisabled()
    await expect(page.locator('.matrix-scheme')).toHaveCount(0)
    await page.setViewportSize(desktop)
    const key = (position: number, layer = 0) => page.locator(`.key[data-label="${position}"] .layer-slot[data-layer="${layer}"]`)
    for (const [i, label] of [
      'aA', 'LS(B)', 'C_VOL_UP', 'mo Raise', 'BT_CLR', '▽', '✕', '^ °',
      'LSHFT', 'LCTRL', 'RGUI', 'aA', 'yY', 'tog Raise', 'sk A'
    ].entries()) {
      await expect(key(i)).toContainText(label)
    }
    await page.getByRole('button', { name: 'Export PDF' }).press('Enter')
    const pdf = page.getByRole('dialog', { name: 'Export keymap PDF' })
    await expect(pdf).toContainText('Live Studio snapshot')
    await expect(pdf).toContainText('Synthetic Studio')
    await expect(pdf).toContainText('no .keymap source available')
    await expect(pdf.getByLabel('Reference Appendix')).toHaveCount(0)
    for (const token of ['mo Raise', '▽', '✕', '& LSHFT A', '& Raise Y', 'LS(B)', '⇧B']) {
      await expect(pdf.locator('svg').getByText(token, { exact: true }).first()).toBeAttached()
    }
    const download = page.waitForEvent('download')
    await pdf.getByRole('button', { name: 'Download .pdf' }).click()
    expect((await download).suggestedFilename()).toBe('Synthetic Studio.pdf')
    await page.keyboard.press('Escape')
    await expect(key(11).locator('.hold')).toHaveText('⧗⇧')
    await expect(key(12).locator('.hold')).toHaveText('⧗Raise')
    await page.screenshot({ path: info.outputPath('usb-board.png') })
    const panel = page.getByRole('region', { name: 'USB keyboard' })
    const write = panel.getByRole('button', { name: 'Write binding' })
    async function apply(position: number, label: string) {
      await write.click()
      await expect(key(position, 1)).toContainText(label)
      await page.keyboard.press('Escape')
      await expect(panel).toBeHidden()
    }
    await key(6).click()
    await expect(write).toBeEnabled()
    await panel.getByLabel('USB binding format').selectOption('raw')
    await expect(write).toBeEnabled()
    await panel.getByLabel('Parameter 1', { exact: true }).fill('1')
    await expect(write).toBeDisabled()
    await expect(write).toHaveAccessibleDescription(/only two zero cells/)
    await page.keyboard.press('Escape')
    await key(1, 1).press('Enter')
    await expect(panel.getByLabel('USB layer', { exact: true })).toBeFocused()
    await expect(panel.getByLabel('USB layer', { exact: true })).toHaveValue('1')
    await expect(panel.getByLabel('USB key position')).toHaveValue('1')
    await expect(page.getByRole('dialog', { name: 'Edit key' })).toBeHidden()
    const code = panel.getByLabel('Parameter 1 keycode')
    await expect(code).toHaveValue(String(0x70005))
    await expect(panel.getByRole('button', { name: /LS/ })).toHaveAttribute('aria-pressed', 'true')
    await code.focus()
    const control = await measureContrast(code)
    const disabled = await measureContrast(manage)
    const message = await measureContrast(notice)
    console.log(theme, 'USB contrast ratios', { control, disabled, message })
    expect(Math.min(control.text, disabled.text, message.text)).toBeGreaterThanOrEqual(4.5)
    expect(Math.min(control.edge, disabled.edge, control.focus)).toBeGreaterThanOrEqual(3)
    for (const modifier of ['LSHFT', 'LCTRL', 'RGUI']) {
      await expect(code.getByRole('option', { name: modifier, exact: true })).toHaveCount(1)
    }
    await expect(code.getByRole('option', { name: 'F13', exact: true })).toHaveCount(0)
    await code.selectOption({ label: 'A' })
    await panel.getByRole('button', { name: 'RG' }).press('Space')
    await apply(1, 'LS(RG(A))')
    await key(3, 1).click()
    await panel.getByLabel('Parameter 1 layer').selectOption('8')
    await apply(3, 'Base')
    await key(4, 1).click()
    await panel.getByLabel('Parameter 1 constant').selectOption('0')
    await apply(4, 'BT_NXT')
    await key(7, 1).click()
    await expect(panel.getByLabel('Normal character')).toHaveValue('^')
    const id = panel.getByLabel('USB Unicode firmware behavior ID')
    await expect(id).toHaveValue('')
    await id.selectOption('0')
    await expect(panel.getByLabel('Character preset')).toHaveCount(0)
    await id.selectOption('5')
    await panel.getByLabel('Character preset').selectOption('&uc UC_DE_AE')
    await expect(panel.getByLabel('Normal character')).toHaveValue('ä')
    await expect(panel.getByLabel('Shift character')).toHaveValue('Ä')
    await panel.getByLabel('Normal character').fill('ö')
    await panel.getByLabel('Shift character').fill('Ö')
    await apply(7, 'ö Ö')
    await expect(key(7)).toContainText('^ °')
    await key(8, 1).click()
    await code.selectOption({ label: 'RGUI' })
    await apply(8, 'RGUI')
    await key(9, 1).click()
    await panel.getByLabel('USB behavior', { exact: true }).selectOption({ label: 'Mod-Tap (ID 6)' })
    await code.selectOption({ label: 'LSHFT' })
    await panel.getByLabel('Parameter 2 keycode').selectOption({ label: 'A' })
    await apply(9, 'aA')
    await expect(key(9, 1).locator('.hold')).toHaveText('⧗⇧')
    await key(10, 1).click()
    await panel.getByLabel('USB binding format').selectOption('raw')
    await panel.getByLabel('Parameter 1', { exact: true }).fill(String(0x70068))
    await write.click()
    await expect(panel).toContainText('metadata-refusal')
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Layer colors' }).click()
    await expect(manage).toBeDisabled()
    await expect(manage).toHaveAccessibleDescription(/individual compiled layer bindings/)
    const writes = await page.evaluate(() => (window as unknown as { writes: unknown[] }).writes)
    expect(writes).toEqual([
      { layerId: 21, keyPosition: 1, binding: { behaviorId: 0, param1: 0x82070004, param2: 0 } },
      { layerId: 21, keyPosition: 3, binding: { behaviorId: 1, param1: 8, param2: 0 } },
      { layerId: 21, keyPosition: 4, binding: { behaviorId: 2, param1: 0, param2: 0 } },
      { layerId: 21, keyPosition: 7, binding: { behaviorId: 5, param1: 246, param2: 214 } },
      { layerId: 21, keyPosition: 8, binding: { behaviorId: 0, param1: 0x700e7, param2: 0 } },
      { layerId: 21, keyPosition: 9, binding: { behaviorId: 6, param1: 0x700e1, param2: 0x70004 } }
    ])
  })
}

test('orphaned behavior blocks Save USB until a confirmed reset and readback', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'serial', { value: { requestPort() {} }, configurable: true }))
  const orphan = studioMock.replace('let current = 4', 'let current = 0').replace('behaviorId: 7', 'behaviorId: current ? 7 : 0')
  await page.route(url => url.pathname.includes('zmk-studio-ts-client'), route => route.fulfill({ contentType: 'application/javascript', body: orphan }))
  await skipCoachAndOpenEditor(page)
  await openSource(page, 'USB')
  await page.getByRole('button', { name: 'Connect USB' }).click()
  await expect(page.getByText(/behaviorId = 0/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save USB' })).toBeDisabled()
  const reset = page.getByRole('button', { name: 'Reset USB settings' })
  page.once('dialog', dialog => dialog.dismiss())
  await reset.click()
  await expect(reset).toBeEnabled()
  page.once('dialog', dialog => dialog.accept())
  await reset.press('Enter')
  await expect(page.locator('.publish-status')).toHaveText('USB settings')
  await expect(page.getByRole('button', { name: 'Inspector' })).toBeDisabled()
  await page.getByTestId('source-menu-trigger').click()
  await expect(page.getByText(/behaviorId = 0/)).toHaveCount(0)
  const save = page.getByRole('button', { name: 'Save USB', exact: true })
  await expect(save).toBeDisabled()
  await page.getByRole('spinbutton', { name: 'Parameter 1' }).fill('5')
  await page.getByRole('button', { name: 'Write binding' }).click()
  await expect(save).toBeEnabled()
  await save.click()
  await expect(page.locator('.publish-status')).toHaveText('USB settings')
})
