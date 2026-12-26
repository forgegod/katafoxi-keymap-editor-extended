import { expect, type Page, test } from '@playwright/test'
import fs from 'node:fs'
import { editKey, openSource, readDraftCount, reloadAndResolveUnpublishedDraft } from './helpers'
import {
  copyLarkFixture,
  preambleBeforeKeymap,
  tempKeymapPath
} from './lark-temp'

const ESC_KEY = '.key[data-label="1,0"]'
const E_KEY = '.key[data-label="2,3"]'
const NEW_KEYCODE = 'F13'
const ORIGINAL_BIND = '&kp ESC'
const EDITED_BIND = `&kp ${NEW_KEYCODE}`
const LAYER2_ORIGINAL_BIND = '&kp F8'
const LAYER0_E_BIND = '&kp E'

function zmkConfigRoot() {
  const dir = process.env.E2E_ZMK_CONFIG
  if (!dir) throw new Error('E2E_ZMK_CONFIG is not set')
  return dir
}

function readTempKeymap() {
  return fs.readFileSync(tempKeymapPath(zmkConfigRoot()), 'utf8')
}

async function openLocalEditor(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('coachTourDone', '1')
  })
  await page.goto('/')
  await openSource(page, 'Local')
  const trigger = page.getByTestId('source-menu-trigger')
  await expect(trigger).toHaveAccessibleName('Local files')
  await expect(
    page.locator(ESC_KEY).getByRole('button', { name: '&kp ESC, layer 0' })
  ).toBeVisible()
  const popover = page.getByRole('dialog', { name: 'Local files' })
  if (await popover.isVisible()) {
    await trigger.click()
  }
  await expect(popover).toBeHidden()
}

async function expandLayers(page: Page) {
  const unfold = page.getByRole('button', { name: 'Unfold table & actions' })
  if (await unfold.isVisible()) await unfold.press('Enter')
  await expect(page.getByRole('region', { name: 'Layer actions & rules' })).toBeVisible()
}

async function waitForPersistedDraft(page: Page) {
  await expect.poll(() => readDraftCount(page)).toBeGreaterThan(0)
}

async function applyEscToF13(page: Page) {
  await editKey(
    page,
    page.locator(ESC_KEY).getByRole('button', { name: '&kp ESC, layer 0' }),
    NEW_KEYCODE
  )
}

function layerSlice(source: string, start: string, end: string) {
  return source.slice(source.indexOf(start), source.indexOf(end))
}

test.describe.configure({ mode: 'serial' })

test.describe('local adapter smoke', () => {
  test.beforeEach(() => {
    copyLarkFixture(zmkConfigRoot())
  })

  test.afterAll(() => {
    const dir = process.env.E2E_ZMK_CONFIG
    if (dir) fs.rmSync(dir, { recursive: true, force: true })
  })

  test('Write files splices a binding and keeps the .keymap preamble', async ({
    page
  }) => {
    const original = readTempKeymap()
    const originalPreamble = preambleBeforeKeymap(original)
    expect(original).toContain(ORIGINAL_BIND)
    expect(original).not.toContain(EDITED_BIND)

    await openLocalEditor(page)
    await applyEscToF13(page)

    const write = page.getByRole('button', { name: 'Write files' })
    await expect(write).toBeEnabled()
    await write.click()

    await expect(page.getByTitle('Up to date with disk')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Write files' })).toBeDisabled()

    const written = readTempKeymap()
    expect(preambleBeforeKeymap(written)).toBe(originalPreamble)
    const layer0 = layerSlice(written, 'layer_0', 'layer_1')
    expect(layer0).toContain(EDITED_BIND)
    expect(layer0).not.toContain(ORIGINAL_BIND)
  })

  test('composed row edit writes layer_2 and leaves layer_0 unchanged', async ({
    page
  }) => {
    const original = readTempKeymap()
    const originalLayer0 = layerSlice(original, 'layer_0', 'layer_1')
    const originalLayer2 = layerSlice(original, 'layer_2', 'layer_3')
    expect(originalLayer2).toContain(LAYER2_ORIGINAL_BIND)
    expect(originalLayer2).not.toContain(EDITED_BIND)
    expect(originalLayer0).toContain(LAYER0_E_BIND)
    expect(originalLayer0).not.toContain(EDITED_BIND)

    await openLocalEditor(page)

    const key = page.locator(E_KEY)
    const layer2Row = key.getByRole('button', { name: `${LAYER2_ORIGINAL_BIND}, layer 2` })
    await expect(layer2Row).toBeVisible()
    await editKey(page, layer2Row, NEW_KEYCODE)

    const write = page.getByRole('button', { name: 'Write files' })
    await expect(write).toBeEnabled()
    await write.click()

    await expect(page.getByTitle('Up to date with disk')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Write files' })).toBeDisabled()

    const written = readTempKeymap()
    const layer0 = layerSlice(written, 'layer_0', 'layer_1')
    const layer2 = layerSlice(written, 'layer_2', 'layer_3')
    expect(layer2).toContain(EDITED_BIND)
    expect(layer2).not.toContain(LAYER2_ORIGINAL_BIND)
    expect(layer0).toContain(LAYER0_E_BIND)
    expect(layer0).not.toContain(EDITED_BIND)
  })

  test('reload prompts to restore an unpublished IndexedDB draft', async ({
    page
  }) => {
    const originalPreamble = preambleBeforeKeymap(readTempKeymap())

    await openLocalEditor(page)
    await applyEscToF13(page)
    await expect(page.getByRole('button', { name: 'Write files' })).toBeEnabled()

    await waitForPersistedDraft(page)

    await reloadAndResolveUnpublishedDraft(page, false)
    await expect(
      page.locator(ESC_KEY).getByRole('button', { name: `${ORIGINAL_BIND}, layer 0` })
    ).toBeVisible()
    await expect(page.getByRole('button', { name: 'Write files' })).toBeDisabled()
    await expect.poll(() => readDraftCount(page)).toBe(0)

    expect(preambleBeforeKeymap(readTempKeymap())).toBe(originalPreamble)
    expect(readTempKeymap()).toContain(ORIGINAL_BIND)
    expect(readTempKeymap()).not.toContain(EDITED_BIND)
  })

  test('decode card host level edit updates the keycap and survives reload', async ({
    page
  }) => {
    // Pick α from the collapsed Greek shelf (stable catalog path for ru).
    const hostGlyph = 'α'
    const glyphLabel = 'α Greek_alpha'

    await openLocalEditor(page)

    const key = page.locator(E_KEY)
    const layer0Row = key.getByRole('button', { name: `${LAYER0_E_BIND}, layer 0` })
    await expect(layer0Row).toBeVisible()
    await expect(key.locator('.keycap')).not.toContainText(hostGlyph)

    await expandLayers(page)
    const addLanguage = page.getByRole('button', { name: 'Computer language' })
    await expect(addLanguage).toBeVisible()
    await addLanguage.click()
    await page.getByRole('option', { name: 'Russian' }).click()
    await expect(page.getByRole('button', { name: /Profile Russian/ })).toBeVisible()

    // Alt+click is the only host-edit entry; then arm the open Russian column
    // so the keycap repaints immediately.
    await layer0Row.click({ modifiers: ['Alt'] })
    const decodeDialog = page.getByRole('dialog', { name: /Legend decode/ })
    await expect(decodeDialog).toBeVisible()
    await decodeDialog.getByRole('button', { name: 'Edit Russian tap' }).click()
    const catalog = page.getByRole('dialog', { name: 'Host symbol catalog' })
    await expect(catalog).toBeVisible()
    await expect(
      catalog.getByRole('button', { name: glyphLabel, exact: true })
    ).toHaveCount(0)

    const greekShelf = catalog.locator('[data-shelf="greek"]')
    await greekShelf.getByRole('button', { name: 'Greek' }).click()
    await expect(greekShelf).toHaveAttribute('data-open', 'true')
    await catalog.getByRole('button', { name: glyphLabel, exact: true }).click()
    // Catalog stays open after a pick so shelf expand state survives the next assignment.
    await expect(catalog).toBeVisible()
    await expect(greekShelf).toHaveAttribute('data-open', 'true')

    await expect(page.getByRole('status').filter({ hasText: 'Created copy' })).toBeVisible()
    await expect(key.locator('.keycap')).toContainText(hostGlyph)

    await page.reload()
    await expect(page.getByTestId('source-menu-trigger')).toHaveAccessibleName('Local files')
    await expect(page.locator(E_KEY)).toBeVisible()
    await expect(page.locator(E_KEY).locator('.keycap')).toContainText(hostGlyph)
  })
})
