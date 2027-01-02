<script lang="ts">
  import { tick } from 'svelte'
  import {
    comboChordOverlapPartners,
    comboDesignHint,
    comboKeysIssue,
    comboKeysMessage,
    comboListMeta,
    comboOverlapMessage,
    encodeKeyBinding,
    type KeyBindingNode,
    type ZmkCombo
  } from '@keymap-editor/keymap-core'
  import './Combo.css'

  interface Props {
    combos: readonly ZmkCombo[]
    activeComboId: string | null
    layer0: KeyBindingNode[] | undefined
    onMove: (combos: ZmkCombo[]) => void
    rowId: (id: string) => string
    onSelect: (id: string) => void
  }

  let { combos, activeComboId, layer0, onMove, rowId, onSelect }: Props = $props()

  const overlapPartners = $derived(comboChordOverlapPartners([...combos]))
  let listEl: HTMLUListElement | undefined = $state()

  let announcement = $state('')
  function move(combo: ZmkCombo, delta: number) {
    const next = [...combos]
    const from = next.indexOf(combo)
    const to = from + delta
    next.splice(from, 1)
    next.splice(to, 0, combo)
    onMove(next)
    onSelect(combo.id)
    announcement = `${combo.id} moved to ${to + 1} of ${next.length}.`
    void tick().then(() => listEl?.querySelector<HTMLElement>('.combo-item.active')?.focus())
  }

  function bindingLabel(combo: ZmkCombo): string {
    try {
      return encodeKeyBinding(combo.binding)
    } catch {
      return String(combo.binding.value)
    }
  }

  // Keep the active row in view when selection comes from outside the list
  // (index half, bead, Create). `nearest` skips a jump when already visible.
  $effect(() => {
    const id = activeComboId
    const list = listEl
    if (!id || !list) return
    const item = list.querySelector('.combo-item.active')
    if (!(item instanceof HTMLElement)) return
    item.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  })
</script>

{#if combos.length === 0}
  <p class="combo-empty">No combos yet.</p>
{:else}
  <ul class="combo-list" aria-label="Combo list" bind:this={listEl}>
    {#each combos as combo, index (rowId(combo.id))}
      {@const issue = comboKeysIssue(combo.keyPositions)}
      {@const partner = overlapPartners.get(combo.id) ?? null}
      {@const hard = partner != null}
      {@const warning = comboOverlapMessage(partner) ?? comboKeysMessage(issue, combo.keyPositions.length)
        ?? comboDesignHint(combo.keyPositions, layer0, combo.binding)}
      <li>
        <button
          type="button"
          class="combo-item"
          class:active={combo.id === activeComboId}
          class:invalid={hard}
          class:soft-warn={!hard && !!warning}
          aria-current={combo.id === activeComboId ? 'true' : undefined}
          onclick={() => onSelect(combo.id)}
        >
          <span class="combo-main">
            <span class="combo-id">{combo.id}</span>
            <span class="combo-bind">{bindingLabel(combo)}</span>
          </span>
          <span class="combo-meta">{comboListMeta(combo)}</span>
          {#if warning}<span class="combo-warning">{hard ? 'Conflict' : 'Hint'} · {warning}</span>{/if}
        </button>
        <button type="button" class="combo-btn" aria-label="Move {combo.id} up" disabled={!index} onclick={() => move(combo, -1)}>↑</button>
        <button type="button" class="combo-btn" aria-label="Move {combo.id} down" disabled={index === combos.length - 1} onclick={() => move(combo, 1)}>↓</button>
      </li>
    {/each}
  </ul>
{/if}

<span class="announcement" aria-live="polite">{announcement}</span>

<style>
  li { display: flex; align-items: center; gap: 3px; }
  .announcement { position: absolute; clip-path: inset(50%); }
  .combo-item { min-width: 0; overflow-wrap: anywhere; }
  .combo-item.active { box-shadow: inset 3px 0 var(--accent); }

  .combo-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-height: 7rem;
    flex: 1 1 auto;
    overflow: auto;
  }

  .combo-item {
    width: 100%;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 6px;
    align-items: start;
    margin: 0;
    padding: 5px 7px;
    text-align: left;
    border: 1px solid var(--border);
    border-radius: 5px;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }

  .combo-item:hover {
    background: color-mix(in srgb, var(--hover-selection) 10%, transparent);
  }

  .combo-item.active {
    border-color: var(--accent, #3a7);
    background: color-mix(in srgb, var(--accent, #3a7) 8%, transparent);
  }

  .combo-warning { grid-column: 1 / -1; }

  .combo-item.invalid .combo-meta {
    color: var(--danger-ink);
  }

  .combo-item.soft-warn .combo-meta {
    color: var(--warn-ink);
  }

  .combo-main {
    display: grid;
    gap: 1px;
    min-width: 0;
  }

  .combo-id {
    font-weight: 600;
  }

  .combo-bind {
    color: var(--text-muted);
    font-size: var(--font-xs);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .combo-meta {
    color: var(--text-muted);
    font-size: var(--font-xs);
    line-height: 1.25;
    text-align: right;
    max-width: 6.5rem;
  }
</style>
