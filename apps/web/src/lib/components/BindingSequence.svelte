<script lang="ts">
  import { tick } from 'svelte'
  import { bareChildren, groupOf, sequenceRow, type SequenceRow } from '../macro-editor'
  import Button from './Common/Button.svelte'
  import KeyEditorHost from './KeyEditorHost.svelte'

  let { rows = $bindable(), picking = $bindable(), family, excluded, swapReason = '' }: {
    rows: SequenceRow[]
    picking: string | null
    family: string
    excluded: Set<string>
    swapReason?: string
  } = $props()

  const macro = $derived(family === 'macro')
  const dance = $derived(family === 'zmk,behavior-tap-dance')
  const morph = $derived(family === 'zmk,behavior-mod-morph')
  const hold = $derived(family === 'zmk,behavior-hold-tap')
  const bare = $derived(hold || family === 'zmk,behavior-sticky-key')
  const controls = ['tap', 'press', 'release', 'tap_time', 'wait_time', 'pause_for_release', 'param_1to1', 'param_1to2', 'param_2to1', 'param_2to2']
  let selected = $state<string>()
  let notice = $state('')
  let revision = $state(0)
  function announce(message: string) {
    notice = message
    revision++
  }
  let root: HTMLDivElement
  function select(id: string) { selected = id }
  function focus(id?: string) {
    selected = id
    void tick().then(() => root?.querySelector<HTMLElement>(id ? `[data-row="${id}"] .row-select` : '.add-row')?.focus())
  }
  function insert() {
    const row = sequenceRow('')
    const index = rows.findIndex(item => item.id === selected)
    rows.splice(index < 0 ? rows.length : index + 1, 0, row)
    selected = picking = row.id
  }
  function move(index: number, delta: number) {
    const [row] = rows.splice(index, 1)
    rows.splice(index + delta, 0, row)
    announce(`${macro ? 'Step' : 'Tap count'} ${index + 1} moved to ${index + delta + 1} of ${rows.length}.`)
    focus(row.id)
  }
  function remove(index: number) {
    rows.splice(index, 1)
    announce(`Removed ${macro ? 'step' : 'tap count'} ${index + 1}.`)
    focus((rows[index] ?? rows.at(-1))?.id)
  }
  function finish(row: SequenceRow, value?: string) {
    if (value) row.binding = value
    picking = null
    void tick().then(() => root?.querySelector<HTMLElement>(`[data-row="${row.id}"] .edit-row`)?.focus())
  }
</script>

<div class="sequence" bind:this={root}>
  {#each rows as row, index (row.id)}
    {@const title = macro ? 'Step' : 'Child'}
    {@const label = hold ? ['Hold', 'Tap'][index] : morph ? ['Default', 'Morphed'][index] : dance ? (index + 1) + '× Tap' : title + ' ' + (index + 1)}
    {@const field = (hold || morph ? label : title + ' ' + (index + 1)) + ' binding'}
    <div class="definition-group" data-row={row.id} class:selected={selected === row.id}>
      <div class="definition-actions" inert={!!picking}>
        {#if macro || dance}
          <Button class="row-select" aria-pressed={selected === row.id} onclick={() => select(row.id)}>{label}</Button>
          <Button aria-label="Move {title.toLowerCase()} {index + 1} up" disabled={!index} onclick={() => move(index, -1)}><span aria-hidden="true">↑</span></Button>
          <Button aria-label="Move {title.toLowerCase()} {index + 1} down" disabled={index === rows.length - 1} onclick={() => move(index, 1)}><span aria-hidden="true">↓</span></Button>
          <Button variant="danger" aria-label="Remove {title.toLowerCase()} {index + 1}" disabled={dance && rows.length === 1} onclick={() => remove(index)}><span aria-hidden="true">×</span></Button>
        {:else}
          <strong>{label}</strong>
        {/if}
      </div>
      {#if macro}
        <select aria-label="Step {index + 1} type" disabled={!!picking} value={row.type} onfocus={() => select(row.id)} onchange={event => { select(row.id); row.type = event.currentTarget.value }}>
          <option value="behavior">Behavior binding</option>
          {#each controls as control}<option value={control}>&amp;macro_{control}</option>{/each}
        </select>
      {/if}
      {#if row.type === 'behavior'}
        <div class="binding-line">
          {#if bare}
            <select aria-label={field} disabled={!!picking} value={row.binding} onchange={event => row.binding = event.currentTarget.value}>
              {#if !bareChildren.includes(row.binding)}<option disabled value={row.binding}>{row.binding}</option>{/if}
              {#each bareChildren as name}<option value={name}>{name}</option>{/each}
            </select>
          {:else}
            <input aria-label={field} disabled={!!picking} placeholder="Select binding…" spellcheck="false"
              bind:value={row.binding} onfocus={() => select(row.id)} />
          {/if}
          <Button class="edit-row" aria-expanded={picking === row.id} aria-controls={picking === row.id ? row.id : undefined}
            disabled={!!picking} onclick={() => selected = picking = row.id}>{row.binding ? 'Edit' : 'Select binding…'} {label}</Button>
        </div>
        {#if picking === row.id}
          <div id={row.id}>
            <KeyEditorHost open onCancel={() => finish(row)}
              scoped={{ label, bare, initial: row.binding, excluded,
                preceding: macro ? rows.slice(0, index).map(groupOf) : [], apply: value => finish(row, value) }} />
          </div>
        {/if}
      {:else if row.type.endsWith('_time')}
        <input aria-label="Step {index + 1} milliseconds" inputmode="numeric" disabled={!!picking}
          bind:value={row.milliseconds} onfocus={() => select(row.id)} />
      {/if}
    </div>
  {/each}
  {#if macro || dance}
    <div class="definition-actions">
      <Button class="add-row" disabled={!!picking || (macro && rows.length >= 256)} onclick={insert}>{macro ? '+ Step' : '+ Tap count'}</Button>
      <p>Insert below the selected row.</p>
    </div>
  {:else if hold || morph}
    <div class="definition-group">
      <Button disabled={!!picking || !!swapReason} onclick={() => {
        rows.reverse()
        announce(hold ? 'Swapped Hold and Tap behaviors.' : 'Swapped Default and Morphed bindings.')
      }}>⇄ Swap {hold ? 'Hold and Tap' : 'Default and Morphed'}</Button>
      {#if hold}
        <p>{swapReason || 'Swap exchanges the two child behaviors for this definition.'} Swap per-key hold and tap arguments in the key’s own editor.</p>
      {:else if swapReason}
        <p>{swapReason}</p>
      {/if}
    </div>
  {/if}
  <p aria-live="polite" aria-atomic="true">{#key revision}<span>{notice}</span>{/key}</p>
</div>

<style>
  .sequence { display: grid; min-width: 0; gap: 6px; grid-template-columns: minmax(0, 1fr); }
  .binding-line { display: flex; gap: 5px; align-items: center; min-width: 0; }
  .binding-line :global(button) { flex-shrink: 0; }
  .selected { border-color: var(--accent); }
  .selected :global(.row-select) { box-shadow: inset 0 -3px var(--accent); }
  [aria-live]:empty { margin: 0; }
</style>
