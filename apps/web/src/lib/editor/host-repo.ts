import {
  buildHostKeymapDeliverableFiles,
  buildHostKeymapSnapshot,
  encodeHostKeymapSnapshot,
  hostLayout,
  hostLayoutFromKeymapSnapshotKeys,
  hostLayoutMeta,
  parseHostKeymapSnapshot,
  standardHostLegendView,
  cloneHostLegendView,
  cloneHostAssembly,
  cloneHostLayoutTable,
  assignHostLanguageLayout,
  primarySystemLayoutId,
  unregisterHostLayout,
  type HostKeymapDeliverableFile,
  type HostKeymapSnapshot,
  type HostLegendView,
  type HostLayout
} from '@keymap-editor/keymap-core'
import type { HostSnapshotLoadError } from './types'
import {
  deleteUserHostLayout,
  sanitizeHostLegendView,
  loadUserHostLayouts,
  loadGithubHostCache,
  saveGithubHostCache,
  discardGithubHostRecovery,
  isGithubHostLayoutOwnedBy,
  UNKNOWN_HOST_LAYOUT_NOTE,
  type GithubHostCache,
  type HostLanguageId,
  type UserHostLayoutRecord
} from '../host-layout-store'
import { KEYMAP_SAVE_WARNING_MESSAGES } from '../keymap-save-warnings.js'
import type { EditorState } from './state.svelte'
import { draftIdentityKey } from '../draft-storage'
import type { GithubKeyboardSelection } from './types'

function liveHostLayouts(state: EditorState) {
  return state.userLayouts.flatMap(meta => {
    const layout = hostLayout(meta.id)
    if (!layout) return []
    return [
      {
        id: meta.id,
        name: meta.name,
        language: meta.language,
        origin: meta.origin,
        layout
      }
    ]
  })
}

/**
 * Record whether the GitHub snapshot could not be applied so Commit can
 * avoid overwriting a newer `host_keymap/snapshot.json`.
 */
export function noteHostSnapshotLoad(
  this: EditorState,
  error: HostSnapshotLoadError | null | undefined
) {
  this._omitHostKeymapSnapshotOnCommit = !!error
  this._hostSnapshotLoadError = error ?? null
}

/** Re-show the actual omission reason after a firmware-only Commit. */
export function retainHostSnapshotOmitWarning(this: EditorState) {
  if (!this._omitHostKeymapSnapshotOnCommit) return
  const code = this._hostSnapshotLoadError === 'unsupported_version'
    ? 'host_snapshot_unsupported_version'
    : this._hostSnapshotLoadError === 'invalid' ? 'host_snapshot_invalid' : 'host_snapshot_incompatible'
  const message = this.hasLocalHostRecovery
    ? `${KEYMAP_SAVE_WARNING_MESSAGES[code]} Host edits are browser-local and unpublishable to GitHub; Commit cannot save them.`
    : KEYMAP_SAVE_WARNING_MESSAGES[code]
  const prev = this.saveNotice
  if (prev?.kind === 'error') return
  const messages = prev?.messages.includes(message)
    ? prev.messages
    : [...(prev?.messages ?? []), message]
  this.saveNotice = { kind: 'warning', messages, links: prev?.links }
}

/**
 * Live host snapshot for GitHub Commit. Null when the repo snapshot is a
 * newer schema this editor must not overwrite.
 */
export function buildCurrentHostKeymapSnapshot(this: EditorState): HostKeymapSnapshot | null {
  void this.hostLayoutRevision
  void this.hostLegend
  if (this._omitHostKeymapSnapshotOnCommit) return null
  return JSON.parse(this._encodeLiveHostSnapshot()) as HostKeymapSnapshot
}

/**
 * Linux, Windows and macOS sources for the same Commit as the host snapshot.
 * Empty when every column is still a system layout, or when the repo snapshot
 * must be left untouched.
 */
export function buildCurrentHostKeymapDeliverables(this: EditorState): HostKeymapDeliverableFile[] {
  void this.hostLayoutRevision
  void this.hostLegend
  if (this._omitHostKeymapSnapshotOnCommit) return []
  const layoutsById = new Map<
    string,
    {
      id: string
      name: string
      language: HostLanguageId
      layout: HostLayout
      user: boolean
    }
  >()
  for (const column of this.hostLegend.columns) {
    if (layoutsById.has(column.layoutId)) continue
    const table = hostLayout(column.layoutId)
    if (!table) continue
    const user = this.userLayouts.find(item => item.id === column.layoutId)
    layoutsById.set(column.layoutId, {
      id: column.layoutId,
      name: user?.name ?? hostLayoutMeta(column.layoutId)?.name ?? column.language,
      language: column.language,
      layout: table,
      user: Boolean(user)
    })
  }
  return buildHostKeymapDeliverableFiles(this.hostLegend, layoutsById)
}

export function _encodeLiveHostSnapshot(this: EditorState): string {
  void this.hostLayoutRevision
  void this.hostLegend
  const snapshot = buildHostKeymapSnapshot(this.hostLegend, liveHostLayouts(this))
  return encodeHostKeymapSnapshot(remapSnapshot(snapshot, id => this._githubHostLayoutWireIds.get(id) ?? id))
}

function remapSnapshot(snapshot: HostKeymapSnapshot, mapId: (id: string) => string): HostKeymapSnapshot {
  return { ...snapshot,
    view: { ...snapshot.view, columns: snapshot.view.columns.map(column => ({ ...column, layoutId: mapId(column.layoutId) })) },
    layouts: snapshot.layouts.map(layout => ({ ...layout, id: mapId(layout.id), origin: layout.origin.from === 'copy' ? { ...layout.origin, layoutId: mapId(layout.origin.layoutId) } : layout.origin })) }
}

function prepareHostSnapshot(snapshot: HostKeymapSnapshot, identityKey?: string) {
  const localIds = new Map(identityKey
    ? snapshot.layouts.map(layout => [layout.id, `user:github:${encodeURIComponent(JSON.stringify([identityKey, layout.id]))}`])
    : [])
  const wireIds = new Map([...localIds].map(([wire, local]) => [local, wire]))
  const local = remapSnapshot(snapshot, id => localIds.get(id) ?? id)
  const records: UserHostLayoutRecord[] = local.layouts.map(item => ({
    id: item.id,
    name: item.name,
    language: item.language,
    origin: item.origin,
    updatedAt: Date.now(),
    layout: hostLayoutFromKeymapSnapshotKeys(item.id, item.keys)
  }))
  return { view: local.view, wireIds, records }
}

function registerHostSnapshotLayouts(state: EditorState, records: UserHostLayoutRecord[]) {
  for (const record of records) {
    state._registerUserLayout(record)
    const { layout, ...listedItem } = record
    state.userLayouts = state.userLayouts.some(entry => entry.id === record.id)
      ? state.userLayouts.map(entry => (entry.id === record.id ? listedItem : entry))
      : [...state.userLayouts, listedItem]
  }
}

/**
 * After a successful Commit, set the repo tip to the snapshot that was sent.
 * Pass the encoding captured at write time so mid-flight host edits stay dirty.
 */
export function acceptHostRepoBaseline(this: EditorState, encoded?: string) {
  if (this._omitHostKeymapSnapshotOnCommit) return
  this._hostLocalOriginEncoded = null
  this._hostRepoBaselineEncoded =
    encoded !== undefined ? encoded : this._encodeLiveHostSnapshot()
  this._hostRepoBaselineSha = this.githubMeta?.headSha ?? null
  void this._persistGithubHostCache()
}

/** Capture before queueing: a later source switch cannot redirect this write. */
export function _persistGithubHostCache(
  this: EditorState,
  deletedLayoutIds: readonly string[] = [],
  staged?: { view: HostLegendView; writes: UserHostLayoutRecord[]; wireIds: Map<string, string> }
): Promise<void> {
  const identity = this.currentDraftIdentity()
  if (this.source !== 'github' || !identity?.keymapPath || this.hostRecoveryBusy) return Promise.resolve()
  const key = draftIdentityKey(identity)
  const pendingDeletes = this._pendingHostLayoutDeletes.get(key) ?? new Set<string>()
  for (const id of deletedLayoutIds) {
    if (!isGithubHostLayoutOwnedBy(id, key)) return Promise.resolve()
    pendingDeletes.add(id)
  }
  this._pendingHostLayoutDeletes.set(key, pendingDeletes)
  if (this._loadingGithubHost === this._selectGeneration) return Promise.resolve()
  // A retry may hydrate the still-stored profile. Reapply the confirmed
  // replacement view before capturing the cache, not just the table deletion.
  for (const column of this.hostLegend.columns) {
    if (!pendingDeletes.has(column.layoutId)) continue
    const primary = primarySystemLayoutId(column.language)
    if (primary) this.hostLegend = assignHostLanguageLayout(this.hostLegend, column.language, primary)
  }
  // KeyEditor supplies proposed tables. Serialize the same view to the recovery
  // snapshot and working records before exposing any new profile in the UI.
  const view = staged?.view ?? this.hostLegend
  const overrides = new Set(staged?.writes.map(record => record.id))
  const retained = this.userLayouts.filter(meta => !overrides.has(meta.id))
  const layouts = retained.flatMap(meta => {
    const layout = hostLayout(meta.id)
    return layout ? [{ ...meta, layout }] : []
  }).concat(staged?.writes ?? [])
  const snapshot = buildHostKeymapSnapshot(view, layouts)
  const workingEncoded = encodeHostKeymapSnapshot(remapSnapshot(snapshot,
    id => staged?.wireIds.get(id) ?? this._githubHostLayoutWireIds.get(id) ?? id))
  const cache = {
    baselineEncoded: this._hostRepoBaselineEncoded,
    baselineSha: this._hostRepoBaselineSha,
    workingEncoded,
    headSha: this.githubMeta?.headSha ?? '',
    ...(this._hostLocalOriginEncoded ? { originEncoded: this._hostLocalOriginEncoded } : {})
  }
  const generation = this._selectGeneration
  const epoch = this._hostCacheEpoch
  const working = {
    deletedLayoutIds: [...pendingDeletes],
    view: cloneHostLegendView(view),
    assemblies: this.hostAssemblies.map(cloneHostAssembly),
    layouts: layouts.filter(meta => isGithubHostLayoutOwnedBy(meta.id, key) && !pendingDeletes.has(meta.id))
      .map(meta => ({ ...meta, origin: { ...meta.origin }, layout: cloneHostLayoutTable(meta.layout, meta.id) }))
  }
  const layoutIds = working.layouts.map(layout => layout.id)
  const write = this._hostCacheWrites.then(async () => {
    if (epoch !== this._hostCacheEpoch) return
    const revision = await saveGithubHostCache(key, cache, this._hostCacheRevisions.get(key) ?? 0, () => epoch === this._hostCacheEpoch, working)
    if (generation === this._selectGeneration && epoch === this._hostCacheEpoch) {
      this._clearHostLayoutFailures([...layoutIds, ...working.deletedLayoutIds])
      this._clearHostSettingsFailures('github-cache', 'view', 'assemblies')
    }
    this._hostCacheRevisions.set(key, revision)
    for (const id of working.deletedLayoutIds) pendingDeletes.delete(id)
    // Keep the table, metadata and retry prompt until storage acknowledges the
    // deletion. A skipped/failed transaction is not a successful profile delete.
    const activeIdentity = this.currentDraftIdentity()
    if (activeIdentity && draftIdentityKey(activeIdentity) === key) {
      for (const id of working.deletedLayoutIds) {
        unregisterHostLayout(id)
        this._githubHostLayoutWireIds.delete(id)
        this.userLayouts = this.userLayouts.filter(layout => layout.id !== id)
        if (this.hostProfilePrompt?.kind === 'delete' && this.hostProfilePrompt.profileId === id) this.hostProfilePrompt = null
        this.hostLayoutRevision += 1
      }
    }
  })
  this._hostCacheWrites = write.catch(() => {
    if (!staged && generation === this._selectGeneration && epoch === this._hostCacheEpoch) {
      this._noteHostSettingsFailure('github-cache', layoutIds)
    }
  })
  return staged ? write : this._hostCacheWrites
}

export async function _loadGithubHostCache(this: EditorState, event: GithubKeyboardSelection, selectToken: number, prepared?: { cached: GithubHostCache | null }) {
  const identity = this.currentDraftIdentity()
  if (!identity?.keymapPath) return false
  await this._hostCacheWrites
  const key = draftIdentityKey(identity)
  const cached = prepared ? prepared.cached : await loadGithubHostCache(key)
  // Inactive pending profiles are absent from the working snapshot. Reload
  // retains live records; returning from another owner restores only these IDs.
  const pendingDeletes = this._pendingHostLayoutDeletes.get(key)
  const pendingRecords = pendingDeletes?.size ? (await loadUserHostLayouts()).filter(record =>
    pendingDeletes.has(record.id) && isGithubHostLayoutOwnedBy(record.id, key)) : []
  if (selectToken !== this._selectGeneration) return true
  this._hostCacheRevisions.set(key, cached?.revision ?? 0)
  const standard = encodeHostKeymapSnapshot(buildHostKeymapSnapshot(standardHostLegendView(), []))
  const pending = cached && cached.workingEncoded !== (cached.originEncoded ?? cached.baselineEncoded ?? standard)
  this._hostLocalOriginEncoded = null
  this._loadingGithubHost = selectToken
  try {
    if (cached && (pending || !event.hostSnapshot)) {
      const parsed = parseHostKeymapSnapshot(cached.workingEncoded)
      if (!parsed.ok) throw new Error('Invalid host recovery')
      await this._applyHostKeymapSnapshot(parsed.snapshot, selectToken)
      if (selectToken !== this._selectGeneration) return true
      this._hostRepoBaselineEncoded = cached.baselineEncoded
      this._hostLocalOriginEncoded = cached.originEncoded ?? null
      this._hostRepoBaselineSha = cached.baselineSha
    } else if (event.hostSnapshot) {
      await this._applyHostKeymapSnapshot(event.hostSnapshot, selectToken)
      if (selectToken !== this._selectGeneration) return true
      this._hostRepoBaselineSha = event.github.headSha ?? null
    } else {
      this._hostRepoBaselineEncoded = null
      this._hostRepoBaselineSha = null
      this.hostLegend = standardHostLegendView()
      await this._restoreHostAssemblies(selectToken)
    }
    if (selectToken !== this._selectGeneration) return true
    for (const { layout, ...meta } of pendingRecords) {
      if (!this.userLayouts.some(record => record.id === meta.id)) {
        this._registerUserLayout({ ...meta, layout })
        this.userLayouts = [...this.userLayouts, meta]
      }
    }
    const retryProfile = this.userLayouts.find(record => pendingDeletes?.has(record.id))
    if (retryProfile && !this.hostProfilePrompt) {
      this.hostProfilePrompt = { kind: 'delete', language: retryProfile.language, profileId: retryProfile.id }
    }
    this.noteHostSnapshotLoad(event.hostSnapshotError)
  } finally {
    if (this._loadingGithubHost === selectToken) this._loadingGithubHost = null
  }
  if (selectToken === this._selectGeneration) await this._persistGithubHostCache()
  return true
}

/**
 * Apply a GitHub `host_keymap/snapshot.json`: register layouts, set the
 * legend, mirror into IndexedDB, and set the repo host baseline.
 * Buffer first, then mutate/persist only while `selectToken` is still current
 * so a superseded select cannot leave a partial layout set on disk.
 */
export async function _applyHostKeymapSnapshot(this: EditorState, 
  snapshot: HostKeymapSnapshot,
  selectToken: number
): Promise<void> {
  if (selectToken !== this._selectGeneration) return
  this._omitHostKeymapSnapshotOnCommit = false
  const identity = this.currentDraftIdentity()
  const key = identity?.keymapPath ? draftIdentityKey(identity) : undefined
  const prepared = prepareHostSnapshot(snapshot, key)
  this._githubHostLayoutWireIds = prepared.wireIds
  const { records } = prepared
  registerHostSnapshotLayouts(this, records)
  const { view, replaced } = sanitizeHostLegendView(prepared.view)
  const writtenIds: string[] = []
  if (!identity?.keymapPath) {
    for (const record of records) {
      if (selectToken !== this._selectGeneration) break
      if (await this._persistUserHostLayout(record)) writtenIds.push(record.id)
    }
  }
  if (selectToken !== this._selectGeneration) {
    await this._rollbackUserHostLayoutWrites(writtenIds)
    return
  }

  this.hostLegend = view
  if (replaced.length > 0) this.hostProfileNote = UNKNOWN_HOST_LAYOUT_NOTE
  await this._persistHostLegend()
  if (selectToken !== this._selectGeneration) return
  this._hostRepoBaselineEncoded = this._encodeLiveHostSnapshot()
  this.markHostDelivered()
  await this._restoreHostAssemblies(selectToken)
}

/**
 * Revert non-recovery host legend changes back to the GitHub baseline
 * (or default system English when the repository has no host snapshot yet).
 */
export async function discardHostRepoChanges(this: EditorState): Promise<boolean> {
  if (
    this.source !== 'github' ||
    this._omitHostKeymapSnapshotOnCommit ||
    (!this.isHostRepoDirty && !this.hasLocalHostRecovery) ||
    this.hostRecoveryBusy ||
    this.saving
  ) {
    return false
  }
  const selectToken = this._selectGeneration
  const identity = this.currentDraftIdentity()
  const baseline = this._hostRepoBaselineEncoded
  const standard = buildHostKeymapSnapshot(standardHostLegendView(), [])
  const parsed = baseline === null ? { ok: true as const, snapshot: standard } : parseHostKeymapSnapshot(baseline)
  if (!parsed.ok) {
    this.saveNotice = { kind: 'error', messages: ['Could not restore the saved GitHub host layout baseline.'] }
    return false
  }
  if (!identity?.keymapPath) {
    if (baseline !== null) await this._applyHostKeymapSnapshot(parsed.snapshot, selectToken)
    else {
      this.hostLegend = standard.view
      this.hostLayoutRevision += 1
      await this._persistHostLegend()
      if (selectToken !== this._selectGeneration) return false
      this.markHostDelivered()
    }
    if (selectToken !== this._selectGeneration) return false
  } else {
    const key = draftIdentityKey(identity)
    const working = this._encodeLiveHostSnapshot()
    const assemblies = this.hostAssemblies
    const headSha = this.githubMeta?.headSha ?? ''
    const current = () => selectToken === this._selectGeneration && baseline === this._hostRepoBaselineEncoded &&
      headSha === (this.githubMeta?.headSha ?? '') && this._encodeLiveHostSnapshot() === working && this.hostAssemblies === assemblies
    const prepared = prepareHostSnapshot(parsed.snapshot, key)
    this.hostRecoveryBusy = true
    try {
      await this._hostCacheWrites
      if (!current()) return false
      const revision = await saveGithubHostCache(key, {
        baselineEncoded: baseline,
        baselineSha: this._hostRepoBaselineSha,
        headSha,
        workingEncoded: encodeHostKeymapSnapshot(parsed.snapshot)
      }, this._hostCacheRevisions.get(key) ?? 0, current, {
        view: prepared.view,
        layouts: prepared.records,
        assemblies
      })
      this._hostCacheRevisions.set(key, revision)
      this._pendingHostLayoutDeletes.delete(key)
      if (selectToken !== this._selectGeneration) return false
      registerHostSnapshotLayouts(this, prepared.records)
      for (const [local, wire] of prepared.wireIds) this._githubHostLayoutWireIds.set(local, wire)
      this.hostLegend = sanitizeHostLegendView(prepared.view).view
      this.hostLayoutRevision += 1
      this._clearHostSettingsFailures('github-cache', 'view')
      this.markHostDelivered()
    } catch {
      if (selectToken === this._selectGeneration) this.saveNotice = { kind: 'error', messages: ['Could not discard host changes safely. Host recovery was retained.'] }
      return false
    } finally {
      if (selectToken === this._selectGeneration) this.hostRecoveryBusy = false
    }
  }
  this.legendHover = null
  this.hostProfilePrompt = null
  this.hostProfileNote = null
  this._hostLocalOriginEncoded = null
  return true
}

/** Standalone host-only consent. Firmware persistence is deliberately not involved. */
export async function discardLocalHostEdits(this: EditorState, options: { confirmed?: boolean } = {}): Promise<boolean> {
  const identity = this.currentDraftIdentity()
  const meta = this.githubMeta
  if (this.source !== 'github' || !identity || !meta || !this._omitHostKeymapSnapshotOnCommit || !this.hasLocalHostRecovery || this.hostRecoveryBusy || this.saving) return false
  if (!identity.keymapPath) {
    if (!options.confirmed) return false
    // Legacy identities use the shared layout catalog and have no private tables.
    const generation = this._selectGeneration
    this.hostLegend = standardHostLegendView()
    this.hostAssemblies = []
    this._hostLocalOriginEncoded = this._encodeLiveHostSnapshot()
    await this._persistHostLegend()
    if (generation !== this._selectGeneration) return false
    await this._persistHostAssemblies()
    return generation === this._selectGeneration
  }
  const key = draftIdentityKey(identity)
  const generation = this._selectGeneration
  const host = this._encodeLiveHostSnapshot()
  const assemblies = JSON.stringify(this.hostAssemblies)
  const current = () => generation === this._selectGeneration && this._encodeLiveHostSnapshot() === host && JSON.stringify(this.hostAssemblies) === assemblies
  await this._hostCacheWrites
  if (!current()) return false
  const revision = this._hostCacheRevisions.get(key) ?? 0
  if (!options.confirmed && !window.confirm(`Discard local host edits for ${meta.repository} · ${meta.branch} · ${meta.keymapPath}?\n\nThese edits are browser-local and unpublishable to GitHub; Commit cannot save them. Removes this identity's host working view, private edited layouts, remembered assemblies and host recovery. Resets to system English (not an OS installation).\n\nFirmware drafts, history and remote files are unchanged. Other identities and global host profiles are preserved. Firmware must be safely retained separately before switching.\n\nThis cannot be undone.`)) return false
  if (!current()) return false
  this.hostRecoveryBusy = true
  this._hostCacheEpoch += 1
  try {
    const next = await discardGithubHostRecovery(key, revision, current)
    this._hostCacheRevisions.set(key, next)
    this._pendingHostLayoutDeletes.delete(key)
    // The transaction has committed: reconcile this identity even if stale host
    // memory changed while awaiting its receipt. Never persist that memory back.
    if (generation !== this._selectGeneration) return false
    for (const layout of this.userLayouts) {
      if (isGithubHostLayoutOwnedBy(layout.id, key)) unregisterHostLayout(layout.id)
    }
    this.userLayouts = this.userLayouts.filter(layout => !isGithubHostLayoutOwnedBy(layout.id, key))
    this._clearHostLayoutFailures([...this._failedHostLayoutIds].filter(id => isGithubHostLayoutOwnedBy(id, key)))
    this._clearHostSettingsFailures('github-cache', 'view', 'assemblies')
    this._githubHostLayoutWireIds.clear()
    this.hostLegend = standardHostLegendView()
    this.hostAssemblies = []
    this._hostLocalOriginEncoded = this._encodeLiveHostSnapshot()
    this.hostLayoutRevision += 1
    this.legendHover = null
    this.hostProfilePrompt = null
    this.hostProfileNote = null
    this.hostDeliveredFingerprint = ''
    this.saveNotice = { kind: 'warning', messages: [options.confirmed
      ? 'Local host edits discarded. System English is active. Host snapshot and install-file writes are disabled.'
      : 'Local host edits discarded. System English is active; firmware and remote host files are unchanged. Host snapshot and install-file writes are disabled.'] }
    return true
  } catch {
    if (generation === this._selectGeneration) this.saveNotice = { kind: 'error', messages: ['Could not discard local host edits safely. Recovery was retained; retry after resolving storage or another-session changes.'] }
    return false
  } finally {
    if (generation === this._selectGeneration) this.hostRecoveryBusy = false
  }
}

/** Drop IDB rows written by an aborted select batch. */
export async function _rollbackUserHostLayoutWrites(this: EditorState, ids: string[]): Promise<void> {
  for (const id of ids) {
    try {
      await deleteUserHostLayout(id)
    } catch {
      /* ignore */
    }
  }
}
