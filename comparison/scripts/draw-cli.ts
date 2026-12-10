/**
 * Draws the pages the browser drawing sized, of every file of both sets, with Poppler and with
 * Ghostscript, two files at a time. A file whose pictures are already there is skipped. Name
 * files as `<set>/<name>` to draw only those.
 *
 *   node scripts/draw-cli.ts [<set>/<name> ...]
 */
import { CLI_RENDERERS, drawFile, versions } from '../src/draw-cli.ts'
import { outDirOf, readFailures, readPageSizes, setFiles } from '../src/out-files.ts'
import { claimVersions } from '../src/versions.ts'

/** Files drawn at once. */
const AT_ONCE = 2

const wanted = process.argv.slice(2)
const files = setFiles().filter(
  (file) => wanted.length === 0 || wanted.includes(`${file.set}/${file.name}`)
)
if (wanted.length > 0 && files.length !== wanted.length) {
  throw new Error(`not every file named is in a set: ${wanted.join(', ')}`)
}

const started = Date.now()
const drewWith = versions()
console.log(JSON.stringify(drewWith))
// Refuses before drawing when either renderer's kept drawings were made with another version.
claimVersions(drewWith)
let next = 0
let done = 0
let drew = 0
const noPages: string[] = []
async function worker(): Promise<void> {
  while (next < files.length) {
    const file = files[next++]!
    const dir = outDirOf(file)
    if (readPageSizes(dir) === undefined) noPages.push(`${file.set}/${file.name}`)
    else if ((await drawFile(file, dir)).length > 0) drew++
    if (++done % 25 === 0) console.log(`${done} of ${files.length} files`)
  }
}
await Promise.all(Array.from({ length: AT_ONCE }, worker))

const failures = files.flatMap((file) =>
  readFailures(outDirOf(file)).filter((f) =>
    (CLI_RENDERERS as readonly string[]).includes(f.renderer)
  )
)
console.log(
  `${files.length} files, ${drew} drawn by this run, in ${Math.round((Date.now() - started) / 1000)} s; ` +
    `${failures.length} failed.json entries for Poppler and Ghostscript`
)
if (noPages.length > 0) console.log(`no pages.json, so not drawn: ${noPages.join(', ')}`)
