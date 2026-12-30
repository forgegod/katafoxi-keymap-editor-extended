// Node 24 + gh: node scripts/build-keebart-wasm.mjs
// Offline: --sdk-dir <directory containing mip_preset.h and presets/keebart_horizon>
//          --presets-dir <community checkout root>. Prefer the pinned Docker
// image for releases. Use --native for a local clang + wasm-ld build.
// apps/cloudflare/src/index.ts forwards the production API's CSP unchanged.
// script-src 'self' 'wasm-unsafe-eval' allows compilation. Under script-src
// 'self' alone the browser falls back to the bundled recorded frames.
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import catalog from '../packages/keymap-core/data/display-presets-sharp-mip.json' with { type: 'json' }
import previews from '../packages/keymap-core/data/display-preview-frames-keebart.json' with { type: 'json' }

const { values } = parseArgs({
  options: {
    'sdk-dir': { type: 'string' }, 'presets-dir': { type: 'string' }, native: { type: 'boolean' }
  }
})
const image = 'emscripten/emsdk:4.0.10@sha256:90b757eb11fa9a0e3ce4d2d9f76d932a56018e4accc37b5a28b2783751e60eb7'
const display = 'boards/shields/sharp_mip/display/'
const output = new URL('../apps/web/public/display-previews/wasm/', import.meta.url)

// Same MIT inputs as render-keebart-previews.mjs. The dataset carries the
// pinned revisions, MIT licenses and third-party artwork notices for these assets.
const headers = {
  'mip_preset.h': '5549272a431baa2bd171120701bd27f6ae63c92cf21883fe828feb67b2031500',
  'mip_canvas.h': '749728be880606a86106ad508e804500dadf928bd9b68dd0f962a72a4bcc7a35'
}
const renderers = {
  keebart_horizon: 'ee68b0880797fdc0862312f189161f56b8e306b8286cdff5282dc70d5e077ba1',
  famyliar: '6dcc0c784af4614b3b0429612eb422544e34955d815548ed4cdece3b4d72bfb9',
  forest_friends: 'cfcdc9ea2f8e6a9e169ba29e1d023b56ed47558eeaca1fef77725816bb19510e',
  frog_pond: 'f8d19b4f1cb766e62c7653fcc4697ba69603f6f2b1d35dd374f3d1b84c836bc5',
  keebart_worldwave: 'f126d13b1a76534d1fc44231231683859ef68ff9f88e7e09cb9d19ccc60f6e48',
  keebart_worldwave_crab: 'cfc8e3b71adfba8b494b4d9d4b1c475d84493e337508da1d83c47390533cc9a4',
  rolling: '5f8bb8effe5ca8a9677b3e9eb25bece79f3268acb17ddf4e200d5376f1411181',
  unix: '5bf942268102ec000d4fc5bc3eb8131b24d36f72bc44c3e779b784a64904f101',
  vim: '5c33954b4f2cbb7d70f7159de269e0baf5ed7e7fd0bc62143a5e40bdfd89b6e1',
  z16068: 'dc2334ce899684b56c8ac4be5c2d8082f42e7822fe318e2303180b1b2ba5a32d'
}

function verified({ repository, pinnedRef }, path, digest) {
  const sdk = path.startsWith(display)
  const root = values[sdk ? 'sdk-dir' : 'presets-dir']
  const content = root
    ? readFileSync(join(root, sdk ? path.slice(display.length) : path))
    : execFileSync('gh', [
        'api', '-H', 'Accept: application/vnd.github.raw+json',
        `repos/${repository}/contents/${path}?ref=${pinnedRef}`
      ])
  if (createHash('sha256').update(content).digest('hex') !== digest) {
    throw new Error(`SHA-256 mismatch for ${path} at ${pinnedRef}`)
  }
  return content
}

const bridge = `
#include <stddef.h>
#include "mip_preset.h"

_Static_assert(KSM_FB_BYTES == 1360 && sizeof(ksm_state_t) == 128, "Unexpected ABI");
#define CHECK_FIELD(field, offset, size) \\
    _Static_assert(offsetof(ksm_state_t, field) == offset && \\
                   sizeof(((ksm_state_t *)0)->field) == size, "Unexpected layout of " #field)
CHECK_FIELD(central_battery, 0, 1);
CHECK_FIELD(central_charging, 1, 1);
CHECK_FIELD(peripheral_battery, 2, 1);
CHECK_FIELD(peripheral_charging, 3, 1);
CHECK_FIELD(peripheral_connected, 4, 1);
CHECK_FIELD(transport, 5, 1);
CHECK_FIELD(active_profile, 6, 1);
CHECK_FIELD(profiles_bonded, 7, 1);
CHECK_FIELD(profiles_connected, 8, 1);
CHECK_FIELD(layer, 9, 1);
CHECK_FIELD(mods, 10, 1);
CHECK_FIELD(locks, 11, 1);
CHECK_FIELD(wpm, 12, 1);
CHECK_FIELD(wpm_history, 13, 10);
CHECK_FIELD(now_ms, 24, 4);
CHECK_FIELD(layer_name, 28, 33);
CHECK_FIELD(last_key, 61, 24);
CHECK_FIELD(computer, 85, 1);
CHECK_FIELD(computer_count, 86, 1);
CHECK_FIELD(computer_name, 87, 33);
CHECK_FIELD(key_press_count, 120, 4);
CHECK_FIELD(last_key_column, 124, 1);
CHECK_FIELD(last_key_row, 125, 1);
ksm_state_t state;
uint8_t fb_left[KSM_FB_BYTES], fb_right[KSM_FB_BYTES];
`
const flags = ['--target=wasm32', '-std=c11', '-Oz', '-ffreestanding', '-nostdlib',
  '-mbulk-memory', '-Wl,--no-entry', '-Wl,--strip-all', '-Wl,--export-memory',
  // Put the downward-growing stack below static state and framebuffers.
  '-Wl,--stack-first', '-Wl,-z,stack-size=65536',
  '-Wl,--initial-memory=131072', '-Wl,--max-memory=131072']
const symbols = ['state', 'fb_left', 'fb_right', 'ksm_preset_render_left', 'ksm_preset_render_right']
const cwd = mkdtempSync(join(tmpdir(), 'keebart-wasm-'))
try {
  for (const [file, digest] of Object.entries(headers)) {
    writeFileSync(join(cwd, file), verified(previews.sdk, display + file, digest))
  }
  const modules = []
  for (const [id, inputSha256] of Object.entries(renderers)) {
    const source = previews.presets.find(preset => preset.id === id)
    const preset = catalog.pairedPresets.find(theme => theme.id === id)
    if (!source || !preset?.license.cleared || preset.license.code !== 'MIT' ||
        preset.sourceFork !== source.repository || preset.pinnedRef !== source.pinnedRef) {
      throw new Error(`Missing cleared, pinned source for ${id}`)
    }
    const { repository, pinnedRef, path } = source
    const { code, artwork, attributions } = preset.license
    writeFileSync(join(cwd, id + '.c'), verified(source, path, inputSha256))
    modules.push({ id, repository, pinnedRef, path, inputSha256, license: code, artwork, attributions })
  }
  writeFileSync(join(cwd, 'bridge.c'), bridge)
  const user = process.getuid && process.getgid ? ['--user', `${process.getuid()}:${process.getgid()}`] : []
  const docker = ['run', '--rm', '--network=none', ...user, '-v', `${cwd}:/build`, '-w', '/build',
    '--entrypoint', '/emsdk/upstream/bin/clang', image]
  const native = values.native || spawnSync('docker', [...docker, '--version']).status !== 0
  const toolchain = native ? execFileSync('clang', ['--version'], { encoding: 'utf8' }).split('\n')[0] : image
  console.log(`Using ${toolchain}`)
  for (const entry of modules) {
    const { id } = entry
    const file = id + '.wasm'
    execFileSync(native ? 'clang' : 'docker', [
      ...(native ? [] : docker), ...flags, ...symbols.map(name => '-Wl,--export=' + name),
      'bridge.c', id + '.c', '-o', file
    ], { cwd, stdio: 'inherit' })
    const bytes = readFileSync(join(cwd, file))
    if (bytes.length > 64 * 1024) throw new Error(`${file} exceeds 64 KiB (${bytes.length} bytes)`)
    const module = new WebAssembly.Module(bytes)
    if (WebAssembly.Module.imports(module).length) throw new Error(`Unexpected imports in ${file}`)
    const { memory } = new WebAssembly.Instance(module).exports
    if (memory.buffer.byteLength !== 131072) throw new Error(`Unexpected memory size for ${file}`)
    entry.bytes = bytes.length
    entry.sha256 = createHash('sha256').update(bytes).digest('hex')
    console.log(`${file} ${bytes.length} bytes`)
  }
  mkdirSync(output, { recursive: true })
  for (const { id } of modules) {
    writeFileSync(new URL(id + '.wasm', output), readFileSync(join(cwd, id + '.wasm')))
  }
  const manifest = { toolchain, sdk: { ...previews.sdk, headers }, modules }
  writeFileSync(new URL('manifest.json', output), JSON.stringify(manifest, null, 2) + '\n')
} finally {
  rmSync(cwd, { recursive: true, force: true })
}
