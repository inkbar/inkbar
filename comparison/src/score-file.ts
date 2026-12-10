// Scores the pages of one file: reads its drawings, checks them against `failed.json`, writes a
// difference image for each pair that differs, and returns each page's verdicts.
import { existsSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { differenceImage } from './compare.ts'
import { groupOf, readFacts } from './groups.ts'
import { outDirOf, pictureOf, readFailures, readPageSizes } from './out-files.ts'
import { readPng, writePng } from './png.ts'
import { pageResult } from './score.ts'
import { RENDERERS } from './types.ts'

import type { Failure, SetFile } from './out-files.ts'
import type { PageResult, Picture, Renderer } from './types.ts'

/** A `failed.json` reason that records a picture drawn at another size, so drawn all the same. */
const DRAWN = /^page \d+: drawn \d+ x \d+/

/** Whether `failure` says `renderer` did not draw `page`: about that page or the whole file. */
export function notDrawn(failure: Failure, renderer: Renderer, page: number): boolean {
  if (failure.renderer !== renderer || DRAWN.test(failure.reason)) return false
  const match = /^page (\d+):/.exec(failure.reason)
  return match === null || Number(match[1]) === page
}

/**
 * Throws, naming every file of `files` whose folder has no `pages.json`: a file the drawing runs
 * never finished, which would otherwise drop out of the counts unseen.
 */
export function requirePageSizes(
  files: SetFile[],
  dirOf: (file: SetFile) => string = outDirOf
): void {
  const unsized = files.filter((file) => !existsSync(join(dirOf(file), 'pages.json')))
  if (unsized.length > 0) {
    throw new Error(
      `no pages.json, so not drawn: ${unsized.map((f) => `${f.set}/${f.name}`).join(', ')}`
    )
  }
}

/**
 * The verdicts of every page of `file` that `pages.json` gives a size, read from and written to
 * `dir`. Throws when the file has no `pages.json`, or when a picture is there for a page
 * `failed.json` says was not drawn.
 */
export function scoreFile(file: SetFile, dir: string = outDirOf(file)): PageResult[] {
  const sizes = readPageSizes(dir)
  if (sizes === undefined) throw new Error(`${file.set}/${file.name}: no pages.json`)
  const failures = readFailures(dir)
  for (const name of readdirSync(dir)) {
    if (name.endsWith('-diff.png') || name.endsWith('-diff.png.part')) {
      rmSync(join(dir, name))
    }
  }
  const results: PageResult[] = []
  let group: ReturnType<typeof groupOf> | undefined
  for (const [i, size] of sizes.entries()) {
    if (size.width === 0 || size.height === 0) continue
    const page = i + 1
    group ??= groupOf(readFacts(file.path, file.password))
    // One page at a time keeps the pictures in memory to five.
    const drawings: Partial<Record<Renderer, Picture>> = {}
    for (const renderer of RENDERERS) {
      const path = pictureOf(dir, page, renderer)
      if (!existsSync(path)) continue
      const contradiction = failures.find((f) => notDrawn(f, renderer, page))
      if (contradiction !== undefined) {
        throw new Error(
          `${file.set}/${file.name}: page-${page}-${renderer}.png is there, but failed.json says it was not drawn (${contradiction.reason})`
        )
      }
      drawings[renderer] = readPng(path)
    }
    results.push(
      pageResult({
        set: file.set,
        file: file.name,
        page,
        group,
        drawings,
        onDifference: (a, b, [pa, pb]) => {
          const path = join(dir, `page-${page}-${a}-${b}-diff.png`)
          writePng(`${path}.part`, differenceImage(pa, pb))
          renameSync(`${path}.part`, path)
        },
      })
    )
  }
  return results
}
