import { getBehaviorCatalog, getKeycodeCatalog } from './catalog.js'
import { primarySystemLayoutId } from './host-layout-catalog.js'
import { hostKeyByZmk } from './host-key-id.js'
import { hostDisplayLevels } from './host-layout.js'
import { hostLevels } from './host-layout-registry.js'
import {
  compactBehaviorLegend, formatHoldBadge, formatKeycapFace, isHoldTapBinding,
  keycapFace, keycapLegend, multilangKeycapLines, resolveBinding
} from './compose.js'
import { usShiftBaseCode } from './keycode-labels.js'
import { isModifierWrapCode, modifierHoldForWrap, modifierHoldLegend, readModifierChain } from './modifiers.js'
import { encodeKeyBinding, parseKeyBinding } from './keymap.js'
import type { HostLanguageId } from './host-languages.js'
import type { HostLegendView, KeyBindingNode, LayoutKey, ParsedKeymap } from './types.js'

// Physical dimensions in PDF points. Preview and output use the same top-left coordinate system.
export const printPapers = {
  a4: { label: 'A4 Landscape', width: 841.89, height: 595.28 },
  a3: { label: 'A3 Landscape', width: 1190.55, height: 841.89 },
  letter: { label: 'US Letter Landscape', width: 792, height: 612 },
  tabloid: { label: 'US Tabloid (11×17)', width: 1224, height: 792 }
}
export interface PrintOptions {
  paper: keyof typeof printPapers
  layers: number[]
  skipEmpty: boolean
  languages: HostLanguageId[]
  appendix?: { behaviors: boolean, combos: boolean, macros: boolean }
}
export interface PrintSource {
  name: string
  layout: LayoutKey[]
  keymap: ParsedKeymap
  host: HostLegendView
  studio?: { captured: string, dirty?: boolean }
}

export function skippableLayer(keymap: ParsedKeymap, index: number, studio = false) {
  const transparent = (node: KeyBindingNode) => node.value === (studio ? '▽' : '&trans')
  return index !== 0 && keymap.layers[index].every(transparent) &&
    (studio || (keymap.sensorBindings?.[index] ?? []).every(transparent))
}

// Use equivalents available in the embedded font for navigation and media keys.
const printSymbols: Record<string, string> = {
  '🔉': 'Vol−', '🔊': 'Vol+', '🔇': 'Mute',
  '⏴': '←', '⏵': '→', '⏶': '↑', '⏷': '↓', '⮐': '↵', '⏸': 'Ⅱ'
}

function shortcutGlyph(layoutId: string, code: string, shifted: boolean) {
  const levels = hostDisplayLevels(hostLevels(layoutId, code))
  if (!levels?.[0].text) return
  const base = levels[0].text
  if (shifted) return levels[1].text || base.toUpperCase() || undefined
  // Keep the Latin keycap for Ctrl/Alt/GUI shortcuts on non-Latin alphabets.
  if (/^\p{L}$/u.test(base) && !/^\p{Script=Latin}$/u.test(base)) return
  return /^[a-z]$/i.test(base) ? base.toUpperCase() : base
}

function tapLegend(node: KeyBindingNode) {
  const { tap, hold } = resolveBinding(node)
  let root = node.params[isHoldTapBinding(node) ? 1 : 0]
  // Studio may supply the entire chord as a single HID label.
  const raw = String(root?.value ?? node.value)
  if (!root?.params.length && raw.endsWith(')') && isModifierWrapCode(raw.split('(', 1)[0])) {
    root = parseKeyBinding('&kp ' + raw).params[0]
  } else if (!tap) return
  const { wraps, terminal } = readModifierChain(root, 'source')
  if (!terminal) return
  const code = String(terminal.value)
  const modifiers = wraps.map(wrap => modifierHoldForWrap(wrap)!)
  const prefix = modifiers.map(modifierHoldLegend).join('')
  const alias = usShiftBaseCode(code)
  // Service keys such as Space keep their visible catalog symbols.
  const physical = alias || prefix ? hostKeyByZmk(alias ?? code) : undefined
  const shifted = !!alias || modifiers.some(mod => mod.role === 'shift')
  const definition = getKeycodeCatalog().byCode[code]
  const fallback = keycapLegend(code, definition?.symbol)
  return (layoutId: string | undefined, first: boolean) => {
    const mapped = layoutId && physical?.scan != null ? shortcutGlyph(layoutId, physical.zmk, shifted) : undefined
    if (!mapped && !definition && fallback === code) return
    const glyph = mapped ?? printSymbols[fallback] ?? fallback
    return prefix + glyph + (first && hold ? ' ' + formatHoldBadge(hold) : '')
  }
}

// Keep command arguments and layer targets out of the host character lookup.
function commandLegend(node: KeyBindingNode, encoded: string) {
  if (!node.params.length || isHoldTapBinding(node)) return
  const compact = compactBehaviorLegend(node)
  if (compact) return compact
  const kind = getBehaviorCatalog().byCode[node.value]?.params?.[0]
  if (kind === 'command') {
    const args = encodeKeyBinding({ value: '', params: node.params })
    return node.value === '&rgb_ug' ? args.replace(/^RGB_/, '') : args
  }
  if (kind === 'layer' || node.params.length > 1) return encoded
  // resolveBinding assumes the first argument is a tap for unknown behaviors.
  // Only declared keycode parameters and Studio's bare HID taps can use it here.
  if (kind !== 'code' && node.value !== '') return '—'
}

export function printKeyRows(node: KeyBindingNode, host: HostLegendView, languages: HostLanguageId[], studio: boolean) {
  const encoded = encodeKeyBinding(node)
  const firmware = studio ? encoded : encoded.replace(/^&kp /, '')
  const rows = [{ tag: 'FW', text: firmware }]
  if (!languages.length) return rows
  const selected = [...new Set(languages)].slice(0, 3)
  const command = commandLegend(node, encoded)
  if (command) return [...rows, ...selected.map(id => ({ tag: id.toUpperCase(), text: command }))]
  // Compose in print order so the hold badge is on the first selected language,
  // even when the editor's first column has been left out of the PDF.
  const columns = selected.flatMap(language => {
    const column = host.columns.find(item => item.language === language)
    if (column) return [column]
    const layoutId = primarySystemLayoutId(language)
    return layoutId ? [{ language, layoutId, visible: true, altGr: true, altGrShift: true }] : []
  })
  const lines = multilangKeycapLines(node, { ...host, columns })
  const tap = lines ? undefined : tapLegend(node)
  for (const language of selected) {
    const line = lines?.find(item => item.language === language)
    const text = line ? formatKeycapFace(keycapFace(line.legend))
      : tap?.(columns.find(column => column.language === language)?.layoutId, language === selected[0])
    rows.push({ tag: language.toUpperCase(), text: text?.replaceAll('⎇', '⌥') || '—' })
  }
  return rows
}

function references(km: ParsedKeymap, options: NonNullable<PrintOptions['appendix']>) {
  const rows: string[][] = []
  if (options.behaviors) {
    for (const h of km.holdTaps ?? []) {
      rows.push(['Hold-tap ' + h.code, [h.flavor, ...(h.bindings ?? [])].filter(Boolean).join(' · '),
        [h.tappingTermMs != null && h.tappingTermMs + ' ms term', h.quickTapMs != null && h.quickTapMs + ' ms quick tap',
          h.requirePriorIdleMs != null && h.requirePriorIdleMs + ' ms idle'].filter(Boolean).join(' · ')])
    }
    for (const b of km.behaviorDefinitions ?? []) {
      if (b.compatible === 'zmk,behavior-mod-morph') {
        rows.push(['Mod-morph ' + b.code, Object.entries(b.properties).map(([k, v]) => k + '=' + v).join(' · '), b.bindings.join(' → ')])
      }
    }
  }
  if (options.combos) {
    for (const c of km.combos ?? []) {
      const keys = c.keyPositions.map(index => '#' + index).join(' + ')
      const scope = c.layers?.map(i => 'L' + i).join(', ') || 'All layers'
      rows.push(['Combo ' + c.id, keys + ' · ' + scope, encodeKeyBinding(c.binding) +
        (c.timeoutMs != null ? ' · ' + c.timeoutMs + ' ms' : '')])
    }
  }
  if (options.macros) {
    for (const m of km.macros ?? []) {
      const body = m.steps.map(step => step.kind === 'behavior' ? step.binding : [step.control, ...step.values].join(' '))
      rows.push(['Macro ' + m.code, m.arity + ' parameters', body.join(' · ') || 'Body unavailable'])
    }
  }
  return rows
}

function geometry(layout: LayoutKey[]) {
  const xs: number[] = [], ys: number[] = []
  const keys = layout.flatMap((key, index) => {
    if (key.absent) return []
    const width = key.u ?? key.w ?? 1, height = key.h ?? 1
    const angle = key.r ?? 0, radians = angle * Math.PI / 180
    const cos = Math.cos(radians), sin = Math.sin(radians)
    const rx = key.rx ?? key.x, ry = key.ry ?? key.y
    const x = rx + (key.x - rx) * cos - (key.y - ry) * sin
    const y = ry + (key.x - rx) * sin + (key.y - ry) * cos
    for (const dx of [0, width]) for (const dy of [0, height]) {
      xs.push(x + dx * cos - dy * sin)
      ys.push(y + dx * sin + dy * cos)
    }
    return [{ x, y, angle, width, height, index }]
  })
  if (!keys.length) throw new Error('No physical keys to print.')
  const left = Math.min(...xs), top = Math.min(...ys)
  return { keys, left, top, width: Math.max(...xs) - left, height: Math.max(...ys) - top }
}

interface PrintText { x: number, y: number, size: number, text: string, accent: boolean }
export interface PrintGroup {
  keyIndex?: number
  keyRows?: { tag: string, text: string }[]
  x: number, y: number, angle: number, width: number, height: number, texts: PrintText[]
}
export interface PrintPage { title: string, groups: PrintGroup[] }
export interface PrintFont { advance: (char: string) => number | undefined }

export function planKeymapPrint(source: PrintSource, options: PrintOptions, font: PrintFont) {
  const { keymap, layout, host, studio } = source
  const { width, height, label } = printPapers[options.paper]
  const board = geometry(layout)
  const pages: PrintPage[] = []
  const missing = new Set<string>()
  const languages = [...new Set(options.languages)].slice(0, 3)
  const pitch = Math.min((width - 56) / board.width, (height - 160) / board.height, 120)
  let minSize = Infinity
  const snapshot = studio ? 'Live Studio snapshot · no .keymap source available · ' + studio.captured +
    ' · Unsaved changes: ' + (studio.dirty == null ? 'unknown' : studio.dirty ? 'yes' : 'no') : ''
  function group(page: PrintPage, x = 0, y = 0, w = 0, h = 0, angle = 0): PrintGroup {
    const item = { x, y, angle, width: w, height: h, texts: [] }
    page.groups.push(item)
    return item
  }
  function printable(value: string) {
    return Array.from(value.replace(/[\r\n\t]/g, ' '), ch => {
      if (font.advance(ch) != null) return ch
      const code = 'U+' + ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')
      missing.add(code)
      return '[' + code + ']'
    }).join('')
  }
  const readableSize = 7
  const padding = .045
  const contentStart = .33
  // The first line shares space with its row tag. Continuations use the whole key.
  function wrapLegend(label: string, width: number, maxLines: number) {
    const chars = Array.from(printable(label))
    const lines: string[] = []
    while (lines.length + 1 < maxLines) {
      const available = width * (1 - padding - (lines.length ? padding : contentStart))
      let end = 0, split = 0, used = 0
      for (const ch of chars) {
        used += font.advance(ch)! * readableSize
        if (used > available) break
        end++
        if (ch === ' ' || ch === '_') split = end
      }
      if (!end || end === chars.length) break
      lines.push(chars.splice(0, split || end).join('').trimEnd())
      if (chars[0] === ' ') chars.shift()
    }
    return [...lines, chars.join('')]
  }
  function text(box: PrintGroup, value: string, x: number, y: number, size: number, available: number, accent = false) {
    const label = printable(value)
    const units = Array.from(label).reduce((sum, ch) => sum + font.advance(ch)!, 0)
    const fit = Math.min(size, available / (units || 1))
    box.texts.push({ x, y, size: fit, text: label, accent })
    return fit
  }
  keymap.layers.forEach((layer, index) => {
    if (!options.layers.includes(index) || (options.skipEmpty && skippableLayer(keymap, index, !!studio))) return
    const title = ('L' + index + '  ' + (keymap.layer_names?.[index] ?? '')).trim()
    const page: PrintPage = { title, groups: [] }
    pages.push(page)
    const left = (width - board.width * pitch) / 2
    const top = (height - board.height * pitch) / 2
    for (const key of board.keys) {
      const box = group(page, left + (key.x - board.left) * pitch, top + (key.y - board.top) * pitch,
        key.width * pitch * .94, key.height * pitch * .94, key.angle)
      const binding = layer[key.index]
      const rows = binding ? printKeyRows(binding, host, languages, !!studio) : [{ tag: 'FW', text: '—' }]
      box.keyIndex = key.index
      box.keyRows = rows
      // Reserve a line for every language before wrapping long bindings.
      let spare = Math.max(0, Math.floor(box.height * .8 / readableSize) - rows.length)
      const lines = rows.flatMap(row => {
        const parts = wrapLegend(row.text, box.width, spare + 1)
        spare -= parts.length - 1
        return parts.map((content, i) => ({ content, tag: i === 0 ? row.tag : '' }))
      })
      const step = box.height / lines.length
      const pad = box.width * padding
      const size = Math.min(16, step * .8, box.width * .22)
      lines.forEach(({ tag, content }, i) => {
        const y = step * (i + .5) + size * .32
        if (tag) minSize = Math.min(minSize, text(box, tag, box.width * .03, y, size, box.width * .27, true))
        const x = tag ? box.width * contentStart : pad
        minSize = Math.min(minSize, text(box, content, x, y, size, box.width - x - pad))
      })
    }
    if (!studio) {
      const encoders = keymap.sensorBindings?.[index] ?? []
      encoders.forEach((node, i) => {
        const w = (width - 56) / encoders.length
        const box = group(page, 28 + w * i, height - 66, w - 4, 27)
        const turns = node.params.length === 2 ? node.params.map((param, direction) =>
          (direction ? '↺ ' : '↻ ') + encodeKeyBinding({ value: '', params: [param] })).join('   ') : encodeKeyBinding(node)
        text(box, 'Encoder ' + (i + 1) + '    ' + turns, 8, 18, 11, w - 20)
      })
    }
  })

  const appendix = options.appendix
  if (!studio && appendix && (appendix.behaviors || appendix.combos || appendix.macros)) {
    const rows = references(keymap, appendix)
    const widths = [.24, .33, .43].map(f => (width - 56) * f)
    let page: PrintPage
    let y = 0
    function row(cells: string[], header = false) {
      let x = 28
      cells.forEach((cell, i) => {
        text(group(page, x, y, widths[i], 22), cell, 6, 15, 10, widths[i] - 12, header)
        x += widths[i]
      })
      y += 22
    }
    function nextPage() {
      page = { title: 'Reference Appendix', groups: [] }
      pages.push(page)
      y = 75
      row(['Item', 'Trigger / scope', 'Output / timing'], true)
    }
    nextPage()
    if (!rows.length) row(['No entries', 'No matching definitions', ''])
    for (const cells of rows) {
      const lines = cells.map((cell, i) => {
        const result = ['']
        let length = 0
        for (const ch of printable(cell)) {
          const advance = font.advance(ch)! * 10
          if (length + advance > widths[i] - 14) { result.push(''); length = 0 }
          result[result.length - 1] += ch
          length += advance
        }
        return result
      })
      for (let i = 0; i < Math.max(...lines.map(cell => cell.length)); i++) {
        if (y + 22 > height - 38) nextPage()
        row(lines.map(cell => cell[i] ?? ''))
      }
    }
  }
  pages.forEach((page, i) => {
    const header = group(page)
    text(header, source.name + '   ·   ' + page.title, 28, 35, 18, width - 210)
    text(header, 'Page ' + (i + 1) + ' of ' + pages.length, width - 138, 35, 12, 110, true)
    const tags = ['FW', ...languages.map(id => id.toUpperCase())].join(' + ')
    text(header, label + '   ·   ' + (snapshot || tags + '   ·   ' + board.keys.length + ' keys'), 28, 55, 11, width - 56, true)
    text(header, page.title === 'Reference Appendix' ? 'Reference tables · ' + (appendix?.macros ? 'Macro bodies included' : 'Macro bodies omitted')
      : tags + '   ·   ' + pitch.toFixed(1) + ' pt pitch   ·   ˬ Empty level   — Unavailable', 28, height - 18, 10, width - 56)
  })
  const dense = Number.isFinite(minSize) && (minSize < readableSize ||
    (languages.length === 3 && (options.paper === 'a4' || options.paper === 'letter')))
  return { pages, width, height, pitch, snapshot, dense, minSize, missing: [...missing] }
}
export type KeymapPrint = ReturnType<typeof planKeymapPrint>
