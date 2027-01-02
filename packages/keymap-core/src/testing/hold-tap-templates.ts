// Shared by the core writer and both repository adapter round-trip tests.
const hm = 'hm: hm { compatible = "zmk,behavior-hold-tap"; #binding-cells = <2>; bindings = <&kp>, <&kp>; tapping-term-ms = <200>; };'
const behaviors = '/ { behaviors { ' + hm + ' }; };'
const symbolic = '#define TERM 220\n&mt { tapping-term-ms = <TERM>; };\n'
const stock = '&mt { tapping-term-ms = <200>; };\n'
const keymap = '/ { keymap { compatible = "zmk,keymap"; {{rendered_layers}} }; };'
const inline = (node: string) => keymap.replace('/ {', '/ { behaviors { ' + node + ' };')
const branches = '\n#ifdef SHORT\n' + hm + '\n#else\n' + hm.replace('200', '300') + '\n#endif\n'
const external = '#include "custom.dtsi"\n'
const cases = [
  { name: 'two roots', body: behaviors + '\n' + keymap, keep: hm, initial: '&kp A' },
  { name: 'reverse roots', body: keymap + '\n' + behaviors, keep: hm },
  { name: 'overlay', body: '&{/behaviors} { ' + hm + ' };\n' + keymap, keep: hm },
  { name: 'direct', body: keymap.replace('/ {', '/ { ' + hm), keep: hm },
  { name: 'unlabelled', body: inline(hm.slice(4)), keep: hm.slice(4), initial: '&kp A', stockOnly: true },
  { name: 'external', body: external + keymap, keep: external },
  { name: 'helper macro', body: 'MAKE_HOLD_TAP(hm)\n' + keymap, keep: 'MAKE_HOLD_TAP(hm)' },
  { name: 'branches', body: inline(branches), keep: branches },
  { name: 'symbolic preset', body: '#define TERM 220\n' + inline(hm.replace('200', 'TERM')),
    keep: hm.replace('200', 'TERM'), initial: '&kp A' },
  { name: 'symbolic stock', body: symbolic + keymap, keep: symbolic, stockOnly: true, initial: '&mt LSHFT A' },
  { name: 'new stock', body: stock + keymap, previous: keymap, keep: stock, stockOnly: true, initial: '&kp A' },
  { name: 'stock becomes symbolic', body: symbolic + keymap, previous: stock + keymap, keep: symbolic,
    stockOnly: true, initial: '&mt LSHFT A' }
]

export const holdTapTemplateCases = cases.flatMap(row => [false, true].map(withJson => {
  const headers = '#include <behaviors.dtsi>\n#include <dt-bindings/zmk/keys.h>\n#include <dt-bindings/zmk/modifiers.h>\n'
  const initial = row.initial ?? '&hm LSHFT A'
  return {
    ...row, withJson, initial,
    template: headers + row.body,
    original: (keys: string[]) => headers + (row.previous ?? row.body)
      .replace('{{rendered_layers}}', 'base { bindings = <' + keys.join(' ') + '>; };'),
    binding: (key: string) => (row.stockOnly ? '&kp ' : '&hm LSHFT ') + key,
    legacy: row.name.includes('symbolic') && row.stockOnly
      ? [{ code: '&mt', override: true, tappingTermMs: 150 }] : []
  }
}))

export const sourcePresetCases = (['&hm', '&as'] as const).flatMap(code =>
  ['symbolic', 'branches', 'external'].flatMap(kind => [true, false].map(useTemplate => {
    const prefix = kind === 'external' ? external : '#define TERM 220\n'
    const body = kind === 'external' ? keymap : inline(kind === 'branches' ? branches : hm.replace('200', 'TERM'))
    const template = prefix + body.replaceAll(/\bhm\b/g, code.slice(1))
    const binding = (key: string) => code === '&hm' ? '&hm LSHFT ' + key : '&as LS(' + key + ') ' + key
    const names = ['Home row', 'Num & Sym']
    const initial = (width: number) => {
      const layers = ['A', 'B'].map(key => [binding(key), ...Array<string>(width - 1).fill('&kp Z')])
      const source = template.replace('{{rendered_layers}}', layers.map((keys, i) =>
        'base_' + i + ' { bindings = <' + keys.join(' ') + '>; };').join('\n'))
      return { source, json: { layers, layer_names: names, holdTaps: [{ code }] } }
    }
    return { code, kind, useTemplate, binding, names, initial, template: useTemplate ? template : undefined }
  })))
