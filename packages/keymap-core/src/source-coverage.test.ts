import { holdTapTemplateCases, sourcePresetCases } from './testing/hold-tap-templates.js'
import { describe, expect, it } from 'vitest'
import * as core from './index.js'
import { inspectLayerOperationSource, sourceModelFingerprint } from './layer-operation-source.js'

const headers = ['behaviors.dtsi', 'behaviors/unicode.dtsi', ...['keys', 'modifiers', 'outputs', 'rgb', 'pointing'].map(name => 'dt-bindings/zmk/' + name + '.h')].map(name => '#include <' + name + '>').join('\n')
const layout = [{x: 0, y: 0}, {x: 1, y: 0}]
const source = (body: string) => headers + '\n#define BASE 0\n/ { chosen { zmk,physical-layout = &physical; }; };\n' +
  '&uc { default-mode = <UC_MODE_LINUX>; };\n&mt { tapping-term-ms = <150>; };\n' +
  '/ { behaviors { ' + body + ' }; keymap { compatible = "zmk,keymap"; base { bindings = <&mo BASE /* line\nmore */ &studio_unlock>; }; }; };'
const hold = 'dual: stable_node { compatible = "zmk,behavior-hold-tap"; #binding-cells = <2>; bindings = <&mo>, <&kp>; flavor = "tap-unless-interrupted"; retro-tap; hold-while-undecided; hold-while-undecided-linger; hold-trigger-on-release; hold-trigger-key-positions = <0 1>; };'
const dance = (binding: string) => 'pair: pair_node { compatible = "zmk,behavior-tap-dance"; #binding-cells = <0>; bindings = <' + binding + '>; };'
const parse = (text: string) => core.parseKeymap(core.parseDtsKeymap(text))

describe('bounded DTS editing', () => {
  it.each(['&hm', '&as', '&rgblayer'])('adds the missing %s definition to a multi-root file', code => {
    const originalSource = headers + '\n/ { settings { enabled; }; };\n' +
      '/ { keymap { compatible = "zmk,keymap"; base { bindings = <&kp A &studio_unlock>; }; }; };\n'
    const draft = parse(originalSource)
    if (code === '&rgblayer') {
      draft.rgbLayerRecipe = true
      draft.layers[0][0] = core.parseKeyBinding('&rgblayer 0 RGB_COLOR_HSB(10,20,30)')
    } else {
      draft.holdTaps = core.ensureHoldTapPreset(undefined, code)
      draft.layers[0][0] = core.parseKeyBinding(code + ' LSHFT A')
    }
    const result = core.buildKeymapCode(layout, draft, { originalSource })
    expect(result.code).toContain('settings { enabled; };')
    expect(result.code).toContain('&studio_unlock')
    expect(result.code.split(code.slice(1) + ':')).toHaveLength(2)
    expect(core.buildKeymapCode(layout, parse(result.code), { originalSource: result.code }).code).toBe(result.code)
  })

  it.each(['&hm', '&as'])('emits %s exactly once with an unrelated source-free definition', code => {
    const draft = core.parseKeymap({ layers: [[code + ' LSHFT A', '&pair']] })
    draft.holdTaps = core.ensureHoldTapPreset(undefined, code)
    draft.behaviorDefinitions = parse(source(dance('&kp B'))).behaviorDefinitions
    const built = core.buildKeymapCode(layout, draft, { allowSourceFreeBehaviors: true })
    expect(built.code.split(code.slice(1) + ':')).toHaveLength(2)
    expect(parse(built.code).behaviorDefinitions?.map(item => item.code)).toEqual([code, '&pair'])
  })

  const template = source(hold).replace(/base \{ bindings = <[^>]+>; \};/, '{{rendered_layers}}')

  it.each(['&hm', '&as'])('reapplies %s on every template save without duplicating definitions', code => {
    let originalSource = source(hold)
    let draft = parse(originalSource)
    draft.holdTaps = core.ensureHoldTapPreset(draft.holdTaps, code)
    for (const key of ['A', 'B', 'C']) {
      const prefix = code === '&hm' ? '&hm LSHFT ' : '&as LS(' + key + ') '
      draft.layers[0][0] = core.parseKeyBinding(prefix + key)
      const built = core.buildKeymapCode(layout, draft, { originalSource, template })
      expect(built.code).toContain(prefix + key)
      expect(built.code.split(code.slice(1) + ':')).toHaveLength(2)
      expect(built.code).toContain(hold)
      originalSource = built.code
      draft = parse(originalSource)
    }
  })

  it.each([
    '#ifdef OPTIONAL\n#include <optional.dtsi>\n#endif\n',
    '#define TERM 220\n&mt { tapping-term-ms = <TERM>; flavor = "balanced"; };\n'
  ])('restores a preset even with incomplete timing metadata after %s', preamble => {
    const template = preamble + '/ { keymap { compatible = "zmk,keymap"; {{rendered_layers}} }; };'
    let originalSource = template.replace('{{rendered_layers}}', 'base { bindings = <&kp A &kp A>; };')
    for (const key of ['A', 'B', 'C']) {
      const draft = parse(originalSource)
      if (key === 'A') draft.holdTaps = core.ensureHoldTapPreset(undefined, '&hm')
      else {
        expect(draft.holdTaps?.map(node => node.code)).toEqual(['&hm'])
        draft.holdTaps = key === 'B' ? [] : undefined
      }
      draft.layers[0][0] = core.parseKeyBinding('&hm LSHFT A')
      draft.layers[0][1] = core.parseKeyBinding('&kp ' + key)
      const built = core.buildKeymapCode(layout, draft, { originalSource, template })
      expect(built.code).toContain(preamble)
      expect(built.code.split('hm:')).toHaveLength(2)
      expect(built.code).toContain('&hm LSHFT A')
      expect(JSON.parse(built.json).holdTaps[0].code).toBe('&hm')
      originalSource = built.code
    }
  })

  it('reapplies editable timing beside an opaque named hold-tap across three saves', () => {
    const opaque = hold.replace('dual: stable_node', 'other: other').replace('retro-tap;', 'tapping-term-ms = <TERM>;')
    const template = '#define TERM 210\n' + source(opaque + ' ' + hold.replace('retro-tap;', 'tapping-term-ms = <200>;'))
      .replace(/base \{ bindings = <[^>]+>; \};/, '{{rendered_layers}}')
    let originalSource = template.replace('{{rendered_layers}}', 'base { bindings = <&dual 0 A &kp A>; };')
    for (const key of ['A', 'B', 'C']) {
      const draft = parse(originalSource)
      const dual = draft.behaviorDefinitions!.find(node => node.code === '&dual')!
      expect(dual.editable).toBe(true)
      if (key === 'A') dual.properties['tapping-term-ms'] = 150
      draft.layers[0][1] = core.parseKeyBinding('&kp ' + key)
      originalSource = core.buildKeymapCode(layout, draft, { originalSource, template }).code
      expect(originalSource).toContain(opaque)
      expect(parse(originalSource).holdTaps?.find(node => node.code === '&dual')?.tappingTermMs).toBe(150)
    }
  })

  it.each(['&hm', '&as'])('handles a bare %s declaration without original DTS', code => {
    const draft = core.parseKeymap({ layers: [[code === '&hm' ? '&hm LSHFT A' : '&as LS(A) A', '&kp B']], holdTaps: [{ code }] })
    const template = '#include "custom.dtsi"\n&mt { tapping-term-ms = <200>; };\n/ { keymap { compatible = "zmk,keymap"; {{rendered_layers}} }; };'
    const paired = core.buildKeymapCode(layout, draft, { template })
    expect(paired.code).toContain('&mt { tapping-term-ms = <200>; };')
    expect(paired.code).not.toContain(code.slice(1) + ':')
    expect(core.isPrimaryKeymapJson(JSON.parse(paired.json))).toBe(true)
    const generated = core.buildKeymapCode(layout, draft)
    expect(parse(generated.code).holdTaps?.find(node => node.code === code)?.tappingTermMs)
      .toBe(core.holdTapPresetFor(code)?.defaults.tappingTermMs)
    expect(core.isPrimaryKeymapJson(JSON.parse(generated.json))).toBe(true)
  })

  it.each(sourcePresetCases)('retains JSON names for $kind $code (template $useTemplate)', row => {
    let { source, json } = row.initial(layout.length)
    for (const key of ['C', 'D', 'E']) {
      const draft = core.parseKeymap(core.hydrateDtsDefinitions(json, core.parseDtsKeymap(source), row.template))
      expect(draft.layer_names).toEqual(row.names)
      expect(draft.holdTaps?.some(node => node.code === row.code)).toBeFalsy()
      draft.layers[0][0] = core.parseKeyBinding(row.binding(key))
      const built = core.buildKeymapCode(layout, draft, { originalSource: source, template: row.template })
      json = JSON.parse(built.json)
      expect(core.isPrimaryKeymapJson(json)).toBe(true)
      expect(json.layer_names).toEqual(row.names)
      expect(json.holdTaps).toEqual([{ code: row.code }])
      expect(core.isPrimaryKeymapJson({ ...json, holdTaps: [] })).toBe(false)
      expect(built.code).not.toContain('layer_layer_')
      source = built.code
      // A companion may be all that is available at the next load.
      const standalone = core.buildKeymapCode(layout, core.parseKeymap(json), {
        template: row.template, originalSource: row.template ? undefined : source
      })
      expect(standalone.code).toBe(source)
      expect(core.isPrimaryKeymapJson(JSON.parse(standalone.json))).toBe(true)
    }
  })

  it.each(holdTapTemplateCases)('preserves $name through three template saves (JSON $withJson)', row => {
    const layers = [[row.initial, '&kp Z']]
    let originalSource = row.original(layers[0])
    let json = { layers, holdTaps: row.initial.startsWith('&hm') ? core.ensureHoldTapPreset([], '&hm') : row.legacy }
    for (const key of ['B', 'C', 'D']) {
      const raw = core.parseDtsKeymap(originalSource)
      const draft = core.parseKeymap(row.withJson ? core.hydrateDtsDefinitions(json, raw, row.template) : raw)
      if (row.name === 'stock becomes symbolic' && key === 'B') {
        expect(draft.holdTaps?.find(node => node.code === '&mt')?.tappingTermMs).toBe(200)
      }
      if (row.name === 'two roots') expect(draft.holdTaps?.[0]?.tappingTermMs).toBe(200)
      if (row.name === 'symbolic preset') draft.holdTaps = core.ensureHoldTapPreset(draft.holdTaps, '&hm')
      draft.layers[0][0] = core.parseKeyBinding(row.binding(key))
      const result = core.buildKeymapCode(layout, draft, { originalSource, template: row.template })
      expect(result.code).toContain(row.keep)
      expect(result.code).toContain(row.binding(key))
      expect(result.code.split('hm:')).toHaveLength(row.template.split('hm:').length)
      json = JSON.parse(result.json)
      expect(json).not.toHaveProperty('readOnlyHoldTapCodes')
      originalSource = result.code
    }
  })

  it('preserves a protected stock timing received from a legacy JSON-only client', () => {
    const row = holdTapTemplateCases.find(row => row.name === 'symbolic stock')!
    const originalSource = row.original([row.initial, '&kp Z'])
    const draft = core.parseKeymap({ layers: [[row.initial, '&kp B']], holdTaps: row.legacy })
    const saved = core.buildKeymapCode(layout, draft, { originalSource, template: row.template })
    expect(saved.code).toContain(row.keep)
    expect(JSON.parse(saved.json).holdTaps).toEqual([])
  })

  it.each(['&hm', '&as'])('installs %s into a new behaviors root on each save', code => {
    const template = headers + '\n/ { settings { enabled; }; };\n/ { keymap { compatible = "zmk,keymap"; {{rendered_layers}} }; };'
    let originalSource = template.replace('{{rendered_layers}}', 'base { bindings = <&kp A &kp Z>; };')
    for (const key of ['A', 'B', 'C']) {
      const draft = parse(originalSource)
      if (key === 'A') draft.holdTaps = core.ensureHoldTapPreset(undefined, code)
      draft.layers[0][0] = core.parseKeyBinding(code === '&hm' ? '&hm LSHFT A' : '&as LS(A) A')
      draft.layers[0][1] = core.parseKeyBinding('&kp ' + key)
      originalSource = core.buildKeymapCode(layout, draft, { originalSource, template }).code
      expect(originalSource.split(code.slice(1) + ':')).toHaveLength(2)
      expect(originalSource).toContain('settings { enabled; };')
      expect(originalSource).toContain('&kp ' + key)
    }
  })

  it.each(['&hm', '&as'])('limits incomplete-coverage splice edits to generated %s timing', code => {
    const preamble = '#define TERM 220\n&mt { tapping-term-ms = <TERM>; };\n'
    const originalSource = preamble + '/ { keymap { compatible = "zmk,keymap"; base { bindings = <&kp A &kp B>; }; }; };'
    const draft = parse(originalSource)
    draft.holdTaps = core.ensureHoldTapPreset([], code)
    draft.layers[0][0] = core.parseKeyBinding(code === '&hm' ? '&hm LSHFT A' : '&as LS(A) A')
    const saved = core.buildKeymapCode(layout, draft, { originalSource }).code
    const edit = (text: string) => {
      const loaded = parse(text)
      return core.withHoldTapEdits(loaded, core.replaceHoldTapTiming(loaded.holdTaps, code, { tappingTermMs: 187 }))
    }
    const next = edit(saved)
    const result = core.buildKeymapCode(layout, next, { originalSource: saved })
    expect(result.code).toBe(saved.replace(/tapping-term-ms = <\d+>;/, 'tapping-term-ms = <187>;'))
    next.behaviorDefinitions![0].bindings = ['&mo', '&kp']
    expect(() => core.buildKeymapCode(layout, next, { originalSource: saved })).toThrow(/coverage/)
    const custom = saved.replace('bindings = <&kp>,', 'retro-tap; bindings = <&kp>,')
    expect(() => core.buildKeymapCode(layout, edit(custom), { originalSource: custom })).toThrow(/coverage/)
  })

  it('refuses a real timing edit to a symbolic stock override', () => {
    const row = holdTapTemplateCases.find(row => row.name === 'symbolic stock')!
    const originalSource = row.original([row.initial, '&kp Z'])
    const draft = parse(originalSource)
    draft.holdTaps = core.replaceHoldTapTiming(draft.holdTaps, '&mt', { tappingTermMs: 175 })
    expect(() => core.buildKeymapCode(layout, draft, { originalSource, template: row.template })).toThrow(/&mt/)
  })

  it('keeps an explicit clear of a previously loaded stock override', () => {
    const row = holdTapTemplateCases.find(row => row.name === 'new stock')!
    const originalSource = row.template.replace('{{rendered_layers}}', 'base { bindings = <&kp A &kp Z>; };')
    const draft = { ...parse(originalSource), holdTaps: [] }
    expect(core.buildKeymapCode(layout, draft, { originalSource, template: row.template }).code).not.toContain('&mt {')
  })

  it('refuses to lose hold-tap properties the timing writer cannot recreate', () => {
    const originalSource = source(hold)
    expect(() => core.buildKeymapCode(layout, parse(originalSource), {
      originalSource, template: template.replace(hold, '')
    })).toThrow(/recreate &dual/)
  })

  it('refuses to publish a template referencing a missing preset without a definition', () => {
    const draft = core.parseKeymap({ layers: [['&hm LSHFT A', '&kp B']] })
    expect(() => core.buildKeymapCode(layout, draft, { template })).toThrow(/&hm/)
  })

  it.each(['legacy', 'editor', 'definition'])('reapplies the %s timing edit to the template on subsequent saves', kind => {
    const originalSource = source(hold.replace('retro-tap;', 'retro-tap; tapping-term-ms = <200>;'))
    let draft = parse(originalSource)
    const timing = core.replaceHoldTapTiming(draft.holdTaps, '&dual', { tappingTermMs: 150, quickTapMs: 0 })
    if (kind === 'legacy') draft.holdTaps = timing
    if (kind === 'editor') draft = core.withHoldTapEdits(draft, timing)
    if (kind === 'definition') {
      draft.behaviorDefinitions![0].properties['tapping-term-ms'] = 150
      draft.behaviorDefinitions![0].properties['quick-tap-ms'] = 0
    }
    const result = core.buildKeymapCode(layout, draft, { originalSource, template })
    const actual = parse(result.code)
    expect(actual.holdTaps?.find(node => node.code === '&dual')).toMatchObject({ tappingTermMs: 150, quickTapMs: 0 })
    expect(result.code).toContain('dual: stable_node')
    expect(result.code).toContain('hold-trigger-key-positions = <0 1>')
    const reload = core.parseKeymap(JSON.parse(result.json))
    expect(reload.behaviorDefinitions).toEqual(actual.behaviorDefinitions)
    expect(core.buildKeymapCode(layout, reload, { originalSource: result.code, template }).code).toBe(result.code)
  })

  it.each(['bindings', 'rename', 'delete', 'flag'])('rejects structural template edits to %s', change => {
    const originalSource = source(hold)
    const draft = parse(originalSource)
    const def = draft.behaviorDefinitions![0]
    if (change === 'bindings') def.bindings = ['&kp', '&kp']
    if (change === 'rename') { def.label = 'other'; def.code = '&other' }
    if (change === 'delete') draft.behaviorDefinitions = []
    if (change === 'flag') delete def.properties['retro-tap']
    expect(() => core.buildKeymapCode(layout, draft, { originalSource, template })).toThrow(/template/i)
  })

  it('round trips constants and overlays and warns about comments only on an actual rewrite', () => {
    const originalSource = source(hold)
    const { model } = inspectLayerOperationSource(originalSource)
    expect(core.buildKeymapCode(layout, model, {originalSource}).code).toBe(originalSource)
    const draft = core.cloneParsedKeymap(model)
    const def = draft.behaviorDefinitions![0]
    def.properties['display-name'] = 'New name'
    def.properties['hold-trigger-key-positions'] = [1]
    def.bindings = ['&kp', '&kp']
    expect(sourceModelFingerprint(draft)).not.toBe(sourceModelFingerprint(model))
    draft.holdTaps = core.replaceHoldTapTiming(draft.holdTaps, '&mt', { tappingTermMs: 200 })
    draft.layers[0][0] = core.parseKeyBinding('&uc UC_DE_AE')
    const result = core.buildKeymapCode(layout, draft, {originalSource})
    expect(result.warnings).toContain('binding_comments_flattened')
    expect(result.code).toContain('dual: stable_node')
    expect(result.code).toContain('&studio_unlock')
    expect(result.code).toContain('display-name = "New name"')
    expect(result.code).toContain('tapping-term-ms = <200>')
    expect(inspectLayerOperationSource(result.code).model.behaviorDefinitions).toEqual(draft.behaviorDefinitions)
    expect(core.parseKeymap(JSON.parse(result.json)).holdTaps).toEqual(parse(result.code).holdTaps)
  })
  it('allows independent additions beside opaque nodes while refusing unproved deletion', () => {
    const opaque = 'private: private_node { compatible = "vendor,unknown"; #binding-cells = <0>; };'
    const text = '#include <behaviors/sharp_mip_art_next.dtsi>\n' + source(opaque + hold)
    const draft = parse(text)
    expect(draft.behaviorDefinitions![0].editable).toBe(false)
    const next = parse(source(dance('&kp A'))).behaviorDefinitions![0]
    draft.behaviorDefinitions!.push(next)
    draft.behaviorDefinitions![1].properties['display-name'] = 'Dual'
    const code = core.buildKeymapCode(layout, draft, { originalSource: text }).code
    expect(code).toContain(opaque)
    expect(code).toContain('pair: pair_node')
    expect(core.behaviorDeletePreflight(code, '&pair').ok).toBe(false)
    next.code = '&BASE'
    next.label = 'BASE'
    expect(() => core.buildKeymapCode(layout, draft, { originalSource: text })).toThrow(/collides/)
  })
  it.each(['&rgb_ug', '&kp A', '&uc', '&gresc'])('rejects invalid forwarded children such as %s', ref => {
    const text = source(hold.replace('&mo', ref))
    expect(parse(text).behaviorDefinitions![0].editable).toBe(false)
  })
  it('refuses competing writes to one timing property', () => {
    const originalSource = source(hold)
    const model = parse(originalSource)
    model.behaviorDefinitions![0].properties['quick-tap-ms'] = 1
    model.holdTaps = core.replaceHoldTapTiming(model.holdTaps, '&dual', {quickTapMs: 2})
    expect(() => core.buildKeymapCode(layout, model, {originalSource})).toThrow(/conflict/i)
  })
  it('preserves symbolic masks and distinguishes absent, zero and unsupported', () => {
    const text = source('pair: stable { compatible = "zmk,behavior-mod-morph"; #binding-cells = <0>; bindings = <&kp A>, <&kp B>; mods = <(MOD_LSFT|MOD_RSFT)>; };')
    const draft = parse(text)
    const def = draft.behaviorDefinitions![0]
    expect(def.properties).toEqual({mods: 34})
    def.properties['keep-mods'] = 0
    const code = core.buildKeymapCode(layout, draft, {originalSource: text}).code
    expect(code).toContain('<(MOD_LSFT|MOD_RSFT)>')
    expect(parse(code).behaviorDefinitions![0].properties).toEqual({mods: 34, 'keep-mods': 0})
    expect(parse(text.replace('MOD_LSFT','UNKNOWN')).behaviorDefinitions![0].editable).toBe(false)
  })
  it.each(['&uc UC_DE_AE', '&uc 0x41 0', '&mkp LCLK', '&sk LSHFT', '&rgb_ug RGB_TOG', '&out OUT_USB', '&key_repeat', '&gresc', '&bootloader'])('validates %s', binding => {
    expect(parse(source(dance(binding))).behaviorDefinitions![0].editable).toBe(true)
  })
  it.each(['&uc UC_UNKNOWN', '&uc 0xd800 0', '&mkp BAD', '&out RGB_TOG', '&sk BAD', '&bootloader 0', '&rgb_ug RGB_BAD'])('rejects %s', binding => {
    expect(parse(source(dance(binding))).behaviorDefinitions![0].editable).toBe(false)
  })
  it.each([
    ['caps-word', 0, 'continue-list = <1 2>;'],
    ['key-repeat', 0, 'usage-pages = <7 12>;'],
    ['input-two-axis', 1, 'x-input-code = <0>; y-input-code = <1>; time-to-max-speed-ms = <200>; trigger-period-ms = <16>; delay-ms = <0>; acceleration-exponent = <1>;']
  ])('inspects childless %s', (family, cells, props) => {
    const text = source('custom: stable { compatible = "zmk,behavior-' + family + '"; #binding-cells = <' + cells + '>; ' + props + ' };')
    const {model, schemas} = inspectLayerOperationSource(text)
    expect(schemas.get('&custom')).toHaveLength(cells)
    expect(core.buildKeymapCode(layout, model, {originalSource: text}).code).toBe(text)
  })
  it('retains combo order independently of overlap detection', () => {
    const combos = ['one','two'].map((id,i) => ({id, binding:'&kp A', keyPositions:i ? [1,0] : [0,1]}))
    const originalSource = core.spliceCombosIntoDts(source(''), combos)
    const before = inspectLayerOperationSource(originalSource).model
    const after = core.cloneParsedKeymap(before)
    after.combos!.reverse()
    expect(core.diffKeymaps(before, after)).toHaveLength(1)
    expect(core.comboChordOverlap(after.combos!)).toBeTruthy()
    expect(parse(core.buildKeymapCode(layout, after, {originalSource}).code).combos).toEqual(after.combos)
  })
})
