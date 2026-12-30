import { expect, test } from '@playwright/test'

const viewports = [
  { width: 360, height: 640 },
  { width: 390, height: 844 },
  { width: 412, height: 915 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1280, height: 720 },
  { width: 1600, height: 1000 },
  { width: 2560, height: 1080 }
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

        const tools = header.getByRole('region', { name: 'Legend tools' })
        const host = tools.getByRole('group', { name: 'What the OS types' })
        await expect(host.locator('.host-pipeline')).toBeVisible()
        await expect(host.getByRole('button', { name: /^Install host layout on / })).toHaveCount(3)
        await expect(host.locator('.legend-view')).toHaveCount(0)
        await expect(header.locator('.chrome-lane .legend-view button')).toHaveCount(2)
        await expect(host.getByRole('button', { name: 'Add language' })).toBeVisible()
        await expect(host.getByRole('button', { name: 'Highlight symbol differences' })).toBeDisabled()
        await expect(host.getByRole('button', { name: 'Stack languages' })).toHaveCount(0)
        await expect(host.getByRole('button', { name: /^Pairs:/ })).toBeVisible()
        const layer = tools.getByRole('region', { name: 'Layer', exact: true })
        await expect(layer.getByRole('button', { name: 'Layer colors' })).toBeVisible()
        await expect(layer.getByRole('button', { name: 'Manage layers & rules' })).toHaveAttribute('aria-expanded', 'false')
        expect(await header.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)

        const discardChanges = header.getByRole('button', { name: 'Discard changes', exact: true })
        if (draft === 'dirty') {
          await page.getByRole('button', { name: '&kp E, layer 0', exact: true }).click()
          // Keep the pointer clear of the legend when the draft controls shift the header.
          await page.mouse.move(0, 0)
          const dialog = page.getByRole('dialog', { name: 'Edit key' })
          await dialog.getByPlaceholder('Filter values…').fill('F13')
          await dialog.getByRole('button', { name: 'F13', exact: true }).press('Space')
          await dialog.getByRole('button', { name: 'Apply' }).press('Enter')
          await expect(dialog).toBeHidden()
          await expect(discardChanges).toBeEnabled()
          await expect(header.locator('.publish-status')).toHaveText('Changed')
        } else {
          await expect(discardChanges).toBeHidden()
        }

        const intro = page.locator('.site-intro')
        const corner = page.locator('.chrome-corner')
        const feedback = corner.getByRole('button', { name: 'Feedback', exact: true })
        const cornerControls = [
          corner.getByRole('button', { name: 'Replay the short intro tour' }),
          corner.getByRole('button', { name: /^Color theme:/ }),
          corner.getByRole('link', { name: /on GitHub$/ }),
          feedback
        ]
        for (const control of cornerControls) await expect(control).toBeVisible()

        await page.evaluate(() => document.fonts.ready)
        if (viewport.width === 1280 && viewport.height === 720) {
          const board = page.locator('.board-stack')
          await expect.poll(() => board.evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(320)
        }
        await expect.poll(() => page.locator('#app-root').evaluate(root => {
          const problems: string[] = []
          const chrome = Array.from(root.querySelectorAll('.chrome-corner, .app-top'))
          const controls = chrome.flatMap(el =>
            Array.from(el.querySelectorAll('button, a[href], [role="button"]'))
          )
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
              if (overlapWidth > 0 && overlapHeight > 0) {
                problems.push(`${name} overlaps ${other.name} by ${overlapWidth}×${overlapHeight}px`)
              }
            }
          }

          const introEl = root.querySelector('.site-intro')
          const cornerEl = root.querySelector('.chrome-corner')
          if (introEl && cornerEl) {
            const introRect = introEl.getBoundingClientRect()
            const cornerRect = cornerEl.getBoundingClientRect()
            if (introRect.right > cornerRect.left) {
              problems.push(`.site-intro (${introRect.right}) overlaps .chrome-corner (${cornerRect.left})`)
            }
          }

          const { scrollWidth } = document.documentElement
          if (scrollWidth > innerWidth) {
            problems.push(`Document scroll width ${scrollWidth} exceeds viewport width ${innerWidth}`)
          }
          return problems
        })).toEqual([])

        for (const control of cornerControls) {
          await expect.poll(() => control.evaluate(el => {
            const { x, y, width, height } = el.getBoundingClientRect()
            return width >= 24 && height >= 24 &&
              el.contains(document.elementFromPoint(x + width / 2, y + height / 2))
          }), { message: `${control} is at least 24×24 and receives pointer events at its center` }).toBe(true)
        }

        const { top, bottom, right, viewportWidth, introTop, introBottom, rootTop } = await corner.evaluate(el => {
          const rect = el.getBoundingClientRect()
          const introRect = document.querySelector('.site-intro')!.getBoundingClientRect()
          const rootRect = el.parentElement!.getBoundingClientRect()
          return {
            top: rect.top,
            bottom: rect.bottom,
            right: rect.right,
            viewportWidth: innerWidth,
            introTop: introRect.top,
            introBottom: introRect.bottom,
            rootTop: rootRect.top
          }
        })
        expect(right).toBeGreaterThanOrEqual(viewportWidth - 24)
        expect(top - rootTop).toBeGreaterThanOrEqual(4)
        expect(top - rootTop).toBeLessThanOrEqual(24)
        // Corner controls share the .site-intro row at every viewport width.
        expect(introTop).toBeLessThan(bottom)
        expect(introBottom).toBeGreaterThan(top)
        const introCenter = (introTop + introBottom) / 2
        const cornerCenter = (top + bottom) / 2
        expect(Math.abs(cornerCenter - introCenter)).toBeLessThanOrEqual(2)
        await expect(intro).toBeVisible()

        await expect(feedback.locator('svg')).toBeVisible()
        await expect(feedback.getByText('Feedback')).toBeVisible({ visible: viewport.width > 640 })
        await expect(feedback).toHaveAttribute('aria-expanded', 'false')
        if (draft === 'clean') await feedback.press('Enter')
        else await feedback.click()
        await expect(feedback).toHaveAttribute('aria-expanded', 'true')
        const panel = page.locator(`[id="${await feedback.getAttribute('aria-controls')}"]`)
        await expect(panel).toBeVisible()
        const bounds = await panel.evaluate(el => {
          const { left, top, right, bottom } = el.getBoundingClientRect()
          return { left, top, right, bottom, scrollWidth: document.documentElement.scrollWidth }
        })
        expect(bounds.left).toBeGreaterThanOrEqual(0)
        expect(bounds.top).toBeGreaterThanOrEqual(introBottom)
        expect(bounds.right).toBeLessThanOrEqual(viewport.width)
        expect(bounds.bottom).toBeLessThanOrEqual(viewport.height)
        expect(bounds.scrollWidth).toBeLessThanOrEqual(viewport.width)
        for (const [name, template] of [
          ['Report a bug ↗', 'bug_report.yml'],
          ['Request a feature ↗', 'feature_request.yml']
        ]) {
          const link = panel.getByRole('link', { name })
          await page.keyboard.press('Tab')
          await expect(link).toBeFocused()
          await expect(link).toBeInViewport({ ratio: 1 })
          const box = await link.boundingBox()
          expect(box!.width).toBeGreaterThanOrEqual(24)
          expect(box!.height).toBeGreaterThanOrEqual(24)
          const url = new URL((await link.getAttribute('href'))!)
          expect(url.origin + url.pathname).toBe('https://github.com/zmkee/katafoxi-keymap-editor-extended/issues/new')
          expect(url.href.length).toBeLessThanOrEqual(1800)
          expect(url.searchParams.get('template')).toBe(template)
          const environment = url.searchParams.get('environment')
          expect(environment).toMatch(/Source: Start\nBoard: (?!custom\b)[\w-]+\nTheme: dark/)
          expect(environment).toContain(`Viewport: ${viewport.width}x${viewport.height}`)
        }
        await page.keyboard.press('Escape')
        await expect(panel).toBeHidden()
        await expect(feedback).toBeFocused()
      })
    }
  })
}

test('both header rows follow the fitted keyboard on an ultrawide screen', async ({ page }) => {
  await page.setViewportSize({ width: 2560, height: 1080 })
  await page.addInitScript(() => localStorage.setItem('coachTourDone', '1'))
  await page.goto('/')
  const manage = page.getByRole('button', { name: 'Manage layers & rules' })
  await expect(manage).toBeVisible()
  await page.evaluate(() => document.fonts.ready)

  // Expanding the layer table switches the fit from width-limited to height-limited.
  for (const expanded of [false, true, false]) {
    if (await manage.getAttribute('aria-expanded') !== String(expanded)) await manage.click()
    await expect(manage).toHaveAttribute('aria-expanded', String(expanded))
    await expect.poll(() => page.evaluate(() => {
      const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect()
      const board = box('.keyboard-fit')
      const editor = box('.app-top .chrome-editor')
      const header = document.querySelector('.app-top')!
      const root = document.documentElement
      return {
        heightLimited: board.left > 50,
        fullStage: box('.board-stack').width === root.clientWidth,
        aligned: Math.max(
          Math.abs(box('.site-intro').left - board.left),
          Math.abs(box('.chrome-corner').right - board.right),
          Math.abs(editor.left - board.left),
          Math.abs(editor.right - board.right)
        ) <= 1,
        overflow: header.scrollWidth > header.clientWidth || root.scrollWidth > root.clientWidth
      }
    })).toEqual({ heightLimited: expanded, fullStage: true, aligned: true, overflow: false })
  }
})
