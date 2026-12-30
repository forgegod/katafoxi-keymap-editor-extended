// Run with Node 24, cc and gh: node scripts/render-keebart-previews.mjs
// For offline capture, supply --sdk-dir <zmk-config> and --presets-dir
// <keebart-display-presets> pointing to checkout roots at the revisions below.
// Only the two headers, ten renderers and their license/credit files are read.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

const { values } = parseArgs({
  options: { 'sdk-dir': { type: 'string' }, 'presets-dir': { type: 'string' } }
})
const sdk = {
  repository: 'Keebart/zmk-config',
  pinnedRef: 'cd98db39164f61fb94646432bb9293331dce58db'
}
const community = {
  repository: 'zmkee/keebart-display-presets',
  pinnedRef: '699909b08b70ac8bfe2d445a198482fd2893961f'
}
const display = 'boards/shields/sharp_mip/display'
const output = new URL('../packages/keymap-core/data/display-preview-frames-keebart.json', import.meta.url)
const width = 68
const height = 160
const frameBytes = width * height / 8

// Pin every input, including license and artwork notices from local overrides.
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

const sdkLicense = '51d7767f8e692a3d5f4c8c8828c2ffc6db99e8468d251960d37e9c660a2abe3d'
const communityLicenses = {
  famyliar: 'a554701a3eae7e299c20cbee99e41141961b0a16dc59ee156d5aaa1cca991a41',
  forest_friends: 'd0b52077bdee2055c40dabbfbc0b45c6c36de8c9a0e7ab82cde342300adc9d11',
  frog_pond: '1390418d2f46a04c501eb886c80b6f99493aa967af808d4d4fba315131662f68',
  keebart_worldwave: '7282ddde96cdff98deb87296c52d788653e6e4aba0aee939789444d4b1c55afe',
  keebart_worldwave_crab: '7282ddde96cdff98deb87296c52d788653e6e4aba0aee939789444d4b1c55afe',
  rolling: '6fa6aaf1280a15a31c8aa0af488008accaa906dbf4c761fee9338c6de5525408',
  unix: '6fa6aaf1280a15a31c8aa0af488008accaa906dbf4c761fee9338c6de5525408',
  vim: '6fa6aaf1280a15a31c8aa0af488008accaa906dbf4c761fee9338c6de5525408',
  z16068: '4e2762bf1fd317c96b337038252a11c73518d38068083cc8c9f2d08d35d3c251'
}
const artworkNotices = {
  'keebart_worldwave/NOTICE.md': '0ce09340fcc37cdbaea4e03f6d067660c4b62fa4b265baa8fa4c3fc2aa7decf9',
  'keebart_worldwave_crab/NOTICE.md': '700a709273c6925ed33b033bdece90ddc0a5c41a7c0f7761f055108af6f31c6f',
  'z16068/CREDITS.md': '830c2658236556f106798886b00d83eb7ae5ae566a0d8dc2347c207780aacbaa',
  'z16068/licenses/Apache-2.0.txt': 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30',
  'z16068/licenses/FontAwesome.txt': '9b914eae88817d63b576eab5aafde7068c7a1abae125d7cdfb034f1da43a9afc',
  'z16068/licenses/MaterialDesignIcons.txt': '3bae6305bcaa6d10219b999f65c342034c2d40b1c0e8567fa08605e73ccba829'
}

function read(source, path, digest) {
  const root = source === sdk ? values['sdk-dir'] : values['presets-dir']
  const content = root
    ? readFileSync(join(root, path))
    : execFileSync('gh', [
        'api', '-H', 'Accept: application/vnd.github.raw+json',
        `repos/${source.repository}/contents/${path}?ref=${source.pinnedRef}`
      ])
  if (createHash('sha256').update(content).digest('hex') !== digest) {
    throw new Error(`${path} does not match ${source.repository}@${source.pinnedRef}`)
  }
  return content.toString('utf8')
}

function license(source, path, digest) {
  const text = read(source, path, digest)
  if (!text.startsWith('MIT License')) throw new Error(`Expected MIT license in ${path}`)
  return text
}

// Keep each pair in one process across time so renderer-local animation state persists.
const harness = `
#include "mip_preset.h"
#include <stdio.h>
#include <string.h>

_Static_assert(KSM_WIDTH == ${width} && KSM_HEIGHT == ${height}, "Unexpected dimensions");

int main(void) {
    static const struct {
        char key[24];
        uint8_t col, row, wpm, mods, layer, profile;
    } steps[] = {
        { "H",     6, 2, 38, 0,             0, 0 },
        { "I",     8, 1, 50, KSM_MOD_SHIFT, 0, 0 },
        { "SPACE", 5, 4, 68, 0,             0, 0 },
        { "LEFT",  7, 2, 74, KSM_MOD_CTRL,  1, 0 },
        { "2",     2, 0, 60, KSM_MOD_ALT,   2, 1 },
        { "A",     1, 2, 46, 0,             0, 1 }
    };
    static const char layers[][33] = { "BASE", "NAV", "NUM" };
    ksm_state_t state = {
        .central_battery = 82, .peripheral_battery = 71, .peripheral_connected = 1,
        .transport = KSM_TRANSPORT_BLE, .profiles_bonded = 7, .computer_count = 2,
        .wpm_history = { 0, 4, 8, 14, 22, 30, 29, 33, 36, 37 }
    };
    for (unsigned i = 0; i < FRAME_COUNT; ++i) {
        unsigned step = FRAME_COUNT == 2 ? i * 4 : i;
        state.now_ms = 1000 + i * DURATION_MS;
        state.key_press_count = 100 + i;
        state.last_key_column = steps[step].col;
        state.last_key_row = steps[step].row;
        strcpy(state.last_key, steps[step].key);
        state.layer = steps[step].layer;
        strcpy(state.layer_name, layers[state.layer]);
        state.mods = steps[step].mods;
        state.wpm = steps[step].wpm;
        memmove(state.wpm_history, state.wpm_history + 1, KSM_WPM_SAMPLES - 1);
        state.wpm_history[KSM_WPM_SAMPLES - 1] = state.wpm;
        state.active_profile = steps[step].profile;
        state.profiles_connected = 1u << state.active_profile;
        state.computer = state.active_profile + 1;
        strcpy(state.computer_name, state.active_profile ? "LAPTOP" : "DESK");
        if (FRAME_COUNT == 2 && i == 1) state.peripheral_connected = 0;

        uint8_t left[KSM_FB_BYTES] = {0}, right[KSM_FB_BYTES] = {0};
        ksm_preset_render_left(left, &state);
        ksm_preset_render_right(right, &state);
        if (fwrite(left, sizeof left, 1, stdout) != 1 ||
            fwrite(right, sizeof right, 1, stdout) != 1) return 1;
    }
    return 0;
}
`

function capture(cwd, id, digest) {
  const horizon = id === 'keebart_horizon'
  const source = horizon ? sdk : community
  const path = horizon ? `${display}/presets/${id}/preset.c` : `presets/community/${id}/sharp_mip/preset.c`
  const code = read(source, path, digest)
  const animationMode = horizon ? 'events' : /^\/\/ Animation: (balanced|always)\b/.exec(code)?.[1]
  if (!animationMode) throw new Error(`Missing animation mode for ${id}`)
  const count = horizon ? 2 : 6
  const frameDurationMs = horizon ? 1200 : 200
  writeFileSync(join(cwd, 'preset.c'), code)
  execFileSync('cc', [
    '-std=c11', `-DFRAME_COUNT=${count}`, `-DDURATION_MS=${frameDurationMs}`,
    'capture.c', 'preset.c', '-o', 'capture'
  ], { cwd })
  const bytes = execFileSync('./capture', [], { cwd })
  if (bytes.length !== count * 2 * frameBytes) throw new Error(`Wrong frame count for ${id}`)

  const left = []
  const right = []
  for (let offset = 0; offset < bytes.length; offset += frameBytes * 2) {
    left.push(bytes.toString('base64', offset, offset + frameBytes))
    right.push(bytes.toString('base64', offset + frameBytes, offset + 2 * frameBytes))
  }
  return { id, ...source, path, animationMode, frameDurationMs, left, right }
}

const cwd = mkdtempSync(join(tmpdir(), 'keebart-previews-'))
try {
  const notices = { 'Keebart/zmk-config/LICENSE': license(sdk, 'LICENSE', sdkLicense) }
  for (const id of Object.keys(renderers)) {
    if (id === 'keebart_horizon') continue
    const path = `presets/community/${id}/LICENSE`
    notices[path] = license(community, path, communityLicenses[id])
  }
  for (const [file, digest] of Object.entries(artworkNotices)) {
    const path = `presets/community/${file}`
    notices[path] = read(community, path, digest)
  }
  for (const [file, digest] of Object.entries(headers)) {
    writeFileSync(join(cwd, file), read(sdk, `${display}/${file}`, digest))
  }
  writeFileSync(join(cwd, 'capture.c'), harness)
  const presets = Object.entries(renderers).map(([id, digest]) => capture(cwd, id, digest))
  const json = JSON.stringify({ width, height, sdk, presets, notices }, null, 2) + '\n'
  if (Buffer.byteLength(json) >= 250 * 1024) throw new Error('Preview dataset exceeds 250 KiB')
  writeFileSync(output, json)
  console.log(`Rendered ${presets.length} presets (${Buffer.byteLength(json)} bytes)`)
} finally {
  rmSync(cwd, { recursive: true, force: true })
}
