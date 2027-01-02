import { afterEach, expect, it, vi } from 'vitest'
import {
  buildKeymapCode, diffKeymaps, parseDtsKeymap, parseKeyBinding, parseKeymap, type ParsedKeymap
} from '@keymap-editor/keymap-core'
import { editor } from './editor.svelte'
import { buildDraftIdentity, saveStoredDraft, type StoredDraft } from './draft-storage'
import { initialLayerSnapshot } from './editor/layer-operation-state'
import fixtures from './testing/drafts-976cd66e.json'

// Captured cloneParsedKeymap, encodeKeymap and buildFilesystemKeymap outputs
// from 976cd66e. Never reconstruct the saved baseline with the new parser.
const layout = [{ x: 0, y: 0 }, { x: 1, y: 0 }]
const github = { repository: 'owner/config', branch: 'main', headSha: 'same', keymapPath: 'config/board.keymap' }
type Source = 'github' | 'local' | 'clipboard' | 'demo'
type Fixture = keyof typeof fixtures
const fileSources = ['github', 'local', 'clipboard'] as const
const schema = ['positions', 'mask', 'macros'] as const
const locked = ['include', 'keys'] as const

afterEach(() => {
  vi.restoreAllMocks()
  editor.resetForTests()
})

async function reopen(source: Source, name: Fixture, history = false) {
  const row = fixtures[name]
  const originalSource = row.source
  const old = row.model as ParsedKeymap
  const draft = structuredClone(old)
  draft.layers[0][1] = parseKeyBinding('&kp Z')
  if ('holdTaps' in row) draft.holdTaps = row.holdTaps as ParsedKeymap['holdTaps']
  const keymap = parseKeymap(parseDtsKeymap(originalSource, old))
  const id = buildDraftIdentity({ source, keyboard: old.keyboard, ...(source === 'github'
    ? { repo: github.repository, branch: github.branch, keymapPath: github.keymapPath } : {}) })!
  const baselineSource = source === 'demo' ? null : originalSource
  const snapshot = initialLayerSnapshot(old, baselineSource)
  const layer: StoredDraft['layerOperation'] = history ? {
    version: 1, baselineFingerprint: row.baselineFingerprint, baselineSource, baselineIds: snapshot.ids,
    snapshot: { ...snapshot, identityAware: true }, view: { shown: [0], layer0Raw: false }
  } : undefined
  await saveStoredDraft(id, draft, layer, source === 'github' ? { headSha: github.headSha, keymap: old, layout } : undefined)
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  const base = { keymap, layout }
  await editor.selectKeyboard(source === 'github'
    ? { ...base, source, github, layoutDiscoveryInput: { explicit: true, code: originalSource } }
    : source === 'clipboard' ? { ...base, source, clipboardOriginalSource: originalSource }
    : { ...base, source, originalSource })
  const restored = editor.draftKeymap!
  expect(restored.layers[0][1]).toEqual(parseKeyBinding('&kp Z'))
  expect(restored.macros).toEqual(keymap.macros)
  expect(restored.behaviorDefinitions).toEqual(keymap.behaviorDefinitions)
  expect(restored.behaviorSourceFingerprint).toBe(keymap.behaviorSourceFingerprint)
  expect(restored.holdTaps).toEqual(keymap.holdTaps)
  expect(restored.layers[0][0]).toEqual(keymap.layers[0][0])
  expect(restored.sensorBindings).toEqual(keymap.sensorBindings)
  expect(restored.combos).toEqual(keymap.combos)
  const saved = buildKeymapCode(layout, restored, { originalSource }).code
  expect(saved).toContain('&kp Z')
  expect(parseDtsKeymap(saved).behaviorDefinitions).toEqual(keymap.behaviorDefinitions)
  return saved
}

it.each([...fileSources, 'demo' as const].flatMap(source => schema.map(name => ({ source, name }))))(
  'upgrades ordinary $source drafts with $name without a stored source', async ({ source, name }) => {
    const saved = await reopen(source, name)
    expect(saved).toContain(name === 'mask' ? 'mods = <(MOD_LSFT|MOD_RSFT)>' : 'hold-trigger-key-positions = <0 1>')
  })

it.each(schema)('upgrades a Demo layer operation with a null source and %s', async name => {
  await reopen('demo', name, true)
  expect(editor.layerOperationSnapshot?.identityAware).toBe(true)
})

it.each(fileSources.flatMap(source => locked.map(name => ({ source, name }))))(
  'explains the read-only $name timing reset on $source', async ({ source, name }) => {
    expect(await reopen(source, name)).toContain('tapping-term-ms = <200>')
    expect(editor.saveNotice?.messages.join(' ')).toMatch(/read-only.*&dual/i)
  })

const aliases = ['volume', 'guarded', 'nav'] as const
it.each(fileSources.flatMap(source => aliases.map(name => ({ source, name }))))(
  'upgrades ordinary $source $name aliases before saving', async ({ source, name }) => {
    const saved = await reopen(source, name)
    expect(parseDtsKeymap(saved).layers[0][0]).toBe(name === 'nav' ? '&mo 1' : '&kp C_VOL_UP')
  })

const formattedAliases = ['spacedParens', 'spacedValue', 'prefixed', 'continued'] as const
it.each(fileSources.flatMap(source => formattedAliases.map(name => ({ source, name }))))(
  'keeps only the authored edit after $source recovery with $name', async ({ source, name }) => {
    const saved = parseKeymap(parseDtsKeymap(await reopen(source, name)))
    const expected = parseKeyBinding(name.startsWith('spaced') ? '&kp LC(C_VOL_UP)' : '&kp C_VOL_UP')
    expect(saved.layers[0][0]).toEqual(expected)
    expect(saved.combos?.[0].binding).toEqual(expected)
    expect(diffKeymaps(editor.baselineKeymap!, editor.draftKeymap!)).toHaveLength(1)
  })

it('upgrades spaced shadowed aliases in a GitHub key and combo', async () => {
  expect(fixtures.spacedShadow.model.layers[0][0]).toEqual(parseKeyBinding('&kp LC(A)'))
  const saved = parseKeymap(parseDtsKeymap(await reopen('github', 'spacedShadow')))
  expect(saved.layers[0][0]).toEqual(parseKeyBinding('&kp LC(C_VOL_UP)'))
  expect(saved.combos?.[0].binding).toEqual(saved.layers[0][0])
})

it('upgrades shadowed GitHub aliases using the matched revision', async () => {
  expect(fixtures.shadow.model.layers[0][0]).toEqual(parseKeyBinding('&kp A'))
  const saved = await reopen('github', 'shadow')
  expect(parseDtsKeymap(saved).layers[0][0]).toBe('&kp C_VOL_UP')
})

it('upgrades the legacy display-name gap without dropping the authored property', async () => {
  expect(await reopen('local', 'display')).toContain('display-name = "Dual role"')
})

it.each([...aliases, ...formattedAliases, 'shadow', 'spacedShadow'] as const)('restores a source-matched layer operation with %s aliases', async name => {
  await reopen('clipboard', name, true)
})

it.each(['local', 'clipboard'] as const)('leaves edited %s aliases and unrelated positions alone', async source => {
  const { model, source: originalSource } = fixtures.volume
  const draft = structuredClone(model) as ParsedKeymap
  draft.layers[0] = [parseKeyBinding('&kp X'), parseKeyBinding('&kp VU')]
  draft.combos![0].binding = parseKeyBinding('&kp Z')
  await saveStoredDraft(buildDraftIdentity({ source, keyboard: draft.keyboard })!, draft)
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  const keymap = parseKeymap(parseDtsKeymap(originalSource, draft))
  await editor.selectKeyboard(source === 'local' ? { source, keymap, layout, originalSource }
    : { source, keymap, layout, clipboardOriginalSource: originalSource })
  expect(editor.draftKeymap?.layers).toEqual(draft.layers)
  expect(editor.draftKeymap?.combos).toEqual(draft.combos)
  expect(editor.draftKeymap?.sensorBindings).toEqual(keymap.sensorBindings)
})

it.each(locked)('keeps fresh %s drafts writable after a stale timing event', async name => {
  const { model, source: originalSource, holdTaps } = fixtures[name]
  const keymap = parseKeymap(parseDtsKeymap(originalSource, { keyboard: 'fresh-' + name }))
  await editor.selectKeyboard({ source: 'local', layout, keymap, originalSource })
  editor.updateHoldTaps(holdTaps as NonNullable<ParsedKeymap['holdTaps']>)
  expect(editor.draftKeymap?.holdTaps).toEqual(model.holdTaps)
  editor.updateHoldTaps([])
  expect(editor.draftKeymap?.behaviorDefinitions).toEqual(keymap.behaviorDefinitions)
  editor.armHoldTapsForNextUpdate(holdTaps as NonNullable<ParsedKeymap['holdTaps']>)
  editor.updateKeymap({ ...keymap, layers: [[keymap.layers[0][0], parseKeyBinding('&kp Z')]] })
  expect(editor.draftKeymap?.holdTaps).toEqual(model.holdTaps)
  expect(buildKeymapCode(layout, editor.draftKeymap!, { originalSource }).code).toContain('&kp Z')
})

it.each(['local', 'clipboard'] as const)('rejects a changed recorded %s property despite schema expansion', async source => {
  const row = fixtures.positions
  const draft = structuredClone(row.model) as ParsedKeymap
  draft.layers[0][1] = parseKeyBinding('&kp Z')
  await saveStoredDraft(buildDraftIdentity({ source, keyboard: draft.keyboard })!, draft)
  const originalSource = row.source.replace('<200>', '<211>')
  const keymap = parseKeymap(parseDtsKeymap(originalSource, draft))
  vi.spyOn(window, 'confirm').mockReturnValue(false)
  await editor.selectKeyboard(source === 'local' ? { source, keymap, layout, originalSource }
    : { source, keymap, layout, clipboardOriginalSource: originalSource })
  expect(editor.saveNotice?.messages.join(' ')).toContain('not restored')
  expect(editor.draftKeymap).toEqual(keymap)
})

it('rejects an unrelated binding difference beside an indented alias', async () => {
  const row = fixtures.volume
  const old = structuredClone(row.model) as ParsedKeymap
  old.layers[0][1] = parseKeyBinding('&kp Z')
  const baseline = { route: { kind: 'file' as const }, source: row.source, keymap: old, layout,
    bytes: Array.from(new TextEncoder().encode(row.source)) }
  await expect(editor.selectKeyboard({ source: 'filesystem',
    filesystem: { documentId: 'fs:1:' + crypto.randomUUID(), baseline } })).rejects.toThrow(/model does not match/)
})

it('keeps authored Demo macro steps while refreshing untouched definitions', async () => {
  const row = fixtures.macros
  const draft = structuredClone(row.model) as ParsedKeymap
  draft.macros![0].steps = [{ kind: 'behavior', binding: '&kp Z' }]
  const id = buildDraftIdentity({ source: 'demo', keyboard: draft.keyboard })!
  await saveStoredDraft(id, draft)
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  const keymap = parseKeymap(parseDtsKeymap(row.source, draft))
  await editor.selectKeyboard({ source: 'demo', keymap, layout, originalSource: row.source })
  expect(editor.draftKeymap!.behaviorDefinitions).toEqual(keymap.behaviorDefinitions)
  expect(editor.draftKeymap!.macros![0].steps).toEqual(draft.macros![0].steps)
  expect(buildKeymapCode(layout, editor.draftKeymap!, { originalSource: row.source }).code).toContain('&kp Z')
})
