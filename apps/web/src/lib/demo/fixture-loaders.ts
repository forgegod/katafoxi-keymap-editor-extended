const FIXTURES = '../../../../../packages/keymap-core/fixtures'

const demoInfos = import.meta.glob<unknown>(
  '../../../../../packages/keymap-core/fixtures/demo/*/info.json',
  { import: 'default' }
)
const demoKeymaps = import.meta.glob<string>(
  '../../../../../packages/keymap-core/fixtures/demo/*/*.keymap',
  { import: 'default', query: '?raw' }
)

export async function loadDemoFiles(id: string): Promise<{ info: unknown; keymapSource: string }> {
  // This demo shares the sibling fixture used by the core tests.
  if (id === 'lark') {
    const [{ default: info }, { default: keymapSource }] = await Promise.all([
      import('../../../../../packages/keymap-core/fixtures/lark/info.json'),
      import('../../../../../packages/keymap-core/fixtures/lark/lark.keymap?raw')
    ])
    return { info, keymapSource }
  }

  const dir = `${FIXTURES}/demo/${id}`
  const loadInfo = demoInfos[`${dir}/info.json`]
  const loadKeymap = demoKeymaps[`${dir}/${id}.keymap`]
  if (!loadInfo || !loadKeymap) throw new Error(`Demo files missing for: ${id}`)

  const [info, keymapSource] = await Promise.all([loadInfo(), loadKeymap()])
  return { info, keymapSource }
}
