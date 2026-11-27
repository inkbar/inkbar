/*
 * What a reader without scripts, a crawler or an agent gets from the sandbox: the page's content
 * as HTML inside index.html, the head's metadata, and the files beside it (llms.txt, a Markdown
 * file per scenario, robots.txt and a sitemap). All of it is made from the registry, the English
 * strings and the scenario files the Code tab shows, so it changes when they do.
 */
import { readFileSync } from 'node:fs'

import { SCENARIO_FILE } from '../../src/frameworks/files.ts'
import { GUIDES, markdownTwin } from '../../src/scenarios/guides.ts'
import { SCENARIOS, type Scenario } from '../../src/scenarios/registry.ts'
import {
  FRAMEWORK_ORDER,
  FRAMEWORKS,
  type FrameworkId,
} from '../../src/shell/frameworks.ts'
import { langFor } from '../highlight.ts'

/** The production site. Only the canonical link, the cards, the structured data and the sitemap name it. */
export const SITE = 'https://sandbox.inkbar.dev/'
export const REPO = 'https://github.com/inkbar/inkbar'
const SOURCE = `${REPO}/blob/main/apps/sandbox/`
const DOCS = 'https://inkbar.dev/docs/'
const QUICKSTART = 'https://inkbar.dev/docs/quickstart/'
const IMAGE = 'https://inkbar.dev/og.png'

const SANDBOX_DIR = new URL('../../', import.meta.url)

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

export const TITLE =
  'Inkbar sandbox: try the PDF viewer and editor in React, Vue, Svelte and TypeScript'

export const DESCRIPTION =
  'Fill forms, highlight, add notes, draw, sign and redact in the Inkbar PDF viewer, then read the code for each scenario in React, Vue, Svelte and TypeScript.'

/** What Inkbar and the sandbox are, in a paragraph that stands on its own. */
export const DEFINITION = `Inkbar is an open-source PDF viewer and editor for the browser, free under the MIT licence, with bindings for React, Vue and Svelte and a TypeScript API. The Inkbar sandbox runs it on sample documents in ${count(SCENARIOS.length)} scenarios, from form filling to a plugin that suggests redactions, and shows the source of each in React, Vue, Svelte and TypeScript.`

export const NEEDS_SCRIPTS = 'The viewers on this page need JavaScript to run.'

/** What `llms.txt` and the structured data say the sandbox is. */
const SUMMARY = `The Inkbar sandbox runs Inkbar, an open-source PDF viewer and editor for the browser (MIT licence), in ${count(SCENARIOS.length)} scenarios on sample documents. Each scenario is written in React, Vue, Svelte and plain TypeScript, and links to its complete source and the docs guide it demonstrates.`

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

export const readSource = (file: SourcePath): string =>
  readFileSync(new URL(file.path, SANDBOX_DIR), 'utf8')

export const scenarioMarkdownPath = (s: Scenario): string => `scenarios/${s.id}.md`
const sampleDocument = (s: Scenario): string => `documents/${s.document}.pdf`

const escapeHtml = (text: string): string =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

/* ---------------------------------------------------------------------------------------------
 * The page's content in HTML, for anything that does not run the app.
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
          <li><a href="https://inkbar.dev/llms.txt">Documentation for agents (llms.txt)</a></li>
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
    operatingSystem: 'Any',
    browserRequirements: 'Requires JavaScript.',
    isAccessibleForFree: true,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    inLanguage: ['en', 'fr', 'de'],
    license: 'https://opensource.org/license/mit',
    author: { '@type': 'Person', name: 'Edward Coleridge Smith' },
    about: { '@type': 'SoftwareApplication', name: 'Inkbar', url: 'https://inkbar.dev/' },
    hasPart: SCENARIOS.map((s) => ({
      '@type': 'SoftwareSourceCode',
      name: s.title,
      description: s.blurb,
      url: absolute(scenarioMarkdownPath(s)),
      codeRepository: REPO,
      programmingLanguage: 'TypeScript',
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
    meta('property', 'og:type', 'website'),
    meta('property', 'og:site_name', 'Inkbar'),
    meta('property', 'og:title', TITLE),
    meta('property', 'og:description', DESCRIPTION),
    meta('property', 'og:url', SITE),
    meta('property', 'og:image', IMAGE),
    meta('name', 'twitter:card', 'summary_large_image'),
    meta('name', 'twitter:title', TITLE),
    meta('name', 'twitter:description', DESCRIPTION),
    meta('name', 'twitter:image', IMAGE),
    `<script type="application/ld+json">${json}</script>`,
  ].join('\n    ')
}

/* ---------------------------------------------------------------------------------------------
 * Files beside the page. Links inside them are relative, so a preview's copies point at its own.
 */

/** A fence longer than any run of backticks in the code. */
function fenced(code: string, lang: string): string {
  const longest = Math.max(2, ...(code.match(/`+/g) ?? []).map((run) => run.length))
  const fence = '`'.repeat(longest + 1)
  return `${fence}${lang}\n${code.endsWith('\n') ? code : `${code}\n`}${fence}`
}

function fileSection(file: SourcePath): string {
  return [
    `### ${file.path}`,
    '',
    `Path in the repository: \`${file.repoPath}\` ([on GitHub](${file.url}))`,
    '',
    fenced(readSource(file), langFor(file.path)),
  ].join('\n')
}

/**
 * A scenario's Markdown: what it shows, where to read more and its complete source in every
 * framework. `root` leads from the file to the site's root: `../` for `scenarios/<id>.md`.
 */
export function scenarioMarkdown(s: Scenario, root = '../'): string {
  const guide = GUIDES[s.id]
  const live = FRAMEWORK_ORDER.map(
    (f) => `[${FRAMEWORKS[f].name}](${root}#/${f}/${s.id})`
  ).join(', ')
  const shared = sharedFiles(s)
  return [
    `# ${s.title}`,
    '',
    s.blurb,
    '',
    `A scenario in the [Inkbar sandbox](${root}index.md).`,
    '',
    `- Guide: [${guide.title}](${guide.url}) ([Markdown](${markdownTwin(guide.url)}))`,
    `- Open it in the sandbox: ${live}`,
    `- Sample document: [${s.document}.pdf](${root}${sampleDocument(s)})`,
    '',
    ...FRAMEWORK_ORDER.flatMap((f) => [
      `## ${FRAMEWORKS[f].name}`,
      '',
      `Install: \`${FRAMEWORKS[f].install}\``,
      '',
      ...frameworkFiles(s, f).flatMap((file) => [fileSection(file), '']),
    ]),
    ...(shared.length
      ? [
          '## Files every framework uses',
          '',
          `Each framework's version of this scenario also uses these files.`,
          '',
          ...shared.flatMap((file) => [fileSection(file), '']),
        ]
      : []),
  ].join('\n')
}

function llmsIntro(): string {
  return [
    '# Inkbar sandbox',
    '',
    `> ${SUMMARY}`,
    '',
    `- The sandbox is a live demo of Inkbar at ${SITE}. Its viewers need JavaScript to run. The files linked here do not.`,
    `- Every scenario runs in four frameworks, named in its address as ${FRAMEWORK_ORDER.map(
      (f) => `\`${f}\``
    )
      .join(', ')
      .replace(
        /, (?=[^,]*$)/,
        ' and '
      )}. \`vanilla\` is plain TypeScript with \`@inkbar/core\`.`,
    `- Open a scenario at \`${SITE}#/<framework>/<scenario>\`, for example \`${SITE}#/vue/forms\`. Add \`?lang=fr\` or \`?lang=de\` before the \`#\` for the interface in French or German: \`${SITE}?lang=fr#/vue/forms\`.`,
    `- Each scenario's Markdown file holds its complete source in all four frameworks, with the path of each file in the repository.`,
  ].join('\n')
}

export function llmsTxt(): string {
  return [
    llmsIntro(),
    '',
    '## Scenarios',
    '',
    ...SCENARIOS.map((s) => `- [${s.title}](${scenarioMarkdownPath(s)}): ${s.blurb}`),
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
    `- [All scenarios](llms-full.txt): This file's introduction, then every scenario's Markdown with its source.`,
    `- [This page as Markdown](index.md): The sandbox's page without the viewers.`,
    '',
  ].join('\n')
}

export function llmsFullTxt(): string {
  return [
    llmsIntro(),
    '',
    ...SCENARIOS.flatMap((s) => ['---', '', scenarioMarkdown(s, './')]),
  ].join('\n')
}

/** The page's content as Markdown, the same as the HTML in `staticPage`. */
export function indexMarkdown(): string {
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
        `- Guide: [${guide.title}](${guide.url})`,
        `- Code on GitHub: ${sources}`,
        `- [All the code as Markdown](${scenarioMarkdownPath(s)})`,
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
    `- [Documentation for agents (llms.txt)](https://inkbar.dev/llms.txt)`,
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

/** The page and each scenario's Markdown, all marked as changed on `lastmod` (YYYY-MM-DD). */
export function sitemapXml(lastmod: string): string {
  const urls = [SITE, ...SCENARIOS.map((s) => absolute(scenarioMarkdownPath(s)))]
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls.map(
      (loc) =>
        `  <url>\n    <loc>${escapeHtml(loc)}</loc>\n    <lastmod>${lastmod}</lastmod>\n  </url>`
    ),
    '</urlset>',
    '',
  ].join('\n')
}

/** Every file beside the page, by its path under the base. */
export function agentFiles(lastmod: string): Record<string, string> {
  return {
    'robots.txt': robotsTxt(),
    'sitemap.xml': sitemapXml(lastmod),
    'llms.txt': llmsTxt(),
    'llms-full.txt': llmsFullTxt(),
    'index.md': indexMarkdown(),
    ...Object.fromEntries(
      SCENARIOS.map((s) => [scenarioMarkdownPath(s), scenarioMarkdown(s)])
    ),
  }
}
