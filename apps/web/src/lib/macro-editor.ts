import { formatKeymapSaveWarnings } from './keymap-save-warnings'
import {
  buildKeymapCode, cloneParsedKeymap, diffKeymaps, macroDefinitionsFingerprint, parseDtsMacros, parseKeymap,
  macroQueueWarnings, type ZmkMacroStep, type ParsedKeymap
} from '@keymap-editor/keymap-core'
import type { EditorState } from './editor/state.svelte'

/** UI transaction state; all source proof and generation remain in core. */
function checkBusy(editor: EditorState, ownGuard?: () => string | null) {
  if (editor.saving || editor.hostRecoveryBusy || editor.hasPendingFirmwareRecovery || editor._firmwareRecoveryLoading) {
    throw new Error('Finish publication, recovery or host editing before changing macros.')
  }
  if (editor._holdTapsOnNextUpdate || editor._rgbLayerRecipeOnNextUpdate !== null) throw new Error('Finish the staged binding definition first.')
  for (const guard of editor._layerDraftGuards.values()) {
    const reason = guard === ownGuard ? null : guard()
    if (reason) throw new Error(`Close the ${reason} draft before changing macros.`)
  }
}

export function captureMacroDocument(editor: EditorState, ownGuard?: () => string | null, subject = 'Macro') {
  checkBusy(editor, ownGuard)
  if (!editor.draftKeymap || !editor.layout || !editor.layerOperationSnapshot) throw new Error('Load a document first.')
  if (editor.source !== 'demo' && (editor.source !== 'clipboard' || !editor.clipboardOriginalSource)) {
    throw new Error(`${subject} authoring requires Demo or matching Clipboard source. GitHub/local and missing-source documents are read-only here.`)
  }
  return {
    keymap: editor.draftKeymap,
    layout: editor.layout,
    source: editor.clipboardOriginalSource,
    kind: editor.source,
    generation: editor._selectGeneration,
    snapshot: editor.layerOperationSnapshot,
    ownGuard
  }
}
export type MacroDocument = ReturnType<typeof captureMacroDocument>

export function buildMacroPreview(document: MacroDocument, keymap: ParsedKeymap) {
  if (document.kind === 'demo' && keymap.behaviorDefinitions !== undefined) {
    // Definition deletion/rename also removes its absorbed legacy mirror.
    // Unmanaged presets and ordinary key-editor hold-tap updates stay separate.
    const removed = new Set(document.keymap.behaviorDefinitions?.filter(item =>
      item.compatible === 'zmk,behavior-hold-tap' && !keymap.behaviorDefinitions!.some(next => next.code === item.code)
    ).map(item => item.code))
    if (removed.size) keymap = { ...keymap, holdTaps: keymap.holdTaps?.filter(item => item.override || !removed.has(item.code)) }
  }
  const built = buildKeymapCode(document.layout, keymap, {
    originalSource: document.kind === 'clipboard' ? document.source! : undefined,
    allowSourceFreeMacros: document.kind === 'demo',
    allowSourceFreeBehaviors: document.kind === 'demo'
  })
  // A subsequent invocation must see a newly created definition in its source.
  // Carry the exact writer result with the semantic model in existing history.
  const actual = parseKeymap(JSON.parse(built.json))
  // Only a managed list can explicitly delete the last macro.
  const definitions = keymap.macros === undefined ? actual.macros
    : document.kind === 'demo' ? actual.macros ?? [] : parseDtsMacros(built.code).definitions
  const next = cloneParsedKeymap(keymap)
  next.macros = definitions
  if (definitions) next.macroSourceFingerprint = macroDefinitionsFingerprint(definitions)
  else delete next.macroSourceFingerprint
  // The shared writer also reconciles the overlapping legacy hold-tap view.
  // Use its metadata, not a second UI serializer or the stale staged model.
  if (keymap.behaviorDefinitions !== undefined) {
    next.behaviorDefinitions = actual.behaviorDefinitions
    next.behaviorSourceFingerprint = actual.behaviorSourceFingerprint
    next.holdTaps = actual.holdTaps
  }
  return { keymap: next, warnings: formatKeymapSaveWarnings(built.warnings), code: built.code, definitionSource: built.generatedDefinitionSource ?? built.code }
}

export function confirmMacroPreview(editor: EditorState, document: MacroDocument, preview: ReturnType<typeof buildMacroPreview>) {
  if (editor.draftKeymap !== document.keymap || editor.layout !== document.layout ||
      editor.clipboardOriginalSource !== document.source || editor.source !== document.kind ||
      editor._selectGeneration !== document.generation || editor.layerOperationSnapshot !== document.snapshot) {
    throw new Error('Document or source changed. Cancel and reopen the macro editor.')
  }
  checkBusy(editor, document.ownGuard)
  if (diffKeymaps(document.keymap, preview.keymap).length === 0) return
  editor.updateKeymap(preview.keymap, document.kind === 'clipboard' ? {
    // Persist the matching source with recovery, not only in undo/redo memory.
    ...document.snapshot, identityAware: true, source: preview.code, sourceModel: cloneParsedKeymap(preview.keymap)
  } : undefined)
}

/** Editor-only state. Project explicitly to DTS groups at the preview boundary. */
export type SequenceRow = {
  id: string
  type: string
  binding: string
  milliseconds: string
}

export function sequenceRow(step: ZmkMacroStep | string): SequenceRow {
  if (typeof step === 'string') step = { kind: 'behavior', binding: step }
  return {
    id: crypto.randomUUID(),
    type: step.kind === 'control' ? step.control : 'behavior',
    binding: step.kind === 'behavior' ? step.binding : '',
    milliseconds: step.kind === 'control' ? step.values[0] ?? '0' : '0'
  }
}

export function groupOf(row: SequenceRow): ZmkMacroStep {
  return row.type === 'behavior'
    ? { kind: 'behavior', binding: row.binding.trim() }
    : { kind: 'control', control: row.type, values: row.type.endsWith('_time') ? [row.milliseconds] : [] }
}

/** Reverse reachability across both definition families, including pending renames. */
export function excludedCalls(keymap: ParsedKeymap, label: string, editingCode: string | null) {
  const excluded = new Set(['&' + label])
  if (editingCode) excluded.add(editingCode)
  const calls = [
    ...(keymap.macros ?? []).map(m => ({ code: m.code, bindings: m.steps.flatMap(step => step.kind === 'behavior' ? [step.binding] : []) })),
    ...(keymap.behaviorDefinitions ?? [])
  ]
  for (const target of excluded) {
    for (const caller of calls) {
      if (caller.bindings.some(binding => binding.trim().split(/\s+/)[0] === target)) excluded.add(caller.code)
    }
  }
  return excluded
}

/** Use the core warning policy to distinguish counted leaves from unknown work. */
export function queueSummary(steps: ZmkMacroStep[]) {
  const segments = [0, 0]
  let segment = 0
  let cost = 2
  for (const step of steps) {
    if (step.kind === 'control') {
      if (step.control === 'pause_for_release') segment = 1
      if (step.control === 'tap') cost = 2
      if (step.control === 'press' || step.control === 'release') cost = 1
    } else if (step.binding && !macroQueueWarnings([step]).length) segments[segment] += cost
  }
  return `Queue · Press ${segments[0]} / 64${segment ? ' · Release ' + segments[1] + ' / 64' : ''} known entries`
}

export const bareChildren = ['&kp', '&kt', '&mo', '&to', '&tog', '&sl', '&sk']
