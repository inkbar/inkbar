import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { createServer } from 'vite'

import { GUIDES, markdownTwin } from '../../src/scenarios/guides.ts'
import { SCENARIOS } from '../../src/scenarios/registry.ts'
import { en } from '../../src/shared/strings/en.ts'
import { FRAMEWORK_ORDER } from '../../src/shell/frameworks.ts'
import { DOCUMENT_NAMES } from '../documents/index.ts'

import {
  AGENT_FILE_PATHS,
  agentFiles,
  DEFINITION,
  headHtml,
  importsOf,
  installLine,
  installLines,
  readSource,
  resolveImport,
  scenarioFiles,
  scenarioMarkdown,
  SITE,
  staticPage,
  structuredData,
  TITLE,
} from './content.ts'
import { commitDate, forAgents, withContent } from './index.ts'

const PREVIEW = 'https://sandbox.inkbar.dev/pr-preview/pr-1/'
const files = agentFiles('/', '2026-11-27')
const previewFiles = agentFiles('/pr-preview/pr-1/', '2026-11-27')
const INDEX_HTML = readFileSync(new URL('../../index.html', import.meta.url), 'utf8')

const escapeHtml = (text: string): string =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

/** The text of `md` outside its fenced code blocks. */
const prose = (md: string): string => md.replace(/^(`{3,})[^\n]*\n[\s\S]*?^\1$/gm, '')

/** The targets of the Markdown links in `text`, outside code. */
const links = (text: string): string[] =>
  [...prose(text).matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]!)

/**
 * Every link is absolute. One on `site` leads to a generated file, a sample document or the
 * page with a real route; any other is on inkbar.dev or github.com.
 */
function assertResolves(
  link: string,
  from: string,
  site: string,
  generated: Record<string, string>
): void {
  assert.match(link, /^https:\/\//, `${from}: ${link} is not absolute`)
  const url = new URL(link)
  if (!link.startsWith(site)) {
    assert.ok(
      ['inkbar.dev', 'github.com'].includes(url.hostname),
      `${from}: ${link} leaves inkbar.dev and github.com and the site`
    )
    return
  }
  const path = url.pathname.slice(new URL(site).pathname.length)
  const documents = DOCUMENT_NAMES.map((name) => `documents/${name}.pdf`)
  assert.ok(
    path === '' || Object.hasOwn(generated, path) || documents.includes(path),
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
    assert.ok(
      llms.includes(`- [${s.title}](${SITE}scenarios/${s.id}.md): ${s.blurb}`),
      s.id
    )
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
  assert.ok(llms.includes('`virtual:inkbar-assets`'))
  assert.ok(llms.includes('`@inkbar/core/vite`'))
})

void test('every link in the generated files is absolute and resolves, in production and a preview', () => {
  for (const [site, generated] of [
    [SITE, files],
    [PREVIEW, previewFiles],
  ] as const)
    for (const [path, text] of Object.entries(generated))
      if (/\.(md|txt)$/.test(path))
        for (const link of links(text)) assertResolves(link, path, site, generated)
  // A preview's files point at the preview.
  assert.ok(previewFiles['llms.txt']!.includes(`](${PREVIEW}scenarios/tour.md)`))
  assert.ok(
    previewFiles['scenarios/forms.md']!.includes(`](${PREVIEW}documents/form.pdf)`)
  )
  assert.ok(!previewFiles['llms.txt']!.includes('](https://sandbox.inkbar.dev/scenarios'))
})

void test("each scenario's Markdown holds the exact source of every file it names and imports", () => {
  for (const s of SCENARIOS) {
    const md = files[`scenarios/${s.id}.md`]!
    assert.ok(md.startsWith(`# ${s.title}\n\n${s.blurb}\n`), s.id)
    assert.ok(md.includes(`](${GUIDES[s.id].url})`), `${s.id}: guide`)
    assert.ok(md.includes(`](${markdownTwin(GUIDES[s.id].url)})`), `${s.id}: guide`)
    assert.ok(md.includes(`](${SITE}documents/${s.document}.pdf)`), `${s.id}: document`)
    assert.ok(md.includes('`virtual:inkbar-assets`'), `${s.id}: assets note`)
    assert.ok(md.includes('\n## Files the scenario imports from the sandbox\n'), s.id)
    const { byFramework, shared, imported } = scenarioFiles(s)
    const named = [...Object.values(byFramework).flat(), ...shared]
    // The scenario file in each framework, then the files the registry names.
    assert.equal(
      named.length,
      4 +
        Object.values(s.frameworkFiles ?? {}).flat().length +
        (s.extraFiles ?? []).length,
      s.id
    )
    const included = [...named, ...imported.files]
    for (const file of included) {
      const code = readSource(file)
      assert.ok(
        md.includes(`\n${code}${code.endsWith('\n') ? '' : '\n'}\`\`\``),
        file.path
      )
      assert.ok(md.includes(`Path in the repository: \`${file.repoPath}\``), file.path)
    }
    // Shown once each.
    for (const file of included)
      assert.equal(
        md.split(`Path in the repository: \`${file.repoPath}\``).length,
        2,
        `${s.id}: ${file.path}`
      )
    // A listed file's relative imports are all included. A run-time import of any included
    // file is included too. Anything else is named, with why it is left out.
    const listed = new Set(named.map((f) => f.path))
    const paths = new Set(included.map((f) => f.path))
    for (const file of included)
      for (const { specifier, typeOnly } of importsOf(readSource(file)))
        if (specifier.startsWith('.')) {
          const target = resolveImport(file.path, specifier)
          if (paths.has(target)) continue
          if (!target.startsWith('src/')) {
            assert.ok(md.includes(`also imports \`${target}\``), `${s.id}: ${target}`)
            continue
          }
          assert.ok(
            typeOnly && !listed.has(file.path),
            `${s.id}: ${file.path} imports ${target}`
          )
          assert.ok(
            md.includes(`\`${file.path}\` imports only types from \`${target}\``),
            `${s.id}: ${target}`
          )
        }
    for (const lang of ['tsx', 'vue', 'svelte', 'ts'])
      assert.ok(md.includes(`\`\`\`${lang}\n`))
  }
  // The helpers every scenario imports.
  const forms = files['scenarios/forms.md']!
  for (const path of [
    'src/frameworks/types.ts',
    'src/shared/signatures.ts',
    'src/shared/file-up.ts',
    'src/shared/form.ts',
  ])
    assert.ok(forms.includes(`\`apps/sandbox/${path}\``), path)
  // A props type does not bring in the registry, the strings or the plugin.
  for (const path of [
    'src/plugin/suggestions.ts',
    'src/plugin/suggestions-text.ts',
    'src/scenarios/registry.ts',
    'src/shared/strings/en.ts',
  ]) {
    assert.ok(!forms.includes(`Path in the repository: \`apps/sandbox/${path}\``), path)
    assert.ok(!forms.includes(readSource({ path, repoPath: '', url: '' })), path)
  }
  // The plugin scenario has the plugin, from the registry's extra files.
  assert.ok(
    files['scenarios/redactions.md']!.includes(
      'Path in the repository: `apps/sandbox/src/plugin/suggestions.ts`'
    )
  )
})

void test('type-only imports are told apart from run-time ones', () => {
  assert.deepEqual(
    importsOf(
      [
        "import type { A } from './a'",
        "import { type B, type C } from './b'",
        "import { type D, e } from './c'",
        "import f from './d'",
        "import './e.css'",
        "export type { G } from './f'",
        "export { h } from './g'",
        'import {',
        '  type I,',
        '  type J,',
        "} from './h'",
        "const k = import('./i')",
      ].join('\n')
    ),
    [
      { specifier: './a', typeOnly: true },
      { specifier: './b', typeOnly: true },
      { specifier: './c', typeOnly: false },
      { specifier: './d', typeOnly: false },
      { specifier: './f', typeOnly: true },
      { specifier: './g', typeOnly: false },
      { specifier: './h', typeOnly: true },
      { specifier: './e.css', typeOnly: false },
      { specifier: './i', typeOnly: false },
    ]
  )
})

void test('the install line names every Inkbar package the files import', () => {
  const redactions = SCENARIOS.find((s) => s.id === 'redactions')!
  assert.equal(
    installLine(redactions, 'react'),
    'pnpm add @inkbar/react @inkbar/core @inkbar/theme @inkbar/icons'
  )
  assert.equal(
    installLine(redactions, 'vue'),
    'pnpm add @inkbar/vue @inkbar/core @inkbar/theme @inkbar/icons'
  )
  assert.equal(
    installLine(redactions, 'svelte'),
    'pnpm add @inkbar/svelte @inkbar/core @inkbar/theme @inkbar/icons'
  )
  assert.ok(
    files['scenarios/redactions.md']!.includes(
      'Install: `pnpm add @inkbar/react @inkbar/core @inkbar/theme @inkbar/icons`'
    )
  )
  // A package a copied file imports only for types still counts: the copy must compile.
  // shared/file-up.ts, which every scenario copies, takes IconNode from @inkbar/icons.
  const forms = SCENARIOS.find((s) => s.id === 'forms')!
  assert.equal(
    installLine(forms, 'vanilla'),
    'pnpm add @inkbar/core @inkbar/theme @inkbar/icons'
  )
  // The Code tab reads the same lines.
  for (const s of SCENARIOS)
    for (const f of FRAMEWORK_ORDER)
      assert.equal(installLines()[s.id]![f], installLine(s, f))
  // Only published packages, the framework's own first.
  const published = ['core', 'theme', 'vue', 'react', 'svelte', 'icons', 'engine']
  for (const s of SCENARIOS)
    for (const f of FRAMEWORK_ORDER) {
      const names = installLine(s, f).split(' ').slice(2)
      for (const name of names)
        assert.ok(
          published.includes(name.replace('@inkbar/', '')),
          `${s.id} ${f}: ${name}`
        )
      assert.ok(names.includes('@inkbar/core') && names.includes('@inkbar/theme'))
    }
})

void test('llms-full.txt has one title, every scenario a level down, then each helper once', () => {
  const full = files['llms-full.txt']!
  assert.ok(full.startsWith(files['llms.txt']!.split('\n## Scenarios')[0]!))
  for (const s of SCENARIOS) assert.ok(full.includes(scenarioMarkdown(s, SITE, 2)), s.id)
  const helpers = new Set(
    SCENARIOS.flatMap((s) => scenarioFiles(s).imported.files.map((f) => f.path))
  )
  assert.ok(helpers.size > 0)
  const [, tail] = full.split('\n## Sandbox files the scenarios import\n')
  assert.ok(tail)
  for (const path of helpers) {
    assert.equal(
      full.split(`Path in the repository: \`apps/sandbox/${path}\``).length,
      2,
      path
    )
    assert.ok(tail.includes(`\n### ${path}\n`), path)
  }
  // Each scenario names its helpers rather than repeating them.
  for (const s of SCENARIOS)
    for (const f of scenarioFiles(s).imported.files)
      assert.ok(
        scenarioMarkdown(s, SITE, 2).includes(`\`${f.path}\``),
        `${s.id}: ${f.path}`
      )
  assert.equal(prose(full).match(/^# /gm)?.length, 1)
  for (const s of SCENARIOS) assert.ok(prose(full).includes(`\n## ${s.title}\n`), s.id)
})

void test('the structured data describes the sandbox and its scenarios', () => {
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
  assert.equal(data.operatingSystem, 'Web browser')
  assert.deepEqual(data.inLanguage, ['en', 'fr', 'de'])
  assert.deepEqual(data.about, {
    '@type': ['SoftwareApplication', 'SoftwareSourceCode'],
    name: 'Inkbar',
    url: 'https://inkbar.dev/',
    codeRepository: 'https://github.com/inkbar/inkbar',
  })
  const parts = data.hasPart as Record<string, unknown>[]
  assert.equal(parts.length, SCENARIOS.length)
  for (const [i, s] of SCENARIOS.entries()) {
    assert.equal(parts[i]!['@type'], 'SoftwareSourceCode')
    assert.equal(parts[i]!.name, s.title)
    assert.equal(parts[i]!.description, s.blurb)
    assert.equal(parts[i]!.url, `${SITE}scenarios/${s.id}.md`)
    assert.equal(
      parts[i]!.codeRepository,
      `https://github.com/inkbar/inkbar/tree/main/apps/sandbox/src/scenarios/${s.id}`
    )
    assert.deepEqual(parts[i]!.programmingLanguage, [
      'TypeScript',
      'TSX',
      'Vue',
      'Svelte',
    ])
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
    assert.ok(html.includes(`<a href="#/react/${id}">Open it in the sandbox</a>`), id)
    assert.ok(html.includes(`href="${GUIDES[id as keyof typeof GUIDES].url}"`), id)
    for (const file of ['react.tsx', 'vue.vue', 'svelte.svelte', 'vanilla.ts'])
      assert.ok(
        html.includes(
          `href="https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/${id}/${file}"`
        ),
        `${id} ${file}`
      )
  }
  for (const href of [
    'https://inkbar.dev/docs/quickstart/',
    'https://inkbar.dev/llms.txt',
    'llms.txt',
    'index.md',
  ])
    assert.ok(html.includes(`href="${href}"`), href)
  assert.ok(html.includes('<code>pnpm add @inkbar/vue @inkbar/core @inkbar/theme</code>'))
  // Inside #app, where the app replaces it.
  assert.ok(
    html.includes('<div id="app">\n    <main class="static-page" data-static-page>')
  )
  assert.equal(staticPage().match(/<main[\s>]/g)?.length, 1)
  // index.md says the same, with absolute links.
  const md = files['index.md']!
  for (const s of SCENARIOS) {
    assert.ok(md.includes(`\n### ${s.title}\n\n${s.blurb}\n`), s.id)
    assert.ok(md.includes(`- [Open it in the sandbox](${SITE}#/react/${s.id})`), s.id)
  }
})

void test('the head names the production page and asks a preview not to be indexed', () => {
  const site = withContent(INDEX_HTML, '/')
  assert.ok(site.includes('<link rel="canonical" href="https://sandbox.inkbar.dev/" />'))
  assert.ok(
    site.includes('<link rel="alternate" type="text/markdown" href="/index.md" />')
  )
  assert.ok(
    site.includes(
      '<link rel="alternate" type="text/plain" href="/llms.txt" title="llms.txt" />'
    )
  )
  for (const tag of [
    '<meta property="og:url" content="https://sandbox.inkbar.dev/" />',
    '<meta property="og:image" content="https://inkbar.dev/og.png" />',
    '<meta property="og:image:width" content="1200" />',
    '<meta property="og:image:height" content="630" />',
    '<meta property="og:locale" content="en_GB" />',
  ])
    assert.ok(site.includes(tag), tag)
  assert.match(site, /<meta property="og:image:alt" content="[^"]+" \/>/)
  assert.ok(!site.includes('noindex'))
  assert.equal(site.match(/<title>/g)?.length, 1)
  assert.ok(site.includes(`<title>${TITLE}</title>`))
  assert.ok(TITLE.length <= 60, `${TITLE.length}`)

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

void test('robots.txt allows the site and every use of it, keeps previews out and names the sitemap', () => {
  const robots =
    'User-agent: *\nContent-Signal: search=yes, ai-input=yes, ai-train=yes\nAllow: /\nDisallow: /pr-preview/\n\nSitemap: https://sandbox.inkbar.dev/sitemap.xml\n'
  assert.equal(files['robots.txt'], robots)
  assert.equal(previewFiles['robots.txt'], robots)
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

void test('sitemap.xml is well formed and lists the page alone', () => {
  const sitemap = files['sitemap.xml']!
  assert.ok(sitemap.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n'))
  assert.ok(
    sitemap.includes('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">')
  )
  assertWellFormed(sitemap)
  const locs = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1])
  assert.deepEqual(locs, [SITE])
  assert.ok(sitemap.includes('<lastmod>2026-11-27</lastmod>'))
  // Without a date there is no lastmod.
  const undated = agentFiles('/', undefined)['sitemap.xml']!
  assertWellFormed(undated)
  assert.ok(!undated.includes('lastmod'))
})

void test('the not-found page stands alone, stays out of search and leads back to the sandbox', () => {
  const page = files['404.html']!
  assert.ok(page.includes('<meta name="robots" content="noindex" />'))
  assert.ok(page.includes('<title>Page not found · Inkbar sandbox</title>'))
  assert.equal(page.match(/<h1>/g)?.length, 1)
  // It is served for addresses at any depth, so nothing in it is relative.
  const addresses = [...page.matchAll(/(?:href|src)="([^"]*)"/g)].map((m) => m[1]!)
  assert.deepEqual(addresses, [
    'https://sandbox.inkbar.dev/favicon.svg',
    SITE,
    'https://inkbar.dev/docs/',
  ])
  assert.ok(!page.includes('<script'))
  assert.ok(!page.includes('<link rel="stylesheet"'))
})

void test('each old framework address names the sandbox as the page to index', () => {
  for (const framework of ['react', 'vue', 'svelte', 'vanilla', 'plugin']) {
    const page = readFileSync(
      new URL(`../../${framework}/index.html`, import.meta.url),
      'utf8'
    )
    assert.ok(page.includes(`<link rel="canonical" href="${SITE}" />`), framework)
    assert.match(page, /<meta http-equiv="refresh" content="0; url=\.\.\/#\//, framework)
  }
})

void test("the sitemap's date is the commit's", () => {
  assert.match(commitDate() ?? '', /^\d{4}-\d{2}-\d{2}$/)
})

void test('the file names the dev server answers to are the files made', () => {
  assert.deepEqual([...AGENT_FILE_PATHS].sort(), Object.keys(files).sort())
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
    const served = agentFiles('/sandbox/', commitDate())
    const want: Record<string, RegExp> = {
      'llms.txt': /^text\/plain/,
      'llms-full.txt': /^text\/plain/,
      'robots.txt': /^text\/plain/,
      'index.md': /^text\/markdown/,
      'scenarios/forms.md': /^text\/markdown/,
      'sitemap.xml': /^application\/xml/,
      '404.html': /^text\/html/,
    }
    for (const [path, type] of Object.entries(want)) {
      const res = await fetch(`${origin}/sandbox/${path}`)
      assert.equal(res.status, 200, path)
      assert.match(res.headers.get('content-type') ?? '', type, path)
      assert.equal(await res.text(), served[path], path)
    }
    // A name it does not make is left to the rest of the server.
    const unknown = await fetch(`${origin}/sandbox/scenarios/nothing.md`)
    assert.doesNotMatch(unknown.headers.get('content-type') ?? '', /markdown/)
    const page = await (await fetch(`${origin}/sandbox/`)).text()
    assert.ok(page.includes('<h1>Inkbar sandbox</h1>'))
    assert.ok(page.includes('<meta name="robots" content="noindex" />'))
  } finally {
    await server.close()
  }
})
