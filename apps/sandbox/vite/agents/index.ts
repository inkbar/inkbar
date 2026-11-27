import { extname } from 'node:path'

import { agentFiles, headHtml, staticPage } from './content.ts'

import type { Plugin } from 'vite'

const TYPES: Record<string, string> = {
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
}

/** Where index.html takes the page's content; the app replaces it when it starts. */
const STATIC_MARK = '<!-- static page -->'
/** Where index.html takes the title, description, links, cards and structured data. */
const HEAD_MARK = '<!-- head metadata -->'

/** Today in UTC as YYYY-MM-DD: the sitemap's `lastmod`. */
const today = (): string => new Date().toISOString().slice(0, 10)

/** index.html as served from `base`, with its content and metadata in place. */
export function withContent(html: string, base: string): string {
  if (!html.includes(STATIC_MARK) || !html.includes(HEAD_MARK))
    throw new Error('index.html has lost a mark for its content or metadata')
  return html.replace(HEAD_MARK, headHtml(base)).replace(STATIC_MARK, staticPage())
}

/**
 * The sandbox for readers that do not run the app: the page's content and metadata in
 * index.html, and robots.txt, sitemap.xml, llms.txt, llms-full.txt, index.md and
 * `scenarios/<id>.md` under the base. The dev server makes the files on each request; the build
 * emits them.
 */
export function forAgents(): Plugin {
  let base = '/'
  return {
    name: 'inkbar-sandbox:for-agents',
    configResolved(config) {
      base = config.base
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
        const type = TYPES[extname(path)]
        if (!type) return next()
        const files = agentFiles(today())
        if (!Object.hasOwn(files, path)) return next()
        res.setHeader('Content-Type', type)
        res.setHeader('Cache-Control', 'no-store')
        res.end(files[path])
      })
    },
    generateBundle() {
      for (const [fileName, source] of Object.entries(agentFiles(today())))
        this.emitFile({ type: 'asset', fileName, source })
    },
  }
}
