<script lang="ts">
  import { flushSync, onDestroy } from 'svelte'
  import {
    conditionalLayerHover,
    effectiveShownLayers,
    encodeKeyBinding,
    getBehaviorCatalog,
    getKeycodeCatalog,
    layerLegendSymbol,
    mergeHoldTapCatalog,
    type LayerView,
    type ParsedKeymap
  } from '@keymap-editor/keymap-core'
  import { getDefinitionsContext, getSearchContext } from '../../context'
  import { editor } from '../../editor.svelte.js'
  import { legendHoverTargetsLayer, withLayerHoverOrigin } from '../../editor/helpers'
  import { createKeyEditSession } from '../../key-edit-session.svelte'
  import { visibleValueSlots } from '../../key-editor'
  import { encoderDirections } from '../KeyEditor/KeyEditor.svelte'
  import { layerToneStyle } from '../../layer-tone'
  import { deriveSensorMetadata, sensorSlotCount } from '../../sensor-metadata'
  import KeyEditorHost from '../KeyEditorHost.svelte'

  let { keymap, layerView }: { keymap: ParsedKeymap; layerView?: LayerView } = $props()

  const definitionsBox = getDefinitionsContext()
  const searchBox = getSearchContext()

  const rows = $derived(keymap.sensorBindings ?? [])
  const shownLayers = $derived(effectiveShownLayers(layerView ?? editor.layerView, keymap.layers.length))
  const sensorCount = $derived(sensorSlotCount(keymap))
  const sensors = $derived(editor.sensorMetadata.length === sensorCount
    ? editor.sensorMetadata
    : deriveSensorMetadata(sensorCount))
  const headingId = $props.id()
  let editing = $state<{ layer: number; index: number } | null>(null)
  let hoveredLayer: number | null = null
  let focusedLayer: number | null = null

  const activeBinding = $derived(
    editing ? rows[editing.layer]?.[editing.index] ?? null : null
  )

  const sources = $derived.by(() => {
    const defs = definitionsBox?.current
    const searchSources = searchBox?.current?.sources ?? {}
    const holdTaps = editor.draftKeymap?.holdTaps ?? editor.baselineKeymap?.holdTaps
    const catalog = defs
      ? mergeHoldTapCatalog(defs.behaviours, holdTaps).byCode
      : getBehaviorCatalog().byCode
    const behaviours: Record<string, unknown> = { ...catalog }
    const binding = activeBinding
    if (binding) {
      const code = String(binding.value)
      if (!behaviours[code]) {
        behaviours[code] = {
          code,
          name: 'Encoder',
          params: binding.params.map(() => 'code')
        }
      }
    }
    return {
      ...searchSources,
      code: (searchSources.code ??
        defs?.keycodes.byCode ??
        getKeycodeCatalog().byCode) as Record<string, unknown>,
      behaviours
    }
  })

  const session = createKeyEditSession({
    sources: () => sources as Record<string, Record<string, unknown>>,
    search: () => searchBox?.current,
    bindings: () =>
      activeBinding ? [activeBinding] : [{ value: '&none', params: [] }],
    layerIndex: () => 0,
    keyIndex: () => -1,
    onUpdate: (_keyIndex, _layerIndex, binding) => {
      if (!editing) return
      editor.updateSensorBinding(editing.layer, editing.index, binding)
    }
  })

  onDestroy(editor.registerLayerOperationGuard(() =>
    editing || session.editing || Object.keys(session.draftByRow).length ? 'encoder binding' : null
  ))

  function isHighlighted(layer: number): boolean {
    const hover = editor.legendHover
    if (hover?.kind !== 'layer' && hover?.kind !== 'layers') return false
    return hover.origin !== 'key' && legendHoverTargetsLayer(hover, layer)
  }

  function highlightLayer(layer: number) {
    const hover = conditionalLayerHover(layer, editor.draftKeymap?.conditionalLayers ?? [])
    editor.setLegendHover(withLayerHoverOrigin(hover, 'encoder'))
  }

  function restoreLayer(layer: number, fallback: number | null) {
    const hover = editor.legendHover
    if (hover?.kind !== 'layer' && hover?.kind !== 'layers') return
    const source = hover.kind === 'layer' ? hover.layer : hover.source
    if (hover.origin !== 'encoder' || source !== layer) return
    if (fallback === null) editor.setLegendHover(null)
    else highlightLayer(fallback)
  }

  const encoderContext = $derived.by(() => {
    if (!editing) return
    const { layer, index } = editing
    const sensor = sensors.find(item => item.sensorIndex === index)
    if (!sensor) return
    const { label, side } = sensor
    const showSide = side !== 'neutral' && !label.toLowerCase().split(/[^\p{L}\p{N}]+/u).includes(side)
    const layerLabel = [layerLegendSymbol(layer), keymap.layer_names?.[layer]].filter(Boolean).join(' ')
    return [label, showSide && side, layerLabel].filter(Boolean).join(' · ')
  })

  function openTurn(layer: number, index: number, direction: number) {
    if (rows[layer]?.[index]?.params.length !== 2) return
    highlightLayer(layer)
    editing = { layer, index }
    flushSync()
    // A wrapped CW argument consumes multiple slots before CCW.
    const slot = visibleValueSlots(session.slots)[direction]
    if (slot) session.openEditor(slot.codeIndex, 0)
    else editing = null
  }

  function closeEditor() {
    session.closeEditor()
    editing = null
  }
</script>

<section class="encoder-bar" aria-labelledby={headingId}>
  <h2 id={headingId}>Sensor bindings</h2>
  <div class="sensor-cards" style:--dock-width={`${sensors.length * 244}px`}>
    {#each sensors as { sensorIndex, label, side, rotary } (sensorIndex)}
      <article class="sensor-card" data-encoder={sensorIndex} data-side={side}>
        <h3>
          {#if rotary}
            <svg class="rotary-icon" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
              <path d="M12.5 5.5a5 5 0 1 0 .4 4.5M13 2v4H9M8 5.5V8l2 1" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          {/if}
          <span>{label}</span>
        </h3>
        <div class="sensor-rows">
          {#each shownLayers as layer (layer)}
            {@const binding = rows[layer]?.[sensorIndex]}
            {@const layerName = keymap.layer_names?.[layer] || `Layer ${layer}`}
            <div
              class="sensor-row"
              role="group"
              aria-label={`Layer ${layer}, ${layerName}`}
              class:highlighted={isHighlighted(layer)}
              data-layer={layer}
              style={editor.layerTonesOn ? layerToneStyle(layer) : undefined}
              onmouseenter={() => {
                hoveredLayer = layer
                highlightLayer(layer)
              }}
              onmouseleave={() => {
                hoveredLayer = null
                restoreLayer(layer, focusedLayer)
              }}
            >
              <div class="sensor-summary">
                <span class="layer-tag" title={layerName}>L{layer}</span>
                {#if binding}
                  <code>{binding.params.length === 2 ? binding.value : encodeKeyBinding(binding)}</code>
                {:else}
                  <span class="sensor-empty">— no binding on {layerName}</span>
                {/if}
              </div>
              {#if binding?.params.length === 2}
                <div class="turns">
                  {#each encoderDirections as direction, index (direction.short)}
                    {@const param = encodeKeyBinding({ value: '', params: [binding.params[index]] })}
                    <button
                      type="button"
                      class="turn-btn"
                      data-encoder-turn={direction.short.toLowerCase()}
                      aria-label={`${direction.short} ${param} (${direction.name}), ${label}, layer ${layer}`}
                      onfocus={() => {
                        focusedLayer = layer
                        highlightLayer(layer)
                      }}
                      onblur={() => {
                        focusedLayer = null
                        restoreLayer(layer, hoveredLayer)
                      }}
                      onclick={() => openTurn(layer, sensorIndex, index)}
                    >
                      <span class="turn-direction">{direction.short}</span>
                      <code>{param}</code>
                    </button>
                  {/each}
                </div>
              {:else if binding?.params.length === 0}
                <span class="sensor-hint">0 args · Behaviors</span>
              {/if}
            </div>
          {/each}
        </div>
      </article>
    {/each}
  </div>
</section>

<KeyEditorHost
  open={!!(session.editing && session.canEdit && session.activeSlot)}
  variant="encoder"
  {encoderContext}
  bindingLabel={session.bindingLabel}
  behaviours={activeBinding
    ? [
        {
          code: activeBinding.value,
          name: 'Encoder',
          params: activeBinding.params.map(() => 'code')
        }
      ]
    : session.behaviours}
  editorSlots={session.slots}
  activeCodeIndex={session.activeSlot?.codeIndex ?? 0}
  choices={session.choices}
  onSelectBehaviour={session.selectBehaviour}
  onSelectValue={session.selectValue}
  onToggleHold={activeBinding?.value === '&inc_dec_kp' ? session.toggleHold : undefined}
  onActivateSlot={slot => session.openEditor(slot, 0)}
  onConfirm={() => {
    session.confirm()
    editing = null
  }}
  onCancel={closeEditor}
/>

<style>
  .encoder-bar {
    flex: none;
    padding: 0 8px 5px;
    color: var(--text);
    font-size: var(--font-xs);
    line-height: 1.1;
  }

  h2 {
    margin: 0 0 4px;
    font-size: var(--font-sm);
    text-align: center;
  }

  .sensor-cards {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(150px, 100%), 1fr));
    gap: 8px;
    max-width: var(--dock-width);
    margin-inline: auto;
  }

  .sensor-card {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 5px;
    border: 1px solid var(--border-soft);
    border-radius: 8px;
    background: var(--key-face);
    overflow-wrap: anywhere;
  }

  h3 {
    display: flex;
    align-items: center;
    gap: 5px;
    margin: 0;
    padding-inline: 3px;
    font-size: var(--font-sm);
  }

  .rotary-icon {
    flex: none;
  }

  .sensor-rows {
    flex: 1;
    display: grid;
    grid-auto-rows: 1fr;
    gap: 3px;
  }

  .sensor-row {
    display: grid;
    align-content: center;
    gap: 1px;
    min-width: 0;
    min-height: 44px;
    box-sizing: border-box;
    padding: 2px 4px;
    border-inline-start: 3px solid var(--layer-tone, var(--border-strong));
    border-radius: 4px;
    background: color-mix(in srgb, var(--layer-tone, var(--key-face)) 4%, var(--key-face));
  }

  .sensor-row.highlighted {
    background: color-mix(in srgb, var(--layer-tone, var(--accent)) 7%, var(--key-face));
    box-shadow: inset 0 0 0 1px var(--layer-tone, var(--accent));
  }

  .sensor-summary {
    display: flex;
    align-items: baseline;
    gap: 5px;
    min-width: 0;
  }

  code {
    font-size: inherit;
    min-width: 0;
  }

  .layer-tag {
    color: var(--text);
    font-weight: 650;
  }

  .turns {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 4px;
  }

  .turn-btn {
    display: flex;
    flex-wrap: wrap;
    align-content: center;
    align-items: center;
    justify-content: center;
    gap: 0 4px;
    min-width: 0;
    min-height: 24px;
    border: 1px solid color-mix(in srgb, var(--text) 20%, var(--border-strong));
    border-radius: 4px;
    background: var(--key-face);
    color: var(--text);
    font: inherit;
    overflow-wrap: anywhere;
    cursor: pointer;
    padding: 0 3px;
  }

  .turn-btn:hover {
    background: color-mix(in srgb, var(--text) 12%, var(--key-face));
  }

  .turn-btn:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }

  .turn-direction {
    font-weight: 650;
  }

  .sensor-empty,
  .sensor-hint {
    color: var(--text-muted);
  }
</style>
