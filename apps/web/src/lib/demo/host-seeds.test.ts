import { afterEach, describe, expect, it, vi } from 'vitest'
import { hostLayout } from '@keymap-editor/keymap-core'
import {
  DEMO_LARK_EN_ID,
  DEMO_LARK_RU_ID,
  demoHostLayoutTable,
  demoHostSeeds
} from './host-seeds'
import { loadDemo } from './catalog'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('demo host seeds', () => {
  it('attaches Lark EN+RU fixtures only to the Lark demo', async () => {
    expect(demoHostSeeds('corne')).toEqual([])
    const seeds = demoHostSeeds('lark')
    expect(seeds.map(seed => seed.id)).toEqual([DEMO_LARK_EN_ID, DEMO_LARK_RU_ID])
    expect((await loadDemo('lark')).hostSeeds).toEqual(seeds)
  })

  it('parses Lark host tables with Cyrillic on Q', () => {
    const ru = demoHostSeeds('lark').find(seed => seed.language === 'ru')
    expect(ru).toBeTruthy()
    const table = demoHostLayoutTable(ru!)
    expect(table.id).toBe(DEMO_LARK_RU_ID)
    expect(table.byZmk.get('Q')?.glyphs[0]).toMatch(/й/i)
    expect(hostLayout(DEMO_LARK_EN_ID)).toBeUndefined()
  })

  it('loads bundled demo seeds without warnings, including non-character includes', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    for (const seed of demoHostSeeds('lark')) {
      const table = demoHostLayoutTable(seed)
      const text = seed.text.replace('{', '{\n    include "kpdl(comma)"\n    include "level3(ralt_switch)"')
      expect(demoHostLayoutTable({ ...seed, text })).toEqual(table)
    }
    expect(warn).not.toHaveBeenCalled()
  })

  it('reports an unexpected include merge mode in a demo seed', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const [seed] = demoHostSeeds('lark')
    const text = seed.text.replace('{', '{\n    augment "level3(ralt_switch)"')

    demoHostLayoutTable({ ...seed, text })

    expect(warn.mock.calls).toEqual([['xkb include uses augment; treated as include.']])
  })
})
