import { browserAssets, fixtureUrl } from '@inkbar/fixtures/urls'
import { expect, test } from '@playwright/experimental-ct-react'

import { guardConsole } from '../../playwright/console-guard'
import { MarkSlotHarness } from '../../playwright/harness/MarkSlotHarness'
import { StrictViewportHost } from '../../playwright/harness/StrictViewportHost'

import type { MarkSlotHarnessProps } from '../../playwright/harness/MarkSlotHarness'

const assets = browserAssets()
const consoleGuard = guardConsole(test)

const plain = { src: fixtureUrl('text-simple'), assets, initial: 2 }
const props = { ...plain, customMarks: ['sandbox.suggestions'] }
const harness = (extra: Partial<MarkSlotHarnessProps> = {}) => (
  <MarkSlotHarness {...props} {...extra} />
)
const mark = (id: string, tag = '') => `[data-ink-scroll] ${tag}[data-record="${id}"]`

test('host content renders in each mark with one box per line', async ({
  mount,
  page,
}) => {
  await mount(harness())
  await expect(page.locator(`${mark('s0')}[data-custom]`)).toHaveCount(1)
  await expect(page.locator(`${mark('s0')} > .line`)).toHaveCount(2)
  await expect(page.locator(`${mark('s1')} > .line`)).toHaveCount(1)
  await expect(page.locator(`${mark('s0')} > button`)).toHaveText(['Accept', 'Reject'])
})

test('host content reads app context', async ({ mount, page }) => {
  await mount(harness())
  await expect(page.locator(`${mark('s0')} [data-testid="app-value"]`)).toHaveText(
    'from the app'
  )
})

test('an inline action is one undo step', async ({ mount, page }) => {
  await mount(harness())
  await page.locator(mark('s0')).getByRole('button', { name: 'Accept' }).click()
  await expect(page.locator(mark('s0'))).toHaveCount(0)
  await expect(page.locator(mark('s1'))).toHaveCount(1)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.locator(`${mark('s0')} > .line`)).toHaveCount(2)
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled()
})

test('clicking a mark selects it and opens no card', async ({ mount, page }) => {
  await mount(harness())
  const s0 = page.locator(mark('s0'))
  await expect(s0).not.toHaveAttribute('data-selected')
  await s0.locator('.line').first().click()
  await expect(s0).toHaveAttribute('data-selected')
  await expect(s0.getByTestId('app-value')).toHaveAttribute('data-state', 'selected')
  await expect(s0.getByTestId('app-value')).toHaveAttribute('data-focused', 'true')
  // A card opens in the same task as the press and takes focus: with the selection shown and
  // focus still on the mark, none opened.
  await expect(s0).toBeFocused()
  await expect(page.locator('[data-ink-popover].ink-card:visible')).toHaveCount(0)
})

test('a press in a gap reaches the page', async ({ mount, page }) => {
  await mount(harness())
  const s0 = page.locator(mark('s0'))
  await expect(s0.locator('.line')).toHaveCount(2)
  // Right of the short second line, inside the container's box.
  const inGap = await s0.evaluate((el) => {
    const second = el.querySelectorAll('.line')[1]!.getBoundingClientRect()
    const box = el.getBoundingClientRect()
    const x = (second.right + box.right) / 2
    const y = (second.top + second.bottom) / 2
    const hit = document.elementFromPoint(x, y)
    const pageEl = el.closest('.ink-page')
    return {
      inside: x < box.right && y < box.bottom,
      inMark: el.contains(hit),
      inPage: !!hit && !!pageEl && pageEl.contains(hit),
    }
  })
  expect(inGap).toEqual({ inside: true, inMark: false, inPage: true })
})

test('without customMarks the marks stay buttons', async ({ mount, page }) => {
  await mount(<MarkSlotHarness {...plain} />)
  await expect(page.locator(mark('s0', 'button'))).toHaveCount(1)
  await expect(page.locator(mark('s1', 'button'))).toHaveCount(1)
  await expect(page.locator('.line')).toHaveCount(0)
})

test('customMarks changed to none turns the containers back into buttons in place', async ({
  mount,
  page,
}) => {
  const cmp = await mount(harness())
  await expect(page.locator(`${mark('s0')} > .line`)).toHaveCount(2)
  const host = await page.locator('.ink-page[data-page="0"]').elementHandle()
  await cmp.update(harness({ customMarks: [] }))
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
  await cmp.update(harness())
  await expect(page.locator(`${mark('s0')} > .line`)).toHaveCount(2)
})

test("roving: Tab enters once, steps through the mark's controls, and leaves", async ({
  mount,
  page,
}) => {
  await mount(harness({ initial: 1, markFocus: 'roving' }))
  const s0 = page.locator(mark('s0'))
  const accept = s0.getByRole('button', { name: 'Accept' })
  const reject = s0.getByRole('button', { name: 'Reject' })
  await expect(s0.locator('.line')).toHaveCount(2)
  await expect(accept).toHaveAttribute('tabindex', '-1')
  await page.getByTestId('before').focus()
  await page.keyboard.press('Tab')
  await expect(s0).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(accept).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(s0).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(accept).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(reject).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByTestId('after')).toBeFocused()
  // Out of the mark, its controls leave the Tab order again.
  await expect(accept).toHaveAttribute('tabindex', '-1')
  await expect(reject).toHaveAttribute('tabindex', '-1')
})

test('roving: ArrowDown the host content leaves unhandled moves to the next mark', async ({
  mount,
  page,
}) => {
  await mount(harness({ markFocus: 'roving' }))
  // `s1` sits above `s0`'s two lines, so it comes first.
  const accept = page.locator(mark('s1')).getByRole('button', { name: 'Accept' })
  await expect(page.locator(`${mark('s0')} > .line`)).toHaveCount(2)
  await page.getByTestId('before').focus()
  await page.keyboard.press('Tab')
  await expect(page.locator(mark('s1'))).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(accept).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(page.locator(mark('s0'))).toBeFocused()
})

test('roving: a React onKeyDown that prevents ArrowDown keeps focus where it is', async ({
  mount,
  page,
}) => {
  await mount(harness({ markFocus: 'roving', blockArrows: true }))
  const accept = page.locator(mark('s1')).getByRole('button', { name: 'Accept' })
  await expect(page.locator(`${mark('s0')} > .line`)).toHaveCount(2)
  await page.getByTestId('before').focus()
  await page.keyboard.press('Tab')
  await expect(page.locator(mark('s1'))).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(accept).toBeFocused()
  await page.keyboard.press('ArrowDown')
  // Core decides on the document, after React's handler at its root has run.
  await page.waitForTimeout(100)
  await expect(accept).toBeFocused()
})

test('under StrictMode each mark gets one set of portals', async ({ mount, page }) => {
  const cmp = await mount(
    <StrictViewportHost src={fixtureUrl('text-simple')} assets={assets} marks />
  )
  const first = cmp.locator('.ink-page[data-page="0"]')
  await expect(first.locator('[data-record="s0"][data-custom] .my-mark')).toHaveText('s0')
  await expect(first.locator('[data-record="s1"][data-custom] .my-mark')).toHaveText('s1')
  await page.waitForTimeout(100)
  await expect(cmp.locator('.my-mark')).toHaveCount(2)
  await expect(cmp.locator('[data-record][data-custom]')).toHaveCount(2)
  expect(consoleGuard.problems).toEqual([])
})
