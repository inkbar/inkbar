import { execFileSync } from 'node:child_process'
import { extname } from 'node:path'

import {
  AGENT_FILE_PATHS,
  agentFiles,
  headHtml,
  installLines,
  sourceFilesRead as AGENT_SOURCE_FILES,
  staticPage,
} from './content.ts'

import type { Plugin } from 'vite'

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
}

/** Where index.html takes the page's content; the app replaces it when it starts. */
const STATIC_MARK = '<!-- static page -->'
/** Where index.html takes the title, description, links, cards and structured data. */
const HEAD_MARK = '<!-- head metadata -->'

/**
 * Each scenario's install line in each framework, for the Code tab: the same lines the
 * scenario's Markdown gives, made from the same files.
 */
const INSTALL_LINES = 'virtual:sandbox-install-lines'
const INSTALL_LINES_ID = `\0${INSTALL_LINES}`

/**
 * The sitemap's `lastmod`: the date of the commit the build is made from (YYYY-MM-DD). A
 * shallow clone has it too. Without git there is none, and the sitemap leaves it out.
 */
export function commitDate(): string | undefined {
  try {
    const date = execFileSync('git', ['log', '-1', '--format=%cs'], {
      cwd: new URL('.', import.meta.url),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined
  } catch {
    return undefined
  }
}

/** index.html as served from `base`, with its content and metadata in place. */
export function withContent(html: string, base: string): string {
  if (!html.includes(STATIC_MARK) || !html.includes(HEAD_MARK))
    throw new Error('index.html has lost a mark for its content or metadata')
  return html.replace(HEAD_MARK, headHtml(base)).replace(STATIC_MARK, staticPage())
}

/**
 * The sandbox for readers that do not run the app: the page's content and metadata in
 * index.html, and robots.txt, sitemap.xml, 404.html, llms.txt, llms-full.txt, index.md and
 * `scenarios/<id>.md` under the base. The dev server makes a file when it is asked for; the
 * build emits them all.
 */
export function forAgents(): Plugin {
  let base = '/'
  return {
    name: 'inkbar-sandbox:for-agents',
    configResolved(config) {
      base = config.base
    },
    resolveId(id) {
      return id === INSTALL_LINES ? INSTALL_LINES_ID : null
    },
    load(id) {
      if (id !== INSTALL_LINES_ID) return null
      // Rebuilt when a file it reads changes.
      for (const file of AGENT_SOURCE_FILES()) this.addWatchFile(file)
      return `export const installLines = ${JSON.stringify(installLines())}`
    },
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        // The redirect pages and the smoke and measure pages keep their own heads.
        return ctx.path === '/index.html' ? withContent(html, base) : html
      },
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url?.split('?')[0] ?? ''
        if (!url.startsWith(base)) return next()
        const path = url.slice(base.length)
        if (!AGENT_FILE_PATHS.includes(path)) return next()
        res.setHeader('Content-Type', TYPES[extname(path)]!)
        res.setHeader('Cache-Control', 'no-store')
        res.end(agentFiles(base, commitDate())[path])
      })
    },
    generateBundle() {
      for (const [fileName, source] of Object.entries(agentFiles(base, commitDate())))
        this.emitFile({ type: 'asset', fileName, source })
    },
  }
}
