import { browserAssets, fixtureUrl } from '@inkbar/fixtures/urls'
import { expect, test } from '@playwright/experimental-ct-vue'

import { guardConsole } from '../../playwright/console-guard'
import Harness from '../../playwright/harness/MarkSlotHarness.vue'

const assets = browserAssets()
guardConsole(test)

const plain = { src: fixtureUrl('text-simple'), assets, initial: 2 }
const props = { ...plain, customMarks: ['sandbox.suggestions'] }
const mark = (id: string, tag = '') => `[data-ink-scroll] ${tag}[data-record="${id}"]`

test('host content renders in each mark with one box per line', async ({
  mount,
  page,
}) => {
  await mount(Harness, { props })
  await expect(page.locator(`${mark('s0')}[data-custom]`)).toHaveCount(1)
  await expect(page.locator(`${mark('s0')} > .line`)).toHaveCount(2)
  await expect(page.locator(`${mark('s1')} > .line`)).toHaveCount(1)
  await expect(page.locator(`${mark('s0')} > button`)).toHaveText(['Accept', 'Reject'])
})

test('host content reads app context', async ({ mount, page }) => {
  await mount(Harness, { props })
  await expect(page.locator(`${mark('s0')} [data-testid="app-value"]`)).toHaveText(
    'from the app'
  )
})

test('an inline action is one undo step', async ({ mount, page }) => {
  await mount(Harness, { props })
  await page.locator(mark('s0')).getByRole('button', { name: 'Accept' }).click()
  await expect(page.locator(mark('s0'))).toHaveCount(0)
  await expect(page.locator(mark('s1'))).toHaveCount(1)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.locator(`${mark('s0')} > .line`)).toHaveCount(2)
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled()
})

test('clicking a mark selects it and opens no card', async ({ mount, page }) => {
  await mount(Harness, { props })
  const s0 = page.locator(mark('s0'))
  await expect(s0).not.toHaveAttribute('data-selected')
  await s0.locator('.line').first().click()
  await expect(s0).toHaveAttribute('data-selected')
  await expect(s0.getByTestId('app-value')).toHaveAttribute('data-state', 'selected')
  await expect(page.locator('.ink-card')).toHaveCount(0)
})

test('a press in a gap reaches the page', async ({ mount, page }) => {
  await mount(Harness, { props })
  const s0 = page.locator(mark('s0'))
  await expect(s0.locator('.line')).toHaveCount(2)
  // Right of the short second line, inside the container's box.
  const inGap = await s0.evaluate((el) => {
    const second = el.querySelectorAll('.line')[1]!.getBoundingClientRect()
    const box = el.getBoundingClientRect()
    const x = (second.right + box.right) / 2
    const y = (second.top + second.bottom) / 2
    const hit = document.elementFromPoint(x, y)
    return { inside: x < box.right && y < box.bottom, hit: el.contains(hit) }
  })
  expect(inGap).toEqual({ inside: true, hit: false })
})

test('without custom-marks the marks stay buttons', async ({ mount, page }) => {
  await mount(Harness, { props: plain })
  await expect(page.locator(mark('s0', 'button'))).toHaveCount(1)
  await expect(page.locator(mark('s1', 'button'))).toHaveCount(1)
  await expect(page.locator('.line')).toHaveCount(0)
})

test('custom-marks changed to none turns the containers back into buttons in place', async ({
  mount,
  page,
}) => {
  const cmp = await mount(Harness, { props })
  await expect(page.locator(`${mark('s0')} > .line`)).toHaveCount(2)
  const host = await page.locator('.ink-page[data-page="0"]').elementHandle()
  await cmp.update({ props: { ...props, customMarks: [] } })
  await expect(page.locator(mark('s0', 'button'))).toHaveCount(1)
  await expect(page.locator(mark('s1', 'button'))).toHaveCount(1)
  await expect(page.locator('.line')).toHaveCount(0)
  // No rebuild: the page host is the same node.
  expect(await host.evaluate((el) => el.isConnected)).toBe(true)
  await expect(page.locator('.ink-page[data-page="0"]')).toHaveCount(1)
  expect(
    await page
      .locator('.ink-page[data-page="0"]')
      .evaluate((el, before) => el === before, host)
  ).toBe(true)
  await cmp.update({ props })
  await expect(page.locator(`${mark('s0')} > .line`)).toHaveCount(2)
})

test("roving: Tab enters once, steps through the mark's controls, and leaves", async ({
  mount,
  page,
}) => {
  await mount(Harness, { props: { ...props, initial: 1, markFocus: 'roving' } })
  const s0 = page.locator(mark('s0'))
  await expect(s0.locator('.line')).toHaveCount(2)
  await expect(s0.getByRole('button', { name: 'Accept' })).toHaveAttribute(
    'tabindex',
    '-1'
  )
  await page.getByTestId('before').focus()
  await page.keyboard.press('Tab')
  await expect(s0).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(s0.getByRole('button', { name: 'Accept' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(s0.getByRole('button', { name: 'Reject' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByTestId('after')).toBeFocused()
})
