import {
  assertLayerKeyCounts,
  authoredKeymapFields,
  encodeKeymap,
  expandStoredAliases,
  legacyBehaviorBaseline,
  macroDefinitionsFingerprint,
  protectedTimingResets,
  upgradeLegacyDefinitions,
  migrateParsedDraft,
  parseDtsKeymap,
  parseKeymap,
  restoreProtectedTimings,
  behaviorDefinitionsFingerprint,
  diffKeymaps,
  type LayoutKey,
  type ParsedKeymap
} from '@keymap-editor/keymap-core'
import {
  buildDraftIdentity,
  deleteStoredDraft,
  draftIdentityKey,
  loadStoredDraft,
  saveStoredDraft,
  type DraftIdentity,
  type StoredDraft
} from '../draft-storage'
import { sameStoredValue, timingResetNotice, adoptHoldTaps, adoptSensorBindings, cloneParsedKeymap, cloneLayout } from './keymap-clone'
import { PERSIST_DEBOUNCE_MS } from './types'
import type { EditorState } from './state.svelte'
import { initialLayerSnapshot, cloneLayerSnapshot, layerBaselineFingerprint, type StoredLayerOperationState } from './layer-operation-state'

const MISMATCHED_DRAFT_NOTICE =
  'The unpublished draft in this browser does not match the current keyboard layout, source, or definitions. It was not restored.'

const MISMATCHED_DRAFT_CONFIRM =
  'An unpublished draft was saved in this browser, but it no longer matches this keyboard layout, source, or definitions. Discard it?\n\nOK = Discard · Cancel = Keep stored'

function isParsedKeymapShape(value: unknown): value is ParsedKeymap {
  if (!value || typeof value !== 'object') return false
  const layers = (value as { layers?: unknown }).layers
  if (!Array.isArray(layers)) return false
  return layers.every(layer => Array.isArray(layer))
}

function draftMatchesLayout(
  layout: LayoutKey[] | null,
  draft: unknown
): draft is ParsedKeymap {
  if (!isParsedKeymapShape(draft)) return false
  if (!layout) return true
  try {
    assertLayerKeyCounts(
      layout,
      draft.layers.map(layer => layer.map(() => ''))
    )
    return true
  } catch {
    return false
  }
}

// Keep the accepted variant on the editor session, outside the firmware model.
// Local storage may change independently (another tab or a pending selection).
export const demoDraftKeyboards = new WeakMap<EditorState, string>()

/** Identity for the currently loaded editor document (strict restore key). */
export function currentDraftIdentity(this: EditorState): DraftIdentity | null {
  return buildDraftIdentity({
    source: this.source,
    filesystemDocumentId: this.filesystemDocumentId,
    repo: this.githubMeta?.repository,
    branch: this.githubMeta?.branch,
    keymapPath: this.githubMeta?.keymapPath,
    keyboard:
      (this.source === 'demo' ? demoDraftKeyboards.get(this) : undefined) ??
      this.draftKeymap?.keyboard ?? this.baselineKeymap?.keyboard ?? null
  })
}

export function _cancelPersistTimer(this: EditorState) {
  if (this._persistTimer != null) {
    clearTimeout(this._persistTimer)
    this._persistTimer = null
  }
}

/** Debounced write of dirty draft; deletes IDB record when draft is clean. */
export function schedulePersist(this: EditorState) {
  const token = this._persistGeneration
  this._cancelPersistTimer()
  this._persistTimer = setTimeout(() => {
    this._persistTimer = null
    void this._flushPersist(token)
  }, PERSIST_DEBOUNCE_MS)
}

/** Cancel the debounce and write now (tab hide, GitHub login redirect). */
export function flushPendingPersist(this: EditorState) {
  const token = this._persistGeneration
  this._cancelPersistTimer()
  return this._flushPersist(token)
}

export async function _flushPersist(this: EditorState, token: number) {
  if (token !== this._persistGeneration) return false
  if (this.source === 'filesystem') return this.flushFilesystemDraft()
  if (this._firmwareRecoveryLoading) return false
  if (this.hasPendingFirmwareRecovery) {
    if (this.isFirmwareDirty()) this.saveNotice = { kind: 'error', messages: [this.statusText] }
    return false
  }
  const identity = this.currentDraftIdentity()
  if (!identity || !this.draftKeymap) return false
  if (identity.keymapPath) {
    const key = draftIdentityKey(identity)
    const draft = cloneParsedKeymap(this.draftKeymap)
    const layer = this._storedLayerOperation()
    const dirty = this.isFirmwareDirty()
    const baseline = this.baselineKeymap && this.baselineLayout && this.githubMeta?.headSha
      ? { source: this._baselineClipboardSource, headSha: this.githubMeta.headSha, keymap: cloneParsedKeymap(this.baselineKeymap), layout: cloneLayout(this.baselineLayout)! }
      : undefined
    const write = this._draftWrites.then(async () => {
      if (token !== this._persistGeneration) return
      if (!this._githubDraftRows.has(key)) throw new Error('Firmware recovery has not been read')
      const guard = {
        expected: this._githubDraftRows.get(key)!,
        isCurrent: () => token === this._persistGeneration,
        accepted: (row: StoredDraft | null) => { this._githubDraftRows.set(key, row) }
      }
      if (dirty) await saveStoredDraft(identity, draft, layer, baseline, guard)
      else await deleteStoredDraft(identity, guard)
    })
    this._draftWrites = write.catch(() => {
      if (token === this._persistGeneration) this.saveNotice = { kind: 'error', messages: ['Could not retain firmware recovery safely. Another session or unavailable storage may have changed it.'] }
    })
    await this._draftWrites
    return
  }
  const dirty = this.isFirmwareDirty()
  const draft = cloneParsedKeymap(this.draftKeymap)
  const layer = this._storedLayerOperation()
  // A transition flush must follow any older debounce/pagehide write, not
  // race it and verify a revision that the older write can still replace.
  const write = this._draftWrites.then(async () => {
    if (token !== this._persistGeneration) return false
    try {
      if (dirty) await saveStoredDraft(identity, draft, layer)
      else await deleteStoredDraft(identity)
      return true
    } catch (err) {
      if (import.meta.env.DEV) console.warn('Failed to persist draft to IndexedDB', err)
      if (token === this._persistGeneration) this.saveNotice = {
        kind: 'error',
        messages: ['Could not save your draft locally. Changes may be lost if you close this tab.']
      }
      return false
    }
  })
  this._draftWrites = write.then(() => undefined)
  return write
}

/** Drop persisted draft for current identity; cancels pending writes. */
export async function clearPersistedDraft(this: EditorState) {
  if (this.source === 'filesystem') { await this.flushFilesystemDraft(); return }
  this._persistGeneration += 1
  this._cancelPersistTimer()
  this._handledDraftIdentityKey = null
  const identity = this.currentDraftIdentity()
  if (!identity) return
  if (identity.keymapPath) {
    this._githubDraftRecoveryDecisions.delete(draftIdentityKey(identity))
    await this._flushPersist(this._persistGeneration)
    return
  }
  const write = this._draftWrites.then(() => deleteStoredDraft(identity))
  this._draftWrites = write.catch(() => {})
  await this._draftWrites
}

/** Discard exactly the GitHub recovery revision this session loaded or wrote. */
export async function discardGithubFirmwareDraft(this: EditorState): Promise<boolean> {
  if (this.saving || this.hostRecoveryBusy || this._firmwareRecoveryLoading) return false
  const identity = this.currentDraftIdentity()
  if (!identity || (!identity.keymapPath && !this.hasPendingFirmwareRecovery)) return false
  const key = draftIdentityKey(identity)
  const session = this._selectGeneration
  const draft = this.draftKeymap
  const layout = this.layout
  const board = this.stagedBoard
  const display = this.stagedDisplayConfig
  const underglow = this.stagedUnderglow
  const pending = this.hasPendingFirmwareRecovery
  const currentSession = () => session === this._selectGeneration && this._draftIdentityMatches(key)
  const current = () => currentSession() && this.draftKeymap === draft && this.layout === layout &&
    this.stagedBoard === board && this.stagedDisplayConfig === display && this.stagedUnderglow === underglow && this.hasPendingFirmwareRecovery === pending
  let discarded = false
  this._firmwareRecoveryLoading = true
  this.saving = true
  this._persistGeneration += 1
  this._cancelPersistTimer()
  try {
    await this._draftWrites
    if (!current()) return false
    if (!this._githubDraftRows.has(key)) throw new Error('Firmware recovery has not been read')
    await deleteStoredDraft(identity, {
      expected: this._githubDraftRows.get(key)!,
      isCurrent: current,
      accepted: row => { this._githubDraftRows.set(key, row) }
    })
    if (!current()) return false
    this.hasPendingFirmwareRecovery = false
    this._handledDraftIdentityKey = null
    this._githubDraftRecoveryDecisions.delete(key)
    discarded = true
    return true
  } catch {
    if (currentSession()) this.saveNotice = { kind: 'error', messages: ['Could not discard the browser draft safely. The stored recovery may have changed in another session. Reload to review the latest stored draft.'] }
    return false
  } finally {
    if (session === this._selectGeneration) {
      this._firmwareRecoveryLoading = false
      this.saving = false
      if (!discarded && this.isFirmwareDirty() && !this.hasPendingFirmwareRecovery) this.schedulePersist()
    }
  }
}

/** Reset unopened filesystem working recovery while retaining its verified baseline and save journal. */
export async function discardUnrestoredFilesystemDraft(this: EditorState): Promise<boolean> {
  const identity = this.currentDraftIdentity()
  const recovery = this.filesystemRecovery
  if (this.source !== 'filesystem' || !identity || !recovery || !this.baselineKeymap || !this._filesystemRow ||
      this.saving || this.isDirty || !this.hasPendingFirmwareRecovery) return false
  const session = this._selectGeneration
  const current = () => session === this._selectGeneration && this.filesystemRecovery === recovery &&
    this.hasPendingFirmwareRecovery && !this.isDirty
  this.saving = true
  this._cancelPersistTimer()
  try {
    await this._draftWrites
    if (!current()) return false
    await saveStoredDraft(identity, this.baselineKeymap, undefined, undefined, {
      expected: this._filesystemRow,
      isCurrent: current,
      verifyAfterPut: true,
      accepted: row => { if (session === this._selectGeneration) this._filesystemRow = row }
    }, recovery)
    if (!current()) return false
    this.hasPendingFirmwareRecovery = !!recovery.attempt
    this.saveNotice = null
    return true
  } catch {
    if (session === this._selectGeneration) this.saveNotice = { kind: 'error', messages: ['Could not discard filesystem draft safely. Browser recovery was retained.'] }
    return false
  } finally {
    if (session === this._selectGeneration) this.saving = false
  }
}

export async function restorePendingFirmwareDraft(this: EditorState): Promise<boolean> {
  if (!this.hasPendingFirmwareRecovery || this.saving || this.hostRecoveryBusy || this._firmwareRecoveryLoading || this.isDirty) return false
  if (this.source === 'filesystem') return this.restoreFilesystemDraft()
  const session = this._selectGeneration
  const transition = this._transitionGeneration
  const identity = this.currentDraftIdentity()
  if (!identity) return false
  const key = draftIdentityKey(identity)
  const current = () => session === this._selectGeneration && transition === this._transitionGeneration &&
    this.hasPendingFirmwareRecovery && !this.isDirty && this._draftIdentityMatches(key)
  this.saving = true
  try {
    const expected = this._githubDraftRows.get(key)
    const stored = await loadStoredDraft(identity)
    if (!current()) return false
    if (stored && JSON.stringify(stored) === JSON.stringify(expected) && this.baselineKeymap) {
      const base = stored.githubBaseline
      if ((identity.keymapPath && (!base?.headSha || base.headSha !== this.githubMeta?.headSha || !Array.isArray(base.layout) ||
          !draftMatchesLayout(base.layout, base.keymap))) ||
          !draftMatchesLayout(this.layout, stored.draftKeymap) ||
          !matchesStoredSource.call(this, stored)) {
        this.saveNotice = { kind: 'warning', messages: [MISMATCHED_DRAFT_NOTICE] }
        return false
      }
      this._handledDraftIdentityKey = key
      if (identity.keymapPath) this._githubDraftRecoveryDecisions.set(key, true)
      this.saveNotice = null
      applyStoredFirmwareDraft.call(this, stored, this.baselineKeymap)
      return true
    }
  } catch {
    // Keep recovery pending on read failure.
  } finally {
    if (session === this._selectGeneration) this.saving = false
  }
  if (current()) this.saveNotice = { kind: 'error', messages: ['Could not restore the browser draft safely. The stored recovery may have changed in another session. Reload to review the latest stored draft.'] }
  return false
}

export async function _maybeRestorePersistedDraft(this: EditorState, selectToken: number, prepared?: { stored: StoredDraft | null }) {
  const transition = this._transitionGeneration
  if (!this.baselineKeymap || !this.draftKeymap) return
  const identity = this.currentDraftIdentity()
  if (!identity) return
  const identityKey = draftIdentityKey(identity)

  let stored
  try {
    stored = prepared ? prepared.stored : await loadStoredDraft(identity)
  } catch {
    return
  }
  if (selectToken !== this._selectGeneration) return
  if (!this._draftIdentityMatches(identityKey)) return
  if (this.source === 'github') this._githubDraftRows.set(identityKey, stored)
  if (identity.keymapPath && stored && this.isFirmwareDirty()) {
    this.hasPendingFirmwareRecovery = true
    this.saveNotice = { kind: 'error', messages: [this.statusText] }
    return
  }
  if (identity.keymapPath) this.hasPendingFirmwareRecovery = false
  if (!stored) {
    if (identity.keymapPath) this._githubDraftRecoveryDecisions.delete(identityKey)
    return
  }

  if (this.source === 'github' && identity.keymapPath) {
    const base = stored.githubBaseline
    if (!base || !base.headSha || !Array.isArray(base.layout) || !draftMatchesLayout(base.layout, base.keymap) || !draftMatchesLayout(base.layout, stored.draftKeymap)) {
      this.hasPendingFirmwareRecovery = true
      this.saveNotice = { kind: 'error', messages: ['Stored GitHub draft provenance is invalid; the recovery row was retained.'] }
      return
    }
    const fetchedHeadSha = this.githubMeta?.headSha
    this.hasStaleGithubBaseline = Boolean(fetchedHeadSha && fetchedHeadSha !== base.headSha)
    if (this.hasStaleGithubBaseline) {
      this.loadDisplayConfig()
      // The fetched info.json still describes the restored board if the layout matches.
      if (JSON.stringify(this.baselineLayout) !== JSON.stringify(base.layout)) this.layoutKeyboard = undefined
      this._baselineClipboardSource = base.source ?? null
      this.layerOperationSnapshot = initialLayerSnapshot(base.keymap, this._baselineClipboardSource)
      this.layoutDiscoveryInput = null
      this.baselineKeymap = cloneParsedKeymap(base.keymap)
      this.baselineLayout = cloneLayout(base.layout)
      this.layout = cloneLayout(base.layout)
      this.draftKeymap = cloneParsedKeymap(base.keymap)
      if (this.githubMeta) this.githubMeta = { ...this.githubMeta, headSha: base.headSha }
    }
  }

  try {
    if (!draftMatchesLayout(this.layout, stored.draftKeymap) ||
      !matchesStoredSource.call(this, stored)) {
      await offerDiscardMismatchedDraft.call(
        this,
        identity,
        identityKey,
        selectToken
      )
      return
    }

    // Stale clean record — drop without prompting.
    if (diffKeymaps(this.baselineKeymap, stored.draftKeymap).length === 0 && !stored.layerOperation) {
      this._handledDraftIdentityKey = identityKey
      try {
        await deleteStoredDraft(identity, identity.keymapPath ? {
          expected: stored,
          isCurrent: () => selectToken === this._selectGeneration,
          accepted: row => { this._githubDraftRows.set(identityKey, row) }
        } : undefined)
      } catch {
        /* ignore */
      }
      return
    }
  } catch {
    await offerDiscardMismatchedDraft.call(
      this,
      identity,
      identityKey,
      selectToken
    )
    return
  }

  // Re-check identity around the blocking prompt so a superseded select cannot
  // show or apply a Restore/Discard decision for the wrong keyboard.
  if (selectToken !== this._selectGeneration) return
  if (!this._draftIdentityMatches(identityKey)) return

  const restore = (identity.keymapPath ? this._githubDraftRecoveryDecisions.get(identityKey) : undefined) ?? window.confirm(
    this.source === 'github'
      ? 'An unpublished draft was saved in this browser. Restore it?\n\nOK = Restore · Cancel = Keep stored'
      : 'An unpublished draft was saved in this browser. Restore it?\n\nOK = Restore · Cancel = Discard'
  )
  if (selectToken !== this._selectGeneration || transition !== this._transitionGeneration) return
  if (!this._draftIdentityMatches(identityKey)) return

  this._handledDraftIdentityKey = identityKey
  if (identity.keymapPath) this._githubDraftRecoveryDecisions.set(identityKey, restore)

  if (restore) {
    applyStoredFirmwareDraft.call(this, stored, this.baselineKeymap)
  } else if (this.source === 'github') {
    this.hasPendingFirmwareRecovery = true
  } else {
    try {
      await deleteStoredDraft(identity)
    } catch {
      /* ignore */
    }
  }
}

function applyStoredFirmwareDraft(this: EditorState, stored: StoredDraft, baseline: ParsedKeymap) {
  let draft = cloneParsedKeymap(stored.draftKeymap)
  const state = stored.layerOperation
  const snapshot = state && cloneLayerSnapshot(state.snapshot)
  // Reparse an authored source in its own logical layer order. Ordinary
  // drafts borrow the loaded baseline and keep only their unpublished edits.
  const github = stored.githubBaseline
  if (state && snapshot && this.source === 'demo' && state.baselineSource === null) {
    // A source-free Demo snapshot can already contain authored layer and
    // definition edits. Refresh those nodes without replacing its layer order.
    draft = upgradeLegacyDefinitions(draft, baseline)
    snapshot.sourceModel = cloneParsedKeymap(upgradeLegacyDefinitions(snapshot.sourceModel, baseline))
  } else if (state && snapshot && state.baselineFingerprint !== layerBaselineFingerprint(baseline)) {
    const previous = snapshot.sourceModel
    const fresh = snapshot.identityAware && snapshot.source && snapshot.source !== state.baselineSource
      ? parseKeymap(parseDtsKeymap(snapshot.source, previous)) : baseline
    draft = migrateParsedDraft(draft, previous, fresh, snapshot.source ?? state.baselineSource)
    snapshot.sourceModel = cloneParsedKeymap(fresh)
  } else if (!state && github && stored.keymapPath) {
    draft = migrateParsedDraft(draft, github.keymap, baseline, github.source ?? this._baselineClipboardSource)
  } else if (!state) {
    draft = upgradeLegacyDefinitions(draft, baseline)
    if ((this.source === 'local' || this.source === 'clipboard') && this._baselineClipboardSource) {
      draft = expandStoredAliases(draft, this._baselineClipboardSource, { baseline, unpaired: true })
    }
  }
  if (!snapshot?.identityAware) {
    draft.readOnlyHoldTapCodes = baseline.readOnlyHoldTapCodes
    if (draft.macros === undefined && baseline.macros) {
      draft.macros = baseline.macros
      draft.macroSourceFingerprint = baseline.macroSourceFingerprint
    }
    if (draft.behaviorDefinitions === undefined && baseline.behaviorDefinitions) {
      draft.behaviorDefinitions = baseline.behaviorDefinitions
      draft.behaviorSourceFingerprint = baseline.behaviorSourceFingerprint
    }
  }
  const adopted = adoptSensorBindings(adoptHoldTaps(cloneParsedKeymap(draft), baseline), baseline)
  this.draftKeymap = restoreProtectedTimings(adopted, baseline)
  if (state && snapshot) {
    this.layerOperationSnapshot = snapshot
    this._baselineLayerIds = [...state.baselineIds]
    this.layerView = { ...state.view, shown: [...state.view.shown] }
    if (this.source === 'clipboard') this.clipboardOriginalSource = state.snapshot.source
  }
  this.clearHistory()
  this.hasPendingFirmwareRecovery = false
  const messages = timingResetNotice(protectedTimingResets(stored.draftKeymap, baseline))
  if (this.source === 'github' && this.hasStaleGithubBaseline) {
    messages.push('Restored draft is based on an older GitHub commit. Committing directly may conflict with newer changes on GitHub.')
    this.saveNotice = { kind: 'warning', recovery: 'stale-github-base', messages }
  } else if (messages.length) {
    this.saveNotice = { kind: 'warning', messages: [...(this.saveNotice?.messages ?? []), ...messages] }
  }
}

async function offerDiscardMismatchedDraft(
  this: EditorState,
  identity: DraftIdentity,
  identityKey: string,
  selectToken: number
) {
  if (selectToken !== this._selectGeneration) return
  if (!this._draftIdentityMatches(identityKey)) return

  this.saveNotice = {
    kind: 'warning',
    messages: [MISMATCHED_DRAFT_NOTICE]
  }

  if (identity.keymapPath || this.hasPendingFirmwareRecovery) {
    this.hasPendingFirmwareRecovery = true
    return
  }

  const discard = window.confirm(MISMATCHED_DRAFT_CONFIRM)
  if (selectToken !== this._selectGeneration) return
  if (!this._draftIdentityMatches(identityKey)) return

  this._handledDraftIdentityKey = identityKey
  if (!discard) {
    if (this.source === 'github') this.hasPendingFirmwareRecovery = true
    return
  }
  try {
    await deleteStoredDraft(identity)
  } catch {
    /* ignore */
  }
}

/** True when the open draft identity still matches `identityKey`. */
export function _draftIdentityMatches(this: EditorState, identityKey: string): boolean {
  const current = this.currentDraftIdentity()
  return current != null && draftIdentityKey(current) === identityKey
}

export function _storedLayerOperation(this: EditorState): StoredLayerOperationState | undefined {
  if (!this.baselineKeymap || !this.layerOperationSnapshot) return undefined
  // A first definition has no fingerprint on the baseline. Compare the
  // original model and source on recovery, never the authored fingerprint.
  const sourceBound = [this.baselineKeymap, this.draftKeymap].some(model =>
    model?.macros !== undefined || model?.behaviorDefinitions !== undefined ||
    model?.macroSourceFingerprint !== undefined || model?.behaviorSourceFingerprint !== undefined)
  if (!this.layerOperationSnapshot.identityAware && this.source !== 'filesystem' && !sourceBound) return undefined
  return {
    version: 1,
    baselineFingerprint: layerBaselineFingerprint(this.baselineKeymap),
    baselineSource: this.source === 'filesystem' ? this.filesystemRecovery!.baseline.source : this._baselineClipboardSource,
    baselineIds: [...this._baselineLayerIds],
    snapshot: cloneLayerSnapshot(this.layerOperationSnapshot),
    view: { ...this.layerView, shown: [...this.layerView.shown] }
  }
}

function matchesStoredSource(this: EditorState, stored: StoredDraft): boolean {
  const draft = stored.draftKeymap
  if (stored.layerOperation) return validStoredLayerOperation.call(this, stored.layerOperation, draft)
  const github = stored.githubBaseline
  const baseline = this.baselineKeymap
  if (!baseline) return false
  if (github && stored.keymapPath) {
    // Older selected-file rows retained the exact revision and model only.
    if (this.source !== 'github' || stored.keymapPath !== this.githubMeta?.keymapPath ||
        !github.headSha || github.headSha !== this.githubMeta.headSha ||
        (github.source != null && github.source !== this._baselineClipboardSource)) return false
    const source = github.source ?? this._baselineClipboardSource
    const previous = source ? expandStoredAliases(github.keymap, source, { baseline }) : github.keymap
    return sameStoredValue(authoredKeymapFields(encodeKeymap(previous)), authoredKeymapFields(encodeKeymap(baseline)))
  }
  // Old Demo editors also fingerprinted generated, authored definitions.
  if (draft.macroSourceFingerprint !== undefined && draft.macroSourceFingerprint !== baseline.macroSourceFingerprint &&
    !(this.source === 'demo' && draft.macros && draft.macroSourceFingerprint === macroDefinitionsFingerprint(draft.macros))) return false
  const fingerprint = draft.behaviorSourceFingerprint
  if (fingerprint === undefined || fingerprint === baseline.behaviorSourceFingerprint) return true
  if (this.source === 'demo' && draft.behaviorDefinitions &&
    fingerprint === behaviorDefinitionsFingerprint(draft.behaviorDefinitions)) return true
  const previous = legacyBehaviorBaseline(draft, baseline)
  return !!previous && fingerprint === behaviorDefinitionsFingerprint(previous)
}

function validStoredLayerOperation(this: EditorState, state: StoredLayerOperationState, draft: ParsedKeymap): boolean {
  const idsValid = (ids: unknown, count: number): ids is string[] =>
    Array.isArray(ids) && ids.length === count && ids.every(id => typeof id === 'string') && new Set(ids).size === count
  return state.version === 1 && this.baselineKeymap !== null &&
    (state.baselineSource === this._baselineClipboardSource ||
      (this.source === 'demo' && state.baselineSource === null)) &&
    matchesLayerBaseline(state, this.baselineKeymap, this.source === 'demo') &&
    idsValid(state.baselineIds, this.baselineKeymap.layers.length) &&
    (state.snapshot?.identityAware === true ||
      (state.snapshot?.identityAware === false && state.snapshot.source === state.baselineSource)) &&
    idsValid(state.snapshot.ids, draft.layers.length) &&
    (state.snapshot.source === null || typeof state.snapshot.source === 'string') &&
    draftMatchesLayout(this.layout, state.snapshot.sourceModel) &&
    Array.isArray(state.view?.shown) && state.view.shown.every(index => Number.isInteger(index) && index >= 0) &&
    typeof state.view.layer0Raw === 'boolean'
}

function matchesLayerBaseline(state: StoredLayerOperationState, baseline: ParsedKeymap, demo: boolean): boolean {
  if (state.baselineFingerprint === layerBaselineFingerprint(baseline)) return true
  // The bundled Demo previously had no source snapshot. It must still
  // match every authored field and cannot use file alias expansion.
  if (!state.baselineSource?.trim() && !(demo && state.baselineSource === null)) return false
  try {
    const stored = JSON.parse(state.baselineFingerprint)
    if (!isParsedKeymapShape(stored)) return false
    const previous = state.baselineSource ? expandStoredAliases(stored, state.baselineSource, { baseline }) : stored
    return sameStoredValue(authoredKeymapFields(previous), authoredKeymapFields(encodeKeymap(baseline)))
  } catch {
    return false
  }
}
