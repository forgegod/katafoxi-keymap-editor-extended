<script lang="ts">
  import { onDestroy, tick } from 'svelte'
  import {
    conditionalLayerHover,
    conditionalLayerRowPeer,
    conditionalLayerWhenTitle,
    hostLanguagesAvailable,
    hostLegendColumns,
    toggleShownLayer,
    type HostLanguageId,
    type ParsedKeymap
  } from '@keymap-editor/keymap-core'
  import { editor } from '../editor.svelte.js'
  import { isUserHostLayoutId } from '../host-layout-store.js'
  import { clickOutside } from '../actions/click-outside'
  import HostAssemblyBar from './HostAssemblyBar.svelte'
  import HostLegendLanguageHead from './HostLegendLanguageHead.svelte'
  import HostSymbolCatalog from './HostSymbolCatalog.svelte'
  import HostLegendLayerRow, {
    type HostLegendLayerRowModel
  } from './HostLegendLayerRow.svelte'
  import ConditionalLayers from './ConditionalLayers.svelte'
  import Button from './Common/Button.svelte'
  import { layerToneStyle } from '../layer-tone'
  import HostProfileBar, { customLayoutCue } from './HostProfileBar.svelte'

  const view = $derived(editor.hostLegend)
  const layers = $derived(editor.layerView)
  const multilang = $derived(editor.multilangViewOn)
  const columns = $derived(
    multilang
      ? hostLegendColumns(view).map(column => ({ ...column, wide: true, shown: true }))
      : hostLegendColumns(view)
  )
  const addable = $derived(hostLanguagesAvailable(view))
  const markedLayers = $derived(layers.shown)
  const layerNames = $derived(editor.hostLegendLayerNames)
  const anchorIndex = $derived(editor.legendAnchorIndex)

  interface Props {
    /** Keep the layer table expanded (coach tour). */
    forceOpen?: boolean
  }

  let { forceOpen = false }: Props = $props()

  let unfolded = $state(false)
  let detailsEl: HTMLDivElement | undefined
  let openProfile = $state<HostLanguageId | null>(null)
  let pickingNew = $state(false)
  let pickingFor = $state<HostLanguageId | null>(null)
  // Capture the draft identity alongside the index for staged layer actions.
  type LayerDraft = { index: number; document: ParsedKeymap }
  let pendingRename = $state.raw<LayerDraft | null>(null)
  const renamingIndex = $derived(pendingRename?.index ?? null)
  let editing = $state('')
  let renameTrigger: HTMLButtonElement | null = null
  let pendingDelete = $state.raw<(LayerDraft & { name: string }) | null>(null)
  let editingWhen = $state(false)
  let operationMessage = $state('')
  let pendingMove = $state.raw<LayerDraft | null>(null)
  let draggedMove = $state.raw<LayerDraft | null>(null)
  let dropTarget = $state<number | null>(null)
  let moveTarget = $state(1)
  let panelEl: HTMLDivElement | undefined = $state()
  let confirmDeleteBtn: HTMLButtonElement | undefined = $state()
  onDestroy(editor.registerLayerOperationGuard(() => {
    if (pendingRename && isCurrentLayerDraft(pendingRename)) return 'layer name'
    if (pendingDelete && isCurrentLayerDraft(pendingDelete)) return 'layer deletion'
    if (editingWhen) return 'conditional rule'
    if (pendingMove) return 'layer move'
    return null
  }))
  const open = $derived(forceOpen || unfolded)

  const conditionalRules = $derived(editor.draftKeymap?.conditionalLayers ?? [])
  const allRows = $derived(
    layerNames.map(
      (name, index): HostLegendLayerRowModel => ({
        index,
        name,
        marked: markedLayers.includes(index),
        binding: editor.draftKeymap?.layers[index]?.[anchorIndex],
        whenTitle: conditionalLayerWhenTitle(conditionalRules, index, layerNames),
        peer: conditionalLayerRowPeer(index, editor.legendHover, conditionalRules)
      })
    )
  )
  const visibleRows = $derived(allRows.filter(row => !multilang || row.index === 0))
  const showAddColumn = $derived(pickingNew || addable.length > 0)
  const addColumnWidth = $derived(view.columns.length < 2 ? 7.5 : 4.5)
  const hostColumnCount = $derived(
    columns.reduce((count, column) => count + (column.wide ? 3 : 1), Number(showAddColumn))
  )
  const tableWidth = $derived(
    columns.reduce((width, column) => width + (column.wide ? 10.5 : 4), 7.5) +
      (showAddColumn ? addColumnWidth : 0)
  )
  const layoutCue = $derived(
    view.columns.some(column => isUserHostLayoutId(column.layoutId))
      ? customLayoutCue()
      : 'Select the same language in your OS keyboard settings. Alt+click a character key to customize.'
  )

  function toggleLayer(index: number) {
    if (index === 0) {
      editor.layerView = { ...layers, layer0Raw: !layers.layer0Raw }
    } else {
      editor.layerView = toggleShownLayer(layers, index)
    }
  }

  function startRename(index: number, trigger: HTMLButtonElement) {
    const document = editor.draftKeymap
    if (!document?.layers[index]) return
    renameTrigger = trigger
    pendingDelete = null
    pendingRename = { index, document }
    editing = layerNames[index]
  }

  function isCurrentLayerDraft(draft: LayerDraft) {
    return draft.document === editor.draftKeymap && !!draft.document.layers[draft.index]
  }

  function cancelRename(restoreFocus = true) {
    if (restoreFocus) renameTrigger?.focus()
    renameTrigger = null
    pendingRename = null
    editing = ''
  }

  $effect(() => {
    if (pendingRename && !isCurrentLayerDraft(pendingRename)) cancelRename(false)
  })

  function applyRename() {
    const rename = pendingRename
    if (!rename) return
    if (!isCurrentLayerDraft(rename)) {
      cancelRename(false)
      return
    }
    const name = editing.trim()
    if (!name) return
    if (name !== layerNames[rename.index]) editor.renameLayer(rename.index, name)
    cancelRename()
  }

  function focusRenameInput(node: HTMLInputElement) {
    node.focus()
    node.select()
  }

  async function focusLayerAction(index: number, action: 'duplicate' | 'move', revealList = false) {
    const currentDocument = editor.draftKeymap
    await tick()
    if (editor.draftKeymap !== currentDocument) return
    const button = panelEl?.querySelector<HTMLButtonElement>(
      `[data-action-layer="${index}"] [data-layer-action="${action}"]`
    )
    if (!button) return
    if (revealList) {
      // The new table row pushes the actions down. Reveal the drop targets
      // before pointer-down, keeping the source in view even for long lists.
      const list = button.closest('.action-list')
      const port = list?.closest('.app-top')
      if (list && port && list.clientHeight > port.clientHeight) {
        button.scrollIntoView({ block: 'center', inline: 'nearest' })
      } else {
        list?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      }
    }
    button.focus()
  }

  function duplicateLayer(index: number) {
    const result = editor.duplicateLayer(index)
    operationMessage = result.ok
      ? `Appended ${editor.hostLegendLayerNames.at(-1)}. References still target the original layers.`
      : result.error
    void focusLayerAction(index, 'duplicate', result.ok)
  }

  function startMove(index: number) {
    if (index === 0) {
      operationMessage = 'Layer 0 stays fixed. Duplicate it to append a non-default copy.'
      return
    }
    const blocker = editor.layerOperationBlocker()
    if (blocker) {
      operationMessage = blocker
      return
    }
    if (!editor.draftKeymap) return
    pendingMove = { index, document: editor.draftKeymap }
    moveTarget = index
    operationMessage = ''
  }

  function cancelMove(restoreFocus = true) {
    const index = pendingMove?.index
    pendingMove = null
    if (index == null) return
    operationMessage = 'Layer move cancelled. No changes.'
    if (restoreFocus) void focusLayerAction(index, 'move')
  }

  function performMove(move: LayerDraft, target: number) {
    if (editor.draftKeymap !== move.document) {
      operationMessage = 'The document changed. Choose the layer again before moving it.'
      void focusLayerAction(move.index, 'move')
      return
    }
    if (move.index === 0 || target === 0) {
      operationMessage = 'Layer 0 stays fixed. Choose a nonzero position.'
      void focusLayerAction(move.index, 'move')
      return
    }
    const order = move.document.layers.map((_, index) => index)
    order.splice(target, 0, order.splice(move.index, 1)[0])
    const name = layerNames[move.index]
    const result = editor.reorderLayers(order)
    operationMessage = !result.ok ? result.error : result.changed
      ? `Moved ${name} to position ${target}. Layer priority changed; reference targets were preserved.`
      : 'Layer position unchanged. No changes.'
    void focusLayerAction(result.ok ? target : move.index, 'move')
  }

  function startDrag(event: DragEvent, index: number) {
    const blocker = editor.layerOperationBlocker()
    if (index === 0 || blocker || !editor.draftKeymap || !event.dataTransfer) {
      event.preventDefault()
      operationMessage = blocker ?? 'Layer 0 stays fixed.'
      return
    }
    draggedMove = { index, document: editor.draftKeymap }
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', layerNames[index])
    operationMessage = `Moving ${layerNames[index]}. Drop on a Move control to use its position; Escape cancels.`
  }

  function dragOver(event: DragEvent, index: number) {
    if (!draggedMove) return
    event.preventDefault()
    dropTarget = index > 0 ? index : null
    if (event.dataTransfer) event.dataTransfer.dropEffect = index > 0 ? 'move' : 'none'
  }

  function dropMove(event: DragEvent, index: number) {
    const move = draggedMove
    if (!move) return // Never interpret an external drag payload as an operation.
    event.preventDefault()
    draggedMove = null
    dropTarget = null
    performMove(move, index)
  }

  function cancelDrag() {
    const move = draggedMove
    draggedMove = null
    dropTarget = null
    if (!move) return
    operationMessage = 'Layer move cancelled. No changes.'
    void focusLayerAction(move.index, 'move')
  }

  function applyMove() {
    const move = pendingMove
    pendingMove = null
    if (move) performMove(move, moveTarget)
  }

  function focusMoveTarget(node: HTMLSelectElement) {
    node.focus()
  }

  function startDelete(index: number, name: string) {
    const document = editor.draftKeymap
    if (!document?.layers[index]) return
    cancelRename(false)
    pendingDelete = { index, name, document }
  }

  function confirmDelete() {
    const deletion = pendingDelete
    cancelDelete()
    if (deletion && isCurrentLayerDraft(deletion)) editor.deleteLayer(deletion.index)
  }

  function cancelDelete() {
    pendingDelete = null
  }

  $effect(() => {
    if (pendingDelete && !isCurrentLayerDraft(pendingDelete)) cancelDelete()
  })

  $effect(() => {
    if (!pendingDelete || !confirmDeleteBtn) return
    const previous =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    confirmDeleteBtn.focus({ preventScroll: true })
    return () => {
      if (previous && document.contains(previous)) previous.focus({ preventScroll: true })
    }
  })

  function handleKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape') return
    if (draggedMove) {
      cancelDrag()
      event.stopPropagation()
      return
    }
    if (pendingMove) {
      cancelMove()
      event.stopPropagation()
      return
    }
    if (pickingNew || pickingFor) {
      pickingNew = false
      pickingFor = null
      event.stopPropagation()
      return
    }
    if (renamingIndex != null) {
      cancelRename()
      event.stopPropagation()
      return
    }
    if (pendingDelete) {
      cancelDelete()
      event.stopPropagation()
      return
    }
  }

  function dismissStripChrome() {
    cancelMove(false)
    cancelDelete()
    editingWhen = false
  }

  async function toggleDetails() {
    if (forceOpen) return
    unfolded = !unfolded
    if (unfolded) {
      await tick()
      const scrollport = detailsEl?.closest('.app-top')
      if (open && detailsEl && scrollport &&
        detailsEl.getBoundingClientRect().bottom > scrollport.getBoundingClientRect().bottom) {
        detailsEl.scrollIntoView({ block: 'start', inline: 'nearest' })
        const table = detailsEl.querySelector('table')
        const firstAction = detailsEl.querySelector('.layer-action-row')
        if (table && firstAction) {
          const port = scrollport.getBoundingClientRect()
          const hidden = firstAction.getBoundingClientRect().bottom - port.bottom
          const roomAboveTable = table.getBoundingClientRect().top - port.top
          scrollport.scrollTop += Math.max(0, Math.min(hidden + 1, roomAboveTable))
        }
      }
      return
    }
    dismissStripChrome()
    cancelRename(false)
    cancelDrag()
    pickingNew = false
    pickingFor = null
    openProfile = null
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  class="host-legend-strip legend-panel"
  bind:this={panelEl}
  role="region"
  aria-label="Layer"
  use:clickOutside={{ event: 'click', handler: dismissStripChrome }}
  onkeydown={handleKeydown}
>
  <div class="layer-strip">
    <span class="lane-label">Layer</span>
    {#each allRows as row (row.index)}
      {@const on = row.index === 0 ? !layers.layer0Raw : row.marked}
      <button
        type="button"
        class="layer-switch"
        data-tour="layer-eye"
        aria-pressed={on}
        aria-label={row.index === 0 ? `Show host legend ${row.name}` : `Show ${row.name}`}
        style={layerToneStyle(row.index)}
        onclick={() => toggleLayer(row.index)}
        onmouseenter={() => editor.setLegendHover(conditionalLayerHover(row.index, conditionalRules))}
        onmouseleave={() => editor.setLegendHover(null)}
      >
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
          <path d="M2.8 12s3.4-6.5 9.2-6.5S21.2 12 21.2 12s-3.4 6.5-9.2 6.5S2.8 12 2.8 12Z" />
          <circle cx="12" cy="12" r="2.75" />
          {#if !on}<path d="M3.5 3.5 20.5 20.5" />{/if}
        </svg>
        <span class="layer-index" aria-hidden="true">{row.index}</span>
        <span class="switch-name">{row.name}</span>
        <span class="switch-state" aria-hidden="true">{on ? 'On' : 'Off'}</span>
      </button>
    {/each}
    <Button
      class="fold-details"
      aria-expanded={open}
      aria-controls="layer-details-area"
      disabled={forceOpen}
      onclick={toggleDetails}
    >{open ? 'Fold table & actions' : 'Unfold table & actions'}</Button>
  </div>

  <div id="layer-details-area" bind:this={detailsEl} hidden={!open}>
    {#if open}
      <div class="legend-main" data-tour="legend-main">
        <HostAssemblyBar />
        <div class="layer-details">
          <div class="legend-table">
            <div class="legend-scroll">
              <table style:width={`${tableWidth}rem`}>
                <colgroup><col style:width="7.5rem" /></colgroup>
                <colgroup>
                  {#each columns as column (column.language)}
                    <col style:width={column.wide ? '6.5rem' : '4rem'} />
                    {#if column.wide}<col span="2" style:width="2rem" />{/if}
                  {/each}
                  {#if showAddColumn}<col style:width={`${addColumnWidth}rem`} />{/if}
                </colgroup>
                <thead>
                  <tr class="boundary-head">
                    <th scope="colgroup">
                      <span>Firmware (.keymap)</span>
                      <span class="boundary-meta">HID keycodes</span>
                    </th>
                    <th scope="colgroup" colspan={hostColumnCount}>
                      <span>OS keyboard layout</span>
                      <span class="boundary-meta">Preview &amp; edit · .keymap and OS settings unchanged</span>
                    </th>
                  </tr>
                  <tr>
                    <th scope="col">Layer</th>
                    {#each columns as column, index (column.language)}
                      <HostLegendLanguageHead
                        {column}
                        interactive
                        groupStart={index > 0}
                        languagesStacked={multilang}
                        bind:pickingFor
                        bind:pickingNew
                        bind:openProfile
                      />
                    {/each}
                    {#if showAddColumn}
                      <HostLegendLanguageHead interactive bind:pickingFor bind:pickingNew bind:openProfile />
                    {/if}
                  </tr>
                </thead>
                <tbody id="host-legend-layers">
                  {#each visibleRows as row (row.index)}
                    <HostLegendLayerRow {row} {columns} {showAddColumn} />
                  {/each}
                </tbody>
              </table>
            </div>
          </div>
          <p class="layout-cue" aria-live="polite">{layoutCue}</p>

          <section class="layer-actions" aria-labelledby="layer-actions-title">
            <h2 id="layer-actions-title">Layer actions &amp; rules</h2>
            <ul class="action-list">
              {#each allRows as row (row.index)}
                <li data-action-layer={row.index}>
                  <div class="layer-action-row">
                    <span class="action-name">{row.index} · {row.name}</span>
                    <Button
                      aria-label={`Rename layer ${row.name} (${row.index})`}
                      data-layer-action="rename"
                      onclick={event => startRename(row.index, event.currentTarget)}
                    >Rename</Button>
                    <Button
                      aria-label={`Duplicate layer ${row.name} (${row.index})`}
                      data-layer-action="duplicate"
                      onclick={() => duplicateLayer(row.index)}
                    >Duplicate</Button>
                    <Button
                      class={dropTarget === row.index ? 'drop-target' : ''}
                      aria-label={`Move layer ${row.name} (${row.index})`}
                      aria-disabled={row.index === 0}
                      data-layer-action="move"
                      draggable={row.index > 0}
                      ondragstart={event => startDrag(event, row.index)}
                      ondragover={event => dragOver(event, row.index)}
                      ondrop={event => dropMove(event, row.index)}
                      ondragend={cancelDrag}
                      onclick={() => startMove(row.index)}
                    >Move</Button>
                    {#if layerNames.length > 1}
                      <Button
                        variant="danger"
                        class="delete-layer"
                        aria-label={`Delete layer ${row.name}`}
                        onclick={() => startDelete(row.index, row.name)}
                      >Delete</Button>
                    {/if}
                  </div>
                  {#if renamingIndex === row.index}
                    <div class="action-form">
                      <label>
                        Layer name
                        <input
                          bind:value={editing}
                          use:focusRenameInput
                          onkeydown={event => {
                            if (event.key !== 'Enter' || event.isComposing) return
                            event.preventDefault()
                            applyRename()
                          }}
                        />
                      </label>
                      <Button variant="accent" disabled={!editing.trim()} onclick={applyRename}>Apply</Button>
                      <Button onclick={() => cancelRename()}>Cancel</Button>
                    </div>
                  {/if}
                </li>
              {/each}
            </ul>
            <div class="operation-feedback">
              <p>Layer 0 stays fixed. Moves change priority and preserve reference targets.</p>
              {#if pendingMove}
                <div class="action-form" role="group" aria-label={`Move layer ${layerNames[pendingMove.index]}`}>
                  <label>
                    New layer position
                    <select aria-label="New layer position" bind:value={moveTarget} use:focusMoveTarget>
                      {#each layerNames as name, index}
                        {#if index > 0}<option value={index}>{index} · {name}</option>{/if}
                      {/each}
                    </select>
                  </label>
                  <Button variant="accent" aria-label="Apply layer move" onclick={applyMove}>Apply move</Button>
                  <Button aria-label="Cancel layer move" onclick={() => cancelMove()}>Cancel</Button>
                </div>
              {/if}
              <span role="status" aria-live="polite" aria-atomic="true">{operationMessage}</span>
            </div>
            <div class="layer-action-footer">
              <Button class="add-layer" variant="accentOutline" onclick={() => editor.addLayer()}>Add Layer</Button>
              <ConditionalLayers bind:editing={editingWhen} />
            </div>
          </section>
        </div>
      </div>
    {/if}
  </div>

  <HostSymbolCatalog />
  <HostProfileBar showLayoutCue={!open} />
  {#if pendingDelete}
    <div class="delete-confirm" role="alertdialog" aria-modal="true" aria-label="Delete layer">
      <p>Delete layer {pendingDelete.name}?</p>
      <div class="delete-confirm-actions">
        <button type="button" class="confirm-delete" bind:this={confirmDeleteBtn} onclick={confirmDelete}>
          Delete
        </button>
        <Button class="cancel-delete" onclick={cancelDelete}>Cancel</Button>
      </div>
    </div>
  {/if}
</div>

<style>
  .host-legend-strip {
    position: relative;
    min-width: 0;
    max-width: 100%;
    font-size: var(--font-sm);
    color: var(--text-muted);
  }

  .layer-strip {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 6px;
  }

  .layer-switch {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    max-width: 100%;
    min-height: var(--chrome-h);
    padding: 2px 6px;
    border: 1px dashed var(--border-strong);
    border-radius: 6px;
    background: var(--surface);
    color: var(--text-muted);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  .layer-switch[aria-pressed='true'] {
    border-style: solid;
    border-color: color-mix(in srgb, var(--layer-tone) 68%, var(--text));
    background: color-mix(in srgb, var(--layer-tone) 16%, var(--surface));
    color: var(--text);
  }

  .layer-switch svg {
    flex: none;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .layer-switch[aria-pressed='true'] svg {
    color: color-mix(in srgb, var(--layer-tone) 53%, var(--text));
  }

  .switch-name {
    overflow-wrap: anywhere;
  }

  .layer-index,
  .switch-state {
    flex: none;
    font-size: var(--font-xs);
    font-weight: 700;
  }

  .switch-state {
    min-width: 2em;
    text-align: center;
  }

  .layer-switch:hover,
  .layer-switch:focus-visible {
    border-color: var(--accent);
  }

  .legend-main {
    padding-top: 6px;
  }

  .layer-details {
    display: grid;
    align-items: start;
    grid-template-columns: minmax(0, 1fr);
    gap: 2px 8px;
  }

  @media (min-width: 72rem) {
    .legend-main {
      padding-top: 4px;
    }

    .layer-details {
      grid-template-columns: minmax(0, max-content) minmax(22rem, 1fr);
    }

    .layer-details .layer-actions {
      grid-area: 1 / 2;
      padding-block: 6px;
    }

    .layer-action-footer {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-start;
      gap: 4px 8px;
    }

    .layer-action-footer :global(.when-block) {
      width: auto;
      min-width: 0;
      max-width: 100%;
      padding-block: 0;
    }
  }

  .legend-scroll {
    overflow-x: auto;
  }

  .legend-table {
    min-width: 0;
  }

  .layout-cue {
    grid-column: 1 / -1;
    /* A longer custom cue must not change either track's intrinsic width. */
    contain: inline-size;
    margin: 0;
    padding-block: 1px;
    font-size: var(--font-xs);
    line-height: 1.35;
    color: var(--text-muted);
  }

  .legend-scroll :global(tr:not(.off, .raw) > td.alt:not(.off)) {
    opacity: 1;
  }

  table {
    table-layout: fixed;
    border-collapse: collapse;
    border: 1px solid var(--border-soft);
    background: var(--surface);
  }

  th {
    padding: 2px 5px;
    border: 1px solid var(--border-soft);
    text-align: left;
    font-size: var(--font-xs);
    font-weight: 700;
  }

  .boundary-head th {
    padding-block: 1px;
    vertical-align: top;
    background: var(--surface-sunken);
    color: var(--text);
    line-height: 1.25;
  }

  .boundary-head th + th {
    border-inline-start-color: var(--border-strong);
  }

  .boundary-meta {
    display: block;
    max-width: min(100%, calc(100vw - 9.5rem));
    color: var(--text-muted);
    font-weight: 400;
    line-height: 1.25;
  }

  .legend-scroll :global(button),
  .layer-actions :global(button) {
    min-width: 24px;
    min-height: 24px;
    font-size: var(--font-xs);
  }

  .legend-scroll :global(.lang-list) {
    max-height: min(20rem, 70vh, var(--legend-popover-max-height, 70vh));
  }

  .layer-actions {
    min-width: 0;
    padding: 8px;
    border: 1px solid var(--border-soft);
    border-radius: 7px;
    background: var(--surface);
  }

  .layer-actions h2 {
    margin: 0 0 6px;
    color: var(--text);
    font-size: var(--font-md);
  }

  .action-list {
    display: grid;
    gap: 4px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .layer-action-row,
  .action-form {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
  }

  .action-name {
    flex: 1 1 5.5rem;
    color: var(--text);
    overflow-wrap: anywhere;
  }

  .layer-action-row :global(.ui-btn),
  .action-form :global(.ui-btn) {
    height: 24px;
    padding-inline: 5px;
  }

  .layer-actions :global([aria-disabled='true']) {
    color: var(--text-muted);
    cursor: not-allowed;
  }

  .layer-actions :global(.drop-target) {
    outline: 2px solid var(--accent);
  }

  .action-form {
    align-items: flex-end;
    margin: 6px 0;
  }

  .action-form label {
    display: grid;
    gap: 2px;
    min-width: 0;
    max-width: 100%;
  }

  .action-form select,
  .action-form input {
    box-sizing: border-box;
    min-width: 24px;
    min-height: 26px;
    max-width: 100%;
    padding: 2px 4px;
    border: 1px solid var(--border-strong);
    border-radius: 4px;
    background: var(--surface);
    color: var(--text);
    font-size: var(--font-sm);
  }

  .operation-feedback {
    margin: 6px 0;
    font-size: var(--font-xs);
  }

  .operation-feedback p {
    margin: 0 0 4px;
  }

  .layer-actions :global(.when-draft) {
    display: flex;
    flex-wrap: wrap;
    max-width: 100%;
  }

  .layer-actions :global(.when-kicker) {
    flex-basis: 100%;
  }

  .layer-actions :global(.when-chip) {
    white-space: normal;
    overflow-wrap: anywhere;
  }

  .host-legend-strip :global(.profile-note) {
    position: static;
    box-sizing: border-box;
    width: fit-content;
    max-width: 100%;
    margin-top: 4px;
    overflow-wrap: anywhere;
  }

  .delete-confirm {
    position: fixed;
    inset: 50% auto auto 50%;
    z-index: var(--modal-z);
    transform: translate(-50%, -50%);
    box-sizing: border-box;
    width: min(16rem, calc(100vw - 24px));
    padding: 10px 12px;
    border: 1px solid var(--border-strong);
    border-radius: 8px;
    background: var(--surface);
    color: var(--text);
    box-shadow: 0 8px 20px rgba(0, 0, 0, 0.28);
    overflow-wrap: anywhere;
  }

  .delete-confirm p {
    margin: 0 0 8px;
  }

  .delete-confirm-actions {
    display: flex;
    gap: 6px;
  }

  .confirm-delete {
    min-height: var(--chrome-h);
    padding: 0 8px;
    border: 0;
    border-radius: 6px;
    background: var(--danger);
    color: var(--on-accent);
    cursor: pointer;
    font: inherit;
  }
</style>
