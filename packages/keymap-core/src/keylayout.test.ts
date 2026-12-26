import { describe, expect, it } from 'vitest'
import { legendHoverHit, hostLegendFor } from './compose.js'
import { parseKeyBinding } from './keymap.js'
import { hostLayoutChoices } from './host-layout-catalog.js'
import { hostLayoutFromKeysyms } from './host-layout.js'
import { hostLayout, hostLayoutMeta, hostLayoutShelves } from './host-layout-registry.js'
import { hostLayoutToKeylayout } from './host-keymap-deliverables.js'
import { hostLayoutToXkbSection } from './xkb-write.js'
import { parseKlc } from './klc-read.js'
import { hostLayoutFromXkb, parseKeylayout } from './host-layout-import.js'
import { macOsKeyByCode, macOsKeyCode } from './macos-keys.js'
import { HOST_LAYOUT_KEY_IDS } from './host-key-id.js'
import { hostLevelLabels } from './modifiers.js'
import { isOwnedHostSnapshotCompatible } from './repository-keymap.js'
import { standardHostLegendView } from './host-legend-view.js'

const name = 'EN & DE <"test">'
const layout = hostLayoutFromKeysyms('test', [
  ['NON_US_BSLH', ['less', 'greater', 'U2264', 'U2265']],
  ['GRAVE', ['grave', 'asciitilde']],
  ['A', ['a', 'A', 'ampersand', 'U1F600']],
  ['SQT', ['apostrophe', 'quotedbl']],
  ['ENTER', ['Return', 'Return']],
  ['SPACE', ['space', 'space', 'nobreakspace']]
])
const xml = hostLayoutToKeylayout(layout, { name })

describe('macOS keylayout', () => {
  it('joins the ANSI and ISO positions to HID identities in both directions', () => {
    expect(macOsKeyCode('KC_A')).toBe(0)
    expect(macOsKeyCode('NUBS')).toBe(10)
    expect(macOsKeyByCode(10)?.hid).toBe(0x64)
    expect(macOsKeyByCode(50)?.hid).toBe(0x35)
    expect(macOsKeyByCode(42)?.zmk).toBe('BSLH')
    expect(macOsKeyByCode(14)?.zmk).toBe('E')
    expect(macOsKeyByCode(49)?.zmk).toBe('SPACE')
    expect(macOsKeyCode('unknown')).toBeUndefined()
    for (const key of HOST_LAYOUT_KEY_IDS.filter(key => key.scan || ['SPACE', 'ENTER'].includes(key.zmk))) {
      expect(macOsKeyByCode(macOsKeyCode(key.zmk)!)?.hid).toBe(key.hid)
    }
  })

  it('round-trips direct outputs, escaped XML, empty levels, Unicode and service keys byte for byte', () => {
    const parsed = parseKeylayout(xml)
    expect(parsed.name).toBe(name)
    expect(parsed.layout.byZmk.get('A')?.glyphs).toEqual(['a', 'A', '&', '😀'])
    expect(parsed.layout.byZmk.get('NON_US_BSLH')?.glyphs).toEqual(['<', '>', '≤', '≥'])
    expect(parsed.layout.byZmk.get('GRAVE')?.glyphs).toEqual(['`', '~', '', ''])
    expect(hostLayoutToKeylayout(parsed.layout, { name })).toBe(xml)
    expect(parseKeylayout(new TextEncoder().encode(xml))).toEqual(parsed)
    expect(parseKeylayout(Buffer.from('\ufeff' + xml, 'utf16le'))).toEqual(parsed)
  })

  it('fills only missing Space and Return levels in partially populated rows', () => {
    const source = hostLayoutFromKeysyms('partial', [
      ['SPACE', ['space', 'NoSymbol', 'nobreakspace']],
      ['ENTER', ['Return', 'Return']]
    ])
    const file = hostLayoutToKeylayout(source, { name })
    const imported = parseKeylayout(file)
    expect(imported.warnings).toEqual([])
    expect(imported.layout.byZmk.get('SPACE')?.glyphs).toEqual([' ', ' ', '\u00a0', ' '])
    expect(imported.layout.byZmk.get('ENTER')?.keysyms).toEqual(Array(4).fill('Return'))
    expect(hostLayoutToKeylayout(imported.layout, { name })).toBe(file)
  })

  it('keeps explicit VoidSymbol outputs blank on Space and Return', () => {
    const source = hostLayoutFromKeysyms('blank', [
      ['SPACE', ['VoidSymbol']],
      ['ENTER', ['VoidSymbol']]
    ])
    const base = hostLayoutToKeylayout(source, { name }).split('</keyMap>')[0]
    expect(base).toContain('<key code="49" output=""/>')
    expect(base).toContain('<key code="36" output=""/>')
  })

  it.each([
    ['XKB', hostLayoutFromXkb('xkb_symbols "work" { key <AC01> { [ a, A ] }; };', 'work', { fileName: 'work.xkb' })],
    ['KLC', parseKlc('KBD\tX\t"Work"\nSHIFTSTATE\n0\n1\nLAYOUT\n1E\tA\t1\ta\tA\nENDKBD\n').base]
  ] as const)('adds Space, Return, service and keypad keys to sparse %s tables', (_, source) => {
    expect(source.byZmk.has('ENTER')).toBe(false)
    expect(source.byZmk.has('SPACE')).toBe(false)
    const file = hostLayoutToKeylayout(source, { name })
    expect(file).toMatch(/^<\?xml version="1\.1" encoding="UTF-8"\?>/)
    for (const map of file.matchAll(/<keyMap index="\d+">([\s\S]*?)<\/keyMap>/g)) {
      for (const [code, output] of [
        [36, '&#x000D;'], [49, ' '], [48, '&#x0009;'], [51, '&#x0008;'], [53, '&#x001B;'],
        [76, '&#x0003;'], [82, '0'], [92, '9'], [122, '&#x0010;'], [123, '&#x001C;'], [126, '&#x001E;']
      ]) expect(map[1]).toContain(`<key code="${code}" output="${output}"/>`)
    }
    const imported = parseKeylayout(file)
    expect(imported.layout.byZmk.get('ENTER')?.keysyms).toEqual(Array(4).fill('Return'))
    expect(imported.layout.byZmk.get('SPACE')?.glyphs).toEqual(Array(4).fill(' '))
    expect(hostLayoutToKeylayout(imported.layout, { name })).toBe(file)
    expect(() => parseKeylayout(file.replace('version="1.1"', 'version="1.0"'))).toThrow()
    for (const code of [48, 76, 92, 123]) {
      const bad = file.replace(`code="${code}" output="`, `code="${code}" output="!`)
      expect(() => parseKeylayout(bad)).toThrow(/non-standard service or keypad/)
    }
  })

  it('derives Caps Lock from real case pairs and Control from ANSI positions', () => {
    const source = hostLayoutFromKeysyms('caps', [
      ['A', ['a', 'A', 'aring', 'Aring']], ['S', ['ssharp', 'question']],
      ['D', ['Cyrillic_de', 'Cyrillic_DE']], ['N1', ['1', 'exclam']]
    ])
    const file = hostLayoutToKeylayout(source, { name })
    expect(file).not.toMatch(/caps\?|anyControl\?/)
    const maps = file.split('<keyMap index="').slice(1)
    expect(maps).toHaveLength(7)
    expect(maps[4]).toContain('code="0" output="A"')
    expect(maps[4]).toContain('code="1" output="ß"')
    expect(maps[4]).toContain('code="2" output="Д"')
    expect(maps[4]).toContain('code="18" output="1"')
    expect(maps[5]).toContain('code="0" output="Å"')
    for (const [code, value] of [[8, '03'], [2, '04'], [6, '1A'], [33, '1B'], [42, '1C']]) {
      expect(maps[6]).toContain(`code="${code}" output="&#x00${value};"`)
    }
    expect(parseKeylayout(file).warnings).toEqual([])
    for (const [index, error] of [[4, /Caps Lock/], [5, /Caps Lock/], [6, /Control/]] as const) {
      const bad = maps[index].replace(/code="0" output="[^"]*"/, 'code="0" output="a"')
      expect(() => parseKeylayout(file.replace(maps[index], bad))).toThrow(error)
    }
  })

  it('keeps same-named language profiles distinct and avoids duplicate prefixes', () => {
    const en = hostLayoutToKeylayout(layout, { name: 'Work', language: 'en' })
    const de = hostLayoutToKeylayout(layout, { name: 'Work', language: 'de' })
    expect(parseKeylayout(en).name).toBe('EN · Work')
    expect(parseKeylayout(de).name).toBe('DE · Work')
    expect(en.match(/keyboard group="126" id="(-\d+)"/)?.[1]).not.toBe(de.match(/keyboard group="126" id="(-\d+)"/)?.[1])
    expect(hostLayoutToKeylayout(layout, { name: parseKeylayout(en).name, language: 'en' })).toBe(en)
  })

  it('warns and blanks unmapped dead-key outputs', () => {
    const warnings: string[] = []
    const source = hostLayoutFromKeysyms('dead', [['A', ['a', 'A', 'dead_belowbreve']]])
    source.byZmk.get('A')!.glyphs = ['a', 'A', '◌\u032e', '']
    const file = hostLayoutToKeylayout(source, { name, warnings })
    expect(warnings).toContain('Unsupported output on A at level 3 was left blank.')
    expect(parseKeylayout(file).layout.byZmk.get('A')?.glyphs).toEqual(['a', 'A', '', ''])
  })

  it('accepts the empty PUBLIC identifier without allowing subsets or custom identifiers', () => {
    const file = xml.replace('keyboard SYSTEM', 'keyboard PUBLIC ""')
    expect(parseKeylayout(file)).toEqual(parseKeylayout(xml))
    expect(() => parseKeylayout(file.replace('PUBLIC ""', 'PUBLIC "other"'))).toThrow(/custom DTD/)
    expect(() => parseKeylayout(file.replace('.dtd">', '.dtd" [<!ENTITY x "x">]>'))).toThrow(/custom DTD/)
  })

  it('bounds input before decoding and keeps names on one line across XML and XKB', () => {
    expect(() => parseKeylayout(new Uint8Array(4_000_001).fill(255))).toThrow(/million bytes/)
    expect(() => parseKeylayout('')).toThrow()
    const file = xml.replace(/name="[^"]*"/, `name="  One&#10;   Two&#x007F;${'a'.repeat(100)}"`)
    expect(parseKeylayout(file).name).toBe('One Two ' + 'a'.repeat(56))
    const section = hostLayoutToXkbSection(layout, { section: 'work', name: 'one\ntwo\rthree' })
    expect(section).toContain('name[Group1]= "one two three";')
  })

  it('still reads XML 1.0 direct layouts with optional Caps and Control and arbitrary map indexes', () => {
    const file = `<?xml version="1.0"?>
<keyboard name="Work">
  <layouts><layout first="0" last="255" modifiers="keys" mapSet="main"/></layouts>
  <modifierMap id="keys" defaultIndex="12">
    <keyMapSelect mapIndex="12"><modifier keys="caps? command? anyControl?"/></keyMapSelect>
    <keyMapSelect mapIndex="5"><modifier keys="anyShift caps? command? anyControl?"/></keyMapSelect>
  </modifierMap>
  <keyMapSet id="main">
    <keyMap index="5"><key code="0" output="A"/></keyMap>
    <keyMap index="12"><key code="0" output="a"/></keyMap>
  </keyMapSet>
</keyboard>`
    expect(parseKeylayout(file).layout.byZmk.get('A')?.glyphs).toEqual(['a', 'A', 'a', 'a'])
  })

  it('discloses left-only selector normalization and rejects unsafe entity declarations', () => {
    expect(parseKeylayout(xml.replaceAll('anyOption ', 'option ')).warnings).toEqual([expect.stringMatching(/Left-only/)])
    const custom = xml.replace(/<!DOCTYPE .+>/, '<!DOCTYPE keyboard [<!ENTITY x "a">]>')
    expect(() => parseKeylayout(custom)).toThrow(/entity declaration/)
  })

  it('follows modifier references, independently of map order or numbers', () => {
    const changed = xml.replace('mapIndex="1"', 'mapIndex="12"').replace('index="1"', 'index="12"')
    expect(parseKeylayout(changed)).toEqual(parseKeylayout(xml))
  })

  it.each(['action', 'actions', 'terminator', 'terminators', 'when'])('rejects <%s> anywhere', tag => {
    expect(() => parseKeylayout(xml.replace('</keyboard>', `<${tag}/></keyboard>`))).toThrow(/unsupported.*dead-key/i)
  })

  it.each([
    ['output="a"', 'action="accent"', /dead-key action/],
    ['output="a"', 'output="ab"', /direct output/],
    ['code="0"', 'code="127"', /virtual key code/],
    ['index="0"', 'index="0" baseMapSet="other"', /baseMapSet/],
    ['anyOption', 'caps', /ambiguous modifier/],
    ['command?', 'caps? command?', /ambiguous modifier/],
    ['mapIndex="1"', 'mapIndex="9"', /keyMap/],
    ['</keyboard>', '', /unclosed/],
    ['output="a"', 'output="&bogus;"', /entity/],
    ['<keyboard ', '<keyboard state="x" ', /dead-key state/]
  ] as const)('rejects unsupported or invalid %s → %s', (before, after, error) => {
    expect(() => parseKeylayout(xml.replace(before, after))).toThrow(error)
  })

  it('writes single characters for every catalog layout, including combining accents', () => {
    for (const choice of hostLayoutChoices) {
      const file = hostLayoutToKeylayout(hostLayout(choice.id)!, { name: choice.layoutName })
      const parsed = parseKeylayout(file)
      expect(parsed.layout.byZmk.size, choice.id).toBeGreaterThan(0)
      expect(file, choice.id).not.toContain('◌')
    }
  })

  it('previews either Alt as Option while retaining right-only PC AltGr', () => {
    const left = parseKeyBinding('&mt LALT A')
    expect(legendHoverHit(left, { kind: 'option' })).toBe('hold')
    expect(legendHoverHit(left, { kind: 'altGr' })).toBe('none')
    expect(legendHoverHit(parseKeyBinding('&kp LS(LALT)'), { kind: 'optionShift' })).toBe('combo')
    expect(legendHoverHit(parseKeyBinding('&kp RALT'), { kind: 'option' })).toBe('combo')
  })

  it('preserves primary layouts and previews Option positions and dead keys in macOS variants', () => {
    expect(hostLayoutShelves('en').primary?.id).toBe('system-us')
    expect(hostLayoutShelves('de').systems).toContainEqual(expect.objectContaining({ id: 'system-macos-de' }))
    const us = hostLayout('system-macos-us')!
    expect(us.byZmk.get('A')?.glyphs).toEqual(['a', 'A', 'å', 'Å'])
    expect(us.byZmk.get('E')?.keysyms[2]).toBe('dead_acute')
    expect(hostLayout('system-macos-de')?.byZmk.get('L')?.glyphs).toEqual(['l', 'L', '@', 'ﬂ'])
    expect(hostLayout('system-macos-de')?.byZmk.get('N7')?.glyphs[3]).toBe('\\')
    expect(hostLevelLabels(hostLayoutMeta(us.id)?.osTag)).toEqual(['tap', '⇧', '⌥', '⇧⌥'])
    const view = standardHostLegendView()
    view.columns[0].layoutId = us.id
    expect(hostLegendFor('A', view)?.columns[0]).toMatchObject({ altGr: 'å', altGrShift: 'Å' })
    expect(isOwnedHostSnapshotCompatible({ version: 1, view, layouts: [] })).toBe(true)
    const warnings: string[] = []
    const result = hostLayoutToKeylayout(us, { name, warnings })
    expect(warnings[0]).toMatch(/Dead keys/)
    expect(result).toContain(warnings[0])
    expect(parseKeylayout(result).layout.byZmk.get('A')?.glyphs).toEqual(us.byZmk.get('A')?.glyphs)
  })
})
