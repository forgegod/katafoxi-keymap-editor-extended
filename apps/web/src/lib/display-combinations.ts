import {
  DEFAULT_DURATION_MS_SYMBOL,
  displayRuntimeEntries,
  readDisplayRuntimeCapabilities,
  readDisplayRuntimeCycle,
  rotateDisplayCycle,
  DEFAULT_INVERTED_SYMBOL,
  DEFAULT_PRESET_PREFIX,
  DEFAULT_ROTATE_180_SYMBOL,
  assertPairedDisplayBindings,
  getSharedDisplayKconfigSymbols,
  parseDisplayPanelOptions,
  planDisplayConfigPatch,
  SHARP_MIP_BONGO_CAT_PRESET_ID,
  SHARP_MIP_BONGO_CAT_SYMBOL,
  type DisplayConfigPatch,
  type DisplayRuntimeCapabilities,
  type DisplayRuntimeOptions,
  type PanelOptions,
  type ParsedKeymap,
  deriveDisplayPreviewFromInfo,
  getSharpMipDisplayCatalog,
  getCentralStylePreviewTransform,
  isCentralAddonAvailable,
  isCentralAddonCompatible,
  isCentralStyleAvailable,
  isDisplayPresetAvailable,
  matchDisplayCatalog,
  parseDisplaySlotsFromInfoJson,
  parsePairedDisplayPresetKconfig,
  pickInfoLayout,
  MAX_DISPLAY_DURATION_MS,
  MIN_DISPLAY_DURATION_MS,
  type CentralAddon,
  type CentralOptionValue,
  type CentralStyle,
  type CentralStyleOption,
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
import type { KeyboardSelectionSource } from './editor/types'

export { deriveDisplayPreviewFromInfo, MAX_DISPLAY_DURATION_MS, MIN_DISPLAY_DURATION_MS }

export type {
  CentralStyleOption,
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

const SANDBOX_DISPLAY: DeclaredDisplayState = {
  source: 'explicit_metadata',
  driver: 'sharp_mip',
  width_px: 160,
  height_px: 68,
  orientation: 'portrait',
  split: true,
  rotation_deg: 0,
  roles: ['central', 'peripheral'],
  zmk_version: 'v0.3',
  lvgl_version: 8
}

export function resolveDisplayDialogDeclaration(
  source: KeyboardSelectionSource | null,
  declared: DeclaredDisplayState | null
) {
  const sandbox = source === 'demo' && declared === null
  return { declared: sandbox ? SANDBOX_DISPLAY : declared, sandbox }
}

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

export interface DisplaySelectionInput extends PanelOptions, DisplayRuntimeOptions {
  keymap?: ParsedKeymap
  bongoCat?: boolean
  pairedPresetId?: string
  centralPresetId?: string | null
  peripheralPresetId?: string | null
  centralStyle?: CentralStyleSelection | null
  durationMs?: number
  previousLines?: readonly string[]
}

export interface StagedCentralStyleConfig {
  styleId: string
  addonIds: string[]
  styleOptions?: Record<string, CentralOptionValue>
  addonOptions?: Record<string, CentralOptionValue>
}

export interface CentralStyleSelection {
  rgbControlOverlay?: boolean
  styleId: string
  explicit: boolean
  addonIds: readonly string[]
  optionValues: Readonly<Record<string, CentralOptionValue>>
}

export const DEFAULT_CENTRAL_STYLE_SELECTION: CentralStyleSelection = {
  styleId: 'default',
  explicit: false,
  addonIds: [],
  optionValues: {}
}

function parseKconfigOptionValue(
  raw: string,
  option: CentralStyleOption
): CentralOptionValue | undefined {
  const value = raw.trim()
  if (option.type === 'bool') {
    if (value === 'y') return true
    if (value === 'n') return false
    return undefined
  }
  if (option.type === 'int') {
    if (!/^-?\d+$/.test(value)) return undefined
    const parsed = Number(value)
    if (!Number.isSafeInteger(parsed)) return undefined
    if (option.min !== undefined && parsed < option.min) return undefined
    if (option.max !== undefined && parsed > option.max) return undefined
    return parsed
  }
  const match = /^"((?:[^"\\\r\n]|\\[^\r\n])*)"$/.exec(value)
  if (!match) return undefined
  const unescaped = match[1].replace(/\\([\\"])/g, '$1')
  return /[\r\n]/.test(unescaped) ? undefined : unescaped
}

function readKconfigAssignments(lines: readonly string[]): Map<string, string> {
  const map = new Map<string, string>()
  for (const raw of lines) {
    const trimmed = raw.trim()
    const notSet = /^#\s*(CONFIG_[A-Z0-9_]+)\s+is not set$/.exec(trimmed)
    if (notSet) {
      map.set(notSet[1], 'n')
      continue
    }
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq === -1) continue
    const key = trimmed.slice(0, eq).trim()
    let rest = trimmed.slice(eq + 1).trim()
    if (rest.startsWith('"')) {
      const quoted = /^("(?:[^"\\\r\n]|\\[^\r\n])*")(?:\s*#.*)?$/.exec(rest)
      if (!quoted) continue
      rest = quoted[1]
    } else {
      rest = rest.split('#')[0].trim()
    }
    map.set(key, rest)
  }
  return map
}

export function seedCentralStyleSelection(
  catalog: DisplayCatalog | null,
  activeSymbols: ReadonlySet<string>,
  kconfigLines: readonly string[] = [],
  stagedCentral?: StagedCentralStyleConfig | null
): CentralStyleSelection {
  if (!catalog) return DEFAULT_CENTRAL_STYLE_SELECTION
  const activeStyles = (style: CentralStyle) => {
    const cycle = readDisplayRuntimeCycle(catalog, 'central', kconfigLines, style.id)
    return cycle.enabled
      ? (catalog.centralStyles ?? []).filter(entry => entry.id === style.id || cycle.ids.includes(entry.id))
      : [style]
  }
  const addonsFor = (styles: CentralStyle[]) =>
    [...new Set(styles.flatMap(style => availableCentralAddons(catalog, style)))]
  if (stagedCentral) {
    const style = catalog.centralStyles?.find(
      entry => entry.id === stagedCentral.styleId && isCentralStyleAvailable(entry)
    )
    if (style) {
      const styles = activeStyles(style)
      const addons = addonsFor(styles).filter(addon => stagedCentral.addonIds.includes(addon.id))
      const optionValues: Record<string, CentralOptionValue> = {}
      for (const option of styles.flatMap(entry => entry.options)) {
        const val = stagedCentral.styleOptions?.[option.id]
        if (val !== undefined) optionValues[option.kconfigSymbol] = val
      }
      for (const addon of addons) {
        for (const option of addon.subOptions) {
          const val = stagedCentral.addonOptions?.[option.id]
          if (val !== undefined) optionValues[option.kconfigSymbol] = val
        }
      }
      return {
        styleId: style.id,
        explicit: true,
        addonIds: addons.map(addon => addon.id),
        optionValues
      }
    }
  }

  const style =
    catalog.centralStyles?.find(entry => activeSymbols.has(entry.kconfigSymbol) && isCentralStyleAvailable(entry)) ??
    catalog.centralStyles?.find(entry => entry.id === 'default' && isCentralStyleAvailable(entry))
  if (!style) return DEFAULT_CENTRAL_STYLE_SELECTION

  const styles = activeStyles(style)
  const addons = addonsFor(styles).filter(addon => activeSymbols.has(addon.kconfigSymbol))
  const assignments = readKconfigAssignments(kconfigLines)
  const optionValues: Record<string, CentralOptionValue> = {}
  for (const option of [...styles.flatMap(entry => entry.options), ...addons.flatMap(addon => addon.subOptions)]) {
    const raw = assignments.get(option.kconfigSymbol)
    if (raw === undefined) continue
    const parsed = parseKconfigOptionValue(raw, option)
    if (parsed !== undefined) optionValues[option.kconfigSymbol] = parsed
  }

  return {
    styleId: style.id,
    explicit: false,
    addonIds: addons.map(addon => addon.id),
    optionValues
  }
}

export function centralStyleAvailability(style: CentralStyle) {
  if (isCentralStyleAvailable(style)) return 'Available'
  return style.license.cleared ? 'Pending firmware' : 'License pending'
}

export function centralAddonAvailability(style: CentralStyle, addon: CentralAddon) {
  if (!addon.license.cleared) return 'License pending'
  if (!isCentralAddonCompatible(style, addon)) return `Incompatible with ${style.label}`
  return isCentralAddonAvailable(addon) ? 'Available' : 'Pending firmware'
}

export function resolveCentralStyle(catalog: DisplayCatalog | null, selection: CentralStyleSelection) {
  return catalog?.centralStyles?.find(style =>
    style.id === selection.styleId && isCentralStyleAvailable(style)
  )
}

function availableCentralAddons(catalog: DisplayCatalog, style: CentralStyle) {
  return (catalog.centralAddons ?? []).filter(addon =>
    isCentralAddonAvailable(addon) && isCentralAddonCompatible(style, addon)
  )
}

export function selectCentralStyle(
  catalog: DisplayCatalog,
  selection: CentralStyleSelection,
  styleId: string
): CentralStyleSelection {
  const style = catalog.centralStyles?.find(entry => entry.id === styleId)
  if (!style || !isCentralStyleAvailable(style)) return selection
  const addonIds = availableCentralAddons(catalog, style)
    .filter(addon => selection.addonIds.includes(addon.id))
    .map(addon => addon.id)
  return { ...selection, styleId, explicit: true, addonIds }
}

export function toggleCentralAddon(
  catalog: DisplayCatalog,
  selection: CentralStyleSelection,
  addonId: string
): CentralStyleSelection {
  const style = resolveCentralStyle(catalog, selection)
  if (!style || !availableCentralAddons(catalog, style).some(addon => addon.id === addonId)) return selection
  const addonIds = selection.addonIds.includes(addonId)
    ? selection.addonIds.filter(id => id !== addonId)
    : [...selection.addonIds, addonId]
  const next = { ...selection, explicit: true, addonIds }
  if (addonId === 'rgb_control_overlay') {
    if (addonIds.includes(addonId)) delete next.rgbControlOverlay
    else next.rgbControlOverlay = false
  }
  return next
}

export function setCentralOption(
  selection: CentralStyleSelection,
  option: CentralStyleOption,
  value: CentralOptionValue
): CentralStyleSelection {
  return {
    ...selection,
    explicit: true,
    optionValues: { ...selection.optionValues, [option.kconfigSymbol]: value }
  }
}

export function centralStylePreview(style: CentralStyle, rotation: number, inverted: boolean) {
  return {
    url: `${import.meta.env.BASE_URL}${style.preview.assetPath}`,
    ...getCentralStylePreviewTransform(
      style.supportsRotate180 && rotation === 180 ? 180 : 0,
      style.supportsInvert && inverted
    )
  }
}

export function previewCentralStyleConfig(
  catalog: DisplayCatalog,
  selection: CentralStyleSelection,
  previousLines: readonly string[] = [],
  options: PanelOptions = {}
) {
  if (!selection.explicit) return null
  return stageDisplayCombination(catalog, { ...options, centralStyle: selection, previousLines })
}

export interface DisplayConfigReport extends DisplayRuntimeCapabilities {
  board?: import('@keymap-editor/keymap-core').BoardReport
  underglow?: import('@keymap-editor/keymap-core').UnderglowReport
  /** Local preview data is separate from the firmware declaration. */
  preview?: ReturnType<typeof deriveDisplayPreviewFromInfo>
  supported: boolean
  driver?: string | null
  slots?: unknown
  confPath?: string | null
  confLines?: string[] | null
  reason?: string
  rotate180Declared?: boolean
  kconfig?: Pick<PanelOptions, 'rgbControlOverlay' | 'rgbControlOverlayTimeoutMs'> & {
    inverted: boolean | null
    rotate180: boolean | null
    durationMs: number | null
    activePresets: string[]
  }
}

export function displayConfigFromInfo(info: unknown): DisplayConfigReport | null {
  if (!info || typeof info !== 'object' || !('x_displays' in info)) return null
  try {
    const slots = parseDisplaySlotsFromInfoJson(info, pickInfoLayout(info).layoutName)
    if (!slots?.length) return null
    const driver = slots[0].driver
    if (driver === 'oled_64x128') {
      return { supported: false, driver, slots, preview: deriveDisplayPreviewFromInfo(info, getSharpMipDisplayCatalog()) }
    }
    return { supported: true, driver, slots, ...readDisplayRuntimeCapabilities(info) }
  } catch {
    return null
  }
}

export function deriveDisplayStateFromReport(
  report: DisplayConfigReport | null | undefined, catalog: DisplayCatalog
): { declared: DeclaredDisplayState | null; slots: DisplaySlot[] | null; currentKconfigLines: string[]; unavailableReason?: string } {
  const empty = { declared: null, slots: null, currentKconfigLines: [] }
  const cap = catalog.capability
  if (report?.supported !== true || report.driver !== cap.driver) {
    const unavailableReason = report?.driver && report.driver !== cap.driver
      ? `Unsupported display driver "${report.driver}".`
      : report?.reason
    return { ...empty, unavailableReason }
  }
  const currentKconfigLines = Array.isArray(report.confLines)
    ? report.confLines.filter(line => typeof line === 'string') : []
  if (report.slots == null) {
    // The explicit shield identifies the catalog hardware, never its position.
    const { driver, width_px, height_px, orientation, split } = cap
    return {
      declared: { driver, width_px, height_px, orientation, split, source: 'explicit_metadata',
        ...readDisplayRuntimeCapabilities({ capability: report }) },
      slots: null, currentKconfigLines
    }
  }
  try {
    const raw = Array.isArray(report.slots) ? report.slots : Object.values(report.slots)
    const slots = parseDisplaySlotsFromInfoJson({ x_displays: { selected: raw } }, 'selected')
    const unsupported = slots?.find(slot => !cap.rotation_supported.includes(slot.rotation_deg))
    if (unsupported) return { ...empty, unavailableReason: `Unsupported display rotation of ${unsupported.rotation_deg}°.` }
    const declared = deriveDeclaredDisplayStateFromSlots(slots, { split: cap.split })
    if (declared?.driver === cap.driver) return {
      declared: { ...declared, ...readDisplayRuntimeCapabilities({ capability: report }) },
      slots, currentKconfigLines
    }
    return { ...empty, unavailableReason: 'The declared display slots have incompatible hardware settings.' }
  } catch {
    return { ...empty, unavailableReason: 'The declared display slots are invalid.' }
  }
}

export interface StagedDisplayConfig {
  pairedPresetId?: string
  options: EmitDisplayPresetKconfigOptions & DisplayRuntimeOptions & { bongoCat?: boolean }
  centralPresetId: string | null
  peripheralPresetId: string | null
  centralStyle?: StagedCentralStyleConfig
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

export function configuredCentralStyleDiff(
  catalog: DisplayCatalog,
  style: CentralStyle,
  currentLines: readonly string[],
  activeSymbols: ReadonlySet<string>
): DisplayKconfigDiffLine[] {
  if (!activeSymbols.has(style.kconfigSymbol)) return []

  const addons = availableCentralAddons(catalog, style)
    .filter(addon => activeSymbols.has(addon.kconfigSymbol))
  const current = normalizeKconfigLines(currentLines)
  const entries = [style, ...style.options, ...addons.flatMap(addon => [addon, ...addon.subOptions])]
  return entries.flatMap(({ kconfigSymbol }) => {
    const text = current.get(kconfigSymbol)
    return text ? [{ kind: 'context', text }] : []
  })
}

export function buildDisplayConfExport(
  diffLines: readonly DisplayKconfigDiffLine[],
  labels: { paired?: string; peripheral?: string; central?: string }
): string | null {
  const assignments = new Map<string, string>()
  const changed = new Set<string>()
  for (const { kind, text } of diffLines) {
    const match = /^(CONFIG_SHARP_MIP_[A-Z0-9_]+)\s*=\s*(y|n|-?\d+|"(?:[^"\\\r\n]|\\[^\r\n])*")(?:\s*#.*)?$/.exec(text.trim())
    if (!match) continue
    const [, symbol, value] = match
    if (kind === 'context' && changed.has(symbol)) continue
    if (kind === 'add') changed.add(symbol)
    if (kind !== 'remove') assignments.set(symbol, `${symbol}=${value}`)
    else if (value === 'y' && !assignments.has(symbol)) assignments.set(symbol, symbol + '=n')
  }
  if (assignments.size === 0) return null

  const header = ['# Sharp MiP display settings']
  for (const [role, label] of [['Paired theme', labels.paired], ['Peripheral', labels.peripheral], ['Central', labels.central]]) {
    if (label) header.push(`# ${role}: ${label.replace(/[\r\n]+/g, ' ')}`)
  }
  header.push('# Rebuild and reflash firmware to apply.')
  const lines = [...assignments.values()].sort(codeUnitSort)
  return [...header, '', ...lines, ''].join('\n')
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

export interface ManagedDisplayKconfigSymbols {
  presetPrefix?: string
  invertedSymbol?: string
  rotate180Symbol?: string
  durationMsSymbol?: string
  removableSymbols?: ReadonlySet<string>
}

export function buildDisplayKconfigDiffLines(
  previousLines: readonly string[],
  nextLines: readonly string[],
  managed?: string | ManagedDisplayKconfigSymbols
): DisplayKconfigDiffLine[] {
  const prevMap = normalizeKconfigLines(previousLines)
  const nextMap = normalizeKconfigLines(nextLines)
  const keys = [...new Set([...prevMap.keys(), ...nextMap.keys()])].sort(codeUnitSort)
  const diff: DisplayKconfigDiffLine[] = []
  const opts: ManagedDisplayKconfigSymbols | undefined =
    typeof managed === 'string' ? { presetPrefix: managed } : managed
  const prefix = opts?.presetPrefix ?? DEFAULT_PRESET_PREFIX
  const invSym = opts?.invertedSymbol ?? DEFAULT_INVERTED_SYMBOL
  const rotSym = opts?.rotate180Symbol ?? DEFAULT_ROTATE_180_SYMBOL
  const durSym = opts?.durationMsSymbol ?? DEFAULT_DURATION_MS_SYMBOL

  for (const key of keys) {
    const prev = prevMap.get(key)
    const next = nextMap.get(key)
    const isManaged =
      opts?.removableSymbols !== undefined
        ? opts.removableSymbols.has(key)
        : key.startsWith(prefix) || key === invSym || key === rotSym || key === durSym
    if (prev !== undefined && next !== undefined) {
      if (prev === next) {
        diff.push({ kind: 'context', text: next })
      } else {
        diff.push({ kind: 'remove', text: prev })
        diff.push({ kind: 'add', text: next })
      }
    } else if (prev !== undefined) {
      if (opts && !isManaged) {
        continue
      }
      diff.push({ kind: 'remove', text: prev })
    } else if (next !== undefined) {
      diff.push({ kind: 'add', text: next })
    }
  }

  return diff
}

export function stagedDisplayPatch(
  confPath: string,
  staged: Pick<StagedDisplayConfig, 'options' | 'pairedPresetId' | 'centralPresetId' | 'peripheralPresetId' | 'centralStyle'>
): DisplayConfigPatch {
  const { centralPresetId, peripheralPresetId, centralStyle, pairedPresetId, options } = staged
  const presetId = peripheralPresetId ?? centralPresetId
  return {
    confPath, ...options,
    ...(pairedPresetId !== undefined ? { pairedPresetId } : {}),
    ...(presetId ? { presetId } : {}),
    ...(peripheralPresetId && centralPresetId ? { centralPresetId } : {}),
    ...(centralStyle ? {
      centralStyleId: centralStyle.styleId,
      ...(centralStyle.addonIds.length ? { centralAddonIds: centralStyle.addonIds } : {}),
      ...(centralStyle.styleOptions ? { centralStyleOptions: centralStyle.styleOptions } : {}),
      ...(centralStyle.addonOptions ? { centralAddonOptions: centralStyle.addonOptions } : {})
    } : {})
  }
}

export function stageDisplayCombination(
  catalog: DisplayCatalog,
  selection: DisplaySelectionInput
): StagedDisplayConfig {
  const { pairedPresetId, previousLines = [] } = selection
  const paired = pairedPresetId !== undefined
  if (paired) {
    if (selection.centralPresetId != null || selection.peripheralPresetId != null ||
        selection.centralStyle || selection.durationMs !== undefined) {
      throw new Error('Cannot combine a paired display preset with independent display settings.')
    }
    if (selection.keymap) assertPairedDisplayBindings(selection.keymap)
  }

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

  if ((centralPreset && centralPreset.role !== 'central') || (peripheralPreset && peripheralPreset.role !== 'peripheral')) {
    throw new Error('Display preset does not match the selected role.')
  }
  if (centralPreset) selectedPresets.push(centralPreset)
  if (peripheralPreset && peripheralPreset.id !== centralPreset?.id) {
    selectedPresets.push(peripheralPreset)
  }

  const explicitCentralStyle = selection.centralStyle?.explicit ? selection.centralStyle : null
  const previous = readKconfigAssignments(previousLines)
  const clearCentral = !paired && selection.centralPresetId === null &&
    previous.get(SHARP_MIP_BONGO_CAT_SYMBOL) === 'y'
  const bongoCat = selection.bongoCat ?? (clearCentral ? false : undefined)
  if (!paired && selectedPresets.length === 0 && !explicitCentralStyle && bongoCat === undefined) {
    throw new Error('Select at least one display preset to stage.')
  }

  let resolvedCentralStyle: CentralStyle | undefined
  let stagedCentralStyle: StagedCentralStyleConfig | undefined
  if (explicitCentralStyle) {
    resolvedCentralStyle = resolveCentralStyle(catalog, explicitCentralStyle)
    if (!resolvedCentralStyle) {
      throw new Error('The selected central style is unavailable.')
    }
    const cycleStyles = selection.centralRuntimeSwitch
      ? displayRuntimeEntries(catalog, 'central').filter(entry =>
        !selection.centralRuntimeCycleIds || selection.centralRuntimeCycleIds.includes(entry.id)) as CentralStyle[]
      : []
    const activeStyles = [...cycleStyles, resolvedCentralStyle]
    const addons = [...new Set(activeStyles.flatMap(style => availableCentralAddons(catalog, style)))]
      .filter(addon => explicitCentralStyle.addonIds.includes(addon.id))
    if (explicitCentralStyle.addonIds.some(id => !addons.some(addon => addon.id === id))) {
      throw new Error('A selected central add-on is unavailable or incompatible.')
    }
    function pickOverrides(definitions: readonly CentralStyleOption[]): Record<string, CentralOptionValue> {
      return Object.fromEntries(definitions.flatMap(option => {
        const value = explicitCentralStyle!.optionValues[option.kconfigSymbol]
        return value === undefined ? [] : [[option.id, value]]
      }))
    }
    const resolvedCentralStyleOptions = pickOverrides(activeStyles.flatMap(style => style.options))
    const resolvedCentralAddonOptions = pickOverrides(addons.flatMap(addon => addon.subOptions))
    stagedCentralStyle = {
      styleId: resolvedCentralStyle.id,
      addonIds: addons.map(addon => addon.id),
      ...(Object.keys(resolvedCentralStyleOptions).length > 0
        ? { styleOptions: resolvedCentralStyleOptions }
        : {}),
      ...(Object.keys(resolvedCentralAddonOptions).length > 0
        ? { addonOptions: resolvedCentralAddonOptions }
        : {})
    }
  }

  const supportsRotate180 = catalog.capability.rotation_supported.includes(180)
  const rotate180 = supportsRotate180 && Boolean(selection.rotate180)
  const anySupportsInvert = paired || bongoCat !== undefined ||
    selectedPresets.some(p => p.supportsInvert) || Boolean(resolvedCentralStyle?.supportsInvert)
  const inverted = anySupportsInvert && Boolean(selection.inverted)
  const anySupportsDuration = selectedPresets.some(p => presetSupportsDuration(p)) ||
    Boolean(selection.runtimeArtSwitch &&
      (selection.runtimeArtAnim || selection.runtimeArtCycleIds?.includes('anim_urchin_loop')))
  const validDuration =
    anySupportsDuration &&
    typeof selection.durationMs === 'number' &&
    Number.isInteger(selection.durationMs) &&
    selection.durationMs >= MIN_DISPLAY_DURATION_MS &&
    selection.durationMs <= MAX_DISPLAY_DURATION_MS
      ? selection.durationMs
      : null

  // Toggling a previously absent legacy add-on on and back off leaves no change.
  const currentPanel = parseDisplayPanelOptions(catalog, previousLines)
  const rgbControlOverlay = selection.rgbControlOverlay ??
    (currentPanel.rgbControlOverlay ? explicitCentralStyle?.rgbControlOverlay : undefined)
  const { centralRuntimeSwitch, centralRuntimePersist, centralRuntimeCycleIds,
    runtimeArtSwitch, runtimeArtPersist, runtimeArtAnim, runtimeArtCycleIds } = selection
  const runtime = { centralRuntimeSwitch, centralRuntimePersist, centralRuntimeCycleIds,
    runtimeArtSwitch, runtimeArtPersist, runtimeArtAnim, runtimeArtCycleIds }
  const options: StagedDisplayConfig['options'] = {
    ...Object.fromEntries(Object.entries(runtime).filter(([, value]) => value !== undefined)),
    ...(anySupportsInvert && selection.inverted !== undefined ? { inverted } : {}),
    ...(supportsRotate180 && selection.rotate180 !== undefined ? { rotate180 } : {}),
    ...(validDuration !== null ? { durationMs: validDuration } : {}),
    ...(rgbControlOverlay !== undefined ? { rgbControlOverlay } : {}),
    ...(selection.rgbControlOverlayTimeoutMs !== undefined
      ? { rgbControlOverlayTimeoutMs: selection.rgbControlOverlayTimeoutMs } : {}),
    ...(bongoCat !== undefined ? { bongoCat } : {})
  }
  const staged = {
    ...(paired ? { pairedPresetId } : {}),
    options,
    centralPresetId: centralPreset?.id ?? null,
    peripheralPresetId: peripheralPreset?.id ?? null,
    ...(stagedCentralStyle ? { centralStyle: stagedCentralStyle } : {})
  }
  const plan = planDisplayConfigPatch(catalog, previousLines.join('\n'), stagedDisplayPatch('', staged))
  if (plan.patch.bongoCat !== undefined) options.bongoCat = plan.patch.bongoCat
  if (plan.patch.bongoCat === false && staged.centralPresetId === SHARP_MIP_BONGO_CAT_PRESET_ID) {
    staged.centralPresetId = null
  }
  if (plan.patch.rgbControlOverlay !== undefined) options.rgbControlOverlay = plan.patch.rgbControlOverlay
  if (plan.patch.rgbControlOverlayTimeoutMs !== undefined) {
    options.rgbControlOverlayTimeoutMs = plan.patch.rgbControlOverlayTimeoutMs
  }
  // Include preserved panel settings as context for previews and standalone exports.
  const lines = [...plan.lines]
  const emitted = new Set(lines.map(kconfigKey))
  for (const symbol of getSharedDisplayKconfigSymbols(catalog)) {
    if (!paired && (symbol === (catalog.kconfig.invertedSymbol ?? DEFAULT_INVERTED_SYMBOL) ||
        symbol === (catalog.kconfig.rotate180Symbol ?? DEFAULT_ROTATE_180_SYMBOL))) continue
    if (previous.has(symbol) && !emitted.has(symbol) && !plan.managed.has(symbol)) {
      lines.push(symbol + '=' + previous.get(symbol))
    }
  }
  lines.sort(codeUnitSort)
  return {
    ...staged, inverted, rotate180, durationMs: validDuration, lines,
    diffLines: buildDisplayKconfigDiffLines(previousLines, lines, { removableSymbols: plan.managed }),
    reflashRequired: paired || options.bongoCat !== undefined || selectedPresets.some(p => p.reflashRequired) ||
      Boolean(resolvedCentralStyle?.reflashRequired || stagedCentralStyle?.addonIds.length),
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
  if (
    slots.some(
      slot =>
        slot.driver !== primary.driver ||
        slot.width_px !== primary.width_px ||
        slot.height_px !== primary.height_px ||
        slot.orientation !== primary.orientation
    )
  ) {
    return null
  }
  const roles = [...new Set<DisplayRole>(slots.map(slot => slot.role))]
  const declared: DeclaredDisplayState = {
    driver: primary.driver,
    width_px: primary.width_px,
    height_px: primary.height_px,
    orientation: primary.orientation,
    split: extras.split ?? false,
    rotation_deg: slots.every(slot => slot.rotation_deg === primary.rotation_deg) ? primary.rotation_deg : undefined,
    roles,
    source: 'x_displays'
  }
  if (extras.zmk_version !== undefined) declared.zmk_version = extras.zmk_version
  if (extras.lvgl_version !== undefined) declared.lvgl_version = extras.lvgl_version
  return declared
}

export interface DisplayKconfigState {
  invertedVal?: boolean
  rotateVal?: boolean
  durationVal?: number
  active: Set<string>
}

export interface ActiveDisplayPreviews {
  paired?: PanelOptions & { pairedPresetId: string }
  centralPreset: DisplayPreset | null
  peripheralPreset: DisplayPreset | null
  durationMs?: number
}

export function readDisplayKconfigState(
  catalog: DisplayCatalog | null | undefined,
  lines: readonly string[],
  base?: DisplayKconfigState
): DisplayKconfigState {
  const invSym = catalog?.kconfig.invertedSymbol ?? DEFAULT_INVERTED_SYMBOL
  const rotSym = catalog?.kconfig.rotate180Symbol ?? DEFAULT_ROTATE_180_SYMBOL
  const durSym = catalog?.kconfig.durationMsSymbol ?? DEFAULT_DURATION_MS_SYMBOL
  let invertedVal = base?.invertedVal
  let rotateVal = base?.rotateVal
  let durationVal = base?.durationVal
  const active = new Set(base?.active)
  for (const raw of lines) {
    const trimmed = raw.trim()
    const notSet = /^#\s*(CONFIG_[A-Z0-9_]+)\s+is not set$/.exec(trimmed)
    if (notSet) {
      active.delete(notSet[1])
      if (notSet[1] === invSym) invertedVal = false
      if (notSet[1] === rotSym) rotateVal = false
      continue
    }
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq === -1) continue
    const key = trimmed.slice(0, eq).trim()
    const val = trimmed.slice(eq + 1).split('#')[0].trim()
    if (val === 'y') active.add(key)
    else active.delete(key)
    if (key === invSym) {
      if (val === 'y') invertedVal = true
      else if (val === 'n') invertedVal = false
    } else if (key === rotSym) {
      if (val === 'y') rotateVal = true
      else if (val === 'n') rotateVal = false
    } else if (key === durSym && /^[1-9][0-9]*$/.test(val)) {
      const parsed = Number(val)
      if (
        Number.isSafeInteger(parsed) &&
        parsed >= MIN_DISPLAY_DURATION_MS &&
        parsed <= MAX_DISPLAY_DURATION_MS
      ) {
        durationVal = parsed
      }
    }
  }
  return { invertedVal, rotateVal, durationVal, active }
}

export function resolveActiveDisplayPreviews(
  catalog: DisplayCatalog | null | undefined,
  currentKconfigLines: readonly string[],
  staged?: StagedDisplayConfig | null
): ActiveDisplayPreviews {
  if (!catalog) {
    return { centralPreset: null, peripheralPreset: null }
  }
  const paired = parsePairedDisplayPresetKconfig(catalog, staged?.lines ?? currentKconfigLines)
  if (paired) return { paired, centralPreset: null, peripheralPreset: null }

  const available = catalog.presets.filter(isDisplayPresetAvailable)
  const baseState = readDisplayKconfigState(catalog, currentKconfigLines)
  const effectiveState = staged
    ? readDisplayKconfigState(catalog, staged.lines, baseState)
    : baseState

  function resolveRole(role: DisplayRole, stagedId: string | null | undefined): DisplayPreset | null {
    const rolePresets = available.filter(preset => preset.role === role)
    if (stagedId) {
      const stagedPreset = rolePresets.find(preset => preset.id === stagedId)
      if (stagedPreset) return stagedPreset
    }
    return rolePresets.find(preset => effectiveState.active.has(preset.kconfigSymbol)) ?? null
  }

  return {
    centralPreset: resolveRole('central', staged?.centralPresetId),
    peripheralPreset: resolveRole('peripheral', staged?.peripheralPresetId),
    durationMs: effectiveState.durationVal
  }
}

export interface DisplayCycleSelection {
  ticks: string[]
  order: string[]
}

export function effectiveDisplayCycle(cycle: DisplayCycleSelection, starts: string[], random = false) {
  const members = new Set([...cycle.ticks, ...starts])
  const ordered = cycle.order.filter(id => members.has(id))
  return rotateDisplayCycle(ordered, random ? undefined : starts[0])
}

export function getReducedMotionPreference(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}
