import {
  addHostLanguage,
  encodeKlc,
  hostLayout,
  hostLayoutToKeylayout,
  type HostLegendView,
  type KeyBindingNode,
  type ParsedKeymap
} from '@keymap-editor/keymap-core'
import { flushSync, mount, unmount } from 'svelte'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { editor } from '../editor.svelte.js'
import { clearHostLayoutStore, loadUserHostLayouts } from '../host-layout-store'
import HostPipeline from './HostPipeline.svelte'
import HostLegendPicker from './HostLegendPicker.svelte'

const happyComment = document.createComment('')
const CommentCtor = Object.getPrototypeOf(happyComment).constructor
if (!(happyComment instanceof Comment)) {
  Object.defineProperty(globalThis, 'Comment', {
    configurable: true,
    writable: true,
    value: CommentCtor
  })
}

function openLayoutId(view: HostLegendView): string | null {
  if (view.open == null) return null
  return view.columns.find(column => column.language === view.open)?.layoutId ?? null
}

function kp(code: string): KeyBindingNode {
  return { value: '&kp', params: [{ value: code, params: [] }] }
}

function keymapOf(names: string[], layer0: KeyBindingNode[] = [kp('E')]): ParsedKeymap {
  return {
    layer_names: names,
    layers: names.map((_, layer) =>
      layer0.map((node, key) =>
        layer === 0 ? node : kp(key === 0 ? `F${layer}` : 'X')
      )
    )
  }
}

describe('HostLegendPicker', () => {
  let target: HTMLDivElement
  let pipeline: ReturnType<typeof mount> | undefined
  let view: ReturnType<typeof mount> | undefined

  beforeEach(async () => {
    editor.resetForTests()
    await clearHostLayoutStore()
    target = document.createElement('div')
    document.body.appendChild(target)
  })

  afterEach(() => {
    if (pipeline) unmount(pipeline)
    pipeline = undefined
    if (view) unmount(view)
    view = undefined
    target?.remove()
    editor.resetForTests()
  })

  async function open(keymap: ParsedKeymap, { unfolded = true, forceOpen = false } = {}) {
    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap
    })
    pipeline = mount(HostPipeline, { target })
    view = mount(HostLegendPicker, { target, props: { forceOpen } })
    flushSync()
    if (unfolded && !forceOpen) detailsButton().click()
    flushSync()
  }

  function panelRows(): HTMLTableRowElement[] {
    return [...target.querySelectorAll('.legend-panel tbody tr')].filter(
      (el): el is HTMLTableRowElement => el instanceof HTMLTableRowElement
    )
  }

  function detailsButton() {
    return target.querySelector<HTMLButtonElement>('[aria-controls="layer-details-area"]')!
  }

  function strip() {
    return target.querySelector<HTMLElement>('[role="region"][aria-label="Layer"]')!
  }

  it('keeps the two firmware columns independent of Host controls', async () => {
    await open(keymapOf(['Base', 'Raise']))
    const cue = () => target.querySelector('.host-pipeline .layout-cue')?.textContent
    await editor.commitHostMap(addHostLanguage(editor.hostLegend, 'de'))
    flushSync()
    expect([...strip().querySelectorAll('thead th')].map(th => th.textContent)).toEqual(['Layer', 'Priority & actions'])
    expect(panelRows().every(row => row.cells.length === 2)).toBe(true)
    expect(strip().querySelector('.profile-trigger, .lang-head, .pairs-trigger')).toBeNull()
    expect(strip().textContent).not.toMatch(/OS keyboard layout|Sample key|eE/)

    const firmwareBefore = editor.draftKeymap
    await editor.setHostKeyLevel('de', 'E', 0, '€')
    flushSync()
    expect(cue()).toContain('Custom OS layout is saved in this browser only (.keymap unchanged).')
    expect(cue()).toContain('Host → Export (Linux / Windows / macOS)')
    expect(editor.draftKeymap).toBe(firmwareBefore)
  })

  it.each([
    { hostSnapshotError: undefined, kind: 'shareable on GitHub', cue: 'can be shared in a GitHub commit' },
    { hostSnapshotError: 'invalid' as const, kind: 'browser-local', cue: 'is saved in this browser only' }
  ])('uses the same $kind classification for the profile and cue', async ({ hostSnapshotError, kind, cue }) => {
    await editor.selectKeyboard({
      source: 'github',
      github: { repository: 'acme/profile-cue', branch: 'main', keymapPath: 'config/a.keymap', headSha: 's' },
      layout: [{ x: 0, y: 0 }],
      keymap: keymapOf(['Base']),
      hostSnapshotError
    })
    editor.beginCopyHostProfile('en', 'system-us')
    expect(await editor.confirmHostProfileName('English (Custom)')).toBeNull()
    pipeline = mount(HostPipeline, { target })
    view = mount(HostLegendPicker, { target, props: { forceOpen: true } })
    flushSync()

    const trigger = target.querySelector<HTMLButtonElement>('.profile-trigger')!
    expect(trigger.getAttribute('aria-label')).toBe(`Profile English: English (Custom) · Custom · ${kind}`)
    expect(target.querySelector('.host-pipeline .layout-cue')?.textContent).toContain(cue)
  })

  it('places both add controls directly under the table and keeps an empty live region mounted', async () => {
    await open(keymapOf(['Base', 'Lower', 'Raise', 'Adjust']))
    const footer = strip().querySelector('.legend-table + .layer-action-footer')!
    expect(footer.querySelector('.add-layer + .add-when.ui-btn')?.getAttribute('data-variant')).toBe('accentOutline')
    const status = strip().querySelector('.operation-feedback[role="status"][aria-live="polite"]')
    expect(status?.textContent).toBe('')
    strip().querySelector<HTMLButtonElement>('[data-layer-action="duplicate"]')!.click()
    flushSync()
    expect(strip().querySelector('.operation-feedback[role="status"]')).toBe(status)
    expect(status?.textContent).toBeTruthy()
  })

  it('guards layer operations while a layer name is staged', async () => {
    await open(keymapOf(['Base', 'Raise']))
    const name = target.querySelector<HTMLButtonElement>('[data-layer-action="rename"]')!
    name.click()
    flushSync()
    expect(editor.layerOperationBlocker?.()).toMatch(/layer name/)
    target.querySelector('.action-form input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    flushSync()
    expect(editor.layerOperationBlocker?.()).toBeNull()
  })

  it('guards pending deletion and conditional drafts independently', async () => {
    await open(keymapOf(['Base', 'Lower', 'Raise', 'Adjust']))
    const region = strip()
    target.querySelector('[aria-label="Delete layer Lower (1)"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    flushSync()
    expect(editor.layerOperationBlocker()).toMatch(/layer deletion/)
    region.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    flushSync()
    expect(editor.layerOperationBlocker()).toBeNull()
    ;(target.querySelector('.add-when') as HTMLButtonElement).click()
    flushSync()
    expect(editor.layerOperationBlocker()).toMatch(/conditional rule/)
    ;(target.querySelector('.when-cancel') as HTMLButtonElement).click()
    flushSync()
    expect(editor.layerOperationBlocker()).toBeNull()
  })

  it.each(['Cancel', 'Escape'])('returns keyboard focus to Add conditional layer on %s', async method => {
    await open(keymapOf(['Base', 'Lower', 'Raise', 'Adjust']))
    const trigger = () => target.querySelector<HTMLButtonElement>('.add-when')!
    trigger().focus()
    trigger().click()
    flushSync()
    const group = target.querySelector('[role="group"][aria-label="Conditional layers"]')!
    const firstHold = group.querySelector<HTMLButtonElement>('[aria-label="Hold Lower"]')!
    await vi.waitFor(() => expect(document.activeElement).toBe(firstHold))
    if (method === 'Escape') {
      firstHold.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    } else {
      group.querySelector<HTMLButtonElement>('.when-cancel')!.click()
    }
    flushSync()
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger()))
    expect(editor.layerOperationBlocker()).toBeNull()
  })

  it.each(['Escape', 'Cancel'])('returns focus to Add Layer on %s if redo exhausts the draft', async method => {
    await open(keymapOf(['Base', 'Lower', 'Raise', 'Adjust']))
    const note = strip().querySelector('.when-note[role="status"]')
    expect(note?.textContent).toBe('')
    editor.updateConditionalLayers([{ id: 'tri', ifLayers: [1, 2], thenLayer: 3 }])
    editor.undo()
    flushSync()
    strip().querySelector<HTMLButtonElement>('.add-when')!.click()
    flushSync()
    await vi.waitFor(() => expect(document.activeElement).toBe(strip().querySelector('.when-chip')))
    editor.redo()
    flushSync()
    expect(strip().querySelector('.when-note[role="status"]')).toBe(note)
    expect(note?.textContent).toContain('No conditional pairs')
    const cancel = strip().querySelector<HTMLButtonElement>('.when-cancel')!
    cancel.focus()
    if (method === 'Escape') cancel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    else cancel.click()
    await vi.waitFor(() => expect(document.activeElement).toBe(strip().querySelector('.add-layer')))
    expect(editor.layerOperationBlocker()).toBeNull()
  })

  it.each([false, true])('restores focus after removing conditional rules (drafting: %s)', async drafting => {
    await open({
      ...keymapOf(['Base', 'Lower', 'Raise', 'Adjust', 'Extra']),
      conditionalLayers: [
        { id: 'first', ifLayers: [0, 1], thenLayer: 2 },
        { id: 'second', ifLayers: [0, 2], thenLayer: 3 },
        { id: 'third', ifLayers: [1, 2], thenLayer: 3 }
      ]
    })
    const add = target.querySelector<HTMLButtonElement>('.add-when')!
    if (drafting) {
      add.click()
      flushSync()
      await vi.waitFor(() => expect(document.activeElement).toBe(target.querySelector('.when-chip')))
    }
    const [first, second, third] = target.querySelectorAll<HTMLButtonElement>('.when-remove')
    second.focus()
    second.click()
    await vi.waitFor(() => expect(document.activeElement).toBe(third))
    third.click()
    await vi.waitFor(() => expect(document.activeElement).toBe(first))
    first.click()
    await vi.waitFor(() => expect(document.activeElement).toBe(drafting ? target.querySelector('.when-chip') : add))
  })

  it('keeps all firmware layers manageable while languages are stacked', async () => {
    await open(keymapOf(['default', 'raise', 'adjust']))
    const note = strip().querySelector('.stack-note[role="status"]')
    expect(note?.textContent).toBe('')
    editor.hostLegend = addHostLanguage(addHostLanguage(editor.hostLegend, 'ru'), 'uk')
    editor.multilangView = true
    flushSync()
    expect(strip().querySelector('.stack-note[role="status"]')).toBe(note)
    expect(note?.textContent).toContain('L1+ hidden')
    expect(panelRows().map(row => row.querySelector('.layer-name')?.textContent)).toEqual(['default', 'raise', 'adjust'])
    expect(panelRows()[1].querySelector('th')?.getAttribute('aria-label')).toContain('L1 raise, hidden on keycaps in Stack mode')
    for (const row of panelRows()) expect(row.querySelectorAll('.row-actions button')).toHaveLength(5)
    panelRows()[2].querySelector<HTMLButtonElement>('[data-layer-action="rename"]')!.click()
    flushSync()
    expect(strip().querySelector('.rename-row input')).toHaveProperty('value', 'adjust')
    const hidden = strip().querySelectorAll<HTMLButtonElement>('.layer-switch')[1]
    expect(hidden.disabled).toBe(true)
    expect(hidden.getAttribute('aria-pressed')).toBe('false')
    expect(hidden.getAttribute('aria-label')).toContain('hidden while Stack is on')
    expect(hidden.querySelectorAll('svg path')).toHaveLength(2)
    expect(target.querySelector('[aria-label="Russian stays on the key while languages are stacked"]')).toHaveProperty('disabled', true)
  })

  it('shows every layer as a toggle before the table is unfolded', async () => {
    const names = Array.from({ length: 9 }, (_, i) => `L${i}`)
    await open(keymapOf(names), { unfolded: false })
    expect(panelRows()).toHaveLength(0)
    expect(strip().querySelector('.remember')).toBeNull()
    expect(detailsButton().getAttribute('aria-expanded')).toBe('false')
    expect([...strip().querySelectorAll('.switch-name')].map(el => el.textContent)).toEqual(names)
    const switches = [...strip().querySelectorAll<HTMLButtonElement>('.layer-switch')]
    expect(detailsButton().textContent?.trim()).toBe('Manage layers & rules')
    expect(detailsButton().querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
    expect(detailsButton().parentElement?.lastElementChild).toBe(detailsButton())
    expect(switches.map(button => button.querySelector('.layer-index')?.textContent)).toEqual(names)
    expect(strip().querySelector('.switch-state')).toBeNull()
    expect(switches.every(button => button.hasAttribute('aria-pressed'))).toBe(true)
    switches[8]!.focus()
    switches[8]!.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }))
    flushSync()
    expect(editor.legendHover).toMatchObject({ layer: 8 })
    expect(panelRows()).toHaveLength(0)
    switches[8]!.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }))
    flushSync()
    expect(editor.legendHover).toBeNull()

    detailsButton().click()
    flushSync()
    expect(detailsButton().getAttribute('aria-expanded')).toBe('true')
    expect(panelRows().map(row => row.querySelector('.layer-name')?.textContent?.trim())).toEqual(names)
    expect(strip().querySelector('.remember')).toBeNull()
    expect(panelRows().map(row => row.querySelector('th strong')?.textContent)).toEqual(names)
    expect(strip().querySelector('.action-list, .layer-actions')).toBeNull()
    strip().dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }))
    strip().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    flushSync()
    expect(panelRows()).toHaveLength(names.length)

    detailsButton().click()
    flushSync()
    expect(detailsButton().getAttribute('aria-expanded')).toBe('false')
    expect(panelRows()).toHaveLength(0)
  })

  it('shows the in-flow table when forced open by the coach tour', async () => {
    await open(keymapOf(['Base', 'Raise']), { forceOpen: true })
    expect(detailsButton().getAttribute('aria-expanded')).toBe('true')
    expect(strip().querySelector('[data-tour="legend-main"] table')).toBeInstanceOf(HTMLTableElement)
    expect(strip().querySelector('[data-tour="layer-eye"]')).toBeInstanceOf(HTMLButtonElement)
  })

  it('keeps the board spotlight on E and gates both layer surfaces with Colors', async () => {
    await open(keymapOf(['Base', 'Raise'], [kp('A'), kp('E')]))
    expect(editor.legendAnchorIndex).toBe(1)
    const colors = strip().querySelector<HTMLButtonElement>('[aria-label="Layer colors"]')!
    const pill = strip().querySelector<HTMLButtonElement>('.layer-switch')!
    for (const enabled of [false, true, false]) {
      expect(colors.getAttribute('aria-pressed')).toBe(String(enabled))
      for (const surface of [pill, panelRows()[0]]) {
        expect(surface.style.getPropertyValue('--layer-tone')).toBe(enabled ? 'var(--layer-tone-0)' : '')
      }
      colors.click()
      flushSync()
    }
  })

  it('toggles layer0 to a raw ZMK row instead of hiding it', async () => {
    await open(keymapOf(['default', 'raise']), { unfolded: false })
    const shownBefore = editor.layerView.shown
    const eye = target.querySelector('.legend-panel [aria-label="Show host legend L0 default"]')
    if (!(eye instanceof HTMLButtonElement)) throw new Error('missing layer0 eye')
    expect(eye.getAttribute('aria-pressed')).toBe('true')
    eye.click()
    flushSync()
    expect(eye.querySelectorAll('svg path')).toHaveLength(2)
    expect(editor.layerView.layer0Raw).toBe(true)
    expect(editor.layerView.shown).toEqual(shownBefore)
    expect(eye.getAttribute('aria-pressed')).toBe('false')
    eye.click()
    flushSync()
    expect(eye.querySelectorAll('svg path')).toHaveLength(1)
    expect(editor.layerView.layer0Raw).toBe(false)
    expect(eye.getAttribute('aria-pressed')).toBe('true')
  })

  it('toggles visibility through toggleShownLayer while folded', async () => {
    await open(keymapOf(['default', 'raise']), { unfolded: false })
    const eye = target.querySelector('.legend-panel [aria-label="Show L1 raise"]')
    if (!(eye instanceof HTMLButtonElement)) throw new Error('missing raise eye')
    eye.click()
    flushSync()
    expect(editor.layerView.shown).toEqual([0, 2, 3])
  })

  it('adds a transparent Layer #2 from the table footer', async () => {
    await open(keymapOf(['default', 'raise']), { unfolded: false })
    expect(target.querySelector('.legend-panel .add-layer')).toBeNull()
    detailsButton().click()
    flushSync()

    const add = target.querySelector('.legend-panel .add-layer')
    if (!(add instanceof HTMLButtonElement)) throw new Error('missing Add Layer')
    add.click()
    flushSync()
    expect(editor.draftKeymap?.layer_names).toEqual(['default', 'raise', 'Layer #2'])
    expect(editor.draftKeymap?.layers).toHaveLength(3)
    expect(editor.draftKeymap?.layers[2]).toEqual([{ value: '&trans', params: [] }])
  })

  it('distinguishes previewed layers from conditional partners without toggling visibility', async () => {
    await open({
      ...keymapOf(['Base', 'Lower', 'Raise', 'Adjust']),
      conditionalLayers: [{ id: 'adjust', ifLayers: [1, 2], thenLayer: 3 }]
    }, { unfolded: false })
    const pills = [...strip().querySelectorAll('.layer-switch')]
    const pressed = () => pills.map(pill => pill.getAttribute('aria-pressed'))
    const initial = pressed()
    const marked = (items: Element[], name = 'highlighted') =>
      items.flatMap((item, index) => item.classList.contains(name) ? [index] : [])

    flushSync(() => editor.setLegendHover({ kind: 'layer', layer: 1, origin: 'key' }))
    expect(marked(pills)).toEqual([1])
    flushSync(() => detailsButton().click())
    expect(marked(panelRows())).toEqual([1])
    expect(marked(panelRows(), 'when-peer')).toEqual([3])

    flushSync(() => editor.setLegendHover({ kind: 'layers', layers: [1, 2], source: 3, origin: 'key' }))
    expect(marked(pills)).toEqual([1, 2, 3])
    expect(marked(panelRows())).toEqual([1, 2, 3])
    expect(marked(panelRows(), 'when-peer')).toEqual([1, 2])
    expect(pressed()).toEqual(initial)

    flushSync(() => editor.setLegendHover(null))
    expect(marked(pills)).toEqual([])
    expect(marked(panelRows())).toEqual([])
    expect(marked(panelRows(), 'when-peer')).toEqual([])
    expect(marked(panelRows(), 'when-then')).toEqual([3])
  })

  it('clears the conditional preview only when a layer drag starts successfully', async () => {
    await open({
      ...keymapOf(['Base', 'Lower', 'Raise', 'Adjust']),
      conditionalLayers: [{ id: 'adjust', ifLayers: [1, 2], thenLayer: 3 }]
    })
    const [, lower, , adjust] = panelRows()
    const handle = adjust.querySelector('.drag-handle')!
    const dataTransfer = new DataTransfer()
    const drag = (type: string) =>
      Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer })
    flushSync(() => adjust.dispatchEvent(new MouseEvent('mouseenter')))
    const unblock = editor.registerLayerOperationGuard(() => 'key binding')
    expect(handle.dispatchEvent(drag('dragstart'))).toBe(false)
    unblock()
    expect(editor.legendHover).toEqual({ kind: 'layers', layers: [1, 2], source: 3 })
    expect(lower.classList.contains('highlighted')).toBe(true)

    expect(handle.dispatchEvent(drag('dragstart'))).toBe(true)
    expect(editor.legendHover).toBeNull()
    flushSync(() => lower.dispatchEvent(drag('dragover')))
    expect(lower.classList.contains('drop-target')).toBe(true)
    expect(strip().querySelector('.highlighted, .when-peer')).toBeNull()
    handle.dispatchEvent(drag('dragend'))
  })

  it('marks the then-layer and offers more pairs after adding a layer', async () => {
    await open({
      ...keymapOf(['Base', 'Lower', 'Raise', 'Adjust']),
      conditionalLayers: [
        { id: 'when_lower_raise', ifLayers: [1, 2], thenLayer: 3 }
      ]
    })

    const adjust = target.querySelector('.legend-panel tr[data-layer="3"]')
    expect(adjust?.textContent).not.toContain('when Lower')
    expect(adjust?.classList.contains('when-then')).toBe(true)
    expect(adjust?.querySelector('.layer-name')?.getAttribute('title')).toBe(
      'When Lower and Raise are held, show Adjust'
    )
    adjust?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }))
    flushSync()
    expect(editor.legendHover).toEqual({ kind: 'layers', layers: [1, 2], source: 3 })
    expect(
      target.querySelector('.legend-panel tr[data-layer="1"]')?.classList.contains('when-peer')
    ).toBe(true)
    expect(adjust?.classList.contains('when-peer')).toBe(false)

    const lower = target.querySelector('.legend-panel tr[data-layer="1"]')
    lower?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }))
    flushSync()
    expect(editor.legendHover).toEqual({ kind: 'layer', layer: 1 })
    expect(adjust?.classList.contains('when-peer')).toBe(true)

    expect(strip().querySelector('.add-when')).toBeNull()
    expect(strip().querySelector('.when-note[role="status"]')?.textContent).toContain('No conditional pairs')
    strip().querySelector<HTMLButtonElement>('.add-layer')!.click()
    flushSync()
    expect(strip().querySelector('.add-when')).toBeTruthy()
  })

  it('only offers unused non-base pairs and focuses the new rule when exhausted', async () => {
    const odd = { id: 'covered', ifLayers: [2, 3], thenLayer: 1 }
    await open({ ...keymapOf(['Base', 'Lower', 'Raise', 'Adjust']), conditionalLayers: [odd] })
    strip().querySelector<HTMLButtonElement>('.add-when')!.click()
    flushSync()
    const chip = (label: string) => strip().querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)
    expect(chip('Hold Base')).toBeNull()
    expect(chip('Show Base')).toBeNull()
    expect(chip('Hold Adjust')?.disabled).toBe(true)
    expect(chip('Show Raise')?.disabled).toBe(true)
    chip('Hold Lower')!.click()
    chip('Hold Raise')!.click()
    chip('Show Adjust')!.click()
    flushSync()
    strip().querySelector<HTMLButtonElement>('.when-commit')!.click()
    await vi.waitFor(() => expect(document.activeElement).toBe(strip().querySelectorAll('.when-remove')[1]))
    expect(strip().querySelector('.add-when')).toBeNull()
    expect(editor.draftKeymap?.conditionalLayers).toEqual([
      odd, { id: 'when_lower_raise', ifLayers: [1, 2], thenLayer: 3 }
    ])
    editor.undo()
    flushSync()
    expect(editor.draftKeymap?.conditionalLayers).toEqual([odd])
    expect(strip().querySelector('.add-when')).toBeTruthy()
  })

  it('leaves unparsed conditional blocks in the original file', async () => {
    await editor.selectKeyboard({ source: 'local', layout: [{ x: 0, y: 0 }],
      keymap: keymapOf(['Base', 'Lower', 'Raise', 'Adjust']), warnings: ['conditional_layers_unparsed'] })
    view = mount(HostLegendPicker, { target, props: { forceOpen: true } })
    flushSync()
    expect(strip().querySelector('.add-when')).toBeNull()
    expect(strip().querySelector('.when-note')?.textContent).toContain('Unparsed')
    editor.updateConditionalLayers([{ id: 'new', ifLayers: [1, 2], thenLayer: 3 }])
    expect(editor.draftKeymap?.conditionalLayers).toBeUndefined()
  })

  it('drops a conditional layer when deleting its shown layer', async () => {
    await open({
      ...keymapOf(['Base', 'Lower', 'Raise', 'Adjust']),
      conditionalLayers: [
        { id: 'when_lower_raise', ifLayers: [1, 2], thenLayer: 3 }
      ]
    })
    const remove = target.querySelector('.legend-panel [aria-label="Delete layer Adjust (3)"]')
    if (!(remove instanceof HTMLButtonElement)) throw new Error('missing delete')
    remove.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    flushSync()
    const confirm = target.querySelector('.legend-panel .confirm-delete')
    if (!(confirm instanceof HTMLButtonElement)) throw new Error('missing confirm')
    confirm.click()
    flushSync()
    expect(editor.draftKeymap?.layer_names).toEqual(['Base', 'Lower', 'Raise'])
    expect(editor.draftKeymap?.conditionalLayers).toEqual([])
  })

  it('focuses Delete in the alertdialog and cancels on Escape', async () => {
    await open(keymapOf(['Base', 'Lower']))
    const region = strip()
    const remove = target.querySelector('.legend-panel [aria-label="Delete layer Lower (1)"]')
    if (!(remove instanceof HTMLButtonElement)) throw new Error('missing delete')
    remove.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    flushSync()

    const dialog = target.querySelector('.legend-panel [role="alertdialog"]')
    expect(dialog?.getAttribute('aria-modal')).toBe('true')
    const confirm = target.querySelector('.legend-panel .confirm-delete')
    if (!(confirm instanceof HTMLButtonElement)) throw new Error('missing confirm')
    expect(document.activeElement).toBe(confirm)

    region.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    )
    flushSync()
    expect(target.querySelector('.legend-panel [role="alertdialog"]')).toBeNull()
    expect(editor.draftKeymap?.layer_names).toEqual(['Base', 'Lower'])
  })

  it('closes the import pane with Escape before the profile menu', async () => {
    await open(keymapOf(['default']))
    const pane = openImport()
    expect(pane?.getAttribute('aria-modal')).toBe('true')
    expect(pane?.contains(document.activeElement)).toBe(true)

    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    )
    flushSync()
    expect(target.querySelector('.profile-import')).toBeNull()
    expect(target.querySelector('.profile-list')).not.toBeNull()

    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    )
    flushSync()
    expect(target.querySelector('.profile-list')).toBeNull()
    expect(detailsButton().getAttribute('aria-expanded')).toBe('true')
  })

  it('puts a profile menu after each language flag', async () => {
    await open(keymapOf(['default']))
    const triggers = [...target.querySelectorAll('.host-pipeline .profile-trigger')]
    expect(triggers.map(el => el.getAttribute('aria-label'))).toEqual([
      'Profile English: System · OS built-in'
    ])
    expect(target.querySelector('.host-pipeline .add-language')?.textContent).toContain('Lang')
    const english = triggers[0]
    if (!(english instanceof HTMLButtonElement)) throw new Error('missing English profile')
    expect(english.textContent?.trim()).toBe('OS built-in')
    english.click()
    flushSync()
    const items = [...target.querySelectorAll('.profile-list .profile-item')].map(
      el => el.textContent?.trim()
    )
    expect(items).toEqual(['System', 'macOS US'])
    const system = [...target.querySelectorAll('.profile-list .profile-item')].find(
      el => el.textContent?.trim() === 'System'
    )
    if (!(system instanceof HTMLButtonElement)) throw new Error('missing system option')
    system.click()
    flushSync()
    expect(editor.hostLegend.columns[0].layoutId).toBe('system-us')
    expect(editor.activeProfileId('en')).toBe('system-us')
  })

  it('lists Russian system variants and copies from a row', async () => {
    await open(keymapOf(['default']))
    chooseLanguage('ru')
    const russian = [...target.querySelectorAll('.host-pipeline .profile-trigger')].find(
      el => el.getAttribute('aria-label')?.startsWith('Profile Russian')
    )
    if (!(russian instanceof HTMLButtonElement)) throw new Error('missing Russian profile')
    russian.click()
    flushSync()
    const items = [...target.querySelectorAll('.profile-list .profile-item')].map(
      el => el.textContent?.trim()
    )
    expect(items[0]).toBe('System')
    expect(items).toContain('phonetic')
    expect(items.at(-1)).toBe('phonetic_mac')
    const phonetic = [...target.querySelectorAll('.profile-list .profile-item')].find(
      el => el.textContent?.trim() === 'phonetic'
    )
    if (!(phonetic instanceof HTMLButtonElement)) throw new Error('missing phonetic')
    phonetic.click()
    flushSync()
    expect(openLayoutId(editor.hostLegend)).toBe('system-ru-phonetic')
    expect(editor.activeProfileId('ru')).toBe('system-ru-phonetic')
  })

  function languageLabel(value: string): string {
    if (value === '__remove__') return 'Remove language'
    if (value === 'ru') return 'Russian'
    if (value === 'uk') return 'Ukrainian'
    if (value === 'de') return 'German'
    return value
  }

  function openAddLanguageMenu() {
    const add = target.querySelector('.host-pipeline .add-language')
    if (!(add instanceof HTMLButtonElement)) throw new Error('missing add language')
    if (add.getAttribute('aria-expanded') !== 'true') {
      add.click()
      flushSync()
    }
  }

  function chooseLanguage(value: string) {
    const label = languageLabel(value)
    let menuItem = [...target.querySelectorAll('.host-pipeline .lang-item')].find(el => {
      if (!(el instanceof HTMLButtonElement) || el.disabled) return false
      return el.textContent?.replace(/\s+/g, ' ').trim() === label
    })
    if (!(menuItem instanceof HTMLButtonElement)) {
      openAddLanguageMenu()
      menuItem = [...target.querySelectorAll('.host-pipeline .lang-item')].find(el => {
        if (!(el instanceof HTMLButtonElement) || el.disabled) return false
        return el.textContent?.replace(/\s+/g, ' ').trim() === label
      })
    }
    if (!(menuItem instanceof HTMLButtonElement)) throw new Error(`missing language ${label}`)
    // Real clicks send pointerdown first; the menu's outside-close listener must not
    // eat the following click (especially Remove language).
    menuItem.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, cancelable: true })
    )
    menuItem.click()
    flushSync()
  }

  function languageMenuLabels(): string[] {
    return [...target.querySelectorAll('.host-pipeline .lang-item')]
      .map(el => el.textContent?.replace(/\s+/g, ' ').trim())
      .filter((text): text is string => Boolean(text))
  }

  it('adds Ukrainian after the language is chosen', async () => {
    await open(keymapOf(['default']))
    openAddLanguageMenu()
    expect(languageMenuLabels()).toEqual([
      'Bulgarian',
      'Czech',
      'Danish',
      'Finnish',
      'French',
      'German',
      'Greek',
      'Hungarian',
      'Italian',
      'Norwegian',
      'Polish',
      'Portuguese',
      'Portuguese (Brazil)',
      'Romanian',
      'Russian',
      'Spanish',
      'Swedish',
      'Turkish',
      'Ukrainian'
    ])
    chooseLanguage('uk')
    expect(openLayoutId(editor.hostLegend)).toBe('system-ua')
    const flags = [...target.querySelectorAll('.host-pipeline .lang-flag img')].map(el =>
      el.getAttribute('src')
    )
    expect(flags).toEqual(['/flags/us.svg', '/flags/ua.svg'])
    const triggers = [...target.querySelectorAll('.host-pipeline .profile-trigger')]
      .filter(el => !el.closest('.lang-head.narrow'))
      .map(el => el.getAttribute('aria-label'))
    expect(triggers).toEqual(['Profile English: System · OS built-in', 'Profile Ukrainian: System · OS built-in'])
    const ukrainian = [...target.querySelectorAll('.host-pipeline .profile-trigger')].find(
      el => el.getAttribute('aria-label')?.startsWith('Profile Ukrainian')
    )
    if (!(ukrainian instanceof HTMLButtonElement)) throw new Error('missing Ukrainian profile')
    ukrainian.click()
    flushSync()
    const items = [...target.querySelectorAll('.profile-list .profile-item')].map(
      el => el.textContent?.trim()
    )
    expect(items[0]).toBe('System')
    expect(items).toEqual([
      'System',
      'macOS',
      'legacy',
      'winkeys',
      'typewriter',
      'phonetic',
      'homophonic'
    ])
    const copies = [...target.querySelectorAll('.profile-list .profile-icon')].filter(
      el => el.getAttribute('title') === 'Copy profile'
    )
    expect(copies).toHaveLength(items.length)
    expect(target.querySelector('.host-pipeline .lang-list')).toBeNull()
    const flag = target.querySelector('.host-pipeline button.lang-flag')
    if (!(flag instanceof HTMLButtonElement)) throw new Error('missing language flag')
    flag.click()
    flushSync()
    expect(languageMenuLabels()).toEqual([
      'Ukrainian',
      'Bulgarian',
      'Czech',
      'Danish',
      'Finnish',
      'French',
      'German',
      'Greek',
      'Hungarian',
      'Italian',
      'Norwegian',
      'Polish',
      'Portuguese',
      'Portuguese (Brazil)',
      'Romanian',
      'Russian',
      'Spanish',
      'Swedish',
      'Turkish',
      'Remove language'
    ])
  })

  it('adds German after Ukrainian and lists its system variants', async () => {
    await open(keymapOf(['default']))
    chooseLanguage('uk')
    await vi.waitFor(() => expect(document.activeElement).toBe(target.querySelector('[aria-label="Language Ukrainian"]')))
    const addAgain = target.querySelector('.host-pipeline .add-language')
    if (!(addAgain instanceof HTMLButtonElement)) throw new Error('missing second add language')
    addAgain.click()
    flushSync()
    expect(languageMenuLabels()).toEqual([
      'Bulgarian',
      'Czech',
      'Danish',
      'Finnish',
      'French',
      'German',
      'Greek',
      'Hungarian',
      'Italian',
      'Norwegian',
      'Polish',
      'Portuguese',
      'Portuguese (Brazil)',
      'Romanian',
      'Russian',
      'Spanish',
      'Swedish',
      'Turkish'
    ])
    chooseLanguage('de')
    expect(openLayoutId(editor.hostLegend)).toBe('system-de')
    const flags = [...target.querySelectorAll('.host-pipeline .lang-flag img')].map(el =>
      el.getAttribute('src')
    )
    expect(flags).toEqual(['/flags/us.svg', '/flags/ua.svg', '/flags/de.svg'])
    const german = [...target.querySelectorAll('.host-pipeline .profile-trigger')].find(
      el => el.getAttribute('aria-label')?.startsWith('Profile German')
    )
    if (!(german instanceof HTMLButtonElement)) throw new Error('missing German profile')
    german.click()
    flushSync()
    const items = [...target.querySelectorAll('.profile-list .profile-item')].map(
      el => el.textContent?.trim()
    )
    expect(items[0]).toBe('System')
    expect(items).toContain('nodeadkeys')
    expect(items).toContain('neo')
    expect(items.slice(-2)).toEqual(['noted', 'macOS German'])
    const copies = [...target.querySelectorAll('.profile-list .profile-icon')].filter(
      el => el.getAttribute('title') === 'Copy profile'
    )
    expect(copies).toHaveLength(items.length)
    const germanFlag = [...target.querySelectorAll('.host-pipeline button.lang-flag')].find(
      el => el.getAttribute('aria-label') === 'Language German'
    )
    if (!(germanFlag instanceof HTMLButtonElement)) throw new Error('missing German flag')
    germanFlag.click()
    flushSync()
    expect(languageMenuLabels()).toEqual([
      'German',
      'Bulgarian',
      'Czech',
      'Danish',
      'Finnish',
      'French',
      'Greek',
      'Hungarian',
      'Italian',
      'Norwegian',
      'Polish',
      'Portuguese',
      'Portuguese (Brazil)',
      'Romanian',
      'Russian',
      'Spanish',
      'Swedish',
      'Turkish',
      'Remove language'
    ])
    chooseLanguage('__remove__')
    await vi.waitFor(() => expect(document.activeElement).toBe(addAgain))
    expect(
      [...target.querySelectorAll('.host-pipeline .lang-flag img')].map(el => el.getAttribute('src'))
    ).toEqual(['/flags/us.svg', '/flags/ua.svg'])
    expect(target.querySelector('.host-pipeline .add-language')).toBeInstanceOf(HTMLButtonElement)
  })

  it('renames explicitly with Apply and restores focus after either outcome', async () => {
    await open(keymapOf(['default', 'raise']))
    const name = strip().querySelector('.layer-name')
    expect(name?.tagName).toBe('SPAN')
    const rename = strip().querySelector<HTMLButtonElement>('[data-layer-action="rename"]')!
    const enterName = () => {
      rename.click()
      flushSync()
      const input = strip().querySelector<HTMLInputElement>('.action-form input')!
      expect(input.closest('td')?.colSpan).toBe(2)
      expect(input.closest('tr')?.previousElementSibling).toBe(rename.closest('tr'))
      expect(input.labels?.[0]?.textContent?.trim()).toBe('Layer name')
      expect(document.activeElement).toBe(input)
      input.value = 'Lower'
      input.dispatchEvent(new Event('input', { bubbles: true }))
      flushSync()
      return input
    }

    enterName().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    flushSync()
    await vi.waitFor(() => expect(document.activeElement).toBe(rename))
    expect(editor.draftKeymap?.layer_names).toEqual(['default', 'raise'])

    enterName()
    const apply = strip().querySelector<HTMLButtonElement>('.action-form [data-variant="accent"]')!
    expect(apply.textContent).toBe('Apply')
    apply.click()
    flushSync()
    await vi.waitFor(() => expect(document.activeElement).toBe(rename))
    expect(editor.draftKeymap?.layer_names).toEqual(['Lower', 'raise'])
    expect(name?.textContent).toBe('Lower')
  })

  const importedXkb = `
    xkb_symbols "basic" {
      name[Group1]= "Imported EN";
      key <AD03> {[ Greek_alpha, Greek_ALPHA, at, numbersign ]};
    };
  `

  function englishPair(): string {
    return hostLayout(editor.activeProfileId('en'))?.byZmk.get('E')?.glyphs.slice(0, 2).join('') ?? ''
  }

  function openImport() {
    target.querySelector<HTMLButtonElement>('.profile-trigger[aria-label^="Profile English"]')!.click()
    flushSync()
    const actions = [...target.querySelectorAll<HTMLButtonElement>('.profile-list .profile-action')]
    expect(actions.map(button => button.textContent?.trim())).toEqual(['Import layout…'])
    actions[0].click()
    flushSync()
    const pane = target.querySelector<HTMLElement>('[role="dialog"][aria-label="Import layout"]')!
    expect(pane.querySelectorAll('input[type=file]')).toHaveLength(1)
    expect(pane.querySelector('input')?.accept.split(',')).toEqual(expect.arrayContaining([
      '.xkb', '.klc', '.keylayout', 'text/plain', 'application/xml'
    ]))
    return pane
  }

  function chooseLayout(file: File) {
    const input = target.querySelector<HTMLInputElement>('input[type=file][aria-label="Layout file"]')!
    const transfer = new DataTransfer()
    transfer.items.add(file)
    input.files = transfer.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
    flushSync()
  }

  function pasteLayout(text: string) {
    const input = target.querySelector<HTMLTextAreaElement>('[aria-label="Layout text"]')!
    input.value = text
    input.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
  }

  function confirmImport() {
    const confirm = target.querySelector<HTMLButtonElement>('.profile-import-actions button')!
    expect(confirm.disabled).toBe(false)
    confirm.click()
    flushSync()
  }

  it('blocks unsupported, mixed and incomplete input and reports parser errors without saving', async () => {
    await open(keymapOf(['default']))
    const pane = openImport()
    const error = () => pane.querySelector('[role=alert]')?.textContent
    for (const [text, message] of [
      ['unrelated text', 'Unsupported layout'],
      [importedXkb + 'SHIFTSTATE', 'multiple formats'],
      ['key <AD01> { [ q, Q ] };', 'xkb_symbols']
    ]) {
      pasteLayout(text)
      expect(error()).toContain(message)
      expect(pane.querySelector<HTMLButtonElement>('button')?.disabled).toBe(true)
    }
    pasteLayout('KBD\tBad\t"Missing tables"')
    confirmImport()
    await vi.waitFor(() => expect(error()).toContain('SHIFTSTATE'))
    pasteLayout('xkb_symbols "missing"')
    expect(error()).toBeUndefined()
    confirmImport()
    await vi.waitFor(() => expect(error()).toContain('no body'))
    expect(await loadUserHostLayouts()).toHaveLength(0)
    expect(englishPair()).toBe('eE')
  })

  it('lets the user reselect a corrected file at the same path without losing the preview filename', async () => {
    await open(keymapOf(['default']))
    const pane = openImport()
    const picker = pane.querySelector<HTMLInputElement>('input[type=file]')!
    const name = 'work.xkb'
    chooseLayout(new File(['xkb_symbols "broken"'], name))
    await vi.waitFor(() => expect(pane.querySelector('[role=status]')?.textContent).toContain(name))
    confirmImport()
    await vi.waitFor(() => expect(pane.querySelector('[role=alert]')?.textContent).toContain('no body'))

    expect(picker.value).toContain(name)
    picker.click()
    expect(picker.value).toBe('')
    expect(pane.querySelector('[role=status]')?.textContent).toContain(name)
    chooseLayout(new File([importedXkb], name))
    await vi.waitFor(() => expect(pane.querySelector('[role=status]')?.textContent).toContain('Imported EN'))
    confirmImport()
    await vi.waitFor(() => expect(editor.userLayouts[0]?.origin).toEqual({
      from: 'xkb', fileName: name, section: 'basic'
    }))
  })

  it('wraps Shift+Tab from the import dialog or a non-field to the last enabled button', async () => {
    await open(keymapOf(['default']))
    const pane = openImport()
    const back = pane.querySelector<HTMLButtonElement>('.profile-import-actions button:last-child')!
    const status = pane.querySelector<HTMLElement>('[role=status]')!
    status.tabIndex = -1
    for (const element of [pane, status]) {
      element.focus()
      const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })
      element.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(back)
    }
  })

  it('ignores a file read that finishes after the user pastes a new layout', async () => {
    await open(keymapOf(['default']))
    const pane = openImport()
    const file = new File(['KBD\tExample'], 'old.klc')
    const promise = file.arrayBuffer()
    vi.spyOn(file, 'arrayBuffer').mockReturnValue(promise)
    chooseLayout(file)
    pasteLayout(importedXkb)
    await promise
    flushSync()
    expect(pane.querySelector('[role=status]')?.textContent).toContain('Detected Linux XKB')
    confirmImport()
    await vi.waitFor(() => expect(editor.userLayouts[0]?.origin).toEqual({
      from: 'xkb', fileName: 'paste', section: 'basic'
    }))
  })

  it('rejects a preview from a previous keyboard session', async () => {
    await open(keymapOf(['default']))
    const pane = openImport()
    pasteLayout(importedXkb)
    editor._selectGeneration++
    confirmImport()
    expect(pane.querySelector('[role=alert]')?.textContent).toContain('keyboard changed')
    expect(editor.userLayouts).toHaveLength(0)
  })

  it('keeps the original XML bytes for strict validation and preserves the filename on retry', async () => {
    await open(keymapOf(['default']))
    const pane = openImport()
    const xml = hostLayoutToKeylayout(hostLayout('system-macos-us')!, { name: 'Work' })
    const [before, after] = xml.split('Work')
    const broken = new File([before, new Uint8Array([0xff]), after], 'invalid.xml')
    chooseLayout(broken)
    await vi.waitFor(() => expect(pane.querySelector('[role=status]')?.textContent).toContain('Detected macOS'))
    confirmImport()
    await vi.waitFor(() => expect(pane.querySelector('[role=alert]')?.textContent).toContain('Import failed'))
    expect(editor.userLayouts).toHaveLength(0)
    chooseLayout(new File([xml], 'work.klc'))
    await vi.waitFor(() => expect(pane.querySelector('[role=status]')?.textContent).toContain('work.klc'))
    confirmImport()
    await vi.waitFor(() => expect(editor.userLayouts[0]?.origin).toEqual({ from: 'keylayout', fileName: 'work.klc' }))
  })

  it('imports an xkb file into the column and keeps it after reload', async () => {
    await clearHostLayoutStore()
    await open(keymapOf(['default']))
    expect(englishPair()).toBe('eE')

    const firmwareBefore = editor.draftKeymap
    const pane = openImport()
    chooseLayout(new File([importedXkb], 'imported.klc'))
    await vi.waitFor(() => expect(pane.querySelector('[role=status]')?.textContent).toContain('Detected Linux XKB'))
    expect(editor.userLayouts).toHaveLength(0)
    expect(await loadUserHostLayouts()).toHaveLength(0)
    confirmImport()
    await vi.waitFor(async () => expect(await loadUserHostLayouts()).toHaveLength(1))
    expect(editor.draftKeymap).toBe(firmwareBefore)
    expect(editor.undoStack).toHaveLength(0)
    expect(editor.activeProfileId('en')).toMatch(/^user:/)
    expect(editor.userLayouts[0]?.origin).toEqual({
      from: 'xkb',
      fileName: 'imported.klc',
      section: 'basic'
    })
    expect(englishPair()).toBe('αΑ')

    if (pipeline) unmount(pipeline)
    pipeline = undefined
    if (view) unmount(view)
    view = undefined
    editor.resetForTests()
    await editor.restoreHostProfiles()
    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: keymapOf(['default'])
    })
    pipeline = mount(HostPipeline, { target })
    view = mount(HostLegendPicker, { target })
    flushSync()
    detailsButton().click()
    flushSync()
    expect(editor.activeProfileId('en')).toMatch(/^user:/)
    expect(editor.userLayouts[0]?.origin).toEqual({
      from: 'xkb',
      fileName: 'imported.klc',
      section: 'basic'
    })
    expect(englishPair()).toBe('αΑ')
  })

  it('imports a direct keylayout as an Option profile after rejecting stateful XML', async () => {
    await open(keymapOf(['default']))
    const pane = openImport()
    pasteLayout('<keyboard><terminators/></keyboard>')
    expect(pane.querySelector('[role=status]')?.textContent).toContain('Detected macOS')
    confirmImport()
    await vi.waitFor(() => expect(target.querySelector('[role="alert"]')?.textContent).toContain('terminators'))
    expect(editor.userLayouts).toHaveLength(0)
    pasteLayout(hostLayoutToKeylayout(hostLayout('system-macos-us')!, { name: 'Work' }))
    confirmImport()
    await vi.waitFor(() => expect(target.querySelector('[aria-label="Show English Option"]')?.textContent?.trim()).toBe('⌥'))
    expect(editor.userLayouts[0]?.origin).toEqual({ from: 'keylayout', fileName: 'paste' })
  })

  it('imports a klc file into the column', async () => {
    await clearHostLayoutStore()
    await open(keymapOf(['default']))
    expect(englishPair()).toBe('eE')

    const pane = openImport()
    const bytes = encodeKlc(
      [
        'KBD\tTest\t"Imported KLC"',
        'LOCALEID\t"00000409"',
        'SHIFTSTATE',
        '',
        '0',
        '1',
        '2',
        '',
        'LAYOUT',
        '',
        '12\tE\t1\t03b2\t0392\t-1'
      ].join('\r\n')
    )
    chooseLayout(new File([bytes], 'imported.xkb'))
    await vi.waitFor(() => expect(pane.querySelector('[role=status]')?.textContent).toContain('Detected Windows'))
    expect(pane.textContent).toContain('Caps Lock')
    expect(editor.userLayouts).toHaveLength(0)
    confirmImport()
    await vi.waitFor(async () => {
      expect(editor.activeProfileId('en')).toMatch(/^user:/)
      expect(englishPair()).toBe('βΒ')
    })
    expect(editor.userLayouts[0]?.origin).toEqual({
      from: 'klc',
      fileName: 'imported.xkb',
      role: 'single'
    })
    expect(editor.userLayouts[0]?.name).toBe('Imported KLC')
  })

  it('lets the user pick a section when the file has several', async () => {
    await clearHostLayoutStore()
    await open(keymapOf(['default']))
    const pane = openImport()
    const text = `
      xkb_symbols "one" {
        name[Group1]= "First";
        key <AD03> {[ a, A, at, numbersign ]};
      };
      xkb_symbols "two" {
        name[Group1]= "Second";
        key <AD03> {[ Greek_alpha, Greek_ALPHA, at, numbersign ]};
      };
    `
    chooseLayout(new File([text], 'custom'))
    await vi.waitFor(() => expect(pane.querySelector('[role=status]')?.textContent).toContain('Detected Linux XKB'))
    const select = pane.querySelector<HTMLSelectElement>('select[aria-label="XKB section"]')!
    expect([...select.options].map(option => option.textContent)).toEqual(['First', 'Second'])
    select.value = 'two'
    select.dispatchEvent(new Event('change', { bubbles: true }))
    flushSync()
    confirmImport()
    await vi.waitFor(() => expect(editor.userLayouts[0]?.origin).toEqual({
      from: 'xkb',
      fileName: 'custom',
      section: 'two'
    }))
    expect(englishPair()).toBe('αΑ')
  })

  function openPairs() {
    target.querySelector<HTMLButtonElement>('.pairs-trigger')!.click()
    flushSync()
  }

  it('distinguishes saved built-in layouts by language on both chip buttons', async () => {
    await open(keymapOf(['Base']))
    openPairs()
    await editor.rememberHostAssembly()
    await editor.commitHostMap(addHostLanguage(editor.hostLegend, 'de'))
    await editor.selectLanguageProfile('de', 'system-de-noted')
    await editor.rememberHostAssembly()
    flushSync()

    const labels = (selector: string) =>
      [...target.querySelectorAll(`.host-pipeline .chip ${selector}`)].map(el => el.getAttribute('aria-label'))
    const single = 'OS built-in (English)'
    const pair = 'OS built-in + noted (English + German)'
    expect(labels('.show')).toEqual([single, pair])
    expect(labels('.forget')).toEqual([`Forget ${single}`, `Forget ${pair}`])
  })

  it('edits an assembly label and OS tag and keeps the remembered columns', async () => {
    await open(keymapOf(['Base']))
    openPairs()
    await editor.rememberHostAssembly()
    flushSync()
    const before = editor.draftKeymap
    target.querySelector<HTMLButtonElement>('.chip .edit')!.click()
    flushSync()
    const form = target.querySelector<HTMLFormElement>('.assembly-editor')!
    const label = form.querySelector('input')!
    label.value = 'Work'
    label.dispatchEvent(new Event('input', { bubbles: true }))
    const os = form.querySelector('select')!
    os.value = 'macos'
    os.dispatchEvent(new Event('change', { bubbles: true }))
    flushSync()
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await vi.waitFor(() => {
      expect(target.querySelector('.assembly-editor')).toBeNull()
      expect(target.querySelector('.chip.on .show')?.getAttribute('aria-label')).toBe('macOS · Work')
    })
    expect(editor.hostLegend.columns[0].layoutId).toBe('system-us')
    expect(editor.draftKeymap).toBe(before)
  })

  it('remembers a column set and switches back to it', async () => {
    const keymap = keymapOf(['Base'])
    await open(keymap)
    openPairs()
    const remember = () => {
      const button = target.querySelector('.host-pipeline .remember')
      if (!(button instanceof HTMLButtonElement)) throw new Error('missing remember')
      return button
    }
    const chipLabels = () =>
      [...target.querySelectorAll('.host-pipeline .chip .show')].map(el =>
        [...el.querySelectorAll('.name')].map(name => name.textContent?.trim()).join(' + ')
      )

    expect(remember().textContent?.trim()).toBe('Save layout pair')
    expect(target.querySelector('.save-hint')?.textContent).toBe('Keep these language and layout choices.')
    remember().click()
    await vi.waitFor(() => {
      expect(chipLabels()).toEqual(['OS built-in'])
    })
    expect(remember().disabled).toBe(true)
    expect(target.querySelector('.saved-count')?.textContent).toBe('Saved pairs (1/8):')

    await editor.commitHostMap(addHostLanguage(editor.hostLegend, 'ru'))
    flushSync()
    expect(target.querySelector('.host-pipeline .chip.on')).toBeNull()
    expect(remember().disabled).toBe(false)

    remember().click()
    await vi.waitFor(() => {
      expect(chipLabels()).toEqual(['OS built-in', 'OS built-in + OS built-in'])
    })
    expect(target.querySelector('.saved-count')?.textContent).toBe('Saved pairs (2/8):')
    const second = target.querySelectorAll('.host-pipeline .chip .show')[1]
    expect(
      [...(second?.querySelectorAll('img') ?? [])].map(img => img.getAttribute('src'))
    ).toEqual(['/flags/us.svg', '/flags/ru.svg'])
    const pairLabel = 'OS built-in + OS built-in (English + Russian)'
    expect(second?.getAttribute('aria-label')).toBe(pairLabel)
    expect(second?.getAttribute('title')).toBe(pairLabel)

    const first = target.querySelector('.host-pipeline .chip .show')
    if (!(first instanceof HTMLButtonElement)) throw new Error('missing assembly')
    expect(first.getAttribute('aria-label')).toBe('OS built-in (English)')
    expect(first.title).toBe('OS built-in (English)')
    first.click()
    await vi.waitFor(() => {
      expect(editor.hostLegend.columns.map(column => column.language)).toEqual(['en'])
    })
    flushSync()
    expect(target.querySelector('.host-pipeline .chip.on .show')?.textContent?.trim()).toBe('OS built-in')

    const forget = target.querySelector(
      `.host-pipeline [aria-label="Forget ${pairLabel}"]`
    )
    if (!(forget instanceof HTMLButtonElement)) throw new Error('missing forget')
    expect(forget.title).toBe(`Forget ${pairLabel}`)
    forget.click()
    await vi.waitFor(() => {
      expect(chipLabels()).toEqual(['OS built-in'])
    })
    expect(target.querySelector('.saved-count')?.textContent).toBe('Saved pairs (1/8):')

    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap
    })
    flushSync()
    await vi.waitFor(() => {
      expect(chipLabels()).toEqual(['OS built-in'])
    })

    for (const language of ['ru', 'de', 'fr', 'es', 'it', 'pt', 'pl'] as const) {
      await editor.commitHostMap(addHostLanguage(editor.hostLegend, language))
      flushSync()
      remember().click()
      flushSync()
    }
    await editor.commitHostMap(addHostLanguage(editor.hostLegend, 'uk'))
    flushSync()
    expect(target.querySelector('.saved-count')?.textContent).toBe('Saved pairs (8/8):')
    expect(target.querySelector('.save-hint')?.textContent).toBe('Forget a saved pair to make room.')
    expect(remember().disabled).toBe(true)
    expect(chipLabels()).toHaveLength(8)
  })
})
