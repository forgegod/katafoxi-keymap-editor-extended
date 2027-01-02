<script lang="ts">
  import { onDestroy, onMount } from 'svelte'
  import {
    DEMO_CATALOG,
    loadDemo,
    loadDemoVariant,
    readStoredDemoId,
    writeStoredDemoId,
    type DemoCatalogEntry
  } from '../../../demo/catalog'
  import { writeDemoHardwareOptions, type DemoHardwareOptions } from '../../../demo/hardware-variants'
  import { INFO_JSON_LAYOUT_TOOL_LINK } from '../../../keymap-save-warnings'
  import type { LayoutKey } from '@keymap-editor/keymap-core'
  import type { DemoKeyboardSelection } from '../../../editor/types'
  import LayoutThumb from './LayoutThumb.svelte'
  import './Picker.css'

  interface Props {
    onSelect: (event: DemoKeyboardSelection) => boolean | void | Promise<boolean | void>
    isDirty?: boolean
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
    isDirty = false,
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
  const groups = [
    { control: 'encoders', label: 'Encoders', key: 'encoders', choices: [
      ['None', 'none'], ['Left only', 'left'], ['Left + Right', 'both']
    ] },
    { control: 'columns', label: 'Columns', key: 'layoutName', choices: [
      ['6-col', 'default_layout'], ['5-col', 'five_col_layout']
    ] },
    { control: 'displays', label: 'Displays', key: 'displays', choices: [
      ['On', true], ['Off', false]
    ] }
  ] as const
  type Variant = Awaited<ReturnType<typeof loadDemoVariant>>
  let active = $state.raw<Variant>()
  const hintId = $props.id()
  let pending = $state.raw<'template' | Required<DemoHardwareOptions>>()
  let catalogLoaded = $state(false)
  let emitGeneration = 0

  onDestroy(() => {
    emitGeneration += 1
    onStatus?.({ loading: false })
  })

  const selectedEntry = $derived(
    DEMO_CATALOG.find(entry => entry.id === selectedId) ?? DEMO_CATALOG[0]
  )

  async function emitDemo(id: string, userInitiated = false, requested?: Required<DemoHardwareOptions>) {
    pending = requested ?? 'template'
    const generation = ++emitGeneration
    error = null
    onStatus?.({ loading: true })
    try {
      const next = await loadDemoVariant(id, requested)
      if (generation !== emitGeneration || (requested && isDirty)) return
      const { bundle, variantKey } = next
      const accepted = await onSelect({
        source: 'demo',
        info: bundle.info,
        layout: bundle.layout,
        keymap: bundle.keymap,
        originalSource: bundle.originalSource,
        demo: { id, name: bundle.entry.name, variantKey },
        demoHost: bundle.hostSeeds,
        ...(userInitiated ? { userInitiated: true } : {})
      })
      if (generation !== emitGeneration || accepted === false) return
      selectedId = id
      active = next
      writeStoredDemoId(id)
      if (variantKey) writeDemoHardwareOptions(id, next.options)
    } catch (err) {
      if (generation !== emitGeneration) return
      error = err instanceof Error ? err.message : 'Failed to load demo'
      console.error(err)
    } finally {
      if (generation === emitGeneration) {
        pending = undefined
        onStatus?.({ loading: false })
      }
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

  function preview<K extends keyof DemoHardwareOptions>(key: K, value: Required<DemoHardwareOptions>[K]) {
    if (!active || isDirty || pending === 'template') return
    const current = pending ?? active.options
    if (current[key] === value) return
    const options = { ...current, [key]: value }
    if (active.controls.exclusive) {
      if (key === 'displays' && value) options.encoders = 'none'
      if (key === 'encoders' && value !== 'none') options.displays = false
    }
    void emitDemo(selectedId, false, options)
  }

  onMount(() => { void emitDemo(selectedId) })
</script>

<div class="demo-picker">
  {#if active?.variantKey}
    <section class="demo-hardware" aria-label="Hardware options">
      <strong>Hardware options</strong>
      <div class="hardware-groups">
        {#each groups as group}
          {#if active.controls[group.control]}
            <div class="hardware-group" role="group" aria-label={group.label}
              aria-describedby={active.controls.exclusive && group.control !== 'columns' ? hintId : undefined}>
              <span>{group.label}</span>
              <div class="hardware-segments">
                {#each group.choices as [label, value]}
                  <button
                    type="button"
                    disabled={isDirty || pending === 'template'}
                    aria-pressed={active.options[group.key] === value}
                    onclick={() => preview(group.key, value)}
                  >{label}</button>
                {/each}
              </div>
            </div>
          {/if}
        {/each}
      </div>
      <div role="status" aria-atomic="true">
        {#if active.controls.exclusive}
          <p id={hintId}>
            Displays and encoders share the inner slots.
            {#if active.options.displays}
              Encoders are off while displays are on.
            {:else if active.options.encoders !== 'none'}
              Displays are off while encoders are on.
            {:else}
              Turning one on turns the other off.
            {/if}
          </p>
        {/if}
        {#if isDirty}
          <p>Discard changes to switch hardware options</p>
        {/if}
      </div>
    </section>
  {/if}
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
          onclick={() => void emitDemo(card.entry.id, true)}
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
