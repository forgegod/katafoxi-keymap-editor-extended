import {
  loadKeyboardBundle,
  isRepositoryKeymapPath,
  isOwnedHostSnapshotCompatible,
  type CompanionConfigPatch,
  type RepositoryKeymapMode,
  type RepositoryKeymapSelection,
  parseHostKeymapSnapshot,
  type HostKeymapSnapshot,
  type LayoutKey,
  type ParsedKeymap
} from '@keymap-editor/keymap-core'
import * as config from '../config'
import type { HostSnapshotLoadError } from '../editor/types.js'

export interface KeyboardFilesResult {
  displayConfig?: import('../display-combinations').DisplayConfigReport
  info?: unknown
  layoutDiscoveryInput?: import('../layout-discovery').LayoutDiscoveryInput
  keymapPath?: string
  ownershipMode?: RepositoryKeymapMode
  jsonSource?: 'owned' | 'legacy' | 'dts'
  jsonChoiceRequired?: boolean
  layout: LayoutKey[]
  layoutKeyboard?: string
  keymap: ParsedKeymap
  hostSnapshot: HostKeymapSnapshot | null
  /** Why a repo snapshot was not applied. Absent when the file is missing or ok. */
  hostSnapshotError?: HostSnapshotLoadError
  warnings: string[]
  headSha: string
}

export const HOST_SNAPSHOT_UNSUPPORTED_WARNING = 'host_snapshot_unsupported_version'
export const HOST_SNAPSHOT_INVALID_WARNING = 'host_snapshot_invalid'

/** Accept a validated snapshot at the SPA boundary; keep parse errors for Commit. */
function hostSnapshotFromResponse(raw: unknown, error?: unknown): {
  hostSnapshot: HostKeymapSnapshot | null
  hostSnapshotError?: HostSnapshotLoadError
  warnings: string[]
} {
  if (error === 'invalid' || error === 'unsupported_version' || error === 'incompatible') {
    return { hostSnapshot: null, hostSnapshotError: error, warnings: [error === 'incompatible' ? 'host_snapshot_incompatible' : error === 'unsupported_version' ? HOST_SNAPSHOT_UNSUPPORTED_WARNING : HOST_SNAPSHOT_INVALID_WARNING] }
  }
  const parsed = parseHostKeymapSnapshot(raw)
  if (parsed.ok) {
    if (!isOwnedHostSnapshotCompatible(parsed.snapshot)) return { hostSnapshot: null, hostSnapshotError: 'incompatible', warnings: [HOST_SNAPSHOT_INVALID_WARNING] }
    return { hostSnapshot: parsed.snapshot, warnings: [] }
  }
  if (parsed.error === 'missing') {
    return { hostSnapshot: null, warnings: [] }
  }
  if (parsed.error === 'unsupported_version') {
    return {
      hostSnapshot: null,
      hostSnapshotError: 'unsupported_version',
      warnings: [HOST_SNAPSHOT_UNSUPPORTED_WARNING]
    }
  }
  return {
    hostSnapshot: null,
    hostSnapshotError: 'invalid',
    warnings: [HOST_SNAPSHOT_INVALID_WARNING]
  }
}

type Listener = (...args: unknown[]) => void

/** Minimal EventEmitter (replaces eventemitter3). */
class EventEmitter {
  private listeners = new Map<string, Set<Listener>>()

  on(event: string, fn: Listener): this {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set())
    this.listeners.get(event)!.add(fn)
    return this
  }

  off(event: string, fn: Listener): this {
    this.listeners.get(event)?.delete(fn)
    return this
  }

  emit(event: string, ...args: unknown[]): this {
    this.listeners.get(event)?.forEach(fn => fn(...args))
    return this
  }
}

export interface GitHubRepo {
  id: number
  full_name: string
  default_branch?: string
  [key: string]: unknown
}

export interface GitHubBranch {
  name: string
  [key: string]: unknown
}

export type FirmwareBuildStatus =
  | 'none'
  | 'pending'
  | 'queued'
  | 'in_progress'
  | 'success'
  | 'failure'
  | 'cancelled'
  | 'unavailable'

export interface FirmwareBuild {
  status: FirmwareBuildStatus
  sha: string | null
  shortSha: string | null
  at: string | null
  htmlUrl: string | null
  artifactId: number | null
  artifactName: string | null
  detail: string | null
}

interface RequestOptions {
  url: string
  method?: string
  headers?: Record<string, string>
  body?: unknown
  data?: unknown
}

interface RequestError extends Error {
  response?: { status: number; data?: unknown }
}

interface RequestExtras {
  /** Skip authentication-failed emit (e.g. session probe on init). */
  suppressAuthEmit?: boolean
}

export class API extends EventEmitter {
  authorized = $state(false)
  login = $state<string | null>(null)
  initialized = $state(false)
  installations = $state<unknown[] | null>(null)
  repositories = $state<GitHubRepo[] | null>(null)
  repoInstallationMap = $state<Record<string, string> | null>(null)

  async _request(
    options: string | RequestOptions,
    extras: RequestExtras = {}
  ): Promise<{ data: unknown }> {
    let opts: RequestOptions =
      typeof options === 'string' ? { url: options } : { ...options }

    if (opts.url.startsWith('/')) {
      opts.url = `${config.apiBaseUrl}${opts.url}`
    }

    const headers: Record<string, string> = { ...(opts.headers || {}) }

    const method = (opts.method || 'GET').toUpperCase()
    const bodyPayload = opts.body ?? opts.data
    let body: string | undefined
    if (bodyPayload !== undefined && method !== 'GET' && method !== 'HEAD') {
      if (!headers['Content-Type']) {
        headers['Content-Type'] = 'application/json'
      }
      body =
        typeof bodyPayload === 'string'
          ? bodyPayload
          : JSON.stringify(bodyPayload)
    }

    const response = await fetch(opts.url, {
      method,
      headers,
      body,
      credentials: 'include'
    })
    const contentType = response.headers.get('content-type') || ''
    const data = contentType.includes('application/json')
      ? await response.json()
      : await response.text()

    if (!response.ok) {
      const err = new Error(`Request failed: ${response.status}`) as RequestError
      err.response = { status: response.status, data }
      if (response.status === 401 && !extras.suppressAuthEmit) {
        console.error('Authentication failed.')
        this.emit('authentication-failed', err.response)
      }
      throw err
    }

    return { data }
  }

  async init() {
    if (this.initialized) {
      return
    }

    // Migrate away from legacy client JWT storage.
    try {
      localStorage.removeItem('auth_token')
    } catch {
      /* blocked storage must not stall init */
    }

    try {
      const { data } = (await this._request('/github/installation', {
        suppressAuthEmit: true
      })) as {
        data: {
          login?: string
          installation?: unknown
          installations: unknown[]
          repositories: GitHubRepo[]
          repoInstallationMap: Record<string, string>
        }
      }

      this.authorized = true
      this.login = typeof data.login === 'string' ? data.login : null
      this.emit('authenticated')

      this.installations = data.installations
      this.repositories = data.repositories
      this.repoInstallationMap = data.repoInstallationMap

      if (!this.isAppInstalled()) {
        console.warn('No GitHub app installation found for authenticated user.')
      }
    } catch (err) {
      const requestErr = err as RequestError
      if (requestErr.response?.status !== 401) {
        console.error('Failed to probe GitHub session.', err)
      }
      this.authorized = false
    }

    this.initialized = true
  }

  beginLoginFlow() {
    window.location.href = `${config.apiBaseUrl}/github/authorize`
  }

  beginInstallAppFlow() {
    window.location.href = `https://github.com/apps/${config.githubAppName}/installations/new`
  }

  isGitHubAuthorized() {
    return this.authorized
  }

  isAppInstalled() {
    return !!(this.installations?.length && this.repositories?.length)
  }

  async logout() {
    try {
      await this._request(
        { url: '/github/logout', method: 'POST' },
        { suppressAuthEmit: true }
      )
    } catch (err) {
      console.error('GitHub logout failed.', err)
    }

    this.authorized = false
    this.login = null
    this.installations = null
    this.repositories = null
    this.repoInstallationMap = null
  }

  async fetchRepoBranches(repo: GitHubRepo) {
    const installation = encodeURIComponent(
      this.repoInstallationMap![repo.full_name]
    )
    const repository = encodeURIComponent(repo.full_name)
    const { data } = await this._request(
      `/github/installation/${installation}/${repository}/branches`
    )
    return data as GitHubBranch[]
  }

  async createBranch(repo: string, name: string, from: string): Promise<{ name: string }> {
    const installation = encodeURIComponent(this.repoInstallationMap![repo])
    const repository = encodeURIComponent(repo)
    const { data } = await this._request({
      url: `/github/installation/${installation}/${repository}/branches`,
      method: 'POST',
      data: { name, from }
    })
    const created = data as { name?: unknown }
    if (!created || typeof created.name !== 'string' || !created.name) {
      throw new Error('Create branch response was not JSON')
    }
    return { name: created.name }
  }

  async fetchKeymaps(repo: string, branch: string): Promise<{ candidates: Array<{ name: string; path: string }>; headSha: string }> {
    const installation = encodeURIComponent(this.repoInstallationMap![repo])
    const { data } = await this._request(`/github/keymaps/${installation}/${encodeURIComponent(repo)}?${new URLSearchParams({ branch })}`)
    const inventory = data as { candidates?: Array<{ name: string; path: string }>; headSha?: string }
    if (!Array.isArray(inventory?.candidates) || typeof inventory.headSha !== 'string' || inventory.candidates.some(entry => !isRepositoryKeymapPath(entry.path) || entry.path !== `config/${entry.name}`)) throw new Error('Invalid keymap inventory')
    return { candidates: inventory.candidates, headSha: inventory.headSha }
  }

  async fetchLayoutAndKeymap(
    repo: string,
    branch?: string | null,
    selection: RepositoryKeymapSelection = {}
  ): Promise<KeyboardFilesResult> {
    const installation = encodeURIComponent(this.repoInstallationMap![repo])
    const repository = encodeURIComponent(repo)
    let path = `/github/keyboard-files/${installation}/${repository}`
    const query = new URLSearchParams()
    if (branch) query.set('branch', branch)
    if (selection.keymapPath !== undefined) {
      if (!isRepositoryKeymapPath(selection.keymapPath)) throw new Error('Invalid selected keymap path')
      query.set('keymapPath', selection.keymapPath)
    }
    if (selection.expectedMode) query.set('expectedMode', selection.expectedMode)
    if (selection.jsonSource) query.set('jsonSource', selection.jsonSource)
    if (query.size) path += `?${query}`

    try {
      const { data } = (await this._request(path)) as {
        data: {
          info: { layouts: Record<string, { layout: LayoutKey[] }> } | null
          keymap: ParsedKeymap
          displayConfig?: KeyboardFilesResult['displayConfig']
          hostSnapshot?: unknown
          hostSnapshotError?: unknown
          keymapPath?: string
          ownershipMode?: RepositoryKeymapMode
          jsonSource?: 'owned' | 'legacy' | 'dts'
          jsonChoiceRequired?: boolean
          headSha?: unknown
          layoutSource?: unknown
        }
      }
      if ((data.keymapPath !== undefined && !isRepositoryKeymapPath(data.keymapPath)) || (selection.keymapPath !== undefined && data.keymapPath !== selection.keymapPath)) throw new Error('Response does not match the selected keymap file')
      const loaded = hostSnapshotFromResponse(data.hostSnapshot ?? null, data.hostSnapshotError)
      const headSha = typeof data.headSha === 'string' ? data.headSha : ''
      try {
        const bundle = loadKeyboardBundle({
          infoJson: data.info,
          keymap: data.keymap,
          inferredLayoutWarning: 'github_inferred_layout',
          fallbackKeyboard: data.keymap.keyboard === 'unknown' ? undefined : data.keymap.keyboard,
          missingLayoutMessage:
            'Missing file config/info.json and keymap has no bindings to infer a layout from'
        })
        return {
          ...(data.keymapPath ? { keymapPath: data.keymapPath } : {}),
          ...(data.ownershipMode ? { ownershipMode: data.ownershipMode } : {}),
          ...(data.jsonSource ? { jsonSource: data.jsonSource } : {}),
          ...(data.jsonChoiceRequired !== undefined ? { jsonChoiceRequired: data.jsonChoiceRequired } : {}),
          ...(data.displayConfig ? { displayConfig: data.displayConfig } : {}),
          info: data.info,
          layout: bundle.layout,
          layoutKeyboard: bundle.inferredLayout ? undefined : bundle.keyboard,
          layoutDiscoveryInput: { explicit: data.info != null, code: typeof data.layoutSource === 'string' ? data.layoutSource : null,
            sourceId: JSON.stringify([repo, branch, data.keymapPath]), sourceRevision: headSha },
          keymap: bundle.keymap,
          hostSnapshot: loaded.hostSnapshot,
          ...(loaded.hostSnapshotError
            ? { hostSnapshotError: loaded.hostSnapshotError }
            : {}),
          warnings: [...bundle.warnings, ...loaded.warnings],
          headSha
        }
      } catch (bundleErr) {
        const message =
          bundleErr instanceof Error ? bundleErr.message : String(bundleErr)
        if (/no bindings to infer/i.test(message)) {
          const err = new Error('Request failed: 400') as RequestError
          err.response = {
            status: 400,
            data: {
              name: 'MissingRepoFile',
              path: 'config/info.json',
              errors: [message]
            }
          }
          throw err
        }
        throw bundleErr
      }
    } catch (err) {
      const requestErr = err as RequestError
      if (requestErr.response?.status === 400) {
        console.error(
          'Failed to load keymap and layout from github',
          requestErr.response.data
        )
        this.emit('repo-validation-error', requestErr.response.data)
      }
      throw err
    }
  }

  async fetchFirmwareBuild(repo: string, branch: string): Promise<FirmwareBuild> {
    const installation = encodeURIComponent(this.repoInstallationMap![repo])
    const repository = encodeURIComponent(repo)
    const path = `/github/builds/${installation}/${repository}?${new URLSearchParams({ branch })}`
    const { data } = await this._request(path)
    if (!data || typeof data !== 'object' || !('status' in data)) {
      throw new Error('Firmware build response was not JSON')
    }
    return data as FirmwareBuild
  }

  firmwareDownloadUrl(repo: string, artifactId: number, artifactName: string | null): string {
    const installation = encodeURIComponent(this.repoInstallationMap![repo])
    const repository = encodeURIComponent(repo)
    const params = new URLSearchParams()
    if (artifactName) params.set('name', artifactName)
    const query = params.toString()
    const path = `/github/builds/${installation}/${repository}/artifact/${artifactId}`
    return `${config.apiBaseUrl}${path}${query ? `?${query}` : ''}`
  }

  commitChanges(
    repo: string,
    branch: string,
    layout: unknown,
    keymap: unknown,
    hostSnapshot?: unknown,
    hostDeliverables?: unknown,
    baseSha?: string | null,
    selection: RepositoryKeymapSelection & { displayConfig?: CompanionConfigPatch } = {}
  ) {
    const installation = encodeURIComponent(this.repoInstallationMap![repo])
    const repository = encodeURIComponent(repo)

    return this._request({
      url: `/github/keyboard-files/${installation}/${repository}/${encodeURIComponent(branch)}`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      data: {
        layout,
        keymap,
        hostSnapshot: hostSnapshot ?? null,
        hostDeliverables: hostDeliverables ?? null,
        baseSha: baseSha ?? null,
        ...selection
      }
    })
  }
}

const github = new API()
export default github
