import sharpMipPresets from '../data/display-presets-sharp-mip.json' with { type: 'json' }
import sharpMipArtwork from '../data/display-preview-frames-sharp-mip.json' with { type: 'json' }
import type { KeyBindingNode, ParsedKeymap } from './types.js'
import { InfoValidationError } from './errors.js'
import { pickInfoLayout } from './keyboard-bundle.js'

export type DisplayRole = 'central' | 'peripheral'

export type DisplayOrientation = 'portrait' | 'landscape'

export type DisplayMode =
  | 'static'
  | 'random_boot'
  | 'animation'
  | 'slideshow'
  | 'reactive_wpm'

export interface DisplaySlot {
  role: DisplayRole
  driver: string
  width_px: number
  height_px: number
  orientation: DisplayOrientation
  rotation_deg: number
  x: number
  y: number
  w: number
  h: number
  replaces_positions?: number[]
}

export interface DisplayRuntimeCapabilities {
  runtimeCycleSubsets?: boolean
  runtimeCycleOrder?: boolean
}

/** Read capability flags only. The source cannot supply symbols or runtime tokens. */
export function readDisplayRuntimeCapabilities(metadata: unknown): DisplayRuntimeCapabilities {
  if (!isPlainObject(metadata) || !isPlainObject(metadata.capability)) return {}
  return {
    runtimeCycleSubsets: metadata.capability.runtimeCycleSubsets === true,
    runtimeCycleOrder: metadata.capability.runtimeCycleOrder === true
  }
}

export interface DisplayCapability extends DisplayRuntimeCapabilities {
  driver: string
  width_px: number
  height_px: number
  orientation: DisplayOrientation
  split: boolean
  rotation_supported: number[]
  zmk_version?: string
  lvgl_version?: number
}

export interface DeclaredDisplayState extends DisplayRuntimeCapabilities {
  driver: string
  width_px: number
  height_px: number
  orientation: DisplayOrientation
  split: boolean
  rotation_deg?: number
  roles?: DisplayRole[]
  zmk_version?: string
  lvgl_version?: number
  source: 'x_displays' | 'sidecar' | 'explicit_metadata'
}

export interface DisplayPresetLicense {
  code: string
  artwork: string
  cleared: boolean
  noticePath?: string
  attribution?: string
}

export interface ExternalWestModule {
  name: string
  repo: string
  pinnedRef: string
  shield: string
  vendoredBytes: number
}

interface DisplayRuntimeEntry {
  runtimeToken?: string
  runtimeCycleId?: number
  runtimeIncludeSymbol?: string
}

export interface DisplayPreset extends DisplayRuntimeEntry {
  id: string
  label: string
  role: DisplayRole
  mode: DisplayMode
  implemented?: boolean
  kconfigSymbol: string
  frameCount: number
  defaultDurationMs?: number
  estimatedFlashBytes: number
  flashWarning?: boolean
  supportsInvert: boolean
  reflashRequired: boolean
  requiresLvgl: number
  sourceFork?: string | null
  pinnedRef?: string | null
  previewFrames?: string[]
  externalWestModule?: ExternalWestModule
  notes?: string
  license: DisplayPresetLicense
}

export type PairedPresetAnimationMode = 'events' | 'balanced' | 'always'

export interface PairedPresetDisplays {
  sharp_mip_68x160: { supported: true; boards: string[]; activeTarget: true; entry: string }
  oled_64x128: {
    supported: boolean
    boards: string[]
    activeTarget: false
    entry: string | null
    sourceFork?: string
    pinnedRef?: string
  }
}

export interface PairedDisplayPreset {
  id: string
  name: string
  tagline: string
  description: string
  author: { name: string; github: string }
  sourceFork: string
  pinnedRef: string
  kconfigEnableSymbol: string
  kconfigSymbol: string
  animationMode: PairedPresetAnimationMode
  boards: string[]
  displays: PairedPresetDisplays
  license: DisplayPresetLicense & { attributions: string[] }
  implemented: boolean
}

const RUNTIME_KCONFIG_KEYS = [
  'centralRuntimeSwitch', 'centralRuntimePersist', 'centralRuntimeOrder',
  'runtimeArtSwitch', 'runtimeArtPersist', 'runtimeArtOrder'
] as const

export interface DisplayCatalogKconfig extends Partial<Record<typeof RUNTIME_KCONFIG_KEYS[number], string>> {
  presetPrefix?: string
  invertedSymbol?: string
  durationMsSymbol?: string
  rotate180Symbol?: string
}

export type CentralOptionValue = boolean | number | string

export interface CentralAddonSubOption {
  id: string
  label: string
  kconfigSymbol: string
  type: 'bool' | 'int' | 'string'
  default: CentralOptionValue
}

export interface CentralStyleOption extends CentralAddonSubOption {
  min?: number
  max?: number
}

export interface CentralStylePreview {
  assetPath: string
  widthPx: number
  heightPx: number
  animated: boolean
}

export interface CentralStyleLicense extends DisplayPresetLicense {
  fonts: string
}

export interface CentralStyle extends DisplayRuntimeEntry {
  id: string
  label: string
  kconfigSymbol: string
  implemented: boolean
  usesWpm: boolean
  compatibleAddons: string[]
  options: CentralStyleOption[]
  preview: CentralStylePreview
  supportsInvert: boolean
  supportsRotate180: boolean
  reflashRequired: boolean
  requiresLvgl: number
  sourceFork: string | null
  pinnedRef: string | null
  license: CentralStyleLicense
  notes?: string
}

export interface CentralAddonCompanionApp {
  name: string
  sourceFork: string
  pinnedRef: string
  license: string
  docsPath: string
}

export interface CentralAddon {
  id: string
  label: string
  description?: string
  kconfigSymbol: string
  defaultEnabled: boolean
  implemented: boolean
  compatibleStyles: string[]
  subOptions: CentralStyleOption[]
  companionApp?: CentralAddonCompanionApp
  sourceFork: string | null
  pinnedRef: string | null
  license: CentralStyleLicense
  notes?: string
}

export interface DisplayCatalog {
  schemaVersion: 1
  capability: DisplayCapability
  kconfig: DisplayCatalogKconfig
  presets: DisplayPreset[]
  pairedPresets?: PairedDisplayPreset[]
  centralStyles?: CentralStyle[]
  centralAddons?: CentralAddon[]
}

export interface DisplayMatchResult {
  eligible: boolean
  reasons: string[]
  warnings: string[]
  compatiblePresets: DisplayPreset[]
}

export interface PanelOptions {
  inverted?: boolean
  rotate180?: boolean
  /** Omit to preserve the existing overlay and timeout. */
  rgbControlOverlay?: boolean
  rgbControlOverlayTimeoutMs?: number
}

export interface EmitDisplayPresetKconfigOptions extends PanelOptions {
  durationMs?: number
}

export interface DisplayRuntimeOptions {
  centralRuntimeSwitch?: boolean
  centralRuntimePersist?: boolean
  centralRuntimeCycleIds?: string[]
  runtimeArtSwitch?: boolean
  runtimeArtPersist?: boolean
  runtimeArtAnim?: boolean
  runtimeArtCycleIds?: string[]
}

export interface DisplayConfigPatch extends EmitDisplayPresetKconfigOptions, DisplayRuntimeOptions {
  confPath: string
  bongoCat?: boolean
  /** One paired theme replaces both independent display selections. */
  pairedPresetId?: string
  presetId?: string
  /** Optional central preset when presetId selects the peripheral role. */
  centralPresetId?: string
  /** Optional central status screen style ID (from catalog.centralStyles). */
  centralStyleId?: string
  /** Optional enabled central add-on IDs compatible with centralStyleId. */
  centralAddonIds?: string[]
  /** Optional central style option overrides keyed by option.id. */
  centralStyleOptions?: Record<string, CentralOptionValue>
  /** Optional central add-on sub-option overrides keyed by option.id. */
  centralAddonOptions?: Record<string, CentralOptionValue>
}

export function getManagedPairedDisplayKconfigSymbols(catalog: DisplayCatalog): string[] {
  const symbols = getPairedDisplayPresets(catalog).flatMap(preset => [preset.kconfigEnableSymbol, preset.kconfigSymbol])
  return [...new Set(symbols)].sort(codeUnitSort)
}

export function getManagedCentralDisplayKconfigSymbols(catalog: DisplayCatalog): string[] {
  const symbols = new Set<string>()
  for (const style of catalog.centralStyles ?? []) {
    symbols.add(style.kconfigSymbol)
    for (const option of style.options) symbols.add(option.kconfigSymbol)
  }
  for (const addon of catalog.centralAddons ?? []) {
    symbols.add(addon.kconfigSymbol)
    for (const option of addon.subOptions) symbols.add(option.kconfigSymbol)
  }
  for (const symbol of getSharedDisplayKconfigSymbols(catalog)) symbols.delete(symbol)
  return [...symbols].sort(codeUnitSort)
}

const RGB_OVERLAY = 'CONFIG_SHARP_MIP_CENTRAL_RGB_CONTROL_OVERLAY'
const RGB_TIMEOUT = RGB_OVERLAY + '_TIMEOUT_MS'
const RGB_ADDON = 'rgb_control_overlay'
const SHARP_MIP_CENTRAL_RUNTIME_SWITCH = 'CONFIG_SHARP_MIP_CENTRAL_RUNTIME_SWITCH'
const CENTRAL_ORDER = 'CONFIG_SHARP_MIP_CENTRAL_RUNTIME_ORDER'
const ART_ORDER = 'CONFIG_SHARP_MIP_RUNTIME_ART_ORDER'
const ART_ANIM = 'CONFIG_SHARP_MIP_RUNTIME_ART_ANIM'
const RUNTIME_SYMBOLS = [
  SHARP_MIP_CENTRAL_RUNTIME_SWITCH,
  'CONFIG_SHARP_MIP_CENTRAL_RUNTIME_PERSIST',
  'CONFIG_SHARP_MIP_RUNTIME_ART_SWITCH',
  'CONFIG_SHARP_MIP_RUNTIME_ART_PERSIST',
  ART_ANIM,
  CENTRAL_ORDER,
  ART_ORDER,
  ...['DEFAULT', 'STRATA', 'COMPACT', 'WPM_GAUGE', 'BATTERY_MINIMAL', 'BOLD_TYPE']
    .map(id => 'CONFIG_SHARP_MIP_CENTRAL_RUNTIME_INCLUDE_' + id),
  'CONFIG_SHARP_MIP_RUNTIME_ART_INCLUDE_BALLOON',
  'CONFIG_SHARP_MIP_RUNTIME_ART_INCLUDE_MOUNTAIN'
]

export function getSharedDisplayKconfigSymbols(catalog: DisplayCatalog): string[] {
  return [catalog.kconfig.invertedSymbol ?? DEFAULT_INVERTED_SYMBOL,
    catalog.kconfig.rotate180Symbol ?? DEFAULT_ROTATE_180_SYMBOL, RGB_OVERLAY, RGB_TIMEOUT]
}

export function independentDisplaySymbols(catalog: DisplayCatalog): string[] {
  return [
    ...getManagedCentralDisplayKconfigSymbols(catalog),
    ...catalog.presets.map(preset => preset.kconfigSymbol),
    catalog.kconfig.durationMsSymbol ?? DEFAULT_DURATION_MS_SYMBOL,
    ...RUNTIME_SYMBOLS
  ]
}

let sharpMipCatalog: DisplayCatalog | undefined

export function getSharpMipDisplayCatalog(): DisplayCatalog {
  return sharpMipCatalog ??= validateDisplayCatalog(sharpMipPresets)
}

export function getPairedDisplayPresets(catalog = getSharpMipDisplayCatalog()): PairedDisplayPreset[] {
  return catalog.pairedPresets ?? []
}

export function findPairedDisplayPreset(catalog: DisplayCatalog, id: string): PairedDisplayPreset | null {
  return getPairedDisplayPresets(catalog).find(preset => preset.id === id) ?? null
}

export function isPairedDisplayPresetAvailable(preset: PairedDisplayPreset): boolean {
  return preset.implemented === true && preset.license.cleared === true &&
    preset.displays.sharp_mip_68x160.supported && preset.displays.sharp_mip_68x160.activeTarget
}

export function isDisplayPresetAvailable(preset: DisplayPreset): boolean {
  return preset.implemented !== false && preset.license.cleared
}

export function isCentralStyleAvailable(style: CentralStyle): boolean {
  return style.implemented !== false && style.license.cleared
}

export const SHARP_MIP_BONGO_CAT_PRESET_ID = 'central_bongo_cat'
export const SHARP_MIP_BONGO_CAT_SYMBOL = 'CONFIG_SHARP_MIP_CENTRAL_BONGO_CAT'
export const BONGO_CAT_STYLE_REQUIREMENT =
  `Bongo Cat requires Keebart Mod or ${SHARP_MIP_CENTRAL_RUNTIME_SWITCH}=y.`

function readBoolKconfigSymbols(conf: string | readonly string[]): Map<string, boolean> {
  const lines = typeof conf === 'string' ? conf.split(/\r\n?|\n/) : conf
  const values = new Map<string, boolean>()
  for (const line of lines) {
    const assignment = /^\s*(CONFIG_[A-Z0-9_]+)\s*=\s*([yn])\s*(?:#.*)?$/.exec(line)
    if (assignment) {
      const [, symbol, value] = assignment
      values.set(symbol, value === 'y')
    } else {
      const unset = /^\s*#\s*(CONFIG_[A-Z0-9_]+)\s+is not set\s*$/.exec(line)
      if (unset) values.set(unset[1], false)
    }
  }
  return values
}

export function isKconfigSymbolEnabled(conf: string | readonly string[], symbol: string): boolean {
  return readBoolKconfigSymbols(conf).get(symbol) === true
}

export function findIncompatibleCentralStyleForBongoCat(
  catalog: DisplayCatalog,
  conf: string | readonly string[]
): CentralStyle | null {
  const enabled = readBoolKconfigSymbols(conf)
  if (enabled.get(SHARP_MIP_CENTRAL_RUNTIME_SWITCH)) return null
  return catalog.centralStyles?.find(style => style.id !== 'default' && enabled.get(style.kconfigSymbol)) ?? null
}

export function isCentralAddonAvailable(addon: CentralAddon): boolean {
  return addon.implemented !== false && addon.license.cleared
}

export function isCentralAddonCompatible(style: CentralStyle, addon: CentralAddon): boolean {
  return style.compatibleAddons.includes(addon.id) && addon.compatibleStyles.includes(style.id)
}

export function getCentralStylePreviewTransform(
  rotationDeg: 0 | 180,
  inverted: boolean
): { transform: string; inverted: boolean } {
  return { transform: `rotate(${rotationDeg} 34 80)`, inverted }
}

export type SharpMipPreviewFrame = Readonly<typeof sharpMipArtwork.frames[number]>

export function getSharpMipPreviewFrame(assetId: string): SharpMipPreviewFrame | null {
  return sharpMipArtwork.frames.find(frame => frame.id === assetId) ?? null
}

export function getSharpMipPresetPreviewFrames(
  preset: DisplayPreset | null | undefined
): SharpMipPreviewFrame[] {
  if (!preset || !isDisplayPresetAvailable(preset)) return []
  // Only the bundled catalog can associate a preset with local artwork.
  const assets = sharpMipPresets.presets.find(entry => entry.id === preset.id)?.assets
  if (!assets || assets.length !== preset.frameCount) return []
  const frames: SharpMipPreviewFrame[] = []
  for (const id of assets) {
    const frame = getSharpMipPreviewFrame(id)
    if (!frame) return []
    frames.push(frame)
  }
  return frames
}

export function decodePreviewFramePath(
  frame: SharpMipPreviewFrame,
  orientation: DisplayOrientation
): { width: number; height: number; path: string } {
  const bytes = Uint8Array.from(atob(frame.dataBase64), char => char.charCodeAt(0))
  const turnCounterclockwise = orientation === 'portrait' && frame.portraitRotate === '90ccw'
  const turnClockwise = orientation === 'landscape' && frame.portraitRotate === 'none'
  const turned = turnCounterclockwise || turnClockwise
  const width = turned ? frame.height : frame.width
  const height = turned ? frame.width : frame.height
  const runs: string[] = []

  // Map each output pixel back to the source before reading its MSB-first bit.
  function isInk(col: number, row: number): boolean {
    const x = turnCounterclockwise ? frame.width - 1 - row : turnClockwise ? row : col
    const y = turnClockwise ? frame.height - 1 - col : turnCounterclockwise ? col : row
    const byte = bytes[y * frame.stride + (x >> 3)]
    return ((byte >> (7 - (x & 7))) & 1) === frame.inkBit
  }

  for (let row = 0; row < height; row++) {
    let col = 0
    while (col < width) {
      if (!isInk(col, row)) {
        col++
        continue
      }
      const start = col++
      while (col < width && isInk(col, row)) col++
      const length = col - start
      runs.push(`M${start} ${row}h${length}v1h-${length}z`)
    }
  }
  return { width, height, path: runs.join('') }
}

export class DisplayCatalogValidationError extends Error {
  errors: string[]

  constructor(errors: string[]) {
    super(errors.join('; '))
    this.name = 'DisplayCatalogValidationError'
    this.errors = errors
  }
}

const VALID_ROLES = new Set<DisplayRole>(['central', 'peripheral'])
const VALID_ORIENTATIONS = new Set<DisplayOrientation>(['portrait', 'landscape'])
const VALID_MODES = new Set<DisplayMode>([
  'static',
  'random_boot',
  'animation',
  'slideshow',
  'reactive_wpm'
])
const VALID_ROTATIONS = new Set([0, 90, 180, 270])

const KCONFIG_SYMBOL_RE = /^CONFIG_[A-Z0-9_]+$/
const KCONFIG_PREFIX_RE = /^CONFIG_[A-Z0-9_]*$/
const PRESET_ID_RE = /^[a-z0-9][a-z0-9._-]*$/i
const RUNTIME_URL_RE = /(?:^|\s)(?:https?:|ftp:|file:|data:|blob:|javascript:)|^\/\//i

export const DEFAULT_INVERTED_SYMBOL = 'CONFIG_SHARP_MIP_WIDGET_INVERTED'
export const DEFAULT_DURATION_MS_SYMBOL = 'CONFIG_SHARP_MIP_ART_DURATION_MS'
export const DEFAULT_ROTATE_180_SYMBOL = 'CONFIG_SHARP_MIP_ROTATE_180'
export const DEFAULT_PRESET_PREFIX = 'CONFIG_SHARP_MIP_DISPLAY_PRESET_'
export const MIN_DISPLAY_DURATION_MS = 300
export const MAX_DISPLAY_DURATION_MS = 600000

const ALLOWED_KCONFIG_KEYS = new Set([
  'presetPrefix',
  'invertedSymbol',
  'durationMsSymbol',
  'rotate180Symbol',
  'invert',
  'durationMs',
  'rotate180',
  ...RUNTIME_KCONFIG_KEYS
])

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isPositiveFiniteNumber(value: unknown): value is number {
  return isFiniteNumber(value) && value > 0
}

function containsRuntimeUrl(value: string): boolean {
  return RUNTIME_URL_RE.test(value.trim())
}

function isSafeRelativeAssetPath(value: string): boolean {
  if (value.trim().length === 0) return false
  if (containsRuntimeUrl(value)) return false
  if (value.startsWith('/') || value.includes('\\')) return false
  const segments = value.split('/')
  return segments.every(segment => segment.length > 0 && segment !== '.' && segment !== '..')
}

function codeUnitSort(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function requireCentral(condition: unknown, field: string, requirement: string): asserts condition {
  if (!condition) throw new DisplayCatalogValidationError([`${field} ${requirement}`])
}

function readCentralString(value: unknown, field: string): string {
  requireCentral(isNonEmptyString(value) && !containsRuntimeUrl(value), field, 'must be a non-empty local string')
  return value
}

function readCentralPath(value: unknown, field: string): string {
  const path = readCentralString(value, field)
  requireCentral(isSafeRelativeAssetPath(path) && /^[a-z0-9._/-]+$/i.test(path), field, 'must be a safe relative asset path')
  return path
}

function requireCentralKconfigSymbol(value: unknown, field: string): asserts value is string {
  requireCentral(typeof value === 'string' && KCONFIG_SYMBOL_RE.test(value), field, 'must be a valid CONFIG_* symbol')
}

function readCentralKconfigEntry(raw: Record<string, unknown>, path: string) {
  const { id, label, kconfigSymbol } = raw
  requireCentral(typeof id === 'string' && PRESET_ID_RE.test(id), `${path}.id`, 'must be a valid ID')
  requireCentralKconfigSymbol(kconfigSymbol, `${path}.kconfigSymbol`)
  return { id, label: readCentralString(label, `${path}.label`), kconfigSymbol }
}

function readCentralMetadata(raw: Record<string, unknown>, path: string) {
  const { implemented, license, sourceFork, pinnedRef, notes } = raw
  requireCentral(typeof implemented === 'boolean', `${path}.implemented`, 'must be a boolean')
  requireCentral(isPlainObject(license), `${path}.license`, 'must be an object')
  requireCentral(typeof license.cleared === 'boolean', `${path}.license.cleared`, 'must be a boolean')
  return {
    ...readCentralKconfigEntry(raw, path),
    implemented,
    sourceFork: sourceFork === null ? null : readCentralString(sourceFork, `${path}.sourceFork`),
    pinnedRef: pinnedRef === null ? null : readCentralString(pinnedRef, `${path}.pinnedRef`),
    license: {
      code: readCentralString(license.code, `${path}.license.code`),
      fonts: readCentralString(license.fonts, `${path}.license.fonts`),
      artwork: readCentralString(license.artwork, `${path}.license.artwork`),
      cleared: license.cleared
    },
    ...(notes === undefined ? {} : { notes: readCentralString(notes, `${path}.notes`) })
  }
}

function readCentralIds(value: unknown, path: string): string[] {
  requireCentral(Array.isArray(value), path, 'must be an array of IDs')
  const ids = Array.from(value, (id: unknown) => {
    requireCentral(typeof id === 'string' && PRESET_ID_RE.test(id), path, 'must contain valid IDs')
    return id
  })
  requireCentral(new Set(ids).size === ids.length, path, 'must contain unique IDs')
  return ids
}

function readCentralEntries<T extends { id: string }>(
  value: unknown,
  path: string,
  readEntry: (raw: Record<string, unknown>, path: string) => T
): T[] {
  requireCentral(Array.isArray(value), path, 'must be an array')
  const seen = new Set<string>()
  return Array.from(value, (raw: unknown, index) => {
    const entryPath = `${path}[${index}]`
    requireCentral(isPlainObject(raw), entryPath, 'must be an object')
    const entry = readEntry(raw, entryPath)
    requireCentral(!seen.has(entry.id), entryPath, `duplicates ID "${entry.id}"`)
    seen.add(entry.id)
    return entry
  })
}

const PAIRED_ENABLE_SYMBOL = 'CONFIG_SHARP_MIP_KEEBART_PRESET'
const PAIRED_SELECTOR_PREFIX = `${PAIRED_ENABLE_SYMBOL}_`

function readPairedSource({ sourceFork, pinnedRef }: Record<string, unknown>, path: string) {
  requireCentral(typeof sourceFork === 'string' && /^[\w-]+\/[\w.-]+$/.test(sourceFork), `${path}.sourceFork`, 'must be owner/repository')
  requireCentral(typeof pinnedRef === 'string' && /^[a-f0-9]{40}$/.test(pinnedRef), `${path}.pinnedRef`, 'must be a full commit SHA')
  return { sourceFork, pinnedRef }
}

function readPairedDisplays(value: unknown, path: string): PairedPresetDisplays {
  requireCentral(isPlainObject(value), path, 'must be an object')
  const { sharp_mip_68x160: sharp, oled_64x128: oled } = value
  requireCentral(isPlainObject(sharp) && sharp.supported === true && sharp.activeTarget === true,
    `${path}.sharp_mip_68x160`, 'must be supported and active')
  requireCentral(isPlainObject(oled) && typeof oled.supported === 'boolean' && oled.activeTarget === false,
    `${path}.oled_64x128`, 'must declare support and remain inactive')
  const sharpBoards = readCentralIds(sharp.boards, `${path}.sharp_mip_68x160.boards`)
  const oledBoards = readCentralIds(oled.boards, `${path}.oled_64x128.boards`)
  requireCentral(sharpBoards.length > 0, `${path}.sharp_mip_68x160.boards`, 'must list supported boards')
  requireCentral((oledBoards.length > 0) === oled.supported, `${path}.oled_64x128.boards`, 'must match OLED support')
  requireCentral(oled.supported || (oled.entry === null && oled.sourceFork === undefined && oled.pinnedRef === undefined),
    `${path}.oled_64x128`, 'must only list metadata for supported displays')
  return {
    sharp_mip_68x160: {
      supported: true, activeTarget: true, boards: sharpBoards,
      entry: readCentralPath(sharp.entry, `${path}.sharp_mip_68x160.entry`)
    },
    oled_64x128: {
      supported: oled.supported, activeTarget: false, boards: oledBoards,
      entry: oled.supported ? readCentralPath(oled.entry, `${path}.oled_64x128.entry`) : null,
      ...(oled.sourceFork !== undefined || oled.pinnedRef !== undefined
        ? readPairedSource(oled, `${path}.oled_64x128`) : {})
    }
  }
}

function readPairedPreset(raw: Record<string, unknown>, path: string): PairedDisplayPreset {
  const { id, author, animationMode, implemented, license } = raw
  requireCentral(typeof id === 'string' && /^[a-z0-9][a-z0-9_]*$/.test(id), `${path}.id`, 'must be a lowercase Kconfig ID')
  const kconfigSymbol = `${PAIRED_SELECTOR_PREFIX}${id.toUpperCase()}`
  requireCentral(raw.kconfigEnableSymbol === PAIRED_ENABLE_SYMBOL, `${path}.kconfigEnableSymbol`, 'must enable paired presets')
  requireCentral(raw.kconfigSymbol === kconfigSymbol, `${path}.kconfigSymbol`, 'must match the paired ID')
  requireCentral(animationMode === 'events' || animationMode === 'balanced' || animationMode === 'always',
    `${path}.animationMode`, 'must be events, balanced or always')
  requireCentral(typeof implemented === 'boolean', `${path}.implemented`, 'must be a boolean')
  const displays = readPairedDisplays(raw.displays, `${path}.displays`)
  const boards = readCentralIds(raw.boards, `${path}.boards`)
  const activeBoards = displays.sharp_mip_68x160.boards
  requireCentral(boards.length === activeBoards.length && boards.every(board => activeBoards.includes(board)),
    `${path}.boards`, 'must match the active display')
  requireCentral(isPlainObject(author), `${path}.author`, 'must be an object')
  requireCentral(typeof author.github === 'string' && /^https:\/\/github\.com\/[\w-]+(?:\/[\w.-]+)?$/.test(author.github),
    `${path}.author.github`, 'must reference a GitHub account or repository')
  requireCentral(isPlainObject(license), `${path}.license`, 'must be an object')
  requireCentral(typeof license.cleared === 'boolean', `${path}.license.cleared`, 'must be a boolean')
  requireCentral(Array.isArray(license.attributions) && license.attributions.length > 0 &&
    license.attributions.every(isNonEmptyString), `${path}.license.attributions`, 'must list credits')
  return {
    id,
    name: readCentralString(raw.name, `${path}.name`),
    tagline: readCentralString(raw.tagline, `${path}.tagline`),
    description: readCentralString(raw.description, `${path}.description`),
    author: { name: readCentralString(author.name, `${path}.author.name`), github: author.github },
    ...readPairedSource(raw, path),
    implemented, animationMode, boards, displays,
    kconfigEnableSymbol: PAIRED_ENABLE_SYMBOL,
    kconfigSymbol,
    license: {
      noticePath: readCentralPath(license.noticePath, `${path}.license.noticePath`),
      code: readCentralString(license.code, `${path}.license.code`),
      artwork: readCentralString(license.artwork, `${path}.license.artwork`),
      cleared: license.cleared,
      attributions: [...license.attributions]
    }
  }
}

function isCentralOptionValue(
  value: unknown,
  type: CentralStyleOption['type'],
  min?: number,
  max?: number
): value is CentralStyleOption['default'] {
  switch (type) {
    case 'bool': return typeof value === 'boolean'
    case 'int':
      return typeof value === 'number' && Number.isSafeInteger(value) &&
        (min === undefined || value >= min) && (max === undefined || value <= max)
    case 'string': return typeof value === 'string' && !/[\x00-\x1f\x7f]/.test(value)
  }
}

function readCentralOption(raw: Record<string, unknown>, path: string): CentralStyleOption {
  const { type, min, max } = raw
  requireCentral(type === 'bool' || type === 'int' || type === 'string', `${path}.type`, 'must be bool, int, or string')
  requireCentral(min === undefined || (type === 'int' && typeof min === 'number' && Number.isSafeInteger(min)),
    `${path}.min`, 'requires a bounded integer option and an integer value')
  requireCentral(max === undefined || (type === 'int' && typeof max === 'number' && Number.isSafeInteger(max)),
    `${path}.max`, 'requires a bounded integer option and an integer value')
  requireCentral(min === undefined || max === undefined || min <= max, `${path}.min`, 'must not exceed max')
  requireCentral(isCentralOptionValue(raw.default, type, min, max),
    `${path}.default`, 'must match the option type and bounds')
  return {
    ...readCentralKconfigEntry(raw, path),
    type,
    default: raw.default,
    ...(min === undefined ? {} : { min }),
    ...(max === undefined ? {} : { max })
  }
}

function readRuntimeEntry(raw: Record<string, unknown>, path: string): DisplayRuntimeEntry {
  const { runtimeToken, runtimeCycleId, runtimeIncludeSymbol } = raw
  if (runtimeToken === undefined && runtimeCycleId === undefined && runtimeIncludeSymbol === undefined) return {}
  requireCentral(typeof runtimeToken === 'string' && /^[a-z0-9_]+$/.test(runtimeToken),
    path + '.runtimeToken', 'must be a lowercase runtime token')
  requireCentral(typeof runtimeCycleId === 'number' && Number.isSafeInteger(runtimeCycleId) && runtimeCycleId >= 0,
    path + '.runtimeCycleId', 'must be a nonnegative integer')
  requireCentral(typeof runtimeIncludeSymbol === 'string' && KCONFIG_SYMBOL_RE.test(runtimeIncludeSymbol),
    path + '.runtimeIncludeSymbol', 'must be a Kconfig symbol')
  return { runtimeToken, runtimeCycleId, runtimeIncludeSymbol }
}

function readCentralStyle(raw: Record<string, unknown>, path: string): CentralStyle {
  const { usesWpm, supportsInvert, supportsRotate180, reflashRequired, requiresLvgl, preview } = raw
  requireCentral(typeof usesWpm === 'boolean', `${path}.usesWpm`, 'must be a boolean')
  requireCentral(typeof supportsInvert === 'boolean', `${path}.supportsInvert`, 'must be a boolean')
  requireCentral(typeof supportsRotate180 === 'boolean', `${path}.supportsRotate180`, 'must be a boolean')
  requireCentral(typeof reflashRequired === 'boolean', `${path}.reflashRequired`, 'must be a boolean')
  requireCentral(typeof requiresLvgl === 'number' && isPositiveInt(requiresLvgl), `${path}.requiresLvgl`, 'must be a positive integer')
  requireCentral(isPlainObject(preview), `${path}.preview`, 'must be an object')
  const { widthPx, heightPx, animated } = preview
  requireCentral(typeof widthPx === 'number' && isPositiveInt(widthPx), `${path}.preview.widthPx`, 'must be a positive integer')
  requireCentral(typeof heightPx === 'number' && isPositiveInt(heightPx), `${path}.preview.heightPx`, 'must be a positive integer')
  requireCentral(typeof animated === 'boolean', `${path}.preview.animated`, 'must be a boolean')
  return {
    ...readCentralMetadata(raw, path),
    ...readRuntimeEntry(raw, path),
    usesWpm,
    compatibleAddons: readCentralIds(raw.compatibleAddons, `${path}.compatibleAddons`),
    options: readCentralEntries(raw.options, `${path}.options`, readCentralOption),
    preview: {
      assetPath: readCentralPath(preview.assetPath, `${path}.preview.assetPath`),
      widthPx,
      heightPx,
      animated
    },
    supportsInvert,
    supportsRotate180,
    reflashRequired,
    requiresLvgl
  }
}

function readCentralAddon(raw: Record<string, unknown>, path: string): CentralAddon {
  const { defaultEnabled, companionApp, description } = raw
  requireCentral(typeof defaultEnabled === 'boolean', `${path}.defaultEnabled`, 'must be a boolean')
  const addon: CentralAddon = {
    ...readCentralMetadata(raw, path),
    defaultEnabled,
    compatibleStyles: readCentralIds(raw.compatibleStyles, `${path}.compatibleStyles`),
    subOptions: readCentralEntries(raw.subOptions, `${path}.subOptions`, readCentralOption)
  }
  if (description !== undefined) {
    const field = `${path}.description`
    addon.description = readCentralString(description, field)
    requireCentral(!/\p{Cc}/u.test(addon.description), field, 'must not contain control characters')
  }
  if (companionApp !== undefined) {
    const field = `${path}.companionApp`
    requireCentral(isPlainObject(companionApp), field, 'must be an object')
    addon.companionApp = {
      name: readCentralString(companionApp.name, `${field}.name`),
      sourceFork: readCentralString(companionApp.sourceFork, `${field}.sourceFork`),
      pinnedRef: readCentralString(companionApp.pinnedRef, `${field}.pinnedRef`),
      license: readCentralString(companionApp.license, `${field}.license`),
      docsPath: readCentralPath(companionApp.docsPath, `${field}.docsPath`)
    }
  }
  return addon
}

function validateCentralCompatibility(styles: CentralStyle[], addons: CentralAddon[]): void {
  const addonsById = new Map(addons.map(addon => [addon.id, addon]))
  const stylesById = new Map(styles.map(style => [style.id, style]))
  for (const style of styles) {
    for (const id of style.compatibleAddons) {
      const field = `centralStyles.${style.id}.compatibleAddons`
      const addon = addonsById.get(id)
      requireCentral(addon, field, `references unknown add-on "${id}"`)
      requireCentral(isCentralAddonCompatible(style, addon), field, `has no reciprocal reference from "${id}"`)
    }
  }
  for (const addon of addons) {
    for (const id of addon.compatibleStyles) {
      const field = `centralAddons.${addon.id}.compatibleStyles`
      const style = stylesById.get(id)
      requireCentral(style, field, `references unknown style "${id}"`)
      requireCentral(isCentralAddonCompatible(style, addon), field, `has no reciprocal reference from "${id}"`)
    }
  }
}

function validateCentralKconfigSymbols(styles: CentralStyle[], addons: CentralAddon[]): void {
  const entries = [
    ...styles.flatMap(style => [style, ...style.options]),
    ...addons.flatMap(addon => [addon, ...addon.subOptions])
  ]
  const seen = new Set<string>()
  for (const { id, kconfigSymbol } of entries) {
    requireCentral(!seen.has(kconfigSymbol), `${id}.kconfigSymbol`, `duplicates Kconfig symbol "${kconfigSymbol}"`)
    seen.add(kconfigSymbol)
  }
}

/** Preview metadata never grants firmware configuration or staging capability. */
export function deriveDisplayPreviewFromInfo(info: unknown, catalog: DisplayCatalog, layoutName?: string) {
  try {
    const picked = pickInfoLayout(info, { layoutName })
    const slots = parseDisplaySlotsFromInfoJson(info, picked.layoutName)
    if (slots?.length !== 2 || slots[0].role === slots[1].role || !slots.every(slot =>
      slot.driver === 'oled_64x128' && slot.width_px === 128 && slot.height_px === 64 &&
      slot.orientation === 'portrait' && slot.rotation_deg === 0 &&
      slot.replaces_positions?.every(position => position < picked.layout.length) !== false
    )) return null

    const themes = getPairedDisplayPresets(catalog).filter(theme => theme.displays.oled_64x128.supported)
    return { driver: 'oled_64x128', previewOnly: true, exportable: false, slots, themes } as const
  } catch {
    return null
  }
}

/**
 * Extract and validate optional `x_displays[layoutName]` slots from an info.json object.
 * Returns `null` when `x_displays` or the requested layout entry is absent.
 * Never mutates `info` and never inspects `layouts.<name>.layout[]`.
 */
export function parseDisplaySlotsFromInfoJson(
  info: unknown,
  layoutName: string
): DisplaySlot[] | null {
  if (!isPlainObject(info) || !hasOwn(info, 'x_displays')) {
    return null
  }

  const rawDisplays = info.x_displays
  if (!isPlainObject(rawDisplays)) {
    throw new InfoValidationError(['x_displays must be a JSON object'])
  }

  if (!isNonEmptyString(layoutName)) {
    throw new InfoValidationError(['x_displays layout name must be a non-empty string'])
  }

  if (!hasOwn(rawDisplays, layoutName)) {
    return null
  }

  const rawSlots = rawDisplays[layoutName]
  if (!Array.isArray(rawSlots)) {
    throw new InfoValidationError([`x_displays.${layoutName} must be an array`])
  }

  const errors: string[] = []
  const slots: DisplaySlot[] = []

  rawSlots.forEach((entry, index) => {
    const prefix = `x_displays.${layoutName}[${index}]`
    if (!isPlainObject(entry)) {
      errors.push(`${prefix} must be an object`)
      return
    }

    const role = entry.role
    if (typeof role !== 'string' || !VALID_ROLES.has(role as DisplayRole)) {
      errors.push(`${prefix}.role must be "central" or "peripheral"`)
    }

    const driver = entry.driver
    if (!isNonEmptyString(driver)) {
      errors.push(`${prefix}.driver must be a non-empty string`)
    }

    const widthPx = entry.width_px
    if (!isPositiveInt(widthPx)) {
      errors.push(`${prefix}.width_px must be a positive integer`)
    }

    const heightPx = entry.height_px
    if (!isPositiveInt(heightPx)) {
      errors.push(`${prefix}.height_px must be a positive integer`)
    }

    const orientation = entry.orientation
    if (typeof orientation !== 'string' || !VALID_ORIENTATIONS.has(orientation as DisplayOrientation)) {
      errors.push(`${prefix}.orientation must be "portrait" or "landscape"`)
    }

    const rotationDeg = entry.rotation_deg
    if (typeof rotationDeg !== 'number' || !VALID_ROTATIONS.has(rotationDeg)) {
      errors.push(`${prefix}.rotation_deg must be 0, 90, 180, or 270`)
    }

    const x = entry.x
    if (!isFiniteNumber(x)) {
      errors.push(`${prefix}.x must be a finite number`)
    }

    const y = entry.y
    if (!isFiniteNumber(y)) {
      errors.push(`${prefix}.y must be a finite number`)
    }

    const w = entry.w
    if (!isPositiveFiniteNumber(w)) {
      errors.push(`${prefix}.w must be a positive finite number`)
    }

    const h = entry.h
    if (!isPositiveFiniteNumber(h)) {
      errors.push(`${prefix}.h must be a positive finite number`)
    }

    let replacesPositions: number[] | undefined
    if (entry.replaces_positions !== undefined) {
      if (!Array.isArray(entry.replaces_positions)) {
        errors.push(`${prefix}.replaces_positions must be an array of non-negative integers`)
      } else {
        const seen = new Set<number>()
        const validPositions: number[] = []
        entry.replaces_positions.forEach((pos, posIdx) => {
          if (typeof pos !== 'number' || !Number.isInteger(pos) || pos < 0) {
            errors.push(`${prefix}.replaces_positions[${posIdx}] must be a non-negative integer`)
          } else if (seen.has(pos)) {
            errors.push(`${prefix}.replaces_positions[${posIdx}] duplicates position ${pos}`)
          } else {
            seen.add(pos)
            validPositions.push(pos)
          }
        })
        replacesPositions = validPositions
      }
    }

    if (
      typeof role === 'string' &&
      VALID_ROLES.has(role as DisplayRole) &&
      isNonEmptyString(driver) &&
      isPositiveInt(widthPx) &&
      isPositiveInt(heightPx) &&
      typeof orientation === 'string' &&
      VALID_ORIENTATIONS.has(orientation as DisplayOrientation) &&
      typeof rotationDeg === 'number' &&
      VALID_ROTATIONS.has(rotationDeg) &&
      isFiniteNumber(x) &&
      isFiniteNumber(y) &&
      isPositiveFiniteNumber(w) &&
      isPositiveFiniteNumber(h)
    ) {
      const slot: DisplaySlot = {
        role: role as DisplayRole,
        driver,
        width_px: widthPx,
        height_px: heightPx,
        orientation: orientation as DisplayOrientation,
        rotation_deg: rotationDeg,
        x,
        y,
        w,
        h
      }
      if (replacesPositions !== undefined) {
        slot.replaces_positions = replacesPositions
      }
      slots.push(slot)
    }
  })

  if (errors.length > 0) {
    throw new InfoValidationError(errors)
  }

  return slots
}

/**
 * Validate a display combination catalog (`presets.json` schema v1).
 * Rejects unknown schema versions, duplicate preset IDs, non-positive dimensions or
 * byte counts, missing license metadata, and runtime URLs.
 */
export function validateDisplayCatalog(input: unknown): DisplayCatalog {
  if (!isPlainObject(input)) {
    throw new DisplayCatalogValidationError(['Display catalog must be a JSON object'])
  }

  const errors: string[] = []

  if (input.schemaVersion !== 1) {
    errors.push('schemaVersion must be 1')
  }

  let validatedCapability: DisplayCapability | null = null
  if (!isPlainObject(input.capability)) {
    errors.push('capability must be an object')
  } else {
    const cap = input.capability
    if (!isNonEmptyString(cap.driver)) {
      errors.push('capability.driver must be a non-empty string')
    } else if (containsRuntimeUrl(cap.driver)) {
      errors.push('capability.driver must not be a runtime URL')
    }

    if (!isPositiveInt(cap.width_px)) {
      errors.push('capability.width_px must be a positive integer')
    }
    if (!isPositiveInt(cap.height_px)) {
      errors.push('capability.height_px must be a positive integer')
    }
    if (typeof cap.orientation !== 'string' || !VALID_ORIENTATIONS.has(cap.orientation as DisplayOrientation)) {
      errors.push('capability.orientation must be "portrait" or "landscape"')
    }
    if (typeof cap.split !== 'boolean') {
      errors.push('capability.split must be a boolean')
    }
    let rotationSupported: number[] | null = null
    if (!Array.isArray(cap.rotation_supported) || cap.rotation_supported.length === 0) {
      errors.push('capability.rotation_supported must be a non-empty array of rotation angles')
    } else if (!cap.rotation_supported.every(angle => typeof angle === 'number' && VALID_ROTATIONS.has(angle))) {
      errors.push('capability.rotation_supported entries must be 0, 90, 180, or 270')
    } else {
      rotationSupported = [...new Set(cap.rotation_supported as number[])]
    }
    if (cap.zmk_version !== undefined && !isNonEmptyString(cap.zmk_version)) {
      errors.push('capability.zmk_version must be a non-empty string when present')
    }
    if (cap.lvgl_version !== undefined && !isPositiveInt(cap.lvgl_version)) {
      errors.push('capability.lvgl_version must be a positive integer when present')
    }

    for (const key of ['runtimeCycleSubsets', 'runtimeCycleOrder'] as const) {
      if (cap[key] !== undefined && typeof cap[key] !== 'boolean') errors.push(`capability.${key} must be a boolean`)
    }

    if (
      isNonEmptyString(cap.driver) &&
      !containsRuntimeUrl(cap.driver) &&
      isPositiveInt(cap.width_px) &&
      isPositiveInt(cap.height_px) &&
      typeof cap.orientation === 'string' &&
      VALID_ORIENTATIONS.has(cap.orientation as DisplayOrientation) &&
      typeof cap.split === 'boolean' &&
      rotationSupported !== null &&
      (cap.zmk_version === undefined || isNonEmptyString(cap.zmk_version)) &&
      (cap.lvgl_version === undefined || isPositiveInt(cap.lvgl_version))
    ) {
      validatedCapability = {
        driver: cap.driver,
        width_px: cap.width_px,
        height_px: cap.height_px,
        orientation: cap.orientation as DisplayOrientation,
        split: cap.split,
        ...readDisplayRuntimeCapabilities(input),
        rotation_supported: rotationSupported
      }
      if (cap.zmk_version !== undefined) validatedCapability.zmk_version = cap.zmk_version
      if (cap.lvgl_version !== undefined) validatedCapability.lvgl_version = cap.lvgl_version
    }
  }

  let validatedKconfig: DisplayCatalogKconfig | null = null
  let validPresetPrefix: string | undefined
  if (!isPlainObject(input.kconfig)) {
    errors.push('kconfig must be an object')
  } else {
    const kc = input.kconfig
    for (const key of Object.keys(kc)) {
      if (!ALLOWED_KCONFIG_KEYS.has(key)) {
        errors.push(`kconfig contains unsupported key "${key}"`)
      }
    }
    if (kc.presetPrefix !== undefined) {
      if (typeof kc.presetPrefix !== 'string' || !KCONFIG_PREFIX_RE.test(kc.presetPrefix)) {
        errors.push('kconfig.presetPrefix must match CONFIG_[A-Z0-9_]*')
      } else {
        validPresetPrefix = kc.presetPrefix
      }
    }
    if (kc.invertedSymbol !== undefined && (typeof kc.invertedSymbol !== 'string' || !KCONFIG_SYMBOL_RE.test(kc.invertedSymbol))) {
      errors.push('kconfig.invertedSymbol must be a valid CONFIG_* symbol')
    }
    if (kc.invert !== undefined && (typeof kc.invert !== 'string' || !KCONFIG_SYMBOL_RE.test(kc.invert))) {
      errors.push('kconfig.invert must be a valid CONFIG_* symbol')
    }
    if (kc.durationMsSymbol !== undefined && (typeof kc.durationMsSymbol !== 'string' || !KCONFIG_SYMBOL_RE.test(kc.durationMsSymbol))) {
      errors.push('kconfig.durationMsSymbol must be a valid CONFIG_* symbol')
    }
    if (kc.durationMs !== undefined && (typeof kc.durationMs !== 'string' || !KCONFIG_SYMBOL_RE.test(kc.durationMs))) {
      errors.push('kconfig.durationMs must be a valid CONFIG_* symbol')
    }
    if (kc.rotate180Symbol !== undefined && (typeof kc.rotate180Symbol !== 'string' || !KCONFIG_SYMBOL_RE.test(kc.rotate180Symbol))) {
      errors.push('kconfig.rotate180Symbol must be a valid CONFIG_* symbol')
    }
    if (kc.rotate180 !== undefined && (typeof kc.rotate180 !== 'string' || !KCONFIG_SYMBOL_RE.test(kc.rotate180))) {
      errors.push('kconfig.rotate180 must be a valid CONFIG_* symbol')
    }
    const rawInvert = kc.invertedSymbol ?? kc.invert
    const rawDuration = kc.durationMsSymbol ?? kc.durationMs
    const rawRotate180 = kc.rotate180Symbol ?? kc.rotate180

    validatedKconfig = {}
    for (const key of RUNTIME_KCONFIG_KEYS) {
      const symbol = kc[key]
      if (symbol === undefined) continue
      if (typeof symbol !== 'string' || !KCONFIG_SYMBOL_RE.test(symbol)) {
        errors.push(`kconfig.${key} must be a valid CONFIG_* symbol`)
      } else {
        validatedKconfig[key] = symbol
      }
    }
    if (typeof kc.presetPrefix === 'string' && KCONFIG_PREFIX_RE.test(kc.presetPrefix)) {
      validatedKconfig.presetPrefix = kc.presetPrefix
    }
    if (typeof rawInvert === 'string' && KCONFIG_SYMBOL_RE.test(rawInvert)) {
      validatedKconfig.invertedSymbol = rawInvert
    }
    if (typeof rawDuration === 'string' && KCONFIG_SYMBOL_RE.test(rawDuration)) {
      validatedKconfig.durationMsSymbol = rawDuration
    }
    if (typeof rawRotate180 === 'string' && KCONFIG_SYMBOL_RE.test(rawRotate180)) {
      validatedKconfig.rotate180Symbol = rawRotate180
    }
  }

  const validatedPresets: DisplayPreset[] = []
  if (!Array.isArray(input.presets)) {
    errors.push('presets must be an array')
  } else {
    const seenIds = new Set<string>()

    input.presets.forEach((rawPreset, index) => {
      const prefix = `presets[${index}]`
      if (!isPlainObject(rawPreset)) {
        errors.push(`${prefix} must be an object`)
        return
      }

      const startErrorCount = errors.length

      if (!isNonEmptyString(rawPreset.id)) {
        errors.push(`${prefix}.id must be a non-empty string`)
      } else if (containsRuntimeUrl(rawPreset.id)) {
        errors.push(`${prefix}.id must not be a runtime URL`)
      } else if (!PRESET_ID_RE.test(rawPreset.id)) {
        errors.push(`${prefix}.id contains invalid characters`)
      } else if (seenIds.has(rawPreset.id)) {
        errors.push(`${prefix}.id duplicates preset id "${rawPreset.id}"`)
      } else {
        seenIds.add(rawPreset.id)
      }

      if (!isNonEmptyString(rawPreset.label)) {
        errors.push(`${prefix}.label must be a non-empty string`)
      }
      if (typeof rawPreset.role !== 'string' || !VALID_ROLES.has(rawPreset.role as DisplayRole)) {
        errors.push(`${prefix}.role must be "central" or "peripheral"`)
      }
      if (typeof rawPreset.mode !== 'string' || !VALID_MODES.has(rawPreset.mode as DisplayMode)) {
        errors.push(
          `${prefix}.mode must be one of "static", "random_boot", "animation", "slideshow", "reactive_wpm"`
        )
      }
      if (typeof rawPreset.kconfigSymbol !== 'string' || !KCONFIG_SYMBOL_RE.test(rawPreset.kconfigSymbol)) {
        errors.push(`${prefix}.kconfigSymbol must be a valid CONFIG_* symbol`)
      } else if (validPresetPrefix !== undefined && !rawPreset.kconfigSymbol.startsWith(validPresetPrefix)) {
        errors.push(`${prefix}.kconfigSymbol must start with "${validPresetPrefix}"`)
      }

      if (!isPositiveInt(rawPreset.frameCount)) {
        errors.push(`${prefix}.frameCount must be a positive integer`)
      }
      if (
        rawPreset.defaultDurationMs !== undefined &&
        (!isPositiveInt(rawPreset.defaultDurationMs) ||
          rawPreset.defaultDurationMs < MIN_DISPLAY_DURATION_MS ||
          rawPreset.defaultDurationMs > MAX_DISPLAY_DURATION_MS)
      ) {
        errors.push(
          `${prefix}.defaultDurationMs must be an integer between ${MIN_DISPLAY_DURATION_MS} and ${MAX_DISPLAY_DURATION_MS} when present`
        )
      }
      if (!isPositiveInt(rawPreset.estimatedFlashBytes)) {
        errors.push(`${prefix}.estimatedFlashBytes must be a positive integer`)
      }
      if (rawPreset.flashWarning !== undefined && typeof rawPreset.flashWarning !== 'boolean') {
        errors.push(`${prefix}.flashWarning must be a boolean when present`)
      }
      if (rawPreset.implemented !== undefined && typeof rawPreset.implemented !== 'boolean') {
        errors.push(`${prefix}.implemented must be a boolean when present`)
      }
      if (typeof rawPreset.supportsInvert !== 'boolean') {
        errors.push(`${prefix}.supportsInvert must be a boolean`)
      }
      if (typeof rawPreset.reflashRequired !== 'boolean') {
        errors.push(`${prefix}.reflashRequired must be a boolean`)
      }
      if (!isPositiveInt(rawPreset.requiresLvgl)) {
        errors.push(`${prefix}.requiresLvgl must be a positive integer`)
      }

      if (rawPreset.sourceFork !== undefined && rawPreset.sourceFork !== null) {
        if (!isNonEmptyString(rawPreset.sourceFork)) {
          errors.push(`${prefix}.sourceFork must be a non-empty string when present`)
        } else if (containsRuntimeUrl(rawPreset.sourceFork)) {
          errors.push(`${prefix}.sourceFork must not be a runtime URL`)
        }
      }
      if (rawPreset.pinnedRef !== undefined && rawPreset.pinnedRef !== null) {
        if (!isNonEmptyString(rawPreset.pinnedRef)) {
          errors.push(`${prefix}.pinnedRef must be a non-empty string when present`)
        } else if (containsRuntimeUrl(rawPreset.pinnedRef)) {
          errors.push(`${prefix}.pinnedRef must not be a runtime URL`)
        }
      }

      let previewFrames: string[] | undefined
      if (rawPreset.previewFrames !== undefined) {
        if (!Array.isArray(rawPreset.previewFrames)) {
          errors.push(`${prefix}.previewFrames must be an array of relative asset paths`)
        } else {
          previewFrames = []
          rawPreset.previewFrames.forEach((frame, frameIdx) => {
            if (typeof frame !== 'string') {
              errors.push(`${prefix}.previewFrames[${frameIdx}] must be a string`)
            } else if (containsRuntimeUrl(frame)) {
              errors.push(`${prefix}.previewFrames[${frameIdx}] must not be a runtime URL`)
            } else if (!isSafeRelativeAssetPath(frame)) {
              errors.push(`${prefix}.previewFrames[${frameIdx}] must be a safe relative asset path`)
            } else {
              previewFrames!.push(frame)
            }
          })
        }
      }

      let license: DisplayPresetLicense | null = null
      if (!isPlainObject(rawPreset.license)) {
        errors.push(`${prefix}.license is required and must be an object`)
      } else {
        const lic = rawPreset.license
        if (!isNonEmptyString(lic.code)) {
          errors.push(`${prefix}.license.code must be a non-empty string`)
        }
        if (!isNonEmptyString(lic.artwork)) {
          errors.push(`${prefix}.license.artwork must be a non-empty string`)
        }
        if (typeof lic.cleared !== 'boolean') {
          errors.push(`${prefix}.license.cleared must be a boolean`)
        }
        if (lic.noticePath !== undefined &&
            (typeof lic.noticePath !== 'string' || !isSafeRelativeAssetPath(lic.noticePath))) {
          errors.push(`${prefix}.license.noticePath must be a safe relative path`)
        }
        if (isNonEmptyString(lic.code) && isNonEmptyString(lic.artwork) && typeof lic.cleared === 'boolean') {
          license = {
            code: lic.code,
            artwork: lic.artwork,
            cleared: lic.cleared,
            ...(typeof lic.noticePath === 'string' ? { noticePath: lic.noticePath } : {})
          }
        }
      }

      if (errors.length === startErrorCount && license !== null) {
        const preset: DisplayPreset = {
          ...readRuntimeEntry(rawPreset, prefix),
          id: rawPreset.id as string,
          label: rawPreset.label as string,
          role: rawPreset.role as DisplayRole,
          mode: rawPreset.mode as DisplayMode,
          kconfigSymbol: rawPreset.kconfigSymbol as string,
          frameCount: rawPreset.frameCount as number,
          estimatedFlashBytes: rawPreset.estimatedFlashBytes as number,
          supportsInvert: rawPreset.supportsInvert as boolean,
          reflashRequired: rawPreset.reflashRequired as boolean,
          requiresLvgl: rawPreset.requiresLvgl as number,
          license
        }
        if (typeof rawPreset.implemented === 'boolean') preset.implemented = rawPreset.implemented
        if (rawPreset.defaultDurationMs !== undefined) {
          preset.defaultDurationMs = rawPreset.defaultDurationMs as number
        }
        if (rawPreset.flashWarning !== undefined) {
          preset.flashWarning = rawPreset.flashWarning as boolean
        }
        if (rawPreset.sourceFork !== undefined) {
          preset.sourceFork = rawPreset.sourceFork as string | null
        }
        if (rawPreset.pinnedRef !== undefined) {
          preset.pinnedRef = rawPreset.pinnedRef as string | null
        }
        if (previewFrames !== undefined) {
          preset.previewFrames = previewFrames
        }
        validatedPresets.push(preset)
      }
    })
  }

  if (errors.length > 0 || validatedCapability === null || validatedKconfig === null) {
    throw new DisplayCatalogValidationError(errors)
  }

  const catalog: DisplayCatalog = {
    schemaVersion: 1,
    capability: validatedCapability,
    kconfig: validatedKconfig,
    presets: validatedPresets
  }
  if (input.centralStyles !== undefined) {
    catalog.centralStyles = readCentralEntries(input.centralStyles, 'centralStyles', readCentralStyle)
  }
  if (input.centralAddons !== undefined) {
    catalog.centralAddons = readCentralEntries(input.centralAddons, 'centralAddons', readCentralAddon)
  }
  if (catalog.centralStyles || catalog.centralAddons) {
    const styles = catalog.centralStyles ?? []
    const addons = catalog.centralAddons ?? []
    validateCentralCompatibility(styles, addons)
    validateCentralKconfigSymbols(styles, addons)
  }
  if (input.pairedPresets !== undefined) {
    catalog.pairedPresets = readCentralEntries(input.pairedPresets, 'pairedPresets', readPairedPreset)
  }
  // Even older catalogs must leave room for paired choices from newer firmware.
  for (const symbol of [
    ...independentDisplaySymbols(catalog),
    catalog.kconfig.invertedSymbol ?? DEFAULT_INVERTED_SYMBOL,
    catalog.kconfig.rotate180Symbol ?? DEFAULT_ROTATE_180_SYMBOL
  ]) {
    requireCentral(symbol !== PAIRED_ENABLE_SYMBOL && !symbol.startsWith(PAIRED_SELECTOR_PREFIX),
      'Display catalog', `duplicates Kconfig symbol "${symbol}" reserved for paired presets`)
  }
  return catalog
}

/**
 * Determine whether a catalog's display presets match explicitly declared hardware metadata.
 * Refuses unconditionally when `declared` is null or missing.
 */
export function matchDisplayCatalog(
  catalog: DisplayCatalog,
  declared: DeclaredDisplayState | null
): DisplayMatchResult {
  if (declared === null || declared === undefined) {
    return {
      eligible: false,
      reasons: ['Missing declared display metadata; display presets are disabled.'],
      warnings: [],
      compatiblePresets: []
    }
  }

  const cap = catalog.capability
  const reasons: string[] = []
  const warnings: string[] = []

  if (declared.driver !== cap.driver) {
    reasons.push(
      `Display driver mismatch: declared "${declared.driver}", catalog requires "${cap.driver}".`
    )
  }

  if (declared.width_px !== cap.width_px || declared.height_px !== cap.height_px) {
    reasons.push(
      `Display resolution mismatch: declared ${declared.width_px}x${declared.height_px}, catalog requires ${cap.width_px}x${cap.height_px}.`
    )
  }

  if (declared.orientation !== cap.orientation) {
    reasons.push(
      `Display orientation mismatch: declared "${declared.orientation}", catalog requires "${cap.orientation}".`
    )
  }

  if (declared.split !== cap.split) {
    reasons.push(
      cap.split
        ? 'Display catalog requires a split keyboard declaration.'
        : 'Display catalog requires a non-split keyboard declaration.'
    )
  }

  const rotation = declared.rotation_deg ?? 0
  if (!cap.rotation_supported.includes(rotation)) {
    reasons.push(`Unsupported display rotation: ${rotation} degrees (supported: ${cap.rotation_supported.join(', ')}).`)
  }

  if (
    cap.zmk_version !== undefined &&
    declared.zmk_version !== undefined &&
    declared.zmk_version !== cap.zmk_version
  ) {
    warnings.push(
      `ZMK version mismatch: declared "${declared.zmk_version}", catalog targets "${cap.zmk_version}".`
    )
  }

  if (
    cap.lvgl_version !== undefined &&
    declared.lvgl_version !== undefined &&
    declared.lvgl_version !== cap.lvgl_version
  ) {
    warnings.push(
      `LVGL version mismatch: declared "${declared.lvgl_version}", catalog targets "${cap.lvgl_version}".`
    )
  }

  if (reasons.length > 0) {
    return {
      eligible: false,
      reasons,
      warnings,
      compatiblePresets: []
    }
  }

  const allowedRoles =
    declared.roles !== undefined && declared.roles.length > 0
      ? new Set(declared.roles)
      : null

  const compatiblePresets =
    allowedRoles === null
      ? [...catalog.presets]
      : catalog.presets.filter(preset => allowedRoles.has(preset.role))

  if (compatiblePresets.length === 0 && allowedRoles !== null) {
    return {
      eligible: false,
      reasons: [`No compatible display presets match declared roles: ${[...allowedRoles].join(', ')}.`],
      warnings,
      compatiblePresets: []
    }
  }

  return {
    eligible: true,
    reasons: [],
    warnings,
    compatiblePresets
  }
}

function presetAcceptsDuration(preset: DisplayPreset): boolean {
  return preset.defaultDurationMs !== undefined || preset.mode === 'animation' || preset.mode === 'slideshow'
}

/**
 * Emit deterministic, sorted `CONFIG_*` lines for a display preset selection.
 * Throws on unavailable presets, unsupported options, or invalid durations.
 */
export function emitDisplayPresetKconfig(
  catalog: DisplayCatalog,
  presetId: string,
  options: EmitDisplayPresetKconfigOptions = {}
): string[] {
  const preset = catalog.presets.find(entry => entry.id === presetId)
  if (!preset) {
    throw new Error(`Unknown display preset "${presetId}".`)
  }
  if (!isDisplayPresetAvailable(preset)) {
    throw new Error(`Display preset "${presetId}" is unavailable.`)
  }

  const invertedSymbol = catalog.kconfig.invertedSymbol ?? DEFAULT_INVERTED_SYMBOL
  const durationMsSymbol = catalog.kconfig.durationMsSymbol ?? DEFAULT_DURATION_MS_SYMBOL
  const rotate180Symbol = catalog.kconfig.rotate180Symbol ?? DEFAULT_ROTATE_180_SYMBOL

  const lines: string[] = [`${preset.kconfigSymbol}=y`, ...emitRgbOverlay(catalog, options)]

  if (options.inverted === true) {
    if (!preset.supportsInvert) {
      throw new Error(`Display preset "${preset.id}" does not support inversion.`)
    }
    lines.push(`${invertedSymbol}=y`)
  } else if (options.inverted === false && preset.supportsInvert) {
    lines.push(`${invertedSymbol}=n`)
  }

  const supportsDuration = presetAcceptsDuration(preset)

  if (options.durationMs !== undefined) {
    if (!isPositiveInt(options.durationMs)) {
      throw new Error('durationMs must be a positive integer.')
    }
    if (options.durationMs < MIN_DISPLAY_DURATION_MS || options.durationMs > MAX_DISPLAY_DURATION_MS) {
      throw new Error(
        `durationMs must be between ${MIN_DISPLAY_DURATION_MS} and ${MAX_DISPLAY_DURATION_MS} ms.`
      )
    }
    if (!supportsDuration) {
      throw new Error(
        `Display preset "${preset.id}" (mode "${preset.mode}") does not support durationMs.`
      )
    }
    lines.push(`${durationMsSymbol}=${options.durationMs}`)
  } else if (preset.defaultDurationMs !== undefined) {
    if (
      !isPositiveInt(preset.defaultDurationMs) ||
      preset.defaultDurationMs < MIN_DISPLAY_DURATION_MS ||
      preset.defaultDurationMs > MAX_DISPLAY_DURATION_MS
    ) {
      throw new Error(
        `defaultDurationMs must be between ${MIN_DISPLAY_DURATION_MS} and ${MAX_DISPLAY_DURATION_MS} ms.`
      )
    }
    lines.push(`${durationMsSymbol}=${preset.defaultDurationMs}`)
  }

  if (options.rotate180 === true) {
    if (!catalog.capability.rotation_supported.includes(180)) {
      throw new Error('Display catalog does not support 180-degree rotation.')
    }
    lines.push(`${rotate180Symbol}=y`)
  } else if (options.rotate180 === false && catalog.capability.rotation_supported.includes(180)) {
    lines.push(`${rotate180Symbol}=n`)
  }

  return lines.sort(codeUnitSort)
}

/** Convert old add-on payloads before checking mode exclusivity. */
export function normalizeDisplayConfigPatch(input: DisplayConfigPatch): DisplayConfigPatch {
  const patch = { ...input }
  if (patch.rgbControlOverlay !== undefined && typeof patch.rgbControlOverlay !== 'boolean') {
    throw new Error('RGB control overlay must be boolean.')
  }
  const legacy = patch.centralAddonIds?.includes(RGB_ADDON)
  const timeout = patch.centralAddonOptions?.timeout_ms
  if (legacy) {
    if (patch.rgbControlOverlay === false || (timeout !== undefined &&
        patch.rgbControlOverlayTimeoutMs !== undefined && timeout !== patch.rgbControlOverlayTimeoutMs)) {
      throw new Error('Contradictory RGB control overlay options.')
    }
    patch.rgbControlOverlay = true
    patch.centralAddonIds = patch.centralAddonIds!.filter(id => id !== RGB_ADDON)
    if (!patch.centralAddonIds.length) delete patch.centralAddonIds
  }
  if (timeout !== undefined) {
    if (typeof timeout !== 'number' || !legacy) throw new Error('Invalid central display options for timeout_ms.')
    patch.rgbControlOverlayTimeoutMs = timeout
  }
  if (legacy && patch.centralAddonOptions) {
    patch.centralAddonOptions = { ...patch.centralAddonOptions }
    delete patch.centralAddonOptions.timeout_ms
    if (!Object.keys(patch.centralAddonOptions).length) delete patch.centralAddonOptions
  }
  if (patch.bongoCat !== undefined && typeof patch.bongoCat !== 'boolean') throw new Error('Invalid Bongo Cat flag.')
  if (patch.bongoCat === false && [patch.presetId, patch.centralPresetId].includes(SHARP_MIP_BONGO_CAT_PRESET_ID)) {
    throw new Error('Contradictory Bongo Cat options.')
  }
  return patch
}

function emitRgbOverlay(catalog: DisplayCatalog, options: PanelOptions): string[] {
  const { rgbControlOverlay: enabled, rgbControlOverlayTimeoutMs: timeout } = options
  if (timeout !== undefined && enabled !== true) throw new Error('RGB timeout requires an enabled RGB control overlay.')
  if (enabled === undefined) return []
  if (typeof enabled !== 'boolean') throw new Error('RGB control overlay must be boolean.')
  const addon = catalog.centralAddons?.find(entry => entry.id === RGB_ADDON)
  if (!addon || !isCentralAddonAvailable(addon)) throw new Error('RGB control overlay is unavailable.')
  if (!enabled) return [RGB_OVERLAY + '=n']
  return [RGB_OVERLAY + '=y', ...emitCentralOptions(addon.subOptions,
    timeout === undefined ? {} : { timeout_ms: timeout }, 'central add-on')]
}

export function parseDisplayPanelOptions(catalog: DisplayCatalog, conf: string | readonly string[]): PanelOptions {
  const values = readBoolKconfigSymbols(conf)
  const inverted = values.get(catalog.kconfig.invertedSymbol ?? DEFAULT_INVERTED_SYMBOL)
  const rotate180 = values.get(catalog.kconfig.rotate180Symbol ?? DEFAULT_ROTATE_180_SYMBOL)
  const rgbControlOverlay = values.get(RGB_OVERLAY)
  const result: PanelOptions = {
    ...(inverted === undefined ? {} : { inverted }),
    ...(rotate180 === undefined ? {} : { rotate180 }),
    ...(rgbControlOverlay === undefined ? {} : { rgbControlOverlay })
  }
  if (rgbControlOverlay) {
    const lines = typeof conf === 'string' ? conf.split(/\r\n?|\n/) : conf
    for (const line of lines) {
      const match = /^\s*CONFIG_SHARP_MIP_CENTRAL_RGB_CONTROL_OVERLAY_TIMEOUT_MS\s*=\s*(\d+)\s*(?:#.*)?$/.exec(line)
      if (match) result.rgbControlOverlayTimeoutMs = Number(match[1])
    }
  }
  return result
}

export function findPairedIncompatibleDisplayBindings(keymap: ParsedKeymap): string[] {
  const found = new Set<string>()
  function check(value: string | number) {
    if (typeof value !== 'string') return
    const code = value.trim().split(/\s+/, 1)[0]
    if (code === '&sharp_mip_art_next' || code === '&sharp_mip_central_style_next') found.add(code)
  }
  function visit(node: KeyBindingNode) {
    check(node.value)
    node.params.forEach(visit)
  }
  for (const layer of keymap.layers) layer.forEach(visit)
  for (const layer of keymap.sensorBindings ?? []) layer.forEach(visit)
  for (const combo of keymap.combos ?? []) visit(combo.binding)
  for (const def of keymap.holdTaps ?? []) def.bindings?.forEach(check)
  for (const def of keymap.behaviorDefinitions ?? []) def.bindings.forEach(check)
  for (const macro of keymap.macros ?? []) {
    for (const step of macro.steps) if (step.kind === 'behavior') check(step.binding)
  }
  return [...found]
}

export function assertPairedDisplayBindings(keymap: ParsedKeymap): void {
  const bindings = findPairedIncompatibleDisplayBindings(keymap)
  if (bindings.length) throw new Error(`Remove ${bindings.join(' and ')} from the keymap before selecting a paired theme.`)
}

/** Expose only active display defaults for preview. A negative on one half cannot mask the other half. */
export function inheritedDisplayConfigLines(catalog: DisplayCatalog, boardDefaults: readonly string[]): string[] {
  const managed = new Set([...getSharedDisplayKconfigSymbols(catalog),
    ...getManagedPairedDisplayKconfigSymbols(catalog), ...independentDisplaySymbols(catalog)])
  const lines = new Set<string>()
  const flags = new Map<string, boolean>()
  for (const board of boardDefaults) {
    for (const [symbol, enabled] of readBoolKconfigSymbols(board)) {
      if (managed.has(symbol) && (enabled || RUNTIME_SYMBOLS.includes(symbol))) {
        flags.set(symbol, Boolean(flags.get(symbol) || enabled))
      }
    }
    for (const role of ['central', 'peripheral'] as const) {
      const symbol = runtimeSymbols(catalog, role).order
      const order = readRuntimeOrder(board, symbol)
      if (order.length) lines.add(`${symbol}="${order.join(',')}"`)
    }
    const { rgbControlOverlayTimeoutMs } = parseDisplayPanelOptions(catalog, board)
    if (rgbControlOverlayTimeoutMs !== undefined) lines.add(RGB_TIMEOUT + '=' + rgbControlOverlayTimeoutMs)
  }
  return [...[...flags].map(([symbol, enabled]) => symbol + (enabled ? '=y' : '=n')), ...lines]
}

function hasUnknownPairedChoice(catalog: DisplayCatalog, values: Map<string, boolean>): boolean {
  const known = new Set(getManagedPairedDisplayKconfigSymbols(catalog))
  for (const [symbol, enabled] of values) {
    if (enabled && symbol.startsWith(PAIRED_SELECTOR_PREFIX) && !known.has(symbol)) return true
  }
  return false
}

/** Reading a known selection is independent of permission to write it. */
export function parsePairedDisplayPresetKconfig(
  catalog: DisplayCatalog,
  conf: string | readonly string[]
): (PanelOptions & { pairedPresetId: string }) | null {
  const values = readBoolKconfigSymbols(conf)
  if (!values.get(PAIRED_ENABLE_SYMBOL) || hasUnknownPairedChoice(catalog, values)) return null
  const choices = getPairedDisplayPresets(catalog).filter(pair => values.get(pair.kconfigSymbol))
  if (choices.length !== 1 || independentDisplaySymbols(catalog).some(symbol => values.get(symbol))) return null
  return { pairedPresetId: choices[0].id, ...parseDisplayPanelOptions(catalog, conf) }
}

function emitPanelFlags(catalog: DisplayCatalog, options: PanelOptions): string[] {
  if ([options.rotate180, options.inverted].some(flag => flag !== undefined && typeof flag !== 'boolean')) {
    throw new Error('Display inversion and rotation must be boolean.')
  }
  if (options.rotate180 && !catalog.capability.rotation_supported.includes(180)) {
    throw new Error('Display catalog does not support 180-degree rotation.')
  }
  const lines: string[] = []
  if (options.inverted !== undefined) {
    lines.push(`${catalog.kconfig.invertedSymbol ?? DEFAULT_INVERTED_SYMBOL}=${options.inverted ? 'y' : 'n'}`)
  }
  if (options.rotate180 !== undefined) {
    lines.push(`${catalog.kconfig.rotate180Symbol ?? DEFAULT_ROTATE_180_SYMBOL}=${options.rotate180 ? 'y' : 'n'}`)
  }
  return lines
}

export function emitPairedDisplayPresetKconfig(
  catalog: DisplayCatalog,
  pairedPresetId: string,
  options: PanelOptions = {}
): string[] {
  const patch: Partial<DisplayConfigPatch> = options
  const exclusiveKeys: (keyof DisplayConfigPatch)[] = ['presetId', 'centralPresetId', 'bongoCat', 'centralStyleId', 'centralAddonIds',
    'centralStyleOptions', 'centralAddonOptions', 'durationMs', ...DISPLAY_RUNTIME_KEYS]
  if (exclusiveKeys.some(key => patch[key] !== undefined)) {
    throw new Error('Cannot combine a paired display preset with independent display settings.')
  }
  const selection = findPairedDisplayPreset(catalog, pairedPresetId)
  if (!selection) throw new Error(`Unknown paired display preset "${pairedPresetId}".`)
  const pair = readPairedPreset({ ...selection }, 'pairedPreset')
  if (!isPairedDisplayPresetAvailable(pair)) throw new Error(`Paired display preset "${pairedPresetId}" is unavailable.`)
  return [
    `${pair.kconfigEnableSymbol}=y`, `${pair.kconfigSymbol}=y`,
    ...emitPanelFlags(catalog, options), ...emitRgbOverlay(catalog, options)
  ].sort(codeUnitSort)
}

export interface EmitCentralStyleKconfigOptions {
  addonIds?: string[]
  styleOptions?: Record<string, boolean | number | string>
  addonOptions?: Record<string, boolean | number | string>
  inverted?: boolean
  rotate180?: boolean
}

function emitCentralOptions(
  definitions: CentralStyleOption[],
  overrides: Record<string, CentralStyleOption['default']> = {},
  context: string
): string[] {
  const byId = new Map(definitions.map(option => [option.id, option]))
  if (byId.size !== definitions.length) throw new Error(`Ambiguous ${context} option IDs.`)
  for (const id of Object.keys(overrides)) {
    if (!byId.has(id)) throw new Error(`Unknown ${context} option "${id}".`)
  }
  return definitions.map(option => {
    requireCentralKconfigSymbol(option.kconfigSymbol, `${context} options.${option.id}.kconfigSymbol`)
    const value = hasOwn(overrides, option.id) ? overrides[option.id] : option.default
    if (!isCentralOptionValue(value, option.type, option.min, option.max)) {
      throw new Error(`Invalid value for ${context} option "${option.id}".`)
    }
    let encoded: string
    if (typeof value === 'boolean') encoded = value ? 'y' : 'n'
    else if (typeof value === 'number') encoded = String(value)
    else encoded = `"${value.replace(/[\\"]/g, '\\$&')}"`
    return `${option.kconfigSymbol}=${encoded}`
  })
}

/**
 * Emit the style choice explicitly, including the default style, and resolve
 * selected add-ons against the bundled Sharp MiP catalog.
 */
export function emitCentralStyleKconfig(
  inputStyle: CentralStyle,
  options: EmitCentralStyleKconfigOptions = {},
  catalog = getSharpMipDisplayCatalog(),
  cycleStyles: CentralStyle[] = []
): string[] {
  requireCentral(isPlainObject(inputStyle), 'style', 'must be an object')
  const style = readCentralStyle(inputStyle, 'style')
  if (!isCentralStyleAvailable(style)) throw new Error(`Central style "${style.id}" is unavailable.`)

  const addons = [...new Set(options.addonIds)].map(id => {
    const addon = catalog.centralAddons?.find(entry => entry.id === id)
    if (!addon) throw new Error(`Unknown central add-on "${id}".`)
    if (![style, ...cycleStyles].some(entry => isCentralAddonCompatible(entry, addon))) {
      throw new Error(`Central add-on "${id}" is incompatible with style "${style.id}".`)
    }
    if (!isCentralAddonAvailable(addon)) throw new Error(`Central add-on "${id}" is unavailable.`)
    requireCentralKconfigSymbol(addon.kconfigSymbol, `centralAddons.${id}.kconfigSymbol`)
    return addon
  })
  const lines = [
    `${style.kconfigSymbol}=y`,
    ...addons.map(addon => `${addon.kconfigSymbol}=y`),
    ...emitCentralOptions([...new Map([
      ...cycleStyles.flatMap(entry => entry.options).filter(option => hasOwn(options.styleOptions ?? {}, option.id)),
      ...style.options
    ].map(option => [option.id, option])).values()], options.styleOptions, 'central style'),
    ...emitCentralOptions(addons.flatMap(addon => addon.subOptions), options.addonOptions, 'central add-on')
  ]

  if (options.inverted !== undefined) {
    if (!style.supportsInvert) throw new Error(`Central style "${style.id}" does not support inversion.`)
    lines.push(`${catalog.kconfig.invertedSymbol ?? DEFAULT_INVERTED_SYMBOL}=${options.inverted ? 'y' : 'n'}`)
  }
  if (options.rotate180 !== undefined) {
    if (!style.supportsRotate180) throw new Error(`Central style "${style.id}" does not support 180-degree rotation.`)
    lines.push(`${catalog.kconfig.rotate180Symbol ?? DEFAULT_ROTATE_180_SYMBOL}=${options.rotate180 ? 'y' : 'n'}`)
  }

  const symbols = new Set(lines.map(line => line.slice(0, line.indexOf('='))))
  if (symbols.size !== lines.length) throw new Error('Central selection repeats a Kconfig symbol.')
  return lines.sort(codeUnitSort)
}

const DISPLAY_RUNTIME_FLAGS = [
  'centralRuntimeSwitch', 'centralRuntimePersist', 'runtimeArtSwitch', 'runtimeArtPersist', 'runtimeArtAnim'
] as const
const DISPLAY_RUNTIME_KEYS = [...DISPLAY_RUNTIME_FLAGS, 'centralRuntimeCycleIds', 'runtimeArtCycleIds'] as const
const RANDOM_ART = 'random_boot_balloon_mountain'
const URCHIN = 'anim_urchin_loop'

export function displayRuntimeEntries(catalog: DisplayCatalog, role: DisplayRole) {
  const entries = role === 'central'
    ? (catalog.centralStyles ?? []).filter(isCentralStyleAvailable)
    : catalog.presets.filter(preset => preset.role === 'peripheral' && isDisplayPresetAvailable(preset))
  return entries.filter(entry => entry.runtimeCycleId !== undefined)
    .sort((a, b) => a.runtimeCycleId! - b.runtimeCycleId!)
}

export function rotateDisplayCycle(ids: string[], start?: string): string[] {
  const index = start === undefined ? -1 : ids.indexOf(start)
  return index > 0 ? [...ids.slice(index), ...ids.slice(0, index)] : ids
}

function runtimeSymbols(catalog: DisplayCatalog, role: DisplayRole) {
  const kc = catalog.kconfig
  return role === 'central' ? {
    enabled: kc.centralRuntimeSwitch ?? SHARP_MIP_CENTRAL_RUNTIME_SWITCH,
    persist: kc.centralRuntimePersist ?? 'CONFIG_SHARP_MIP_CENTRAL_RUNTIME_PERSIST',
    order: kc.centralRuntimeOrder ?? CENTRAL_ORDER
  } : {
    enabled: kc.runtimeArtSwitch ?? 'CONFIG_SHARP_MIP_RUNTIME_ART_SWITCH',
    persist: kc.runtimeArtPersist ?? 'CONFIG_SHARP_MIP_RUNTIME_ART_PERSIST',
    order: kc.runtimeArtOrder ?? ART_ORDER
  }
}

function readRuntimeOrder(conf: string | readonly string[], symbol: string): string[] {
  const lines = typeof conf === 'string' ? conf.split(/\r\n?|\n/) : conf
  const assignment = new RegExp(`^\\s*${symbol}\\s*=\\s*"([^"]*)"\\s*(?:#.*)?$`)
  for (let i = lines.length - 1; i >= 0; i--) {
    const match = assignment.exec(lines[i])
    if (match) return match[1].split(',').map(token => token.trim()).filter(Boolean)
  }
  return []
}

export function readDisplayRuntimeCycle(
  catalog: DisplayCatalog, role: DisplayRole, conf: string | readonly string[], start?: string
) {
  const flags = readBoolKconfigSymbols(conf)
  const symbols = runtimeSymbols(catalog, role)
  const entries = displayRuntimeEntries(catalog, role)
  const animation = flags.get(ART_ANIM)
  const included = entries.filter(entry => {
    if (entry.id === start) return true
    if (role === 'peripheral' && start === RANDOM_ART && entry.id !== URCHIN) return true
    if (entry.id === URCHIN) return animation ?? false
    return !catalog.capability.runtimeCycleSubsets || flags.get(entry.runtimeIncludeSymbol!) !== false
  })
  const order = catalog.capability.runtimeCycleOrder
    ? readRuntimeOrder(conf, symbols.order).map(token => included.find(entry => entry.runtimeToken === token)?.id)
    : []
  return {
    enabled: flags.get(symbols.enabled) ?? false,
    persist: flags.get(symbols.persist),
    animation,
    ids: rotateDisplayCycle([...new Set([...order.filter((id): id is string => id !== undefined),
      ...included.map(entry => entry.id)])], start)
  }
}

function validateRuntimeCycleIds(catalog: DisplayCatalog, role: DisplayRole, ids: string[] | undefined) {
  if (ids === undefined) return
  const known = displayRuntimeEntries(catalog, role)
  if (!Array.isArray(ids) || ids.length < 2 || new Set(ids).size !== ids.length ||
      ids.some(id => !known.some(entry => entry.id === id))) {
    throw new Error('Choose at least two unique screens for each key cycle.')
  }
}

function planRuntimeCycle(
  catalog: DisplayCatalog, role: DisplayRole, patch: DisplayConfigPatch, conf: string,
  boardDefaults: readonly string[], start: string | undefined, managed: Set<string>, lines: string[]
) {
  const central = role === 'central'
  const requested = central ? patch.centralRuntimeSwitch : patch.runtimeArtSwitch
  const persist = central ? patch.centralRuntimePersist : patch.runtimeArtPersist
  const ids = central ? patch.centralRuntimeCycleIds : patch.runtimeArtCycleIds
  const animation = central ? undefined : patch.runtimeArtAnim
  const symbols = runtimeSymbols(catalog, role)
  const { runtimeCycleSubsets: subsets, runtimeCycleOrder: customOrder } = catalog.capability
  const inherited = readDisplayRuntimeCycle(catalog, role, conf, start)
  const enabled = requested ?? inherited.enabled
  const artAnim = enabled && !central && (animation ?? (ids && subsets ? ids.includes(URCHIN) : undefined) ??
    inherited.animation ?? start === URCHIN)
  if (requested === undefined && persist === undefined && ids === undefined && animation === undefined) {
    return { enabled, artAnim, ids: inherited.ids }
  }
  validateRuntimeCycleIds(catalog, role, ids)
  const entries = displayRuntimeEntries(catalog, role)
  if (ids && enabled && start && (start === RANDOM_ART
    ? entries.some(entry => entry.id !== URCHIN && !ids.includes(entry.id)) : !ids.includes(start))) {
    throw new Error('The key cycle must include its startup screens.')
  }
  const assignFlag = (symbol: string, value: boolean) => {
    managed.add(symbol)
    lines.push(symbol + (value ? '=y' : '=n'))
  }
  if (requested !== undefined) assignFlag(symbols.enabled, enabled)
  if (enabled && (persist !== undefined || (requested && !inherited.enabled))) {
    assignFlag(symbols.persist, persist ?? inherited.persist ?? true)
  }
  if (!enabled) managed.add(symbols.persist)
  if (!central) {
    if (enabled && animation !== undefined && ids && subsets && animation !== ids.includes(URCHIN) && start !== URCHIN) {
      throw new Error('Urchin Loop must have the same setting in the artwork cycle and animation flag.')
    }
    if (enabled && (animation !== undefined || ids !== undefined && subsets || (requested && !inherited.enabled))) {
      const includeAnimation = animation ?? (ids && subsets ? ids.includes(URCHIN) : undefined) ??
        inherited.animation ?? true
      assignFlag(ART_ANIM, includeAnimation)
    }
    if (!enabled) managed.add(ART_ANIM)
  }
  if (subsets && (ids !== undefined || !enabled)) {
    const effectiveFlags = readBoolKconfigSymbols(conf)
    const boardFlags = boardDefaults.map(readBoolKconfigSymbols)
    for (const entry of entries) {
      const symbol = entry.runtimeIncludeSymbol!
      if (symbol === ART_ANIM) continue
      if (!enabled || !ids) {
        managed.add(symbol)
      } else if (!ids.includes(entry.id)) {
        assignFlag(symbol, false)
      } else if (effectiveFlags.get(symbol) === false || boardFlags.some(values => values.get(symbol) === false)) {
        assignFlag(symbol, true)
      }
    }
  }
  if (customOrder && (ids !== undefined || !enabled)) {
    managed.add(symbols.order)
    const order = ids && enabled ? ids : []
    const defaultOrder = entries.filter(entry => order.includes(entry.id)).map(entry => entry.id)
    const rotatedDefault = rotateDisplayCycle(defaultOrder, order[0])
    const isDefault = order.every((id, idx) => rotatedDefault[idx] === id)
    if (!isDefault || boardDefaults.some(board => readRuntimeOrder(board, symbols.order).length > 0)) {
      const encoded = isDefault ? '' : order.map(id => entries.find(entry => entry.id === id)!.runtimeToken).join(',')
      lines.push(`${symbols.order}="${encoded}"`)
    }
  }
  const emittedAnimation = lines.includes(ART_ANIM + '=y')
  return {
    enabled,
    artAnim: enabled && (artAnim || emittedAnimation || start === URCHIN),
    ids: ids && subsets ? ids : inherited.ids
  }
}

/** Plan the same assignments and removals for the browser diff and companion writer. */
export function planDisplayConfigPatch(
  catalog: DisplayCatalog,
  conf: string,
  input: DisplayConfigPatch,
  boardDefaults: readonly string[] = []
) {
  const patch = normalizeDisplayConfigPatch(input)
  const defaults = boardDefaults.length ? boardDefaults : ['']
  const effectiveConf = [...inheritedDisplayConfigLines(catalog, boardDefaults), conf].join('\n')
  const effective = defaults.map(board => readBoolKconfigSymbols(board + '\n' + conf))
  for (const key of DISPLAY_RUNTIME_FLAGS) {
    if (patch[key] !== undefined && typeof patch[key] !== 'boolean') throw new Error('Invalid runtime display flag.')
  }
  validateRuntimeCycleIds(catalog, 'central', patch.centralRuntimeCycleIds)
  validateRuntimeCycleIds(catalog, 'peripheral', patch.runtimeArtCycleIds)
  if (effective.some(values => hasUnknownPairedChoice(catalog, values))) {
    throw new Error('Cannot replace an unknown paired display selector.')
  }
  const managed = new Set(getManagedPairedDisplayKconfigSymbols(catalog))
  managed.add(PAIRED_ENABLE_SYMBOL)
  const lines: string[] = []
  if (patch.rgbControlOverlay === false) managed.add(RGB_TIMEOUT)
  if (patch.pairedPresetId !== undefined) {
    const known = new Set(catalog.presets.map(preset => preset.kconfigSymbol))
    const prefix = catalog.kconfig.presetPrefix ?? DEFAULT_PRESET_PREFIX
    if (effective.some(values => [...values].some(([symbol, enabled]) =>
      enabled && symbol.startsWith(prefix) && !known.has(symbol)))) {
      throw new Error('Cannot replace an unknown peripheral display selector.')
    }
    lines.push(...emitPairedDisplayPresetKconfig(catalog, patch.pairedPresetId, patch))
    for (const symbol of independentDisplaySymbols(catalog)) managed.add(symbol)
    if (catalog.capability.runtimeCycleOrder) {
      for (const role of ['central', 'peripheral'] as const) {
        const { order } = runtimeSymbols(catalog, role)
        if (boardDefaults.some(board => readRuntimeOrder(board, order).length)) lines.push(order + '=""')
      }
    }
  } else {
    // Independent edits only replace the roles explicitly selected by the caller.

    const pairedActive = effective.some(values => values.get(PAIRED_ENABLE_SYMBOL) ??
      [...values].some(([symbol, enabled]) => enabled && symbol.startsWith(PAIRED_SELECTOR_PREFIX)))
    if (pairedActive) lines.push(PAIRED_ENABLE_SYMBOL + '=n')
    else managed.delete(PAIRED_ENABLE_SYMBOL)
    const roles = new Set<DisplayRole>()
    const style = catalog.centralStyles?.find(entry => entry.id === patch.centralStyleId)
    const startStyle = style ?? catalog.centralStyles?.find(entry =>
      effective.some(values => values.get(entry.kconfigSymbol)))
    const leftCycle = planRuntimeCycle(catalog, 'central', patch, effectiveConf, boardDefaults,
      startStyle?.id ?? (patch.centralRuntimeCycleIds === undefined ? 'default' : undefined), managed, lines)
    const catWasEnabled = effective.some(values => values.get(SHARP_MIP_BONGO_CAT_SYMBOL))
    if (leftCycle.enabled && !leftCycle.ids.includes('default')) {
      const catSelected = patch.bongoCat || [patch.presetId, patch.centralPresetId].includes(SHARP_MIP_BONGO_CAT_PRESET_ID)
      if (catWasEnabled || catSelected) patch.bongoCat = false
      if (patch.presetId === SHARP_MIP_BONGO_CAT_PRESET_ID) delete patch.presetId
      if (patch.centralPresetId === SHARP_MIP_BONGO_CAT_PRESET_ID) delete patch.centralPresetId
    }
    const ids = [patch.presetId, patch.centralPresetId]
    if (patch.bongoCat && !ids.includes(SHARP_MIP_BONGO_CAT_PRESET_ID)) ids.push(SHARP_MIP_BONGO_CAT_PRESET_ID)
    const selectedPreset = catalog.presets.find(entry => entry.id === patch.presetId)
    const artwork = selectedPreset?.role === 'peripheral' ? selectedPreset : undefined
    const rightCycle = planRuntimeCycle(catalog, 'peripheral', patch, effectiveConf, boardDefaults,
      artwork?.id, managed, lines)
    const runtimeDuration = rightCycle.artAnim && (!selectedPreset || !presetAcceptsDuration(selectedPreset))
    if (patch.durationMs !== undefined && !selectedPreset && !runtimeDuration) {
      throw new Error('Display duration requires an artwork preset.')
    }
    const supportsInvert = style?.supportsInvert || catalog.presets.some(p => ids.includes(p.id) && p.supportsInvert)
    for (const id of ids) {
      if (id === undefined) continue
      const preset = catalog.presets.find(entry => entry.id === id)
      if (!preset) throw new Error(`Unknown display preset "${id}".`)
      if (roles.has(preset.role) || (id === patch.centralPresetId && preset.role !== 'central')) {
        throw new Error('Invalid display preset role combination.')
      }
      roles.add(preset.role)
      lines.push(...emitDisplayPresetKconfig(catalog, id, {
        inverted: preset.supportsInvert || !supportsInvert ? patch.inverted : undefined, rotate180: patch.rotate180,
        durationMs: id === patch.presetId && !runtimeDuration ? patch.durationMs : undefined
      }))
    }
    for (const preset of catalog.presets) {
      if (roles.has(preset.role)) managed.add(preset.kconfigSymbol)
    }
    if (roles.has('peripheral')) {
      const prefix = catalog.kconfig.presetPrefix ?? DEFAULT_PRESET_PREFIX
      for (const [symbol, enabled] of readBoolKconfigSymbols(conf)) {
        if (enabled && symbol.startsWith(prefix) && !catalog.presets.some(p => p.kconfigSymbol === symbol)) {
          managed.add(symbol)
        }
      }
      managed.add(catalog.kconfig.durationMsSymbol ?? DEFAULT_DURATION_MS_SYMBOL)
    }
    if (runtimeDuration && patch.durationMs !== undefined) {
      if (!Number.isSafeInteger(patch.durationMs) || patch.durationMs < MIN_DISPLAY_DURATION_MS ||
          patch.durationMs > MAX_DISPLAY_DURATION_MS) throw new RangeError('Invalid display duration.')
      lines.push(`${catalog.kconfig.durationMsSymbol ?? DEFAULT_DURATION_MS_SYMBOL}=${patch.durationMs}`)
    }
    if (patch.centralStyleId !== undefined) {
      if (!style) throw new Error(`Unknown central style "${patch.centralStyleId}".`)
      const cycleStyles = leftCycle.enabled
        ? (catalog.centralStyles ?? []).filter(entry => leftCycle.ids.includes(entry.id))
        : []
      lines.push(...emitCentralStyleKconfig(style, {
        addonIds: patch.centralAddonIds,
        styleOptions: patch.centralStyleOptions,
        addonOptions: patch.centralAddonOptions,
        inverted: style.supportsInvert ? patch.inverted : undefined,
        rotate180: style.supportsRotate180 ? patch.rotate180 : undefined
      }, catalog, cycleStyles))
      for (const symbol of getManagedCentralDisplayKconfigSymbols(catalog)) managed.add(symbol)
      for (const option of cycleStyles.flatMap(entry => entry.options)) managed.delete(option.kconfigSymbol)
    } else if (patch.centralAddonIds || patch.centralStyleOptions || patch.centralAddonOptions) {
      throw new Error('Central options and add-ons require a central style.')
    }
    if (!roles.size && !style) {
      if (patch.bongoCat === undefined && !DISPLAY_RUNTIME_KEYS.some(key => patch[key] !== undefined)) {
        throw new Error('A display selection is required.')
      }
      lines.push(...emitPanelFlags(catalog, patch))
    }
    const staleCat = !ids.includes(SHARP_MIP_BONGO_CAT_PRESET_ID) && effective.some(values =>
      values.get(SHARP_MIP_BONGO_CAT_SYMBOL) && !(patch.centralRuntimeSwitch ?? values.get(SHARP_MIP_CENTRAL_RUNTIME_SWITCH)) &&
      (style ? style.id !== 'default' : catalog.centralStyles?.some(entry =>
        entry.id !== 'default' && values.get(entry.kconfigSymbol))))
    if (staleCat) patch.bongoCat = false
    if (patch.bongoCat === false) lines.push(SHARP_MIP_BONGO_CAT_SYMBOL + '=n')
    lines.push(...emitRgbOverlay(catalog, patch))
  }
  // Commenting a positive assignment alone can expose a board default.
  const assigned = new Set(lines.map(line => line.slice(0, line.indexOf('='))))
  const subsetSymbols = new Set([...(catalog.centralStyles ?? []), ...catalog.presets]
    .map(entry => entry.runtimeIncludeSymbol).filter(symbol => symbol !== undefined && symbol !== ART_ANIM))
  for (const board of boardDefaults) {
    for (const [symbol, enabled] of readBoolKconfigSymbols(board)) {
      if (!enabled || !managed.has(symbol) || assigned.has(symbol)) continue
      if (subsetSymbols.has(symbol) && !catalog.capability.runtimeCycleSubsets) continue
      if (!patch.pairedPresetId && symbol.startsWith(PAIRED_SELECTOR_PREFIX)) continue
      lines.push(symbol + '=n')
    }
  }
  return { lines: [...new Set(lines)].sort(codeUnitSort), managed, patch }
}

/** Board defaults inform validation and overrides but are never copied into the companion. */
export function applyDisplayConfigPatch(
  catalog: DisplayCatalog,
  conf: string,
  input: DisplayConfigPatch,
  boardDefaults: readonly string[] = []
): string {
  const { lines, managed, patch } = planDisplayConfigPatch(catalog, conf, input, boardDefaults)
  const next = updateDisplayAssignments(conf, lines, managed)
  if (patch.pairedPresetId === undefined) {
    for (const board of boardDefaults.length ? boardDefaults : ['']) {
      const effective = board + '\n' + next
      if (isKconfigSymbolEnabled(effective, SHARP_MIP_BONGO_CAT_SYMBOL) &&
          findIncompatibleCentralStyleForBongoCat(catalog, effective)) throw new Error(BONGO_CAT_STYLE_REQUIREMENT)
    }
  }
  return next
}

function updateDisplayAssignments(conf: string, lines: string[], managed: Set<string>): string {
  const pending = new Map<string, string>()
  for (const line of lines) {
    const symbol = line.slice(0, line.indexOf('='))
    pending.set(symbol, line)
    managed.add(symbol)
  }
  // Walk backwards so the last assignment wins, including "# CONFIG_* is not set".
  const parts = conf.split(/(\r\n?|\n)/)
  for (let i = parts.length - 1; i >= 0; i -= 2) {
    const line = parts[i]
    const assignment = /^(\s*(CONFIG_[A-Z0-9_]+)\s*=\s*)(?:"(?:\\.|[^"\\])*"|[^#]*?)(\s*(?:#.*)?)$/.exec(line)
    const symbol = assignment?.[2] ?? /^\s*#\s*(CONFIG_[A-Z0-9_]+)\s+is not set\s*$/.exec(line)?.[1]
    if (!symbol || !managed.has(symbol)) continue
    const replacement = pending.get(symbol)
    if (replacement === PAIRED_ENABLE_SYMBOL + '=n' && assignment && /=\s*y\s*(?:#.*)?$/.test(line)) {
      // Retain the old pair as a comment and append the explicit mode override.
      parts[i] = '# ' + line
    } else if (replacement !== undefined) {
      parts[i] = assignment
        ? assignment[1] + replacement.slice(symbol.length + 1) + assignment[3]
        : replacement
      pending.delete(symbol)
    } else if (assignment) {
      parts[i] = '# ' + line
    }
  }
  const updated = parts.join('')
  if (!pending.size) return updated
  const eol = parts[1] ?? '\n'
  const terminated = /[\r\n]$/.test(conf)
  const additions = [...pending.values()].sort(codeUnitSort).join(eol)
  return updated + (conf && !terminated ? eol : '') + additions + (terminated || !conf ? eol : '')
}
