import {
  assertLayerKeyCounts, authoredKeymapFields, buildFilesystemKeymap, expandStoredAliases, protectedTimingResets, isUserKeymapFilename,
  migrateParsedDraft, parseDtsKeymap, parseKeymap, pickInfoLayout, refreshParsedFields, restoreProtectedTimings
} from '@keymap-editor/keymap-core'
import { buildDraftIdentity, loadStoredDraft, saveStoredDraft, type FilesystemAttempt, type FilesystemBaseline, type FilesystemRecovery, type StoredDraft } from '../draft-storage'
import { displayConfigFromInfo } from '../display-combinations'
import { sensorMetadataForKeymap } from '../sensor-metadata'
import { validateGeometryJson } from '../filesystem-access'
import { formatKeymapSaveWarnings } from '../keymap-save-warnings'
import { sameStoredValue as equal, timingResetNotice, cloneParsedKeymap, cloneLayout } from './keymap-clone'
import { cloneLayerSnapshot, initialLayerSnapshot, layerBaselineFingerprint, remapLayerIdentityView } from './layer-operation-state'
import type { EditorState } from './state.svelte'
import type { FilesystemKeyboardSelection } from './types'

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value))
function validateBaseline(base: FilesystemBaseline) {
  if (!base?.route || !['file', 'directory'].includes(base.route.kind) ||
      (base.route.kind === 'directory' && (typeof base.route.entryName !== 'string' || /[/\\\0]/.test(base.route.entryName) || !isUserKeymapFilename(base.route.entryName)))) throw new Error('Invalid filesystem route or direct entry provenance')
  if (!base || !Array.isArray(base.bytes) || !base.bytes.every(n => Number.isInteger(n) && n >= 0 && n <= 255) ||
      !base.source?.trim() || new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(new Uint8Array(base.bytes)) !== base.source) throw new Error('Invalid filesystem original source baseline')
  const raw = parseDtsKeymap(base.source, base.keymap)
  const parsed = parseKeymap(raw)
  const firmware = { ...base.keymap, keyboard: parsed.keyboard, keymap: parsed.keymap, layout: parsed.layout }
  const expected = authoredKeymapFields(parsed)
  if (!equal(expected, authoredKeymapFields(firmware)) &&
      !equal(expected, authoredKeymapFields(expandStoredAliases(firmware, base.source)))) {
    throw new Error('Filesystem baseline model does not match original source')
  }
  const keymap = { ...parsed, keyboard: base.keymap.keyboard, keymap: base.keymap.keymap, layout: base.keymap.layout }
  let info: unknown
  if (base.geometry !== undefined) {
    if (!base.geometry || !Array.isArray(base.geometry.bytes) || !base.geometry.bytes.every(n => Number.isInteger(n) && n >= 0 && n <= 255)) throw new Error('Invalid filesystem geometry bytes')
    info = validateGeometryJson(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(new Uint8Array(base.geometry.bytes)))
  }
  assertLayerKeyCounts(base.layout, parsed.layers.map(layer => layer.map(() => '')))
  assertLayerKeyCounts(base.layout, base.keymap.layers.map(layer => layer.map(() => '')))
  return { keymap, info, conditionalLayersUnparsed: raw.warnings.includes('conditional_layers_unparsed') }
}

function presentedBaseline(recovery: FilesystemRecovery) {
  const model = cloneParsedKeymap(recovery.baseline.keymap)
  const display = recovery.display
  if (display) {
    if (display.version !== 1 || display.layerIds.length !== model.layers.length ||
        new Set(display.layerIds).size !== model.layers.length || !display.layerIds.every(id => typeof id === 'string') ||
        (display.layerNames && (display.layerNames.length !== model.layers.length || !display.layerNames.every(name => typeof name === 'string')))) throw new Error('Invalid browser-local layer metadata')
    if (display.layerNames) model.layer_names = [...display.layerNames]
  }
  return model
}

function receiptRecovery(attempt: FilesystemAttempt, bytes: number[]): FilesystemRecovery {
  const keymap = parseKeymap(parseDtsKeymap(attempt.code, attempt.sent))
  const baseline = { ...copy(attempt.baseline), bytes, source: attempt.code, keymap, layout: copy(attempt.layout) }
  validateBaseline(baseline)
  const recovery: FilesystemRecovery = { version: 1, baseline, display: {
    version: 1, layerIds: [...(attempt.layer?.snapshot.ids ?? initialLayerSnapshot(attempt.sent, attempt.code).ids)],
    ...(attempt.sent.layer_names ? { layerNames: [...attempt.sent.layer_names] } : {})
  } }
  presentedBaseline(recovery)
  return recovery
}

function migrateLayerState(
  layer: StoredDraft['layerOperation'], baseline: FilesystemBaseline, presentation: FilesystemBaseline['keymap']
) {
  if (!layer) return undefined
  const snapshot = layer.snapshot
  const source = snapshot.source
  const parsed = source && source !== baseline.source
    ? parseKeymap(parseDtsKeymap(source, snapshot.sourceModel)) : baseline.keymap
  return { ...layer, baselineFingerprint: layerBaselineFingerprint(cloneParsedKeymap(presentation)),
    snapshot: { ...snapshot, sourceModel: refreshParsedFields(expandStoredAliases(snapshot.sourceModel, source ?? baseline.source), parsed) } }
}

function validateAttempt(attempt: FilesystemAttempt, recovery: FilesystemRecovery): FilesystemAttempt {
  if (!attempt.id || !((attempt.version === undefined && attempt.stage === undefined) ||
      (attempt.version === 1 && ['prepared', 'write-possible'].includes(attempt.stage!)))) throw new Error('Unsupported filesystem attempt stage')
  const baseline = copy(attempt.baseline)
  // Browser aliases were formerly kept on the captured model itself.
  baseline.keymap.layer_names = recovery.baseline.keymap.layer_names
  baseline.keymap = validateBaseline(baseline).keymap
  if (!equal(baseline, recovery.baseline)) throw new Error('Retained attempt baseline changed')
  const previous = attempt.baseline.keymap
  const migrated = equal(previous, baseline.keymap) ? attempt : {
    ...attempt, baseline, sent: migrateParsedDraft(attempt.sent, previous, baseline.keymap, baseline.source),
    layer: migrateLayerState(attempt.layer, baseline, presentedBaseline(recovery))
  }
  const built = buildFilesystemKeymap({ keymap: migrated.sent, layout: attempt.layout, originalSource: baseline.source })
  if (built.code !== attempt.code || !equal(Array.from(new TextEncoder().encode(attempt.code)), attempt.bytes)) throw new Error('Retained output does not match captured firmware')
  receiptRecovery(migrated, attempt.bytes)
  return migrated
}

/** Internal domain selection; the access controller proves file identity first. */
export async function selectFilesystemKeyboard(this: EditorState, event: FilesystemKeyboardSelection) {
  if (this.source === 'filesystem' && this.saving) return false
  const identity = buildDraftIdentity({ source: 'filesystem', filesystemDocumentId: event.filesystem.documentId })
  if (!identity) throw new Error('Invalid filesystem identity')
  validateBaseline(event.filesystem.baseline)
  if (this.source === 'filesystem' && this.filesystemDocumentId === event.filesystem.documentId) return true
  const token = ++this._transitionGeneration
  const draft = this.draftKeymap
  if (!await this.retainWorkForTransition()) return false
  let stored = await loadStoredDraft(identity)
  if (token !== this._transitionGeneration || this.draftKeymap !== draft) return false
  const recovery = copy(stored?.filesystem ?? { version: 1 as const, baseline: event.filesystem.baseline })
  if (stored && (!stored.filesystem || stored.filesystem.version !== 1)) throw new Error('Invalid filesystem baseline recovery; row retained')
  // Recovery may use a different source than the picker just read.
  let validated: ReturnType<typeof validateBaseline>
  try {
    validated = validateBaseline(recovery.baseline)
  } catch (error) {
    // Older receipts kept browser-local names in the firmware model.
    if (!stored || recovery.display) throw error
    const names = recovery.baseline.keymap.layer_names
    const parsed = parseKeymap(parseDtsKeymap(recovery.baseline.source, recovery.baseline.keymap))
    recovery.baseline.keymap.layer_names = parsed.layer_names
    validated = validateBaseline(recovery.baseline)
    recovery.display = { version: 1, layerNames: names && [...names],
      layerIds: [...(stored.layerOperation?.baselineIds ?? initialLayerSnapshot(parsed, recovery.baseline.source).ids)] }
  }
  const previous = recovery.baseline.keymap
  recovery.baseline.keymap = validated.keymap
  const presentation = presentedBaseline(recovery)
  const changed = !equal(previous, validated.keymap)
  const messages = stored ? timingResetNotice(protectedTimingResets(stored.draftKeymap, validated.keymap)) : []
  const attempt = recovery.attempt
  if (attempt) {
    try {
      recovery.attempt = validateAttempt(attempt, recovery)
    } catch {
      // Never adopt unverified output as a receipt. Keep the original file
      // baseline for disk conflict checks and the independently saved draft.
      delete recovery.attempt
      messages.push('The previous save could not be verified. Its draft was retained. Check the file on disk before saving again.')
    }
  }
  if (stored && !equal(stored.filesystem, recovery)) {
    const restored = changed
      ? migrateParsedDraft(stored.draftKeymap, previous, validated.keymap, recovery.baseline.source)
      : stored.draftKeymap
    const layer = changed ? migrateLayerState(stored.layerOperation, recovery.baseline, presentation) : stored.layerOperation
    await saveStoredDraft(identity, restored, layer, undefined, {
      expected: stored, isCurrent: () => token === this._transitionGeneration && this.draftKeymap === draft,
      accepted: row => { stored = row }
    }, recovery)
  }
  if (!stored) {
    await saveStoredDraft(identity, recovery.baseline.keymap, undefined, undefined, {
      expected: null, isCurrent: () => token === this._transitionGeneration && this.draftKeymap === draft
    }, recovery)
  }
  const row = await loadStoredDraft(identity)
  if (!row || !equal(row.filesystem, recovery) || (stored && !equal(row, stored)) || token !== this._transitionGeneration || this.draftKeymap !== draft) return false
  this._selectGeneration += 1
  this._persistGeneration += 1
  this._publishGeneration += 1
  this._cancelPersistTimer()
  const { info, conditionalLayersUnparsed } = validated
  this.source = 'filesystem'
  this.conditionalLayersUnparsed = conditionalLayersUnparsed
  this.loadDisplayConfig(displayConfigFromInfo(info))
  this.layoutKeyboard = info ? pickInfoLayout(info).keyboard : undefined
  this.legendHover = null
  this.sensorMetadata = sensorMetadataForKeymap(recovery.baseline.keymap, info)
  this.filesystemDocumentId = event.filesystem.documentId
  this.filesystemRecovery = recovery
  this._filesystemRow = row
  this.githubMeta = null
  this.clipboardOriginalSource = null
  this.filesystemVerifiedSave = false
  this.baselineKeymap = presentedBaseline(recovery)
  this.draftKeymap = presentedBaseline(recovery)
  this.layout = cloneLayout(recovery.baseline.layout)
  this.baselineLayout = cloneLayout(recovery.baseline.layout)
  this.layerOperationSnapshot = initialLayerSnapshot(this.draftKeymap, recovery.baseline.source)
  if (recovery.display) this.layerOperationSnapshot.ids = [...recovery.display.layerIds]
  this._baselineLayerIds = [...this.layerOperationSnapshot.ids]
  this._baselineClipboardSource = null
  this.hasPendingFirmwareRecovery = !!recovery.attempt || !equal(row.draftKeymap, this.baselineKeymap) ||
    !!(row.layerOperation && !equal(row.layerOperation.snapshot.ids, this._baselineLayerIds))
  this.clearHistory()
  const warnings = (event.warnings ?? []).filter(code => code !== 'conditional_layers_unparsed')
  if (conditionalLayersUnparsed) warnings.push('conditional_layers_unparsed')
  messages.push(...formatKeymapSaveWarnings(warnings))
  this.saveNotice = messages.length ? { kind: 'warning', messages } : null
  return true
}

/** Clean filesystem rows keep the independently verified original source. */
export async function flushFilesystemDraft(this: EditorState): Promise<boolean> {
  if (this.saving) return false
  const identity = this.currentDraftIdentity()
  if (this.source !== 'filesystem' || !identity || !this.filesystemRecovery || !this.draftKeymap) return false
  if (this.hasPendingFirmwareRecovery) return !this.isDirty && equal(await loadStoredDraft(identity), this._filesystemRow)
  const token = this._selectGeneration
  const draft = cloneParsedKeymap(this.draftKeymap)
  const layer = this._storedLayerOperation()
  const recovery = copy(this.filesystemRecovery)
  const current = () => token === this._selectGeneration && equal(this.draftKeymap, draft) && equal(this.filesystemRecovery, recovery)
  const write = this._draftWrites.then(async () => {
    if (!current()) return false
    let accepted: StoredDraft | null = null
    await saveStoredDraft(identity, draft, layer, undefined, {
      expected: this._filesystemRow, isCurrent: current, accepted: row => { accepted = row }
    }, recovery)
    if (!current()) return false
    this._filesystemRow = accepted
    return true
  }).catch(() => {
    if (token === this._selectGeneration) this.saveNotice = { kind: 'error', messages: ['Could not retain filesystem recovery safely; firmware was not saved.'] }
    return false
  })
  this._draftWrites = write.then(() => undefined)
  return write
}

/** Discard working firmware only after its guarded baseline revert commits. */
export async function discardFilesystemDraft(this: EditorState): Promise<boolean> {
  const identity = this.currentDraftIdentity()
  const layer = this._storedLayerOperation()
  if (this.source !== 'filesystem' || this.saving || !identity || !layer || !this.filesystemRecovery || !this.baselineKeymap || !this.isDirty) return false
  const session = this._selectGeneration
  const documentId = this.filesystemDocumentId
  const sameSession = () => this.source === 'filesystem' && this._selectGeneration === session && this.filesystemDocumentId === documentId
  const capture = () => ({ draft: this.draftKeymap, layout: this.layout, baseline: this.baselineKeymap, baselineLayout: this.baselineLayout,
    recovery: this.filesystemRecovery, layer: this._storedLayerOperation(), pending: this.hasPendingFirmwareRecovery })
  const before = copy(capture())
  const history = this.undoStack
  const redo = this.redoStack
  const current = () => sameSession() && equal(before, capture()) && this.undoStack === history && this.redoStack === redo
  const draft = cloneParsedKeymap(this.baselineKeymap)
  const layout = cloneLayout(this.baselineLayout)
  const recovery = copy(this.filesystemRecovery)
  const snapshot = { ...initialLayerSnapshot(draft, recovery.baseline.source), ids: [...layer.baselineIds], identityAware: layer.snapshot.identityAware }
  const nextLayer = { ...layer, snapshot, view: snapshot.identityAware ? remapLayerIdentityView(layer.view, layer.snapshot.ids, snapshot.ids) : layer.view }
  let committed = false
  let discarded = false
  this.saving = true
  this._cancelPersistTimer()
  try {
    await this._draftWrites
    await saveStoredDraft(identity, draft, nextLayer, undefined, {
      expected: this._filesystemRow, isCurrent: current, accepted: row => {
        committed = true
        if (!sameSession()) return
        this._filesystemRow = row
        if (!current()) return
        this.draftKeymap = draft
        this.layout = layout
        this.layerOperationSnapshot = snapshot
        this.layerView = nextLayer.view
        if (snapshot.identityAware) {
          this.legendHover = null
        }
        this.hasPendingFirmwareRecovery = !!recovery.attempt
        this.clearHistory()
        this.saveNotice = null
        discarded = true
      }
    }, recovery)
    // An edit after put is not covered by Discard consent. Keep its live history
    // and retain it against the committed row rather than replacing it in memory.
    if (!discarded && sameSession() && equal(this.filesystemRecovery, recovery)) {
      if (!await this.retainFilesystemFailure() && sameSession()) this.saveNotice = { kind: 'error', messages: ['Discard was superseded. Newer edits remain in memory; browser recovery could not be retained. Do not reload or close this page.'] }
    }
    return discarded
  } catch {
    if (sameSession()) this.saveNotice = { kind: 'error', messages: ['Could not discard filesystem draft safely. Live work and recovery were retained.'] }
    return committed && discarded
  } finally {
    if (sameSession()) this.saving = false
  }
}

/** No implicit recovery dialog on startup: decline is simply leaving this row intact. */
export async function restoreFilesystemDraft(this: EditorState): Promise<boolean> {
  const identity = this.currentDraftIdentity()
  if (this.source !== 'filesystem' || !identity || !this._filesystemRow) return false
  const token = this._selectGeneration
  const row = await loadStoredDraft(identity)
  if (token !== this._selectGeneration || !equal(row, this._filesystemRow)) return false
  this.draftKeymap = restoreProtectedTimings(cloneParsedKeymap(row!.draftKeymap), row!.filesystem!.baseline.keymap)
  if (row!.layerOperation) {
    this.layerOperationSnapshot = cloneLayerSnapshot(row!.layerOperation.snapshot)
    this.layerView = copy(row!.layerOperation.view)
  }
  this.hasPendingFirmwareRecovery = !!row!.filesystem?.attempt
  this.clearHistory()
  return true
}

export async function retainFilesystemWork(this: EditorState): Promise<boolean> {
  if (this.saving) return false
  const identity = this.currentDraftIdentity()
  const token = this._selectGeneration
  const capture = () => ({ draft: this.draftKeymap, layout: this.layout, recovery: this.filesystemRecovery, layer: this._storedLayerOperation(), pending: this.hasPendingFirmwareRecovery })
  const before = copy(capture())
  const current = () => token === this._selectGeneration && equal(before, capture())
  if (!identity) return false
  try {
    if (before.pending) {
      await this._draftWrites
      const row = await loadStoredDraft(identity)
      if (!current() || !row || !equal(row, this._filesystemRow) || !equal(row.filesystem, before.recovery)) return false
      // A clean visible baseline may be declined recovery: never overwrite it.
      // Dirty work can leave once the complete working revision is retained,
      // independently of the unresolved attempt (which must survive unchanged).
      if (this.isDirty && (!equal(row.draftKeymap, before.draft) || !equal(row.layerOperation, before.layer))) {
        if (!before.recovery?.attempt || !await this.retainFilesystemFailure()) return false
      }
    } else if (!await this.flushFilesystemDraft()) return false
    const row = await loadStoredDraft(identity)
    return current() && equal(row, this._filesystemRow)
  } catch { return false }
}

/** Captured revision must still be live until the stream starts. */
export function filesystemAttemptMatchesDraft(this: EditorState, attempt: FilesystemAttempt): boolean {
  return this.source === 'filesystem' && this.filesystemDocumentId === attempt.documentId && this._selectGeneration === attempt.session &&
    equal(this.draftKeymap, attempt.sent) && equal(this.layout, attempt.layout) && equal(this._storedLayerOperation(), attempt.layer)
}

export async function verifyFilesystemAttempt(this: EditorState, attempt: FilesystemAttempt): Promise<boolean> {
  const identity = this.currentDraftIdentity()
  if (!identity || !this.filesystemAttemptMatchesDraft(attempt)) return false
  const row = await loadStoredDraft(identity)
  return this.filesystemAttemptMatchesDraft(attempt) && equal(row, this._filesystemRow) &&
    equal(this.filesystemRecovery?.attempt, attempt) && equal(row?.filesystem?.attempt, attempt)
}

/** Capture synchronously before a picker, permission query or IndexedDB yield. */
export function captureFilesystemSave(this: EditorState): FilesystemAttempt {
  if (this.source !== 'filesystem' || !this.filesystemDocumentId || !this.filesystemRecovery || !this.draftKeymap || !this.layout || this.hasPendingFirmwareRecovery || !this.isDirty) throw new Error('No writable filesystem firmware draft')
  const baseline = copy(this.filesystemRecovery.baseline)
  const sent = cloneParsedKeymap(this.draftKeymap)
  const layout = cloneLayout(this.layout)!
  const built = buildFilesystemKeymap({ keymap: sent, layout, originalSource: baseline.source })
  const attempt: FilesystemAttempt = { version: 1, stage: 'prepared', id: crypto.randomUUID(), documentId: this.filesystemDocumentId, session: this._selectGeneration,
    baseline, sent, layout, layer: this._storedLayerOperation(), code: built.code, bytes: Array.from(new TextEncoder().encode(built.code)) }
  validateAttempt(attempt, this.filesystemRecovery)
  return attempt
}

export async function retainFilesystemAttempt(this: EditorState, input: FilesystemAttempt): Promise<boolean> {
  const attempt = copy(input)
  const identity = this.currentDraftIdentity()
  const current = () => this.source === 'filesystem' && this.filesystemDocumentId === attempt.documentId && this._selectGeneration === attempt.session &&
    equal(this.draftKeymap, attempt.sent) && equal(this.layout, attempt.layout) && equal(this._storedLayerOperation(), attempt.layer) &&
    equal(this.filesystemRecovery?.baseline, attempt.baseline) && !this.filesystemRecovery?.attempt && !this.hasPendingFirmwareRecovery
  if (!identity || !current()) return false
  try { validateAttempt(attempt, this.filesystemRecovery!) } catch { return false }
  const recovery = { ...copy(this.filesystemRecovery!), attempt }
  try {
    await this._draftWrites
    if (!current()) return false
    let accepted: StoredDraft | null = null
    await saveStoredDraft(identity, attempt.sent, attempt.layer, undefined, {
      expected: this._filesystemRow, isCurrent: current, accepted: row => {
        accepted = row
        if (this.source === 'filesystem' && this.filesystemDocumentId === attempt.documentId && this._selectGeneration === attempt.session) {
          this._filesystemRow = row
          this.filesystemRecovery = recovery
        }
      }
    }, recovery)
    const retained = await loadStoredDraft(identity)
    return this.filesystemAttemptMatchesDraft(attempt) && equal(retained, accepted)
  } catch { return false }
}

/** Commit uncertainty BEFORE invocation; a crash in the gap remains protected. */
export async function markFilesystemWritePossible(this: EditorState, input: FilesystemAttempt): Promise<FilesystemAttempt | null> {
  const attempt = copy(input)
  const identity = this.currentDraftIdentity()
  const current = () => this.filesystemAttemptMatchesDraft(attempt) && equal(this.filesystemRecovery?.attempt, attempt)
  if (!identity || attempt.version !== 1 || attempt.stage !== 'prepared' || !current()) return null
  const next: FilesystemAttempt = { ...attempt, stage: 'write-possible' }
  const recovery = { ...copy(this.filesystemRecovery!), attempt: next }
  try {
    await saveStoredDraft(identity, attempt.sent, attempt.layer, undefined, {
      expected: this._filesystemRow, isCurrent: current, accepted: row => {
        if (this.source !== 'filesystem' || this.filesystemDocumentId !== attempt.documentId || this._selectGeneration !== attempt.session) return
        this._filesystemRow = row
        this.filesystemRecovery = recovery
      }
    }, recovery)
    return next
  } catch { return null }
}

/** Keep newer live edits alongside, never instead of, an uncertain sent revision. */
export async function retainFilesystemFailure(this: EditorState, attempt?: FilesystemAttempt, unstarted = false): Promise<boolean> {
  const session = this._selectGeneration
  const documentId = this.filesystemDocumentId
  const identity = this.currentDraftIdentity()
  const sameSession = () => this.source === 'filesystem' && this.filesystemDocumentId === documentId && this._selectGeneration === session
  if (!identity || (attempt && (attempt.documentId !== documentId || attempt.session !== session))) return false
  let retired = false
  try {
    await this._draftWrites
    while (sameSession()) {
      const draft = this.draftKeymap && cloneParsedKeymap(this.draftKeymap)
      const recovery = this.filesystemRecovery && copy(this.filesystemRecovery)
      const layer = this._storedLayerOperation()
      const sameDraft = () => equal(this.draftKeymap, draft) && equal(this._storedLayerOperation(), layer)
      const current = () => sameSession() && equal(this.filesystemRecovery, recovery) && sameDraft()
      if (!draft || !recovery || (attempt && !equal(recovery.attempt, attempt) && !(unstarted && !recovery.attempt))) return false
      if (unstarted && recovery.attempt && (recovery.attempt.version !== 1 || recovery.attempt.stage !== 'prepared')) return false
      const retainedRecovery = copy(recovery)
      if (unstarted) delete retainedRecovery.attempt
      let accepted: StoredDraft | null = null
      try {
        await saveStoredDraft(identity, draft, layer, undefined, {
          expected: this._filesystemRow, isCurrent: current, accepted: row => {
            accepted = row
            retired = unstarted
            if (!sameSession() || !equal(this.filesystemRecovery, recovery)) return
            this._filesystemRow = row
            this.filesystemRecovery = retainedRecovery
            if (retired) this.hasPendingFirmwareRecovery = false
          }
        }, retainedRecovery)
      } catch {
        if (sameSession() && equal(this.filesystemRecovery, recovery) && !sameDraft()) continue
        return retired
      }
      // Retirement is committed, independently of retaining later working edits.
      // Never retry cleanup with the old attempt or resurrect its pending lock.
      if (retired) {
        if (sameSession() && equal(this.filesystemRecovery, retainedRecovery) && !sameDraft()) await this.retainFilesystemFailure()
        return true
      }
      if (!sameSession() || !equal(this.filesystemRecovery, retainedRecovery) || !equal(await loadStoredDraft(identity), accepted)) return false
      if (sameSession() && sameDraft()) return true
      // Edits after put must use the committed revision, not a stale expected row.
    }
    return false
  } catch { return retired }
}

export type FilesystemReconciliation = {
  session: number
  row: StoredDraft
  draft: NonNullable<EditorState['draftKeymap']>
  layout: EditorState['layout']
  layer: ReturnType<EditorState['_storedLayerOperation']>
}

/** A fresh session fence, not a new attempt or a recapture of intended output. */
export function captureFilesystemReconciliation(this: EditorState): FilesystemReconciliation {
  const row = this._filesystemRow
  if (this.source !== 'filesystem' || !row?.filesystem?.attempt || !this.draftKeymap ||
      row.filesystem.attempt.documentId !== this.filesystemDocumentId || !equal(row.filesystem, this.filesystemRecovery)) throw new Error('No retained filesystem attempt to reconcile')
  validateAttempt(row.filesystem.attempt, row.filesystem)
  return copy({ session: this._selectGeneration, row, draft: this.draftKeymap, layout: this.layout, layer: this._storedLayerOperation() })
}

export function filesystemReconciliationIsCurrent(this: EditorState, context: FilesystemReconciliation): boolean {
  return this.source === 'filesystem' && this._selectGeneration === context.session &&
    this.filesystemDocumentId === context.row.filesystemDocumentId && equal(this._filesystemRow, context.row) &&
    equal(this.filesystemRecovery, context.row.filesystem) && equal(this.draftKeymap, context.draft) &&
    equal(this.layout, context.layout) && equal(this._storedLayerOperation(), context.layer)
}

function reconciliationWork(context: FilesystemReconciliation) {
  // A clean baseline shown after declining Restore is not consent to discard
  // the stored mutable draft. Reconcile the attempt, not that recovery decision.
  const declined = equal(context.draft, presentedBaseline(context.row.filesystem!)) &&
    !equal(context.draft, context.row.draftKeymap)
  return { declined, draft: declined ? context.row.draftKeymap : context.draft,
    layer: declined ? context.row.layerOperation : context.layer }
}

/** Explicit full-byte proof of original bytes permits this exact retirement. */
export async function retireFilesystemReconciliation(this: EditorState, input: FilesystemReconciliation): Promise<boolean> {
  const context = copy(input)
  const identity = this.currentDraftIdentity()
  const current = () => this.filesystemReconciliationIsCurrent(context)
  if (!identity || !current()) return false
  const work = reconciliationWork(context)
  const recovery = copy(context.row.filesystem!)
  delete recovery.attempt
  let committed = false
  try {
    await this._draftWrites
    await saveStoredDraft(identity, work.draft, work.layer, undefined, {
      expected: context.row, isCurrent: current, accepted: row => {
        committed = true
        if (this._selectGeneration !== context.session || this.filesystemDocumentId !== context.row.filesystemDocumentId) return
        this._filesystemRow = row
        this.filesystemRecovery = recovery
        this.hasPendingFirmwareRecovery = work.declined
        this.filesystemVerifiedSave = false
        this.saveNotice = { kind: 'warning', messages: ['Original firmware bytes verified; retained attempt retired without writing. Host files not written.'] }
      }
    }, recovery)
    if (!work.declined && this._selectGeneration === context.session && equal(this.filesystemRecovery, recovery) &&
        (!equal(this.draftKeymap, work.draft) || !equal(this._storedLayerOperation(), work.layer))) {
      if (!await this.retainFilesystemFailure()) this.saveNotice = { kind: 'warning', messages: ['Attempt retired without writing; host files not written. Newer edits remain in memory; browser recovery could not be retained.'] }
    }
    return true
  } catch { return committed }
}

/** Only closed/read-back Save or explicitly confirmed no-write reconciliation. */
export async function acceptFilesystemReceipt(this: EditorState, input: FilesystemAttempt, observed: readonly number[], reconciliation?: FilesystemReconciliation): Promise<boolean> {
  const attempt = copy(input)
  const bytes = [...observed]
  const context = reconciliation && copy(reconciliation)
  const session = context?.session ?? attempt.session
  const identity = this.currentDraftIdentity()
  const current = () => this.source === 'filesystem' && this.filesystemDocumentId === attempt.documentId && this._selectGeneration === session &&
    equal(this.filesystemRecovery?.attempt, attempt) && equal(this._filesystemRow?.filesystem?.attempt, attempt)
  if (!identity || !current() || (context && !this.filesystemReconciliationIsCurrent(context)) || !equal(bytes, attempt.bytes)) return false
  try { validateAttempt(attempt, this.filesystemRecovery!) } catch { return false }
  const draft = cloneParsedKeymap(this.draftKeymap!)
  const layer = this._storedLayerOperation()
  const work = context ? reconciliationWork(context) : { declined: false, draft, layer }
  const recovery = receiptRecovery(attempt, bytes)
  const baseline = recovery.baseline
  const presentation = presentedBaseline(recovery)
  const nextLayer = work.layer && { ...work.layer, baselineFingerprint: layerBaselineFingerprint(presentation),
    baselineSource: baseline.source, baselineIds: [...recovery.display!.layerIds] }
  const unchanged = equal(work.draft, attempt.sent)
  const nextDraft = unchanged ? presentation : work.draft
  const stillCurrent = () => current() && (!context || this.filesystemReconciliationIsCurrent(context)) && equal(this.draftKeymap, draft) && equal(this._storedLayerOperation(), layer)
  let committed = false
  try {
    await this._draftWrites
    if (!stillCurrent()) return false
    let accepted: StoredDraft | null = null
    await saveStoredDraft(identity, nextDraft, nextLayer, undefined, {
      expected: this._filesystemRow, isCurrent: stillCurrent, accepted: row => {
        committed = true
        accepted = row
        if (!current()) return
        // The transaction is authoritative now. A later edit cannot undo its
        // receipt, and accepting the sent baseline must never replace that edit.
        const sameDraft = stillCurrent()
        this._filesystemRow = row
        this.filesystemRecovery = recovery
        this.refreshSensorMetadata(presentation)
        this.baselineKeymap = cloneParsedKeymap(presentation)
        this._baselineLayerIds = [...recovery.display!.layerIds]
        this.baselineLayout = cloneLayout(baseline.layout)
        if (sameDraft) this.draftKeymap = cloneParsedKeymap(work.declined ? presentation : nextDraft)
        this.filesystemVerifiedSave = !context
        this.hasPendingFirmwareRecovery = work.declined && !equal(nextDraft, presentation)
        this.saveNotice = { kind: 'warning', messages: [`${context ? 'Firmware reconciled from verified current bytes without writing' : 'Firmware saved'}; host files not written. Raw .keymap only; sidecars are not synchronized. Layer display names remain browser-local; DTS nodes are not renamed.`] }
      }
    }, recovery)
    if (!work.declined && this._selectGeneration === session && this._filesystemRow === accepted &&
        (!equal(this.draftKeymap, nextDraft) || !equal(this._storedLayerOperation(), nextLayer))) {
      if (!await this.retainFilesystemFailure()) {
        this.saveNotice = { kind: 'warning', messages: [`${context ? 'Firmware reconciled without writing' : 'Firmware saved'}; host files not written. Newer edits remain in memory; browser recovery could not be retained.`] }
      }
    }
    return true
  } catch {
    if (committed) return true
    if (current()) this.hasPendingFirmwareRecovery = true
    return false
  }
}

export type FilesystemReload = {
  session: number
  documentId: string
  row: StoredDraft
  recovery: FilesystemRecovery
  draft: NonNullable<EditorState['draftKeymap']>
  layout: NonNullable<EditorState['layout']>
  layer: ReturnType<EditorState['_storedLayerOperation']>
  baseline: NonNullable<EditorState['baselineKeymap']>
  baselineLayout: NonNullable<EditorState['baselineLayout']>
  baselineLayerIds: string[]
  /** Array identities, not copies: any edit or undo/redo replaces them. */
  undoStack: EditorState['undoStack']
  redoStack: EditorState['redoStack']
  dirty: boolean
  pending: boolean
}

/**
 * Synchronous consent capture BEFORE any disk read or picker yield. The caller
 * proves fresh file identity, stages validated disk bytes, then calls
 * {@link reloadFilesystemKeyboard} with this exact context.
 */
export function captureFilesystemReload(this: EditorState): FilesystemReload {
  const row = this._filesystemRow
  const recovery = this.filesystemRecovery
  if (this.source !== 'filesystem' || !this.filesystemDocumentId || !recovery || !this.draftKeymap ||
      !this.layout || !this.baselineKeymap || !this.baselineLayout || !row) throw new Error('No filesystem document to reload')
  if (!equal(row.filesystem, recovery)) throw new Error('Filesystem recovery row is out of date')
  const layer = this._storedLayerOperation()
  return {
    session: this._selectGeneration,
    documentId: this.filesystemDocumentId,
    row: copy(row),
    recovery: copy(recovery),
    draft: copy(this.draftKeymap),
    layout: copy(this.layout),
    layer: layer && copy(layer),
    baseline: copy(this.baselineKeymap),
    baselineLayout: copy(this.baselineLayout),
    baselineLayerIds: [...this._baselineLayerIds],
    undoStack: this.undoStack,
    redoStack: this.redoStack,
    dirty: this.isDirty,
    pending: this.hasPendingFirmwareRecovery || !!recovery.attempt
  }
}

/** Consent is bound to the captured session, identity, live revision and stored row. */
function filesystemReloadIsCurrent(this: EditorState, context: FilesystemReload): boolean {
  return this.source === 'filesystem' && this._selectGeneration === context.session &&
    this.filesystemDocumentId === context.documentId &&
    equal(this._filesystemRow, context.row) && equal(this.filesystemRecovery, context.recovery) &&
    equal(this.draftKeymap, context.draft) && equal(this.layout, context.layout) &&
    equal(this._storedLayerOperation(), context.layer) && equal(this.baselineKeymap, context.baseline) &&
    equal(this.baselineLayout, context.baselineLayout) &&
    this.undoStack === context.undoStack && this.redoStack === context.redoStack
}

/**
 * Adopt a caller-proved, caller-staged disk read into browser state only. Never
 * writes disk. Clean unchanged reload is a no-op that preserves history/aliases;
 * dirty or pending work needs `confirmedDiscard`; the committed transaction
 * precedes live replacement.
 */
export async function reloadFilesystemKeyboard(this: EditorState, input: FilesystemBaseline, context: FilesystemReload, confirmedDiscard = false): Promise<boolean> {
  const baseline = copy(input)
  const identity = this.currentDraftIdentity()
  const current = () => filesystemReloadIsCurrent.call(this, context)
  if (!identity || !current()) return false
  let validated: ReturnType<typeof validateBaseline>
  try { validated = validateBaseline(baseline) } catch { return false }
  baseline.keymap = validated.keymap
  const { info, conditionalLayersUnparsed } = validated
  const recoveryCurrent = this.filesystemRecovery!
  const unchanged = equal(baseline, recoveryCurrent.baseline)
  const { dirty, pending } = context
  if ((dirty || pending) && !confirmedDiscard) return false
  // Clean unchanged reload revalidates identity but keeps the live document.
  if (!dirty && !pending && unchanged) {
    try {
      const stored = await loadStoredDraft(identity)
      if (!current() || !equal(stored, context.row)) return false
      this.conditionalLayersUnparsed = conditionalLayersUnparsed
      return true
    } catch { return false }
  }
  const recovery: FilesystemRecovery = { version: 1, baseline }
  const presentation = presentedBaseline(recovery)
  const snapshot = initialLayerSnapshot(presentation, baseline.source)
  let committed = false
  let newer = false
  try {
    await this._draftWrites
    if (!current()) return false
    await saveStoredDraft(identity, presentation, undefined, undefined, {
      expected: context.row, isCurrent: current, verifyAfterPut: true, accepted: row => {
        committed = true
        if (this.source !== 'filesystem' || this.filesystemDocumentId !== context.documentId || this._selectGeneration !== context.session) return
        // Compare before mutating the live revision this guard reads.
        const stillCurrent = current()
        this._filesystemRow = row
        this.filesystemRecovery = recovery
        this.conditionalLayersUnparsed = conditionalLayersUnparsed
        this.refreshSensorMetadata(presentation, stillCurrent ? { info } : undefined)
        this.baselineKeymap = cloneParsedKeymap(presentation)
        this.baselineLayout = cloneLayout(baseline.layout)
        this._baselineLayerIds = [...snapshot.ids]
        this.hasPendingFirmwareRecovery = false
        this.filesystemVerifiedSave = false
        const messages = ['Firmware baseline reloaded from the selected file; this is not a save. Raw .keymap only; host files not written.']
        if (conditionalLayersUnparsed) messages.push(...formatKeymapSaveWarnings(['conditional_layers_unparsed']))
        this.saveNotice = { kind: 'warning', messages }
        if (stillCurrent) {
          this.layerOperationSnapshot = snapshot
          this.clearHistory()
          this.draftKeymap = cloneParsedKeymap(presentation)
          this.layout = cloneLayout(baseline.layout)
          this.loadDisplayConfig(displayConfigFromInfo(info))
          this.layoutKeyboard = info ? pickInfoLayout(info).keyboard : undefined
          this.legendHover = null
        } else {
          // Commit is authoritative, but newer work owns its snapshot/history.
          // Never replace that metadata with the disk model's layer identities.
          newer = true
        }
      }
    }, recovery)
    // Postcommit: a newer live edit must be retained against the new baseline.
    if (committed && newer) await this.flushFilesystemDraft()
    return committed
  } catch { return false }
}
