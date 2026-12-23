<script lang="ts">
  import { onDestroy } from 'svelte'
  import {
    DEMO_CATALOG,
    loadDemo,
    readStoredDemoId,
    writeStoredDemoId,
    type DemoCatalogEntry
  } from '../../../demo/catalog'
  import { INFO_JSON_LAYOUT_TOOL_LINK } from '../../../keymap-save-warnings'
  import type { LayoutKey } from '@keymap-editor/keymap-core'
  import type { DemoKeyboardSelection } from '../../../editor/types'
  import LayoutThumb from './LayoutThumb.svelte'
  import './Picker.css'

  interface Props {
    onSelect: (event: DemoKeyboardSelection) => void
    /** Ask the source menu to switch to Clipboard. */
    onConnectClipboard?: () => void
    /** Ask the source menu to switch to GitHub. */
    onConnectGithub?: () => void
    showGithubCta?: boolean
    /** When false, defer loading other catalog thumbnails until the menu opens. */
    open?: boolean
    /** Report in-flight demo loading state to parent chrome. */
    onStatus?: (status: { loading: boolean }) => void
  }

  let {
    onSelect,
    onConnectClipboard,
    onConnectGithub,
    showGithubCta = true,
    open = true,
    onStatus
  }: Props = $props()

  let cards = $state<
    {
      entry: DemoCatalogEntry
      layout: LayoutKey[]
      displayBadge: string | null
    }[]
  >([])

  let selectedId = $state(readStoredDemoId())
  let error = $state<string | null>(null)
  let loadedId = $state<string | null>(null)
  let catalogLoaded = $state(false)
  let emitGeneration = 0

  onDestroy(() => {
    emitGeneration += 1
    onStatus?.({ loading: false })
  })

  const selectedEntry = $derived(
    DEMO_CATALOG.find(entry => entry.id === selectedId) ?? DEMO_CATALOG[0]
  )

  async function emitDemo(id: string, userInitiated = false) {
    const generation = ++emitGeneration
    error = null
    onStatus?.({ loading: true })
    try {
      const bundle = await loadDemo(id)
      if (generation !== emitGeneration) return
      const already = loadedId === id
      selectedId = id
      loadedId = id
      writeStoredDemoId(id)
      if (already && !userInitiated) return
      onSelect({
        source: 'demo',
        info: bundle.info,
        layout: bundle.layout,
        keymap: bundle.keymap,
        demo: { id: bundle.entry.id, name: bundle.entry.name },
        demoHost: bundle.hostSeeds,
        ...(userInitiated ? { userInitiated: true } : {})
      })
    } catch (err) {
      if (generation !== emitGeneration) return
      error = err instanceof Error ? err.message : 'Failed to load demo'
      console.error(err)
    } finally {
      if (generation === emitGeneration) onStatus?.({ loading: false })
    }
  }

  $effect(() => {
    if (!open || catalogLoaded) return
    let cancelled = false
    void Promise.all(
      DEMO_CATALOG.map(async entry => {
        const { layout, displayBadge } = await loadDemo(entry.id)
        return { entry, layout, displayBadge }
      })
    ).then(next => {
      if (!cancelled) {
        cards = next
        catalogLoaded = true
      }
    })
    return () => {
      cancelled = true
    }
  })

  function choose(id: string) {
    void emitDemo(id, true)
  }

  $effect(() => {
    emitDemo(selectedId)
  })
</script>

<div class="demo-picker">
  <p class="demo-hint">
    Start with a sample keyboard or create a new ZMK layout. Edits stay in this
    browser until you connect your own config.
  </p>

  <ul class="demo-list" role="listbox" aria-label="Starter layouts">
    {#each cards as card (card.entry.id)}
      <li class="demo-item" role="none">
        <button
          type="button"
          class="demo-card"
          class:selected={card.entry.id === selectedId}
          role="option"
          aria-selected={card.entry.id === selectedId}
          onclick={() => choose(card.entry.id)}
        >
          <LayoutThumb
            layout={card.layout}
            label="{card.entry.name} layout"
          />
          <span class="demo-meta">
            <span class="demo-name">{card.entry.name}</span>
            <span class="demo-blurb">{card.entry.blurb}</span>
            {#if card.displayBadge}
              <span class="demo-display-badge">{card.displayBadge}</span>
            {/if}
          </span>
        </button>
        <a
          class="demo-repo"
          href={card.entry.repoUrl}
          target="_blank"
          rel="noreferrer"
        >
          Hardware repo
        </a>
      </li>
    {/each}
    <li class="demo-item" role="none">
      <a
        class="demo-card demo-card-create"
        href={INFO_JSON_LAYOUT_TOOL_LINK.href}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={INFO_JSON_LAYOUT_TOOL_LINK.label}
      >
        <span class="demo-create-thumb" aria-hidden="true">+</span>
        <span class="demo-meta">
          <span class="demo-name">New layout</span>
          <span class="demo-blurb">Create in Shield Wizard</span>
        </span>
        <span class="demo-create-cta" aria-hidden="true">Open Shield Wizard ↗</span>
      </a>
    </li>
  </ul>

  {#if error}
    <p class="demo-error" role="alert">{error}</p>
  {/if}

  {#if onConnectClipboard || (showGithubCta && onConnectGithub)}
    <div class="demo-cta">
      <p>
        Ready for your own keymap?
        {#if selectedEntry}
          You are on the {selectedEntry.name} layout.
        {/if}
      </p>
      <div class="cta-links">
        {#if onConnectClipboard}
          <button type="button" class="cta-link" onclick={() => onConnectClipboard()}>
            Paste .keymap
          </button>
        {/if}
        {#if showGithubCta && onConnectGithub}
          <button type="button" class="cta-link" onclick={() => onConnectGithub()}>
            Connect GitHub…
          </button>
        {/if}
      </div>
    </div>
  {/if}
</div>
