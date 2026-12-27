import { addHostLanguage, parseDtsKeymap, parseKeyBinding, parseKeymap, type ParsedKeymap } from '@keymap-editor/keymap-core'
import { flushSync, mount, tick, unmount } from 'svelte'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { editor } from '../editor.svelte.js'
import HostLegendPicker from './HostLegendPicker.svelte'

const comment = document.createComment('')
if (!(comment instanceof Comment)) {
  Object.defineProperty(globalThis, 'Comment', {
    configurable: true, writable: true, value: Object.getPrototypeOf(comment).constructor
  })
}

const fixture = (): ParsedKeymap => ({
  layer_names: ['Base', 'Lower', 'Raise'],
  layers: ['&mo 2', '&to 1', '&kp E'].map(binding => [parseKeyBinding(binding)])
})

describe('layer actions and rules', () => {
  let target: HTMLDivElement
  let view: ReturnType<typeof mount>

  beforeEach(async () => {
    editor.resetForTests()
    await editor.selectKeyboard({ source: 'demo', layout: [{ x: 0, y: 0, row: 0, col: 0 }], keymap: fixture() })
    target = document.createElement('div')
    document.body.append(target)
    view = mount(HostLegendPicker, { target })
    flushSync()
    disclosure().click()
    flushSync()
  })
  afterEach(() => {
    unmount(view)
    target.remove()
    vi.restoreAllMocks()
    editor.resetForTests()
  })

  function disclosure() {
    const found = target.querySelector('button[aria-controls="layer-details-area"]')
    expect(found).toBeInstanceOf(HTMLButtonElement)
    return found as HTMLButtonElement
  }

  function actions() {
    const found = target.querySelector('.layer-details')
    expect(found).toBeInstanceOf(HTMLElement)
    return found as HTMLElement
  }

  function button(label: string) {
    const found = actions().querySelector(`button[aria-label="${label}"]`)
    expect(found, label).toBeInstanceOf(HTMLButtonElement)
    return found as HTMLButtonElement
  }
  async function click(label: string) {
    const control = button(label)
    control.focus()
    control.click()
    flushSync()
    await tick()
  }

  function row(index: number) {
    return actions().querySelector<HTMLTableRowElement>(`tr[data-layer="${index}"]`)!
  }

  function grip(index: number) {
    return row(index).querySelector<HTMLElement>('.drag-handle')!
  }

  it('moves immediately, remaps references and eyes, and follows the moved action with focus', async () => {
    editor.layerView = { shown: [0, 1, 7], layer0Raw: true }
    const host = JSON.stringify(editor.hostLegend)
    await click('Move down layer Lower (1)')
    expect(actions().querySelector('select')).toBeNull()
    expect(target.querySelector('.operation-feedback')?.textContent).toMatch(/Moved Lower/)
    expect(editor.hostLegendLayerNames).toEqual(['Base', 'Raise', 'Lower'])
    expect(editor.draftKeymap!.layers[0][0]).toEqual(parseKeyBinding('&mo 1'))
    expect(editor.layerView).toEqual({ shown: [0, 2, 7], layer0Raw: true })
    expect(JSON.stringify(editor.hostLegend)).toBe(host)
    expect(editor.undoStack).toHaveLength(1)
    expect(document.activeElement).toBe(button('Move down layer Lower (2)'))
    expect(target.querySelector('.operation-feedback')?.textContent).toMatch(/priority/i)
    await click('Move up layer Lower (2)')
    expect(editor.hostLegendLayerNames).toEqual(['Base', 'Lower', 'Raise'])
    expect(editor.draftKeymap!.layers[0][0]).toEqual(parseKeyBinding('&mo 2'))
    expect(document.activeElement).toBe(button('Move up layer Lower (1)'))
    expect(actions().querySelector('.operation-feedback')?.textContent).toContain('Moved Lower to position 1')
  })

  it('moves and duplicates layers hidden on keycaps in Stack mode', async () => {
    editor.hostLegend = addHostLanguage(addHostLanguage(editor.hostLegend, 'de'), 'fr')
    editor.multilangView = true
    flushSync()
    expect(editor.multilangViewOn).toBe(true)
    await click('Duplicate layer Lower (1)')
    grip(3).dispatchEvent(dragEvent('dragstart'))
    row(1).dispatchEvent(dragEvent('drop'))
    flushSync()
    await tick()
    expect(editor.hostLegendLayerNames).toEqual(['Base', 'Lower copy', 'Lower', 'Raise'])
    expect(editor.draftKeymap!.layers[0][0]).toEqual(parseKeyBinding('&mo 3'))
    await vi.waitFor(() => expect(document.activeElement).toBe(grip(1)))
    expect(editor.multilangViewOn).toBe(true)
  })

  it('blocks immediate keyboard and drag moves while a name is being edited', async () => {
    await click('Rename layer Raise (2)')
    await click('Move down layer Lower (1)')
    expect(actions().querySelector('.operation-feedback')?.textContent).toMatch(/layer name/)
    expect(grip(1).dispatchEvent(dragEvent('dragstart'))).toBe(false)
    expect(editor.undoStack).toHaveLength(0)
    expect(actions().querySelector('.rename-row input')).toHaveProperty('value', 'Raise')
  })

  it('cancels a rename and releases its guard when Undo moves the layer back', async () => {
    expect(editor.reorderLayers([0, 2, 1]).ok).toBe(true)
    flushSync()
    await click('Rename layer Lower (2)')
    const input = actions().querySelector('input')!
    input.value = 'Navigation'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
    expect(editor.layerOperationBlocker()).toMatch(/layer name/)

    editor.undo()
    flushSync()

    expect(input.isConnected).toBe(false)
    expect(actions().querySelector('input')).toBeNull()
    expect(editor.hostLegendLayerNames).toEqual(['Base', 'Lower', 'Raise'])
    expect(editor.layerOperationBlocker()).toBeNull()
    expect(editor.canRedo).toBe(true)
    expect(editor.duplicateLayer(1).ok).toBe(true)
    expect(editor.hostLegendLayerNames).toEqual(['Base', 'Lower', 'Raise', 'Lower copy'])
  })

  it.each(['confirmation', 'rendering'])('cancels deletion when Undo happens before %s', async next => {
    expect(editor.reorderLayers([0, 2, 1]).ok).toBe(true)
    flushSync()
    await click('Delete layer Lower (2)')
    const dialog = target.querySelector('[role="alertdialog"]')
    const confirm = dialog?.querySelector<HTMLButtonElement>('.confirm-delete')
    expect(dialog?.textContent).toContain('Delete layer Lower (2)?')
    if (!(confirm instanceof HTMLButtonElement)) throw new Error('Missing Delete confirmation')
    expect(editor.layerOperationBlocker()).toMatch(/layer deletion/)

    editor.undo()
    const restored = editor.draftKeymap
    expect(editor.hostLegendLayerNames).toEqual(['Base', 'Lower', 'Raise'])
    if (next === 'rendering') {
      flushSync()
      expect(confirm.isConnected).toBe(false)
    } else {
      expect(confirm.isConnected).toBe(true)
      confirm.click()
    }
    flushSync()

    expect(editor.draftKeymap).toBe(restored)
    expect(editor.hostLegendLayerNames).toEqual(['Base', 'Lower', 'Raise'])
    expect(target.querySelector('[role="alertdialog"]')).toBeNull()
    expect(editor.layerOperationBlocker()).toBeNull()
    expect(editor.canRedo).toBe(true)
  })

  function dragEvent(type: string, dataTransfer = new DataTransfer()) {
    // happy-dom's DragEvent omits dataTransfer from its constructor options.
    const event = new Event(type, { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'dataTransfer', { value: dataTransfer })
    return event
  }

  it('uses the same move transaction and focus destination for drag/drop', async () => {
    const handle = grip(1)
    expect(handle.getAttribute('draggable')).toBe('true')
    const dataTransfer = new DataTransfer()
    handle.dispatchEvent(dragEvent('dragstart', dataTransfer))
    flushSync()
    expect(target.querySelector('.operation-feedback')?.textContent).toMatch(/Moving Lower/)
    row(2).dispatchEvent(dragEvent('dragover', dataTransfer))
    flushSync()
    expect(row(2).classList.contains('drop-target')).toBe(true)
    row(2).querySelector('th')!.dispatchEvent(dragEvent('drop', dataTransfer))
    flushSync()
    await tick()
    expect(editor.hostLegendLayerNames).toEqual(['Base', 'Raise', 'Lower'])
    expect(editor.draftKeymap!.layers[0][0]).toEqual(parseKeyBinding('&mo 1'))
    expect(editor.undoStack).toHaveLength(1)
    await vi.waitFor(() => expect(document.activeElement).toBe(grip(2)))
  })

  it.each(['same', 'zero', 'cancel', 'escape', 'external'])('drag %s leaves the document, source, redo, view and persistence untouched', async mode => {
    editor.duplicateLayer(0)
    editor.undo()
    const before = {
      document: editor.draftKeymap, source: editor.clipboardOriginalSource,
      snapshot: editor.layerOperationSnapshot, undo: editor.undoStack, redo: editor.redoStack,
      view: editor.layerView, dirty: editor.isDirty
    }
    const persist = vi.spyOn(editor, 'schedulePersist')
    const handle = grip(1)
    if (mode !== 'external') handle.dispatchEvent(dragEvent('dragstart'))
    if (mode === 'cancel') handle.dispatchEvent(dragEvent('dragend'))
    else if (mode === 'escape') handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    else row(mode === 'zero' ? 0 : 1).dispatchEvent(dragEvent('drop'))
    flushSync()
    await tick()
    expect(editor.draftKeymap).toBe(before.document)
    expect(editor.clipboardOriginalSource).toBe(before.source)
    expect(editor.layerOperationSnapshot).toBe(before.snapshot)
    expect(editor.undoStack).toBe(before.undo)
    expect(editor.redoStack).toBe(before.redo)
    expect(editor.layerView).toBe(before.view)
    expect(editor.isDirty).toBe(before.dirty)
    expect(persist).not.toHaveBeenCalled()
    if (mode !== 'external') await vi.waitFor(() => expect(document.activeElement).toBe(handle))
    expect(editor.layerOperationBlocker()).toBeNull()
  })

  it('keeps layer zero fixed and exposes one dedicated grip per row alongside five non-draggable buttons', async () => {
    expect(actions().querySelector('thead tr:last-child th:last-child')?.textContent).toBe('Priority & actions')
    for (const index of [0, 1, 2]) {
      expect(grip(index).getAttribute('draggable')).toBe(String(index > 0))
      expect(grip(index).querySelectorAll('svg circle')).toHaveLength(6)
      const buttons = row(index).querySelectorAll('button')
      expect(buttons).toHaveLength(5)
      for (const button of buttons) expect(button.getAttribute('draggable')).not.toBe('true')
    }
    for (const label of ['Move up layer Lower (1)', 'Move down layer Raise (2)']) {
      expect(button(label).getAttribute('aria-disabled')).toBe('true')
      await click(label)
    }
    for (const label of ['Move up layer Base (0)', 'Move down layer Base (0)']) {
      expect(button(label).getAttribute('aria-disabled')).toBe('true')
      await click(label)
      expect(actions().querySelector('.operation-feedback')?.textContent).toBe(
        'Layer 0 stays fixed. Duplicate it to append a non-default copy.'
      )
    }
    expect(grip(0).dispatchEvent(dragEvent('dragstart'))).toBe(false)
    flushSync()
    expect(actions().querySelector('.operation-feedback')?.textContent).toContain('Layer 0 stays fixed')
    expect(editor.undoStack).toHaveLength(0)
    await click('Duplicate layer Base (0)')
    expect(editor.hostLegendLayerNames.at(-1)).toBe('Base copy')
  })

  it.each(['local', 'github'] as const)('keeps the %s provenance refusal visible without mutation', async source => {
    const selection = { layout: [{ x: 0, y: 0, row: 0, col: 0 }], keymap: fixture() }
    await editor.selectKeyboard(source === 'github'
      ? { ...selection, source, github: { repository: 'synthetic/repo', branch: 'test' } }
      : { ...selection, source })
    flushSync()
    const before = editor.draftKeymap
    await click('Duplicate layer Lower (1)')
    expect(target.querySelector('.operation-feedback')?.textContent).toMatch(/source|provenance/i)
    await click('Move down layer Lower (1)')
    expect(target.querySelector('.operation-feedback')?.textContent).toMatch(/source|provenance/i)
    expect(editor.draftKeymap).toBe(before)
    expect(editor.undoStack).toHaveLength(0)
  })

  it('surfaces the core unsafe-source diagnostic for keyboard and drag moves', async () => {
    const source = '#include "external.dtsi"\n/ { keymap { compatible = "zmk,keymap"; base { bindings = <&kp A>; }; lower { bindings = <&kp B>; }; raise { bindings = <&kp C>; }; }; };'
    await editor.selectKeyboard({ source: 'clipboard', layout: [{ x: 0, y: 0, row: 0, col: 0 }], keymap: parseKeymap(parseDtsKeymap(source)), clipboardOriginalSource: source })
    flushSync()
    const before = editor.draftKeymap
    await click('Move down layer lower (1)')
    const diagnostic = target.querySelector('.operation-feedback')?.textContent
    expect(diagnostic).toMatch(/source: unverified include.*#include/)
    grip(1).dispatchEvent(dragEvent('dragstart'))
    row(2).dispatchEvent(dragEvent('drop'))
    flushSync()
    expect(target.querySelector('.operation-feedback')?.textContent).toBe(diagnostic)
    expect(editor.draftKeymap).toBe(before)
    expect(editor.clipboardOriginalSource).toBe(source)
    expect(editor.isDirty).toBe(false)
  })

  it('keeps a stale drag refusal visible through focusout and restores source focus', async () => {
    const source = grip(1)
    const strip = target.querySelector('.host-legend-strip')!
    const panel = actions()
    const status = panel.querySelector('.operation-feedback')!
    source.dispatchEvent(dragEvent('dragstart'))
    flushSync()
    editor.renameLayer(1, 'New name')
    const updated = editor.draftKeymap
    const control = grip(2)
    control.focus()
    control.dispatchEvent(dragEvent('drop'))
    flushSync()
    control.blur()
    strip.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }))
    flushSync()
    expect(panel.querySelector('.operation-feedback')).toBe(status)
    expect(disclosure().getAttribute('aria-expanded')).toBe('true')
    await tick()
    flushSync()
    expect(editor.draftKeymap).toBe(updated)
    expect(grip(1)).toBe(source)
    await vi.waitFor(() => expect(document.activeElement).toBe(source))
    flushSync()
    expect(actions().querySelector('.operation-feedback')).toBe(status)
    expect(status.textContent).toBe('The document changed. Choose the layer again before moving it.')
    expect(status.getAttribute('aria-live')).toBe('polite')
    expect(disclosure().getAttribute('aria-expanded')).toBe('true')
    expect(panel.closest('#layer-details-area')?.hasAttribute('hidden')).toBe(false)
    expect(status.isConnected).toBe(true)
  })

  it('rechecks other mounted draft guards at drop and does not discard them', async () => {
    grip(1).dispatchEvent(dragEvent('dragstart'))
    const unregister = editor.registerLayerOperationGuard(() => 'test key')
    row(2).dispatchEvent(dragEvent('drop'))
    flushSync()
    expect(target.querySelector('.operation-feedback')?.textContent).toMatch(/Close the test key draft/)
    expect(editor.layerOperationBlocker()).toMatch(/test key/)
    expect(editor.undoStack).toHaveLength(0)
    unregister()
  })

  it('keeps action focus on pointer exit and hides the panel when explicitly folded', () => {
    const move = button('Move down layer Lower (1)')
    const toggle = disclosure()
    const details = target.querySelector<HTMLDivElement>('#layer-details-area')
    expect(move.closest('table')).toBe(actions().querySelector('table'))
    move.focus()
    target.querySelector('.host-legend-strip')!.dispatchEvent(new MouseEvent('mouseleave'))
    flushSync()
    expect(document.activeElement).toBe(move)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(toggle.textContent?.trim()).toBe('Manage layers & rules')

    toggle.focus()
    toggle.click()
    flushSync()
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(toggle.textContent?.trim()).toBe('Manage layers & rules')
    expect(details?.hidden).toBe(true)
    expect(move.isConnected).toBe(false)
    expect(target.querySelector('button[aria-label="Show L1 Lower"]')).toBeInstanceOf(HTMLButtonElement)

    toggle.click()
    flushSync()
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(details?.hidden).toBe(false)
    expect(button('Move down layer Lower (1)').isConnected).toBe(true)
  })

  it('appends an independent copy in one transaction and keeps focus on its source control', async () => {
    const shown = [...editor.layerView.shown]
    await click('Duplicate layer Lower (1)')
    expect(editor.hostLegendLayerNames).toEqual(['Base', 'Lower', 'Raise', 'Lower copy'])
    expect(editor.draftKeymap!.layers[3]).toEqual(editor.draftKeymap!.layers[1])
    expect(editor.draftKeymap!.layers[3]).not.toBe(editor.draftKeymap!.layers[1])
    expect(editor.undoStack).toHaveLength(1)
    expect(editor.layerView.shown).toEqual(shown)
    expect(document.activeElement).toBe(button('Duplicate layer Lower (1)'))
    expect(target.querySelector('.operation-feedback')?.textContent).toContain('Lower copy')
    editor.undo()
    expect(editor.hostLegendLayerNames).toEqual(['Base', 'Lower', 'Raise'])
    editor.redo()
    expect(editor.hostLegendLayerNames).toEqual(['Base', 'Lower', 'Raise', 'Lower copy'])
  })
})
