import { browserAssets, fixtureUrl } from '@inkbar/fixtures/urls'
import { expect, test } from '@playwright/experimental-ct-vue'

import { guardConsole } from '../../playwright/console-guard'
import Harness from '../../playwright/harness/StickyRedactHarness.vue'

import type { Locator, Page } from '@playwright/test'

const assets = browserAssets()
guardConsole(test)

type Hooked = HTMLElement & {
  __inkDocument?: {
    annotations: {
      list: {
        get(): {
          type: string
          rect: { x: number; y: number; width: number; height: number }
        }[]
      }
    }
  }
}

/** Each redaction's rect, rounded, in the order they were made. */
const rects = (page: Page) =>
  page.evaluate(() => {
    const root = document.querySelector('[data-ink-root]') as Hooked
    return root
      .__inkDocument!.annotations.list.get()
      .filter((a) => a.type === 'redact')
      .map((a) => [a.rect.x, a.rect.y, a.rect.width, a.rect.height].map(Math.round))
  })

/** Drags the mouse from `(x0, y0)` to `(x, y)`, CSS px from the first page's top-left. */
async function drag(
  page: Page,
  cmp: Locator,
  x0: number,
  y0: number,
  x: number,
  y: number
): Promise<void> {
  const box = (await cmp.locator('[data-ink-scroll] .ink-page').first().boundingBox())!
  await page.mouse.move(box.x + x0, box.y + y0)
  await page.mouse.down()
  await page.mouse.move(box.x + (x0 + x) / 2, box.y + (y0 + y) / 2)
  await page.mouse.move(box.x + x, box.y + y)
  await page.mouse.up()
}

async function ready(cmp: Locator): Promise<Locator> {
  await expect(cmp.locator('[data-ink-scroll] .ink-page canvas').first()).toBeVisible()
  await cmp.getByTestId('pick').click()
  const tooled = cmp.locator('[data-ink-tool]')
  await expect(tooled).toHaveAttribute('data-ink-tool', 'redact-area')
  return tooled
}

test('Escape ends the sticky tool picked from a button outside the viewer', async ({
  mount,
  page,
}) => {
  const cmp = await mount(Harness, { props: { src: fixtureUrl('text-simple'), assets } })
  const tooled = await ready(cmp)
  await expect(cmp.getByTestId('pick')).toBeFocused()
  await drag(page, cmp, 60, 60, 140, 100)
  await drag(page, cmp, 60, 200, 140, 240)
  await expect.poll(() => rects(page)).toHaveLength(2)
  await expect(tooled).toHaveAttribute('data-ink-tool', 'redact-area')
  await page.keyboard.press('Escape')
  await expect(tooled).toHaveAttribute('data-ink-tool', 'select-text')
  await expect(cmp.getByTestId('tools')).toHaveText('select-text')
  expect(await rects(page)).toHaveLength(2)
})

test('Escape in a field outside the viewer leaves the sticky tool on', async ({
  mount,
  page,
}) => {
  const cmp = await mount(Harness, { props: { src: fixtureUrl('text-simple'), assets } })
  const tooled = await ready(cmp)
  await drag(page, cmp, 60, 60, 140, 100)
  await expect.poll(() => rects(page)).toHaveLength(1)
  await cmp.getByTestId('field').click()
  await page.keyboard.press('Escape')
  await expect(tooled).toHaveAttribute('data-ink-tool', 'redact-area')
  await expect(cmp.getByTestId('tools')).toHaveText('')
})

for (const controlled of [false, true]) {
  const mode = controlled ? 'a controlled list with history' : 'the document’s own list'
  test(`the sticky tool moves and resizes a box it drew, with ${mode}`, async ({
    mount,
    page,
  }) => {
    const cmp = await mount(Harness, {
      props: { src: fixtureUrl('text-simple'), assets, controlled },
    })
    const tooled = await ready(cmp)
    const undo = page.getByRole('button', { name: 'Undo' })
    await drag(page, cmp, 60, 60, 160, 120)
    await expect.poll(() => rects(page)).toHaveLength(1)
    const [drawn] = await rects(page)

    // A drag from inside the box moves it.
    await drag(page, cmp, 110, 90, 150, 90)
    await expect.poll(async () => (await rects(page))[0]![0]).toBe(drawn![0]! + 40)
    expect(await rects(page)).toHaveLength(1)
    await expect(tooled).toHaveAttribute('data-ink-tool', 'redact-area')
    const [moved] = await rects(page)

    // A drag from a corner handle resizes it.
    const handle = (await cmp
      .locator('.ink-annotation[data-type="redact"] > [data-handle="se"]')
      .boundingBox())!
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
    await page.mouse.down()
    await page.mouse.move(handle.x + 20, handle.y + 10)
    await page.mouse.move(
      handle.x + handle.width / 2 + 30,
      handle.y + handle.height / 2 + 20
    )
    await page.mouse.up()
    await expect.poll(async () => (await rects(page))[0]![2]).toBe(moved![2]! + 30)
    expect(await rects(page)).toHaveLength(1)
    await expect(tooled).toHaveAttribute('data-ink-tool', 'redact-area')

    // Each was one undo step.
    await undo.click()
    await expect.poll(() => rects(page)).toEqual([moved])
    await undo.click()
    await expect.poll(() => rects(page)).toEqual([drawn])
    await expect(tooled).toHaveAttribute('data-ink-tool', 'redact-area')

    // A press on empty page still draws.
    await drag(page, cmp, 60, 300, 140, 340)
    await expect.poll(() => rects(page)).toHaveLength(2)
    await expect(tooled).toHaveAttribute('data-ink-tool', 'redact-area')
    await expect(cmp.getByTestId('tools')).toHaveText('')
  })
}

test('a box moved onto text redacts the text it ends on', async ({ mount, page }) => {
  const cmp = await mount(Harness, { props: { src: fixtureUrl('redact-text'), assets } })
  await ready(cmp)
  const layer = cmp.locator('[data-ink-text-layer]').first()
  await expect(layer).toContainText('SECRET-ALPHA')
  // The page is 400 by 300. Drawn on empty page, then dragged onto SECRET-ALPHA.
  await drag(page, cmp, 200, 180, 395, 216)
  await expect.poll(() => rects(page)).toHaveLength(1)
  await drag(page, cmp, 297, 198, 132, 94)
  await expect.poll(async () => (await rects(page))[0]![0]).toBe(35)
  expect(await rects(page)).toHaveLength(1)
  await page.getByRole('button', { name: 'Apply redactions' }).click()
  await expect(cmp.getByTestId('redacted')).toHaveText('1')
  await expect(layer).toContainText('KEEP-BETA')
  await expect(layer).not.toContainText('SECRET')
  await expect(layer).not.toContainText('ALPHA')
})
