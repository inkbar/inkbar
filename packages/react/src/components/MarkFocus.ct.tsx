import { browserAssets, fixtureUrl } from '@inkbar/fixtures/urls'
import { expect, test } from '@playwright/experimental-ct-react'

import { guardConsole } from '../../playwright/console-guard'
import { MarkFocusHarness } from '../../playwright/harness/MarkFocusHarness'

import type { MarkFocusHarnessProps } from '../../playwright/harness/MarkFocusHarness'

const assets = browserAssets()
guardConsole(test)

const props = { src: fixtureUrl('text-simple'), assets, initial: 12 }
const harness = (extra: Partial<MarkFocusHarnessProps>) => (
  <MarkFocusHarness {...props} {...extra} />
)
const marks = 'button[data-record]'

test('markFocus roving: Tab enters the viewer once and leaves', async ({
  mount,
  page,
}) => {
  await mount(harness({ markFocus: 'roving' }))
  await expect(page.locator(marks)).toHaveCount(12)
  await page.getByTestId('before').focus()
  await page.keyboard.press('Tab')
  await expect(page.locator(`${marks}:focus`)).toHaveCount(1)
  await page.keyboard.press('Tab')
  await expect(page.getByTestId('after')).toBeFocused()
})

test('ArrowDown moves to the next suggestion', async ({ mount, page }) => {
  await mount(harness({ markFocus: 'roving' }))
  await expect(page.locator(marks)).toHaveCount(12)
  await page.getByTestId('before').focus()
  await page.keyboard.press('Tab')
  await expect(page.locator('button[data-record="s0"]')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('button[data-record="s1"]')).toBeFocused()
})

test('a markFocus change applies in place', async ({ mount, page }) => {
  const cmp = await mount(harness({ markFocus: 'roving' }))
  const tabbable = () =>
    page.locator(marks).evaluateAll((els) => els.filter((el) => el.tabIndex >= 0).length)
  await expect(page.locator(marks)).toHaveCount(12)
  await expect.poll(tabbable).toBe(1)
  await cmp.update(harness({ markFocus: 'tab' }))
  await expect.poll(tabbable).toBe(12)
  await cmp.update(harness({ markFocus: 'roving' }))
  await expect.poll(tabbable).toBe(1)
})
