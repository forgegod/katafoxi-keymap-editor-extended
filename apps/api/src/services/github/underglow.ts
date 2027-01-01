import path from 'node:path'
import {
  boardReport, declaresLedStrip, hasFourRgbSlots, underglowConfigLines, type UnderglowReport
} from '@keymap-editor/keymap-core'
import { parseBuildYamlEntries } from './display-config.js'

function chosenStrip(text: string | null): boolean {
  if (!text) return false
  const uncommented = text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, '')
  return /\bchosen\s*\{[^}]*\bzmk,underglow\s*=\s*&[\w-]+\s*;/.test(uncommented)
}

export async function inspectCompanion(
  paths: readonly string[], keymapPath: string, multipleKeymaps: boolean, conf: string,
  buildYaml: string | null, metadata: unknown, read: (path: string) => Promise<string | null>
) {
  const name = path.posix.parse(keymapPath).name
  const targets = new Set((buildYaml ? parseBuildYamlEntries(buildYaml) : [])
    .filter(entry => !entry.shields.includes('settings_reset') && entry.artifactName !== 'settings_reset')
    .map(entry => entry.board?.split('/')[0]))
  const boards = paths.flatMap(file => {
    const board = /^(?:config\/)?boards\/(?:[\w-]+\/)+([\w-]+)_defconfig$/.exec(file)?.[1]
    return board ? [{ file, board }] : []
  })
  const named = boards.filter(({ board }) => [name, name + '_left', name + '_right'].includes(board))
  const built = boards.filter(({ board }) => targets.has(board))
  const builtFamilies = new Set(built.map(({ board }) => board.replace(/_(left|right)$/, '')))
  const selected = named.length ? named : !multipleKeymaps && builtFamilies.size === 1 ? built : []
  const overlay = await read(keymapPath.replace(/\.keymap$/i, '.overlay'))
  const targetsConfig = await Promise.all(selected.map(async ({ file }) => {
    const [defaults, dts] = await Promise.all([read(file), read(file.replace(/_defconfig$/, '.dts'))])
    return { defaults, foundStrip: chosenStrip(dts) || chosenStrip(overlay) }
  }))
  const ledStrip = targetsConfig.length
    ? targetsConfig.every(({ defaults, foundStrip }) => defaults !== null &&
        declaresLedStrip([foundStrip ? 'CONFIG_LED_STRIP=y' : '', defaults, conf].join('\n')))
    : declaresLedStrip([chosenStrip(overlay) ? 'CONFIG_LED_STRIP=y' : '', conf].join('\n'))
  // Use the startup target's defaults when the repository declares a split pair.
  const primaryIndex = Math.max(0, selected.findIndex(({ board }) => board === name || board.endsWith('_left')))
  const underglow: UnderglowReport = {
    ledStrip,
    rgbSlots: hasFourRgbSlots(metadata) ? 4 : 0,
    confLines: underglowConfigLines(conf),
    inheritedLines: underglowConfigLines(targetsConfig[primaryIndex]?.defaults ?? '')
  }
  return { underglow, board: boardReport(conf, targetsConfig.map(target => target.defaults ?? '')) }
}
