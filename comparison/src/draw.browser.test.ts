// Draws the first pages of every file of both sets with Inkbar and with PDF.js, and writes the
// pictures, each file's page sizes and what could not be drawn under .out/<set>/<file>/.
import manifestJson from '@inkbar/fixtures/manifest.json'
import { FIXTURE_NAMES, fixtureUrl, type FixtureName } from '@inkbar/fixtures/urls'
import { describe, expect, inject, it } from 'vitest'
import { commands } from 'vitest/browser'

import { compare } from './compare'
import {
  drawFile,
  drawnBefore,
  pictureOf,
  readFailures,
  type BrowserRenderer,
  type Opener,
} from './draw-file'
import { drawInkbar, openInkbar, type OpenFile } from './draw-inkbar'
import { drawPdfjs, openPdfjs, PDFJS_ASSET_FOLDERS, PDFJS_BASE } from './draw-pdfjs'

import type { SetName } from './types'
import type { FixtureMeta } from '@inkbar/fixtures'

declare module 'vitest' {
  interface ProvidedContext {
    /** The outside set's file names, without `.pdf`, from `outsideFiles()`. */
    outsideFiles: string[]
  }
}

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

/** Where the checks of the run's own handling write; no set reads it. */
const CHECKS = '.out/checks'

/** `openInkbar`, with `draw` replaced for the pages `draws` names. */
const inkbarWith =
  (draws: Record<number, (file: OpenFile) => Promise<ImageData>>): Opener =>
  async (url, password) => {
    const file = await openInkbar(url, password)
    return {
      ...file,
      draw: (page) => draws[page]?.(file) ?? file.draw(page),
    }
  }

/** Which of each renderer's three pictures are in `dir`. */
async function picturesIn(dir: string): Promise<Record<BrowserRenderer, boolean[]>> {
  const has = async (renderer: BrowserRenderer) =>
    commands.drawingsExist([1, 2, 3].map((page) => pictureOf(dir, page, renderer)))
  return { inkbar: await has('inkbar'), pdfjs: await has('pdfjs') }
}

describe('drawing', () => {
  it('fetches the fallback font for a Japanese font the file does not hold', async () => {
    await commands.takeFontsServed()
    // Its Japanese lines are in KozMinPr6N with no font file.
    await drawInkbar(fixtureUrl('unembedded-japanese'), undefined, 1)
    expect(await commands.takeFontsServed()).toContain(
      '200 /inkbar-fonts/NotoSansJP-Regular.otf'
    )
  })

  it('serves a file from each folder PDF.js is pointed at', async () => {
    const one: Record<(typeof PDFJS_ASSET_FOLDERS)[number], string> = {
      'cmaps/': '78-H.bcmap',
      'standard_fonts/': 'FoxitSerif.pfb',
      'wasm/': 'openjpeg.wasm',
      'iccs/': 'CGATS001Compat-v2-micro.icc',
    }
    for (const folder of PDFJS_ASSET_FOLDERS) {
      const response = await fetch(`${PDFJS_BASE}${folder}${one[folder]}`)
      expect([folder, response.status]).toEqual([folder, 200])
    }
  })

  it('rejects a PDF.js page drawn while an asset could not be loaded', async () => {
    // Its Japanese lines need a character map PDF.js fetches.
    const url = fixtureUrl('unembedded-japanese')
    const file = await openPdfjs(url, undefined, '/no-such-pdfjs/')
    const outcome = await file.draw(1).then(
      () => 'drawn',
      (err: unknown) => String(err)
    )
    await file.close()
    expect(outcome).toMatch(/PDF\.js could not load \/no-such-pdfjs\/cmaps\//)
  })

  it('text-simple page 1 is the same from both renderers', async () => {
    const url = fixtureUrl('text-simple')
    const inkbar = await drawInkbar(url, undefined, 1)
    const pdfjs = await drawPdfjs(url, undefined, 1)
    expect([inkbar.width, inkbar.height]).toEqual([1224, 1584])
    expect([pdfjs.width, pdfjs.height]).toEqual([1224, 1584])
    expect(compare(inkbar, pdfjs).same).toBe(true)
  })

  describe('a file that cannot be drawn', () => {
    it('records a file neither renderer opens and draws nothing', async () => {
      const dir = `${CHECKS}/not-a-pdf`
      await commands.removeDrawing(dir)
      await drawFile(dir, `${PDFJS_BASE}LICENSE`, undefined)
      const failures = await readFailures(dir)
      expect(failures.map((f) => f.renderer)).toEqual(['inkbar', 'pdfjs'])
      expect(await commands.readDrawing(`${dir}/pages.json`)).toBeNull()
      expect(await picturesIn(dir)).toEqual({
        inkbar: [false, false, false],
        pdfjs: [false, false, false],
      })
    })

    it('records a page one renderer fails and draws the rest', async () => {
      const dir = `${CHECKS}/page-fails`
      await commands.removeDrawing(dir)
      const other = { renderer: 'poppler', reason: 'page 1: written by another run' }
      await commands.writeDrawing(`${dir}/failed.json`, JSON.stringify([other]), 'utf8')
      await drawFile(dir, fixtureUrl('text-simple'), undefined, {
        openers: {
          inkbar: inkbarWith({ 2: () => Promise.reject(new Error('no page 2')) }),
          pdfjs: openPdfjs,
        },
      })
      expect(await readFailures(dir)).toEqual([
        other,
        { renderer: 'inkbar', reason: 'page 2: Error: no page 2' },
      ])
      expect(await picturesIn(dir)).toEqual({
        inkbar: [true, false, true],
        pdfjs: [true, true, true],
      })
      expect(await drawnBefore(dir)).toBe(true)
    })

    it('gives up on a page that takes too long and draws no more with that renderer', async () => {
      const dir = `${CHECKS}/given-up`
      await commands.removeDrawing(dir)
      let closed = false
      await drawFile(dir, fixtureUrl('text-simple'), undefined, {
        openers: {
          inkbar: async (url, password) => {
            const file = await openInkbar(url, password)
            return {
              ...file,
              draw: (page) =>
                page === 1 ? new Promise<never>(() => {}) : file.draw(page),
              close: () => {
                closed = true
                return file.close()
              },
            }
          },
          pdfjs: openPdfjs,
        },
        limitMs: 3000,
      })
      expect(await readFailures(dir)).toEqual([
        { renderer: 'inkbar', reason: 'page 1: GaveUp: gave up after 3 s' },
        { renderer: 'inkbar', reason: 'page 2: an earlier page was given up' },
        { renderer: 'inkbar', reason: 'page 3: an earlier page was given up' },
      ])
      expect(closed).toBe(true)
      expect(await picturesIn(dir)).toEqual({
        inkbar: [false, false, false],
        pdfjs: [true, true, true],
      })
      expect(await drawnBefore(dir)).toBe(true)
    })

    it('records a picture whose size is not the one pages.json gives, and keeps it', async () => {
      const dir = `${CHECKS}/wrong-size`
      await commands.removeDrawing(dir)
      await drawFile(dir, fixtureUrl('text-simple'), undefined, {
        openers: {
          inkbar: openInkbar,
          pdfjs: async (url, password) => {
            const file = await openPdfjs(url, password)
            return {
              ...file,
              draw: async (page) =>
                page === 1 ? new ImageData(1225, 1584) : file.draw(page),
            }
          },
        },
      })
      expect(await readFailures(dir)).toEqual([
        {
          renderer: 'pdfjs',
          reason: 'page 1: drawn 1225 x 1584, pages.json has 1224 x 1584',
        },
      ])
      expect(await picturesIn(dir)).toEqual({
        inkbar: [true, true, true],
        pdfjs: [true, true, true],
      })
    })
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
