<script lang="ts">
  import { tick } from 'svelte'
  import {
    HOST_ASSEMBLY_LIMIT, HOST_ASSEMBLY_LABEL_LIMIT, HOST_OS_TAGS,
    assignHostLanguageLayout, hostLayoutChoice, macOsBuiltinReplacements,
    type HostOsTag
  } from '@keymap-editor/keymap-core'
  import { editor } from '../editor.svelte.js'
  import { legendPopover } from '../actions/legend-popover'
  import { clickOutside } from '../actions/click-outside'
  import { pushEscapeHandler } from '../escape-stack'
  import Modal from './Common/Modal.svelte'
  import Button from './Common/Button.svelte'
  import LangFlag from './LangFlag.svelte'

  const osNames = { win: 'Win', linux: 'Linux', macos: 'macOS', any: 'Any OS' }
  const chips = $derived(
    editor.hostAssemblies.map(assembly => {
      const description = editor.hostAssemblyLabel(assembly.view)
      const prefix = assembly.osTag ? osNames[assembly.osTag] + ' · ' : ''
      return {
        id: assembly.id,
        label: prefix + (assembly.label || description),
        description,
        prefix,
        customName: assembly.label,
        osTag: assembly.osTag,
        parts: editor.hostAssemblyParts(assembly.view),
        active: editor.hostAssemblyActive(assembly)
      }
    })
  )
  const panelId = $props.id()
  let open = $state(false)
  let trigger: HTMLButtonElement
  let tagSelect = $state<HTMLSelectElement>()
  let panel = $state<HTMLDivElement>()
  const active = $derived(chips.find(chip => chip.active))
  const replacements = $derived(macOsBuiltinReplacements(editor.hostLegend))
  const suggestedTag = $derived.by(() => {
    const { columns, osTag } = editor.hostLegend
    if (active) return active.osTag ?? ''
    return osTag ?? (columns.length && columns.every(column =>
      hostLayoutChoice(column.layoutId)?.osTag === 'macos') ? 'macos' : '')
  })
  let saveTag = $state<HostOsTag | ''>('')

  async function useBuiltins() {
    const next = replacements.reduce((view, choice) =>
      assignHostLanguageLayout(view, choice.language, choice.id), editor.hostLegend)
    void editor.commitHostMap(next)
    await tick()
    if (tagSelect) (tagSelect.disabled ? trigger : tagSelect).focus()
  }

  $effect(() => {
    if (!open) return
    void editor.hostLegend
    saveTag = suggestedTag
  })

  $effect(() => {
    if (!open) return
    return pushEscapeHandler(() => {
      open = false
      trigger.focus()
    })
  })

  let editing = $state('')
  let label = $state('')
  let osTag = $state<HostOsTag | ''>('')
  let error = $state('')
  let pending = $state(false)
  const selected = $derived(chips.find(chip => chip.id === editing))

  async function remember() {
    void editor.rememberHostAssembly({ label: editor.hostLegend.label, osTag: saveTag || undefined })
    await tick()
    panel?.querySelector<HTMLButtonElement>('.show[aria-pressed="true"]')?.focus()
  }

  async function forget(id: string, index: number) {
    void editor.forgetHostAssembly(id)
    await tick()
    const buttons = panel?.querySelectorAll<HTMLButtonElement>('.forget')
    const next = buttons?.[index] ?? buttons?.[index - 1] ?? tagSelect
    next?.focus()
  }

  function edit(chip: (typeof chips)[number]) {
    label = chip.customName ?? ''
    osTag = chip.osTag ?? ''
    error = ''
    editing = chip.id
  }

  async function save(duplicate = false) {
    if (pending) return
    pending = true
    try {
      const result = await editor.editHostAssembly(editing, {
        label: label.trim() || undefined, osTag: osTag || undefined
      }, duplicate)
      if (result) error = result
      else editing = ''
    } finally {
      pending = false
    }
  }

  const saved = $derived(editor.hostAssemblySaved())
  const blocked = $derived(editor.hostAssemblyRememberBlocked())
  const hintId = panelId + '-hint'
  const saveHint = $derived(
    saved
      ? 'Current pair saved.'
      : blocked
        ? 'Forget a saved pair to make room.'
        : chips.length === 0 ? 'Keep these language and layout choices.' : ''
  )
</script>

<div class="pairs" use:clickOutside={{ enabled: open && !editing, handler: () => (open = false) }}>
  <button type="button" class="pairs-trigger" bind:this={trigger}
    aria-expanded={open} aria-controls={open ? panelId : undefined}
    onclick={() => (open = !open)}>
    <span>Pairs: {active?.label ?? (chips.length || 'Unsaved')}</span>
    <span aria-hidden="true">▾</span>
  </button>
  {#if open}
    <div id={panelId} bind:this={panel} class="assemblies" use:legendPopover role="group" aria-label="Saved layout pairs">
      {#if chips.length}
        <span class="saved-count">Saved pairs ({chips.length}/{HOST_ASSEMBLY_LIMIT}):</span>
      {/if}
      {#each chips as chip, chipIndex (chip.id)}
        <span class="chip" class:on={chip.active} aria-current={chip.active ? 'true' : undefined}>
          <button
            type="button"
            class="show"
            aria-pressed={chip.active}
            aria-label={chip.label}
            title={chip.label}
            onclick={() => void editor.showHostAssembly(chip.id)}
          >
            {#if chip.prefix}<span>{chip.prefix}</span>{/if}
            {#if chip.customName}
              <span class="name">{chip.customName}</span>
            {:else}
              {#each chip.parts as part, index (part.language)}
                {#if index > 0}<span class="plus" aria-hidden="true">{' + '}</span>{/if}
                <span class="part">
                  <LangFlag language={part.language} alt="" />
                  <span class="name">{part.layoutName}</span>
                </span>
              {/each}
            {/if}
          </button>
          <button type="button" class="edit" aria-label="Edit assembly {chip.label}"
            title="Edit assembly {chip.label}" onclick={() => edit(chip)}>
            Edit
          </button>
          <button
            type="button"
            class="forget"
            aria-label="Forget {chip.label}"
            title="Forget {chip.label}"
            onclick={() => void forget(chip.id, chipIndex)}
          >
            ×
          </button>
        </span>
      {/each}
      <label class="tag">Operating system
        <select bind:this={tagSelect} bind:value={saveTag} disabled={saved || blocked}>
          <option value="">No OS tag</option>
          {#each HOST_OS_TAGS as tag}
            <option value={tag}>{osNames[tag]}</option>
          {/each}
        </select>
      </label>
      <Button
        variant="accentOutline"
        class="remember"
        disabled={saved || blocked}
        aria-describedby={saveHint ? hintId : undefined}
        onclick={remember}
      >
        Save layout pair
      </Button>
      {#if saveHint}<span class="save-hint" id={hintId}>{saveHint}</span>{/if}
      <span class="save-hint">The optional tag organizes pairs. Profiles determine the symbols.</span>
      {#if replacements.length}
        <Button class="use-builtins" onclick={useBuiltins}>
          Use macOS built-in layouts ({replacements.map(choice => choice.language.toUpperCase()).join(', ')})
        </Button>
      {/if}
    </div>
  {/if}
</div>

{#if selected}
  <Modal ariaLabel="Edit layout assembly" onBackdrop={() => (editing = '')}>
    <form class="assembly-editor" onsubmit={event => { event.preventDefault(); void save() }}>
      <h2>Edit layout assembly</h2>
      <span>{selected.description}</span>
      <label>Assembly label
        <input bind:value={label} maxlength={HOST_ASSEMBLY_LABEL_LIMIT} placeholder="Use profile names" />
      </label>
      <label>Operating system
        <select value={osTag} onchange={event => (osTag = event.currentTarget.value as HostOsTag | '')}>
          <option value="">No OS tag</option>
          {#each HOST_OS_TAGS as tag}
            <option value={tag}>{osNames[tag]}</option>
          {/each}
        </select>
      </label>
      <span>Tags organize saved pairs. Choose each language’s profile to change its symbols.</span>
      {#if error}<span role="alert">{error}</span>{/if}
      <div class="actions">
        <Button type="submit" variant="accent" disabled={pending}>Save</Button>
        <Button disabled={pending || chips.length >= HOST_ASSEMBLY_LIMIT}
          onclick={() => void save(true)}>Save as copy</Button>
        <Button onclick={() => (editing = '')}>Cancel</Button>
      </div>
    </form>
  </Modal>
{/if}

<style>
  .assembly-editor {
    display: grid;
    gap: 12px;
    box-sizing: border-box;
    width: min(24rem, 92vw);
    max-height: calc(100vh - 96px);
    overflow: auto;
    overflow-wrap: anywhere;
    padding: 18px;
    border-radius: 10px;
    background: var(--surface);
    color: var(--text);
    font-size: var(--font-md);
  }

  .assembly-editor h2 { margin: 0; font-size: var(--font-xl); }
  .assembly-editor label { display: grid; gap: 4px; min-width: 0; }
  .assembly-editor input, .assembly-editor select {
    min-width: 0;
    padding: 6px;
    font: inherit;
    border-radius: 5px;
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border-strong);
  }

  .actions { display: flex; flex-wrap: wrap; gap: 6px; }
  .assembly-editor [role="alert"] { color: var(--danger-ink); }

  .pairs { max-width: 100%; }

  .pairs-trigger,
  .tag select {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: var(--chrome-h);
    max-width: min(11rem, 100%);
    box-sizing: border-box;
    padding: 2px 6px;
    border-radius: 6px;
    border: 1px solid var(--border-strong);
    color: var(--text);
    background: var(--surface);
    font: inherit;
    font-size: var(--font-sm);
    cursor: pointer;
  }

  .pairs-trigger span:first-child {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .assembly-editor :is(input, select):focus-visible,
  .pairs-trigger:focus-visible, .tag select:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }

  .tag { display: grid; gap: 3px; }
  .assemblies :global(.use-builtins) { border-color: var(--border-strong); }

  .assemblies {
    z-index: var(--z-popover);
    width: min(20rem, calc(100vw - 16px));
    box-sizing: border-box;
    background: var(--surface);
    color: var(--text);
    border-radius: 8px;
    border: 1px solid var(--border-strong);
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.14);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin: 0 0 4px;
    padding: 8px;
    max-height: min(28rem, var(--legend-popover-max-height, 75vh));
    overflow: auto;
    min-height: 26px;
    font-size: var(--font-sm);
  }

  .chip {
    box-sizing: border-box;
    min-width: 0;
    display: inline-flex;
    align-items: center;
    width: 100%;
    min-height: 26px;
    border: 1px solid var(--border-strong);
    border-radius: 8px;
    background: var(--surface-sunken);
    color: var(--text-muted);
    box-shadow: none;
  }

  .saved-count,
  .save-hint {
    font-size: var(--font-xs);
  }

  .saved-count {
    font-weight: 600;
  }

  .chip.on {
    background: color-mix(in srgb, var(--accent) 12%, var(--surface));
    border-color: var(--accent);
    color: var(--accent-strong);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 35%, transparent);
  }

  .show,
  .edit,
  .forget {
    margin: 0;
    border: 0;
    background: transparent;
    font: inherit;
    min-width: 24px;
    min-height: 24px;
    cursor: pointer;
  }

  .show {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 2px 2px 7px;
    flex: 1;
    overflow: hidden;
    white-space: nowrap;
    color: inherit;
    font-weight: 500;
  }

  .chip.on .show {
    font-weight: 700;
  }

  .part {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
  }

  .part :global(img.flag) {
    width: 14px;
    height: 10px;
  }

  .name {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .plus {
    color: var(--text-muted);
  }

  .chip.on .plus {
    color: var(--accent-strong);
  }

  .edit { flex: none; padding: 2px 6px; color: var(--text); }
  .chip button:focus-visible { outline: 2px solid var(--accent-strong); outline-offset: -2px; }

  .forget {
    flex: none;
    padding: 2px 8px 2px 2px;
    color: var(--text-muted);
    line-height: 1;
  }

  .forget:hover {
    color: var(--text);
  }

  .chip.on .forget {
    color: var(--accent-strong);
  }

  .edit:hover { text-decoration: underline; }
</style>
