import { expect, type Locator, type Page } from '@playwright/test'

/** Skip the first-visit coach and open the editor. */
export async function skipCoachAndOpenEditor(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('coachTourDone', '1')
  })
  await page.goto('/')
  await expect(page.getByTestId('source-menu-trigger')).toBeVisible()
}

/** Open the source menu and select a keymap source radio (Demo, Local, …). */
export async function openSource(page: Page, name: string) {
  const trigger = page.getByTestId('source-menu-trigger')
  await expect(trigger).toBeVisible()
  await trigger.click()
  const radio = page.getByRole('radio', { name })
  await expect(radio).toBeVisible()
  await radio.click()
  await expect(radio).toHaveAttribute('aria-checked', 'true')
}

/** Click a layer-row control and apply a keycode in the Edit key dialog. */
export async function editKey(page: Page, key: Locator, code: string) {
  await key.click()
  const dialog = page.getByRole('dialog', { name: 'Edit key' })
  await expect(dialog).toBeVisible()
  await dialog.getByPlaceholder('Filter values…').fill(code)
  await dialog.getByRole('button', { name: code }).first().click()
  await dialog.getByRole('button', { name: 'Apply' }).click()
  await expect(dialog).toBeHidden()
}

/** Apply a host-only edit to prepare a custom profile for OS downloads. */
export async function pickHostCatalogGlyph(
  page: Page,
  keyRow: Locator,
  glyphName: string,
  shelf: { id: string; button: string } = { id: 'greek', button: 'Greek' }
) {
  await keyRow.click()
  const dialog = page.getByRole('dialog', { name: 'Edit key' })
  await dialog.getByRole('tab', { name: /^OS Characters/ }).click()
  await dialog.getByRole('button', { name: /^Edit English tap/ }).click()
  const catalog = dialog.getByRole('region', { name: 'Host symbol catalog' })
  await expect(catalog).toBeVisible()
  const shelfRoot = catalog.locator(`[data-shelf="${shelf.id}"]`)
  await shelfRoot.getByRole('button', { name: shelf.button }).click()
  await expect(shelfRoot).toHaveAttribute('data-open', 'true')
  await catalog.getByRole('button', { name: glyphName, exact: true }).click()
  await dialog.getByRole('button', { name: /^Apply/ }).click()
  await expect(dialog).toBeHidden()
}

/** Click a control that starts a browser download and wait for the event. */
export async function clickAndDownload(page: Page, control: Locator) {
  const pending = page.waitForEvent('download')
  await control.click()
  return pending
}

/** Reload after a real edit/gesture, accepting leave before resolving recovery. */
export async function reloadAndResolveUnpublishedDraft(page: Page, restore: boolean) {
  const dialogs = page.waitForEvent('dialog').then(async leave => {
    expect(leave.type()).toBe('beforeunload')
    const recovery = page.waitForEvent('dialog')
    await leave.accept()
    const draft = await recovery
    expect(draft.type()).toBe('confirm')
    expect(draft.message()).toMatch(/^An unpublished draft was saved in this browser/)
    if (restore) await draft.accept()
    else await draft.dismiss()
  })
  await Promise.all([dialogs, page.reload()])
}

/** Count unpublished keymap drafts in IndexedDB (`keymap-editor-drafts`). */
export async function readDraftCount(page: Page): Promise<number> {
  return page.evaluate(() => {
    return new Promise<number>((resolve, reject) => {
      const request = indexedDB.open('keymap-editor-drafts')
      request.onerror = () => reject(request.error ?? new Error('IDB open failed'))
      request.onsuccess = () => {
        const db = request.result
        if (!db.objectStoreNames.contains('drafts')) {
          db.close()
          resolve(0)
          return
        }
        const tx = db.transaction('drafts', 'readonly')
        const count = tx.objectStore('drafts').count()
        count.onsuccess = () => {
          db.close()
          resolve(count.result)
        }
        count.onerror = () => {
          db.close()
          reject(count.error ?? new Error('IDB count failed'))
        }
      }
    })
  })
}

export async function openInspector(page: Page, name: 'Macros' | 'Behaviors' | 'Combos') {
  await page.getByRole('button', { name: 'Inspector', exact: true }).click()
  await page.getByRole('tab', { name, exact: true }).click()
}

/** In-flow editors follow their trigger and precede the next sequence row. */
export async function checkInlineOrder(panel: Locator, next: string) {
  const picker = panel.locator('.picker')
  expect(await picker.evaluate(el => {
    const row = el.closest('[data-row]')!
    const trigger = row.querySelector('.edit-row')!
    return trigger.getAttribute('aria-controls') === el.parentElement?.id &&
      !!(trigger.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) &&
      !!(el.compareDocumentPosition(row.nextElementSibling!) & Node.DOCUMENT_POSITION_FOLLOWING)
  })).toBe(true)
  await expect(picker.locator('select')).toBeFocused()
  await panel.page().keyboard.press('Tab')
  await expect(picker.getByLabel('Binding with arguments')).toBeFocused()
  await panel.page().keyboard.press('Tab')
  await expect(picker.getByRole('button', { name: 'Cancel element' })).toBeFocused()
  await panel.page().keyboard.press('Escape')
  await expect(panel.locator('.edit-row').first()).toBeFocused()
  await panel.page().keyboard.press('Tab')
  await expect(panel.getByRole('button', { name: next, exact: true })).toBeFocused()
}
