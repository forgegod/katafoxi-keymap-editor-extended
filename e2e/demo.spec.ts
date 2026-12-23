import { expect, type Page, test } from '@playwright/test'
import { editKey, openSource, readDraftCount, reloadAndResolveUnpublishedDraft } from './helpers'

const CORNE_E = '.key[data-label="E"]'
const LARK_E = '.key[data-label="2,3"]'
const NEW_KEYCODE = 'F13'
const HOST_GLYPH = 'α'
const HOST_GLYPH_LABEL = 'α Greek_alpha'

async function skipCoachAndGoto(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('coachTourDone', '1')
  })
  await page.goto('/')
  await expect(page.getByTestId('source-menu-trigger')).toHaveAccessibleName(
    'Start with layout: Corne'
  )
}

async function chooseDemo(page: Page, name: string) {
  await openSource(page, 'Start')
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  await page.getByRole('option', { name: new RegExp(`^${escapedName} layout\\b`) }).click()
  await expect(page.getByTestId('source-menu-trigger')).toHaveAccessibleName(
    `Start with layout: ${name}`
  )
}

test.describe('Demo source', () => {
  test('fresh visit loads the catalog default and can close the coach tour', async ({
    page
  }) => {
    await page.goto('/')
    await expect(page.getByTestId('source-menu-trigger')).toHaveAccessibleName(
      'Start with layout: Corne'
    )
    await expect(page.getByText('Start — not saved to a repo')).toBeVisible()
    const tour = page.getByRole('dialog', { name: 'Edit a key' })
    await expect(tour).toBeVisible()
    await tour.getByRole('button', { name: 'Skip' }).click()
    await expect(tour).toBeHidden()
  })

  for (const viewport of [{ width: 412, height: 915 }, { width: 360, height: 640 }]) {
    test(`keeps the Start picker scrollable at ${viewport.width}×${viewport.height}`, async ({
      page
    }) => {
      await page.setViewportSize(viewport)
      await skipCoachAndGoto(page)
      const trigger = page.getByTestId('source-menu-trigger')
      await trigger.click()

      const popup = page.getByRole('dialog', { name: /^Start with layout:/ })
      const sweep = popup.getByRole('option', { name: /^Sweep layout\b/ })
      const newLayout = popup.getByRole('link', { name: 'Create a physical layout in Shield Wizard' })
      await expect(sweep).toBeVisible()
      await expect.poll(() => popup.evaluate(element => {
        const { left, top, right, bottom } = element.getBoundingClientRect()
        return Math.max(-left, -top, right - window.innerWidth, bottom - window.innerHeight)
      })).toBeLessThanOrEqual(1)

      for (const card of [sweep, newLayout]) {
        await card.scrollIntoViewIfNeeded()
        await expect(card).toBeInViewport({ ratio: 1 })
        expect(await card.evaluate(element => {
          const { left, top, width, height } = element.getBoundingClientRect()
          return element.contains(document.elementFromPoint(left + width / 2, top + height / 2))
        })).toBe(true)
      }

      expect(await popup.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
      expect(await page.evaluate(() =>
        document.documentElement.scrollWidth - window.innerWidth
      )).toBeLessThanOrEqual(1)

      if (viewport.width === 412) {
        await sweep.click()
        await expect(popup).toBeHidden()
        await expect(trigger).toHaveAccessibleName('Start with layout: Sweep')
        await expect(page.locator('.keyboard-canvas .key')).toHaveCount(34)
      }
    })
  }

  test('applies Key.css so keys are positioned absolutely', async ({ page }) => {
    await skipCoachAndGoto(page)
    const key = page.locator('.keyboard-canvas .key').first()
    await expect(key).toBeVisible()
    await expect
      .poll(() => key.evaluate(el => getComputedStyle(el).position))
      .toBe('absolute')
  })

  test('native beforeunload dismissal keeps a real edit; acceptance closes the page', async ({
    page
  }) => {
    await skipCoachAndGoto(page)
    const eKey = page.locator(CORNE_E)
    await editKey(
      page,
      eKey.getByRole('button', { name: '&kp E, layer 0' }),
      NEW_KEYCODE
    )
    const editedRow = eKey.getByRole('button', { name: `&kp ${NEW_KEYCODE}, layer 0` })
    await expect(editedRow).toBeVisible()
    // A recovery copy must not count as publication or disarm the warning.
    await expect.poll(() => readDraftCount(page)).toBeGreaterThan(0)

    const [stay] = await Promise.all([
      page.waitForEvent('dialog', { timeout: 5_000 }),
      page.close({ runBeforeUnload: true })
    ])
    expect(stay.type()).toBe('beforeunload')
    await stay.dismiss()
    expect(page.isClosed()).toBe(false)
    await expect(editedRow).toBeVisible()
    await expect(page.getByRole('button', { name: 'Discard draft', exact: true })).toBeEnabled()

    const [leave] = await Promise.all([
      page.waitForEvent('dialog', { timeout: 5_000 }),
      page.close({ runBeforeUnload: true })
    ])
    expect(leave.type()).toBe('beforeunload')
    await Promise.all([page.waitForEvent('close'), leave.accept()])
    expect(page.isClosed()).toBe(true)
  })

  test('reload restore keeps an edit; Discard then reload has no prompt', async ({
    page
  }) => {
    await skipCoachAndGoto(page)
    const eKey = page.locator(CORNE_E)
    await editKey(
      page,
      eKey.getByRole('button', { name: '&kp E, layer 0' }),
      NEW_KEYCODE
    )
    await expect(
      eKey.getByRole('button', { name: `&kp ${NEW_KEYCODE}, layer 0` })
    ).toBeVisible()
    await expect.poll(() => readDraftCount(page)).toBeGreaterThan(0)

    await reloadAndResolveUnpublishedDraft(page, true)
    await expect(
      page
        .locator(CORNE_E)
        .getByRole('button', { name: `&kp ${NEW_KEYCODE}, layer 0` })
    ).toBeVisible()

    // Reload resets user activation. Reopen/cancel the key editor to provide
    // a real gesture without changing the restored draft before leaving again.
    await eKey.getByRole('button', { name: `&kp ${NEW_KEYCODE}, layer 0` }).click()
    await page.getByRole('dialog', { name: 'Edit key' }).getByRole('button', { name: 'Cancel', exact: true }).click()
    await reloadAndResolveUnpublishedDraft(page, false)
    await expect(
      page.locator(CORNE_E).getByRole('button', { name: '&kp E, layer 0' })
    ).toBeVisible()
    await expect.poll(() => readDraftCount(page)).toBe(0)

    // A clean reload must stay prompt-free even with user activation.
    await page.getByTestId('source-menu-trigger').click()
    await page.getByTestId('source-menu-trigger').click()
    const prompts: string[] = []
    page.on('dialog', dialog => {
      prompts.push(dialog.message())
      void dialog.dismiss()
    })
    await page.reload()
    await expect(
      page.locator(CORNE_E).getByRole('button', { name: '&kp E, layer 0' })
    ).toBeVisible()
    expect(prompts).toEqual([])
  })

  test('host layout edits persist when switching demo and back', async ({
    page
  }) => {
    await skipCoachAndGoto(page)
    await chooseDemo(page, 'Lark')

    const key = page.locator(LARK_E)
    const layer0 = key.getByRole('button', { name: '&kp E, layer 0' })
    await expect(layer0).toBeVisible()
    await expect(key.locator('.keycap')).not.toContainText(HOST_GLYPH)

    await layer0.click({ modifiers: ['Alt'] })
    const decodeDialog = page.getByRole('dialog', { name: /Legend decode/ })
    await expect(decodeDialog).toBeVisible()
    await decodeDialog.getByRole('button', { name: 'Edit English tap' }).click()
    const catalog = page.getByRole('dialog', { name: 'Host symbol catalog' })
    await expect(catalog).toBeVisible()
    const greekShelf = catalog.locator('[data-shelf="greek"]')
    await greekShelf.getByRole('button', { name: 'Greek' }).click()
    await expect(greekShelf).toHaveAttribute('data-open', 'true')
    await catalog.getByRole('button', { name: HOST_GLYPH_LABEL, exact: true }).click()
    await expect(key.locator('.keycap')).toContainText(HOST_GLYPH)

    await chooseDemo(page, 'Corne')
    await expect(page.locator(CORNE_E)).toBeVisible()

    await chooseDemo(page, 'Lark')
    await expect(page.locator(LARK_E).locator('.keycap')).toContainText(HOST_GLYPH)
  })
})
