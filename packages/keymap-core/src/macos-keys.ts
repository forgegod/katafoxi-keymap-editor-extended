import { hostLayoutKeyByZmk } from './host-key-id.js'
import { isLetterCasePair } from './letter-case.js'

// Carbon Events.h kVK_ANSI_* and kVK_ISO_Section, in virtual key order.
// 0x0a is the extra ISO key, distinct from ANSI Grave (0x32).
export const MACOS_KEYS = [
  'A', 'S', 'D', 'F', 'H', 'G', 'Z', 'X', 'C', 'V', 'NON_US_BSLH', 'B',
  'Q', 'W', 'E', 'R', 'Y', 'T', 'N1', 'N2', 'N3', 'N4', 'N6', 'N5', 'EQUAL', 'N9',
  'N7', 'MINUS', 'N8', 'N0', 'RBKT', 'O', 'U', 'LBKT', 'I', 'P', 'ENTER', 'L',
  'J', 'SQT', 'K', 'SEMI', 'BSLH', 'COMMA', 'SLASH', 'N', 'M', 'DOT',
  undefined, 'SPACE', 'GRAVE'
] as const

export function macOsKeyCode(zmk: string): number | undefined {
  const name = hostLayoutKeyByZmk(zmk)?.zmk
  const code = MACOS_KEYS.findIndex(key => key === name)
  return name && code >= 0 ? code : undefined
}

export function macOsKeyByCode(code: number) {
  const zmk = MACOS_KEYS[code]
  return zmk ? hostLayoutKeyByZmk(zmk) : undefined
}

// Non-editable Apple virtual keys. Keep these out of the four-level host table.
export const MACOS_SERVICE_KEYS: ReadonlyMap<number, string> = new Map<number, string>([
  [48, '\t'], [51, '\b'], [52, '\x03'], [53, '\x1b'],
  // Keypad, including legacy arrow positions, Clear and Enter.
  [65, '.'], [66, '\x1d'], [67, '*'], [69, '+'], [70, '\x1c'], [71, '\x1b'],
  [72, '\x1f'], [75, '/'], [76, '\x03'], [77, '\x1e'], [78, '-'], [81, '='],
  [82, '0'], [83, '1'], [84, '2'], [85, '3'], [86, '4'], [87, '5'], [88, '6'],
  [89, '7'], [91, '8'], [92, '9'],
  // Function keys (including F17–F20).
  ...[64, 79, 80, 90, 96, 97, 98, 99, 100, 101, 102, 103, 104, 105, 106, 107,
    108, 109, 110, 111, 112, 113, 118, 120, 122].map(code => [code, '\x10'] as const),
  // Help, Home, Page Up, Forward Delete, End, Page Down, Left, Right, Down, Up.
  [114, '\x05'], [115, '\x01'], [116, '\x0b'], [117, '\x7f'], [119, '\x04'],
  [121, '\x0c'], [123, '\x1c'], [124, '\x1d'], [125, '\x1f'], [126, '\x1e']
])

export type MacKeyMap = Map<number, string>

export function capsMap(base: MacKeyMap, shift: MacKeyMap): MacKeyMap {
  const result = new Map(base)
  for (const [code, lower] of base) {
    const upper = shift.get(code)
    // The file itself has no locale. Recognize dotted/dotless pairs by their glyphs.
    const language = lower === 'ı' || upper === 'İ' ? 'tr' : undefined
    if (upper && isLetterCasePair(lower, upper, language)) result.set(code, upper)
  }
  return result
}

// ANSI positions keep terminal controls available even on non-Latin layouts.
export function controlMap(base: MacKeyMap): MacKeyMap {
  const result = new Map(base)
  MACOS_KEYS.forEach((zmk, code) => {
    if (zmk?.length === 1) result.set(code, String.fromCharCode(zmk.charCodeAt(0) - 64))
  })
  result.set(33, '\x1b') // [
  result.set(42, '\x1c') // backslash
  result.set(30, '\x1d') // ]
  result.set(27, '\x1f') // -
  return result
}

export function cleanKeyboardName(value: string): string {
  const text = value.replace(/[\x00-\x1f\x7f-\x9f\ud800-\udfff\ufffe\uffff]/gu, ' ').replace(/\s+/g, ' ').trim()
  return [...text].slice(0, 64).join('').trim() || 'macOS layout'
}
