import { readFile } from 'node:fs/promises'

import { expect, test, type Page } from '@playwright/test'

import { guardConsole } from './console-guard'
import { waitForFirstPage } from './helpers'

guardConsole(test)

/** `other-a`'s square, its highlight and its circle: annotations another program wrote. */
const SQUARE = '[data-annotation="pdf:0:37R"]'
const HIGHLIGHT = '[data-annotation="pdf:0:7R"]'
const CIRCLE = '[data-annotation="pdf:0:40R"]'

/** How far the square is dragged, in CSS px. */
const DRAG = 60

/** Clicks Download and reads the file the browser saved. */
async function download(page: Page): Promise<Uint8Array> {
  const saving = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download' }).click()
  const file = await saving
  return new Uint8Array(await readFile(await file.path()))
}

/** Where `selector` sits on page 1, in CSS px from the page's top left corner. */
async function boxOf(page: Page, selector: string) {
  const box = await page.locator(selector).boundingBox()
  const sheet = await page.locator('.ink-page[data-page="0"]').boundingBox()
  expect(box, selector).not.toBeNull()
  return { ...box!, x: box!.x - sheet!.x, y: box!.y - sheet!.y }
}

test("another program's annotations are moved and deleted in place, and the download keeps the changes", async ({
  page,
}) => {
  await page.goto('/?doc=other-a')
  await waitForFirstPage(page)
  const square = page.locator(SQUARE)
  // Each is locked until the reads after `ready` settle.
  await expect(square).toHaveCount(1)
  await expect(square).not.toHaveAttribute('data-locked', '')
  // The highlight stays locked for its blend, and can still be deleted.
  await expect(page.locator(HIGHLIGHT)).toHaveAttribute('data-locked', '')
  const circleBefore = await boxOf(page, CIRCLE)
  const before = await boxOf(page, SQUARE)

  await page.locator('[data-tool="select"]').click()
  // It lies below the fold.
  await square.scrollIntoViewIfNeeded()
  const from = { x: before.x + before.width / 2, y: before.y + before.height / 2 }
  const press = (await square.boundingBox())!
  const at = { x: press.x + press.width / 2, y: press.y + press.height / 2 }
  await page.mouse.move(at.x, at.y)
  await page.mouse.down()
  await page.mouse.move(at.x + DRAG, at.y, { steps: 6 })
  await page.mouse.up()
  const centreX = async () => {
    const box = await boxOf(page, SQUARE)
    return box.x + box.width / 2
  }
  await expect.poll(centreX).toBeGreaterThan(from.x + DRAG - 4)
  expect(await centreX()).toBeLessThan(from.x + DRAG + 4)

  await page.locator(HIGHLIGHT).focus()
  await page.keyboard.press('Delete')
  await expect(page.locator(HIGHLIGHT)).toHaveCount(0)
  await expect(page.getByTestId('status')).toContainText('saved')

  const saved = await download(page)

  // Reopen the download as a new visit: the host's stored list is gone, so what shows is the
  // file's own.
  await page.route('**/fixtures/other-a.pdf*', (route) =>
    route.fulfill({ body: Buffer.from(saved), contentType: 'application/pdf' })
  )
  await page.evaluate(() => sessionStorage.clear())
  await page.reload()
  await waitForFirstPage(page)
  await expect(square).toHaveCount(1)
  const after = await boxOf(page, SQUARE)
  // Moved by the drag; a redraw may pad its rectangle by up to a stroke width.
  expect(Math.abs(after.x + after.width / 2 - (from.x + DRAG))).toBeLessThan(4)
  expect(Math.abs(after.y + after.height / 2 - from.y)).toBeLessThan(4)
  await expect(page.locator(HIGHLIGHT)).toHaveCount(0)
  // The circle nobody touched is where it was.
  const circleAfter = await boxOf(page, CIRCLE)
  expect(circleAfter).toEqual(circleBefore)
})
