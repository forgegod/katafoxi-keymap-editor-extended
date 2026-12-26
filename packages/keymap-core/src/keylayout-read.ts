import { SaxesParser } from 'saxes'
import { hostLayoutFromKeysyms, type HostLayout } from './host-layout.js'
import {
  MACOS_SERVICE_KEYS, capsMap, cleanKeyboardName, controlMap, macOsKeyByCode, type MacKeyMap
} from './macos-keys.js'
import { glyphToKeysym } from './xkb-keysyms.js'

interface Element {
  name: string
  attrs: Record<string, string>
  children: Element[]
}

function unsupported(detail: string): never {
  throw new Error(`Unsupported .keylayout feature: ${detail}`)
}

// Apple TN2056. Never resolve DTDs or expand custom entities. Check for
// stateful constructs throughout the document before reading any maps.
function readXml(text: string): Element {
  if (text.length > 2_000_000) unsupported('file larger than 2 million characters')
  const root: Element = { name: '', attrs: {}, children: [] }
  const stack = [root]
  const parser = new SaxesParser({ xmlns: false as const, defaultXMLVersion: '1.1' })
  parser.on('doctype', value => {
    if (!/^\s*keyboard(?:\s+(?:SYSTEM|PUBLIC\s+"")\s+(["'])[^"'\[\]]*KeyboardLayout\.dtd\1)?\s*$/.test(value)) {
      unsupported('custom DTD or entity declaration')
    }
  })
  parser.on('opentag', tag => {
    if (/^(actions?|terminators?|when|state|deadKey)$/i.test(tag.name)) {
      unsupported(`dead-key state machine <${tag.name}>`)
    }
    for (const attr of Object.keys(tag.attributes)) {
      if (/^(action|state|next|terminator)$/i.test(attr)) unsupported(`dead-key ${attr} attribute`)
    }
    if (stack.length > 6) unsupported('nested elements')
    const node = { name: tag.name, attrs: tag.attributes, children: [] }
    stack.at(-1)!.children.push(node)
    stack.push(node)
  })
  parser.on('closetag', () => { stack.pop() })
  parser.on('text', value => { if (value.trim()) unsupported('text outside attributes') })
  parser.on('cdata', () => unsupported('CDATA'))
  parser.write(text).close()
  return root.children[0]
}

function check(node: Element, attrs: string[], children: string[] = []) {
  for (const attr of Object.keys(node.attrs)) {
    if (!attrs.includes(attr)) unsupported(`<${node.name}> attribute ${attr}`)
  }
  for (const child of node.children) {
    if (!children.includes(child.name)) unsupported(`<${child.name}> in <${node.name}>`)
  }
}

function single(node: Element, name: string): Element {
  const match = node.children.filter(child => child.name === name)
  if (match.length !== 1) unsupported(`expected one <${name}>`)
  return match[0]
}

function decimal(value: string, field: string): number {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error(`Invalid .keylayout ${field}`)
  }
  return Number(value)
}

const SHIFT = 1
const OPTION = 2
const CAPS = 4
const CONTROL = 8

function modifierIndexes(map: Element, warnings: Set<string>) {
  check(map, ['id', 'defaultIndex'], ['keyMapSelect'])
  const fallback = decimal(map.attrs.defaultIndex, 'defaultIndex')
  const indexes = new Map<number, number>()
  const selected = new Set<number>()
  for (const select of map.children) {
    check(select, ['mapIndex'], ['modifier'])
    const index = decimal(select.attrs.mapIndex, 'mapIndex')
    if (!select.children.length) unsupported('empty keyMapSelect')
    for (const modifier of select.children) {
      check(modifier, ['keys'])
      if (modifier.attrs.keys == null) unsupported('missing modifier keys')
      const tokens = modifier.attrs.keys.split(/\s+/).filter(Boolean)
      const control = tokens.includes('anyControl') || tokens.includes('control')
      let level = 0
      let optional = 0
      for (const token of tokens) {
        if (token === 'command?') continue
        const name = token.replace(/\?$/, '')
        if (name === 'option' || name === 'shift' || name === 'control') {
          warnings.add('Left-only modifier selectors apply to both sides in the preview and export.')
        }
        const bit = name === 'anyShift' || name === 'shift' ? SHIFT
          : name === 'anyOption' || name === 'option' ? OPTION
          : name === 'caps' ? CAPS
          : name === 'control' || name === 'anyControl' ? CONTROL : 0
        if (!bit || ((level | optional) & bit)) unsupported(`modifier ${token}`)
        if (token.endsWith('?')) {
          if (!control && bit !== CAPS && bit !== CONTROL) unsupported(`modifier ${token}`)
          optional |= bit
        } else level |= bit
      }
      // Older files use optional Caps and Control. Count every covered combination
      // for ambiguity checks, but validate only explicitly requested derived maps.
      for (let mask = 0; mask <= optional; mask++) {
        if ((mask & optional) !== mask) continue
        if (selected.has(level | mask)) unsupported('ambiguous modifier combination')
        selected.add(level | mask)
      }
      indexes.set(level, index)
    }
  }
  if (!indexes.size) unsupported('empty modifier map')
  for (let level = 0; level < 4; level++) {
    if (!indexes.has(level)) indexes.set(level, fallback)
  }
  return indexes
}

function readMap(map: Element): MacKeyMap {
  const values: MacKeyMap = new Map()
  const seen = new Set<number>()
  for (const key of map.children) {
    check(key, ['code', 'output'])
    const code = decimal(key.attrs.code, 'virtual key code')
    const output = key.attrs.output
    if (seen.has(code)) unsupported(`duplicate code ${code}`)
    seen.add(code)
    if (MACOS_SERVICE_KEYS.has(code)) {
      if (output !== MACOS_SERVICE_KEYS.get(code)) unsupported(`non-standard service or keypad output at code ${code}`)
      continue
    }
    if (!macOsKeyByCode(code)) unsupported(`virtual key code ${code}`)
    if (output == null || [...output].length > 1) unsupported(`expected one direct output at code ${code}`)
    values.set(code, output)
  }
  return values
}

// Only discard a derived map when exporting the editable levels can reproduce it.
function verifyDerived(level: number, actual: MacKeyMap, direct: MacKeyMap[]) {
  const option = level & OPTION
  const expected = level & CONTROL ? controlMap(direct[0])
    : level & SHIFT ? direct[option + SHIFT] : capsMap(direct[option], direct[option + SHIFT])
  for (const code of new Set([...actual.keys(), ...expected.keys()])) {
    if (actual.get(code) !== expected.get(code)) {
      unsupported(`non-standard ${level & CONTROL ? 'Control' : 'Caps Lock'} map at code ${code}`)
    }
  }
}

/** A single hardware map set with direct, single-code-point outputs only. */
export function parseKeylayout(source: string | Uint8Array): {
  name: string
  layout: HostLayout
  warnings: string[]
} {
  const warnings = new Set<string>()
  if (typeof source !== 'string' && source.byteLength > 4_000_000) unsupported('file larger than 4 million bytes')
  const encoding = source[0] === 0xff && source[1] === 0xfe ? 'utf-16le'
    : source[0] === 0xfe && source[1] === 0xff ? 'utf-16be' : 'utf-8'
  const root = readXml(typeof source === 'string' ? source : new TextDecoder(encoding, { fatal: true }).decode(source))
  if (!root || root.name !== 'keyboard') throw new Error('Expected a .keylayout <keyboard> document')
  check(root, ['group', 'id', 'name', 'maxout'], ['layouts', 'modifierMap', 'keyMapSet'])
  const layouts = single(root, 'layouts')
  check(layouts, [], ['layout'])
  const modifiers = single(root, 'modifierMap')
  const set = single(root, 'keyMapSet')
  check(set, ['id'], ['keyMap'])
  if (!layouts.children.length || !modifiers.attrs.id || !set.attrs.id) unsupported('missing layout mapping')
  for (const layout of layouts.children) {
    check(layout, ['first', 'last', 'modifiers', 'mapSet'])
    if (decimal(layout.attrs.first, 'first') > decimal(layout.attrs.last, 'last')) {
      throw new Error('Invalid .keylayout hardware range')
    }
    if (layout.attrs.modifiers !== modifiers.attrs.id || layout.attrs.mapSet !== set.attrs.id) {
      unsupported('unresolved hardware map')
    }
  }
  const indexes = modifierIndexes(modifiers, warnings)
  const referenced = new Set(indexes.values())
  const maps = new Map<number, MacKeyMap>()
  for (const map of set.children) {
    check(map, ['index'], ['key'])
    const index = decimal(map.attrs.index, 'keyMap index')
    if (!referenced.has(index) || maps.has(index)) unsupported(`extra or duplicate keyMap ${index}`)
    maps.set(index, readMap(map))
  }
  if (maps.size !== referenced.size) unsupported('missing keyMap')
  const direct = [0, 1, 2, 3].map(level => maps.get(indexes.get(level)!)!)
  for (const [level, index] of indexes) {
    if (level & (CAPS | CONTROL)) verifyDerived(level, maps.get(index)!, direct)
  }
  const codes = new Set(direct.flatMap(map => [...map.keys()]))
  if (!codes.size) unsupported('empty key map')
  const name = cleanKeyboardName(root.attrs.name ?? '')
  const entries = Array.from(codes, code => {
    const levels = direct.map(map => {
      const output = map.get(code) ?? ''
      if (output === '\r') return 'Return'
      const result = glyphToKeysym(output)
      if (!result.ok) unsupported(`output at code ${code}`)
      return result.keysym
    })
    return [macOsKeyByCode(code)!.zmk, levels] as const
  })
  return { name, layout: hostLayoutFromKeysyms(`keylayout:${name}`, entries), warnings: [...warnings] }
}
