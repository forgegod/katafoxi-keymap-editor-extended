import { expect, type Page, test } from '@playwright/test'
import { checkInlineOrder, openInspector, openSource } from './helpers'

// Synthetic closed-source document: no board, external includes or hardware writes.
const SOURCE = `// Preserve this user-owned preamble.
#include <behaviors.dtsi>
#include <dt-bindings/zmk/keys.h>
#include <dt-bindings/zmk/modifiers.h>
/ {
  combos {
    compatible = "zmk,combos";
    chord { key-positions = <0 1>; bindings = <&kp C>; timeout-ms = <40>; };
  };
  keymap {
    compatible = "zmk,keymap";
    base {
      bindings = <&kp A &kp B>;
      sensor-bindings = <&inc_dec_kp C_VOL_UP C_VOL_DN>;
    };
  };
};`

async function loadClipboard(page: Page, source: string) {
  await openSource(page, 'Clipboard')
  const picker = page.getByRole('dialog').filter({
    has: page.getByRole('textbox', { name: /Paste your board \.keymap/ })
  })
  await picker.getByRole('textbox', { name: /Paste your board \.keymap/ }).fill(source)
  await picker.getByRole('button', { name: 'Load', exact: true }).click()
  await expect(picker).toBeHidden()
}

async function expandLayers(page: Page) {
  const unfold = page.getByRole('button', { name: 'Manage layers & rules', expanded: false })
  if (await unfold.isVisible()) await unfold.press('Enter')
  await expect(page.getByRole('table', { name: 'Layer table' })).toBeVisible()
}

async function copyKeymap(page: Page) {
  await page.getByRole('button', { name: 'Copy .keymap', exact: true }).click()
  const exported = page.getByRole('dialog', { name: 'Exported keymap' })
  await expect(exported.getByRole('status')).toContainText('Copied to the system clipboard')
  const source = await page.evaluate(() => navigator.clipboard.readText())
  await exported.getByRole('button', { name: 'Close', exact: true }).click()
  return source
}

test.beforeEach(async ({ context, page }) => {
  await page.addInitScript(() => localStorage.setItem('coachTourDone', '1'))
  await page.goto('/')
  await expect(page.getByTestId('source-menu-trigger')).toHaveAccessibleName('Start with layout: Corne')
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin })
})

test('Clipboard behaviors create/bind key, combo and encoder/edit/cancel/export/re-import stably', async ({ page }) => {
  await loadClipboard(page, SOURCE)
  const panel = page.getByRole('tabpanel', { name: 'Behaviors', exact: true })
  const open = () => openInspector(page, 'Behaviors')
  const action = (name: string) => panel.getByRole('button', { name, exact: true }).click()
  const preview = panel.getByLabel('Behavior source preview', { exact: true })

  await open()
  await action('New behavior')
  await expect(panel.getByLabel('Behavior label')).toBeFocused()
  await panel.getByLabel('Behavior type', { exact: true }).selectOption('zmk,behavior-sticky-key')
  await panel.getByLabel('Behavior label', { exact: true }).fill('sticky')
  await panel.getByLabel('release-after-ms', { exact: true }).fill('100')
  await panel.getByLabel('quick-release', { exact: true }).check()
  await panel.getByRole('button', { name: 'Preview changes', exact: true }).press('Enter')
  await expect(panel).toContainText('Global definition: changes affect every reference. Invocation arguments stay per key, combo or encoder.')
  await expect(panel.getByRole('button', { name: 'Apply changes' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(panel.getByRole('button', { name: 'Preview changes' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(preview).toContainText('sticky: sticky')
  await panel.getByRole('button', { name: 'Apply changes', exact: true }).press('Enter')
  await expect(panel.getByRole('button', { name: 'New behavior' })).toBeFocused()
  await action('Close')
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await open()
  await expect(panel.getByRole('button', { name: 'Edit &sticky', exact: true })).toHaveCount(0)
  await action('Close')
  await page.getByRole('button', { name: 'Redo', exact: true }).click()
  await open()

  // Same global definition, distinct per-site operands; cancel must not bind.
  await action('Use &sticky')
  await panel.getByLabel('Behavior argument 1', { exact: true }).fill('A')
  await action('Preview binding')
  await expect(panel.getByLabel('Binding replacement')).toHaveText('&kp A → &sticky A')
  await action('Cancel')
  await expect(page.getByRole('button', { name: '&kp A, layer 0', exact: true })).toBeVisible()
  await action('Use &sticky')
  await panel.getByLabel('Behavior argument 1', { exact: true }).fill('A')
  await action('Preview binding'); await action('Apply changes')
  await action('Use &sticky')
  await panel.getByLabel('Behavior destination', { exact: true }).selectOption('combo')
  await panel.getByLabel('Behavior target combo', { exact: true }).selectOption('chord')
  await panel.getByLabel('Behavior argument 1', { exact: true }).fill('LS(B)')
  await action('Preview binding')
  await expect(panel.getByLabel('Binding replacement')).toHaveText('&kp C → &sticky LS(B)')
  await action('Apply changes')
  await action('Delete &sticky')
  await expect(panel.getByRole('alert')).toContainText('incoming references')
  await expect(preview).toHaveCount(0)

  await action('New behavior')
  await panel.getByLabel('Behavior type', { exact: true }).selectOption('zmk,behavior-sensor-rotate')
  await panel.getByLabel('Behavior label', { exact: true }).fill('dial')
  await panel.getByLabel('Child 1 binding', { exact: true }).fill('&kp C_VOL_UP')
  await panel.getByLabel('Child 2 binding', { exact: true }).fill('&kp C_VOL_DN')
  await panel.getByLabel('tap-ms', { exact: true }).fill('0')
  await action('Preview changes'); await action('Apply changes')
  await action('Use &dial')
  await expect(panel.getByLabel('Behavior destination', { exact: true })).toHaveValue('sensor')
  await expect(panel.getByLabel('Behavior argument 1', { exact: true })).toHaveCount(0)
  await expect(panel).toContainText('Replaces the whole adapter, not one turn.')
  await panel.getByLabel('Behavior target encoder', { exact: true }).selectOption('0')
  await action('Preview binding')
  await expect(panel.getByLabel('Binding replacement')).toHaveText('&inc_dec_kp C_VOL_UP C_VOL_DN → &dial')
  await action('Apply changes')

  await action('Edit &sticky')
  await expect(panel.getByLabel('Behavior type', { exact: true })).toBeDisabled()
  await panel.getByLabel('release-after-ms', { exact: true }).fill('0')
  await panel.getByLabel('quick-release', { exact: true }).uncheck()
  await action('Preview changes'); await action('Apply changes')
  await action('Edit &dial')
  await panel.getByLabel('tap-ms', { exact: true }).fill('10')
  await action('Preview changes'); await action('Apply changes')
  await action('Close')
  const copied = await copyKeymap(page)
  expect(copied.slice(0, copied.indexOf('/ {'))).toBe(SOURCE.slice(0, SOURCE.indexOf('/ {')))
  expect(copied).toMatch(/bindings\s*=\s*<\s*&sticky A\s+&kp B\s*>/)
  expect(copied).toMatch(/bindings\s*=\s*<\s*&sticky LS\(B\)\s*>/)
  expect(copied).toMatch(/sensor-bindings\s*=\s*<\s*&dial\s*>/)
  expect(copied).toContain('release-after-ms = <0>')
  expect(copied).not.toContain('quick-release')
  expect(copied).toContain('tap-ms = <10>')
  expect(copied).toContain('timeout-ms = <40>')

  await open(); await action('Edit &dial')
  await panel.getByLabel('tap-ms', { exact: true }).fill('999')
  await action('Preview changes')
  await expect(preview).toContainText('tap-ms = <999>')
  await action('Cancel'); await action('Close')
  expect(await copyKeymap(page)).toBe(copied)

  // Load the actual exported artifact via the picker, not an editor-state hook.
  await loadClipboard(page, copied)
  await expect(page.getByRole('button', { name: '&sticky A, layer 0', exact: true })).toBeVisible()
  await open(); await action('Edit &sticky')
  await expect(panel.getByLabel('release-after-ms', { exact: true })).toHaveValue('0')
  await expect(panel.getByLabel('quick-release', { exact: true })).not.toBeChecked()
  await action('Cancel'); await action('Use &sticky')
  await panel.getByLabel('Behavior destination', { exact: true }).selectOption('combo')
  await expect(panel.getByLabel('Behavior target combo').locator('option:checked')).toHaveText('chord · &sticky LS(B)')
  await action('Cancel'); await action('Edit &dial')
  await expect(panel.getByLabel('tap-ms', { exact: true })).toHaveValue('10')
  await expect(panel.getByLabel('Child 1 binding', { exact: true })).toHaveValue('&kp C_VOL_UP')
  await expect(panel.getByLabel('Child 2 binding', { exact: true })).toHaveValue('&kp C_VOL_DN')
  await action('Cancel'); await action('Use &dial')
  await expect(panel.getByLabel('Behavior target encoder').locator('option:checked')).toHaveText('0 · &dial')
  await action('Cancel'); await action('Close')
  expect(await copyKeymap(page)).toBe(copied)
})

for (const source of ['Start', 'Clipboard']) {
  test(`${source} behavior creation survives layer duplicate, move, undo/redo and a further edit`, async ({ page }) => {
    if (source === 'Clipboard') {
      await loadClipboard(page, SOURCE.replace('    base {', '    lower { bindings = <&kp C &kp D>; };\n    base {'))
    }
    await openInspector(page, 'Behaviors')
    const panel = page.getByRole('tabpanel', { name: 'Behaviors', exact: true })
    const action = (name: string) => panel.getByRole('button', { name, exact: true }).click()
    await action('New behavior')
    await panel.getByLabel('Behavior label', { exact: true }).fill('layer_dance')
    await panel.getByLabel('Child 1 binding', { exact: true }).fill('&mo 1')
    await action('Preview changes'); await action('Apply changes'); await action('Close')

    await expandLayers(page)
    const names = await page.locator('#host-legend-layers .layer-name').allTextContents()
    expect(names.length).toBeGreaterThan(1)
    await page.getByRole('button', { name: `Duplicate layer ${names[1]} (1)`, exact: true }).click()
    const copiedName = `${names[1]} copy`
    await expect(page.locator('#host-legend-layers .layer-name')).toHaveText([...names, copiedName])
    const grips = page.locator('#host-legend-layers .drag-handle')
    await grips.last().dragTo(grips.nth(1))
    await expect(page.locator('#host-legend-layers .layer-name')).toHaveText([names[0], copiedName, ...names.slice(1)])
    await page.getByRole('button', { name: 'Undo', exact: true }).click()
    await expandLayers(page)
    await expect(page.locator('#host-legend-layers .layer-name')).toHaveText([...names, copiedName])
    await page.getByRole('button', { name: 'Redo', exact: true }).click()
    await openInspector(page, 'Behaviors')
    await action('Edit &layer_dance')
    await expect(panel.getByLabel('Child 1 binding', { exact: true })).toHaveValue('&mo 2')
    await panel.getByLabel('tapping-term-ms', { exact: true }).fill('0')
    await action('Preview changes')
    await expect(panel.getByLabel('Behavior source preview', { exact: true })).toContainText('bindings = <&mo 2>;')
    await action('Apply changes'); await action('Close')
    if (source === 'Clipboard') {
      const copied = await copyKeymap(page)
      expect(copied).toContain('bindings = <&mo 2>;')
      expect(copied).toContain('tapping-term-ms = <0>;')
      await loadClipboard(page, copied)
      expect(await copyKeymap(page)).toBe(copied)
    }
  })
}

test('opaque definitions stay read-only and stock overrides allow creation on actual export', async ({ page }) => {
  const opaque = SOURCE.replace('/ {', `/ {
  behaviors {
    opaque: opaque { compatible = "zmk,behavior-tap-dance"; #binding-cells = <0>; vendor,extra = <1>; bindings = <&kp A>; };
  };`)
  const panel = page.getByRole('tabpanel', { name: 'Behaviors', exact: true })
  for (const source of [opaque, SOURCE + '\n&mt { tapping-term-ms = <180>; };']) {
    await loadClipboard(page, source)
    await openInspector(page, 'Behaviors')
    if (source === opaque) {
      await expect(panel.getByRole('button', { name: 'Edit &opaque', exact: true })).toBeDisabled()
      await expect(panel.getByRole('button', { name: 'Use &opaque', exact: true })).toBeDisabled()
      await expect(panel.getByLabel('Behavior diagnostics &opaque', { exact: true })).toContainText('vendor,extra')
      await expect(panel).toContainText('Review unsupported source externally and reload')
    }
    await expect(panel.getByRole('button', { name: 'New behavior', exact: true })).toBeEnabled()
    await panel.getByRole('button', { name: 'Close', exact: true }).click()
    expect(await copyKeymap(page)).toBe(source)
  }
})

test('Hold-Tap trigger picking and nested bare choices stay inside the draft', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 })
  await loadClipboard(page, SOURCE)
  await openInspector(page, 'Behaviors')
  const panel = page.getByRole('tabpanel', { name: 'Behaviors' })
  const action = (name: string) => panel.getByRole('button', { name, exact: true })
  await action('New behavior').click()
  await panel.getByLabel('Behavior type').selectOption('zmk,behavior-hold-tap')
  await expect(action('⇄ Swap Hold and Tap')).toBeDisabled()
  await action('Edit Hold').click()
  const picker = panel.getByRole('region', { name: 'Edit Hold' })
  await expect(picker.locator('option:not(:disabled)')).toHaveText(['&kp', '&kt', '&mo', '&to', '&tog', '&sl', '&sk'])
  await picker.locator('select').selectOption('&mo')
  await action('Apply element').click()
  await expect(action('⇄ Swap Hold and Tap')).toBeEnabled()
  await action('Pick positions on board').press('Enter')
  const key = page.getByRole('button', { name: '&kp A, layer 0', exact: true })
  await expect(key).toBeFocused()
  await key.press('Space')
  await expect(key).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.position-check')).toHaveText('✓')
  await page.keyboard.press('Escape')
  await expect(action('Pick positions on board')).toBeFocused()
  await action('Preview changes').click()
  await expect(panel.getByLabel('Behavior source preview')).toContainText('hold-trigger-key-positions = <0>')
  await action('Apply changes').click()
  await action('Close').click()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled()
})

test('combo named output uses scoped confirmation and blocks referenced swaps and deletes', async ({ page }) => {
  await loadClipboard(page, SOURCE)
  await openInspector(page, 'Behaviors')
  const panel = page.getByRole('tabpanel', { name: 'Behaviors' })
  await panel.getByRole('button', { name: 'New behavior' }).click()
  await panel.getByLabel('Behavior type').selectOption('zmk,behavior-hold-tap')
  await panel.getByLabel('Hold binding').selectOption('&mo')
  await panel.getByRole('button', { name: 'Preview changes' }).click()
  await panel.getByRole('button', { name: 'Apply changes' }).click()
  await page.getByRole('tab', { name: 'Combos' }).click()
  await page.getByRole('button', { name: 'Named output' }).click()
  const output = page.getByLabel('Binding with arguments')
  await expect(output).toHaveValue('')
  await expect(output).not.toHaveAttribute('placeholder', '&kp A')
  await output.fill('&new_behavior 1 NOT_A_KEY')
  await expect(page.getByRole('button', { name: 'Apply element' })).toBeDisabled()
  await output.fill('&new_behavior 0 A')
  await page.getByRole('button', { name: 'Apply element' }).click()
  await expect(page.getByRole('button', { name: 'Apply output' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(output).toHaveValue('&new_behavior 0 A')
  await page.getByRole('button', { name: 'Apply element' }).click()
  await page.getByRole('button', { name: 'Apply output' }).click()
  await expect(page.getByRole('button', { name: 'Named output' })).toBeFocused()
  await expect(page.locator('.combo-bind')).toHaveText('&new_behavior 0 A')
  await page.getByRole('tab', { name: 'Behaviors' }).click()
  await panel.getByRole('button', { name: 'Edit &new_behavior' }).click()
  await expect(panel.getByRole('button', { name: /Swap Hold and Tap/ })).toBeDisabled()
  await expect(panel).toContainText('combos.chord')
  await panel.getByRole('button', { name: 'Cancel' }).click()
  await panel.getByRole('button', { name: 'Delete &new_behavior' }).click()
  await expect(panel.getByRole('alert')).toContainText('Studio NVS')
})

test('in-draft Ctrl+Z followed by Escape finishes board picking and retains Hold-Tap edits', async ({ page }) => {
  await loadClipboard(page, SOURCE)
  await openInspector(page, 'Behaviors')
  const panel = page.getByRole('tabpanel', { name: 'Behaviors' })
  await panel.getByRole('button', { name: 'New behavior' }).click()
  await panel.getByLabel('Behavior type').selectOption('zmk,behavior-hold-tap')
  await panel.getByLabel('Behavior label').fill('retain_me')
  const pick = panel.getByRole('button', { name: 'Pick positions on board' })
  await pick.press('Enter')
  const key = page.getByRole('button', { name: '&kp A, layer 0', exact: true })
  await key.press('Space')
  await expect(key).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Control+z')
  await expect(key).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.press('Escape')
  await expect(pick).toBeFocused()
  await expect(pick).toHaveAttribute('aria-pressed', 'false')
  await expect(panel.getByLabel('Behavior label')).toHaveValue('retain_me')
  await expect(panel.getByLabel('Behavior type')).toHaveValue('zmk,behavior-hold-tap')
  await expect(panel.getByLabel('hold-trigger-key-positions')).toHaveValue('')
})

for (const width of [360, 412]) {
  test(`Tap Dance inline editor follows the selected row at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 360 ? 640 : 915 })
    await loadClipboard(page, SOURCE)
    await openInspector(page, 'Behaviors')
    const panel = page.getByRole('tabpanel', { name: 'Behaviors' })
    await panel.getByRole('button', { name: 'New behavior' }).click()
    await panel.getByRole('button', { name: '+ Tap count' }).click()
    await panel.getByLabel('Binding with arguments').fill('&kp B')
    await panel.getByRole('button', { name: 'Apply element' }).click()
    await panel.getByRole('button', { name: 'Edit 1× Tap' }).click()
    await checkInlineOrder(panel, '2× Tap')
  })
}

test('Dictionary OS levels and ordinary combo Binding both exclude timing, presets and recipes', async ({ page }) => {
  const chords = Array.from({ length: 12 }, (_, i) =>
    `chord_${i} { key-positions = <0 1>; bindings = <&kp ${i ? 'D' : 'LS(Q)'}>; };`)
  await loadClipboard(page, SOURCE.replace(/chord \{.*?\};/, chords.join('\n')))
  await page.getByRole('button', { name: 'Q shift chord', exact: true }).click()
  const binding = page.getByRole('button', { name: 'Binding', exact: true })
  const dialog = page.getByRole('dialog', { name: 'Edit key' })
  const os = dialog.getByRole('tab', { name: /^OS Characters/ })
  const checkScoped = async () => {
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('[data-behavior-presets], [data-behavior-recipe]')).toHaveCount(0)
    await dialog.getByRole('button', { name: '&mt', exact: true }).click()
    await expect(dialog.locator('[data-hold-tap-fields]')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  }
  await binding.press('Enter')
  await expect(os).toHaveCount(0)
  await checkScoped()
  await expect(binding).toBeFocused()
  const dictionary = page.locator('.dict-os')
  await dictionary.press('Enter')
  await expect(os).toHaveAttribute('aria-selected', 'true')
  await expect(dialog.locator('[data-host-edit][aria-pressed=true]')).toHaveAttribute('data-level', '1')
  await dialog.getByRole('tab', { name: /^Firmware/ }).click()
  await checkScoped()
  await expect(dictionary).toBeFocused()
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled()
})
