import { untrack } from 'svelte'
import {
  addHostLanguage,
  cloneHostColumns,
  macOsLayoutName,
  assignHostLanguageLayout,
  catalogLayoutsForLanguage,
  decodeKlc,
  encodeKlc,
  HOST_ASSEMBLY_LIMIT,
  hostAssemblyFromView,
  hostAssemblyView,
  parseHostAssemblyMetadata,
  type HostAssemblyMetadata,
  hostLayoutToKeylayout,
  parseKeylayout,
  hostLanguage,
  hostLanguageName,
  hostLanguagesAvailable,
  hostLayout,
  hostLayoutChoice,
  hostLayoutChoiceLabel,
  hostLayoutFromXkb,
  hostLayoutMeta,
  hostLayoutToKlc,
  hostLayoutToXkbSection,
  hostLayoutsToCapsKlc,
  hostLegendColumns,
  hostLevels,
  glyphToKeysym,
  isLegacyBilingualHostLegend,
  keysymToGlyph,
  listXkbSections,
  pairedKbdId,
  parseKlc,
  primarySystemLayoutId,
  registerHostLayout,
  resetHostLayoutRegistry,
  sameHostLegendView,
  standardHostLegendView,
  standardLayerView,
  symbolAlignPairFromView,
  toggleHostLanguage,
  unregisterHostLayout,
  windowsCapsPairingRecommended,
  windowsLocale,
  withHostKey,
  withHostKeyLevels,
  type HostLevelPatch,
  cloneHostLegendView,
  cloneHostLayoutTable,
  type HostLayout,
  type HostLegendView
} from '@keymap-editor/keymap-core'
import {
  deleteHostLegendView,
  deleteUserHostLayout,
  foldHostProfileName,
  hostAssembliesSettingId,
  hostLegendSettingId,
  isUserHostLayoutId,
  isGithubHostLayoutOwnedBy,
  loadHostAssemblies,
  loadHostLegendView,
  loadUserHostLayouts,
  reservedProfileName,
  sanitizeHostLegendView,
  saveHostAssemblies,
  saveHostEdits,
  saveHostLegendView,
  saveUserHostLayout,
  uniqueUserHostLayoutName,
  HOST_LAYOUT_SAVE_FAIL_NOTE,
  UNKNOWN_HOST_LAYOUT_NOTE,
  type HostLanguageId,
  type StoredHostAssembly,
  type UserHostLayout,
  type UserHostLayoutOrigin,
  type UserHostLayoutRecord
} from '../host-layout-store'
import { draftIdentityKey } from '../draft-storage'
import { pairedImportNames } from './helpers'
import type { EditorState } from './state.svelte'
import type { HostKeyLevelEditResult } from './types'

/** Private working tables are usable only by their exact selected GitHub owner. */
function hostLayoutAvailable(state: EditorState, id: string, includePendingDelete = false): boolean {
  if (!id.startsWith('user:github:')) return true
  const identity = state.currentDraftIdentity()
  if (state.source !== 'github' || !identity?.keymapPath) return false
  const key = draftIdentityKey(identity)
  return isGithubHostLayoutOwnedBy(id, key) && (includePendingDelete || !state._pendingHostLayoutDeletes.get(key)?.has(id))
}

function sanitizeAvailableHostView(state: EditorState, view: HostLegendView) {
  const next = cloneHostLegendView(view)
  const unavailable: HostLanguageId[] = []
  for (const column of next.columns) {
    if (hostLayoutAvailable(state, column.layoutId)) continue
    column.layoutId = primarySystemLayoutId(column.language) ?? ''
    unavailable.push(column.language)
  }
  const result = sanitizeHostLegendView(unavailable.length ? cloneHostColumns(next) : next)
  return { view: result.view, replaced: [...unavailable, ...result.replaced] }
}

/** Release private tables from memory, never from their owner's recovery. */
export function _dropUnavailableHostLayouts(this: EditorState) {
  this._failedHostSettingsOps.clear()
  clearResolvedHostSaveNotice(this)
  for (const layout of this.userLayouts) {
    if (hostLayoutAvailable(this, layout.id, true)) continue
    unregisterHostLayout(layout.id)
    this._githubHostLayoutWireIds.delete(layout.id)
    this.hostLayoutRevision += 1
  }
  this.userLayouts = this.userLayouts.filter(layout => hostLayoutAvailable(this, layout.id, true))
  this._clearHostLayoutFailures([...this._failedHostLayoutIds].filter(id =>
    !this.userLayouts.some(layout => layout.id === id)
  ))
  this.hostLegend = sanitizeAvailableHostView(this, this.hostLegend).view
  this.hostAssemblies = this.hostAssemblies.map(item => {
    const { view, replaced } = sanitizeAvailableHostView(this, item.view)
    return replaced.length > 0 ? hostAssemblyFromView(item.id, view) : { ...item, view }
  })
  this.cancelHostProfilePrompt()
  this.hostProfileNote = null
}

/** Restore user layouts into the registry. The legend view loads with the keymap. */
export async function restoreHostProfiles(this: EditorState) {
  // Startup runs inside Loader's effect; busy changes must not remount the app.
  if (untrack(() => this.hostRecoveryBusy)) return
  const epoch = this._hostCacheEpoch
  try {
    resetHostLayoutRegistry()
    const stored = await loadUserHostLayouts()
    if (this.hostRecoveryBusy || epoch !== this._hostCacheEpoch) return
    const records = stored.filter(record => hostLayoutAvailable(this, record.id))
    for (const record of records) this._registerUserLayout(record)
    this.userLayouts = records.map(({ layout: _layout, ...rest }) => rest)
    // Restored layouts are already on disk in the browser; wait for a new edit.
    this.markHostDelivered()
  } catch {
    if (this.hostRecoveryBusy || epoch !== this._hostCacheEpoch) return
    resetHostLayoutRegistry()
    this.userLayouts = []
    this.hostLegend = standardHostLegendView()
    this.hostAssemblies = []
    this.layerView = standardLayerView()
    this.hostProfileNote = null
    this.markHostDelivered()
  }
}

export function _registerUserLayout(this: EditorState, record: UserHostLayoutRecord) {
  registerHostLayout(
    {
      id: record.id,
      language: record.language,
      name: record.name,
      flag: hostLanguage(record.language).flag,
      osTag: record.origin.from === 'keylayout' ? 'macos'
        : record.origin.from === 'copy' ? record.origin.osTag : undefined,
      origin: 'user'
    },
    record.layout
  )
  this.hostLayoutRevision += 1
}

function prepareLayout(
  state: EditorState,
  language: HostLanguageId,
  preferredName: string,
  source: HostLayout,
  origin: UserHostLayoutOrigin,
  privateWorkingCopy: boolean
) {
  if (origin.from === 'copy' && !hostLayoutAvailable(state, origin.layoutId)) throw new Error('Host layout belongs to another GitHub identity')
  if (origin.from === 'copy' && hostLayoutMeta(origin.layoutId)?.osTag === 'macos') {
    origin = { ...origin, osTag: 'macos' }
  }
  const name = uniqueUserHostLayoutName(language, preferredName, state.userLayouts)
  const wireId = `user:${crypto.randomUUID()}`
  const identity = state.currentDraftIdentity()
  const owned = privateWorkingCopy && state.source === 'github' && identity?.keymapPath
  const id = owned ? `user:github:${encodeURIComponent(JSON.stringify([draftIdentityKey(identity), wireId]))}` : wireId
  const layout = cloneHostLayoutTable(source, id)
  const record: UserHostLayoutRecord = {
    id,
    name,
    language,
    origin,
    updatedAt: Date.now(),
    layout
  }
  return { record, wireId }
}

/**
 * Create a user layout from a table: unique name → id → clone → register →
 * assign column → persist layout and view. Shared by xkb import and profile copy.
 */
export async function _materializeUserHostLayoutFromTable(this: EditorState,
  language: HostLanguageId,
  preferredName: string,
  source: HostLayout,
  origin: UserHostLayoutOrigin,
  privateWorkingCopy = false
): Promise<string> {
  if (this.hostRecoveryBusy) throw new Error('Host recovery reset is in progress')
  const { record, wireId } = prepareLayout(this, language, preferredName, source, origin, privateWorkingCopy)
  const { id } = record
  const owned = id !== wireId
  if (owned) this._githubHostLayoutWireIds.set(id, wireId)
  this._registerUserLayout(record)
  this.userLayouts = [
    ...this.userLayouts,
    {
      id: record.id,
      name: record.name,
      language: record.language,
      origin: record.origin,
      updatedAt: record.updatedAt
    }
  ]
  this.hostLegend = assignHostLanguageLayout(this.hostLegend, language, id)
  this.hostProfilePrompt = null
  if (!this.displayedHostLayoutSaveFailed && !this._failedHostSettingsOps.size) this.hostProfileNote = null
  const generation = this._selectGeneration
  const legendSettingId = this._hostLegendSettingId()
  if (!owned) await this._persistUserHostLayout(record)
  if (generation !== this._selectGeneration) return id
  await this._persistHostLegend(legendSettingId, generation)
  return id
}

type HostSettingsOp = 'view' | 'assemblies' | 'github-cache' | `delete:${string}`

export function _noteHostSettingsFailure(this: EditorState, key: HostSettingsOp, ids: readonly string[] = []) {
  this._failedHostSettingsOps.add(key)
  for (const id of ids) this._failedHostLayoutIds.add(id)
  showHostSaveFailure(this)
}

function showHostSaveFailure(state: EditorState) {
  state.hostProfileNote = HOST_LAYOUT_SAVE_FAIL_NOTE
  state.saveNotice = { kind: 'error', messages: [HOST_LAYOUT_SAVE_FAIL_NOTE] }
}

export function _clearHostLayoutFailures(this: EditorState, ids: readonly string[]) {
  let resolved = false
  for (const id of ids) {
    if (this._failedHostLayoutIds.delete(id)) resolved = true
  }
  if (resolved) clearResolvedHostSaveNotice(this)
}

export function _clearHostSettingsFailures(this: EditorState, ...keys: HostSettingsOp[]) {
  let resolved = false
  for (const key of keys) {
    if (this._failedHostSettingsOps.delete(key)) resolved = true
  }
  if (resolved) clearResolvedHostSaveNotice(this)
}

function clearResolvedHostSaveNotice(state: EditorState) {
  if (state._failedHostLayoutIds.size || state._failedHostSettingsOps.size) return
  if (state.hostProfileNote === HOST_LAYOUT_SAVE_FAIL_NOTE) state.hostProfileNote = null
  if (state.saveNotice?.kind === 'error' && state.saveNotice.messages.length === 1 &&
      state.saveNotice.messages[0] === HOST_LAYOUT_SAVE_FAIL_NOTE) state.saveNotice = null
}

/** A committed save or deletion settles both kinds of failure for this shared profile. */
function resolveSharedProfileWrite(state: EditorState, id: string, generation: number) {
  const saved = state._failedHostLayoutIds.delete(id)
  const deleted = state._failedHostSettingsOps.delete(`delete:${id}`)
  if ((saved || deleted) && generation === state._selectGeneration) clearResolvedHostSaveNotice(state)
}

/** Shared layouts can outlive a selection. Only update notices for the original keyboard. */
export async function _persistUserHostLayout(this: EditorState, record: UserHostLayoutRecord): Promise<boolean> {
  const generation = this._selectGeneration
  try {
    await saveUserHostLayout(record)
  } catch {
    if (this.userLayouts.some(layout => layout.id === record.id)) {
      this._failedHostLayoutIds.add(record.id)
      if (generation === this._selectGeneration) showHostSaveFailure(this)
    }
    return false
  }
  resolveSharedProfileWrite(this, record.id, generation)
  return true
}

/** Settings and deletion failures warrant a notice without marking any layout unsaved. */
export async function _persistHostLayoutWrite(
  this: EditorState,
  key: HostSettingsOp,
  write: () => Promise<void>
): Promise<boolean> {
  const generation = this._selectGeneration
  try {
    await write()
    if (generation === this._selectGeneration) this._clearHostSettingsFailures(key)
    return true
  } catch (err) {
    if (import.meta.env.DEV) {
      console.warn('Failed to save host layout in IndexedDB', err)
    }
    if (generation === this._selectGeneration) this._noteHostSettingsFailure(key)
    return false
  }
}

export function _hostLegendSettingId(this: EditorState): string | null {
  const identity = this.currentDraftIdentity()
  return identity ? hostLegendSettingId(draftIdentityKey(identity)) : null
}

export async function _persistHostLegend(
  this: EditorState,
  settingId?: string | null,
  generation: number = this._selectGeneration
): Promise<void> {
  const id = settingId !== undefined ? settingId : this._hostLegendSettingId()
  if (!id || generation !== this._selectGeneration) return
  const view = this.hostLegend
  if (this.source === 'github' && this.githubMeta?.keymapPath) {
    await this._persistGithubHostCache()
    return
  }
  await this._persistHostLayoutWrite('view', async () => {
    if (generation !== this._selectGeneration) return
    await saveHostLegendView(view, id)
  })
  if (generation === this._selectGeneration) await this._persistGithubHostCache()
}

/**
 * Load the legend for the open keymap. A leftover browser-wide view is
 * adopted once when it is not the old English+Russian demo default.
 */
export async function _restoreHostLegend(this: EditorState, selectToken: number): Promise<void> {
  const settingId = this._hostLegendSettingId()
  if (!settingId) {
    this.hostLegend = standardHostLegendView()
    this.hostAssemblies = []
    return
  }
  try {
    let stored = await loadHostLegendView(settingId)
    if (selectToken !== this._selectGeneration) return
    if (!stored && !(this.source === 'github' && this.githubMeta?.keymapPath)) {
      const legacy = await loadHostLegendView()
      if (selectToken !== this._selectGeneration) return
      if (legacy) {
        if (!isLegacyBilingualHostLegend(legacy)) stored = legacy
        await this._persistHostLayoutWrite('view', async () => {
          if (stored) await saveHostLegendView(stored, settingId)
          await deleteHostLegendView()
        })
      }
    }
    if (selectToken !== this._selectGeneration) return
    const { view, replaced } = sanitizeAvailableHostView(this, stored ?? standardHostLegendView())
    this.hostLegend = view
    if (replaced.length > 0) {
      this.hostProfileNote = UNKNOWN_HOST_LAYOUT_NOTE
      await this._persistHostLayoutWrite('view', () => saveHostLegendView(view, settingId))
    }
  } catch {
    /* keep the in-memory view */
  }
  if (selectToken !== this._selectGeneration) return
  await this._restoreHostAssemblies(selectToken)
}

export function _hostAssembliesSettingId(this: EditorState): string | null {
  const identity = this.currentDraftIdentity()
  return identity ? hostAssembliesSettingId(draftIdentityKey(identity)) : null
}

export async function _persistHostAssemblies(
  this: EditorState,
  settingId?: string | null,
  generation: number = this._selectGeneration
): Promise<void> {
  const id = settingId !== undefined ? settingId : this._hostAssembliesSettingId()
  if (!id || generation !== this._selectGeneration) return
  const assemblies = this.hostAssemblies
  if (this.source === 'github' && this.githubMeta?.keymapPath) {
    await this._persistGithubHostCache()
    return
  }
  await this._persistHostLayoutWrite('assemblies', async () => {
    if (generation !== this._selectGeneration) return
    await saveHostAssemblies(id, assemblies)
  })
}

export async function _restoreHostAssemblies(this: EditorState, selectToken: number): Promise<void> {
  const settingId = this._hostAssembliesSettingId()
  if (!settingId) {
    this.hostAssemblies = []
    return
  }
  try {
    const items = await loadHostAssemblies(settingId)
    if (selectToken !== this._selectGeneration) return
    let replacedAny = false
    const next: StoredHostAssembly[] = []
    for (const item of items) {
      const { view, replaced } = sanitizeAvailableHostView(this, item.view)
      if (replaced.length > 0) replacedAny = true
      next.push(replaced.length > 0 ? hostAssemblyFromView(item.id, view) : { ...item, view })
    }
    this.hostAssemblies = next
    if (replacedAny) {
      this.hostProfileNote = UNKNOWN_HOST_LAYOUT_NOTE
      await this._persistHostAssemblies()
    }
  } catch {
    this.hostAssemblies = []
  }
}

/** Short layout name for one column, matching the profile menu. */
export function _layoutShortName(this: EditorState, layoutId: string, language: HostLanguageId): string {
  const user = this.userLayouts.find(item => item.id === layoutId)
  if (user?.name.trim()) return user.name.trim()
  const choice = hostLayoutChoice(layoutId)
  if (choice) return choice.primary ? 'OS built-in' : hostLayoutChoiceLabel(choice)
  return hostLanguageName(language)
}

/** Flag plus short layout name for each column. The accessible name stays `hostAssemblyLabel`. */
export function hostAssemblyParts(this: EditorState, view: HostLegendView): { language: HostLanguageId; layoutName: string }[] {
  return view.columns.map(column => ({
    language: column.language,
    layoutName: this._layoutShortName(column.layoutId, column.language)
  }))
}

export function hostAssemblyLabel(this: EditorState, view: HostLegendView): string {
  const parts = this.hostAssemblyParts(view)
  const visible = parts.map(part => part.layoutName).join(' + ')
  const languages = parts.map(part => hostLanguageName(part.language)).join(' + ')
  return `${visible} (${languages})`
}

export function hostAssemblyActive(this: EditorState, item: StoredHostAssembly): boolean {
  return sameHostLegendView(hostAssemblyView(item), this.hostLegend)
}

export function hostAssemblySaved(this: EditorState): boolean {
  return this.hostAssemblies.some(item => this.hostAssemblyActive(item))
}

export function hostAssemblyRememberBlocked(this: EditorState): boolean {
  return this.hostAssemblies.length >= HOST_ASSEMBLY_LIMIT && !this.hostAssemblySaved()
}

export async function rememberHostAssembly(
  this: EditorState, input: HostAssemblyMetadata = this.hostLegend
): Promise<void> {
  const metadata = parseHostAssemblyMetadata(input)
  if (!metadata || this.hostRecoveryBusy || this.hostAssemblySaved() || this.hostAssemblyRememberBlocked()) return
  const { view } = sanitizeAvailableHostView(this, this.hostLegend)
  const item = hostAssemblyFromView(crypto.randomUUID(), { ...cloneHostColumns(view), ...metadata })
  const next = hostAssemblyView(item)
  const existing = this.hostAssemblies.find(entry => sameHostLegendView(hostAssemblyView(entry), next))
  if (existing) return this.showHostAssembly(existing.id)
  this.hostAssemblies = [...this.hostAssemblies, item]
  const generation = this._selectGeneration
  const changed = !sameHostLegendView(this.hostLegend, next)
  if (changed) this.hostLegend = next
  await this._persistHostAssemblies()
  if (changed && !(this.source === 'github' && this.githubMeta?.keymapPath)) {
    await this._persistHostLegend(undefined, generation)
  }
}

/** Only the active view's metadata travels with a GitHub snapshot. */
export async function editHostAssembly(
  this: EditorState, id: string, input: HostAssemblyMetadata, duplicate = false
): Promise<string | null> {
  const item = this.hostAssemblies.find(entry => entry.id === id)
  const metadata = parseHostAssemblyMetadata(input)
  if (this.hostRecoveryBusy || !item || !metadata) return 'Cannot update this assembly.'
  if (duplicate && this.hostAssemblies.length >= HOST_ASSEMBLY_LIMIT) return 'The assembly list is full.'
  const updated = { id: duplicate ? crypto.randomUUID() : id, ...metadata, view: cloneHostLegendView(item.view) }
  const view = hostAssemblyView(updated)
  if (this.hostAssemblies.some(entry => entry.id !== updated.id && sameHostLegendView(hostAssemblyView(entry), view))) {
    return 'Choose a different label or OS for this layout pair.'
  }
  const active = this.hostAssemblyActive(item)
  this.hostAssemblies = duplicate ? [...this.hostAssemblies, updated]
    : this.hostAssemblies.map(entry => entry.id === id ? updated : entry)
  const generation = this._selectGeneration
  if (active) this.hostLegend = cloneHostLegendView(view)
  await this._persistHostAssemblies()
  if (active && !(this.source === 'github' && this.githubMeta?.keymapPath)) {
    await this._persistHostLegend(undefined, generation)
  }
  return null
}

export async function showHostAssembly(this: EditorState, id: string): Promise<void> {
  if (this.hostRecoveryBusy) return
  const epoch = this._hostCacheEpoch
  const generation = this._selectGeneration
  const legendSettingId = this._hostLegendSettingId()
  const assembliesSettingId = this._hostAssembliesSettingId()
  const index = this.hostAssemblies.findIndex(item => item.id === id)
  if (index < 0) return
  const assembly = this.hostAssemblies[index]
  const { view, replaced } = sanitizeAvailableHostView(this, hostAssemblyView(assembly))
  if (replaced.length > 0) {
    const next = this.hostAssemblies.slice()
    next[index] = hostAssemblyFromView(id, view)
    this.hostAssemblies = next
    this.hostProfileNote = UNKNOWN_HOST_LAYOUT_NOTE
    await this._persistHostAssemblies(assembliesSettingId, generation)
    if (generation !== this._selectGeneration) return
  }
  if (generation !== this._selectGeneration) return
  if (epoch !== this._hostCacheEpoch) return
  await this.commitHostMap(view, legendSettingId, generation)
}

export async function forgetHostAssembly(this: EditorState, id: string): Promise<void> {
  if (this.hostRecoveryBusy) return
  const next = this.hostAssemblies.filter(item => item.id !== id)
  if (next.length === this.hostAssemblies.length) return
  this.hostAssemblies = next
  await this._persistHostAssemblies()
}

export function activeProfileId(this: EditorState, language: HostLanguageId): string {
  return this.hostLegend.columns.find(column => column.language === language)?.layoutId ?? ''
}

/**
 * Two keycap languages for Differences. Position compares those layouts on
 * every level. Win AltGr marks require a supported Caps pair on the key.
 */
export function _alignInputs(this: EditorState): {
  left: HostLayout
  right: HostLayout
  winMerge: { base: HostLayout; extra: HostLayout } | null
} | null {
  const pair = symbolAlignPairFromView(this.hostLegend)
  if (!pair) return null
  const left = hostLayout(pair.leftLayoutId)
  const right = hostLayout(pair.rightLayoutId)
  if (!left || !right) return null
  let winMerge: { base: HostLayout; extra: HostLayout } | null = null
  if (pair.winMerge) {
    const base = hostLayout(pair.winMerge.baseLayoutId)
    const extra = hostLayout(pair.winMerge.extraLayoutId)
    if (base && extra) winMerge = { base, extra }
  }
  return { left, right, winMerge }
}

/** True when two languages are drawn on the key, so Differences applies. */
export function canAlignHostSymbols(this: EditorState): boolean {
  return this._alignInputs() != null
}

/** Win AltGr sample: only for the English × open install pair on the key. */
export function symbolAlignShowsWinAltGr(this: EditorState): boolean {
  return this._alignInputs()?.winMerge != null
}

/** Stacked language face. Two languages already share the key, so this waits for a third. */
export function multilangViewOn(this: EditorState): boolean {
  return this.multilangView && this.hostLegend.columns.length >= 3
}

/**
 * User layout id safe to edit for this language column.
 * Returns the active user layout as-is; forks a system layout into a copy first.
 */
export async function ensureEditableUserHostLayout(this: EditorState, language: HostLanguageId): Promise<string> {
  if (this.hostRecoveryBusy) throw new Error('Host recovery reset is in progress')
  const layoutId = this.activeProfileId(language)
  if (!hostLayoutAvailable(this, layoutId)) throw new Error('Host layout belongs to another GitHub identity')
  if (isUserHostLayoutId(layoutId) && (!this.githubMeta?.keymapPath || this._githubHostLayoutWireIds.has(layoutId))) return layoutId
  const source = hostLayout(layoutId)
  if (!source) throw new Error('No layout for this language')
  const choice = hostLayoutChoice(layoutId)
  const preferredName = choice
    ? hostLayoutChoiceLabel(choice)
    : (hostLayoutMeta(layoutId)?.name ?? 'Copy')
  const id = await this._materializeUserHostLayoutFromTable(
    language,
    preferredName,
    source,
    { from: 'copy', layoutId },
    true
  )
  const name = this.userLayouts.find(layout => layout.id === id)?.name ?? preferredName
  if (!this.displayedHostLayoutSaveFailed && this.hostProfileNote !== HOST_LAYOUT_SAVE_FAIL_NOTE) {
    this.hostProfileNote = `Created copy “${name}” for edits. The system layout is unchanged.`
  }
  return id
}

/**
 * Parse typed text via `glyphToKeysym`, fork a system column if needed, replace
 * one level with `withHostKey`, re-register and persist. Re-register bumps
 * `hostLayoutRevision` so the board recomposes legends.
 */
export async function setHostKeyLevel(this: EditorState, 
  language: HostLanguageId,
  zmk: string,
  level: number,
  text: string
): Promise<HostKeyLevelEditResult> {
  if (this.hostRecoveryBusy) return { ok: false, reason: 'rejected' }
  if (!hostLayoutAvailable(this, this.activeProfileId(language))) return { ok: false, reason: 'missing-layout' }
  const epoch = this._hostCacheEpoch
  const generation = this._selectGeneration
  const parsed = glyphToKeysym(text)
  if (!parsed.ok) {
    return { ok: false, reason: 'rejected', detail: parsed.reason }
  }
  const layoutId = await this.ensureEditableUserHostLayout(language)
  if (this.hostRecoveryBusy || epoch !== this._hostCacheEpoch || generation !== this._selectGeneration) return { ok: false, reason: 'rejected' }
  const current = hostLayout(layoutId)
  if (!current) return { ok: false, reason: 'missing-layout' }
  const next = withHostKey(current, zmk, level, parsed.keysym)
  if (!next) return { ok: false, reason: 'unknown-key' }
  if (!(await this._commitUserHostLayout(layoutId, next))) {
    return { ok: false, reason: 'missing-layout' }
  }
  return {
    ok: true,
    keysym: parsed.keysym,
    layoutId,
    dropsFromCompose: level === 0 && keysymToGlyph(parsed.keysym) == null
  }
}

export async function _commitUserHostLayout(this: EditorState, layoutId: string, layout: HostLayout): Promise<boolean> {
  if (this.hostRecoveryBusy || !hostLayoutAvailable(this, layoutId)) return false
  const profile = this.userLayouts.find(item => item.id === layoutId)
  if (!profile) return false
  const updated: UserHostLayout = { ...profile, updatedAt: Date.now() }
  this._registerUserLayout({ ...updated, layout })
  this.userLayouts = this.userLayouts.map(item => (item.id === updated.id ? updated : item))
  if (!this._githubHostLayoutWireIds.has(layoutId)) await this._persistUserHostLayout({ ...updated, layout })
  await this._persistGithubHostCache()
  return true
}

/** Prefer an available copy source, then a built-in for the same OS and language.
 * Never follow a foreign private id. */
export function hostOriginId(this: EditorState, language: HostLanguageId, id = this.activeProfileId(language)) {
  if (!isUserHostLayoutId(id)) return id
  const origin = this.userLayouts.find(item => item.id === id)?.origin
  if (origin?.from === 'copy' && hostLayoutAvailable(this, origin.layoutId) && hostLayout(origin.layoutId)) {
    return origin.layoutId
  }
  if (hostLayoutMeta(id)?.osTag === 'macos') {
    const mac = catalogLayoutsForLanguage(language).find(choice => choice.osTag === 'macos')
    if (mac) return mac.id
  }
  return primarySystemLayoutId(language)
}

export async function revertHostKeyLevel(this: EditorState, 
  language: HostLanguageId,
  zmk: string,
  level: number
): Promise<HostKeyLevelEditResult> {
  const origin = this.hostOriginId(language)
  const keysym = origin && hostLevels(origin, zmk)?.keysyms[level] || 'NoSymbol'
  return this.setHostKeyLevels(language, zmk, { [level]: keysym })
}

export function profilesForLanguage(this: EditorState, language: HostLanguageId): UserHostLayout[] {
  return this.userLayouts
    .filter(layout => layout.language === language && hostLayoutAvailable(this, layout.id))
    .sort((a, b) => a.name.localeCompare(b.name, 'en'))
}

/**
 * Apply a language-column change immediately.
 * Builtin system picks do not ask for a name.
 */
export function commitHostMap(
  this: EditorState,
  next: HostLegendView,
  settingId?: string | null,
  generation: number = this._selectGeneration
): Promise<void> {
  if (this.hostRecoveryBusy || generation !== this._selectGeneration) return Promise.resolve()
  if (next.columns.some(column => !hostLayoutAvailable(this, column.layoutId))) return Promise.resolve()
  this.hostLegend = { ...next }
  return this._persistHostLegend(settingId, generation)
}

export function selectLanguageProfile(
  this: EditorState,
  language: HostLanguageId,
  id: string,
  settingId?: string | null,
  generation: number = this._selectGeneration
): Promise<void> {
  if (this.hostRecoveryBusy || !hostLayoutAvailable(this, id)) return Promise.resolve()
  if (this.activeProfileId(language) === id) return Promise.resolve()
  this.hostProfilePrompt = null
  if (!this._failedHostSettingsOps.size) this.hostProfileNote = null
  if (!hostLayout(id)) return Promise.resolve()
  if (generation !== this._selectGeneration) return Promise.resolve()
  this.hostLegend = assignHostLanguageLayout(this.hostLegend, language, id)
  return this._persistHostLegend(settingId, generation)
}

export function beginSaveHostProfile(this: EditorState, language: HostLanguageId) {
  const layoutId = this.activeProfileId(language)
  if (this.hostRecoveryBusy || !hostLayoutAvailable(this, layoutId)) return
  if (!this._failedHostSettingsOps.size) this.hostProfileNote = null
  this.hostProfilePrompt = { kind: 'save-as', language, layoutId }
}

export function beginCopyHostProfile(this: EditorState, language: HostLanguageId, layoutId?: string) {
  layoutId ??= this.activeProfileId(language)
  if (this.hostRecoveryBusy || !hostLayoutAvailable(this, layoutId)) return
  if (!this._failedHostSettingsOps.size) this.hostProfileNote = null
  this.hostProfilePrompt = { kind: 'copy', language, layoutId }
}

export async function importHostLayoutFromKeylayout(
  this: EditorState, language: HostLanguageId, source: string | Uint8Array, fileName: string
): Promise<string | null> {
  if (this.hostRecoveryBusy) return 'Host recovery reset is in progress'
  try {
    const generation = this._selectGeneration
    const { name, layout, warnings } = parseKeylayout(source)
    await this._materializeUserHostLayoutFromTable(language, name, layout, { from: 'keylayout', fileName })
    if (warnings.length && generation === this._selectGeneration && !this.displayedHostLayoutSaveFailed) {
      this.hostProfileNote = warnings.join(' ')
    }
    return null
  } catch (error) {
    return error instanceof Error ? error.message : 'Could not import .keylayout'
  }
}

export function exportUserHostLayoutKeylayout(this: EditorState, layoutId: string) {
  if (!isUserHostLayoutId(layoutId) || !hostLayoutAvailable(this, layoutId)) return null
  const profile = this.userLayouts.find(item => item.id === layoutId)
  const layout = hostLayout(layoutId)
  if (!profile || !layout) return null
  const warnings: string[] = []
  const { name, language } = profile
  const text = hostLayoutToKeylayout(layout, { name, language, warnings })
  return { text, warnings, fileStem: macOsLayoutName(name, language) }
}

/** Import an xkb section as a user layout and assign it to the language column. */
export async function importHostLayoutFromXkb(this: EditorState, 
  language: HostLanguageId,
  text: string,
  section: string,
  fileName: string
): Promise<string | null> {
  if (this.hostRecoveryBusy) return 'Host recovery reset is in progress'
  const listed = listXkbSections(text)
  if (!listed.some(item => item.section === section)) {
    return `Section “${section}” was not found`
  }
  try {
    const warnings: string[] = []
    const imported = hostLayoutFromXkb(text, section, { fileName, warnings })
    const label = listed.find(item => item.section === section)?.name ?? section
    await this._materializeUserHostLayoutFromTable(language, label, imported, {
      from: 'xkb',
      fileName,
      section
    })
    if (warnings.length > 0) this.hostProfileNote = warnings.join(' ')
    return null
  } catch (error) {
    return error instanceof Error ? error.message : 'Could not import xkb'
  }
}

/** Open a language column, adding it when the legend does not have it yet. */
export function _showHostLanguage(this: EditorState, language: HostLanguageId) {
  if (this.hostRecoveryBusy) return
  if (!this.hostLegend.columns.some(column => column.language === language)) {
    this.hostLegend = addHostLanguage(this.hostLegend, language)
    return
  }
  if (language === this.hostLegend.columns[0]?.language) return
  const shown = hostLegendColumns(this.hostLegend).some(
    column => column.language === language && column.shown
  )
  if (!shown) {
    this.hostLegend = toggleHostLanguage(this.hostLegend, language)
    return
  }
  if (this.hostLegend.open !== language) {
    this.hostLegend = { ...cloneHostColumns(this.hostLegend), open: language }
  }
}

/**
 * Import a .klc file. A one-language file fills the column that asked.
 * A Caps Lock alphabet fills the base language and that second language.
 * `source` is the file bytes, or already-decoded text from a paste.
 */
export async function importHostLayoutFromKlc(this: EditorState, 
  language: HostLanguageId,
  source: Uint8Array | string,
  fileName: string
): Promise<string | null> {
  if (this.hostRecoveryBusy) return 'Host recovery reset is in progress'
  const epoch = this._hostCacheEpoch
  let parsed
  try {
    parsed = parseKlc(typeof source === 'string' ? source : decodeKlc(source))
  } catch (error) {
    return error instanceof Error ? error.message : 'Could not import klc'
  }
  const stem = fileName.replace(/^.*[/\\]/, '').replace(/\.[^.]+$/, '') || 'klc'
  if (parsed.kind === 'single') {
    await this._materializeUserHostLayoutFromTable(
      language,
      parsed.description || stem,
      parsed.base,
      { from: 'klc', fileName, role: 'single' }
    )
    if (parsed.warnings.length > 0) this.hostProfileNote = parsed.warnings.join(' ')
    return null
  }
  const baseLanguage = parsed.baseLanguage ?? 'en'
  const destination = language !== baseLanguage ? language : null
  const guessed = parsed.capsLanguage
  const preferDestination =
    destination != null &&
    hostLanguage(destination).script === 'latin' &&
    (guessed == null || hostLanguage(guessed).script === 'latin')
  const capsLanguage = preferDestination ? destination : (guessed ?? destination)
  if (!capsLanguage || !parsed.caps) {
    return "This file puts another alphabet on Caps Lock. Import it from that language's column."
  }
  const present = (id: HostLanguageId) =>
    this.hostLegend.columns.some(column => column.language === id) ||
    hostLanguagesAvailable(this.hostLegend).includes(id)
  if (!present(baseLanguage) || !present(capsLanguage)) {
    return 'This .klc file names a language the legend cannot open.'
  }
  this._showHostLanguage(baseLanguage)
  this._showHostLanguage(capsLanguage)
  const names = pairedImportNames(parsed.description, capsLanguage, stem)
  await this._materializeUserHostLayoutFromTable(baseLanguage, names.baseName, parsed.base, {
    from: 'klc',
    fileName,
    role: 'base'
  })
  if (this.hostRecoveryBusy || epoch !== this._hostCacheEpoch) return 'Host editing session changed'
  await this._materializeUserHostLayoutFromTable(capsLanguage, names.capsName, parsed.caps, {
    from: 'klc',
    fileName,
    role: 'caps'
  })
  const baseLabel = hostLanguageName(baseLanguage)
  const capsLabel = hostLanguageName(capsLanguage)
  const extra = parsed.warnings.length > 0 ? ` ${parsed.warnings.join(' ')}` : ''
  this.hostProfileNote =
    `Imported ${baseLabel} and ${capsLabel} from a paired layout. AltGr is on ${capsLabel}.${extra}`
  return null
}

/**
 * Export a user host layout as a standalone `xkb_symbols` section.
 * Section id and `name[Group1]` both use the profile name. Returns null
 * when the id is not a registered user layout.
 */
export function exportUserHostLayoutXkb(this: EditorState, layoutId: string): { text: string; name: string } | null {
  if (!isUserHostLayoutId(layoutId) || !hostLayoutAvailable(this, layoutId)) return null
  const profile = this.userLayouts.find(layout => layout.id === layoutId)
  if (!profile) return null
  const layout = hostLayout(layoutId)
  if (!layout) return null
  return {
    text: hostLayoutToXkbSection(layout, { section: profile.name, name: profile.name }),
    name: profile.name
  }
}

/**
 * One MSKLC source file for a user layout. UTF-16 LE with BOM.
 * Returns null for system layouts and unknown ids.
 */
export function exportUserHostLayoutKlc(this: EditorState, layoutId: string): { bytes: Uint8Array; name: string } | null {
  if (!isUserHostLayoutId(layoutId) || !hostLayoutAvailable(this, layoutId)) return null
  const profile = this.userLayouts.find(layout => layout.id === layoutId)
  if (!profile) return null
  const layout = hostLayout(layoutId)
  if (!layout) return null
  const text = hostLayoutToKlc(layout, {
    name: profile.name,
    locale: windowsLocale(profile.language)
  })
  return { bytes: encodeKlc(text), name: profile.name }
}

/**
 * English on the normal keys, each other legend language on Caps Lock.
 * The English column may still be the system layout.
 */
export function listCapsAlphabetKlcExports(this: EditorState): Array<{
  capsLanguage: HostLanguageId
  capsLanguageName: string
  baseLanguageName: string
  baseLayoutName: string
  capsLayoutName: string
  fileStem: string
}> {
  void this.hostLayoutRevision
  void this.hostLegend
  const columns = hostLegendColumns(this.hostLegend)
  const base = columns.find(column => column.language === 'en')
  if (!base || !hostLayoutAvailable(this, base.layoutId) || !hostLayout(base.layoutId)) return []
  const baseLanguageName = hostLanguage('en').name
  const baseLayoutName = this._layoutColumnName(base.layoutId, 'en')
  const out: Array<{
    capsLanguage: HostLanguageId
    capsLanguageName: string
    baseLanguageName: string
    baseLayoutName: string
    capsLayoutName: string
    fileStem: string
  }> = []
  for (const column of columns) {
    if (column.language === 'en') continue
    if (!windowsCapsPairingRecommended(column.language)) continue
    if (!hostLayoutAvailable(this, column.layoutId) || !hostLayout(column.layoutId)) continue
    const capsLanguageName = hostLanguage(column.language).name
    out.push({
      capsLanguage: column.language,
      capsLanguageName,
      baseLanguageName,
      baseLayoutName,
      capsLayoutName: this._layoutColumnName(column.layoutId, column.language),
      fileStem: `${baseLanguageName}-${capsLanguageName}`
    })
  }
  return out
}

/**
 * One UTF-16 .klc: English locale and letters, `capsLanguage` on Caps Lock.
 * Returns null when either column is missing.
 */
export function exportCapsAlphabetKlc(this: EditorState, 
  capsLanguage: HostLanguageId,
  version = 1
): { bytes: Uint8Array; name: string; kbdId: string } | null {
  const columns = hostLegendColumns(this.hostLegend)
  const base = columns.find(column => column.language === 'en')
  const caps = columns.find(column => column.language === capsLanguage)
  if (!base || !caps || caps.language === 'en') return null
  if (!hostLayoutAvailable(this, base.layoutId) || !hostLayoutAvailable(this, caps.layoutId)) return null
  if (!windowsCapsPairingRecommended(capsLanguage)) return null
  const baseLayout = hostLayout(base.layoutId)
  const capsLayout = hostLayout(caps.layoutId)
  if (!baseLayout || !capsLayout) return null
  const baseName = hostLanguage('en').name
  const capsName = hostLanguage(capsLanguage).name
  const name = `${baseName} + ${capsName}`
  const kbdId = pairedKbdId(baseName, capsName, version)
  const text = hostLayoutsToCapsKlc(baseLayout, capsLayout, {
    name,
    kbdId,
    locale: windowsLocale('en')
  })
  return { bytes: encodeKlc(text), name, kbdId }
}

export function _layoutColumnName(this: EditorState, layoutId: string, language: HostLanguageId): string {
  const profile = this.userLayouts.find(layout => layout.id === layoutId)
  if (profile) return profile.name
  return hostLayoutMeta(layoutId)?.name ?? hostLanguage(language).name
}

export function beginRenameHostProfile(this: EditorState, language: HostLanguageId, profileId?: string) {
  const id = profileId ?? this.activeProfileId(language)
  if (!hostLayoutAvailable(this, id)) return
  if (!isUserHostLayoutId(id)) return
  if (!this.userLayouts.some(layout => layout.id === id)) return
  this.hostProfileNote = null
  this.hostProfilePrompt = { kind: 'rename', language, profileId: id }
}

export function beginDeleteHostProfile(this: EditorState, language: HostLanguageId, profileId?: string) {
  const id = profileId ?? this.activeProfileId(language)
  if (!hostLayoutAvailable(this, id)) return
  if (!isUserHostLayoutId(id)) return
  if (!this.userLayouts.some(layout => layout.id === id)) return
  this.hostProfileNote = null
  this.hostProfilePrompt = { kind: 'delete', language, profileId: id }
}

export async function deleteActiveHostProfile(this: EditorState): Promise<void> {
  if (this.hostRecoveryBusy) return
  const prompt = this.hostProfilePrompt
  if (prompt?.kind !== 'delete') return
  const language = prompt.language
  const id = prompt.profileId ?? this.activeProfileId(language)
  if (!hostLayoutAvailable(this, id, true)) return
  if (!isUserHostLayoutId(id)) return
  const existed = this.userLayouts.some(layout => layout.id === id)
  if (!existed) return
  const generation = this._selectGeneration
  if (id.startsWith('user:github:')) {
    const primary = primarySystemLayoutId(language)
    if (primary && this.activeProfileId(language) === id) {
      this.hostLegend = assignHostLanguageLayout(this.hostLegend, language, primary)
      this.hostProfileNote = null
    }
    await this._persistGithubHostCache([id])
    return
  }
  const deleted = await this._persistHostLayoutWrite(`delete:${id}`, () => deleteUserHostLayout(id))
  if (!deleted) return
  this.userLayouts = this.userLayouts.filter(layout => layout.id !== id)
  unregisterHostLayout(id)
  resolveSharedProfileWrite(this, id, generation)
  if (generation === this._selectGeneration && this.hostProfilePrompt === prompt) this.hostProfilePrompt = null
  // The new keyboard may also use this shared profile. Repair only its live view.
  if (this.hostLegend.columns.some(column => column.layoutId === id)) {
    this.hostLegend = sanitizeAvailableHostView(this, this.hostLegend).view
    await this._persistHostLegend()
  }
}

export function cancelHostProfilePrompt(this: EditorState) {
  const prompt = this.hostProfilePrompt
  const identity = this.currentDraftIdentity()
  if (prompt?.kind === 'delete' && prompt.profileId && identity &&
      hostLayoutAvailable(this, prompt.profileId, true) &&
      this._pendingHostLayoutDeletes.get(draftIdentityKey(identity))?.has(prompt.profileId)) return
  if (prompt?.kind === 'delete' && prompt.profileId) {
    this._clearHostSettingsFailures(`delete:${prompt.profileId}`)
  }
  this.hostProfilePrompt = null
}

/** Returns an error message, or null when the profile was stored. */
export async function confirmHostProfileName(this: EditorState, raw: string): Promise<string | null> {
  if (this.hostRecoveryBusy) return 'Host recovery reset is in progress'
  const prompt = this.hostProfilePrompt
  if (!prompt) return null
  const name = raw.trim()
  if (!name) return 'Enter a profile name'
  if (reservedProfileName(name)) return `Name “${name}” is reserved for a built-in profile`
  if (prompt.kind === 'delete') return null
  if (prompt.kind === 'rename') return this._renameHostProfile(prompt.language, name)
  const language = prompt.language
  const taken = this.userLayouts.some(
    layout =>
      layout.language === language &&
      foldHostProfileName(layout.name) === foldHostProfileName(name)
  )
  if (taken) return 'A profile with this name already exists'
  const sourceId =
    prompt.layoutId ??
    hostLegendColumns(this.hostLegend).find(column => column.language === language)
      ?.layoutId ??
    ''
  if (!hostLayoutAvailable(this, sourceId)) return 'Host layout belongs to another GitHub identity'
  const source = sourceId ? hostLayout(sourceId) : undefined
  if (!source) return 'No layout for this language'
  await this._materializeUserHostLayoutFromTable(language, name, source, {
    from: 'copy',
    layoutId: sourceId
  })
  return null
}

export async function _renameHostProfile(this: EditorState, language: HostLanguageId, name: string): Promise<string | null> {
  if (this.hostRecoveryBusy) return 'Host recovery reset is in progress'
  const id =
    this.hostProfilePrompt?.kind === 'rename'
      ? this.hostProfilePrompt.profileId
      : this.activeProfileId(language)
  const current = this.userLayouts.find(layout => layout.id === id)
  if (!current) return null
  if (!hostLayoutAvailable(this, current.id)) return 'Host layout belongs to another GitHub identity'
  if (foldHostProfileName(current.name) === foldHostProfileName(name)) {
    this.hostProfilePrompt = null
    return null
  }
  const taken = this.userLayouts.some(
    layout =>
      layout.id !== current.id &&
      layout.language === language &&
      foldHostProfileName(layout.name) === foldHostProfileName(name)
  )
  if (taken) return 'A profile with this name already exists'
  const table = hostLayout(current.id)
  if (!table) return null
  const updated: UserHostLayout = { ...current, name, updatedAt: Date.now() }
  this._registerUserLayout({ ...updated, layout: table })
  this.userLayouts = this.userLayouts.map(layout =>
    layout.id === updated.id ? updated : layout
  )
  this.hostProfilePrompt = null
  // Private tables share the revision/epoch-checked queue awaited by discard.
  if (current.id.startsWith('user:github:')) await this._persistGithubHostCache()
  else await this._persistUserHostLayout({ ...updated, layout: table })
  return null
}

/**
 * User layouts currently assigned to legend columns — work that should be
 * installed on the host OS (not merely stored in IndexedDB).
 */
export function hostDeliverableLayoutIds(this: EditorState): string[] {
  void this.hostLayoutRevision
  void this.hostLegend
  const ids: string[] = []
  const seen = new Set<string>()
  for (const column of hostLegendColumns(this.hostLegend)) {
    if (!isUserHostLayoutId(column.layoutId) || !hostLayoutAvailable(this, column.layoutId) || seen.has(column.layoutId)) continue
    seen.add(column.layoutId)
    ids.push(column.layoutId)
  }
  return ids
}

/**
 * Fingerprint of the OS deliverable set: user layout ids in column order
 * (duplicates kept) plus `hostLayoutRevision`, so both content edits and
 * reassignment of an existing profile mark host dirty until delivered.
 */
export function hostDeliverableFingerprint(this: EditorState): string {
  void this.hostLayoutRevision
  void this.hostLegend
  const ids = hostLegendColumns(this.hostLegend)
    .filter(column => isUserHostLayoutId(column.layoutId))
    .map(column => column.layoutId)
  return `${ids.join('\0')}|${this.hostLayoutRevision}`
}

export function isHostDirty(this: EditorState): boolean {
  return (
    this.hostDeliverableLayoutIds.length > 0 &&
    this.hostDeliverableFingerprint !== this.hostDeliveredFingerprint
  )
}

/** Mark the current host layouts as exported (Host install dialog). */
export function markHostDelivered(this: EditorState) {
  this.hostDeliveredFingerprint = this.hostDeliverableFingerprint
}

/**
 * Per-layout xkb sections for active user columns (install dialog / copy).
 */
export function listActiveHostLayoutExports(this: EditorState): Array<{
  layoutId: string
  language: HostLanguageId
  languageName: string
  flag: string
  xkbModule: string
  name: string
  text: string
  exampleSystemPath: string
  exampleUserPath: string
}> {
  const out: Array<{
    layoutId: string
    language: HostLanguageId
    languageName: string
    flag: string
    xkbModule: string
    name: string
    text: string
    exampleSystemPath: string
    exampleUserPath: string
  }> = []
  for (const id of this.hostDeliverableLayoutIds) {
    const profile = this.userLayouts.find(layout => layout.id === id)
    const exported = this.exportUserHostLayoutXkb(id)
    if (!profile || !exported) continue
    const language = hostLanguage(profile.language)
    out.push({
      layoutId: id,
      language: profile.language,
      languageName: language.name,
      flag: language.flag,
      xkbModule: language.xkbModule,
      name: exported.name,
      text: exported.text,
      exampleSystemPath: `/usr/share/X11/xkb/symbols/${language.xkbModule}`,
      exampleUserPath: `~/.xkb/symbols/${language.xkbModule}`
    })
  }
  return out
}

/**
 * Concatenated `xkb_symbols` sections for every active user layout.
 * Returns null when there is nothing to install.
 */
export function exportActiveHostLayoutsXkb(this: EditorState): { text: string; name: string } | null {
  const parts: string[] = []
  const names: string[] = []
  for (const id of this.hostDeliverableLayoutIds) {
    const exported = this.exportUserHostLayoutXkb(id)
    if (!exported) continue
    parts.push(exported.text.trimEnd())
    names.push(exported.name)
  }
  if (!parts.length) return null
  return {
    text: `${parts.join('\n\n')}\n`,
    name: names.length === 1 ? names[0] : 'host-layouts'
  }
}

export interface HostKeyEdit {
  language: HostLanguageId
  zmk: string
  patch: HostLevelPatch
}

/** Raw keysym writes. Validate the entire dialog before creating any live
 * profile. Reuse the selected-file cache's single transaction for GitHub. */
export async function setHostKeyLevels(
  this: EditorState,
  language: HostLanguageId,
  zmk: string,
  patch: HostLevelPatch,
  additional: HostKeyEdit[] = []
): Promise<HostKeyLevelEditResult> {
  const rejected = { ok: false, reason: 'rejected' } as const
  if (this.hostRecoveryBusy || !Object.keys(patch).length) return rejected
  const generation = this._selectGeneration
  const epoch = this._hostCacheEpoch
  const current = () => generation === this._selectGeneration && epoch === this._hostCacheEpoch
  const github = this.source === 'github' && !!this.githubMeta?.keymapPath
  let view = this.hostLegend
  const records = new Map<HostLanguageId, UserHostLayoutRecord>()
  const forks = new Map<string, string>()
  for (const edit of [{ language, zmk, patch }, ...additional]) {
    const lang = edit.language
    let record = records.get(lang)
    if (!record) {
      const id = this.activeProfileId(lang)
      const layout = hostLayoutAvailable(this, id) && hostLayout(id)
      if (!layout) return { ok: false, reason: 'missing-layout' }
      const profile = this.userLayouts.find(item => item.id === id)
      if (profile && (!github || this._githubHostLayoutWireIds.has(id))) {
        record = { ...profile, layout, updatedAt: Date.now() }
      } else {
        const choice = hostLayoutChoice(id)
        const name = choice ? hostLayoutChoiceLabel(choice) : hostLayoutMeta(id)?.name ?? 'Copy'
        const copy = prepareLayout(this, lang, name, layout, { from: 'copy', layoutId: id }, true)
        record = copy.record
        forks.set(record.id, copy.wireId)
        view = assignHostLanguageLayout(view, lang, record.id)
      }
    }
    const next = withHostKeyLevels(record.layout, edit.zmk, edit.patch)
    if (!next) return { ok: false, reason: 'unknown-key' }
    records.set(lang, { ...record, layout: next })
  }

  const writes = [...records.values()]
  try {
    if (github) {
      if (!this.currentDraftIdentity()?.keymapPath || this._loadingGithubHost === generation) return rejected
      await this._persistGithubHostCache([], { view, writes, wireIds: forks })
    } else {
      await saveHostEdits(writes, this._hostLegendSettingId(), view)
    }
  } catch {
    return rejected
  }
  if (!current()) return rejected
  if (github) {
    for (const [id, wire] of forks) this._githubHostLayoutWireIds.set(id, wire)
  }
  const updated = new Map(this.userLayouts.map(profile => [profile.id, profile]))
  for (const record of writes) {
    this._registerUserLayout(record)
    const { id, name, origin, language, updatedAt } = record
    updated.set(id, { id, name, origin, language, updatedAt })
  }
  this.userLayouts = [...updated.values()]
  this.hostLegend = view
  this._clearHostLayoutFailures(writes.map(item => item.id))
  this._clearHostSettingsFailures('view')
  const first = writes[0]
  return {
    ok: true, layoutId: first.id, keysym: Object.values(patch)[0],
    dropsFromCompose: patch[0] != null && keysymToGlyph(patch[0]) == null
  }
}
