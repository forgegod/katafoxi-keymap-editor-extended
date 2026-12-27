import { describe, expect, it } from 'vitest'
import { adaptHostKeyLevels, ALT_LEVEL_EMPTY, hostLayoutFromKeysyms, withHostKeyLevels } from './host-layout.js'

describe('Adapt raw OS levels', () => {
  const source = ['dead_acute', 'dead_belowdot', 'dead_doubleacute', 'U02EC']
  const target = ['acute', 'A', 'NoSymbol', 'VoidSymbol']

  it.each([0, 1, 2, 3])('copies just level %i without converting its keysym', level => {
    expect(adaptHostKeyLevels(source, target, level)).toEqual({ [level]: source[level] })
  })

  it('skips missing, explicit empty, placeholder and already matching sources', () => {
    expect(adaptHostKeyLevels(['', 'NoSymbol', 'VoidSymbol', ALT_LEVEL_EMPTY], source)).toEqual({})
    expect(adaptHostKeyLevels(['dead_acute'], source)).toEqual({})
    expect(adaptHostKeyLevels(['Multi_key'], [])).toEqual({ 0: 'Multi_key' })
  })

  it('updates all non-empty levels at once without touching the old table', () => {
    const original = hostLayoutFromKeysyms('test', [['A', target]])
    const patch = adaptHostKeyLevels([...source.slice(0, 1), 'NoSymbol', ...source.slice(2)], target)
    expect(withHostKeyLevels(original, 'A', patch)?.byZmk.get('A')?.keysyms)
      .toEqual(['dead_acute', 'A', 'dead_doubleacute', 'U02EC'])
    expect(original.byZmk.get('A')?.keysyms).toEqual(target)
    expect(withHostKeyLevels(original, 'A', { 0: 'b', 4: 'c' })).toBeUndefined()
  })
})
