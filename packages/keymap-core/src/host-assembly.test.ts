import { describe, expect, it } from 'vitest'
import {
  HOST_ASSEMBLY_LIMIT, cloneHostAssembly, hostAssemblyFromView,
  hostAssemblyName, hostAssemblyView, parseHostAssemblyMetadata
} from './host-assembly.js'
import {
  addHostLanguage, assignHostLanguageLayout, removeHostLanguage, sameHostLegendView,
  setHostColumnAlt, standardHostLegendView, toggleHostLanguage
} from './host-legend-view.js'

describe('hostAssemblyName', () => {
  it('joins unique layout names', () => {
    expect(
      hostAssemblyName([
        { languageName: 'English', layoutName: 'System' },
        { languageName: 'Russian', layoutName: 'typewriter' }
      ])
    ).toBe('System + typewriter')
  })

  it('qualifies a layout name that repeats', () => {
    expect(
      hostAssemblyName([
        { languageName: 'English', layoutName: 'System' },
        { languageName: 'Russian', layoutName: 'System' }
      ])
    ).toBe('English System + Russian System')
  })
})

describe('sameHostLegendView', () => {
  it('treats an omitted keycap as the derived one', () => {
    const plain = standardHostLegendView()
    const explicit = addHostLanguage(plain, 'ru')
    const omitted = {
      columns: explicit.columns.map(column => ({ ...column })),
      open: explicit.open
    }
    expect(sameHostLegendView(explicit, omitted)).toBe(true)
    expect(sameHostLegendView(plain, explicit)).toBe(false)
  })
})

describe('saved assembly metadata', () => {
  it('clears metadata only when the saved column configuration changes', () => {
    const saved = { ...addHostLanguage(standardHostLegendView(), 'de'), label: 'Work', osTag: 'macos' as const }
    expect(assignHostLanguageLayout(saved, 'de', saved.columns[1].layoutId)).toBe(saved)
    for (const next of [
      assignHostLanguageLayout(saved, 'de', 'system-macos-de'),
      addHostLanguage(saved, 'ru'), removeHostLanguage(saved, 'de'),
      toggleHostLanguage(saved, 'de'), setHostColumnAlt(saved, 'de', 'altGr', false)
    ]) {
      expect(next.label).toBeUndefined()
      expect(next.osTag).toBeUndefined()
    }
    expect(saved).toMatchObject({ label: 'Work', osTag: 'macos' })
  })

  it('accepts legacy records and distinguishes matching columns saved for different OSes', () => {
    expect(HOST_ASSEMBLY_LIMIT).toBe(8)
    expect(parseHostAssemblyMetadata({})).toEqual({})
    const view = standardHostLegendView()
    const mac = { ...view, label: 'EN + DE', osTag: 'macos' as const }
    const legacy = { id: 'legacy', view }
    expect(cloneHostAssembly(legacy)).toEqual(legacy)
    expect(hostAssemblyView(legacy)).toEqual(view)
    const saved = hostAssemblyFromView('work', mac)
    expect(saved).toEqual({ id: 'work', view, label: 'EN + DE', osTag: 'macos' })
    expect(hostAssemblyView(saved)).toEqual(mac)
    expect(sameHostLegendView(mac, { ...mac, osTag: 'win' })).toBe(false)
    expect(sameHostLegendView(mac, { ...mac, label: 'Work' })).toBe(false)
    expect(parseHostAssemblyMetadata(mac)).toEqual({ label: 'EN + DE', osTag: 'macos' })
  })
})
