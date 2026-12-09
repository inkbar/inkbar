/**
 * Copies `results.json` and the drawings of every page the site shows into the site's
 * repository, and writes the list of those pages as `shown.json`. Run after `score`.
 *
 *   pnpm --filter @inkbar/comparison run export -- --to ../landing
 *
 * `differs` and `split` are rebuilt from the results each time; the titles and causes written
 * into an earlier `shown.json`, and its `hard` and `leftOut` lists, are kept. Each drawing is
 * scaled down to at most `MAX_WIDTH` pixels wide. Nothing is written when a picture is not a
 * drawing of a file in the current sets, or when the pictures take more than `BUDGET` bytes.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { encode } from 'fast-png'

import { CORPUS_JSON, outsideFiles } from '../src/corpus.ts'
import {
  MAX_WIDTH,
  buildShown,
  checkBudget,
  checkPublishable,
  imagesOf,
  scaleToWidth,
} from '../src/export.ts'
import { OUT_DIR, writeWhole } from '../src/out-files.ts'
import { readPng } from '../src/png.ts'
import { openingFixtures } from '../src/sets.ts'

import type { Corpus } from '../src/corpus.ts'
import type { ShownFile } from '../src/export.ts'
import type { Picture, Results, SetName } from '../src/types.ts'

const args = process.argv.slice(2).filter((arg) => arg !== '--')
const at = args.indexOf('--to')
if (at === -1 || args[at + 1] === undefined) {
  console.error('usage: export --to <the site repository>')
  process.exit(1)
}
// pnpm runs the script in this package; a relative path is meant from where pnpm was run.
const site = resolve(process.env.INIT_CWD ?? process.cwd(), args[at + 1]!)
if (
  !existsSync(join(site, 'astro.config.mjs')) &&
  !existsSync(join(site, 'astro.config.ts'))
) {
  console.error(`${site} is not the site's repository`)
  process.exit(1)
}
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
const shown = buildShown(results, previous, sourceOf)

/** A PNG of `picture`, without alpha when it is opaque throughout. */
function png(picture: Picture): Uint8Array {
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
  return encode(
    { width, height, data: pixels, channels: opaque ? 3 : 4, depth: 8 },
    { zlib: { level: 9 } }
  )
}

const rules = { outDir: OUT_DIR, checksDir: join(OUT_DIR, 'checks'), files }
const copies = imagesOf(shown, OUT_DIR)
const written: { to: string; bytes: Uint8Array }[] = []
for (const { from, to } of copies) {
  checkPublishable(from, rules)
  if (!existsSync(from)) throw new Error(`${from} is not there`)
  written.push({ to, bytes: png(scaleToWidth(readPng(from), MAX_WIDTH)) })
}
const total = written.reduce((sum, { bytes }) => sum + bytes.length, 0)
checkBudget(total)

rmSync(assetsDir, { recursive: true, force: true })
for (const { to, bytes } of written) writeWhole(join(assetsDir, to), bytes)
writeWhole(join(dataDir, 'results.json'), resultsText)
writeWhole(shownPath, `${JSON.stringify(shown, null, 2)}\n`)

// The site checks its formatting; write the two files as its formatter would.
const prettier = join(site, 'node_modules', '.bin', 'prettier')
if (existsSync(prettier)) {
  const run = spawnSync(prettier, ['--write', 'src/data/rendering/'], {
    cwd: site,
    stdio: 'inherit',
  })
  if (run.status !== 0) throw new Error('the site formatter failed')
}

const untold = [...shown.differs, ...shown.split].filter((s) => !s.title || !s.cause)
console.log(
  `differs ${shown.differs.length}, split ${shown.split.length}, hard ${shown.hard.length}, left out ${shown.leftOut.length}`
)
console.log(
  `${written.length} pictures, ${total.toLocaleString('en')} bytes, at most ${MAX_WIDTH} px wide`
)
if (untold.length > 0) {
  console.log(`${untold.length} entries have no title or cause yet`)
}
