/*
 * What a reader without scripts, a crawler or an agent gets from the sandbox: the page's content
 * as HTML inside index.html, the head's metadata, and the files beside it (llms.txt, a Markdown
 * file per scenario, robots.txt and a sitemap). All of it is made from the registry, the English
 * strings and the scenario files the Code tab shows, with the sandbox files they import, so it
 * changes when they do.
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { posix } from 'node:path'

import { SCENARIO_FILE } from '../../src/frameworks/files.ts'
import { GUIDES, markdownTwin } from '../../src/scenarios/guides.ts'
import { SCENARIOS, type Scenario } from '../../src/scenarios/registry.ts'
import {
  FRAMEWORK_ORDER,
  FRAMEWORKS,
  type FrameworkId,
} from '../../src/shell/frameworks.ts'
import { langFor } from '../highlight.ts'

/** The production site. The canonical link, the cards, the structured data and the sitemap name it. */
export const SITE = 'https://sandbox.inkbar.dev/'
export const REPO = 'https://github.com/inkbar/inkbar'
const SOURCE = `${REPO}/blob/main/apps/sandbox/`
const TREE = `${REPO}/tree/main/apps/sandbox/`
const DOCS = 'https://inkbar.dev/docs/'
const QUICKSTART = 'https://inkbar.dev/docs/quickstart/'
const IMAGE = 'https://inkbar.dev/og.png'
/** The scenario the sandbox opens when the address names none. */
const DEFAULT_FRAMEWORK: FrameworkId = 'react'

const SANDBOX_DIR = new URL('../../', import.meta.url)

/**
 * The address a build served from `base` lives at: the production site for `/`, a preview's
 * own sub-path otherwise. Links in the generated files start here, so they work as bare text
 * and a preview's files point at the preview.
 */
export const siteFor = (base: string): string => new URL(base, SITE).href

const NUMBERS = [
  'no',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
  'twenty',
]
const count = (n: number): string => NUMBERS[n] ?? String(n)

export const TITLE = 'Inkbar sandbox: PDF viewer and editor in React, Vue, Svelte'

export const DESCRIPTION =
  'Fill forms, highlight, add notes, draw, sign and redact in the Inkbar PDF viewer, then read the code for each scenario in React, Vue, Svelte and TypeScript.'

const IMAGE_ALT = 'Inkbar: open-source PDF viewer and editor for the web'

/** What Inkbar and the sandbox are, in a paragraph that stands on its own. */
export const DEFINITION = `Inkbar is an open-source PDF viewer and editor for the browser, free under the MIT licence, with bindings for React, Vue and Svelte and a TypeScript API. The Inkbar sandbox runs it on sample documents in ${count(SCENARIOS.length)} scenarios, from form filling to a plugin that suggests redactions, and shows the source of each in React, Vue, Svelte and TypeScript.`

export const NEEDS_SCRIPTS = 'The viewers on this page need JavaScript to run.'

/** What `llms.txt` and the structured data say the sandbox is. */
const SUMMARY = `The Inkbar sandbox runs Inkbar, an open-source PDF viewer and editor for the browser (MIT licence), in ${count(SCENARIOS.length)} scenarios on sample documents. Each scenario is written in React, Vue, Svelte and plain TypeScript, and links to its source, the sandbox files it imports and the docs guide it demonstrates.`

const ASSETS_NOTE = `Every scenario imports \`virtual:inkbar-assets\`, which Inkbar's Vite plugin (\`inkbar()\` from \`@inkbar/core/vite\`) provides. It exports \`assets\`: the URLs of the PDF engine and its worker, the fallback fonts and the files that run a form's scripts. The [Quickstart](${QUICKSTART}) ([Markdown](${markdownTwin(QUICKSTART)})) shows how to add the plugin.`

/* ---------------------------------------------------------------------------------------------
 * The files a scenario is made of.
 */

/** A path inside `apps/sandbox/`, as the registry names files. */
export interface SourcePath {
  path: string
  /** The path from the repository's root. */
  repoPath: string
  url: string
}

const sourcePath = (path: string): SourcePath => ({
  path,
  repoPath: `apps/sandbox/${path}`,
  url: SOURCE + path,
})

/** The file a framework's version of a scenario is written in, then that framework's own files. */
export function frameworkFiles(s: Scenario, framework: FrameworkId): SourcePath[] {
  return [
    `src/scenarios/${s.id}/${SCENARIO_FILE[framework]}`,
    ...(s.frameworkFiles?.[framework] ?? []),
  ].map(sourcePath)
}

/** Files every framework's version uses, such as a plugin. */
export const sharedFiles = (s: Scenario): SourcePath[] =>
  (s.extraFiles ?? []).map(sourcePath)

const sources = new Map<string, string>()
export function readSource(file: SourcePath): string {
  let code = sources.get(file.path)
  if (code === undefined)
    sources.set(file.path, (code = readFileSync(new URL(file.path, SANDBOX_DIR), 'utf8')))
  return code
}

const IMPORT = /(?:\bfrom|\bimport)\s*\(?\s*['"]([^'"]+)['"]/g

/** Every module a file imports, as written: `./x`, `@inkbar/core/dom`, `virtual:inkbar-assets`. */
export const importsOf = (code: string): string[] =>
  [...code.matchAll(IMPORT)].map((m) => m[1]!)

const isFile = (path: string): boolean => {
  const url = new URL(path, SANDBOX_DIR)
  return existsSync(url) && statSync(url).isFile()
}

/** The file a relative import names, as a path inside `apps/sandbox/`. */
export function resolveImport(from: string, specifier: string): string {
  const base = posix.normalize(posix.join(posix.dirname(from), specifier.split('?')[0]!))
  const found = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find(isFile)
  if (!found) throw new Error(`${from} imports ${specifier}, which is not a file`)
  return found
}

/** Sandbox files that `start` import, directly or through each other, and are not in `start`. */
interface Imported {
  files: SourcePath[]
  /** Imports that leave `src/`, which the files name but are not included. */
  outside: { from: string; path: string }[]
}

function importedFiles(start: SourcePath[]): Imported {
  const listed = new Set(start.map((f) => f.path))
  const seen = new Set<string>(listed)
  const queue = [...listed]
  const outside: Imported['outside'] = []
  for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
    for (const specifier of importsOf(readSource(sourcePath(path)))) {
      if (!specifier.startsWith('.')) continue
      const target = resolveImport(path, specifier)
      if (!target.startsWith('src/')) {
        outside.push({ from: path, path: target })
        continue
      }
      if (seen.has(target)) continue
      seen.add(target)
      queue.push(target)
    }
  }
  return {
    files: [...seen]
      .filter((path) => !listed.has(path))
      .sort()
      .map(sourcePath),
    outside,
  }
}

/** Every file a scenario's Markdown shows, by framework, shared, and imported from the sandbox. */
export function scenarioFiles(s: Scenario): {
  byFramework: Record<FrameworkId, SourcePath[]>
  shared: SourcePath[]
  imported: Imported
} {
  const byFramework = Object.fromEntries(
    FRAMEWORK_ORDER.map((f) => [f, frameworkFiles(s, f)])
  ) as Record<FrameworkId, SourcePath[]>
  const shared = sharedFiles(s)
  return {
    byFramework,
    shared,
    imported: importedFiles([...Object.values(byFramework).flat(), ...shared]),
  }
}

/** The `@inkbar/*` package a specifier names, if it names one. */
const inkbarPackage = (specifier: string): string | undefined =>
  /^(@inkbar\/[^/]+)/.exec(specifier)?.[1]

/**
 * The install line for a framework's version of a scenario: the framework's own packages, then
 * any other `@inkbar/*` package its files, the shared files or the sandbox files they import
 * name.
 */
export function installLine(s: Scenario, framework: FrameworkId): string {
  const base = FRAMEWORKS[framework].install.split(' ').slice(2)
  const own = [...frameworkFiles(s, framework), ...sharedFiles(s)]
  const files = [...own, ...importedFiles(own).files]
  const named = new Set(
    files.flatMap((file) =>
      importsOf(readSource(file)).flatMap((specifier) => inkbarPackage(specifier) ?? [])
    )
  )
  const more = [...named].filter((name) => !base.includes(name)).sort()
  return `pnpm add ${[...base, ...more].join(' ')}`
}

export const scenarioMarkdownPath = (s: Scenario): string => `scenarios/${s.id}.md`
const sampleDocument = (s: Scenario): string => `documents/${s.document}.pdf`
const route = (framework: FrameworkId, s: Scenario): string => `#/${framework}/${s.id}`

const escapeHtml = (text: string): string =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

/* ---------------------------------------------------------------------------------------------
 * The page's content in HTML, for anything that does not run the app. Links are relative.
 */

/** The page's content, placed inside `#app`. The app replaces it when it starts. */
export function staticPage(): string {
  const scenarios = SCENARIOS.map((s) => {
    const guide = GUIDES[s.id]
    const sources = FRAMEWORK_ORDER.map((f) => {
      const [file] = frameworkFiles(s, f)
      return `<a href="${file!.url}">${FRAMEWORKS[f].name}</a>`
    }).join(', ')
    return `
      <li id="scenario-${s.id}">
        <h3>${escapeHtml(s.title)}</h3>
        <p>${escapeHtml(s.blurb)}</p>
        <ul class="static-links">
          <li><a href="${route(DEFAULT_FRAMEWORK, s)}">Open it in the sandbox</a></li>
          <li>Guide: <a href="${guide.url}">${escapeHtml(guide.title)}</a></li>
          <li>Code on GitHub: ${sources}</li>
          <li><a href="${scenarioMarkdownPath(s)}">All the code as Markdown</a></li>
        </ul>
      </li>`
  }).join('')
  const installs = FRAMEWORK_ORDER.map(
    (f) => `
        <li>${FRAMEWORKS[f].name}: <code>${FRAMEWORKS[f].install}</code></li>`
  ).join('')
  return `
    <main class="static-page" data-static-page>
      <h1>Inkbar sandbox</h1>
      <p class="static-lede">${escapeHtml(DEFINITION)}</p>
      <p>${NEEDS_SCRIPTS}</p>
      <section aria-labelledby="static-scenarios">
        <h2 id="static-scenarios">Scenarios</h2>
        <ul class="static-scenarios">${scenarios}
        </ul>
      </section>
      <section aria-labelledby="static-use">
        <h2 id="static-use">Use Inkbar in your app</h2>
        <p>Install the package for your framework:</p>
        <ul class="static-installs">${installs}
        </ul>
        <ul class="static-links">
          <li><a href="${QUICKSTART}">Quickstart</a></li>
          <li><a href="${DOCS}">Documentation</a></li>
          <li><a href="${REPO}">Source on GitHub</a></li>
          <li><a href="https://inkbar.dev/llms.txt">Inkbar's documentation for agents (llms.txt)</a></li>
          <li><a href="llms.txt">This sandbox for agents (llms.txt)</a></li>
          <li><a href="index.md">This page as Markdown</a></li>
        </ul>
      </section>
    </main>
    `
}

/* ---------------------------------------------------------------------------------------------
 * The head: description, canonical link, cards and structured data.
 */

const absolute = (path: string): string => new URL(path, SITE).href

export function structuredData(): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: 'Inkbar sandbox',
    url: SITE,
    description: SUMMARY,
    applicationCategory: 'DeveloperApplication',
    operatingSystem: 'Web browser',
    browserRequirements: 'Requires JavaScript.',
    isAccessibleForFree: true,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    inLanguage: ['en', 'fr', 'de'],
    license: 'https://opensource.org/license/mit',
    author: { '@type': 'Person', name: 'Edward Coleridge Smith' },
    about: {
      '@type': ['SoftwareApplication', 'SoftwareSourceCode'],
      name: 'Inkbar',
      url: 'https://inkbar.dev/',
      codeRepository: REPO,
    },
    hasPart: SCENARIOS.map((s) => ({
      '@type': 'SoftwareSourceCode',
      name: s.title,
      description: s.blurb,
      url: absolute(scenarioMarkdownPath(s)),
      codeRepository: `${TREE}src/scenarios/${s.id}`,
      programmingLanguage: ['TypeScript', 'TSX', 'Vue', 'Svelte'],
    })),
  }
}

/**
 * The head's metadata for a build served from `base`. A preview (any base but `/`) asks not to
 * be indexed, and its canonical link and cards still name the production site.
 */
export function headHtml(base: string): string {
  const json = JSON.stringify(structuredData()).replaceAll('<', '\\u003c')
  const meta = (attr: 'name' | 'property', key: string, value: string): string =>
    `<meta ${attr}="${key}" content="${escapeHtml(value)}" />`
  return [
    `<title>${escapeHtml(TITLE)}</title>`,
    meta('name', 'description', DESCRIPTION),
    ...(base === '/' ? [] : [meta('name', 'robots', 'noindex')]),
    `<link rel="canonical" href="${SITE}" />`,
    `<link rel="alternate" type="text/markdown" href="${base}index.md" />`,
    `<link rel="alternate" type="text/plain" href="${base}llms.txt" title="llms.txt" />`,
    meta('property', 'og:type', 'website'),
    meta('property', 'og:site_name', 'Inkbar'),
    meta('property', 'og:locale', 'en_GB'),
    meta('property', 'og:title', TITLE),
    meta('property', 'og:description', DESCRIPTION),
    meta('property', 'og:url', SITE),
    meta('property', 'og:image', IMAGE),
    meta('property', 'og:image:width', '1200'),
    meta('property', 'og:image:height', '630'),
    meta('property', 'og:image:alt', IMAGE_ALT),
    meta('name', 'twitter:card', 'summary_large_image'),
    meta('name', 'twitter:title', TITLE),
    meta('name', 'twitter:description', DESCRIPTION),
    meta('name', 'twitter:image', IMAGE),
    meta('name', 'twitter:image:alt', IMAGE_ALT),
    `<script type="application/ld+json">${json}</script>`,
  ].join('\n    ')
}

/* ---------------------------------------------------------------------------------------------
 * Files beside the page. Their links are absolute, from the address the build is served at.
 */

/** A fence longer than any run of backticks in the code. */
function fenced(code: string, lang: string): string {
  const longest = Math.max(2, ...(code.match(/`+/g) ?? []).map((run) => run.length))
  const fence = '`'.repeat(longest + 1)
  return `${fence}${lang}\n${code.endsWith('\n') ? code : `${code}\n`}${fence}`
}

const heading = (level: number, text: string): string => `${'#'.repeat(level)} ${text}`

function fileSection(file: SourcePath, level: number): string {
  return [
    heading(level, file.path),
    '',
    `Path in the repository: \`${file.repoPath}\` ([on GitHub](${file.url}))`,
    '',
    fenced(readSource(file), langFor(file.path)),
  ].join('\n')
}

/**
 * A scenario's Markdown: what it shows, where to read more, the source of each framework's
 * version and the sandbox files they import. `site` is where the build is served; `level` is
 * the title's heading level, 2 inside `llms-full.txt`.
 */
export function scenarioMarkdown(s: Scenario, site: string, level = 1): string {
  const guide = GUIDES[s.id]
  const live = FRAMEWORK_ORDER.map(
    (f) => `[${FRAMEWORKS[f].name}](${site}${route(f, s)})`
  ).join(', ')
  const { byFramework, shared, imported } = scenarioFiles(s)
  const outside = imported.outside.map(
    ({ from, path }) =>
      `\`${from}\` also imports \`${path}\` ([on GitHub](${SOURCE}${path})), which is outside \`src/\` and not included here.`
  )
  return [
    heading(level, s.title),
    '',
    s.blurb,
    '',
    `A scenario in the [Inkbar sandbox](${site}index.md).`,
    '',
    `- Guide: [${guide.title}](${guide.url}) ([Markdown](${markdownTwin(guide.url)}))`,
    `- Open it in the sandbox: ${live}`,
    `- Sample document: [${s.document}.pdf](${site}${sampleDocument(s)})`,
    '',
    ASSETS_NOTE,
    '',
    ...FRAMEWORK_ORDER.flatMap((f) => [
      heading(level + 1, FRAMEWORKS[f].name),
      '',
      `Install: \`${installLine(s, f)}\``,
      '',
      ...byFramework[f].flatMap((file) => [fileSection(file, level + 2), '']),
    ]),
    ...(shared.length
      ? [
          heading(level + 1, 'Files every framework uses'),
          '',
          `Each framework's version of this scenario also uses these files.`,
          '',
          ...shared.flatMap((file) => [fileSection(file, level + 2), '']),
        ]
      : []),
    heading(level + 1, 'Files the scenario imports from the sandbox'),
    '',
    `The files above import these from the sandbox's \`src/\`, directly or through each other.${outside.length ? ` ${outside.join(' ')}` : ''}`,
    '',
    ...imported.files.flatMap((file) => [fileSection(file, level + 2), '']),
  ].join('\n')
}

function llmsIntro(site: string): string {
  return [
    '# Inkbar sandbox',
    '',
    `> ${SUMMARY}`,
    '',
    `- The sandbox is a live demo of Inkbar at ${site}. Its viewers need JavaScript to run. The files linked here do not.`,
    `- Every scenario runs in four frameworks, named in its address as ${FRAMEWORK_ORDER.map(
      (f) => `\`${f}\``
    )
      .join(', ')
      .replace(
        /, (?=[^,]*$)/,
        ' and '
      )}. \`vanilla\` is plain TypeScript with \`@inkbar/core\`.`,
    `- Open a scenario at \`${site}#/<framework>/<scenario>\`, for example \`${site}#/vue/forms\`. Add \`?lang=fr\` or \`?lang=de\` before the \`#\` for the interface in French or German: \`${site}?lang=fr#/vue/forms\`.`,
    `- Each scenario's Markdown file holds its source in all four frameworks, the files it imports from the sandbox and the path of each file in the repository.`,
    `- ${ASSETS_NOTE}`,
  ].join('\n')
}

export function llmsTxt(site: string): string {
  return [
    llmsIntro(site),
    '',
    '## Scenarios',
    '',
    ...SCENARIOS.map(
      (s) => `- [${s.title}](${site}${scenarioMarkdownPath(s)}): ${s.blurb}`
    ),
    '',
    '## Inkbar',
    '',
    `- [Quickstart](https://inkbar.dev/docs/quickstart.md): Install Inkbar and put a PDF on screen with a toolbar, in Vue, React, Svelte or with no framework.`,
    `- [Documentation index](https://inkbar.dev/llms.txt): Every page of Inkbar's documentation, each with its Markdown.`,
    `- [Complete documentation](https://inkbar.dev/llms-full.txt): All of Inkbar's documentation in one file.`,
    `- [Source code](${REPO}): The TypeScript source of Inkbar and of this sandbox.`,
    '',
    '## Optional',
    '',
    `- [All scenarios](${site}llms-full.txt): This file's introduction, then every scenario's Markdown with its source.`,
    `- [This page as Markdown](${site}index.md): The sandbox's page without the viewers.`,
    '',
  ].join('\n')
}

/** `llms.txt`'s introduction, then every scenario a level down, under the one title. */
export function llmsFullTxt(site: string): string {
  return [
    llmsIntro(site),
    '',
    ...SCENARIOS.flatMap((s) => [scenarioMarkdown(s, site, 2)]),
  ].join('\n')
}

/** The page's content as Markdown, the same as the HTML in `staticPage`. */
export function indexMarkdown(site: string): string {
  return [
    '# Inkbar sandbox',
    '',
    DEFINITION,
    '',
    NEEDS_SCRIPTS,
    '',
    '## Scenarios',
    '',
    ...SCENARIOS.flatMap((s) => {
      const guide = GUIDES[s.id]
      const sources = FRAMEWORK_ORDER.map((f) => {
        const [file] = frameworkFiles(s, f)
        return `[${FRAMEWORKS[f].name}](${file!.url})`
      }).join(', ')
      return [
        `### ${s.title}`,
        '',
        s.blurb,
        '',
        `- [Open it in the sandbox](${site}${route(DEFAULT_FRAMEWORK, s)})`,
        `- Guide: [${guide.title}](${guide.url})`,
        `- Code on GitHub: ${sources}`,
        `- [All the code as Markdown](${site}${scenarioMarkdownPath(s)})`,
        '',
      ]
    }),
    '## Use Inkbar in your app',
    '',
    'Install the package for your framework:',
    '',
    ...FRAMEWORK_ORDER.map(
      (f) => `- ${FRAMEWORKS[f].name}: \`${FRAMEWORKS[f].install}\``
    ),
    '',
    `- [Quickstart](${QUICKSTART})`,
    `- [Documentation](${DOCS})`,
    `- [Source on GitHub](${REPO})`,
    `- [Inkbar's documentation for agents (llms.txt)](https://inkbar.dev/llms.txt)`,
    `- [This sandbox for agents (llms.txt)](${site}llms.txt)`,
    '',
  ].join('\n')
}

export function robotsTxt(): string {
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /pr-preview/',
    '',
    `Sitemap: ${absolute('sitemap.xml')}`,
    '',
  ].join('\n')
}

/** The page, marked as changed on `lastmod` (YYYY-MM-DD) when there is one. */
export function sitemapXml(lastmod: string | undefined): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    '  <url>',
    `    <loc>${SITE}</loc>`,
    ...(lastmod ? [`    <lastmod>${lastmod}</lastmod>`] : []),
    '  </url>',
    '</urlset>',
    '',
  ].join('\n')
}

/** The paths of the files beside the page, under the base. */
export const AGENT_FILE_PATHS: readonly string[] = [
  'robots.txt',
  'sitemap.xml',
  'llms.txt',
  'llms-full.txt',
  'index.md',
  ...SCENARIOS.map(scenarioMarkdownPath),
]

/** Every file beside the page, by its path under `base`. */
export function agentFiles(
  base: string,
  lastmod: string | undefined
): Record<string, string> {
  const site = siteFor(base)
  // Read the sources afresh, so the dev server serves what is on disk.
  sources.clear()
  return {
    'robots.txt': robotsTxt(),
    'sitemap.xml': sitemapXml(lastmod),
    'llms.txt': llmsTxt(site),
    'llms-full.txt': llmsFullTxt(site),
    'index.md': indexMarkdown(site),
    ...Object.fromEntries(
      SCENARIOS.map((s) => [scenarioMarkdownPath(s), scenarioMarkdown(s, site)])
    ),
  }
}
