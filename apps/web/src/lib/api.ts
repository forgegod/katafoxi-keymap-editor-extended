import type { ParsedKeymap } from '@keymap-editor/keymap-core'
import { displayConfigFromInfo } from './display-combinations'
import * as config from './config'

export function loadKeymap(): Promise<ParsedKeymap> {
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

/** Re-read local layout + keymap after a successful Write files. */
export async function reloadLocalKeyboard() {
  const [layout, keymap] = await Promise.all([loadLayout(), loadKeymap()])
  return Array.isArray(layout)
    ? { layout, keymap }
    : { layout: layout.layout, keymap, info: layout.info, displayConfig: displayConfigFromInfo(layout.info) ?? undefined }
}
