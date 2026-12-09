/**
 * Compares every pair of the five drawings of each page, writes a difference image for each pair
 * that differs, and writes `.out/results.json`. Run after every drawing run.
 *
 *   node scripts/score.ts
 */
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'

import * as limits from '../src/compare.ts'
import { versions as cliVersions } from '../src/draw-cli.ts'
import { OUT_DIR, setFiles, writeWhole } from '../src/out-files.ts'
import { requirePageSizes } from '../src/score-file.ts'
import { FIT_TOLERANCE, counts } from '../src/score.ts'

import type { SetFile } from '../src/out-files.ts'
import type { PageResult, Results, SetName } from '../src/types.ts'

const require = createRequire(import.meta.url)
const monorepo = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
/** Files scored at once, one per worker; each holds one page's pictures at a time. */
const WORKERS = 4

const started = Date.now()
const files = setFiles()
requirePageSizes(files)

type Reply = { ok: true; pages: PageResult[] } | { ok: false; error: string }

/** Scores every file in a pool of `WORKERS` threads; rejects on the first file that fails. */
function scoreAll(queue: SetFile[]): Promise<PageResult[]> {
  const results: PageResult[] = []
  const workers: Worker[] = []
  const finished = new Set<Worker>()
  let next = 0
  return new Promise<PageResult[]>((resolve, reject) => {
    let running = 0
    let failed = false
    const stop = (error: Error) => {
      if (failed) return
      failed = true
      for (const worker of workers) void worker.terminate()
      reject(error)
    }
    const feed = (worker: Worker) => {
      if (failed) return
      if (next >= queue.length) {
        finished.add(worker)
        void worker.terminate()
        running -= 1
        if (running === 0) resolve(results)
        return
      }
      const file = queue[next++]!
      worker.once('message', (reply: Reply) => {
        if (!reply.ok) return stop(new Error(reply.error))
        results.push(...reply.pages)
        feed(worker)
      })
      worker.postMessage(file)
    }
    for (let i = 0; i < Math.min(WORKERS, queue.length); i++) {
      const worker = new Worker(new URL('./score-worker.ts', import.meta.url))
      worker.on('error', stop)
      worker.on('exit', (code) => {
        if (!finished.has(worker))
          stop(new Error(`a scoring thread stopped with code ${code}`))
      })
      workers.push(worker)
      running += 1
      feed(worker)
    }
    if (queue.length === 0) resolve(results)
  })
}

const results = await scoreAll(files)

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
    THIN_LINE_WIDTH: limits.THIN_LINE_WIDTH,
    THIN_LINE_LENGTH: limits.THIN_LINE_LENGTH,
    INK_TOLERANCE: limits.INK_TOLERANCE,
    COVER_TOLERANCE: limits.COVER_TOLERANCE,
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
