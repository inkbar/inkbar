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
  type PassFacts,
  type Removal,
  hasCopyrightNotice,
  isFederalHost,
  passOffsets,
  pendingFiles,
  pickPasses,
  placeByHand,
  reviseCorpus,
  strideOf,
  trimOrigins,
  withPassFacts,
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
 * to publish; the files of a pass not read are marked pending. `readBeforeDrawing` is false for
 * the first pass, drawn and scored before it was read, and true for every pass added as pending,
 * read with only Poppler's drawings (see `SOURCES.md`). `leftOutShowedDifferences` records, for a
 * pass read after drawing, that the files it left out included pages where a renderer other
 * than Inkbar stood alone and pages where Inkbar differed; their drawings are since deleted.
 */
const PASSES: PassFacts[] = [
  { read: true, readBeforeDrawing: false, leftOutShowedDifferences: true },
  { read: true, readBeforeDrawing: true },
  { read: true, readBeforeDrawing: true },
]

/** Files added outside the selection rule, each with the reason. */
const BY_HAND: { name: string; reason: string }[] = [
  {
    name: '001955',
    reason:
      'Chinese text drawn with embedded CID fonts; no file the rule chose has CJK text.',
  },
]

/**
 * Files kept whose original address names a person in its file name. `corpus.json` keeps only
 * the folder of their address; `SOURCES.md` says so. Corpus numbers only.
 */
const NAMED_IN_ADDRESS: readonly string[] = [
  '001484',
  '001505',
  '002377',
  '002489',
  '003047',
  '003667',
]

/**
 * Files left out after a read-through of their first three pages, their document properties and
 * their original address, or after a look at the drawings of those pages, each with its
 * category. `SOURCES.md` gives the reasons. Applied after the pick and the additions by hand, so
 * the pick does not shift.
 */
const REMOVALS: Removal[] = [
  { name: '000011', reason: 'names private individuals' },
  { name: '000013', reason: 'could not be confirmed fit to publish' },
  { name: '000016', reason: 'third-party illustration used with permission' },
  { name: '000020', reason: 'names private individuals' },
  { name: '000025', reason: 'third-party illustration used with permission' },
  { name: '000135', reason: 'names staff with direct contact details' },
  { name: '000140', reason: 'names staff with direct contact details' },
  { name: '000142', reason: 'written by non-federal authors' },
  { name: '000147', reason: 'names private individuals' },
  { name: '000150', reason: 'third-party material' },
  { name: '000157', reason: 'contractor or grantee report' },
  { name: '000166', reason: 'not a federal work' },
  { name: '000266', reason: 'written by non-federal authors' },
  { name: '000272', reason: 'names staff with direct contact details' },
  { name: '000324', reason: 'names staff with direct contact details' },
  { name: '000332', reason: 'names private individuals' },
  { name: '000336', reason: 'names private individuals' },
  { name: '000338', reason: 'names staff with direct contact details' },
  { name: '000340', reason: 'names private individuals' },
  { name: '000345', reason: 'names private individuals' },
  { name: '000347', reason: 'names staff with direct contact details' },
  { name: '000350', reason: 'names private individuals' },
  { name: '000353', reason: 'names private individuals' },
  { name: '000357', reason: 'authorship unclear' },
  { name: '000360', reason: 'names staff with direct contact details' },
  { name: '000362', reason: 'names private individuals' },
  { name: '000368', reason: 'names private individuals' },
  { name: '000370', reason: 'public comment or petition filed by an outside party' },
  { name: '000562', reason: 'names private individuals' },
  { name: '000568', reason: 'names private individuals' },
  { name: '000570', reason: 'names private individuals' },
  { name: '000574', reason: 'names private individuals' },
  { name: '000578', reason: 'names private individuals' },
  { name: '000586', reason: 'names private individuals' },
  { name: '000588', reason: 'shows photographs of people' },
  { name: '000590', reason: 'not a federal work' },
  { name: '000592', reason: 'names private individuals' },
  { name: '000594', reason: 'names private individuals' },
  { name: '000605', reason: 'names private individuals' },
  { name: '000610', reason: 'names private individuals' },
  { name: '000632', reason: 'names private individuals' },
  { name: '000676', reason: 'public comment or petition filed by an outside party' },
  { name: '000742', reason: 'names private individuals' },
  { name: '000746', reason: 'not a federal work' },
  { name: '000748', reason: 'third-party material' },
  { name: '000751', reason: 'names staff with direct contact details' },
  { name: '000753', reason: 'names staff with direct contact details' },
  { name: '000770', reason: 'names private individuals' },
  { name: '000813', reason: 'not a federal work' },
  { name: '000834', reason: 'names private individuals' },
  { name: '000840', reason: 'written by non-federal authors' },
  { name: '000853', reason: 'names staff with direct contact details' },
  { name: '000878', reason: 'could not be confirmed fit to publish' },
  { name: '000885', reason: 'written by non-federal authors' },
  { name: '000899', reason: 'not a federal work' },
  { name: '000904', reason: 'names staff with direct contact details' },
  { name: '000955', reason: 'not a federal work' },
  { name: '001024', reason: 'not a federal work' },
  { name: '001032', reason: 'names staff with direct contact details' },
  { name: '001059', reason: 'names staff with direct contact details' },
  { name: '001064', reason: 'third-party material' },
  { name: '001067', reason: 'third-party material' },
  { name: '001071', reason: 'could not be confirmed fit to publish' },
  { name: '001081', reason: 'names private individuals' },
  { name: '001092', reason: 'names private individuals' },
  { name: '001097', reason: 'could not be confirmed fit to publish' },
  { name: '001107', reason: 'public comment or petition filed by an outside party' },
  { name: '001132', reason: 'names staff with direct contact details' },
  { name: '001148', reason: 'names private individuals' },
  { name: '001150', reason: 'not a federal work' },
  { name: '001256', reason: 'could not be confirmed fit to publish' },
  { name: '001270', reason: 'third-party material' },
  { name: '001273', reason: 'not a federal work' },
  { name: '001280', reason: 'could not be confirmed fit to publish' },
  { name: '001284', reason: 'not a federal work' },
  { name: '001294', reason: 'names staff with direct contact details' },
  { name: '001298', reason: 'written by non-federal authors' },
  { name: '001300', reason: 'names private individuals' },
  { name: '001311', reason: 'authorship unclear' },
  { name: '001341', reason: 'names private individuals' },
  { name: '001374', reason: 'shows photographs of people' },
  { name: '001376', reason: 'could not be confirmed fit to publish' },
  { name: '001379', reason: 'authorship unclear' },
  { name: '001385', reason: 'written by non-federal authors' },
  { name: '001388', reason: 'shows photographs of people' },
  { name: '001406', reason: 'not a federal work' },
  { name: '001465', reason: 'public comment or petition filed by an outside party' },
  { name: '001481', reason: 'could not be confirmed fit to publish' },
  { name: '001488', reason: 'authorship unclear' },
  { name: '001490', reason: 'names private individuals' },
  { name: '001499', reason: 'names staff with direct contact details' },
  { name: '001508', reason: 'public comment or petition filed by an outside party' },
  { name: '001512', reason: 'names staff with direct contact details' },
  { name: '001528', reason: 'not a federal work' },
  { name: '001565', reason: 'names private individuals' },
  { name: '001650', reason: 'names staff with direct contact details' },
  { name: '001657', reason: 'not a federal work' },
  { name: '001659', reason: 'contractor or grantee report' },
  { name: '001664', reason: 'not a federal work' },
  { name: '001666', reason: 'biographies of outside speakers' },
  { name: '001673', reason: 'could not be confirmed fit to publish' },
  { name: '001676', reason: 'could not be confirmed fit to publish' },
  { name: '001680', reason: 'third-party material' },
  { name: '001785', reason: 'could not be confirmed fit to publish' },
  { name: '001796', reason: 'company-authored labelling' },
  { name: '001815', reason: 'names private individuals' },
  { name: '001854', reason: 'company-authored labelling' },
  { name: '001882', reason: 'not a federal work' },
  { name: '001928', reason: 'names staff with direct contact details' },
  { name: '001930', reason: 'could not be confirmed fit to publish' },
  { name: '001964', reason: 'not a federal work' },
  { name: '001977', reason: 'third-party material' },
  { name: '001980', reason: 'written jointly with non-federal authors' },
  { name: '001987', reason: 'not a federal work' },
  { name: '002096', reason: 'names private individuals' },
  { name: '002165', reason: 'names private individuals' },
  { name: '002169', reason: 'names private individuals' },
  { name: '002171', reason: 'carries a restrictive marking' },
  { name: '002173', reason: 'names private individuals' },
  { name: '002175', reason: 'names private individuals' },
  { name: '002179', reason: 'names private individuals' },
  { name: '002181', reason: 'not a federal work' },
  { name: '002185', reason: 'names staff with direct contact details' },
  { name: '002203', reason: 'names private individuals' },
  { name: '002207', reason: 'could not be confirmed fit to publish' },
  { name: '002209', reason: 'names private individuals' },
  { name: '002211', reason: 'names private individuals' },
  { name: '002250', reason: 'names staff with direct contact details' },
  { name: '002314', reason: 'names staff with direct contact details' },
  { name: '002317', reason: 'names private individuals' },
  { name: '002319', reason: 'contractor or grantee report' },
  { name: '002332', reason: 'names staff with direct contact details' },
  { name: '002356', reason: 'names staff with direct contact details' },
  { name: '002384', reason: 'not a federal work' },
  { name: '002388', reason: 'names staff with direct contact details' },
  { name: '002453', reason: 'could not be confirmed fit to publish' },
  { name: '002456', reason: 'could not be confirmed fit to publish' },
  { name: '002463', reason: 'could not be confirmed fit to publish' },
  { name: '002465', reason: 'could not be confirmed fit to publish' },
  { name: '002471', reason: 'not a federal work' },
  { name: '002476', reason: 'not a federal work' },
  { name: '002478', reason: 'could not be confirmed fit to publish' },
  { name: '002483', reason: 'could not be confirmed fit to publish' },
  { name: '002487', reason: 'names staff with direct contact details' },
  { name: '002491', reason: 'shows photographs of people' },
  { name: '002577', reason: 'not a federal work' },
  { name: '002665', reason: 'names staff with direct contact details' },
  { name: '002671', reason: 'written by non-federal authors' },
  { name: '002678', reason: 'not a federal work' },
  { name: '002693', reason: 'third-party material' },
  { name: '002698', reason: 'could not be confirmed fit to publish' },
  { name: '002704', reason: 'written jointly with non-federal authors' },
  { name: '002707', reason: 'third-party material' },
  { name: '002710', reason: 'third-party material' },
  { name: '002713', reason: 'contractor or grantee report' },
  { name: '002717', reason: 'names staff with direct contact details' },
  { name: '002732', reason: 'not a federal work' },
  { name: '002738', reason: 'names staff with direct contact details' },
  { name: '002843', reason: 'names private individuals' },
  { name: '002860', reason: 'third-party material' },
  { name: '002918', reason: 'could not be confirmed fit to publish' },
  { name: '002928', reason: 'names private individuals' },
  { name: '002959', reason: 'not a federal work' },
  { name: '002988', reason: 'names private individuals' },
  { name: '003010', reason: 'could not be confirmed fit to publish' },
  { name: '003045', reason: 'could not be confirmed fit to publish' },
  { name: '003049', reason: 'shows photographs of people' },
  { name: '003052', reason: 'not a federal work' },
  { name: '003054', reason: 'could not be confirmed fit to publish' },
  { name: '003065', reason: 'names staff with direct contact details' },
  { name: '003068', reason: 'shows photographs of people' },
  { name: '003070', reason: 'carries a restrictive marking' },
  { name: '003105', reason: 'journal article reprint' },
  { name: '003114', reason: 'names private individuals' },
  { name: '003158', reason: 'not a federal work' },
  { name: '003166', reason: 'could not be confirmed fit to publish' },
  { name: '003173', reason: 'authorship unclear' },
  { name: '003178', reason: 'names private individuals' },
  { name: '003181', reason: 'written by non-federal authors' },
  { name: '003183', reason: 'not a federal work' },
  { name: '003188', reason: 'names staff with direct contact details' },
  { name: '003192', reason: 'names private individuals' },
  { name: '003194', reason: 'not a federal work' },
  { name: '003207', reason: 'names staff with direct contact details' },
  { name: '003397', reason: 'names staff with direct contact details' },
  { name: '003401', reason: 'written by non-federal authors' },
  { name: '003403', reason: 'names staff with direct contact details' },
  { name: '003406', reason: 'names staff with direct contact details' },
  { name: '003410', reason: 'written jointly with non-federal authors' },
  { name: '003413', reason: 'names staff with direct contact details' },
  { name: '003417', reason: 'could not be confirmed fit to publish' },
  { name: '003420', reason: 'journal article reprint' },
  { name: '003424', reason: 'third-party material' },
  { name: '003428', reason: 'names private individuals' },
  { name: '003432', reason: 'contractor or grantee report' },
  { name: '003439', reason: 'names staff with direct contact details' },
  { name: '003623', reason: 'names individual staff' },
  { name: '003648', reason: 'names staff with direct contact details' },
  { name: '003664', reason: 'public comment or petition filed by an outside party' },
  { name: '003674', reason: 'names private individuals' },
  { name: '003677', reason: 'could not be confirmed fit to publish' },
  { name: '003680', reason: 'could not be confirmed fit to publish' },
  { name: '003682', reason: 'names private individuals' },
  { name: '003689', reason: 'names private individuals' },
  { name: '003695', reason: 'could not be confirmed fit to publish' },
  { name: '003699', reason: 'third-party material' },
  { name: '003701', reason: 'names private individuals' },
  { name: '003823', reason: 'written by non-federal authors' },
  { name: '003827', reason: 'names staff with direct contact details' },
  { name: '003834', reason: 'names staff with direct contact details' },
  { name: '003853', reason: 'names staff with direct contact details' },
  { name: '003858', reason: 'could not be confirmed fit to publish' },
  { name: '003860', reason: 'names private individuals' },
  { name: '003864', reason: 'names private individuals' },
  { name: '003866', reason: 'third-party material' },
  { name: '003897', reason: 'names staff with direct contact details' },
  { name: '003941', reason: 'could not be confirmed fit to publish' },
  { name: '003945', reason: 'names private individuals' },
  { name: '003947', reason: 'names private individuals' },
  { name: '003950', reason: 'names private individuals' },
  { name: '003952', reason: 'names private individuals' },
  { name: '003954', reason: 'names private individuals' },
  { name: '003957', reason: 'shows photographs of people' },
  { name: '003959', reason: 'names private individuals' },
  { name: '003962', reason: 'shows photographs of people' },
  { name: '003969', reason: 'names staff with direct contact details' },
  { name: '003971', reason: 'not a federal work' },
  { name: '003978', reason: 'names staff with direct contact details' },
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
  const corpus = withShortAddresses(
    reviseCorpus(
      withPassFacts(whole, PASSES),
      REMOVALS,
      PASSES.map((pass) => pass.read)
    )
  )
  writeFileSync(CORPUS_JSON, `${JSON.stringify(corpus, null, 2)}\n`)
  return corpus
}

/** `corpus` with the addresses of the files `NAMED_IN_ADDRESS` lists shortened to their folder. */
function withShortAddresses(corpus: Corpus): Corpus {
  const { passes, removedByHand } = corpus.govdocs1
  const leftOut = [...passes.flatMap((pass) => pass.removed), ...removedByHand]
  return { ...corpus, files: trimOrigins(corpus.files, NAMED_IN_ADDRESS, leftOut) }
}

/** Applies `REMOVALS` and `PASSES` to the files `corpus.json` lists, downloading nothing. */
function removalsOnly(): void {
  const before = JSON.parse(readFileSync(CORPUS_JSON, 'utf8')) as Corpus
  const after = reviseCorpus(
    withPassFacts(before, PASSES),
    REMOVALS,
    PASSES.map((pass) => pass.read)
  )
  writeFileSync(CORPUS_JSON, `${JSON.stringify(withShortAddresses(after), null, 2)}\n`)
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
