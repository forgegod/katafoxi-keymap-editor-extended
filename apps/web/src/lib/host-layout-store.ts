/**
 * User host layouts and the legend view in IndexedDB.
 * One id space: catalog ids (`system-ru-legacy`) and `user:<uuid>`.
 */

import {
  addHostLanguage,
  assignHostLanguageLayout,
  catalogLayoutsForLanguage,
  cloneHostLayoutTable,
  HOST_ASSEMBLY_LIMIT,
  parseHostAssemblyMetadata,
  cloneHostAssembly,
  type HostAssembly,
  type HostKeymapLayoutOrigin,
  HOST_LANGUAGE_IDS,
  hostLayout,
  hostLayoutMeta,
  isHostLanguageId,
  primarySystemLayoutId,
  reservedHostProfileNames,
  standardHostLegendView,
  cloneHostColumns,
  cloneHostLegendView,
  parseHostKeymapSnapshot,
  buildHostKeymapSnapshot,
  encodeHostKeymapSnapshot,
  type HostKeyLevels,
  type HostLanguageId,
  type HostLayout,
  type HostLegendView
} from '@keymap-editor/keymap-core'

import { idbRequest, openDb, txDone } from './idb'

export const HOST_LAYOUT_DB_NAME = 'keymap-editor-host-profiles'
export const UNKNOWN_HOST_LAYOUT_NOTE =
  'Unknown layout was replaced with the primary system layout.'
export const HOST_LAYOUT_SAVE_FAIL_NOTE = 'Could not save host layout locally'

const DB_NAME = HOST_LAYOUT_DB_NAME
const LAYOUTS_STORE = 'layouts'
const SETTINGS_STORE = 'settings'
const LEGACY_PROFILES_STORE = 'profiles'
const DB_VERSION = 3
const VIEW_SETTING_ID = 'view'

/** Legend view for one keymap identity. The unkeyed `view` row is the old browser-wide record. */
export function hostLegendSettingId(identityKey: string): string {
  return `view:${identityKey}`
}

/** Remembered legend views for one keymap. Each item points at layouts; it does not copy them. */
export function hostAssembliesSettingId(identityKey: string): string {
  return `assemblies:${identityKey}`
}

export type StoredHostAssembly = HostAssembly
const LEGACY_ACTIVE_SETTING_ID = 'active'

export type UserHostLayoutOrigin = HostKeymapLayoutOrigin

export interface UserHostLayout {
  id: string
  name: string
  language: HostLanguageId
  origin: UserHostLayoutOrigin
  updatedAt: number
}

export interface UserHostLayoutRecord extends UserHostLayout {
  layout: HostLayout
}

type StoredKeyRow = {
  zmk: string
  keysyms: HostKeyLevels['keysyms']
  glyphs: HostKeyLevels['glyphs']
}

type StoredUserLayout = UserHostLayout & {
  keys: StoredKeyRow[]
}

type StoredView = {
  id: string
  columns: HostLegendView['columns']
  open: HostLegendView['open']
  keycap?: HostLegendView['keycap']
}

type LegacyProfile = {
  id: string
  name: string
  language: HostLanguageId
  layoutId: string
  updatedAt: number
}

type LegacyActive = {
  id: typeof LEGACY_ACTIVE_SETTING_ID
} & Partial<Record<HostLanguageId, string>>

export function isUserHostLayoutId(id: string): boolean {
  return id.startsWith('user:')
}

/** Case-fold profile names for uniqueness (English UI; Unicode-aware via `en`). */
export function foldHostProfileName(name: string): string {
  return name.toLocaleLowerCase('en')
}

export function reservedProfileName(name: string): boolean {
  const key = foldHostProfileName(name)
  return reservedHostProfileNames().some(
    reserved => foldHostProfileName(reserved) === key
  )
}

export function uniqueUserHostLayoutName(
  language: HostLanguageId,
  preferred: string,
  existing: readonly Pick<UserHostLayout, 'language' | 'name'>[]
): string {
  const base = preferred.trim() || 'xkb'
  const taken = new Set(
    existing
      .filter(layout => layout.language === language)
      .map(layout => foldHostProfileName(layout.name))
  )
  const used = (name: string) =>
    reservedProfileName(name) || taken.has(foldHostProfileName(name))
  if (!used(base)) return base
  for (let n = 2; n < 1000; n++) {
    const name = `${base} ${n}`
    if (!used(name)) return name
  }
  return `${base} ${crypto.randomUUID()}`
}

function serializeLayout(layout: HostLayout): StoredKeyRow[] {
  return [...layout.byZmk.entries()].map(([zmk, levels]) => ({
    zmk,
    keysyms: [levels.keysyms[0], levels.keysyms[1], levels.keysyms[2], levels.keysyms[3]],
    glyphs: [levels.glyphs[0], levels.glyphs[1], levels.glyphs[2], levels.glyphs[3]]
  }))
}

function deserializeLayout(id: string, keys: StoredKeyRow[]): HostLayout {
  return {
    id,
    byZmk: new Map(
      keys.map(row => [
        row.zmk,
        {
          keysyms: row.keysyms,
          glyphs: row.glyphs
        }
      ])
    )
  }
}

const LEGACY_PROFILE_LANGUAGE_ALT = HOST_LANGUAGE_IDS.map(id =>
  id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
).join('|')

const LEGACY_PROFILE_ID_RE = new RegExp(
  `^(${LEGACY_PROFILE_LANGUAGE_ALT}):(in-layout|system)(?::([A-Za-z0-9_-]+))?$`
)

function layoutIdFromLegacyProfile(id: string): string | undefined {
  const match = LEGACY_PROFILE_ID_RE.exec(id)
  if (!match || !isHostLanguageId(match[1])) return undefined
  const language = match[1]
  const kind = match[2]
  const variant = match[3]
  const layouts = catalogLayoutsForLanguage(language)
  if (kind === 'in-layout') return primarySystemLayoutId(language)
  if (variant) {
    return layouts.find(
      choice => choice.kind === 'system' && choice.layoutName === variant
    )?.id
  }
  return layouts.find(choice => choice.kind === 'system' && choice.primary)?.id
}

function defaultV2LayoutId(language: HostLanguageId): string | undefined {
  return primarySystemLayoutId(language)
}

function migratedUserId(legacyId: string): string {
  return isUserHostLayoutId(legacyId) ? legacyId : `user:${legacyId}`
}

function resolveV2ActiveId(raw: string, userIds: ReadonlySet<string>): string | undefined {
  const asUser = migratedUserId(raw)
  if (userIds.has(asUser)) return asUser
  return layoutIdFromLegacyProfile(raw)
}

function viewFromV2Active(
  active: Partial<Record<HostLanguageId, string>>,
  userIds: ReadonlySet<string>
): HostLegendView {
  let view = standardHostLegendView()
  for (const language of HOST_LANGUAGE_IDS) {
    const raw = active[language]
    if (typeof raw !== 'string') continue
    const layoutId = resolveV2ActiveId(raw, userIds)
    if (!layoutId) continue
    const hasColumn = view.columns.some(column => column.language === language)
    const isDefault = layoutId === defaultV2LayoutId(language)
    if (!hasColumn) {
      if (isDefault) continue
      view = addHostLanguage(view, language)
    }
    view = assignHostLanguageLayout(view, language, layoutId)
  }
  return view
}

function isLegacyProfile(row: unknown): row is LegacyProfile {
  if (!row || typeof row !== 'object') return false
  const item = row as LegacyProfile
  return (
    typeof item.id === 'string' &&
    typeof item.name === 'string' &&
    isHostLanguageId(item.language) &&
    typeof item.layoutId === 'string'
  )
}

function isStoredUserLayout(row: unknown): row is StoredUserLayout {
  if (!row || typeof row !== 'object') return false
  const item = row as StoredUserLayout
  return (
    isUserHostLayoutId(item.id) &&
    typeof item.name === 'string' &&
    isHostLanguageId(item.language) &&
    !!item.origin &&
    typeof item.origin === 'object' &&
    Array.isArray(item.keys)
  )
}

function isHostLegendView(value: unknown): value is HostLegendView {
  if (!value || typeof value !== 'object') return false
  const view = value as HostLegendView
  if (!Array.isArray(view.columns) || !parseHostAssemblyMetadata(view)) return false
  if (view.open != null && !isHostLanguageId(view.open)) return false
  if (
    view.keycap != null &&
    (!Array.isArray(view.keycap) ||
      view.keycap.length > 2 ||
      !view.keycap.every(language => isHostLanguageId(language)))
  ) {
    return false
  }
  return view.columns.every(
    column =>
      column &&
      isHostLanguageId(column.language) &&
      typeof column.layoutId === 'string' &&
      typeof column.visible === 'boolean' &&
      typeof column.altGr === 'boolean' &&
      typeof column.altGrShift === 'boolean'
  )
}

export function sanitizeHostLegendView(view: HostLegendView): {
  view: HostLegendView
  replaced: HostLanguageId[]
} {
  const next: HostLegendView = {
    ...cloneHostLegendView(view),
    ...(view.keycap ? { keycap: view.keycap.filter(language => isHostLanguageId(language)).slice(-2) } : {})
  }
  const replaced: HostLanguageId[] = []
  for (const column of next.columns) {
    const meta = hostLayoutMeta(column.layoutId)
    if (meta && meta.language === column.language) continue
    const primary = primarySystemLayoutId(column.language)
    if (!primary || primary === column.layoutId) continue
    column.layoutId = primary
    replaced.push(column.language)
  }
  return { view: replaced.length ? cloneHostColumns(next) : next, replaced }
}

/** Skip `afterOpen` migration work after the first successful check this module load. */
let legacyMigrationChecked = false

export function resetHostLayoutMigrationChecked() {
  legacyMigrationChecked = false
}

function openHostDb(): Promise<IDBDatabase> {
  return openDb({
    name: DB_NAME,
    version: DB_VERSION,
    upgrade(db) {
      if (!db.objectStoreNames.contains(LAYOUTS_STORE)) {
        db.createObjectStore(LAYOUTS_STORE, { keyPath: 'id' })
      }
      if (!db.objectStoreNames.contains(SETTINGS_STORE)) {
        db.createObjectStore(SETTINGS_STORE, { keyPath: 'id' })
      }
    },
    afterOpen: maybeMigrateLegacyProfiles
  })
}

/** Skip the readwrite migrate when the legacy store is empty and the view is already present. */
async function legacyMigrationNeeded(db: IDBDatabase): Promise<boolean> {
  if (!db.objectStoreNames.contains(LEGACY_PROFILES_STORE)) return false
  const tx = db.transaction([LEGACY_PROFILES_STORE, SETTINGS_STORE], 'readonly')
  const profileCount = await idbRequest(tx.objectStore(LEGACY_PROFILES_STORE).count())
  if (profileCount > 0) {
    await txDone(tx)
    return true
  }
  const viewRow = await idbRequest<StoredView | undefined>(
    tx.objectStore(SETTINGS_STORE).get(VIEW_SETTING_ID)
  )
  if (viewRow) {
    await txDone(tx)
    return false
  }
  const active = await idbRequest<LegacyActive | undefined>(
    tx.objectStore(SETTINGS_STORE).get(LEGACY_ACTIVE_SETTING_ID)
  )
  await txDone(tx)
  return !!active
}

async function maybeMigrateLegacyProfiles(db: IDBDatabase): Promise<void> {
  if (legacyMigrationChecked) return
  if (await legacyMigrationNeeded(db)) {
    await migrateLegacyProfiles(db)
  }
  legacyMigrationChecked = true
}

async function migrateLegacyProfiles(db: IDBDatabase): Promise<void> {
  if (!db.objectStoreNames.contains(LEGACY_PROFILES_STORE)) return
  const tx = db.transaction(
    [LEGACY_PROFILES_STORE, LAYOUTS_STORE, SETTINGS_STORE],
    'readwrite'
  )
  const profileStore = tx.objectStore(LEGACY_PROFILES_STORE)
  const layoutStore = tx.objectStore(LAYOUTS_STORE)
  const settingsStore = tx.objectStore(SETTINGS_STORE)
  const profiles = ((await idbRequest(profileStore.getAll())) as unknown[]).filter(
    isLegacyProfile
  )
  const existing = ((await idbRequest(layoutStore.getAll())) as unknown[]).filter(
    isStoredUserLayout
  )
  const userIds = new Set(existing.map(row => row.id))

  if (existing.length === 0) {
    for (const row of profiles) {
      const source = hostLayout(row.layoutId)
      if (!source) continue
      const id = migratedUserId(row.id)
      const cloned = cloneHostLayoutTable(source, id)
      const record: StoredUserLayout = {
        id,
        name: row.name,
        language: row.language,
        origin: { from: 'copy', layoutId: row.layoutId },
        updatedAt: typeof row.updatedAt === 'number' ? row.updatedAt : Date.now(),
        keys: serializeLayout(cloned)
      }
      await idbRequest(layoutStore.put(record))
      userIds.add(id)
    }
  }

  const viewRow = await idbRequest<StoredView | undefined>(
    settingsStore.get(VIEW_SETTING_ID)
  )
  if (!viewRow) {
    const active = await idbRequest<LegacyActive | undefined>(
      settingsStore.get(LEGACY_ACTIVE_SETTING_ID)
    )
    if (active) {
      const view = viewFromV2Active(active, userIds)
      const record: StoredView = {
        id: VIEW_SETTING_ID,
        columns: view.columns,
        open: view.open
      }
      await idbRequest(settingsStore.put(record))
      await idbRequest(settingsStore.delete(LEGACY_ACTIVE_SETTING_ID))
    }
  }

  await idbRequest(profileStore.clear())
  await txDone(tx)
}

export async function loadUserHostLayouts(): Promise<UserHostLayoutRecord[]> {
  const db = await openHostDb()
  try {
    const tx = db.transaction(LAYOUTS_STORE, 'readonly')
    const rows = await idbRequest(tx.objectStore(LAYOUTS_STORE).getAll())
    await txDone(tx)
    return (rows as unknown[]).filter(isStoredUserLayout).map(row => ({
      id: row.id,
      name: row.name,
      language: row.language,
      origin: row.origin,
      updatedAt: row.updatedAt,
      layout: deserializeLayout(row.id, row.keys)
    }))
  } finally {
    db.close()
  }
}

function plainOrigin(origin: UserHostLayoutOrigin): UserHostLayoutOrigin {
  if (origin.from === 'copy') return { from: 'copy', layoutId: origin.layoutId, ...(origin.osTag ? { osTag: origin.osTag } : {}) }
  if (origin.from === 'keylayout') return { from: 'keylayout', fileName: origin.fileName }
  if (origin.from === 'klc') return { from: 'klc', fileName: origin.fileName, role: origin.role }
  return { from: 'xkb', fileName: origin.fileName, section: origin.section }
}

function storedUserLayout(record: UserHostLayoutRecord): StoredUserLayout {
  return {
    id: record.id,
    name: record.name,
    language: record.language,
    origin: plainOrigin(record.origin),
    updatedAt: record.updatedAt,
    keys: serializeLayout(record.layout)
  }
}

export async function saveUserHostLayout(record: UserHostLayoutRecord): Promise<void> {
  await saveHostEdits([record])
}

/** One KeyEditor Apply may fork several profiles and switch their columns. */
export async function saveHostEdits(
  records: UserHostLayoutRecord[],
  settingId?: string | null,
  view?: HostLegendView
): Promise<void> {
  const layouts = records.map(storedUserLayout)
  const setting = settingId && view ? { id: settingId, ...cloneHostLegendView(view) } : null
  const db = await openHostDb()
  const tx = db.transaction([LAYOUTS_STORE, SETTINGS_STORE], 'readwrite')
  const done = txDone(tx)
  try {
    for (const layout of layouts) tx.objectStore(LAYOUTS_STORE).put(layout)
    if (setting) tx.objectStore(SETTINGS_STORE).put(setting)
    await done
  } catch (error) {
    try { tx.abort() } catch { /* already aborted */ }
    await done.catch(() => {})
    throw error
  } finally {
    db.close()
  }
}

export async function deleteUserHostLayout(id: string): Promise<void> {
  const db = await openHostDb()
  try {
    const tx = db.transaction(LAYOUTS_STORE, 'readwrite')
    await idbRequest(tx.objectStore(LAYOUTS_STORE).delete(id))
    await txDone(tx)
  } finally {
    db.close()
  }
}

export async function loadHostLegendView(
  settingId: string = VIEW_SETTING_ID
): Promise<HostLegendView | null> {
  const db = await openHostDb()
  try {
    const tx = db.transaction(SETTINGS_STORE, 'readonly')
    const row = await idbRequest<StoredView | undefined>(
      tx.objectStore(SETTINGS_STORE).get(settingId)
    )
    await txDone(tx)
    if (!row || !isHostLegendView(row)) return null
    return cloneHostLegendView(row)
  } finally {
    db.close()
  }
}

export async function deleteHostLegendView(settingId: string = VIEW_SETTING_ID): Promise<void> {
  const db = await openHostDb()
  try {
    const tx = db.transaction(SETTINGS_STORE, 'readwrite')
    await idbRequest(tx.objectStore(SETTINGS_STORE).delete(settingId))
    await txDone(tx)
  } finally {
    db.close()
  }
}

export async function saveHostLegendView(
  view: HostLegendView,
  settingId: string = VIEW_SETTING_ID
): Promise<void> {
  const record: StoredView = { id: settingId, ...cloneHostLegendView(view) }
  const db = await openHostDb()
  try {
    const tx = db.transaction(SETTINGS_STORE, 'readwrite')
    await idbRequest(tx.objectStore(SETTINGS_STORE).put(record))
    await txDone(tx)
  } finally {
    db.close()
  }
}

function isStoredAssembly(value: unknown): value is StoredHostAssembly {
  if (!value || typeof value !== 'object') return false
  const item = value as StoredHostAssembly
  return typeof item.id === 'string' && item.id.length > 0 && isHostLegendView(item.view)
}

export async function loadHostAssemblies(settingId: string): Promise<StoredHostAssembly[]> {
  const db = await openHostDb()
  try {
    const tx = db.transaction(SETTINGS_STORE, 'readonly')
    const row = await idbRequest<{ id: string; items?: unknown } | undefined>(
      tx.objectStore(SETTINGS_STORE).get(settingId)
    )
    await txDone(tx)
    if (!row || !Array.isArray(row.items)) return []
    const items: StoredHostAssembly[] = []
    for (const item of row.items) {
      if (!isStoredAssembly(item)) continue
      if (items.some(kept => kept.id === item.id)) continue
      items.push(cloneHostAssembly(item))
      if (items.length >= HOST_ASSEMBLY_LIMIT) break
    }
    return items
  } finally {
    db.close()
  }
}

export async function saveHostAssemblies(
  settingId: string,
  items: readonly StoredHostAssembly[]
): Promise<void> {
  const record = {
    id: settingId,
    items: items.slice(0, HOST_ASSEMBLY_LIMIT).map(cloneHostAssembly)
  }
  const db = await openHostDb()
  try {
    const tx = db.transaction(SETTINGS_STORE, 'readwrite')
    await idbRequest(tx.objectStore(SETTINGS_STORE).put(record))
    await txDone(tx)
  } finally {
    db.close()
  }
}

/** Immutable verified origin and mutable working snapshot are distinct fields. */
export type GithubHostCache = {
  revision: number
  resetRevision?: number
  originEncoded?: string
  baselineEncoded: string | null
  baselineSha: string | null
  workingEncoded: string
  headSha: string
}

export async function loadGithubHostCache(identityKey: string): Promise<GithubHostCache | null> {
  const db = await openHostDb()
  try {
    const tx = db.transaction(SETTINGS_STORE, 'readonly')
    const row = await idbRequest<GithubHostCache | undefined>(tx.objectStore(SETTINGS_STORE).get(`github-host:${identityKey}`))
    await txDone(tx)
    if (!row) return null
    if (!Number.isInteger(row.revision) || row.revision < 1 || typeof row.headSha !== 'string' || !parseHostKeymapSnapshot(row.workingEncoded).ok || (row.baselineEncoded !== null && (!parseHostKeymapSnapshot(row.baselineEncoded).ok || typeof row.baselineSha !== 'string'))) throw new Error('Invalid GitHub host recovery cache')
    return row
  } finally { db.close() }
}

/** Transaction-time compare protects another tab's recovery from stale writes. */
export async function saveGithubHostCache(identityKey: string, cache: Omit<GithubHostCache, 'revision'>, expectedRevision: number, isCurrent: () => boolean = () => true, working?: { view: HostLegendView; assemblies: StoredHostAssembly[]; layouts: UserHostLayoutRecord[]; deletedLayoutIds?: readonly string[] }): Promise<number> {
  const db = await openHostDb()
  const tx = db.transaction(working ? [SETTINGS_STORE, LAYOUTS_STORE] : SETTINGS_STORE, 'readwrite')
  const done = txDone(tx)
  try {
    const store = tx.objectStore(SETTINGS_STORE)
    const id = `github-host:${identityKey}`
    const previous = await idbRequest<GithubHostCache | undefined>(store.get(id))
    if (!isCurrent() || (previous?.revision ?? 0) !== expectedRevision) {
      throw new Error('GitHub host recovery changed in another session')
    }
    const revision = expectedRevision + 1
    await idbRequest(store.put({ id, ...(previous?.resetRevision ? { resetRevision: previous.resetRevision } : {}), ...cache, revision }))
    if (working) {
      await idbRequest(store.put({ id: hostLegendSettingId(identityKey), ...cloneHostLegendView(working.view) }))
      await idbRequest(store.put({ id: hostAssembliesSettingId(identityKey), items: working.assemblies.slice(0, HOST_ASSEMBLY_LIMIT).map(cloneHostAssembly) }))
      const layouts = tx.objectStore(LAYOUTS_STORE)
      const retained = new Set(working.layouts.map(record => record.id))
      // Absence from live layouts is not deletion: hydration may omit inactive profiles.
      for (const id of working.deletedLayoutIds ?? []) {
        if (!isGithubHostLayoutOwnedBy(id, identityKey) || retained.has(id)) throw new Error('Invalid host working table deletion')
        await idbRequest(layouts.delete(id))
      }
      for (const record of working.layouts) {
        if (!isGithubHostLayoutOwnedBy(record.id, identityKey)) throw new Error('Unowned host working table')
        await idbRequest(layouts.put(storedUserLayout(record)))
      }
    }
    if (!isCurrent()) throw new Error('Host recovery changed during persistence')
    await done
    return revision
  } catch (error) {
    try { tx.abort() } catch { /* already completed or aborted */ }
    await done.catch(() => {})
    throw error
  } finally { db.close() }
}

/** Only IDs with an explicit, exact identity owner may be removed by recovery. */
export function isGithubHostLayoutOwnedBy(id: string, identityKey: string): boolean {
  if (!id.startsWith('user:github:')) return false
  try {
    const owner = JSON.parse(decodeURIComponent(id.slice('user:github:'.length)))
    return Array.isArray(owner) && owner.length === 2 && owner[0] === identityKey && typeof owner[1] === 'string'
  } catch { return false }
}

/** One transaction: failure or a competing revision leaves all host rows intact. */
export async function discardGithubHostRecovery(identityKey: string, expectedRevision: number, isCurrent: () => boolean): Promise<number> {
  const view = standardHostLegendView()
  const encoded = encodeHostKeymapSnapshot(buildHostKeymapSnapshot(view, []))
  const db = await openHostDb()
  const tx = db.transaction([SETTINGS_STORE, LAYOUTS_STORE], 'readwrite')
  const done = txDone(tx)
  try {
    const settings = tx.objectStore(SETTINGS_STORE)
    const layouts = tx.objectStore(LAYOUTS_STORE)
    const id = `github-host:${identityKey}`
    const previous = await idbRequest<GithubHostCache | undefined>(settings.get(id))
    if (!previous || previous.revision !== expectedRevision || !isCurrent()) throw new Error('Host recovery changed; confirm the current revision again')
    const ids = await idbRequest(layouts.getAllKeys())
    if (!isCurrent()) throw new Error('Host recovery changed; confirm the current revision again')
    const revision = expectedRevision + 1
    await idbRequest(settings.put({ ...previous, id, revision, resetRevision: revision, originEncoded: encoded, workingEncoded: encoded }))
    await idbRequest(settings.put({ id: hostLegendSettingId(identityKey), ...view }))
    await idbRequest(settings.put({ id: hostAssembliesSettingId(identityKey), items: [] }))
    for (const key of ids) {
      if (typeof key === 'string' && isGithubHostLayoutOwnedBy(key, identityKey)) await idbRequest(layouts.delete(key))
    }
    if (!isCurrent()) throw new Error('Host recovery changed; confirm the current revision again')
    await done
    return revision
  } catch (error) {
    try { tx.abort() } catch { /* already aborted */ }
    await done.catch(() => {})
    throw error
  } finally { db.close() }
}

export async function clearHostLayoutStore(): Promise<void> {
  legacyMigrationChecked = false
  const db = await openHostDb()
  try {
    const stores = [LAYOUTS_STORE, SETTINGS_STORE]
    if (db.objectStoreNames.contains(LEGACY_PROFILES_STORE)) {
      stores.push(LEGACY_PROFILES_STORE)
    }
    const tx = db.transaction(stores, 'readwrite')
    tx.objectStore(LAYOUTS_STORE).clear()
    tx.objectStore(SETTINGS_STORE).clear()
    if (db.objectStoreNames.contains(LEGACY_PROFILES_STORE)) {
      tx.objectStore(LEGACY_PROFILES_STORE).clear()
    }
    await txDone(tx)
  } finally {
    db.close()
  }
}

export type { HostLanguageId }
