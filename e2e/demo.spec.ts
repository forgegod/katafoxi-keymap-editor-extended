import { expect, type Page, test } from '@playwright/test'
import { editKey, openSource, pickHostCatalogGlyph, readDraftCount, reloadAndResolveUnpublishedDraft } from './helpers'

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
    await expect(page.locator('.chrome-lane').getByText('Browser only')).toBeVisible()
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
      await chooseDemo(page, 'Corne Choc Pro BT')
      const trigger = page.getByTestId('source-menu-trigger')
      await trigger.click()

      const popup = page.getByRole('dialog', { name: /^Start with layout:/ })
      const hardware = popup.getByRole('region', { name: 'Hardware options' })
      await expect(hardware).toBeVisible()
      expect(await hardware.getByRole('button').evaluateAll(buttons => buttons.every(button =>
        button.clientWidth >= 24 && button.clientHeight >= 24))).toBe(true)
      await hardware.getByRole('button', { name: '5-col' }).click()
      await expect(hardware.getByRole('button', { name: '5-col' })).toHaveAttribute('aria-pressed', 'true')
      expect(await popup.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1)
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

  test('previews two, left and no encoders without closing Start or disabling independent displays', async ({ page }) => {
    await skipCoachAndGoto(page)
    await chooseDemo(page, 'Sofle Choc Pro BT')
    const trigger = page.getByTestId('source-menu-trigger')
    await trigger.click()
    const hardware = page.getByRole('region', { name: 'Hardware options' })
    const cards = page.locator('.encoder-bar .sensor-card')
    await expect(cards).toHaveCount(2)
    await expect(hardware.getByRole('button', { name: 'Left + Right' })).toHaveAttribute('aria-pressed', 'true')
    const left = hardware.getByRole('button', { name: 'Left only' })
    await left.press('Space')
    await expect(cards).toHaveCount(1)
    await expect(cards.locator('h3')).toHaveText('LEFT_ENCODER')
    await expect(left).toBeFocused()
    await expect(left).toHaveAttribute('aria-pressed', 'true')
    await hardware.getByRole('button', { name: 'None', exact: true }).click()
    await expect(cards).toHaveCount(0)
    await expect(hardware.getByRole('button', { name: 'On', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.keyboard-canvas .display-slot-overlay')).toHaveCount(2)
    await expect(trigger).toHaveAccessibleName('Start with layout: Sofle Choc Pro BT')
    await expect(trigger).toContainText('Start · Sofle Choc Pro BT')
  })

  test('switches Corne shared slots between displays and encoders in both directions', async ({ page }) => {
    await skipCoachAndGoto(page)
    await chooseDemo(page, 'Corne Choc Pro BT')
    await page.getByTestId('source-menu-trigger').click()
    const hardware = page.getByRole('region', { name: 'Hardware options' })
    const status = hardware.getByRole('status')
    const cards = page.locator('.encoder-bar .sensor-card')
    const screens = page.locator('.keyboard-canvas .display-slot-overlay')
    const keys = page.locator('.keyboard-canvas .key')
    await expect(screens).toHaveCount(2)
    await expect(cards).toHaveCount(0)

    await hardware.getByRole('button', { name: 'Left + Right' }).click()
    await expect(hardware.getByRole('button', { name: 'Off' })).toHaveAttribute('aria-pressed', 'true')
    await expect(status).toContainText('Displays are off')
    await expect(screens).toHaveCount(0)
    await expect(cards).toHaveCount(2)
    await expect(keys).toHaveCount(46)

    await hardware.getByRole('button', { name: 'On', exact: true }).press('Enter')
    await expect(hardware.getByRole('button', { name: 'None', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(status).toContainText('Encoders are off')
    await expect(screens).toHaveCount(2)
    await expect(cards).toHaveCount(0)
    await expect(keys).toHaveCount(42)
  })

  test('restores a five-column edit and all four inner keys with displays off', async ({ page }) => {
    await skipCoachAndGoto(page)
    await chooseDemo(page, 'Corne Choc Pro BT')
    const trigger = page.getByTestId('source-menu-trigger')
    const hardware = page.getByRole('region', { name: 'Hardware options' })
    const keys = page.locator('.keyboard-canvas .key')
    const screens = page.locator('.keyboard-canvas .display-slot-overlay')
    const inner = keys.getByRole('button', { name: '&kp C_MUTE, layer 0', exact: true })
    await trigger.click()
    await expect(keys).toHaveCount(42)
    await expect(hardware.getByRole('button', { name: '6-col' })).toHaveAttribute('aria-pressed', 'true')
    await hardware.getByRole('button', { name: '5-col' }).click()
    await expect(keys).toHaveCount(36)
    await expect(screens).toHaveCount(2)
    await expect(inner).toHaveCount(0)
    await hardware.getByRole('button', { name: 'Off' }).click()
    await expect(screens).toHaveCount(0)
    await expect(keys).toHaveCount(40)
    await expect(inner).toBeVisible()
    await trigger.click()
    await editKey(page, keys.getByRole('button', { name: '&kp E, layer 0', exact: true }), NEW_KEYCODE)
    await expect.poll(() => readDraftCount(page)).toBe(1)
    await reloadAndResolveUnpublishedDraft(page, true)
    await expect(keys).toHaveCount(40)
    await expect(keys.getByRole('button', { name: `&kp ${NEW_KEYCODE}, layer 0` })).toBeVisible()
    await expect(page.locator('.save-notice.warning')).toHaveCount(0)
    await trigger.click()
    await expect(hardware.getByRole('button', { name: '5-col' })).toHaveAttribute('aria-pressed', 'true')
    await expect(hardware.getByRole('button', { name: 'Off' })).toHaveAttribute('aria-pressed', 'true')
    const status = hardware.getByRole('status')
    await expect(status).toContainText('Discard changes to switch hardware options')
    await expect(hardware.locator('button:enabled')).toHaveCount(0)

    await trigger.click()
    page.once('dialog', dialog => dialog.accept())
    await page.getByRole('button', { name: 'Discard changes', exact: true }).click()
    await expect.poll(() => readDraftCount(page)).toBe(0)
    await expect(keys.getByRole('button', { name: '&kp E, layer 0', exact: true })).toBeVisible()
    await trigger.click()
    await expect(status).not.toContainText('Discard changes')
    await expect(hardware.locator('button:disabled')).toHaveCount(0)
    await expect(hardware.getByRole('button', { name: '5-col' })).toHaveAttribute('aria-pressed', 'true')
    await hardware.getByRole('button', { name: '6-col' }).click()
    await expect(keys).toHaveCount(46)
  })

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
    await expect(page.getByRole('button', { name: 'Discard changes', exact: true })).toBeEnabled()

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

    await pickHostCatalogGlyph(page, layer0, HOST_GLYPH_LABEL)
    await expect(key.locator('.keycap')).toContainText(HOST_GLYPH)

    await chooseDemo(page, 'Corne')
    await expect(page.locator(CORNE_E)).toBeVisible()

    await chooseDemo(page, 'Lark')
    await expect(page.locator(LARK_E).locator('.keycap')).toContainText(HOST_GLYPH)
  })
})
