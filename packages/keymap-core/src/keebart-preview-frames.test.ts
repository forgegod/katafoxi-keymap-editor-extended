import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import dataset from '../data/display-preview-frames-keebart.json' with { type: 'json' }
import {
  KEEBART_PREVIEW_HEIGHT,
  KEEBART_PREVIEW_WIDTH,
  decodeKeebartFramePixels,
  getKeebartPresetPreviewFrames,
  listKeebartPreviewPresetIds
} from './keebart-preview-frames.js'

const modes = {
  keebart_horizon: 'events',
  famyliar: 'balanced',
  forest_friends: 'balanced',
  frog_pond: 'balanced',
  keebart_worldwave: 'always',
  keebart_worldwave_crab: 'always',
  rolling: 'balanced',
  unix: 'balanced',
  vim: 'balanced',
  z16068: 'balanced'
}

describe('offline paired previews', () => {
  it('rejects altered local licenses and credits before compiling any renderer', () => {
    const root = mkdtempSync(join(tmpdir(), 'preview-notices-'))
    const script = fileURLToPath(new URL('../../../scripts/render-keebart-previews.mjs', import.meta.url))
    const sdk = dataset.sdk.repository
    try {
      for (const [path, text] of Object.entries(dataset.notices)) {
        mkdirSync(dirname(join(root, path)), { recursive: true })
        writeFileSync(join(root, path), text)
      }
      for (const [path, text] of Object.entries(dataset.notices)) {
        writeFileSync(join(root, path), text + '\nChanged attribution')
        const result = spawnSync(process.execPath, [
          script, '--sdk-dir', join(root, sdk), '--presets-dir', root
        ], { encoding: 'utf8' })
        expect(result.status).toBe(1)
        expect(result.stderr, path).toContain(`${path.replace(sdk + '/', '')} does not match`)
        writeFileSync(join(root, path), text)
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('looks up each listed pair and its playback metadata by exact ID', () => {
    expect(listKeebartPreviewPresetIds()).toEqual(Object.keys(modes))
    for (const preset of dataset.presets) {
      expect(getKeebartPresetPreviewFrames(preset.id)).toMatchObject({
        ...preset, width: 68, height: 160
      })
    }
    for (const id of ['', 'missing', 'VIM', 'constructor', '__proto__']) {
      expect(getKeebartPresetPreviewFrames(id)).toBeNull()
    }
  })

  it('bundles ten timed sequences from the pinned renderers within 250 KiB', () => {
    const file = new URL('../data/display-preview-frames-keebart.json', import.meta.url)
    expect(statSync(file).size).toBeLessThan(250 * 1024)
    expect(dataset.width).toBe(68)
    expect(dataset.height).toBe(160)
    expect(dataset.sdk.pinnedRef).toBe('cd98db39164f61fb94646432bb9293331dce58db')
    expect(dataset.presets.map(preset => preset.id)).toEqual(Object.keys(modes))
    for (const [id, mode] of Object.entries(modes)) {
      const preset = dataset.presets.find(p => p.id === id)!
      expect(preset.pinnedRef).toBe(id === 'keebart_horizon'
        ? dataset.sdk.pinnedRef
        : '699909b08b70ac8bfe2d445a198482fd2893961f')
      expect(preset.animationMode).toBe(mode)
      expect(preset.frameDurationMs).toBeGreaterThan(0)
      expect(preset.left).not.toEqual(preset.right)
      for (const side of [preset.left, preset.right]) {
        expect(side).toHaveLength(mode === 'events' ? 2 : 6)
        expect(new Set(side).size, id).toBeGreaterThan(1)
        for (const frame of side) expect(atob(frame)).toHaveLength(1360)
      }
    }
  })
})

describe('decodeKeebartFramePixels', () => {
  it('decodes every half to a non-blank 68 × 160 binary image', () => {
    expect(KEEBART_PREVIEW_WIDTH).toBe(68)
    expect(KEEBART_PREVIEW_HEIGHT).toBe(160)
    for (const id of listKeebartPreviewPresetIds()) {
      const { left, right } = getKeebartPresetPreviewFrames(id)!
      for (const frame of [...left, ...right]) {
        const pixels = decodeKeebartFramePixels(frame)
        expect(pixels).toBeInstanceOf(Uint8Array)
        expect(pixels).toHaveLength(68 * 160)
        expect(new Set(pixels), id).toEqual(new Set([0, 1]))
        const ink = pixels.reduce((sum, bit) => sum + bit, 0)
        expect(ink, id).toBeGreaterThan(100)
        expect(pixels.length - ink, id).toBeGreaterThan(100)
      }
    }
  })

  it('reads low bits first across the shared byte between two rows', () => {
    const bytes = Buffer.alloc(1360)
    bytes[0] = 0x01
    bytes[8] = 0x38
    const frame = bytes.toString('base64')
    const expected = new Uint8Array(68 * 160)
    for (const index of [0, 67, 68, 69]) expected[index] = 1
    expect(decodeKeebartFramePixels(frame)).toEqual(expected)
  })

  it.each([
    { inverted: true, rotate180: false },
    { inverted: false, rotate180: true },
    { inverted: true, rotate180: true }
  ])('restores pixels after two passes with %o', options => {
    const frame = getKeebartPresetPreviewFrames('vim')!.right[0]
    const original = decodeKeebartFramePixels(frame)
    const expected = original.slice()
    if (options.rotate180) expected.reverse()
    if (options.inverted) {
      for (let i = 0; i < expected.length; i++) expected[i] = 1 - expected[i]
    }

    const transformed = decodeKeebartFramePixels(frame, options)
    expect(transformed).toEqual(expected)
    const repacked = Buffer.alloc(1360)
    transformed.forEach((value, i) => { repacked[Math.floor(i / 8)] |= value << (i % 8) })
    expect(decodeKeebartFramePixels(repacked.toString('base64'), options)).toEqual(original)
  })

  it('rejects invalid base64 and incorrectly sized frames', () => {
    expect(() => decodeKeebartFramePixels('??')).toThrow()
    for (const size of [0, 1359, 1361]) {
      expect(() => decodeKeebartFramePixels(Buffer.alloc(size).toString('base64'))).toThrow(RangeError)
    }
  })
})
