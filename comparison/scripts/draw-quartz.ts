/**
 * Draws the pages the browser drawing sized, of every file of both sets, with Quartz on the Mac
 * QUARTZ_HOST names (apollo when unset), one page at a time, and writes the Mac's macOS version
 * to `.out/quartz-version.txt`. A file whose pictures are already there is skipped. Name files as
 * `<set>/<name>` to draw only those.
 *
 *   node scripts/draw-quartz.ts [<set>/<name> ...]
 */
import { renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import {
  OUT_DIR,
  outDirOf,
  pagesFor,
  pictureOf,
  pngSize,
  replaceFailures,
  setFiles,
  sizeReason,
  writeWhole,
  type Failure,
} from '../src/out-files.ts'
import { drawWithQuartz, QUARTZ_HOST } from '../src/quartz.ts'
import { claimVersions } from '../src/versions.ts'

const wanted = process.argv.slice(2)
const files = setFiles().filter(
  (file) => wanted.length === 0 || wanted.includes(`${file.set}/${file.name}`)
)
if (wanted.length > 0 && files.length !== wanted.length) {
  throw new Error(`not every file named is in a set: ${wanted.join(', ')}`)
}

const started = Date.now()
const todo = files.flatMap((file) => {
  const dir = outDirOf(file)
  const { pages, done } = pagesFor(dir, 'quartz')
  return done ? [] : [{ file, dir, pages }]
})
const pageCount = todo.reduce((sum, { pages }) => sum + pages.length, 0)
console.log(
  `${todo.length} of ${files.length} files to draw on ${QUARTZ_HOST}, ${pageCount} pages`
)

let drawnPages = 0
const { pages: results, macos } = await drawWithQuartz(
  todo.map(({ file, pages }) => ({
    pdf: file.path,
    pages: pages.map(({ page }) => page),
    ...(file.password !== undefined && { password: file.password }),
  })),
  {
    // The Mac's version is known once it answers; this refuses before it draws a page, then
    // clears the pictures of the files about to be drawn again.
    beforeDrawing: (version) => {
      claimVersions({ quartz: `PDFKit on macOS ${version}` })
      for (const { dir, pages } of todo) {
        for (const { page } of pages)
          rmSync(pictureOf(dir, page, 'quartz'), { force: true })
      }
    },
    onPage: () => {
      if (++drawnPages % 50 === 0) console.log(`${drawnPages} of ${pageCount} pages`)
    },
  }
)

let failed = 0
for (const [i, { dir, pages }] of todo.entries()) {
  const failures: Failure[] = []
  for (const result of results[i]!) {
    if ('reason' in result) {
      failures.push({
        renderer: 'quartz',
        reason: `page ${result.page}: ${result.reason}`,
      })
      continue
    }
    const out = pictureOf(dir, result.page, 'quartz')
    renameSync(result.picture, out)
    const wrong = sizeReason(
      result.page,
      pngSize(out),
      pages.find((p) => p.page === result.page)!
    )
    if (wrong !== undefined) failures.push({ renderer: 'quartz', reason: wrong })
  }
  failed += failures.length
  replaceFailures(dir, 'quartz', failures)
}
rmSync(join(OUT_DIR, 'quartz-out'), { force: true, recursive: true })
writeWhole(join(OUT_DIR, 'quartz-version.txt'), `${macos}\n`)

console.log(
  `macOS ${macos}: ${todo.length} files, ${pageCount} pages in ${Math.round((Date.now() - started) / 1000)} s; ` +
    `${failed} failed.json entries for Quartz written by this run`
)
