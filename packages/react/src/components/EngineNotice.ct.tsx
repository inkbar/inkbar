import { browserAssets, fixtureUrl } from '@inkbar/fixtures/urls'
import { expect, test } from '@playwright/experimental-ct-react'

import { guardConsole } from '../../playwright/console-guard'
import { StoppedHarness } from '../../playwright/harness/StoppedHarness'

import type {} from '../../playwright/harness/stopped'

const assets = browserAssets()
guardConsole(test)

test('a document that stops shows the notice and calls onError once with EngineUnavailable', async ({
  mount,
  page,
}) => {
  const cmp = await mount(
    <StoppedHarness src={fixtureUrl('text-simple')} assets={assets} />
  )
  await expect(cmp.locator('[data-ink-scroll] .ink-page canvas').first()).toBeVisible()
  const errors = cmp.getByTestId('errors')
  await expect(errors).toHaveText('')

  await page.evaluate(() => window.__setStopped?.(true))
  await expect(cmp.locator('[data-ink-engine-notice][role="alert"]')).toBeVisible()
  await expect(cmp.locator('[data-ink-engine-retry]')).toHaveText('Try again')
  await expect(errors).toHaveText('EngineUnavailable')
  // The pages take no input; the scroll area around them still scrolls.
  await expect(cmp.locator('[data-ink-scroll] > [data-ink-pages]')).toHaveAttribute(
    'inert',
    ''
  )
  await expect(cmp.locator('[data-ink-scroll]')).not.toHaveAttribute('inert')

  // Still stopped: onError hears nothing more.
  await page.evaluate(() => window.__setStopped?.(true))
  await expect(errors).toHaveText('EngineUnavailable')

  await page.evaluate(() => window.__setStopped?.(false))
  await expect(cmp.locator('[data-ink-engine-notice]')).toHaveCount(0)
  await expect(cmp.locator('[data-ink-scroll] > [data-ink-pages]')).not.toHaveAttribute(
    'inert'
  )
  await expect(errors).toHaveText('EngineUnavailable')

  // A second stop is told again.
  await page.evaluate(() => window.__setStopped?.(true))
  await expect(errors).toHaveText('EngineUnavailable EngineUnavailable')
})
