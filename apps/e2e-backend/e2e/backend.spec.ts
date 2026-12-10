import { guardConsole } from '@inkbar/e2e-shared/console-guard'
import { fontFiles } from '@inkbar/fonts'
import { expect, test, type Page } from '@playwright/test'

import { BACKEND_PORT, VITE_PORT } from '../ports.ts'

guardConsole(test)

const vite = `http://localhost:${VITE_PORT}`

interface Fetched {
  url: string
  status: number | 'failed'
}

/** Every request for Inkbar's files, with how it ended, from the page and its workers. */
function inkbarFiles(page: Page): Fetched[] {
  const seen: Fetched[] = []
  const ours = (url: string) => new URL(url).pathname.startsWith('/inkbar/')
  page.on('response', (r) => {
    if (ours(r.url())) seen.push({ url: r.url(), status: r.status() })
  })
  page.on('requestfailed', (r) => {
    if (ours(r.url())) seen.push({ url: r.url(), status: 'failed' })
  })
  return seen
}

/** Opens `file`, which the backend serves, and waits for its first page to be drawn. */
async function open(page: Page, file: string): Promise<void> {
  await page.goto(`/?file=${file}`)
  await expect(page.locator('[data-ink-root]')).toHaveAttribute('data-state', 'ready', {
    timeout: 15_000,
  })
  await expect(
    page.locator('.ink-page[data-page="0"] canvas[data-ink-canvas]')
  ).toBeVisible({
    timeout: 15_000,
  })
}

/** Checks each of Inkbar's files came from the dev server, and that `names` were among them. */
function expectFromDevServer(seen: Fetched[], names: string[]): void {
  for (const { url, status } of seen) {
    expect(new URL(url).origin, url).toBe(vite)
    expect(status, url).toBe(200)
  }
  const paths = seen.map(({ url }) => new URL(url).pathname)
  for (const name of names)
    expect(
      paths.some((p) => p.endsWith(`/${name}`)),
      name
    ).toBe(true)
}

test.describe('a page that a backend sends, with Vite on another origin', () => {
  test('starts the engine and runs a form script', async ({ page }) => {
    const seen = inkbarFiles(page)
    await open(page, 'form-scripted.pdf')
    expect(new URL(page.url()).port).toBe(String(BACKEND_PORT))
    const input = (name: string) =>
      page.locator(`[data-ink-field="${name}"]`).first().locator('input')
    await input('price').fill('12.5')
    await input('price').press('Enter')
    await input('qty').fill('2')
    await input('qty').press('Enter')
    // Only the script sandbox calculates the total.
    await expect(input('total')).toHaveValue('£25.00')
    expectFromDevServer(seen, [
      'worker.mjs',
      'inkbar-pdfium.wasm',
      'quickjs-eval.js',
      'quickjs-eval.wasm',
    ])
  })

  test('loads a fallback font', async ({ page }) => {
    const seen = inkbarFiles(page)
    await open(page, 'unembedded-japanese.pdf')
    await expect
      .poll(() => seen.map(({ url }) => url).join('\n'))
      .toContain(fontFiles.japanese)
    expectFromDevServer(seen, [`fonts/${fontFiles.japanese}`])
  })
})
