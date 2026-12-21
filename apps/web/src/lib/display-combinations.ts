import {
  emitDisplayPresetKconfig,
  matchDisplayCatalog,
  type DeclaredDisplayState,
  type DisplayCatalog,
  type DisplayMatchResult,
  type DisplayMode,
  type DisplayOrientation,
  type DisplayPreset,
  type DisplayRole,
  type DisplaySlot,
  type EmitDisplayPresetKconfigOptions
} from '@keymap-editor/keymap-core'

export type {
  DeclaredDisplayState,
  DisplayCatalog,
  DisplayMatchResult,
  DisplayMode,
  DisplayOrientation,
  DisplayPreset,
  DisplayRole,
  DisplaySlot,
  EmitDisplayPresetKconfigOptions
}

export type DisplayFilterTab =
  | 'all'
  | 'static'
  | 'random_boot'
  | 'animation'
  | 'slideshow'

export interface DisplayFilterTabOption {
  id: DisplayFilterTab
  label: string
}

export const DISPLAY_FILTER_TABS: readonly DisplayFilterTabOption[] = [
  { id: 'all', label: 'All' },
  { id: 'static', label: 'Static' },
  { id: 'random_boot', label: 'Random boot' },
  { id: 'animation', label: 'Animated' },
  { id: 'slideshow', label: 'Slideshow' }
] as const

export const DISPLAY_REFLASH_NOTICE =
  'Updates source config only. Keymap bindings are unchanged. Rebuild and flash firmware to apply on device.'

export const DEFAULT_DISPLAY_DURATION_MS = 1200

export type DisplayPreviewKind =
  | 'static'
  | 'random_boot'
  | 'urchin'
  | 'slideshow'
  | 'bongo_cat'

export interface DisplayKconfigDiffLine {
  kind: 'add' | 'remove' | 'context'
  text: string
}

export interface DisplaySelectionInput {
  centralPresetId?: string | null
  peripheralPresetId?: string | null
  inverted?: boolean
  rotate180?: boolean
  durationMs?: number
  previousLines?: readonly string[]
}

export interface StagedDisplayConfig {
  centralPresetId: string | null
  peripheralPresetId: string | null
  inverted: boolean
  rotate180: boolean
  durationMs: number | null
  lines: string[]
  diffLines: DisplayKconfigDiffLine[]
  reflashRequired: boolean
  notice: string
}

export interface PairedRolePresets {
  central: DisplayPreset[]
  peripheral: DisplayPreset[]
}

const MODE_LABELS: Record<DisplayMode, string> = {
  static: 'Static',
  random_boot: 'Random boot',
  animation: 'Animated',
  slideshow: 'Slideshow',
  reactive_wpm: 'Reactive WPM'
}

function codeUnitSort(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function kconfigKey(line: string): string {
  const eq = line.indexOf('=')
  return eq === -1 ? line.trim() : line.slice(0, eq).trim()
}

function normalizeKconfigLines(lines: readonly string[]): Map<string, string> {
  const map = new Map<string, string>()
  for (const raw of lines) {
    const trimmed = raw.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    map.set(kconfigKey(trimmed), trimmed)
  }
  return map
}

export function displayModeLabel(mode: DisplayMode): string {
  return MODE_LABELS[mode] ?? mode
}

export function filterDisplayPresets(
  presets: readonly DisplayPreset[],
  tab: DisplayFilterTab
): DisplayPreset[] {
  if (tab === 'all') return [...presets]
  if (tab === 'animation') {
    return presets.filter(
      preset => preset.mode === 'animation' || preset.mode === 'reactive_wpm'
    )
  }
  return presets.filter(preset => preset.mode === tab)
}

export function pairPresetsByRole(
  presets: readonly DisplayPreset[]
): PairedRolePresets {
  const central: DisplayPreset[] = []
  const peripheral: DisplayPreset[] = []
  for (const preset of presets) {
    if (preset.role === 'central') central.push(preset)
    else peripheral.push(preset)
  }
  return { central, peripheral }
}

export function classifyDisplayPreview(
  preset: DisplayPreset | null | undefined
): DisplayPreviewKind {
  if (!preset) return 'static'
  const haystack = `${preset.id} ${preset.label}`.toLowerCase()
  if (preset.mode === 'reactive_wpm' || haystack.includes('bongo')) {
    return 'bongo_cat'
  }
  if (preset.mode === 'slideshow') return 'slideshow'
  if (preset.mode === 'random_boot') return 'random_boot'
  if (haystack.includes('urchin') || preset.mode === 'animation') {
    return 'urchin'
  }
  return 'static'
}

export function presetSupportsDuration(
  preset: DisplayPreset | null | undefined
): boolean {
  if (!preset) return false
  return (
    preset.defaultDurationMs !== undefined ||
    preset.mode === 'animation' ||
    preset.mode === 'slideshow'
  )
}

export function formatFlashBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  const kb = bytes / 1024
  if (kb < 1024) {
    return `${kb % 1 === 0 ? kb.toFixed(0) : kb.toFixed(1)} KB`
  }
  const mb = kb / 1024
  return `${mb.toFixed(1)} MB`
}

export function resolveDisplayMatch(
  catalog: DisplayCatalog | null,
  declared: DeclaredDisplayState | null
): DisplayMatchResult {
  if (!catalog) {
    return {
      eligible: false,
      reasons: ['No display preset catalog is loaded.'],
      warnings: [],
      compatiblePresets: []
    }
  }
  return matchDisplayCatalog(catalog, declared)
}

export function buildDisplayKconfigDiffLines(
  previousLines: readonly string[],
  nextLines: readonly string[]
): DisplayKconfigDiffLine[] {
  const prevMap = normalizeKconfigLines(previousLines)
  const nextMap = normalizeKconfigLines(nextLines)
  const keys = [...new Set([...prevMap.keys(), ...nextMap.keys()])].sort(codeUnitSort)
  const diff: DisplayKconfigDiffLine[] = []

  for (const key of keys) {
    const prev = prevMap.get(key)
    const next = nextMap.get(key)
    if (prev !== undefined && next !== undefined) {
      if (prev === next) {
        diff.push({ kind: 'context', text: next })
      } else {
        diff.push({ kind: 'remove', text: prev })
        diff.push({ kind: 'add', text: next })
      }
    } else if (prev !== undefined) {
      diff.push({ kind: 'remove', text: prev })
    } else if (next !== undefined) {
      diff.push({ kind: 'add', text: next })
    }
  }

  return diff
}

export function stageDisplayCombination(
  catalog: DisplayCatalog,
  selection: DisplaySelectionInput
): StagedDisplayConfig {
  const selectedPresets: DisplayPreset[] = []
  const centralPreset = selection.centralPresetId
    ? catalog.presets.find(p => p.id === selection.centralPresetId) ?? null
    : null
  const peripheralPreset = selection.peripheralPresetId
    ? catalog.presets.find(p => p.id === selection.peripheralPresetId) ?? null
    : null

  if (selection.centralPresetId && !centralPreset) {
    throw new Error(`Unknown display preset "${selection.centralPresetId}".`)
  }
  if (selection.peripheralPresetId && !peripheralPreset) {
    throw new Error(`Unknown display preset "${selection.peripheralPresetId}".`)
  }

  if (centralPreset) selectedPresets.push(centralPreset)
  if (peripheralPreset && peripheralPreset.id !== centralPreset?.id) {
    selectedPresets.push(peripheralPreset)
  }

  if (selectedPresets.length === 0) {
    throw new Error('Select at least one display preset to stage.')
  }

  const supportsRotate180 = catalog.capability.rotation_supported.includes(180)
  const rotate180 = supportsRotate180 && Boolean(selection.rotate180)
  const anySupportsInvert = selectedPresets.some(p => p.supportsInvert)
  const inverted = anySupportsInvert && Boolean(selection.inverted)
  const anySupportsDuration = selectedPresets.some(p => presetSupportsDuration(p))
  const validDuration =
    anySupportsDuration &&
    typeof selection.durationMs === 'number' &&
    Number.isInteger(selection.durationMs) &&
    selection.durationMs > 0
      ? selection.durationMs
      : null

  const merged = new Map<string, string>()

  for (const preset of selectedPresets) {
    const opts: EmitDisplayPresetKconfigOptions = {}
    if (preset.supportsInvert) {
      opts.inverted = inverted
    }
    if (supportsRotate180) {
      opts.rotate180 = rotate180
    }
    if (presetSupportsDuration(preset) && validDuration !== null) {
      opts.durationMs = validDuration
    }
    const emitted = emitDisplayPresetKconfig(catalog, preset.id, opts)
    for (const line of emitted) {
      merged.set(kconfigKey(line), line)
    }
  }

  const lines = [...merged.entries()]
    .sort(([a], [b]) => codeUnitSort(a, b))
    .map(([, line]) => line)

  const diffLines = buildDisplayKconfigDiffLines(selection.previousLines ?? [], lines)
  const reflashRequired = selectedPresets.some(p => p.reflashRequired)

  return {
    centralPresetId: centralPreset?.id ?? null,
    peripheralPresetId: peripheralPreset?.id ?? null,
    inverted,
    rotate180,
    durationMs: validDuration,
    lines,
    diffLines,
    reflashRequired,
    notice: DISPLAY_REFLASH_NOTICE
  }
}

export function deriveDeclaredDisplayStateFromSlots(
  slots: readonly DisplaySlot[] | null | undefined,
  extras: {
    split?: boolean
    zmk_version?: string
    lvgl_version?: number
  } = {}
): DeclaredDisplayState | null {
  if (!slots || slots.length === 0) return null
  const primary = slots[0]
  const roles = [...new Set<DisplayRole>(slots.map(slot => slot.role))]
  const declared: DeclaredDisplayState = {
    driver: primary.driver,
    width_px: primary.width_px,
    height_px: primary.height_px,
    orientation: primary.orientation,
    split: extras.split ?? slots.length > 1,
    rotation_deg: primary.rotation_deg,
    roles,
    source: 'x_displays'
  }
  if (extras.zmk_version !== undefined) declared.zmk_version = extras.zmk_version
  if (extras.lvgl_version !== undefined) declared.lvgl_version = extras.lvgl_version
  return declared
}

export function getReducedMotionPreference(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}
