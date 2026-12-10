import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { hasTool } from './has-tool.ts'
import { writePng } from './png.ts'
import { notDrawn, requirePageSizes, scoreFile } from './score-file.ts'
import { RENDERERS } from './types.ts'

import type { Failure, SetFile } from './out-files.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const scratch = join(root, '.out', 'checks', 'score-file')
/** A real file, so the run can read its fonts and annotations to place it in a group. */
const pdf = join(root, '..', 'fixtures', 'pdf', 'text-simple.pdf')
const file: SetFile = { set: 'fixtures', name: 'text-simple', path: pdf }

/** A folder as the drawing runs leave it: one 20 x 20 page drawn by every renderer. */
function drawn(dir: string, failures: Failure[] = []): void {
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'pages.json'),
    JSON.stringify({ pages: [{ width: 20, height: 20 }] })
  )
  const data = new Uint8ClampedArray(20 * 20 * 4).fill(255)
  for (const renderer of RENDERERS) {
    writePng(join(dir, `page-1-${renderer}.png`), { width: 20, height: 20, data })
  }
  if (failures.length > 0)
    writeFileSync(join(dir, 'failed.json'), JSON.stringify(failures))
}

beforeEach(() => rmSync(scratch, { recursive: true, force: true }))
afterEach(() => rmSync(scratch, { recursive: true, force: true }))

describe('scoreFile', () => {
  // Scoring reads each file's fonts with `pdffonts`.
  const withPoppler = it.skipIf(!hasTool('pdffonts'))

  withPoppler('scores a page every renderer drew', () => {
    const dir = join(scratch, 'whole')
    drawn(dir)
    const [page, ...rest] = scoreFile(file, dir)
    expect(rest).toEqual([])
    expect(page!.drawn).toEqual([...RENDERERS])
    expect(Object.values(page!.agree).every(Boolean)).toBe(true)
  })

  withPoppler('accepts a picture failed.json records as drawn at another size', () => {
    const dir = join(scratch, 'resized')
    drawn(dir, [
      { renderer: 'quartz', reason: 'page 1: drawn 20 x 20, pages.json has 21 x 20' },
    ])
    expect(scoreFile(file, dir)).toHaveLength(1)
  })

  withPoppler(
    'throws, naming the file, when a picture is there that failed.json says was not drawn',
    () => {
      const dir = join(scratch, 'contradicted')
      drawn(dir, [{ renderer: 'poppler', reason: 'page 1: timed out' }])
      expect(() => scoreFile(file, dir)).toThrow(
        /fixtures\/text-simple: page-1-poppler\.png is there, but failed\.json says it was not drawn \(page 1: timed out\)/
      )
    }
  )

  withPoppler(
    'throws when failed.json says the renderer could not open the file at all',
    () => {
      const dir = join(scratch, 'not-opened')
      drawn(dir, [{ renderer: 'ghostscript', reason: 'Error: could not open' }])
      expect(() => scoreFile(file, dir)).toThrow(/page-1-ghostscript\.png is there/)
    }
  )

  it('throws, naming the file, when there is no pages.json', () => {
    const dir = join(scratch, 'unsized')
    drawn(dir)
    rmSync(join(dir, 'pages.json'))
    expect(() => scoreFile(file, dir)).toThrow(/fixtures\/text-simple: no pages\.json/)
  })
})

describe('requirePageSizes', () => {
  it('names every file with no pages.json', () => {
    const files: SetFile[] = [
      { set: 'fixtures', name: 'a', path: pdf },
      { set: 'outside', name: 'b', path: pdf },
      { set: 'outside', name: 'c', path: pdf },
    ]
    const dirOf = (f: SetFile) => join(scratch, f.set, f.name)
    drawn(dirOf(files[0]!))
    mkdirSync(dirOf(files[1]!), { recursive: true })
    expect(() => requirePageSizes(files, dirOf)).toThrow(
      'no pages.json, so not drawn: outside/b, outside/c'
    )
    drawn(dirOf(files[1]!))
    drawn(dirOf(files[2]!))
    expect(() => requirePageSizes(files, dirOf)).not.toThrow()
  })
})

describe('notDrawn', () => {
  it('reads a failure about the page or the whole file as not drawn', () => {
    expect(
      notDrawn({ renderer: 'poppler', reason: 'page 2: timed out' }, 'poppler', 2)
    ).toBe(true)
    expect(
      notDrawn({ renderer: 'inkbar', reason: 'InkError: not a PDF' }, 'inkbar', 3)
    ).toBe(true)
  })

  it('leaves out other pages, other renderers and pictures drawn at another size', () => {
    expect(
      notDrawn({ renderer: 'poppler', reason: 'page 1: timed out' }, 'poppler', 2)
    ).toBe(false)
    expect(
      notDrawn({ renderer: 'pdfjs', reason: 'page 2: timed out' }, 'poppler', 2)
    ).toBe(false)
    const resized = {
      renderer: 'quartz',
      reason: 'page 2: drawn 612 x 792, pages.json has 1224 x 1584',
    }
    expect(notDrawn(resized, 'quartz', 2)).toBe(false)
  })
})
