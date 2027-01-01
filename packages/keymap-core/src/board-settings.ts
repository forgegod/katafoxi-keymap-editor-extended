import type { UnderglowPatch } from './underglow-config.js'

export type BoardPatch = Record<string, number | boolean | string>
export interface BoardReport { lines: string[], defaults: string[] }

type Group = 'RGB underglow' | 'Backlight' | 'Power management' | 'Keyboard, macros & combos'
export interface BoardField {
  symbol: string
  label: string
  group: Group
  initial: string | boolean | number
  min?: number
  max?: number
}

function group(group: Group, prefix = '') {
  return (suffix: string, label: string, initial: BoardField['initial'], min = 0, max = 100): BoardField =>
    ({ group, symbol: 'CONFIG_ZMK_' + prefix + suffix, label, initial, min, max })
}
const power = group('Power management')
const general = group('Keyboard, macros & combos')
function lighting(rgb: boolean) {
  const field = rgb ? group('RGB underglow', 'RGB_UNDERGLOW_') : group('Backlight', 'BACKLIGHT_')
  return [
    field('ON_START', 'On at boot', true),
    field('BRT_START', 'Startup brightness (%)', rgb ? 100 : 40, rgb ? 0 : 1),
    field('BRT_STEP', 'Brightness step (%)', rgb ? 10 : 20, rgb ? 0 : 1),
    ...(rgb ? [field('HUE_STEP', 'Hue step (degrees)', 10, 0, 359), field('SAT_STEP', 'Saturation step (%)', 10)] : []),
    field('AUTO_OFF_IDLE', 'Turn off when idle', false),
    field('AUTO_OFF_USB', 'Turn off on USB disconnect', false)
  ]
}

export const boardFields: BoardField[] = [
  ...lighting(true), ...lighting(false),
  power('IDLE_TIMEOUT', 'Idle timeout (ms)', 30000, 1, 2147483647),
  power('SLEEP', 'Deep sleep', false),
  power('IDLE_SLEEP_TIMEOUT', 'Sleep timeout (ms)', 900000, 1, 2147483647),
  power('DISPLAY_BLANK_ON_IDLE', 'Blank display when idle', false),
  general('KEYBOARD_NAME', 'BLE keyboard name', ''),
  general('MACRO_DEFAULT_TAP_MS', 'Macro tap (ms)', 30, 0, 65535),
  general('MACRO_DEFAULT_WAIT_MS', 'Macro wait (ms)', 15, 0, 65535),
  general('BEHAVIORS_QUEUE_SIZE', 'Behavior queue size', 64, 1, 65535),
  general('COMBO_MAX_PRESSED_COMBOS', 'Simultaneous combos', 4, 1, 255)
]
const fields = new Map(boardFields.map(field => [field.symbol, field]))
const relevant = new Set([...fields.keys(), 'CONFIG_ZMK_RGB_UNDERGLOW', 'CONFIG_ZMK_BACKLIGHT',
  'CONFIG_ZMK_DISPLAY', 'CONFIG_SSD1306', 'CONFIG_ZMK_USB', 'CONFIG_USB_DEVICE_STACK', 'CONFIG_HAS_POWEROFF',
  'CONFIG_ZMK_RGB_UNDERGLOW_BRT_MIN', 'CONFIG_ZMK_RGB_UNDERGLOW_BRT_MAX', 'CONFIG_LED_STRIP'])
const assignment = /^(\s*(CONFIG_[A-Z0-9_]+)\s*=\s*)("[^"]*"|[^#\s]+)(\s*(?:#.*)?)$/
const unset = /^\s*#\s*(CONFIG_[A-Z0-9_]+)\s+is not set\s*$/

function parse(line: string) {
  const match = assignment.exec(line)
  const symbol = match?.[2] ?? unset.exec(line)?.[1]
  if (!symbol || !relevant.has(symbol)) return
  const raw = match?.[3] ?? 'n'
  const value = raw === 'y' || raw === 'n' ? raw === 'y' :
    raw.startsWith('"') ? raw.slice(1, -1) : Number(raw)
  return { symbol, value, match }
}

export function boardReport(text: string, defaults: string[] = []): BoardReport {
  const filter = (source: string) => source.split(/\r\n?|\n/).filter(line => parse(line))
  return { lines: filter(text), defaults: defaults.map(source => filter(source).join('\n')) }
}

export function validateBoardPatch(input: unknown, underglow?: UnderglowPatch): BoardPatch {
  if (!input || typeof input !== 'object' || Array.isArray(input) || !Object.keys(input).length) {
    throw new Error('Invalid board settings.')
  }
  const overlap: Record<string, unknown> = {
    CONFIG_ZMK_RGB_UNDERGLOW_BRT_START: underglow?.brightness,
    CONFIG_ZMK_RGB_UNDERGLOW_ON_START: underglow?.onStart,
    CONFIG_ZMK_RGB_UNDERGLOW_AUTO_OFF_IDLE: underglow?.autoOffIdle
  }
  const patch: BoardPatch = {}
  for (const [symbol, value] of Object.entries(input)) {
    const field = fields.get(symbol)
    if (!field || typeof value !== typeof field.initial) throw new Error('Unknown or invalid board setting.')
    if (typeof value === 'string' && (!value.trim() || new TextEncoder().encode(value).length > 16 || /["\\\x00-\x1f\x7f]/.test(value))) {
      throw new Error('Use a nonempty BLE name of at most 16 UTF-8 bytes without quotes, backslashes or control characters.')
    }
    if (typeof value === 'number' && (!Number.isInteger(value) || value < field.min! || value > field.max!)) {
      throw new Error(field.label + ' must be a whole number from ' + field.min + ' to ' + field.max + '.')
    }
    if (overlap[symbol] !== undefined && overlap[symbol] !== value) {
      throw new Error(field.label + ' conflicts with Color animations. Clear one of the staged changes.')
    }
    patch[symbol] = value
  }
  return patch
}

function settings(lines: string[]) {
  const result: BoardPatch = Object.fromEntries(boardFields.map(f => [f.symbol, f.initial]))
  let startDeclared = false
  let blankingDeclared = false
  for (const line of lines) {
    const entry = parse(line)
    if (entry) {
      result[entry.symbol] = entry.value
      if (entry.symbol === 'CONFIG_ZMK_RGB_UNDERGLOW_BRT_START') startDeclared = true
      if (entry.symbol === 'CONFIG_ZMK_DISPLAY_BLANK_ON_IDLE') blankingDeclared = true
    }
  }
  if (!blankingDeclared && result.CONFIG_SSD1306) result.CONFIG_ZMK_DISPLAY_BLANK_ON_IDLE = true
  if (!startDeclared) result.CONFIG_ZMK_RGB_UNDERGLOW_BRT_START = result.CONFIG_ZMK_RGB_UNDERGLOW_BRT_MAX ?? 100
  return result
}

export function boardState(report: BoardReport, patch: BoardPatch = {}) {
  const targets = (report.defaults.length ? report.defaults : ['']).map(text =>
    ({ ...settings([...text.split('\n'), ...report.lines]), ...patch }))
  function reason(field: BoardField): string {
    for (const target of targets) {
      if (field.group === 'RGB underglow' && (target.CONFIG_ZMK_RGB_UNDERGLOW !== true || target.CONFIG_LED_STRIP === false)) return 'Requires RGB underglow'
      if (field.group === 'Backlight' && target.CONFIG_ZMK_BACKLIGHT !== true) return 'Requires backlight'
      if (field.symbol === 'CONFIG_ZMK_RGB_UNDERGLOW_AUTO_OFF_USB' &&
          (target.CONFIG_USB_DEVICE_STACK ?? target.CONFIG_ZMK_USB) === false) return 'Requires USB device stack'
      if (field.symbol === 'CONFIG_ZMK_DISPLAY_BLANK_ON_IDLE' && target.CONFIG_ZMK_DISPLAY !== true) return 'Requires ZMK display'
      if ((field.symbol === 'CONFIG_ZMK_SLEEP' || field.symbol === 'CONFIG_ZMK_IDLE_SLEEP_TIMEOUT') &&
          target.CONFIG_HAS_POWEROFF === false) return 'Requires power-off support'
      if (field.symbol === 'CONFIG_ZMK_IDLE_SLEEP_TIMEOUT' && target.CONFIG_ZMK_SLEEP !== true) return 'Enable deep sleep first'
    }
    return ''
  }
  // The actual display driver may only be known at firmware build time.
  const blankingDeclared = report.lines.some(line => parse(line)?.symbol === 'CONFIG_ZMK_DISPLAY_BLANK_ON_IDLE')
  return { values: targets[0], targets, reason, blankingDeclared }
}

export function planBoardPatch(text: string, input: BoardPatch, defaults: string[] = [], underglow?: UnderglowPatch) {
  const patch = validateBoardPatch(input, underglow)
  const state = boardState(boardReport(text, defaults), patch)
  for (const symbol of Object.keys(patch)) {
    const reason = state.reason(fields.get(symbol)!)
    if (reason) throw new Error(reason + '.')
  }
  const checkSleep = ['CONFIG_ZMK_SLEEP', 'CONFIG_ZMK_IDLE_TIMEOUT', 'CONFIG_ZMK_IDLE_SLEEP_TIMEOUT']
    .some(symbol => symbol in patch)
  for (const target of state.targets) {
    if (checkSleep && target.CONFIG_ZMK_SLEEP && target.CONFIG_ZMK_IDLE_SLEEP_TIMEOUT < target.CONFIG_ZMK_IDLE_TIMEOUT) {
      throw new Error('Sleep timeout must be at least the idle timeout.')
    }
    const brightness = patch.CONFIG_ZMK_RGB_UNDERGLOW_BRT_START
    if (brightness !== undefined && (brightness < (target.CONFIG_ZMK_RGB_UNDERGLOW_BRT_MIN ?? 0) ||
        brightness > (target.CONFIG_ZMK_RGB_UNDERGLOW_BRT_MAX ?? 100))) {
      throw new Error('Startup brightness is outside the configured RGB range.')
    }
  }

  const parts = text.split(/(\r\n?|\n)/)
  const diff: string[] = []
  const last = new Map<string, number>()
  for (let i = 0; i < parts.length; i += 2) {
    const line = parse(parts[i])
    if (!line) continue
    last.set(line.symbol, i)
    // An active timeout assignment with sleep off produces a Kconfig warning.
    if (patch.CONFIG_ZMK_SLEEP === false && line.symbol === 'CONFIG_ZMK_IDLE_SLEEP_TIMEOUT' && line.match) {
      diff.push('- ' + parts[i], '+ # ' + parts[i])
      parts[i] = '# ' + parts[i]
    }
  }
  const added: string[] = []
  for (const [symbol, value] of Object.entries(patch)) {
    const encoded = typeof value === 'boolean' ? value ? 'y' : 'n' : JSON.stringify(value)
    const index = last.get(symbol)
    if (index === undefined) {
      added.push(symbol + '=' + encoded)
      continue
    }
    const { match, value: current } = parse(parts[index])!
    if (current === value) continue
    const next = match ? match[1] + encoded + match[4] : symbol + '=' + encoded
    diff.push('- ' + parts[index], '+ ' + next)
    parts[index] = next
  }
  const eol = parts[1] ?? '\n'
  const terminated = !text || /[\r\n]$/.test(text)
  const suffix = added.length ? (terminated ? '' : eol) + added.join(eol) + (terminated ? eol : '') : ''
  return { content: parts.join('') + suffix, diff: [...diff, ...added.map(line => '+ ' + line)] }
}
