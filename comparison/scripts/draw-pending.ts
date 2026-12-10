/**
 * Draws the first three pages of every pending outside file with Poppler alone, for a reading of
 * the pages before any other renderer draws them, and reads each file's group. Writes the
 * pictures and `pages.json` where a full run puts them, and a summary of each file's pages, group
 * and failures to `.out/pending.json`. Nothing here is scored or published. A file drawn before
 * is left as it is.
 *
 *   node scripts/draw-pending.ts
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { outsideFiles } from '../src/corpus.ts'
import { drawWithPopplerOnly, versionOf } from '../src/draw-cli.ts'
import { groupOf, readFacts } from '../src/groups.ts'
import {
  OUT_DIR,
  outDirOf,
  readFailures,
  readPageSizes,
  writeWhole,
  type Failure,
  type SetFile,
} from '../src/out-files.ts'
import { claimVersions } from '../src/versions.ts'

import type { Group } from '../src/types.ts'

/** Files drawn at once. */
const AT_ONCE = 2

interface Summary {
  name: string
  /** Pages Poppler sized, of the first three. */
  pages: number
  group?: Group
  /** Why the group could not be read. */
  groupError?: string
  failures: Failure[]
}

const files: SetFile[] = outsideFiles('pending').map(({ name, path }) => ({
  set: 'outside',
  name,
  path,
}))
const missing = files.filter((file) => !existsSync(file.path))
if (missing.length > 0) {
  throw new Error(
    `not downloaded, run fetch first: ${missing.map((f) => f.name).join(', ')}`
  )
}

const started = Date.now()
const poppler = versionOf('poppler')
console.log(JSON.stringify({ poppler }))
// The Poppler drawings made here are scored later, so they claim the version too, before drawing.
claimVersions({ poppler })
const summaries: Summary[] = []
let next = 0
let drew = 0
async function worker(): Promise<void> {
  while (next < files.length) {
    const file = files[next++]!
    const dir = outDirOf(file)
    if (await drawWithPopplerOnly(file, dir)) drew++
    const sizes = readPageSizes(dir) ?? []
    const summary: Summary = {
      name: file.name,
      pages: sizes.filter(({ width, height }) => width > 0 && height > 0).length,
      failures: readFailures(dir),
    }
    try {
      summary.group = groupOf(readFacts(file.path))
    } catch (error) {
      summary.groupError = error instanceof Error ? error.message : String(error)
    }
    summaries.push(summary)
    if (summaries.length % 25 === 0)
      console.log(`${summaries.length} of ${files.length} files`)
  }
}
await Promise.all(Array.from({ length: AT_ONCE }, worker))

summaries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
writeWhole(join(OUT_DIR, 'pending.json'), `${JSON.stringify(summaries, null, 1)}\n`)

const pagesByGroup: Record<string, number> = {}
for (const { pages, group } of summaries) {
  const key = group ?? 'unread'
  pagesByGroup[key] = (pagesByGroup[key] ?? 0) + pages
}
console.log(
  JSON.stringify(
    {
      files: files.length,
      drawnByThisRun: drew,
      pages: summaries.reduce((sum, { pages }) => sum + pages, 0),
      pagesByGroup,
      notOpened: summaries
        .filter(
          (s) => readPageSizes(outDirOf({ set: 'outside', name: s.name })) === undefined
        )
        .map((s) => s.name),
      withFailures: summaries.filter((s) => s.failures.length > 0).map((s) => s.name),
      groupErrors: summaries.filter((s) => s.groupError !== undefined).map((s) => s.name),
      seconds: Math.round((Date.now() - started) / 1000),
    },
    null,
    2
  )
)
