// Browser side of the drawing run: draws one file's first pages with Inkbar and with PDF.js and
// writes the pictures, the page sizes and what could not be drawn under .out/, through the test
// server's commands.
import { encode } from 'fast-png'
import { commands } from 'vitest/browser'

import { openInkbar, type OpenFile } from './draw-inkbar'
import { openPdfjs } from './draw-pdfjs'

declare module 'vitest/browser' {
  interface BrowserCommands {
    /**
     * Writes `content` to `path`, relative to the package and inside `.out/` only, through a
     * file beside it renamed over it. `encoding` is how `content` is written: `base64` for a
     * PNG, `utf8` for text.
     */
    writeDrawing: (
      path: string,
      content: string,
      encoding: 'base64' | 'utf8'
    ) => Promise<void>
    /** The text of the file at `path` under `.out/`; null when there is none. */
    readDrawing: (path: string) => Promise<string | null>
    /** Whether each of `paths`, all under `.out/`, exists. */
    drawingsExist: (paths: string[]) => Promise<boolean[]>
    /** Deletes the file or folder at `path` under `.out/`, if there is one. */
    removeDrawing: (path: string) => Promise<void>
    /** The fallback font requests served since the last call, each as `<status> <path>`. */
    takeFontsServed: () => Promise<string[]>
    /**
     * Records the versions of Inkbar and PDF.js installed now. Throws when either has another
     * version recorded while drawings of its own are kept.
     */
    claimBrowserVersions: () => Promise<void>
  }
}

/** The two renderers that draw in the browser. */
export type BrowserRenderer = 'inkbar' | 'pdfjs'
export const BROWSER_RENDERERS: readonly BrowserRenderer[] = ['inkbar', 'pdfjs']

/** Opens a file with one renderer; rejects if it does not open. */
export type Opener = (url: string, password: string | undefined) => Promise<OpenFile>

/** One entry of a file's `failed.json`. */
export interface Failure {
  renderer: string
  reason: string
}

/** Pages drawn per file: the first three, or fewer when the file has fewer. */
export const PAGES_PER_FILE = 3
/** How long one open or one page's drawing may take before it is given up. */
export const LIMIT_MS = 120_000

export interface DrawOptions {
  /** How each renderer opens a file. */
  openers?: Record<BrowserRenderer, Opener>
  /** How long one open or one page's drawing may take, in milliseconds. */
  limitMs?: number
}

const reasonOf = (err: unknown): string =>
  err instanceof Error ? `${err.name}: ${err.message}` : String(err)

/** The rejection of work that took longer than its limit. */
class GaveUp extends Error {
  override name = 'GaveUp'
  constructor(ms: number) {
    super(`gave up after ${ms / 1000} s`)
  }
}

/** `work`, or a `GaveUp` rejection once `ms` have passed without it settling. */
function limited<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const out = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new GaveUp(ms)), ms)
  })
  return Promise.race([work, out]).finally(() => clearTimeout(timer))
}

function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(s)
}

/** Writes `img` at `path` as an 8-bit RGBA PNG with no colour chunks. */
async function writePng(path: string, img: ImageData): Promise<void> {
  const bytes = encode({
    width: img.width,
    height: img.height,
    data: new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.length),
    channels: 4,
    depth: 8,
  })
  await commands.writeDrawing(path, toBase64(bytes), 'base64')
}

export const pictureOf = (dir: string, page: number, renderer: BrowserRenderer) =>
  `${dir}/page-${page}-${renderer}.png`

/** The entries of `dir/failed.json`; none when there is no such file. */
export async function readFailures(dir: string): Promise<Failure[]> {
  const text = await commands.readDrawing(`${dir}/failed.json`)
  return text === null ? [] : (JSON.parse(text) as Failure[])
}

/** The page a failure names (`page <n>: ...`), or undefined for one about the whole file. */
const pageOf = (failure: Failure): number | undefined => {
  const match = /^page (\d+):/.exec(failure.reason)
  return match ? Number(match[1]) : undefined
}

/**
 * Whether an earlier run drew this file: `pages.json` is there, and each of its pages has each
 * renderer's picture or a `failed.json` entry saying that renderer could not open the file or
 * draw that page.
 */
export async function drawnBefore(dir: string): Promise<boolean> {
  const text = await commands.readDrawing(`${dir}/pages.json`)
  if (text === null) return false
  const { pages } = JSON.parse(text) as { pages: unknown[] }
  const failures = await readFailures(dir)
  const excused = (renderer: BrowserRenderer, page: number) =>
    failures.some((f) => f.renderer === renderer && [undefined, page].includes(pageOf(f)))
  const wanted = BROWSER_RENDERERS.flatMap((renderer) =>
    pages.flatMap((_, i) =>
      excused(renderer, i + 1) ? [] : [pictureOf(dir, i + 1, renderer)]
    )
  )
  return (await commands.drawingsExist(wanted)).every(Boolean)
}

const defaultOpeners: Record<BrowserRenderer, Opener> = {
  inkbar: openInkbar,
  pdfjs: openPdfjs,
}

/**
 * Draws the first pages of one file with both renderers into `dir`. A renderer that cannot open
 * the file, or cannot draw a page, is recorded in `failed.json` and draws nothing for it; the
 * other pages and the other renderer still draw. A picture whose size is not the one
 * `pages.json` gives is kept and recorded, with both sizes. `pages.json` gives each page's size
 * as Inkbar draws it, or as PDF.js does when Inkbar cannot open the file or size the page, and is
 * written last: it marks the file drawn.
 */
export async function drawFile(
  dir: string,
  url: string,
  password: string | undefined,
  { openers = defaultOpeners, limitMs = LIMIT_MS }: DrawOptions = {}
): Promise<void> {
  // Removed first, so a run that stops part way never leaves the file looking drawn.
  await commands.removeDrawing(`${dir}/pages.json`)
  for (let page = 1; page <= PAGES_PER_FILE; page++) {
    for (const renderer of BROWSER_RENDERERS) {
      await commands.removeDrawing(pictureOf(dir, page, renderer))
    }
  }
  const failures: Failure[] = []
  const opened: Partial<Record<BrowserRenderer, OpenFile>> = {}
  for (const renderer of BROWSER_RENDERERS) {
    const opening = openers[renderer](url, password)
    try {
      opened[renderer] = await limited(opening, limitMs)
    } catch (err) {
      failures.push({ renderer, reason: reasonOf(err) })
      // An open given up on may still finish; the file is closed when it does.
      void opening.then((file) => file.close()).catch(() => undefined)
    }
  }
  const pageCount = Math.min(
    PAGES_PER_FILE,
    opened.inkbar?.pageCount ?? opened.pdfjs?.pageCount ?? 0
  )
  const sizes: { width: number; height: number }[] = []
  const givenUp = new Set<BrowserRenderer>()
  try {
    for (let page = 1; page <= pageCount; page++) {
      for (const renderer of BROWSER_RENDERERS) {
        const file = opened[renderer]
        if (file === undefined) {
          if (givenUp.has(renderer))
            failures.push({
              renderer,
              reason: `page ${page}: an earlier page was given up`,
            })
          continue
        }
        if (page > file.pageCount) {
          failures.push({
            renderer,
            reason: `page ${page}: the file has ${file.pageCount}`,
          })
          continue
        }
        try {
          sizes[page - 1] ??= await limited(file.size(page), limitMs)
          const picture = await limited(file.draw(page), limitMs)
          const { width, height } = sizes[page - 1]!
          if (picture.width !== width || picture.height !== height)
            failures.push({
              renderer,
              reason: `page ${page}: drawn ${picture.width} x ${picture.height}, pages.json has ${width} x ${height}`,
            })
          await writePng(pictureOf(dir, page, renderer), picture)
        } catch (err) {
          failures.push({ renderer, reason: `page ${page}: ${reasonOf(err)}` })
          if (err instanceof GaveUp) {
            // A draw still running holds the renderer: it draws no more of this file.
            delete opened[renderer]
            givenUp.add(renderer)
            void file.close().catch(() => undefined)
          }
        }
      }
      sizes[page - 1] ??= { width: 0, height: 0 }
    }
  } finally {
    for (const file of Object.values(opened)) await file.close().catch(() => undefined)
  }
  // Entries the other renderers' drawing runs wrote stay.
  const kept = (await readFailures(dir)).filter(
    (f) => !(BROWSER_RENDERERS as readonly string[]).includes(f.renderer)
  )
  const all = [...kept, ...failures]
  if (all.length === 0) await commands.removeDrawing(`${dir}/failed.json`)
  else
    await commands.writeDrawing(
      `${dir}/failed.json`,
      `${JSON.stringify(all, null, 1)}\n`,
      'utf8'
    )
  if (pageCount > 0) {
    await commands.writeDrawing(
      `${dir}/pages.json`,
      `${JSON.stringify({ pages: sizes }, null, 1)}\n`,
      'utf8'
    )
  }
}
