import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const { values: { source, check } } = parseArgs({
  options: {
    source: { type: 'string', default: process.env.SHARP_MIP_SOURCE_DIR ?? '../keebart-zmk-config' },
    check: { type: 'boolean' }
  }
})
const sourceDir = resolve(source)
const dataDir = resolve(import.meta.dirname, '../packages/keymap-core/data')
const git = (...args) => execFileSync('git', args, { cwd: sourceDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
const sourceCommit = git('rev-parse', 'HEAD').trim()
if (!/^[a-f0-9]{40}$/.test(sourceCommit) || sourceCommit !== 'bea2b8fc2b05ce69a01dcd34aa5df9fd9413a256') {
  throw new Error(`Expected the reviewed Sharp MIP artwork revision, got ${sourceCommit}`)
}

async function readSource(path) {
  const text = await readFile(resolve(sourceDir, path), 'utf8')
  if (text !== git('show', `${sourceCommit}:${path}`)) throw new Error(`Modified source: ${path}`)
  return text
}

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const upstream = {
  sourceFork: 'forgegod/GPeye-urchin-peripheral-animation',
  pinnedRef: '8b79464acfa8bb4c668e53049ad28b57889f2fe1'
}
const inventory = [
  { file: 'art.c', ids: ['balloon', 'mountain'] },
  { file: 'art_urchin.c', ids: Array.from({ length: 12 }, (_, i) => `corro${String(i + 1).padStart(2, '0')}`), ...upstream }
]

function bytes(text, id) {
  const tokens = text.trim().replace(/,$/, '').split(/\s*,\s*/)
  if (!tokens.every(token => /^0x[\da-f]{2}$/i.test(token))) throw new Error(`${id}: invalid byte`)
  return Buffer.from(tokens.map(Number))
}

function extractFrames(text, ids) {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '')
  const maps = [...code.matchAll(/uint8_t\s+(\w+)_map\[\]\s*=\s*\{([^}]*)\};/g)]
  const descriptors = [...code.matchAll(/lv_img_dsc_t\s+(\w+)\s*=\s*\{([^}]*)\};/g)]
  for (const symbols of [maps, descriptors]) {
    if (symbols.length !== ids.length || symbols.some((match, i) => match[1] !== ids[i])) {
      throw new Error('Unexpected Sharp MIP frame inventory')
    }
  }

  return ids.map((id, i) => {
    const descriptor = descriptors[i][2].replace(/\s/g, '')
    if (descriptor !== '.header.cf=LV_IMG_CF_INDEXED_1BIT,.header.always_zero=0,.header.reserved=0,' +
        `.header.w=140,.header.h=68,.data_size=1232,.data=${id}_map,`) {
      throw new Error(`${id}: invalid LVGL descriptor`)
    }
    // Only the non-inverted palette and unrotated bitmap are bundled.
    const branches = maps[i][2].trim().match(
      /^#if CONFIG_SHARP_MIP_WIDGET_INVERTED[^#]*#else([^#]*)#endif\s*#ifdef CONFIG_SHARP_MIP_ROTATE_180[^#]*#else([^#]*)#endif$/
    )
    if (!branches || bytes(branches[1], id).toString('hex') !== '000000ffffffffff') {
      throw new Error(`${id}: unexpected palette or preprocessor branches`)
    }
    const pixels = bytes(branches[2], id)
    if (pixels.length !== 1224) throw new Error(`${id}: expected 1224 pixel bytes`)
    return {
      id, width: 140, height: 68, stride: 18, format: 'lv_img_cf_indexed_1bit_msb',
      inkBit: 0, portraitRotate: '90ccw', sha256: sha256(pixels), dataBase64: pixels.toString('base64')
    }
  })
}

const files = []
const frames = []
const headers = []
for (const { file, ids, ...origin } of inventory) {
  const path = `boards/shields/sharp_mip/widgets/${file}`
  const text = await readSource(path)
  const header = text.slice(0, text.indexOf('*/'))
  if (!header.includes('SPDX-License-Identifier: MIT') ||
      Object.values(origin).some(value => !header.includes(value))) {
    throw new Error(`${file}: unexpected artwork provenance`)
  }
  headers.push(header)
  files.push({ path, sha256: sha256(text), ...origin, frameIds: ids })
  frames.push(...extractFrames(text, ids))
}

const notices = await readSource('THIRD_PARTY_NOTICES.md')
const license = notices.match(/```text\n(MIT License[\s\S]*?)\n```/)?.[1]
if (!license || !notices.includes(upstream.pinnedRef)) throw new Error('Missing MIT notice')
const copyright = headers[0].match(/Copyright .+/g).join('\n')
const artworkLicense = `Sharp MIP artwork (art.c and art_urchin.c)
${copyright}
SPDX-License-Identifier: MIT

art_urchin.c ported from ${upstream.sourceFork} at ${upstream.pinnedRef}.

${license}
`
const manifest = { sourceRepo: 'forgegod/keebart-zmk-config', sourceCommit, spdx: 'MIT', files, frames }
const licenseName = 'sharp-mip-artwork-LICENSE.txt'
for (const [target, content] of [
  [resolve(dataDir, 'display-preview-frames-sharp-mip.json'), JSON.stringify(manifest, null, 2) + '\n'],
  [resolve(dataDir, licenseName), artworkLicense],
  [resolve(import.meta.dirname, '../apps/web/public/licenses', licenseName), artworkLicense]
]) {
  if (check) {
    if (!(await readFile(target)).equals(Buffer.from(content))) throw new Error(`Vendored file differs: ${target}`)
  } else {
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, content)
  }
}
console.log(`${check ? 'Verified' : 'Extracted'} ${frames.length} Sharp MIP frames from ${sourceCommit}`)
