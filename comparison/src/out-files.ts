// Node side of the drawing runs that draw outside the browser: which files to draw, where their
// output goes, and the handling of `pages.json` and `failed.json` the browser drawing set up.
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { outsideFiles } from './corpus.ts'
import { NAME_SHAPES, openingFixtures } from './sets.ts'

import type { SetName } from './types.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const fixturesDir = dirname(
  createRequire(import.meta.url).resolve('@inkbar/fixtures/manifest.json')
)

/** Where every drawing run writes. */
export const OUT_DIR = join(root, '.out')

/** One file to draw. */
export interface SetFile {
  set: SetName
  /** The file's name in its set, without `.pdf`. */
  name: string
  /** Where the file is on this machine. */
  path: string
  password?: string
}

/** One entry of a file's `failed.json`. */
export interface Failure {
  renderer: string
  reason: string
}

export interface Size {
  width: number
  height: number
}

/**
 * Every file of both sets, fixtures first, the outside files from `corpusJson` without the
 * pending ones. Throws on a name of the wrong shape.
 */
export function setFiles(corpusJson?: string): SetFile[] {
  const files: SetFile[] = [
    ...openingFixtures().map(({ name, file, password }) => ({
      set: 'fixtures' as const,
      name,
      path: join(fixturesDir, file),
      ...(password !== undefined && { password }),
    })),
    ...outsideFiles('read', corpusJson).map(({ name, path }) => ({
      set: 'outside' as const,
      name,
      path,
    })),
  ]
  for (const { set, name } of files) {
    if (!NAME_SHAPES[set].test(name)) throw new Error(`${set}: unexpected name ${name}`)
  }
  return files
}

/** Where a file's drawings go. */
export const outDirOf = ({ set, name }: Pick<SetFile, 'set' | 'name'>): string =>
  join(OUT_DIR, set, name)

export const pictureOf = (dir: string, page: number, renderer: string): string =>
  join(dir, `page-${page}-${renderer}.png`)

/** Writes `content` beside `path` and renames it over `path`. */
export function writeWhole(path: string, content: string | Uint8Array): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(`${path}.part`, content)
  renameSync(`${path}.part`, path)
}

/** The page sizes in `dir/pages.json`; undefined when there is none. */
export function readPageSizes(dir: string): Size[] | undefined {
  const path = join(dir, 'pages.json')
  if (!existsSync(path)) return undefined
  return (JSON.parse(readFileSync(path, 'utf8')) as { pages: Size[] }).pages
}

/** The entries of `dir/failed.json`; none when there is no such file. */
export function readFailures(dir: string): Failure[] {
  const path = join(dir, 'failed.json')
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Failure[]) : []
}

/** Replaces `renderer`'s entries in `dir/failed.json` with `failures`; other entries stay. */
export function replaceFailures(
  dir: string,
  renderer: string,
  failures: Failure[]
): void {
  const all = [...readFailures(dir).filter((f) => f.renderer !== renderer), ...failures]
  const path = join(dir, 'failed.json')
  if (all.length === 0) rmSync(path, { force: true })
  else writeWhole(path, `${JSON.stringify(all, null, 1)}\n`)
}

/** The page a failure names (`page <n>: ...`), or undefined for one about the whole file. */
const pageOf = (failure: Failure): number | undefined => {
  const match = /^page (\d+):/.exec(failure.reason)
  return match ? Number(match[1]) : undefined
}

/**
 * What `renderer` has to draw in `dir`: the pages `pages.json` gives a size other than 0 x 0,
 * each with its size, and whether an earlier run drew them all. A page counts as drawn when a
 * `failed.json` entry of `renderer` names it, or when its picture is there at the size
 * `pages.json` gives. A picture of another size that no entry records was drawn before
 * `pages.json` was written anew, and is drawn again, as is a file there that is not a PNG. A file with no `pages.json` has nothing to
 * draw.
 */
export function pagesFor(
  dir: string,
  renderer: string
): { pages: (Size & { page: number })[]; done: boolean } {
  const sizes = readPageSizes(dir) ?? []
  const pages = sizes
    .map((size, i) => ({ ...size, page: i + 1 }))
    .filter(({ width, height }) => width > 0 && height > 0)
  const failures = readFailures(dir).filter((f) => f.renderer === renderer)
  const recorded = (page: number) =>
    failures.some((f) => [undefined, page].includes(pageOf(f)))
  const done = pages.every(({ page, width, height }) => {
    if (recorded(page)) return true
    const path = pictureOf(dir, page, renderer)
    if (!existsSync(path)) return false
    let size: Size
    try {
      size = pngSize(path)
    } catch {
      // Not a PNG: drawn again.
      return false
    }
    return sizeReason(page, size, { width, height }) === undefined
  })
  return { pages, done }
}

/** The pixel size in a PNG's header. */
export function pngSize(path: string): Size {
  const head = readFileSync(path).subarray(0, 24)
  if (head.toString('latin1', 12, 16) !== 'IHDR') throw new Error(`${path} is not a PNG`)
  return { width: head.readUInt32BE(16), height: head.readUInt32BE(20) }
}

/** The `failed.json` reason for a picture whose size is not the one `pages.json` gives. */
export function sizeReason(page: number, drawn: Size, wanted: Size): string | undefined {
  if (drawn.width === wanted.width && drawn.height === wanted.height) return undefined
  return `page ${page}: drawn ${drawn.width} x ${drawn.height}, pages.json has ${wanted.width} x ${wanted.height}`
}
