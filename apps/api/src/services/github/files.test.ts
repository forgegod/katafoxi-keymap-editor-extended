import { holdTapTemplateCases, sourcePresetCases } from '../../../../../packages/keymap-core/src/testing/hold-tap-templates.js'
import * as core from '@keymap-editor/keymap-core'
import { parseKeymap, validateKeymapJson, HOST_KEYMAP_SNAPSHOT_PATH, type DisplayConfigPatch } from '@keymap-editor/keymap-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApiRequestOptions } from './api.js'
import * as api from './api.js'
import * as auth from './auth.js'
import {
  commitChanges,
  collectHostDeliverables,
  fetchKeyboardFiles,
  findCodeKeymap,
  HOST_DELIVERABLE_MAX_FILES,
  isAllowedHostKeymapPath,
  listConfigDir,
  MissingRepoFile
} from './files.js'

const REPO = 'acme/lark'
const TOKEN = 'install-token'
const KEYMAP_PATH = 'config/lark.keymap'
const TEMPLATE_PATH = 'config/lark.keymap.template'
const DTS = `
/ {
  keymap {
    compatible = "zmk,keymap";
    default_layer {
      bindings = <
&kp A
      >;
    };
  };
};
`

const LISTING = [
  { name: 'info.json', path: 'config/info.json' },
  { name: 'lark.keymap.template', path: TEMPLATE_PATH },
  { name: 'lark.keymap', path: KEYMAP_PATH }
]

const LISTING_NO_TEMPLATE = [
  { name: 'info.json', path: 'config/info.json' },
  { name: 'lark.keymap', path: KEYMAP_PATH }
]

const INFO = { id: 'lark', name: 'LARK', layouts: { LAYOUT: { layout: [{ x: 0, y: 0 }] } } }
const KEYMAP_JSON = {
  keyboard: 'lark',
  keymap: 'lark',
  layout: 'LAYOUT',
  layer_names: ['default'],
  layers: [['&kp A']]
}

const ORIGINAL_SOURCE = `#define FOO BAR

/ {
  keymap {
    compatible = "zmk,keymap";
    default_layer {
      bindings = < &kp A >;
    };
  };
};
`

const NO_KEYMAP_BLOCK = `#define FOO BAR

/ {
  other {
    bindings = < &kp A >;
  };
};
`

const KEYMAP_TEMPLATE = `/* CUSTOM_TEMPLATE */
#include <behaviors.dtsi>

/ {
    keymap {
        compatible = "zmk,keymap";

{{rendered_layers}}
    };
};
`

const ONE_KEY_LAYOUT = [{ x: 0, y: 0, row: 0, col: 0 }]
const EDITED_KEYMAP = parseKeymap({
  layer_names: ['default'],
  layers: [['&kp B']]
})

const CURRENT_COMMIT_SHA = 'current-commit-sha'
const BASE_TREE_SHA = 'base-tree-sha'
const NEW_TREE_SHA = 'new-tree-sha'
const NEW_COMMIT_SHA = 'new-commit-sha'

const GENERATED_BANNER = 'THIS FILE WAS GENERATED'

function ok(data: unknown) {
  return { data, headers: {}, status: 200 }
}

function notFound() {
  return Object.assign(new Error('GitHub API 404'), {
    response: { status: 404 }
  })
}

function requestUrl(options: ApiRequestOptions | string): string {
  return typeof options === 'string' ? options : options.url
}

function requestMethod(options: ApiRequestOptions | string): string {
  if (typeof options === 'string') return 'GET'
  return (options.method || (options.data ? 'POST' : 'GET')).toUpperCase()
}

function contentsPath(url: string): string | null {
  const prefix = `/repos/${REPO}/contents/`
  return url.startsWith(prefix) ? url.slice(prefix.length) : null
}

function resolveMockValue(value: unknown, options: ApiRequestOptions | string): unknown {
  if (typeof value === 'function') {
    return (value as (opts: ApiRequestOptions | string) => unknown)(options)
  }
  return value
}

function mockGithub(
  files: Record<string, unknown>,
  options: { missing?: string[]; errors?: Record<string, number> } = {}
) {
  const missing = new Set(options.missing ?? [])
  const errors = options.errors ?? {}
  const treePaths = new Set([
    ...((files.config ?? []) as Array<{ path: string }>).map(entry => entry.path),
    ...Object.keys(files).filter(p => p === 'build.yaml' || p.startsWith('boards/') || p.startsWith('host_keymap/'))
  ])
  const catalog: Record<string, unknown> = {
    [`GET /repos/${REPO}/git/trees/${BASE_TREE_SHA}`]: { truncated: false, tree: [...treePaths].map(path => ({ path, type: 'blob', mode: '100644' })) },
    [`GET /repos/${REPO}`]: { default_branch: 'main' },
    [`GET /repos/${REPO}/commits/main`]: {
      sha: CURRENT_COMMIT_SHA,
      commit: { tree: { sha: BASE_TREE_SHA } }
    },
    ...files
  }
  return vi.spyOn(api, 'request').mockImplementation(async options => {
    const url = requestUrl(options)
    const method = requestMethod(options)
    const path = contentsPath(url)
    if (path !== null && missing.has(path)) throw notFound()
    if (path !== null && path in errors) {
      throw Object.assign(new Error(`GitHub API ${errors[path]}`), {
        response: { status: errors[path] }
      })
    }

    const methodUrl = `${method} ${url}`
    if (methodUrl in catalog) return ok(resolveMockValue(catalog[methodUrl], options))
    if (url in catalog) return ok(resolveMockValue(catalog[url], options))
    if (path !== null && path in files) return ok(resolveMockValue(files[path], options))
    if (path !== null) throw notFound()

    throw new Error(`unexpected GitHub request: ${method} ${url}`)
  })
}

function gitCommitEndpoints(
  branch: string,
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    [`GET /repos/${REPO}/commits/${branch}`]: {
      sha: CURRENT_COMMIT_SHA,
      commit: { tree: { sha: BASE_TREE_SHA } }
    },
    [`POST /repos/${REPO}/git/trees`]: { sha: NEW_TREE_SHA },
    [`POST /repos/${REPO}/git/commits`]: { sha: NEW_COMMIT_SHA },
    [`PATCH /repos/${REPO}/git/refs/heads/${branch}`]: {},
    ...overrides
  }
}

function requestOptions(request: { mock: { calls: unknown[][] } }): ApiRequestOptions[] {
  return request.mock.calls.map(call => call[0] as ApiRequestOptions)
}

function findRequest(
  request: { mock: { calls: unknown[][] } },
  method: string,
  url: string
): ApiRequestOptions | undefined {
  return requestOptions(request).find(
    opts => requestMethod(opts) === method && requestUrl(opts) === url
  )
}

function bytesBeforeKeymapBlock(source: string): string {
  const match = /\bkeymap\s*\{/.exec(source)
  if (!match) {
    throw new Error('expected a keymap { block')
  }
  return source.slice(0, match.index)
}

function treeBlobs(request: { mock: { calls: unknown[][] } }) {
  const treeReq = findRequest(request, 'POST', `/repos/${REPO}/git/trees`)
  const data = treeReq?.data as {
    base_tree?: string
    tree?: Array<{ path: string; content: string }>
  }
  return data
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('isAllowedHostKeymapPath', () => {
  it('allows snapshot and single-segment linux/windows deliverables', () => {
    expect(isAllowedHostKeymapPath(HOST_KEYMAP_SNAPSHOT_PATH)).toBe(true)
    expect(isAllowedHostKeymapPath('host_keymap/linux/ru.xkb')).toBe(true)
    expect(isAllowedHostKeymapPath('host_keymap/windows/en-ru.klc')).toBe(true)
  })

  it('rejects traversal, absolute, and out-of-allowlist paths', () => {
    expect(isAllowedHostKeymapPath('host_keymap/../config/evil.keymap')).toBe(false)
    expect(isAllowedHostKeymapPath('host_keymap/linux/../windows/x.klc')).toBe(false)
    expect(isAllowedHostKeymapPath('/host_keymap/linux/ru.xkb')).toBe(false)
    expect(isAllowedHostKeymapPath('config/keymap.json')).toBe(false)
    expect(isAllowedHostKeymapPath('host_keymap/extra/ru.xkb')).toBe(false)
    expect(isAllowedHostKeymapPath('host_keymap/linux/nested/ru.xkb')).toBe(false)
    expect(isAllowedHostKeymapPath('evil/../escape.txt')).toBe(false)
  })
})

describe('collectHostDeliverables', () => {
  const linux = {
    path: 'host_keymap/linux/ru.xkb',
    content: 'xkb\n'
  }

  it('drops the snapshot path, duplicates, and over-limit files with warnings', () => {
    const extra = Array.from({ length: HOST_DELIVERABLE_MAX_FILES }, (_, i) => ({
      path: `host_keymap/linux/f${i}.xkb`,
      content: `${i}\n`
    }))
    const { files, warnings } = collectHostDeliverables([
      { path: HOST_KEYMAP_SNAPSHOT_PATH, content: '{}\n' },
      linux,
      { ...linux },
      { path: 'evil/../escape.txt', content: 'nope' },
      ...extra
    ])

    expect(files).toHaveLength(HOST_DELIVERABLE_MAX_FILES)
    expect(files[0]).toEqual(linux)
    expect(files.some(file => file.path === HOST_KEYMAP_SNAPSHOT_PATH)).toBe(false)
    expect(warnings.some(w => w.includes(HOST_KEYMAP_SNAPSHOT_PATH))).toBe(true)
    expect(warnings.some(w => w.includes('duplicate'))).toBe(true)
    expect(warnings.some(w => w.includes(`limit ${HOST_DELIVERABLE_MAX_FILES}`))).toBe(
      true
    )
  })
})

describe('listConfigDir', () => {
  it('lists config once and forwards the branch', async () => {
    const request = mockGithub({ config: LISTING })
    const listing = await listConfigDir(TOKEN, REPO, 'main')
    expect(listing).toEqual(LISTING)
    expect(request).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: `/repos/${REPO}/contents/config`,
        token: TOKEN,
        params: { ref: 'main' }
      })
    )
  })
})

describe('findCodeKeymap', () => {
  it('picks the user keymap and ignores the template', () => {
    expect(findCodeKeymap(LISTING)).toEqual({
      name: 'lark.keymap',
      path: KEYMAP_PATH
    })
  })

  it('throws when no user keymap is listed', () => {
    expect(() =>
      findCodeKeymap([{ name: 'info.json', path: 'config/info.json' }])
    ).toThrow(MissingRepoFile)
  })
})

const confPath = 'config/lark.conf'
const displayFiles = {
  config: [...LISTING_NO_TEMPLATE, { name: 'lark.conf', path: confPath }],
  [KEYMAP_PATH]: DTS,
  'config/info.json': INFO,
  'build.yaml': 'include:\n  - board: test\n    shield: board_left sharp_mip\n',
  [confPath]: '# keep\r\nCONFIG_OTHER=y\r\nCONFIG_SHARP_MIP_WIDGET_INVERTED=n # polarity\r\nCONFIG_SHARP_MIP_DISPLAY_PRESET_BALLOON=y\r\n'
}

describe('fetchKeyboardFiles', () => {
  beforeEach(() => {
    vi.spyOn(auth, 'createInstallationToken').mockResolvedValue({
      data: { token: TOKEN }
    } as Awaited<ReturnType<typeof auth.createInstallationToken>>)
  })

  it('reports the selected layout slots and pinned companion settings only', async () => {
    const slot = {
      driver: 'sharp_mip', role: 'peripheral', width_px: 160, height_px: 68,
      orientation: 'portrait', rotation_deg: 0, x: 1, y: 1, w: 1, h: 2
    }
    const request = mockGithub({
      ...displayFiles,
      'build.yaml': displayFiles['build.yaml'] + '  - board: test\n    shield: other_left\n',
      'config/info.json': { ...INFO, x_displays: { other: [{ ...slot, x: 5 }], LAYOUT: [slot] } }
    })
    const { displayConfig } = await fetchKeyboardFiles('1', REPO, 'main')
    expect(displayConfig).toMatchObject({
      supported: true, driver: 'sharp_mip', slots: [slot], confPath,
      kconfig: { inverted: false, activePresets: ['CONFIG_SHARP_MIP_DISPLAY_PRESET_BALLOON'] },
      rotate180Declared: false,
      confLines: ['CONFIG_SHARP_MIP_WIDGET_INVERTED=n # polarity', 'CONFIG_SHARP_MIP_DISPLAY_PRESET_BALLOON=y']
    })
    for (const path of ['build.yaml', confPath]) {
      expect(findRequest(request, 'GET', '/repos/' + REPO + '/contents/' + path)?.params).toEqual({ ref: CURRENT_COMMIT_SHA })
    }
  })

  it('previews inherited paired settings without exposing unrelated board content', async () => {
    const flag = 'CONFIG_SHARP_MIP_KEEBART_PRESET'
    mockGithub({
      ...displayFiles, [confPath]: 'CONFIG_SHARP_MIP_ROTATE_180=n\n',
      'boards/arm/test/test_defconfig': `CONFIG_OTHER=y\n${flag}=y\n${flag}_VIM=y\nCONFIG_SHARP_MIP_ROTATE_180=y`
    })
    const { displayConfig } = await fetchKeyboardFiles('1', REPO, 'main')
    expect(displayConfig.kconfig).toMatchObject({ activeKeebartPreset: 'vim', rotate180: false })
    expect(displayConfig.confLines).toContain(flag + '=y')
    expect(displayConfig.confLines).not.toContain('CONFIG_OTHER=y')
  })

  it('requires a declaration even with existing Sharp MiP settings', async () => {
    mockGithub({ ...displayFiles, 'build.yaml': 'include:\n  - shield: other\n' })
    expect((await fetchKeyboardFiles('1', REPO)).displayConfig.supported).toBe(false)
  })

  it('loads without either optional file', async () => {
    mockGithub(displayFiles, { missing: ['build.yaml', confPath] })
    expect((await fetchKeyboardFiles('1', REPO)).displayConfig).toMatchObject({
      supported: false, slots: null, confPath: null, confLines: null
    })
  })

  it('reads hold-tap nodes from .keymap when keymap.json does not list them', async () => {
    const dts = `&mt {\n    flavor = "tap-preferred";\n    tapping-term-ms = <300>;\n};\n${DTS}`
    const request = mockGithub(
      {
        'config/info.json': JSON.stringify(INFO),
        config: LISTING,
        'config/keymap.json': JSON.stringify(KEYMAP_JSON),
        [KEYMAP_PATH]: dts
      },
      { missing: [HOST_KEYMAP_SNAPSHOT_PATH] }
    )

    const result = await fetchKeyboardFiles('1', REPO, 'main')

    expect(result.keymap).toMatchObject({
      ...KEYMAP_JSON,
      holdTaps: [
        { code: '&mt', override: true, flavor: 'tap-preferred', tappingTermMs: 300 }
      ]
    })
    expect(result.hostSnapshot).toBeNull()
    expect(requestUrls(request).filter(url => url.endsWith('/contents/config'))).toHaveLength(
      1
    )
    expect(requestUrls(request).some(url => url.endsWith(`/${KEYMAP_PATH}`))).toBe(true)
  })

  it('hydrates definitions even when keymap.json already lists holdTaps', async () => {
    const source = DTS.replace('/ {', '/ { behaviors { sample: saved_name { compatible = "zmk,behavior-tap-dance"; #binding-cells = <0>; bindings = <&kp A>; }; };')
    const request = mockGithub(
      {
        'config/info.json': JSON.stringify(INFO),
        config: LISTING,
        [KEYMAP_PATH]: source,
        'config/keymap.json': JSON.stringify({
          ...KEYMAP_JSON,
          holdTaps: [],
          sensorBindings: []
        })
      },
      { missing: [HOST_KEYMAP_SNAPSHOT_PATH] }
    )

    const result = await fetchKeyboardFiles('1', REPO, 'main')

    expect(result.layoutSource).toBe(source)
    expect(result.keymap).toMatchObject({ ...KEYMAP_JSON, sensorBindings: [], behaviorDefinitions: [{code: '&sample'}], behaviorSourceFingerprint: expect.any(String) })
    expect(result.keymap).not.toHaveProperty('macros')
    expect(requestUrls(request).some(url => url.endsWith(`/${KEYMAP_PATH}`))).toBe(true)
  })

  it('lists config once and downloads .keymap only once when keymap.json is missing', async () => {
    const request = mockGithub(
      {
        'config/info.json': JSON.stringify(INFO),
        config: LISTING,
        [KEYMAP_PATH]: DTS
      },
      { missing: ['config/keymap.json', HOST_KEYMAP_SNAPSHOT_PATH] }
    )

    const result = await fetchKeyboardFiles('1', REPO)

    expect(result.keymap.layers[0]).toEqual(['&kp A'])
    expect(requestUrls(request).filter(url => url.endsWith('/contents/config'))).toHaveLength(
      1
    )
    expect(
      requestUrls(request).filter(url => url.endsWith(`/${KEYMAP_PATH}`))
    ).toHaveLength(1)
  })

  it('preserves an external binding through load, commit payload, and reload', async () => {
    const source = `#include <behaviors/unicode.dtsi>\n${DTS.replace('&kp A', '&uc UC_DE_AE &kp A')}`
    const request = mockGithub(
      {
        ...gitCommitEndpoints('main'),
        'config/info.json': JSON.stringify({ ...INFO, layouts: { LAYOUT: { layout: [{ x: 0, y: 0 }, { x: 1, y: 0 }] } } }),
        config: LISTING_NO_TEMPLATE,
        [KEYMAP_PATH]: source
      },
      { missing: ['config/keymap.json', HOST_KEYMAP_SNAPSHOT_PATH] }
    )
    const loaded = await fetchKeyboardFiles('1', REPO, 'main')
    validateKeymapJson(loaded.keymap, { allowUnknownBehaviors: true })
    const edited = parseKeymap(loaded.keymap as { layers: string[][] })
    edited.layers[0][1] = parseKeymap({ layers: [['&kp B']] }).layers[0][0]
    await commitChanges('1', REPO, 'main', [
      { x: 0, y: 0, row: 0, col: 0 },
      { x: 1, y: 0, row: 0, col: 1 }
    ], edited, null, null, loaded.headSha)

    const blobs = treeBlobs(request).tree!
    const savedSource = blobs.find(blob => blob.path === KEYMAP_PATH)!.content
    const savedJson = blobs.find(blob => blob.path === 'config/keymap.json')!.content
    expect(savedSource).toContain('#include <behaviors/unicode.dtsi>')
    expect(savedSource).toContain('&uc UC_DE_AE')
    expect(JSON.parse(savedJson).layers[0]).toEqual(['&uc UC_DE_AE', '&kp B'])

    mockGithub({
      'config/info.json': JSON.stringify(INFO),
      config: LISTING_NO_TEMPLATE,
      [KEYMAP_PATH]: savedSource,
      'config/keymap.json': savedJson
    }, { missing: [HOST_KEYMAP_SNAPSHOT_PATH] })
    const reloaded = await fetchKeyboardFiles('1', REPO, 'main')
    validateKeymapJson(reloaded.keymap, { allowUnknownBehaviors: true })
    expect(reloaded.keymap).toMatchObject({ layers: [['&uc UC_DE_AE', '&kp B']] })
  })

  it('falls back to .keymap when keymap.json is not JSON', async () => {
    const request = mockGithub(
      {
        'config/info.json': JSON.stringify(INFO),
        config: LISTING,
        'config/keymap.json': 'not-json',
        [KEYMAP_PATH]: DTS
      },
      { missing: [HOST_KEYMAP_SNAPSHOT_PATH] }
    )

    const result = await fetchKeyboardFiles('1', REPO)

    expect(result.keymap.layers[0]).toEqual(['&kp A'])
    expect(
      requestUrls(request).filter(url => url.endsWith(`/${KEYMAP_PATH}`))
    ).toHaveLength(1)
  })

  it('falls back to .keymap when JSON is not primary and checks template timing constraints', async () => {
    const request = mockGithub(
      {
        'config/info.json': JSON.stringify(INFO),
        config: LISTING,
        'config/keymap.json': JSON.stringify({ layers: [] }),
        [KEYMAP_PATH]: DTS
      },
      { missing: [HOST_KEYMAP_SNAPSHOT_PATH] }
    )

    const result = await fetchKeyboardFiles('1', REPO)

    expect(result.keymap.layers[0]).toEqual(['&kp A'])
    expect(
      requestUrls(request).filter(url => url.endsWith(`/${KEYMAP_PATH}`))
    ).toHaveLength(1)
    expect(requestUrls(request).some(url => url.endsWith(`/${TEMPLATE_PATH}`))).toBe(true)
  })

  it('rethrows a non-404 keymap.json error without downloading .keymap', async () => {
    const request = mockGithub(
      {
        'config/info.json': JSON.stringify(INFO),
        config: LISTING,
        [KEYMAP_PATH]: DTS
      },
      {
        missing: [HOST_KEYMAP_SNAPSHOT_PATH],
        errors: { 'config/keymap.json': 500 }
      }
    )

    await expect(fetchKeyboardFiles('1', REPO)).rejects.toMatchObject({
      response: { status: 500 }
    })
    expect(requestUrls(request).some(url => url.endsWith(`/${KEYMAP_PATH}`))).toBe(false)
  })

  it('returns pinned selected source for discovery without geometry and never writes', async () => {
    const request = mockGithub({
      config: [{ name: 'lark.keymap', path: KEYMAP_PATH }],
      [KEYMAP_PATH]: DTS
    }, { missing: ['config/info.json', 'config/lark.json', 'config/keymap.json', HOST_KEYMAP_SNAPSHOT_PATH] })
    const result = await fetchKeyboardFiles('1', REPO, 'main')
    expect(result.layoutSource).toBe(DTS)
    const reads = requestOptions(request).filter(opts => contentsPath(requestUrl(opts)) === KEYMAP_PATH)
    expect(reads.length).toBeGreaterThan(0)
    for (const read of reads) expect(read.params).toEqual({ ref: result.headSha })
    expect(requestOptions(request).every(opts => !opts.method || opts.method === 'GET')).toBe(true)
  })

  it('returns null info when info.json is missing', async () => {
    const listing = [
      { name: 'lark.keymap', path: KEYMAP_PATH },
      { name: 'keymap.json', path: 'config/keymap.json' }
    ]
    mockGithub(
      {
        config: listing,
        'config/keymap.json': JSON.stringify(KEYMAP_JSON)
      },
      { missing: ['config/info.json', 'config/lark.json', HOST_KEYMAP_SNAPSHOT_PATH] }
    )

    const result = await fetchKeyboardFiles('1', REPO)
    expect(result.info).toBeNull()
    expect(result.keymap).toEqual(KEYMAP_JSON)
  })

  it('does not treat keymap.json as layout metadata for keymap.keymap', async () => {
    const keymapPath = 'config/keymap.keymap'
    const listing = [
      { name: 'keymap.keymap', path: keymapPath },
      { name: 'keymap.json', path: 'config/keymap.json' }
    ]
    const request = mockGithub(
      {
        config: listing,
        'config/keymap.json': JSON.stringify(KEYMAP_JSON)
      },
      { missing: ['config/info.json', HOST_KEYMAP_SNAPSHOT_PATH] }
    )

    const result = await fetchKeyboardFiles('1', REPO)

    expect(result.info).toBeNull()
    expect(result.keymap).toEqual(KEYMAP_JSON)
    expect(
      requestUrls(request).filter(url => url.endsWith('/contents/config/keymap.json'))
    ).toHaveLength(1)
  })

  it('uses the matching keymap JSON layout when info.json is missing', async () => {
    const namedInfo = {
      id: 'lark',
      name: 'LARK',
      layouts: {
        default_layout: {
          layout: [{ x: 0, y: 0, row: 0, col: 0 }]
        }
      }
    }
    const listing = [
      { name: 'lark.keymap', path: KEYMAP_PATH },
      { name: 'lark.json', path: 'config/lark.json' },
      { name: 'keymap.json', path: 'config/keymap.json' }
    ]
    const request = mockGithub(
      {
        config: listing,
        'config/lark.json': JSON.stringify(namedInfo),
        'config/keymap.json': JSON.stringify(KEYMAP_JSON)
      },
      { missing: ['config/info.json', HOST_KEYMAP_SNAPSHOT_PATH] }
    )

    const result = await fetchKeyboardFiles('1', REPO)

    expect(result.info).toEqual(namedInfo)
    expect(requestUrls(request)).toContain(`/repos/${REPO}/contents/config/lark.json`)
  })

  it('returns a parsed host snapshot when host_keymap/snapshot.json exists', async () => {
    const hostSnapshot = {
      version: 1,
      view: {
        columns: [
          {
            language: 'en',
            layoutId: 'system-us',
            visible: true,
            altGr: true,
            altGrShift: true
          }
        ],
        open: null
      },
      layouts: []
    }
    mockGithub({
      'config/info.json': JSON.stringify(INFO),
      config: LISTING,
      'config/keymap.json': JSON.stringify(KEYMAP_JSON),
      [HOST_KEYMAP_SNAPSHOT_PATH]: JSON.stringify(hostSnapshot)
    })

    const result = await fetchKeyboardFiles('1', REPO, 'main')
    expect(result.hostSnapshot).toEqual(hostSnapshot)
  })

  it('resolves head first and pins every contents read to that sha', async () => {
    const request = mockGithub({
      [`GET /repos/${REPO}/commits/main`]: {
        sha: CURRENT_COMMIT_SHA,
        commit: { tree: { sha: BASE_TREE_SHA } }
      },
      'config/info.json': JSON.stringify(INFO),
      config: LISTING,
      'config/keymap.json': JSON.stringify(KEYMAP_JSON)
    }, { missing: [HOST_KEYMAP_SNAPSHOT_PATH] })

    const result = await fetchKeyboardFiles('1', REPO, 'main')

    expect(result.headSha).toBe(CURRENT_COMMIT_SHA)
    expect(requestUrl(request.mock.calls[0][0] as ApiRequestOptions)).toBe(
      `/repos/${REPO}/commits/main`
    )

    const contentReads = requestOptions(request).filter(
      opts => contentsPath(requestUrl(opts)) !== null
    )
    expect(contentReads.length).toBeGreaterThan(0)
    for (const opts of contentReads) {
      expect(opts.params).toEqual({ ref: CURRENT_COMMIT_SHA })
    }
  })
})

function requestUrls(request: { mock: { calls: unknown[][] } }): string[] {
  return request.mock.calls.map(call => requestUrl(call[0] as ApiRequestOptions | string))
}

describe('commitChanges', () => {
  beforeEach(() => {
    vi.spyOn(auth, 'createInstallationToken').mockResolvedValue({
      data: { token: TOKEN }
    } as Awaited<ReturnType<typeof auth.createInstallationToken>>)
  })

  const commitDisplay = (displayConfig: DisplayConfigPatch) =>
    commitChanges('1', REPO, 'main', ONE_KEY_LAYOUT, EDITED_KEYMAP, null, null, CURRENT_COMMIT_SHA, { displayConfig })

  it('pins reported RGB capability and combines both validated patches in one companion blob', async () => {
    const metadata = 'boards/shields/sharp_mip/presets.json'
    const conf = displayFiles[confPath] +
      'CONFIG_ZMK_STUDIO=y\r\nCONFIG_ZMK_RGB_UNDERGLOW=y\r\nCONFIG_ZMK_RGB_UNDERGLOW_BRT_STEP=5'
    const request = mockGithub({
      ...displayFiles,
      [confPath]: conf,
      [metadata]: JSON.stringify({ capability: { keebart_spatial_rgb: { rgbSlots: 4 } } }),
      ...gitCommitEndpoints('main')
    })
    const loaded = await fetchKeyboardFiles('1', REPO, 'main')
    expect(loaded.displayConfig.underglow).toMatchObject({ ledStrip: true, rgbSlots: 4 })
    expect(loaded.displayConfig.underglow?.confLines).toEqual(['CONFIG_ZMK_RGB_UNDERGLOW=y'])
    await commitChanges('1', REPO, 'main', ONE_KEY_LAYOUT, EDITED_KEYMAP, null, null, CURRENT_COMMIT_SHA, {
      displayConfig: { confPath, presetId: 'static_mountain', underglow: { slots: [29, 6, 13, 14], start: 2 } }
    })
    const blobs = treeBlobs(request).tree!.filter(blob => blob.path === confPath)
    expect(blobs).toHaveLength(1)
    expect(blobs[0].content).toContain('CONFIG_ZMK_STUDIO=y\r\nCONFIG_ZMK_RGB_UNDERGLOW=y\r\nCONFIG_ZMK_RGB_UNDERGLOW_BRT_STEP=5')
    expect(blobs[0].content).toContain('CONFIG_KEEBART_RGB_SLOT_0=29\r\n')
    expect(blobs[0].content).toContain('CONFIG_ZMK_RGB_UNDERGLOW_EFF_START=2\r\n')
    expect(blobs[0].content).toContain('CONFIG_SHARP_MIP_DISPLAY_PRESET_MOUNTAIN=y')
  })

  it('revalidates board defaults against a non-display companion and preserves Studio', async () => {
    const conf = '# retain\r\nCONFIG_ZMK_STUDIO=y\r\nCONFIG_ZMK_USB=y'
    const request = mockGithub({ ...displayFiles, 'build.yaml': 'include: []', [confPath]: conf, ...gitCommitEndpoints('main') })
    const { displayConfig } = await fetchKeyboardFiles('1', REPO, 'main')
    expect(displayConfig.supported).toBe(false)
    expect(displayConfig.board?.lines).toEqual(['CONFIG_ZMK_USB=y'])
    const commit = (board: core.BoardPatch) => commitChanges('1', REPO, 'main', ONE_KEY_LAYOUT,
      EDITED_KEYMAP, null, null, CURRENT_COMMIT_SHA, { displayConfig: { confPath, board } })
    for (const symbol of ['CONFIG_SHARP_MIP_WIDGET_INVERTED', 'CONFIG_ZMK_STUDIO', 'CONFIG_ZMK_LEADER',
      'CONFIG_ZMK_DISPLAY_BLANK_ON_IDLE', 'CONFIG_ZMK_BACKLIGHT_ON_START']) {
      await expect(commit({ [symbol]: true })).rejects.toThrow()
    }
    await expect(commit({ CONFIG_ZMK_IDLE_TIMEOUT: 0 })).rejects.toThrow()
    expect(requestOptions(request).every(options => requestMethod(options) === 'GET')).toBe(true)
    await commit({ CONFIG_ZMK_MACRO_DEFAULT_WAIT_MS: 45 })
    expect(treeBlobs(request).tree?.at(-1)?.content).toBe(conf + '\r\nCONFIG_ZMK_MACRO_DEFAULT_WAIT_MS=45')
  })

  it('rejects conflicting board and underglow edits before writing GitHub data', async () => {
    const request = mockGithub({ ...displayFiles, [confPath]: 'CONFIG_ZMK_RGB_UNDERGLOW=y', ...gitCommitEndpoints('main') })
    await expect(commitChanges('1', REPO, 'main', ONE_KEY_LAYOUT, EDITED_KEYMAP, null, null, CURRENT_COMMIT_SHA, {
      displayConfig: { confPath, board: { CONFIG_ZMK_RGB_UNDERGLOW_BRT_START: 60 }, underglow: { brightness: 70 } }
    })).rejects.toThrow(/conflicts with Color animations/)
    expect(requestOptions(request).every(options => requestMethod(options) === 'GET')).toBe(true)
  })

  it('validates stock lighting without requiring a supported display', async () => {
    const conf = '# retain\r\nCONFIG_ZMK_RGB_UNDERGLOW=y\r\nCONFIG_ZMK_STUDIO=y'
    const request = mockGithub({
      ...displayFiles,
      'build.yaml': 'include: []',
      [confPath]: conf,
      ...gitCommitEndpoints('main')
    })
    const update = { confPath, underglow: { brightness: 17 } }
    await commitChanges('1', REPO, 'main', ONE_KEY_LAYOUT, EDITED_KEYMAP, null, null, CURRENT_COMMIT_SHA, {
      displayConfig: update
    })
    expect(treeBlobs(request).tree?.at(-1)?.content).toBe(conf + '\r\nCONFIG_ZMK_RGB_UNDERGLOW_BRT_START=17')
  })

  it.each([
    { underglow: { slots: [29, 6, 13, 14] }, message: /four spatial/ },
    { underglow: { slots: [45, 6, 13, 14] }, message: /catalog effect/ },
    { underglow: { CONFIG_ZMK_STUDIO: false }, message: /unknown underglow/i },
    { underglow: { speed: 6 }, message: /out of range/ }
  ])('refuses an unsafe or unsupported underglow patch before writing', async ({ underglow, message }) => {
    const request = mockGithub({
      ...displayFiles,
      [confPath]: displayFiles[confPath] + 'CONFIG_ZMK_RGB_UNDERGLOW=y\r\n'
    })
    await expect(commitChanges('1', REPO, 'main', ONE_KEY_LAYOUT, EDITED_KEYMAP, null, null, CURRENT_COMMIT_SHA, {
      displayConfig: { confPath, underglow: underglow as import('@keymap-editor/keymap-core').UnderglowPatch }
    })).rejects.toThrow(message)
    expect(requestOptions(request).every(options => requestMethod(options) === 'GET')).toBe(true)
  })

  it.each([
    ['mixed targets', true, true],
    ['mixed targets only', true, false],
    ['multiple keymaps only', false, true]
  ] as const)('requires selected layout metadata for %s on load and commit', async (_, mixed, multiple) => {
    const request = mockGithub({
      ...displayFiles,
      config: multiple ? [...displayFiles.config, { name: 'other.keymap', path: 'config/other.keymap' }] : displayFiles.config,
      'build.yaml': displayFiles['build.yaml'] + (mixed ? '  - board: test\n    shield: other_left\n' : '')
    })
    const selection = { keymapPath: KEYMAP_PATH }
    const { displayConfig } = await fetchKeyboardFiles('1', REPO, 'main', selection)
    expect.soft(displayConfig).toMatchObject({ supported: false, reason: expect.stringContaining('x_displays') })
    await expect(commitChanges('1', REPO, 'main', ONE_KEY_LAYOUT, EDITED_KEYMAP, null, null, CURRENT_COMMIT_SHA, {
      ...selection, displayConfig: { confPath, presetId: 'static_mountain' }
    })).rejects.toThrow(/display/i)
    expect(requestOptions(request).every(opts => requestMethod(opts) === 'GET')).toBe(true)
  })

  it('rejects invalid x_displays even with a declared shield', async () => {
    mockGithub({ ...displayFiles, 'config/info.json': { ...INFO, x_displays: { LAYOUT: [{}] } } })
    expect((await fetchKeyboardFiles('1', REPO)).displayConfig).toMatchObject({
      supported: false, reason: expect.stringMatching(/x_displays.*invalid/i)
    })
    await expect(commitDisplay({ confPath, presetId: 'static_mountain' })).rejects.toThrow(/display/i)
  })

  it('rejects a symlinked companion before writing the tree', async () => {
    const request = mockGithub({
      ...displayFiles,
      [`GET /repos/${REPO}/git/trees/${BASE_TREE_SHA}`]: {
        truncated: false,
        tree: [...displayFiles.config, { path: 'build.yaml' }].map(({ path }) => ({
          path, type: 'blob', mode: path === confPath ? '120000' : '100644'
        }))
      }
    })
    await expect(commitDisplay({ confPath, presetId: 'static_mountain' })).rejects.toThrow(/display/i)
    expect(requestOptions(request).every(opts => requestMethod(opts) === 'GET')).toBe(true)
  })

  it('switches the display choice in the firmware tree while preserving unrelated bytes', async () => {
    const request = mockGithub({ ...displayFiles, ...gitCommitEndpoints('main') })
    await commitDisplay({ confPath, presetId: 'static_mountain', inverted: true })
    expect(treeBlobs(request).tree?.map(b => b.path)).toEqual([KEYMAP_PATH, 'config/keymap.json', confPath])
    expect(treeBlobs(request).tree?.at(-1)?.content).toBe(
      '# keep\r\nCONFIG_OTHER=y\r\nCONFIG_SHARP_MIP_WIDGET_INVERTED=y # polarity\r\n# CONFIG_SHARP_MIP_DISPLAY_PRESET_BALLOON=y\r\nCONFIG_SHARP_MIP_DISPLAY_PRESET_MOUNTAIN=y\r\n'
    )
  })

  const pairedFlag = 'CONFIG_SHARP_MIP_KEEBART_PRESET'
  const pairedConf = '# keep\r\nCONFIG_OTHER=y\r\n' + `${pairedFlag}=y\r\n${pairedFlag}_FAMYLIAR=y\r\n`

  it('commits a paired theme in place of independent artwork, LVGL style and add-ons', async () => {
    const independent = [
      'CONFIG_SHARP_MIP_DISPLAY_PRESET_BALLOON=y',
      'CONFIG_SHARP_MIP_ART_DURATION_MS=1200',
      'CONFIG_SHARP_MIP_CENTRAL_STYLE_COMPACT=y',
      'CONFIG_SHARP_MIP_CENTRAL_RUNTIME_SWITCH=y',
      'CONFIG_SHARP_MIP_CENTRAL_RAW_HID=y',
      'CONFIG_SHARP_MIP_CENTRAL_RAW_HID_TIME=y'
    ]
    const request = mockGithub({
      ...displayFiles, ...gitCommitEndpoints('main'),
      [confPath]: displayFiles[confPath] + independent.slice(1).join('\r\n') + '\r\n'
    })
    await commitDisplay({ confPath, pairedPresetId: 'famyliar', inverted: true, rotate180: false })
    expect(treeBlobs(request).tree?.at(-1)).toMatchObject({
      path: confPath,
      content: [
        '# keep', 'CONFIG_OTHER=y', 'CONFIG_SHARP_MIP_WIDGET_INVERTED=y # polarity',
        ...independent.map(line => '# ' + line),
        `${pairedFlag}=y`, `${pairedFlag}_FAMYLIAR=y`, 'CONFIG_SHARP_MIP_ROTATE_180=n', ''
      ].join('\r\n')
    })
  })

  it('commits Mix & Match with paired mode explicitly disabled', async () => {
    const request = mockGithub({ ...displayFiles, ...gitCommitEndpoints('main'), [confPath]: pairedConf })
    const patch = { confPath, presetId: 'static_mountain', centralStyleId: 'compact' }
    await commitDisplay(patch)
    const expected = core.applyDisplayConfigPatch(core.getSharpMipDisplayCatalog(), pairedConf, patch)
    expect(expected).toContain(`${pairedFlag}=n\r\n`)
    expect(expected).toContain(`# ${pairedFlag}_FAMYLIAR=y`)
    expect(treeBlobs(request).tree?.at(-1)).toMatchObject({ path: confPath, content: expected })
  })

  function displayBuild(...boards: string[]) {
    return 'include:\n' + boards.map(board => `  - board: ${board}\n    shield: sharp_mip\n`).join('')
  }

  it.each([
    ['lark', 'left'], ['lark', 'right'],
    ['controller', 'left'], ['controller', 'right']
  ])('overrides paired defaults from %s_%s without copying or editing board files', async (family, enabled) => {
    const left = `boards/arm/${family}/${family}_left_defconfig`
    const right = `boards/arm/${family}/${family}_right_defconfig`
    const other = 'boards/arm/other/other_left_defconfig'
    const boards = [`${family}_left`, `${family}_right`]
    // A name match takes precedence even if another family also uses the display.
    if (family === 'lark') boards.push('other_left')
    const on = `CONFIG_BOARD_OPTION=y\n${pairedFlag}=y\n${pairedFlag}_VIM=y`
    const off = `${pairedFlag}=n`
    const request = mockGithub({
      ...displayFiles, ...gitCommitEndpoints('main'),
      'build.yaml': displayBuild(...boards),
      [left]: enabled === 'left' ? on : off,
      [right]: enabled === 'right' ? on : off,
      [other]: `${pairedFlag}_FUTURE=y`
    })
    await commitDisplay({ confPath, presetId: 'static_balloon' })
    const tree = treeBlobs(request).tree!
    expect(tree.map(blob => blob.path)).toEqual([KEYMAP_PATH, 'config/keymap.json', confPath])
    expect(tree.at(-1)?.content).toBe(displayFiles[confPath] + `${pairedFlag}=n\r\n`)
    for (const board of [left, right]) {
      expect(findRequest(request, 'GET', `/repos/${REPO}/contents/${board}`)?.params).toEqual({ ref: CURRENT_COMMIT_SHA })
    }
    expect(requestUrls(request).some(url => url.endsWith(other))).toBe(false)
  })

  it.each(['left', 'right'])('blocks a paired commit on an unknown selector from controller_%s', async side => {
    const unknown = `${pairedFlag}_FUTURE`
    const request = mockGithub({
      ...displayFiles, ...gitCommitEndpoints('main'),
      'build.yaml': displayBuild('controller_left', 'controller_right'),
      'boards/arm/controller/controller_left_defconfig': `${unknown}=${side === 'left' ? 'y' : 'n'}`,
      'boards/arm/controller/controller_right_defconfig': `${unknown}=${side === 'right' ? 'y' : 'n'}`
    })
    await expect(commitDisplay({ confPath, pairedPresetId: 'vim' })).rejects.toThrow(/unknown paired/i)
    expect(requestOptions(request).every(opts => requestMethod(opts) === 'GET')).toBe(true)
  })

  it('does not infer defaults from multiple unrelated display board families', async () => {
    const request = mockGithub({
      ...displayFiles, ...gitCommitEndpoints('main'),
      'build.yaml': displayBuild('controller_left', 'other_right'),
      'boards/arm/controller/controller_left_defconfig': `${pairedFlag}=y`,
      'boards/arm/other/other_right_defconfig': `${pairedFlag}=y`
    })
    await commitDisplay({ confPath, presetId: 'static_balloon' })
    expect(requestUrls(request).some(url => url.endsWith('_defconfig'))).toBe(false)
    expect(treeBlobs(request).tree?.map(blob => blob.path)).not.toContain(confPath)
  })

  it('refuses to overwrite an unknown selector inherited from the display build board', async () => {
    const request = mockGithub({
      ...displayFiles,
      'boards/arm/test/test_defconfig': `${pairedFlag}_FUTURE=y`,
      'boards/arm/lark/lark_defconfig': `${pairedFlag}=n`
    })
    await expect(commitDisplay({ confPath, pairedPresetId: 'vim' })).rejects.toThrow(/unknown paired/i)
    expect(requestOptions(request).every(opts => requestMethod(opts) === 'GET')).toBe(true)
  })

  it('stops before writing when a matching board file cannot be verified', async () => {
    const board = 'boards/arm/test/test_defconfig'
    const request = mockGithub({ ...displayFiles, [board]: '' }, { errors: { [board]: 403 } })
    await expect(commitDisplay({ confPath, presetId: 'static_mountain' })).rejects.toThrow(/board defaults/i)
    expect(requestOptions(request).every(opts => requestMethod(opts) === 'GET')).toBe(true)
  })

  it('omits an unchanged paired companion from the tree', async () => {
    const request = mockGithub({ ...displayFiles, ...gitCommitEndpoints('main'), [confPath]: pairedConf })
    await commitDisplay({ confPath, pairedPresetId: 'famyliar' })
    expect(treeBlobs(request).tree?.map(b => b.path)).not.toContain(confPath)
  })

  it.each(['unknown', 'unimplemented', 'uncleared'])('rejects an %s pair before any GitHub write', async reason => {
    const catalog = structuredClone(core.getSharpMipDisplayCatalog())
    const pair = catalog.pairedPresets![0]
    if (reason === 'unimplemented') pair.implemented = false
    if (reason === 'uncleared') pair.license.cleared = false
    vi.spyOn(core, 'getSharpMipDisplayCatalog').mockReturnValue(catalog)
    const request = mockGithub(displayFiles)
    await expect(commitDisplay({ confPath, pairedPresetId: reason === 'unknown' ? 'future' : pair.id }))
      .rejects.toThrow(/unavailable paired display preset/i)
    expect(requestOptions(request).every(opts => requestMethod(opts) === 'GET')).toBe(true)
  })

  it('enables Bongo Cat in the companion file and preserves the peripheral choice', async () => {
    const request = mockGithub({ ...displayFiles, ...gitCommitEndpoints('main') })
    await commitDisplay({ confPath, presetId: 'central_bongo_cat' })
    expect(treeBlobs(request).tree?.at(-1)).toMatchObject({
      path: confPath,
      content: displayFiles[confPath] + 'CONFIG_SHARP_MIP_CENTRAL_BONGO_CAT=y\r\n'
    })
  })

  it.each([true, false])('writes subset and order only when the pinned shield declares support (%s)', async supported => {
    const metadata = 'boards/shields/sharp_mip/presets.json'
    const request = mockGithub({
      ...displayFiles,
      ...gitCommitEndpoints('main'),
      ...(supported ? { [metadata]: JSON.stringify({ capability: { runtimeCycleSubsets: true, runtimeCycleOrder: true } }) } : {})
    })
    await commitDisplay({
      confPath, centralStyleId: 'compact', centralRuntimeSwitch: true,
      centralRuntimeCycleIds: ['compact', 'default', 'bold_type']
    })
    const content = treeBlobs(request).tree?.at(-1)?.content ?? ''
    expect(content).toContain('CONFIG_SHARP_MIP_CENTRAL_RUNTIME_SWITCH=y')
    expect(content.includes('CONFIG_SHARP_MIP_CENTRAL_RUNTIME_ORDER="compact,default,bold_type"')).toBe(supported)
    expect(content.includes('CONFIG_SHARP_MIP_CENTRAL_RUNTIME_INCLUDE_STRATA=n')).toBe(supported)
  })

  it('commits standalone central style + Raw HID telemetry and comments out obsolete central lines on switch', async () => {
    const request = mockGithub({
      ...displayFiles,
      [confPath]:
        displayFiles[confPath] +
        'CONFIG_SHARP_MIP_CENTRAL_STYLE_COMPACT=y\r\nCONFIG_SHARP_MIP_CENTRAL_MODIFIERS=y\r\n',
      ...gitCommitEndpoints('main')
    })
    await commitDisplay({
      confPath,
      centralStyleId: 'default',
      centralAddonIds: ['raw_hid_telemetry'],
      centralAddonOptions: { time: true, volume: true, layout: true, layouts: 'DE,US', weather: false, media: false }
    })
    expect(treeBlobs(request).tree?.at(-1)).toMatchObject({
      path: confPath,
      content: [
        '# keep',
        'CONFIG_OTHER=y',
        'CONFIG_SHARP_MIP_WIDGET_INVERTED=n # polarity',
        'CONFIG_SHARP_MIP_DISPLAY_PRESET_BALLOON=y',
        '# CONFIG_SHARP_MIP_CENTRAL_STYLE_COMPACT=y',
        '# CONFIG_SHARP_MIP_CENTRAL_MODIFIERS=y',
        'CONFIG_SHARP_MIP_CENTRAL_RAW_HID=y',
        'CONFIG_SHARP_MIP_CENTRAL_RAW_HID_LAYOUT=y',
        'CONFIG_SHARP_MIP_CENTRAL_RAW_HID_LAYOUTS="DE,US"',
        'CONFIG_SHARP_MIP_CENTRAL_RAW_HID_MEDIA=n',
        'CONFIG_SHARP_MIP_CENTRAL_RAW_HID_TIME=y',
        'CONFIG_SHARP_MIP_CENTRAL_RAW_HID_VOLUME=y',
        'CONFIG_SHARP_MIP_CENTRAL_RAW_HID_WEATHER=n',
        'CONFIG_SHARP_MIP_CENTRAL_STYLE_DEFAULT=y',
        ''
      ].join('\r\n')
    })
  })

  it('combines a peripheral preset with central style and Raw HID in one companion commit', async () => {
    const request = mockGithub({ ...displayFiles, ...gitCommitEndpoints('main') })
    await commitDisplay({
      confPath,
      presetId: 'static_mountain',
      centralStyleId: 'compact',
      centralAddonIds: ['raw_hid_telemetry'],
      inverted: true
    })
    const content = treeBlobs(request).tree?.at(-1)?.content ?? ''
    expect(content).toContain('# CONFIG_SHARP_MIP_DISPLAY_PRESET_BALLOON=y\r\n')
    expect(content).toContain('CONFIG_SHARP_MIP_DISPLAY_PRESET_MOUNTAIN=y\r\n')
    expect(content).toContain('CONFIG_SHARP_MIP_CENTRAL_STYLE_COMPACT=y\r\n')
    expect(content).toContain('CONFIG_SHARP_MIP_CENTRAL_RAW_HID=y\r\n')
    expect(content).toContain('CONFIG_SHARP_MIP_WIDGET_INVERTED=y # polarity\r\n')
  })

  it('applies Bongo Cat and the peripheral selection in the same companion file', async () => {
    const request = mockGithub({ ...displayFiles, ...gitCommitEndpoints('main') })
    await commitDisplay({ confPath, presetId: 'anim_urchin_loop', centralPresetId: 'central_bongo_cat', durationMs: 1200 })
    expect(treeBlobs(request).tree?.at(-1)).toMatchObject({
      path: confPath,
      content: [
        '# keep',
        'CONFIG_OTHER=y',
        'CONFIG_SHARP_MIP_WIDGET_INVERTED=n # polarity',
        '# CONFIG_SHARP_MIP_DISPLAY_PRESET_BALLOON=y',
        'CONFIG_SHARP_MIP_ART_DURATION_MS=1200',
        'CONFIG_SHARP_MIP_CENTRAL_BONGO_CAT=y',
        'CONFIG_SHARP_MIP_DISPLAY_PRESET_URCHIN_LOOP=y',
        ''
      ].join('\r\n')
    })
  })

  it.each([
    { presetId: 'central_bongo_cat' },
    { presetId: 'anim_urchin_loop', centralPresetId: 'central_bongo_cat' }
  ])('rejects Bongo Cat before any write when Strata is active %o', async patch => {
    const request = mockGithub({
      ...displayFiles,
      ...gitCommitEndpoints('main'),
      [confPath]: displayFiles[confPath] + 'CONFIG_SHARP_MIP_CENTRAL_STYLE_STRATA=y\r\n'
    })
    await expect(commitDisplay({ confPath, ...patch })).rejects.toThrow(
      'Bongo Cat requires Keebart Mod or CONFIG_SHARP_MIP_CENTRAL_RUNTIME_SWITCH=y.'
    )
    expect(requestOptions(request).every(opts => requestMethod(opts) === 'GET')).toBe(true)
  })

  it('applies Bongo Cat under Strata when runtime switching is enabled', async () => {
    const conf = displayFiles[confPath] +
      'CONFIG_SHARP_MIP_CENTRAL_STYLE_STRATA=y\r\nCONFIG_SHARP_MIP_CENTRAL_RUNTIME_SWITCH=y\r\n'
    const request = mockGithub({ ...displayFiles, ...gitCommitEndpoints('main'), [confPath]: conf })
    await commitDisplay({ confPath, presetId: 'central_bongo_cat' })
    expect(treeBlobs(request).tree?.at(-1)).toMatchObject({
      path: confPath,
      content: conf + 'CONFIG_SHARP_MIP_CENTRAL_BONGO_CAT=y\r\n'
    })
  })

  it.each([{ centralStyleId: 'compact' }, { centralStyleId: 'default', bongoCat: false }])(
    'clears existing Bongo Cat when changing the central selection %o', async patch => {
      const conf = displayFiles[confPath] + 'CONFIG_SHARP_MIP_CENTRAL_STYLE_DEFAULT=y\r\nCONFIG_SHARP_MIP_CENTRAL_BONGO_CAT=y\r\n'
      const request = mockGithub({ ...displayFiles, ...gitCommitEndpoints('main'), [confPath]: conf })
      await commitDisplay({ confPath, ...patch })
      expect(treeBlobs(request).tree?.at(-1)?.content).toContain('CONFIG_SHARP_MIP_CENTRAL_BONGO_CAT=n\r\n')
    }
  )

  it('rejects an explicit incompatible Bongo Cat request', async () => {
    const request = mockGithub(displayFiles)
    await expect(commitDisplay({ confPath, centralStyleId: 'compact', bongoCat: true })).rejects.toThrow(/Bongo Cat requires/)
    expect(requestOptions(request).every(opts => requestMethod(opts) === 'GET')).toBe(true)
  })

  it('blocks paired publication until runtime bindings have been removed', async () => {
    const request = mockGithub(displayFiles)
    const keymap = { ...EDITED_KEYMAP, layers: [[{ value: '&sharp_mip_art_next', params: [] }]] }
    await expect(commitChanges('1', REPO, 'main', ONE_KEY_LAYOUT, keymap, null, null, CURRENT_COMMIT_SHA, {
      displayConfig: { confPath, pairedPresetId: 'vim' }
    })).rejects.toThrow(/Remove &sharp_mip_art_next/)
    expect(requestOptions(request).every(opts => requestMethod(opts) === 'GET')).toBe(true)
  })

  it('allows switching to Compact when Bongo Cat and runtime switching are already enabled', async () => {
    const conf = displayFiles[confPath] +
      'CONFIG_SHARP_MIP_CENTRAL_BONGO_CAT=y\r\nCONFIG_SHARP_MIP_CENTRAL_RUNTIME_SWITCH=y\r\n'
    const request = mockGithub({ ...displayFiles, ...gitCommitEndpoints('main'), [confPath]: conf })
    await commitDisplay({ confPath, centralStyleId: 'compact' })
    expect(treeBlobs(request).tree?.at(-1)).toMatchObject({
      path: confPath,
      content: conf + 'CONFIG_SHARP_MIP_CENTRAL_STYLE_COMPACT=y\r\n'
    })
  })

  it('rejects Bongo Cat when the selected layout declares only a peripheral slot', async () => {
    const request = mockGithub({
      ...displayFiles,
      'config/info.json': { ...INFO, x_displays: { LAYOUT: [{
        driver: 'sharp_mip', role: 'peripheral', width_px: 160, height_px: 68,
        orientation: 'portrait', rotation_deg: 0, x: 1, y: 1, w: 1, h: 2
      }] } }
    })
    await expect(commitDisplay({ confPath, presetId: 'central_bongo_cat' })).rejects.toThrow(/declared slots/)
    expect(requestOptions(request).every(opts => requestMethod(opts) === 'GET')).toBe(true)
  })

  it('keeps the existing commit path untouched without a staged patch', async () => {
    const request = mockGithub({ ...displayFiles, ...gitCommitEndpoints('main') })
    await commitChanges('1', REPO, 'main', ONE_KEY_LAYOUT, EDITED_KEYMAP, null, null, CURRENT_COMMIT_SHA)
    expect(treeBlobs(request).tree?.map(b => b.path)).toEqual([KEYMAP_PATH, 'config/keymap.json'])
    expect(requestUrls(request).some(url => url.endsWith(confPath) || url.endsWith('build.yaml'))).toBe(false)
  })

  it('omits an unchanged display blob', async () => {
    const request = mockGithub({ ...displayFiles, ...gitCommitEndpoints('main') })
    await commitDisplay({ confPath, presetId: 'static_balloon' })
    expect(treeBlobs(request).tree?.map(b => b.path)).not.toContain(confPath)
  })

  it.each([
    [confPath, 'static_mountain', ''],
    ['config/other.conf', 'static_mountain', displayFiles['build.yaml']],
    ['config/../outside.conf', 'static_mountain', displayFiles['build.yaml']],
    [confPath, 'slideshow_hammerbeam', displayFiles['build.yaml']]
  ])('refuses unsupported or unsafe display edits to %s (%s)', async (path, presetId, build) => {
    const request = mockGithub({ ...displayFiles, 'build.yaml': build })
    await expect(commitDisplay({ confPath: path, presetId })).rejects.toThrow(/display/i)
    expect(requestOptions(request).every(opts => requestMethod(opts) === 'GET')).toBe(true)
  })

  it('keeps JSON layers usable without exposing an unparseable source as a baseline', async () => {
    mockGithub({ config: LISTING_NO_TEMPLATE, 'config/info.json': INFO,
      'config/keymap.json': KEYMAP_JSON, [KEYMAP_PATH]: NO_KEYMAP_BLOCK, ...gitCommitEndpoints('main') })
    const loaded = await fetchKeyboardFiles('1', REPO, 'main')
    expect(loaded.layoutSource).toBeNull()
    expect(loaded.keymap).toMatchObject(KEYMAP_JSON)
  })

  it.each(sourcePresetCases)('retains GitHub JSON names for $kind $code (template $useTemplate)', async row => {
    const { json, source } = row.initial(1)
    const files: Record<string, unknown> = {
      config: row.template ? LISTING : LISTING_NO_TEMPLATE, 'config/info.json': INFO,
      'config/keymap.json': json, [KEYMAP_PATH]: source, ...gitCommitEndpoints('main')
    }
    if (row.template) files[TEMPLATE_PATH] = row.template
    const request = mockGithub(files)
    for (const key of ['C', 'D', 'E']) {
      request.mockClear()
      const loaded = await fetchKeyboardFiles('1', REPO, 'main')
      const draft = parseKeymap(loaded.keymap as { layers: string[][] })
      expect(draft.layer_names).toEqual(row.names)
      draft.layers[0][0] = core.parseKeyBinding(row.binding(key))
      await commitChanges('1', REPO, 'main', ONE_KEY_LAYOUT, draft, null, null, loaded.headSha)
      for (const blob of treeBlobs(request).tree!) files[blob.path] = blob.content
      const saved = JSON.parse(String(files['config/keymap.json']))
      expect(core.isPrimaryKeymapJson(saved)).toBe(true)
      expect(saved.layer_names).toEqual(row.names)
      expect(files[KEYMAP_PATH]).not.toContain('layer_layer_')
    }
    expect((await fetchKeyboardFiles('1', REPO, 'main')).keymap).toMatchObject({ layer_names: row.names })
  })

  it.each(holdTapTemplateCases)('keeps $name through three GitHub commits (JSON $withJson)', async row => {
    const files: Record<string, unknown> = {
      config: LISTING, 'config/info.json': INFO, [TEMPLATE_PATH]: row.template,
      [KEYMAP_PATH]: row.original([row.initial]), ...gitCommitEndpoints('main')
    }
    if (row.withJson) files['config/keymap.json'] = {
      layers: [[row.initial]], holdTaps: row.initial.startsWith('&hm') ? core.ensureHoldTapPreset([], '&hm') : row.legacy
    }
    const request = mockGithub(files)
    for (const key of ['B', 'C', 'D']) {
      request.mockClear()
      if (!row.withJson) delete files['config/keymap.json']
      const loaded = await fetchKeyboardFiles('1', REPO, 'main')
      const draft = parseKeymap(loaded.keymap as { layers: string[][] })
      if (row.name === 'stock becomes symbolic') expect(draft.readOnlyHoldTapCodes).toContain('&mt')
      draft.layers[0][0] = core.parseKeyBinding(row.binding(key))
      await commitChanges('1', REPO, 'main', ONE_KEY_LAYOUT, draft, null, null, loaded.headSha)
      for (const blob of treeBlobs(request).tree!) files[blob.path] = blob.content
      const saved = String(files[KEYMAP_PATH])
      expect(saved).toContain(row.keep)
      expect(saved).toContain(row.binding(key))
      expect(saved.split('hm:')).toHaveLength(row.template.split('hm:').length)
    }
  })

  const opaque = 'opaque: opaque { compatible = "zmk,behavior-hold-tap"; #binding-cells = <2>; bindings = <&kp>, <&kp>; tapping-term-ms = <TERM>; };'
  const editable = opaque.replaceAll('opaque', 'dual').replace('<TERM>', '<200>')
  const variants = [
    { name: 'plain', preamble: '', behaviors: '' },
    { name: 'conditional', preamble: '#ifdef OPTIONAL\n#include <optional.dtsi>\n#endif\n', behaviors: '' },
    { name: 'stock', preamble: '#define TERM 220\n&mt { tapping-term-ms = <TERM>; flavor = "balanced"; };\n', behaviors: '' },
    { name: 'named', preamble: '#define TERM 220\n', behaviors: 'behaviors { ' + opaque + ' ' + editable + ' };' }
  ]
  it.each(variants.flatMap(row => [false, true].map(withJson => ({ ...row, withJson }))))(
    'retains hold-taps across GitHub template saves ($name, JSON $withJson)', async ({ preamble, behaviors, withJson }) => {
      const template = preamble + '#include <dt-bindings/zmk/keys.h>\n' + KEYMAP_TEMPLATE.replace('/ {', '/ { ' + behaviors)
      const files: Record<string, unknown> = {
        config: LISTING, 'config/info.json': INFO, [TEMPLATE_PATH]: template,
        [KEYMAP_PATH]: template.replace('{{rendered_layers}}', 'base { bindings = <&kp A>; };'), ...gitCommitEndpoints('main')
      }
      if (withJson) files['config/keymap.json'] = KEYMAP_JSON
      const request = mockGithub(files)
      for (const key of ['A', 'B', 'C']) {
        if (!withJson) delete files['config/keymap.json']
        request.mockClear()
        const loaded = await fetchKeyboardFiles('1', REPO, 'main')
        let draft = parseKeymap(loaded.keymap as { layers: string[][] })
        if (key === 'A') {
          draft.holdTaps = core.ensureHoldTapPreset(draft.holdTaps, '&hm')
          if (behaviors) draft = core.withHoldTapEdits(draft, core.replaceHoldTapTiming(draft.holdTaps, '&dual', { tappingTermMs: 150 }))
        } else {
          expect(draft.holdTaps?.some(node => node.code === '&hm')).toBe(true)
        }
        draft.layers[0][0] = core.parseKeyBinding('&hm LSHFT ' + key)
        expect((await commitChanges('1', REPO, 'main', ONE_KEY_LAYOUT, draft, null, null, loaded.headSha)).mode).toBe('template')
        for (const blob of treeBlobs(request).tree!) files[blob.path] = blob.content
        const saved = String(files[KEYMAP_PATH])
        expect(saved).toContain(preamble)
        if (behaviors) {
          expect(saved).toContain(opaque)
          expect(saved).toContain('tapping-term-ms = <150>;')
          expect(saved).not.toContain('tapping-term-ms = <200>;')
        }
        expect(saved.split('hm:')).toHaveLength(2)
        expect(saved).toContain('&hm LSHFT ' + key)
        expect(files[TEMPLATE_PATH]).toBe(template)
      }
    })

  it('accepts a GitHub template that adds a macro to an unchanged loaded graph', async () => {
    const original = KEYMAP_TEMPLATE.replace('    keymap {', '    macros { first: first { compatible = "zmk,behavior-macro"; #binding-cells = <0>; bindings = <&kp A>; }; };\n    keymap {')
    const template = original.replace('macros {', 'macros { second: second { compatible = "zmk,behavior-macro"; #binding-cells = <0>; bindings = <&kp B>; };')
    const request = mockGithub({ config: LISTING, 'config/info.json': INFO, 'config/keymap.json': KEYMAP_JSON,
      [TEMPLATE_PATH]: template, [KEYMAP_PATH]: original.replace('{{rendered_layers}}', 'base { bindings = <&kp A>; };'),
      ...gitCommitEndpoints('main') })
    const loaded = await fetchKeyboardFiles('1', REPO, 'main')
    const draft = parseKeymap(loaded.keymap as { layers: string[][] })
    expect(draft.macros).toHaveLength(1)
    await commitChanges('1', REPO, 'main', ONE_KEY_LAYOUT, draft, null, null, loaded.headSha)
    expect(treeBlobs(request).tree?.find(blob => blob.path === KEYMAP_PATH)?.content).toContain('second: second')
  })

  it('publishes JSON layers with an unchanged template-owned macro and refuses definition edits', async () => {
    const template = KEYMAP_TEMPLATE.replace('    keymap {', '    macros { type_a: stable { compatible = "zmk,behavior-macro"; #binding-cells = <0>; bindings = <&kp A>; }; };\n    keymap {')
    const request = mockGithub({ config: LISTING, 'config/info.json': INFO, 'config/keymap.json': KEYMAP_JSON,
      [TEMPLATE_PATH]: template, [KEYMAP_PATH]: template.replace('{{rendered_layers}}', 'base { bindings = <&kp A>; };'),
      ...gitCommitEndpoints('main') })
    const loaded = await fetchKeyboardFiles('1', REPO, 'main')
    const draft = parseKeymap(loaded.keymap as { layers: string[][] })
    expect(draft.macros?.[0].code).toBe('&type_a')
    const commit = () => commitChanges('1', REPO, 'main', ONE_KEY_LAYOUT, draft, null, null, loaded.headSha)
    draft.layers[0][0] = core.parseKeyBinding('&kp B')
    expect((await commit()).mode).toBe('template')
    const content = treeBlobs(request).tree?.find(blob => blob.path === KEYMAP_PATH)?.content ?? ''
    expect(content.split('type_a:')).toHaveLength(2)
    expect(content).toContain('&kp B')
    draft.macros = []
    await expect(commit()).rejects.toThrow(/template/i)
  })

  it('uses .keymap.template when listed and commits the user keymap path plus keymap.json', async () => {
    const request = mockGithub({
      config: LISTING,
      [TEMPLATE_PATH]: KEYMAP_TEMPLATE,
      [KEYMAP_PATH]: ORIGINAL_SOURCE,
      ...gitCommitEndpoints('main')
    })

    const result = await commitChanges(
      '1',
      REPO,
      'main',
      ONE_KEY_LAYOUT,
      EDITED_KEYMAP,
      null,
      null,
      CURRENT_COMMIT_SHA
    )

    expect(result.mode).toBe('template')
    expect(
      requestUrls(request).some(url => url.endsWith(`/contents/${TEMPLATE_PATH}`))
    ).toBe(true)

    const blobs = treeBlobs(request)
    expect(blobs.tree?.map(blob => blob.path)).toEqual([KEYMAP_PATH, 'config/keymap.json'])

    const keymapBody = blobs.tree?.find(blob => blob.path === KEYMAP_PATH)?.content ?? ''
    expect(keymapBody).toContain('CUSTOM_TEMPLATE')
    expect(keymapBody).toContain('&kp B')
    expect(KEYMAP_TEMPLATE).not.toContain(GENERATED_BANNER)
    expect(keymapBody).not.toContain(GENERATED_BANNER)
  })

  it('splices into the original .keymap when no template is listed', async () => {
    const request = mockGithub({
      config: LISTING_NO_TEMPLATE,
      [KEYMAP_PATH]: ORIGINAL_SOURCE,
      ...gitCommitEndpoints('main')
    })

    const result = await commitChanges(
      '1',
      REPO,
      'main',
      ONE_KEY_LAYOUT,
      EDITED_KEYMAP,
      null,
      null,
      CURRENT_COMMIT_SHA
    )

    expect(result.mode).toBe('splice')
    expect(
      requestUrls(request).some(url => url.endsWith(`/contents/${TEMPLATE_PATH}`))
    ).toBe(false)

    const keymapBody =
      treeBlobs(request).tree?.find(blob => blob.path === KEYMAP_PATH)?.content ?? ''
    expect(bytesBeforeKeymapBlock(keymapBody)).toBe(bytesBeforeKeymapBlock(ORIGINAL_SOURCE))
    expect(keymapBody).toContain('#define FOO BAR')
    expect(keymapBody).toContain('&kp B')
  })

  it('walks commits → trees → git commits → ref update with matching shas', async () => {
    const request = mockGithub({
      config: LISTING_NO_TEMPLATE,
      [KEYMAP_PATH]: ORIGINAL_SOURCE,
      ...gitCommitEndpoints('main')
    })

    await commitChanges(
      '1',
      REPO,
      'main',
      ONE_KEY_LAYOUT,
      EDITED_KEYMAP,
      null,
      null,
      CURRENT_COMMIT_SHA
    )

    const trees = findRequest(request, 'POST', `/repos/${REPO}/git/trees`)
    expect(trees?.data).toEqual(
      expect.objectContaining({
        base_tree: BASE_TREE_SHA
      })
    )

    const commit = findRequest(request, 'POST', `/repos/${REPO}/git/commits`)
    expect(commit?.data).toEqual(
      expect.objectContaining({
        tree: NEW_TREE_SHA,
        parents: [CURRENT_COMMIT_SHA]
      })
    )

    const ref = findRequest(request, 'PATCH', `/repos/${REPO}/git/refs/heads/main`)
    expect(ref?.data).toEqual({ sha: NEW_COMMIT_SHA })
  })

  it('does not PATCH the ref when creating the tree fails', async () => {
    const request = mockGithub({
      config: LISTING_NO_TEMPLATE,
      [KEYMAP_PATH]: ORIGINAL_SOURCE,
      ...gitCommitEndpoints('main', {
        [`POST /repos/${REPO}/git/trees`]: () => {
          throw new Error('tree create failed')
        }
      })
    })

    await expect(
      commitChanges(
        '1',
        REPO,
        'main',
        ONE_KEY_LAYOUT,
        EDITED_KEYMAP,
        null,
        null,
        CURRENT_COMMIT_SHA
      )
    ).rejects.toThrow('tree create failed')

    expect(findRequest(request, 'PATCH', `/repos/${REPO}/git/refs/heads/main`)).toBeUndefined()
    expect(requestUrls(request).some(url => url.includes('/git/refs/'))).toBe(false)
  })

  it('keeps slashes literal and percent-encodes # and % in commit and ref paths', async () => {
    const branch = 'feature/x#y%'
    const encoded = 'feature/x%23y%25'
    const request = mockGithub({
      config: LISTING_NO_TEMPLATE,
      [KEYMAP_PATH]: ORIGINAL_SOURCE,
      ...gitCommitEndpoints(encoded)
    })

    await commitChanges(
      '1',
      REPO,
      branch,
      ONE_KEY_LAYOUT,
      EDITED_KEYMAP,
      null,
      null,
      CURRENT_COMMIT_SHA
    )

    expect(findRequest(request, 'GET', `/repos/${REPO}/commits/${encoded}`)).toBeDefined()
    expect(
      findRequest(request, 'PATCH', `/repos/${REPO}/git/refs/heads/${encoded}`)
    ).toBeDefined()
    expect(requestUrls(request).some(url => url.includes('feature%2Fx'))).toBe(false)
  })

  it('does not PATCH when splice fails without a keymap block or template', async () => {
    const request = mockGithub({
      config: LISTING_NO_TEMPLATE,
      [KEYMAP_PATH]: NO_KEYMAP_BLOCK,
      ...gitCommitEndpoints('main')
    })

    await expect(
      commitChanges(
        '1',
        REPO,
        'main',
        ONE_KEY_LAYOUT,
        EDITED_KEYMAP,
        null,
        null,
        CURRENT_COMMIT_SHA
      )
    ).rejects.toThrow(/compatible = "zmk,keymap"/)

    expect(findRequest(request, 'PATCH', `/repos/${REPO}/git/refs/heads/main`)).toBeUndefined()
    expect(requestUrls(request).some(url => url.includes('/git/refs/'))).toBe(false)
    expect(findRequest(request, 'POST', `/repos/${REPO}/git/trees`)).toBeUndefined()
  })

  it('writes host_keymap/snapshot.json in the same tree when a snapshot is provided', async () => {
    const request = mockGithub({
      config: LISTING_NO_TEMPLATE,
      [KEYMAP_PATH]: ORIGINAL_SOURCE,
      ...gitCommitEndpoints('main')
    })
    const hostSnapshot = {
      version: 1 as const,
      view: {
        columns: [
          {
            language: 'en' as const,
            layoutId: 'system-us',
            visible: true,
            altGr: true,
            altGrShift: true
          }
        ],
        open: null
      },
      layouts: []
    }

    await commitChanges(
      '1',
      REPO,
      'main',
      ONE_KEY_LAYOUT,
      EDITED_KEYMAP,
      hostSnapshot,
      null,
      CURRENT_COMMIT_SHA
    )

    const blobs = treeBlobs(request)
    expect(blobs.tree?.map(blob => blob.path)).toEqual([
      KEYMAP_PATH,
      'config/keymap.json',
      HOST_KEYMAP_SNAPSHOT_PATH
    ])
    expect(
      blobs.tree?.find(blob => blob.path === HOST_KEYMAP_SNAPSHOT_PATH)?.content
    ).toContain('"version": 1')
  })

  it('writes host deliverable files beside the snapshot', async () => {
    const request = mockGithub({
      config: LISTING_NO_TEMPLATE,
      [KEYMAP_PATH]: ORIGINAL_SOURCE,
      ...gitCommitEndpoints('main')
    })
    const hostSnapshot = {
      version: 1 as const,
      view: {
        columns: [
          {
            language: 'en' as const,
            layoutId: 'system-us',
            visible: true,
            altGr: true,
            altGrShift: true
          }
        ],
        open: null
      },
      layouts: []
    }
    const hostDeliverables = [
      {
        path: 'host_keymap/linux/ru.xkb',
        content: 'xkb_symbols "ru" { };\n'
      },
      {
        path: 'host_keymap/windows/ru.klc',
        content: 'KBD\tru\t"Russian"\r\n'
      },
      {
        path: 'evil/../escape.txt',
        content: 'nope'
      },
      {
        path: 'host_keymap/../config/evil.keymap',
        content: 'traversal'
      },
      {
        path: '/host_keymap/linux/abs.xkb',
        content: 'absolute'
      },
      {
        path: HOST_KEYMAP_SNAPSHOT_PATH,
        content: '{"version":1}\n'
      }
    ]

    const result = await commitChanges(
      '1',
      REPO,
      'main',
      ONE_KEY_LAYOUT,
      EDITED_KEYMAP,
      hostSnapshot,
      hostDeliverables,
      CURRENT_COMMIT_SHA
    )

    const paths = treeBlobs(request).tree?.map(blob => blob.path) ?? []
    expect(paths).toEqual([
      KEYMAP_PATH,
      'config/keymap.json',
      HOST_KEYMAP_SNAPSHOT_PATH,
      'host_keymap/linux/ru.xkb',
      'host_keymap/windows/ru.klc'
    ])
    expect(result.warnings.some(w => w.includes(HOST_KEYMAP_SNAPSHOT_PATH))).toBe(true)
  })

  it('rejects when baseSha does not match the current head', async () => {
    const request = mockGithub({
      config: LISTING_NO_TEMPLATE,
      [KEYMAP_PATH]: ORIGINAL_SOURCE,
      ...gitCommitEndpoints('main')
    })

    await expect(
      commitChanges(
        '1',
        REPO,
        'main',
        ONE_KEY_LAYOUT,
        EDITED_KEYMAP,
        null,
        null,
        'stale-sha'
      )
    ).rejects.toMatchObject({
      name: 'StaleRepoBase',
      errors: ['Branch changed on GitHub — reload']
    })

    expect(findRequest(request, 'POST', `/repos/${REPO}/git/trees`)).toBeUndefined()
    expect(
      requestOptions(request).filter(opts => contentsPath(requestUrl(opts)) !== null)
    ).toHaveLength(0)
  })

  it('pins commit contents reads to the head sha and rethrows PATCH 422', async () => {
    const request = mockGithub({
      config: LISTING_NO_TEMPLATE,
      [KEYMAP_PATH]: ORIGINAL_SOURCE,
      ...gitCommitEndpoints('main', {
        [`PATCH /repos/${REPO}/git/refs/heads/main`]: () => {
          throw Object.assign(new Error('GitHub API 422'), {
            response: { status: 422, data: 'Update is not a fast forward' }
          })
        }
      })
    })

    await expect(
      commitChanges(
        '1',
        REPO,
        'main',
        ONE_KEY_LAYOUT,
        EDITED_KEYMAP,
        null,
        null,
        CURRENT_COMMIT_SHA
      )
    ).rejects.toMatchObject({ response: { status: 422 } })

    const contentReads = requestOptions(request).filter(
      opts => contentsPath(requestUrl(opts)) !== null
    )
    expect(contentReads.length).toBeGreaterThan(0)
    for (const opts of contentReads) {
      expect(opts.params).toEqual({ ref: CURRENT_COMMIT_SHA })
    }
  })
})
