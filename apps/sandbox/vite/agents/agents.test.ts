import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { createServer } from 'vite'

import { GUIDES } from '../../src/scenarios/guides.ts'
import { SCENARIOS } from '../../src/scenarios/registry.ts'
import { en } from '../../src/shared/strings/en.ts'
import { FRAMEWORK_ORDER } from '../../src/shell/frameworks.ts'
import { DOCUMENT_NAMES } from '../documents/index.ts'

import {
  agentFiles,
  DEFINITION,
  frameworkFiles,
  headHtml,
  readSource,
  scenarioMarkdown,
  sharedFiles,
  SITE,
  staticPage,
  structuredData,
} from './content.ts'
import { forAgents, withContent } from './index.ts'

const files = agentFiles('2026-11-27')
const INDEX_HTML = readFileSync(new URL('../../index.html', import.meta.url), 'utf8')

const escapeHtml = (text: string): string =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

/** The targets of the Markdown links in `text`. */
const links = (text: string): string[] =>
  [...text.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]!)

/** A relative link in a file at `from` (a path under the base) leads to a generated file. */
function assertResolves(link: string, from: string): void {
  const url = new URL(link, new URL(from, SITE))
  if (url.origin !== new URL(SITE).origin) {
    assert.ok(
      ['inkbar.dev', 'github.com'].includes(url.hostname) && url.protocol === 'https:',
      `${from}: ${link} leaves inkbar.dev and github.com`
    )
    return
  }
  const path = url.pathname.slice(1)
  const documents = DOCUMENT_NAMES.map((name) => `documents/${name}.pdf`)
  assert.ok(
    path === '' || Object.hasOwn(files, path) || documents.includes(path),
    `${from}: ${link} leads to no generated file`
  )
  if (url.hash) {
    const [framework, scenario] = url.hash.replace(/^#\//, '').split('/')
    assert.ok(FRAMEWORK_ORDER.includes(framework as never), `${from}: ${link}`)
    assert.ok(
      SCENARIOS.some((s) => s.id === scenario),
      `${from}: ${link}`
    )
  }
}

void test('llms.txt lists every scenario with its blurb, and every link resolves', () => {
  const llms = files['llms.txt']!
  assert.match(llms, /^# Inkbar sandbox\n\n> /)
  for (const s of SCENARIOS)
    assert.ok(llms.includes(`- [${s.title}](scenarios/${s.id}.md): ${s.blurb}`), s.id)
  for (const section of ['## Scenarios', '## Inkbar'])
    assert.ok(llms.includes(`\n${section}\n`), section)
  for (const url of [
    'https://inkbar.dev/docs/quickstart.md',
    'https://inkbar.dev/llms.txt',
    'https://inkbar.dev/llms-full.txt',
    'https://github.com/inkbar/inkbar',
  ])
    assert.ok(links(llms).includes(url), url)
  // The deep links name the framework ids the routes use.
  assert.ok(llms.includes('`react`, `vue`, `svelte` and `vanilla`'))
  assert.ok(llms.includes('https://sandbox.inkbar.dev/#/<framework>/<scenario>'))
  assert.ok(llms.includes('?lang=fr') && llms.includes('?lang=de'))
  for (const link of links(llms)) assertResolves(link, 'llms.txt')
})

void test('every link in the Markdown files resolves', () => {
  for (const [path, text] of Object.entries(files))
    if (/\.(md|txt)$/.test(path))
      for (const link of links(text)) assertResolves(link, path)
})

void test("each scenario's Markdown holds the exact source of every file it names", () => {
  for (const s of SCENARIOS) {
    const md = files[`scenarios/${s.id}.md`]!
    assert.ok(md.startsWith(`# ${s.title}\n\n${s.blurb}\n`), s.id)
    assert.ok(md.includes(`](${GUIDES[s.id].url})`), `${s.id}: guide`)
    assert.ok(md.includes(`](../documents/${s.document}.pdf)`), `${s.id}: document`)
    const named = [
      ...FRAMEWORK_ORDER.flatMap((f) => frameworkFiles(s, f)),
      ...sharedFiles(s),
    ]
    // The scenario file in each framework, then the files the registry names.
    assert.equal(
      named.length,
      4 +
        Object.values(s.frameworkFiles ?? {}).flat().length +
        (s.extraFiles ?? []).length,
      s.id
    )
    for (const file of named) {
      const code = readSource(file)
      assert.ok(
        md.includes(`\n${code}${code.endsWith('\n') ? '' : '\n'}\`\`\``),
        file.path
      )
      assert.ok(md.includes(`Path in the repository: \`${file.repoPath}\``), file.path)
    }
    for (const lang of ['tsx', 'vue', 'svelte', 'ts'])
      assert.ok(md.includes(`\`\`\`${lang}\n`))
  }
})

void test('llms-full.txt is the introduction, then every scenario with links from the root', () => {
  const full = files['llms-full.txt']!
  assert.ok(full.startsWith(files['llms.txt']!.split('\n## Scenarios')[0]!))
  for (const s of SCENARIOS) assert.ok(full.includes(scenarioMarkdown(s, './')), s.id)
})

void test('the structured data describes the sandbox and its eleven scenarios', () => {
  const head = headHtml('/')
  const json = /<script type="application\/ld\+json">(.*?)<\/script>/s.exec(head)?.[1]
  assert.ok(json)
  const data = JSON.parse(json) as Record<string, unknown>
  assert.deepEqual(data, structuredData())
  assert.equal(data['@context'], 'https://schema.org')
  assert.equal(data['@type'], 'WebApplication')
  for (const key of [
    'name',
    'url',
    'description',
    'applicationCategory',
    'operatingSystem',
    'browserRequirements',
    'isAccessibleForFree',
    'offers',
    'inLanguage',
    'author',
    'about',
  ])
    assert.ok(key in data, key)
  assert.equal(data.url, SITE)
  assert.deepEqual(data.inLanguage, ['en', 'fr', 'de'])
  assert.deepEqual(data.about, {
    '@type': 'SoftwareApplication',
    name: 'Inkbar',
    url: 'https://inkbar.dev/',
  })
  const parts = data.hasPart as Record<string, string>[]
  assert.equal(parts.length, 11)
  for (const [i, s] of SCENARIOS.entries()) {
    assert.equal(parts[i]!['@type'], 'SoftwareSourceCode')
    assert.equal(parts[i]!.name, s.title)
    assert.equal(parts[i]!.description, s.blurb)
    assert.equal(parts[i]!.url, `${SITE}scenarios/${s.id}.md`)
    assert.equal(parts[i]!.codeRepository, 'https://github.com/inkbar/inkbar')
    assert.equal(parts[i]!.programmingLanguage, 'TypeScript')
  }
})

void test("the page's HTML holds each scenario's title and blurb from the English strings", () => {
  const html = withContent(INDEX_HTML, '/')
  assert.equal(html.match(/<h1[\s>]/g)?.length, 1)
  assert.ok(html.includes('<h1>Inkbar sandbox</h1>'))
  assert.ok(html.includes(escapeHtml(DEFINITION)))
  const words = DEFINITION.split(/\s+/).length
  assert.ok(words >= 40 && words <= 60, `${words} words`)
  for (const [id, text] of Object.entries(en.scenarios)) {
    assert.ok(html.includes(`<h3>${escapeHtml(text.title)}</h3>`), id)
    assert.ok(html.includes(`<p>${escapeHtml(text.blurb)}</p>`), id)
    assert.ok(html.includes(`href="scenarios/${id}.md"`), id)
    assert.ok(html.includes(`href="${GUIDES[id as keyof typeof GUIDES].url}"`), id)
    for (const file of ['react.tsx', 'vue.vue', 'svelte.svelte', 'vanilla.ts'])
      assert.ok(
        html.includes(
          `href="https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/${id}/${file}"`
        ),
        `${id} ${file}`
      )
  }
  assert.ok(html.includes('href="https://inkbar.dev/docs/quickstart/"'))
  assert.ok(html.includes('href="https://inkbar.dev/llms.txt"'))
  assert.ok(html.includes('<code>pnpm add @inkbar/vue @inkbar/core @inkbar/theme</code>'))
  // Inside #app, where the app replaces it.
  assert.ok(
    html.includes('<div id="app">\n    <main class="static-page" data-static-page>')
  )
  assert.equal(staticPage().match(/<main[\s>]/g)?.length, 1)
})

void test('the head names the production page and asks a preview not to be indexed', () => {
  const site = withContent(INDEX_HTML, '/')
  assert.ok(site.includes('<link rel="canonical" href="https://sandbox.inkbar.dev/" />'))
  assert.ok(
    site.includes('<link rel="alternate" type="text/markdown" href="/index.md" />')
  )
  assert.ok(
    site.includes('<meta property="og:url" content="https://sandbox.inkbar.dev/" />')
  )
  assert.ok(
    site.includes('<meta property="og:image" content="https://inkbar.dev/og.png" />')
  )
  assert.ok(!site.includes('noindex'))
  assert.equal(site.match(/<title>/g)?.length, 1)

  const preview = withContent(INDEX_HTML, '/pr-preview/pr-1/')
  assert.ok(preview.includes('<meta name="robots" content="noindex" />'))
  assert.ok(
    preview.includes('<link rel="canonical" href="https://sandbox.inkbar.dev/" />')
  )
  assert.ok(
    preview.includes(
      '<link rel="alternate" type="text/markdown" href="/pr-preview/pr-1/index.md" />'
    )
  )
  assert.ok(!preview.includes('canonical" href="https://sandbox.inkbar.dev/pr-preview'))
})

void test('the description is about 150 characters', () => {
  const description = /<meta name="description" content="([^"]+)"/.exec(
    headHtml('/')
  )?.[1]
  assert.ok(description)
  assert.ok(
    description.length >= 120 && description.length <= 160,
    `${description.length}`
  )
})

void test('robots.txt allows the site, keeps previews out and names the sitemap', () => {
  assert.equal(
    files['robots.txt'],
    'User-agent: *\nAllow: /\nDisallow: /pr-preview/\n\nSitemap: https://sandbox.inkbar.dev/sitemap.xml\n'
  )
})

/** Checks that `xml` is well formed: one root, every tag closed in order, entities escaped. */
function assertWellFormed(xml: string): void {
  const body = xml.replace(/^<\?xml [^?]*\?>\s*/, '')
  const stack: string[] = []
  let roots = 0
  for (const m of body.matchAll(/<(\/?)([\w:]+)[^>]*?(\/?)>|([^<]+)/g)) {
    const [, close, name, selfClose, text] = m
    if (text !== undefined) {
      assert.ok(stack.length > 0 || !text.trim(), 'text outside the root')
      assert.doesNotMatch(text, /&(?!(amp|lt|gt|quot|apos);)/, 'an unescaped &')
      continue
    }
    if (close) assert.equal(stack.pop(), name)
    else if (!selfClose) {
      if (stack.length === 0) roots++
      stack.push(name!)
    }
  }
  assert.deepEqual(stack, [])
  assert.equal(roots, 1)
}

void test('sitemap.xml is well formed and lists the page and each scenario', () => {
  const sitemap = files['sitemap.xml']!
  assert.ok(sitemap.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n'))
  assert.ok(
    sitemap.includes('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">')
  )
  assertWellFormed(sitemap)
  const locs = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1])
  assert.deepEqual(locs, [SITE, ...SCENARIOS.map((s) => `${SITE}scenarios/${s.id}.md`)])
  assert.equal(sitemap.match(/<lastmod>2026-11-27<\/lastmod>/g)?.length, locs.length)
})

void test('the dev server serves every file under the base with a text type', async () => {
  const server = await createServer({
    configFile: false,
    root: new URL('../../', import.meta.url).pathname,
    base: '/sandbox/',
    logLevel: 'silent',
    plugins: [forAgents()],
    server: { port: 0, strictPort: false, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  })
  try {
    await server.listen()
    const address = server.httpServer!.address()
    assert.ok(address && typeof address === 'object')
    const origin = `http://localhost:${address.port}`
    const want: Record<string, RegExp> = {
      'llms.txt': /^text\/plain/,
      'llms-full.txt': /^text\/plain/,
      'robots.txt': /^text\/plain/,
      'index.md': /^text\/markdown/,
      'scenarios/forms.md': /^text\/markdown/,
      'sitemap.xml': /^application\/xml/,
    }
    for (const [path, type] of Object.entries(want)) {
      const res = await fetch(`${origin}/sandbox/${path}`)
      assert.equal(res.status, 200, path)
      assert.match(res.headers.get('content-type') ?? '', type, path)
      // The dev server dates the sitemap today.
      const undated = (text: string) => text.replace(/<lastmod>[^<]*/g, '<lastmod>')
      assert.equal(undated(await res.text()), undated(files[path]!), path)
    }
    const page = await (await fetch(`${origin}/sandbox/`)).text()
    assert.ok(page.includes('<h1>Inkbar sandbox</h1>'))
    assert.ok(page.includes('<meta name="robots" content="noindex" />'))
  } finally {
    await server.close()
  }
})
