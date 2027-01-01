import { expect, it, vi } from 'vitest'
import * as hostLayout from './host-layout.js'
import { addHostLanguage, standardHostLegendView } from './host-legend-view.js'
import { parseKeyBinding } from './keymap.js'
import { planKeymapPrint, printKeyRows, type PrintOptions } from './keymap-print.js'
import { multilangKeycapLines } from './compose.js'

const host = addHostLanguage(addHostLanguage(standardHostLegendView(), 'de'), 'ru')
const options: PrintOptions = { paper: 'a4', layers: [0, 1, 2], skipEmpty: true, languages: ['ru', 'en', 'de'] }
const font = { advance: () => .6 }
const layout = [{ x: 2, y: 1, r: 30, rx: 1, ry: 1, w: 1.5 }]
const source = { name: 'Test', layout, host, keymap: { layers: ['&trans', '&trans', '&none'].map(s => [parseKeyBinding(s)]) } }

it('retains three ordered host tags independently of the board pair', () => {
  const node = parseKeyBinding('&kp A')
  expect(multilangKeycapLines(node, host)?.map(l => l.language)).toEqual(['en', 'de', 'ru'])
  const rows = printKeyRows(node, host, options.languages, false)
  expect(rows.map(r => r.tag)).toEqual(['FW', 'RU', 'EN', 'DE'])
  expect(rows[1].text).toContain('фФ')
  expect(rows[2].text).toContain('aA')
})

it('preserves selected L0, disabled keys, rotated geometry and active encoders', () => {
  const print = planKeymapPrint(source, options, font)
  expect(print.pages.map(p => p.title)).toEqual(['L0', 'L2'])
  expect(print.pages[0].groups[0].angle).toBe(30)
  expect(print.dense).toBe(true)
  const keymap = { ...source.keymap, sensorBindings: [[], [parseKeyBinding('&inc_dec_kp UP DOWN')]] }
  const page = planKeymapPrint({ ...source, keymap }, { ...options, layers: [1] }, font).pages[0]
  expect(page.title).toBe('L1')
  expect(page.groups[1].texts[0].text).toContain('↻ UP')
})

it('paginates long tables and excludes macro bodies unless requested', () => {
  const combos = Array.from({ length: 60 }, (_, i) => ({ id: 'cb' + i, binding: parseKeyBinding('&kp A'), keyPositions: [0, 1] }))
  const keymap = { ...source.keymap, combos, macros: [{ code: '&secret', label: 'secret', nodeName: 'secret',
    container: 'macros' as const, arity: 0 as const, steps: [{ kind: 'behavior' as const, binding: '&kp PRIVATE' }],
    diagnostics: [], editable: true }] }
  function appendix(macros: boolean) {
    return planKeymapPrint({ ...source, keymap }, { ...options, layers: [], appendix: { behaviors: true, combos: true, macros } }, font)
  }
  expect(appendix(false).pages.length).toBeGreaterThan(1)
  expect(JSON.stringify(appendix(false))).not.toContain('PRIVATE')
  expect(JSON.stringify(appendix(true))).toContain('PRIVATE')
})

it('uses Studio projection tokens directly and excludes references and encoders', () => {
  const tokens = ['ID 0', '&', 'mo 1', '▽', '✕']
  const keymap = { layers: [tokens.map(value => ({ value, params: [] }))], sensorBindings: [[parseKeyBinding('&trans')]] }
  const print = planKeymapPrint({ ...source, layout: tokens.map((_, x) => ({ x, y: 0 })), keymap,
    studio: { captured: 'today', dirty: true } }, { ...options, appendix: { behaviors: true, combos: true, macros: true } }, font)
  expect(print.pages).toHaveLength(1)
  expect(print.pages[0].groups.slice(0, -1).map(g => g.texts[1].text)).toEqual(tokens)
  expect(print.snapshot).toContain('Unsaved changes: yes')
})

it('keeps the hold badge when printing only the third language', () => {
  const node = parseKeyBinding('&mt LCTRL A')
  const rows = printKeyRows(node, host, ['ru'], false)
  expect(rows[0].text).toBe('&mt LCTRL A')
  expect(rows[1].text).toContain('⧗⌃')
})

it.each(['a4', 'a3', 'letter', 'tabloid'] as const)('fits every rotated corner inside %s', paper => {
  const print = planKeymapPrint({ ...source, layout: [
    { x: 0, y: 1, r: -32, rx: 1, ry: 1, h: 2 },
    { x: 7, y: 2, w: 1.5, r: 45, rx: 6, ry: 3 },
    { x: 50, y: 50, absent: true }
  ] }, { ...options, paper, layers: [0] }, font)
  const boxes = print.pages[0].groups.filter(group => group.width)
  expect(boxes).toHaveLength(2)
  for (const box of boxes) {
    const angle = box.angle * Math.PI / 180
    for (const x of [0, box.width]) for (const y of [0, box.height]) {
      const px = box.x + x * Math.cos(angle) - y * Math.sin(angle)
      const py = box.y + x * Math.sin(angle) + y * Math.cos(angle)
      expect(px).toBeGreaterThan(0)
      expect(px).toBeLessThan(print.width)
      expect(py).toBeGreaterThan(60)
      expect(py).toBeLessThan(print.height - 60)
    }
  }
})

it.each(['LSHFT A', 'Raise Y'])('retains the Studio hold and tap parameters for %s', pair => {
  const node = { value: '&', params: pair.split(' ').map(value => ({ value, params: [] })) }
  const [fw, en] = printKeyRows(node, host, ['en'], true)
  expect(fw.text).toBe('& ' + pair)
  expect(en.text).toContain('⧗')
})

it.each([
  ['BSPC', '⌫'], ['LSHIFT', '⇧'], ['LALT', '⌥'], ['LGUI', '⌘'], ['RIGHT', '→'],
  ['EXCL', '!'], ['UNMAPPED_KEY', '—']
])('prints a language legend for %s', (code, expected) => {
  const rows = printKeyRows(parseKeyBinding('&kp ' + code), host, ['en', 'de'], false)
  expect(rows.map(row => row.text)).toEqual([code, expected, expected])
})

it('fills missing host columns in print order without modifying the supplied view', () => {
  const view = standardHostLegendView()
  const rows = printKeyRows(parseKeyBinding('&mt LCTRL A'), view, ['ru', 'en'], false)
  expect(rows[1].text).toMatch(/фФ.*⧗⌃/)
  expect(rows[2].text).toContain('aA')
  expect(view).toEqual(standardHostLegendView())
})

it('wraps long firmware labels on single-language A4 without losing tokens', () => {
  const tokens = ['&ext_power EP_TOG', '&rgb_ug RGB_EFF']
  const print = planKeymapPrint({ ...source, layout: [{ x: 0, y: 0 }, { x: 15, y: 0 }],
    keymap: { layers: [tokens.map(parseKeyBinding)] } }, { ...options, languages: ['en'] }, font)
  expect(print.dense).toBe(false)
  const boxes = print.pages[0].groups.filter(group => group.keyRows)
  expect(boxes.map(box => box.keyIndex)).toEqual([0, 1])
  boxes.forEach((box, i) => {
    const hostTag = box.texts.findIndex(line => line.accent && line.text === 'EN')
    expect(box.texts.slice(1, hostTag).map(line => line.text).join('').replaceAll(' ', '')).toBe(tokens[i].replaceAll(' ', ''))
  })
})

it.each([
  ['&kp LS(N1)', '⇧!'],
  ['&kp RS(NUMBER_1)', 'R⇧!'],
  ['&kp LC(C)', '⌃C'],
  ['&kp RA(TAB)', 'R⌥TAB'],
  ['&kp LC(UNMAPPED_KEY)', '—'],
  ['&kp RALT', 'R⌥'],
  ['&bt BT_SEL 0', '&bt SEL0'],
  ['&bt BT_SEL 1', '&bt SEL1'],
  ['&out OUT_USB', '&out USB'],
  ['&mo 1', '&mo 1'],
  ['&rgb_ug RGB_EFF', 'EFF'],
  ['&inc_dec_kp UP DOWN', '&inc_dec_kp UP DOWN']
])('keeps the complete legend for %s in each language', (binding, expected) => {
  const rows = printKeyRows(parseKeyBinding(binding), host, ['en', 'de'], false)
  expect(rows.map(row => row.text)).toEqual([binding.replace(/^&kp /, ''), expected, expected])
})

it('prints the chord on both host rows and the hold badge only on the first', () => {
  const binding = '&mt LCTRL LS(N1)'
  const rows = printKeyRows(parseKeyBinding(binding), host, ['en', 'de'], false)
  expect(rows.map(row => row.text)).toEqual([binding, '⇧! ⧗⌃', '⇧!'])
  expect(printKeyRows(parseKeyBinding('&mt RALT A'), host, ['en'], false)[1].text).toContain('⧗R⌥')
})

it.each([
  ['LS(N2)', '⇧@', '⇧"', '⇧"'],
  ['LS(N3)', '⇧#', '⇧§', '⇧№'],
  ['RS(NUMBER_2)', 'R⇧@', 'R⇧"', 'R⇧"'],
  ['AT', '@', '"', '"'],
  ['HASH', '#', '§', '№'],
  ['LG(Z)', '⌘Z', '⌘Y', '⌘Z'],
  ['LC(C)', '⌃C', '⌃C', '⌃C'],
  ['LG(LS(Z))', '⌘⇧Z', '⌘⇧Y', '⌘⇧Я'],
  ['LC(HASH)', '⌃#', '⌃§', '⌃№'],
  ['LC(SPACE)', '⌃␣', '⌃␣', '⌃␣'],
  ['LS(BSPC)', '⇧⌫', '⇧⌫', '⇧⌫'],
  ['RA(F1)', 'R⌥F1', 'R⌥F1', 'R⌥F1'],
  ['LC(C_VOL_UP)', '⌃Vol+', '⌃Vol+', '⌃Vol+'],
  ['LC(RIGHT)', '⌃→', '⌃→', '⌃→']
])('resolves %s using each selected host layout', (code, en, de, ru) => {
  const rows = printKeyRows(parseKeyBinding('&kp ' + code), host, ['en', 'de', 'ru'], false)
  expect(rows.map(row => row.text)).toEqual([code, en, de, ru])
})

it('uses French shifted digits for explicit Shift and implicit US aliases', () => {
  expect(printKeyRows(parseKeyBinding('&kp LS(N1)'), host, ['fr'], false)[1].text).toBe('⇧1')
  expect(printKeyRows(parseKeyBinding('&kp EXCL'), host, ['fr'], false)[1].text).toBe('1')
})

it('respects the selected layout ID and falls back to the catalog for an absent mapping', () => {
  const view = { ...host, columns: host.columns.map(column => ({
    ...column, layoutId: column.language === 'en' ? 'system-de' : 'missing-layout'
  })) }
  const rows = printKeyRows(parseKeyBinding('&kp LG(Z)'), view, ['en', 'de'], false)
  expect(rows.map(row => row.text)).toEqual(['LG(Z)', '⌘Y', '⌘Z'])
})

it.each([
  ['LC(C)', '⌃C', '⌃C'],
  ['LS(N2)', '⇧@', '⇧"'],
  ['LG(LS(Z))', '⌘⇧Z', '⌘⇧Y']
])('decodes flat Studio chord %s as a tap parameter or a standalone label', (value, en, de) => {
  const label = { value, params: [] }
  for (const node of [label, { value: '', params: [label] }, { value: '&kp', params: [label] }]) {
    const rows = printKeyRows(node, host, ['en', 'de'], true)
    expect(rows.slice(1).map(row => row.text)).toEqual([en, de])
  }
})

it('preserves a Studio hold badge only on the first localized chord row', () => {
  const node = { value: '&', params: ['LCTRL', 'LS(N3)'].map(value => ({ value, params: [] })) }
  const rows = printKeyRows(node, host, ['ru', 'de'], true)
  expect(rows.map(row => row.text)).toEqual(['& LCTRL LS(N3)', '⇧№ ⧗⌃', '⇧§'])
})

it.each(['&custom_behavior HOME', '&my_macro CAPS', '&custom_behavior A', '&my_macro LS(N2)', '&none HOME'])(
  'keeps non-tap arguments in the firmware row only for %s', binding => {
    const rows = printKeyRows(parseKeyBinding(binding), host, ['en', 'de'], false)
    expect(rows.map(row => row.text)).toEqual([binding, '—', '—'])
  }
)

it('keeps keycode parameters for stock behaviors and named hold-taps', () => {
  expect(printKeyRows(parseKeyBinding('&sk HOME'), host, ['en'], false)[1].text).toBe('HOME')
  expect(printKeyRows(parseKeyBinding('&kt CAPS'), host, ['en'], false)[1].text).toBe('⇪')
  expect(printKeyRows(parseKeyBinding('&hm LCTRL HOME'), host, ['en'], false)[1].text).toBe('HOME ⧗⌃')
})

it('falls back to the catalog instead of printing a bare modifier for empty display levels', () => {
  const empty = { text: '', dead: false }
  const display = vi.spyOn(hostLayout, 'hostDisplayLevels').mockReturnValue([empty, empty, empty, empty])
  try {
    expect(printKeyRows(parseKeyBinding('&kp LG(Z)'), host, ['de'], false)[1].text).toBe('⌘Z')
    expect(printKeyRows(parseKeyBinding('&kp LS(N2)'), host, ['de'], false)[1].text).toBe('⇧2')
    expect(printKeyRows(parseKeyBinding('&kp HASH'), host, ['de'], false)[1].text).toBe('#')
    display.mockReturnValue([{ text: 'y', dead: false }, empty, empty, empty])
    expect(printKeyRows(parseKeyBinding('&kp LG(LS(Z))'), host, ['de'], false)[1].text).toBe('⌘⇧Y')
  } finally {
    display.mockRestore()
  }
})
