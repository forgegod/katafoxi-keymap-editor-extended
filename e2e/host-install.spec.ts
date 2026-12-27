import { expect, test, type Page } from '@playwright/test'
import { decodeKlc, parseKlc, parseKeylayout } from '../packages/keymap-core/dist/index.js'
import fs from 'node:fs'
import {
  clickAndDownload,
  pickHostCatalogGlyph,
  skipCoachAndOpenEditor
} from './helpers'

const CORNE_E = '.key[data-label="E"]'
const HOST_GLYPH_LABEL = 'α Greek_alpha'

async function openHostSheetWithUserLayout(page: Page, os: 'Linux' | 'Windows' | 'macOS') {
  await skipCoachAndOpenEditor(page)
  await pickHostCatalogGlyph(
    page,
    page.locator(CORNE_E).getByRole('button', { name: '&kp E, layer 0' }),
    HOST_GLYPH_LABEL
  )
  const label = `Install host layout on ${os}`
  await page.getByRole('button', { name: label }).click()
  const dialog = page.getByRole('dialog', { name: `Install on ${os}` })
  await expect(dialog).toBeVisible()
  return dialog
}

function xkbKeysyms(text: string): string[] {
  return [...text.matchAll(/key\s*<[^>]+>\s*\{\s*\[([^\]]*)\]/g)].flatMap(match =>
    match[1]
      .split(',')
      .map(token => token.trim())
      .filter(Boolean)
  )
}

test.describe('Host install downloads', () => {
  test('macOS downloads well-formed XML and reimports the edited key', async ({ page }) => {
    const dialog = await openHostSheetWithUserLayout(page, 'macOS')
    await expect(dialog).toContainText('~/Library/Keyboard Layouts/')
    await expect(dialog).toContainText('Log out and log back in')
    await expect(dialog).toContainText('System Settings → Keyboard → Input Sources')
    await expect(dialog).toContainText('Others')
    await expect(dialog).toContainText('ANSI')
    const download = await clickAndDownload(page, dialog.getByRole('button', { name: /^Download \.keylayout for English · .+/ }))
    expect(download.suggestedFilename()).toMatch(/^EN · .+\.keylayout$/i)
    const file = (await download.path())!
    const bytes = fs.readFileSync(file)
    const xml = bytes.toString('utf8')
    expect(xml).toMatch(/^<\?xml version="1\.1" encoding="UTF-8"\?>/)
    expect(xml).toContain('<key code="51" output="&#x0008;"/>')
    expect(xml.match(/<keyMap index=/g)).toHaveLength(7)
    // Browser DOMParser only supports XML 1.0. Validate the unmodified download with the XML 1.1 reader.
    const parsed = parseKeylayout(bytes)
    expect(parsed.name + '.keylayout').toBe(download.suggestedFilename())
    expect(parsed.layout.byZmk.get('E')?.glyphs[0]).toBe('α')
    await dialog.getByRole('button', { name: 'Close' }).click()
    const legend = page.getByRole('group', { name: 'What the OS types' })
    await legend.getByRole('button', { name: /^Profile English:/ }).click()
    await expect(legend.getByRole('menuitem', { name: /^Export/ })).toHaveCount(0)
    await legend.getByRole('menuitem', { name: 'Import layout…' }).click()
    const pane = legend.getByRole('dialog', { name: 'Import layout' })
    await pane.getByRole('textbox').fill('<keyboard><actions/></keyboard>')
    await pane.getByRole('button', { name: 'Import', exact: true }).click()
    await expect(pane.getByRole('alert')).toContainText('dead-key')
    await pane.locator('input[type=file]').setInputFiles({
      name: 'work.xkb', mimeType: 'text/plain', buffer: bytes
    })
    await expect(pane.getByRole('status')).toContainText(/Detected macOS .*work\.xkb/)
    await pane.getByRole('button', { name: 'Import', exact: true }).click()
    await expect(pane).toBeHidden()
    await expect(legend.getByRole('button', { name: /^Show .+ Option$/ })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled()
  })

  test('eight named assemblies stay reachable by keyboard at 360×640', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 })
    await skipCoachAndOpenEditor(page)
    const legend = page.getByRole('group', { name: 'What the OS types' })
    await legend.getByRole('button', { name: 'Add language', exact: true }).click()
    await legend.getByRole('option', { name: 'German', exact: true }).click()
    await legend.getByRole('button', { name: /^Pairs:/ }).press('Enter')
    const bar = legend.getByRole('group', { name: 'Saved layout pairs' })
    await expect(bar.getByLabel('Operating system')).toHaveValue('')
    await bar.getByRole('button', { name: 'Use macOS built-in layouts (EN, DE)' }).click()
    await expect(legend.getByRole('button', { name: /^Show .+ Option$/ })).toHaveCount(2)
    await expect(bar.getByLabel('Operating system')).toHaveValue('macos')
    await bar.getByRole('button', { name: 'Save layout pair' }).click()
    const modal = page.getByRole('dialog', { name: 'Edit layout assembly' })
    for (let i = 0; i < 8; i++) {
      await bar.getByRole('button', { name: /^Edit assembly/ }).last().press('Enter')
      await modal.getByLabel('Assembly label').fill(`EN + DE ${i + 1}`)
      await modal.getByLabel('Operating system').selectOption(i === 0 ? 'macos' : i % 2 ? 'linux' : 'win')
      await modal.getByRole('button', { name: i === 0 ? 'Save' : 'Save as copy', exact: true }).click()
      await expect(modal).toBeHidden()
    }
    await expect(bar).toContainText('8/8')
    for (const name of ['macOS · EN + DE 1', 'Linux · EN + DE 8']) {
      const chip = bar.getByRole('button', { name, exact: true })
      await chip.scrollIntoViewIfNeeded()
      await expect(chip).toBeInViewport({ ratio: 1 })
      await chip.press('Enter')
      await expect(chip).toHaveAttribute('aria-pressed', 'true')
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360)
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled()
  })

  test('Windows Host lane downloads and reimports a UTF-16 LE .klc without an extension', async ({
    page
  }) => {
    const dialog = await openHostSheetWithUserLayout(page, 'Windows')
    const download = await clickAndDownload(
      page,
      dialog.getByRole('button', { name: 'Download .klc' })
    )
    expect(download.suggestedFilename()).toMatch(/\.klc$/i)
    const saved = await download.path()
    expect(saved).toBeTruthy()
    const bytes = new Uint8Array(fs.readFileSync(saved!))
    expect(bytes[0]).toBe(0xff)
    expect(bytes[1]).toBe(0xfe)
    const parsed = parseKlc(decodeKlc(bytes))
    expect(parsed.kind).toBe('single')
    expect(parsed.description.length).toBeGreaterThan(0)

    await dialog.getByRole('button', { name: 'Close' }).click()
    const legend = page.getByRole('group', { name: 'What the OS types' })
    await legend.getByRole('button', { name: /^Profile English:/ }).click()
    await legend.getByRole('menuitem', { name: 'Import layout…' }).click()
    const pane = legend.getByRole('dialog', { name: 'Import layout' })
    await pane.getByLabel('Layout file').setInputFiles({
      name: 'work', mimeType: 'application/octet-stream', buffer: Buffer.from(bytes)
    })
    await expect(pane.getByRole('status')).toContainText('Detected Windows (.klc)')
    await expect(pane.getByRole('status')).toContainText('Caps Lock')
    await pane.getByRole('button', { name: 'Import', exact: true }).click()
    await expect(pane).toBeHidden()
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled()
  })

  test('Linux Host lane downloads xkb_symbols without any as a keysym', async ({
    page
  }) => {
    const dialog = await openHostSheetWithUserLayout(page, 'Linux')
    const download = await clickAndDownload(
      page,
      dialog.getByRole('button', { name: 'Download file' })
    )
    const saved = await download.path()
    expect(saved).toBeTruthy()
    const text = fs.readFileSync(saved!, 'utf8')
    const section = /xkb_symbols\s+"([^"]+)"/.exec(text)
    expect(section?.[1]).toBeTruthy()
    expect(xkbKeysyms(text).length).toBeGreaterThan(0)
    expect(xkbKeysyms(text)).not.toContain('any')
  })
})
