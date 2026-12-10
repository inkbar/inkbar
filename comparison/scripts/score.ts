/**
 * Compares every pair of the five drawings of each page, writes a difference image for each pair
 * that differs, and writes `.out/results.json`. Run after every drawing run.
 *
 *   node scripts/score.ts
 */
import { existsSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import * as limits from '../src/compare.ts'
import { versions as cliVersions } from '../src/draw-cli.ts'
import { groupOf, readFacts } from '../src/groups.ts'
import {
  OUT_DIR,
  outDirOf,
  pictureOf,
  readPageSizes,
  setFiles,
  writeWhole,
} from '../src/out-files.ts'
import { readPng, writePng } from '../src/png.ts'
import { FIT_TOLERANCE, counts, pageResult } from '../src/score.ts'
import { RENDERERS } from '../src/types.ts'

import type { Picture, PageResult, Renderer, Results, SetName } from '../src/types.ts'

const require = createRequire(import.meta.url)
const monorepo = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

const started = Date.now()
const results: PageResult[] = []

for (const file of setFiles()) {
  const dir = outDirOf(file)
  const sizes = readPageSizes(dir)
  if (sizes === undefined) continue
  for (const name of readdirSync(dir)) {
    if (name.endsWith('-diff.png') || name.endsWith('-diff.png.part')) {
      rmSync(join(dir, name))
    }
  }
  let group: ReturnType<typeof groupOf> | undefined
  for (const [i, size] of sizes.entries()) {
    if (size.width === 0 || size.height === 0) continue
    const page = i + 1
    group ??= groupOf(readFacts(file.path, file.password))
    // One page at a time keeps the pictures in memory to five.
    const drawings: Partial<Record<Renderer, Picture>> = {}
    for (const renderer of RENDERERS) {
      const path = pictureOf(dir, page, renderer)
      if (existsSync(path)) drawings[renderer] = readPng(path)
    }
    results.push(
      pageResult({
        set: file.set,
        file: file.name,
        page,
        group,
        drawings,
        onDifference: (a, b, [fa, fb]) => {
          const path = join(dir, `page-${page}-${a}-${b}-diff.png`)
          writePng(`${path}.part`, limits.differenceImage(fa, fb))
          renameSync(`${path}.part`, path)
        },
      })
    )
  }
}

const sets: SetName[] = ['fixtures', 'outside']
results.sort(
  (x, y) =>
    sets.indexOf(x.set) - sets.indexOf(y.set) ||
    (x.file < y.file ? -1 : x.file > y.file ? 1 : 0) ||
    x.page - y.page
)

const json = (path: string) =>
  JSON.parse(readFileSync(path, 'utf8')) as Record<string, string>
const engineVersion = json(join(monorepo, 'packages/engine/package.json')).version
const pdfiumTag = json(join(monorepo, 'packages/engine/pdfium.lock.json')).version
const inkbar = `${engineVersion} (PDFium ${pdfiumTag})`
const quartzFile = join(OUT_DIR, 'quartz-version.txt')
if (!existsSync(quartzFile))
  throw new Error('no quartz-version.txt: draw with Quartz first')
const macOs = readFileSync(quartzFile, 'utf8').trim()
const os: Record<string, string> = Object.fromEntries(
  readFileSync('/etc/os-release', 'utf8')
    .split('\n')
    .filter((line) => line.includes('='))
    .map((line) => {
      const [key, ...rest] = line.split('=')
      return [key!, rest.join('=').replace(/^"|"$/g, '')]
    })
)
const arch = ({ x64: 'x86_64', arm64: 'aarch64' } as Record<string, string>)[process.arch]
const cli = cliVersions()

const output: Results = {
  date: new Date().toISOString().slice(0, 10),
  inkbar,
  versions: {
    inkbar,
    pdfjs: json(require.resolve('pdfjs-dist/package.json')).version!,
    poppler: cli.poppler,
    ghostscript: cli.ghostscript,
    quartz: `PDFKit on macOS ${macOs}`,
  },
  machines: {
    linux: `${String(os.NAME).replace(/ Linux$/, '')} ${os.VERSION_ID}, ${arch ?? process.arch}`,
    mac: `macOS ${macOs}, Apple Silicon`,
  },
  constants: {
    FIT_TOLERANCE,
    BLUR_RADIUS: limits.BLUR_RADIUS,
    CHANNEL_TOLERANCE: limits.CHANNEL_TOLERANCE,
    MAX_SHARE: limits.MAX_SHARE,
    MAX_BLOCK: limits.MAX_BLOCK,
    SHIFT_TOLERANCE: limits.SHIFT_TOLERANCE,
    MAX_UNMATCHED_RUN: limits.MAX_UNMATCHED_RUN,
    FLAT_TOLERANCE: limits.FLAT_TOLERANCE,
    MAX_FLAT_SHARE: limits.MAX_FLAT_SHARE,
    MAX_FLAT_BLOCK: limits.MAX_FLAT_BLOCK,
  },
  counts: {
    fixtures: counts(results, 'fixtures'),
    outside: counts(results, 'outside'),
  },
  pages: results,
}
writeWhole(join(OUT_DIR, 'results.json'), `${JSON.stringify(output, null, 1)}\n`)
for (const set of sets) {
  const c = output.counts[set]
  console.log(
    `${set}: ${results.filter((p) => p.set === set).length} pages, ${c.pages} comparable and drawn by all five`
  )
}
console.log(`results.json written in ${Math.round((Date.now() - started) / 1000)} s`)
