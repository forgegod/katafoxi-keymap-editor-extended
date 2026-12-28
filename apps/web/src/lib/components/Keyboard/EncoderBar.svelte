<script lang="ts">
  import { onDestroy, tick } from 'svelte'
  import {
    conditionalLayerHover,
    effectiveShownLayers,
    encodeKeyBinding,
    type LayerView,
    type ParsedKeymap
  } from '@keymap-editor/keymap-core'
  import { editor } from '../../editor.svelte.js'
  import { legendHoverTargetsLayer, withLayerHoverOrigin } from '../../editor/helpers'
  import { encoderDirections, type EncoderContext } from '../KeyEditor/KeyEditor.svelte'
  import { layerToneStyle } from '../../layer-tone'
  import { deriveSensorMetadata } from '../../sensor-metadata'
  import KeyEditorHost from '../KeyEditorHost.svelte'

  interface Props {
    keymap: ParsedKeymap
    layerView?: LayerView
    scale?: number
    encoderLimit?: number
    dockWidth?: number
    dock?: HTMLElement
  }

  let { keymap, layerView, scale = 1, encoderLimit = 1, dockWidth, dock = $bindable() }: Props = $props()

  const rows = $derived(keymap.sensorBindings ?? [])
  const shownLayers = $derived(effectiveShownLayers(layerView ?? editor.layerView, keymap.layers.length))
  const sensorCount = $derived(editor.resolvedSensorCount(keymap))
  const sensors = $derived(editor.sensorMetadata.length === sensorCount
    ? editor.sensorMetadata
    : deriveSensorMetadata(sensorCount))
  const headingId = $props.id()
  let editing = $state.raw<EncoderContext & { sensorIndex: number; opener: HTMLButtonElement }>()
  let hoveredLayer: number | null = null
  let focusedLayer: number | null = null

  onDestroy(editor.registerLayerOperationGuard(() => editing ? 'encoder binding' : null))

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

  function openEncoder(opener: HTMLButtonElement, initialLayer: number, sensorIndex: number, initialDirection = 0) {
    const sensor = sensors.find(item => item.sensorIndex === sensorIndex)
    if (!sensor) return
    highlightLayer(initialLayer)
    editing = {
      opener,
      sensorIndex,
      label: sensor.label,
      side: sensor.side,
      initialLayer,
      initialDirection,
      layers: keymap.layers.map((_, layer) => ({
        name: keymap.layer_names?.[layer] || `Layer ${layer}`,
        hidden: editor.multilangViewOn ? layer !== 0 : !shownLayers.includes(layer),
        binding: rows[layer]?.[sensorIndex] ?? { value: '&trans', params: [] }
      })),
      apply: changes => editor.updateSensorBindings(sensorIndex, changes)
    }
  }

  async function closeEncoder() {
    if (!editing) return
    const { opener, sensorIndex, initialLayer } = editing
    editing = undefined
    // Modal restores a surviving opener. Changing the row's arity replaces it.
    await tick()
    if (editing || (opener.isConnected && document.activeElement !== document.body)) return
    dock?.querySelector<HTMLButtonElement>(
      `[data-encoder="${sensorIndex}"] [data-layer="${initialLayer}"] .turn-btn`
    )?.focus()
  }

  function focusLayer(layer: number) {
    focusedLayer = layer
    highlightLayer(layer)
  }

  function blurLayer(layer: number) {
    focusedLayer = null
    restoreLayer(layer, hoveredLayer)
  }
</script>

<section
  bind:this={dock}
  class="encoder-bar"
  aria-labelledby={headingId}
  style:--encoder-scale={Math.max(1, Math.min(scale, encoderLimit))}
  style:--fit-width={dockWidth ? `${dockWidth}px` : '100%'}
>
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
                {#if !binding || binding.params.length === 0}
                  {@const summary = binding ? encodeKeyBinding(binding) : `— no binding on ${layerName}`}
                  <button
                    type="button"
                    class="turn-btn sensor-empty"
                    aria-label={`Edit ${label}, layer ${layer}, ${summary}`}
                    onfocus={() => focusLayer(layer)}
                    onblur={() => blurLayer(layer)}
                    onclick={event => openEncoder(event.currentTarget, layer, sensorIndex)}
                  >{summary}</button>
                {:else}
                  <code>{binding.params.length === 2 ? binding.value : encodeKeyBinding(binding)}</code>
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
                      onfocus={() => focusLayer(layer)}
                      onblur={() => blurLayer(layer)}
                      onclick={event => openEncoder(event.currentTarget, layer, sensorIndex, index)}
                    >
                      <span class="turn-direction">{direction.short}</span>
                      <code>{param}</code>
                    </button>
                  {/each}
                </div>
              {:else if binding?.params.length === 0 && binding.value !== '&trans' && binding.value !== '&none'}
                <span class="sensor-hint">0 args · Behaviors</span>
              {/if}
            </div>
          {/each}
        </div>
      </article>
    {/each}
  </div>
</section>

{#if editing}
  <KeyEditorHost
    open
    variant="encoder"
    encoderContext={editing}
    onCancel={closeEncoder}
  />
{/if}

<style>
  .encoder-bar {
    flex: none;
    padding: 0 calc(8px * var(--encoder-scale)) calc(5px * var(--encoder-scale));
    color: var(--text);
    font-size: calc(var(--font-xs) * var(--encoder-scale));
    line-height: 1.1;
  }

  h2 {
    margin: 0 0 calc(4px * var(--encoder-scale));
    font-size: calc(var(--font-sm) * var(--encoder-scale));
    text-align: center;
  }

  .sensor-cards {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(150px, 100%), 1fr));
    gap: calc(8px * var(--encoder-scale));
    max-width: min(var(--fit-width), calc(var(--dock-width) * var(--encoder-scale)));
    margin-inline: auto;
  }

  .sensor-card {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: calc(4px * var(--encoder-scale));
    padding: calc(5px * var(--encoder-scale));
    border: 1px solid var(--border-soft);
    border-radius: 8px;
    background: var(--key-face);
    overflow-wrap: anywhere;
  }

  h3 {
    display: flex;
    align-items: center;
    gap: calc(5px * var(--encoder-scale));
    margin: 0;
    padding-inline: calc(3px * var(--encoder-scale));
    font-size: calc(var(--font-sm) * var(--encoder-scale));
  }

  .rotary-icon {
    flex: none;
    width: calc(13px * var(--encoder-scale));
    height: calc(13px * var(--encoder-scale));
  }

  .sensor-rows {
    flex: 1;
    display: grid;
    grid-auto-rows: 1fr;
    gap: calc(3px * var(--encoder-scale));
  }

  .sensor-row {
    display: grid;
    align-content: center;
    gap: calc(1px * var(--encoder-scale));
    min-width: 0;
    min-height: calc(44px * var(--encoder-scale));
    box-sizing: border-box;
    padding: calc(2px * var(--encoder-scale)) calc(4px * var(--encoder-scale));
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
    gap: calc(5px * var(--encoder-scale));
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
    gap: calc(4px * var(--encoder-scale));
  }

  .turn-btn {
    display: flex;
    flex-wrap: wrap;
    align-content: center;
    align-items: center;
    justify-content: center;
    gap: 0 calc(4px * var(--encoder-scale));
    min-width: calc(24px * var(--encoder-scale));
    min-height: calc(24px * var(--encoder-scale));
    border: 1px solid color-mix(in srgb, var(--text) 20%, var(--border-strong));
    border-radius: 4px;
    background: var(--key-face);
    color: var(--text);
    font: inherit;
    overflow-wrap: anywhere;
    cursor: pointer;
    padding: 0 calc(3px * var(--encoder-scale));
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

  .sensor-empty {
    flex: 1;
  }

  .sensor-hint {
    color: var(--text-muted);
  }
</style>
