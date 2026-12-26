import type { HostLanguageId } from './host-languages.js'
import type { HostLayout } from './host-layout.js'
import { windowsDeadKey } from './klc-dead.js'
import {
  MACOS_KEYS, MACOS_SERVICE_KEYS, capsMap, cleanKeyboardName, controlMap, type MacKeyMap
} from './macos-keys.js'

function escapeXml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replace(/[\x01-\x1f\x7f-\x9f\u2028]/g, ch =>
      `&#x${ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')};`)
}

// Stable negative Unicode keyboard ID (TN2056, group 126).
function keyboardId(name: string): number {
  let id = 0
  for (const char of name) id = (id * 31 + char.codePointAt(0)!) % 32767
  return -(id + 1)
}

export function macOsLayoutName(profile: string, language?: HostLanguageId): string {
  const name = cleanKeyboardName(profile)
  const prefix = language ? `${language.toUpperCase()} · ` : ''
  return name.startsWith(prefix) ? name : cleanKeyboardName(prefix + name)
}

function directMap(layout: HostLayout, level: number, warnings: Set<string>): MacKeyMap {
  const values: MacKeyMap = new Map()
  MACOS_KEYS.forEach((zmk, code) => {
    if (!zmk) return
    const levels = layout.byZmk.get(zmk)
    const sym = levels?.keysyms[level]
    if (!levels || !sym || sym === 'NoSymbol') {
      if (zmk === 'SPACE') values.set(code, ' ')
      else if (zmk === 'ENTER') values.set(code, '\r')
      else if (levels) values.set(code, '')
      return
    }
    let glyph = sym === 'Return' ? '\r' : levels.glyphs[level]
    if (sym.startsWith('dead_')) {
      const accent = windowsDeadKey(sym)
      if (accent) glyph = String.fromCodePoint(accent.id)
      warnings.add('Dead keys export as literal marks only. Accent composition is unavailable.')
    }
    if ((!glyph && sym !== 'VoidSymbol') ||
        [...glyph].length > 1 || /[\x00\ud800-\udfff\ufffe\uffff]/u.test(glyph)) {
      warnings.add(`Unsupported output on ${zmk} at level ${level + 1} was left blank.`)
      glyph = ''
    }
    values.set(code, glyph)
  })
  return values
}

/** Direct outputs only. Explicitly identify any lossy XKB projections in the file and UI. */
export function hostLayoutToKeylayout(
  layout: HostLayout,
  options: { name: string; language?: HostLanguageId; warnings?: string[] }
): string {
  const name = macOsLayoutName(options.name, options.language)
  const warnings = new Set<string>()
  const [base, shift, option, both] = [0, 1, 2, 3].map(level => directMap(layout, level, warnings))
  // Shift already produces the shifted symbol with or without Caps Lock.
  const layers: [string[], MacKeyMap][] = [
    [[''], base],
    [['anyShift', 'anyShift caps'], shift],
    [['anyOption'], option],
    [['anyShift anyOption', 'anyShift anyOption caps'], both],
    [['caps'], capsMap(base, shift)],
    [['anyOption caps'], capsMap(option, both)],
    [['anyControl anyShift? anyOption?', 'anyControl anyShift? anyOption? caps'], controlMap(base)]
  ]
  const selectors = layers.map(([keys], index) => {
    const modifiers = keys.map(key => `<modifier keys="${(key + ' command?').trim()}"/>`)
    return `    <keyMapSelect mapIndex="${index}">${modifiers.join('')}</keyMapSelect>`
  })
  const maps = layers.map(([, values], index) => {
    const rows = [...values, ...MACOS_SERVICE_KEYS].sort(([a], [b]) => a - b)
    return [
      `    <keyMap index="${index}">`,
      ...rows.map(([code, glyph]) => `      <key code="${code}" output="${escapeXml(glyph)}"/>`),
      '    </keyMap>'
    ].join('\n')
  })
  options.warnings?.push(...warnings)
  return [
    '<?xml version="1.1" encoding="UTF-8"?>',
    '<!DOCTYPE keyboard SYSTEM "file://localhost/System/Library/DTDs/KeyboardLayout.dtd">',
    ...Array.from(warnings, warning => `<!-- ${warning} -->`),
    `<keyboard group="126" id="${keyboardId(name)}" name="${escapeXml(name)}" maxout="2">`,
    '  <layouts><layout first="0" last="255" modifiers="common" mapSet="main"/></layouts>',
    '  <modifierMap id="common" defaultIndex="0">',
    ...selectors,
    '  </modifierMap>',
    '  <keyMapSet id="main">',
    ...maps,
    '  </keyMapSet>',
    '</keyboard>', ''
  ].join('\n')
}
