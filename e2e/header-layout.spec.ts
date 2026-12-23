import { expect, test } from '@playwright/test'

const viewports = [
  { width: 360, height: 640 },
  { width: 390, height: 844 },
  { width: 412, height: 915 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1600, height: 1000 }
]

for (const viewport of viewports) {
  test.describe(`Header at ${viewport.width}×${viewport.height}`, () => {
    test.use({ viewport })

    for (const draft of ['clean', 'dirty']) {
      test(`fits the viewport with a ${draft} Start draft`, async ({ page }) => {
        await page.addInitScript(() => localStorage.setItem('coachTourDone', '1'))
        await page.goto('/')

        const header = page.locator('.app-top')
        const start = header.getByTestId('source-menu-trigger')
        await expect(start).toHaveAccessibleName(/^Start with layout:/)
        await expect(start).toBeVisible()
        for (const name of ['Macros', 'Behaviors', 'Displays', 'Undo', 'Redo']) {
          await expect(header.getByRole('button', { name, exact: true })).toBeVisible()
        }

        const discardDraft = header.getByRole('button', { name: 'Discard draft', exact: true })
        if (draft === 'dirty') {
          await page.getByRole('button', { name: '&kp E, layer 0', exact: true }).click()
          // Keep the pointer clear of the legend when the draft controls shift the header.
          await page.mouse.move(0, 0)
          const dialog = page.getByRole('dialog', { name: 'Edit key' })
          await dialog.getByPlaceholder('Filter values…').fill('F13')
          await dialog.getByRole('button', { name: 'F13', exact: true }).press('Space')
          await dialog.getByRole('button', { name: 'Apply' }).press('Enter')
          await expect(dialog).toBeHidden()
          await expect(discardDraft).toBeEnabled()
          await expect(header.locator('.publish-status')).toHaveText('Changed')
        } else {
          await expect(discardDraft).toBeHidden()
        }

        const corner = header.locator('.chrome-corner')
        const cornerControls = [
          corner.getByRole('button', { name: 'Replay the short intro tour' }),
          corner.getByRole('button', { name: /^Color theme:/ }),
          corner.getByRole('link', { name: /on GitHub$/ })
        ]
        for (const control of cornerControls) await expect(control).toBeVisible()

        await page.evaluate(() => document.fonts.ready)
        await expect.poll(() => header.evaluate(el => {
          const tolerance = 1
          const problems: string[] = []
          const controls = Array.from(el.querySelectorAll('button, a[href], [role="button"]'))
            .filter(control => control.checkVisibility({ visibilityProperty: true }))
            .map(control => ({
              name: control.getAttribute('aria-label') || control.textContent?.trim() || control.tagName,
              rect: control.getBoundingClientRect()
            }))
            .filter(({ rect }) => rect.width > 0 && rect.height > 0)

          for (const [index, { name, rect }] of controls.entries()) {
            if (rect.left < 0 || rect.right > innerWidth) {
              problems.push(`${name} extends outside the viewport (${rect.left} to ${rect.right})`)
            }
            for (const other of controls.slice(index + 1)) {
              const overlapWidth = Math.min(rect.right, other.rect.right) - Math.max(rect.left, other.rect.left)
              const overlapHeight = Math.min(rect.bottom, other.rect.bottom) - Math.max(rect.top, other.rect.top)
              if (overlapWidth > tolerance && overlapHeight > tolerance) {
                problems.push(`${name} overlaps ${other.name} by ${overlapWidth}×${overlapHeight}px`)
              }
            }
          }

          const { scrollWidth } = document.documentElement
          if (scrollWidth > innerWidth + tolerance) {
            problems.push(`Document scroll width ${scrollWidth} exceeds viewport width ${innerWidth}`)
          }
          return problems
        })).toEqual([])

        for (const control of cornerControls) {
          await expect.poll(() => control.evaluate(el => {
            const { x, y, width, height } = el.getBoundingClientRect()
            return el.contains(document.elementFromPoint(x + width / 2, y + height / 2))
          }), { message: `${control} receives pointer events at its center` }).toBe(true)
        }

        const { top, topInset, right, viewportWidth } = await corner.evaluate(el => {
          const { top, right } = el.getBoundingClientRect()
          const headerTop = el.parentElement!.getBoundingClientRect().top
          return { top, topInset: top - headerTop, right, viewportWidth: innerWidth }
        })
        expect(right).toBeGreaterThanOrEqual(viewportWidth - 24)
        expect(topInset).toBeGreaterThanOrEqual(4)
        expect(topInset).toBeLessThanOrEqual(24)

        if (viewport.width > 768) {
          const pipelinesTop = await header.locator('.chrome-pipelines').evaluate(el =>
            el.getBoundingClientRect().top
          )
          expect(Math.abs(top - pipelinesTop)).toBeLessThanOrEqual(2)
        }
      })
    }
  })
}
