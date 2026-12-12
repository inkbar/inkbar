import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { serveFixtures } from '@inkbar/fixtures/vite-serve'
import { playwright } from '@vitest/browser-playwright'
import { defineConfig, type Plugin } from 'vitest/config'

import { CORPUS_DIR, outsideFiles } from './src/corpus.ts'
import { browserVersions, claimVersions } from './src/versions.ts'

import type { BrowserCommand } from 'vitest/node'

const root = dirname(fileURLToPath(import.meta.url))
const OUT = '.out'
/** This package's own PDF.js, which `src/draw-pdfjs.ts` draws with. */
const pdfjsDir = dirname(
  createRequire(import.meta.url).resolve('pdfjs-dist/package.json')
)

/** `path` resolved inside `.out/`, or an error when it would land anywhere else. */
function insideOut(path: string): string {
  const file = resolve(root, path)
  if (!relative(root, file).startsWith(OUT + sep)) {
    throw new Error(`the drawing run writes only under ${OUT}/, not ${path}`)
  }
  return file
}

const writeDrawing: BrowserCommand<[string, string, 'base64' | 'utf8']> = (
  _ctx,
  path,
  content,
  encoding
) => {
  const file = insideOut(path)
  // Written beside the file and renamed over it, so a run that stops mid-write leaves no
  // half-written file under the final name.
  const part = insideOut(`${path}.part`)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(part, Buffer.from(content, encoding))
  renameSync(part, file)
}

const readDrawing: BrowserCommand<[string]> = (_ctx, path) => {
  const file = insideOut(path)
  return existsSync(file) ? readFileSync(file, 'utf8') : null
}

const drawingsExist: BrowserCommand<[string[]]> = (_ctx, paths) =>
  paths.map((path) => existsSync(insideOut(path)))

/** Deletes the file or folder at `path` under `.out/`, if there is one. */
const removeDrawing: BrowserCommand<[string]> = (_ctx, path) => {
  rmSync(insideOut(path), { force: true, recursive: true })
}

/** The fallback font files the test server has served since the last call, in order. */
const fontsServed: string[] = []

const takeFontsServed: BrowserCommand<[]> = () => fontsServed.splice(0)

/** Records Inkbar's and PDF.js's installed versions, or throws as `claimVersions` does. */
const claimBrowserVersions: BrowserCommand<[]> = () => {
  claimVersions(browserVersions())
}

/** Notes each request for a fallback font, which `serveFixtures()` then answers. */
function recordFonts(): Plugin {
  return {
    name: 'comparison-record-fonts',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = req.url?.split('?')[0] ?? ''
        if (path.startsWith('/inkbar-fonts/')) {
          res.on('finish', () => fontsServed.push(`${res.statusCode} ${path}`))
        }
        next()
      })
    },
  }
}

/** Streams the files of `dir` whose names match `pattern` at `prefix`, and nothing else. */
function serveFlat(name: string, prefix: string, dir: string, pattern: RegExp): Plugin {
  return {
    name,
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = req.url?.split('?')[0] ?? ''
        if (!path.startsWith(prefix)) return next()
        const file = path.slice(prefix.length)
        if (!pattern.test(file) || !existsSync(join(dir, file))) {
          res.statusCode = 404
          res.end()
          return
        }
        res.setHeader('Content-Type', 'application/pdf')
        res.setHeader('Cache-Control', 'no-store')
        res.end(readFileSync(join(dir, file)))
      })
    },
  }
}

/** Serves PDF.js's worker, fonts, character maps and decoders from this package's copy. */
function servePdfjs(): Plugin {
  const types: Record<string, string> = {
    '.mjs': 'text/javascript',
    '.wasm': 'application/wasm',
    '.icc': 'application/vnd.iccprofile',
  }
  return {
    name: 'comparison-serve-pdfjs',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = req.url?.split('?')[0] ?? ''
        if (!path.startsWith('/pdfjs-dist/')) return next()
        const file = resolve(
          pdfjsDir,
          decodeURIComponent(path.slice('/pdfjs-dist/'.length))
        )
        if (!file.startsWith(pdfjsDir + sep) || !existsSync(file)) {
          res.statusCode = 404
          res.end()
          return
        }
        const ext = file.slice(file.lastIndexOf('.'))
        res.setHeader('Content-Type', types[ext] ?? 'application/octet-stream')
        res.end(readFileSync(file))
      })
    },
  }
}

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'node',
          include: ['src/**/*.test.ts'],
          exclude: ['src/**/*.browser.test.ts'],
          environment: 'node',
          // The check's tests on full-page pictures take seconds each on a slow machine, and one
          // passed a minute on a slow CI runner.
          testTimeout: 180_000,
        },
      },
      {
        plugins: [
          recordFonts(),
          serveFixtures(),
          serveFlat('comparison-serve-outside', '/outside/', CORPUS_DIR, /^\w+\.pdf$/),
          servePdfjs(),
        ],
        // Pre-bundled up front: discovering one mid-run makes Vite reload the test page.
        optimizeDeps: {
          include: [
            'pdfjs-dist',
            'pdfjs-dist/build/pdf.sandbox.mjs',
            'fast-png',
            '@inkbar/fonts',
            '@inkbar/core > gloss-format',
            '@inkbar/core > perfect-freehand',
            '@inkbar/core > uuid',
            '@inkbar/core > zod',
          ],
        },
        test: {
          name: 'browser',
          include: ['src/**/*.browser.test.ts'],
          // A file draws up to three pages twice at 2 px per point; a long government report
          // can take a while to open.
          testTimeout: 600_000,
          provide: { outsideFiles: outsideFiles().map((file) => file.name) },
          browser: {
            enabled: true,
            headless: true,
            // PDF.js draws text through the browser, with the machine's fonts and font settings.
            // fontconfig.xml fixes both, so a page draws the same on every Linux machine.
            provider: playwright({
              launchOptions: {
                env: { ...process.env, FONTCONFIG_FILE: join(root, 'fontconfig.xml') },
              },
            }),
            instances: [{ browser: 'chromium', viewport: { width: 1280, height: 900 } }],
            commands: {
              writeDrawing,
              readDrawing,
              drawingsExist,
              removeDrawing,
              takeFontsServed,
              claimBrowserVersions,
            },
            screenshotFailures: false,
          },
        },
      },
    ],
  },
})
