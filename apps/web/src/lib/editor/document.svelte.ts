import {
  clipShownLayers,
  withHoldTapEdits,
  protectedTimingResets,
  restoreProtectedTimings,
  comboChordOverlap,
  comboChordOverlapPartners,
  comboKeysIssue,
  comboKeysMessage,
  comboOverlapMessage,
  isBlankLayerBinding,
  operateLayers,
  promoteAbsentLayoutKey,
  LAYER_REF_CLEARED_NOTE,
  remapCombosAfterLayerDelete,
  remapConditionalLayersAfterDelete,
  remapLayerRefBindingAfterDelete,
  remapShownLayersAfterDelete,
  type KeyBindingNode,
  type KeymapChange,
  type LayerOperation,
  type LayerOperationResult,
  type ParsedKeymap,
  type ZmkCombo,
  type ZmkConditionalLayer,
  type ZmkHoldTap
} from '@keymap-editor/keymap-core'
import { cloneLayout, cloneParsedKeymap, cloneSensorBinding, timingResetNotice } from './keymap-clone'
import { declaredSensorCount, deriveSensorMetadata, sensorMetadataForKeymap, sensorSlotCount } from '../sensor-metadata'
import { HISTORY_LIMIT } from './types'
import type { EditorState } from './state.svelte'
import { cloneLayerSnapshot, initialLayerSnapshot, remapLayerIdentityView, type LayerOperationSnapshot } from './layer-operation-state'

export function firmwareEditBlocker(this: EditorState): string | null {
  if (this.source === 'usb') return 'USB board is read-only. Use the USB source controls for metadata-validated keyboard settings writes.'
  if (this.source === 'filesystem' && this.hasPendingFirmwareRecovery) return this.filesystemRecovery?.attempt
    ? 'Firmware editing is blocked by an unresolved save attempt. Reconcile save requires fresh file identity and byte checks. Restore only restores the draft; it does not resolve the attempt.'
    : 'Firmware editing is blocked while stored recovery is pending. Restore it explicitly or keep it stored.'
  if (this.source !== 'github') return null
  if (this._firmwareRecoveryLoading) return 'Firmware editing is blocked while recovery is being checked. Wait for loading to finish.'
  return this.hasPendingFirmwareRecovery
    ? 'Firmware editing is blocked while stored firmware recovery is pending. The stored draft was kept unchanged.'
    : null
}

function refuseFirmwareEdit(state: EditorState): boolean {
  const message = state.firmwareEditBlocker()
  if (!message) return false
  state.saveNotice = { kind: 'warning', messages: [message] }
  return true
}

/**
 * In scheme mode, a real binding on an absent slot promotes it to a
 * physical key for this session (clears `absent` on the live layout).
 */
export function promoteAbsentKey(this: EditorState, keyIndex: number, binding: KeyBindingNode) {
  if (refuseFirmwareEdit(this)) return
  if (!this.schemeMode || !this.layout) return
  if (isBlankLayerBinding(binding)) return
  const next = promoteAbsentLayoutKey(this.layout, keyIndex)
  if (next !== this.layout) this.layout = next
}

export function isDirty(this: EditorState): boolean {
  return this.stagedBoard !== null || this.stagedDisplayConfig !== null || this.stagedUnderglow !== null || this.isFirmwareDirty()
}

export function isFirmwareDirty(this: EditorState): boolean {
  return this._changes.length > 0 || Boolean(this.layerOperationSnapshot?.identityAware &&
    JSON.stringify(this.layerOperationSnapshot.ids) !== JSON.stringify(this._baselineLayerIds))
}

export function changes(this: EditorState): KeymapChange[] {
  return this._changes
}

const STALE_GITHUB_BASE_NOTICE = 'This keymap is based on an older GitHub revision. Reload the latest version from GitHub.'

export function statusText(this: EditorState): string {
  if (!this.draftKeymap) return ''
  if (this.source === 'usb') return this.usbStatus?.message || 'USB snapshot — board read-only; use USB source controls to write keyboard settings, not .keymap, host files, GitHub or Clipboard.'
  if (this.source === 'filesystem') {
    const status = this.hasPendingFirmwareRecovery ? 'Firmware recovery pending'
      : this.isDirty ? 'Firmware draft'
      : this.filesystemVerifiedSave ? 'Firmware saved' : 'Firmware loaded'
    const recovery = this.filesystemRecovery?.attempt
      ? ' Reconcile save checks fresh file identity and bytes without rewriting. Restore only restores the draft; it does not resolve the attempt.'
      : this.hasPendingFirmwareRecovery ? ' Choose Restore draft or Discard changes.' : ''
    return `${status}; host files not written. Raw .keymap only; sidecars are not synchronized. Host edits remain browser-local.${recovery}`
  }
  const firmwareNotice = this.hasPendingFirmwareRecovery
    ? this.isDirty
      ? 'Live firmware differs from stored recovery and is not saved in this browser. Do not reload or close this page; both revisions were kept separate and switching is blocked.'
      : 'Unpublished firmware recovery is retained in this browser. Choose Restore draft or Discard changes.'
    : this.source === 'github' && this.hasStaleGithubBaseline ? STALE_GITHUB_BASE_NOTICE : ''
  if (this.source === 'github' && this._omitHostKeymapSnapshotOnCommit) {
    const hostStatus = this.hasLocalHostRecovery
      ? this.isDirty && !this.hasPendingFirmwareRecovery
        ? 'Commit can save firmware only. Host edits remain browser-local and unpublishable to GitHub.'
        : 'Host edits are browser-local and unpublishable to GitHub. Commit cannot save them.'
      : 'Host snapshot and install-file writes are disabled. Remote host files remain unchanged.'
    const firmwareStatus = firmwareNotice || (this.isDirty && !this.hasLocalHostRecovery ? 'Commit can save firmware only.' : '')
    return [firmwareStatus, hostStatus].filter(Boolean).join(' ')
  }
  if (firmwareNotice) return firmwareNotice
  if (this.isDirty) return 'Draft'
  if (this.isHostRepoDirty) {
    return 'Host layout changed — commit to save with the keymap'
  }
  if (this.source === 'github') return 'Up to date with repo'
  if (this.source === 'clipboard') return 'Ready — copy .keymap out'
  if (this.source === 'demo') return 'Start — not saved to a repo'
  return 'Up to date with disk'
}

export function canUndo(this: EditorState): boolean {
  return this.undoStack.length > 0
}

export function canRedo(this: EditorState): boolean {
  return this.redoStack.length > 0
}

/** Names for the host-legend table, one per keymap layer. */
export function hostLegendLayerNames(this: EditorState): string[] {
  const km = this.draftKeymap
  if (!km) return []
  return km.layers.map((_, i) => {
    const name = km.layer_names?.[i]
    return typeof name === 'string' && name.length > 0 ? name : `layer${i}`
  })
}

export function clearHistory(this: EditorState) {
  this.undoStack = []
  this.redoStack = []
}

export function reorderLayers(this: EditorState, order: number[]): LayerOperationResult {
  return applyLayerOperation.call(this, { kind: 'reorder', order })
}

export function duplicateLayer(this: EditorState, index: number): LayerOperationResult {
  return applyLayerOperation.call(this, { kind: 'duplicate', index })
}

function applyLayerOperation(this: EditorState, operation: LayerOperation): LayerOperationResult {
  const keymap = this.draftKeymap
  const snapshot = this.layerOperationSnapshot
  const refuse = (error: string): LayerOperationResult => {
    this.saveNotice = { kind: 'warning', messages: [error] }
    return { ok: false, error }
  }
  const recoveryBlocker = this.firmwareEditBlocker()
  if (recoveryBlocker) return refuse(recoveryBlocker)
  if (!keymap || !this.layout || !snapshot) return refuse('Load a document with verified layer identity first.')
  if (operation.kind === 'reorder' && operation.order.length === keymap.layers.length && Array.from(operation.order).every((old, i) => old === i)) {
    return { ok: true, changed: false, keymap, source: snapshot.source, oldToNew: [...operation.order] }
  }
  const blocker = this.layerOperationBlocker()
  if (blocker) return refuse(blocker)
  if (snapshot.ids.length !== keymap.layers.length) return refuse('Layer identity is stale. Reload the saved document before changing layer order.')
  if (this.source === 'clipboard' && snapshot.source !== this.clipboardOriginalSource) return refuse('Source revision changed. Reload before changing layers.')
  const provenance = this.source === 'demo'
    ? { kind: 'source-free' as const }
    : this.source === 'clipboard' && snapshot.source
      ? { kind: 'source' as const, originalSource: snapshot.source, baseline: snapshot.sourceModel }
      : { kind: 'unverified' as const }
  const result = operateLayers({ keymap, layout: this.layout, operation, provenance })
  if (!result.ok) return refuse(result.error)
  if (!result.changed) return result
  // Recheck mounted owners at the exact commit boundary, not only in future controls.
  const lateBlocker = this.layerOperationBlocker()
  if (lateBlocker) return refuse(lateBlocker)
  this.updateKeymap(result.keymap, {
    ids: operation.kind === 'reorder' ? operation.order.map(old => snapshot.ids[old]) : [...snapshot.ids, `added:${crypto.randomUUID()}`],
    source: result.source,
    sourceModel: cloneParsedKeymap(result.keymap),
    identityAware: true
  })
  this.legendHover = null
  return result
}

export function addLayer(this: EditorState) {
  if (refuseFirmwareEdit(this)) return
  const km = this.draftKeymap
  if (!km) return
  const width = this.layout?.length ?? km.layers[0]?.length ?? 0
  const index = km.layers.length
  const names = this.hostLegendLayerNames
  const blank = (): KeyBindingNode => ({ value: '&trans', params: [] })
  const next: ParsedKeymap = {
    ...km,
    layer_names: [...names, `Layer #${index}`],
    layers: [...km.layers, Array.from({ length: width }, blank)]
  }
  if (km.sensorBindings) {
    const prev = km.sensorBindings[km.sensorBindings.length - 1] ?? []
    next.sensorBindings = [
      ...km.sensorBindings.map(row => row.map(cloneSensorBinding)),
      prev.map(cloneSensorBinding)
    ]
  }
  this.updateKeymap(next)
  if (this.layerOperationSnapshot) {
    this.layerOperationSnapshot = { ...this.layerOperationSnapshot, ids: [...this.layerOperationSnapshot.ids, `added:${crypto.randomUUID()}`] }
  }
}

export function renameLayer(this: EditorState, index: number, name: string) {
  const km = this.draftKeymap
  if (!km || index < 0 || index >= km.layers.length) return
  const names = [...this.hostLegendLayerNames]
  names[index] = name
  this.updateKeymap({ ...km, layer_names: names })
}

export function deleteLayer(this: EditorState, index: number) {
  if (refuseFirmwareEdit(this)) return
  const km = this.draftKeymap
  if (!km || km.layers.length <= 1) return
  if (index < 0 || index >= km.layers.length) return
  const names = [...this.hostLegendLayerNames]
  names.splice(index, 1)
  const layers = km.layers.filter((_, i) => i !== index)
  const next: ParsedKeymap = { ...km, layer_names: names, layers }
  if (km.conditionalLayers) {
    next.conditionalLayers = remapConditionalLayersAfterDelete(
      km.conditionalLayers,
      index
    )
  }
  if (km.combos) {
    next.combos = remapCombosAfterLayerDelete(km.combos, index)
  }
  if (km.sensorBindings) {
    next.sensorBindings = km.sensorBindings.filter((_, i) => i !== index)
  }
  const remapped = remapKeymapLayerRefsAfterDelete(next, index)
  this.updateKeymap(remapped.keymap)
  if (this.layerOperationSnapshot) {
    this.layerOperationSnapshot = { ...this.layerOperationSnapshot, ids: this.layerOperationSnapshot.ids.filter((_, i) => i !== index) }
  }
  if (remapped.cleared) {
    this.saveNotice = { kind: 'warning', messages: [LAYER_REF_CLEARED_NOTE] }
  }
  syncActiveComboId.call(this, remapped.keymap.combos)
  this.layerView = remapShownLayersAfterDelete(this.layerView, index, layers.length)
}

function remapKeymapLayerRefsAfterDelete(
  keymap: ParsedKeymap,
  deleted: number
): { keymap: ParsedKeymap; cleared: boolean } {
  let cleared = false
  const walk = (node: KeyBindingNode): KeyBindingNode => {
    const next = remapLayerRefBindingAfterDelete(node, deleted)
    if (next.cleared) cleared = true
    return next.node
  }
  const layers = keymap.layers.map(row => row.map(walk))
  const out: ParsedKeymap = { ...keymap, layers }
  if (keymap.combos) {
    out.combos = keymap.combos.map(combo => ({
      ...combo,
      binding: walk(combo.binding)
    }))
  }
  if (keymap.sensorBindings) {
    out.sensorBindings = keymap.sensorBindings.map(row => row.map(walk))
  }
  return { keymap: out, cleared }
}

/** Clearing the last concrete row removes the draft's only record of sensor width. */
export function resolvedSensorCount(this: EditorState, km: ParsedKeymap | null): number {
  if (this.source === 'usb') return 0
  return sensorSlotCount(km) || sensorSlotCount(this.baselineKeymap) || this.sensorMetadata.length
}

/** Adopt fresh declarations or retain the session's encoder width before replacing a cleared baseline. */
export function refreshSensorMetadata(this: EditorState, reloaded: ParsedKeymap, geometry?: { info: unknown }) {
  if (this.source === 'usb') return
  const count = this.resolvedSensorCount(this.draftKeymap ?? this.baselineKeymap)
  const slots = sensorSlotCount(reloaded)
  if (geometry && (slots || declaredSensorCount(geometry.info))) {
    this.sensorMetadata = sensorMetadataForKeymap(reloaded, geometry.info)
  } else if (!slots && count > 0 && this.sensorMetadata.length !== count) {
    this.sensorMetadata = deriveSensorMetadata(count)
  }
}

/** Sensor rows are positional. Only an entirely transparent row can be omitted. */
export function updateSensorBindings(
  this: EditorState,
  sensorIndex: number,
  changes: ReadonlyMap<number, KeyBindingNode>
) {
  const km = this.draftKeymap
  if (!km || this.source === 'usb' || !changes.size) return
  const count = this.resolvedSensorCount(km)
  if (!Number.isInteger(sensorIndex) || sensorIndex < 0 || sensorIndex >= count) return

  const rows = km.layers.map((_, layer) => (km.sensorBindings?.[layer] ?? []).map(cloneSensorBinding))
  for (const [layer, binding] of changes) {
    if (!Number.isInteger(layer) || layer < 0 || layer >= km.layers.length) return
    const row = Array.from({ length: count }, (_, index) =>
      index === sensorIndex
        ? cloneSensorBinding(binding)
        : rows[layer][index] ?? { value: '&trans', params: [] }
    )
    rows[layer] = row.every(slot => slot.value === '&trans') ? [] : row
  }
  this.updateKeymap({ ...km, sensorBindings: rows })
}

export function updateSensorBinding(this: EditorState, layer: number, index: number, binding: KeyBindingNode) {
  this.updateSensorBindings(index, new Map([[layer, binding]]))
}

/**
 * Remember a hold-tap list for the keymap update that applies the open key.
 * A new preset stays out of the draft until that update.
 */
export function armHoldTapsForNextUpdate(this: EditorState, holdTaps: ZmkHoldTap[] | null) {
  this._holdTapsOnNextUpdate = holdTaps
}

/** Stage ensuring the `&rgblayer` recipe node on the next keymap update. */
export function armRgbLayerRecipeForNextUpdate(this: EditorState, ensure: boolean | null) {
  this._rgbLayerRecipeOnNextUpdate = ensure
}

// Timing events staged before a reload may arrive after ownership changed.
// Check the list before projecting it onto the named definitions.
function applyTimingList(editor: EditorState, model: ParsedKeymap, holdTaps: ZmkHoldTap[]) {
  const draft = { ...model, holdTaps }
  const resets = protectedTimingResets(draft, model)
  if (!resets.length) return withHoldTapEdits(model, holdTaps)
  editor.saveNotice = { kind: 'warning', messages: timingResetNotice(resets) }
  return withHoldTapEdits(model, restoreProtectedTimings(draft, model).holdTaps ?? [])
}

/** Replace hold-tap nodes on the draft. Save rewrites those nodes in the keymap. */
export function updateHoldTaps(this: EditorState, holdTaps: ZmkHoldTap[]) {
  const km = this.draftKeymap
  if (!km) return
  this.updateKeymap(applyTimingList(this, km, holdTaps))
}

/** Replace conditional-layer rules on the draft. An empty list drops the block on save. */
export function updateConditionalLayers(this: EditorState, conditionalLayers: ZmkConditionalLayer[]) {
  const km = this.draftKeymap
  if (!km || this.conditionalLayersUnparsed) return
  this.updateKeymap({ ...km, conditionalLayers })
}

export function updateKeymap(this: EditorState, next: ParsedKeymap, layerSnapshot?: LayerOperationSnapshot) {
  if (refuseFirmwareEdit(this)) return
  const stagedHoldTaps = this._holdTapsOnNextUpdate
  this._holdTapsOnNextUpdate = null
  if (stagedHoldTaps) next = applyTimingList(this, next, stagedHoldTaps)
  const stagedRgb = this._rgbLayerRecipeOnNextUpdate
  this._rgbLayerRecipeOnNextUpdate = null
  if (stagedRgb === true) next = { ...next, rgbLayerRecipe: true }
  if (this.draftKeymap) {
    const prev = cloneParsedKeymap(this.draftKeymap)
    if (this.layerOperationSnapshot) this._layerHistory.set(prev, cloneLayerSnapshot(this.layerOperationSnapshot))
    const stack = [...this.undoStack, prev]
    this.undoStack =
      stack.length > HISTORY_LIMIT
        ? stack.slice(stack.length - HISTORY_LIMIT)
        : stack
    this.redoStack = []
  }
  this.draftKeymap = next
  if (layerSnapshot) restoreLayerSnapshot.call(this, layerSnapshot)
  this.schedulePersist()
}

/** Keep `activeComboId` pointing at a combo that still exists. */
function syncActiveComboId(this: EditorState, combos: ZmkCombo[] | undefined) {
  const list = combos ?? []
  if (this.activeComboId && !list.some(c => c.id === this.activeComboId)) {
    this.activeComboId = list[0]?.id ?? null
  }
}

/** Replace the combos list on the draft (undoable via updateKeymap). */
export function updateCombos(this: EditorState, combos: ZmkCombo[]) {
  if (refuseFirmwareEdit(this)) return
  const km = this.draftKeymap
  if (!km) return
  this.updateKeymap({ ...km, combos })
  syncActiveComboId.call(this, combos)
}

export function toggleComboMode(this: EditorState) {
  if (this.comboMode) {
    if (!this.tryExitComboMode()) return
    return
  }

  this.comboMode = true
  this.schemeMode = false
  this.comboNotice = null
  const combos = this.draftKeymap?.combos ?? []
  if (
    this.activeComboId == null ||
    !combos.some(c => c.id === this.activeComboId)
  ) {
    this.activeComboId = combos[0]?.id ?? null
  }
}

/**
 * Leave combo mode when no two 2+ key chords share keys on a layer.
 * Drops empty drafts. 1-key and 6+ combos are ZMK-legal and only warn.
 * Returns false when overlap still blocks exit.
 */
export function tryExitComboMode(this: EditorState): boolean {
  if (!this.comboMode) return true
  const km = this.draftKeymap
  const list = km?.combos ?? []
  const withoutEmpty = list.filter(c => c.keyPositions.length > 0)
  if (km && withoutEmpty.length !== list.length) {
    this.updateCombos(withoutEmpty)
  }
  const overlap = comboChordOverlap(withoutEmpty)
  if (overlap) {
    this.activeComboId = overlap.id
    this.refreshComboNotice()
    return false
  }
  this.comboMode = false
  this.comboNotice = null
  return true
}

/** Hard hint for the active combo: key count, then a shared chord. */
export function refreshComboNotice(this: EditorState) {
  const combos = this.draftKeymap?.combos ?? []
  const combo = combos.find(c => c.id === this.activeComboId)
  if (!combo) {
    this.comboNotice = null
    return
  }
  const issue = comboKeysIssue(combo.keyPositions)
  if (issue) {
    this.comboNotice = comboKeysMessage(issue, combo.keyPositions.length)
    return
  }
  const otherId = comboChordOverlapPartners(combos).get(combo.id)
  this.comboNotice = comboOverlapMessage(otherId)
}

/** Toggle `keyIndex` in the active combo's key-positions. */
export function toggleComboPosition(this: EditorState, keyIndex: number) {
  const km = this.draftKeymap
  if (!km || this.activeComboId == null) return
  const combos = [...(km.combos ?? [])]
  const i = combos.findIndex(c => c.id === this.activeComboId)
  if (i < 0) return
  const combo = combos[i]
  const set = new Set(combo.keyPositions)
  if (set.has(keyIndex)) {
    set.delete(keyIndex)
  } else {
    set.add(keyIndex)
  }
  combos[i] = {
    ...combo,
    keyPositions: [...set].sort((a, b) => a - b)
  }
  this.updateCombos(combos)
  this.refreshComboNotice()
}

export function undo(this: EditorState) {
  if (refuseFirmwareEdit(this)) return
  if (!this.draftKeymap || this.undoStack.length === 0) return
  const stack = this.undoStack
  const prev = stack[stack.length - 1]
  this.undoStack = stack.slice(0, -1)
  const current = cloneParsedKeymap(this.draftKeymap)
  if (this.layerOperationSnapshot) this._layerHistory.set(current, cloneLayerSnapshot(this.layerOperationSnapshot))
  this.redoStack = [...this.redoStack, current]
  this.draftKeymap = cloneParsedKeymap(prev)
  const previousLayerSnapshot = this._layerHistory.get(prev)
  if (previousLayerSnapshot) restoreLayerSnapshot.call(this, previousLayerSnapshot)
  syncActiveComboId.call(this, this.draftKeymap.combos)
  this.layerView = clipShownLayers(this.layerView, this.draftKeymap.layers.length)
  this.schedulePersist()
}

export function redo(this: EditorState) {
  if (refuseFirmwareEdit(this)) return
  if (!this.draftKeymap || this.redoStack.length === 0) return
  const stack = this.redoStack
  const next = stack[stack.length - 1]
  this.redoStack = stack.slice(0, -1)
  const current = cloneParsedKeymap(this.draftKeymap)
  if (this.layerOperationSnapshot) this._layerHistory.set(current, cloneLayerSnapshot(this.layerOperationSnapshot))
  this.undoStack = [...this.undoStack, current]
  this.draftKeymap = cloneParsedKeymap(next)
  const nextLayerSnapshot = this._layerHistory.get(next)
  if (nextLayerSnapshot) restoreLayerSnapshot.call(this, nextLayerSnapshot)
  syncActiveComboId.call(this, this.draftKeymap.combos)
  this.layerView = clipShownLayers(this.layerView, this.draftKeymap.layers.length)
  this.schedulePersist()
}

/**
 * Drop unpublished ZMK edits: draft ← baseline, restore layout baseline
 * (scheme-mode promote-absent), clear step history + IndexedDB.
 * Unlike undo, this works after reload when the session stack is empty.
 * Host layout table edits are unchanged (not part of ZMK draft history).
 */
export async function discardDraft(this: EditorState): Promise<boolean> {
  if (this.source === 'usb') return false
  if (this.source === 'filesystem') return this.discardFilesystemDraft()
  if (!this.baselineKeymap || !this.draftKeymap || (!this.isDirty && !this.hasPendingFirmwareRecovery)) return false
  const resetFirmware = this.isFirmwareDirty()
  const guarded = this.hasPendingFirmwareRecovery || (resetFirmware && !!this.githubMeta?.keymapPath)
  if (guarded && !await this.discardGithubFirmwareDraft()) return false
  this.stagedDisplayConfig = null
  this.stagedBoard = null
  this.stagedUnderglow = null
  if (resetFirmware) {
    restoreLayerSnapshot.call(this, {
      ...initialLayerSnapshot(this.baselineKeymap, this._baselineClipboardSource),
      ids: [...this._baselineLayerIds]
    })
    this.draftKeymap = cloneParsedKeymap(this.baselineKeymap)
    this.layout = cloneLayout(this.baselineLayout)
    this.layerView = clipShownLayers(this.layerView, this.draftKeymap.layers.length)
    this.clearHistory()
  }
  if (this.source === 'github' && this.hasStaleGithubBaseline) {
    this.saveNotice = { kind: 'warning', recovery: 'stale-github-base', messages: [STALE_GITHUB_BASE_NOTICE] }
  } else if (resetFirmware || guarded) {
    this.saveNotice = null
  }
  if (resetFirmware && !guarded) await this.clearPersistedDraft()
  return true
}

export async function discardChanges(this: EditorState): Promise<boolean> {
  if (!this.draftKeymap || this.source === 'usb' || this.saving || this.hostRecoveryBusy || this._firmwareRecoveryLoading) return false
  const firmware = this.isDirty
  const pending = this.hasPendingFirmwareRecovery
  const localHost = this._omitHostKeymapSnapshotOnCommit && this.hasLocalHostRecovery
  const host = this.isHostRepoDirty || this.hasLocalHostRecovery
  if (!firmware && !pending && !host) return false

  const meta = this.githubMeta
  const changes = []
  if (firmware) changes.push('Unpublished firmware changes will revert to the loaded baseline.')
  if (pending) changes.push('The stored browser firmware draft will be discarded.')
  if (localHost) changes.push('Browser-local host edits, including private layouts and remembered assemblies for this keymap, will be discarded. The host view will reset to system English.')
  else if (host) changes.push('Unpublished host changes will revert to the repository baseline, or system English if no host layout is saved.')
  if (this.source === 'filesystem' && this.filesystemRecovery?.attempt) {
    changes.push('This does not resolve the pending filesystem save attempt. Use Reconcile save to check the file.')
  }
  const subject = meta?.keymapPath ? ` for ${meta.repository} · ${meta.branch} · ${meta.keymapPath}` : ''
  if (!window.confirm(`Discard changes${subject}?\n\n${changes.join('\n')}\n\nThis only affects browser state and cannot be undone.`)) return false

  const session = this._selectGeneration
  const hostSnapshot = host ? this._encodeLiveHostSnapshot() : null
  const assemblies = this.hostAssemblies
  if (firmware || pending) {
    const discarded = this.source === 'filesystem' && !firmware
      ? await this.discardUnrestoredFilesystemDraft()
      : await this.discardDraft()
    if (!discarded) return false
  }
  if (session !== this._selectGeneration) return false
  if (!host) return true
  const firmwareNotice = this.saveNotice
  let hostDiscarded = false
  if (hostSnapshot !== this._encodeLiveHostSnapshot() || assemblies !== this.hostAssemblies) {
    this.saveNotice = { kind: 'warning', messages: ['Host edits changed during discard and were kept. Review them before discarding again.'] }
  } else {
    hostDiscarded = localHost
      ? await this.discardLocalHostEdits({ confirmed: true })
      : await this.discardHostRepoChanges()
  }
  if (!hostDiscarded && (firmware || pending) && session === this._selectGeneration) {
    const hostNotice = this.saveNotice === firmwareNotice ? null : this.saveNotice
    this.saveNotice = {
      ...hostNotice,
      kind: hostNotice?.kind ?? 'warning',
      messages: ['Firmware changes were discarded. Host changes were kept.', ...(hostNotice?.messages ?? [])]
    }
  }
  return hostDiscarded
}

function restoreLayerSnapshot(this: EditorState, snapshot: LayerOperationSnapshot) {
  const current = this.layerOperationSnapshot
  if (current && (current.identityAware || snapshot.identityAware)) {
    this.layerView = remapLayerIdentityView(this.layerView, current.ids, snapshot.ids)
    this.legendHover = null
  }
  // Identity tracking is sticky within a loaded session: an asynchronous copy
  // may still accept the reordered baseline after undo reaches a pre-move step.
  this.layerOperationSnapshot = {
    ...cloneLayerSnapshot(snapshot),
    identityAware: Boolean(current?.identityAware || snapshot.identityAware)
  }
  if (this.source === 'clipboard') this.clipboardOriginalSource = snapshot.source
}

