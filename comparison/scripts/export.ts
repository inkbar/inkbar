/**
 * Copies `results.json` and the drawings of every page the site shows into the site's
 * repository, and writes the list of those pages as `shown.json`. Run after `score`.
 *
 *   pnpm --filter @inkbar/comparison run export -- --to ../landing
 *
 * `differs` and `split` are rebuilt from the results each time; the titles and causes written
 * into an earlier `shown.json`, and its `hard` and `leftOut` lists, are kept. Each drawing is
 * scaled down to at most `MAX_WIDTH` pixels wide and written as lossless WebP with the site's
 * own `sharp`, and each is decoded again to check every pixel survived. Nothing is written when
 * the target is not the site, when the site has uncommitted changes among the files the export
 * replaces (`shown.json` aside, which it reads), when the site lacks `sharp` or prettier, when a
 * picture is not a drawing of a file in the current sets, or when the pictures take more than
 * `BUDGET` bytes. A page whose difference image against its first choice is missing takes the
 * next renderer that has one, or none.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { CORPUS_JSON, outsideFiles } from '../src/corpus.ts'
import {
  FORMAT,
  MAX_WIDTH,
  buildShown,
  checkBudget,
  checkPublishable,
  imagesOf,
  markTooFine,
  pdfiumShare,
  withTallies,
  marksShow,
  scaleToWidth,
  selectionOf,
} from '../src/export.ts'
import { OUT_DIR, writeWhole } from '../src/out-files.ts'
import { readPng } from '../src/png.ts'
import { openingFixtures } from '../src/sets.ts'
import { checkSite, prettierOf, requireFromSite, siteDir } from '../src/site.ts'

import type { Corpus } from '../src/corpus.ts'
import type { ShownFile } from '../src/export.ts'
import type { Picture, Results, SetName } from '../src/types.ts'

const args = process.argv.slice(2).filter((arg) => arg !== '--')
const at = args.indexOf('--to')
if (at === -1 || args[at + 1] === undefined) {
  console.error('usage: export --to <the site repository>')
  process.exit(1)
}
const site = siteDir(args[at + 1]!, process.env, process.cwd())

/** What `git status` lists under the export's folders, but `shown.json`, which it reads. */
function uncommitted(): string[] {
  const run = spawnSync(
    'git',
    ['status', '--porcelain', '--', 'src/data/rendering', 'src/assets/rendering'],
    { cwd: site, encoding: 'utf8' }
  )
  if (run.status !== 0) throw new Error(`${site} is not a git repository: ${run.stderr}`)
  return run.stdout
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => line.slice(3))
    .filter((path) => path !== 'src/data/rendering/shown.json')
}

const sitePackage = join(site, 'package.json')
checkSite(
  site,
  existsSync(sitePackage)
    ? (JSON.parse(readFileSync(sitePackage, 'utf8')) as { name?: string }).name
    : undefined,
  existsSync(sitePackage) ? uncommitted() : []
)
const prettier = prettierOf(site)

/** The part of `sharp` the export uses. */
interface Sharp {
  webp(options: { lossless: true; effort: number }): Sharp
  raw(): Sharp
  toBuffer(): Promise<Buffer>
}
type SharpFactory = (
  input: Buffer,
  options?: { raw: { width: number; height: number; channels: 3 | 4 } }
) => Sharp
// The site already depends on sharp for its own pictures; the export uses that copy.
const sharp = requireFromSite(site, 'sharp') as SharpFactory
const dataDir = join(site, 'src', 'data', 'rendering')
const assetsDir = join(site, 'src', 'assets', 'rendering')

const fixtures = openingFixtures()
const corpus = JSON.parse(readFileSync(CORPUS_JSON, 'utf8')) as Corpus
const origins = new Map(corpus.files.map((f) => [f.name, f.origin]))
const files: Record<SetName, ReadonlySet<string>> = {
  outside: new Set(outsideFiles().map((f) => f.name)),
  fixtures: new Set(fixtures.map((f) => f.name)),
}
const fromPdfium = new Set<string>(
  fixtures.filter((f) => f.file.startsWith('corpus/')).map((f) => f.name)
)

function sourceOf(set: SetName, file: string): string {
  if (set === 'outside') {
    const origin = origins.get(file)
    if (origin === undefined)
      throw new Error(`outside file ${file} is not in corpus.json`)
    return origin
  }
  return fromPdfium.has(file)
    ? "PDFium's test corpus (BSD 3-Clause licence)"
    : "generated for Inkbar's tests"
}

const resultsText = readFileSync(join(OUT_DIR, 'results.json'), 'utf8')
const results = JSON.parse(resultsText) as Results
const passOf = new Map(
  corpus.files.map((f) => [
    f.name,
    f.byHand !== undefined ? ('byHand' as const) : (f.pass ?? 0),
  ])
)
// Refuses while any outside file is pending; `outsideFiles()` leaves pending files out as well.
const selection = withTallies(selectionOf(corpus.govdocs1), results, (file) =>
  passOf.get(file)
)
const stale = [...new Set(results.pages.map((p) => `${p.set}/${p.file}`))].filter(
  (name) => {
    const [set, file] = name.split('/') as [SetName, string]
    return !files[set].has(file)
  }
)
if (stale.length > 0) {
  throw new Error(`results.json has files not in the current sets: ${stale.join(', ')}`)
}

const shownPath = join(dataDir, 'shown.json')
const previous = existsSync(shownPath)
  ? (JSON.parse(readFileSync(shownPath, 'utf8')) as ShownFile)
  : undefined
const handPicked = new Set(
  corpus.files.filter((f) => f.byHand !== undefined).map((f) => f.name)
)
const built = buildShown(
  results,
  previous,
  sourceOf,
  (page, renderer) =>
    existsSync(
      join(OUT_DIR, page.set, page.file, `page-${page.page}-inkbar-${renderer}-diff.png`)
    ),
  {
    selection,
    fixtures: pdfiumShare(results, fromPdfium),
    byHand: (set, file) => set === 'outside' && handPicked.has(file),
  }
)
// Where a difference picture's marks fade out at the width a row shows it, the site says so and
// links the full-size picture; where they fade out even at full size, the picture is left out.
const shown = markTooFine(built, (entry) => {
  const picture = readPng(
    join(
      OUT_DIR,
      entry.set,
      entry.file,
      `page-${entry.page}-inkbar-${entry.diffWith}-diff.png`
    )
  )
  if (marksShow(picture)) return 'shows'
  return marksShow(picture, MAX_WIDTH) ? 'full-size-only' : 'hidden'
})

/**
 * `picture` as lossless WebP, without alpha when it is opaque throughout. Throws when the file
 * does not decode to the same pixels.
 */
async function webp(picture: Picture, name: string): Promise<Uint8Array> {
  const { width, height, data } = picture
  let opaque = true
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] !== 255) {
      opaque = false
      break
    }
  }
  const pixels = opaque ? new Uint8Array(width * height * 3) : new Uint8Array(data)
  if (opaque) {
    for (let p = 0; p < width * height; p++) {
      pixels[p * 3] = data[p * 4]!
      pixels[p * 3 + 1] = data[p * 4 + 1]!
      pixels[p * 3 + 2] = data[p * 4 + 2]!
    }
  }
  const raw = { width, height, channels: opaque ? (3 as const) : (4 as const) }
  const bytes = await sharp(Buffer.from(pixels), { raw })
    .webp({ lossless: true, effort: 6 })
    .toBuffer()
  const back = await sharp(bytes).raw().toBuffer()
  if (!back.equals(Buffer.from(pixels))) {
    throw new Error(`${name}: the WebP does not decode to the drawn pixels`)
  }
  return new Uint8Array(bytes)
}

const rules = { outDir: OUT_DIR, checksDir: join(OUT_DIR, 'checks'), files }
const copies = imagesOf(shown, OUT_DIR)
const written: { to: string; bytes: Uint8Array }[] = []
for (const { from, to } of copies) {
  checkPublishable(from, rules)
  if (!existsSync(from)) throw new Error(`${from} is not there`)
  written.push({ to, bytes: await webp(scaleToWidth(readPng(from), MAX_WIDTH), to) })
}
const total = written.reduce((sum, { bytes }) => sum + bytes.length, 0)
checkBudget(total)

rmSync(assetsDir, { recursive: true, force: true })
for (const { to, bytes } of written) writeWhole(join(assetsDir, to), bytes)
writeWhole(join(dataDir, 'results.json'), resultsText)
writeWhole(shownPath, `${JSON.stringify(shown, null, 2)}\n`)

// The site checks its formatting; write the two files as its formatter would.
const formatted = spawnSync(prettier, ['--write', 'src/data/rendering/'], {
  cwd: site,
  stdio: 'inherit',
})
if (formatted.status !== 0) throw new Error('the site formatter failed')

const untold = [...shown.differs, ...shown.split].filter((s) => !s.title || !s.cause)
console.log(
  `differs ${shown.differs.length}, split ${shown.split.length}, hard ${shown.hard.length}, left out ${shown.leftOut.length}`
)
console.log(
  `${written.length} pictures, ${total.toLocaleString('en')} bytes, at most ${MAX_WIDTH} px wide, lossless ${FORMAT}`
)
if (untold.length > 0) {
  console.log(`${untold.length} entries have no title or cause yet`)
}
