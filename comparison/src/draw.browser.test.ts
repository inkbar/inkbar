// Draws the first pages of every file of both sets with Inkbar and with PDF.js, and writes the
// pictures, each file's page sizes and what could not be drawn under .out/<set>/<file>/.
import manifestJson from '@inkbar/fixtures/manifest.json'
import { FIXTURE_NAMES, fixtureUrl, type FixtureName } from '@inkbar/fixtures/urls'
import { encode } from 'fast-png'
import { describe, expect, inject, it } from 'vitest'
import { commands } from 'vitest/browser'

import { compare } from './compare'
import { drawInkbar, openInkbar, type OpenFile } from './draw-inkbar'
import { drawPdfjs, openPdfjs } from './draw-pdfjs'

import type { SetName } from './types'
import type { FixtureMeta } from '@inkbar/fixtures'

declare module 'vitest/browser' {
  interface BrowserCommands {
    /**
     * Writes `content` to `path`, relative to the package and inside `.out/` only. `encoding`
     * is how `content` is written: `base64` for a PNG, `utf8` for text.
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
    /** Deletes the file at `path` under `.out/`, if there is one. */
    removeDrawing: (path: string) => Promise<void>
  }
}

declare module 'vitest' {
  interface ProvidedContext {
    /** The outside set's file names, without `.pdf`, from `outsideFiles()`. */
    outsideFiles: string[]
  }
}

/** The two renderers that draw in the browser. */
type BrowserRenderer = 'inkbar' | 'pdfjs'
const BROWSER_RENDERERS: readonly BrowserRenderer[] = ['inkbar', 'pdfjs']

/** One entry of a file's `failed.json`. */
interface Failure {
  renderer: string
  reason: string
}

/** Pages drawn per file: the first three, or fewer when the file has fewer. */
const PAGES_PER_FILE = 3
/** How long one open or one page's drawing may take before it is given up. */
const LIMIT_MS = 120_000

const openers: Record<
  BrowserRenderer,
  (url: string, password: string | undefined) => Promise<OpenFile>
> = { inkbar: openInkbar, pdfjs: openPdfjs }

const manifest = manifestJson as unknown as Record<FixtureName, FixtureMeta>

/** Every file of a set, with the URL the test server serves it at. */
const SETS: {
  set: SetName
  files: { name: string; url: string; password?: string }[]
}[] = [
  {
    set: 'fixtures',
    // Inkbar's opening fixtures: every fixture the manifest says opens.
    files: FIXTURE_NAMES.filter((name) => manifest[name].opens).map((name) => ({
      name,
      url: fixtureUrl(name),
      ...(manifest[name].password !== undefined && { password: manifest[name].password }),
    })),
  },
  {
    set: 'outside',
    files: inject('outsideFiles').map((name) => ({ name, url: `/outside/${name}.pdf` })),
  },
]

const reasonOf = (err: unknown): string =>
  err instanceof Error ? `${err.name}: ${err.message}` : String(err)

/** The rejection of work that took longer than `LIMIT_MS`. */
class GaveUp extends Error {
  override name = 'GaveUp'
  constructor() {
    super(`gave up after ${LIMIT_MS / 1000} s`)
  }
}

/** `work`, or a `GaveUp` rejection once `LIMIT_MS` has passed without it settling. */
function limited<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const out = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new GaveUp()), LIMIT_MS)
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

const pictureOf = (dir: string, page: number, renderer: BrowserRenderer) =>
  `${dir}/page-${page}-${renderer}.png`

/** The entries of `dir/failed.json`; none when there is no such file. */
async function readFailures(dir: string): Promise<Failure[]> {
  const text = await commands.readDrawing(`${dir}/failed.json`)
  return text === null ? [] : (JSON.parse(text) as Failure[])
}

/**
 * Whether an earlier run drew this file: `pages.json` is there and each of its pages has each
 * renderer's picture, or `failed.json` says that renderer could not draw it.
 */
async function drawnBefore(dir: string): Promise<boolean> {
  const text = await commands.readDrawing(`${dir}/pages.json`)
  if (text === null) return false
  const { pages } = JSON.parse(text) as { pages: unknown[] }
  const failed = new Set((await readFailures(dir)).map((f) => f.renderer))
  const wanted = BROWSER_RENDERERS.filter((r) => !failed.has(r)).flatMap((r) =>
    pages.map((_, i) => pictureOf(dir, i + 1, r))
  )
  return (await commands.drawingsExist(wanted)).every(Boolean)
}

/**
 * Draws the first pages of one file with both renderers into `dir`. A renderer that cannot open
 * the file, or cannot draw a page, is recorded in `failed.json` and draws nothing for it; the
 * other pages and the other renderer still draw. `pages.json` gives each page's size as Inkbar
 * draws it, or as PDF.js does when Inkbar cannot open the file or size the page.
 */
async function drawFile(dir: string, url: string, password: string | undefined) {
  const failures: Failure[] = []
  const opened: Partial<Record<BrowserRenderer, OpenFile>> = {}
  for (const renderer of BROWSER_RENDERERS) {
    const opening = openers[renderer](url, password)
    try {
      opened[renderer] = await limited(opening)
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
    for (let page = 1; page <= PAGES_PER_FILE; page++) {
      for (const renderer of BROWSER_RENDERERS) {
        await commands.removeDrawing(pictureOf(dir, page, renderer))
      }
    }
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
          sizes[page - 1] ??= await limited(file.size(page))
          await writePng(pictureOf(dir, page, renderer), await limited(file.draw(page)))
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
  if (pageCount > 0) {
    await commands.writeDrawing(
      `${dir}/pages.json`,
      `${JSON.stringify({ pages: sizes }, null, 1)}\n`,
      'utf8'
    )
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
}

describe('drawing', () => {
  it('text-simple page 1 is the same from both renderers', async () => {
    const url = fixtureUrl('text-simple')
    const inkbar = await drawInkbar(url, undefined, 1)
    const pdfjs = await drawPdfjs(url, undefined, 1)
    expect([inkbar.width, inkbar.height]).toEqual([1224, 1584])
    expect([pdfjs.width, pdfjs.height]).toEqual([1224, 1584])
    expect(compare(inkbar, pdfjs).same).toBe(true)
  })

  for (const { set, files } of SETS) {
    describe(set, () => {
      for (const { name, url, password } of files) {
        it(name, async (ctx) => {
          const dir = `.out/${set}/${name}`
          if (await drawnBefore(dir)) ctx.skip()
          await drawFile(dir, url, password)
        })
      }
    })
  }
})
