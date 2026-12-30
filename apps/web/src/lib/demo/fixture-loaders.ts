import { pickInfoLayout } from '@keymap-editor/keymap-core'

const FIXTURES = '../../../../../packages/keymap-core/fixtures'

const demoInfos = import.meta.glob<{ x_layout_keymaps?: Record<string, string> }>(
  '../../../../../packages/keymap-core/fixtures/demo/*/info.json',
  { import: 'default' }
)
const demoKeymaps = import.meta.glob<string>(
  '../../../../../packages/keymap-core/fixtures/demo/*/*.keymap',
  { import: 'default', query: '?raw' }
)

export async function loadDemoFiles(id: string, layoutName?: string): Promise<{ info: unknown; keymapSource: string }> {
  // This demo shares the sibling fixture used by the core tests.
  if (id === 'lark') {
    const [{ default: info }, { default: keymapSource }] = await Promise.all([
      import('../../../../../packages/keymap-core/fixtures/lark/info.json'),
      import('../../../../../packages/keymap-core/fixtures/lark/lark.keymap?raw')
    ])
    if (layoutName !== undefined && layoutName !== pickInfoLayout(info).layoutName) {
      throw new Error(`No demo keymap for ${id} layout ${layoutName}`)
    }
    return { info, keymapSource }
  }

  const dir = `${FIXTURES}/demo/${id}`
  const loadInfo = demoInfos[`${dir}/info.json`]
  if (!loadInfo) throw new Error(`Demo files missing for: ${id}`)

  const pendingInfo = loadInfo()
  let filename = `${id}.keymap`
  if (layoutName !== undefined) {
    const info = await pendingInfo
    if (layoutName !== pickInfoLayout(info).layoutName) {
      const companion = info.x_layout_keymaps?.[layoutName]
      if (!companion) throw new Error(`No demo keymap for ${id} layout ${layoutName}`)
      filename = companion
    }
  }
  const loadKeymap = demoKeymaps[`${dir}/${filename}`]
  if (!loadKeymap) throw new Error(`Demo keymap missing for: ${filename}`)
  const [info, keymapSource] = await Promise.all([pendingInfo, loadKeymap()])
  return { info, keymapSource }
}
