import type { KeyBindingNode, LayoutKey, ParsedKeymap } from './types.js'
import { decodeStudioHid, STUDIO_KEYCODES } from './keycodes.js'
import { UNICODE_ALIASES, unicodeBinding, unicodeCodePoint } from './unicode.js'

// Structural subset of decoded @zmkfirmware/zmk-studio-ts-client 0.0.18.
// No transport dependency: callers supply responses from one current session.
export interface StudioBehaviorBinding {
  /** sint32 on a binding, unlike the uint32 behavior-list/detail IDs. */
  behaviorId: number
  /** Both parameter cells are uint32, even when metadata describes signed ranges. */
  param1: number
  param2: number
}

export interface StudioParameterValue {
  name: string
  nil?: Record<string, never>
  constant?: number
  range?: { min: number; max: number }
  hidUsage?: { keyboardMax: number; consumerMax: number }
  layerId?: Record<string, never>
}

export interface StudioBehaviorDetails {
  id: number
  displayName: string
  metadata: Array<{ param1: StudioParameterValue[]; param2: StudioParameterValue[] }>
}

export interface StudioPhysicalLayouts {
  activeLayoutIndex: number
  layouts: Array<{
    name: string
    keys: Array<{ width: number; height: number; x: number; y: number; r: number; rx: number; ry: number }>
  }>
}

type StudioRpcResponse<T> = T & { requestId?: number }

/** Full RPC response envelopes, not flattened values or devicetree input. */
export interface StudioRpcSessionResponses {
  getLockState: StudioRpcResponse<{ core: { getLockState: number } }>
  listAllBehaviors: StudioRpcResponse<{ behaviors: { listAllBehaviors: { behaviors: number[] } } }>
  getBehaviorDetails: Array<StudioRpcResponse<{ behaviors: { getBehaviorDetails: StudioBehaviorDetails } }>>
  getPhysicalLayouts: StudioRpcResponse<{ keymap: { getPhysicalLayouts: StudioPhysicalLayouts } }>
  getKeymap: StudioRpcResponse<{ keymap: { getKeymap: {
    layers: Array<{ id: number; name: string; bindings: StudioBehaviorBinding[] }>
    availableLayers: number
    maxLayerNameLength: number
  } } }>
}

/** Numeric trees are session-local RPC identities, never file-export bindings. */
export interface StudioRpcSelection {
  source: 'usb'
  layout: LayoutKey[]
  keymap: ParsedKeymap
  studio: {
    layerIds: number[]
    behaviors: StudioBehaviorDetails[]
    physicalLayouts: StudioPhysicalLayouts
    availableLayers: number
    maxLayerNameLength: number
  }
}

export type StudioRpcUnavailable = {
  status: 'unavailable'
  reason: 'missing-session' | 'locked' | 'lock-state-unavailable' | 'missing-response'
  path?: string
}

export type StudioRpcSessionResult =
  | { status: 'ready'; selection: StudioRpcSelection }
  | StudioRpcUnavailable
  | StudioRpcRefusal

export type StudioRpcRefusalReason =
  | 'combos' | 'conditional-layers' | 'encoder-sensor-bindings'
  | 'macro-definitions' | 'custom-behavior-definitions'
  | 'invalid-response' | 'unsupported-field' | 'invalid-active-layout'
  | 'binding-count-mismatch' | 'duplicate-layer-id' | 'duplicate-behavior-id'
  | 'unknown-behavior-id' | 'orphaned-behavior-id' | 'missing-behavior-details'
  | 'invalid-binding' | 'invalid-location' | 'metadata-refusal' | 'missing-unicode-parameter-set'

export type StudioRpcRefusal = { status: 'refused'; reason: StudioRpcRefusalReason; path: string }

const unsupportedFields = new Map<string, StudioRpcRefusalReason>([
  ['combos', 'combos'],
  ['conditionalLayers', 'conditional-layers'],
  ['sensorBindings', 'encoder-sensor-bindings'],
  ['macros', 'macro-definitions'],
  ['behaviorDefinitions', 'custom-behavior-definitions'],
  ['holdTaps', 'custom-behavior-definitions']
])

function unsupportedContent(input: unknown): StudioRpcRefusal | undefined {
  const physical = member(member(member(input, 'getPhysicalLayouts'), 'keymap'), 'getPhysicalLayouts')
  const layouts = member(physical, 'layouts')
  const activeIndex = member(physical, 'activeLayoutIndex')
  const keys = Array.isArray(layouts) && typeof activeIndex === 'number' && Number.isInteger(activeIndex) && activeIndex >= 0
    ? member(layouts[activeIndex], 'keys') : undefined
  const keyCount = Array.isArray(keys) ? keys.length : undefined
  const pending = [{ value: input, path: '' }]
  const seen = new Set<object>()
  while (pending.length) {
    const { value, path } = pending.pop()!
    if (!value || typeof value !== 'object' || seen.has(value)) continue
    seen.add(value)
    // Firmware-sized binding arrays may contain opaque, unused tail slots.
    const visible = Array.isArray(value) && keyCount !== undefined && /^getKeymap\.keymap\.getKeymap\.layers\.\d+\.bindings$/.test(path)
      ? value.slice(0, keyCount) : value
    for (const [key, child] of Object.entries(visible)) {
      const childPath = path ? `${path}.${key}` : key
      const reason = unsupportedFields.get(key)
      if (reason && child !== undefined) return { status: 'refused', reason, path: childPath }
      pending.push({ value: child, path: childPath })
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function member(value: unknown, key: string): unknown {
  return isRecord(value) && Object.hasOwn(value, key) ? value[key] : undefined
}

class SessionMappingError extends Error {
  constructor(readonly result: StudioRpcUnavailable | StudioRpcRefusal) {
    super(`${result.reason}: ${result.path ?? ''}`)
  }
}

function requireValid(condition: unknown, path: string, reason: StudioRpcRefusalReason = 'invalid-response'): asserts condition {
  if (!condition) throw new SessionMappingError({ status: 'refused', reason, path })
}

function record(value: unknown, keys: readonly string[], path: string): Record<string, unknown> {
  requireValid(isRecord(value), path)
  for (const key of Object.keys(value)) {
    // Generated protobuf objects include inactive optional fields as undefined.
    requireValid(value[key] === undefined || keys.includes(key), path ? `${path}.${key}` : key, 'unsupported-field')
  }
  return value
}

function array(value: unknown, path: string, nonempty = false): unknown[] {
  requireValid(Array.isArray(value) && (!nonempty || value.length > 0), path)
  for (let index = 0; index < value.length; index++) requireValid(Object.hasOwn(value, index), `${path}.${index}`)
  return value
}

function integer(value: unknown, path: string, min = 0, max = 0xffffffff): number {
  requireValid(typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max, path)
  return value
}

function text(value: unknown, path: string): void {
  requireValid(typeof value === 'string', path)
}

function response(value: unknown, subsystem: string, method: string, path = method): unknown {
  const payload = member(member(value, subsystem), method)
  if (payload === undefined) throw new SessionMappingError({ status: 'unavailable', reason: 'missing-response', path })
  const envelope = record(value, ['requestId', subsystem], path)
  if (envelope.requestId !== undefined) integer(envelope.requestId, `${path}.requestId`)
  record(envelope[subsystem], [method], `${path}.${subsystem}`)
  return payload
}

function validateParameter(value: unknown, path: string): void {
  const variants = ['nil', 'constant', 'range', 'hidUsage', 'layerId']
  const entry = record(value, ['name', ...variants], path)
  text(entry.name, `${path}.name`)
  const present = variants.filter(key => entry[key] !== undefined)
  requireValid(present.length === 1, path)
  const kind = present[0]
  const detailPath = `${path}.${kind}`
  if (kind === 'constant') integer(entry.constant, detailPath)
  else if (kind === 'range') {
    const range = record(entry.range, ['min', 'max'], detailPath)
    const min = integer(range.min, `${detailPath}.min`, -0x80000000, 0x7fffffff)
    const max = integer(range.max, `${detailPath}.max`, -0x80000000, 0x7fffffff)
    requireValid(min <= max, detailPath)
  } else if (kind === 'hidUsage') {
    const hid = record(entry.hidUsage, ['keyboardMax', 'consumerMax'], detailPath)
    integer(hid.keyboardMax, `${detailPath}.keyboardMax`)
    integer(hid.consumerMax, `${detailPath}.consumerMax`)
  } else record(entry[kind], [], detailPath)
}

function validateMetadata(input: unknown, path: string): void {
  for (const [mi, value] of array(input, path).entries()) {
    const setPath = `${path}.${mi}`
    const set = record(value, ['param1', 'param2'], setPath)
    for (const key of ['param1', 'param2']) {
      for (const [vi, value] of array(set[key], `${setPath}.${key}`).entries()) validateParameter(value, `${setPath}.${key}.${vi}`)
    }
  }
}

function validateSession(input: unknown): StudioRpcSessionResponses {
  const session = record(input, ['getLockState', 'listAllBehaviors', 'getBehaviorDetails', 'getPhysicalLayouts', 'getKeymap'], '')
  response(session.getLockState, 'core', 'getLockState')
  const behaviorList = record(response(session.listAllBehaviors, 'behaviors', 'listAllBehaviors'), ['behaviors'], 'listAllBehaviors.behaviors.listAllBehaviors')
  const behaviorIds = new Set<number>()
  for (const [i, value] of array(behaviorList.behaviors, 'listAllBehaviors.behaviors.listAllBehaviors.behaviors').entries()) {
    const path = `listAllBehaviors.behaviors.listAllBehaviors.behaviors.${i}`
    const id = integer(value, path)
    requireValid(!behaviorIds.has(id), path, 'duplicate-behavior-id')
    behaviorIds.add(id)
  }
  if (session.getBehaviorDetails === undefined) throw new SessionMappingError({ status: 'unavailable', reason: 'missing-response', path: 'getBehaviorDetails' })
  const detailIds = new Set<number>()
  for (const [i, value] of array(session.getBehaviorDetails, 'getBehaviorDetails').entries()) {
    const path = `getBehaviorDetails.${i}.behaviors.getBehaviorDetails`
    const details = record(response(value, 'behaviors', 'getBehaviorDetails', `getBehaviorDetails.${i}`), ['id', 'displayName', 'metadata'], path)
    const id = integer(details.id, `${path}.id`)
    requireValid(!detailIds.has(id), `${path}.id`, 'duplicate-behavior-id')
    requireValid(behaviorIds.has(id), `${path}.id`, 'unknown-behavior-id')
    detailIds.add(id)
    text(details.displayName, `${path}.displayName`)
    validateMetadata(details.metadata, `${path}.metadata`)
  }
  requireValid(detailIds.size === behaviorIds.size, 'getBehaviorDetails', 'missing-behavior-details')

  const physicalPath = 'getPhysicalLayouts.keymap.getPhysicalLayouts'
  const physical = record(response(session.getPhysicalLayouts, 'keymap', 'getPhysicalLayouts'), ['activeLayoutIndex', 'layouts'], physicalPath)
  const layouts = array(physical.layouts, `${physicalPath}.layouts`, true)
  requireValid(typeof physical.activeLayoutIndex === 'number' && Number.isInteger(physical.activeLayoutIndex) &&
    physical.activeLayoutIndex >= 0 && physical.activeLayoutIndex < layouts.length, `${physicalPath}.activeLayoutIndex`, 'invalid-active-layout')
  let keyCount = 0
  for (const [i, value] of layouts.entries()) {
    const path = `${physicalPath}.layouts.${i}`
    const layout = record(value, ['name', 'keys'], path)
    text(layout.name, `${path}.name`)
    const keys = array(layout.keys, `${path}.keys`, true)
    if (i === physical.activeLayoutIndex) keyCount = keys.length
    for (const [ki, value] of keys.entries()) {
      const keyPath = `${path}.keys.${ki}`
      const attrs = ['width', 'height', 'x', 'y', 'r', 'rx', 'ry']
      const key = record(value, attrs, keyPath)
      for (const attr of attrs) integer(key[attr], `${keyPath}.${attr}`, attr === 'width' || attr === 'height' ? 1 : -0x80000000, 0x7fffffff)
    }
  }

  const keymapPath = 'getKeymap.keymap.getKeymap'
  const keymap = record(response(session.getKeymap, 'keymap', 'getKeymap'), ['layers', 'availableLayers', 'maxLayerNameLength'], keymapPath)
  integer(keymap.availableLayers, `${keymapPath}.availableLayers`)
  integer(keymap.maxLayerNameLength, `${keymapPath}.maxLayerNameLength`)
  const layerIds = new Set<number>()
  for (const [i, value] of array(keymap.layers, `${keymapPath}.layers`, true).entries()) {
    const path = `${keymapPath}.layers.${i}`
    const layer = record(value, ['id', 'name', 'bindings'], path)
    const id = integer(layer.id, `${path}.id`)
    requireValid(!layerIds.has(id), `${path}.id`, 'duplicate-layer-id')
    layerIds.add(id)
    text(layer.name, `${path}.name`)
    requireValid(Array.isArray(layer.bindings), `${path}.bindings`)
    requireValid(layer.bindings.length >= keyCount, `${path}.bindings`, 'binding-count-mismatch')
    const bindings = array(layer.bindings.slice(0, keyCount), `${path}.bindings`)
    for (const [bi, value] of bindings.entries()) {
      const bindingPath = `${path}.bindings.${bi}`
      const binding = record(value, ['behaviorId', 'param1', 'param2'], bindingPath)
      const behaviorId = integer(binding.behaviorId, `${bindingPath}.behaviorId`, -0x80000000, 0x7fffffff)
      // Only a visible, unadvertised zero is an orphan. Firmware may
      // advertise ID zero, and hidden tail cells are padding.
      requireValid(behaviorId !== 0 || behaviorIds.has(0), bindingPath + '.behaviorId', 'orphaned-behavior-id')
      requireValid(behaviorIds.has(behaviorId), `${bindingPath}.behaviorId`, 'unknown-behavior-id')
      integer(binding.param1, `${bindingPath}.param1`)
      integer(binding.param2, `${bindingPath}.param2`)
    }
  }
  // Every visible binding, required field and supported optional metadata has been checked.
  return input as StudioRpcSessionResponses
}

function bindingNode(binding: StudioBehaviorBinding): KeyBindingNode {
  return {
    value: binding.behaviorId,
    params: [binding.param1, binding.param2].map(value => ({ value, params: [] }))
  }
}

/**
 * Map only the active physical layout's key slots, not a complete firmware document. The
 * caller owns session freshness/disconnects; an old unlocked response is not
 * live authorization. Missing reads never become a successful empty selection.
 */
export function mapStudioRpcSession(input: unknown): StudioRpcSessionResult {
  if (input == null) return { status: 'unavailable', reason: 'missing-session' }
  const lockState = member(member(member(input, 'getLockState'), 'core'), 'getLockState')
  if (lockState !== 1) return {
    status: 'unavailable', reason: lockState === 0 ? 'locked' : 'lock-state-unavailable'
  }
  const unsupported = unsupportedContent(input)
  if (unsupported) return unsupported
  try {
    return selectionFromSession(validateSession(input))
  } catch (error) {
    if (error instanceof SessionMappingError) return error.result
    throw error
  }
}

function selectionFromSession(session: StudioRpcSessionResponses): StudioRpcSessionResult {
  const physicalLayouts = structuredClone(session.getPhysicalLayouts.keymap.getPhysicalLayouts)
  const activeLayout = physicalLayouts.layouts[physicalLayouts.activeLayoutIndex]
  const keymap = session.getKeymap.keymap.getKeymap
  const details = new Map(session.getBehaviorDetails.map(response => {
    const details = response.behaviors.getBehaviorDetails
    return [details.id, details] as const
  }))
  return {
    status: 'ready',
    selection: {
      source: 'usb',
      layout: activeLayout.keys.map(key => ({
        x: key.x / 100, y: key.y / 100, w: key.width / 100, h: key.height / 100,
        r: key.r / 100, rx: key.rx / 100, ry: key.ry / 100
      })),
      keymap: {
        layer_names: keymap.layers.map(layer => layer.name),
        layers: keymap.layers.map(layer => layer.bindings.slice(0, activeLayout.keys.length).map(bindingNode))
      },
      studio: {
        layerIds: keymap.layers.map(layer => layer.id),
        behaviors: session.listAllBehaviors.behaviors.listAllBehaviors.behaviors.map(id => structuredClone(details.get(id)!)),
        physicalLayouts,
        availableLayers: keymap.availableLayers,
        maxLayerNameLength: keymap.maxLayerNameLength
      }
    }
  }
}

export interface StudioSetLayerBindingRequest {
  keymap: { setLayerBinding: { layerId: number; keyPosition: number; binding: StudioBehaviorBinding } }
}

export type StudioSetLayerBindingResult =
  | { status: 'encoded'; request: StudioSetLayerBindingRequest }
  | StudioRpcUnavailable
  | StudioRpcRefusal

/**
 * Lossless encoding only, not write authorization. Both wire parameter cells
 * must be present (including zeros); aliases and nested expressions refuse.
 * The caller must check current lock/session identity and metadata acceptance
 * before sending. This function never sends, saves or advances a baseline.
 */
export function buildStudioSetLayerBinding(
  session: unknown,
  layerIndex: number,
  keyPosition: number,
  binding: KeyBindingNode
): StudioSetLayerBindingResult {
  const mapped = mapStudioRpcSession(session)
  if (mapped.status !== 'ready') return mapped
  const { selection } = mapped
  if (!Number.isInteger(layerIndex) || layerIndex < 0 || layerIndex >= selection.studio.layerIds.length ||
      !Number.isInteger(keyPosition) || keyPosition < 0 || keyPosition >= selection.layout.length) {
    return { status: 'refused', reason: 'invalid-location', path: 'layerIndex/keyPosition' }
  }
  let wireBinding: StudioBehaviorBinding
  try {
    const node = record(binding, ['value', 'params'], 'binding')
    const behaviorId = integer(node.value, 'binding.value', -0x80000000, 0x7fffffff)
    const params = array(node.params, 'binding.params')
    requireValid(params.length === 2, 'binding.params')
    const values = params.map((value, index) => {
      const path = `binding.params.${index}`
      const param = record(value, ['value', 'params'], path)
      requireValid(array(param.params, `${path}.params`).length === 0, `${path}.params`)
      return integer(param.value, `${path}.value`)
    })
    wireBinding = { behaviorId, param1: values[0], param2: values[1] }
  } catch (error) {
    if (error instanceof SessionMappingError) return {
      status: 'refused', reason: 'invalid-binding', path: error.result.path ?? 'binding'
    }
    throw error
  }
  if (!selection.studio.behaviors.some(behavior => behavior.id === wireBinding.behaviorId)) {
    return { status: 'refused', reason: 'unknown-behavior-id', path: 'binding.value' }
  }
  return {
    status: 'encoded',
    request: { keymap: { setLayerBinding: {
      layerId: selection.studio.layerIds[layerIndex], keyPosition, binding: wireBinding
    } } }
  }
}

function matchesParameter(option: StudioParameterValue, value: number, layers: number[]): boolean {
  if (option.nil) return value === 0
  if (option.constant !== undefined) return value === option.constant
  if (option.range) return value >= option.range.min && value <= option.range.max
  if (option.layerId) return layers.includes(value)
  if (option.hidUsage) {
    // All eight bits of the high byte are independent left/right modifier flags.
    const { page, id } = decodeStudioHid(value)
    // Studio advertises the ordinary key limit separately from the eight
    // standalone modifier usages, even on keyboards capped at 0x67.
    if (page === 7) return (id > 0 && id <= option.hidUsage.keyboardMax) || (id >= 0xe0 && id <= 0xe7)
    return page === 12 && id > 0 && id <= option.hidUsage.consumerMax
  }
  return false
}

export function studioParameterSet(details: StudioBehaviorDetails, param1: number, param2: number, layers: number[]) {
  const accepts = (value: number, options: StudioParameterValue[]) =>
    options.length ? options.some(option => matchesParameter(option, value, layers)) : value === 0
  // Only reached after a successful, ID-matched details reply. An absent
  // response or missing metadata fails envelope validation before this step.
  if (details.metadata.length === 0 && param1 === 0 && param2 === 0) return { param1: [], param2: [] }
  return details.metadata.find(set => accepts(param1, set.param1) && accepts(param2, set.param2))
}

export function studioKeycodeChoices(options: StudioParameterValue[]) {
  const hid = options.filter(option => option.hidUsage)
  return STUDIO_KEYCODES.filter(({ usage }) => hid.some(option => matchesParameter(option, usage, [])))
}

/** One advertised parameter set must accept BOTH wire cells; absence is not proof. */
export function buildValidatedStudioSetLayerBinding(
  session: unknown, layerIndex: number, keyPosition: number, binding: KeyBindingNode
): StudioSetLayerBindingResult {
  const encoded = buildStudioSetLayerBinding(session, layerIndex, keyPosition, binding)
  if (encoded.status !== 'encoded') return encoded
  const mapped = mapStudioRpcSession(session)
  if (mapped.status !== 'ready') return mapped
  const { behaviorId, param1, param2 } = encoded.request.keymap.setLayerBinding.binding
  const details = mapped.selection.studio.behaviors.find(item => item.id === behaviorId)!
  if (!studioParameterSet(details, param1, param2, mapped.selection.studio.layerIds)) {
    return { status: 'refused', reason: 'metadata-refusal', path: 'binding.params' }
  }
  return encoded
}

export type StudioUnicodeMetadataResult =
  | { status: 'accepted' }
  | StudioRpcUnavailable
  | StudioRpcRefusal

/**
 * Probe a decoded getBehaviorDetails response for already-expanded Unicode cells.
 * The caller supplies the resolved firmware behavior ID; display names are not aliases.
 * Acceptance is not session freshness, write authorization, an RPC send or persistence.
 */
export function validateStudioUnicodeMetadata(
  input: unknown, binding: StudioBehaviorBinding
): StudioUnicodeMetadataResult {
  try {
    const wire = record(binding, ['behaviorId', 'param1', 'param2'], 'binding')
    integer(wire.behaviorId, 'binding.behaviorId', 0, 0x7fffffff)
    const param1 = integer(wire.param1, 'binding.param1')
    const param2 = integer(wire.param2, 'binding.param2')
    if (param1 === 0xffffff) {
      requireValid(param2 <= 5, 'binding.param2')
    } else {
      requireValid(unicodeCodePoint(param1) !== null, 'binding.param1')
      requireValid(unicodeCodePoint(param2) !== null, 'binding.param2')
    }
  } catch (error) {
    if (error instanceof SessionMappingError) return {
      status: 'refused', reason: 'invalid-binding', path: error.result.path ?? 'binding'
    }
    throw error
  }
  const path = 'getBehaviorDetails.behaviors.getBehaviorDetails'
  try {
    const details = record(response(input, 'behaviors', 'getBehaviorDetails'), ['id', 'displayName', 'metadata'], path)
    const id = integer(details.id, `${path}.id`)
    requireValid(id === binding.behaviorId, `${path}.id`, 'unknown-behavior-id')
    text(details.displayName, `${path}.displayName`)
    const missingSet: StudioRpcRefusal = {
      status: 'refused', reason: 'missing-unicode-parameter-set', path: `${path}.metadata`
    }
    // A driver without .parameter_metadata yields no usable numeric set.
    if (details.metadata === undefined) return missingSet
    validateMetadata(details.metadata, `${path}.metadata`)
    const accepts = (value: number, options: StudioParameterValue[]): boolean => options.some(option =>
      option.constant === value || (option.range !== undefined && value >= option.range.min && value <= option.range.max))
    const metadata = details.metadata as StudioBehaviorDetails['metadata']
    return metadata.some(set => accepts(binding.param1, set.param1) && accepts(binding.param2, set.param2))
      ? { status: 'accepted' } : missingSet
  } catch (error) {
    if (error instanceof SessionMappingError) return error.result
    throw error
  }
}

/** Display hint only. A matching name alone never authorizes or selects a Unicode write. */
export function studioUnicodePair(details: StudioBehaviorDetails, binding: StudioBehaviorBinding, explicitId?: number) {
  const hint = explicitId === details.id || /\b(uc|unicode)\b/i.test(details.displayName) ||
    details.metadata.some(set => set.param1.some(o => /normal|unicode|code ?point/i.test(o.name)) &&
      set.param2.some(o => /shift/i.test(o.name)))
  if (!hint || binding.param1 === 0xffffff) return null
  const result = validateStudioUnicodeMetadata({ behaviors: { getBehaviorDetails: details } }, binding)
  return result.status === 'accepted' ? [binding.param1, binding.param2] as const : null
}

/** Literal characters, including digits and spaces. Empty Shift means the zero sentinel. */
export function studioCharacterBinding(normal: string, shift: string): KeyBindingNode | null {
  if ([...normal].length !== 1 || [...shift].length > 1) return null
  const base = unicodeCodePoint(normal.codePointAt(0)!)
  const shifted = unicodeCodePoint(shift.codePointAt(0) ?? 0)
  return base === null || shifted === null ? null : unicodeBinding(base, shifted)
}

/** Suggestions are advisory. The write path still probes the selected ID again. */
export function studioUnicodeAliases(details: StudioBehaviorDetails) {
  const response = { behaviors: { getBehaviorDetails: details } }
  return UNICODE_ALIASES.filter(alias => validateStudioUnicodeMetadata(response, {
    behaviorId: details.id, param1: alias.normal, param2: alias.shift
  }).status === 'accepted')
}

export function studioParameterLegend(
  options: StudioParameterValue[], value: number, layers: number[], names: string[]
): { label: string; hid?: boolean; layer?: boolean } {
  const option = options.find(item => matchesParameter(item, value, layers))
  if (!options.length || option?.nil) return { label: '' }
  if (option?.hidUsage) return { label: decodeStudioHid(value).label, hid: true }
  if (option?.layerId) return { label: names[layers.indexOf(value)] || `Layer ${value}`, layer: true }
  if (option?.constant !== undefined && option.name) return { label: option.name }
  return { label: String(value) }
}

/** Combine alternatives for the first cell, then constrain the second to
 * sets accepting the chosen first cell. An empty option list means zero. */
export function studioCellOptions(details: StudioBehaviorDetails | undefined, layers: number[], first?: number) {
  const sets = details?.metadata.length === 0 ? [{ param1: [], param2: [] }] : details?.metadata ?? []
  const options = (values: StudioParameterValue[]): StudioParameterValue[] =>
    values.length ? values : [{ name: 'Unused', nil: {} }]
  return [
    sets.flatMap(set => options(set.param1)),
    sets.filter(set => first !== undefined && options(set.param1).some(option => matchesParameter(option, first, layers)))
      .flatMap(set => options(set.param2))
  ]
}
