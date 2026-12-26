import { flushSync, mount, unmount } from 'svelte'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addHostLanguage, hostLayout } from '@keymap-editor/keymap-core'
import { editor } from '../editor.svelte.js'
import * as store from '../host-layout-store'
import HostProfileBar from './HostProfileBar.svelte'

const CommentCtor = Object.getPrototypeOf(document.createComment('')).constructor
if (!(document.createComment('') instanceof Comment)) {
  Object.defineProperty(globalThis, 'Comment', { configurable: true, writable: true, value: CommentCtor })
}

const event = { source: 'github' as const, github: { repository: 'acme/delete-dialog', branch: 'main', keymapPath: 'config/a.keymap', headSha: 's' },
  layout: [{ x: 0, y: 0 }], keymap: { layers: [[{ value: '&none', params: [] }]] } }

describe('HostProfileBar', () => {
  let target: HTMLDivElement
  let view: ReturnType<typeof mount> | undefined

  beforeEach(async () => {
    editor.resetForTests()
    await store.clearHostLayoutStore()
    target = document.createElement('div')
    document.body.appendChild(target)
  })

  afterEach(() => {
    if (view) unmount(view)
    view = undefined
    target.remove()
    editor.resetForTests()
    vi.restoreAllMocks()
  })

  function click(label: string) {
    const button = [...target.querySelectorAll('button')].find(item => item.textContent?.trim() === label)
    expect(button).toBeDefined()
    button!.click()
    flushSync()
  }

  function dismiss(action: string) {
    if (action === 'Cancel') click('Cancel')
    else {
      const backdrop = target.querySelector<HTMLElement>('.modal-wrapper')
      expect(backdrop).not.toBeNull()
      backdrop!.click()
      flushSync()
    }
  }

  it('explains the first host edit and where to export the custom layout', async () => {
    await editor.selectKeyboard({ source: 'demo', layout: event.layout, keymap: event.keymap })
    const firmwareBefore = editor.draftKeymap
    view = mount(HostProfileBar, { target })
    flushSync()
    expect(target.querySelector('.profile-note')).toBeNull()

    editor.beginHostEditSession(0, 0, 'A')
    flushSync()
    expect(target.querySelector('.profile-note')?.textContent)
      .toContain('Choosing a character creates a custom OS layout (.keymap unchanged).')
    expect(editor.userLayouts).toHaveLength(0)

    await editor.pickHostSymbol('Ω')
    editor.endHostEditSession()
    flushSync()
    expect(target.querySelector('.profile-note .layout-cue')?.textContent)
      .toContain('Custom OS layout is saved in this browser only (.keymap unchanged). Use Host → Export (Linux / Windows / macOS)')
    expect(editor.draftKeymap).toBe(firmwareBefore)
    expect(editor.isDirty).toBe(false)
  })

  it('keeps a failed layout preview-only after cancelling Rename until a layout save succeeds', async () => {
    await editor.selectKeyboard({ source: 'demo', layout: event.layout, keymap: event.keymap })
    await editor.setHostKeyLevel('en', 'A', 0, 'Ω')
    view = mount(HostProfileBar, { target })
    const cue = () => target.querySelector('.layout-cue')?.textContent
    vi.spyOn(store, 'saveUserHostLayout').mockRejectedValueOnce(new Error('quota'))

    await editor.setHostKeyLevel('en', 'A', 0, 'α')
    flushSync()
    expect(editor.displayedHostLayoutSaveFailed).toBe(true)
    expect(cue()).toContain('Custom OS layout is previewed here')

    editor.beginRenameHostProfile('en')
    flushSync()
    expect(target.querySelector('.profile-dialog h2')?.textContent?.trim()).toBe('Rename')
    expect(editor.hostProfileNote).toBeNull()
    click('Cancel')
    expect(target.querySelector('.profile-dialog')).toBeNull()

    await editor.rememberHostAssembly()
    flushSync()
    expect(editor.displayedHostLayoutSaveFailed).toBe(true)
    expect(cue()).toContain('Custom OS layout is previewed here')
    expect(cue()).not.toContain('saved in this browser')

    await editor.setHostKeyLevel('en', 'A', 0, 'β')
    editor.beginHostEditSession(0, 0, 'A')
    flushSync()
    expect(editor.displayedHostLayoutSaveFailed).toBe(false)
    expect(cue()).toContain('Custom OS layout is saved in this browser only')
  })

  it('keeps the failed layout notice and preview until that layout saves', async () => {
    await editor.selectKeyboard({ source: 'demo', layout: event.layout, keymap: event.keymap })
    await editor.commitHostMap(addHostLanguage(editor.hostLegend, 'de'))
    await editor.setHostKeyLevel('en', 'A', 0, 'Ω')
    view = mount(HostProfileBar, { target })
    vi.spyOn(store, 'saveUserHostLayout').mockRejectedValueOnce(new Error('quota'))

    await editor.setHostKeyLevel('en', 'A', 0, 'α')
    await editor.setHostKeyLevel('de', 'A', 0, 'β')
    flushSync()
    expect(editor.saveNotice).toEqual({ kind: 'error', messages: [store.HOST_LAYOUT_SAVE_FAIL_NOTE] })
    expect(editor.hostProfileNote).toBe(store.HOST_LAYOUT_SAVE_FAIL_NOTE)
    expect(target.querySelector('.layout-cue')?.textContent).toContain('previewed here')

    await editor.setHostKeyLevel('en', 'A', 0, 'γ')
    editor.beginHostEditSession(0, 0, 'A')
    flushSync()
    expect(editor.saveNotice).toBeNull()
    expect(editor.hostProfileNote).toBeNull()
    expect(target.querySelector('.layout-cue')?.textContent).toContain('saved in this browser only')
  })

  const board = (keyboard: string) => ({
    source: 'demo' as const, layout: event.layout, keymap: { ...event.keymap, keyboard }
  })

  it('shows a saved layout on another keyboard and remembers the failed layout on return', async () => {
    await editor.selectKeyboard(board('b'))
    await editor.setHostKeyLevel('en', 'A', 0, 'β')
    const saved = editor.activeProfileId('en')
    await editor.selectKeyboard(board('a'))
    await editor.setHostKeyLevel('en', 'A', 0, 'Ω')
    vi.spyOn(store, 'saveUserHostLayout').mockRejectedValueOnce(new Error('quota'))
    await editor.setHostKeyLevel('en', 'A', 0, 'α')
    view = mount(HostProfileBar, { target })
    flushSync()
    const cue = () => target.querySelector('.layout-cue')?.textContent
    expect(cue()).toContain('previewed here')

    await editor.selectKeyboard(board('b'))
    editor.beginHostEditSession(0, 0, 'A')
    flushSync()
    expect(editor.activeProfileId('en')).toBe(saved)
    expect(cue()).toContain('saved in this browser only')

    await editor.selectKeyboard(board('a'))
    flushSync()
    expect(cue()).toContain('previewed here')
  })

  it.each(['rejects', 'succeeds'])('tracks a shared layout save that %s after switching keyboards', async result => {
    await editor.selectKeyboard(board('a'))
    await editor.setHostKeyLevel('en', 'A', 0, 'Ω')
    const id = editor.activeProfileId('en')
    const save = store.saveUserHostLayout
    const writes = vi.spyOn(store, 'saveUserHostLayout')
    if (result === 'succeeds') {
      writes.mockRejectedValueOnce(new Error('quota'))
      await editor.setHostKeyLevel('en', 'A', 0, 'α')
      expect(editor.displayedHostLayoutSaveFailed).toBe(true)
    }

    let release!: () => void
    const blocked = new Promise<void>(resolve => { release = resolve })
    let started!: () => void
    const entered = new Promise<void>(resolve => { started = resolve })
    writes.mockImplementationOnce(async record => {
      started()
      await blocked
      if (result === 'rejects') throw new Error('quota')
      return save(record)
    })
    const editing = editor.setHostKeyLevel('en', 'A', 0, 'β')
    await entered
    await editor.selectKeyboard(board('b'))
    release()
    await editing
    expect(editor.saveNotice).toBeNull()
    expect(editor.hostProfileNote).toBeNull()

    await editor.selectKeyboard(board('a'))
    expect(editor.activeProfileId('en')).toBe(id)
    editor.beginHostEditSession(0, 0, 'A')
    view = mount(HostProfileBar, { target })
    flushSync()
    expect(target.querySelector('.layout-cue')?.textContent)
      .toContain(result === 'rejects' ? 'previewed here' : 'saved in this browser only')
  })

  it('keeps a failed shared layout preview-only when reopening after reset', async () => {
    await editor.selectKeyboard(board('a'))
    await editor.setHostKeyLevel('en', 'A', 0, 'Ω')
    vi.spyOn(store, 'saveUserHostLayout').mockRejectedValueOnce(new Error('quota'))
    await editor.setHostKeyLevel('en', 'A', 0, 'α')
    editor.reset()
    await editor.selectKeyboard(board('a'))
    expect(editor.displayedHostLayoutSaveFailed).toBe(true)
  })

  it('keeps the legacy view and error when migration fails to save the keyboard view', async () => {
    const legacy = addHostLanguage(editor.hostLegend, 'de')
    await store.saveHostLegendView(legacy)
    vi.spyOn(store, 'saveHostLegendView').mockRejectedValueOnce(new Error('quota'))

    await editor.selectKeyboard(board('a'))
    expect(editor.hostLegend).toEqual(legacy)
    expect(editor.saveNotice).toEqual({ kind: 'error', messages: [store.HOST_LAYOUT_SAVE_FAIL_NOTE] })
    expect(editor.hostProfileNote).toBe(store.HOST_LAYOUT_SAVE_FAIL_NOTE)
    expect(await store.loadHostLegendView()).toEqual(legacy)
  })

  it('keeps the view save error when the first edit creates and saves a layout', async () => {
    await editor.selectKeyboard({ source: 'demo', layout: event.layout, keymap: event.keymap })
    vi.spyOn(store, 'saveHostLegendView').mockRejectedValueOnce(new Error('quota'))

    await editor.setHostKeyLevel('en', 'A', 0, 'Ω')
    expect(editor.saveNotice?.kind).toBe('error')
    expect(editor.hostProfileNote).toBe(store.HOST_LAYOUT_SAVE_FAIL_NOTE)
    expect(editor.displayedHostLayoutSaveFailed).toBe(false)
  })

  it('keeps a settings error after the last failed layout saves until settings also save', async () => {
    await editor.selectKeyboard({ source: 'demo', layout: event.layout, keymap: event.keymap })
    await editor.setHostKeyLevel('en', 'A', 0, 'Ω')
    vi.spyOn(store, 'saveUserHostLayout').mockRejectedValueOnce(new Error('quota'))
    await editor.setHostKeyLevel('en', 'A', 0, 'α')
    expect(editor.displayedHostLayoutSaveFailed).toBe(true)

    vi.spyOn(store, 'saveHostLegendView').mockRejectedValueOnce(new Error('quota'))
    await editor.commitHostMap(addHostLanguage(editor.hostLegend, 'de'))
    await editor.setHostKeyLevel('en', 'A', 0, 'β')
    expect(editor.displayedHostLayoutSaveFailed).toBe(false)
    expect(editor.saveNotice?.kind).toBe('error')
    expect(editor.hostProfileNote).toBe(store.HOST_LAYOUT_SAVE_FAIL_NOTE)

    await editor.commitHostMap(editor.hostLegend)
    expect(editor.saveNotice).toBeNull()
    expect(editor.hostProfileNote).toBeNull()
  })

  it('clears a GitHub cache error on a successful retry without custom layouts', async () => {
    await editor.selectKeyboard(event)
    vi.spyOn(store, 'saveGithubHostCache').mockRejectedValueOnce(new Error('quota'))
    await editor.commitHostMap(addHostLanguage(editor.hostLegend, 'de'))
    expect(editor.saveNotice?.kind).toBe('error')
    expect(editor.hostProfileNote).toBe(store.HOST_LAYOUT_SAVE_FAIL_NOTE)

    await editor.commitHostMap(editor.hostLegend)
    expect(editor.saveNotice).toBeNull()
    expect(editor.hostProfileNote).toBeNull()
  })

  it('clears the failed GitHub cache write when local host edits are discarded', async () => {
    await editor.selectKeyboard({ ...event, hostSnapshotError: 'invalid' })
    vi.spyOn(store, 'saveGithubHostCache').mockRejectedValueOnce(new Error('quota'))
    await editor.commitHostMap(addHostLanguage(editor.hostLegend, 'de'))
    expect(editor.saveNotice?.kind).toBe('error')
    expect(editor.hostProfileNote).toBe(store.HOST_LAYOUT_SAVE_FAIL_NOTE)

    vi.spyOn(window, 'confirm').mockReturnValue(true)
    expect(await editor.discardLocalHostEdits()).toBe(true)
    expect(editor.saveNotice?.kind).toBe('warning')
    expect(editor.saveNotice?.messages).not.toContain(store.HOST_LAYOUT_SAVE_FAIL_NOTE)
    expect(editor.hostProfileNote).toBeNull()
    expect(editor._failedHostSettingsOps.has('github-cache')).toBe(false)
  })

  it.each(['saveHostLegendView', 'saveHostAssemblies'] as const)(
    'reports a %s failure without marking the saved layout as preview-only',
    async write => {
      await editor.selectKeyboard({ source: 'demo', layout: event.layout, keymap: event.keymap })
      await editor.setHostKeyLevel('en', 'A', 0, 'Ω')
      view = mount(HostProfileBar, { target })
      vi.spyOn(store, write).mockRejectedValueOnce(new Error('quota'))

      if (write === 'saveHostLegendView') await editor.commitHostMap(addHostLanguage(editor.hostLegend, 'de'))
      else await editor.rememberHostAssembly()
      flushSync()
      expect(editor.saveNotice?.kind).toBe('error')
      expect(target.querySelector('.layout-cue')?.textContent).toContain('saved in this browser only')
    }
  )

  it('keeps the active layout marked as exported after deleting an inactive profile', async () => {
    await editor.selectKeyboard(board('a'))
    await editor.setHostKeyLevel('en', 'A', 0, 'Ω')
    const active = editor.activeProfileId('en')
    editor.beginCopyHostProfile('en')
    expect(await editor.confirmHostProfileName('Spare')).toBeNull()
    const spare = editor.activeProfileId('en')
    await editor.selectLanguageProfile('en', active)
    expect(editor.exportUserHostLayoutXkb(active)).not.toBeNull()
    editor.markHostDelivered()
    expect(editor.isHostDirty).toBe(false)

    editor.beginDeleteHostProfile('en', spare)
    await editor.deleteActiveHostProfile()
    expect(hostLayout(spare)).toBeUndefined()
    expect(editor.activeProfileId('en')).toBe(active)
    expect(editor.isHostDirty).toBe(false)
  })

  async function failSharedDelete(source: 'demo' | 'github' = 'demo') {
    await editor.selectKeyboard(source === 'github' ? event : board('a'))
    editor.beginCopyHostProfile('en')
    expect(await editor.confirmHostProfileName('Shared copy')).toBeNull()
    const id = editor.activeProfileId('en')
    vi.spyOn(store, 'deleteUserHostLayout').mockRejectedValueOnce(new Error('quota'))
    editor.beginDeleteHostProfile('en')
    await editor.deleteActiveHostProfile()
    return id
  }

  it.each(['demo', 'github'] as const)(
    'keeps a failed shared deletion retryable on %s and clears the error after retry',
    async source => {
      const id = await failSharedDelete(source)
      expect(editor.activeProfileId('en')).toBe(id)
      expect(editor.hostProfilePrompt).toMatchObject({ kind: 'delete', profileId: id })
      expect(editor.userLayouts.some(layout => layout.id === id)).toBe(true)
      expect(hostLayout(id)).toBeDefined()
      expect((await store.loadUserHostLayouts()).some(layout => layout.id === id)).toBe(true)
      expect(editor.saveNotice).toEqual({ kind: 'error', messages: [store.HOST_LAYOUT_SAVE_FAIL_NOTE] })
      expect(editor.hostProfileNote).toBe(store.HOST_LAYOUT_SAVE_FAIL_NOTE)

      await editor.deleteActiveHostProfile()
      expect(editor.activeProfileId('en')).toBe('system-us')
      expect(editor.hostProfilePrompt).toBeNull()
      expect(hostLayout(id)).toBeUndefined()
      expect((await store.loadUserHostLayouts()).some(layout => layout.id === id)).toBe(false)
      expect(editor.saveNotice).toBeNull()
      expect(editor.hostProfileNote).toBeNull()
    }
  )

  it('lets a view retry clear the error after a failed deletion on another keyboard', async () => {
    const id = await failSharedDelete()
    expect(editor._failedHostSettingsOps.has(`delete:${id}`)).toBe(true)
    await editor.selectKeyboard(board('b'))
    vi.spyOn(store, 'saveHostLegendView').mockRejectedValueOnce(new Error('quota'))
    await editor.commitHostMap(addHostLanguage(editor.hostLegend, 'de'))
    expect(editor.saveNotice?.kind).toBe('error')
    expect(editor.hostProfileNote).toBe(store.HOST_LAYOUT_SAVE_FAIL_NOTE)

    await editor.commitHostMap(editor.hostLegend)
    expect(editor.saveNotice).toBeNull()
    expect(editor.hostProfileNote).toBeNull()
    expect(editor._failedHostSettingsOps.size).toBe(0)
  })

  it('clears a cancelled deletion error so a later view error can resolve independently', async () => {
    const id = await failSharedDelete()
    view = mount(HostProfileBar, { target })
    flushSync()
    click('Cancel')
    expect(editor.activeProfileId('en')).toBe(id)
    expect(editor.saveNotice).toBeNull()
    expect(editor.hostProfileNote).toBeNull()

    vi.spyOn(store, 'saveHostLegendView').mockRejectedValueOnce(new Error('quota'))
    await editor.commitHostMap(addHostLanguage(editor.hostLegend, 'de'))
    expect(editor.saveNotice?.kind).toBe('error')
    await editor.commitHostMap(editor.hostLegend)
    expect(editor.saveNotice).toBeNull()
    expect(editor.hostProfileNote).toBeNull()
  })

  it.each(['save', 'rename'])('retires the failed deletion on a later %s of that profile', async action => {
    const id = await failSharedDelete()
    if (action === 'save') await editor.setHostKeyLevel('en', 'A', 0, 'Ω')
    else {
      editor.beginRenameHostProfile('en', id)
      expect(await editor.confirmHostProfileName('Renamed')).toBeNull()
    }
    expect(editor.activeProfileId('en')).toBe(id)
    expect(editor.saveNotice).toBeNull()
    expect(editor.hostProfileNote).toBeNull()
  })

  it('repairs a shared layout deleted during a keyboard switch without closing the new prompt', async () => {
    await editor.selectKeyboard(board('a'))
    await editor.setHostKeyLevel('en', 'A', 0, 'Ω')
    const id = editor.activeProfileId('en')
    const remove = store.deleteUserHostLayout
    let release!: () => void
    const blocked = new Promise<void>(resolve => { release = resolve })
    vi.spyOn(store, 'deleteUserHostLayout').mockImplementationOnce(async key => {
      await blocked
      await remove(key)
    })
    editor.beginDeleteHostProfile('en')
    const pending = editor.deleteActiveHostProfile()
    try {
      await editor.selectKeyboard(board('b'))
      await editor.selectLanguageProfile('en', id)
      expect(editor.activeProfileId('en')).toBe(id)
      editor.beginSaveHostProfile('en')
      editor.hostProfileNote = 'New keyboard'
    } finally {
      release()
      await pending
    }
    expect(editor.userLayouts.some(layout => layout.id === id)).toBe(false)
    expect(hostLayout(id)).toBeUndefined()
    expect(editor.activeProfileId('en')).toBe('system-us')
    expect(editor.hostProfilePrompt?.kind).toBe('save-as')
    expect(editor.hostProfileNote).toBe('New keyboard')
  })

  it('keeps an assembly error across a view save until assemblies save again', async () => {
    await editor.selectKeyboard({ source: 'demo', layout: event.layout, keymap: event.keymap })
    vi.spyOn(store, 'saveHostAssemblies').mockRejectedValueOnce(new Error('quota'))
    await editor.rememberHostAssembly()
    await editor.commitHostMap(addHostLanguage(editor.hostLegend, 'de'))
    expect(editor.saveNotice).toEqual({ kind: 'error', messages: [store.HOST_LAYOUT_SAVE_FAIL_NOTE] })
    expect(editor.hostProfileNote).toBe(store.HOST_LAYOUT_SAVE_FAIL_NOTE)

    await editor.rememberHostAssembly()
    expect(editor.saveNotice).toBeNull()
    expect(editor.hostProfileNote).toBeNull()
  })

  it.each(['first Alt+click edit', 'Copy profile', 'Save as'])('keeps an assembly error through %s', async action => {
    await editor.selectKeyboard({ source: 'demo', layout: event.layout, keymap: event.keymap })
    vi.spyOn(store, 'saveHostAssemblies').mockRejectedValueOnce(new Error('quota'))
    await editor.rememberHostAssembly()

    if (action === 'first Alt+click edit') {
      editor.beginHostEditSession(0, 0, 'A')
      expect((await editor.pickHostSymbol('Ω')).ok).toBe(true)
    } else {
      if (action === 'Copy profile') editor.beginCopyHostProfile('en')
      else editor.beginSaveHostProfile('en')
      expect(await editor.confirmHostProfileName('Custom English')).toBeNull()
    }
    expect(editor.activeProfileId('en')).toMatch(/^user:/)
    expect(editor.hostProfileNote).toBe(store.HOST_LAYOUT_SAVE_FAIL_NOTE)
    expect(editor.saveNotice?.kind).toBe('error')
  })

  it('clears the shared error after deleting the last failed layout', async () => {
    await editor.selectKeyboard({ source: 'demo', layout: event.layout, keymap: event.keymap })
    await editor.setHostKeyLevel('en', 'A', 0, 'Ω')
    vi.spyOn(store, 'saveUserHostLayout').mockRejectedValueOnce(new Error('quota'))
    await editor.setHostKeyLevel('en', 'A', 0, 'α')
    expect(editor.saveNotice?.kind).toBe('error')

    editor.beginDeleteHostProfile('en')
    await editor.deleteActiveHostProfile()
    expect(editor.saveNotice).toBeNull()
    expect(editor.hostProfileNote).toBeNull()
  })

  it('retains the pending profile name after active-column replacement and failure', async () => {
    await editor.selectKeyboard(event)
    await editor.setHostKeyLevel('en', 'A', 0, 'Ω')
    const id = editor.activeProfileId('en')
    editor.beginRenameHostProfile('en', id)
    await editor.confirmHostProfileName('Pending owner profile')
    view = mount(HostProfileBar, { target })
    editor.beginDeleteHostProfile('en', id)
    flushSync()
    const message = 'Profile “Pending owner profile” will be removed from this browser.'
    expect(target.textContent).toContain(message)
    let release!: () => void
    let started!: () => void
    const blocked = new Promise<void>(resolve => { release = resolve })
    const entered = new Promise<void>(resolve => { started = resolve })
    const save = store.saveGithubHostCache
    vi.spyOn(store, 'saveGithubHostCache').mockImplementationOnce(async (...args) => {
      started()
      await blocked
      return save(...args)
    })
    const remove = IDBObjectStore.prototype.delete
    const failure = vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (this: IDBObjectStore, key) {
      if (key === id) throw new Error('quota')
      return remove.call(this, key)
    })
    try {
      click('Delete')
      await entered
      expect(editor.activeProfileId('en')).not.toBe(id)
      expect(editor.profilesForLanguage('en').some(row => row.id === id)).toBe(false)
      // Reopening the containing surface must render from retained state, not
      // a previously cached derived profile from before deletion was pending.
      await unmount(view!)
      view = mount(HostProfileBar, { target })
      flushSync()
      expect.soft(target.textContent).toContain(message)
      release()
      await editor._hostCacheWrites
      flushSync()
      expect.soft(target.textContent).toContain(message)
      failure.mockRestore()
      click('Delete')
      await editor._hostCacheWrites
      flushSync()
      expect(target.querySelector('.profile-dialog')).toBeNull()
      expect((await store.loadUserHostLayouts()).some(row => row.id === id)).toBe(false)
    } finally {
      release()
      await editor._hostCacheWrites
    }
  })

  it.each(['Cancel', 'backdrop'])('keeps pending private deletion retry after %s during a queued transaction', async action => {
    await editor.selectKeyboard(event)
    await editor.setHostKeyLevel('en', 'A', 0, 'Ω')
    const id = editor.activeProfileId('en')
    const stored = (await store.loadUserHostLayouts()).find(row => row.id === id)
    view = mount(HostProfileBar, { target })
    editor.beginDeleteHostProfile('en', id)
    flushSync()
    // Before deletion is confirmed, dismissal still cancels without side effects.
    dismiss(action)
    expect(editor.hostProfilePrompt).toBeNull()
    expect((await store.loadUserHostLayouts()).find(row => row.id === id)).toEqual(stored)
    editor.beginDeleteHostProfile('en', id)
    flushSync()

    let release!: () => void
    let started!: () => void
    const blocked = new Promise<void>(resolve => { release = resolve })
    const entered = new Promise<void>(resolve => { started = resolve })
    const save = store.saveGithubHostCache
    vi.spyOn(store, 'saveGithubHostCache').mockImplementationOnce(async (...args) => {
      started()
      await blocked
      return save(...args)
    })
    const queued = editor._persistGithubHostCache()
    await entered
    const remove = IDBObjectStore.prototype.delete
    const failure = vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (this: IDBObjectStore, key) {
      if (key === id) throw new Error('quota')
      return remove.call(this, key)
    })
    try {
      click('Delete')
      dismiss(action)
      expect.soft(editor.hostProfilePrompt).toMatchObject({ kind: 'delete', profileId: id })
      expect.soft(target.querySelector('.profile-dialog')).not.toBeNull()
      expect((await store.loadUserHostLayouts()).find(row => row.id === id)).toEqual(stored)
      release()
      await queued
      await editor._hostCacheWrites
      flushSync()
      expect.soft(editor.hostProfilePrompt).toMatchObject({ kind: 'delete', profileId: id })
      expect.soft(target.querySelector('.profile-dialog')).not.toBeNull()
      expect(hostLayout(id)?.byZmk.get('A')?.glyphs[0]).toBe('Ω')
      expect((await store.loadUserHostLayouts()).find(row => row.id === id)).toEqual(stored)
      // Failure is not permission to dismiss an intent a later flush can execute.
      if (editor.hostProfilePrompt) dismiss(action)
      expect.soft(editor.hostProfilePrompt).toMatchObject({ kind: 'delete', profileId: id })
      failure.mockRestore()
      if (editor.hostProfilePrompt) click('Delete')
      await editor._hostCacheWrites
      flushSync()
      expect.soft((await store.loadUserHostLayouts()).some(row => row.id === id)).toBe(false)
      expect.soft(hostLayout(id)).toBeUndefined()
      expect(editor.hostProfilePrompt).toBeNull()
      expect(target.querySelector('.profile-dialog')).toBeNull()
    } finally {
      release()
      await editor._hostCacheWrites
    }
  })
})
