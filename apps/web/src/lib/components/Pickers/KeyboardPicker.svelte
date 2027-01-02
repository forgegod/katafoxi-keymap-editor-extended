<script lang="ts">
  import type { ParsedKeymap } from '@keymap-editor/keymap-core'
  import * as config from '../../config'
  import { loadKeymap, loadLayout, localLayoutKeyboard } from '../../api'
  import { githubChipLabel, githubGateAction } from '../../github/chrome-label.js'
  import github from '../../github/api.svelte.js'
  import { editor } from '../../editor.svelte.js'
  import { compact } from '../../utils'
  import { readStoredDemoId, DEMO_CATALOG } from '../../demo/catalog'
  import type {
    KeyboardSelection,
    KeyboardSelectionSource,
    KeymapPickerPayload
  } from '../../editor/types'
  import { tick } from 'svelte'
  import GithubPicker, { type GithubChromeStatus } from './Github/Picker.svelte'
  import DemoPicker from './Demo/Picker.svelte'
  import ClipboardPicker from './Clipboard/Picker.svelte'
  import FilesystemPicker from './Filesystem/Picker.svelte'
  import SourceMenu from './SourceMenu.svelte'
  import UsbPicker from './UsbPicker.svelte'

  const SOURCE_BLURBS: Record<KeyboardSelectionSource, string> = {
    demo: 'Sample or new layout',
    usb: 'Read a ZMK Studio keyboard over USB',
    clipboard: 'Paste .keymap · no login',
    github: 'Commit to your firmware repo',
    local: 'Dev sibling zmk-config',
    filesystem: 'Open a .keymap from this computer'
  }

  /** Outgoing selection for App → editor.selectKeyboard. */
  type KeymapEvent = KeyboardSelection

  interface Props {
    onSelect: (event: KeymapEvent) => boolean | void | Promise<boolean | void>
    onLogout?: () => void
    /** Switch source and open the menu (coach-tour / Demo CTAs). */
    openSource?: string | null
    onOpenSourceConsumed?: () => void
    /** Notify parent chrome when the active source is busy loading or saving. */
    onBusyChange?: (busy: boolean) => void
  }

  let {
    onSelect,
    onLogout,
    openSource = null,
    onOpenSourceConsumed,
    onBusyChange
  }: Props = $props()

  const sourceChoices = compact([
    { id: 'demo' as const, name: 'Start', blurb: SOURCE_BLURBS.demo },
    { id: 'clipboard' as const, name: 'Clipboard', blurb: SOURCE_BLURBS.clipboard },
    { id: 'usb' as const, name: 'USB', blurb: SOURCE_BLURBS.usb },
    config.enableLocal
      ? { id: 'local' as const, name: 'Local', blurb: SOURCE_BLURBS.local }
      : null,
    config.enableGitHub
      ? { id: 'github' as const, name: 'GitHub', blurb: SOURCE_BLURBS.github }
      : null,
    { id: 'filesystem' as const, name: 'Filesystem', blurb: SOURCE_BLURBS.filesystem }
  ])

  const STORED_SOURCE_ALIASES: Record<string, KeyboardSelectionSource> = {
    start: 'demo',
    demo: 'demo'
  }
  const rawStoredSource = localStorage.getItem('selectedSource')
  const selectedSource = rawStoredSource
    ? (STORED_SOURCE_ALIASES[rawStoredSource] ?? rawStoredSource)
    : null
  const onlySource = sourceChoices.length === 1 ? sourceChoices[0].id : null
  const storedIsChoice = Boolean(
    selectedSource && sourceChoices.some(source => source.id === selectedSource)
  )
  /** Cold start with no remembered source: land on Demo with the board visible. */
  const defaultSource: KeyboardSelectionSource | null =
    onlySource ||
    (storedIsChoice
      ? (selectedSource as KeyboardSelectionSource)
      : selectedSource
        ? null
        : (sourceChoices.find(source => source.id === 'demo')?.id ?? null))

  let source = $state<KeyboardSelectionSource | null>(defaultSource)
  let menuOpen = $state(false)
  let gh = $state<GithubChromeStatus | null>(null)
  let demoName = $state<string | null>(
    DEMO_CATALOG.find(entry => entry.id === readStoredDemoId())?.name ?? null
  )
  let demoLoading = $state(false)
  let clipboardKeyboard = $state<string | null>(null)
  let fsStatus = $state<{ name: string | null; busy: boolean } | null>(null)
  let sourceRequest = 0

  const sourceBusy = $derived(
    (source === 'demo' && demoLoading) ||
      (source === 'github' && !!gh?.loading) ||
      (source === 'filesystem' && !!fsStatus?.busy)
  )

  $effect(() => {
    onBusyChange?.(sourceBusy)
  })

  async function changeSource(next: KeyboardSelectionSource) {
    const request = ++sourceRequest
    if (next !== source && editor.draftKeymap && !await editor.retainWorkForTransition({ browsingSources: true })) return
    if (request !== sourceRequest) return
    source = next
  }

  const gate = $derived(
    source === 'github'
      ? githubGateAction({
          onlySource: sourceChoices.length === 1,
          ready: gh?.ready ?? false,
          authorized: gh?.authorized ?? false,
          appInstalled: gh?.appInstalled ?? false
        })
      : null
  )

  const triggerLabel = $derived.by(() => {
    if (source === 'usb') return 'USB'
    if (source === 'local') return 'Local'
    if (source === 'filesystem') {
      return fsStatus?.name ? `Filesystem · ${fsStatus.name}` : 'Filesystem'
    }
    if (source === 'clipboard') {
      return clipboardKeyboard ? `Clipboard · ${clipboardKeyboard}` : 'Clipboard'
    }
    if (source === 'demo') return demoName ? `Start · ${demoName}` : 'Start'
    if (source !== 'github') return 'Source'
    if (gate === 'login') return 'Login with GitHub'
    if (gate === 'install') return 'Add Repository'
    if (!gh?.ready || !gh.authorized || !gh.appInstalled) return 'GitHub'
    return githubChipLabel(gh.repoFullName, gh.repoFullNames, gh.branch)
  })

  const triggerTitle = $derived.by(() => {
    if (source === 'usb') return 'Connect a ZMK Studio keyboard over USB'
    if (source === 'local') return 'Local files'
    if (source === 'filesystem') {
      return fsStatus?.name
        ? `Filesystem file: ${fsStatus.name}`
        : 'Open a .keymap from this computer (folder discovery is read-only)'
    }
    if (source === 'clipboard') {
      return clipboardKeyboard
        ? `Clipboard keyboard: ${clipboardKeyboard}`
        : 'Paste a .keymap from the clipboard (layout optional)'
    }
    if (source === 'demo') {
      return demoName
        ? `Start with layout: ${demoName}`
        : 'Choose a layout or create one'
    }
    if (source !== 'github') return 'Choose a keymap source'
    if (!gh?.ready || !gh.authorized) return 'Login with GitHub'
    if (!gh.appInstalled) return 'Add a GitHub repository'
    if (gh.repoFullName && gh.branch) return `${gh.repoFullName} · ${gh.branch}`
    if (gh.repoFullName) return gh.repoFullName
    return 'GitHub'
  })

  function sourceTabIndex(id: KeyboardSelectionSource): 0 | -1 {
    if (source === id) return 0
    if (source == null && sourceChoices[0]?.id === id) return 0
    return -1
  }

  async function onSourceGroupKeydown(event: KeyboardEvent) {
    if (
      event.key !== 'ArrowLeft' &&
      event.key !== 'ArrowRight' &&
      event.key !== 'ArrowUp' &&
      event.key !== 'ArrowDown' &&
      event.key !== 'Home' &&
      event.key !== 'End'
    ) {
      return
    }
    const ids: KeyboardSelectionSource[] = sourceChoices.map(choice => choice.id)
    if (ids.length === 0) return
    event.preventDefault()
    const current =
      source && ids.includes(source) ? ids.indexOf(source) : 0
    let next = current
    if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = ids.length - 1
    else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      next = (current + 1) % ids.length
    } else {
      next = (current - 1 + ids.length) % ids.length
    }
    await changeSource(ids[next])
    await tick()
    const radio = document.querySelector(`.source-cards [data-source="${ids[next]}"]`)
    if (radio instanceof HTMLElement) radio.focus()
  }

  function runGate() {
    if (gate === 'login') github.beginLoginFlow()
    else if (gate === 'install') github.beginInstallAppFlow()
  }

  function stampSelection(event: KeymapPickerPayload): KeymapEvent | null {
    // A prior source's async load must not be relabelled as the current source.
    if (!source || !event.keymap) return null
    if ('source' in event && event.source !== source) return null
    const { layout, keymap, warnings } = event
    if (source === 'usb') return 'usb' in event ? event : null

    if (source === 'demo') {
      const demo = 'demo' in event ? event.demo : undefined
      return {
        source: 'demo',
        originalSource: event.originalSource,
        info: event.info,
        layout,
        keymap,
        warnings,
        demo,
        demoHost: 'demoHost' in event ? event.demoHost : undefined
      }
    }

    if (source === 'clipboard') {
      const base =
        typeof keymap.keyboard === 'string' && keymap.keyboard
          ? keymap.keyboard
          : 'clipboard'
      const inferred =
        'clipboardInferredLayout' in event
          ? Boolean(event.clipboardInferredLayout)
          : false
      clipboardKeyboard = inferred ? `${base} (inferred)` : base
      return {
        source: 'clipboard',
        info: event.info,
        layout,
        layoutKeyboard: event.layoutKeyboard,
        keymap,
        warnings,
        clipboardOriginalSource:
          'clipboardOriginalSource' in event
            ? event.clipboardOriginalSource
            : undefined,
        clipboardInferredLayout: inferred || undefined
      }
    }

    if (source === 'github') {
      if (!('github' in event) || !event.github) return null
      return {
        source: 'github',
        github: event.github,
        displayConfig: event.displayConfig,
        info: event.info,
        layoutDiscoveryInput: event.layoutDiscoveryInput,
        layout,
        layoutKeyboard: event.layoutKeyboard,
        keymap,
        warnings,
        preserveSession:
          'preserveSession' in event ? event.preserveSession : undefined,
        hostSnapshot: 'hostSnapshot' in event ? event.hostSnapshot : undefined,
        hostSnapshotError:
          'hostSnapshotError' in event ? event.hostSnapshotError : undefined
      }
    }

    if (source === 'filesystem') {
      if (!('filesystem' in event) || !event.filesystem) return null
      return {
        source: 'filesystem',
        filesystem: event.filesystem,
        layout,
        keymap,
        warnings,
        userInitiated: event.userInitiated
      }
    }

    return { source: 'local', originalSource: event.originalSource, layout, layoutKeyboard: localLayoutKeyboard(event.info), keymap, warnings, info: event.info }
  }

  async function handleKeyboardSelected(event: KeymapPickerPayload): Promise<boolean> {
    const selection = stampSelection(event)
    if (!selection) return false
    const request = ++sourceRequest
    // layer_names: normalizeParsedKeymap at editor accept (cloneParsedKeymap)
    const accepted = await onSelect(selection)
    // A newer gesture or a different live source owns the result now.
    if (request !== sourceRequest) return false
    if (source !== selection.source) return false
    if (accepted !== false && (selection.source !== 'usb' || editor.usbSelection === selection)) {
      if (selection.source === 'demo' && selection.demo) demoName = selection.demo.name
      localStorage.setItem(
        'selectedSource',
        selection.source === 'demo' ? 'start' : selection.source
      )
      if (event.userInitiated) menuOpen = false
      return true
    }
    // Keep USB refusal/retry status visible without changing the accepted source.
    if (selection.source !== 'usb' && editor.source) source = editor.source
    return false
  }

  function connectGithub() {
    void changeSource('github')
    menuOpen = true
  }

  function connectClipboard() {
    void changeSource('clipboard')
    menuOpen = true
  }

  $effect(() => {
    const src = source

    if (src !== 'local') return

    let cancelled = false
    void (async () => {
      const [layout, { originalSource, ...keymap }] = await Promise.all([loadLayout(), loadKeymap()])
      if (cancelled) return
      handleKeyboardSelected({
        ...(Array.isArray(layout) ? { layout } : layout),
        originalSource,
        keymap: keymap as ParsedKeymap
      })
    })()

    return () => {
      cancelled = true
    }
  })

  $effect(() => {
    const next = openSource
    if (!next) return
    if (sourceChoices.some(choice => choice.id === next)) {
      void changeSource(next as KeyboardSelectionSource)
      menuOpen = true
    }
    onOpenSourceConsumed?.()
  })
</script>


<div class="source-fields">
  {#if sourceChoices.length === 1 && source === 'local'}
    <span class="local-source" title="Local files">Local</span>
  {:else}
    <SourceMenu
      label={triggerLabel}
      title={triggerTitle}
      busy={sourceBusy}
      accent={source === 'demo'}
      popup={gate === null}
      viewportBound
      bind:open={menuOpen}
      onActivate={runGate}
    >
      {#if sourceChoices.length > 1}
        <div
          class="source-cards"
          role="radiogroup"
          aria-label="Keymap source"
          tabindex="-1"
          onkeydown={event => void onSourceGroupKeydown(event)}
        >
          {#each sourceChoices as choice}
            <button
              type="button"
              class="source-card"
              class:selected={choice.id === source}
              role="radio"
              aria-checked={choice.id === source}
              tabindex={sourceTabIndex(choice.id)}
              data-source={choice.id}
              title={choice.blurb}
              onclick={() => {
                void changeSource(choice.id)
              }}
            >
              <span class="source-card-name">{choice.name}</span>
              <span class="source-card-blurb">{choice.blurb}</span>
            </button>
          {/each}
        </div>
      {/if}
      {#if source === 'demo'}
        <DemoPicker
          open={menuOpen}
          onStatus={status => (demoLoading = status.loading)}
          isDirty={editor.source === 'demo' && editor.isDirty}
          onSelect={handleKeyboardSelected}
          onConnectClipboard={connectClipboard}
          onConnectGithub={config.enableGitHub ? connectGithub : undefined}
          showGithubCta={config.enableGitHub}
        />
      {/if}
      {#if source === 'clipboard'}
        <ClipboardPicker onSelect={async event => { await handleKeyboardSelected(event) }} />
      {/if}
      {#if source === 'usb'}
        <UsbPicker onSelect={handleKeyboardSelected} onUseClipboard={connectClipboard} />
      {/if}
      {#if source === 'filesystem'}
        <FilesystemPicker
          onSelect={handleKeyboardSelected}
          onUseClipboard={connectClipboard}
          onStatus={status => (fsStatus = status)}
        />
      {/if}
      {#if source === 'github'}
        <GithubPicker
          onSelect={async event => { await handleKeyboardSelected(event) }}
          onStatus={status => (gh = status)}
          {onLogout}
        />
      {/if}
    </SourceMenu>
  {/if}
</div>

<style>
  .source-fields {
    display: flex;
    align-items: center;
  }

  .local-source {
    display: inline-flex;
    align-items: center;
    height: var(--chrome-h);
    color: var(--text);
    font-size: var(--font-md);
  }

  .source-cards {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(7.5rem, 1fr));
    gap: 6px;
    width: 100%;
  }

  .source-card {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    margin: 0;
    padding: 8px 8px 7px;
    color: inherit;
    font: inherit;
    text-align: left;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 6px;
    cursor: pointer;
  }

  .source-card:hover {
    border-color: var(--text-muted);
  }

  .source-card.selected {
    border-color: var(--accent, #2a9d8f);
    box-shadow: inset 0 0 0 1px var(--accent, #2a9d8f);
  }

  .source-card-name {
    font-weight: 600;
    font-size: var(--font-md);
    line-height: 1.2;
  }

  .source-card-blurb {
    color: var(--text-muted);
    font-size: var(--font-sm, 0.85rem);
    line-height: 1.25;
  }
</style>
