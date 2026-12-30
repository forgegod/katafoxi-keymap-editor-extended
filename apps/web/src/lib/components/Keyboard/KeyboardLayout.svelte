<script lang="ts">
  import type {
    DisplaySlot,
    HostLegendView,
    LayerView,
    KeyBindingNode,
    LayoutKey,
    LegendHover
  } from '@keymap-editor/keymap-core'
  import {
    getReducedMotionPreference,
    presetSupportsDuration,
    type ActiveDisplayPreviews
  } from '../../display-combinations'
  import { editor } from '../../editor.svelte.js'
  import { oledScreen } from '../DisplayCombinations/PairedThemes.svelte'
  import { getKeyStyles } from '../../key-units'
  import PairedScreen from '../DisplayCombinations/PairedScreen.svelte'
  import { livePair } from '../DisplayCombinations/paired-preview.svelte.js'
  import SharpMipPreview from '../DisplayCombinations/SharpMipPreview.svelte'
  import Key from './Keys/Key.svelte'

  interface KeyGeometry {
    position: { x: number; y: number }
    rotation: { x: number | undefined; y: number | undefined; a: number | undefined }
    size: { u: number; h: number }
  }

  interface Props {
    layout: LayoutKey[]
    bindings: KeyBindingNode[]
    onUpdate: (keyIndex: number, layerIndex: number, binding: KeyBindingNode) => void
    hostView?: HostLegendView
    layerView?: LayerView
    legendHover?: LegendHover | null
    legendAnchorIndex?: number
    layerIndex?: number
    layerStack?: KeyBindingNode[][]
    usedKeycodes?: ReadonlyMap<string, readonly number[]>
    usedRevision?: string
    usedLayerLabels?: readonly string[]
    hidden?: ReadonlySet<number>
    hideReplaced?: boolean
    comboMode?: boolean
    comboPositions?: ReadonlySet<number> | null
    /** Bead hover: highlight these keys' layer strips. */
    comboPeek?: { positions: ReadonlySet<number>; faceLayer: number } | null
    onComboToggle?: (keyIndex: number) => void
    displaySlots?: DisplaySlot[] | null
    displayPreviews?: ActiveDisplayPreviews | null
  }

  let {
    layout,
    bindings,
    onUpdate,
    hostView,
    layerView,
    legendHover = null,
    legendAnchorIndex = 0,
    layerIndex,
    layerStack,
    usedKeycodes = new Map(),
    usedRevision = '',
    usedLayerLabels = [],
    hidden,
    hideReplaced = true,
    comboMode = false,
    comboPositions = null,
    comboPeek = null,
    onComboToggle,
    displaySlots: firmwareSlots = null,
    displayPreviews = null
  }: Props = $props()

  let reducedMotion = $state(getReducedMotionPreference())

  $effect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      reducedMotion = false
      return
    }
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    reducedMotion = media.matches
    const onChange = (event: MediaQueryListEvent) => {
      reducedMotion = event.matches
    }
    media.addEventListener?.('change', onChange)
    return () => {
      media.removeEventListener?.('change', onChange)
    }
  })

  const paired = $derived($livePair === undefined ? displayPreviews?.paired : $livePair)

  const wired = $derived(editor.source === 'demo' && !editor.schemeMode && !firmwareSlots
    ? editor.displayConfig?.preview : null)
  const displaySlots = $derived(firmwareSlots ?? wired?.slots)
  const oledTheme = $derived(wired?.themes.find(theme => theme.id === paired?.pairedPresetId) ?? wired?.themes[0])

  const BLANK: KeyBindingNode = { value: '&none', params: [] }

  const effectiveHidden = $derived.by((): ReadonlySet<number> | undefined => {
    // The parent pre-hides firmware positions only. Wired slots are resolved here.
    if ((!hideReplaced && !wired) || !displaySlots?.length) return hidden
    const merged = new Set<number>(hidden ?? [])
    for (const slot of displaySlots) {
      if (slot.replaces_positions) {
        for (const pos of slot.replaces_positions) merged.add(pos)
      }
    }
    return merged
  })

  const normalized = $derived(
    layout.map((_, i) => bindings[i] || { value: '&none', params: [] })
  )

  const keyGeometry = $derived.by((): KeyGeometry[] =>
    layout.map(key => {
      const { w = 1, u = w, h = 1 } = key
      return {
        position: { x: key.x, y: key.y },
        rotation: { x: key.rx, y: key.ry, a: key.r },
        size: { u: u ?? 1, h: h ?? 1 }
      }
    })
  )

  let prevKeyColumns: KeyBindingNode[][] | null = null
  const keyColumns = $derived.by((): KeyBindingNode[][] | null => {
    if (!layerStack) {
      prevKeyColumns = null
      return null
    }
    const layerCount = layerStack.length
    const keyCount = layout.length
    const prev = prevKeyColumns
    const next: KeyBindingNode[][] = new Array(keyCount)
    for (let i = 0; i < keyCount; i++) {
      const old = prev?.[i]
      let reuse = old != null && old.length === layerCount
      if (reuse && old) {
        for (let layer = 0; layer < layerCount; layer++) {
          const binding = layerStack[layer][i] ?? BLANK
          if (old[layer] !== binding) {
            reuse = false
            break
          }
        }
      }
      if (reuse && old) {
        next[i] = old
        continue
      }
      const col: KeyBindingNode[] = new Array(layerCount)
      for (let layer = 0; layer < layerCount; layer++) {
        col[layer] = layerStack[layer][i] ?? BLANK
      }
      next[i] = col
    }
    prevKeyColumns = next
    return next
  })

</script>

<div style="position: relative">
  {#each layout as key, i (i)}
    {#if !effectiveHidden?.has(i)}
    {@const geom = keyGeometry[i]}
    <Key
      position={geom.position}
      rotation={geom.rotation}
      size={geom.size}
      label={key.label}
      value={normalized[i].value}
      params={normalized[i].params}
      keyIndex={i}
      {layerIndex}
      {usedKeycodes}
      {usedRevision}
      {usedLayerLabels}
      {hostView}
      {layerView}
      {legendHover}
      isLegendAnchor={i === legendAnchorIndex}
      layerBindings={keyColumns?.[i]}
      {comboMode}
      comboMember={comboMode && (comboPositions?.has(i) ?? false)}
      comboPeekLayer={
        !comboMode && comboPeek?.positions.has(i) ? comboPeek.faceLayer : null
      }
      {onUpdate}
      {onComboToggle}
    />
    {/if}
  {/each}
  {#if displaySlots?.length}
    {#each displaySlots as slot, slotIndex (`${slot.role}-${slotIndex}`)}
      {@const slotStyle = getKeyStyles(
        { x: slot.x, y: slot.y },
        { u: slot.w, h: slot.h }
      )}
      {@const slotPreset = displayPreviews
        ? (slot.role === 'central' ? displayPreviews.centralPreset : displayPreviews.peripheralPreset)
        : null}
      {@const slotDurationMs = slotPreset && presetSupportsDuration(slotPreset)
        ? displayPreviews?.durationMs
        : undefined}
      <div
        class="display-slot-overlay"
        data-display-slot-role={slot.role}
        data-display-driver={slot.driver}
        data-declared-rotation={slot.rotation_deg}
        style={`position: absolute; top: ${slotStyle.top}; left: ${slotStyle.left}; width: ${slotStyle.width}; height: ${slotStyle.height};`}
      >
        {#if oledTheme}
          {@render oledScreen(oledTheme.id, slot.role === 'central' ? 'left' : 'right', $livePair ? 'preview' : 'idle')}
        {:else if paired}
          <PairedScreen
            presetId={paired.pairedPresetId}
            side={slot.role === 'central' ? 'left' : 'right'}
            inverted={paired.inverted}
            rotate180={(paired.rotate180 ?? (slot.rotation_deg === 180)) !== (slot.rotation_deg === 180)}
            compact
          />
        {:else}
          <SharpMipPreview
            role={slot.role}
            preset={slotPreset}
            orientation={slot.orientation}
            rotationDeg={0}
            widthPx={slot.width_px}
            heightPx={slot.height_px}
            durationMs={slotDurationMs}
            playing={!reducedMotion}
            compact={true}
          />
        {/if}
      </div>
    {/each}
  {/if}
</div>
