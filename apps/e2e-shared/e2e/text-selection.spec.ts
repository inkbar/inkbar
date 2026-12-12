import { expect, test, type Page } from '@playwright/test'

import { guardConsole } from './console-guard'
import { waitForFirstPage } from './helpers'

guardConsole(test)

const HELLO = 'Hello Inkbar. This document exercises text selection.'
const NUMBER = 'National Insurance number QQ123456C appears here.'
const EMAIL = 'Email: sam.hargreaves@hargreaves-mott.example'

const textLayer = (page: Page) =>
  page.locator('.ink-page[data-page="0"] [data-ink-text-layer]')
const selected = (page: Page) =>
  page.evaluate(() => window.getSelection()?.toString() ?? '')

interface Point {
  x: number
  y: number
}

/** The point `fraction` of the way along the line of text `text`, at mid height. */
async function along(page: Page, text: string, fraction: number): Promise<Point> {
  const box = (await textLayer(page).locator('span', { hasText: text }).boundingBox())!
  return { x: box.x + box.width * fraction, y: box.y + box.height / 2 }
}

async function drag(page: Page, from: Point, to: Point): Promise<void> {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 12 })
  await page.mouse.up()
}

async function open(page: Page): Promise<void> {
  await page.goto('/')
  await waitForFirstPage(page)
  await expect(textLayer(page)).toContainText(EMAIL)
}

/** The selection runs from inside `HELLO` into `last`, and stops inside it. */
async function expectEndsInside(page: Page, last: string): Promise<void> {
  const text = await selected(page)
  const lines = text.split('\n')
  expect(lines.length).toBeGreaterThan(1)
  expect(lines[0]!.length).toBeGreaterThan(0)
  expect(HELLO.endsWith(lines[0]!)).toBe(true)
  const tail = lines.at(-1)!
  expect(tail.length).toBeGreaterThan(0)
  expect(tail.length).toBeLessThan(last.length)
  expect(last.startsWith(tail)).toBe(true)
}

test.describe('a text selection that meets a mark', () => {
  test('a drag that ends over a redaction stops at the pointer', async ({ page }) => {
    await open(page)
    await page.locator('[data-tool="redact-area"]').click()
    const from = await along(page, NUMBER, 0.4)
    const to = await along(page, NUMBER, 0.7)
    await drag(page, { x: from.x, y: from.y - 18 }, { x: to.x, y: to.y + 18 })
    await expect(page.locator('.ink-annotation[data-type="redact"]')).toHaveCount(1)

    await page.locator('[data-tool="select-text"]').click()
    await drag(page, await along(page, HELLO, 0.3), await along(page, NUMBER, 0.55))
    await expectEndsInside(page, NUMBER)
  })

  test('a drag that ends over a highlight stops at the pointer', async ({ page }) => {
    await open(page)
    await page.locator('[data-tool="highlight"]').click()
    await drag(page, await along(page, EMAIL, 0.2), await along(page, EMAIL, 0.8))
    await expect(page.locator('.ink-annotation[data-type="highlight"]')).toHaveCount(1)

    await page.locator('[data-tool="select-text"]').click()
    await drag(page, await along(page, HELLO, 0.3), await along(page, EMAIL, 0.5))
    await expectEndsInside(page, EMAIL)
  })

  test('a drag that ends in the space between two lines stops at the line above', async ({
    page,
  }) => {
    await open(page)
    const from = await along(page, HELLO, 0.3)
    const hello = (await textLayer(page)
      .locator('span', { hasText: HELLO })
      .boundingBox())!
    const next = (await textLayer(page)
      .locator('span', { hasText: NUMBER })
      .boundingBox())!
    const gap = (hello.y + hello.height + next.y) / 2
    await drag(page, from, { x: from.x + 200, y: gap })
    const text = await selected(page)
    expect(text.length).toBeGreaterThan(0)
    expect(text).not.toContain('\n')
    expect(HELLO.endsWith(text)).toBe(true)
  })

  for (const steps of [1, 12]) {
    test(`a drag back past the start of its line selects to the line's start (${steps} moves)`, async ({
      page,
    }) => {
      await open(page)
      const from = await along(page, NUMBER, 0.5)
      const start = await along(page, NUMBER, 0)
      await page.mouse.move(from.x, from.y)
      await page.mouse.down()
      await page.mouse.move(start.x - 8, start.y, { steps })
      await page.mouse.up()
      const text = await selected(page)
      expect(text.length).toBeGreaterThan(10)
      expect(text).not.toContain('\n')
      expect(NUMBER.startsWith(text)).toBe(true)
    })

    test(`a drag that ends left of a line below stops at that line's start (${steps} moves)`, async ({
      page,
    }) => {
      await open(page)
      const from = await along(page, HELLO, 0.3)
      const start = await along(page, EMAIL, 0)
      await page.mouse.move(from.x, from.y)
      await page.mouse.down()
      await page.mouse.move(start.x - 8, start.y, { steps })
      await page.mouse.up()
      const [first, second, ...rest] = (await selected(page)).trimEnd().split('\n')
      expect(first!.length).toBeGreaterThan(0)
      expect(HELLO.endsWith(first!)).toBe(true)
      expect(second).toBe(NUMBER)
      expect(rest).toEqual([])
    })
  }

  for (const tool of ['select-text', 'highlight']) {
    test(`a press on a highlight that drags across text selects that text (${tool})`, async ({
      page,
    }) => {
      await open(page)
      await page.locator('[data-tool="highlight"]').click()
      await drag(page, await along(page, EMAIL, 0.2), await along(page, EMAIL, 0.8))
      const highlights = page.locator('.ink-annotation[data-type="highlight"]')
      await expect(highlights).toHaveCount(1)
      await page.evaluate(() => window.getSelection()?.removeAllRanges())

      await page.locator(`[data-tool="${tool}"]`).click()
      const from = await along(page, EMAIL, 0.5)
      const to = await along(page, NUMBER, 0.5)
      await page.mouse.move(from.x, from.y)
      await page.mouse.down()
      // Through the space between the two lines, then onto the line above.
      for (let step = 1; step <= 12; step++) {
        await page.mouse.move(
          from.x + ((to.x - from.x) * step) / 12,
          from.y + ((to.y - from.y) * step) / 12
        )
        expect(await selected(page)).not.toContain('quick brown fox')
      }
      const [first, second, ...rest] = (await selected(page)).split('\n')
      await page.mouse.up()
      expect(rest).toEqual([])
      expect(first!.length).toBeGreaterThan(0)
      expect(NUMBER.endsWith(first!)).toBe(true)
      expect(first).not.toBe(NUMBER)
      expect(second!.length).toBeGreaterThan(0)
      expect(EMAIL.startsWith(second!)).toBe(true)
      expect(second).not.toBe(EMAIL)
      // The markup tool marks that text, and select text keeps it selected.
      if (tool === 'highlight') await expect(highlights).toHaveCount(2)
      else expect(await selected(page)).toBe(`${first}\n${second}`)
    })
  }
})
