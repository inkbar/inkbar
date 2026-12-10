/**
 * Builds `corpus.json` from GovDocs1: reads the corpus's metadata and its
 * numbered archives, lowest first, until enough files pass every filter, then
 * applies `pick`. Files are read out of the archives with range requests, one at
 * a time. Working files go to `.corpus/_src/`, which can be deleted afterwards.
 *
 *   node scripts/list.ts
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'

import {
  CORPUS_DIR,
  CORPUS_JSON,
  type Corpus,
  type CorpusFile,
  hasCopyrightNotice,
  isFederalHost,
  pick,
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

/** Files added outside the selection rule, each with the reason. */
const BY_HAND: { name: string; reason: string }[] = [
  {
    name: '001955',
    reason:
      'Chinese text drawn with embedded CID fonts; no file the rule chose has CJK text.',
  },
]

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
      const bytes = await readZipEntry(archive.read, entry)
      const sha1 = createHash('sha1').update(bytes).digest('hex')
      if (sha1 !== row.sha1)
        throw new Error(`${entry.name}: SHA-1 ${sha1}, the metadata says ${row.sha1}`)
      const path = `${work}/${subset}/${name}.pdf`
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

  const chosen = new Set(pick([...candidates.keys()], WANT))
  const files: CorpusFile[] = []
  const add = (name: string, byHand?: string): void => {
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
      ...(byHand ? { byHand } : {}),
    })
  }
  for (const name of chosen) add(name)
  for (const { name, reason } of BY_HAND) {
    if (!chosen.has(name)) add(name, reason)
  }

  const corpus: Corpus = { govdocs1: { subsets }, files }
  writeFileSync(CORPUS_JSON, `${JSON.stringify(corpus, null, 2)}\n`)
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
        chosen: chosen.size,
        byHand: files.length - chosen.size,
      },
      null,
      2
    )
  )
}

await main()
