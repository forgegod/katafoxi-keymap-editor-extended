import { indentedAliasExpander, parseAliasBindingVersions } from './dts-keymap.js'
import { holdTapPresetFor, holdTapTimingFields } from './dts-behaviors.js'
import { encodeKeyBinding, normalizeParsedKeymap, parseKeyBinding, withHoldTapEdits, type EncodedKeymap } from './keymap.js'
import { behaviorDefinitionsFingerprint } from './behavior-definitions.js'
import { encodeMacroFingerprint } from './zmk-macros.js'
import { encodeHoldTapFingerprint } from './keymap-diff.js'
import type {
  KeyBindingNode,
  LayoutKey,
  ParsedKeymap,
  ZmkCombo,
  ZmkHoldTap,
  ZmkMacroDefinition
} from './types.js'

/** Shallow-clone each key so promote-absent edits do not mutate the load baseline. */
export function cloneLayout(layout: LayoutKey[] | null | undefined): LayoutKey[] | null {
  if (!layout) return null
  return layout.map(key => ({ ...key }))
}

/** Deep clone plain ParsedKeymap (value+params only). Never structuredClone reactive graphs. */
export function cloneSensorBinding(node: KeyBindingNode): KeyBindingNode {
  return {
    value: node.value,
    params: Array.isArray(node.params) ? node.params.map(cloneSensorBinding) : []
  }
}

function cloneMacro(definition: ZmkMacroDefinition): ZmkMacroDefinition {
  return {
    ...definition,
    steps: definition.steps.map(step =>
      step.kind === 'behavior' ? { ...step } : { ...step, values: [...step.values] }
    ),
    diagnostics: [...definition.diagnostics]
  }
}

export function cloneParsedKeymap(km: ParsedKeymap): ParsedKeymap {
  const cloneBinding = cloneSensorBinding
  const normalized = normalizeParsedKeymap(km)

  const out: ParsedKeymap = {
    layer_names: normalized.layer_names!,
    layers: normalized.layers.map(layer => layer.map(cloneBinding))
  }
  if (normalized.keyboard != null) out.keyboard = normalized.keyboard
  if (normalized.keymap != null) out.keymap = normalized.keymap
  if (normalized.layout != null) out.layout = normalized.layout
  // Keep explicit `combos: []` so Save can drop the DTS block (absent ≠ empty).
  if (normalized.combos !== undefined) {
    out.combos = normalized.combos.map(c => {
      const combo: ZmkCombo = {
        id: c.id,
        keyPositions: [...c.keyPositions],
        binding: cloneBinding(c.binding)
      }
      if (c.timeoutMs !== undefined) combo.timeoutMs = c.timeoutMs
      if (c.requirePriorIdleMs !== undefined) {
        combo.requirePriorIdleMs = c.requirePriorIdleMs
      }
      if (c.slowRelease) combo.slowRelease = true
      if (c.layers) combo.layers = [...c.layers]
      return combo
    })
  }
  if (normalized.conditionalLayers) {
    out.conditionalLayers = normalized.conditionalLayers.map(rule => ({
      id: rule.id,
      ifLayers: [...rule.ifLayers],
      thenLayer: rule.thenLayer
    }))
  }
  if (normalized.readOnlyHoldTapCodes) out.readOnlyHoldTapCodes = [...normalized.readOnlyHoldTapCodes]
  if (normalized.holdTaps) {
    out.holdTaps = normalized.holdTaps.map(holdTap => {
      const copy: ZmkHoldTap = { code: holdTap.code }
      if (holdTap.override) copy.override = true
      if (holdTap.nodeName) copy.nodeName = holdTap.nodeName
      if (holdTap.tappingTermMs != null) copy.tappingTermMs = holdTap.tappingTermMs
      if (holdTap.quickTapMs != null) copy.quickTapMs = holdTap.quickTapMs
      if (holdTap.requirePriorIdleMs != null) copy.requirePriorIdleMs = holdTap.requirePriorIdleMs
      if (holdTap.flavor) copy.flavor = holdTap.flavor
      if (holdTap.bindings) copy.bindings = [...holdTap.bindings]
      if (holdTap.params) copy.params = [...holdTap.params]
      return copy
    })
  }
  if (normalized.macros !== undefined) out.macros = normalized.macros.map(cloneMacro)
  if (normalized.behaviorDefinitions !== undefined) out.behaviorDefinitions = normalized.behaviorDefinitions.map(item => ({
    ...item, bindings: [...item.bindings], properties: Object.fromEntries(Object.entries(item.properties).map(([name, value]) => [name, Array.isArray(value) ? [...value] : value])), diagnostics: [...item.diagnostics]
  }))
  if (normalized.behaviorSourceFingerprint !== undefined) out.behaviorSourceFingerprint = normalized.behaviorSourceFingerprint
  if (normalized.macroSourceFingerprint != null) {
    out.macroSourceFingerprint = normalized.macroSourceFingerprint
  }
  if (normalized.sensorBindings) {
    out.sensorBindings = normalized.sensorBindings.map(row => row.map(cloneBinding))
  }
  if (normalized.rgbLayerRecipe === true) out.rgbLayerRecipe = true
  else if (normalized.rgbLayerRecipe === false) out.rgbLayerRecipe = false
  return out
}

// Replay only edits relative to the sent draft. The reload may have added
// definitions (e.g. a preset) or changed template-owned nodes independently.
function rebaseDefinitions<T extends { code: string }>(
  current: T[] | undefined, sent: T[] | undefined, published: T[] | undefined,
  fingerprint: (node: T) => string
): T[] | undefined {
  if (!current || (current.length === (sent?.length ?? 0) &&
    current.every((node, i) => node.code === sent![i].code && fingerprint(node) === fingerprint(sent![i])))) {
    return published?.slice()
  }
  const before = new Map(sent?.map(node => [node.code, node]))
  const result = new Map(published?.map(node => [node.code, node]))
  for (const node of current) {
    const old = before.get(node.code)
    if (!old || fingerprint(old) !== fingerprint(node)) result.set(node.code, node)
    before.delete(node.code)
  }
  for (const removed of before.keys()) result.delete(removed)
  return [...result.values()]
}

/** Pair a live draft or ordinary history entry with the newly accepted source. */
export function rebasePublishedDefinitions(
  current: ParsedKeymap, sent: ParsedKeymap, published: ParsedKeymap
): ParsedKeymap {
  const behaviorDefinitions = rebaseDefinitions(
    current.behaviorDefinitions, sent.behaviorDefinitions, published.behaviorDefinitions,
    node => behaviorDefinitionsFingerprint([node]))
  const holdTaps = rebaseDefinitions(current.holdTaps, sent.holdTaps, published.holdTaps, encodeHoldTapFingerprint)
  // Undoing the binding that installed a preset does not remove its newly
  // published definition. Keep the corresponding timing projection in sync.
  for (const node of published.holdTaps ?? []) {
    if (!node.override && behaviorDefinitions?.some(def => def.code === node.code) &&
      holdTaps && !holdTaps.some(item => item.code === node.code)) holdTaps.push(node)
  }
  // A preset first acquires its named definition on reload. Replay any
  // intervening timing edit against that definition, keeping its source ID.
  for (const [index, saved] of (behaviorDefinitions ?? []).entries()) {
    if (!holdTapPresetFor(saved.code) || sent.behaviorDefinitions?.some(node => node.code === saved.code)) continue
    const before = sent.holdTaps?.find(node => node.code === saved.code)
    const after = holdTaps?.find(node => node.code === saved.code)
    const loaded = published.holdTaps?.find(node => node.code === saved.code)
    if (!before || !after || !loaded || encodeHoldTapFingerprint(before) === encodeHoldTapFingerprint(after)) continue
    const timing = { ...loaded, tappingTermMs: after.tappingTermMs, flavor: after.flavor,
      quickTapMs: after.quickTapMs, requirePriorIdleMs: after.requirePriorIdleMs }
    const synced = withHoldTapEdits({ ...published, behaviorDefinitions: [saved], holdTaps: [loaded] }, [timing])
    behaviorDefinitions![index] = synced.behaviorDefinitions![0]
  }
  return cloneParsedKeymap({
    ...current,
    macros: rebaseDefinitions(current.macros, sent.macros, published.macros, encodeMacroFingerprint),
    macroSourceFingerprint: published.macroSourceFingerprint,
    behaviorDefinitions,
    behaviorSourceFingerprint: published.behaviorSourceFingerprint,
    readOnlyHoldTapCodes: published.readOnlyHoldTapCodes,
    holdTaps
  })
}

/**
 * Hold-tap timings come from the keymap file. A draft saved before that load
 * keeps its bindings and takes the timings from the loaded keymap.
 * An explicit list on the draft, including empty, stays as saved.
 */
export function adoptHoldTaps(draft: ParsedKeymap, loaded: ParsedKeymap | null): ParsedKeymap {
  if (draft.holdTaps != null || !loaded?.holdTaps) return draft
  return cloneParsedKeymap({ ...draft, holdTaps: loaded.holdTaps })
}

/**
 * Encoder lists come from the keymap file. A draft saved before that load
 * keeps its bindings and takes the encoder rows from the loaded keymap.
 * An explicit list on the draft, including empty, stays as saved.
 */
export function adoptSensorBindings(
  draft: ParsedKeymap,
  loaded: ParsedKeymap | null
): ParsedKeymap {
  if (draft.sensorBindings != null || !loaded?.sensorBindings) return draft
  return cloneParsedKeymap({ ...draft, sensorBindings: loaded.sensorBindings })
}

// These fields are projections of the source. Never relax comparisons of
// authored bindings, layer names, combos, sensors or unknown stored fields.
const parserFields = [
  'macros', 'macroSourceFingerprint', 'behaviorDefinitions', 'behaviorSourceFingerprint',
  'holdTaps', 'readOnlyHoldTapCodes', 'conditionalLayers'
] as const

export function authoredKeymapFields<T extends object>(model: T): Omit<T, typeof parserFields[number]> {
  const result = { ...model }
  for (const key of parserFields) Reflect.deleteProperty(result, key)
  return result
}

/** Use only after proving that the saved source is unchanged. */
export function refreshParsedFields(model: ParsedKeymap, parsed: ParsedKeymap): ParsedKeymap {
  const result: ParsedKeymap = authoredKeymapFields(model)
  for (const field of parserFields) {
    if (parsed[field] !== undefined) Object.assign(result, { [field]: parsed[field] })
  }
  return result
}

/** Reapply unpublished changes relative to the old parse of the same bytes. */
export function migrateParsedDraft(
  draft: ParsedKeymap, previous: ParsedKeymap, parsed: ParsedKeymap, matchedSource?: string | null
): ParsedKeymap {
  const result = rebasePublishedDefinitions(draft, previous, parsed)
  if (JSON.stringify(draft.conditionalLayers) === JSON.stringify(previous.conditionalLayers)) {
    result.conditionalLayers = parsed.conditionalLayers
  }
  return restoreProtectedTimings(matchedSource ? expandStoredAliases(result, matchedSource, { previous, baseline: parsed }) : result, parsed)
}

/** With verified source, compare the two parser versions at each position.
 * A draft without source proof can only upgrade a literal alias that expands
 * to the loaded binding. An ordinary key like A could be an authored edit. */
export function expandStoredAliases<T extends ParsedKeymap | EncodedKeymap>(
  model: T, source: string, options: { previous?: ParsedKeymap; baseline?: ParsedKeymap; unpaired?: boolean } = {}
): T {
  const { previous, baseline, unpaired } = options
  const versions = unpaired ? undefined : parseAliasBindingVersions(source)
  const expand = unpaired ? indentedAliasExpander(source) : undefined
  if (!versions && !expand) return model
  const normalize = (value: string | undefined) => value ? encodeKeyBinding(parseKeyBinding(value)) : value
  type Bindings = ParsedKeymap | Pick<EncodedKeymap, 'layers' | 'combos' | 'sensorBindings'>
  const binding = (node: KeyBindingNode | string, select: (map: Bindings) => KeyBindingNode | string | undefined) => {
    const text = typeof node === 'string' ? node : encodeKeyBinding(node)
    const at = (map: Bindings) => {
      const value = select(map)
      return typeof value === 'string' || value === undefined ? normalize(value) : encodeKeyBinding(value)
    }
    if (previous && text !== at(previous)) return node
    if (versions && text !== at(versions.before)) return node
    const next = versions ? at(versions.after) : normalize(expand?.(text))
    if (!next || next === text || (baseline && next !== at(baseline))) return node
    return typeof node === 'string' ? next : parseKeyBinding(next)
  }
  return {
    ...model,
    layers: model.layers.map((row, i) => row.map((node, j) => binding(node, map => map.layers[i]?.[j]))),
    combos: model.combos?.map(combo => ({
      ...combo, binding: binding(combo.binding, map => map.combos?.find(old => old.id === combo.id)?.binding)
    })),
    sensorBindings: model.sensorBindings?.map((row, i) =>
      row.map((node, j) => binding(node, map => map.sensorBindings?.[i]?.[j])))
  }
}

/** An ordinary legacy draft retained diagnostics and fingerprints, but no
 * original model. Project only the exact gaps identified by its old parser. */
export function legacyBehaviorBaseline(draft: ParsedKeymap, baseline: ParsedKeymap) {
  return baseline.behaviorDefinitions?.map(current => {
    const old = draft.behaviorDefinitions?.find(item => item.code === current.code)
    if (!old || old.editable) return current
    const properties = { ...current.properties }
    for (const name of Object.keys(properties)) {
      if (Object.hasOwn(old.properties, name)) continue
      if (old.diagnostics.includes('Unsupported behavior property: ' + name) ||
        (['mods', 'keep-mods'].includes(name) && old.diagnostics.includes(name + ' requires a decimal uint32 literal')) ||
        (name === 'flavor' && properties[name] === 'tap-unless-interrupted' &&
          old.diagnostics.includes('flavor requires a supported flavor enum'))) delete properties[name]
    }
    return { ...current, properties }
  })
}

/** Refresh metadata of unchanged nodes individually. A generated Demo graph
 * may include authored additions, edits and deletions without a source copy. */
export function upgradeLegacyDefinitions(draft: ParsedKeymap, baseline: ParsedKeymap): ParsedKeymap {
  const previous = legacyBehaviorBaseline(draft, baseline)
  const behaviorDefinitions = draft.behaviorDefinitions?.map(node => {
    const index = previous?.findIndex(item => item.code === node.code) ?? -1
    if (!previous || index < 0) return node
    const current = baseline.behaviorDefinitions![index]
    if (behaviorDefinitionsFingerprint([node]) === behaviorDefinitionsFingerprint([previous[index]])) return current
    const properties = { ...node.properties }
    for (const [name, value] of Object.entries(current.properties)) {
      if (!Object.hasOwn(previous[index].properties, name)) properties[name] = value
    }
    return { ...node, properties, editable: current.editable, diagnostics: current.diagnostics }
  })
  const macros = draft.macros?.map(node => {
    const current = baseline.macros?.find(item => item.code === node.code)
    if (!current) return node
    return { ...node, editable: current.editable, diagnostics: current.diagnostics }
  })
  return {
    ...draft, behaviorDefinitions: behaviorDefinitions ?? baseline.behaviorDefinitions,
    behaviorSourceFingerprint: baseline.behaviorSourceFingerprint,
    macros: macros ?? baseline.macros, macroSourceFingerprint: baseline.macroSourceFingerprint
  }
}

function protectedTimingCodes(baseline: ParsedKeymap) {
  const codes = new Set(baseline.readOnlyHoldTapCodes)
  for (const node of baseline.behaviorDefinitions ?? []) {
    if (!node.editable && node.compatible === 'zmk,behavior-hold-tap') codes.add(node.code)
  }
  return codes
}

export function protectedTimingResets(draft: ParsedKeymap, baseline: ParsedKeymap): string[] {
  return [...protectedTimingCodes(baseline)].filter(code => {
    const saved = draft.holdTaps?.find(node => node.code === code)
    const loaded = baseline.holdTaps?.find(node => node.code === code)
    const definition = draft.behaviorDefinitions?.find(node => node.code === code)
    const current = baseline.behaviorDefinitions?.find(node => node.code === code)
    return (draft.holdTaps !== undefined && loaded && !saved) ||
      (saved && (!loaded || encodeHoldTapFingerprint(saved) !== encodeHoldTapFingerprint(loaded))) ||
      (definition && current && holdTapTimingFields.some(([, name]) => definition.properties[name] !== current.properties[name]))
  })
}

/** Keep the loaded timing on both views of each read-only definition. */
export function restoreProtectedTimings(draft: ParsedKeymap, baseline: ParsedKeymap): ParsedKeymap {
  const protectedCodes = protectedTimingCodes(baseline)
  if (!protectedCodes.size) return draft
  const holdTaps = new Map(draft.holdTaps?.map(node => [node.code, node]))
  for (const code of protectedCodes) {
    const current = baseline.holdTaps?.find(node => node.code === code)
    if (current) holdTaps.set(code, current)
    else holdTaps.delete(code)
  }
  const behaviorDefinitions = draft.behaviorDefinitions?.map(node => {
    if (!protectedCodes.has(node.code)) return node
    const current = baseline.behaviorDefinitions?.find(item => item.code === node.code)
    if (!current) return node
    const properties = { ...node.properties }
    for (const [, name] of holdTapTimingFields) {
      if (current.properties[name] === undefined) delete properties[name]
      else properties[name] = current.properties[name]
    }
    return { ...node, properties }
  })
  const codes = new Set([...(draft.readOnlyHoldTapCodes ?? []), ...(baseline.readOnlyHoldTapCodes ?? [])])
  return cloneParsedKeymap({
    ...draft, behaviorDefinitions, readOnlyHoldTapCodes: codes.size ? [...codes] : undefined,
    holdTaps: holdTaps.size || baseline.holdTaps ? [...holdTaps.values()] : undefined
  })
}
