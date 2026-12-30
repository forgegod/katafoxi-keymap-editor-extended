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
    onBoardWidth?: (width: number) => void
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
    onBoardWidth,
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
    editor.source !== 'usb' && editor.resolvedSensorCount(keymap) > 0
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

  const KEY_SHADOW = 10
  const boardHeight = $derived(bounds.height + KEY_SHADOW)
  let columnEl = $state<HTMLDivElement>()
  let stageEl = $state<HTMLDivElement>()
  let marksEl = $state<HTMLElement>()
  let dockEl = $state<HTMLElement>()
  let dictionaryEl = $state<HTMLDivElement>()
  let scale = $state(1)
  let chromeScale = $state(1)
  let encoderLimit = $state(1)
  let minimumStack = $state(0)

  $effect(() => {
    const width = bounds.width
    if (width <= 0) {
      scale = 1
      chromeScale = 1
      encoderLimit = 1
      minimumStack = 0
      onBoardWidth?.(0)
      return
    }

    const column = columnEl
    const stage = stageEl
    const marks = marksEl
    const dock = dockEl
    const dictionary = dictionaryEl
    const height = boardHeight
    if (!column || !stage || typeof ResizeObserver === 'undefined') return

    const measure = () => {
      const styles = getComputedStyle(stage)
      const padX = (parseFloat(styles.paddingLeft) || 0) + (parseFloat(styles.paddingRight) || 0)
      const padY = (parseFloat(styles.paddingTop) || 0) + (parseFloat(styles.paddingBottom) || 0)
      const availableWidth = stage.getBoundingClientRect().width - padX
      const availableHeight = column.getBoundingClientRect().height - padY -
        (dictionary?.getBoundingClientRect().height ?? 0)
      if (!(availableWidth > 0) || !(availableHeight > 0)) return
      const marksHeight = marks ? marks.getBoundingClientRect().height + 6 : 0
      const across = availableWidth / width
      // Reserve the original 112px stage (including padding) on short scrollports.
      const minimum = Math.min(across, (112 - padY) / height)
      const base = dock ? measureDock(dock, 1, width) : 0
      if (dock) minimumStack = padY + marksHeight + height * minimum + base

      const fit = (room: number) => {
        if (!dock) {
          const usable = Math.max(Math.min(88, availableHeight), room)
          return { scale: Math.min(across, Math.max(1, usable) / height), limit: 1 }
        }

        // Solve for a common scale using the unscaled dock, independent of the last
        // frame. Cap growth for tiny boards, then give spare height back to the keys.
        const joint = room / (height + base)
        const limit = Math.max(1, Math.min(2, column.clientWidth / 1280, across, joint))
        const dockHeight = limit === 1 ? base : measureDock(dock, limit, width)
        return { scale: Math.min(across, Math.max(minimum, (room - dockHeight) / height)), limit }
      }

      const board = fit(availableHeight - marksHeight)
      scale = board.scale
      encoderLimit = board.limit
      // The legend inherits the chrome width. Exclude its own height from that
      // calculation so expanding it only resizes the keys and sensor cards.
      chromeScale = marks && styles.getPropertyValue('--chrome-width')
        ? fit(availableHeight).scale
        : board.scale
    }

    let frame = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(measure)
    })
    for (const element of [column, marks, dock, dictionary]) {
      if (element) observer.observe(element)
    }
    measure()
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  })

  // The cards keep their natural size when the keys shrink. Use the same
  // width for measurement and layout so the grid wraps at the same point.
  function dockWidthAt(width: number, factor: number) {
    return width * Math.max(1, factor)
  }

  function measureDock(dock: HTMLElement, factor: number, width: number) {
    const previous = dock.style.cssText
    dock.style.setProperty('--encoder-scale', String(factor))
    dock.style.setProperty('--fit-width', `${dockWidthAt(width, factor)}px`)
    const height = dock.getBoundingClientRect().height
    dock.style.cssText = previous
    return height
  }

  const boardWidth = $derived(bounds.width * scale)
  const dockWidth = $derived(bounds.width > 0 ? dockWidthAt(bounds.width, scale) : undefined)
  $effect(() => {
    if (isReady && bounds.width > 0) onBoardWidth?.(bounds.width * chromeScale)
  })

  const fitStyle = $derived(
    `width:${boardWidth}px;height:${boardHeight * scale}px`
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
  <div class="keyboard-column" class:with-sensors={hasEncoders} bind:this={columnEl}>
    <div class="keyboard-stage" bind:this={stageEl}>
      <SymbolAlignKey bind:element={marksEl} />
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
    </div>
    {#if hasEncoders}
      {#key editor.sensorMetadata}
        <EncoderBar {keymap} {layerView} {scale} {encoderLimit} {dockWidth} bind:dock={dockEl} />
      {/key}
    {/if}
    {#if offerDictionary}
      <div
        class="dictionary-slot"
        class:open={dictionaryOpen}
        bind:this={dictionaryEl}
        style:--minimum-stack={`${minimumStack}px`}
      >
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
    flex: none;
  }

  @media (max-width: 40rem) {
    .keyboard-stage {
      padding-inline: 8px;
    }

    /* Keep the sticky inset relative to the column across the 30rem stage-width breakpoint. */
    .keyboard-column:has(.keyboard-stage > :global(.align-key)) {
      overflow: auto;
    }

    .keyboard-stage:has(> :global(.align-key)) {
      overflow: visible;
      flex-shrink: 0;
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
    flex: 0 0 46%;
  }

  .with-sensors .dictionary-slot.open {
    min-height: 108px;
    max-height: calc(100% - var(--minimum-stack));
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
