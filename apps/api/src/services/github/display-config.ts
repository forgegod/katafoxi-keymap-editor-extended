export const DEFAULT_DISPLAY_SHIELD = 'sharp_mip'

const KCONFIG_SYMBOL_RE = /^CONFIG_[A-Z0-9_]+$/
const KCONFIG_PRESET_PREFIX = 'CONFIG_SHARP_MIP_DISPLAY_PRESET_'
const KCONFIG_INVERTED_SYMBOL = 'CONFIG_SHARP_MIP_WIDGET_INVERTED'
const KCONFIG_ROTATE_180_SYMBOL = 'CONFIG_SHARP_MIP_ROTATE_180'
const KCONFIG_DURATION_MS_SYMBOL = 'CONFIG_SHARP_MIP_ART_DURATION_MS'

export interface BuildYamlDetectionResult {
  declared: boolean
  targets: string[]
  reason: string
}

export interface KconfigDisplayState {
  inverted: boolean | null
  rotate180: boolean | null
  durationMs: number | null
  activePresets: string[]
}

export type DisplaySlot = Record<string, unknown>
export type DisplaySlots = DisplaySlot[] | Record<string, DisplaySlot>

export interface DetectDisplayCapabilityInput {
  buildYaml?: string | null
  boardDefconfig?: string | null
  confText?: string | null
  infoJson?: unknown
  layoutName?: string
  sidecarJson?: unknown
  boardId?: string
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
  enablePresetSymbol?: string
  allPresetSymbols?: string[]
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

function splitShieldTokens(value: string): string[] {
  const trimmed = value.trim()
  if (!trimmed) return []
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    return trimmed
      .slice(1, -1)
      .split(',')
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
  const pairs = inner.slice(1, -1).split(',')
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

    if (inInclude === false && indent > 0) continue

    if (inShieldList) {
      if (trimmed.startsWith('- ') && indent >= shieldListIndent) {
        const item = unquoteYamlScalar(trimmed.slice(2))
        if (current && item) current.shields.push(...splitShieldTokens(item))
        continue
      }
      if (indent <= shieldListIndent && !trimmed.startsWith('- ')) {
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

  for (const entry of entries) {
    if (entry.shields.includes('settings_reset') || entry.artifactName === 'settings_reset') {
      continue
    }
    if (targetBoard !== undefined && entry.board !== targetBoard) {
      continue
    }
    if (entry.shields.includes(targetShield)) {
      targets.push(formatBuildTarget(entry))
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
    targets,
    reason: `Explicit shield "${targetShield}" declared in build.yaml${boardSuffix} (${targets.length} target${targets.length === 1 ? '' : 's'}).`
  }
}

function splitAssignmentAndComment(lineText: string): { code: string; trailing: string } {
  const hashIndex = lineText.indexOf('#')
  if (hashIndex === -1) return { code: lineText, trailing: '' }
  const before = lineText.slice(0, hashIndex)
  const code = before.trimEnd()
  const trailing = lineText.slice(code.length)
  return { code, trailing }
}

/**
 * Parses explicit display Kconfig assignments, ignoring all commented (`# ...`) lines.
 */
export function parseKconfigDisplayState(confText: string): KconfigDisplayState {
  const state: KconfigDisplayState = {
    inverted: null,
    rotate180: null,
    durationMs: null,
    activePresets: []
  }

  if (typeof confText !== 'string' || !confText) return state

  const presetSet = new Set<string>()
  const lines = confText.split(/\r\n|\n|\r/)

  for (const rawLine of lines) {
    if (/^\s*#/.test(rawLine)) continue
    const { code } = splitAssignmentAndComment(rawLine)
    const match = /^\s*(CONFIG_[A-Z0-9_]+)\s*=\s*(.+?)\s*$/.exec(code)
    if (!match) continue

    const [, symbol, value] = match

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
    } else if (symbol!.startsWith(KCONFIG_PRESET_PREFIX)) {
      if (value === 'y') presetSet.add(symbol!)
      else if (value === 'n') presetSet.delete(symbol!)
    }
  }

  state.activePresets = [...presetSet]
  return state
}

function validateXDisplays(value: unknown): DisplaySlots | null {
  if (Array.isArray(value)) {
    if (value.length === 0) return null
    if (!value.every(item => isPlainRecord(item))) return null
    return value.map(item => ({ ...(item as DisplaySlot) }))
  }

  if (isPlainRecord(value)) {
    const entries = Object.entries(value)
    if (entries.length === 0) return null
    if (!entries.every(([, slot]) => isPlainRecord(slot))) return null
    const copy: Record<string, DisplaySlot> = {}
    for (const [key, slot] of entries) {
      copy[key] = { ...(slot as DisplaySlot) }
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

  const candidateContainers: Record<string, unknown>[] = []

  if (layoutName && isPlainRecord(infoJson[layoutName])) {
    candidateContainers.push(infoJson[layoutName] as Record<string, unknown>)
  }

  if (isPlainRecord(infoJson.layouts)) {
    const layouts = infoJson.layouts as Record<string, unknown>
    if (layoutName && isPlainRecord(layouts[layoutName])) {
      candidateContainers.push(layouts[layoutName] as Record<string, unknown>)
    } else if (!layoutName) {
      for (const value of Object.values(layouts)) {
        if (isPlainRecord(value) && Object.prototype.hasOwnProperty.call(value, 'x_displays')) {
          candidateContainers.push(value)
          break
        }
      }
    }
  }

  let invalidDeclared = false
  for (const container of candidateContainers) {
    if (!Object.prototype.hasOwnProperty.call(container, 'x_displays')) continue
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

  if (!buildDetection.declared && !slots) {
    const reasons: string[] = [buildDetection.reason]
    if (infoResult.invalidDeclared || sidecarResult.invalidDeclared) {
      reasons.push('Declared x_displays metadata is invalid or empty.')
    } else {
      reasons.push('No valid x_displays metadata declared.')
    }
    return {
      supported: false,
      reason: reasons.join(' '),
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
  } else if (infoResult.invalidDeclared || sidecarResult.invalidDeclared) {
    reasons.push('Declared x_displays metadata is invalid or empty.')
  }

  return {
    supported: true,
    driver: shieldName,
    slots,
    kconfig,
    rotate180Declared: kconfig.rotate180 !== null,
    reason: reasons.join(' ')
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

/**
 * Applies Kconfig display updates while preserving comments, blank lines,
 * unrelated entries, and original line endings (`\r\n` vs `\n`) byte-for-byte.
 */
export function applyKconfigDisplayPatch(
  confText: string,
  updates: KconfigDisplayPatchUpdates
): KconfigDisplayPatchResult {
  const targetValues = new Map<string, string>()

  if (updates.enablePresetSymbol !== undefined) {
    if (!KCONFIG_SYMBOL_RE.test(updates.enablePresetSymbol)) {
      throw new Error(`Invalid Kconfig preset symbol: ${updates.enablePresetSymbol}`)
    }
    targetValues.set(updates.enablePresetSymbol, 'y')
  }
  if (updates.inverted !== undefined) {
    targetValues.set(KCONFIG_INVERTED_SYMBOL, updates.inverted ? 'y' : 'n')
  }
  if (updates.durationMs !== undefined) {
    if (!Number.isSafeInteger(updates.durationMs) || updates.durationMs < 0) {
      throw new RangeError(`Invalid display durationMs: ${String(updates.durationMs)}`)
    }
    targetValues.set(KCONFIG_DURATION_MS_SYMBOL, String(updates.durationMs))
  }
  if (updates.rotate180 !== undefined) {
    targetValues.set(KCONFIG_ROTATE_180_SYMBOL, updates.rotate180 ? 'y' : 'n')
  }

  const presetSet = new Set(updates.allPresetSymbols ?? [])
  const switchPreset = updates.enablePresetSymbol !== undefined
  const detectedEol = confText.includes('\r\n') ? '\r\n' : '\n'
  const records = splitLinesPreservingEol(confText)
  const originalTexts = records.map(r => r.text)
  const updatedRecords: LineRecord[] = records.map(r => ({ text: r.text, eol: r.eol }))
  const foundSymbols = new Set<string>()

  for (let i = 0; i < updatedRecords.length; i++) {
    const record = updatedRecords[i]!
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

    if (
      switchPreset &&
      currentValue === 'y' &&
      (presetSet.has(symbol!) || symbol!.startsWith(KCONFIG_PRESET_PREFIX))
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

  const content = updatedRecords.map(r => r.text + r.eol).join('')
  const changed = content !== confText
  const diffLines = changed
    ? buildUnifiedDiff(
        originalTexts,
        updatedRecords.map(r => r.text)
      )
    : []

  return { content, changed, diffLines }
}
