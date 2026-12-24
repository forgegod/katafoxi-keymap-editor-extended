import { afterEach, describe, expect, it, vi } from 'vitest'
import { composeLegendDecode, hostLegendFor } from './compose.js'
import { parseKeyBinding } from './keymap.js'
import {
  addHostLanguage,
  assignHostLanguageLayout,
  hostLegendColumns,
  standardHostLegendView,
  toggleHostLanguage
} from './host-legend-view.js'
import {
  hostLayout,
  hostLayoutChoice,
  hostLayoutMeta,
  hostLayoutsForLanguage,
  hostLayoutShelves,
  registerHostLayout,
  resetHostLayoutRegistry,
  unregisterHostLayout
} from './host-layout-registry.js'
import * as hostLayoutModule from './host-layout.js'
import type { HostLayout } from './host-layout.js'

const USER_RU_ID = 'user-ru-test'
const BUILTIN_RU = 'system-ru'

function columnShape(
  view: ReturnType<typeof standardHostLegendView>,
  aliasId?: string
) {
  return hostLegendColumns(view).map(column => ({
    language: column.language,
    layoutId: aliasId && column.layoutId === aliasId ? BUILTIN_RU : column.layoutId,
    shown: column.shown,
    wide: column.wide,
    altGr: column.altGr,
    altGrShift: column.altGrShift
  }))
}

function cloneLayout(id: string, source: HostLayout): HostLayout {
  return { id, byZmk: new Map(source.byZmk) }
}

afterEach(() => {
  vi.restoreAllMocks()
  resetHostLayoutRegistry()
})

describe('host layout registry', () => {
  it('materializes Space and Enter defaults in the built-in US table', () => {
    const us = hostLayout('system-us')!
    expect(us.byZmk.get('SPACE')?.keysyms).toEqual(['space', 'space', 'NoSymbol', 'NoSymbol'])
    expect(us.byZmk.get('ENTER')?.keysyms).toEqual(['Return', 'Return', 'NoSymbol', 'NoSymbol'])
    expect(Object.isFrozen(us.byZmk.get('SPACE'))).toBe(true)
    expect(Object.isFrozen(us.byZmk.get('ENTER'))).toBe(true)
  })

  it('retains explicit built-in service levels over common defaults', () => {
    expect(hostLayout('system-de-e1')?.byZmk.get('SPACE')?.keysyms)
      .toEqual(['space', 'space', 'nobreakspace', 'NoSymbol'])
  })

  it('loads built-in German with kpdl and level3 includes without warnings', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    expect(hostLayout('system-de')?.byZmk.get('Q')?.glyphs[0]).toBe('q')
    expect(warn).not.toHaveBeenCalled()
  })

  it('suppresses built-in non-character skip notices and reports unexpected warnings', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const mergeModeWarning = 'xkb include uses augment; treated as include.'
    vi.spyOn(hostLayoutModule, 'hostLayoutFromSymbols').mockImplementationOnce(
      (_source, _section, id, _files, options) => {
        options?.warnings?.push(
          'Skipped xkb include "level3(ralt_switch)": non-character module.',
          mergeModeWarning
        )
        return { id, byZmk: new Map() }
      }
    )

    hostLayout('system-de')

    expect(warn.mock.calls).toEqual([[mergeModeWarning]])
  })

  it('looks up builtins without treating them as registered', () => {
    expect(hostLayoutMeta(BUILTIN_RU)).toMatchObject({
      id: BUILTIN_RU,
      language: 'ru',
      name: 'winkeys',
      flag: '🇷🇺',
      origin: 'system'
    })
    expect(hostLayout(BUILTIN_RU)?.byZmk.get('A')?.glyphs).toEqual(['ф', 'Ф', '', ''])
    expect(hostLayoutChoice(BUILTIN_RU)?.kind).toBe('system')
    expect(hostLayout('missing-id')).toBeUndefined()
    expect(hostLayoutMeta('missing-id')).toBeUndefined()
  })

  it('replaces a re-registered user id and refuses builtin ids', () => {
    const source = hostLayout(BUILTIN_RU)!
    registerHostLayout(
      {
        id: USER_RU_ID,
        language: 'ru',
        name: 'first',
        flag: '🇷🇺',
        origin: 'user'
      },
      cloneLayout(USER_RU_ID, source)
    )
    expect(hostLayoutMeta(USER_RU_ID)?.name).toBe('first')

    const empty: HostLayout = { id: USER_RU_ID, byZmk: new Map() }
    registerHostLayout(
      {
        id: USER_RU_ID,
        language: 'ru',
        name: 'second',
        flag: '🇷🇺',
        origin: 'user'
      },
      empty
    )
    expect(hostLayoutMeta(USER_RU_ID)?.name).toBe('second')
    expect(hostLayout(USER_RU_ID)?.byZmk.size).toBe(0)

    expect(() =>
      registerHostLayout(
        {
          id: BUILTIN_RU,
          language: 'ru',
          name: 'nope',
          flag: '🇷🇺',
          origin: 'user'
        },
        empty
      )
    ).toThrow(/built-in/)
    expect(hostLayout(BUILTIN_RU)?.byZmk.get('A')?.glyphs).toEqual(['ф', 'Ф', '', ''])

    unregisterHostLayout(BUILTIN_RU)
    expect(hostLayout(BUILTIN_RU)).toBeDefined()
    unregisterHostLayout(USER_RU_ID)
    expect(hostLayout(USER_RU_ID)).toBeUndefined()
    expect(hostLayoutChoice(USER_RU_ID)).toBeUndefined()
  })

  it('lets a registered ru layout drive the same view and decode path as a builtin', () => {
    const source = hostLayout(BUILTIN_RU)!
    registerHostLayout(
      {
        id: USER_RU_ID,
        language: 'ru',
        name: 'winkeys',
        flag: '🇷🇺',
        origin: 'user'
      },
      cloneLayout(USER_RU_ID, source)
    )

    const started = addHostLanguage(standardHostLegendView(), 'ru')
    const builtinView = assignHostLanguageLayout(started, 'ru', BUILTIN_RU)
    const userView = assignHostLanguageLayout(started, 'ru', USER_RU_ID)

    const userRu = userView.columns.find(column => column.language === 'ru')
    expect(userRu?.layoutId).toBe(USER_RU_ID)
    expect(userView.open).toBe('ru')
    expect(hostLayoutMeta(userRu?.layoutId ?? '')?.language).toBe('ru')
    expect(hostLegendFor('A', userView)).toEqual(hostLegendFor('A', builtinView))
    expect(hostLegendFor('T', userView)).toEqual(hostLegendFor('T', builtinView))
    expect(columnShape(userView, USER_RU_ID)).toEqual(columnShape(builtinView))

    const hiddenUser = toggleHostLanguage(userView, 'ru')
    const hiddenBuiltin = toggleHostLanguage(builtinView, 'ru')
    expect(hiddenUser.columns.find(column => column.language === 'ru')?.visible).toBe(false)
    expect(hostLegendFor('A', hiddenUser)).toEqual(hostLegendFor('A', hiddenBuiltin))
    expect(columnShape(hiddenUser, USER_RU_ID)).toEqual(columnShape(hiddenBuiltin))

    const reopened = toggleHostLanguage(hiddenUser, 'ru')
    expect(reopened.columns.find(column => column.language === 'ru')?.layoutId).toBe(USER_RU_ID)
    expect(reopened.open).toBe('ru')
    expect(reopened.columns.find(column => column.language === 'ru')?.visible).toBe(true)
    expect(hostLegendFor('A', reopened)).toEqual(hostLegendFor('A', builtinView))

    const binding = parseKeyBinding('&kp A')
    expect(composeLegendDecode(binding, userView)).toEqual(
      composeLegendDecode(binding, builtinView)
    )
    expect(hostLayoutChoice(USER_RU_ID)).toMatchObject({
      id: USER_RU_ID,
      language: 'ru',
      flag: '🇷🇺'
    })
    expect(hostLayoutsForLanguage('ru').some(choice => choice.id === USER_RU_ID)).toBe(true)
    expect(hostLayoutShelves('ru').users.map(choice => choice.id)).toContain(USER_RU_ID)
  })

  it('freezes builtin tables and clones registered layouts', () => {
    const builtin = hostLayout(BUILTIN_RU)!
    expect(() => {
      ;(builtin.byZmk.get('A')!.glyphs as string[])[0] = 'x'
    }).toThrow()
    expect(() => {
      ;(builtin.byZmk as Map<string, unknown>).delete('A')
    }).toThrow()
    expect(hostLayout(BUILTIN_RU)?.byZmk.get('A')?.glyphs[0]).toBe('ф')

    const source = cloneLayout(USER_RU_ID, builtin)
    registerHostLayout(
      {
        id: USER_RU_ID,
        language: 'ru',
        name: 'copy',
        flag: '🇷🇺',
        origin: 'user'
      },
      source
    )
    source.byZmk.delete('A')
    expect(hostLayout(USER_RU_ID)?.byZmk.get('A')?.glyphs[0]).toBe('ф')
    expect(hostLayout(USER_RU_ID)?.byZmk).not.toBe(source.byZmk)
  })
})
