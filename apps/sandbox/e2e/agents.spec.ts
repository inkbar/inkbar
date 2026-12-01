import { guardConsole } from '@inkbar/e2e-shared/console-guard'
import { expect, test, type APIRequestContext } from '@playwright/test'

import { SCENARIOS } from '../src/scenarios/registry.ts'
import { en } from '../src/shared/strings/en.ts'
import { fr } from '../src/shared/strings/fr.ts'

const guard = guardConsole(test)

/** The site's own title, from index.html. */
const SITE_TITLE = 'Inkbar sandbox: PDF viewer and editor in React, Vue, Svelte'

/** The app's script, as the built page names it. */
async function appScript(request: APIRequestContext): Promise<string> {
  const html = await (await request.get('./')).text()
  return /<script type="module" crossorigin src="([^"]+)"/.exec(html)![1]!
}

test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false })

  for (const width of [1440, 390]) {
    test(`shows what the sandbox is and every scenario at ${width} wide`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.goto('./')
      const main = page.getByRole('main')
      await expect(main.getByRole('heading', { level: 1 })).toHaveText('Inkbar sandbox')
      await expect(main.getByText('Inkbar is an open-source PDF viewer')).toBeVisible()
      await expect(
        main.getByText('The viewers on this page need JavaScript to run.')
      ).toBeVisible()
      const scenarios = main.getByRole('list').first().locator(':scope > li')
      await expect(scenarios).toHaveCount(SCENARIOS.length)
      for (const [i, s] of SCENARIOS.entries()) {
        const item = scenarios.nth(i)
        await expect(item.getByRole('heading', { level: 3 })).toHaveText(s.title)
        await expect(item.getByText(s.blurb)).toBeVisible()
        await expect(
          item.getByRole('link', { name: 'All the code as Markdown' })
        ).toHaveAttribute('href', `scenarios/${s.id}.md`)
        for (const name of ['React', 'Vue', 'Svelte', 'TypeScript'])
          await expect(item.getByRole('link', { name, exact: true })).toBeVisible()
      }
      await expect(
        main.getByRole('heading', { level: 2, name: 'Use Inkbar in your app' })
      ).toBeVisible()
      await expect(main.getByRole('link', { name: 'Quickstart' })).toHaveAttribute(
        'href',
        'https://inkbar.dev/docs/quickstart/'
      )
      // Nothing runs sideways off the page. The body hides overflow, so each box is measured too.
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <= document.documentElement.clientWidth
        )
      ).toBe(true)
      const past = await page.evaluate(() =>
        [...document.querySelectorAll('main *')]
          .filter((el) => el.getBoundingClientRect().right > window.innerWidth)
          .map((el) => el.outerHTML.slice(0, 80))
      )
      expect(past).toEqual([])
    })
  }
})

test('a Markdown link from the page leads to the scenario as Markdown', async ({
  request,
}) => {
  const res = await request.get('scenarios/forms.md')
  expect(res.status()).toBe(200)
  expect(await res.text()).toMatch(/^# Fill a form\n/)
})

test('serves the files for crawlers and agents as text', async ({ request }) => {
  const want: Record<string, RegExp> = {
    'llms.txt': /^text\/plain/,
    'llms-full.txt': /^text\/plain/,
    'robots.txt': /^text\/plain/,
    'index.md': /^text\/markdown/,
    'scenarios/tour.md': /^text\/markdown/,
    'sitemap.xml': /^(application|text)\/xml/,
  }
  for (const [path, type] of Object.entries(want)) {
    const res = await request.get(path)
    expect(res.status(), path).toBe(200)
    expect(res.headers()['content-type'], path).toMatch(type)
  }
})

test('the HTML response holds the page, its links and its structured data', async ({
  request,
}) => {
  const html = await (await request.get('./')).text()
  expect(html).toContain('<h1>Inkbar sandbox</h1>')
  expect(html).toContain(`<title>${SITE_TITLE}</title>`)
  expect(html).toContain(
    '<link rel="alternate" type="text/plain" href="/sandbox/llms.txt" title="llms.txt" />'
  )
  expect(html).toContain('<link rel="canonical" href="https://sandbox.inkbar.dev/" />')
  expect(html).toContain(
    '<link rel="alternate" type="text/markdown" href="/sandbox/index.md" />'
  )
  // Served under a sub-path, as a preview is, so it asks not to be indexed.
  expect(html).toContain('<meta name="robots" content="noindex" />')
  const json = /<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html)?.[1]
  expect(json).toBeTruthy()
  const data = JSON.parse(json!) as { '@type': string; hasPart: unknown[] }
  expect(data['@type']).toBe('WebApplication')
  expect(data.hasPart).toHaveLength(SCENARIOS.length)
})

test('with scripts the app takes the place of the page for readers without them', async ({
  page,
}) => {
  await page.goto('./#/react/forms')
  // The site is the page's one top heading, as it is for readers without scripts.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('inkbar sandbox')
  await expect(page.locator('[data-scenario-title]')).toHaveText('Fill a form')
  await expect(page.locator('h2[data-scenario-title]')).toHaveCount(1)
  // The page still says what Inkbar is, and links to its site.
  await expect(page.locator('.nav-about')).toContainText(en.shell.about)
  await expect(page.locator('.nav-about a')).toHaveAttribute(
    'href',
    'https://inkbar.dev/'
  )
  await expect(page.locator('[data-static-page]')).toHaveCount(0)
  await expect(page).toHaveTitle('Fill a form · React · Inkbar sandbox')
})

test('a page whose app fails to load shows the page for readers without scripts', async ({
  page,
  request,
}) => {
  await page.route(`**${await appScript(request)}`, (r) => r.abort())
  guard.take(/./)
  await page.goto('./')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Inkbar sandbox')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.getByText(SCENARIOS[0]!.blurb)).toBeVisible()
  // The failed request.
  expect(guard.take(/./).length).toBeGreaterThan(0)
})

test('the root keeps the site title until a scenario is chosen', async ({ page }) => {
  await page.goto('./')
  await expect(page.locator('[data-scenario-viewer] [data-ink-root]')).toHaveAttribute(
    'data-state',
    'ready',
    { timeout: 30_000 }
  )
  // The default scenario shows, under the site's title.
  await expect(page.locator('[data-scenario-title]')).toHaveText(en.scenarios.tour.title)
  await expect(page).toHaveTitle(SITE_TITLE)
  await page.locator('#language-select').selectOption('fr')
  await expect(page.locator('[data-scenario-title]')).toHaveText(fr.scenarios.tour.title)
  await expect(page).toHaveTitle(SITE_TITLE)

  await page
    .getByRole('navigation', { name: fr.shell.scenarios })
    .getByRole('link', { name: fr.scenarios.forms.title, exact: true })
    .click()
  await expect(page).toHaveTitle(
    fr.shell.pageTitle({ scenario: fr.scenarios.forms.title, framework: 'React' })
  )
})

test('an address with a scenario takes its title at once', async ({ page }) => {
  await page.goto('./#/vue/search')
  await expect(page).toHaveTitle(
    en.shell.pageTitle({ scenario: en.scenarios.search.title, framework: 'Vue' })
  )
})
