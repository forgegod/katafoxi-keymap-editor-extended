<script lang="ts">
  import { getSharpMipDisplayCatalog } from '@keymap-editor/keymap-core'
  import { onMount } from 'svelte'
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
  import ThemeToggle from './lib/components/ThemeToggle.svelte'
  import HostBasicGaps from './lib/components/HostBasicGaps.svelte'
  import HostLegendPicker from './lib/components/HostLegendPicker.svelte'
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
  let openSourceRequest = $state<string | null>(null)
  let tourExpandLegend = $state(false)
  let tourRestartKey = $state(0)
  let clipboardExport = $state<ClipboardCopySheet | null>(null)
  let sourceBusy = $state(false)
  const zmkBusy = $derived(sourceBusy || editor.saving || editor.hostRecoveryBusy)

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

  async function initialize() {
    editor.initCatalogs()
    await editor.restoreHostProfiles()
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
    if (ok) buildRefresh += 1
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
    if (!gh) return
    const ok = window.confirm(
      'Discard the restored browser draft and reload the latest version from GitHub?\n\nCopy .keymap first if you want a backup. This cannot be undone with Undo.'
    )
    if (!ok) return
    const discarded = await editor.discardDraft()
    if (!discarded) return
    try {
      const selection = gh.keymapPath
        ? [{ keymapPath: gh.keymapPath, ...(gh.ownershipMode ? { expectedMode: gh.ownershipMode } : {}) }]
        : []
      const response = await github.fetchLayoutAndKeymap(gh.repository, gh.branch, ...selection)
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
      editor.applySaveFailure(
        (err as { response?: { data?: unknown } })?.response?.data ?? {
          errors: [err instanceof Error ? err.message : 'Failed to reload latest commit from GitHub']
        }
      )
    }
  }
</script>

<Loader load={initialize}>
  <div class="app-top">
    <div class="chrome-editor">
      <!-- Pipeline chrome: buttons use Common/Button (not #actions descendant styles). -->
      <div class="app-chrome" id="actions">
        <div class="chrome-pipelines">
          <div class="chrome-lane chrome-zmk" aria-label="What the firmware sends">
            <span
              class="lane-label"
              class:loading={zmkBusy}
              aria-busy={zmkBusy || undefined}
              title="What the firmware sends — source, edit history, and publish"
            >ZMKee</span>

            {#if editor.draftKeymap && (editor.isPublishDirty || editor.source !== 'demo')}
              <div class="chrome-group chrome-draft">
                <ChromeStatus
                  class="publish-status{editor.source === 'filesystem' ? ' filesystem' : ''}{!editor.isDirty && editor.isHostRepoDirty
                    ? ' stacked'
                    : ''}"
                  dirty={editor.isPublishDirty || editor.hasLocalHostRecovery || editor.hasPendingFirmwareRecovery || (editor.source === 'usb' && !!editor.usbStatus?.dirty)}
                  label={editor.source === 'usb' ? editor.usbStatus?.state === 'disconnected' ? 'USB disconnected' : editor.usbStatus?.dirty ? 'USB unsaved' : 'USB settings' : editor.source === 'filesystem' ? editor.statusText.split(';')[0] : editor._omitHostKeymapSnapshotOnCommit && editor.hasLocalHostRecovery ? 'Browser-local' : editor.hasPendingFirmwareRecovery ? 'Recovery' : editor.isPublishDirty
                    ? editor.isDirty
                      ? 'Changed'
                      : 'Host\nchanged'
                    : editor.source === 'clipboard'
                      ? 'Ready'
                      : 'Saved'}
                  title={editor.statusText}
                />
                {#if editor.source !== 'usb'}
                <Button
                  variant="danger"
                  class="discard-draft"
                  title={editor.source === 'filesystem'
                    ? 'Revert firmware to the verified browser baseline; does not resolve a pending save attempt or change disk or host files'
                    : editor.isDirty
                    ? 'Revert all unpublished edits to the last loaded keymap'
                    : editor.source === 'github' && editor.isHostRepoDirty
                    ? 'No unpublished firmware edits to discard — only the host layout differs from the repo (use Discard host changes in the HOST lane)'
                    : 'No unpublished edits to discard'}
                  disabled={!editor.isDirty || editor.saving}
                  onclick={() => {
                    const ok = window.confirm(
                      editor.source === 'filesystem'
                        ? 'Discard the mutable firmware draft and restore its verified browser baseline? This does not resolve a pending save attempt, read or change disk files, or discard host edits.\n\nThis cannot be undone with Undo.'
                        : 'Discard all unpublished edits and restore the last loaded keymap?\n\nThis cannot be undone with Undo.'
                    )
                    if (!ok) return
                    void editor.discardDraft()
                  }}
                >
                  {editor.source === 'filesystem' ? 'Discard firmware draft' : 'Discard draft'}
                </Button>
                {/if}
              </div>
            {/if}

            <div class="chrome-group chrome-source">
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
              <div class="chrome-group actions-history">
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
                      previewOnly={editor.source !== 'github' || !editor.displayConfig?.confPath}
                      saving={editor.saving}
                      onStage={staged => editor.stageDisplayConfig(staged)}
                      onCancel={() => editor.stageDisplayConfig(null)}
                    />
                  {/key}
                {/key}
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
              </div>
            {/if}

            <div class="chrome-group actions-publish">
              {#if editor.source === 'filesystem'}
                <Button
                  variant="outline"
                  title="Open filesystem Save, reconnect and recovery controls"
                  onclick={() => (openSourceRequest = 'filesystem')}
                >Filesystem actions</Button>
              {/if}
              {#if editor.source === 'demo'}
                <span
                  class="demo-status"
                  title="Starter layout edits stay in this browser. Connect GitHub or Local to save a real config."
                >
                  Start — not saved to a repo
                </span>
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
                  disabled={!editor.isPublishDirty || editor.saving}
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

          {#if editor.draftKeymap}
            <div class="chrome-lane chrome-host" aria-label="What the OS types">
              <HostPipeline />
              {#if editor.source === 'github' && editor._omitHostKeymapSnapshotOnCommit && editor.hasLocalHostRecovery}
                <Button variant="danger" disabled={editor.hostRecoveryBusy || editor.saving} onclick={() => void editor.discardLocalHostEdits()}>
                  Discard local host edits
                </Button>
              {:else if editor.source === 'github' && !editor._omitHostKeymapSnapshotOnCommit && editor.isHostRepoDirty}
                <Button
                  variant="danger"
                  title="Revert the host layout to the GitHub repository baseline (or default system English if none is committed)"
                  disabled={editor.hostRecoveryBusy || editor.saving}
                  onclick={() => {
                    const ok = window.confirm(
                      'Discard unpublished host layout changes and revert to the GitHub repository baseline (or default system English if no host snapshot is committed)?\n\nFirmware edits and remote GitHub files are unchanged.'
                    )
                    if (!ok) return
                    void editor.discardHostRepoChanges()
                  }}
                >
                  Discard host changes
                </Button>
              {/if}
            </div>
          {/if}
        </div>

        {#if editor.source === 'filesystem'}
          <div class="save-notice warning" role="status" aria-label="Filesystem firmware status">{editor.statusText}</div>
        {/if}
        {#if editor.source === 'github' && editor._omitHostKeymapSnapshotOnCommit}
          <div class="save-notice warning" role="status" aria-label="Host publication status">{editor.statusText}</div>
        {/if}
        {#if editor.saveNotice}
          <div
            class="save-notice"
            class:warning={editor.saveNotice.kind === 'warning'}
            class:error={editor.saveNotice.kind === 'error'}
            role={editor.saveNotice.kind === 'error' ? 'alert' : 'status'}
          >
            {#each editor.saveNotice.messages as message}
              <p>{message}</p>
            {/each}
            {#each editor.saveNotice.links ?? [] as link}
              <p>
                <a href={link.href} target="_blank" rel="noopener noreferrer"
                  >{link.label}</a
                >
              </p>
            {/each}
            {#if editor.saveNotice.recovery === 'stale-github-base' && editor.source === 'github' && editor.draftKeymap && editor.layout}
              <div class="save-notice-actions">
                <Button variant="outline" onclick={() => void handleBackupDraftCopy()}>
                  Copy .keymap
                </Button>
                <Button variant="danger" onclick={() => void handleDiscardAndReloadGithub()}>
                  Discard draft &amp; reload latest
                </Button>
              </div>
            {/if}
          </div>
        {/if}
      </div>

      {#if editor.draftKeymap}
        <div class="chrome-tools" aria-label="Legend tools">
          <div class="host-legend-wrap">
            <HostLegendPicker forceOpen={tourExpandLegend} />
            <HostBasicGaps />
          </div>
        </div>
      {/if}
    </div>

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

  <div class="board-stack">
    {#if editor.definitions && editor.layout && editor.draftKeymap}
      <Keyboard
        layout={editor.layout}
        keymap={editor.draftKeymap}
        onUpdate={next => editor.updateKeymap(next)}
        hostView={editor.hostLegend}
        layerView={editor.layerView}
        legendHover={editor.legendHover}
        displaySlots={editor.displaySlots}
        displayPreviews={editor.displayPreviews}
        schemeMode={editor.schemeMode}
      />
    {/if}
  </div>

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
<!-- Inside the Svelte mount so portaled dialogs still receive delegated clicks. -->
<div id="modal-root"></div>

<style>
  .app-top {
    flex: none;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas: 'editor corner';
    align-items: start;
    gap: 6px 16px;
    padding: 6px 8px 0;
    background: var(--stage-bg);
  }

  .chrome-editor {
    grid-area: editor;
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 6px 16px;
  }

  .chrome-corner {
    grid-area: corner;
    justify-self: end;
    z-index: 6;
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
  }

  @media (max-width: 48rem) {
    .app-top {
      grid-template-columns: minmax(0, 1fr);
      grid-template-areas: 'corner' 'editor';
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

  .chrome-pipelines {
    display: flex;
    flex: 0 0 auto;
    flex-direction: column;
    align-items: flex-start;
    gap: 6px;
    max-width: 100%;
  }

  /* Each pipeline is its own sausage; stage shows in the gap between. */
  .chrome-lane {
    display: flex;
    flex: 0 0 auto;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: 4px 6px;
    max-width: 100%;
    box-sizing: border-box;
    padding: 4px 8px;
    background: var(--surface);
    border: 1px solid var(--border-soft);
    border-radius: 10px;
    box-shadow: 0 1px 2px color-mix(in srgb, var(--shade) 6%, transparent);
  }

  /* Tight label column + fixed status slot so Draft/Changed dots share an edge. */
  .chrome-pipelines :global(.lane-label) {
    width: 3.4rem;
    margin-right: 0;
  }

  .chrome-zmk :global(.lane-label) {
    text-transform: none;
    letter-spacing: 0.04em;
  }

  .chrome-zmk :global(.lane-label.loading) {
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
    .chrome-zmk :global(.lane-label.loading) {
      animation: none;
    }
  }

  .chrome-pipelines :global(.chrome-status) {
    box-sizing: border-box;
    width: 5.5rem;
    min-width: 5.5rem;
    justify-content: flex-start;
  }

  .chrome-pipelines :global(.publish-status.filesystem) {
    width: auto;
  }

  /* Two-line host-repo dirty label inside the fixed status slot. */
  .chrome-pipelines :global(.chrome-status.stacked) {
    white-space: pre-line;
    line-height: 1.1;
    font-size: var(--font-xs);
    align-items: center;
  }

  .chrome-pipelines :global(.host-pipeline) {
    flex-wrap: wrap;
    gap: 4px 6px;
  }

  .chrome-tools {
    position: relative;
    z-index: 4;
    flex: 1 1 auto;
    min-width: 0;
    padding: 0 0 2px 6px;
    border-left: 1px solid var(--border-soft);
  }

  @media (max-width: 48rem) {
    .chrome-tools {
      padding: 4px 0 2px;
      border-left: 0;
      border-top: 1px solid var(--border-soft);
    }
  }

  /* The view toggles can wrap above the legend table when they need more room. */
  .chrome-tools :global(.legend-body) {
    max-width: 100%;
    flex-wrap: wrap;
  }

  @media (max-width: 30rem) {
    .chrome-tools :global(.legend-view) {
      width: auto;
      max-width: 100%;
      flex-direction: row;
      flex-wrap: wrap;
      align-items: flex-start;
      border-right: 0;
      border-radius: 5px;
    }
  }

  .chrome-group {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .chrome-source {
    align-items: flex-end;
  }

  .actions-history {
    gap: 4px;
  }

  .demo-status {
    display: inline-flex;
    align-items: center;
    min-height: var(--chrome-h);
    color: var(--text-muted);
    font-size: var(--font-sm, 0.85rem);
  }

  .board-stack {
    flex: 1;
    min-height: 0;
    min-width: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    background: var(--stage-bg);
  }

  .board-stack :global(.keyboard-root),
  .board-stack :global(.keyboard-stage) {
    grid-column: 1;
    grid-row: 1;
    min-width: 0;
    min-height: 0;
  }

  @media (max-width: 30rem) {
    .app-top {
      flex-shrink: 1;
      overflow-y: auto;
    }

    /* Reserve space to fit the board even when the header needs to scroll. */
    .board-stack {
      min-height: min(8rem, 25dvh);
    }

    /* Keep expanded legend controls in the header's scrollable flow. */
    .chrome-tools :global(.legend-panel.overlay) {
      position: relative;
    }

    .chrome-tools :global(.legend-sizer.holding) {
      display: none;
    }

    .chrome-tools :global(.lang-list) {
      max-height: min(20rem, 70vh, var(--legend-popover-max-height, 70vh));
    }

    .chrome-tools :global(.delete-confirm) {
      position: fixed;
      inset: 50% auto auto 50%;
      transform: translate(-50%, -50%);
    }
  }

  .host-legend-wrap {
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
    font-variant-numeric: tabular-nums;
    opacity: 0.8;
  }
</style>
