<script lang="ts">
  import { getSharpMipDisplayCatalog, studioBoardKeymap, type PrintSource } from '@keymap-editor/keymap-core'
  import { onMount, setContext, tick } from 'svelte'
  import { USB_LIMITS, USB_PICKER, type UsbPickerBridge } from './lib/usb-studio'
  import * as config from './lib/config'
  import { setDefinitionsContext } from './lib/context'
  import { editor } from './lib/editor.svelte.js'
  import { handleEditorShortcut } from './lib/editor-shortcuts'
  import { hasEscapeOverlay } from './lib/escape-stack'
  import { publishKeymap } from './lib/publish-keymap'
  import { reloadLocalKeyboard } from './lib/api'
  import { copyClipboardKeymap, isClipboardCopyEditor, type ClipboardCopySheet } from './lib/editor/clipboard-copy'
  import { buildClipboardExport } from './lib/clipboard/export'
  import { formatKeymapSaveWarnings } from './lib/keymap-save-warnings'
  import {
    armBeforeUnloadConfirmation,
    needsUnpublishedLeaveWarning
  } from './lib/editor/leave-warning'
  import KeyboardPicker from './lib/components/Pickers/KeyboardPicker.svelte'
  import ClipboardExportSheet from './lib/components/Pickers/Clipboard/ExportSheet.svelte'
  import Spinner from './lib/components/Common/Spinner.svelte'
  import Keyboard from './lib/components/Keyboard/Keyboard.svelte'
  import GitHubLink from './lib/components/GitHubLink.svelte'
  import FeedbackMenu from './lib/components/FeedbackMenu.svelte'
  import ThemeToggle from './lib/components/ThemeToggle.svelte'
  import HostLegendPicker from './lib/components/HostLegendPicker.svelte'
  import HostLegendView from './lib/components/HostLegendView.svelte'
  import HostPipeline from './lib/components/HostPipeline.svelte'
  import CoachTour from './lib/components/CoachTour.svelte'
  import Loader from './lib/components/Common/Loader.svelte'
  import github from './lib/github/api.svelte.js'
  import FirmwareBuild from './lib/components/FirmwareBuild.svelte'
  import ChromeStatus from './lib/components/Common/ChromeStatus.svelte'
  import Button from './lib/components/Common/Button.svelte'
  import MacroPanel from './lib/components/MacroPanel.svelte'
  import BehaviorPanel from './lib/components/BehaviorPanel.svelte'
  import LayoutDiscovery from './lib/components/LayoutDiscovery.svelte'
  import BoardSettings from './lib/components/BoardSettings.svelte'
  import ColorAnimations from './lib/components/ColorAnimations/ColorAnimations.svelte'
  import DisplayCombinationsPanel from './lib/components/DisplayCombinations/DisplayCombinationsPanel.svelte'

  // Proxy so context consumers stay reactive to editor.definitions ($state).
  setDefinitionsContext({
    get current() {
      return editor.definitions
    },
    set current(value) {
      editor.definitions = value
    }
  })

  let buildRefresh = $state(0)
  let boardWidth = $state(0)
  let openSourceRequest = $state<string | null>(null)
  const usbPicker = $state<UsbPickerBridge>({ pending: false })
  setContext(USB_PICKER, usbPicker)
  const usb = $derived(editor.source === 'usb')
  const boardKeymap = $derived(usb && editor.usbSelection && editor.draftKeymap
    ? studioBoardKeymap(editor.draftKeymap, editor.usbSelection.studio, usbPicker.unicodeId)
    : editor.draftKeymap)
  // Carry the physical position through the shared canvas even if layout order changes.
  const boardLayout = $derived(usb
    ? editor.layout?.map((key, index) => ({ ...key, label: String(index) }))
    : editor.layout)

  function selectUsbKey(event: MouseEvent) {
    if (!usb || !(event.target instanceof Element)) return
    const slot = event.target.closest<HTMLElement>('.layer-slot[data-layer]')
    const position = slot?.closest<HTMLElement>('.key')?.dataset.label
    if (!slot || position == null) return
    event.stopPropagation()
    if (editor.usbStatus?.busy) return
    openSourceRequest = 'usb'
    usbPicker.select?.(Number(slot.dataset.layer), Number(position))
  }

  // Keep the shared layer strip's visibility and color controls interactive.
  // Its management button can be replaced or have its attributes reset by
  // a render. Observe only the USB strip, which remounts on source changes.
  let layerStrip = $state<HTMLDivElement>()
  $effect(() => {
    const strip = layerStrip
    if (!usb || !strip) return
    const restrict = () => {
      const manage = strip.querySelector<HTMLButtonElement>('[aria-controls="layer-details-area"]')
      if (!manage) return
      if (!manage.disabled) manage.disabled = true
      if (manage.getAttribute('aria-describedby') !== 'usb-limits') manage.setAttribute('aria-describedby', 'usb-limits')
    }
    restrict()
    const observer = new MutationObserver(restrict)
    observer.observe(strip, { subtree: true, childList: true, attributeFilter: ['disabled', 'aria-describedby'] })
    return () => observer.disconnect()
  })

  let tourExpandLegend = $state(false)
  let tourRestartKey = $state(0)
  let printSource = $state.raw<PrintSource | null>(null)
  function openPdf() {
    if (!boardKeymap || !boardLayout) return
    const replaced = new Set(editor.displaySlots?.flatMap(slot => slot.replaces_positions ?? []))
    const layout = boardLayout.map((key, index) => replaced.has(index) ? { ...key, absent: true } : key)
    printSource = {
      keymap: boardKeymap, layout, host: editor.hostLegend,
      name: (usb ? editor.usbSelection?.usb.deviceName : undefined) || editor.layoutKeyboard || boardKeymap.keyboard || 'Keymap',
      studio: usb ? { captured: new Date().toISOString(), dirty: editor.usbStatus?.dirty } : undefined
    }
  }

  let settingsOpen = $state(false)
  let colorAnimationsOpen = $state(false)
  let clipboardExport = $state<ClipboardCopySheet | null>(null)
  let sourceBusy = $state(false)
  let restoringFilesystemDraft = $state(false)
  let sourceControls: HTMLDivElement
  const zmkBusy = $derived(sourceBusy || editor.saving || editor.hostRecoveryBusy)
  const canDiscard = $derived(editor.isDirty || editor.isHostRepoDirty || editor.hasLocalHostRecovery || editor.hasPendingFirmwareRecovery)
  const draftControlsBusy = $derived(restoringFilesystemDraft || editor.saving || editor.hostRecoveryBusy || editor._firmwareRecoveryLoading)
  const discardTitle = $derived(editor.source === 'github'
    ? 'Discard unpublished firmware and host changes, including any stored browser firmware draft.'
    : editor.source === 'filesystem'
      ? 'Revert firmware to the verified browser baseline. This does not resolve a pending save attempt or change host edits or disk files.'
      : 'Discard browser firmware changes and return to the loaded firmware baseline.')
  const showGithubReload = $derived(editor.source === 'github' && (editor.saveNotice?.recovery === 'stale-github-base' ||
    (editor.hasStaleGithubBaseline && !editor.hasPendingFirmwareRecovery)))

  onMount(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (hasEscapeOverlay()) return
      handleEditorShortcut(event, editor)
    }
    const flushDraft = () => {
      void editor.flushPendingPersist()
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushDraft()
    }
    window.addEventListener('keydown', onKeyDown)
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('pagehide', flushDraft)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('pagehide', flushDraft)
    }
  })

  $effect(() => {
    if (!needsUnpublishedLeaveWarning(editor)) return
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!needsUnpublishedLeaveWarning(editor)) return
      armBeforeUnloadConfirmation(event)
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  })

  // The intro is rendered by index.html and stays mounted alongside the editor.
  $effect(() => {
    const root = document.getElementById('app-root')
    if (!root || !editor.draftKeymap || !editor.layout || !boardWidth) return
    root.style.setProperty('--board-width', `${boardWidth}px`)
    return () => root.style.removeProperty('--board-width')
  })

  function placeDemoStatus(node: HTMLElement) {
    document.querySelector('#app-root > .site-intro')?.appendChild(node)
  }

  async function initialize() {
    editor.initCatalogs()
    await editor.restoreHostProfiles()
  }

  async function handleDraftAction(event: MouseEvent, action: 'restore' | 'discard') {
    const button = event.currentTarget as HTMLButtonElement
    const startedFocused = document.activeElement === button
    const session = editor._selectGeneration
    const notice = editor.saveNotice
    restoringFilesystemDraft = action === 'restore' && editor.source === 'filesystem'
    try {
      if (action === 'restore') await editor.restorePendingFirmwareDraft()
      else await editor.discardChanges()
    } catch {
      if (session === editor._selectGeneration && editor.saveNotice === notice) {
        editor.saveNotice = { kind: 'error', messages: ['Could not read the firmware draft from browser storage.'] }
      }
    } finally {
      restoringFilesystemDraft = false
      await tick()
      if (startedFocused && session === editor._selectGeneration &&
          (document.activeElement === button || document.activeElement === document.body)) {
        if (button.isConnected && !button.disabled) button.focus()
        else sourceControls?.querySelector<HTMLButtonElement>('.source-trigger')?.focus()
      }
    }
  }

  async function handleWriteFiles() {
    await publishKeymap(editor, {
      write: async sentDraft => {
        const response = await fetch(`${config.apiBaseUrl}/keymap`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(sentDraft)
        })
        const contentType = response.headers.get('content-type') || ''
        const data = contentType.includes('application/json')
          ? await response.json()
          : null
        if (!response.ok) {
          throw Object.assign(new Error('Save failed'), {
            response: { data }
          })
        }
        return data
      },
      reload: reloadLocalKeyboard
    })
  }

  async function handleCommitToGitHub() {
    const gh = editor.githubMeta
    if (!gh || !editor.layout || !editor.draftKeymap) return
    const ok = await publishKeymap(editor, {
      write: async (sentDraft, displayConfig) => {
        const result = await github.commitChanges(
          gh.repository,
          gh.branch,
          editor.layout,
          sentDraft,
          editor.buildCurrentHostKeymapSnapshot(),
          editor.buildCurrentHostKeymapDeliverables(),
          gh.headSha,
          ...(gh.keymapPath || displayConfig ? [{
            ...(gh.keymapPath ? { keymapPath: gh.keymapPath, expectedMode: gh.ownershipMode, jsonChoice: gh.jsonChoice } : {}),
            ...(displayConfig ? { displayConfig } : {})
          }] : [])
        )
        return result.data
      },
      reload: () => github.fetchLayoutAndKeymap(gh.repository, gh.branch, ...(gh.keymapPath ? [{ keymapPath: gh.keymapPath, expectedMode: gh.ownershipMode }] : []))
    })
    if (ok) {
      editor.hasStaleGithubBaseline = false
      buildRefresh += 1
    }
  }

  async function handleCopyClipboard() {
    if (!isClipboardCopyEditor(editor)) return
    const sheet = await copyClipboardKeymap(editor)
    if (sheet) clipboardExport = sheet
  }

  async function handleBackupDraftCopy() {
    if (!editor.layout || !editor.draftKeymap) return
    try {
      const built = buildClipboardExport(editor.layout, editor.draftKeymap, null)
      let copied = false
      try {
        await navigator.clipboard.writeText(built.code)
        copied = true
      } catch {
        copied = false
      }
      clipboardExport = {
        code: built.code,
        copied,
        warnings: formatKeymapSaveWarnings(built.warnings),
        onCopied: () => {}
      }
    } catch (err) {
      editor.saveNotice = {
        kind: 'error',
        messages: [err instanceof Error ? err.message : 'Could not build the .keymap export']
      }
    }
  }

  async function handleDiscardAndReloadGithub() {
    const gh = editor.githubMeta
    if (!gh || draftControlsBusy) return
    const session = editor._selectGeneration
    if (editor.isHostRepoDirty || editor.hasLocalHostRecovery) {
      editor.saveNotice = {
        kind: 'warning', recovery: 'stale-github-base',
        messages: ['Use Discard changes to clear unpublished host changes before reloading the latest GitHub revision.']
      }
      return
    }
    if (editor.isDirty || editor.hasPendingFirmwareRecovery) {
      const ok = window.confirm(
        'Discard the browser firmware draft and reload the latest version from GitHub?\n\nCopy .keymap first if you want a backup. This cannot be undone with Undo.'
      )
      if (!ok || !await editor.discardDraft()) return
    }
    if (session !== editor._selectGeneration) return
    try {
      const selection = gh.keymapPath
        ? [{ keymapPath: gh.keymapPath, ...(gh.ownershipMode ? { expectedMode: gh.ownershipMode } : {}) }]
        : []
      const response = await github.fetchLayoutAndKeymap(gh.repository, gh.branch, ...selection)
      if (session !== editor._selectGeneration || editor.source !== 'github') return
      await editor.selectKeyboard({
        source: 'github',
        github: {
          repository: gh.repository,
          branch: gh.branch,
          headSha: response.headSha,
          ...(response.keymapPath ? { keymapPath: response.keymapPath } : {}),
          ...(response.ownershipMode ? { ownershipMode: response.ownershipMode } : {}),
          ...(response.jsonChoiceRequired !== undefined ? { jsonChoiceRequired: response.jsonChoiceRequired } : {})
        },
        userInitiated: true,
        ...response
      })
    } catch (err) {
      if (session !== editor._selectGeneration) return
      editor.saveNotice = {
        kind: 'error', recovery: 'stale-github-base',
        messages: [err instanceof Error ? err.message : 'Failed to reload the latest commit from GitHub.']
      }
    }
  }
</script>

<Loader load={initialize}>
  {#if editor.source === 'demo'}
    <span
      class="demo-status"
      use:placeDemoStatus
      title="Starter layout edits stay in this browser. Connect GitHub or Local to save a real config."
    >Start — not saved to a repo</span>
  {/if}
  <div class="chrome-corner">
    {#if editor.source === 'demo' && editor.draftKeymap}
      <Button
        variant="outline"
        class="tour-reopen"
        title="Replay the short intro tour"
        aria-label="Replay the short intro tour"
        onclick={() => (tourRestartKey += 1)}
      >
        Tour
      </Button>
    {/if}
    <ThemeToggle />
    <GitHubLink />
    <FeedbackMenu
      source={editor.source}
      boardId={editor.source === 'demo' ? editor.draftKeymap?.keymap : undefined}
    />
  </div>

  <div class="app-body">
    {#if usb || usbPicker.pending}
      <p class="usb-limits" id="usb-limits" role="note">
        <strong>USB Studio limits.</strong> {USB_LIMITS}
      </p>
    {/if}
    <div class="app-top">
      <div class="chrome-editor">
      <!-- Pipeline chrome: buttons use Common/Button (not #actions descendant styles). -->
      <div class="app-chrome" id="actions">
        <div class="chrome-lane" role="group" aria-label="ZMK editor controls" class:loaded={!!editor.draftKeymap}>
          <div class="chrome-group chrome-firmware" role="group" aria-label="What the firmware sends">
            <span
              class="lane-label brand-label"
              class:loading={zmkBusy}
              aria-busy={zmkBusy || undefined}
              title="What the firmware sends — source, edit history, and publish"
            ><img class="brand-logo" src="/favicon.svg" alt="" width="18" height="18" />ZMKee</span>

            {#if editor.draftKeymap && (canDiscard || editor.source !== 'demo')}
              <div class="chrome-group chrome-draft">
                <ChromeStatus
                  class="publish-status{editor.source === 'filesystem' ? ' filesystem' : ''}{!editor.hasPendingFirmwareRecovery && !editor.isDirty && editor.isHostRepoDirty
                    ? ' stacked'
                    : ''}"
                  dirty={editor.isPublishDirty || editor.hasLocalHostRecovery || editor.hasPendingFirmwareRecovery || (editor.source === 'github' && editor.hasStaleGithubBaseline) || (editor.source === 'usb' && !!editor.usbStatus?.dirty)}
                  label={editor.source === 'usb' ? editor.usbStatus?.state === 'disconnected' ? 'USB disconnected' : editor.usbStatus?.dirty ? 'USB unsaved' : 'USB settings' : editor.source === 'filesystem' ? editor.statusText.split(';')[0] : editor.hasPendingFirmwareRecovery ? 'Recovery' : editor._omitHostKeymapSnapshotOnCommit && editor.hasLocalHostRecovery ? 'Browser-local' : editor.isPublishDirty
                    ? editor.isDirty
                      ? 'Changed'
                      : 'Host\nchanged'
                    : editor.source === 'github' && editor.hasStaleGithubBaseline
                      ? 'Older revision'
                    : editor.source === 'clipboard'
                      ? 'Ready'
                      : 'Saved'}
                  title={editor.statusText}
                />
                {#if editor.source !== 'usb'}
                  {#if editor.hasPendingFirmwareRecovery}
                    <Button
                      variant="accentOutline"
                      class="restore-draft"
                      title={editor.source === 'filesystem' && editor.filesystemRecovery?.attempt
                        ? 'Restore the browser draft for review. Use Reconcile save to check the file.'
                        : 'Restore the stored browser draft to the editor'}
                      disabled={draftControlsBusy || editor.isDirty}
                      onclick={event => void handleDraftAction(event, 'restore')}
                    >
                      Restore draft
                    </Button>
                  {/if}
                  <Button
                    variant="danger"
                    class="discard-changes"
                    title={discardTitle}
                    disabled={!canDiscard || draftControlsBusy}
                    onclick={event => void handleDraftAction(event, 'discard')}
                  >
                    Discard changes
                  </Button>
                {/if}
              </div>
            {/if}

            <div class="chrome-group chrome-source" bind:this={sourceControls}>
              <KeyboardPicker
                openSource={openSourceRequest}
                onOpenSourceConsumed={() => (openSourceRequest = null)}
                onBusyChange={busy => (sourceBusy = busy)}
                onSelect={async event => {
                  if (event.source === 'filesystem') return editor.selectFilesystemKeyboard(event)
                  await editor.selectKeyboard(event)
                  return editor.source === event.source && (event.source !== 'github' || (
                    editor.githubMeta?.repository === event.github.repository &&
                    editor.githubMeta?.branch === event.github.branch &&
                    editor.githubMeta?.keymapPath === event.github.keymapPath
                  ))
                }}
                onLogout={() => editor.clearLoadedKeymap()}
              />
            </div>

            {#if editor.draftKeymap}
              <div class="chrome-group firmware-tools">
                {#if usb}
                  {#each ['Macros', 'Behaviors', 'Combos', 'Displays', 'Encoders'] as tool}
                    <Button disabled aria-describedby="usb-limits">{tool}</Button>
                  {/each}
                {:else}
                  <MacroPanel />
                  <BehaviorPanel />
                  <LayoutDiscovery />
                  {#key editor.source}
                    {#key editor.displayConfig}
                      <DisplayCombinationsPanel
                        catalog={getSharpMipDisplayCatalog()}
                        declared={editor.declaredDisplay}
                        source={editor.source}
                        exportName={editor.draftKeymap.keyboard ?? editor.draftKeymap.layout}
                        unavailableReason={editor.displayUnavailableReason}
                        currentKconfigLines={editor.displayConfLines}
                        staged={editor.stagedDisplayConfig}
                        stageBlocker={editor.firmwareEditBlocker()}
                        keymap={editor.draftKeymap}
                        previewOnly={editor.source !== 'github' || !editor.displayConfig?.confPath}
                        saving={editor.saving}
                        onStage={staged => editor.stageDisplayConfig(staged)}
                        onCancel={() => editor.stageDisplayConfig(null)}
                      />
                    {/key}
                  {/key}
                {/if}
              </div>
            {/if}

            {#if editor.draftKeymap && editor.layout?.length}
              <div class="chrome-group">
                {#if !usb}
                  <Button aria-haspopup="dialog" onclick={() => settingsOpen = true}>Board settings</Button>
                {/if}
                <Button aria-haspopup="dialog" onclick={openPdf}>Export PDF</Button>
                <Button aria-haspopup="dialog" onclick={() => colorAnimationsOpen = true}>Color animations</Button>
              </div>
            {/if}

            <div class="chrome-group history-publish">
              {#if editor.draftKeymap}
                <Button
                  variant="icon"
                  class="history"
                  aria-label="Undo"
                  title="Undo (Ctrl/Cmd+Z)"
                  disabled={!editor.canUndo}
                  onclick={() => editor.undo()}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M9 14 4 9l5-5" />
                    <path d="M4 9h11a5 5 0 0 1 0 10H12" />
                  </svg>
                </Button>
                <Button
                  variant="icon"
                  class="history"
                  aria-label="Redo"
                  title="Redo (Ctrl/Cmd+Shift+Z)"
                  disabled={!editor.canRedo}
                  onclick={() => editor.redo()}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="m15 14 5-5-5-5" />
                    <path d="M20 9H9a5 5 0 0 0 0 10h3" />
                  </svg>
                </Button>
              {/if}

              <div class="chrome-group actions-publish">
                {#if editor.source === 'filesystem'}
                  <Button
                    variant="outline"
                    title="Open filesystem Save, reconnect and recovery controls"
                    onclick={() => (openSourceRequest = 'filesystem')}
                  >Filesystem actions</Button>
                {/if}
                {#if editor.source === 'clipboard' && editor.draftKeymap}
                  <Button
                    variant="publish"
                    ready={editor.isDirty || !clipboardExport}
                    title="Copy the current .keymap text so you can paste it into your firmware repo"
                    disabled={editor.saving}
                    onclick={() => void handleCopyClipboard()}
                  >
                    {editor.saving ? 'Copying' : 'Copy .keymap'}
                    {#if editor.saving}<Spinner />{/if}
                  </Button>
                {/if}
                {#if editor.source === 'local'}
                  <Button
                    variant="publish"
                    ready={editor.isDirty}
                    disabled={!editor.isDirty || editor.saving}
                    onclick={handleWriteFiles}
                  >
                    {editor.saving ? 'Saving' : 'Write files'}
                    {#if editor.saving}<Spinner />{/if}
                  </Button>
                {/if}
                {#if editor.source === 'github'}
                  <Button
                    variant="publish"
                    ready={editor.isPublishDirty}
                    title={editor._omitHostKeymapSnapshotOnCommit
                      ? editor.hasLocalHostRecovery
                        ? 'Commit firmware only; host edits cannot be saved to GitHub'
                        : 'Commit firmware only; host snapshot and install-file writes are disabled'
                      : 'Commit keymap and host layout snapshot to the GitHub repository'}
                    disabled={!editor.isPublishDirty || draftControlsBusy}
                    onclick={handleCommitToGitHub}
                  >
                    {editor.saving ? 'Saving' : 'Commit'}
                    {#if editor.saving}<Spinner />{/if}
                  </Button>
                  {#if editor.githubMeta}
                    <FirmwareBuild
                      repository={editor.githubMeta.repository}
                      branch={editor.githubMeta.branch}
                      refreshKey={buildRefresh}
                    />
                  {/if}
                {/if}
              </div>
            </div>
          </div>

          {#if editor.draftKeymap}
            {#if usb}
              <Button class="usb-scheme" aria-pressed={editor.schemeMode} onclick={() => editor.schemeMode = !editor.schemeMode}>
                {editor.schemeMode ? 'Hide matrix scheme' : 'Show matrix scheme'}
              </Button>
            {:else}
              <HostLegendView />
            {/if}
          {/if}
        </div>

        {#if editor.source === 'filesystem'}
          <div class="save-notice warning" role="status" aria-label="Filesystem firmware status">{editor.statusText}</div>
        {/if}
        {#if editor.source === 'github' && editor._omitHostKeymapSnapshotOnCommit}
          <div class="save-notice warning" role="status" aria-label="Host publication status">{editor.statusText}</div>
        {/if}
        {#if editor.saveNotice || showGithubReload}
          {@const notice = editor.saveNotice}
          <div
            class="save-notice"
            class:warning={notice?.kind !== 'error'}
            class:error={notice?.kind === 'error'}
            role={notice?.kind === 'error' ? 'alert' : 'status'}
          >
            {#each notice?.messages ?? [] as message}
              <p>{message}</p>
            {/each}
            {#each notice?.links ?? [] as link}
              <p>
                <a href={link.href} target="_blank" rel="noopener noreferrer"
                  >{link.label}</a
                >
              </p>
            {/each}
            {#if showGithubReload && editor.draftKeymap && editor.layout}
              {#if notice?.recovery !== 'stale-github-base'}
                <p>{editor.statusText}</p>
              {/if}
              <div class="save-notice-actions">
                {#if editor.isDirty}
                  <Button variant="outline" onclick={() => void handleBackupDraftCopy()}>
                    Copy .keymap
                  </Button>
                {/if}
                <Button variant={editor.isDirty || editor.hasPendingFirmwareRecovery ? 'danger' : 'outline'} disabled={draftControlsBusy} onclick={() => void handleDiscardAndReloadGithub()}>
                  {editor.isDirty || editor.hasPendingFirmwareRecovery ? 'Discard draft & reload latest' : 'Reload latest'}
                </Button>
              </div>
            {/if}
          </div>
        {/if}
      </div>

      {#if editor.draftKeymap}
        <div class="chrome-tools" role="region" aria-label="Legend tools">
          <div class="chrome-group chrome-host" role="group" aria-label="What the OS types">
            <HostPipeline />
          </div>
          {#key usb}
            <div class="host-legend-wrap" bind:this={layerStrip}>
              <HostLegendPicker forceOpen={!usb && tourExpandLegend} />
            </div>
          {/key}
        </div>
      {/if}
    </div>
  </div>

  <div class="board-stack" class:usb onclickcapture={selectUsbKey}>
    {#if editor.definitions && boardLayout && boardKeymap}
      <Keyboard
        layout={boardLayout}
        keymap={boardKeymap}
        onBoardWidth={width => (boardWidth = width)}
        onUpdate={next => { if (!usb) editor.updateKeymap(next) }}
        hostView={editor.hostLegend}
        layerView={editor.layerView}
        legendHover={editor.legendHover}
        displaySlots={editor.displaySlots}
        displayPreviews={editor.displayPreviews}
        schemeMode={editor.schemeMode}
      />
    {/if}
  </div>
  </div>

  {#if editor.source === 'demo' && editor.draftKeymap}
    <CoachTour
      showGithub={config.enableGitHub}
      restartKey={tourRestartKey}
      bind:expandLegend={tourExpandLegend}
      onPasteKeymap={() => (openSourceRequest = 'clipboard')}
      onConnectGithub={
        config.enableGitHub ? () => (openSourceRequest = 'github') : undefined
      }
    />
  {/if}

  {#if config.releaseLabel}
    <footer class="app-footer" aria-label="Deployed release">
      <span class="app-release">{config.releaseLabel}</span>
    </footer>
  {/if}
</Loader>

{#if clipboardExport}
  <ClipboardExportSheet
    code={clipboardExport.code}
    copied={clipboardExport.copied}
    warnings={clipboardExport.warnings}
    onCopied={clipboardExport.onCopied}
    onClose={() => (clipboardExport = null)}
  />
{/if}
{#if printSource}
  {#await import('./lib/components/KeymapPdf.svelte')}
    <p role="status">Loading PDF preview…</p>
  {:then { default: KeymapPdf }}
    <KeymapPdf source={printSource} onclose={() => printSource = null} />
  {:catch}
    <p role="alert">Could not load PDF preview. <button onclick={() => printSource = null}>Dismiss</button></p>
  {/await}
{/if}
{#if settingsOpen && !usb && editor.draftKeymap}
  {#key editor._selectGeneration}
    <BoardSettings onclose={() => settingsOpen = false} />
  {/key}
{/if}
{#if colorAnimationsOpen && editor.draftKeymap && editor.layout?.length}
  {#key editor._selectGeneration}
    <ColorAnimations
      layout={editor.layout}
      keyboard={editor.layoutKeyboard ?? (editor.draftKeymap.keyboard === 'unknown' ? undefined : editor.draftKeymap.keyboard)}
      bindings={boardKeymap?.layers ?? editor.draftKeymap.layers}
      source={editor.source}
      confPath={editor.displayConfig?.confPath}
      report={editor.displayConfig?.underglow}
      layers={editor.hostLegendLayerNames}
      staged={editor.stagedUnderglow}
      stageBlocker={editor.firmwareEditBlocker()}
      saving={editor.saving}
      onstage={patch => editor.stageUnderglow(patch)}
      onclose={() => colorAnimationsOpen = false}
    />
  {/key}
{/if}

<!-- Inside the Svelte mount so portaled dialogs still receive delegated clicks. -->
<div id="modal-root"></div>

<style>
  .app-body {
    grid-area: body;
    min-height: 0;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  .usb-limits {
    flex: none;
    margin: 0;
    padding: 6px 12px;
    background: var(--surface);
    color: var(--text);
    font-size: var(--font-sm);
    line-height: 1.4;
    border-inline-start: 4px solid var(--accent);
  }

  .app-body :global(button[aria-describedby="usb-limits"]) {
    opacity: 1;
    color: var(--text);
    background: var(--surface-sunken);
    border: 1px dashed var(--text-muted);
    cursor: not-allowed;
  }

  .app-body :global(.usb-scheme) {
    border-color: var(--text-muted);
  }

  .board-stack.usb :global(.layer-slot .code) {
    color: var(--key-ink);
  }

  .app-top {
    flex: 0 1 auto;
    min-width: 0;
    min-height: 0;
    overflow: auto;
    scroll-padding-block: 6px;
    scrollbar-width: thin;
    scrollbar-color: var(--border-strong) var(--stage-bg);
    padding: 6px 8px 4px;
    background: var(--stage-bg);
  }

  .chrome-editor {
    display: flex;
    flex-direction: column;
    gap: 6px;
    max-width: var(--chrome-width, 100%);
    margin-inline: auto;
  }

  .chrome-corner {
    grid-area: corner;
    /* Anchor the feedback panel below the entire row when the intro wraps. */
    align-self: stretch;
    justify-self: end;
    z-index: 6;
    display: inline-flex;
    flex-wrap: nowrap;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
    margin: 4px 8px 4px 0;
  }

  @media (width > 1600px) {
    .chrome-corner {
      margin-right: 0;
    }
  }

  .chrome-corner :global(.tour-reopen) {
    height: var(--chrome-h);
    padding: 0 8px;
    font-size: var(--font-sm, 0.85rem);
  }

  .app-chrome {
    position: relative;
    z-index: 5;
    flex: 0 1 auto;
    min-width: 0;
    max-width: 100%;
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 8px;
    padding: 0;
    font-size: var(--font-md);
    background: transparent;
    border: none;
    box-shadow: none;
  }

  .chrome-lane {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 10px;
    max-width: 100%;
    box-sizing: border-box;
    padding: 4px 8px;
    background: var(--surface);
    border: 1px solid var(--border-soft);
    border-radius: 10px;
    box-shadow: 0 1px 2px color-mix(in srgb, var(--shade) 6%, transparent);
  }

  @media (min-width: 75rem) {
    .chrome-lane.loaded {
      column-gap: 6px;
      padding-inline: 6px;
    }

    .chrome-lane.loaded .chrome-group {
      column-gap: 4px;
    }

    .chrome-lane :global(.legend-view) {
      padding-inline-start: 6px;
      border-inline-start: 1px solid var(--border-soft);
    }

    .chrome-lane.loaded :global(.ui-btn:not([data-variant='icon']):not(.source-trigger)) {
      padding-inline: 6px;
    }
  }

  @media (min-width: 75rem) and (max-width: 90rem) {
    .chrome-lane.loaded,
    .chrome-lane.loaded .chrome-group {
      column-gap: 3px;
    }

    .chrome-lane.loaded :global(.view-toggle) {
      padding-inline: 4px;
      gap: 3px;
    }
  }

  .chrome-firmware > .lane-label {
    gap: 5px;
    text-transform: none;
    letter-spacing: 0.04em;
  }

  .brand-logo {
    display: block;
    width: 18px;
    height: 18px;
    flex-shrink: 0;
    border-radius: 4px;
  }

  .chrome-firmware > .lane-label.loading {
    color: var(--accent);
    animation: zmkee-loading-pulse 1.1s ease-in-out infinite;
  }

  @keyframes zmkee-loading-pulse {
    0%,
    100% {
      opacity: 0.45;
    }
    50% {
      opacity: 1;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .chrome-firmware > .lane-label.loading {
      animation: none;
    }
  }

  .chrome-draft :global(.publish-status.stacked) {
    white-space: pre-line;
    line-height: 1.1;
    font-size: var(--font-xs);
  }

  .chrome-draft :global(.restore-draft) {
    height: var(--chrome-h);
  }

  .chrome-tools {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 6px 12px;
    min-width: 0;
    padding: 4px 8px;
    background: var(--surface);
    border: 1px solid var(--border-soft);
    border-radius: 10px;
  }

  .chrome-host {
    flex: 1 1 100%;
  }

  .chrome-group {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 6px;
    min-width: 0;
    max-width: 100%;
  }

  .actions-publish,
  .history-publish {
    flex-wrap: nowrap;
    gap: 4px;
  }

  .history-publish:empty,
  .actions-publish:empty {
    display: none;
  }

  .actions-publish :global(.ui-btn) {
    flex-shrink: 0;
  }

  .chrome-source {
    align-items: flex-end;
  }

  .demo-status {
    display: block;
    margin-top: 2px;
    color: var(--text-muted);
    font-size: var(--font-xs);
  }

  @media (max-width: 26rem) {
    :global(.site-intro) {
      padding: 4px 8px;
      font-size: var(--font-xs);
      line-height: 1.2;
    }
  }

  .board-stack {
    flex: 1 0 0;
    min-height: min(15rem, 42dvh);
    min-width: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    background: var(--stage-bg);
  }

  @media (min-width: 75rem) {
    /* Let long layer tables scroll in .app-top before the board gets too short. */
    .board-stack {
      min-height: min(20rem, 45dvh);
    }
  }

  .board-stack :global(.keyboard-root) {
    min-width: 0;
    min-height: 0;
  }

  @media (max-width: 30rem) {
    /* Keep the width measured by the board fitter inside a local scrollport. */
    .board-stack :global(.keyboard-column) {
      overflow-x: auto;
      scrollbar-width: thin;
      scrollbar-color: var(--border-strong) var(--stage-bg);
    }

    .board-stack :global(.keyboard-stage) {
      min-width: 38rem;
    }
  }

  .host-legend-wrap {
    flex: 1 1 36rem;
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px 12px;
    min-width: 0;
    box-sizing: border-box;
  }

  .save-notice {
    flex: 1 1 100%;
    margin: 0;
    padding: 8px 12px;
    font-size: var(--font-sm);
    line-height: 1.4;
    overflow-wrap: anywhere;
    border-radius: 5px;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.12);
  }

  .save-notice p {
    margin: 0;
  }

  .save-notice p + p {
    margin-top: 4px;
  }

  .save-notice a {
    color: inherit;
    font-weight: 600;
    text-decoration: underline;
  }

  .save-notice.warning {
    background: var(--warn-wash);
    color: var(--warn-ink);
  }

  .save-notice.error {
    background: var(--danger-wash);
    color: var(--danger-ink);
  }

  .save-notice-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 8px;
  }

  .app-footer {
    grid-area: footer;
    flex: 0 0 auto;
    display: flex;
    justify-content: flex-end;
    padding: 2px 10px 4px;
    background: var(--stage-bg);
    color: var(--text-muted);
    font-size: var(--font-xs, 0.72rem);
    line-height: 1.2;
  }

  .app-release {
    color: light-dark(#555, var(--text-muted));
    font-variant-numeric: tabular-nums;
  }
</style>
