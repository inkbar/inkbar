import { browserAssets, fixtureUrl } from '@inkbar/fixtures/urls'
import { expect, test } from '@playwright/experimental-ct-react'

import { guardConsole } from '../../playwright/console-guard'
import { SelectionMenuHarness } from '../../playwright/harness/SelectionMenuHarness'

import type { SelectionMenuHarnessProps } from '../../playwright/harness/SelectionMenuHarness'
import type { Locator, Page } from '@playwright/test'

const assets = browserAssets()
const harness = (props: SelectionMenuHarnessProps) => <SelectionMenuHarness {...props} />
guardConsole(test)

type Stored = { id: string; type: string; page: number }
type RootEl = HTMLElement & {
  __inkDocument?: {
    annotations: { list: { get(): Stored[] }; selection: { get(): string[] } }
  }
}

const stored = (page: Page) =>
  page
    .locator('[data-ink-root]')
    .evaluate((el) => (el as RootEl).__inkDocument!.annotations.list.get())

const menuOf = (page: Page) => page.locator('[data-ink-selection-menu]')
const anchorOf = (page: Page) => page.locator('[data-ink-selection-anchor]')
const firstSpan = (page: Page) =>
  page.locator('.ink-page[data-page="0"] [data-ink-text-layer] span').first()

const src = fixtureUrl('text-simple')

/** Waits for the first page's text layer. */
const ready = (page: Page) => expect(firstSpan(page)).toBeAttached()

/** Drags the mouse across `span`'s text, as a reader selects. */
async function dragAcross(page: Page, span: Locator): Promise<void> {
  const box = (await span.boundingBox())!
  await page.mouse.move(box.x + 1, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2, { steps: 5 })
  await page.mouse.up()
}

const boxes = async (page: Page) => ({
  menu: (await menuOf(page).boundingBox())!,
  anchor: (await anchorOf(page).boundingBox())!,
})

test('menu appears above a mouse selection with the host buttons', async ({
  mount,
  page,
}) => {
  await mount(harness({ src, assets }))
  await ready(page)
  await expect(menuOf(page)).toHaveCount(0)
  const scroll = page.locator('[data-ink-scroll]')
  await scroll.focus()
  await dragAcross(page, firstSpan(page))
  const menu = menuOf(page)
  await expect(menu).toBeVisible()
  await expect(menu).toHaveAttribute('role', 'toolbar')
  await expect(menu).toHaveAccessibleName('Text selection actions')
  await expect(menu).toHaveClass(/host-menu/)
  await expect(menu.getByRole('button')).toHaveText(['Redact', 'Highlight', 'Dismiss'])
  await expect(page.getByTestId('selection')).not.toHaveText('none')
  const { menu: m, anchor: a } = await boxes(page)
  expect(m.y + m.height).toBeLessThanOrEqual(a.y + 0.5)
  expect(a.y - (m.y + m.height)).toBeLessThan(12)
  // Showing the menu leaves focus where the reader was.
  await expect(scroll).toBeFocused()
})

test('placement puts the menu below the selection, and follows a change', async ({
  mount,
  page,
}) => {
  const cmp = await mount(harness({ src, assets, placement: 'bottom' }))
  await ready(page)
  await page.locator('[data-ink-scroll]').focus()
  await dragAcross(page, firstSpan(page))
  await expect(menuOf(page)).toBeVisible()
  const below = await boxes(page)
  expect(below.menu.y).toBeGreaterThanOrEqual(below.anchor.y + below.anchor.height - 0.5)
  expect(below.menu.y - (below.anchor.y + below.anchor.height)).toBeLessThan(12)
  await cmp.update(harness({ src, assets, placement: 'top' }))
  await expect
    .poll(async () => {
      const { menu: m, anchor: a } = await boxes(page)
      return m.y + m.height <= a.y + 0.5
    })
    .toBe(true)
})

test('takes the host’s aria-label', async ({ mount, page }) => {
  await mount(harness({ src, assets, label: 'Mark text' }))
  await ready(page)
  await dragAcross(page, firstSpan(page))
  await expect(menuOf(page)).toHaveAccessibleName('Mark text')
})

test('button marks and closes the menu', async ({ mount, page }) => {
  await mount(harness({ src, assets }))
  await ready(page)
  await dragAcross(page, firstSpan(page))
  const menu = menuOf(page)
  // A press on the menu's own text keeps the selection.
  await menu.getByText('Mark as').click()
  await expect(menu).toBeVisible()
  await menu.getByRole('button', { name: 'Redact' }).click()
  await expect(menu).toHaveCount(0)
  await expect(page.getByTestId('selection')).toHaveText('none')
  const made = await stored(page)
  expect(made).toHaveLength(1)
  expect(made[0]).toMatchObject({ type: 'redact', page: 0 })
  const clicks = JSON.parse((await page.getByTestId('clicks').textContent()) ?? '[]') as {
    text: string
    ids: string[]
  }[]
  expect(clicks).toHaveLength(1)
  expect(clicks[0]!.text.length).toBeGreaterThan(0)
  expect(clicks[0]!.ids).toEqual([made[0]!.id])
  expect(
    await page
      .locator('[data-ink-root]')
      .evaluate((el) => (el as RootEl).__inkDocument!.annotations.selection.get())
  ).toEqual([made[0]!.id])
})

test('clear from the children function closes the menu without marking', async ({
  mount,
  page,
}) => {
  await mount(harness({ src, assets }))
  await ready(page)
  await dragAcross(page, firstSpan(page))
  await menuOf(page).getByRole('button', { name: 'Dismiss' }).click()
  await expect(menuOf(page)).toHaveCount(0)
  await expect(page.getByTestId('selection')).toHaveText('none')
  expect(await stored(page)).toEqual([])
})

test('controlled mode calls onAnnotationsChange with the mark', async ({
  mount,
  page,
}) => {
  await mount(harness({ src, assets, controlled: true }))
  await ready(page)
  await dragAcross(page, firstSpan(page))
  await menuOf(page).getByRole('button', { name: 'Highlight' }).click()
  await expect(page.getByTestId('proposals')).toHaveText('1')
  await expect(menuOf(page)).toHaveCount(0)
  const made = await stored(page)
  expect(made).toHaveLength(1)
  expect(made[0]).toMatchObject({ type: 'highlight', page: 0 })
})

test('Escape and an outside click close it', async ({ mount, page }) => {
  await mount(harness({ src, assets }))
  await ready(page)
  const scroll = page.locator('[data-ink-scroll]')
  await scroll.focus()
  await dragAcross(page, firstSpan(page))
  const menu = menuOf(page)
  await menu.getByRole('button', { name: 'Highlight' }).focus()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(scroll).toBeFocused()
  await expect(page.getByTestId('selection')).toHaveText('none')

  await dragAcross(page, firstSpan(page))
  await expect(menu).toBeVisible()
  // A press on the page outside the text collapses the selection.
  await page.mouse.click(5, 5)
  await expect(menu).toHaveCount(0)
  await expect(page.getByTestId('selection')).toHaveText('none')
  expect(await stored(page)).toEqual([])
})

test('Tab from the text reaches the menu; Shift+Tab returns', async ({ mount, page }) => {
  await mount(harness({ src, assets }))
  await ready(page)
  const scroll = page.locator('[data-ink-scroll]')
  await scroll.focus()
  await dragAcross(page, firstSpan(page))
  const menu = menuOf(page)
  await expect(menu).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(menu.getByRole('button', { name: 'Redact' })).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(menu.getByRole('button', { name: 'Highlight' })).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Shift+Tab')
  await expect(scroll).toBeFocused()
  await expect(menu).toBeVisible()
  // The menu still closes with the selection when focus is in it, and the keyboard stays in
  // the viewer.
  await page.keyboard.press('Tab')
  await expect(menu.getByRole('button', { name: 'Redact' })).toBeFocused()
  await page
    .locator('[data-ink-root]')
    .evaluate(() => window.getSelection()!.removeAllRanges())
  await expect(menu).toHaveCount(0)
  await expect(scroll).toBeFocused()
})

test('follows the selection as the pages scroll', async ({ mount, page }) => {
  await mount(harness({ src, assets }))
  await ready(page)
  await dragAcross(page, firstSpan(page))
  const before = (await menuOf(page).boundingBox())!.y
  await page.locator('[data-ink-scroll]').evaluate((el) => (el.scrollTop += 20))
  await expect
    .poll(async () => (await menuOf(page).boundingBox())!.y)
    .toBeCloseTo(before - 20, 0)
  const { menu: m, anchor: a } = await boxes(page)
  expect(m.y + m.height).toBeLessThanOrEqual(a.y + 0.5)
})

test.describe('touch', () => {
  test.use({ hasTouch: true })

  test('touch selection places it below', async ({ mount, page }) => {
    await mount(harness({ src, assets }))
    await ready(page)
    // A touch press the browser takes over for a selection, then the finger lifts.
    await firstSpan(page).evaluate((span) => {
      const layer = span.closest('[data-ink-text-layer]')!
      const scroll = span.closest('[data-ink-scroll]')!
      layer.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          pointerType: 'touch',
          pointerId: 2,
        })
      )
      scroll.dispatchEvent(
        new PointerEvent('pointercancel', {
          bubbles: true,
          pointerType: 'touch',
          pointerId: 2,
        })
      )
      window.getSelection()!.selectAllChildren(span)
      document.dispatchEvent(new Event('touchend'))
    })
    const menu = menuOf(page)
    await expect(menu).toBeVisible()
    const { menu: m, anchor: a } = await boxes(page)
    expect(m.y).toBeGreaterThanOrEqual(a.y + a.height - 0.5)
    expect(m.y - (a.y + a.height)).toBeLessThan(12)
    // A tap on a button marks what was selected.
    await menu.getByRole('button', { name: 'Highlight' }).tap()
    await expect(menu).toHaveCount(0)
    expect(await stored(page)).toMatchObject([{ type: 'highlight', page: 0 }])
  })
})
