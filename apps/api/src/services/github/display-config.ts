import {
  applyDisplayConfigPatch,
  emitCentralStyleKconfig,
  emitDisplayPresetKconfig,
  emitPairedDisplayPresetKconfig,
  getManagedCentralDisplayKconfigSymbols,
  getManagedPairedDisplayKconfigSymbols,
  getSharpMipDisplayCatalog,
  isCentralStyleAvailable,
  isDisplayPresetAvailable,
  isRepositoryKeymapPath,
  type CentralOptionValue,
  type DisplayConfigPatch,
  MAX_DISPLAY_DURATION_MS,
  MIN_DISPLAY_DURATION_MS,
  parseDisplaySlotsFromInfoJson,
  parsePairedDisplayPresetKconfig,
  type DisplaySlot as CoreDisplaySlot
} from '@keymap-editor/keymap-core'
import { RepositorySelectionError } from './repository-ownership.js'

export const DEFAULT_DISPLAY_SHIELD = 'sharp_mip'

const KCONFIG_SYMBOL_RE = /^CONFIG_[A-Z0-9_]+$/
const KCONFIG_PRESET_PREFIX = 'CONFIG_SHARP_MIP_DISPLAY_PRESET_'
const KCONFIG_PAIRED_ENABLE = 'CONFIG_SHARP_MIP_KEEBART_PRESET'
const KCONFIG_INVERTED_SYMBOL = 'CONFIG_SHARP_MIP_WIDGET_INVERTED'
const KCONFIG_ROTATE_180_SYMBOL = 'CONFIG_SHARP_MIP_ROTATE_180'
const KCONFIG_DURATION_MS_SYMBOL = 'CONFIG_SHARP_MIP_ART_DURATION_MS'

function isPairedSymbol(symbol: string): boolean {
  return symbol === KCONFIG_PAIRED_ENABLE || symbol.startsWith(`${KCONFIG_PAIRED_ENABLE}_`)
}

export interface BuildYamlDetectionResult {
  declared: boolean
  mixedTargets?: boolean
  targets: string[]
  reason: string
}

export interface KconfigDisplayState {
  inverted: boolean | null
  rotate180: boolean | null
  durationMs: number | null
  activePresets: string[]
  /** Omitted together for legacy files with no paired directives. */
  keebartPresetEnabled?: boolean | null
  activeKeebartPreset?: string | null
  unknownKeebartPresetSymbols?: string[]
}

export type DisplaySlot = CoreDisplaySlot
export type DisplaySlots = DisplaySlot[] | Record<string, DisplaySlot>

export interface DetectDisplayCapabilityInput {
  buildYaml?: string | null
  boardDefconfig?: string | null
  confText?: string | null
  infoJson?: unknown
  layoutName?: string
  sidecarJson?: unknown
  boardId?: string
  multipleKeymaps?: boolean
  shieldName?: string
}

export interface DisplayCapabilityUnsupported {
  supported: false
  reason: string
  slots: null
  kconfig: KconfigDisplayState
}

export interface DisplayCapabilitySupported {
  supported: true
  driver: string
  slots: DisplaySlots | null
  kconfig: KconfigDisplayState
  rotate180Declared: boolean
  reason: string
}

export type DisplayCapabilityReport =
  | DisplayCapabilityUnsupported
  | DisplayCapabilitySupported

export interface KconfigDisplayPatchUpdates {
  pairedPresetId?: string
  enablePresetSymbol?: string
  enablePresetSymbols?: string[]
  allPresetSymbols?: string[]
  setAssignments?: Record<string, string>
  managedSymbols?: readonly string[]
  inverted?: boolean
  durationMs?: number
  rotate180?: boolean
}

export interface KconfigDisplayPatchResult {
  content: string
  changed: boolean
  diffLines: string[]
}

interface BuildEntry {
  board?: string
  shields: string[]
  artifactName?: string
}

interface LineRecord {
  text: string
  eol: string
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function stripYamlComment(line: string): string {
  let quote: "'" | '"' | null = null
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (quote) {
      if (ch === '\\' && quote === '"') {
        i++
        continue
      }
      if (ch === quote) quote = null
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      continue
    }
    if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]!))) {
      return line.slice(0, i)
    }
  }
  return line
}

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim()
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim()
  }
  return trimmed
}

function splitAtDepthZero(input: string, delimiter: string): string[] {
  const parts: string[] = []
  let depth = 0
  let quote: "'" | '"' | null = null
  let start = 0
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    if (quote) {
      if (ch === '\\' && quote === '"') {
        i++
        continue
      }
      if (ch === quote) quote = null
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      continue
    }
    if (ch === '[' || ch === '{') depth++
    else if (ch === ']' || ch === '}') depth = Math.max(0, depth - 1)
    else if (ch === delimiter && depth === 0) {
      parts.push(input.slice(start, i))
      start = i + 1
    }
  }
  parts.push(input.slice(start))
  return parts
}

function splitShieldTokens(value: string): string[] {
  const trimmed = value.trim()
  if (!trimmed) return []
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    return splitAtDepthZero(trimmed.slice(1, -1), ',')
      .map(part => unquoteYamlScalar(part))
      .filter(Boolean)
  }
  return unquoteYamlScalar(trimmed)
    .split(/\s+/)
    .filter(Boolean)
}

function parseFlowMapping(content: string): BuildEntry | null {
  const inner = content.trim()
  if (!inner.startsWith('{') || !inner.endsWith('}')) return null
  const entry: BuildEntry = { shields: [] }
  const pairs = splitAtDepthZero(inner.slice(1, -1), ',')
  for (const pair of pairs) {
    const colon = pair.indexOf(':')
    if (colon === -1) continue
    const key = pair.slice(0, colon).trim()
    const value = pair.slice(colon + 1).trim()
    if (key === 'board') entry.board = unquoteYamlScalar(value)
    else if (key === 'shield') entry.shields.push(...splitShieldTokens(value))
    else if (key === 'artifact-name') entry.artifactName = unquoteYamlScalar(value)
  }
  return entry
}

function parseBuildYamlEntries(buildYaml: string): BuildEntry[] {
  const lines = buildYaml.split(/\r\n|\n|\r/)
  const entries: BuildEntry[] = []
  let current: BuildEntry | null = null
  let inInclude = false
  let inShieldList = false
  let shieldListIndent = -1

  const flush = () => {
    if (current) {
      entries.push(current)
      current = null
    }
    inShieldList = false
    shieldListIndent = -1
  }

  for (const rawLine of lines) {
    const withoutComment = stripYamlComment(rawLine)
    if (!withoutComment.trim()) continue

    const indent = rawLine.length - rawLine.trimStart().length
    const trimmed = withoutComment.trim()

    if (indent === 0 && !trimmed.startsWith('-')) {
      const keyMatch = /^([A-Za-z0-9_-]+)\s*:(.*)$/.exec(trimmed)
      if (keyMatch) {
        flush()
        inInclude = keyMatch[1] === 'include'
        continue
      }
    }

    if (!inInclude) continue

    if (inShieldList) {
      const startsNewEntry =
        indent <= shieldListIndent && /^-\s*(?:\{|([A-Za-z0-9_-]+)\s*:)/.test(trimmed)
      if (!startsNewEntry && trimmed.startsWith('- ') && indent >= shieldListIndent) {
        const item = unquoteYamlScalar(trimmed.slice(2))
        if (current && item) current.shields.push(...splitShieldTokens(item))
        continue
      }
      if (startsNewEntry || (indent <= shieldListIndent && !trimmed.startsWith('- '))) {
        inShieldList = false
        shieldListIndent = -1
      }
    }

    const listMatch = /^-\s*(.*)$/.exec(trimmed)
    if (listMatch) {
      const rest = listMatch[1]!.trim()
      if (rest.startsWith('{') && rest.endsWith('}')) {
        flush()
        const flowEntry = parseFlowMapping(rest)
        if (flowEntry) entries.push(flowEntry)
        continue
      }

      const kvMatch = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(rest)
      if (kvMatch) {
        flush()
        current = { shields: [] }
        const [, key, val] = kvMatch
        if (key === 'board') {
          current.board = unquoteYamlScalar(val!)
        } else if (key === 'shield') {
          if (val!.trim()) {
            current.shields.push(...splitShieldTokens(val!))
          } else {
            inShieldList = true
            shieldListIndent = indent
          }
        } else if (key === 'artifact-name') {
          current.artifactName = unquoteYamlScalar(val!)
        }
        continue
      }
    }

    if (!current) continue

    const kvMatch = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(trimmed)
    if (!kvMatch) continue

    const [, key, val] = kvMatch
    if (key === 'board') {
      current.board = unquoteYamlScalar(val!)
    } else if (key === 'shield') {
      if (val!.trim()) {
        current.shields.push(...splitShieldTokens(val!))
      } else {
        inShieldList = true
        shieldListIndent = indent
      }
    } else if (key === 'artifact-name') {
      current.artifactName = unquoteYamlScalar(val!)
    }
  }

  flush()
  return entries
}

function formatBuildTarget(entry: BuildEntry): string {
  if (entry.artifactName) return entry.artifactName
  if (entry.board) {
    return entry.shields.length > 0
      ? `${entry.board} (${entry.shields.join(' ')})`
      : entry.board
  }
  return entry.shields.join(' ')
}

/**
 * Detects explicit shield declarations (default: `sharp_mip`) in `build.yaml`.
 * Never infers display support from filenames or `settings_reset` targets.
 */
export function detectDisplayShieldInBuildYaml(
  buildYaml: string,
  boardId?: string,
  shieldName: string = DEFAULT_DISPLAY_SHIELD
): BuildYamlDetectionResult {
  const targetShield = shieldName.trim() || DEFAULT_DISPLAY_SHIELD
  const targetBoard = typeof boardId === 'string' && boardId.trim() ? boardId.trim() : undefined

  if (typeof buildYaml !== 'string' || !buildYaml.trim()) {
    return {
      declared: false,
      targets: [],
      reason: 'build.yaml is empty or missing.'
    }
  }

  const entries = parseBuildYamlEntries(buildYaml)
  const targets: string[] = []
  let hasOtherTarget = false

  for (const entry of entries) {
    if (entry.shields.includes('settings_reset') || entry.artifactName === 'settings_reset') {
      continue
    }
    if (targetBoard !== undefined && entry.board !== targetBoard) {
      continue
    }
    if (entry.shields.includes(targetShield)) {
      targets.push(formatBuildTarget(entry))
    } else {
      hasOtherTarget = true
    }
  }

  const boardSuffix = targetBoard ? ` for board "${targetBoard}"` : ''
  if (targets.length === 0) {
    return {
      declared: false,
      targets: [],
      reason: `No explicit shield "${targetShield}" entry found in build.yaml${boardSuffix}.`
    }
  }

  return {
    declared: true,
    mixedTargets: hasOtherTarget,
    targets,
    reason: `Explicit shield "${targetShield}" declared in build.yaml${boardSuffix} (${targets.length} target${targets.length === 1 ? '' : 's'}).`
  }
}

function splitAssignmentAndComment(lineText: string): { code: string; trailing: string } {
  let inQuotes = false
  let hashIndex = -1
  for (let i = 0; i < lineText.length; i++) {
    const ch = lineText[i]
    if (inQuotes) {
      if (ch === '\\') {
        i++
        continue
      }
      if (ch === '"') inQuotes = false
      continue
    }
    if (ch === '"') {
      inQuotes = true
      continue
    }
    if (ch === '#') {
      hashIndex = i
      break
    }
  }
  if (hashIndex === -1) return { code: lineText, trailing: '' }
  const before = lineText.slice(0, hashIndex)
  const code = before.trimEnd()
  const trailing = lineText.slice(code.length)
  return { code, trailing }
}

/**
 * Parses explicit display assignments and Kconfig's "is not set" directives.
 */
export function parseKconfigDisplayState(confText: string): KconfigDisplayState {
  return readDisplayConfig(confText).state
}

function readDisplayConfig(confText: string) {
  const state: KconfigDisplayState = {
    inverted: null,
    rotate180: null,
    durationMs: null,
    activePresets: []
  }

  if (typeof confText !== 'string' || !confText) return { state, pairedActive: false }

  const presetSet = new Set<string>()
  const catalog = getSharpMipDisplayCatalog()
  const paired = new Map<string, boolean>()
  const knownPresetSymbols = new Set(catalog.presets.map(preset => preset.kconfigSymbol))
  const isPresetSymbol = (symbol: string) => symbol.startsWith(KCONFIG_PRESET_PREFIX) || knownPresetSymbols.has(symbol)
  const lines = confText.split(/\r\n|\n|\r/)

  for (const rawLine of lines) {
    const notSetMatch = /^\s*#\s*(CONFIG_[A-Z0-9_]+)\s+is not set\s*$/.exec(rawLine)
    if (notSetMatch) {
      const symbol = notSetMatch[1]!
      if (symbol === KCONFIG_INVERTED_SYMBOL) state.inverted = false
      else if (symbol === KCONFIG_ROTATE_180_SYMBOL) state.rotate180 = false
      else if (isPairedSymbol(symbol)) paired.set(symbol, false)
      else if (isPresetSymbol(symbol)) presetSet.delete(symbol)
      continue
    }
    if (/^\s*#/.test(rawLine)) continue
    const { code } = splitAssignmentAndComment(rawLine)
    const match = /^\s*(CONFIG_[A-Z0-9_]+)\s*=\s*(.+?)\s*$/.exec(code)
    if (!match) continue

    const [, symbol = '', value] = match

    if (symbol === KCONFIG_INVERTED_SYMBOL) {
      if (value === 'y') state.inverted = true
      else if (value === 'n') state.inverted = false
    } else if (symbol === KCONFIG_ROTATE_180_SYMBOL) {
      if (value === 'y') state.rotate180 = true
      else if (value === 'n') state.rotate180 = false
    } else if (symbol === KCONFIG_DURATION_MS_SYMBOL) {
      if (/^\d+$/.test(value!)) {
        const parsed = Number(value)
        if (Number.isSafeInteger(parsed)) state.durationMs = parsed
      }
    } else if (isPairedSymbol(symbol)) {
      if (value === 'y' || value === 'n') paired.set(symbol, value === 'y')
    } else if (isPresetSymbol(symbol)) {
      if (value === 'y') presetSet.add(symbol)
      else if (value === 'n') presetSet.delete(symbol)
    }
  }

  state.activePresets = [...presetSet]
  if (paired.size) {
    const known = new Set([KCONFIG_PAIRED_ENABLE, ...getManagedPairedDisplayKconfigSymbols(catalog)])
    state.keebartPresetEnabled = paired.get(KCONFIG_PAIRED_ENABLE) ?? null
    state.activeKeebartPreset = parsePairedDisplayPresetKconfig(catalog, lines)?.pairedPresetId ?? null
    state.unknownKeebartPresetSymbols = [...paired.keys()].filter(symbol => paired.get(symbol) && !known.has(symbol))
  }
  // A selector alone can inherit the enable flag from the board.
  const pairedActive = state.keebartPresetEnabled ?? [...paired.values()].some(Boolean)
  return { state, pairedActive }
}

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key)
}

function isValidatedCoreSlot(value: unknown): value is CoreDisplaySlot {
  if (!isPlainRecord(value)) return false
  return (
    (value.role === 'central' || value.role === 'peripheral') &&
    typeof value.driver === 'string' &&
    value.driver.trim().length > 0 &&
    typeof value.width_px === 'number' &&
    Number.isInteger(value.width_px) &&
    value.width_px > 0 &&
    typeof value.height_px === 'number' &&
    Number.isInteger(value.height_px) &&
    value.height_px > 0 &&
    (value.orientation === 'portrait' || value.orientation === 'landscape') &&
    typeof value.rotation_deg === 'number' &&
    (value.rotation_deg === 0 ||
      value.rotation_deg === 90 ||
      value.rotation_deg === 180 ||
      value.rotation_deg === 270) &&
    typeof value.x === 'number' &&
    Number.isFinite(value.x) &&
    typeof value.y === 'number' &&
    Number.isFinite(value.y) &&
    typeof value.w === 'number' &&
    Number.isFinite(value.w) &&
    value.w > 0 &&
    typeof value.h === 'number' &&
    Number.isFinite(value.h) &&
    value.h > 0 &&
    (value.replaces_positions === undefined ||
      (Array.isArray(value.replaces_positions) &&
        value.replaces_positions.every(
          pos => typeof pos === 'number' && Number.isInteger(pos) && pos >= 0
        ) &&
        new Set(value.replaces_positions).size === value.replaces_positions.length))
  )
}

function validateXDisplays(value: unknown): DisplaySlots | null {
  if (Array.isArray(value)) {
    if (value.length === 0) return null
    if (!value.every(item => isValidatedCoreSlot(item))) return null
    return value.map(item => ({ ...item }))
  }

  if (isPlainRecord(value)) {
    const entries = Object.entries(value)
    if (entries.length === 0) return null
    const copy = Object.create(null) as Record<string, DisplaySlot>
    for (const [key, slot] of entries) {
      if (UNSAFE_KEYS.has(key) || !isValidatedCoreSlot(slot)) return null
      copy[key] = { ...slot }
    }
    return copy
  }

  return null
}

function extractSlotsFromInfoJson(
  infoJson: unknown,
  layoutName?: string
): { slots: DisplaySlots | null; invalidDeclared: boolean } {
  if (!isPlainRecord(infoJson)) return { slots: null, invalidDeclared: false }

  if (hasOwn(infoJson, 'x_displays')) {
    const rawDisplays = infoJson.x_displays
    const resolvedLayout =
      layoutName ||
      (isPlainRecord(rawDisplays)
        ? Object.keys(rawDisplays).find(k => !UNSAFE_KEYS.has(k))
        : undefined)
    if (resolvedLayout) {
      try {
        const parsed = parseDisplaySlotsFromInfoJson(infoJson, resolvedLayout)
        if (parsed !== null) {
          return parsed.length > 0
            ? { slots: parsed.map(slot => ({ ...slot })), invalidDeclared: false }
            : { slots: null, invalidDeclared: true }
        }
      } catch {
        return { slots: null, invalidDeclared: true }
      }
    }
  }

  const candidateContainers: Record<string, unknown>[] = []

  if (layoutName && !UNSAFE_KEYS.has(layoutName) && hasOwn(infoJson, layoutName) && isPlainRecord(infoJson[layoutName])) {
    candidateContainers.push(infoJson[layoutName] as Record<string, unknown>)
  }

  if (hasOwn(infoJson, 'layouts') && isPlainRecord(infoJson.layouts)) {
    const layouts = infoJson.layouts as Record<string, unknown>
    if (layoutName && !UNSAFE_KEYS.has(layoutName) && hasOwn(layouts, layoutName) && isPlainRecord(layouts[layoutName])) {
      candidateContainers.push(layouts[layoutName] as Record<string, unknown>)
    } else if (!layoutName) {
      for (const value of Object.values(layouts)) {
        if (isPlainRecord(value) && hasOwn(value, 'x_displays')) {
          candidateContainers.push(value)
          break
        }
      }
    }
  }

  let invalidDeclared = hasOwn(infoJson, 'x_displays')
  for (const container of candidateContainers) {
    if (!hasOwn(container, 'x_displays')) continue
    const validated = validateXDisplays(container.x_displays)
    if (validated) return { slots: validated, invalidDeclared: false }
    invalidDeclared = true
  }

  return { slots: null, invalidDeclared }
}

function extractSlotsFromSidecarJson(
  sidecarJson: unknown
): { slots: DisplaySlots | null; invalidDeclared: boolean } {
  if (!isPlainRecord(sidecarJson)) return { slots: null, invalidDeclared: false }
  if (Object.prototype.hasOwnProperty.call(sidecarJson, 'layouts')) {
    return { slots: null, invalidDeclared: false }
  }
  if (!Object.prototype.hasOwnProperty.call(sidecarJson, 'x_displays')) {
    return { slots: null, invalidDeclared: false }
  }
  const validated = validateXDisplays(sidecarJson.x_displays)
  return validated
    ? { slots: validated, invalidDeclared: false }
    : { slots: null, invalidDeclared: true }
}

/**
 * Evaluates display capability from explicit `build.yaml` shield declarations,
 * `x_displays` metadata, and optional Kconfig sources (`confText` overrides `boardDefconfig`).
 * Never throws when display metadata is absent.
 */
export function detectDisplayCapabilityState(
  input: DetectDisplayCapabilityInput
): DisplayCapabilityReport {
  const shieldName = input.shieldName?.trim() || DEFAULT_DISPLAY_SHIELD
  const buildDetection =
    typeof input.buildYaml === 'string'
      ? detectDisplayShieldInBuildYaml(input.buildYaml, input.boardId, shieldName)
      : { declared: false, targets: [], reason: 'No build.yaml provided.' }

  const infoResult = extractSlotsFromInfoJson(input.infoJson, input.layoutName)
  const sidecarResult = extractSlotsFromSidecarJson(input.sidecarJson)
  const slots = infoResult.slots ?? sidecarResult.slots

  const mergedKconfigText = [input.boardDefconfig, input.confText]
    .filter((part): part is string => typeof part === 'string' && part.length > 0)
    .join('\n')
  const kconfig = parseKconfigDisplayState(mergedKconfigText)

  const slotDrivers = (() => {
    if (!slots) return [] as string[]
    const list = Array.isArray(slots) ? slots : Object.values(slots)
    return list
      .map(slot => (typeof slot?.driver === 'string' ? slot.driver.trim() : ''))
      .filter(Boolean)
  })()
  const uniqueDrivers = [...new Set(slotDrivers)]
  const slotDriver = uniqueDrivers.length === 1 ? uniqueDrivers[0]! : null

  if (uniqueDrivers.length > 1) {
    return {
      supported: false,
      reason: `Declared x_displays slots mix incompatible drivers: ${uniqueDrivers.join(', ')}.`,
      slots: null,
      kconfig
    }
  }

  if (infoResult.invalidDeclared || sidecarResult.invalidDeclared) {
    return { supported: false, reason: 'Declared x_displays metadata is invalid or empty for the selected layout.', slots: null, kconfig }
  }

  if (!slots && (input.multipleKeymaps || buildDetection.mixedTargets)) {
    const ambiguity = input.multipleKeymaps ? 'multiple keymaps' : 'mixed display targets in build.yaml'
    return {
      supported: false,
      reason: `Repositories with ${ambiguity} require valid x_displays metadata for the selected layout.`,
      slots: null,
      kconfig
    }
  }

  if (!buildDetection.declared && (!slots || !slotDriver)) {
    return {
      supported: false,
      reason: `${buildDetection.reason} No valid x_displays metadata declared.`,
      slots: null,
      kconfig
    }
  }

  if (buildDetection.declared && slotDriver && slotDriver !== shieldName) {
    return {
      supported: false,
      reason: `Declared x_displays driver "${slotDriver}" does not match build.yaml shield "${shieldName}".`,
      slots: null,
      kconfig
    }
  }

  const reasons: string[] = []
  if (buildDetection.declared) {
    reasons.push(buildDetection.reason)
  }
  if (slots) {
    const source = infoResult.slots ? 'infoJson' : 'sidecarJson'
    reasons.push(`Valid x_displays metadata found in ${source}.`)
  }

  return {
    supported: true,
    driver: buildDetection.declared ? shieldName : slotDriver!,
    slots,
    kconfig,
    rotate180Declared: kconfig.rotate180 !== null,
    reason: reasons.join(' ')
  }
}

function isCentralOptionValueRecord(value: unknown): value is Record<string, CentralOptionValue> {
  if (!isPlainRecord(value)) return false
  return Object.values(value).every(
    entry =>
      typeof entry === 'boolean' ||
      (typeof entry === 'number' && Number.isFinite(entry)) ||
      typeof entry === 'string'
  )
}

const ALLOWED_DISPLAY_PATCH_KEYS = new Set([
  'confPath',
  'pairedPresetId',
  'presetId',
  'centralPresetId',
  'centralStyleId',
  'centralAddonIds',
  'centralStyleOptions',
  'centralAddonOptions',
  'inverted',
  'rotate180',
  'durationMs'
])

// Accept options only. Symbols and defaults always come from the bundled catalog.
export function validateDisplayPatch(value: unknown): DisplayConfigPatch {
  if (!isPlainRecord(value) ||
      Object.keys(value).some(key => !ALLOWED_DISPLAY_PATCH_KEYS.has(key)) ||
      typeof value.confPath !== 'string' || !value.confPath.endsWith('.conf') ||
      !isRepositoryKeymapPath(value.confPath.slice(0, -5) + '.keymap') ||
      (value.pairedPresetId !== undefined && typeof value.pairedPresetId !== 'string') ||
      (value.presetId !== undefined && typeof value.presetId !== 'string') ||
      (value.centralPresetId !== undefined && typeof value.centralPresetId !== 'string') ||
      (value.centralStyleId !== undefined && typeof value.centralStyleId !== 'string') ||
      (value.centralAddonIds !== undefined &&
        (!Array.isArray(value.centralAddonIds) || value.centralAddonIds.some(id => typeof id !== 'string'))) ||
      (value.centralStyleOptions !== undefined && !isCentralOptionValueRecord(value.centralStyleOptions)) ||
      (value.centralAddonOptions !== undefined && !isCentralOptionValueRecord(value.centralAddonOptions)) ||
      (value.inverted !== undefined && typeof value.inverted !== 'boolean') ||
      (value.rotate180 !== undefined && typeof value.rotate180 !== 'boolean') ||
      (value.durationMs !== undefined && typeof value.durationMs !== 'number')) {
    throw new RepositorySelectionError('Invalid display config')
  }
  const catalog = getSharpMipDisplayCatalog()
  if (value.pairedPresetId !== undefined) {
    const patch: DisplayConfigPatch = { ...value, confPath: value.confPath, pairedPresetId: value.pairedPresetId }
    try {
      // The emitter checks availability and rejects independent options, even empty add-on lists.
      emitPairedDisplayPresetKconfig(catalog, value.pairedPresetId, patch)
    } catch {
      throw new RepositorySelectionError('Unavailable paired display preset or incompatible options')
    }
    return patch
  }
  const hasPreset = value.presetId !== undefined
  const hasCentralStyle = value.centralStyleId !== undefined
  if (!hasPreset && !hasCentralStyle) {
    throw new RepositorySelectionError('Invalid display config')
  }
  if (!hasPreset && (value.centralPresetId !== undefined || value.durationMs !== undefined)) {
    throw new RepositorySelectionError('Invalid display config')
  }
  if (!hasCentralStyle && (
    value.centralAddonIds !== undefined ||
    value.centralStyleOptions !== undefined ||
    value.centralAddonOptions !== undefined
  )) {
    throw new RepositorySelectionError('Invalid display config')
  }

  const preset = hasPreset ? catalog.presets.find(p => p.id === value.presetId) : undefined
  const centralStyleObj = hasCentralStyle
    ? catalog.centralStyles?.find(entry => entry.id === value.centralStyleId)
    : undefined

  let presetId: string | undefined
  let centralPresetId: string | undefined
  if (hasPreset) {
    if (!preset || !isDisplayPresetAvailable(preset)) {
      throw new RepositorySelectionError('Unavailable display preset')
    }
    const central = value.centralPresetId === undefined
      ? undefined
      : catalog.presets.find(p => p.id === value.centralPresetId)
    if (value.centralPresetId !== undefined &&
        (!central || !isDisplayPresetAvailable(central) || central.role !== 'central' || preset.role !== 'peripheral')) {
      throw new RepositorySelectionError('Unavailable central display preset for this combination')
    }
    try {
      emitDisplayPresetKconfig(catalog, preset.id, {
        inverted: preset.supportsInvert || !centralStyleObj?.supportsInvert ? value.inverted : undefined,
        rotate180: value.rotate180,
        durationMs: value.durationMs
      })
    } catch {
      throw new RepositorySelectionError('Invalid display preset options')
    }
    presetId = preset.id
    centralPresetId = central?.id
  }

  let centralStyleId: string | undefined
  let centralAddonIds: string[] | undefined
  let centralStyleOptions: Record<string, CentralOptionValue> | undefined
  let centralAddonOptions: Record<string, CentralOptionValue> | undefined
  if (hasCentralStyle) {
    if (!centralStyleObj || !isCentralStyleAvailable(centralStyleObj)) {
      throw new RepositorySelectionError('Unavailable central display style')
    }
    const addonIds = value.centralAddonIds !== undefined ? [...new Set(value.centralAddonIds)] : undefined
    try {
      emitCentralStyleKconfig(centralStyleObj, {
        addonIds,
        styleOptions: value.centralStyleOptions,
        addonOptions: value.centralAddonOptions,
        inverted: !hasPreset || (!preset?.supportsInvert && centralStyleObj.supportsInvert)
          ? value.inverted
          : undefined,
        rotate180: !hasPreset ? value.rotate180 : undefined
      })
    } catch {
      throw new RepositorySelectionError('Invalid central display options')
    }
    centralStyleId = centralStyleObj.id
    centralAddonIds = addonIds
    centralStyleOptions = value.centralStyleOptions ? { ...value.centralStyleOptions } : undefined
    centralAddonOptions = value.centralAddonOptions ? { ...value.centralAddonOptions } : undefined
  }

  return {
    confPath: value.confPath,
    ...(presetId !== undefined ? { presetId } : {}),
    ...(centralPresetId !== undefined ? { centralPresetId } : {}),
    ...(centralStyleId !== undefined ? { centralStyleId } : {}),
    ...(centralAddonIds !== undefined ? { centralAddonIds } : {}),
    ...(centralStyleOptions !== undefined ? { centralStyleOptions } : {}),
    ...(centralAddonOptions !== undefined ? { centralAddonOptions } : {}),
    ...(value.inverted !== undefined ? { inverted: value.inverted } : {}),
    ...(value.rotate180 !== undefined ? { rotate180: value.rotate180 } : {}),
    ...(value.durationMs !== undefined ? { durationMs: value.durationMs } : {})
  }
}

function splitLinesPreservingEol(text: string): LineRecord[] {
  if (!text) return []
  const records: LineRecord[] = []
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '\r' && text[i + 1] === '\n') {
      records.push({ text: text.slice(start, i), eol: '\r\n' })
      start = i + 2
      i++
    } else if (ch === '\n') {
      records.push({ text: text.slice(start, i), eol: '\n' })
      start = i + 1
    } else if (ch === '\r') {
      records.push({ text: text.slice(start, i), eol: '\r' })
      start = i + 1
    }
  }
  if (start < text.length) {
    records.push({ text: text.slice(start), eol: '' })
  }
  return records
}

function buildUnifiedDiff(originalLines: string[], updatedLines: string[]): string[] {
  const maxLen = Math.max(originalLines.length, updatedLines.length)
  const changedIndices: number[] = []
  for (let i = 0; i < maxLen; i++) {
    if (originalLines[i] !== updatedLines[i]) {
      changedIndices.push(i)
    }
  }
  if (changedIndices.length === 0) return []

  const diffLines: string[] = ['--- a/conf', '+++ b/conf']
  const context = 1

  let rangeStart = Math.max(0, changedIndices[0]! - context)
  let rangeEnd = Math.min(maxLen - 1, changedIndices[0]! + context)

  const ranges: Array<[number, number]> = []
  for (let i = 1; i < changedIndices.length; i++) {
    const idx = changedIndices[i]!
    const nextStart = Math.max(0, idx - context)
    if (nextStart <= rangeEnd + 1) {
      rangeEnd = Math.min(maxLen - 1, idx + context)
    } else {
      ranges.push([rangeStart, rangeEnd])
      rangeStart = nextStart
      rangeEnd = Math.min(maxLen - 1, idx + context)
    }
  }
  ranges.push([rangeStart, rangeEnd])

  for (const [start, end] of ranges) {
    const origSlice: string[] = []
    const nextSlice: string[] = []
    for (let i = start; i <= end; i++) {
      if (i < originalLines.length) origSlice.push(originalLines[i]!)
      if (i < updatedLines.length) nextSlice.push(updatedLines[i]!)
    }

    const origLineStart = origSlice.length === 0 ? start : start + 1
    const nextLineStart = nextSlice.length === 0 ? start : start + 1
    diffLines.push(`@@ -${origLineStart},${origSlice.length} +${nextLineStart},${nextSlice.length} @@`)

    for (let i = start; i <= end; i++) {
      const hasOrig = i < originalLines.length
      const hasNext = i < updatedLines.length
      if (hasOrig && hasNext && originalLines[i] === updatedLines[i]) {
        diffLines.push(` ${originalLines[i]!}`)
      } else {
        if (hasOrig) diffLines.push(`-${originalLines[i]!}`)
        if (hasNext) diffLines.push(`+${updatedLines[i]!}`)
      }
    }
  }

  return diffLines
}

// Both writers comment out obsolete assignments in place. Keep explicit
// negatives effective so board defaults cannot turn paired mode back on.
function finishDisplayPatch(
  confText: string,
  original: LineRecord[],
  updated: LineRecord[],
  independent?: ReturnType<typeof readDisplayConfig>
): KconfigDisplayPatchResult {
  if (independent?.state.keebartPresetEnabled !== undefined) {
    for (const [i, line] of original.entries()) {
      const assignment = /^\s*(CONFIG_[A-Z0-9_]+)\s*=\s*n\s*(?:#.*)?$/.exec(line.text)
      if (assignment && isPairedSymbol(assignment[1]!) && updated[i]!.text === `# ${line.text}`) {
        updated[i]!.text = line.text
      }
    }
    if (independent.pairedActive) {
      const last = updated.at(-1)
      const eol = last?.eol || updated.find(line => line.eol)?.eol || '\n'
      if (last && !last.eol) last.eol = eol
      updated.push({ text: `${KCONFIG_PAIRED_ENABLE}=n`, eol: original.at(-1)?.eol === '' ? '' : eol })
    }
  }
  const content = updated.map(r => r.text + r.eol).join('')
  const changed = content !== confText
  const diffLines = changed ? buildUnifiedDiff(original.map(r => r.text), updated.map(r => r.text)) : []
  return { content, changed, diffLines }
}

/**
 * Applies Kconfig display updates while preserving comments, blank lines,
 * unrelated entries, and original line endings (`\r\n` vs `\n`) byte-for-byte.
 * Optional board defaults inform mode detection. Only the companion text is patched.
 */
export function applyKconfigDisplayPatch(
  confText: string,
  updates: KconfigDisplayPatchUpdates | DisplayConfigPatch,
  boardDefconfig?: string
): KconfigDisplayPatchResult {
  const effective = readDisplayConfig(boardDefconfig ? `${boardDefconfig}\n${confText}` : confText)
  const catalog = getSharpMipDisplayCatalog()
  if ('confPath' in updates || updates.pairedPresetId !== undefined) {
    // Low-level callers already supply the file contents and need no repository path.
    if (!('confPath' in updates) && Object.keys(updates).some(key => !ALLOWED_DISPLAY_PATCH_KEYS.has(key))) {
      throw new RepositorySelectionError('Cannot combine display selections with raw Kconfig updates')
    }
    const patch = 'confPath' in updates ? validateDisplayPatch(updates) : { confPath: '', ...updates }
    if (effective.state.unknownKeebartPresetSymbols?.length) {
      throw new RepositorySelectionError('Cannot replace an unknown paired display selector.')
    }
    if (patch.pairedPresetId !== undefined) {
      const known = new Set(catalog.presets.map(preset => preset.kconfigSymbol))
      if (effective.state.activePresets.some(symbol => !known.has(symbol))) {
        throw new RepositorySelectionError('Cannot replace an unknown peripheral display selector.')
      }
    }
    let content: string
    try {
      content = applyDisplayConfigPatch(catalog, confText, patch)
    } catch (error) {
      throw new RepositorySelectionError(error instanceof Error ? error.message : 'Invalid display config')
    }
    return finishDisplayPatch(
      confText, splitLinesPreservingEol(confText), splitLinesPreservingEol(content),
      patch.pairedPresetId === undefined ? effective : undefined
    )
  }

  const targetValues = new Map<string, string>()

  const enabledPresets: string[] = []
  if (updates.enablePresetSymbol !== undefined) {
    enabledPresets.push(updates.enablePresetSymbol)
  }
  if (updates.enablePresetSymbols !== undefined) {
    enabledPresets.push(...updates.enablePresetSymbols)
  }
  for (const symbol of enabledPresets) {
    if (!KCONFIG_SYMBOL_RE.test(symbol)) {
      throw new Error(`Invalid Kconfig preset symbol: ${symbol}`)
    }
    targetValues.set(symbol, 'y')
  }
  if (updates.setAssignments !== undefined) {
    for (const [symbol, val] of Object.entries(updates.setAssignments)) {
      if (!KCONFIG_SYMBOL_RE.test(symbol)) {
        throw new Error(`Invalid Kconfig symbol: ${symbol}`)
      }
      if (/[\r\n]/.test(val)) {
        throw new Error(`Invalid Kconfig value for ${symbol}`)
      }
      targetValues.set(symbol, val)
    }
  }
  if (updates.inverted !== undefined) {
    targetValues.set(KCONFIG_INVERTED_SYMBOL, updates.inverted ? 'y' : 'n')
  }
  if (updates.durationMs !== undefined) {
    if (
      !Number.isSafeInteger(updates.durationMs) ||
      updates.durationMs < MIN_DISPLAY_DURATION_MS ||
      updates.durationMs > MAX_DISPLAY_DURATION_MS
    ) {
      throw new RangeError(`Invalid display durationMs: ${String(updates.durationMs)}`)
    }
    targetValues.set(KCONFIG_DURATION_MS_SYMBOL, String(updates.durationMs))
  }
  if (updates.rotate180 !== undefined) {
    targetValues.set(KCONFIG_ROTATE_180_SYMBOL, updates.rotate180 ? 'y' : 'n')
  }

  const managedSet = new Set<string>()
  for (const symbol of updates.managedSymbols ?? []) {
    if (!KCONFIG_SYMBOL_RE.test(symbol)) {
      throw new Error(`Invalid managed Kconfig symbol: ${symbol}`)
    }
    managedSet.add(symbol)
  }
  const presetSet = new Set(updates.allPresetSymbols ?? [])
  if ([...targetValues.keys(), ...managedSet, ...presetSet].some(isPairedSymbol)) {
    throw new RepositorySelectionError('Use a paired display preset ID instead of raw paired symbols')
  }
  const switchChoicePreset = enabledPresets.some(
    sym => sym.startsWith(KCONFIG_PRESET_PREFIX) || presetSet.has(sym)
  )
  // The GitHub commit caller supplies independent selections as expanded assignments.
  let independentEdit = false
  if (effective.state.keebartPresetEnabled !== undefined) {
    const independent = new Set([
      ...getManagedCentralDisplayKconfigSymbols(catalog),
      ...catalog.presets.map(preset => preset.kconfigSymbol),
      KCONFIG_DURATION_MS_SYMBOL,
      'CONFIG_SHARP_MIP_CENTRAL_RUNTIME_SWITCH'
    ])
    if (switchChoicePreset || [...targetValues.keys()].some(symbol =>
      independent.has(symbol) || symbol.startsWith(KCONFIG_PRESET_PREFIX)
    )) {
      if (effective.state.unknownKeebartPresetSymbols?.length) {
        throw new RepositorySelectionError('Cannot replace an unknown paired display selector.')
      }
      managedSet.add(KCONFIG_PAIRED_ENABLE)
      for (const symbol of getManagedPairedDisplayKconfigSymbols(catalog)) managedSet.add(symbol)
      independentEdit = true
    }
  }
  const records = splitLinesPreservingEol(confText)
  const lastNonEmptyEol = [...records].reverse().find(r => r.eol !== '')?.eol
  const detectedEol =
    lastNonEmptyEol ?? (confText.includes('\r\n') ? '\r\n' : confText.includes('\r') ? '\r' : '\n')
  const updatedRecords: LineRecord[] = records.map(r => ({ text: r.text, eol: r.eol }))
  const foundSymbols = new Set<string>()

  for (let i = 0; i < updatedRecords.length; i++) {
    const record = updatedRecords[i]!
    const notSetMatch = /^\s*#\s*(CONFIG_[A-Z0-9_]+)\s+is not set\s*$/.exec(record.text)
    if (notSetMatch) {
      const symbol = notSetMatch[1]!
      if (targetValues.has(symbol)) {
        foundSymbols.add(symbol)
        record.text = `${symbol}=${targetValues.get(symbol)!}`
      }
      continue
    }
    if (/^\s*#/.test(record.text)) continue

    const { code, trailing } = splitAssignmentAndComment(record.text)
    const match = /^(\s*)(CONFIG_[A-Z0-9_]+)(\s*=\s*)(.+?)\s*$/.exec(code)
    if (!match) continue

    const [, leading, symbol, eq, currentValue] = match

    if (targetValues.has(symbol!)) {
      foundSymbols.add(symbol!)
      const nextValue = targetValues.get(symbol!)!
      if (currentValue !== nextValue) {
        record.text = `${leading}${symbol}${eq}${nextValue}${trailing}`
      }
      continue
    }

    if (managedSet.has(symbol!)) {
      record.text = `# ${record.text}`
      continue
    }

    if (
      switchChoicePreset &&
      currentValue === 'y' &&
      (presetSet.size > 0
        ? presetSet.has(symbol!)
        : symbol!.startsWith(KCONFIG_PRESET_PREFIX))
    ) {
      record.text = `# ${record.text}`
    }
  }

  const toAppend: string[] = []
  for (const [symbol, value] of targetValues) {
    if (!foundSymbols.has(symbol)) {
      toAppend.push(`${symbol}=${value}`)
    }
  }

  if (toAppend.length > 0) {
    if (updatedRecords.length > 0 && updatedRecords[updatedRecords.length - 1]!.eol === '') {
      updatedRecords[updatedRecords.length - 1]!.eol = detectedEol
    }
    for (const line of toAppend) {
      updatedRecords.push({ text: line, eol: detectedEol })
    }
  }

  return finishDisplayPatch(confText, records, updatedRecords, independentEdit ? effective : undefined)
}
