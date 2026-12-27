<script lang="ts">
  import { setContext, tick } from 'svelte'
  import { boardKeyContext, type BoardKey } from '../KeyEditor/KeyEditor.svelte'
  import { schemeKeyCenters } from '../../matrix-scheme'
  import SymbolAlignKey from '../SymbolAlignKey.svelte'
  import {
    absentLayoutIndexes,
    collectUsedKeycodes,
    comboIndexHitActiveId,
    encodeKeyBinding,
    mergeHoldTapCatalog,
    mergeRecipeCatalog,
    effectiveShownLayers,
    standardLayerView,
    isBlankLayerBinding,
    layerLegendSymbol,
    shouldOfferComboDictionary,
    usedKeycodesRevision,
    type ComboIndexHit,
    type ComboIndexOther,
    type DisplaySlot,
    type HostLegendView,
    type LayerView,
    type LegendHover,
    type KeyBindingNode,
    type LayoutKey,
    type ParsedKeymap,
    type ZmkCombo
  } from '@keymap-editor/keymap-core'
  import {
    getDefinitionsContext,
    setSearchContext,
    type SearchContextValue
  } from '../../context'
  import { editor } from '../../editor.svelte.js'
  import { buildSearchContext } from '../../search-context'
  import type { ActiveDisplayPreviews } from '../../display-combinations'
  import { getKeyBoundingBox } from '../../key-units'
  import KeyboardLayout from './KeyboardLayout.svelte'
  import MatrixSchemeOverlay from './MatrixSchemeOverlay.svelte'
  import ComboArcsOverlay from './ComboArcsOverlay.svelte'
  import ComboDictionary from './ComboDictionary.svelte'
  import ComboPanel from '../ComboPanel.svelte'
  import EncoderBar from './EncoderBar.svelte'

  interface Props {
    layout: LayoutKey[]
    keymap: ParsedKeymap
    onUpdate: (keymap: ParsedKeymap) => void
    hostView?: HostLegendView
    layerView?: LayerView
    legendHover?: LegendHover | null
    /** Optional explicit inline display slots from `x_displays` metadata. */
    displaySlots?: DisplaySlot[] | null
    /** Optional active/staged preset previews for inline display slots. */
    displayPreviews?: ActiveDisplayPreviews | null
    /**
     * Firmware-scheme view: show every matrix slot (including absent) and
     * draw layout row/col rails. The legend column owns the toggle.
     */
    schemeMode?: boolean
  }

  let {
    layout,
    keymap,
    onUpdate,
    hostView,
    layerView,
    legendHover = null,
    displaySlots = null,
    displayPreviews = null,
    schemeMode = false
  }: Props = $props()

  const definitionsBox = getDefinitionsContext()
  const definitions = $derived(definitionsBox.current)

  const layerNames = $derived(
    keymap.layer_names ?? keymap.layers.map((_, i) => `Layer ${i}`)
  )
  const usedKeycodes = $derived(
    collectUsedKeycodes(keymap.layers ?? [], keymap.combos)
  )
  const usedRevision = $derived(usedKeycodesRevision(usedKeycodes))

  const availableLayers = $derived(
    !keymap?.layers
      ? []
      : keymap.layers.map((_, i) => ({
          code: i,
          symbol: layerLegendSymbol(i),
          description: layerNames[i] || `Layer ${i}`
        }))
  )
  const usedLayerLabels = $derived(availableLayers.map(layer => layer.symbol))

  const holdTaps = $derived(keymap.holdTaps ?? editor.baselineKeymap?.holdTaps)
  // Recipe chip is always available; Save only inserts the DTS node when armed/used.
  const behaviours = $derived(
    definitions
      ? mergeRecipeCatalog(mergeHoldTapCatalog(definitions.behaviours, holdTaps), true)
      : null
  )
  const search = $derived.by((): SearchContextValue =>
    buildSearchContext(
      definitions && behaviours ? { ...definitions, behaviours } : definitions,
      availableLayers
    )
  )

  setSearchContext({
    get current() {
      return search
    }
  })

  const isReady = $derived(
    (definitions?.keycodes.list.length ?? 0) > 0 &&
      (definitions?.behaviours.list.length ?? 0) > 0 &&
      (keymap?.layers?.length ?? 0) > 0
  )

  const comboMode = $derived(editor.comboMode)
  const activeComboPositions = $derived.by(() => {
    if (!comboMode || editor.activeComboId == null) return null
    const combo = (keymap.combos ?? []).find(c => c.id === editor.activeComboId)
    return combo ? new Set(combo.keyPositions) : null
  })
  const shownLayersForCombos = $derived(
    layerView
      ? effectiveShownLayers(layerView, keymap.layers?.length ?? 0)
      : [0]
  )
  const boardCombos = $derived(keymap.combos ?? [])
  const offerDictionary = $derived(shouldOfferComboDictionary(layout, boardCombos))
  let dictionaryOpen = $state(false)
  let dictionaryKeyId = $state<string | null>(null)
  let dictionaryPeek = $state<{
    positions: ReadonlySet<number>
    faceLayer: number
  } | null>(null)

  $effect(() => {
    void boardCombos.length
    void layout.length
    dictionaryOpen = shouldOfferComboDictionary(layout, boardCombos)
    dictionaryKeyId = null
    dictionaryPeek = null
  })
  const hasEncoders = $derived(
    keymap.sensorBindings !== undefined && editor.resolvedSensorCount(keymap) > 0
  )
  let comboHoverPeek = $state<{
    positions: ReadonlySet<number>
    faceLayer: number
  } | null>(null)

  function comboBindingLabel(combo: ZmkCombo): string {
    try {
      return encodeKeyBinding(combo.binding)
    } catch {
      return String(combo.binding.value)
    }
  }

  function openComboFromBoard(comboId: string) {
    editor.activeComboId = comboId
    if (!editor.comboMode) {
      editor.schemeMode = false
      editor.comboMode = true
    }
    editor.refreshComboNotice()
  }

  let panel = $state<ReturnType<typeof ComboPanel>>()

  function openComboFromIndex(hit: ComboIndexHit | ComboIndexOther) {
    const comboId = 'comboIds' in hit ? hit.comboIds[0] : hit.comboId
    // Select the combo only — KeyEditor opens from Binding in the panel.
    if (comboId) openComboFromBoard(comboId)
  }

  const hiddenKeys = $derived.by(() => {
    if (schemeMode) return new Set<number>()
    const merged = new Set(absentLayoutIndexes(layout))
    if (displaySlots?.length) {
      for (const slot of displaySlots) {
        if (slot.replaces_positions) {
          for (const pos of slot.replaces_positions) merged.add(pos)
        }
      }
    }
    return merged
  })

  const bounds = $derived.by(() => {
    let minX = Infinity
    let minY = Infinity
    let maxX = 0
    let maxY = 0
    let counted = 0
    for (let index = 0; index < layout.length; index++) {
      if (hiddenKeys.has(index)) continue
      const key = layout[index]
      const box = getKeyBoundingBox(
        { x: key.x, y: key.y },
        { u: key.u || key.w || 1, h: key.h || 1 },
        { x: key.rx, y: key.ry, a: key.r }
      )
      minX = Math.min(minX, box.min.x)
      minY = Math.min(minY, box.min.y)
      maxX = Math.max(maxX, box.max.x)
      maxY = Math.max(maxY, box.max.y)
      counted++
    }
    if (displaySlots?.length) {
      for (const slot of displaySlots) {
        const box = getKeyBoundingBox(
          { x: slot.x, y: slot.y },
          { u: slot.w, h: slot.h }
        )
        minX = Math.min(minX, box.min.x)
        minY = Math.min(minY, box.min.y)
        maxX = Math.max(maxX, box.max.x)
        maxY = Math.max(maxY, box.max.y)
        counted++
      }
    }
    if (counted === 0 || !Number.isFinite(minX) || !Number.isFinite(minY)) {
      return { minX: 0, minY: 0, width: 0, height: 0 }
    }
    return {
      minX,
      minY,
      width: Math.max(0, maxX - minX),
      height: Math.max(0, maxY - minY)
    }
  })

  let stageEl: HTMLDivElement | undefined = $state()
  let marksEl: HTMLElement | undefined = $state()
  let marksH = $state(0)
  let stageW = $state(0)
  let stageH = $state(0)
  let measureRaf = 0

  function measureStage(contentW?: number, contentH?: number) {
    const el = stageEl
    if (!el) return
    let w = contentW
    let h = contentH
    if (w == null || h == null) {
      // clientWidth includes padding; subtract so stage inset is real fit margin.
      const styles = getComputedStyle(el)
      const padX =
        (parseFloat(styles.paddingLeft) || 0) +
        (parseFloat(styles.paddingRight) || 0)
      const padY =
        (parseFloat(styles.paddingTop) || 0) +
        (parseFloat(styles.paddingBottom) || 0)
      w = el.clientWidth - padX
      h = el.clientHeight - padY
    }
    if (stageW === w && stageH === h) return
    stageW = w
    stageH = h
  }

  function cancelMeasureRaf() {
    if (measureRaf === 0) return
    cancelAnimationFrame(measureRaf)
    measureRaf = 0
  }

  function scheduleMeasure() {
    if (measureRaf !== 0) return
    measureRaf = requestAnimationFrame(() => {
      measureRaf = 0
      measureStage()
    })
  }

  $effect(() => {
    const el = stageEl
    const marks = marksEl
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(entries => {
      cancelMeasureRaf()
      const entry = entries[0]
      if (!entry) {
        measureStage()
        return
      }
      const box = Array.isArray(entry.contentBoxSize)
        ? entry.contentBoxSize[0]
        : entry.contentBoxSize
      if (box) {
        measureStage(box.inlineSize, box.blockSize)
      } else {
        measureStage(entry.contentRect.width, entry.contentRect.height)
      }
    })
    observer.observe(el)
    const marksObserver = marks ? new ResizeObserver(() => (marksH = marks.offsetHeight)) : null
    if (marks && marksObserver) marksObserver.observe(marks)
    marksH = marks?.offsetHeight ?? 0
    measureStage()
    return () => {
      observer.disconnect()
      marksObserver?.disconnect()
      cancelMeasureRaf()
    }
  })

  // Panel mount/unmount changes stage width; remeasure after layout.
  $effect(() => {
    void comboMode
    void dictionaryOpen
    if (!stageEl) return
    scheduleMeasure()
    return cancelMeasureRaf
  })

  const KEY_SHADOW = 10

  const scale = $derived.by(() => {
    if (bounds.width <= 0 || bounds.height <= 0) return 1
    if (stageW < 8 || stageH < 8) return 1
    const availableHeight = marksEl
      ? Math.max(Math.min(88, stageH), stageH - marksH - 6)
      : stageH
    return Math.min(stageW / bounds.width, availableHeight / (bounds.height + KEY_SHADOW))
  })

  const fitStyle = $derived(
    `width:${bounds.width * scale}px;height:${(bounds.height + KEY_SHADOW) * scale}px`
  )
  const canvasStyle = $derived(
    `width:${bounds.width}px;height:${bounds.height}px;transform-origin:0 0;transform:scale(${scale}) translate(${-bounds.minX}px,${-bounds.minY}px)`
  )

  function applyKeyEdits(
    keyIndex: number,
    changes: ReadonlyMap<number, KeyBindingNode>,
    extras: Pick<ParsedKeymap, 'holdTaps' | 'rgbLayerRecipe'> = {}
  ) {
    const layers = keymap.layers.slice()
    for (const [layerIndex, binding] of changes) {
      // The board shows missing positions as &none. Materialize only the
      // gap before the edited key and leave untouched layers alone.
      const row = layers[layerIndex].slice()
      while (row.length < keyIndex) row.push({ value: '&none', params: [] })
      row[keyIndex] = binding
      layers[layerIndex] = row
    }
    const promotion = [...changes.values()].find(binding => !isBlankLayerBinding(binding))
    if (schemeMode && promotion) editor.promoteAbsentKey(keyIndex, promotion)
    onUpdate({ ...keymap, ...extras, layers })
  }

  function handleUpdateBinding(key: number, layer: number, binding: KeyBindingNode) {
    applyKeyEdits(key, new Map([[layer, binding]]))
  }

  function verticalPosition(key: LayoutKey, visible: number[]) {
    const physical = visible.map(i => layout[i]).filter(item => !item.absent)
    if (key.row != null) {
      const rows = physical.flatMap(item => item.row == null ? [] : [item.row])
      if (key.row <= Math.min(...rows)) return 'Top'
      if (key.row >= Math.max(...rows)) return 'Bottom'
    } else {
      // Without matrix metadata allow up to half a key of column stagger.
      const heights = physical.map(item => item.y)
      if (key.y <= Math.min(...heights) + 0.5) return 'Top'
      if (key.y >= Math.max(...heights) - 0.5) return 'Bottom'
    }
    return 'Middle'
  }

  // Key owns opening/closing its modal. Capture the activating row before its
  // click handler stops propagation, including clicks from keyboard activation.
  let selectedKey: BoardKey | undefined
  // Transfer ownership to the mounted editor. Closing it (including Escape
  // and backdrop dismissal) releases the snapshot without a board-side cache.
  setContext(boardKeyContext, () => {
    const snapshot = selectedKey
    selectedKey = undefined
    return comboMode ? undefined : snapshot
  })

  function captureKey(event: MouseEvent) {
    selectedKey = undefined
    if (comboMode || !(event.target instanceof Element)) return
    const slot = event.target.closest<HTMLElement>('.layer-slot[data-layer]')
    const key = slot?.closest('.key')
    if (!slot || !key || !key.parentElement) return
    // KeyboardLayout renders keys in layout order, skipping absent/display slots.
    const visible = layout.map((_, i) => i).filter(i => !hiddenKeys.has(i))
    const keys = [...key.parentElement.children].filter(child => child.matches('.key'))
    if (keys.length !== visible.length) return
    const index = visible[keys.indexOf(key)]
    if (index == null) return

    const points = schemeKeyCenters(layout)
    const point = points[index]
    const center = bounds.minX + bounds.width / 2
    const side = Math.abs(point.x - center) < 0.5 ? 'Center' : point.x < center ? 'Left' : 'Right'
    const position = verticalPosition(layout[index], visible)
    const row = layout[index].row ?? Math.round(layout[index].y)
    const col = layout[index].col ?? Math.round(layout[index].x)
    const shown = editor.multilangViewOn
      ? [0]
      : effectiveShownLayers(layerView ?? standardLayerView(), keymap.layers.length)
    selectedKey = {
      index,
      position: `${position}-${side.toLowerCase()} · Row ${row + 1} · Col ${col + 1}${side === 'Center' ? '' : ' · ' + side + ' hand'}`,
      initialLayer: Number(slot.dataset.layer),
      hostView,
      layers: availableLayers.map(({ code, description }) => ({
        name: description,
        hidden: !shown.includes(code),
        binding: keymap.layers[code][index] ?? { value: '&none', params: [] }
      })),
      apply: (changes, extras) => applyKeyEdits(index, changes, extras)
    }
  }

</script>

<div class="keyboard-root" class:with-combos={comboMode}>
  {#if comboMode}
    <ComboPanel bind:this={panel} {usedKeycodes} {usedRevision} {usedLayerLabels} />
  {/if}
  <div class="keyboard-column" class:with-sensors={hasEncoders}>
    <div class="keyboard-stage" bind:this={stageEl}>
      <div class="keyboard-fit" style={fitStyle}>
        <div class="keyboard-canvas" style={canvasStyle} onclickcapture={captureKey}>
          {#if isReady}
            <KeyboardLayout
              {layout}
              displaySlots={schemeMode ? null : displaySlots}
              displayPreviews={schemeMode ? null : displayPreviews}
              hidden={hiddenKeys}
              hideReplaced={false}
              bindings={keymap.layers[0]}
              layerStack={keymap.layers}
              layerIndex={0}
              {hostView}
              {layerView}
              {legendHover}
              legendAnchorIndex={editor.legendAnchorIndex}
              {usedKeycodes}
              {usedRevision}
              {usedLayerLabels}
              {comboMode}
              comboPositions={activeComboPositions}
              comboPeek={comboHoverPeek}
              onUpdate={handleUpdateBinding}
              onComboToggle={index => editor.toggleComboPosition(index)}
            />
            {#if !comboMode && boardCombos.length > 0 && !dictionaryOpen}
              <ComboArcsOverlay
                {layout}
                combos={boardCombos}
                shownLayers={shownLayersForCombos}
                hidden={hiddenKeys}
                width={bounds.width}
                height={bounds.height}
                minX={bounds.minX}
                minY={bounds.minY}
                labelFor={comboBindingLabel}
                onSelect={openComboFromBoard}
                onHover={hover => {
                  comboHoverPeek = hover
                    ? { positions: new Set(hover.positions), faceLayer: hover.faceLayer }
                    : null
                }}
              />
            {/if}
            {#if schemeMode}
              <MatrixSchemeOverlay
                {layout}
                width={bounds.width}
                height={bounds.height}
                minX={bounds.minX}
                minY={bounds.minY}
              />
            {/if}
          {/if}
        </div>
      </div>
      <SymbolAlignKey bind:element={marksEl} />
    </div>
    {#if hasEncoders}
      {#key editor.sensorMetadata}
        <EncoderBar {keymap} {layerView} />
      {/key}
    {/if}
    {#if offerDictionary}
      <div class="dictionary-slot" class:open={dictionaryOpen}>
        <ComboDictionary
          {layout}
          combos={boardCombos}
          open={dictionaryOpen}
          activeKeyId={dictionaryKeyId}
          onToggle={() => {
            dictionaryOpen = !dictionaryOpen
          }}
          onHoverHit={hit => {
            comboHoverPeek = hit
              ? { positions: new Set(hit.positions), faceLayer: 0 }
              : dictionaryPeek
          }}
          onEditOS={async hit => {
            openComboFromIndex(hit)
            await tick()
            panel?.editOS(hit.band === 'shift' ? 1 : 0)
          }}
          onSelectHit={hit => {
            dictionaryKeyId =
              'keyId' in hit ? comboIndexHitActiveId(hit) : hit.comboId
            dictionaryPeek = {
              positions: new Set(hit.positions),
              faceLayer: 0
            }
            comboHoverPeek = dictionaryPeek
            openComboFromIndex(hit)
          }}
        />
      </div>
    {/if}
  </div>
</div>

<style>
  /* Fill board-stack. Combo panel sits beside the stage and shrinks it. */
  .keyboard-root {
    display: flex;
    flex-direction: row;
    align-items: stretch;
    gap: 10px;
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    box-sizing: border-box;
  }

  .keyboard-column {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    align-items: stretch;
    min-width: 0;
    min-height: 0;
  }

  .keyboard-stage {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    align-items: center;
    /* Sit under the legend tools; leftover height stays below the board. */
    justify-content: flex-start;
    box-sizing: border-box;
    min-width: 0;
    min-height: 0;
    /* Side inset so the board sits on the stage, not flush to the chrome. */
    padding: 8px 20px 12px;
    overflow: auto;
    background: transparent;
  }

  .keyboard-column.with-sensors {
    overflow: auto;
  }

  .with-sensors .keyboard-stage {
    min-height: 112px;
  }

  @media (max-width: 40rem) {
    .keyboard-stage {
      padding-inline: 8px;
    }

    .keyboard-root.with-combos {
      flex-direction: column;
      overflow: auto;
    }

    .with-combos .keyboard-column {
      flex: 0 0 11rem;
      order: -1;
    }

    .with-combos .keyboard-column.with-sensors {
      flex: 0 0 auto;
      overflow: visible;
    }

    .with-combos :global(.combo-panel) {
      flex: 0 0 auto;
      width: auto;
      max-height: none;
      overflow: visible;
    }
  }

  .dictionary-slot {
    flex: 0 0 auto;
    min-height: 0;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  .dictionary-slot.open {
    flex: 1 1 46%;
    max-height: 48%;
  }

  .with-sensors .dictionary-slot.open {
    min-height: 108px;
  }

  .dictionary-slot :global(.combo-dictionary) {
    flex: 1 1 auto;
    min-height: 0;
  }

  .keyboard-fit {
    position: relative;
    flex: none;
    /* The canvas is translated up to the first key; clip so that shift stays inside the stage. */
    overflow: hidden;
  }

  .keyboard-canvas {
    position: absolute;
    top: 0;
    left: 0;
  }
</style>
