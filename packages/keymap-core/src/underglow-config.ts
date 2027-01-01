import rgbCatalog from '../data/keebart-rgb-effects.json' with { type: 'json' }
import type { DisplayConfigPatch } from './display-combinations.js'

export const spatialRgbCatalog = rgbCatalog
export type CycleSlots = readonly [number, number, number, number]
export const STOCK_EFFECTS = ['Solid', 'Breathe', 'Spectrum', 'Swirl'] as const
export const STOCK_SLOT_EFFECTS: CycleSlots = [2, 6, 13, 14]
const prefix = 'CONFIG_ZMK_RGB_UNDERGLOW'
const stockFields = {
  start: { symbol: prefix + '_EFF_START', min: 0, max: 3 },
  brightness: { symbol: prefix + '_BRT_START', min: 0, max: 100 },
  speed: { symbol: prefix + '_SPD_START', min: 1, max: 5 },
  hue: { symbol: prefix + '_HUE_START', min: 0, max: 359 },
  saturation: { symbol: prefix + '_SAT_START', min: 0, max: 100 },
  onStart: { symbol: prefix + '_ON_START' },
  autoOffIdle: { symbol: prefix + '_AUTO_OFF_IDLE' }
} as const

export interface UnderglowSettings {
  start: number
  brightness: number
  speed: number
  hue: number
  saturation: number
  onStart: boolean
  autoOffIdle: boolean
}

export const STOCK_UNDERGLOW: Readonly<UnderglowSettings> = {
  start: 0, brightness: 100, speed: 3, hue: 0, saturation: 100, onStart: true, autoOffIdle: false
}

export type UnderglowPatch = Partial<UnderglowSettings> & { slots?: CycleSlots }
export type CompanionConfigPatch = DisplayConfigPatch & { underglow?: UnderglowPatch; board?: import('./board-settings.js').BoardPatch }

export interface UnderglowState {
  settings: UnderglowSettings
  slots: CycleSlots
  spatial: boolean
  brightnessMin: number
  brightnessMax: number
}

export interface UnderglowReport {
  ledStrip: boolean
  rgbSlots: 0 | 4
  confLines: string[]
  inheritedLines: string[]
}

const enable = rgbCatalog.kconfig.enable
const slotSymbols = rgbCatalog.kconfig.slots
const spatialSymbols = new Set([enable, ...slotSymbols])
const minimum = prefix + '_BRT_MIN'
const maximum = prefix + '_BRT_MAX'
const supportedSymbols = new Set([
  ...Object.values(stockFields).map(field => field.symbol),
  ...spatialSymbols, prefix, 'CONFIG_LED_STRIP', minimum, maximum
])

const assignment = /^([ \t]*(CONFIG_[A-Z0-9_]+)[ \t]*=[ \t]*)([^#]*?)([ \t]*(?:#.*)?)$/
const unset = /^[ \t]*#[ \t]*(CONFIG_[A-Z0-9_]+)[ \t]+is not set[ \t]*$/

function managedLine(line: string) {
  const match = assignment.exec(line)
  if (match) return { symbol: match[2], value: match[3], match, dormant: false }
  const symbol = unset.exec(line)?.[1]
  if (symbol) return { symbol, value: 'n', match: null, dormant: false }
  const commented = assignment.exec(line.replace(/^[ \t]*#[ \t]?/, ''))
  if (commented && spatialSymbols.has(commented[2])) {
    return { symbol: commented[2], value: commented[3], match: commented, dormant: true }
  }
  return null
}

export function underglowConfigLines(text: string): string[] {
  return text.split(/\r\n?|\n/).filter(line => supportedSymbols.has(managedLine(line)?.symbol ?? ''))
}

function values(text: string) {
  const result = new Map<string, string>()
  for (const line of underglowConfigLines(text)) {
    const { symbol, value, dormant } = managedLine(line)!
    if (!dormant) result.set(symbol, value)
  }
  return result
}

export function declaresLedStrip(text: string): boolean {
  const settings = values(text)
  return settings.get(prefix) !== 'n' && settings.get('CONFIG_LED_STRIP') !== 'n' &&
    (settings.get(prefix) === 'y' || settings.get('CONFIG_LED_STRIP') === 'y')
}

export function hasFourRgbSlots(metadata: unknown): boolean {
  const capability = (metadata as { capability?: { keebart_spatial_rgb?: { rgbSlots?: unknown } } } | null)
    ?.capability?.keebart_spatial_rgb
  return capability?.rgbSlots === rgbCatalog.rgbSlots
}

export function hasCustomSlots(slots: CycleSlots): boolean {
  return slots.some((effect, index) => effect !== STOCK_SLOT_EFFECTS[index])
}

function bounded(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
}

function numeric(value: string | undefined, min: number, max: number, fallback: number): number {
  const decoded = /^\d+$/.test(value ?? '') ? Number(value) : NaN
  return bounded(decoded, min, max) ? decoded : fallback
}

const isEffect = (id: unknown): id is number => bounded(id, 0, rgbCatalog.effects.length - 1) &&
  rgbCatalog.effects[id]?.id === id

const stockKeys = Object.keys(stockFields) as (keyof UnderglowSettings)[]

export function readUnderglowConfig(text = '', inherited = ''): UnderglowState {
  const declared = values(inherited + '\n' + text)
  const brightnessMin = numeric(declared.get(minimum), 0, 100, 0)
  const brightnessMax = numeric(declared.get(maximum), brightnessMin, 100, 100)
  const settings: UnderglowSettings = { ...STOCK_UNDERGLOW, brightness: brightnessMax }
  for (const key of stockKeys) {
    const field = stockFields[key]
    const value = declared.get(field.symbol)
    if (key === 'onStart' || key === 'autoOffIdle') {
      if (value === 'y' || value === 'n') settings[key] = value === 'y'
    } else if ('min' in field) {
      settings[key] = key === 'brightness'
        ? numeric(value, brightnessMin, brightnessMax, brightnessMax)
        : numeric(value, field.min, field.max, settings[key])
    }
  }
  const spatial = declared.get(enable) === 'y'
  const effect = (index: number) => numeric(declared.get(slotSymbols[index]), 0,
    rgbCatalog.effects.length - 1, rgbCatalog.defaultEffects[index])
  const slots: CycleSlots = spatial ? [effect(0), effect(1), effect(2), effect(3)] : STOCK_SLOT_EFFECTS
  return { settings, slots, spatial, brightnessMin, brightnessMax }
}

export function validateUnderglowPatch(value: unknown): UnderglowPatch {
  if (value === null || typeof value !== 'object' || Array.isArray(value) || !Object.keys(value).length) {
    throw new Error('Invalid underglow settings.')
  }
  const patch: UnderglowPatch = {}
  for (const [key, option] of Object.entries(value)) {
    if (key === 'slots') {
      if (!Array.isArray(option) || option.length !== rgbCatalog.rgbSlots || !Array.from(option).every(isEffect)) {
        throw new Error('Four catalog effect IDs are required.')
      }
      patch.slots = [option[0], option[1], option[2], option[3]]
    } else if (key === 'onStart' || key === 'autoOffIdle') {
      if (typeof option !== 'boolean') throw new Error('Invalid underglow toggle.')
      patch[key] = option
    } else if (stockKeys.includes(key as keyof UnderglowSettings)) {
      const field = key as Exclude<keyof UnderglowSettings, 'onStart' | 'autoOffIdle'>
      if (!bounded(option, stockFields[field].min, stockFields[field].max)) throw new Error('Underglow setting is out of range.')
      patch[field] = option
    } else {
      throw new Error('Unknown underglow setting.')
    }
  }
  return patch
}

export function diffUnderglowSettings(baseline: UnderglowState, next: UnderglowState): UnderglowPatch {
  const result: UnderglowPatch = {}
  for (const key of stockKeys) {
    if (baseline.settings[key] !== next.settings[key]) {
      Object.assign(result, { [key]: next.settings[key] })
    }
  }
  if (baseline.spatial !== next.spatial || next.slots.some((id, i) => id !== baseline.slots[i])) result.slots = next.slots
  return result
}

export function planUnderglowPatch(text: string, input: UnderglowPatch, rgbSlots: 0 | 4, inherited = '') {
  const patch = validateUnderglowPatch(input)
  const baseline = readUnderglowConfig(text, inherited)
  if (patch.brightness !== undefined && !bounded(patch.brightness, baseline.brightnessMin, baseline.brightnessMax)) {
    throw new Error(`Startup brightness must be ${baseline.brightnessMin}–${baseline.brightnessMax}% for this firmware.`)
  }
  const slots = patch.slots
  const custom = slots !== undefined && hasCustomSlots(slots)
  if (custom && rgbSlots !== 4) throw new Error('Custom effects require firmware advertising four spatial RGB slots.')

  const changes = new Map<string, string>()
  const existing = values(text)
  for (const key of stockKeys) {
    const value = patch[key]
    if (value === undefined || value === baseline.settings[key]) continue
    changes.set(stockFields[key].symbol, typeof value === 'boolean' ? (value ? 'y' : 'n') : String(value))
  }
  if (custom && slots) {
    if (existing.get(enable) !== 'y') changes.set(enable, 'y')
    slots.forEach((effect, index) => {
      const symbol = slotSymbols[index]
      if (existing.get(symbol) !== String(effect)) changes.set(symbol, String(effect))
    })
  }
  const removeSpatial = slots !== undefined && !custom
  const overrideInherited = removeSpatial && values(inherited).get(enable) === 'y'
  if (overrideInherited && existing.get(enable) !== 'n') changes.set(enable, 'n')

  const parts = text.split(/(\r\n?|\n)/)
  const added: string[] = []
  const diffLines: string[] = []
  // Prefer the last live assignment, then reuse the last commented spatial
  // assignment when re-enabling a slot. Commented lines never override live ones.
  const targets = new Map<string, { index: number; dormant: boolean }>()
  for (let index = 0; index < parts.length; index += 2) {
    const parsed = managedLine(parts[index])
    if (!parsed || !changes.has(parsed.symbol)) continue
    const previous = targets.get(parsed.symbol)
    if (!parsed.dormant || !previous || previous.dormant) {
      targets.set(parsed.symbol, { index, dormant: parsed.dormant })
    }
  }
  for (let index = 0; index < parts.length; index += 2) {
    const before = parts[index]
    const parsed = managedLine(before)
    if (!parsed) continue
    const { symbol, match } = parsed
    const value = changes.get(symbol)
    if (value !== undefined && targets.get(symbol)?.index === index) {
      parts[index] = match ? match[1] + value + match[4] : symbol + '=' + value
      changes.delete(symbol)
    } else if (removeSpatial && spatialSymbols.has(symbol) && match && !parsed.dormant &&
        (symbol !== enable || parsed.value !== 'n')) {
      parts[index] = '# ' + before
    }
    if (parts[index] !== before) diffLines.push('- ' + before, '+ ' + parts[index])
  }
  for (const [symbol, value] of changes) added.push(symbol + '=' + value)
  let content = parts.join('')
  if (added.length) {
    const eol = parts[1] ?? '\n'
    const terminated = /[\r\n]$/.test(content)
    content += (content && !terminated ? eol : '') + added.join(eol) + (terminated || !content ? eol : '')
  }
  diffLines.push(...added.map(line => '+ ' + line))
  return { content, diffLines, changed: diffLines.length > 0 }
}
