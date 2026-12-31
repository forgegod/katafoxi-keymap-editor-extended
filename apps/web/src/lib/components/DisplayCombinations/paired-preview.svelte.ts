import { derived, writable } from 'svelte/store'
import { getSharpMipDisplayCatalog, isDisplayPresetAvailable, SHARP_MIP_BONGO_CAT_PRESET_ID } from '@keymap-editor/keymap-core'
import {
  readDisplayKconfigState, seedCentralStyleSelection, type ActiveDisplayPreviews,
  type CentralStyleSelection, type DisplayCatalog, type StagedDisplayConfig
} from '../../display-combinations'
import { initialState, startSimulatorClock } from '../../keebart-wasm-simulator'
import { renderCustomDisplayFrames, type CustomSimulatorConfig } from '../../sharp-mip-simulator'

export type DisplaySelection =
  | { kind: 'paired'; presetId: string }
  | ({ kind: 'custom' } & CustomSimulatorConfig)

export type DisplayPreview = DisplaySelection & { inverted?: boolean; rotate180?: boolean }

// The picker and keyboard are siblings. Closing restores the editor's effective selection.
export const liveDisplayPreview = writable<DisplayPreview | undefined>(undefined)
export interface DisplayBoardFrames {
  custom?: { left: Uint8Array; right: Uint8Array }
  rgb?: Uint8Array
}
export const liveBoardFrames = writable<DisplayBoardFrames | undefined>(undefined)

export function customSelection(
  catalog: DisplayCatalog, selection: CentralStyleSelection, centralPreset: string | null,
  peripheralPreset: string, durationMs?: number
) {
  const style = catalog.centralStyles?.find(entry => entry.id === selection.styleId)
  const options = [
    ...(style?.options ?? []),
    ...(catalog.centralAddons ?? []).filter(addon => selection.addonIds.includes(addon.id))
      .flatMap(addon => addon.subOptions)
  ]
  return {
    kind: 'custom' as const, centralStyle: selection.styleId,
    centralAddons: selection.addonIds.filter(id => id !== 'rgb_control_overlay'),
    centralOptions: Object.fromEntries(options.map(o => [o.id, selection.optionValues[o.kconfigSymbol] ?? o.default])),
    bongoCat: centralPreset === SHARP_MIP_BONGO_CAT_PRESET_ID, peripheralPreset, durationMs
  }
}

export function configuredPreview(
  active: ActiveDisplayPreviews | null, lines: readonly string[], staged?: StagedDisplayConfig | null
): DisplayPreview | undefined {
  if (!active) return
  if (active.paired) return {
    kind: 'paired', presetId: active.paired.pairedPresetId,
    inverted: active.paired.inverted, rotate180: active.paired.rotate180
  }
  const catalog = getSharpMipDisplayCatalog()
  const effective = staged ? [...lines, ...staged.lines] : lines
  const state = readDisplayKconfigState(catalog, effective)
  const style = seedCentralStyleSelection(catalog, state.active, effective, staged?.centralStyle)
  const artwork = active.peripheralPreset ?? catalog.presets.find(p => p.role === 'peripheral' && isDisplayPresetAvailable(p))
  if (!artwork) return
  return {
    ...customSelection(catalog, style, active.centralPreset?.id ?? null, artwork.id, active.durationMs),
    inverted: state.invertedVal, rotate180: state.rotateVal
  }
}

export function initialShowroomInput() {
  return { ...initialState(), wpm: 68, wpmHistory: [20, 40, 52, 34, 18, 32, 48, 54, 62, 68] }
}

export function customFrames(config: CustomSimulatorConfig, layers: readonly string[], nowMs = 0) {
  return renderCustomDisplayFrames({ ...config, layers }, {
    ...initialShowroomInput(), layerName: layers[0] ?? 'Base', nowMs
  })
}

// Playback belongs to the preview session, independently of the open picker.
// A new reduced-motion request pauses playback until the user explicitly plays.
let wasReduced = false
export const displayPlaying = writable(true, set => {
  if (typeof window === 'undefined' || !window.matchMedia) return
  const media = window.matchMedia('(prefers-reduced-motion: reduce)')
  const onChange = ({ matches }: MediaQueryList | MediaQueryListEvent) => {
    if (matches && !wasReduced) set(false)
    wasReduced = matches
  }
  // Check again when a preview mounts after a period with no subscribers.
  onChange(media)
  media.addEventListener?.('change', onChange)
  return () => media.removeEventListener?.('change', onChange)
})

// All mounted canvases share one timer. Retain the frame when the last
// subscriber leaves, without keeping a timer running for hidden previews.
let elapsed = 0
export const pairedElapsed = derived(displayPlaying, (playing, set) => {
  if (!playing) return
  return startSimulatorClock('balanced', false, delta => {
    elapsed += delta
    set(elapsed)
  })
}, 0)
