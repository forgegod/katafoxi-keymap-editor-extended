import { pickInfoLayout, type InfoJsonLayouts, type ParsedKeymap } from '@keymap-editor/keymap-core'
import { displayConfigFromInfo } from './display-combinations'
import * as config from './config'

export function loadKeymap(): Promise<ParsedKeymap & { originalSource?: string }> {
  return fetch(`${config.apiBaseUrl}/keymap`).then(response => {
    if (!response.ok) {
      throw new Error(`Failed to load keymap (${response.status})`)
    }
    return response.json()
  })
}

export function loadLayout() {
  return fetch(`${config.apiBaseUrl}/layout?includeInfo=1`).then(response => {
    if (!response.ok) {
      throw new Error(`Failed to load layout (${response.status})`)
    }
    return response.json()
  })
}

/** Local geometry may omit info.json or its board name. */
export function localLayoutKeyboard(info: unknown): string | undefined {
  if (!info || typeof info !== 'object') return undefined
  const { id, name } = info as Partial<InfoJsonLayouts>
  if (![id, name].some(value => typeof value === 'string' && value.length)) return undefined
  try {
    return pickInfoLayout(info).keyboard
  } catch {
    // Older Local responses can provide usable geometry with incomplete metadata.
    return undefined
  }
}

/** Re-read local layout + keymap after a successful Write files. */
export async function reloadLocalKeyboard() {
  const [layout, { originalSource, ...keymap }] = await Promise.all([loadLayout(), loadKeymap()])
  return Array.isArray(layout)
    ? { layout, keymap, originalSource }
    : {
        layout: layout.layout,
        originalSource,
        layoutKeyboard: localLayoutKeyboard(layout.info),
        keymap,
        displayConfig: displayConfigFromInfo(layout.info) ?? undefined
      }
}
