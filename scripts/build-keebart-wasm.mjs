// Node 24 + gh: node scripts/build-keebart-wasm.mjs
// Offline: --sdk-dir <directory containing mip_preset.h and presets/keebart_horizon>
//          --presets-dir <community checkout root>. Use native clang + wasm-ld
// or let Docker supply both. No Emscripten runtime or SDK preview code is linked.
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import previews from '../packages/keymap-core/data/display-preview-frames-keebart.json' with { type: 'json' }

const { values } = parseArgs({
  options: { 'sdk-dir': { type: 'string' }, 'presets-dir': { type: 'string' } }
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
_Static_assert(offsetof(ksm_state_t, now_ms) == 24 &&
               offsetof(ksm_state_t, layer_name) == 28 &&
               offsetof(ksm_state_t, last_key) == 61 &&
               offsetof(ksm_state_t, key_press_count) == 120, "Unexpected state layout");
ksm_state_t state;
uint8_t fb_left[KSM_FB_BYTES], fb_right[KSM_FB_BYTES];
`
const flags = ['--target=wasm32', '-std=c11', '-Oz', '-ffreestanding', '-nostdlib',
  '-mbulk-memory', '-Wl,--no-entry', '-Wl,--strip-all', '-Wl,--export-memory',
  '-Wl,--initial-memory=131072', '-Wl,--max-memory=131072']
const symbols = ['state', 'fb_left', 'fb_right', 'ksm_preset_render_left', 'ksm_preset_render_right']
const cwd = mkdtempSync(join(tmpdir(), 'keebart-wasm-'))
try {
  for (const [file, digest] of Object.entries(headers)) {
    writeFileSync(join(cwd, file), verified(previews.sdk, display + file, digest))
  }
  const ids = Object.keys(renderers)
  for (const id of ids) {
    const source = previews.presets.find(preset => preset.id === id)
    if (!source) throw new Error(`Missing pinned preview source for ${id}`)
    writeFileSync(join(cwd, id + '.c'), verified(source, source.path, renderers[id]))
  }
  writeFileSync(join(cwd, 'bridge.c'), bridge)
  // Probe the linker too. Some installations only ship a host backend.
  const native = spawnSync('clang', [...flags, 'bridge.c', '-o', 'probe.wasm'], { cwd }).status === 0
  const docker = ['run', '--rm', '--network=none', '--user', `${process.getuid?.()}:${process.getgid?.()}`,
    '-v', `${cwd}:/build`, '-w', '/build', '--entrypoint', '/emsdk/upstream/bin/clang', image]
  console.log(native ? 'Using native clang' : `Using Docker clang from ${image}`)
  for (const id of ids) {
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
    console.log(`${file} ${bytes.length} bytes`)
  }
  mkdirSync(output, { recursive: true })
  for (const id of ids) {
    writeFileSync(new URL(id + '.wasm', output), readFileSync(join(cwd, id + '.wasm')))
  }
} finally {
  rmSync(cwd, { recursive: true, force: true })
}
