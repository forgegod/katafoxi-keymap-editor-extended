import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { lightPoints } from '@keymap-editor/keymap-core'
import { EditorState } from '../editor.svelte.js'
import sofleGeometry from '../../../../../packages/keymap-core/fixtures/demo/sofle_choc_pro/info.json'
import { API } from './api.svelte.js'

vi.mock('../config', () => ({
  apiBaseUrl: 'http://api.test',
  githubAppName: 'test-app',
  enableGitHub: true,
  enableLocal: false
}))

function jsonResponse(status: number, body: unknown = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
}

describe('API', () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    localStorage.clear()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it('emits authentication-failed and throws on 401 without suppressAuthEmit', async () => {
    const api = new API()
    const onAuthFailed = vi.fn()
    api.on('authentication-failed', onAuthFailed)
    fetchMock.mockResolvedValue(jsonResponse(401, { error: 'unauthorized' }))

    await expect(api._request('/github/installation')).rejects.toMatchObject({
      response: { status: 401 }
    })

    expect(onAuthFailed).toHaveBeenCalledTimes(1)
    expect(onAuthFailed).toHaveBeenCalledWith(
      expect.objectContaining({ status: 401 })
    )
  })

  it('init on 401 marks unauthorized, initialized, clears auth_token, and does not emit', async () => {
    const api = new API()
    const onAuthFailed = vi.fn()
    api.on('authentication-failed', onAuthFailed)
    localStorage.setItem('auth_token', 'legacy-jwt')
    fetchMock.mockResolvedValue(jsonResponse(401, { error: 'unauthorized' }))

    await api.init()

    expect(api.authorized).toBe(false)
    expect(api.initialized).toBe(true)
    expect(onAuthFailed).not.toHaveBeenCalled()
    expect(localStorage.getItem('auth_token')).toBeNull()
  })

  it('init still sets initialized when localStorage.removeItem throws', async () => {
    const api = new API()
    fetchMock.mockResolvedValue(jsonResponse(401, { error: 'unauthorized' }))
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('blocked')
    })

    await api.init()

    expect(api.initialized).toBe(true)
    expect(api.authorized).toBe(false)
  })

  it('init on 500 marks unauthorized and does not emit authentication-failed', async () => {
    const api = new API()
    const onAuthFailed = vi.fn()
    api.on('authentication-failed', onAuthFailed)
    fetchMock.mockResolvedValue(jsonResponse(500, { error: 'boom' }))

    await api.init()

    expect(api.authorized).toBe(false)
    expect(onAuthFailed).not.toHaveBeenCalled()
  })

  it('fetchLayoutAndKeymap on 400 emits repo-validation-error and rethrows', async () => {
    const api = new API()
    const body = { errors: ['missing info.json'] }
    const onValidation = vi.fn()
    api.on('repo-validation-error', onValidation)
    api.repoInstallationMap = { 'acme/lark': '42' }
    fetchMock.mockResolvedValue(jsonResponse(400, body))

    await expect(api.fetchLayoutAndKeymap('acme/lark', 'main')).rejects.toMatchObject({
      response: { status: 400, data: body }
    })

    expect(onValidation).toHaveBeenCalledTimes(1)
    expect(onValidation).toHaveBeenCalledWith(body)
  })

  it('carries exact selected path and server classification through load and commit', async () => {
    const api = new API()
    api.repoInstallationMap = { 'acme/lark': '42' }
    const selection = { keymapPath: 'config/B board.keymap', expectedMode: 'scoped' as const }
    fetchMock.mockResolvedValue(jsonResponse(200, { info: null, keymap: { layers: [['&kp B']] }, hostSnapshot: null, hostSnapshotError: 'incompatible', headSha: 's', ...selection, ownershipMode: 'scoped', jsonSource: 'dts', jsonChoiceRequired: true }))
    const loaded = await api.fetchLayoutAndKeymap('acme/lark', 'main', selection)
    expect(new URL(fetchMock.mock.calls[0][0]).searchParams.get('keymapPath')).toBe(selection.keymapPath)
    expect(loaded).toMatchObject({ keymapPath: selection.keymapPath, hostSnapshotError: 'incompatible', ownershipMode: 'scoped', jsonChoiceRequired: true })
    fetchMock.mockResolvedValue(jsonResponse(200, { ok: true }))
    await api.commitChanges('acme/lark', 'main', loaded.layout, loaded.keymap, null, null, 's', selection)
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject(selection)
  })

  it('refuses a mismatched selected-file load response', async () => {
    const api = new API()
    api.repoInstallationMap = { 'acme/lark': '42' }
    fetchMock.mockResolvedValue(jsonResponse(200, { info: null, keymap: { layers: [['&kp A']] }, keymapPath: 'config/a.keymap' }))
    await expect(api.fetchLayoutAndKeymap('acme/lark', 'main', { keymapPath: 'config/b.keymap' })).rejects.toThrow(/selected/i)
  })

  it('fetches the authorized keymap inventory for the explicit branch', async () => {
    const api = new API()
    api.repoInstallationMap = { 'acme/lark': '42' }
    const inventory = { headSha: 's', candidates: [{ name: 'B board.keymap', path: 'config/B board.keymap' }] }
    fetchMock.mockResolvedValue(jsonResponse(200, inventory))
    expect(await api.fetchKeymaps('acme/lark', 'feature/x')).toEqual(inventory)
    expect(fetchMock.mock.calls[0][0]).toBe('http://api.test/github/keymaps/42/acme%2Flark?branch=feature%2Fx')
  })

  it('fetchLayoutAndKeymap treats a non-ok hostSnapshot as null', async () => {
    const api = new API()
    api.repoInstallationMap = { 'acme/lark': '42' }
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        info: {
          layouts: {
            default: { layout: [{ x: 0, y: 0, row: 0, col: 0 }] }
          }
        },
        keymap: { layers: [[{ value: '&kp', params: [{ value: 'A', params: [] }] }]] },
        hostSnapshot: { version: 2, view: {}, layouts: [] },
        headSha: 'abc123'
      })
    )

    const result = await api.fetchLayoutAndKeymap('acme/lark', 'main')

    expect(result.hostSnapshot).toBeNull()
    expect(result.hostSnapshotError).toBe('unsupported_version')
    expect(result.warnings).toContain('host_snapshot_unsupported_version')
    expect(result.headSha).toBe('abc123')
    expect(result.layout).toHaveLength(1)
  })

  it('fetchLayoutAndKeymap flags an invalid hostSnapshot without treating it as missing', async () => {
    const api = new API()
    api.repoInstallationMap = { 'acme/lark': '42' }
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        info: {
          layouts: {
            default: { layout: [{ x: 0, y: 0, row: 0, col: 0 }] }
          }
        },
        keymap: { layers: [[{ value: '&kp', params: [{ value: 'A', params: [] }] }]] },
        hostSnapshot: { view: {}, layouts: [] },
        headSha: 'abc123'
      })
    )

    const result = await api.fetchLayoutAndKeymap('acme/lark', 'main')

    expect(result.hostSnapshot).toBeNull()
    expect(result.hostSnapshotError).toBe('invalid')
    expect(result.warnings).toContain('host_snapshot_invalid')
  })

  it('fetchLayoutAndKeymap infers a rectangular layout when info.json is null', async () => {
    const api = new API()
    api.repoInstallationMap = { 'acme/lark': '42' }
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        info: null,
        keymap: {
          layers: [['&kp A', '&kp B', '&kp C', '&kp D']],
          layer_names: ['default']
        },
        hostSnapshot: null
      })
    )

    const result = await api.fetchLayoutAndKeymap('acme/lark', 'main')

    expect(result.warnings).toEqual(['github_inferred_layout'])
    expect(result.hostSnapshotError).toBeUndefined()
    expect(result.layout).toHaveLength(4)
    expect(result.layout[0]).toMatchObject({ row: 0, col: 0, x: 0, y: 0 })
    expect(result.layout[3]).toMatchObject({ row: 0, col: 3, x: 3, y: 0 })
  })

  it('carries GitHub layout identity through editor selection into the exact split LED order', async () => {
    const api = new API()
    const editor = new EditorState()
    const repository = 'acme/board'
    api.repoInstallationMap = { [repository]: '42' }
    const info = { ...sofleGeometry, id: 'sofle_choc_pro_de_art' }
    const layers = [info.layouts.default_layout.layout.map(() => ({ value: '&none', params: [] }))]
    fetchMock.mockResolvedValue(jsonResponse(200, {
      info, keymap: { keyboard: 'unknown', layers }, headSha: 'abc123'
    }))

    const result = await api.fetchLayoutAndKeymap(repository, 'main')
    await editor.selectKeyboard({ source: 'github', github: { repository, branch: 'main' }, ...result })
    expect(editor.layoutKeyboard).toBe('sofle_choc_pro_de_art')
    expect(editor.draftKeymap?.keyboard).toBe('unknown')
    const points = lightPoints(editor.layout!, editor.layoutKeyboard)
    expect(points[42]).toMatchObject({ x: 95 / 224, y: 48 / 224, ledIndex: 0, stripLength: 30 })
    expect(points[43]).toMatchObject({ x: 129 / 224, y: 48 / 224, ledIndex: 0, stripLength: 30 })
    expect(points[36].ledIndex).toBe(29)
    expect(points[49].ledIndex).toBe(29)
    editor.clearLoadedKeymap()
  })

  it('fetchLayoutAndKeymap rejects when info.json is null and keymap is empty', async () => {
    const api = new API()
    const onValidation = vi.fn()
    api.on('repo-validation-error', onValidation)
    api.repoInstallationMap = { 'acme/lark': '42' }
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        info: null,
        keymap: { layers: [[]], layer_names: ['default'] },
        hostSnapshot: null
      })
    )

    await expect(api.fetchLayoutAndKeymap('acme/lark', 'main')).rejects.toMatchObject({
      response: { status: 400 }
    })
    expect(onValidation).toHaveBeenCalledTimes(1)
  })

  it('commitChanges POSTs encoded branch URL with layout/keymap and credentials', async () => {
    const api = new API()
    api.repoInstallationMap = { 'acme/lark': '42' }
    const layout = [{ x: 0, y: 0 }]
    const keymap = { layers: [] }
    fetchMock.mockResolvedValue(jsonResponse(200, { committed: true }))

    await api.commitChanges('acme/lark', 'feature/x', layout, keymap, null, null, 'abc123')

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith(
      'http://api.test/github/keyboard-files/42/acme%2Flark/feature%2Fx',
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        body: JSON.stringify({
          layout,
          keymap,
          hostSnapshot: null,
          hostDeliverables: null,
          baseSha: 'abc123'
        })
      })
    )
  })

  it('createBranch POSTs the name and the branch it copies', async () => {
    const api = new API()
    api.repoInstallationMap = { 'acme/lark': '42' }
    fetchMock.mockResolvedValue(jsonResponse(201, { name: 'topic' }))

    await expect(api.createBranch('acme/lark', 'topic', 'main')).resolves.toEqual({
      name: 'topic'
    })
    expect(fetchMock).toHaveBeenCalledWith(
      'http://api.test/github/installation/42/acme%2Flark/branches',
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        body: JSON.stringify({ name: 'topic', from: 'main' })
      })
    )
  })

  it('fetchFirmwareBuild GETs the branch build and firmwareDownloadUrl stays same-origin', async () => {
    const api = new API()
    api.repoInstallationMap = { 'acme/keymap': '42' }
    const body = {
      status: 'success',
      sha: 'abcdef1234567890',
      shortSha: 'abcdef1',
      at: '2026-09-29T11:40:00.000Z',
      htmlUrl: 'https://github.com/acme/keymap/actions/runs/7',
      artifactId: 2,
      artifactName: 'firmware',
      detail: null
    }
    fetchMock.mockResolvedValue(jsonResponse(200, body))

    await expect(api.fetchFirmwareBuild('acme/keymap', 'main')).resolves.toEqual(body)
    expect(fetchMock).toHaveBeenCalledWith(
      'http://api.test/github/builds/42/acme%2Fkeymap?branch=main',
      expect.objectContaining({ credentials: 'include' })
    )
    expect(api.firmwareDownloadUrl('acme/keymap', 2, 'firmware')).toBe(
      'http://api.test/github/builds/42/acme%2Fkeymap/artifact/2?name=firmware'
    )
  })

  it('logout still clears session state when POST fails without emitting', async () => {
    const api = new API()
    const onAuthFailed = vi.fn()
    api.on('authentication-failed', onAuthFailed)
    api.authorized = true
    api.login = 'octocat'
    api.installations = [{ id: 1 }]
    api.repositories = [{ id: 1, full_name: 'acme/lark' }]
    api.repoInstallationMap = { 'acme/lark': '42' }
    fetchMock.mockResolvedValue(jsonResponse(401, { error: 'unauthorized' }))

    await api.logout()

    expect(api.authorized).toBe(false)
    expect(api.login).toBeNull()
    expect(api.installations).toBeNull()
    expect(api.repositories).toBeNull()
    expect(api.repoInstallationMap).toBeNull()
    expect(onAuthFailed).not.toHaveBeenCalled()
  })
})

const CONTRACT_PATH = path.resolve(process.cwd(), '../../contracts/github-requests.json')
const UPDATE_CONTRACT = process.env.UPDATE_CONTRACT === '1'
const CONTRACT_REPO = 'acme/lark'
const CONTRACT_BRANCH = 'feature/x#1'
const CONTRACT_INSTALLATION = '42'
const CONTRACT_LAYOUT = [{ x: 0, y: 0 }]
const CONTRACT_KEYMAP = { layers: [['&kp A']] }

type GithubRequestContract = {
  name: string
  method: string
  url: string
  body?: unknown
}

function recordedFetch(name: string, fetchMock: ReturnType<typeof vi.fn>): GithubRequestContract {
  expect(fetchMock).toHaveBeenCalledTimes(1)
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
  const method = String(init?.method ?? 'GET').toUpperCase()
  const entry: GithubRequestContract = { name, method, url }
  if (typeof init?.body === 'string' && init.body.length > 0) {
    entry.body = JSON.parse(init.body)
  }
  fetchMock.mockClear()
  return entry
}

describe('GitHub request contract', () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    localStorage.clear()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it('captures client requests that match contracts/github-requests.json', async () => {
    const api = new API()
    api.repoInstallationMap = { [CONTRACT_REPO]: CONTRACT_INSTALLATION }
    const captured: GithubRequestContract[] = []

    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, {
        login: 'octocat',
        installations: [{ id: 42 }],
        repositories: [{ id: 1, full_name: CONTRACT_REPO }],
        repoInstallationMap: { [CONTRACT_REPO]: CONTRACT_INSTALLATION }
      })
    )
    await api.init()
    captured.push(recordedFetch('init', fetchMock))

    fetchMock.mockResolvedValueOnce(jsonResponse(200, []))
    await api.fetchRepoBranches({ id: 1, full_name: CONTRACT_REPO })
    captured.push(recordedFetch('fetchRepoBranches', fetchMock))

    fetchMock.mockResolvedValueOnce(jsonResponse(201, { name: CONTRACT_BRANCH }))
    await api.createBranch(CONTRACT_REPO, CONTRACT_BRANCH, 'main')
    captured.push(recordedFetch('createBranch', fetchMock))

    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, {
        info: { layouts: { default: { layout: CONTRACT_LAYOUT } } },
        keymap: CONTRACT_KEYMAP,
        hostSnapshot: null,
        keymapPath: 'config/lark.keymap',
        headSha: 'abc123'
      })
    )
    await api.fetchLayoutAndKeymap(CONTRACT_REPO, CONTRACT_BRANCH, { keymapPath: 'config/lark.keymap' })
    captured.push(recordedFetch('fetchLayoutAndKeymap', fetchMock))

    fetchMock.mockResolvedValueOnce(jsonResponse(200, { ok: true }))
    await api.commitChanges(CONTRACT_REPO, CONTRACT_BRANCH, CONTRACT_LAYOUT, CONTRACT_KEYMAP, null, null, null, { keymapPath: 'config/lark.keymap' })
    captured.push(recordedFetch('commitChanges', fetchMock))

    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, {
        status: 'none',
        sha: null,
        shortSha: null,
        at: null,
        htmlUrl: null,
        artifactId: null,
        artifactName: null,
        detail: null
      })
    )
    await api.fetchFirmwareBuild(CONTRACT_REPO, CONTRACT_BRANCH)
    captured.push(recordedFetch('fetchFirmwareBuild', fetchMock))

    captured.push({
      name: 'firmwareDownloadUrl',
      method: 'GET',
      url: api.firmwareDownloadUrl(CONTRACT_REPO, 7, 'firmware')
    })

    if (UPDATE_CONTRACT) {
      mkdirSync(path.dirname(CONTRACT_PATH), { recursive: true })
      writeFileSync(CONTRACT_PATH, `${JSON.stringify(captured, null, 2)}\n`)
    }
    if (!existsSync(CONTRACT_PATH)) {
      throw new Error('Missing contracts/github-requests.json; run with UPDATE_CONTRACT=1')
    }
    const expected = JSON.parse(readFileSync(CONTRACT_PATH, 'utf8')) as GithubRequestContract[]
    expect(captured).toEqual(expected)
  })
})

