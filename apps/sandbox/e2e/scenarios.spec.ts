import { readFile } from 'node:fs/promises'

import { guardConsole } from '@inkbar/e2e-shared/console-guard'
import { expect, test, type Page } from '@playwright/test'

import { FRAMEWORK_ORDER } from '../src/shell/frameworks.ts'

guardConsole(test)

/** The name each framework's tool-change callback logs under. */
const TOOL_EVENT = {
  react: 'onToolChange',
  vue: '@update:tool',
  svelte: 'onToolChange',
  vanilla: 'tools.active',
} as const

/** The event each page logs when its annotation list changes. */
const CONTROLLED_EVENT = {
  react: 'onAnnotationsChange',
  vue: '@update:annotations',
  svelte: 'onAnnotationsChange',
  vanilla: 'onAnnotationsChange',
} as const

const SELECT_TOOLS = ['select-text', 'select']
const CREATION_TOOLS = [
  'highlight',
  'redact-area',
  'sketch',
  'draw',
  'shape',
  'freetext',
  'signature',
  'note',
]

/** The `[data-tool]` buttons each scenario's toolbar offers. */
const TOOLBARS: Record<string, string[]> = {
  tour: [...SELECT_TOOLS, ...CREATION_TOOLS],
  tools: [...SELECT_TOOLS, 'highlight', 'note'],
  forms: SELECT_TOOLS,
  save: [...SELECT_TOOLS, 'highlight', 'note'],
  controlled: [...SELECT_TOOLS, ...CREATION_TOOLS],
  'edit-annotations': SELECT_TOOLS,
  redactions: [...SELECT_TOOLS, ...CREATION_TOOLS],
  search: SELECT_TOOLS,
  sidebars: SELECT_TOOLS,
  events: SELECT_TOOLS,
}

const viewer = (page: Page) => page.locator('[data-scenario-viewer]')
const events = (page: Page) => page.locator('aside[aria-label="Events"] ol > li')

async function waitForViewer(page: Page): Promise<void> {
  await expect(viewer(page).locator('[data-ink-root]')).toHaveAttribute(
    'data-state',
    'ready',
    { timeout: 20_000 }
  )
  await expect(
    viewer(page).locator('.ink-page[data-page="0"] canvas[data-ink-canvas]')
  ).toBeVisible({ timeout: 20_000 })
}

for (const framework of FRAMEWORK_ORDER) {
  test.describe(framework, () => {
    for (const [scenario, expected] of Object.entries(TOOLBARS)) {
      test(`${framework} ${scenario} loads with its tools`, async ({ page }) => {
        await page.goto(`./#/${framework}/${scenario}`)
        await waitForViewer(page)
        const tools = await viewer(page)
          .locator('[data-tool]')
          .evaluateAll((els) => els.map((el) => el.getAttribute('data-tool')))
        expect([...new Set(tools)].sort()).toEqual([...expected].sort())
        // The scenario's own section ends the toolbar: Open, Download and Print.
        const file = viewer(page)
          .getByRole('toolbar', { name: 'Document tools' })
          .getByRole('group', { name: 'File' })
        await expect
          .poll(() =>
            file
              .getByRole('button')
              .evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')))
          )
          .toEqual(['Open a PDF', 'Download', 'Print'])
      })
    }

    test(`${framework} tour: Download saves the open PDF under its name`, async ({
      page,
    }) => {
      await page.goto(`./#/${framework}/tour`)
      await waitForViewer(page)
      const saving = page.waitForEvent('download')
      await viewer(page).getByRole('button', { name: 'Download' }).click()
      const file = await saving
      expect(file.suggestedFilename()).toBe('tour.pdf')
      const bytes = await readFile(await file.path())
      expect(bytes.subarray(0, 5).toString()).toBe('%PDF-')
    })

    test(`${framework} tools: picking note logs the tool change`, async ({ page }) => {
      await page.goto(`./#/${framework}/tools`)
      await waitForViewer(page)
      await viewer(page).getByRole('button', { name: 'Add note', exact: true }).click()
      const newest = events(page).first()
      await expect(newest.locator('[data-event-name]')).toHaveText(TOOL_EVENT[framework])
      await expect(newest.locator('.event-payload')).toHaveText('note')
    })

    test(`${framework} controlled: adding highlights reports the new count`, async ({
      page,
    }) => {
      await page.goto(`./#/${framework}/controlled`)
      await waitForViewer(page)
      // Where the host's controlled callback logs; TypeScript only follows the list.
      const name = CONTROLLED_EVENT[framework]
      const changes = events(page).filter({
        has: page.locator('[data-event-name]', { hasText: new RegExp(`^${name}$`) }),
      })
      const highlight = async (index: number) => {
        const line = (await viewer(page)
          .locator('.ink-page[data-page="0"] [data-ink-text-layer] span')
          .filter({ hasText: /\w{8}/ })
          .nth(index)
          .boundingBox())!
        const midY = line.y + line.height / 2
        await viewer(page).locator('button[data-tool="highlight"]').click()
        await page.mouse.move(line.x + 1, midY)
        await page.mouse.down()
        await page.mouse.move(line.x + line.width - 1, midY, { steps: 5 })
        await page.mouse.up()
      }
      const marks = viewer(page).locator('[data-annotation][data-type="highlight"]')
      const before = await marks.count()
      await highlight(0)
      await expect(changes.first().locator('.event-payload')).toHaveText('{"count":1}')
      await expect(marks).toHaveCount(before + 1)
      await highlight(1)
      await expect(changes.first().locator('.event-payload')).toHaveText('{"count":2}')
      await expect(marks).toHaveCount(before + 2)
    })

    test(`${framework} edit-annotations: another program's annotations can be deleted, and a locked one says why`, async ({
      page,
    }) => {
      await page.goto(`./#/${framework}/edit-annotations`)
      await waitForViewer(page)
      // The square may be changed once the reads after opening settle; the bordered text box
      // carries what Inkbar cannot draw again.
      const square = viewer(page).locator('[data-annotation="pdf:0:37R"]')
      await expect(square).not.toHaveAttribute('data-locked', '')
      await expect(viewer(page).locator('[data-annotation="pdf:0:28R"]')).toHaveAttribute(
        'title',
        'Made in another program with features Inkbar cannot change. You can delete it.'
      )
      await square.focus()
      await page.keyboard.press('Delete')
      await expect(square).toHaveCount(0)
      // The deletion is logged, naming the square.
      const removal = events(page)
        .filter({
          has: page.locator('[data-event-name]', { hasText: /^annotations\.change$/ }),
        })
        .first()
      await expect(removal.locator('.event-payload')).toContainText('"remove"')
      await expect(removal.locator('.event-payload')).toContainText('pdf:0:37R')
      await viewer(page).getByRole('button', { name: 'Undo' }).click()
      await expect(square).toHaveCount(1)
    })
  })
}
