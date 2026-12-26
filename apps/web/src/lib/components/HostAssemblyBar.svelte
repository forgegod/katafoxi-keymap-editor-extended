<script lang="ts">
  import { HOST_ASSEMBLY_LIMIT, HOST_ASSEMBLY_LABEL_LIMIT, HOST_OS_TAGS, type HostOsTag } from '@keymap-editor/keymap-core'
  import { editor } from '../editor.svelte.js'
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
  let editing = $state('')
  let label = $state('')
  let osTag = $state<HostOsTag | ''>('')
  let error = $state('')
  let pending = $state(false)
  const selected = $derived(chips.find(chip => chip.id === editing))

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
  const hintId = $props.id()
  const saveHint = $derived(
    saved
      ? 'Current pair saved.'
      : blocked
        ? 'Forget a saved pair to make room.'
        : chips.length === 0 ? 'Keep these language and layout choices.' : ''
  )
</script>

<div class="assemblies" role="group" aria-label="Saved layout pairs">
  {#if chips.length}
    <span class="saved-count">Saved pairs ({chips.length}/{HOST_ASSEMBLY_LIMIT}):</span>
  {/if}
  {#each chips as chip (chip.id)}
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
        onclick={() => void editor.forgetHostAssembly(chip.id)}
      >
        ×
      </button>
    </span>
  {/each}
  <Button
    variant="accentOutline"
    class="remember"
    disabled={saved || blocked}
    aria-describedby={saveHint ? hintId : undefined}
    onclick={() => void editor.rememberHostAssembly()}
  >
    Save layout pair
  </Button>
  {#if saveHint}<span class="save-hint" id={hintId}>{saveHint}</span>{/if}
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

  .assemblies {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin: 0 0 4px;
    padding: 3px;
    max-height: min(6rem, 16vh);
    overflow: auto;
    min-height: 26px;
    font-size: var(--font-sm);
  }

  .chip {
    box-sizing: border-box;
    min-width: 0;
    display: inline-flex;
    align-items: center;
    max-width: min(18rem, 100%);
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
    max-width: 16rem;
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
