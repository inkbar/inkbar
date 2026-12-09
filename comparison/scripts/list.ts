/**
 * Builds `corpus.json` from GovDocs1: reads the corpus's metadata and its
 * numbered archives, lowest first, until enough files pass every filter, then
 * applies `pick` once for each of `PASSES`. Files are read out of the archives with range requests, one at
 * a time. Working files go to `.corpus/_src/`, which can be deleted afterwards; a run that
 * stops part way uses the ones already there again when their SHA-1 still matches.
 * The files `REMOVALS` names are left out last, after the pick and the additions by hand.
 *
 *   node scripts/list.ts
 *
 * With `--removals-only` it downloads nothing: it reads the files `corpus.json` lists and writes
 * them back without the files `REMOVALS` names, and with the pending flag cleared on the files of
 * every pass `PASSES` marks read, as a full run would. The files `corpus.json` records as removed
 * must be exactly the ones `REMOVALS` named before, by name; a file can come back only through a
 * full run.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'

import {
  CORPUS_DIR,
  CORPUS_JSON,
  type Corpus,
  type CorpusFile,
  type Removal,
  hasCopyrightNotice,
  isFederalHost,
  passOffsets,
  pendingFiles,
  pickPasses,
  placeByHand,
  reviseCorpus,
  strideOf,
} from '../src/corpus.ts'
import { httpRange, listZip, readZipEntry } from '../src/zip.ts'

import type { ReadableStream } from 'node:stream/web'

const BASE = 'https://digitalcorpora.s3.amazonaws.com/corpora/files/govdocs1'
const METADATA = `${BASE}/dump.sql`
const archiveUrl = (subset: string): string => `${BASE}/zipfiles/${subset}.zip`
const USER_AGENT = 'inkbar-comparison'

const MAX_BYTES = 2_000_000
const MIN_CANDIDATES = 600
const WANT = 120
const LICENCE = 'US federal government work, public domain in the US (17 U.S.C. 105)'
/** Subsets 000 to 099; the metadata kept covers these. */
const MAX_SUBSETS = 100

/**
 * The passes of the selection rule, in order. Each takes every stride-th candidate by name; the
 * first starts at the first candidate and the others an even share of the stride after it, so
 * no two take the same file and the first pass is the pick as it was before there were more.
 * `read` says whether the pages of the files a pass chose have been read for whether they are fit
 * to publish; the files of a pass not read are marked pending.
 */
const PASSES: { read: boolean }[] = [{ read: true }, { read: false }, { read: false }]

/** Files added outside the selection rule, each with the reason. */
const BY_HAND: { name: string; reason: string }[] = [
  {
    name: '001955',
    reason:
      'Chinese text drawn with embedded CID fonts; no file the rule chose has CJK text.',
  },
]

/**
 * Files left out after a read-through of their first three pages, their document properties and
 * their original address, or after a look at the drawings of those pages, each with its
 * category. `SOURCES.md` gives the reasons. Applied after the pick and the additions by hand, so
 * the pick does not shift.
 */
const REMOVALS: Removal[] = [
  { name: '000016', reason: 'third-party illustration used with permission' },
  { name: '000025', reason: 'third-party illustration used with permission' },
  { name: '000142', reason: 'written by non-federal authors' },
  { name: '000157', reason: 'contractor or grantee report' },
  { name: '000266', reason: 'written by non-federal authors' },
  { name: '000332', reason: 'names private individuals' },
  { name: '000340', reason: 'names private individuals' },
  { name: '000350', reason: 'names private individuals' },
  { name: '000357', reason: 'authorship unclear' },
  { name: '000370', reason: 'public comment or petition filed by an outside party' },
  { name: '000570', reason: 'names private individuals' },
  { name: '000588', reason: 'shows photographs of people' },
  { name: '000594', reason: 'names private individuals' },
  { name: '000676', reason: 'public comment or petition filed by an outside party' },
  { name: '000748', reason: 'third-party material' },
  { name: '000840', reason: 'written by non-federal authors' },
  { name: '000885', reason: 'written by non-federal authors' },
  { name: '001081', reason: 'names private individuals' },
  { name: '001107', reason: 'public comment or petition filed by an outside party' },
  { name: '001256', reason: 'could not be confirmed fit to publish' },
  { name: '001280', reason: 'could not be confirmed fit to publish' },
  { name: '001298', reason: 'written by non-federal authors' },
  { name: '001311', reason: 'authorship unclear' },
  { name: '001379', reason: 'authorship unclear' },
  { name: '001385', reason: 'written by non-federal authors' },
  { name: '001465', reason: 'public comment or petition filed by an outside party' },
  { name: '001488', reason: 'authorship unclear' },
  { name: '001499', reason: 'names staff with direct contact details' },
  { name: '001508', reason: 'public comment or petition filed by an outside party' },
  { name: '001565', reason: 'names private individuals' },
  { name: '001659', reason: 'contractor or grantee report' },
  { name: '001666', reason: 'biographies of outside speakers' },
  { name: '001796', reason: 'company-authored labelling' },
  { name: '001854', reason: 'company-authored labelling' },
  { name: '001928', reason: 'names staff with direct contact details' },
  { name: '001980', reason: 'written jointly with non-federal authors' },
  { name: '002165', reason: 'names private individuals' },
  { name: '002173', reason: 'names private individuals' },
  { name: '002181', reason: 'not a federal work' },
  { name: '002207', reason: 'could not be confirmed fit to publish' },
  { name: '002250', reason: 'names staff with direct contact details' },
  { name: '002319', reason: 'contractor or grantee report' },
  { name: '002388', reason: 'names staff with direct contact details' },
  { name: '002478', reason: 'could not be confirmed fit to publish' },
  { name: '002671', reason: 'written by non-federal authors' },
  { name: '002704', reason: 'written jointly with non-federal authors' },
  { name: '002713', reason: 'contractor or grantee report' },
  { name: '002928', reason: 'names private individuals' },
  { name: '003010', reason: 'could not be confirmed fit to publish' },
  { name: '003049', reason: 'shows photographs of people' },
  { name: '003070', reason: 'carries a restrictive marking' },
  { name: '003105', reason: 'journal article reprint' },
  { name: '003166', reason: 'could not be confirmed fit to publish' },
  { name: '003173', reason: 'authorship unclear' },
  { name: '003181', reason: 'written by non-federal authors' },
  { name: '003188', reason: 'names staff with direct contact details' },
  { name: '003401', reason: 'written by non-federal authors' },
  { name: '003410', reason: 'written jointly with non-federal authors' },
  { name: '003420', reason: 'journal article reprint' },
  { name: '003432', reason: 'contractor or grantee report' },
  { name: '003623', reason: 'names individual staff' },
  { name: '003664', reason: 'public comment or petition filed by an outside party' },
  { name: '003677', reason: 'could not be confirmed fit to publish' },
  { name: '003701', reason: 'names private individuals' },
  { name: '003823', reason: 'written by non-federal authors' },
  { name: '003945', reason: 'names private individuals' },
  { name: '003952', reason: 'names private individuals' },
  { name: '003959', reason: 'names private individuals' },
  { name: '003969', reason: 'names staff with direct contact details' },
]

const sha1Of = (bytes: Uint8Array): string =>
  createHash('sha1').update(bytes).digest('hex')

interface Row {
  url: string
  sha1: string
}

/** The metadata's address and SHA-1 for each document, from the corpus's SQL dump. */
async function readMetadata(): Promise<Map<number, Row>> {
  const response = await fetch(METADATA, { headers: { 'user-agent': USER_AGENT } })
  if (!response.ok || !response.body) {
    throw new Error(`Could not download ${METADATA}: HTTP ${response.status}`)
  }
  // (docid,'url','extension',referer,search_term,doc_type,discovered,retrieved,'sha1hex',
  const value = String.raw`(?:'(?:[^'\\]|\\.)*'|NULL)`
  const row = new RegExp(
    String.raw`\((\d+),'((?:[^'\\]|\\.)*)',${value},${value},${value},${value},${value},${value},'([0-9a-f]{40})'`,
    'g'
  )
  const rows = new Map<number, Row>()
  const lines = createInterface({
    input: Readable.fromWeb(response.body as ReadableStream),
    crlfDelay: Infinity,
  })
  for await (const line of lines) {
    if (!line.startsWith('INSERT INTO `govdocs`')) continue
    for (const match of line.matchAll(row)) {
      const docid = Number(match[1])
      if (docid >= MAX_SUBSETS * 1000) continue
      rows.set(docid, { url: match[2]!.replace(/\\(.)/g, '$1'), sha1: match[3]! })
    }
  }
  if (rows.size === 0) throw new Error('Read no rows from the GovDocs1 metadata')
  return rows
}

function run(command: string, args: string[]): { status: number | null; stdout: string } {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  if (result.error) throw result.error
  return { status: result.status, stdout: result.stdout }
}

const removed = {
  size: 0,
  notFederal: 0,
  encrypted: 0,
  noPages: 0,
  copyrightNotice: 0,
}

/** Writes `corpus.json`: the picked and added files, without the ones `REMOVALS` names. */
function writeCorpus(
  subsets: string[],
  stride: number,
  passes: { offset: number; picked: number }[],
  files: CorpusFile[]
): Corpus {
  const byHand = files.filter((file) => file.byHand !== undefined).length
  // Every file picked or added, nothing removed yet; `reviseCorpus` removes and records.
  const whole: Corpus = {
    govdocs1: {
      subsets,
      stride,
      passes: passes.map((pass, p) => ({
        ...pass,
        read: PASSES[p]!.read,
        leftOut: 0,
        removed: [],
      })),
      picked: files.length - byHand,
      byHand,
      removedByHand: [],
      removed: 0,
      pending: pendingFiles(files).length,
    },
    files,
  }
  const corpus = reviseCorpus(
    whole,
    REMOVALS,
    PASSES.map((pass) => pass.read)
  )
  writeFileSync(CORPUS_JSON, `${JSON.stringify(corpus, null, 2)}\n`)
  return corpus
}

/** Applies `REMOVALS` and `PASSES` to the files `corpus.json` lists, downloading nothing. */
function removalsOnly(): void {
  const before = JSON.parse(readFileSync(CORPUS_JSON, 'utf8')) as Corpus
  const after = reviseCorpus(
    before,
    REMOVALS,
    PASSES.map((pass) => pass.read)
  )
  writeFileSync(CORPUS_JSON, `${JSON.stringify(after, null, 2)}\n`)
  console.log(JSON.stringify({ ...after.govdocs1, files: after.files.length }, null, 2))
}

async function main(): Promise<void> {
  const work = `${CORPUS_DIR}/_src`
  mkdirSync(work, { recursive: true })
  console.log('Reading the GovDocs1 metadata')
  const metadata = await readMetadata()

  const subsets: string[] = []
  const candidates = new Map<string, { origin: string; path: string; url: string }>()
  let pdfs = 0
  for (let n = 0; candidates.size < MIN_CANDIDATES; n++) {
    if (n >= MAX_SUBSETS)
      throw new Error(`Fewer than ${MIN_CANDIDATES} candidates in ${MAX_SUBSETS} subsets`)
    const subset = String(n).padStart(3, '0')
    subsets.push(subset)
    const url = archiveUrl(subset)
    const archive = httpRange(url)
    const entries = (await listZip(archive.read, await archive.length())).filter(
      (entry) => entry.name.toLowerCase().endsWith('.pdf')
    )
    pdfs += entries.length
    mkdirSync(`${work}/${subset}`, { recursive: true })
    for (const entry of entries) {
      const name = entry.name
        .split('/')
        .at(-1)!
        .replace(/\.pdf$/i, '')
      const row = metadata.get(Number(name))
      if (!row) throw new Error(`No metadata for ${entry.name}`)
      if (entry.size > MAX_BYTES) {
        removed.size++
        continue
      }
      if (!isFederalHost(new URL(row.url).hostname)) {
        removed.notFederal++
        continue
      }
      const path = `${work}/${subset}/${name}.pdf`
      // A file an earlier run read out of the archive is used again when it still matches.
      const kept = existsSync(path) ? readFileSync(path) : undefined
      const bytes =
        kept !== undefined && sha1Of(kept) === row.sha1
          ? kept
          : await readZipEntry(archive.read, entry)
      const sha1 = sha1Of(bytes)
      if (sha1 !== row.sha1)
        throw new Error(`${entry.name}: SHA-1 ${sha1}, the metadata says ${row.sha1}`)
      writeFileSync(path, bytes)
      // qpdf --is-encrypted exits 0 when the file is encrypted and 2 when it is not.
      if (run('qpdf', ['--is-encrypted', path]).status !== 2) {
        removed.encrypted++
        continue
      }
      const pages = Number.parseInt(run('qpdf', ['--show-npages', path]).stdout, 10)
      if (!(pages >= 1)) {
        removed.noPages++
        continue
      }
      if (hasCopyrightNotice(run('pdftotext', ['-l', '3', '-q', path, '-']).stdout)) {
        removed.copyrightNotice++
        continue
      }
      candidates.set(name, { origin: row.url, path, url })
    }
    console.log(`Subset ${subset}: ${candidates.size} candidates so far`)
  }

  const stride = strideOf(candidates.size, WANT)
  const offsets = passOffsets(stride, PASSES.length)
  const placed = placeByHand(
    pickPasses([...candidates.keys()], WANT, offsets),
    BY_HAND.map(({ name }) => name)
  )
  const passes = placed.passes
  const files: CorpusFile[] = []
  const add = (name: string, extra: Partial<CorpusFile> = {}): void => {
    const candidate = candidates.get(name)
    if (!candidate) throw new Error(`${name} is not a candidate`)
    const sha256 = createHash('sha256').update(readFileSync(candidate.path)).digest('hex')
    files.push({
      name,
      url: candidate.url,
      sha256,
      source: 'govdocs1',
      origin: candidate.origin,
      licence: LICENCE,
      ...extra,
    })
  }
  for (const [p, names] of passes.entries()) {
    for (const name of names) {
      add(name, {
        ...(p > 0 ? { pass: p } : {}),
        ...(PASSES[p]!.read ? {} : { pending: true as const }),
      })
    }
  }
  for (const { name, reason } of BY_HAND) {
    if (placed.byHand.includes(name)) add(name, { byHand: reason })
  }

  const corpus = writeCorpus(
    subsets,
    stride,
    passes.map((names, p) => ({ offset: offsets[p]!, picked: names.length })),
    files
  )
  writeFileSync(
    `${work}/candidates.json`,
    `${JSON.stringify([...candidates.keys()], null, 2)}\n`
  )
  console.log(
    JSON.stringify(
      {
        subsets,
        pdfs,
        removed,
        candidates: candidates.size,
        stride,
        chosen: passes.map((names, p) => ({ offset: offsets[p], picked: names.length })),
        byHand: corpus.govdocs1.byHand,
        removedAfterReading: corpus.govdocs1.removed,
        files: corpus.files.length,
        pending: corpus.govdocs1.pending,
      },
      null,
      2
    )
  )
}

if (process.argv.includes('--removals-only')) removalsOnly()
else await main()
