import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildKeymapCode, parseDtsKeymap } from '@keymap-editor/keymap-core'
import { DEMO_CATALOG, loadDemo } from './catalog'
import {
  applyDemoHardwareOptions, readDemoHardwareOptions, resolveDemoHardwareOptions,
  writeDemoHardwareOptions
} from './hardware-variants'

describe('demo hardware', () => {
  afterEach(() => localStorage.removeItem('selectedDemoVariants'))

  for (const entry of DEMO_CATALOG) {
    const hardware = entry.hardware
    if (!hardware) continue
    it(`keeps every ${entry.name} build aligned with its curated layout`, async () => {
      for (const layoutName of hardware.layouts) {
        const bundle = await loadDemo(entry.id, layoutName)
        const original = structuredClone(bundle)
        for (const encoders of ['none', 'left', 'both'] as const) {
          for (const displays of [true, false]) {
            const result = applyDemoHardwareOptions(bundle, { layoutName, encoders, displays })
            const count = hardware.encoders === 'none' || encoders === 'none' ? 0 : encoders === 'left' ? 1 : 2
            expect(result.keymap.layers).toEqual(original.keymap.layers)
            expect(result.keymap).not.toBe(bundle.keymap)
            expect(result.info).not.toBe(bundle.info)
            expect((result.info as { sensors: unknown[] }).sensors).toHaveLength(count)
            if (!count) expect(result.keymap.sensorBindings).toBeUndefined()
            else expect(result.keymap.sensorBindings).toEqual(original.keymap.sensorBindings?.map(row => row.slice(0, count)))
            expect(result.info).toHaveProperty('layouts.' + layoutName)
            const visible = displays && !!hardware.display && !(hardware.exclusive?.length && count)
            expect(Object.hasOwn(result.info as object, 'x_displays')).toBe(visible)
          }
        }
        expect(bundle).toEqual(original)
      }
    })
  }

  it.each(['label', 'name', 'identifier', 'ref'])('matches left by %s even when right comes first', async field => {
    const bundle = structuredClone(await loadDemo('corne_choc_pro'))
    bundle.info = { sensors: [{ [field]: 'RIGHT_ENCODER' }, { [field]: 'encoder_left' }] }
    const result = applyDemoHardwareOptions(bundle, { encoders: 'left' })
    expect(result.info).toMatchObject({ sensors: [{ [field]: 'encoder_left' }] })
    expect(result.keymap.sensorBindings).toEqual(bundle.keymap.sensorBindings!.map(row => [row[1]]))
  })

  it('omits disabled bindings and serializes one valid left rotation per layer', async () => {
    const bundle = await loadDemo('corne_choc_pro')
    const off = applyDemoHardwareOptions(bundle, {})
    expect(buildKeymapCode(off.layout, off.keymap).code).not.toContain('sensor-bindings')
    const left = applyDemoHardwareOptions(bundle, { encoders: 'left' })
    const { code } = buildKeymapCode(left.layout, left.keymap)
    expect(parseDtsKeymap(code).sensorBindings).toEqual([
      ['&inc_dec_kp C_VOL_DN C_VOL_UP'],
      ['&inc_dec_kp C_VOL_DN C_VOL_UP'],
      ['&inc_dec_kp C_VOL_DN C_VOL_UP']
    ])
  })

  it('uses defaults when storage reads throw and tolerates failed writes', async () => {
    const bundle = await loadDemo('sofle_choc_pro')
    const options = resolveDemoHardwareOptions(bundle, { encoders: 'left' })
    writeDemoHardwareOptions(bundle.entry.id, options)
    const getItem = vi.fn(() => { throw new DOMException('Storage blocked', 'SecurityError') })
    const setItem = vi.fn(() => { throw new DOMException('Storage full', 'QuotaExceededError') })
    vi.stubGlobal('localStorage', { getItem, setItem })
    try {
      expect(readDemoHardwareOptions(bundle)).toEqual(resolveDemoHardwareOptions(bundle))
      expect(getItem).toHaveBeenCalledWith('selectedDemoVariants')
      expect(() => writeDemoHardwareOptions(bundle.entry.id, { ...options, encoders: 'none' })).not.toThrow()
      expect(setItem).toHaveBeenCalledOnce()
    } finally {
      vi.unstubAllGlobals()
    }
    expect(readDemoHardwareOptions(bundle)).toEqual(options)
  })

  it('remembers each template separately and rejects corrupt, conflicting or stale options', async () => {
    const corne = await loadDemo('corne_choc_pro')
    const sofle = await loadDemo('sofle_choc_pro')
    const left = resolveDemoHardwareOptions(corne, { encoders: 'left' })
    const both = resolveDemoHardwareOptions(sofle)
    expect(left).toMatchObject({ encoders: 'left', displays: false })
    expect(both).toMatchObject({ encoders: 'both', displays: true })
    writeDemoHardwareOptions(corne.entry.id, left)
    writeDemoHardwareOptions(sofle.entry.id, both)
    expect(readDemoHardwareOptions(corne)).toEqual(left)
    expect(readDemoHardwareOptions(sofle)).toEqual(both)
    for (const value of ['{', 'null', '[]', '{"corne_choc_pro":{"encoders":"right"}}',
      '{"corne_choc_pro":{"encoders":"left","displays":true}}',
      '{"corne_choc_pro":{"layoutName":"old","displays":false}}']) {
      localStorage.setItem('selectedDemoVariants', value)
      expect(readDemoHardwareOptions(corne)).toEqual(resolveDemoHardwareOptions(corne))
    }
  })
})
