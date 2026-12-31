<script lang="ts">
  import type {
    DisplaySlot,
    HostLegendView,
    LayerView,
    KeyBindingNode,
    LayoutKey,
    LegendHover
  } from '@keymap-editor/keymap-core'
  import { untrack } from 'svelte'
  import { startSimulatorClock } from '../../keebart-wasm-simulator'
  import { nextCustomFrameDelay } from '../../sharp-mip-simulator'
  import { editor } from '../../editor.svelte.js'
  import { oledScreen } from '../DisplayCombinations/PairedThemes.svelte'
  import { getKeyStyles } from '../../key-units'
  import type { ActiveDisplayPreviews } from '../../display-combinations'
  import { configuredPreview, customFrames, displayPlaying, liveBoardFrames, liveDisplayPreview } from '../DisplayCombinations/paired-preview.svelte.js'
  import SharpMipScreen from '../DisplayCombinations/SharpMipScreen.svelte'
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

  const preview = $derived($liveDisplayPreview ?? configuredPreview(displayPreviews, editor.displayConfLines, editor.stagedDisplayConfig))
  const custom = $derived(firmwareSlots?.length && preview?.kind === 'custom' ? preview : undefined)
  const liveFrames = $derived($liveDisplayPreview ? $liveBoardFrames : undefined)
  const usingLiveCustom = $derived(Boolean(liveFrames?.custom))
  let elapsed = $state(0)
  $effect(() => {
    const config = custom
    if (!config || !$displayPlaying || usingLiveCustom) return
    return startSimulatorClock('always', false, delta => { elapsed += delta },
      () => nextCustomFrameDelay(config, 0, untrack(() => elapsed)))
  })
  const frames = $derived(custom && customFrames(custom, editor.hostLegendLayerNames, elapsed))


  const wired = $derived(editor.source === 'demo' && !editor.schemeMode && !firmwareSlots
    ? editor.displayConfig?.preview : null)
  const displaySlots = $derived(firmwareSlots ?? wired?.slots)
  const oledTheme = $derived(wired?.themes.find(theme => preview?.kind === 'paired' && theme.id === preview.presetId) ?? wired?.themes[0])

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
      {@const side = slot.role === 'central' ? 'left' : 'right'}
      {@const rotate180 = (preview?.rotate180 ?? (slot.rotation_deg === 180)) !== (slot.rotation_deg === 180)}
      <div
        class="display-slot-overlay"
        data-display-slot-role={slot.role}
        data-display-driver={slot.driver}
        data-declared-rotation={slot.rotation_deg}
        style={`position: absolute; top: ${slotStyle.top}; left: ${slotStyle.left}; width: ${slotStyle.width}; height: ${slotStyle.height};`}
      >
        {#if oledTheme}
          {@render oledScreen(oledTheme.id, side, $liveDisplayPreview ? 'preview' : 'idle')}
        {:else if preview?.kind === 'paired'}
          <SharpMipScreen presetId={preview.presetId} {side} frameBytes={side === 'left' ? liveFrames?.rgb : undefined} inverted={preview.inverted} {rotate180} compact />
        {:else}
          <SharpMipScreen {side} frameBytes={(side === 'left' ? liveFrames?.rgb : undefined) ?? liveFrames?.custom?.[side] ?? frames?.[side]} inverted={preview?.inverted} {rotate180} compact />
        {/if}
      </div>
    {/each}
  {/if}
</div>
