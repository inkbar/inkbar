import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  drawFile,
  drawPage,
  drawWithPopplerOnly,
  installed,
  versions,
  type CliRenderer,
} from './draw-cli.ts'
import {
  OUT_DIR,
  pictureOf,
  pngSize,
  readFailures,
  readPageSizes,
  setFiles,
  writeWhole,
  type SetFile,
} from './out-files.ts'

/** Where these checks write; no set reads it. */
const CHECKS = join(OUT_DIR, 'checks', 'cli')

const fixture = (name: string): SetFile => {
  const file = setFiles().find((f) => f.set === 'fixtures' && f.name === name)
  if (!file) throw new Error(`no fixture ${name}`)
  return file
}

/** A fresh folder under the checks folder. */
const freshDir = (name: string): string => {
  const dir = join(CHECKS, name)
  rmSync(dir, { force: true, recursive: true })
  return dir
}

const writePages = (dir: string, pages: { width: number; height: number }[]) =>
  writeWhole(join(dir, 'pages.json'), `${JSON.stringify({ pages })}\n`)

/** The start of a PNG, as far as its header: enough for `pngSize`, and no picture. */
const pngHead = (width: number, height: number): Uint8Array => {
  const head = Buffer.alloc(24)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head)
  head.writeUInt32BE(13, 8)
  head.write('IHDR', 12, 'latin1')
  head.writeUInt32BE(width, 16)
  head.writeUInt32BE(height, 20)
  return head
}

for (const renderer of ['poppler', 'ghostscript'] as const satisfies CliRenderer[]) {
  describe.skipIf(!installed(renderer))(renderer, () => {
    const draw = async (name: string, page: number, password?: string) => {
      const out = join(freshDir(`${renderer}-${name}`), `page-${page}.png`)
      const reason = await drawPage(renderer, fixture(name).path, page, out, password)
      return { reason, size: existsSync(out) ? pngSize(out) : undefined }
    }

    it('names its version', () => {
      expect(versions()[renderer]).toMatch(/^\d+\.\d+(\.\d+)?$/)
    })

    it('draws text-simple page 1 at 2 pixels per point', async () => {
      expect(await draw('text-simple', 1)).toEqual({
        reason: undefined,
        size: { width: 1224, height: 1584 },
      })
    })

    // The sizes `pages.json` gives for these pages, as Inkbar draws them.
    it('draws the crop box of a page that has one', async () => {
      expect((await draw('cropbox-offset', 1)).size).toEqual({
        width: 1000,
        height: 1400,
      })
    })

    it('draws a page at its own /Rotate', async () => {
      expect((await draw('text-rotated-90', 1)).size).toEqual({
        width: 1584,
        height: 1224,
      })
    })

    it('opens an encrypted fixture with its manifest password', async () => {
      const { password } = fixture('encrypted-aes')
      expect(password).toBeDefined()
      expect((await draw('encrypted-aes', 1)).size).toBeUndefined()
      expect(await draw('encrypted-aes', 1, password)).toEqual({
        reason: undefined,
        size: { width: 1224, height: 1584 },
      })
    })
  })
}

describe.skipIf(!installed('poppler') || !installed('ghostscript'))('drawFile', () => {
  it('draws each page pages.json sizes and skips a 0 x 0 page', async () => {
    const dir = freshDir('file-drawn')
    writePages(dir, [
      { width: 1224, height: 1584 },
      { width: 0, height: 0 },
      { width: 1224, height: 1584 },
    ])
    await drawFile(fixture('text-simple'), dir)
    for (const renderer of ['poppler', 'ghostscript']) {
      expect([1, 2, 3].map((page) => existsSync(pictureOf(dir, page, renderer)))).toEqual(
        [true, false, true]
      )
    }
    expect(readFailures(dir)).toEqual([])
  })

  it('records a file it cannot draw and keeps the other entries', async () => {
    const dir = freshDir('file-not-drawn')
    writePages(dir, [{ width: 100, height: 100 }])
    const other = { renderer: 'inkbar', reason: 'page 1: written by another run' }
    writeWhole(join(dir, 'failed.json'), JSON.stringify([other]))
    await drawFile(
      { set: 'fixtures', name: 'missing', path: join(dir, 'no-such.pdf') },
      dir
    )
    const failures = readFailures(dir)
    expect(failures[0]).toEqual(other)
    expect(failures.slice(1).map((f) => f.renderer)).toEqual(['poppler', 'ghostscript'])
    for (const { reason } of failures.slice(1)) expect(reason).toMatch(/^page 1: /)
    expect(existsSync(pictureOf(dir, 1, 'poppler'))).toBe(false)
  })

  it('records a picture whose size is not the one pages.json gives, and keeps it', async () => {
    const dir = freshDir('file-wrong-size')
    writePages(dir, [{ width: 1225, height: 1584 }])
    await drawFile(fixture('text-simple'), dir, ['poppler'])
    expect(readFailures(dir)).toEqual([
      {
        renderer: 'poppler',
        reason: 'page 1: drawn 1224 x 1584, pages.json has 1225 x 1584',
      },
    ])
    expect(existsSync(pictureOf(dir, 1, 'poppler'))).toBe(true)
  })

  it('leaves a file an earlier run drew', async () => {
    const dir = freshDir('file-drawn-before')
    writePages(dir, [{ width: 1224, height: 1584 }])
    const earlier = pngHead(1224, 1584)
    writeWhole(pictureOf(dir, 1, 'poppler'), earlier)
    const drawn = await drawFile(fixture('text-simple'), dir, ['poppler'])
    expect(drawn).toEqual([])
    expect(readFileSync(pictureOf(dir, 1, 'poppler'))).toEqual(Buffer.from(earlier))
  })

  it('leaves a picture of another size that failed.json records', async () => {
    const dir = freshDir('file-drawn-before-other-size')
    writePages(dir, [{ width: 1225, height: 1584 }])
    writeWhole(pictureOf(dir, 1, 'poppler'), pngHead(1224, 1584))
    const recorded = {
      renderer: 'poppler',
      reason: 'page 1: drawn 1224 x 1584, pages.json has 1225 x 1584',
    }
    writeWhole(join(dir, 'failed.json'), JSON.stringify([recorded]))
    expect(await drawFile(fixture('text-simple'), dir, ['poppler'])).toEqual([])
  })

  it('draws again a picture of another size that failed.json does not record', async () => {
    // Drawn while pages.json gave other sizes, as for a file Poppler alone drew first.
    const dir = freshDir('file-sizes-changed')
    writePages(dir, [{ width: 1225, height: 1584 }])
    writeWhole(pictureOf(dir, 1, 'poppler'), pngHead(1224, 1584))
    expect(await drawFile(fixture('text-simple'), dir, ['poppler'])).toEqual(['poppler'])
    expect(readFailures(dir)).toEqual([
      {
        renderer: 'poppler',
        reason: 'page 1: drawn 1224 x 1584, pages.json has 1225 x 1584',
      },
    ])
    expect(readFileSync(pictureOf(dir, 1, 'poppler')).length).toBeGreaterThan(24)
  })
})

describe.skipIf(!installed('poppler'))('drawWithPopplerOnly', () => {
  it('draws the first three pages with Poppler alone and sizes them as Poppler draws them', async () => {
    const dir = freshDir('poppler-only')
    expect(await drawWithPopplerOnly(fixture('outline'), dir)).toBe(true)
    expect(readPageSizes(dir)).toEqual([
      { width: 1224, height: 1584 },
      { width: 1224, height: 1584 },
      { width: 1224, height: 1584 },
    ])
    for (const page of [1, 2, 3]) {
      expect(pngSize(pictureOf(dir, page, 'poppler'))).toEqual({
        width: 1224,
        height: 1584,
      })
    }
    expect(existsSync(pictureOf(dir, 4, 'poppler'))).toBe(false)
    for (const renderer of ['inkbar', 'pdfjs', 'ghostscript', 'quartz']) {
      expect(existsSync(pictureOf(dir, 1, renderer))).toBe(false)
    }
    expect(readFailures(dir)).toEqual([])
  })

  it('draws a file of fewer pages than three, at its own /Rotate', async () => {
    const dir = freshDir('poppler-only-rotated')
    await drawWithPopplerOnly(fixture('text-rotated-90'), dir)
    expect(readPageSizes(dir)).toEqual([{ width: 1584, height: 1224 }])
  })

  it('leaves a file it drew before', async () => {
    const dir = freshDir('poppler-only-before')
    await drawWithPopplerOnly(fixture('text-simple'), dir)
    expect(await drawWithPopplerOnly(fixture('text-simple'), dir)).toBe(false)
  })

  it('records a file Poppler cannot open, and writes no pages.json', async () => {
    const dir = freshDir('poppler-only-missing')
    const other = { renderer: 'inkbar', reason: 'written by another run' }
    writeWhole(join(dir, 'failed.json'), JSON.stringify([other]))
    await drawWithPopplerOnly(
      { set: 'outside', name: 'missing', path: join(dir, 'no-such.pdf') },
      dir
    )
    const failures = readFailures(dir)
    expect(failures[0]).toEqual(other)
    expect(failures.slice(1).map((f) => f.renderer)).toEqual(['poppler'])
    expect(failures[1]?.reason).toMatch(/^pdfinfo exited/)
    expect(readPageSizes(dir)).toBeUndefined()
  })
})
