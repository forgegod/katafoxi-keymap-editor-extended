import type { KeyBindingNode, ParsedKeymap } from './types.js'
import { unicodeGlyph } from './unicode.js'
import { studioParameterLegend, studioParameterSet, studioUnicodePair, type StudioParameterValue, type StudioRpcSelection } from './studio-rpc-session.js'
import {
  behaviorKeycapRole,
  isCompactKeycapLegend,
  isCompactModifierChord,
  isHoldTapBinding,
  keycapLegend
} from './compose.js'

/** Binding tree used only for keycap size / compactness. */
export interface KeycapNode {
  value?: string | number
  source?: Record<string, unknown> | null
  params?: KeycapNode[]
}

function keycapNodeLegend(node: KeycapNode | undefined): string {
  if (!node) return ''
  return keycapLegend(
    (node.source?.code ?? node.value) as string | number | undefined,
    node.source?.symbol as string | undefined
  )
}

function isCompactChord(node: KeycapNode | undefined): boolean {
  if (!node) return false
  const kids = node.params ?? []
  if (kids.length !== 1) return false
  const inner = kids[0]
  if ((inner.params ?? []).length > 0) return false
  return isCompactModifierChord(
    String(node.source?.code ?? node.value ?? ''),
    keycapNodeLegend(inner)
  )
}

/** Single glyph or `L1` — the large cap. A chord stays at the normal size. */
export function isSimple(normalized: KeycapNode): boolean {
  const params = normalized.params ?? []
  const [first] = params
  if (params.length !== 1) return false
  if ((first?.params ?? []).length > 0) return false
  return isCompactKeycapLegend(keycapNodeLegend(first))
}

function sideIsCompact(node: KeycapNode | undefined): boolean {
  if (!node) return false
  if (isCompactChord(node)) return true
  if ((node.params ?? []).length > 0) return false
  return isCompactKeycapLegend(keycapNodeLegend(node))
}

/** Hold-tap with two short legends — keep in-row, do not shrink the key. */
export function isCompactHoldTap(normalized: KeycapNode): boolean {
  const params = normalized.params ?? []
  if (!isHoldTapBinding(normalized)) return false
  if (params.length !== 2) return false
  return sideIsCompact(params[0]) && sideIsCompact(params[1])
}

export function isComplex(
  normalized: KeycapNode,
  behaviourParams: unknown[]
): boolean {
  if (isCompactHoldTap(normalized)) return false
  const params = normalized.params ?? []
  if (
    behaviorKeycapRole(normalized.value, {
      paramCount: params.length
    }) === 'center'
  ) {
    return String(normalized.value ?? '').length > 4
  }
  const [first] = params
  const symbol = keycapNodeLegend(first)
  // A leftover word (`PG_UP`) shrinks. A short legend that already has a glyph (`SCRL⬇`) does not.
  const isLongSymbol = symbol.length > 4 && /^[\u0000-\u007F]*$/.test(symbol)
  const isMultiParam = behaviourParams.length > 1
  const isNestedParam = (first?.params ?? []).length > 0 && !isCompactChord(first)

  return isLongSymbol || isMultiParam || isNestedParam
}

// Display cues only. Behavior IDs and write authorization come from the session.
const studioCues = new Map([
  ['momentarylayer', 'mo'], ['tolayer', 'to'], ['togglelayer', 'tog'], ['stickylayer', 'sl'],
  ['stickykey', 'sk'], ['keytoggle', 'kt'], ['togglekey', 'kt']
])

/** Display-only projection for the shared host composer and raw legend rows. */
export function studioBoardKeymap(
  keymap: ParsedKeymap, studio: StudioRpcSelection['studio'], unicodeId?: number
): ParsedKeymap {
  const behaviors = new Map(studio.behaviors.map(item => [item.id, item]))
  const badge = (value: string): KeyBindingNode => ({ value, params: [] })
  function project(node: KeyBindingNode): KeyBindingNode {
    const behaviorId = Number(node.value)
    const details = behaviors.get(behaviorId)
    if (!details) return badge(`ID ${behaviorId}`)
    const [param1, param2] = node.params.map(cell => Number(cell.value))
    const pair = studioUnicodePair(details, { behaviorId, param1, param2 }, unicodeId)
    if (pair) return badge(pair[1] ? `${unicodeGlyph(pair[0])} ${unicodeGlyph(pair[1])}` : unicodeGlyph(pair[0]))

    const name = details.displayName.trim() || `ID ${behaviorId}`
    const set = studioParameterSet(details, param1, param2, studio.layerIds)
    if (!set && (param1 || param2)) return badge(`${name} ${param1} ${param2}`)
    if (set) {
      const label = (options: StudioParameterValue[], value: number) =>
        studioParameterLegend(options, value, studio.layerIds, keymap.layer_names ?? [])
      const first = label(set.param1, param1)
      const second = label(set.param2, param2)
      if (second.hid && (first.hid || first.layer)) {
        // A bare ampersand invokes the composer's unnamed hold-tap shape
        // without assigning a Devicetree alias to this firmware behavior.
        const hold = first.layer && /^L?\d+$/i.test(first.label) ? 'Layer ' + first.label : first.label
        return { value: '&', params: [badge(hold), badge(second.label)] }
      }
      const visible = [first, second].filter(item => item.label)
      const token = name.toLowerCase().replace(/[& _-]/g, '')
      const cue = studioCues.get(token) ?? (/^(mo|to|tog|sl|sk|kt)$/.test(token) ? token : '')
      if (cue && visible.length === 1) return badge(`${cue} ${visible[0].label}`)
      if (visible.length === 1 && visible[0].hid) {
        // A raw tap without a behavior token lets composeLayerRows resolve host columns.
        return { value: '', params: [badge(visible[0].label)] }
      }
      if (visible.length) return badge(visible.map(item => item.label).join(' '))
    }
    if (/^&?trans(parent)?$/i.test(name)) return badge('▽')
    if (/^&?none$/i.test(name)) return badge('✕')
    return badge(name)
  }
  return { ...keymap, layers: keymap.layers.map(layer => layer.map(project)) }
}
