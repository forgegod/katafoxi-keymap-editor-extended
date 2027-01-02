import behaviorsData from '../data/zmk-behaviors.json' with { type: 'json' }
import { ensureUnicodeInclude } from './unicode.js'
import { spliceCombosIntoDts, type DtsComboJson } from './dts-combos.js'
import {
  encodeConditionalLayerFingerprint,
  normalizeConditionalLayers,
  spliceConditionalLayersIntoDts
} from './dts-conditional-layers.js'
import {
  normalizeRgbLayerBinding,
  RGB_LAYER_RECIPE,
  shouldEnsureRgbLayerRecipe,
  spliceRgbLayerRecipeIntoDts
} from './behavior-recipes.js'
import {
  ensureHoldTapPreset,
  holdTapPresetFor,
  holdTapTimingFields,
  isGeneratedHoldTapPreset,
  normalizeHoldTaps,
  parseDtsHoldTapsDetailed,
  replaceHoldTapTiming,
  spliceHoldTapsIntoDts,
  validHoldTapTiming
} from './dts-behaviors.js'
import { behaviorDefinitionsFingerprint, behaviorDeletePreflight, normalizeBehaviorDefinitions, parseDtsBehaviorDefinitions, spliceBehaviorDefinitionsIntoDts, validateChangedBehaviorInvocations } from './behavior-definitions.js'
import {
  appendGeneratedDefinitions,
  encodeMacroFingerprint,
  macroDefinitionsFingerprint,
  macroMetadataSignatures,
  normalizeZmkMacros,
  spliceMacrosIntoDts,
  validateGeneratedDefinitionReferences
} from './zmk-macros.js'
import {
  compileMacros,
  findKeymapLayerNodes,
  findZmkKeymapBlock,
  hydrateDtsDefinitions,
  keymapBindingsText,
  macrosAppearInText,
  parseDefines,
  parseDtsKeymap
} from './dts-keymap.js'
import {
  encodeComboFingerprint,
  encodeHoldTapFingerprint
} from './keymap-diff.js'
import { spliceSensorBindingsIntoDts } from './dts-sensors.js'
import { uniqueDtsNodeId } from './dts-scan.js'
import { assertLayerKeyCounts, spliceBindingsIntoDts } from './dts-splice.js'
import { bindingColumnWidths, renderTable } from './layout.js'
import { KeymapValidationError } from './errors.js'
import type {
  BehaviorDef,
  KeyBindingNode,
  LayoutKey,
  ParsedKeymap,
  ZmkCombo,
  ZmkConditionalLayer,
  ZmkHoldTap
} from './types.js'

export { KeymapValidationError } from './errors.js'

export type BuildKeymapCodeMode = 'template' | 'splice' | 'default_template'

export interface BuildKeymapCodeResult {
  code: string
  /** Default-template graph before fixed recipes; validation only, never export. */
  generatedDefinitionSource?: string
  json: string
  mode: BuildKeymapCodeMode
  warnings: string[]
}

const behaviours = behaviorsData as BehaviorDef[]
const behavioursByBind = Object.fromEntries(behaviours.map(b => [b.code, b]))
// Legacy JSON labels remain valid imports, not stock picker entries or aliases.
const legacyImportBehaviourLabels = new Set(['&reset'])

const INCLUDES_PATTERN = /\{\{\s*behaviour_includes\s*\}\}/
const LAYERS_PATTERN = /\{\{\s*rendered_layers\s*\}\}/

export type EncodedKeymap = Omit<ParsedKeymap, 'layers' | 'combos' | 'sensorBindings'> & {
  layers: string[][]
  combos?: DtsComboJson[]
  sensorBindings?: string[][]
}

const keymapTemplate = `
/*
 * Copyright (c) 2020 The ZMK Contributors
 *
 * SPDX-License-Identifier: MIT
 */


/* THIS FILE WAS GENERATED!
 *
 * This file was generated automatically. You may or may not want to
 * edit it directly.
 */

#include <behaviors.dtsi>
{{behaviour_includes}}

/ {
    keymap {
        compatible = "zmk,keymap";

{{rendered_layers}}
    };
};
`

function encodeBindValue(parsed: KeyBindingNode): string {
  const params = (parsed.params || []).map(encodeBindValue)
  const paramString = params.length > 0 ? `(${params.join(',')})` : ''
  return String(parsed.value) + paramString
}

export function encodeKeyBinding(parsed: KeyBindingNode): string {
  const { value, params } = parsed
  return `${value} ${params.map(encodeBindValue).join(' ')}`.trim()
}

export function encodeKeymap(parsedKeymap: ParsedKeymap): EncodedKeymap {
  const combos =
    parsedKeymap.combos !== undefined
      ? parsedKeymap.combos.map(encodeComboToJson)
      : undefined
  const sensorBindings = parsedKeymap.sensorBindings?.map(layer =>
    layer.map(encodeKeyBinding)
  )
  const { layers: _layers, combos: _combos, sensorBindings: _sensors, readOnlyHoldTapCodes: _readOnly, ...rest } =
    parsedKeymap
  return {
    ...rest,
    layers: parsedKeymap.layers.map(layer => layer.map(encodeKeyBinding)),
    ...(combos !== undefined ? { combos } : {}),
    ...(sensorBindings ? { sensorBindings } : {})
  }
}

function collectBindValues(node: KeyBindingNode, out: Set<string>): void {
  out.add(String(node.value))
}

function getBehavioursUsed(keymap: ParsedKeymap): string[] {
  const used = new Set<string>()
  for (const layer of keymap.layers) {
    for (const bind of layer) collectBindValues(bind, used)
  }
  if (keymap.combos) {
    for (const combo of keymap.combos) collectBindValues(combo.binding, used)
  }
  if (keymap.sensorBindings) {
    for (const layer of keymap.sensorBindings) {
      for (const bind of layer) collectBindValues(bind, used)
    }
  }
  return [...used]
}

/**
 * Split a comma-separated argument list, ignoring commas nested in parentheses.
 */
function splitTopLevelArgs(text: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (ch === '(') depth++
    else if (ch === ')') depth--
    else if (ch === ',' && depth === 0) {
      const part = text.slice(start, i).trim()
      if (part.length > 0) parts.push(part)
      start = i + 1
    }
  }
  const last = text.slice(start).trim()
  if (last.length > 0) parts.push(last)
  return parts
}

/**
 * Split bind parameters on whitespace, ignoring spaces nested in parentheses.
 */
function splitTopLevelParams(text: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = -1
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (ch === '(') depth++
    else if (ch === ')') {
      if (depth > 0) depth--
    }
    const isWs = depth === 0 && /\s/.test(ch)
    if (isWs) {
      if (start !== -1) {
        parts.push(text.slice(start, i))
        start = -1
      }
    } else if (start === -1) {
      start = i
    }
  }
  if (start !== -1) parts.push(text.slice(start))
  return parts
}

/**
 * Parse a bind string into a tree of values and parameters
 */
export function parseKeyBinding(binding: string): KeyBindingNode {
  if (typeof binding !== 'string') {
    throw new KeymapValidationError([`Invalid key binding: ${String(binding)}`])
  }
  function parse(code: string): KeyBindingNode {
    const open = code.indexOf('(')
    if (open === -1) return { value: code.trim(), params: [] }

    let depth = 0
    let close = -1
    for (let i = open; i < code.length; i++) {
      const ch = code[i]!
      if (ch === '(') depth++
      else if (ch === ')') {
        depth--
        if (depth === 0) {
          close = i
          break
        }
      }
    }
    if (close === -1) return { value: code.trim(), params: [] }

    const value = (code.slice(0, open) + code.slice(close + 1)).trim()
    const params = splitTopLevelArgs(code.slice(open + 1, close)).map(parse)
    return { value, params }
  }

  const trimmed = binding.trim()
  const valueMatch = trimmed.match(/^(&.+?)\b/)
  if (!valueMatch) {
    throw new KeymapValidationError([`Invalid key binding: ${binding}`])
  }
  const value = valueMatch[1]!
  const params = splitTopLevelParams(trimmed.replace(/^&.+?\b\s*/, '')).map(parse)

  return { value, params }
}

function parseBindingInput(item: unknown, label: string): KeyBindingNode {
  if (typeof item === 'string') return parseKeyBinding(item)
  if (item && typeof item === 'object' && 'value' in item) {
    const rec = item as { value: unknown; params?: unknown }
    if (typeof rec.value === 'string' || typeof rec.value === 'number') {
      const params = Array.isArray(rec.params)
        ? rec.params.map(child => parseBindingInput(child, label))
        : []
      return { value: rec.value, params }
    }
  }
  throw new KeymapValidationError([`${label} entries must be bind strings`])
}

function parseComboFromJson(raw: DtsComboJson | ZmkCombo): ZmkCombo {
  if (!raw || typeof raw !== 'object') {
    throw new KeymapValidationError(['combo entries must be objects'])
  }
  const binding = parseBindingInput(raw.binding, 'combo binding')
  const positions = raw.keyPositions
  if (positions !== undefined && !Array.isArray(positions)) {
    throw new KeymapValidationError(['combo keyPositions must be an array'])
  }
  const combo: ZmkCombo = {
    id: String(raw.id),
    keyPositions: [...(positions ?? [])].map(Number),
    binding
  }
  if (raw.timeoutMs !== undefined) combo.timeoutMs = Number(raw.timeoutMs)
  if (raw.requirePriorIdleMs !== undefined) {
    combo.requirePriorIdleMs = Number(raw.requirePriorIdleMs)
  }
  if (raw.slowRelease) combo.slowRelease = true
  if (Array.isArray(raw.layers)) combo.layers = raw.layers.map(Number)
  return combo
}

function encodeComboToJson(combo: ZmkCombo): DtsComboJson {
  const raw: DtsComboJson = {
    id: combo.id,
    keyPositions: [...combo.keyPositions],
    binding: encodeKeyBinding(combo.binding)
  }
  if (combo.timeoutMs !== undefined) raw.timeoutMs = combo.timeoutMs
  if (combo.requirePriorIdleMs !== undefined) {
    raw.requirePriorIdleMs = combo.requirePriorIdleMs
  }
  if (combo.slowRelease) raw.slowRelease = true
  if (combo.layers) raw.layers = [...combo.layers]
  return raw
}

export function parseKeymap(keymap: {
  keyboard?: string
  keymap?: string
  layout?: string
  layer_names?: string[]
  layers: string[][]
  combos?: Array<DtsComboJson | ZmkCombo>
  conditionalLayers?: unknown
  holdTaps?: unknown
  readOnlyHoldTapCodes?: unknown
  macros?: unknown
  macroSourceFingerprint?: unknown
  behaviorDefinitions?: unknown
  behaviorSourceFingerprint?: unknown
  sensorBindings?: unknown
  rgbLayerRecipe?: unknown
}): ParsedKeymap {
  if (typeof keymap !== 'object' || keymap === null) {
    throw new KeymapValidationError(['keymap.json root must be an object'])
  }
  if (!Array.isArray(keymap.layers)) {
    throw new KeymapValidationError(['keymap must include "layers" array'])
  }
  const combos = Array.isArray(keymap.combos)
    ? keymap.combos.map(parseComboFromJson)
    : undefined
  const conditionalLayers = normalizeConditionalLayers(keymap.conditionalLayers)
  const holdTaps = normalizeHoldTaps(keymap.holdTaps)
  const macros = normalizeZmkMacros(keymap.macros)
  const behaviorDefinitions = normalizeBehaviorDefinitions(keymap.behaviorDefinitions)
  const sensorBindings = normalizeSensorBindings(keymap.sensorBindings)
  const out: ParsedKeymap = {
    layers: keymap.layers.map((layer, i) => {
      if (!Array.isArray(layer)) {
        throw new KeymapValidationError([`Layer at layers[${i}] must be an array`])
      }
      return layer.map(item =>
        normalizeRgbLayerBinding(parseBindingInput(item, `layers[${i}]`))
      )
    })
  }
  if (keymap.keyboard !== undefined) out.keyboard = keymap.keyboard
  if (keymap.keymap !== undefined) out.keymap = keymap.keymap
  if (keymap.layout !== undefined) out.layout = keymap.layout
  if (keymap.layer_names !== undefined) out.layer_names = keymap.layer_names
  if (combos !== undefined) {
    out.combos = combos.map(combo => ({
      ...combo,
      binding: normalizeRgbLayerBinding(combo.binding)
    }))
  }
  if (conditionalLayers) out.conditionalLayers = conditionalLayers
  if (holdTaps) out.holdTaps = holdTaps
  if (Array.isArray(keymap.readOnlyHoldTapCodes)) {
    out.readOnlyHoldTapCodes = keymap.readOnlyHoldTapCodes.filter(code => typeof code === 'string')
  }
  if (macros) out.macros = macros
  if (behaviorDefinitions !== undefined) out.behaviorDefinitions = behaviorDefinitions
  if (typeof keymap.behaviorSourceFingerprint === 'string') out.behaviorSourceFingerprint = keymap.behaviorSourceFingerprint
  if (typeof keymap.macroSourceFingerprint === 'string') {
    out.macroSourceFingerprint = keymap.macroSourceFingerprint
  }
  if (sensorBindings) {
    out.sensorBindings = sensorBindings.map(row => row.map(normalizeRgbLayerBinding))
  }
  if (keymap.rgbLayerRecipe === true) out.rgbLayerRecipe = true
  else if (keymap.rgbLayerRecipe === false) out.rgbLayerRecipe = false
  return out
}

/**
 * Ensure `layer_names` is present (default `Layer N` per layer) and stringified.
 * Call at the keyboard-accept boundary; do not invent names in UI pickers.
 */
export function normalizeParsedKeymap(km: ParsedKeymap): ParsedKeymap {
  const layer_names = (
    km.layer_names ?? km.layers.map((_, i) => `Layer ${i}`)
  ).map(String)
  return { ...km, layer_names }
}

/** JSON `string[][]` or already-parsed nodes. Undefined when the field is absent. */
function normalizeSensorBindings(raw: unknown): KeyBindingNode[][] | undefined {
  if (!Array.isArray(raw)) return undefined
  return raw.map(layer => {
    if (!Array.isArray(layer)) return []
    return layer.map(item => parseBindingInput(item, 'sensorBindings'))
  })
}

function renderTemplate(
  template: string,
  params: {
    layout: LayoutKey[]
    behaviourHeaders: string[]
    layers: string[][]
    layerNames: string[]
  }
): string {
  const columnWidths = bindingColumnWidths(params.layout, params.layers, {
    columnSeparator: ' '
  })

  const usedNames = new Set<string>()
  const renderedLayers = params.layers.map((layer, i) => {
    const raw = i === 0 ? 'default_layer' : `layer_${params.layerNames[i] || i}`
    const stem = raw.replace(/[^a-zA-Z0-9_]/g, '_')
    const name = uniqueDtsNodeId(stem, usedNames)
    const rendered = renderTable(params.layout, layer, {
      linePrefix: '',
      columnSeparator: ' ',
      columnWidths
    })

    return `
        ${name} {
            bindings = <
${rendered}
            >;
        };
`
  })

  return template
    .replace(INCLUDES_PATTERN, () => params.behaviourHeaders.join('\n'))
    .replace(LAYERS_PATTERN, () => renderedLayers.join(''))
}

function generateKeymapCode(
  layout: LayoutKey[],
  keymap: ParsedKeymap,
  encoded: EncodedKeymap,
  template: string,
  deferRgbRecipe = false
): string {
  const names = keymap.layer_names ?? []
  const used = getBehavioursUsed(keymap)
  for (const macro of keymap.macros ?? []) {
    for (const step of macro.steps) {
      if (step.kind === 'behavior') used.push(String(parseKeyBinding(step.binding).value))
    }
  }
  for (const definition of keymap.behaviorDefinitions ?? []) {
    for (const binding of definition.bindings) used.push(String(parseKeyBinding(binding).value))
  }
  const behaviourHeaders = [
    ...new Set([
      ...used.flatMap(bind => behavioursByBind[bind]?.includes ?? []),
      ...(keymap.macros?.length || keymap.holdTaps?.length ? ['#include <dt-bindings/zmk/keys.h>', '#include <dt-bindings/zmk/modifiers.h>'] : []),
      ...(keymap.behaviorDefinitions?.length ? ['#include <dt-bindings/zmk/keys.h>', '#include <dt-bindings/zmk/modifiers.h>', '#include <dt-bindings/zmk/bt.h>'] : []),
      ...(!deferRgbRecipe && (shouldEnsureRgbLayerRecipe(keymap) || used.includes(RGB_LAYER_RECIPE.code))
        ? [...RGB_LAYER_RECIPE.includes]
        : [])
    ])
  ]

  return renderTemplate(template, {
    layout,
    behaviourHeaders,
    layers: encoded.layers,
    layerNames: names
  })
}

function presetReferences(
  km: { combos?: Array<{ binding?: unknown } | null>; sensorBindings?: unknown }, layers: unknown[]
): Set<string> {
  const labels = new Set<string>()
  const bindings: unknown[] = [
    ...layers.flatMap(layer => Array.isArray(layer) ? layer : []),
    ...(Array.isArray(km.combos) ? km.combos.map(combo => combo?.binding) : []),
    ...(Array.isArray(km.sensorBindings)
      ? km.sensorBindings.flatMap(layer => Array.isArray(layer) ? layer : []) : [])
  ]
  for (const binding of bindings) {
    const label = typeof binding === 'string' ? binding.match(/^&(hm|as)(?=\s|$)/)?.[0] : undefined
    if (label) labels.add(label)
  }
  return labels
}

// A code-only declaration satisfies the JSON dependency without claiming
// ownership of an external, symbolic or conditional definition.
function isPresetReference(node: ZmkHoldTap): boolean {
  return !!holdTapPresetFor(node.code) && Object.keys(node).every(key => key === 'code')
}

function generateKeymapJSON(
  layout: LayoutKey[], encoded: EncodedKeymap, readOnly = encoded.readOnlyHoldTapCodes
): string {
  const layers = encoded.layers
  const columnWidths = bindingColumnWidths(layout, layers, { useQuotes: true })
  const { readOnlyHoldTapCodes: _readOnly, ...metadata } = encoded
  if (readOnly?.length) {
    for (const code of presetReferences(encoded, layers)) {
      if (!readOnly.includes(code)) continue
      metadata.holdTaps = [...(metadata.holdTaps ?? []).filter(item => item.code !== code), { code }]
    }
  }
  const base = JSON.stringify({ ...metadata, layers: null }, null, 2)
  const rendered = layers.map(layer => {
    const body = renderTable(layout, layer, {
      useQuotes: true,
      linePrefix: '      ',
      columnWidths
    })
    return `[\n${body}\n    ]`
  })

  return base.replace(
    '"layers": null',
    () => `"layers": [\n    ${rendered.join(', ')}\n  ]`
  )
}

export function generateKeymap(
  layout: LayoutKey[],
  keymap: ParsedKeymap,
  template?: string
): { code: string; json: string } {
  const encoded = encodeKeymap(keymap)
  return {
    code: generateKeymapCode(layout, keymap, encoded, template || keymapTemplate),
    json: generateKeymapJSON(layout, encoded)
  }
}

/**
 * Prefer an explicit template, else splice into originalSource, else the default
 * generated template. Always validates layer key counts first.
 *
 * Template / default_template name layer nodes as `default_layer` (index 0) or
 * `layer_${name}` from `layer_names` (sanitized, then `_2`/`_3` if that id is
 * taken); splice keeps existing DTS node ids by index and does not rename them
 * from UI names (ADR 0002). New spliced nodes use `layer_${index}` or `_2`/`_3`.
 *
 * Optional model fields on every save path (`applyModelBlocks`):
 *
 * | Field | Absent (`undefined`) | Present empty (`[]`) | Present non-empty |
 * |-------|----------------------|----------------------|-------------------|
 * | `combos` | Leave existing `combos` block alone | Remove the block | Rewrite / insert block |
 * | `conditionalLayers` | Leave alone | Remove the node | Rewrite / insert |
 * | `holdTaps` | Leave alone | (timing cleared per list) | Rewrite / insert |
 * | `sensorBindings` | Leave alone | Clear per-layer props as listed | Rewrite per layer |
 * | `rgbLayerRecipe` | Insert node only if a binding uses `&rgblayer` | — | `true` ensures the fixed macro node |
 *
 * DTS parse omits `combos` when there is no block, or when a block is not
 * fully parsed (`combos_unparsed`: skipped node, DTS label, or non-numeric
 * token). The same omit+warn rule applies to `conditionalLayers`
 * (`conditional_layers_unparsed`). Unreadable hold-taps are omitted individually.
 * UI clear-all must set `combos: []` explicitly so Save can drop the block.
 * On the splice path, combos / conditional layers / hold-taps stay
 * byte-identical when fingerprints match a reparse of `originalSource`.
 */
export function buildKeymapCode(
  layout: LayoutKey[],
  keymap: ParsedKeymap,
  options?: { template?: string; originalSource?: string; allowSourceFreeMacros?: boolean; allowSourceFreeBehaviors?: boolean }
): BuildKeymapCodeResult {
  // A standalone export has no external provider. Use the standard preset
  // so a bare JSON declaration produces a node with valid timing.
  if (!options?.template && !options?.originalSource && keymap.holdTaps?.some(isPresetReference)) {
    keymap = { ...keymap, holdTaps: keymap.holdTaps.map(node =>
      isPresetReference(node) ? ensureHoldTapPreset([], node.code)[0] : node) }
  }
  const encoded = encodeKeymap(keymap)
  const layers = encoded.layers
  assertLayerKeyCounts(layout, layers)
  if (encoded.macros !== undefined) encoded.macroSourceFingerprint = macroDefinitionsFingerprint(encoded.macros)

  const warnings: string[] = []
  const template = options?.template
  const originalSource = options?.originalSource

  if (typeof template === 'string' && template.length > 0) {
    const rendered = generateKeymapCode(layout, keymap, encoded, template)
    const blocks = applyModelBlocks(rendered, { ...keymap, macros: undefined, holdTaps: undefined })
    const code = applyTemplateHoldTaps(keymap, blocks, originalSource)
    // The companion must describe the emitted nodes, including template additions.
    const actual = parseOriginalModel(code)
    return {
      code,
      json: generateKeymapJSON(layout, actual ? hydrateDtsDefinitions(encoded, actual, template) : encoded),
      mode: 'template',
      warnings
    }
  }

  if (typeof originalSource === 'string' && originalSource.length > 0) {
    const compiled = compileMacros(parseDefines(originalSource))
    const regionsText = keymapBindingsText(originalSource)
    if (regionsText && macrosAppearInText(regionsText, compiled)) {
      warnings.push('macros_expanded')
    }
    let original = parseOriginalModel(originalSource)
    if (keymap.holdTaps?.some(isPresetReference)) {
      const writable = keymap.holdTaps.filter(node => !isPresetReference(node))
      keymap = { ...keymap, holdTaps: writable.length ? writable : undefined }
    }
    let behaviorSource = originalSource
    let working = keymap
    if (keymap.behaviorDefinitions !== undefined) {
      const baseline = parseDtsBehaviorDefinitions(originalSource).definitions
      if ((baseline.length > 0 || keymap.behaviorSourceFingerprint !== undefined) &&
        keymap.behaviorSourceFingerprint !== behaviorDefinitionsFingerprint(baseline)) {
        throw new KeymapValidationError(['Behavior metadata does not match the current source baseline.'])
      }
      const definitions = reconcileHoldTapEdits(keymap, original, baseline)
      behaviorSource = spliceBehaviorDefinitionsIntoDts(originalSource, definitions, baseline, { presetTimings: keymap.holdTaps })
      const managed = new Set([...baseline, ...definitions].filter(d => d.compatible === 'zmk,behavior-hold-tap').map(d => d.code))
      if (original?.holdTaps) {
        original = { ...original, holdTaps: original.holdTaps.filter(node => !managed.has(node.code)) }
      }
      // Only stock overrides and new legacy presets can reach the timing writer.
      working = { ...keymap, behaviorDefinitions: definitions,
        holdTaps: keymap.holdTaps?.filter(node => !managed.has(node.code)) }
    }
    const spliced = spliceBindingsIntoDts(behaviorSource, {
      warnings,
      layout,
      layers
    })
    const code = applyModelBlocks(spliced, working, original)
    validateChangedBehaviorInvocations(originalSource, code)
    const actual = keymap.behaviorDefinitions !== undefined || presetReferences(encoded, layers).size
      ? parseDtsKeymap(code) : undefined
    if (keymap.behaviorDefinitions !== undefined && actual) {
      encoded.behaviorDefinitions = actual.behaviorDefinitions ?? []
      encoded.behaviorSourceFingerprint = behaviorDefinitionsFingerprint(encoded.behaviorDefinitions)
      if (code !== originalSource) {
        if (actual.holdTaps !== undefined) encoded.holdTaps = actual.holdTaps
        else delete encoded.holdTaps
      }
    }
    return {
      code,
      json: generateKeymapJSON(layout, encoded, actual?.readOnlyHoldTapCodes),
      mode: 'splice',
      warnings
    }
  }

  warnings.push('generated_default_template')
  if (keymap.behaviorDefinitions !== undefined && options?.allowSourceFreeBehaviors !== true) throw new KeymapValidationError(['Behavior definitions require matching source or explicit source-free provenance.'])
  if (keymap.macros !== undefined && options?.allowSourceFreeMacros !== true) {
    throw new KeymapValidationError(['Macro definitions require matching source or explicit source-free provenance.'])
  }
  const working = keymap.behaviorDefinitions !== undefined ? {
    ...keymap,
    holdTaps: unmanagedHoldTaps(keymap, keymap.behaviorDefinitions)
  } : keymap
  // Prove the managed graph before adding our fixed recipe and its header.
  // Only the editor-owned default template has this provenance.
  const templateCode = generateKeymapCode(layout, keymap, encoded, keymapTemplate, keymap.behaviorDefinitions !== undefined)
  const generatedBehaviors = keymap.behaviorDefinitions !== undefined
    ? [
        ...parseDtsBehaviorDefinitions(applyHoldTaps(
          templateCode, working
        )).definitions,
        ...keymap.behaviorDefinitions
      ]
    : undefined
  let code = applyModelBlocks(
      templateCode,
      generatedBehaviors ? { ...working, holdTaps: unmanagedHoldTaps(working, generatedBehaviors), macros: undefined } : working,
      undefined,
      options?.allowSourceFreeMacros === true,
      generatedBehaviors !== undefined
    )
  let generatedDefinitionSource: string | undefined
  if (keymap.behaviorDefinitions !== undefined) {
    code = appendGeneratedDefinitions(code, keymap.macros ?? [], generatedBehaviors!)
    const actual = parseDtsKeymap(code)
    encoded.behaviorDefinitions = actual.behaviorDefinitions ?? []
    encoded.behaviorSourceFingerprint = behaviorDefinitionsFingerprint(encoded.behaviorDefinitions)
    if (actual.holdTaps !== undefined) encoded.holdTaps = actual.holdTaps
    else delete encoded.holdTaps
    validateChangedBehaviorInvocations('', code)
    if (shouldEnsureRgbLayerRecipe(keymap)) {
      generatedDefinitionSource = code
      code = applyRgbLayerRecipe(`${RGB_LAYER_RECIPE.includes.join('\n')}\n${code}`, keymap)
    }
  }
  if (keymap.macros !== undefined || keymap.behaviorDefinitions !== undefined) {
    validateGeneratedDefinitionReferences(generatedDefinitionSource ?? code)
  }
  return {
    code,
    json: generateKeymapJSON(layout, encoded),
    mode: 'default_template',
    warnings,
    ...(generatedDefinitionSource !== undefined ? { generatedDefinitionSource } : {})
  }
}

function sameTiming(a: ZmkHoldTap, b: Omit<ZmkHoldTap, 'code'>) {
  return holdTapTimingFields.every(([field]) => a[field] === b[field])
}

// The timing scan covers all roots, overlays and conditional branches. The
// narrower behavior editor graph is only authoritative for structural edits.
function applyTemplateHoldTaps(keymap: ParsedKeymap, rendered: string, source?: string): string {
  const references = keymap.holdTaps?.filter(isPresetReference) ?? []
  if (references.length) keymap = { ...keymap, holdTaps: keymap.holdTaps?.filter(node => !isPresetReference(node)) }
  // With only a JSON companion, verify its graph against the rendered template.
  // Only declared references may stand in for previous source invocations.
  const original = source ? parseOriginalModel(source) : undefined
  const proof = !source && references.length ? parseOriginalModel(rendered) : original
  const loaded = source ? parseDtsHoldTapsDetailed(source) : undefined
  const template = parseDtsHoldTapsDetailed(rendered)
  const previousCalls = new Set(source && original ? getBehavioursUsed(original) : references.map(node => node.code))
  const external = (code: string) => previousCalls.has(code) && !loaded?.namedCodes.has(code)
  const requested = templateHoldTaps(keymap, proof, template.namedCodes, source)
  const preserve = new Set(template.protectedCodes)
  const writes: ZmkHoldTap[] = []
  for (const node of requested ?? []) {
    const before = original?.holdTaps?.find(item => item.code === node.code)
    const existing = template.holdTaps.find(item => item.code === node.code)
    const preset = holdTapPresetFor(node.code)
    // Older editors stage preset defaults even for a source-provided binding.
    const automatic = preset && !before && sameTiming(node, preset.defaults)
    if (template.protectedCodes.has(node.code) || loaded?.protectedCodes.has(node.code) ||
        (preset && external(node.code))) {
      // Old JSON-only clients may send a stock timing without a readable
      // baseline. Never apply this unproven value over a protected override.
      const legacyStock = node.override && !before && !keymap.readOnlyHoldTapCodes?.includes(node.code)
      if (!automatic && !legacyStock && (!before || !sameTiming(node, before))) {
        throw new KeymapValidationError(['Template save cannot safely replace timing for ' + node.code + '.'])
      }
      continue
    }
    if (existing && (automatic || sameTiming(node, existing))) continue
    if (!existing && !node.override) {
      const definition = original?.behaviorDefinitions?.find(item => item.code === node.code)
      // The timing writer cannot recreate flags, display names or position lists.
      if (definition && (definition.compatible !== 'zmk,behavior-hold-tap' ||
        definition.arity !== definition.bindings.length ||
        Object.keys(definition.properties).some(name => !holdTapTimingFields.some(([, prop]) => prop === name)))) {
        throw new KeymapValidationError(['Template save cannot safely recreate ' + node.code + '.'])
      }
    }
    writes.push(node)
  }
  // An absent entry only clears a stock override that was actually loaded.
  // Never delete template-owned named nodes or newly introduced overrides.
  for (const node of template.holdTaps) {
    if (writes.some(item => item.code === node.code)) continue
    const cleared = requested && node.override && original?.holdTaps?.some(old => old.override && old.code === node.code) &&
      !requested.some(item => item.code === node.code)
    if (!cleared) preserve.add(node.code)
  }
  const code = spliceHoldTapsIntoDts(rendered, writes, preserve)
  const actual = parseDtsHoldTapsDetailed(code)
  for (const node of writes) {
    const saved = actual.holdTaps.find(item => item.code === node.code && !!item.override === !!node.override)
    if (!saved || actual.protectedCodes.has(node.code) || !sameTiming(node, saved)) {
      throw new KeymapValidationError(['Template save cannot safely restore timing for ' + node.code + '.'])
    }
  }
  for (const label of getBehavioursUsed(keymap)) {
    if (actual.namedCodes.has(label)) continue
    if (loaded?.namedCodes.has(label) || (holdTapPresetFor(label) && !external(label))) {
      throw new KeymapValidationError(['Template save cannot restore the hold-tap definition for ' + label + '.'])
    }
  }
  return code
}

function templateHoldTaps(
  keymap: ParsedKeymap, original: ParsedKeymap | undefined, renderedNames: ReadonlySet<string>, source?: string
): ZmkHoldTap[] | undefined {
  let holdTaps = keymap.holdTaps
  // Recover incomplete timing projections even when no editable graph exists.
  const missing = original?.holdTaps?.filter(node => !node.override &&
    !holdTaps?.some(item => item.code === node.code))
  if (missing?.length) holdTaps = [...(holdTaps ?? []), ...missing]
  if (keymap.macros === undefined && keymap.behaviorDefinitions === undefined) return holdTaps
  if (!original) throw new KeymapValidationError(['Template save requires the loaded source to verify definitions.'])
  if (keymap.macros && macroDefinitionsFingerprint(keymap.macros) !== macroDefinitionsFingerprint(original.macros ?? [])) {
    throw new KeymapValidationError(['Template save cannot apply macro changes.'])
  }
  if (!keymap.behaviorDefinitions) return holdTaps

  const baseline = original.behaviorDefinitions ?? []
  const draft = reconcileHoldTapEdits({ ...keymap, holdTaps }, original, baseline)
  // Project only writable scalar differences onto both views. Comparing the
  // result with the full draft catches renames, deletions and child edits.
  const allowed = baseline.map((old, i) => {
    const next = draft[i]
    if (!next || old.compatible !== 'zmk,behavior-hold-tap') return old
    // A published preset absent from the template is recreated from its
    // scalar projection on each save, even if unrelated directives prevent
    // graph edits. This grants no permission to modify a template node.
    if (!old.editable && (!source || renderedNames.has(old.code) || !isGeneratedHoldTapPreset(source, old.code))) return old
    const properties = { ...old.properties }
    for (const [field, prop] of holdTapTimingFields) {
      const value = next.properties[prop]
      if (value === properties[prop]) continue
      holdTaps ??= original.holdTaps
      if (!validHoldTapTiming(field, value) || !holdTaps?.some(node => node.code === old.code && !node.override)) {
        throw new KeymapValidationError(['Template save cannot apply ' + prop + ' to ' + old.code + '.'])
      }
      if (value === undefined) delete properties[prop]
      else properties[prop] = value
      holdTaps = replaceHoldTapTiming(holdTaps, old.code, { [field]: value })
    }
    return { ...old, properties }
  })
  if (behaviorDefinitionsFingerprint(allowed) !== behaviorDefinitionsFingerprint(draft)) {
    throw new KeymapValidationError(['Template save cannot apply structural behavior changes.'])
  }
  return holdTaps
}

function unmanagedHoldTaps(keymap: ParsedKeymap, definitions: ParsedKeymap['behaviorDefinitions']) {
  const managed = new Set(definitions?.filter(item => item.compatible === 'zmk,behavior-hold-tap').map(item => item.code))
  return keymap.holdTaps?.filter(item => item.override || !managed.has(item.code))
}

function parseOriginalModel(source: string): ParsedKeymap | undefined {
  try {
    return parseKeymap(parseDtsKeymap(source))
  } catch {
    return undefined
  }
}

function fingerprintsMatch<T>(
  draft: T[],
  original: T[] | undefined,
  encode: (item: T) => string
): boolean {
  if (original === undefined || draft.length !== original.length) return false
  for (let i = 0; i < draft.length; i++) {
    if (encode(draft[i]!) !== encode(original[i]!)) return false
  }
  return true
}

function comboFingerprint(combo: ZmkCombo): string {
  return `${combo.id}\n${encodeComboFingerprint(combo)}`
}

function conditionalLayerFingerprint(rule: ZmkConditionalLayer): string {
  return `${rule.id}\n${encodeConditionalLayerFingerprint(rule)}`
}

function holdTapFingerprint(node: ZmkHoldTap): string {
  return `${node.code}\n${encodeHoldTapFingerprint(node)}`
}

/** Sensors → combos → conditional layers → hold-taps → macros → RGB layer recipe. */
function applyModelBlocks(
  code: string,
  keymap: ParsedKeymap,
  original?: ParsedKeymap,
  sourceFreeMacros = false,
  deferRgbRecipe = false
): string {
  let result = applyMacros(applyHoldTaps(
      applyConditionalLayers(
        applyCombos(applySensorBindings(code, keymap), keymap, original),
        keymap,
        original
      ),
      keymap,
      original
    ), keymap, original, sourceFreeMacros)
  if (!deferRgbRecipe) result = applyRgbLayerRecipe(result, keymap)
  return getBehavioursUsed(keymap).includes('&uc') ? ensureUnicodeInclude(result) : result
}

function applyRgbLayerRecipe(code: string, keymap: ParsedKeymap): string {
  if (!shouldEnsureRgbLayerRecipe(keymap)) return code
  return spliceRgbLayerRecipeIntoDts(code)
}

function applySensorBindings(code: string, keymap: ParsedKeymap): string {
  if (keymap.sensorBindings === undefined) return code
  const block = findZmkKeymapBlock(code)
  if (!block) return code
  const nodes = findKeymapLayerNodes(code, block)
  const encoded = keymap.sensorBindings.map(layer => layer.map(encodeKeyBinding))
  // Pad or truncate to the layer-node count so every layer is rewritten.
  while (encoded.length < nodes.length) encoded.push([])
  if (encoded.length > nodes.length) encoded.length = nodes.length
  return spliceSensorBindingsIntoDts(code, nodes, encoded)
}

/** Rewrite combos from the model when present (including empty → drop block). */
function applyCombos(
  code: string,
  keymap: ParsedKeymap,
  original?: ParsedKeymap
): string {
  if (keymap.combos === undefined) return code
  if (fingerprintsMatch(keymap.combos, original?.combos, comboFingerprint)) {
    return code
  }
  return spliceCombosIntoDts(code, keymap.combos.map(encodeComboToJson))
}

function applyConditionalLayers(
  code: string,
  keymap: ParsedKeymap,
  original?: ParsedKeymap
): string {
  if (keymap.conditionalLayers === undefined) return code
  if (
    fingerprintsMatch(
      keymap.conditionalLayers,
      original?.conditionalLayers,
      conditionalLayerFingerprint
    )
  ) {
    return code
  }
  return spliceConditionalLayersIntoDts(code, keymap.conditionalLayers)
}

/** Synchronize timing control edits before they enter browser history. */
export function withHoldTapEdits(model: ParsedKeymap, holdTaps: ZmkHoldTap[]): ParsedKeymap {
  const draft = { ...model, holdTaps }
  if (model.behaviorDefinitions) {
    draft.behaviorDefinitions = reconcileHoldTapEdits(draft, model, model.behaviorDefinitions)
  }
  return draft
}

/** Legacy timing controls edit a projection. Merge only changed fields into
 * the named definition, refusing two different proposals for the same field. */
function reconcileHoldTapEdits(
  draft: ParsedKeymap, original: ParsedKeymap | undefined,
  baseline: NonNullable<ParsedKeymap['behaviorDefinitions']>
) {
  const definitions = [...draft.behaviorDefinitions!]
  if (!draft.holdTaps) return definitions
  for (const old of baseline) {
    if (old.compatible !== 'zmk,behavior-hold-tap') continue
    const before = original?.holdTaps?.find(node => node.code === old.code)
    if (!before) continue
    const legacy = draft.holdTaps.find(node => node.code === old.code)
    const index = definitions.findIndex(node => node.nodeName === old.nodeName)
    if (legacy && holdTapFingerprint(legacy) === holdTapFingerprint(before)) continue
    const next = definitions[index]
    const conflict = () => { throw new KeymapValidationError(['Conflicting legacy and named hold-tap edits for ' + old.code]) }
    if (!legacy) {
      if (next && behaviorDefinitionsFingerprint([next]) !== behaviorDefinitionsFingerprint([old])) conflict()
      if (next) definitions.splice(index, 1)
      continue
    }
    if (!next || legacy.override || legacy.nodeName !== before.nodeName) conflict()
    const properties = { ...next.properties }
    for (const [field, prop] of holdTapTimingFields) {
      const value = legacy[field]
      if (value === before[field]) continue
      if (properties[prop] !== old.properties[prop] && properties[prop] !== value) conflict()
      if (value === undefined) delete properties[prop]
      else properties[prop] = value
    }
    let bindings = next.bindings
    if (JSON.stringify(legacy.bindings) !== JSON.stringify(before.bindings)) {
      if (!legacy.bindings || (JSON.stringify(next.bindings) !== JSON.stringify(old.bindings) &&
          JSON.stringify(next.bindings) !== JSON.stringify(legacy.bindings))) conflict()
      bindings = legacy.bindings!
    }
    definitions[index] = { ...next, properties, bindings }
  }
  return definitions
}

function applyHoldTaps(
  code: string,
  keymap: ParsedKeymap,
  original?: ParsedKeymap
): string {
  if (keymap.holdTaps === undefined) return code
  if (fingerprintsMatch(keymap.holdTaps, original?.holdTaps, holdTapFingerprint)) {
    return code
  }
  const managed = new Set(keymap.behaviorDefinitions?.filter(item => item.compatible === 'zmk,behavior-hold-tap').map(item => item.code))
  for (const definition of parseDtsBehaviorDefinitions(code).definitions) {
    if (managed.has(definition.code)) continue
    if (definition.compatible !== 'zmk,behavior-hold-tap' ||
      keymap.holdTaps.some(item => item.code === definition.code && !item.override)) continue
    const preflight = behaviorDeletePreflight(code, definition.code)
    if (!preflight.ok) throw new KeymapValidationError([preflight.error])
  }
  return spliceHoldTapsIntoDts(code, keymap.holdTaps, managed)
}

function applyMacros(
  code: string,
  keymap: ParsedKeymap,
  original?: ParsedKeymap,
  sourceFree = false
): string {
  if (keymap.macros === undefined) return code
  if (!sourceFree && (original?.macros !== undefined || keymap.macroSourceFingerprint !== undefined)) {
    if (keymap.macroSourceFingerprint !== macroDefinitionsFingerprint(original?.macros ?? [])) {
      throw new KeymapValidationError(['Macro metadata does not match the current source baseline. Reload before editing macros.'])
    }
  }
  if (fingerprintsMatch(keymap.macros, original?.macros, encodeMacroFingerprint)) return code
  return spliceMacrosIntoDts(code, keymap.macros, original?.macros, { sourceFree })
}

/**
 * Validate JSON against catalog and legacy import labels by default. Source imports
 * may preserve external references; this does not discover their schema or includes.
 */
export function validateKeymapJson(
  keymap: unknown,
  options: { allowUnknownBehaviors?: boolean } = {}
): void {
  const errors: string[] = []

  if (typeof keymap !== 'object' || keymap === null) {
    errors.push('keymap.json root must be an object')
  } else {
    const km = keymap as {
      layers?: unknown
      holdTaps?: Array<{ code?: unknown; override?: unknown }>
      macros?: Array<{ code?: unknown; editable?: unknown }>
      behaviorDefinitions?: unknown
      rgbLayerRecipe?: unknown
    }
    const extraBehaviours = new Set(
      (Array.isArray(km.holdTaps) ? km.holdTaps : [])
        .filter(row => row && row.override !== true && typeof row.code === 'string')
        .map(row => String(row.code))
    )
    if (km.rgbLayerRecipe === true) {
      extraBehaviours.add(RGB_LAYER_RECIPE.code)
    }
    for (const code of macroMetadataSignatures(km.macros, Array.isArray(km.layers) ? km.layers.length : 0, km.behaviorDefinitions).keys()) extraBehaviours.add(code)
    if (!Array.isArray(km.layers)) {
      errors.push('keymap must include "layers" array')
    } else {
      for (let i = 0; i < km.layers.length; i++) {
        const layer = km.layers[i]
        if (!Array.isArray(layer)) {
          errors.push(`Layer at layers[${i}] must be an array`)
        } else {
          for (let j = 0; j < layer.length; j++) {
            const key = layer[j]
            const keyPath = `layers[${i}][${j}]`
            if (typeof key !== 'string') {
              errors.push(`Value at "${keyPath}" must be a string`)
            } else {
              const bind = key.match(/^&[a-zA-Z_][a-zA-Z0-9_]*(?=\s|$)/)
              if (!(
                bind && (
                  options.allowUnknownBehaviors === true ||
                  Object.hasOwn(behavioursByBind, bind[0]) ||
                  legacyImportBehaviourLabels.has(bind[0]) ||
                  extraBehaviours.has(bind[0])
                )
              )) {
                errors.push(`Key bind at "${keyPath}" has invalid behaviour`)
              }
            }
          }
        }
      }
    }
  }

  if (errors.length) {
    throw new KeymapValidationError(errors)
  }
}

/**
 * True when keymap.json is non-empty and passes validateKeymapJson.
 * Empty shells (`[]`, `[[]]`) and invalid binds are not primary — callers fall back to .keymap.
 *
 * Exact leading &hm/&as labels in layers, combos and sensors require matching
 * non-override holdTaps metadata. Same-label macros/behaviorDefinitions do not
 * supply this dependency. This selection rule does not change source imports,
 * synthesize presets, scan argument tokens or grant stock catalog membership.
 */
export function isPrimaryKeymapJson(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false
  const layers = (value as { layers?: unknown }).layers
  if (!Array.isArray(layers) || layers.length === 0) return false
  if (!layers.some(layer => Array.isArray(layer) && layer.length > 0)) return false
  const km = value as {
    holdTaps?: Array<{ code?: unknown; override?: unknown } | null>
    combos?: Array<{ binding?: unknown } | null>
    sensorBindings?: unknown
  }
  const declaredHoldTaps = new Set(
    (Array.isArray(km.holdTaps) ? km.holdTaps : [])
      .filter(row => row && row.override !== true)
      .map(row => row!.code)
  )
  for (const label of presetReferences(km, layers)) {
    if (!declaredHoldTaps.has(label)) return false
  }
  try {
    validateKeymapJson(value)
    return true
  } catch (err) {
    if (err instanceof KeymapValidationError) return false
    throw err
  }
}

/** User `.keymap` only — excludes `*.keymap.template` (case-insensitive). */
export function isUserKeymapFilename(name: string): boolean {
  const lower = name.toLowerCase()
  return lower.endsWith('.keymap') && !lower.endsWith('.keymap.template')
}

/**
 * Sibling physical-layout filename for a user keymap, or null when it would
 * collide with the reserved config/info.json or config/keymap.json contracts.
 */
export function matchingInfoJsonFilename(keymapFilename: string): string | null {
  if (!isUserKeymapFilename(keymapFilename)) return null
  const stem = keymapFilename.slice(0, -'.keymap'.length)
  if (stem.toLowerCase() === 'info' || stem.toLowerCase() === 'keymap') return null
  return `${stem}.json`
}

function cloneBehaviorDef(def: BehaviorDef): BehaviorDef {
  return {
    ...def,
    includes: def.includes ? [...def.includes] : undefined,
    params: def.params ? [...def.params] : undefined,
    commands: def.commands?.map(command => ({
      ...command,
      additionalParams: command.additionalParams
        ? [...command.additionalParams]
        : undefined
    }))
  }
}

export function loadBehaviorsData(): BehaviorDef[] {
  return behaviours.map(cloneBehaviorDef)
}
