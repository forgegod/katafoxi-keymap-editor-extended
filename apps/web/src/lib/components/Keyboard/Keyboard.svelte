<script lang="ts">
  import { setContext, tick } from 'svelte'
  import { MediaQuery } from 'svelte/reactivity'
  import Button from '../Common/Button.svelte'
  import { boardKeyContext, type BoardKey } from '../KeyEditor/KeyEditor.svelte'
  import { schemeKeyCenters } from '../../matrix-scheme'
  import { stackedKeyHeight, stackLayout } from '../../stacked-layout'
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
  import { getComputedParams, getKeyBoundingBox } from '../../key-units'
  import KeyboardLayout from './KeyboardLayout.svelte'
  import MatrixSchemeOverlay from './MatrixSchemeOverlay.svelte'
  import ComboArcsOverlay from './ComboArcsOverlay.svelte'
  import ComboDictionary from './ComboDictionary.svelte'
  import Inspector from '../Inspector.svelte'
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
    displaySlots: firmwareSlots = null,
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

  const comboMode = $derived(editor.comboMode || !!editor.triggerPick)
  const activeComboPositions = $derived.by(() => {
    if (editor.triggerPick) return editor.triggerPick.positions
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
    if (editor.inspectorBusy) return
    editor.activeComboId = comboId
    if (!editor.comboMode) {
      editor.schemeMode = false
      editor.comboMode = true
    }
    editor.refreshComboNotice()
  }

  let panel = $state<ReturnType<typeof Inspector>>()

  function openComboFromIndex(hit: ComboIndexHit | ComboIndexOther) {
    const comboId = 'comboIds' in hit ? hit.comboIds[0] : hit.comboId
    // Select the combo only — KeyEditor opens from Binding in the panel.
    if (comboId) openComboFromBoard(comboId)
  }

  // Demo OLED previews have no firmware declaration. Resolve their positions
  // before filtering keys, measuring bounds, projecting rows or handling clicks.
  const displaySlots = $derived(schemeMode ? null : firmwareSlots ??
    (editor.source === 'demo' ? editor.displayConfig?.preview?.slots ?? null : null))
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

  const narrow = new MediaQuery('(max-width: 48rem)')
  let zoom = $state(false)
  $effect(() => {
    if (!narrow.current) zoom = false
  })
  const stageId = $props.id()
  let fitWidth = $state(0)
  const layerCount = $derived(editor.multilangViewOn ? 1 :
    effectiveShownLayers(layerView ?? standardLayerView(), keymap.layers.length).length)
  const languageCount = $derived(editor.multilangViewOn ? hostView?.columns.length ?? 1 : 0)
  const keyHeight = $derived(stackedKeyHeight(layerCount, languageCount))
  const unit = getComputedParams({ x: 1, y: 1 }, { u: 1, h: 1 })

  // Matrix rails always follow physical coordinates. Pan that layout just
  // like Zoom, then restore the user's fit preference when Scheme closes.
  const physicalMode = $derived(narrow.current && (zoom || schemeMode))
  const presentation = $derived.by(() => {
    if (!narrow.current || physicalMode || !fitWidth || !physicalBounds.width ||
        fitWidth / physicalBounds.width * unit.h >= keyHeight) {
      return { keys: layout, displays: displaySlots }
    }
    return stackLayout(layout, displaySlots, hiddenKeys, fitWidth, keyHeight)
  })

  function measureBounds(layout: LayoutKey[], displaySlots?: DisplaySlot[] | null) {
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
  }

  const physicalBounds = $derived(measureBounds(layout, displaySlots))
  const bounds = $derived(presentation.keys === layout
    ? physicalBounds
    : measureBounds(presentation.keys, presentation.displays))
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
    const mobile = narrow.current
    const minimumScale = physicalMode ? keyHeight / unit.h : 0
    const magnification = zoom && !schemeMode ? 1.35 : 1
    if (!column || !stage || typeof ResizeObserver === 'undefined') return

    const measure = () => {
      const styles = getComputedStyle(stage)
      const padX = (parseFloat(styles.paddingLeft) || 0) + (parseFloat(styles.paddingRight) || 0)
      const padY = (parseFloat(styles.paddingTop) || 0) + (parseFloat(styles.paddingBottom) || 0)
      const availableWidth = (mobile ? stage.clientWidth : stage.getBoundingClientRect().width) - padX
      if (!(availableWidth > 0)) return
      const across = availableWidth / width
      if (mobile) {
        fitWidth = availableWidth
        scale = minimumScale ? Math.max(minimumScale, across * magnification) : across
        chromeScale = across
        minimumStack = 0
        encoderLimit = 1
        return
      }
      const availableHeight = column.getBoundingClientRect().height - padY -
        (dictionary?.getBoundingClientRect().height ?? 0)
      if (!(availableHeight > 0)) return
      const marksHeight = marks ? marks.getBoundingClientRect().height + 6 : 0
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
    for (const element of [column, stage, marks, dock, dictionary]) {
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
  const canPan = $derived(physicalMode && boardWidth > fitWidth + 0.5)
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
    const center = physicalBounds.minX + physicalBounds.width / 2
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

<div class="keyboard-root" class:with-combos={!!editor.inspectorTab}>
  {#if narrow.current && isReady}
    <div class="board-tools">
      {#if !schemeMode}
        <Button
          aria-pressed={zoom}
          aria-controls={stageId}
          onclick={() => {
            zoom = !zoom
            columnEl?.scrollTo(0, 0)
          }}
        >Zoom</Button>
      {:else if !canPan}
        <span>Matrix scheme</span>
      {/if}
      {#if canPan}
        <Button aria-label="Pan left" aria-controls={stageId} onclick={() => columnEl?.scrollBy(-columnEl.clientWidth * 0.8, 0)}>←</Button>
        <span>Pan keyboard</span>
        <Button aria-label="Pan right" aria-controls={stageId} onclick={() => columnEl?.scrollBy(columnEl.clientWidth * 0.8, 0)}>→</Button>
      {:else if presentation.keys !== layout}
        <span>Stacked rows ↕</span>
      {/if}
    </div>
  {/if}
  <!-- The named scroll region needs its own tab stop for native arrow-key panning. -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div
    class="keyboard-column"
    inert={editor.inspectorBusy && !editor.triggerPick}
    class:with-sensors={hasEncoders}
    class:zoom={canPan}
    bind:this={columnEl}
    role="region"
    aria-label="Keyboard layout"
    tabindex={canPan ? 0 : undefined}
  >
    <div class="keyboard-stage" id={stageId} bind:this={stageEl}>
      <SymbolAlignKey bind:element={marksEl} />
      <div class="keyboard-fit" style={fitStyle}>
        <div class="keyboard-canvas" style={canvasStyle} onclickcapture={captureKey}>
          {#if isReady}
            <KeyboardLayout
              layout={presentation.keys}
              displaySlots={presentation.displays}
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
              onComboToggle={index => editor.triggerPick ? editor.triggerPick.toggle(index) : editor.toggleComboPosition(index)}
            />
            {#if !comboMode && boardCombos.length > 0 && !dictionaryOpen}
              <ComboArcsOverlay
                layout={presentation.keys}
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
            panel?.editOS(hit.band === 'shift' ? 1 : 0, dictionaryEl?.querySelector<HTMLButtonElement>('.dict-os') ?? null)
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
  {#if editor.inspectorTab}
    <Inspector bind:this={panel} {usedKeycodes} {usedRevision} {usedLayerLabels} />
  {/if}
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

  .board-tools {
    --border: var(--text-muted);
    flex: none;
    display: flex;
    gap: 8px;
    align-items: center;
    justify-content: center;
    padding: 4px;
    color: var(--text);
    background: var(--stage-bg);
    font-size: var(--font-sm);
  }

  .board-tools :global(button[aria-pressed='true']) {
    border-color: var(--accent);
    box-shadow: inset 0 -2px var(--accent);
  }

  .keyboard-column:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }

  /* Preserve the desktop container-relative sizes above the text floor. */
  @media (width > 48rem) {
    .keyboard-canvas :global(.key .layer-stack .face) {
      font-size: clamp(var(--font-xs), 18cqw, 1em);
    }

    .keyboard-canvas :global(.key .layer-stack .zmk-row) {
      font-size: clamp(calc(var(--font-xs) / 0.91), 16cqw, 1em);
    }
  }

  @media (max-width: 48rem) {
    .keyboard-root {
      flex-direction: column;
      gap: 0;
    }

    .keyboard-column {
      flex: 1 1 0;
      overflow: auto;
      scrollbar-color: var(--border-strong) var(--stage-bg);
    }

    .keyboard-stage {
      flex: none;
      overflow: visible;
      padding-inline: 8px;
    }

    .zoom .keyboard-fit {
      align-self: flex-start;
    }

    /* Leave room for the smaller behavior prefix on a firmware row. */
    .keyboard-canvas :global(.key .layer-stack .zmk-row) {
      font-size: max(1em, calc(var(--font-xs) / 0.91));
      white-space: normal;
      line-height: 1;
      gap: 1px;
    }

    .keyboard-canvas :global(.key .layer-stack .face),
    .keyboard-canvas :global(.key .layer-empty) {
      font-size: var(--font-xs);
    }

    .keyboard-canvas :global(.dot-hit) {
      r: 12.5px;
    }

    .keyboard-root.with-combos {
      overflow: auto;
    }

    .with-combos .keyboard-column {
      flex: 0 0 max(12rem, 45%);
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
