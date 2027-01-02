import { flushSync, mount, tick, unmount } from 'svelte'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addHostLanguage,
  getSharpMipDisplayCatalog,
  assignHostLanguageLayout,
  type ParsedKeymap
} from '@keymap-editor/keymap-core'
import * as simulator from './lib/sharp-mip-simulator'
import { stageDisplayCombination } from './lib/display-combinations'
import { loadClipboardBundle } from './lib/clipboard/load'
import * as draftStorage from './lib/draft-storage'
import { buildDraftIdentity, deleteStoredDraft } from './lib/draft-storage'
import { editor, type KeyboardSelection } from './lib/editor.svelte.js'
import { clearHostLayoutStore } from './lib/host-layout-store'
import * as hostStorage from './lib/host-layout-store'
import github from './lib/github/api.svelte.js'
import App from './App.svelte'

vi.mock('./lib/config', () => ({
  apiBaseUrl: '',
  githubAppName: 'test-app',
  enableGitHub: true,
  enableLocal: true,
  appVersion: '2.1.0-preview.2',
  appCommitSha: 'abc1234',
  releaseLabel: 'v2.1.0-preview.2 · abc1234'
}))

// happy-dom comment nodes are not `instanceof Comment`. Svelte skips empty
// comment anchors with that check; without it, Keyboard's wrapper style is
// applied to a text node and mount throws.
const happyComment = document.createComment('')
const CommentCtor = Object.getPrototypeOf(happyComment).constructor
if (!(happyComment instanceof Comment)) {
  Object.defineProperty(globalThis, 'Comment', {
    configurable: true,
    writable: true,
    value: CommentCtor
  })
}

const oneKeyLayout = [{ x: 0, y: 0, row: 0, col: 0 }]

function km(code: string, keyboard = 'lark'): ParsedKeymap {
  return {
    keyboard,
    layer_names: ['default'],
    layers: [[{ value: '&kp', params: [{ value: code, params: [] }] }]]
  }
}

function localSelection(
  code = 'A',
  keyboard = 'lark'
): KeyboardSelection {
  return {
    source: 'local',
    layout: oneKeyLayout,
    keymap: km(code, keyboard)
  }
}

function githubSelection(
  code = 'A',
  keyboard = 'lark',
  headSha = 'abc123'
): KeyboardSelection {
  return {
    source: 'github',
    github: { repository: 'owner/repo', branch: 'main', headSha },
    layout: oneKeyLayout,
    keymap: km(code, keyboard)
  }
}

async function clearDrafts() {
  const identities = [
    buildDraftIdentity({ source: 'local', keyboard: 'lark' }),
    buildDraftIdentity({ source: 'local', keyboard: 'other' }),
    buildDraftIdentity({ source: 'demo', keyboard: 'lark' }),
    buildDraftIdentity({ source: 'clipboard', keyboard: 'clipboard' }),
    buildDraftIdentity({
      source: 'github',
      repo: 'owner/repo',
      branch: 'main',
      keyboard: 'lark'
    })
  ]
  for (const identity of identities) {
    if (identity) await deleteStoredDraft(identity)
  }
}

function beforeUnloadEvent() {
  return new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent
}

function dispatchBeforeUnload() {
  const event = beforeUnloadEvent()
  window.dispatchEvent(event)
  return event
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const CLIPBOARD_SOURCE = `#include <behaviors.dtsi>
#include <dt-bindings/zmk/keys.h>

/ {
    keymap {
        compatible = "zmk,keymap";

        default_layer {
            bindings = <
                &kp A
            >;
        };
    };
};
`

function buttonMatching(root: ParentNode, pattern: RegExp) {
  return [...root.querySelectorAll('button')].find(button =>
    pattern.test(button.classList.contains('look-card') ? button.getAttribute('aria-label') ?? '' : button.textContent ?? '')
  )
}

function jsonResponse(data: unknown, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(data), {
      status,
      headers: { 'Content-Type': 'application/json' }
    })
  )
}

describe('App chrome', () => {
  let target: HTMLDivElement
  let view: ReturnType<typeof mount> | undefined
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(async () => {
    editor.resetForTests()
    await clearDrafts()
    // Idle GitHub source: no Demo auto-load, no Local fetch, no persisted repo.
    localStorage.clear()
    localStorage.setItem('selectedSource', 'github')

    fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/layout')) return jsonResponse(oneKeyLayout)
      if (url.includes('/keymap')) return jsonResponse(km('Z'))
      return jsonResponse({}, 404)
    })
    vi.stubGlobal('fetch', fetchMock)

    vi.spyOn(github, 'commitChanges').mockResolvedValue({ data: {} })
    vi.spyOn(github, 'fetchLayoutAndKeymap').mockResolvedValue({
      layout: oneKeyLayout,
      keymap: km('A'),
      hostSnapshot: null,
      warnings: [],
      headSha: 'abc123'
    })
    vi.spyOn(github, 'init').mockResolvedValue(undefined)
    vi.spyOn(github, 'fetchKeymaps').mockResolvedValue({ headSha: 's', candidates: [{ name: 'a.keymap', path: 'config/a.keymap' }] })
    github.initialized = true
    github.authorized = false
    github.repositories = null
    github.repoInstallationMap = null
    github.installations = null

    target = document.createElement('div')
    document.body.appendChild(target)
  })

  afterEach(async () => {
    if (view) {
      unmount(view)
      view = undefined
    }
    target?.remove()
    editor.resetForTests()
    github.initialized = false
    github.authorized = false
    github.repositories = null
    github.repoInstallationMap = null
    github.installations = null
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    await clearHostLayoutStore()
  })

  async function renderApp() {
    view = mount(App, { target })
    flushSync()
    await tick()
    await Promise.resolve()
    flushSync()
    await vi.waitFor(() => {
      expect(target.querySelector('.app-chrome')).not.toBeNull()
    })
    return view
  }

  async function loadKeyboard(selection: KeyboardSelection) {
    await editor.selectKeyboard(selection)
    flushSync()
    await tick()
    flushSync()
  }

  it.each([
    ['invalid', false], ['unsupported_version', false], ['incompatible', false],
    ['invalid', true], ['unsupported_version', true], ['incompatible', true]
  ] as const)('Commit tooltip distinguishes real host recovery (%s, discarded=%s)', async (error, discarded) => {
    await renderApp()
    await loadKeyboard({ source: 'github', github: { repository: 'owner/tooltip', branch: 'main', keymapPath: 'config/only.keymap', headSha: 's' }, layout: oneKeyLayout, keymap: km('A'), hostSnapshotError: error })
    if (discarded) {
      await editor.commitHostMap(addHostLanguage(editor.hostLegend, 'de'))
      vi.spyOn(window, 'confirm').mockReturnValue(true)
      expect(await editor.discardLocalHostEdits()).toBe(true)
    }
    flushSync()
    const commit = buttonMatching(target, /^\s*Commit\s*$/)!
    expect(commit.title).not.toMatch(/host edits/i)
    expect(commit.title).toMatch(/firmware only.*host snapshot and install-file writes are disabled/i)
    await editor.commitHostMap(addHostLanguage(editor.hostLegend, 'de'))
    flushSync()
    expect(commit.title).toMatch(/host edits cannot be saved to GitHub/)
  })

  it.each(['invalid', 'unsupported_version', 'incompatible'] as const)('renders clean %s load warnings without inventing host edits', async error => {
    await renderApp()
    await loadKeyboard({ source: 'github', github: { repository: 'owner/clean-notice', branch: 'main', keymapPath: 'config/only.keymap', headSha: 's' },
      layout: oneKeyLayout, keymap: km('A'), hostSnapshotError: error, warnings: [`host_snapshot_${error}`] })
    expect(editor.hasLocalHostRecovery).toBe(false)
    const notice = target.querySelector('.save-notice:not([aria-label])')
    expect(notice).not.toBeNull()
    expect(notice?.textContent).not.toMatch(/host (edits|changes) (are|remain)/i)
    expect(target.querySelector('[aria-label="Host publication status"]')?.textContent).toContain('Host snapshot and install-file writes are disabled.')
    await editor.commitHostMap(addHostLanguage(editor.hostLegend, 'de'))
    flushSync()
    expect(target.querySelector('[aria-label="Host publication status"]')?.textContent).toContain('Host edits are browser-local and unpublishable to GitHub. Commit cannot save them.')
  })

  it.each([
    ['invalid', false], ['unsupported_version', false], ['incompatible', false],
    ['invalid', true], ['unsupported_version', true], ['incompatible', true]
  ] as const)('does not invent host edits after firmware-only Commit (%s, discarded=%s)', async (error, discarded) => {
    await renderApp()
    const githubMeta = { repository: 'owner/commit-notice', branch: 'main', keymapPath: 'config/only.keymap', headSha: 's' }
    await loadKeyboard({ source: 'github', github: githubMeta,
      layout: oneKeyLayout, keymap: km('A'), hostSnapshotError: error, warnings: [`host_snapshot_${error}`] })
    if (discarded) {
      await editor.commitHostMap(addHostLanguage(editor.hostLegend, 'de'))
      vi.spyOn(window, 'confirm').mockReturnValue(true)
      expect(await editor.discardLocalHostEdits()).toBe(true)
    }
    editor.updateKeymap(km('Z'))
    vi.mocked(github.commitChanges).mockResolvedValue({ data: { hostWritesOmitted: true, hostSnapshotError: error, warnings: [`host_snapshot_${error}`] } })
    vi.mocked(github.fetchLayoutAndKeymap).mockResolvedValue({
      layout: oneKeyLayout, keymap: km('Z'), keymapPath: githubMeta.keymapPath,
      headSha: 't', hostSnapshot: null, hostSnapshotError: error, warnings: [`host_snapshot_${error}`]
    })
    flushSync()
    buttonMatching(target, /^\s*Commit\s*$/)!.click()
    await vi.waitFor(() => {
      expect(editor.saving).toBe(false)
      expect(editor.isDirty).toBe(false)
      expect(editor.githubMeta?.headSha).toBe('t')
    })
    flushSync()
    expect(github.commitChanges).toHaveBeenCalledWith(githubMeta.repository, 'main', oneKeyLayout, km('Z'), null, [], 's', expect.objectContaining({ keymapPath: githubMeta.keymapPath }))
    expect(editor.hasLocalHostRecovery).toBe(false)
    expect(target.querySelector('.save-notice:not([aria-label])')?.textContent).not.toMatch(/host (edits|changes) (are|remain)/i)
    expect(target.querySelector('[aria-label="Host publication status"]')?.textContent).toContain('Host snapshot and install-file writes are disabled.')
    expect(target.textContent).not.toContain('browser-local and unpublishable')
    await editor._draftWrites
    await deleteStoredDraft(editor.currentDraftIdentity()!)
  })

  it('uses one top-bar action for browser-local host and firmware changes', async () => {
    await renderApp()
    await loadKeyboard({ source: 'github', github: { repository: 'owner/recovery', branch: 'main', keymapPath: 'config/only.keymap', headSha: 's' },
      layout: oneKeyLayout, keymap: km('A', 'recovery'), hostSnapshotError: 'invalid' })
    expect(target.querySelector('[aria-label="Host publication status"]')?.textContent).toContain('Host snapshot and install-file writes are disabled.')
    expect(target.querySelector('[aria-label="Host publication status"]')?.textContent).not.toMatch(/Host (edits|changes) (are|remain)/)
    await editor.commitHostMap(addHostLanguage(editor.hostLegend, 'de'))
    flushSync()
    expect(target.textContent).toContain('Host edits are browser-local and unpublishable to GitHub. Commit cannot save them.')
    expect(target.querySelector('.publish-status')?.textContent).toContain('Browser-local')
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true)
    const discard = buttonMatching(target, /^Discard changes$/)
    expect(discard).toBeInstanceOf(HTMLButtonElement)
    expect(discard?.disabled).toBe(false)
    expect(discard?.closest('.chrome-draft')).not.toBeNull()
    expect(target.querySelector('.chrome-host')?.textContent).not.toContain('Discard')
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    discard!.click()
    await vi.waitFor(() => expect(confirm).toHaveBeenCalled())
    expect(editor.hasLocalHostRecovery).toBe(true)
    editor.updateKeymap(km('Z', 'recovery'))
    await editor.flushPendingPersist()
    const identity = editor.currentDraftIdentity()!
    flushSync()
    expect(target.textContent).toContain('Commit can save firmware only.')
    confirm.mockReturnValue(true)
    discard!.click()
    await vi.waitFor(() => expect(editor.hasLocalHostRecovery).toBe(false))
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(confirm.mock.lastCall?.[0]).toMatch(/unpublished firmware.*browser-local host/is)
    expect(editor.draftKeymap).toEqual(km('A', 'recovery'))
    expect(editor.isDirty).toBe(false)
    expect(await draftStorage.loadStoredDraft(identity)).toBeNull()
    flushSync()
    expect(discard?.disabled).toBe(true)
    expect(github.commitChanges).not.toHaveBeenCalled()
    expect(target.querySelector('[aria-label="Host publication status"]')?.textContent).not.toMatch(/Host (edits|changes) (are|remain)/)
  })

  it('renders reset and write limitations without claiming remaining host edits after confirmed discard', async () => {
    await renderApp()
    await loadKeyboard({ source: 'github', github: { repository: 'owner/discard-notice', branch: 'main', keymapPath: 'config/only.keymap', headSha: 's' },
      layout: oneKeyLayout, keymap: km('A'), hostSnapshotError: 'invalid' })
    await editor.commitHostMap(addHostLanguage(editor.hostLegend, 'de'))
    flushSync()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    buttonMatching(target, /^Discard changes$/)!.click()
    await vi.waitFor(() => expect(editor.hasLocalHostRecovery).toBe(false))
    expect(confirm).toHaveBeenCalledOnce()
    flushSync()

    const notice = target.querySelector('.save-notice:not([aria-label])')
    expect(notice).not.toBeNull()
    expect(notice?.textContent).not.toMatch(/Host (edits|changes) (are|remain)/i)
    expect(notice?.textContent).toContain('Local host edits discarded. System English is active.')
    expect(notice?.textContent).toContain('Host snapshot and install-file writes are disabled.')
  })

  it.each(['Restore draft', 'Discard changes'])('resolves kept firmware recovery with %s in the top bar', async action => {
    await renderApp()
    const selection: KeyboardSelection = {
      source: 'github', github: { repository: 'owner/top-recovery', branch: 'main', keymapPath: 'config/a.keymap', headSha: 's' },
      layout: oneKeyLayout, keymap: km('A')
    }
    await loadKeyboard(selection)
    editor.updateKeymap(km('Z'))
    await editor.flushPendingPersist()
    const identity = editor.currentDraftIdentity()!
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    try {
      editor.resetForTests()
      await loadKeyboard(selection)
      const topBar = target.querySelector('.chrome-draft')!
      expect(topBar.querySelector('.publish-status')?.textContent?.trim()).toBe('Recovery')
      expect(editor.isDirty).toBe(false)
      expect(buttonMatching(target, /^\s*Commit\s*$/)?.disabled).toBe(true)
      for (const label of ['Restore draft', 'Discard changes']) {
        const button = buttonMatching(target, new RegExp(`^${label}$`))!
        expect(topBar.contains(button)).toBe(true)
        expect(button.disabled).toBe(false)
      }

      confirm.mockClear().mockReturnValue(true)
      const active = buttonMatching(target, new RegExp(`^${action}$`))!
      active.focus()
      expect(document.activeElement).toBe(active)
      active.click()
      await vi.waitFor(() => expect(editor.hasPendingFirmwareRecovery).toBe(false))
      flushSync()
      await vi.waitFor(() => expect(document.activeElement).toBe(target.querySelector('.chrome-source .source-trigger')))
      const restore = action === 'Restore draft'
      expect(topBar.querySelector('.publish-status')?.textContent?.trim()).toBe(restore ? 'Changed' : 'Saved')
      expect(buttonMatching(target, /^Restore draft$/)).toBeUndefined()
      expect(editor.draftKeymap).toEqual(km(restore ? 'Z' : 'A'))
      expect(editor.isDirty).toBe(restore)
      expect(confirm).toHaveBeenCalledTimes(restore ? 0 : 1)
      if (restore) expect((await draftStorage.loadStoredDraft(identity))?.draftKeymap).toEqual(km('Z'))
      else expect(await draftStorage.loadStoredDraft(identity)).toBeNull()
      expect(github.commitChanges).not.toHaveBeenCalled()
    } finally {
      await deleteStoredDraft(identity)
    }
  })

  it.each(['keep stored', 'restore at load', 'restore from toolbar'])('requires a reload after discarding recovery based on an older GitHub head (%s)', async mode => {
    await renderApp()
    const selection = displaySelection()
    selection.github.repository = 'owner/stale-discard'
    await loadKeyboard(selection)
    editor.updateKeymap(km('Z'))
    await editor.flushPendingPersist()
    const identity = editor.currentDraftIdentity()!
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(mode === 'restore at load')
    try {
      editor.resetForTests()
      await loadKeyboard({
        ...selection, github: { ...selection.github, headSha: 'newer' }, keymap: km('B')
      })
      expect(editor.hasStaleGithubBaseline).toBe(true)
      expect(editor.githubMeta?.headSha).toBe(selection.github.headSha)
      if (mode === 'restore from toolbar') {
        buttonMatching(target, /^Restore draft$/)!.click()
        await vi.waitFor(() => expect(editor.hasPendingFirmwareRecovery).toBe(false))
        expect(editor.saveNotice?.recovery).toBe('stale-github-base')
      }

      confirm.mockClear().mockReturnValue(true)
      buttonMatching(target, /^Discard changes$/)!.click()
      await vi.waitFor(() => expect(target.querySelector('.publish-status')?.textContent?.trim()).toBe('Older revision'))
      expect(editor.hasPendingFirmwareRecovery).toBe(false)
      expect(editor.isDirty).toBe(false)
      expect(editor.saveNotice?.recovery).toBe('stale-github-base')
      expect(editor.statusText).toMatch(/older GitHub revision.*Reload/)
      expect(editor.displayUnavailableReason).toMatch(/older GitHub revision/)
      expect(editor.displayUnavailableReason).not.toMatch(/draft/)
      expect(await draftStorage.loadStoredDraft(identity)).toBeNull()

      vi.mocked(github.fetchLayoutAndKeymap).mockResolvedValueOnce({
        headSha: 'newer', keymapPath: selection.github.keymapPath, keymap: km('B'),
        layout: oneKeyLayout, hostSnapshot: null, warnings: [], displayConfig: selection.displayConfig
      })
      buttonMatching(target, /^Reload latest$/)!.click()
      await vi.waitFor(() => expect(target.querySelector('.publish-status')?.textContent?.trim()).toBe('Saved'))
      expect(editor.hasStaleGithubBaseline).toBe(false)
      expect(editor.githubMeta?.headSha).toBe('newer')
      expect(editor.draftKeymap).toEqual(km('B'))
      expect(editor.displayConfig).toEqual(selection.displayConfig)
      expect(buttonMatching(target, /^Reload latest$/)).toBeUndefined()
      expect(confirm).toHaveBeenCalledOnce()
      expect(github.commitChanges).not.toHaveBeenCalled()
    } finally {
      await deleteStoredDraft(identity)
    }
  })

  it('does not move source chrome or persisted source while omitted host recovery blocks a switch', async () => {
    await renderApp()
    await loadKeyboard({ source: 'github', github: { repository: 'owner/block', branch: 'main', keymapPath: 'config/a.keymap', headSha: 's' },
      layout: oneKeyLayout, keymap: km('A'), hostSnapshotError: 'invalid' })
    await editor.commitHostMap(addHostLanguage(editor.hostLegend, 'de'))
    ;(target.querySelector('[data-source="demo"]') as HTMLButtonElement).click()
    await tick()
    flushSync()
    expect(target.querySelector('[data-source="github"]')?.getAttribute('aria-checked')).toBe('true')
    expect(localStorage.getItem('selectedSource')).toBe('github')
    expect(editor.source).toBe('github')
  })

  it('awaits GitHub selection acceptance before remembering the Reload path through both picker callbacks', async () => {
    github.authorized = true
    github.repositories = [{ id: 11, full_name: 'owner/repo', default_branch: 'main' }]
    github.repoInstallationMap = { 'owner/repo': '1' }
    github.installations = [{ id: 1 }]
    vi.spyOn(github, 'fetchRepoBranches').mockResolvedValue([{ name: 'main' }])
    const response = {
      layout: oneKeyLayout, keymap: km('A'), hostSnapshot: null, warnings: [],
      headSha: 's', keymapPath: 'config/a.keymap', ownershipMode: 'scoped' as const
    }
    vi.mocked(github.fetchLayoutAndKeymap).mockResolvedValue(response)
    const pending = deferred<null>()
    const read = vi.spyOn(hostStorage, 'loadGithubHostCache').mockReturnValueOnce(pending.promise)
    await renderApp()
    await vi.waitFor(() => expect(read).toHaveBeenCalled())
    expect(editor.githubMeta).toBeNull()
    expect(buttonMatching(target, /^Reload$/)).toBeUndefined()

    pending.resolve(null)
    await vi.waitFor(() => {
      expect(editor.githubMeta?.keymapPath).toBe(response.keymapPath)
      expect(buttonMatching(target, /^Reload$/)).toBeInstanceOf(HTMLButtonElement)
    })
    buttonMatching(target, /^Reload$/)!.click()
    await vi.waitFor(() => expect(github.fetchLayoutAndKeymap).toHaveBeenLastCalledWith('owner/repo', 'main', {
      keymapPath: 'config/a.keymap', expectedMode: 'scoped'
    }))
  })

  it('labels USB settings separately from file saves and omits generic draft discard', async () => {
    await renderApp()
    await loadKeyboard({
      source: 'usb',
      layout: oneKeyLayout,
      keymap: { keyboard: 'USB', layer_names: ['Base'], layers: [[{ value: 7, params: [{ value: 4, params: [] }, { value: 0, params: [] }] }]] },
      usb: { deviceName: 'Test keyboard', isCurrent: () => true },
      studio: { layerIds: [9], behaviors: [], physicalLayouts: { activeLayoutIndex: 0, layouts: [] }, availableLayers: 1, maxLayerNameLength: 16 }
    })
    expect(target.querySelector('.publish-status')?.textContent?.trim()).toBe('USB settings')
    expect(target.querySelector('.publish-status')?.getAttribute('title')).toContain('not .keymap, host files, GitHub or Clipboard')
    expect(buttonMatching(target, /^(Write|Commit|Copy \.keymap)$/)).toBeUndefined()
    expect(target.querySelector('.discard-changes')).toBeNull()
  })

  it('shares a loaded keyboard width with the intro and clears it on unmount', async () => {
    target.id = 'app-root'
    const app = await renderApp()
    const width = () => target.style.getPropertyValue('--board-width')
    expect(width()).toBe('')
    await loadKeyboard(localSelection())
    const fit = target.querySelector<HTMLElement>('.keyboard-fit')!
    expect(parseFloat(width())).toBeGreaterThan(0)
    expect(width()).toBe(fit.style.width)
    await unmount(app)
    view = undefined
    expect(width()).toBe('')
  })

  it('clears the previous board width and lets the sensor dock use the column when all keys are absent', async () => {
    target.id = 'app-root'
    await renderApp()
    await loadKeyboard(localSelection())
    expect(parseFloat(target.style.getPropertyValue('--board-width'))).toBeGreaterThan(0)
    await loadKeyboard({
      source: 'local',
      layout: [{ ...oneKeyLayout[0], absent: true }],
      keymap: { ...km('A'), sensorBindings: [[{ value: '&trans', params: [] }]] }
    })
    expect(target.style.getPropertyValue('--board-width')).toBe('')
    expect(target.querySelector<HTMLElement>('.keyboard-fit')!.style.width).toBe('0px')
    const dock = target.querySelector<HTMLElement>('.encoder-bar')!
    expect(dock.style.getPropertyValue('--encoder-scale')).toBe('1')
    expect(dock.style.getPropertyValue('--fit-width')).toBe('100%')
  })

  it('keeps the Demo status in the editor header and symbol marks above the keys', async () => {
    target.id = 'app-root'
    const intro = document.createElement('main')
    intro.className = 'site-intro'
    target.appendChild(intro)
    await renderApp()
    const { layout, keymap } = localSelection()
    await loadKeyboard({ source: 'demo', layout, keymap })
    expect(intro.querySelector('.demo-status')).toBeNull()
    expect(target.querySelector('.chrome-lane .demo-status')?.textContent).toBe('Browser only')

    await editor.commitHostMap(addHostLanguage(editor.hostLegend, 'de'))
    editor.symbolAlignOn = true
    flushSync()
    const marks = target.querySelector('[aria-label="Symbol difference marks"]')
    expect(marks?.parentElement?.classList.contains('keyboard-stage')).toBe(true)
    expect(marks?.nextElementSibling?.classList.contains('keyboard-fit')).toBe(true)
    expect([...target.querySelectorAll('.host-pipeline .lang-flag')].map(el => el.textContent?.trim())).toEqual(['EN', 'DE'])
    expect(marks?.querySelector('.compared')?.textContent).toBe('EN ↔ DE')

    await loadKeyboard(localSelection())
    expect(target.querySelector('.demo-status')).toBeNull()
  })

  it('roves the Inspector tab stop and resets combo board selection', async () => {
    await renderApp()
    await loadKeyboard(localSelection())
    target.querySelector<HTMLButtonElement>('[data-tour="inspector-tool"]')!.click()
    flushSync()
    const active = () => target.querySelector<HTMLElement>('[role="tab"][aria-selected="true"][tabindex="0"]')!
    expect(active().textContent).toBe('Combos')
    target.querySelector<HTMLButtonElement>('.combo-head-actions button')!.click()
    flushSync(); await tick()
    const slot = target.querySelector<HTMLButtonElement>('.keyboard-canvas .layer-slot')!
    slot.click(); flushSync()
    expect(slot.getAttribute('aria-pressed')).toBe('true')
    expect(editor.draftKeymap?.combos?.[0]?.keyPositions).toEqual([0])
    active().focus()
    for (const [key, name] of [['ArrowLeft', 'Behaviors'], ['Home', 'Combos'], ['ArrowRight', 'Macros']]) {
      active().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
      flushSync()
      await tick()
      expect(active().textContent).toBe(name)
      expect(document.activeElement).toBe(active())
      expect(slot.getAttribute('aria-pressed')).toBe(name === 'Combos' ? 'true' : null)
      expect(editor.comboMode).toBe(name === 'Combos')
    }
  })

  it('switches between combo editing in the workspace and Scheme in Layer', async () => {
    await renderApp()
    await loadKeyboard(localSelection())
    const combos = target.querySelector<HTMLButtonElement>('[aria-label="Workspace panels"] [data-tour="inspector-tool"]')!
    expect(combos.getAttribute('aria-expanded')).toBe('false')
    combos.click()
    flushSync()
    expect(editor.comboMode).toBe(true)
    expect(combos.textContent).toContain('Inspector')
    expect(combos.getAttribute('aria-expanded')).toBe('true')
    const scheme = target.querySelector<HTMLButtonElement>('.layer-strip [aria-label="Show matrix scheme"]')!
    scheme.focus(); scheme.click()
    flushSync(); await tick()
    expect(document.activeElement).toBe(scheme)
    expect(editor.schemeMode).toBe(true)
    expect(editor.comboMode).toBe(false)
    expect(combos.getAttribute('aria-expanded')).toBe('false')
  })

  it('keeps short pipeline statuses and a stable Discard control', async () => {
    await renderApp()
    expect(target.querySelector('.chrome-host')).toBeNull()
    await loadKeyboard(localSelection())
    const lane = target.querySelector('.chrome-lane')
    expect(target.querySelectorAll('.chrome-lane')).toHaveLength(1)
    expect(lane?.querySelector('[aria-label="View"]')).toBeNull()
    expect(lane?.querySelector('.chrome-host')).toBeNull()
    const tools = target.querySelector('[role="region"][aria-label="Legend tools"]')
    expect(tools?.querySelector('.chrome-host[aria-label="What the OS types"] .host-pipeline')).toBeInstanceOf(HTMLElement)
    expect(tools?.querySelector('.host-legend-strip')).toBeInstanceOf(HTMLElement)
    expect(tools?.querySelector('.layer-strip [aria-label="Show matrix scheme"]')).toBeInstanceOf(HTMLButtonElement)
    const source = target.querySelector('.chrome-source')
    const statusEl = target.querySelector('.publish-status')
    expect(source).not.toBeNull()
    expect(statusEl).not.toBeNull()
    expect(
      (statusEl as HTMLElement).compareDocumentPosition(source as HTMLElement) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    const layer = '[role="region"][aria-label="Layer"]'
    expect(target.querySelector(`.app-top ${layer}`)).not.toBeNull()
    expect(target.querySelector(`.board-stack ${layer}`)).toBeNull()
    expect(target.querySelector(`${layer} button[aria-expanded]`)?.getAttribute('aria-expanded')).toBe('false')
    expect(target.querySelector('.actions-publish .discard-changes')).toBeNull()

    const status = () => target.querySelector('.publish-status')
    const discard = () => target.querySelector('.discard-changes') as HTMLButtonElement | null
    expect(status()?.textContent?.trim()).toBe('Saved')
    expect(status()?.getAttribute('title')).toMatch(/Up to date/)
    expect(discard()).toBeInstanceOf(HTMLButtonElement)
    expect(discard()?.disabled).toBe(true)
    expect(target.querySelector('.change-list')).toBeNull()

    editor.updateKeymap(km('M'))
    flushSync()

    expect(status()?.textContent?.trim()).toBe('Changed')
    expect(status()?.classList.contains('dirty')).toBe(true)
    expect(target.querySelector('.chrome-draft .discard-changes')).toBeInstanceOf(HTMLButtonElement)
    expect(discard()?.disabled).toBe(false)
    expect(target.querySelector('.actions-publish .discard-changes')).toBeNull()
    expect(target.querySelector('.layer-slot.unpublished')?.getAttribute('title')).toBe('Was &kp A')
  })

  it('keeps or discards the draft from the confirm dialog', async () => {
    await renderApp()
    await loadKeyboard(localSelection())
    editor.updateKeymap(km('M'))
    flushSync()

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    ;(target.querySelector('.discard-changes') as HTMLButtonElement).click()
    flushSync()
    await tick()
    flushSync()

    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('M')
    expect(target.querySelector('.publish-status')?.textContent?.trim()).toBe('Changed')
    expect(target.querySelector('.layer-slot.unpublished')).toBeInstanceOf(HTMLElement)

    confirm.mockReturnValue(true)
    ;(target.querySelector('.discard-changes') as HTMLButtonElement).click()
    flushSync()
    await tick()
    flushSync()

    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('A')
    expect(editor.isDirty).toBe(false)
    expect(target.querySelector('.publish-status')?.textContent?.trim()).toBe('Saved')
    expect(target.querySelector('.publish-status')?.getAttribute('title')).toMatch(/Up to date/)
    expect(target.querySelector('.discard-changes')).toBeInstanceOf(HTMLButtonElement)
    expect((target.querySelector('.discard-changes') as HTMLButtonElement).disabled).toBe(true)
    expect(target.querySelector('.layer-slot.unpublished')).toBeNull()
  })

  it('explains missing display metadata even for a keyboard named sharp_mip', async () => {
    await renderApp()
    await loadKeyboard(localSelection('A', 'sharp_mip'))
    buttonMatching(target, /Displays/)!.click()
    flushSync()
    expect(target.textContent).toContain('Missing declared display metadata; display presets are disabled.')
    expect(target.textContent).not.toContain('No display preset catalog is loaded.')
  })

  it('previews explicit clipboard slots without allowing a file write', async () => {
    await renderApp()
    const slot = {
      role: 'peripheral', driver: 'sharp_mip', width_px: 160, height_px: 68,
      orientation: 'portrait', rotation_deg: 0, x: 2, y: 1, w: 1, h: 2
    }
    const info = { layouts: { default: { layout: oneKeyLayout } }, x_displays: { default: [slot] } }
    await loadKeyboard({ source: 'clipboard', ...loadClipboardBundle(JSON.stringify(info), CLIPBOARD_SOURCE) })
    expect(target.querySelector('.display-slot-overlay')).not.toBeNull()
    buttonMatching(target, /Displays/)!.click()
    flushSync()
    expect(target.textContent).toContain('Preview only')
    expect(buttonMatching(target, /Stage display config/)?.disabled).toBe(true)
  })

  function displaySelection() {
    return {
      source: 'github' as const,
      github: { repository: 'owner/display', branch: 'main', headSha: 's', keymapPath: 'config/a.keymap' },
      layout: oneKeyLayout, keymap: km('A'),
      displayConfig: {
        supported: true, driver: 'sharp_mip', confPath: 'config/a.conf',
        confLines: ['CONFIG_SHARP_MIP_DISPLAY_PRESET_MOUNTAIN=y', 'CONFIG_SHARP_MIP_WIDGET_INVERTED=y # dark']
      }
    }
  }

  function click(pattern: RegExp) {
    buttonMatching(target, pattern)!.click()
    flushSync()
  }

  it.each(['Escape', 'backdrop'])('keeps staged display settings on %s until explicit Cancel', async dismissal => {
    await renderApp()
    await loadKeyboard(displaySelection())
    click(/Displays/)
    click(/^Balloon$/)
    click(/Stage display config/)
    const staged = editor.stagedDisplayConfig
    expect(staged).toBeTruthy()
    if (dismissal === 'Escape') window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    else target.querySelector<HTMLElement>('.display-combinations-panel')!.closest<HTMLElement>('.modal-wrapper')!.click()
    flushSync()
    expect(target.querySelector('.display-combinations-panel')).toBeNull()
    expect(editor.stagedDisplayConfig).toBe(staged)
    click(/Displays/)
    click(/^\s*Cancel\s*$/)
    expect(editor.stagedDisplayConfig).toBeNull()
  })

  it('hides Done while the display preset or options differ from the staged result', async () => {
    await renderApp()
    await loadKeyboard(displaySelection())
    click(/Displays/)
    click(/Stage display config/)
    const done = () => buttonMatching(target, /^\s*Done\s*$/)
    expect(done()).toBeTruthy()
    for (const change of [/^Balloon$/, /Dark bg/]) {
      click(change)
      expect(done()).toBeFalsy()
      expect(target.textContent).toContain('Unstaged changes')
      click(/Stage display config/)
      expect(done()).toBeTruthy()
      expect(target.textContent).not.toContain('Unstaged changes')
    }
  })

  it.each([
    ['same path', true, 'config/a.conf', true],
    ['legacy session', true, 'config/a.conf', true],
    ['different path', true, 'config/b.conf', false],
    ['unsupported', false, 'config/a.conf', false]
  ] as const)('carries staged display settings to a new branch only when compatible (%s)', async (scenario, supported, confPath, carry) => {
    const selection = displaySelection()
    const github = { ...selection.github, keymapPath: scenario === 'legacy session' ? undefined : selection.github.keymapPath }
    await loadKeyboard({ ...selection, github })
    const staged = stageDisplayCombination(getSharpMipDisplayCatalog(), { peripheralPresetId: 'static_balloon' })
    editor.stageDisplayConfig(staged)
    await loadKeyboard({
      ...selection, preserveSession: true, github: { ...github, branch: 'copy' },
      displayConfig: { ...selection.displayConfig, supported, confPath }
    })
    expect(editor.githubMeta?.branch).toBe('copy')
    expect(editor.stagedDisplayConfig).toBe(carry ? staged : null)
    if (!carry) expect(editor.saveNotice?.messages.join(' ')).toMatch(/staged display/i)
  })

  it.each([
    ['same companion', 'config/a.conf', { lines: [], defaults: [] }, true],
    ['different path', 'config/b.conf', { lines: [], defaults: [] }, false],
    ['different defaults', 'config/a.conf', { lines: [], defaults: ['CONFIG_ZMK_SLEEP=y'] }, false],
    ['missing report', 'config/a.conf', undefined, false]
  ] as const)('checks staged board settings when changing branches (%s)', async (_, confPath, board, carry) => {
    const selection = displaySelection()
    const displayConfig = { ...selection.displayConfig, supported: false, board: { lines: [], defaults: [] } }
    await loadKeyboard({ ...selection, displayConfig })
    const staged = { CONFIG_ZMK_IDLE_TIMEOUT: 80000 }
    editor.stageBoard(staged)
    await loadKeyboard({
      ...selection, preserveSession: true, github: { ...selection.github, branch: 'copy' },
      displayConfig: { ...displayConfig, confPath, board: board && { lines: [...board.lines], defaults: [...board.defaults] } }
    })
    expect(editor.githubMeta?.branch).toBe('copy')
    expect(editor.stagedBoard).toEqual(carry ? staged : null)
    if (!carry) expect(editor.saveNotice?.messages.join(' ')).toMatch(/staged board/i)
  })

  it('explains why GitHub staging is unavailable without a companion', async () => {
    await renderApp()
    await loadKeyboard({ ...displaySelection(), displayConfig: { supported: false } })
    click(/^Board settings$/)
    expect(target.querySelector('.board-dialog .notice')?.textContent).toMatch(/no matching companion/)
  })

  it('clears staged board settings when restoring a draft based on an older GitHub revision', async () => {
    const selection = displaySelection()
    selection.github.repository = 'owner/stale-board'
    const displayConfig = { ...selection.displayConfig, board: { lines: [], defaults: [] } }
    await loadKeyboard({ ...selection, displayConfig })
    editor.updateKeymap(km('Z'))
    await editor.flushPendingPersist()
    const identity = editor.currentDraftIdentity()!
    const stored = await draftStorage.loadStoredDraft(identity)
    editor.resetForTests()
    await deleteStoredDraft(identity)
    await loadKeyboard({ ...selection, displayConfig, github: { ...selection.github, headSha: 'newer' } })
    editor.stageBoard({ CONFIG_ZMK_IDLE_TIMEOUT: 80000 })
    expect(editor.stagedBoard).not.toBeNull()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    await editor._maybeRestorePersistedDraft(editor._selectGeneration, { stored })
    expect(editor.hasStaleGithubBaseline).toBe(true)
    expect(editor.draftKeymap).toEqual(km('Z'))
    expect(editor.stagedBoard).toBeNull()
    expect(editor.displayConfig?.board).toBeUndefined()
  })

  it('explains incompatible display slots instead of repeating a successful detection', async () => {
    await renderApp()
    const selection = displaySelection()
    const slot = {
      role: 'peripheral', driver: 'sharp_mip', width_px: 160, height_px: 68,
      orientation: 'portrait', rotation_deg: 90, x: 2, y: 1, w: 1, h: 2
    }
    await loadKeyboard({
      ...selection,
      displayConfig: { ...selection.displayConfig, slots: [slot], reason: 'Valid x_displays metadata found.' }
    })
    click(/Displays/)
    const alert = target.querySelector('[aria-label="Display presets unavailable"]')
    expect(alert?.textContent).toContain('Unsupported display rotation')
  })

  it('explains why display support is unavailable for a draft based on an older commit', async () => {
    await renderApp()
    const selection = displaySelection()
    selection.github.repository = 'owner/stale-display'
    await loadKeyboard(selection)
    editor.updateKeymap(km('Z'))
    await editor.flushPendingPersist()
    editor.resetForTests()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    await loadKeyboard({ ...selection, github: { ...selection.github, headSha: 'newer' } })
    click(/^Board settings$/)
    expect(target.querySelector('.board-dialog .notice')?.textContent).toMatch(/restored draft is out of date/)
    click(/^Close$/)
    click(/Displays/)
    const alert = target.querySelector('[aria-label="Display presets unavailable"]')
    expect(alert?.textContent).toMatch(/older GitHub revision/)
    expect(alert?.textContent).not.toContain('Missing declared display metadata')
    await draftStorage.deleteStoredDraft(editor.currentDraftIdentity()!)
  })

  it('blocks display staging during loading and pending firmware recovery', async () => {
    await renderApp()
    await loadKeyboard(displaySelection())
    const staged = stageDisplayCombination(getSharpMipDisplayCatalog(), { peripheralPresetId: 'static_balloon' })
    buttonMatching(target, /Displays/)!.click()
    flushSync()
    const stage = buttonMatching(target, /Stage display config/)!
    for (const loading of [true, false]) {
      editor._firmwareRecoveryLoading = loading
      editor.hasPendingFirmwareRecovery = !loading
      flushSync()
      const reason = loading ? /recovery is being checked/ : /recovery is pending/
      expect(stage.disabled).toBe(true)
      expect(target.textContent).toMatch(reason)
      expect(() => editor.stageDisplayConfig(staged)).toThrow(reason)
      expect(editor.stagedDisplayConfig).toBeNull()
    }
    editor.hasPendingFirmwareRecovery = false
    flushSync()
    expect(stage.disabled).toBe(false)
  })

  it('stages and commits just the display selection without changing bindings', async () => {
    await renderApp()
    const selection = displaySelection()
    const { displayConfig, github: { keymapPath } } = selection
    await loadKeyboard(selection)
    const draft = editor.draftKeymap
    const stage = () => {
      click(/Displays/)
      expect(target.querySelector('#shelf-right .look-card[aria-pressed=true]')?.getAttribute('aria-label')).toBe('Mountain')
      click(/^Balloon$/)
      click(/Stage display config/)
      expect(editor.draftKeymap).toBe(draft)
      expect(editor.isPublishDirty).toBe(true)
      expect(editor.displayConfLines).toEqual(displayConfig.confLines)
      expect(github.commitChanges).not.toHaveBeenCalled()
    }
    stage()
    click(/^\s*Cancel\s*$/)
    expect(editor.isDirty).toBe(false)
    stage()
    click(/^\s*Done\s*$/)
    expect(await editor.discardDraft()).toBe(true)
    expect(editor.isDirty).toBe(false)
    flushSync()
    stage()
    click(/^\s*Done\s*$/)
    const updated = { ...displayConfig, confLines: ['CONFIG_SHARP_MIP_DISPLAY_PRESET_BALLOON=y'] }
    vi.mocked(github.fetchLayoutAndKeymap).mockResolvedValue({
      keymapPath, keymap: km('A'), layout: oneKeyLayout, headSha: 'next', hostSnapshot: null, warnings: [], displayConfig: updated
    })
    click(/^\s*Commit\s*$/)
    await vi.waitFor(() => expect(editor.isDirty).toBe(false))
    expect(vi.mocked(github.commitChanges).mock.calls[0][7]?.displayConfig).toEqual({
      confPath: displayConfig.confPath, presetId: 'static_balloon', inverted: true
    })
    expect(editor.displayConfLines).toEqual(updated.confLines)
  })

  it('animates the active and staged peripheral preset on the main board overlay', async () => {
    const render = vi.spyOn(simulator, 'renderCustomDisplayFrames')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    }))
    try {
      await renderApp()
      const selection = displaySelection()
      await loadKeyboard({
        ...selection,
        displayConfig: {
          ...selection.displayConfig,
          slots: [
            {
              role: 'peripheral',
              driver: 'sharp_mip',
              width_px: 160,
              height_px: 68,
              orientation: 'portrait',
              rotation_deg: 0,
              x: 1,
              y: 0,
              w: 1,
              h: 2
            }
          ],
          confLines: [
            'CONFIG_SHARP_MIP_DISPLAY_PRESET_URCHIN_LOOP=y',
            'CONFIG_SHARP_MIP_ART_DURATION_MS=1200'
          ]
        }
      })
      const peripheral = () =>
        target.querySelector<HTMLElement>('.display-slot-overlay[data-display-slot-role="peripheral"] .mip-preview')!
      expect(peripheral().querySelector('canvas[data-frame=live]')).not.toBeNull()
      expect(render).toHaveBeenLastCalledWith(expect.objectContaining({ peripheralPreset: 'anim_urchin_loop' }), expect.objectContaining({ nowMs: 0 }))
      vi.advanceTimersByTime(100)
      flushSync()
      expect(render).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ nowMs: 100 }))

      click(/Displays/)
      click(/^Balloon$/)
      click(/Stage display config/)
      click(/^\s*Done\s*$/)
      expect(render).toHaveBeenLastCalledWith(expect.objectContaining({ peripheralPreset: 'static_balloon' }), expect.anything())
    } finally {
      render.mockRestore()
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  })

  it('disables Write, Commit, and Discard while saving', async () => {
    await renderApp()
    await loadKeyboard(localSelection())
    editor.updateKeymap(km('M'))
    flushSync()

    const write = buttonMatching(target, /Write files/)
    const discard = target.querySelector('.discard-changes')
    expect(write).toBeInstanceOf(HTMLButtonElement)
    expect(write?.textContent).toMatch(/Write files/)
    expect(discard).toBeInstanceOf(HTMLButtonElement)
    expect(write?.disabled).toBe(false)
    expect((discard as HTMLButtonElement).disabled).toBe(false)

    editor.saving = true
    flushSync()
    expect(write?.disabled).toBe(true)
    expect((discard as HTMLButtonElement).disabled).toBe(true)

    editor.saving = false
    await loadKeyboard(githubSelection())
    editor.updateKeymap(km('M'))
    flushSync()

    const commit = buttonMatching(target, /^\s*Commit\s*$/)
    const githubDiscard = target.querySelector('.discard-changes')
    expect(commit).toBeInstanceOf(HTMLButtonElement)
    expect(commit?.textContent?.trim()).toBe('Commit')
    expect(commit?.getAttribute('title')).toMatch(/GitHub/)
    expect(githubDiscard).toBeInstanceOf(HTMLButtonElement)

    editor.saving = true
    flushSync()
    expect(commit?.disabled).toBe(true)
    expect((githubDiscard as HTMLButtonElement).disabled).toBe(true)
  })

  it('shows a reload notice when GitHub Commit fails because the branch moved', async () => {
    await renderApp()
    await loadKeyboard(githubSelection())
    editor.updateKeymap(km('M'))
    flushSync()

    vi.mocked(github.commitChanges).mockRejectedValue({
      response: {
        status: 409,
        data: { name: 'StaleRepoBase', errors: ['Branch changed on GitHub — reload'] }
      }
    })

    const commit = buttonMatching(target, /^\s*Commit\s*$/)
    expect(commit).toBeInstanceOf(HTMLButtonElement)
    commit!.click()
    flushSync()
    await tick()
    await vi.waitFor(() => {
      expect(target.querySelector('.save-notice.error')?.textContent).toMatch(
        /Branch changed on GitHub — reload/
      )
    })
  })

  it('keeps the original publish base on dirty Reload and adopts a new head only after explicit firmware discard', async () => {
    await renderApp()
    await loadKeyboard(githubSelection('A', 'lark', 'old-sha'))
    editor.updateKeymap(km('M'))
    flushSync()

    vi.mocked(github.commitChanges).mockRejectedValueOnce({
      response: {
        status: 409,
        data: { name: 'StaleRepoBase', errors: ['Branch changed on GitHub — reload'] }
      }
    })

    const commit = buttonMatching(target, /^\s*Commit\s*$/)
    expect(commit).toBeInstanceOf(HTMLButtonElement)
    commit!.click()
    flushSync()
    await tick()
    await vi.waitFor(() => {
      expect(target.querySelector('.save-notice.error')?.textContent).toMatch(
        /Branch changed on GitHub — reload/
      )
    })
    expect(github.commitChanges).toHaveBeenLastCalledWith(
      'owner/repo',
      'main',
      oneKeyLayout,
      expect.anything(),
      expect.anything(),
      expect.anything(),
      'old-sha'
    )

    await loadKeyboard(githubSelection('A', 'lark', 'new-sha'))
    expect(editor.githubMeta?.headSha).toBe('old-sha')
    expect(editor.draftKeymap).toEqual(km('M'))
    await editor.discardDraft()
    await loadKeyboard(githubSelection('A', 'lark', 'new-sha'))
    expect(editor.githubMeta?.headSha).toBe('new-sha')
    editor.updateKeymap(km('M'))
    flushSync()

    vi.mocked(github.commitChanges).mockResolvedValue({ data: {} })
    commit!.click()
    flushSync()
    await tick()
    await vi.waitFor(() => {
      expect(github.commitChanges).toHaveBeenLastCalledWith(
        'owner/repo',
        'main',
        oneKeyLayout,
        expect.anything(),
        expect.anything(),
        expect.anything(),
        'new-sha'
      )
    })
  })

  it('loads the Local board ID from info.json and refreshes it after Write', async () => {
    localStorage.setItem('selectedSource', 'local')
    let boardId = 'local-board'
    let saved = km('A', 'unknown')
    fetchMock.mockImplementation((input: RequestInfo | URL, options?: RequestInit) => {
      const url = String(input)
      if (url === '/layout?includeInfo=1') {
        return jsonResponse({
          layout: oneKeyLayout,
          info: { id: boardId, layouts: { default: { layout: oneKeyLayout } } }
        })
      }
      if (url === '/keymap' && options?.method === 'POST') {
        saved = JSON.parse(String(options.body))
        boardId = 'local-board-reloaded'
        return jsonResponse({ ok: true })
      }
      if (url === '/keymap') return jsonResponse(saved)
      return jsonResponse({}, 404)
    })
    await renderApp()
    await vi.waitFor(() => expect(editor.layoutKeyboard).toBe('local-board'))
    expect(editor.draftKeymap?.keyboard).toBe('unknown')

    editor.updateKeymap(km('B', 'unknown'))
    flushSync()
    buttonMatching(target, /^\s*Write files\s*$/)!.click()
    await vi.waitFor(() => expect(editor.layoutKeyboard).toBe('local-board-reloaded'))
    expect(editor.draftKeymap).toEqual(km('B', 'unknown'))
    expect(saved).toEqual(km('B', 'unknown'))
  })

  it('keeps the current board when GitHub branch listing fails', async () => {
    localStorage.setItem('selectedSource', 'local')
    await renderApp()
    await vi.waitFor(() => {
      expect(editor.source).toBe('local')
      expect(editor.draftKeymap?.layers[0][0].params[0].value).toBe('Z')
    })
    expect(target.querySelector('.key')).toBeTruthy()

    github.authorized = true
    github.installations = [{ id: 1 }]
    github.repositories = [{ id: 11, full_name: 'owner/repo', default_branch: 'main' }]
    github.repoInstallationMap = { 'owner/repo': '1' }
    vi.spyOn(github, 'fetchRepoBranches').mockRejectedValue(
      Object.assign(new Error('Request failed: 502'), {
        response: { status: 502, data: { message: 'Bad gateway' } }
      })
    )

    const trigger = target.querySelector('.source-trigger')
    if (!(trigger instanceof HTMLButtonElement)) throw new Error('missing source trigger')
    trigger.click()
    flushSync()
    const githubCard = target.querySelector('[data-source="github"]')
    if (!(githubCard instanceof HTMLButtonElement)) throw new Error('missing GitHub source')
    githubCard.click()
    flushSync()

    await vi.waitFor(() => {
      expect(document.body.textContent).toContain('Bad gateway')
    })
    expect(editor.source).toBe('local')
    expect(editor.githubMeta).toBeNull()
    expect(editor.draftKeymap?.layers[0][0].params[0].value).toBe('Z')
    expect(target.querySelector('.key')).toBeTruthy()
  })

  it('does not undo from Ctrl+Z on Apply while the key editor is open', async () => {
    await renderApp()
    await loadKeyboard(localSelection())
    editor.updateKeymap(km('M'))
    flushSync()
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('M')

    const slot = target.querySelector('.key .layer-slot')
    if (!(slot instanceof HTMLElement)) throw new Error('missing .layer-slot')
    slot.click()
    flushSync()
    await tick()
    const apply = document.querySelector('[aria-label="Apply"]')
    if (!(apply instanceof HTMLButtonElement)) throw new Error('missing Apply')

    apply.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'z',
        ctrlKey: true,
        bubbles: true,
        cancelable: true
      })
    )
    flushSync()
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('M')
    expect(document.querySelector('[aria-label="Apply"]')).toBeInstanceOf(HTMLButtonElement)
  })

  it('undoes with Ctrl+Z while mounted and ignores the chord after unmount', async () => {
    await renderApp()
    await loadKeyboard(localSelection())
    editor.updateKeymap(km('M'))
    flushSync()
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('M')

    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'z',
        ctrlKey: true,
        bubbles: true,
        cancelable: true
      })
    )
    flushSync()
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('A')

    unmount(view!)
    view = undefined

    const undo = vi.spyOn(editor, 'undo')
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'z',
        ctrlKey: true,
        bubbles: true,
        cancelable: true
      })
    )
    expect(undo).not.toHaveBeenCalled()
  })

  it('writes a pending draft on visibilitychange before the 400ms debounce', async () => {
    await renderApp()
    await loadKeyboard(localSelection())
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const save = vi.spyOn(draftStorage, 'saveStoredDraft')

    editor.updateKeymap(km('M'))
    expect(save).not.toHaveBeenCalled()

    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))

    await Promise.resolve()
    expect(save).toHaveBeenCalled()
    await save.mock.results[0]?.value
    expect(vi.getTimerCount()).toBe(0)
  })

  it('clears the unpublished row when another keyboard is loaded', async () => {
    await renderApp()
    await loadKeyboard(localSelection())
    editor.updateKeymap(km('M'))
    flushSync()
    expect(target.querySelector('.layer-slot.unpublished')).toBeInstanceOf(HTMLElement)

    await loadKeyboard(localSelection('A', 'other'))
    expect(target.querySelector('.layer-slot.unpublished')).toBeNull()
    expect(target.querySelector('.publish-status')?.getAttribute('title')).toMatch(/Up to date/)
  })

  it('omits host_keymap/snapshot.json on Commit when the repo snapshot is version 2', async () => {
    await renderApp()
    await loadKeyboard({
      source: 'github',
      github: { repository: 'owner/repo', branch: 'main', headSha: 'abc123' },
      layout: oneKeyLayout,
      keymap: km('A'),
      hostSnapshot: null,
      hostSnapshotError: 'unsupported_version',
      warnings: ['host_snapshot_unsupported_version']
    })

    expect(target.textContent).toMatch(
      /newer host_keymap\/snapshot\.json than this editor can read/
    )

    editor.updateKeymap(km('M'))
    flushSync()
    const commit = buttonMatching(target, /^\s*Commit\s*$/)
    expect(commit).toBeInstanceOf(HTMLButtonElement)
    commit!.click()
    flushSync()
    await tick()
    await vi.waitFor(() => {
      expect(github.commitChanges).toHaveBeenCalled()
    })

    expect(github.commitChanges).toHaveBeenCalledWith(
      'owner/repo',
      'main',
      oneKeyLayout,
      expect.objectContaining({
        layers: km('M').layers
      }),
      null,
      [],
      'abc123'
    )
    expect(target.textContent).toMatch(
      /newer host_keymap\/snapshot\.json than this editor can read/
    )
  })

  it('leaves a clean load unguarded and confirms beforeunload after a firmware edit', async () => {
    const addListener = vi.spyOn(window, 'addEventListener')
    await renderApp()
    await loadKeyboard(localSelection())

    const clean = dispatchBeforeUnload()
    expect(clean.defaultPrevented).toBe(false)
    expect(editor.isDirty).toBe(false)
    expect(addListener.mock.calls.filter(([type]) => type === 'beforeunload')).toHaveLength(0)

    editor.updateKeymap(km('M'))
    flushSync()

    const dirty = dispatchBeforeUnload()
    expect(dirty.defaultPrevented).toBe(true)
    expect(dirty.returnValue).toBe('')
    expect(addListener.mock.calls.filter(([type]) => type === 'beforeunload')).toHaveLength(1)
    expect(editor.isDirty).toBe(true)
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('M')
  })

  it('drops the guard after confirmed discard and keeps it when discard is cancelled', async () => {
    await renderApp()
    await loadKeyboard(localSelection())
    editor.updateKeymap(km('M'))
    flushSync()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const discard = target.querySelector('.discard-changes') as HTMLButtonElement
    discard.click()
    flushSync()
    await tick()
    expect(editor.isDirty).toBe(true)
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true)

    confirm.mockReturnValue(true)
    discard.click()
    flushSync()
    await tick()
    await vi.waitFor(() => {
      expect(editor.isDirty).toBe(false)
    })
    flushSync()
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false)
  })

  it('finishes deleting the discarded local draft even when another document opens first', async () => {
    await loadKeyboard(localSelection())
    const identity = editor.currentDraftIdentity()!
    editor.updateKeymap(km('M'))
    await editor.flushPendingPersist()
    expect(await draftStorage.loadStoredDraft(identity)).not.toBeNull()
    const olderWrite = deferred<void>()
    editor._draftWrites = olderWrite.promise
    const discard = editor.discardDraft()
    try {
      await loadKeyboard(localSelection('Z', 'other'))
      expect(editor.draftKeymap).toEqual(km('Z', 'other'))
    } finally {
      olderWrite.resolve()
      await discard
    }
    expect(await draftStorage.loadStoredDraft(identity)).toBeNull()
  })

  it('drops the guard after Write files reloads and keeps it when write or reload fails', async () => {
    await renderApp()
    await loadKeyboard(localSelection())
    editor.updateKeymap(km('M'))
    flushSync()

    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'POST') return jsonResponse({ errors: ['disk full'] }, 500)
      const url = String(input)
      if (url.includes('/layout')) return jsonResponse(oneKeyLayout)
      if (url.includes('/keymap')) return jsonResponse(km('M'))
      return jsonResponse({}, 404)
    })
    buttonMatching(target, /^\s*Write files\s*$/)!.click()
    flushSync()
    await vi.waitFor(() => {
      expect(editor.saving).toBe(false)
    })
    expect(editor.isDirty).toBe(true)
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true)

    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if ((init?.method ?? 'GET') === 'POST') return jsonResponse({})
      if (url.includes('/keymap')) return jsonResponse({ errors: ['missing'] }, 500)
      if (url.includes('/layout')) return jsonResponse(oneKeyLayout)
      return jsonResponse({}, 404)
    })
    buttonMatching(target, /^\s*Write files\s*$/)!.click()
    flushSync()
    await vi.waitFor(() => {
      expect(editor.saving).toBe(false)
    })
    expect(editor.isDirty).toBe(true)
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true)

    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if ((init?.method ?? 'GET') === 'POST') return jsonResponse({})
      if (url.includes('/layout')) return jsonResponse(oneKeyLayout)
      if (url.includes('/keymap')) return jsonResponse(km('M'))
      return jsonResponse({}, 404)
    })
    buttonMatching(target, /^\s*Write files\s*$/)!.click()
    flushSync()
    await vi.waitFor(() => {
      expect(editor.isDirty).toBe(false)
    })
    flushSync()
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false)
  })

  it('keeps the guard when a key changes during an in-flight write', async () => {
    await renderApp()
    await loadKeyboard(localSelection())
    editor.updateKeymap(km('M'))
    flushSync()

    const write = deferred<Response>()
    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if ((init?.method ?? 'GET') === 'POST') return write.promise
      if (url.includes('/layout')) return jsonResponse(oneKeyLayout)
      if (url.includes('/keymap')) return jsonResponse(km('M'))
      return jsonResponse({}, 404)
    })

    buttonMatching(target, /^\s*Write files\s*$/)!.click()
    flushSync()
    await vi.waitFor(() => {
      expect(editor.saving).toBe(true)
    })
    editor.updateKeymap(km('X'))
    flushSync()
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true)
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('X')

    write.resolve(
      new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    )
    await vi.waitFor(() => {
      expect(editor.saving).toBe(false)
    })
    flushSync()
    expect(editor.isDirty).toBe(true)
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true)
  })

  it('drops the guard only after Copy .keymap writes the clipboard', async () => {
    await renderApp()
    const bundle = loadClipboardBundle('', CLIPBOARD_SOURCE)
    await loadKeyboard({
      source: 'clipboard',
      layout: bundle.layout,
      keymap: bundle.keymap,
      clipboardOriginalSource: bundle.originalSource
    })
    editor.updateKeymap({
      ...bundle.keymap,
      layers: [[{ value: '&kp', params: [{ value: 'ESC', params: [] }] }]]
    })
    flushSync()
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true)

    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined)
    writeText.mockRejectedValueOnce(new Error('clipboard denied'))
    buttonMatching(target, /^\s*Copy \.keymap\s*$/)!.click()
    flushSync()
    await vi.waitFor(() => {
      expect(writeText).toHaveBeenCalled()
      expect(editor.saving).toBe(false)
    })
    expect(editor.isDirty).toBe(true)
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true)

    writeText.mockResolvedValueOnce(undefined)
    flushSync()
    const dialog = document.querySelector('[role="dialog"][aria-label="Exported keymap"]')!
    buttonMatching(dialog, /^\s*Copy again\s*$/)!.click()
    flushSync()
    await vi.waitFor(() => {
      expect(editor.isDirty).toBe(false)
    })
    flushSync()
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false)
  })

  it('drops the guard after a GitHub commit reloads and keeps it when reload fails', async () => {
    await renderApp()
    await loadKeyboard(githubSelection())
    editor.updateKeymap(km('M'))
    flushSync()

    vi.mocked(github.fetchLayoutAndKeymap).mockRejectedValueOnce(new Error('reload failed'))
    buttonMatching(target, /^\s*Commit\s*$/)!.click()
    flushSync()
    await vi.waitFor(() => {
      expect(editor.saving).toBe(false)
    })
    expect(editor.isDirty).toBe(true)
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true)

    vi.mocked(github.fetchLayoutAndKeymap).mockResolvedValue({
      layout: oneKeyLayout,
      keymap: km('M'),
      hostSnapshot: null,
      warnings: [],
      headSha: 'def456'
    })
    buttonMatching(target, /^\s*Commit\s*$/)!.click()
    flushSync()
    await vi.waitFor(() => {
      expect(editor.isDirty).toBe(false)
    })
    flushSync()
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false)
  })

  it('guards a dirty GitHub host snapshot without a firmware edit', async () => {
    await renderApp()
    await loadKeyboard({
      source: 'github',
      github: { repository: 'owner/repo', branch: 'main', headSha: 'abc123' },
      layout: oneKeyLayout,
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
    expect(editor.isDirty).toBe(false)
    expect(editor.isHostRepoDirty).toBe(false)
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false)

    editor.hostLegend = assignHostLanguageLayout(
      addHostLanguage(editor.hostLegend, 'ru'),
      'ru',
      'system-ru-legacy'
    )
    flushSync()
    expect(editor.isDirty).toBe(false)
    expect(editor.isHostRepoDirty).toBe(true)
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true)

    vi.mocked(github.fetchLayoutAndKeymap).mockResolvedValue({
      layout: oneKeyLayout,
      keymap: km('A'),
      hostSnapshot: null,
      warnings: [],
      headSha: 'host-sha'
    })
    buttonMatching(target, /^\s*Commit\s*$/)!.click()
    flushSync()
    await vi.waitFor(() => {
      expect(editor.isHostRepoDirty).toBe(false)
    })
    flushSync()
    expect(editor.isDirty).toBe(false)
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false)
  })

  it('does not guard a host-deliverable edit that is not a GitHub snapshot change', async () => {
    await renderApp()
    await loadKeyboard(localSelection())
    const edited = await editor.setHostKeyLevel('en', 'A', 0, 'b')
    expect(edited.ok).toBe(true)
    flushSync()
    expect(editor.isDirty).toBe(false)
    expect(editor.isHostRepoDirty).toBe(false)
    expect(editor.isHostDirty).toBe(true)
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false)

    editor.markHostDelivered()
    flushSync()
    expect(editor.isHostDirty).toBe(false)
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false)
  })

  it('guards a restored Demo firmware draft and ignores a browser-only host edit', async () => {
    await renderApp()
    const identity = buildDraftIdentity({ source: 'demo', keyboard: 'lark' })!
    await draftStorage.saveStoredDraft(identity, km('Z'))
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    await loadKeyboard({
      source: 'demo',
      demo: { id: 'lark', name: 'Lark' },
      layout: oneKeyLayout,
      keymap: km('A')
    })
    expect(editor.isDirty).toBe(true)
    flushSync()
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true)

    const edited = await editor.setHostKeyLevel('en', 'A', 0, 'b')
    expect(edited.ok).toBe(true)
    expect(editor.isHostDirty).toBe(true)
    expect(editor.isHostRepoDirty).toBe(false)

    await editor.discardDraft()
    flushSync()
    expect(editor.isDirty).toBe(false)
    expect(editor.isHostDirty).toBe(true)
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false)
  })

  it.each([
    ['pagehide', true], ['visibilitychange', true],
    ['pagehide', false], ['visibilitychange', false]
  ] as const)('protects handled GitHub firmware on return and %s (restore=%s)', async (event, restore) => {
    await renderApp()
    const selection: KeyboardSelection = { source: 'github', github: { repository: 'owner/handled-return', branch: 'main', keymapPath: 'config/a.keymap', headSha: 'original' }, layout: oneKeyLayout, keymap: km('A') }
    await loadKeyboard(selection)
    editor.updateKeymap(km('Z'))
    await editor.flushPendingPersist()
    const identity = editor.currentDraftIdentity()!
    editor.resetForTests()
    vi.spyOn(window, 'confirm').mockReturnValue(restore)
    await loadKeyboard(selection)
    expect(window.confirm).toHaveBeenCalledTimes(1)
    await loadKeyboard(localSelection())
    expect(editor.hasPendingFirmwareRecovery).toBe(false)
    const retained = (await draftStorage.loadStoredDraft(identity))!
    vi.mocked(window.confirm).mockClear()
    await loadKeyboard(selection)

    expect.soft(editor.draftKeymap).toEqual(km(restore ? 'Z' : 'A'))
    expect.soft(editor.hasPendingFirmwareRecovery).toBe(!restore)
    expect.soft(dispatchBeforeUnload().defaultPrevented).toBe(true)
    expect(window.confirm).not.toHaveBeenCalled()
    const flush = vi.spyOn(editor, 'flushPendingPersist')
    if (event === 'pagehide') window.dispatchEvent(new Event('pagehide'))
    else {
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
      document.dispatchEvent(new Event('visibilitychange'))
    }
    expect(flush).toHaveBeenCalledTimes(1)
    await flush.mock.results[0].value
    const stored = await draftStorage.loadStoredDraft(identity)
    if (restore) expect.soft(stored).toMatchObject({ draftKeymap: retained.draftKeymap, githubBaseline: retained.githubBaseline })
    else expect.soft(stored).toEqual(retained)
    await deleteStoredDraft(identity)
  })

  it('flushes pending drafts on pagehide and visibilitychange with or without the guard', async () => {
    await renderApp()
    await loadKeyboard(localSelection())
    const flush = vi.spyOn(editor, 'flushPendingPersist')

    window.dispatchEvent(new Event('pagehide'))
    expect(flush).toHaveBeenCalledTimes(1)
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false)

    editor.updateKeymap(km('M'))
    flushSync()
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('pagehide'))
    expect(flush).toHaveBeenCalledTimes(3)
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true)
  })

  it('drops the guard after undo or loading another keyboard, and on unmount', async () => {
    const addListener = vi.spyOn(window, 'addEventListener')
    const removeListener = vi.spyOn(window, 'removeEventListener')
    await renderApp()
    await loadKeyboard(localSelection())
    editor.updateKeymap(km('M'))
    flushSync()
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true)

    editor.undo()
    flushSync()
    expect(editor.isDirty).toBe(false)
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false)

    editor.redo()
    flushSync()
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true)
    await loadKeyboard(localSelection('A', 'other'))
    expect(editor.isDirty).toBe(false)
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false)

    editor.updateKeymap(km('M', 'other'))
    flushSync()
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true)
    unmount(view!)
    view = undefined
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false)
    expect(editor.isDirty).toBe(true)
    const added = addListener.mock.calls.filter(([type]) => type === 'beforeunload')
    const removed = removeListener.mock.calls.filter(([type]) => type === 'beforeunload')
    expect(added.length).toBeGreaterThan(0)
    expect(removed.map(([, listener]) => listener)).toEqual(added.map(([, listener]) => listener))
  })
})
