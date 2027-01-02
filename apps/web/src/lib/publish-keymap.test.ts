import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addHostLanguage,
  assignHostLanguageLayout,
  getSharpMipDisplayCatalog, parseDtsKeymap, parseKeymap,
  type ParsedKeymap
} from '@keymap-editor/keymap-core'
import {
  buildDraftIdentity,
  deleteStoredDraft,
  loadStoredDraft
} from './draft-storage'
import { editor } from './editor.svelte.js'
import type { KeyboardFilesResult } from './github/api.svelte.js'
import { stageDisplayCombination } from './display-combinations'
import { publishKeymap } from './publish-keymap'

type PublishReload = Pick<KeyboardFilesResult, 'keymap'> &
  Partial<Pick<KeyboardFilesResult, 'layout'>>

function km(code: string, keyboard = 'lark'): ParsedKeymap {
  return {
    keyboard,
    layer_names: ['default'],
    layers: [[{ value: '&kp', params: [{ value: code, params: [] }] }]]
  }
}

function deferred<T = unknown>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const layout = [{ x: 0, y: 0, row: 0, col: 0 }]

function keyCode(keymap: ParsedKeymap | null | undefined): string {
  return keymap!.layers[0][0].params[0].value as string
}

describe('publishKeymap', () => {
  beforeEach(async () => {
    editor.resetForTests()
    const identity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })
    if (identity) await deleteStoredDraft(identity)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    editor.resetForTests()
  })

  it('publishes board settings independently of display support and clears staging on reload', async () => {
    const keymap = km('A')
    const keymapPath = 'config/a.keymap'
    const displayConfig = { supported: false, confPath: 'config/a.conf', board: { lines: [], defaults: [] } }
    await editor.selectKeyboard({
      source: 'github', github: { repository: 'owner/config', branch: 'main', headSha: 'old', keymapPath },
      displayConfig, layout, keymap
    })
    const board = { CONFIG_ZMK_IDLE_TIMEOUT: 80000 }
    editor.stageBoard(board)
    expect(editor.isPublishDirty).toBe(true)
    const write = vi.fn().mockResolvedValue({})
    expect(await publishKeymap(editor, { write, reload: async () => ({ keymap, displayConfig, keymapPath }) })).toBe(true)
    expect(write.mock.calls[0][1]).toEqual({ confPath: displayConfig.confPath, board })
    expect(editor.stagedBoard).toBeNull()
  })

  it('reports the board validation error and keeps the failed patch for review', async () => {
    await editor.selectKeyboard({
      source: 'github', github: { repository: 'owner/config', branch: 'main', headSha: 'old', keymapPath: 'config/a.keymap' },
      displayConfig: { supported: false, confPath: 'config/a.conf', board: { lines: [], defaults: [] } },
      layout, keymap: km('A')
    })
    editor.stagedBoard = { CONFIG_ZMK_KEYBOARD_NAME: 'Клавиатура Софле' }
    const write = vi.fn()
    expect(await publishKeymap(editor, { write, reload: vi.fn() })).toBe(false)
    expect(write).not.toHaveBeenCalled()
    expect(editor.saveNotice?.messages.join(' ')).toContain('16 UTF-8 bytes')
    expect(editor.stagedBoard).not.toBeNull()
  })

  it('retains a failed display patch for retry and clears it on a keyboard switch or logout', async () => {
    const selection = {
      source: 'github' as const,
      github: { repository: 'owner/display', branch: 'main', headSha: 's', keymapPath: 'config/a.keymap' },
      displayConfig: { supported: true, driver: 'sharp_mip', confPath: 'config/a.conf' },
      layout, keymap: km('A')
    }
    const staged = stageDisplayCombination(getSharpMipDisplayCatalog(), {
      peripheralPresetId: 'anim_urchin_loop', durationMs: 12000, rotate180: false
    })
    await editor.selectKeyboard(selection)
    editor.stageDisplayConfig(staged)
    const write = vi.fn().mockRejectedValue(new Error('failed'))
    expect(await publishKeymap(editor, { write, reload: vi.fn() })).toBe(false)
    expect(write.mock.calls[0][1]).toEqual({
      confPath: 'config/a.conf', presetId: 'anim_urchin_loop', durationMs: 12000, rotate180: false
    })
    expect(editor.stagedDisplayConfig).toEqual(staged)
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
    vi.stubGlobal('confirm', confirm)
    await editor.selectKeyboard({ source: 'local', layout, keymap: km('B') })
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/staged display/i))
    expect(editor.source).toBe('github')
    expect(editor.stagedDisplayConfig).toBe(staged)
    await editor.selectKeyboard({ source: 'local', layout, keymap: km('B') })
    expect(editor.source).toBe('local')
    expect(editor.stagedDisplayConfig).toBeNull()
    expect(editor.declaredDisplay).toBeNull()
    await editor.selectKeyboard(selection)
    editor.stageDisplayConfig(staged)
    editor.clearLoadedKeymap()
    expect(editor.stagedDisplayConfig).toBeNull()
    expect(editor.displayConfig).toBeNull()
  })

  it.each([
    {
      peripheralPresetId: null,
      expectedPatch: { presetId: 'central_bongo_cat', inverted: true }
    },
    {
      peripheralPresetId: 'anim_urchin_loop',
      expectedPatch: {
        presetId: 'anim_urchin_loop', centralPresetId: 'central_bongo_cat', inverted: true, durationMs: 12000
      }
    }
  ])('publishes the staged central preset with peripheral selection $peripheralPresetId', async ({
    peripheralPresetId, expectedPatch
  }) => {
    const keymap = km('A')
    const keymapPath = 'config/a.keymap'
    const displayConfig = { supported: true, driver: 'sharp_mip', confPath: 'config/a.conf' }
    await editor.selectKeyboard({
      source: 'github', github: { repository: 'owner/display', branch: 'main', headSha: 'old', keymapPath },
      displayConfig, layout, keymap
    })
    const staged = stageDisplayCombination(getSharpMipDisplayCatalog(), {
      centralPresetId: 'central_bongo_cat', peripheralPresetId, inverted: true, durationMs: 12000
    })
    editor.stageDisplayConfig(staged)
    const refreshedDisplay = { ...displayConfig, confLines: staged.lines }
    const write = vi.fn().mockResolvedValue({})
    const reload = vi.fn().mockResolvedValue({ keymap, keymapPath, headSha: 'new', displayConfig: refreshedDisplay })

    await expect(publishKeymap(editor, { write, reload })).resolves.toBe(true)
    expect(write).toHaveBeenCalledOnce()
    expect(write).toHaveBeenCalledWith(keymap, { confPath: displayConfig.confPath, ...expectedPatch })
    expect(reload).toHaveBeenCalledOnce()
    expect(editor.githubMeta?.headSha).toBe('new')
    expect(editor.displayConfig).toEqual(refreshedDisplay)
    expect(editor.stagedDisplayConfig).toBeNull()
    expect(editor.isPublishDirty).toBe(false)
  })

  it('publishes standalone central style + Raw HID telemetry and combined peripheral + central selections', async () => {
    const keymap = km('A')
    const keymapPath = 'config/a.keymap'
    const displayConfig = { supported: true, driver: 'sharp_mip', confPath: 'config/a.conf' }
    await editor.selectKeyboard({
      source: 'github', github: { repository: 'owner/display', branch: 'main', headSha: 'old', keymapPath },
      displayConfig, layout, keymap
    })

    const standalone = stageDisplayCombination(getSharpMipDisplayCatalog(), {
      centralStyle: {
        styleId: 'default',
        explicit: true,
        addonIds: ['raw_hid_telemetry'],
        optionValues: { CONFIG_SHARP_MIP_CENTRAL_RAW_HID_LAYOUTS: 'EN,DE' }
      },
      inverted: true
    })
    editor.stageDisplayConfig(standalone)
    const write = vi.fn().mockResolvedValue({})
    const reload = vi.fn().mockResolvedValue({
      keymap, keymapPath, headSha: 'new-1', displayConfig: { ...displayConfig, confLines: standalone.lines }
    })

    await expect(publishKeymap(editor, { write, reload })).resolves.toBe(true)
    expect(write).toHaveBeenCalledWith(keymap, {
      confPath: displayConfig.confPath,
      centralStyleId: 'default',
      centralAddonIds: ['raw_hid_telemetry'],
      centralAddonOptions: { layouts: 'EN,DE' },
      inverted: true
    })
    expect(editor.stagedDisplayConfig).toBeNull()

    const combined = stageDisplayCombination(getSharpMipDisplayCatalog(), {
      peripheralPresetId: 'static_mountain',
      centralStyle: {
        styleId: 'compact',
        explicit: true,
        addonIds: ['raw_hid_telemetry'],
        optionValues: {}
      }
    })
    editor.stageDisplayConfig(combined)
    write.mockClear()
    reload.mockResolvedValueOnce({
      keymap, keymapPath, headSha: 'new-2', displayConfig: { ...displayConfig, confLines: combined.lines }
    })
    await expect(publishKeymap(editor, { write, reload })).resolves.toBe(true)
    expect(write).toHaveBeenCalledWith(keymap, {
      confPath: displayConfig.confPath,
      presetId: 'static_mountain',
      centralStyleId: 'compact',
      centralAddonIds: ['raw_hid_telemetry']
    })
  })

  it.each([
    { peripheralPresetId: 'slideshow_hammerbeam' },
    { centralPresetId: 'static_balloon' },
    { centralPresetId: null, peripheralPresetId: null }
  ])('rejects invalid staged display selections before a GitHub write %o', async invalid => {
    await editor.selectKeyboard({
      source: 'github', github: { repository: 'owner/display', branch: 'main' },
      displayConfig: { supported: true, driver: 'sharp_mip', confPath: 'config/a.conf' },
      layout, keymap: km('A')
    })
    const staged = {
      ...stageDisplayCombination(getSharpMipDisplayCatalog(), { centralPresetId: 'central_bongo_cat' }),
      ...invalid
    }
    editor.stageDisplayConfig(staged)
    const write = vi.fn()
    const reload = vi.fn()

    await expect(publishKeymap(editor, { write, reload })).resolves.toBe(false)
    expect(write).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
    expect(editor.stagedDisplayConfig).toBe(staged)
  })

  it.each([null, 'anim_urchin_loop'])('blocks Bongo Cat publishing under Strata with peripheral %s', async peripheralPresetId => {
    await editor.selectKeyboard({
      source: 'github', github: { repository: 'owner/display', branch: 'main' },
      displayConfig: {
        supported: true, driver: 'sharp_mip', confPath: 'config/a.conf',
        confLines: ['CONFIG_SHARP_MIP_CENTRAL_STYLE_STRATA=y']
      },
      layout, keymap: km('A')
    })
    const staged = stageDisplayCombination(getSharpMipDisplayCatalog(), {
      centralPresetId: 'central_bongo_cat', peripheralPresetId
    })
    editor.stageDisplayConfig(staged)
    const write = vi.fn()
    const reload = vi.fn()

    await expect(publishKeymap(editor, { write, reload })).resolves.toBe(false)
    expect(write).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
    expect(editor.stagedDisplayConfig).toBe(staged)
    expect(editor.saveNotice?.messages).toEqual([
      'Bongo Cat requires Keebart Mod or CONFIG_SHARP_MIP_CENTRAL_RUNTIME_SWITCH=y.'
    ])
  })

  it('allows Bongo Cat with a staged Compact style only when runtime switching is enabled in the conf', async () => {
    const keymap = km('A')
    const keymapPath = 'config/a.keymap'
    const staged = stageDisplayCombination(getSharpMipDisplayCatalog(), {
      centralPresetId: 'central_bongo_cat',
      centralStyle: { styleId: 'compact', explicit: true, addonIds: [], optionValues: {} }
    })

    await editor.selectKeyboard({
      source: 'github', github: { repository: 'owner/display', branch: 'main', headSha: 'old', keymapPath },
      displayConfig: { supported: true, driver: 'sharp_mip', confPath: 'config/a.conf', confLines: [] },
      layout, keymap
    })
    editor.stageDisplayConfig(staged)
    const blockedWrite = vi.fn()
    await expect(publishKeymap(editor, { write: blockedWrite, reload: vi.fn() })).resolves.toBe(false)
    expect(blockedWrite).not.toHaveBeenCalled()
    expect(editor.saveNotice?.messages).toEqual([
      'Bongo Cat requires Keebart Mod or CONFIG_SHARP_MIP_CENTRAL_RUNTIME_SWITCH=y.'
    ])

    editor.resetForTests()
    await editor.selectKeyboard({
      source: 'github', github: { repository: 'owner/display', branch: 'main', headSha: 'old', keymapPath },
      displayConfig: {
        supported: true, driver: 'sharp_mip', confPath: 'config/a.conf',
        confLines: ['CONFIG_SHARP_MIP_CENTRAL_RUNTIME_SWITCH=y']
      },
      layout, keymap
    })
    editor.stageDisplayConfig(staged)
    const allowedWrite = vi.fn().mockResolvedValue({})
    const reload = vi.fn().mockResolvedValue({ keymap, keymapPath, headSha: 'new' })
    await expect(publishKeymap(editor, { write: allowedWrite, reload })).resolves.toBe(true)
    expect(allowedWrite).toHaveBeenCalledOnce()
  })

  it('publishes the explicit Bongo Cat clear when switching to Compact', async () => {
    const keymap = km('A')
    const keymapPath = 'config/a.keymap'
    const confLines = ['CONFIG_SHARP_MIP_CENTRAL_BONGO_CAT=y']
    const staged = stageDisplayCombination(getSharpMipDisplayCatalog(), {
      previousLines: confLines,
      centralStyle: { styleId: 'compact', explicit: true, addonIds: [], optionValues: {} }
    })
    await editor.selectKeyboard({
      source: 'github', github: { repository: 'owner/display', branch: 'main', headSha: 'old', keymapPath },
      displayConfig: { supported: true, driver: 'sharp_mip', confPath: 'config/a.conf', confLines },
      layout, keymap
    })
    editor.stageDisplayConfig(staged)
    const write = vi.fn().mockResolvedValue({})
    const reload = vi.fn().mockResolvedValue({ keymap, keymapPath, headSha: 'new' })
    await expect(publishKeymap(editor, { write, reload })).resolves.toBe(true)
    expect(write).toHaveBeenCalledWith(keymap, {
      confPath: 'config/a.conf', centralStyleId: 'compact', bongoCat: false
    })
  })

  it('ignores a stale reload after switching to another keyboard', async () => {
    await editor.selectKeyboard({
      source: 'local',
      layout,
      keymap: km('A')
    })
    editor.updateKeymap(km('M'))

    const write = deferred()
    const reload = deferred<PublishReload>()
    const writeFn = vi.fn(() => write.promise)
    const reloadFn = vi.fn(() => reload.promise)

    const published = publishKeymap(editor, {
      write: writeFn,
      reload: reloadFn
    })

    write.resolve({})
    await vi.waitFor(() => expect(reloadFn).toHaveBeenCalled())

    await editor.selectKeyboard({
      source: 'local',
      layout,
      keymap: km('A', 'other')
    })
    editor.updateKeymap(km('X', 'other'))

    reload.resolve({ keymap: km('M') })

    await expect(published).resolves.toBe(false)
    expect(editor.draftKeymap!.keyboard).toBe('other')
    expect(keyCode(editor.draftKeymap)).toBe('X')
    expect(editor.saveNotice).toBeNull()
  })

  it('ignores a stale reload after switching GitHub branch', async () => {
    await editor.selectKeyboard({
      source: 'github',
      github: { repository: 'owner/repo', branch: 'main' },
      layout,
      keymap: km('A')
    })
    editor.updateKeymap(km('M'))

    const write = deferred()
    const reload = deferred<PublishReload>()
    const writeFn = vi.fn(() => write.promise)
    const reloadFn = vi.fn(() => reload.promise)

    const published = publishKeymap(editor, {
      write: writeFn,
      reload: reloadFn
    })

    write.resolve({})
    await vi.waitFor(() => expect(reloadFn).toHaveBeenCalled())

    await editor.selectKeyboard({
      source: 'github',
      github: { repository: 'owner/repo', branch: 'dev' },
      layout,
      keymap: km('A')
    })
    editor.updateKeymap(km('X'))

    reload.resolve({ keymap: km('M') })

    await expect(published).resolves.toBe(false)
    expect(editor.githubMeta?.branch).toBe('dev')
    expect(keyCode(editor.draftKeymap)).toBe('X')
    expect(editor.saveNotice).toBeNull()
  })

  it('keeps the dirty draft when reload throws after a successful write', async () => {
    await editor.selectKeyboard({
      source: 'local',
      layout,
      keymap: km('A')
    })
    editor.updateKeymap(km('M'))

    const write = deferred()
    const reload = deferred<PublishReload>()
    const published = publishKeymap(editor, {
      write: () => write.promise,
      reload: () => reload.promise
    })

    write.resolve({})
    await Promise.resolve()
    reload.reject(new Error('disk gone'))

    await expect(published).resolves.toBe(false)
    expect(editor.isDirty).toBe(true)
    expect(keyCode(editor.draftKeymap)).toBe('M')
    expect(editor.saveNotice?.kind).toBe('error')
    expect(editor.saveNotice?.messages[0]).toMatch(/reloading from disk failed/)
  })

  it('shows a reload notice when GitHub reports the branch moved', async () => {
    await editor.selectKeyboard({
      source: 'github',
      github: { repository: 'owner/repo', branch: 'main', headSha: 'old' },
      layout,
      keymap: km('A')
    })
    editor.updateKeymap(km('M'))

    await expect(
      publishKeymap(editor, {
        write: () =>
          Promise.reject({
            response: {
              status: 409,
              data: { name: 'StaleRepoBase', errors: ['Branch changed on GitHub — reload'] }
            }
          }),
        reload: vi.fn()
      })
    ).resolves.toBe(false)

    expect(editor.saveNotice?.kind).toBe('error')
    expect(editor.saveNotice?.messages).toEqual(['Branch changed on GitHub — reload'])
  })

  it.each(['local', 'github'] as const)('uses the refreshed %s source and definitions after publication', async source => {
    const code = '/ { behaviors { repeat: stable { compatible = "zmk,behavior-key-repeat"; #binding-cells = <0>; }; }; keymap { compatible = "zmk,keymap"; base { bindings = <&kp M>; }; }; };'
    const keymap = parseKeymap(parseDtsKeymap(code, { keyboard: 'lark' }))
    const github = { repository: 'owner/config', branch: 'main', headSha: 'old' }
    await editor.selectKeyboard(source === 'github'
      ? { source, github, layout, keymap: km('A') }
      : { source, layout, keymap: km('A') })
    editor.updateKeymap(km('M'))
    const layoutDiscoveryInput = { explicit: true, sourceRevision: 'new', sourceId: 'owner/config', code }
    expect(await publishKeymap(editor, {
      write: async () => ({}),
      reload: async () => source === 'github'
        ? { keymap, headSha: 'new', layoutDiscoveryInput }
        : { keymap, originalSource: code }
    })).toBe(true)
    expect(editor._baselineClipboardSource).toBe(code)
    expect(editor.layerOperationSnapshot?.source).toBe(code)
    expect(editor.layerOperationSnapshot?.sourceModel.behaviorSourceFingerprint).toBe(keymap.behaviorSourceFingerprint)
    expect(editor.draftKeymap?.behaviorDefinitions?.[0].nodeName).toBe('stable')
    expect(editor.isFirmwareDirty()).toBe(false)
  })

  it('stores the reloaded GitHub head sha after a successful commit', async () => {
    await editor.selectKeyboard({
      source: 'github',
      github: { repository: 'owner/repo', branch: 'main', headSha: 'old' },
      layout,
      keymap: km('A')
    })
    editor.updateKeymap(km('M'))

    await expect(
      publishKeymap(editor, {
        write: () => Promise.resolve({}),
        reload: () =>
          Promise.resolve({
            keymap: km('M'),
            layout,
            headSha: 'new-sha'
          })
      })
    ).resolves.toBe(true)

    expect(editor.githubMeta?.headSha).toBe('new-sha')
  })

  it('surfaces write errors and never reloads', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

    await editor.selectKeyboard({
      source: 'local',
      layout,
      keymap: km('A')
    })
    editor.updateKeymap(km('M'))

    const write = vi.fn(() =>
      Promise.reject({ response: { data: { errors: ['boom'] } } })
    )
    const reload = vi.fn()

    await expect(
      publishKeymap(editor, { write, reload })
    ).resolves.toBe(false)

    expect(editor.isDirty).toBe(true)
    expect(editor.saveNotice?.messages).toEqual(['boom'])
    expect(reload).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(400)
    const identity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })!
    expect(await loadStoredDraft(identity)).not.toBeNull()
  })

  it('rejects a second publish while the first is awaiting write', async () => {
    await editor.selectKeyboard({
      source: 'local',
      layout,
      keymap: km('A')
    })
    editor.updateKeymap(km('M'))

    const write = deferred()
    const reload = deferred<PublishReload>()
    const writeFn = vi.fn(() => write.promise)
    const reloadFn = vi.fn(() => reload.promise)
    const handlers = { write: writeFn, reload: reloadFn }

    const first = publishKeymap(editor, handlers)
    await expect(publishKeymap(editor, handlers)).resolves.toBe(false)
    expect(writeFn).toHaveBeenCalledTimes(1)

    write.resolve({})
    reload.resolve({ keymap: km('M') })
    await expect(first).resolves.toBe(true)
    expect(editor.saving).toBe(false)
  })

  it('does not release a newer publish lock when an old session completes', async () => {
    await editor.selectKeyboard({ source: 'local', layout, keymap: km('A') })
    editor.updateKeymap(km('M'))
    const oldWrite = deferred()
    const oldPublish = publishKeymap(editor, {
      write: () => oldWrite.promise,
      reload: async () => ({ keymap: km('M') })
    })
    await editor.selectKeyboard({ source: 'local', layout, keymap: km('A', 'other') })
    editor.updateKeymap(km('X', 'other'))
    const newWrite = deferred()
    const newPublish = publishKeymap(editor, {
      write: () => newWrite.promise,
      reload: async () => ({ keymap: km('X', 'other') })
    })
    expect(editor.saving).toBe(true)
    oldWrite.resolve({})
    expect(await oldPublish).toBe(false)
    const savingWhileNewWritePending = editor.saving
    newWrite.resolve({})
    expect(await newPublish).toBe(true)
    expect(savingWhileNewWritePending).toBe(true)
    expect(editor.saving).toBe(false)
  })

  it('does not write when the draft is clean', async () => {
    await editor.selectKeyboard({
      source: 'local',
      layout,
      keymap: km('A')
    })

    const write = vi.fn()
    const reload = vi.fn()
    await expect(
      publishKeymap(editor, { write, reload })
    ).resolves.toBe(false)
    expect(write).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
  })

  it('keeps ZMK edits made while write is in flight', async () => {
    await editor.selectKeyboard({
      source: 'local',
      layout,
      keymap: km('A')
    })
    editor.updateKeymap(km('M'))

    const write = deferred()
    const reload = deferred<PublishReload>()
    const writeFn = vi.fn(() => write.promise)
    const published = publishKeymap(editor, {
      write: writeFn,
      reload: () => reload.promise
    })

    editor.updateKeymap(km('X'))
    write.resolve({})
    reload.resolve({ keymap: km('M'), layout })

    await expect(published).resolves.toBe(true)
    expect(editor.isDirty).toBe(true)
    expect(keyCode(editor.draftKeymap)).toBe('X')
    expect(keyCode(editor.baselineKeymap)).toBe('M')
    expect(writeFn).toHaveBeenCalledWith(
      expect.objectContaining({
        layers: km('M').layers
      })
    )
  })

  it('does not revert committed layout promotions when discarding after publish', async () => {
    const loadedLayout = [
      { x: 0, y: 0, row: 0, col: 0, absent: true, label: '0,0' },
      { x: 1, y: 0, row: 0, col: 1, label: '0,1' }
    ]
    const committedLayout = [
      { x: 0, y: 0, row: 0, col: 0, label: '0,0' },
      { x: 1, y: 0, row: 0, col: 1, label: '0,1' }
    ]
    const loadedKeymap: ParsedKeymap = {
      keyboard: 'lark',
      layer_names: ['default'],
      layers: [[
        { value: '&none', params: [] },
        { value: '&kp', params: [{ value: 'A', params: [] }] }
      ]]
    }
    const committedKeymap: ParsedKeymap = {
      keyboard: 'lark',
      layer_names: ['default'],
      layers: [[
        { value: '&kp', params: [{ value: 'Q', params: [] }] },
        { value: '&kp', params: [{ value: 'A', params: [] }] }
      ]]
    }

    await editor.selectKeyboard({
      source: 'local',
      layout: loadedLayout,
      keymap: loadedKeymap
    })
    editor.schemeMode = true
    editor.promoteAbsentKey(0, { value: '&kp', params: [{ value: 'Q', params: [] }] })
    editor.updateKeymap(committedKeymap)
    expect(editor.layout?.[0]?.absent).toBeUndefined()

    await expect(
      publishKeymap(editor, {
        write: () => Promise.resolve({}),
        reload: () =>
          Promise.resolve({ keymap: committedKeymap, layout: committedLayout })
      })
    ).resolves.toBe(true)

    expect(editor.isDirty).toBe(false)
    editor.updateKeymap({
      ...committedKeymap,
      layers: [[
        { value: '&kp', params: [{ value: 'Z', params: [] }] },
        { value: '&kp', params: [{ value: 'A', params: [] }] }
      ]]
    })
    await expect(editor.discardDraft()).resolves.toBe(true)
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('Q')
    expect(editor.layout?.[0]?.absent).toBeUndefined()
  })

  it('ignores a stale write error after switching keyboard', async () => {
    await editor.selectKeyboard({
      source: 'local',
      layout,
      keymap: km('A')
    })
    editor.updateKeymap(km('M'))

    const write = deferred()
    const published = publishKeymap(editor, {
      write: () => write.promise,
      reload: vi.fn()
    })

    await editor.selectKeyboard({
      source: 'local',
      layout,
      keymap: km('A', 'other')
    })
    editor.updateKeymap(km('X', 'other'))

    write.reject({ response: { data: { errors: ['boom'] } } })

    await expect(published).resolves.toBe(false)
    expect(editor.draftKeymap!.keyboard).toBe('other')
    expect(keyCode(editor.draftKeymap)).toBe('X')
    expect(editor.saveNotice).toBeNull()
  })

  it('keeps host-repo dirty for edits made while Commit is in flight', async () => {
    await editor.selectKeyboard({
      source: 'github',
      github: { repository: 'owner/repo', branch: 'main' },
      layout,
      keymap: km('A'),
      hostSnapshot: {
        version: 1,
        view: {
          columns: [
            {
              language: 'en',
              layoutId: 'system-us',
              visible: true,
              altGr: true,
              altGrShift: true
            }
          ],
          open: null
        },
        layouts: []
      }
    })
    editor.updateKeymap(km('M'))
    expect(editor.isHostRepoDirty).toBe(false)

    const write = deferred()
    const reload = deferred<PublishReload>()
    const published = publishKeymap(editor, {
      write: () => write.promise,
      reload: () => reload.promise
    })

    editor.hostLegend = assignHostLanguageLayout(
      addHostLanguage(editor.hostLegend, 'ru'),
      'ru',
      'system-ru-legacy'
    )
    expect(editor.isHostRepoDirty).toBe(true)

    write.resolve({})
    reload.resolve({ layout, keymap: km('M') })

    await expect(published).resolves.toBe(true)
    expect(editor.isDirty).toBe(false)
    expect(editor.isHostRepoDirty).toBe(true)
  })

  it('does not accept a host baseline when Commit omits an unsupported snapshot', async () => {
    await editor.selectKeyboard({
      source: 'github',
      github: { repository: 'owner/repo', branch: 'main', headSha: 'old' },
      layout,
      keymap: km('A'),
      hostSnapshot: null,
      hostSnapshotError: 'unsupported_version',
      warnings: ['host_snapshot_unsupported_version']
    })
    editor.updateKeymap(km('M'))
    expect(editor.buildCurrentHostKeymapSnapshot()).toBeNull()

    await expect(
      publishKeymap(editor, {
        write: () => Promise.resolve({}),
        reload: () =>
          Promise.resolve({
            keymap: km('M'),
            layout,
            headSha: 'new-sha'
          })
      })
    ).resolves.toBe(true)

    expect(editor.githubMeta?.headSha).toBe('new-sha')
    expect(editor.buildCurrentHostKeymapSnapshot()).toBeNull()
    expect(editor.saveNotice?.kind).toBe('warning')
    expect(editor.saveNotice?.messages[0]).toMatch(
      /newer host_keymap\/snapshot\.json than this editor can read/
    )
  })
})
