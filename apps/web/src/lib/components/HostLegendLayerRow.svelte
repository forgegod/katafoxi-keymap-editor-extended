<script lang="ts">
  import {
    conditionalLayerHover,
    getBehaviorCatalog,
    hostLegendTableRow,
    isHoldTapBinding,
    resolveBinding,
    type HostLegendColumn,
    type KeyBindingNode
  } from '@keymap-editor/keymap-core'
  import { editor } from '../editor.svelte.js'
  import Button from './Common/Button.svelte'
  import { layerToneStyle } from '../layer-tone'

  export type HostLegendLayerRowModel = {
    index: number
    name: string
    marked: boolean
    binding: KeyBindingNode | undefined
    /** Full rule sentence for the layer this rule turns on. */
    whenTitle?: string | null
    /** Partner row while the other side of a conditional layer is hovered. */
    peer?: boolean
  }

  interface Props {
    row: HostLegendLayerRowModel
    columns: HostLegendColumn[]
    showAddColumn: boolean
    lastIndex: number
    dropTarget: boolean
    startRename: (index: number, trigger: HTMLButtonElement) => void
    duplicateLayer: (index: number) => void
    moveLayer: (index: number, action: 'up' | 'down') => void
    startDelete: (index: number, label: string) => void
    startDrag: (event: DragEvent, index: number) => void
    dragOver: (event: DragEvent, index: number) => void
    dropMove: (event: DragEvent, index: number) => void
    cancelDrag: () => void
  }

  let {
    row, columns, showAddColumn, lastIndex, dropTarget,
    startRename, duplicateLayer, moveLayer, startDelete,
    startDrag, dragOver, dropMove, cancelDrag
  }: Props = $props()

  const label = $derived(`${row.name} (${row.index})`)
  const hiddenInStack = $derived(editor.multilangViewOn && row.index > 0)
  const cells = $derived.by(() => {
    void editor.hostLayoutRevision
    const stacked = editor.multilangViewOn
    return hostLegendTableRow(row.binding, editor.hostLegend, { allWide: stacked })
  })
  const sampleReason = $derived.by(() => {
    const { binding } = row
    if (!binding) return null
    if (binding.value === '&trans') return 'Transparent, inherits lower layer'

    // These can send keystrokes without a single tap code to sample.
    const keymap = editor.draftKeymap
    const dynamicKey = binding.params.length === 0 && (
      binding.value === '&gresc' || binding.value === '&key_repeat' ||
      keymap?.macros?.some(macro => macro.code === binding.value && macro.arity === 0) ||
      keymap?.behaviorDefinitions?.some(def => def.code === binding.value &&
        def.compatible === 'zmk,behavior-mod-morph' && def.arity === 0)
    )
    // resolveBinding also returns the first argument of firmware commands.
    const sendsKey = getBehaviorCatalog().byCode[binding.value]?.params?.[0] === 'code' ||
      isHoldTapBinding(binding)
    if (!dynamicKey && (!sendsKey || !resolveBinding(binding).tap)) return 'Not OS-mapped'
    if (cells.some(cell => cell.pair || cell.altGr || cell.altGrShift)) return null
    return 'No sample glyph for this key'
  })
  const layer0Raw = $derived(editor.layerView.layer0Raw)

  function hoverLayer() {
    editor.setLegendHover(
      conditionalLayerHover(row.index, editor.draftKeymap?.conditionalLayers ?? [])
    )
  }

  function clearHover() {
    editor.setLegendHover(null)
  }
</script>

{#snippet sample(glyph: string | undefined, enabled = true)}
  {#if sampleReason && enabled}
    <span role="img" aria-label={sampleReason} title={sampleReason}>—</span>
  {:else}
    {glyph ?? ''}
  {/if}
{/snippet}

<tr
  data-layer={row.index}
  class:off={!row.marked || hiddenInStack}
  class:drop-target={dropTarget}
  ondragover={event => dragOver(event, row.index)}
  ondrop={event => dropMove(event, row.index)}
  class:raw={row.index === 0 && layer0Raw}
  class:when-then={!!row.whenTitle}
  class:when-peer={row.peer === true}
  style={editor.layerTonesOn ? layerToneStyle(row.index) : undefined}
  onmouseenter={hoverLayer}
  onmouseleave={clearHover}
>
  <th
    scope="row"
    aria-label={hiddenInStack ? `L${row.index} ${row.name}, hidden on keycaps in Stack mode` : undefined}
  >
    <strong class="layer-index">L{row.index}</strong>
    <span class="layer-name" title={row.whenTitle ?? undefined}>{row.name}</span>
  </th>
  {#each columns as column, index (column.language)}
    {@const cell = cells.find(item => item.language === column.language)}
    <td
      class:second={column.language !== 'en'}
      class:off={!column.shown}
      class:lang-start={index > 0}
      class:dead={cell?.pairDead}
    >
      {@render sample(cell?.pair)}
    </td>
    {#if column.wide}
      <td class="alt" class:off={!column.altGr} class:dead={cell?.altGrDead}>
        {@render sample(cell?.altGr, column.altGr)}
      </td>
      <td class="alt" class:off={!column.altGrShift} class:dead={cell?.altGrShiftDead}>
        {@render sample(cell?.altGrShift, column.altGrShift)}
      </td>
    {/if}
  {/each}
  {#if showAddColumn}
    <td class="lang-start"></td>
  {/if}
  <td class="action-cell">
    <div class="row-actions">
      <Button
        variant="icon"
        title="Rename layer"
        aria-label={`Rename layer ${label}`}
        data-layer-action="rename"
        onclick={event => startRename(row.index, event.currentTarget)}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 16 16 4a2.8 2.8 0 0 1 4 4L8 20l-5 1Z M14 6l4 4" />
        </svg>
      </Button>
      <Button
        variant="icon"
        title="Duplicate layer"
        aria-label={`Duplicate layer ${label}`}
        data-layer-action="duplicate"
        onclick={() => duplicateLayer(row.index)}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect x="8" y="8" width="13" height="13" rx="2" />
          <path d="M15 5V3H3v12h2" />
        </svg>
      </Button>
      <!-- aria-disabled keeps the moved button focusable at the first/last position. -->
      {#each ['up', 'down'] as direction}
        {@const up = direction === 'up'}
        {@const blocked = row.index === 0 || (up ? row.index === 1 : row.index === lastIndex)}
        <Button
          variant="icon"
          title={row.index === 0 ? 'Layer 0 stays fixed' : `Move ${direction}`}
          aria-label={`Move ${direction} layer ${label}`}
          aria-disabled={blocked}
          data-layer-action={direction}
          onclick={() => moveLayer(row.index, up ? 'up' : 'down')}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d={up ? 'M12 20V4m-7 7 7-7 7 7' : 'M12 4v16m-7-7 7 7 7-7'} />
          </svg>
        </Button>
      {/each}
      <span
        class="drag-handle"
        role="img"
        tabindex="-1"
        aria-label={row.index === 0 ? 'Layer 0 stays fixed' : `Drag layer ${label}`}
        title={row.index === 0 ? 'Layer 0 stays fixed' : 'Drag to reorder'}
        data-layer-action="drag"
        draggable={row.index > 0}
        ondragstart={event => startDrag(event, row.index)}
        ondragend={cancelDrag}
      >
        <svg viewBox="0 0 16 20" width="16" height="20" fill="currentColor" aria-hidden="true">
          {#each [4, 10, 16] as y}
            <circle cx="5" cy={y} r="1.7" />
            <circle cx="11" cy={y} r="1.7" />
          {/each}
        </svg>
      </span>
      <Button
        variant="icon"
        class="delete-layer"
        title="Delete layer"
        aria-label={`Delete layer ${label}`}
        data-layer-action="delete"
        disabled={lastIndex === 0}
        onclick={() => startDelete(row.index, label)}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 6h18M9 6V3h6v3m-10 0 1 15h12l1-15M10 10v7m4-7v7" />
        </svg>
      </Button>
    </div>
  </td>
</tr>

<style>
  th,
  td {
    padding: 2px 5px;
    text-align: left;
    font-weight: 500;
    overflow-wrap: anywhere;
    border: 1px solid color-mix(in srgb, var(--shade) 8%, transparent);
  }

  td {
    color: var(--text);
    font-family: var(--glyph-font, Inter, "Noto Sans", sans-serif);
  }

  tr {
    background-color: color-mix(in srgb, var(--layer-tone, transparent) 14%, transparent);
  }

  th {
    color: var(--text);
    font-size: var(--font-xs);
    font-weight: 400;
  }

  .second {
    color: var(--accent-strong);
  }

  td.lang-start {
    border-left: 2px solid color-mix(in srgb, var(--shade) 28%, transparent);
  }

  td.off,
  tr:is(.off, .raw) :is(th, td:not(.action-cell)) {
    color: color-mix(in srgb, var(--text-muted) 80%, var(--text));
    font-style: italic;
  }

  td.dead {
    color: var(--warn-ink);
    background: var(--warn-wash);
    box-shadow: inset 0 0 0 1px var(--warn-border);
  }

  tr.drop-target {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }

  .action-cell {
    padding: 3px 5px;
  }

  .row-actions {
    display: flex;
    flex-wrap: nowrap;
    align-items: center;
    gap: 4px;
  }

  .row-actions :global(.ui-btn[data-variant="icon"]),
  .drag-handle {
    width: 28px;
    height: 28px;
    flex: none;
    border-color: var(--text-muted);
  }

  .row-actions :global(.delete-layer:not(:disabled)) {
    color: var(--danger-ink);
    border-color: currentColor;
  }

  .row-actions :global(.ui-btn[data-variant="icon"][aria-disabled='true']),
  .drag-handle[draggable='false'] {
    color: var(--text-muted);
    background: var(--surface-sunken);
    border-style: dashed;
    border-width: 1px;
    cursor: not-allowed;
  }

  .drag-handle {
    display: grid;
    place-items: center;
    box-sizing: border-box;
    border-radius: 4px;
    color: var(--text);
    cursor: grab;
  }

  .drag-handle svg {
    pointer-events: none;
  }

  .drag-handle:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }

  tr.when-then,
  tr.when-peer {
    box-shadow: inset 3px 0 0 var(--accent);
  }

  .layer-name {
    white-space: normal;
    overflow-wrap: anywhere;
  }
</style>
