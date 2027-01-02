import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addHostLanguage, buildKeymapCode, cloneHostLegendView, parseDtsKeymap, parseKeyBinding, parseKeymap,
  ensureHoldTapPreset, replaceHoldTapTiming, type ParsedKeymap
} from '@keymap-editor/keymap-core'
import { initialLayerSnapshot, layerBaselineFingerprint } from './editor/layer-operation-state'
import * as draftStorage from './draft-storage'
import {
  buildDraftIdentity,
  deleteStoredDraft,
  draftIdentityKey,
  loadStoredDraft,
  saveStoredDraft
} from './draft-storage'
import { buildMacroPreview, captureMacroDocument, confirmMacroPreview } from './macro-editor'
import { editor } from './editor.svelte.js'
import {
  hostAssembliesSettingId,
  hostLegendSettingId,
  loadHostAssemblies,
  loadHostLegendView
} from './host-layout-store'

function km(code: string, keyboard = 'lark'): ParsedKeymap {
  return {
    keyboard,
    layer_names: ['default'],
    layers: [[{ value: '&kp', params: [{ value: code, params: [] }] }]]
  }
}

describe('editor publish / draft persistence', () => {
  beforeEach(async () => {
    editor.resetForTests()
    const identity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })
    if (identity) await deleteStoredDraft(identity)
  })

  afterEach(() => {
    vi.useRealTimers()
    editor.resetForTests()
  })

  it.each(['demo', 'clipboard', 'local'] as const)('flushes and verifies %s firmware before a fast source unload', async source => {
    const identity = buildDraftIdentity({ source, keyboard: 'transition-retention' })!
    await deleteStoredDraft(identity)
    const selection = { source, keymap: km('A', 'transition-retention'), layout: [{ x: 0, y: 0, row: 0, col: 0 }] }
    await editor.selectKeyboard(selection)
    editor.updateKeymap(km('Z', 'transition-retention'))
    editor.layerOperationSnapshot = { ...editor.layerOperationSnapshot!, identityAware: true }
    const layer = editor._storedLayerOperation()
    const host = cloneHostLegendView(editor.hostLegend)
    await editor.selectKeyboard({ source: 'local', keymap: km('B', 'destination'), layout: selection.layout })
    expect(editor.draftKeymap?.keyboard).toBe('destination')
    expect(await loadStoredDraft(identity)).toMatchObject({ draftKeymap: km('Z', 'transition-retention'), layerOperation: layer })
    editor.resetForTests()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await editor.selectKeyboard(selection)
    expect(confirm).toHaveBeenCalled()
    expect(editor.isDirty).toBe(false)
    expect(editor.hasPendingFirmwareRecovery).toBe(false)
    expect(await loadStoredDraft(identity)).toBeNull()
    expect(editor.hostLegend).toEqual(host)
    confirm.mockRestore()
  })

  it.each(['demo', 'clipboard', 'local'] as const)('retains %s session when a flush fails even with a matching older stored row', async source => {
    const identity = buildDraftIdentity({ source, keyboard: 'flush-failure' })!
    await deleteStoredDraft(identity)
    await editor.selectKeyboard({ source, keymap: km('A', 'flush-failure'), layout: [{ x: 0, y: 0, row: 0, col: 0 }] })
    editor.updateKeymap(km('Z', 'flush-failure'))
    await editor.flushPendingPersist()
    const stored = await loadStoredDraft(identity)
    const live = editor.draftKeymap
    const save = vi.spyOn(draftStorage, 'saveStoredDraft').mockRejectedValue(new Error('quota'))
    try {
      await editor.selectKeyboard({ source: 'local', keymap: km('B', 'destination') })
      expect(editor.currentDraftIdentity()).toEqual(identity)
      expect(editor.draftKeymap).toBe(live)
      expect(await loadStoredDraft(identity)).toEqual(stored)
      expect(editor.saveNotice?.messages.join(' ')).toMatch(/Could not verify local recovery/)
    } finally {
      save.mockRestore()
      await deleteStoredDraft(identity)
    }
  })

  it.each(['demo', 'clipboard', 'local'] as const)('waits for an older %s draft write before verifying the newest revision', async source => {
    const identity = buildDraftIdentity({ source, keyboard: 'write-order' })!
    await deleteStoredDraft(identity)
    await editor.selectKeyboard({ source, keymap: km('A', 'write-order'), layout: [{ x: 0, y: 0, row: 0, col: 0 }] })
    let release!: () => void
    const held = new Promise<void>(resolve => { release = resolve })
    const save = draftStorage.saveStoredDraft
    const spy = vi.spyOn(draftStorage, 'saveStoredDraft').mockImplementation(async (...args) => {
      if (args[1].layers[0][0].params[0].value === 'Z') await held
      return save(...args)
    })
    editor.updateKeymap(km('Z', 'write-order'))
    const older = editor.flushPendingPersist()
    await vi.waitFor(() => expect(spy).toHaveBeenCalled())
    editor.updateKeymap(km('X', 'write-order'))
    const transition = editor.selectKeyboard({ source: 'local', keymap: km('B', 'destination') })
    // Let an incorrectly unqueued transition finish before the older write.
    await new Promise(resolve => setTimeout(resolve, 50))
    const stayed = editor.currentDraftIdentity()?.keyboard === 'write-order'
    release()
    await Promise.all([older, transition])
    try {
      expect(stayed).toBe(true)
      expect(editor.currentDraftIdentity()?.keyboard).toBe('destination')
      expect((await loadStoredDraft(identity))?.draftKeymap).toEqual(km('X', 'write-order'))
    } finally {
      spy.mockRestore()
      await deleteStoredDraft(identity)
    }
  })

  it.each((['demo', 'clipboard', 'local'] as const).flatMap(source =>
    (['read error', 'missing row', 'wrong layer', 'refused flush'] as const).map(failure => ({ source, failure }))
  ))('refuses $source unload on $failure without GitHub recovery rules', async ({ source, failure }) => {
    const identity = buildDraftIdentity({ source, keyboard: 'verify-failure' })!
    await deleteStoredDraft(identity)
    await editor.selectKeyboard({ source, keymap: km('A', 'verify-failure'), layout: [{ x: 0, y: 0, row: 0, col: 0 }] })
    editor.updateKeymap(km('Z', 'verify-failure'))
    editor.layerOperationSnapshot = { ...editor.layerOperationSnapshot!, identityAware: true }
    const live = editor.draftKeymap
    const read = draftStorage.loadStoredDraft
    const spy = failure === 'refused flush'
      ? vi.spyOn(editor, 'flushPendingPersist').mockResolvedValue(false)
      : vi.spyOn(draftStorage, 'loadStoredDraft').mockImplementation(async id => {
        if (failure === 'read error') throw new Error('unavailable')
        if (failure === 'missing row') return null
        const row = (await read(id))!
        return { ...row, layerOperation: { ...row.layerOperation!, view: { shown: [9], layer0Raw: true } } }
      })
    try {
      await editor.selectKeyboard({ source: 'local', keymap: km('B', 'destination') })
      expect(editor.currentDraftIdentity()).toEqual(identity)
      expect(editor.draftKeymap).toBe(live)
      expect(editor.hasPendingFirmwareRecovery).toBe(false)
      expect(editor.saveNotice?.messages.join(' ')).toMatch(/Could not verify local recovery/)
    } finally {
      spy.mockRestore()
      editor.resetForTests()
      await deleteStoredDraft(identity)
    }
  })

  it.each(['local', 'clipboard'] as const)('retains the last sensor width across a cleared %s receipt', async source => {
    const originalSource = `/ { keymap {
      compatible = "zmk,keymap";
      base {
        bindings = <&kp A>;
        sensor-bindings = <&trans &inc_dec_kp A B>;
      };
    }; };`
    const layout = [{ x: 0, y: 0, row: 0, col: 0 }]
    const keymap = parseKeymap(parseDtsKeymap(originalSource))
    await editor.selectKeyboard({ source, layout, keymap, info: { sensors: ['Right', 'Left'] } })
    // A session without matching labels must recover the width from the old baseline.
    if (source === 'local') editor.sensorMetadata = []
    editor.updateSensorBinding(0, 1, parseKeyBinding('&trans'))
    const sent = editor.draftKeymap!
    const cleared = buildKeymapCode(layout, sent, { originalSource }).code
    expect(cleared).not.toContain('sensor-bindings')
    const reloaded = parseKeymap(parseDtsKeymap(cleared))
    if (source === 'clipboard') editor.applyClipboardCopied(reloaded, sent)
    else editor.applyPublished(reloaded, undefined, sent)
    expect(editor.draftKeymap?.sensorBindings).toBeUndefined()
    expect(editor.isDirty).toBe(false)
    expect(editor.sensorMetadata.map(sensor => sensor.label)).toEqual(
      source === 'local' ? ['Encoder 1', 'Encoder 2'] : ['Left', 'Right']
    )
    editor.updateSensorBinding(0, 1, parseKeyBinding('&inc_dec_kp Q W'))
    const saved = buildKeymapCode(layout, editor.draftKeymap!, { originalSource: cleared }).code
    expect(saved).toContain('sensor-bindings = <&trans &inc_dec_kp Q W>;')
    expect(parseKeymap(parseDtsKeymap(saved)).sensorBindings).toEqual(editor.draftKeymap?.sensorBindings)
  })

  it('tracks dirty vs baseline and clears on applyPublished', async () => {
    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })
    expect(editor.isDirty).toBe(false)
    expect(editor.statusText).toBe('Up to date with disk')

    editor.updateKeymap(km('M'))
    expect(editor.isDirty).toBe(true)
    expect(editor.statusText).toMatch(/^Draft/)

    editor.applyPublished(km('M'), { warnings: ['macros_expanded'] })
    expect(editor.isDirty).toBe(false)
    expect(editor.statusText).toBe('Up to date with disk')
    expect(editor.saveNotice?.kind).toBe('warning')
    expect(editor.saveNotice?.messages[0]).toMatch(/Macros were expanded/)
  })

  it('keeps dirty draft when reload fails after write', async () => {
    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })
    editor.updateKeymap(km('M'))
    expect(editor.isDirty).toBe(true)

    editor.applyReloadFailure('local')
    expect(editor.isDirty).toBe(true)
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('M')
    expect(editor.saveNotice?.kind).toBe('error')
    expect(editor.saveNotice?.messages[0]).toMatch(/reloading from disk failed/)
  })

  it('undo restores previous draft step', async () => {
    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })
    editor.updateKeymap(km('M'))
    expect(editor.canUndo).toBe(true)
    editor.undo()
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('A')
    expect(editor.isDirty).toBe(false)
    editor.redo()
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('M')
  })

  it('discardDraft resets to baseline without needing undo history', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })
    editor.updateKeymap(km('M'))
    await vi.advanceTimersByTimeAsync(500)

    const identity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })!
    expect(await loadStoredDraft(identity)).not.toBeNull()

    editor.clearHistory()
    expect(editor.canUndo).toBe(false)
    expect(editor.isDirty).toBe(true)

    await expect(editor.discardDraft()).resolves.toBe(true)
    expect(editor.isDirty).toBe(false)
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('A')
    expect(editor.canUndo).toBe(false)
    expect(await loadStoredDraft(identity)).toBeNull()
  })

  it('warns and skips restore when a stored draft has fewer keys than the layout', async () => {
    const identity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })!
    const fourKey = {
      keyboard: 'lark',
      layer_names: ['default'],
      layers: [
        Array.from({ length: 4 }, () => ({
          value: '&kp',
          params: [{ value: 'Z', params: [] }]
        }))
      ]
    } satisfies ParsedKeymap
    const sixKey = {
      keyboard: 'lark',
      layer_names: ['default'],
      layers: [
        Array.from({ length: 6 }, () => ({
          value: '&kp',
          params: [{ value: 'A', params: [] }]
        }))
      ]
    } satisfies ParsedKeymap
    const layout6 = Array.from({ length: 6 }, (_, i) => ({
      x: i,
      y: 0,
      row: 0,
      col: i
    }))

    await saveStoredDraft(identity, fourKey)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)

    await expect(
      editor.selectKeyboard({
        source: 'local',
        layout: layout6,
        keymap: sixKey
      })
    ).resolves.toBeUndefined()

    expect(editor.draftKeymap!.layers[0]).toHaveLength(6)
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('A')
    expect(editor.isDirty).toBe(false)
    expect(editor.saveNotice?.kind).toBe('warning')
    expect(editor.saveNotice?.messages[0]).toMatch(/does not match the current keyboard layout/)
    expect(confirm).toHaveBeenCalled()
    expect(confirm.mock.calls[0]?.[0]).toMatch(/Discard/)
    expect(await loadStoredDraft(identity)).toBeNull()

    confirm.mockRestore()
  })

  it('persists dirty draft to IndexedDB and offers restore', async () => {
    const identity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })!
    await saveStoredDraft(identity, km('Z'))

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)

    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })

    expect(confirm).toHaveBeenCalled()
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('Z')
    expect(editor.baselineKeymap!.layers[0][0].params[0].value).toBe('A')
    expect(editor.isDirty).toBe(true)

    confirm.mockRestore()
  })

  it('folds a staged hold-tap into the keymap update that applies the key', async () => {
    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })
    const staged = [
      {
        code: '&hm',
        tappingTermMs: 280,
        flavor: 'balanced',
        quickTapMs: 175,
        requirePriorIdleMs: 150
      }
    ]
    editor.armHoldTapsForNextUpdate(staged)
    editor.updateKeymap(km('Q'))
    expect(editor.draftKeymap?.layers[0][0].params[0].value).toBe('Q')
    expect(editor.draftKeymap?.holdTaps).toEqual(staged)
    editor.undo()
    expect(editor.draftKeymap?.layers[0][0].params[0].value).toBe('A')
    expect(editor.draftKeymap?.holdTaps).toBeUndefined()
  })

  it('keeps file hold-tap timings when a draft saved without them is restored', async () => {
    const identity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })!
    await saveStoredDraft(identity, km('Z'))
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const loaded = km('A')
    loaded.holdTaps = [
      { code: '&mt', override: true, tappingTermMs: 300, flavor: 'tap-preferred' }
    ]

    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: loaded
    })

    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('Z')
    expect(editor.draftKeymap!.holdTaps).toEqual(loaded.holdTaps)
    expect(editor.baselineKeymap!.holdTaps).toEqual(loaded.holdTaps)

    confirm.mockRestore()
  })

  it.each(['demo', 'clipboard'] as const)('restores first authored definitions on a bare %s baseline', async source => {
    const keyboard = 'first-' + source
    const code = '#include <behaviors.dtsi>\n#include <dt-bindings/zmk/keys.h>\n/ { keymap { compatible = "zmk,keymap"; base { bindings = <&kp A>; }; }; };'
    const selection = { source, keymap: km('A', keyboard), layout: [{ x: 0, y: 0 }], originalSource: code, clipboardOriginalSource: code }
    const identity = buildDraftIdentity({ source, keyboard })!
    await deleteStoredDraft(identity)
    await editor.selectKeyboard(selection)
    const doc = captureMacroDocument(editor)
    const preview = buildMacroPreview(doc, {
      ...doc.keymap,
      macros: [{ code: '&type_b', label: 'type_b', nodeName: 'type_b', container: 'macros', arity: 0,
        steps: [{ kind: 'behavior', binding: '&kp B' }], editable: true, diagnostics: [] }],
      behaviorDefinitions: [{ code: '&dance', label: 'dance', nodeName: 'stable', compatible: 'zmk,behavior-tap-dance',
        cellProperty: '#binding-cells', arity: 0, bindings: ['&kp A'], properties: {}, editable: true, diagnostics: [] }]
    })
    confirmMacroPreview(editor, doc, preview)
    await editor.flushPendingPersist()
    editor.resetForTests()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    await editor.selectKeyboard(selection)
    expect(editor.draftKeymap?.macros?.[0].code).toBe('&type_b')
    expect(editor.draftKeymap?.behaviorDefinitions?.[0].code).toBe('&dance')
    expect(editor.draftKeymap?.macroSourceFingerprint).toBe(preview.keymap.macroSourceFingerprint)
    expect(editor.draftKeymap?.behaviorSourceFingerprint).toBe(preview.keymap.behaviorSourceFingerprint)
    expect(editor.isFirmwareDirty()).toBe(true)
    confirm.mockRestore()
    await deleteStoredDraft(identity)
  })

  it.each(['local', 'github'] as const)('checks first definition recovery against the original %s revision', async source => {
    const keyboard = 'new-definition-' + source
    const code = '/ { keymap { compatible = "zmk,keymap"; base { bindings = <&kp A>; }; }; };'
    const base = { keymap: km('A', keyboard), layout: [{ x: 0, y: 0 }] }
    const selection = source === 'github'
      ? { ...base, source, github: { repository: 'owner/config', branch: 'main', headSha: 'first', keymapPath: 'config/new.keymap' },
          layoutDiscoveryInput: { explicit: true, code } }
      : { ...base, source, originalSource: code }
    await editor.selectKeyboard(selection)
    const identity = editor.currentDraftIdentity()!
    const authored = parseDtsKeymap(code.replace('/ {', '/ { behaviors { repeat: stable { compatible = "zmk,behavior-key-repeat"; #binding-cells = <0>; usage-pages = <7>; }; };'))
    editor.updateKeymap({ ...base.keymap, behaviorDefinitions: authored.behaviorDefinitions, behaviorSourceFingerprint: authored.behaviorSourceFingerprint })
    await editor.flushPendingPersist()
    expect((await loadStoredDraft(identity))?.layerOperation?.baselineSource).toBe(code)
    editor.resetForTests()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    await editor.selectKeyboard(selection)
    expect(editor.draftKeymap?.behaviorDefinitions?.[0].code).toBe('&repeat')
    expect(editor.baselineKeymap?.behaviorDefinitions).toBeUndefined()
    confirm.mockRestore()
    await deleteStoredDraft(identity)
  })

  it('preserves explicit deletion of the last Demo macro across recovery', async () => {
    const source = 'demo'
    const keyboard = 'last-macro'
    const identity = buildDraftIdentity({ source, keyboard })!
    const originalSource = '#include <behaviors.dtsi>\n#include <dt-bindings/zmk/keys.h>\n/ { macros { type_b: type_b { compatible = "zmk,behavior-macro"; #binding-cells = <0>; bindings = <&kp B>; }; }; keymap { compatible = "zmk,keymap"; base { bindings = <&kp A>; }; }; };'
    const selection = { source: 'demo' as const, originalSource, keymap: parseKeymap(parseDtsKeymap(originalSource, { keyboard })), layout: [{ x: 0, y: 0 }] }
    await editor.selectKeyboard(selection)
    const doc = captureMacroDocument(editor)
    expect(doc.keymap.macros).toHaveLength(1)
    confirmMacroPreview(editor, doc, buildMacroPreview(doc, { ...doc.keymap, macros: [] }))
    await editor.flushPendingPersist()
    editor.resetForTests()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    await editor.selectKeyboard(selection)
    expect(editor.draftKeymap?.macros).toEqual([])
    expect(editor.isFirmwareDirty()).toBe(true)
    confirm.mockRestore()
    await deleteStoredDraft(identity)
  })

  it.each(['#ifdef OPTIONAL\n#define FLAG 1\n#endif\n', '#define TERM 220\n&mt { tapping-term-ms = <TERM>; };\n']
    .flatMap(preamble => [true, false].map(useTemplate => ({ preamble, useTemplate }))))(
    'keeps timing edited during the first preset publish (template $useTemplate) with $preamble', async ({ preamble, useTemplate }) => {
      const layout = [{ x: 0, y: 0 }]
      const pattern = preamble + '/ { keymap { compatible = "zmk,keymap"; {{rendered_layers}} }; };'
      const template = useTemplate ? pattern : undefined
      const originalSource = pattern.replace('{{rendered_layers}}', 'base { bindings = <&kp A>; };')
      const read = (text: string) => parseKeymap(parseDtsKeymap(text, { keyboard: 'preset-publish' }))
      const keymap = read(originalSource)
      await editor.selectKeyboard({ source: 'local', layout, keymap, originalSource })
      const identity = editor.currentDraftIdentity()!
      editor.armHoldTapsForNextUpdate(ensureHoldTapPreset(keymap.holdTaps, '&hm'))
      editor.updateKeymap({ ...keymap, layers: [[parseKeyBinding('&hm LSHFT A')]] })
      const sent = editor.draftKeymap!
      editor.captureLayerOperationSnapshot(sent)
      const saved = buildKeymapCode(layout, sent, { originalSource, template }).code
      editor.updateHoldTaps(replaceHoldTapTiming(sent.holdTaps, '&hm', { tappingTermMs: 187 }))
      editor._baselineClipboardSource = saved
      editor.applyPublished(read(saved), undefined, sent)
      const check = (term: number) => {
        const draft = editor.draftKeymap!
        expect(draft.behaviorDefinitions?.[0].properties['tapping-term-ms']).toBe(term)
        const built = buildKeymapCode(layout, draft, { originalSource: saved, template })
        expect(built.code).toContain(preamble)
        expect(built.code).toContain('tapping-term-ms = <' + term + '>;')
        expect(built.code.split('hm:')).toHaveLength(2)
      }
      check(187)
      editor.undo()
      check(280)
      editor.redo()
      check(187)
      await editor.flushPendingPersist()
      await deleteStoredDraft(identity)
    })

  it.each((['local', 'github'] as const).flatMap(source =>
    [false, true].flatMap(template => ['timing', 'preset'].map(edit => ({ source, template, edit })))
  ))('can save live edits, undo and redo across a $source $edit publish (template $template)', async ({ source, template, edit }) => {
    const keyboard = [source, edit, template].join('-')
    const layout = [{ x: 0, y: 0 }, { x: 1, y: 0 }]
    const pattern = '#include <behaviors.dtsi>\n#include <dt-bindings/zmk/keys.h>\n#include <dt-bindings/zmk/modifiers.h>\n/ { ' +
      'macros { first: first { compatible = "zmk,behavior-macro"; #binding-cells = <0>; bindings = <&kp A>; }; }; ' +
      'behaviors { dual: dual { compatible = "zmk,behavior-hold-tap"; #binding-cells = <2>; bindings = <&kp>, <&kp>; tapping-term-ms = <200>; }; }; ' +
      'keymap { compatible = "zmk,keymap"; {{rendered_layers}} }; };'
    const originalSource = pattern.replace('{{rendered_layers}}', 'base { bindings = <&kp A &kp B>; };')
    const read = (text: string) => parseKeymap(parseDtsKeymap(text, { keyboard }))
    const keymap = read(originalSource)
    await editor.selectKeyboard(source === 'local' ? { source, keymap, layout, originalSource } : {
      source, keymap, layout, github: { repository: 'owner/config', branch: keyboard, headSha: 'before' },
      layoutDiscoveryInput: { explicit: true, code: originalSource }
    })
    const identity = editor.currentDraftIdentity()!
    const timing = (tappingTermMs: number) => editor.updateHoldTaps(
      replaceHoldTapTiming(editor.draftKeymap!.holdTaps, '&dual', { tappingTermMs }))
    if (edit === 'timing') timing(150)
    else {
      editor.armHoldTapsForNextUpdate(ensureHoldTapPreset(keymap.holdTaps, '&hm'))
      editor.updateKeymap({ ...keymap, layers: [[parseKeyBinding('&hm LSHFT A'), parseKeyBinding('&kp B')]] })
    }
    const sent = editor.draftKeymap!
    editor.captureLayerOperationSnapshot(sent)
    const options = { template: template ? pattern.replace('bindings = <&kp A>;', 'bindings = <&kp Z>;') : undefined }
    const saved = buildKeymapCode(layout, sent, { originalSource, ...options }).code
    editor.updateKeymap({ ...sent, layers: [[sent.layers[0][0], parseKeyBinding('&kp C')]] })
    timing(170)
    editor.undo()
    const reloaded = read(saved)
    editor._baselineClipboardSource = saved
    editor.applyPublished(reloaded, undefined, sent)
    const saveAgain = (term: number, key: string, preset = edit === 'preset') => {
      const current = editor.draftKeymap!
      const code = buildKeymapCode(layout, current, { originalSource: saved, ...options }).code
      expect(current.behaviorSourceFingerprint).toBe(reloaded.behaviorSourceFingerprint)
      expect(current.macroSourceFingerprint).toBe(reloaded.macroSourceFingerprint)
      expect(code).toContain('tapping-term-ms = <' + term + '>;')
      expect(code).toContain('&kp ' + key)
      if (template) expect(code).toContain('bindings = <&kp Z>;')
      if (preset) {
        expect(code).toContain('&hm LSHFT A')
        expect(code.split('hm:')).toHaveLength(2)
      }
    }
    const publishedTerm = edit === 'timing' ? 150 : 200
    saveAgain(publishedTerm, 'C')
    editor.redo()
    saveAgain(170, 'C')
    editor.undo()
    editor.undo()
    saveAgain(publishedTerm, 'B')
    editor.undo()
    saveAgain(200, 'B', false)
    editor.redo()
    saveAgain(publishedTerm, 'B')
    await editor.flushPendingPersist()
    await deleteStoredDraft(identity)
  })

  it.each(['demo', 'local', 'clipboard', 'github'] as const)('keeps %s undo and redo paired to the published source after an in-flight edit', async source => {
    const keyboard = 'history-' + source
    const code = '/ { behaviors { repeat: stable { compatible = "zmk,behavior-key-repeat"; #binding-cells = <0>; usage-pages = <7>; }; }; keymap { compatible = "zmk,keymap"; base { bindings = <&kp A>; }; }; };'
    const selection = (text: string) => {
      const base = { layout: [{ x: 0, y: 0 }], keymap: parseKeymap(parseDtsKeymap(text, { keyboard })) }
      if (source === 'github') return { ...base, source, github: { repository: 'owner/config', branch: 'history', headSha: 'new' },
        layoutDiscoveryInput: { explicit: true, code: text } }
      if (source === 'clipboard') return { ...base, source, clipboardOriginalSource: text }
      return { ...base, source, originalSource: text }
    }
    await editor.selectKeyboard(selection(code))
    const identity = editor.currentDraftIdentity()!
    const edit = (value: string) => editor.updateKeymap({ ...editor.draftKeymap!, layers: [[parseKeyBinding('&kp ' + value)]] })
    edit('B')
    const sent = editor.draftKeymap!
    editor.captureLayerOperationSnapshot(sent)
    edit('C')
    edit('D')
    editor.undo()
    const saved = code.replace('&kp A', '&kp B')
    const reloaded = selection(saved)
    if (source === 'clipboard') {
      editor.clipboardOriginalSource = saved
      editor.applyClipboardCopied(reloaded.keymap, sent)
    } else {
      editor._baselineClipboardSource = saved
      editor.applyPublished(reloaded.keymap, undefined, sent)
    }
    editor.redo()
    expect(editor.draftKeymap?.layers[0][0].params[0].value).toBe('D')
    expect(editor.layerOperationSnapshot?.source).toBe(saved)
    editor.undo()
    editor.undo()
    editor.undo()
    expect(editor.layerOperationSnapshot?.sourceModel).toEqual(editor.baselineKeymap)
    if (source === 'clipboard') expect(editor.clipboardOriginalSource).toBe(saved)
    await editor.flushPendingPersist()
    editor.resetForTests()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    await editor.selectKeyboard(reloaded)
    expect(editor.draftKeymap?.layers[0][0].params[0].value).toBe('A')
    expect(editor.layerOperationSnapshot?.source).toBe(saved)
    confirm.mockRestore()
    await deleteStoredDraft(identity)
  })

  it.each([false, true])('restores a legacy Demo behavior draft without a source snapshot (generated fingerprint %s)', async fingerprint => {
    const keyboard = 'legacy-behavior-' + fingerprint
    const identity = buildDraftIdentity({ source: 'demo', keyboard })!
    const keymap = km('A', keyboard)
    const draft = parseKeymap(parseDtsKeymap('/ { behaviors { dance: stable { compatible = "zmk,behavior-tap-dance"; #binding-cells = <0>; bindings = <&none>; }; }; keymap { compatible = "zmk,keymap"; base { bindings = <&kp A>; }; }; };', { keyboard }))
    if (!fingerprint) delete draft.behaviorSourceFingerprint
    await saveStoredDraft(identity, draft)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    await editor.selectKeyboard({ source: 'demo', keymap, layout: [{ x: 0, y: 0 }], originalSource: '/ { keymap { base { bindings = <&kp A>; }; }; };' })
    expect(editor.draftKeymap?.behaviorDefinitions?.[0].code).toBe('&dance')
    expect(editor.isFirmwareDirty()).toBe(true)
    confirm.mockRestore()
    await deleteStoredDraft(identity)
  })

  it('restores a legacy Demo layer draft with no stored source when the baseline fingerprint matches', async () => {
    const selection = { source: 'demo' as const, keymap: km('A', 'legacy-demo'), layout: [{ x: 0, y: 0 }] }
    await editor.selectKeyboard(selection)
    const identity = editor.currentDraftIdentity()!
    editor.updateKeymap(km('Z', 'legacy-demo'))
    editor.layerOperationSnapshot = { ...editor.layerOperationSnapshot!, identityAware: true }
    await editor.flushPendingPersist()
    expect((await loadStoredDraft(identity))?.layerOperation?.baselineSource).toBeNull()
    editor.resetForTests()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    await editor.selectKeyboard({ ...selection, originalSource: '/ { keymap { base { bindings = <&kp A>; }; }; };' })
    expect(editor.draftKeymap?.layers[0][0].params[0].value).toBe('Z')
    confirm.mockRestore()
    await deleteStoredDraft(identity)
  })

  it.each([
    { code: '&mt', prefix: '#define TERM 220\n&mt { tapping-term-ms = <TERM>; };\n', body: '' },
    { code: '&hm', prefix: '#define TERM 220\n', body: 'behaviors { hm: hm { compatible = "zmk,behavior-hold-tap"; #binding-cells = <2>; bindings = <&kp>, <&kp>; tapping-term-ms = <TERM>; }; };' },
    { code: '&hm', prefix: '#include "custom.dtsi"\n', body: '' }
  ].flatMap(row => [false, true].map(identityAware => ({ ...row, identityAware }))))(
    'drops stale $code timing from $prefix drafts with identityAware=$identityAware', async ({ code, prefix, body, identityAware }) => {
      const template = prefix + '/ { ' + body + ' keymap { compatible = "zmk,keymap"; {{rendered_layers}} }; };'
      const originalSource = template.replace('{{rendered_layers}}', 'base { bindings = <' + code + ' LSHFT A &kp A>; };')
      const keymap = parseKeymap(parseDtsKeymap(originalSource, { keyboard: 'lark' }))
      const layout = [{ x: 0, y: 0 }, { x: 1, y: 0 }]
      const identity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })!
      const old = { ...keymap, readOnlyHoldTapCodes: undefined }
      const snapshot = { ...initialLayerSnapshot(old, originalSource), identityAware }
      const draft = { ...old, layers: [[old.layers[0][0], parseKeyBinding('&kp Z')]],
        holdTaps: [{ code, override: code === '&mt', tappingTermMs: code === '&mt' ? 150 : 190 }] }
      await saveStoredDraft(identity, draft, { version: 1, baselineSource: originalSource, baselineFingerprint: layerBaselineFingerprint(old),
        baselineIds: snapshot.ids, snapshot, view: { shown: [0], layer0Raw: false } })
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
      await editor.selectKeyboard({ source: 'local', keymap, originalSource, layout })
      confirm.mockRestore()
      const restored = editor.draftKeymap!
      expect(restored.readOnlyHoldTapCodes).toContain(code)
      expect(restored.holdTaps?.some(node => node.code === code)).toBeFalsy()
      expect(buildKeymapCode(layout, restored, { originalSource, template }).code).toContain('&kp Z')
    })

  it('uses the loaded timing for a protected stock override in a draft without a snapshot', async () => {
    const template = '#define TERM 220\n&mt { tapping-term-ms = <TERM>; };\n/ { keymap { compatible = "zmk,keymap"; {{rendered_layers}} }; };'
    const originalSource = template.replace('<TERM>', '<200>').replace('{{rendered_layers}}', 'base { bindings = <&kp A>; };')
    const keymap = { ...parseKeymap(parseDtsKeymap(originalSource, { keyboard: 'lark' })), readOnlyHoldTapCodes: ['&mt'] }
    const layout = [{ x: 0, y: 0 }]
    const identity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })!
    await saveStoredDraft(identity, { ...km('Z'), holdTaps: [
      { code: '&mt', override: true, tappingTermMs: 150 }, { code: '&lt', override: true, tappingTermMs: 175 }
    ] })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    await editor.selectKeyboard({ source: 'local', originalSource, keymap, layout })
    confirm.mockRestore()
    const restored = editor.draftKeymap!
    expect(restored.holdTaps?.find(node => node.code === '&mt')?.tappingTermMs).toBe(200)
    expect(restored.holdTaps?.find(node => node.code === '&lt')?.tappingTermMs).toBe(175)
    const built = buildKeymapCode(layout, restored, { originalSource, template })
    expect(built.code).toContain('<TERM>')
    expect(built.code).toContain('&kp Z')
  })

  it.each([false, true])('checks authored bindings during parser metadata migration (changed=%s)', async changed => {
    const originalSource = '/ { behaviors { dual: dual { compatible = "zmk,behavior-hold-tap"; #binding-cells = <2>; bindings = <&kp>, <&kp>; hold-trigger-key-positions = <0>; }; }; keymap { compatible = "zmk,keymap"; base { bindings = <&kp A>; }; }; };'
    const keymap = parseKeymap(parseDtsKeymap(originalSource, { keyboard: 'lark' }))
    const old = parseKeymap(parseDtsKeymap(originalSource, { keyboard: 'lark' }))
    delete old.behaviorDefinitions![0].properties['hold-trigger-key-positions']
    old.behaviorSourceFingerprint = JSON.stringify(old.behaviorDefinitions)
    if (changed) old.layers[0][0] = parseKeyBinding('&kp B')
    const snapshot = initialLayerSnapshot(old, originalSource)
    const layout = [{ x: 0, y: 0 }]
    const identity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })!
    await saveStoredDraft(identity, { ...old, layers: [[parseKeyBinding('&kp Z')]] }, {
      version: 1, baselineSource: originalSource, baselineFingerprint: layerBaselineFingerprint(old),
      baselineIds: snapshot.ids, snapshot, view: { shown: [0], layer0Raw: false }
    })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    await editor.selectKeyboard({ source: 'local', originalSource, keymap, layout })
    confirm.mockRestore()
    if (changed) expect(editor.saveNotice?.messages[0]).toContain('not restored')
    else {
      expect(editor.draftKeymap!.behaviorSourceFingerprint).toBe(keymap.behaviorSourceFingerprint)
      expect(buildKeymapCode(layout, editor.draftKeymap!, { originalSource }).code).toContain('&kp Z')
    }
  })

  it('keeps definition metadata on legacy recovery and refuses a different source on the next restore', async () => {
    const identity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })!
    const originalSource = '/ { behaviors { repeat: stable { compatible = "zmk,behavior-key-repeat"; #binding-cells = <0>; }; }; keymap { compatible = "zmk,keymap"; base { bindings = <&kp A>; }; }; };'
    const loaded = { ...km('A'), ...parseKeymap(parseDtsKeymap(originalSource)), keyboard: 'lark' }
    const selection = { source: 'local' as const, originalSource, layout: [{ x: 0, y: 0, row: 0, col: 0 }], keymap: loaded }
    await saveStoredDraft(identity, km('Z'))
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    await editor.selectKeyboard(selection)
    expect(editor.draftKeymap?.behaviorDefinitions?.[0].nodeName).toBe('stable')
    expect(editor.draftKeymap?.behaviorSourceFingerprint).toBe(loaded.behaviorSourceFingerprint)
    expect(editor.draftKeymap?.macros).toBeUndefined()
    await editor.flushPendingPersist()
    expect((await loadStoredDraft(identity))?.layerOperation?.baselineSource).toBe(originalSource)
    editor.resetForTests()
    await editor.selectKeyboard({ ...selection, originalSource: originalSource + '\n// changed' })
    expect(editor.draftKeymap?.layers[0][0].params[0].value).toBe('A')
    expect(editor.saveNotice?.messages[0]).toContain('not restored')
    confirm.mockRestore()
  })

  it('discards stored draft when confirm is cancelled', async () => {
    const identity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })!
    await saveStoredDraft(identity, km('Z'))
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)

    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })

    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('A')
    expect(editor.isDirty).toBe(false)
    expect(await loadStoredDraft(identity)).toBeNull()

    confirm.mockRestore()
  })

  it('clears IndexedDB draft only after successful applyPublished', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })
    editor.updateKeymap(km('M'))
    await vi.advanceTimersByTimeAsync(500)

    const identity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })!
    expect(await loadStoredDraft(identity)).not.toBeNull()

    editor.applyReloadFailure('local')
    expect(await loadStoredDraft(identity)).not.toBeNull()

    editor.applyPublished(km('M'))
    await vi.waitFor(async () => {
      expect(await loadStoredDraft(identity)).toBeNull()
    })
    expect(editor.isDirty).toBe(false)
  })

  it('races two selectKeyboard calls so the later generation wins', async () => {
    const larkIdentity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })!
    await saveStoredDraft(larkIdentity, km('Z'))

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)

    const first = editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })
    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A', 'other')
    })
    await first

    expect(confirm).not.toHaveBeenCalled()
    expect(editor.draftKeymap!.keyboard).toBe('other')
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('A')
    expect(editor.isDirty).toBe(false)

    confirm.mockRestore()
  })

  it('ignores Restore when confirm runs after a newer keyboard select', async () => {
    const larkIdentity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })!
    await saveStoredDraft(larkIdentity, km('Z'))

    let nestedSelect: Promise<void> | undefined
    const confirm = vi.spyOn(window, 'confirm').mockImplementation(() => {
      nestedSelect = editor.selectKeyboard({
        source: 'local',
        layout: [{ x: 0, y: 0, row: 0, col: 0 }],
        keymap: km('A', 'other')
      })
      return true
    })

    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })
    await nestedSelect

    expect(confirm).toHaveBeenCalledTimes(1)
    expect(editor.draftKeymap!.keyboard).toBe('other')
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('A')
    expect(editor.isDirty).toBe(false)

    confirm.mockRestore()
  })

  it('keeps live dirty edits when reselecting the same keyboard', async () => {
    const identity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })!
    await saveStoredDraft(identity, km('Z'))
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)

    const selection = {
      source: 'local' as const,
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    }

    await editor.selectKeyboard({ ...selection, info: { sensors: ['Dial'] } })
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('Z')

    editor.updateKeymap(km('M'))
    expect(editor.isDirty).toBe(true)

    await editor.selectKeyboard(selection)

    expect(confirm).toHaveBeenCalledTimes(1)
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('M')
    expect(editor.isDirty).toBe(true)
    expect(editor.sensorMetadata.map(sensor => sensor.label)).toEqual(['Dial'])

    confirm.mockRestore()
  })

  it('does not keep a clipboard draft when pasting a different keymap', async () => {
    const identity = buildDraftIdentity({
      source: 'clipboard',
      keyboard: 'clipboard'
    })!
    await saveStoredDraft(identity, km('Z', 'clipboard'))
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)

    await editor.selectKeyboard({
      source: 'clipboard',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A', 'clipboard'),
      clipboardOriginalSource: 'bindings = <&kp A>;'
    })
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('Z')

    editor.updateKeymap(km('M', 'clipboard'))
    expect(editor.isDirty).toBe(true)

    await editor.selectKeyboard({
      source: 'clipboard',
      keymap: km('B', 'clipboard'),
      clipboardOriginalSource: 'bindings = <&kp B>;',
      warnings: ['clipboard_inferred_layout']
    })

    expect(editor.draftKeymap).toEqual(km('B', 'clipboard'))
    expect(editor.isDirty).toBe(false)

    confirm.mockRestore()
    await deleteStoredDraft(identity)
  })

  it('prompts restore and reapplies host snapshot after logout on the same GitHub identity', async () => {
    const identity = buildDraftIdentity({
      source: 'github',
      repo: 'acme/lark',
      branch: 'main',
      keyboard: 'lark'
    })!
    await saveStoredDraft(identity, km('Z'))
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const layout = [{ x: 0, y: 0, row: 0, col: 0 }]
    const hostSnapshot = {
      version: 1 as const,
      view: {
        columns: [
          {
            language: 'en' as const,
            layoutId: 'system-us',
            visible: true,
            altGr: true,
            altGrShift: true
          }
        ],
        open: null
      },
      layouts: []
    }
    const selection = {
      source: 'github' as const,
      github: { repository: 'acme/lark', branch: 'main' },
      layout,
      keymap: km('A'),
      hostSnapshot
    }

    await editor.selectKeyboard(selection)
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('Z')
    expect(editor._hostRepoBaselineEncoded).not.toBeNull()

    editor.clearLoadedKeymap()
    expect(editor._handledDraftIdentityKey).toBeNull()
    expect(editor._hostRepoBaselineEncoded).toBeNull()

    await editor.selectKeyboard(selection)
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('Z')
    expect(editor._hostRepoBaselineEncoded).not.toBeNull()
    expect(editor.isHostRepoDirty).toBe(false)

    confirm.mockRestore()
    await deleteStoredDraft(identity)
  })

  it('deletes a stale clean IDB record without prompting', async () => {
    const identity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })!
    await saveStoredDraft(identity, km('A'))
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)

    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })

    expect(confirm).not.toHaveBeenCalled()
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('A')
    expect(editor.isDirty).toBe(false)
    expect(await loadStoredDraft(identity)).toBeNull()

    confirm.mockRestore()
  })

  it('clears redo when a new edit follows undo', async () => {
    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })
    editor.updateKeymap(km('M'))
    editor.undo()
    expect(editor.canRedo).toBe(true)

    editor.updateKeymap(km('X'))
    expect(editor.canRedo).toBe(false)
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('X')
  })

  it('caps undo history at 50 steps', async () => {
    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('BASE')
    })

    for (let i = 1; i <= 51; i++) {
      editor.updateKeymap(km(`E${i}`))
    }

    for (let i = 0; i < 50; i++) {
      editor.undo()
    }

    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('E1')
    expect(editor.canUndo).toBe(false)
  })

  it('surfaces clipboard load warnings in saveNotice', async () => {
    await editor.selectKeyboard({
      source: 'clipboard',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A', 'clipboard'),
      clipboardOriginalSource: 'bindings = <&kp A>;',
      warnings: ['clipboard_inferred_layout', 'clipboard_json_no_export_source']
    })

    expect(editor.saveNotice?.kind).toBe('warning')
    expect(editor.saveNotice?.messages).toEqual([
      'No info.json — using a flat rectangular board from the binding count. Paste info.json for the real layout.',
      'Loaded from keymap.json only — Copy .keymap will use the default ZMK template unless you also paste a .keymap under “Export source”.'
    ])
    expect(editor.saveNotice?.links).toEqual([
      {
        href: 'https://shield-wizard.genteure.com/',
        label: 'Create a physical layout in Shield Wizard'
      }
    ])
  })

  it('surfaces github inferred-layout warnings in saveNotice', async () => {
    await editor.selectKeyboard({
      source: 'github',
      github: { repository: 'acme/lark', branch: 'main' },
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A', 'lark'),
      warnings: ['github_inferred_layout']
    })

    expect(editor.saveNotice?.kind).toBe('warning')
    expect(editor.saveNotice?.messages[0]).toMatch(/No config\/info\.json/)
    expect(editor.saveNotice?.links?.[0]?.label).toMatch(/Shield Wizard/)
  })

  it('clears saveNotice on applyClipboardCopied so the export sheet owns notes', async () => {
    await editor.selectKeyboard({
      source: 'clipboard',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A', 'clipboard'),
      warnings: ['clipboard_inferred_layout']
    })
    expect(editor.saveNotice?.kind).toBe('warning')

    editor.updateKeymap(km('B', 'clipboard'))
    editor.applyClipboardCopied(km('B', 'clipboard'))
    expect(editor.saveNotice).toBeNull()
    expect(editor.isDirty).toBe(false)
  })

  it('accepts the sent clipboard draft as the second argument without losing newer edits', async () => {
    await editor.selectKeyboard({
      source: 'clipboard',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A', 'clipboard')
    })
    const sentDraft = km('B', 'clipboard')
    editor.updateKeymap(sentDraft)
    editor.captureLayerOperationSnapshot(sentDraft)
    editor.updateKeymap(km('C', 'clipboard'))

    editor.applyClipboardCopied(km('B', 'clipboard'), sentDraft)

    expect(editor.baselineKeymap).toEqual(km('B', 'clipboard'))
    expect(editor.draftKeymap).toEqual(km('C', 'clipboard'))
    expect(editor.isDirty).toBe(true)
    expect(editor.saveNotice).toBeNull()
  })

  it.each(['legacy', 'selected-file'])('keeps cleared encoders editable across a %s GitHub branch change', async mode => {
    const github = {
      repository: `acme/encoders-${mode}`, branch: 'main', headSha: 'main-head',
      ...(mode === 'selected-file' ? { keymapPath: 'config/board.keymap' } : {})
    }
    const layout = [{ x: 0, y: 0, row: 0, col: 0 }]
    const cleared = km('A', 'encoders')
    const trans = parseKeyBinding('&trans')
    const turns = parseKeyBinding('&inc_dec_kp A B')
    await editor.selectKeyboard({
      source: 'github', github, layout, info: { sensors: ['Right', 'Left'] },
      keymap: { ...cleared, sensorBindings: [[trans, turns]] }
    })
    editor.updateSensorBinding(0, 1, trans)
    expect(editor.draftKeymap?.sensorBindings).toEqual([[]])
    editor.applyPublished(cleared)
    expect(editor.draftKeymap?.sensorBindings).toBeUndefined()

    await editor.selectKeyboard({
      source: 'github', github: { ...github, branch: 'topic', headSha: 'topic-head' },
      layout, keymap: cleared, info: null, preserveSession: true
    })
    expect(editor.githubMeta?.branch).toBe('topic')
    expect(editor.resolvedSensorCount(editor.draftKeymap)).toBe(2)
    expect(editor.sensorMetadata.map(sensor => sensor.label)).toEqual(['Left', 'Right'])
    editor.updateSensorBindings(1, new Map([[0, turns]]))
    expect(editor.draftKeymap?.sensorBindings).toEqual([[trans, turns]])
    expect(editor.isDirty).toBe(true)
  })

  it('keeps dirty draft and Host languages when preserveSession retargets the branch', async () => {
    const { addHostLanguage } = await import('@keymap-editor/keymap-core')
    const mainId = buildDraftIdentity({
      source: 'github',
      repo: 'acme/lark',
      branch: 'main',
      keyboard: 'lark'
    })!
    const topicId = buildDraftIdentity({
      source: 'github',
      repo: 'acme/lark',
      branch: 'topic',
      keyboard: 'lark'
    })!
    await deleteStoredDraft(mainId)
    await deleteStoredDraft(topicId)

    await editor.selectKeyboard({
      source: 'github',
      github: { repository: 'acme/lark', branch: 'main' },
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })
    editor.updateKeymap(km('Z'))
    editor.hostLegend = addHostLanguage(editor.hostLegend, 'ru')
    expect(editor.isDirty).toBe(true)
    expect(editor.hostLegend.columns.map(c => c.language)).toEqual(['en', 'ru'])

    await editor.selectKeyboard({
      source: 'github',
      github: { repository: 'acme/lark', branch: 'topic' },
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A'),
      preserveSession: true
    })

    expect(editor.githubMeta).toEqual({ repository: 'acme/lark', branch: 'topic' })
    expect(editor.isDirty).toBe(true)
    expect(editor.draftKeymap?.layers[0][0]).toEqual({
      value: '&kp',
      params: [{ value: 'Z', params: [] }]
    })
    expect(editor.hostLegend.columns.map(c => c.language)).toEqual(['en', 'ru'])

    await deleteStoredDraft(mainId)
    await deleteStoredDraft(topicId)
  })

  it('keeps the in-memory draft when IndexedDB persist fails, then saves on retry', async () => {
    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })
    editor.updateKeymap(km('M'))
    const identity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })!

    const save = vi
      .spyOn(draftStorage, 'saveStoredDraft')
      .mockRejectedValueOnce(new Error('quota'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    await editor.flushPendingPersist()

    expect(editor.saveNotice?.kind).toBe('error')
    expect(editor.saveNotice?.messages).toEqual([
      'Could not save your draft locally. Changes may be lost if you close this tab.'
    ])
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('M')
    expect(editor.isDirty).toBe(true)
    expect(await loadStoredDraft(identity)).toBeNull()

    await editor.flushPendingPersist()

    expect(save).toHaveBeenCalledTimes(2)
    expect((await loadStoredDraft(identity))!.draftKeymap.layers[0][0].params[0].value).toBe(
      'M'
    )
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('M')

    save.mockRestore()
    warn.mockRestore()
  })

  it('warns when a stored draft shape passes but diffKeymaps throws', async () => {
    const identity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })!
    await saveStoredDraft(identity, { layers: [[{}]] } as unknown as ParsedKeymap)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)

    await expect(
      editor.selectKeyboard({
        source: 'local',
        layout: [{ x: 0, y: 0, row: 0, col: 0 }],
        keymap: km('A')
      })
    ).resolves.toBeUndefined()

    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('A')
    expect(editor.saveNotice?.kind).toBe('warning')
    expect(editor.saveNotice?.messages[0]).toMatch(/does not match the current keyboard layout/)
    expect(confirm).toHaveBeenCalled()

    confirm.mockRestore()
  })

  it('deletes a mismatched stored draft when Discard is confirmed', async () => {
    const identity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })!
    const fourKey = {
      keyboard: 'lark',
      layer_names: ['default'],
      layers: [
        Array.from({ length: 4 }, () => ({
          value: '&kp',
          params: [{ value: 'Z', params: [] }]
        }))
      ]
    } satisfies ParsedKeymap
    await saveStoredDraft(identity, fourKey)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)

    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })

    expect(confirm.mock.calls[0]?.[0]).toMatch(/Discard/)
    expect(await loadStoredDraft(identity)).toBeNull()

    confirm.mockRestore()
  })

  it('keeps a mismatched stored draft when Discard is cancelled and does not ask again', async () => {
    const identity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })!
    const fourKey = {
      keyboard: 'lark',
      layer_names: ['default'],
      layers: [
        Array.from({ length: 4 }, () => ({
          value: '&kp',
          params: [{ value: 'Z', params: [] }]
        }))
      ]
    } satisfies ParsedKeymap
    await saveStoredDraft(identity, fourKey)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const selection = {
      source: 'local' as const,
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    }

    await editor.selectKeyboard(selection)

    expect(confirm).toHaveBeenCalledTimes(1)
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('A')
    expect(await loadStoredDraft(identity)).not.toBeNull()

    await editor.selectKeyboard(selection)

    expect(confirm).toHaveBeenCalledTimes(1)
    expect(await loadStoredDraft(identity)).not.toBeNull()

    confirm.mockRestore()
  })

  it('moves draft and host settings to the new GitHub branch on preserveSession', async () => {
    const mainId = buildDraftIdentity({
      source: 'github',
      repo: 'acme/lark',
      branch: 'main',
      keyboard: 'lark'
    })!
    const featureId = buildDraftIdentity({
      source: 'github',
      repo: 'acme/lark',
      branch: 'feature/x',
      keyboard: 'lark'
    })!
    await deleteStoredDraft(mainId)
    await deleteStoredDraft(featureId)

    await editor.selectKeyboard({
      source: 'github',
      github: { repository: 'acme/lark', branch: 'main' },
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })
    editor.updateKeymap(km('Z'))
    editor.hostLegend = addHostLanguage(editor.hostLegend, 'ru')
    editor.hostAssemblies = [
      { id: 'asm-1', view: cloneHostLegendView(editor.hostLegend) }
    ]

    await editor.selectKeyboard({
      source: 'github',
      github: { repository: 'acme/lark', branch: 'feature/x' },
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A'),
      preserveSession: true
    })

    expect(editor.githubMeta?.branch).toBe('feature/x')
    expect(await loadStoredDraft(mainId)).toBeNull()
    expect(
      (await loadStoredDraft(featureId))!.draftKeymap.layers[0][0].params[0].value
    ).toBe('Z')

    const nextLegend = await loadHostLegendView(
      hostLegendSettingId(draftIdentityKey(featureId))
    )
    expect(nextLegend?.columns.map(c => c.language)).toEqual(['en', 'ru'])
    const nextAssemblies = await loadHostAssemblies(
      hostAssembliesSettingId(draftIdentityKey(featureId))
    )
    expect(nextAssemblies).toHaveLength(1)
    expect(nextAssemblies[0]?.id).toBe('asm-1')

    await deleteStoredDraft(mainId)
    await deleteStoredDraft(featureId)
  })

  it('retargets githubMeta.branch when migrating the draft to IndexedDB fails', async () => {
    const mainId = buildDraftIdentity({
      source: 'github',
      repo: 'acme/lark',
      branch: 'main',
      keyboard: 'lark'
    })!
    const featureId = buildDraftIdentity({
      source: 'github',
      repo: 'acme/lark',
      branch: 'feature/x',
      keyboard: 'lark'
    })!
    await deleteStoredDraft(mainId)
    await deleteStoredDraft(featureId)

    await editor.selectKeyboard({
      source: 'github',
      github: { repository: 'acme/lark', branch: 'main' },
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })
    editor.updateKeymap(km('Z'))

    const save = vi
      .spyOn(draftStorage, 'saveStoredDraft')
      .mockRejectedValueOnce(new Error('quota'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    await editor.selectKeyboard({
      source: 'github',
      github: { repository: 'acme/lark', branch: 'feature/x' },
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A'),
      preserveSession: true
    })

    expect(editor.githubMeta).toEqual({ repository: 'acme/lark', branch: 'feature/x' })
    expect(editor.saveNotice?.kind).toBe('error')
    expect(editor.saveNotice?.messages).toEqual([
      'Could not save your draft locally. Changes may be lost if you close this tab.'
    ])
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('Z')

    save.mockRestore()
    warn.mockRestore()
    await deleteStoredDraft(mainId)
    await deleteStoredDraft(featureId)
  })

  it('retains the draft before clearing the document and persist timer for a null keymap', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const save = vi.spyOn(draftStorage, 'saveStoredDraft')

    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })
    editor.updateKeymap(km('M'))
    expect(editor.canUndo).toBe(true)
    expect(vi.getTimerCount()).toBeGreaterThan(0)

    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: null
    })

    expect(editor.draftKeymap).toBeNull()
    expect(editor.undoStack).toEqual([])
    expect(editor.canUndo).toBe(false)
    expect(vi.getTimerCount()).toBe(0)

    await vi.advanceTimersByTimeAsync(1000)
    expect(save).toHaveBeenCalledTimes(1)
    expect((await loadStoredDraft(buildDraftIdentity({ source: 'local', keyboard: 'lark' })!))?.draftKeymap).toEqual(km('M'))

    save.mockRestore()
  })
})
