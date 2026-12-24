<script lang="ts">
  import {
    conditionalLayerHover,
    hostLegendTableRow,
    type HostLegendColumn,
    type KeyBindingNode
  } from '@keymap-editor/keymap-core'
  import { editor } from '../editor.svelte.js'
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
  }

  let { row, columns, showAddColumn }: Props = $props()

  const cells = $derived.by(() => {
    void editor.hostLayoutRevision
    const stacked = editor.multilangViewOn
    return hostLegendTableRow(row.binding, editor.hostLegend, { allWide: stacked })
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

<tr
  data-layer={row.index}
  class:off={!row.marked}
  class:raw={row.index === 0 && layer0Raw}
  class:when-then={!!row.whenTitle}
  class:when-peer={row.peer === true}
  style={editor.layerTonesOn ? layerToneStyle(row.index) : undefined}
  onmouseenter={hoverLayer}
  onmouseleave={clearHover}
>
  <th scope="row">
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
      {cell?.pair ?? ''}
    </td>
    {#if column.wide}
      <td class="alt" class:off={!column.altGr} class:dead={cell?.altGrDead}>{cell?.altGr ?? ''}</td>
      <td class="alt" class:off={!column.altGrShift} class:dead={cell?.altGrShiftDead}>
        {cell?.altGrShift ?? ''}
      </td>
    {/if}
  {/each}
  {#if showAddColumn}
    <td class="lang-start"></td>
  {/if}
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
    font-family: var(--glyph-font, Inter, "Noto Sans", sans-serif);
  }

  tr {
    background-color: color-mix(in srgb, var(--layer-tone, transparent) 14%, transparent);
  }

  th {
    color: var(--text-muted);
    font-size: var(--font-xs);
    font-weight: 400;
  }

  .second {
    color: var(--accent);
  }

  td.lang-start {
    border-left: 2px solid color-mix(in srgb, var(--shade) 28%, transparent);
  }

  .alt {
    opacity: 0.75;
  }

  td.dead {
    color: var(--warn-ink);
    background: var(--warn-wash);
    box-shadow: inset 0 0 0 1px var(--warn-border);
  }

  td.off,
  tr.off td {
    opacity: 0.4;
  }

  tr.raw td {
    opacity: 0.4;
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
