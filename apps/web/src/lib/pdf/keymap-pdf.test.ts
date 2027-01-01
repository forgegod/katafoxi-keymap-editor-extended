import { expect, it } from 'vitest'
import { parseKeyBinding, planKeymapPrint, standardHostLegendView } from '@keymap-editor/keymap-core'
import { keymapPdf, printFont } from './keymap-pdf'
import { DEMO_CATALOG, loadDemo } from '../demo/catalog'
import metrics from './metrics.json'

it('embeds a TrueType subset and maps selectable glyphs to Unicode with byte-accurate offsets', async () => {
  const symbols = 'äЖΩˬ⧗⌃⌫⌦↻↺▽✕'
  const plan = planKeymapPrint({ name: symbols + '🪐', host: standardHostLegendView(), layout: [{ x: 0, y: 0 }],
    keymap: { layers: [[parseKeyBinding('&kp A')], [parseKeyBinding('&none')]] } },
    { paper: 'tabloid', languages: ['en'], skipEmpty: true, layers: [0, 1] }, printFont)
  expect(plan.missing).toEqual(['U+1FA90'])
  const blob = keymapPdf(plan)
  expect(blob.type).toBe('application/pdf')
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const pdf = new TextDecoder('latin1').decode(bytes)
  expect(pdf).toContain('/MediaBox [0 0 1224 792]')
  expect(pdf).toContain('/Count 2')
  expect(pdf).toContain('/FontFile2 1 0 R')
  expect(pdf).toContain('/ToUnicode')
  const start = pdf.indexOf('stream\n') + 7
  expect([...bytes.slice(start, start + 4)]).toEqual([0, 1, 0, 0])
  for (const ch of symbols) {
    const id = metrics[ch as keyof typeof metrics][0]
    expect(id).toBeGreaterThan(0)
    expect(pdf).toContain('<' + id.toString(16).padStart(4, '0') + '> <' + ch.charCodeAt(0).toString(16).padStart(4, '0') + '>')
  }
  const xref = Number(/startxref\n(\d+)/.exec(pdf)![1])
  expect(pdf.slice(xref, xref + 4)).toBe('xref')
  pdf.slice(xref).split('\n').slice(3, 3 + 11).forEach((line, i) => {
    expect(pdf.slice(Number(line.slice(0, 10)))).toMatch(new RegExp('^' + (i + 1) + ' 0 obj'))
  })
})

it('keeps single-language A4 legends readable across the demo catalog', async () => {
  for (const { id } of DEMO_CATALOG) {
    const { layout, keymap } = await loadDemo(id)
    const plan = planKeymapPrint({ name: id, host: standardHostLegendView(), layout, keymap },
      { layers: keymap.layers.map((_, i) => i), paper: 'a4', languages: ['en'], skipEmpty: true }, printFont)
    expect(plan.dense, id).toBe(false)
  }
})
