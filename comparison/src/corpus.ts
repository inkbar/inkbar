import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** One file of the outside set, as `corpus.json` lists it. */
export interface CorpusFile {
  /** The corpus's own file name without `.pdf`, e.g. `000123`. */
  name: string
  /** The GovDocs1 archive that holds the file. */
  url: string
  sha256: string
  source: 'govdocs1'
  /** The address the corpus downloaded the file from, shortened to its folder when `urlTrimmed`. */
  origin: string
  /** Set when the file name in `origin` names a person, so only its folder is kept. */
  urlTrimmed?: true
  licence: string
  /** Why the file was added outside the selection rule. */
  byHand?: string
  /** The pass of the rule that chose the file, from 0; absent for the first and for a file added by hand. */
  pass?: number
  /**
   * Set while the file's pages have not been read for whether they are fit to publish. No run
   * that draws for the results, scores or publishes takes a pending file.
   */
  pending?: true
}

/** One pass of the selection rule: every `stride`th candidate by name, from `offset`. */
export interface Pass {
  offset: number
  /** Files the pass chose. */
  picked: number
  /** Whether the pages of the files the pass chose have been read. */
  read: boolean
  /** Files of the pass left out after a read-through. */
  leftOut: number
  /** Their names, in order. */
  removed: string[]
  /**
   * Whether the pass's files were read for whether they are fit to publish before any renderer
   * but Poppler drew them: false for the first pass, drawn and scored before it was read; true
   * for every pass added as pending. Written by `scripts/list.ts` from its `PASSES`.
   */
  readBeforeDrawing?: boolean
  /**
   * Set on a pass read after drawing when the files it left out included pages where a renderer
   * other than Inkbar stood alone and pages where Inkbar differed. The drawings of those files
   * are deleted, so this is recorded when they were left out and cannot be worked out again.
   */
  leftOutShowedDifferences?: true
}

/** What `scripts/list.ts` knows about each pass beyond what the rule and the removals give. */
export interface PassFacts {
  read: boolean
  readBeforeDrawing: boolean
  leftOutShowedDifferences?: true
}

/** `corpus` with `facts` written onto its passes, in order. Throws when the counts differ. */
export function withPassFacts(corpus: Corpus, facts: readonly PassFacts[]): Corpus {
  const { passes } = corpus.govdocs1
  if (facts.length !== passes.length) {
    throw new Error(
      `corpus.json has ${passes.length} passes, but facts were given for ${facts.length}`
    )
  }
  return {
    ...corpus,
    govdocs1: {
      ...corpus.govdocs1,
      passes: passes.map((pass, i) => {
        const { leftOutShowedDifferences: _, ...rest } = pass
        const fact = facts[i]!
        return {
          ...rest,
          readBeforeDrawing: fact.readBeforeDrawing,
          ...(fact.leftOutShowedDifferences && {
            leftOutShowedDifferences: true as const,
          }),
        }
      }),
    },
  }
}

export interface Corpus {
  govdocs1: {
    subsets: string[]
    /** How many candidates apart the files of a pass are. */
    stride: number
    passes: Pass[]
    /** Files the selection rule chose, in all its passes. */
    picked: number
    /** Files added outside the rule. */
    byHand: number
    /** The names of files added by hand and left out all the same, in order. */
    removedByHand: string[]
    /** Files left out after a read-through, from those picked or added. */
    removed: number
    /** Files whose pages have not been read yet. */
    pending: number
  }
  files: CorpusFile[]
}

/** The files whose pages have been read: every file but the pending ones, in their order. */
export const readFiles = <T extends { pending?: true }>(files: readonly T[]): T[] =>
  files.filter((file) => file.pending !== true)

/** The files whose pages have not been read yet, in their order. */
export const pendingFiles = <T extends { pending?: true }>(files: readonly T[]): T[] =>
  files.filter((file) => file.pending === true)

/** A file left out of the set after the rule's pick and the additions by hand. */
export interface Removal {
  name: string
  /** A short category, such as `contractor report`. */
  reason: string
  /** Set when the file was added by hand and is removed on purpose all the same. */
  overridesByHand?: true
}

/**
 * `files` without the ones `removals` names, the rest in their order. Throws when a removal
 * names a file not in `files`, so a stale list is noticed; when a name appears twice; and when
 * it names a file added by hand, unless the removal says it overrides that.
 */
export function applyRemovals<T extends { name: string; byHand?: string }>(
  files: readonly T[],
  removals: readonly Removal[]
): T[] {
  const byName = new Map(files.map((file) => [file.name, file]))
  const names = new Set<string>()
  for (const { name, overridesByHand } of removals) {
    if (names.has(name)) throw new Error(`${name} is removed twice`)
    names.add(name)
    const file = byName.get(name)
    if (!file) throw new Error(`${name} is removed but is not in the list`)
    if (file.byHand !== undefined && !overridesByHand) {
      throw new Error(`${name} was added by hand; set overridesByHand to remove it`)
    }
  }
  return files.filter((file) => !names.has(file.name))
}

/**
 * `corpus` with `removals` applied, downloading nothing, and with the pending flag cleared on the
 * files of every pass `read` marks read. `removals` is the whole list, earlier removals included.
 * Each removal names a file `corpus` lists, which is removed and recorded under its pass, or one
 * `corpus` records as removed before. Throws on a removal that is neither, on a file recorded as
 * removed that `removals` no longer names, and on a pass read before that `read` marks not read:
 * a file once removed, or a pass once read, changes back only through a full run of the rule.
 */
export function reviseCorpus(
  corpus: Corpus,
  removals: readonly Removal[],
  read: readonly boolean[]
): Corpus {
  const { passes, removedByHand } = corpus.govdocs1
  if (read.length !== passes.length) {
    throw new Error(
      `corpus.json has ${passes.length} passes, but read was given for ${read.length}`
    )
  }
  for (const [i, pass] of passes.entries()) {
    if (pass.read && !read[i]) {
      throw new Error(`pass ${i} was read before; run the full list to mark it not read`)
    }
  }
  const listed = new Map(corpus.files.map((file) => [file.name, file]))
  const before = new Set([...passes.flatMap((pass) => pass.removed), ...removedByHand])
  const named = new Set(removals.map(({ name }) => name))
  const back = [...before].filter((name) => !named.has(name))
  if (back.length > 0) {
    throw new Error(
      `removed before but no longer named: ${back.join(', ')}; run the full list to bring them back`
    )
  }
  const unknown = removals.filter(({ name }) => !listed.has(name) && !before.has(name))
  if (unknown.length > 0) {
    throw new Error(
      `removed but neither listed nor removed before: ${unknown.map((r) => r.name).join(', ')}`
    )
  }
  const fresh = removals.filter(({ name }) => listed.has(name))
  const files = applyRemovals(corpus.files, fresh).map((file): CorpusFile => {
    if (file.pending === undefined || !read[file.pass ?? 0]) return file
    const { pending: _, ...rest } = file
    return rest
  })
  const sorted = (names: string[]) => [...names].sort((a, b) => a.localeCompare(b, 'en'))
  const newly = fresh.map(({ name }) => listed.get(name)!)
  const passRemoved = passes.map((pass, i) =>
    sorted([
      ...pass.removed,
      ...newly
        .filter((file) => file.byHand === undefined && (file.pass ?? 0) === i)
        .map((file) => file.name),
    ])
  )
  const handRemoved = sorted([
    ...removedByHand,
    ...newly.filter((file) => file.byHand !== undefined).map((file) => file.name),
  ])
  return {
    govdocs1: {
      ...corpus.govdocs1,
      passes: passes.map((pass, i) => ({
        ...pass,
        read: read[i]!,
        leftOut: passRemoved[i]!.length,
        removed: passRemoved[i]!,
      })),
      removedByHand: handRemoved,
      removed: removals.length,
      pending: pendingFiles(files).length,
    },
    files,
  }
}

/**
 * `files` with the address of each file `named` shortened to its folder, up to and including
 * the last slash before the file name, and marked `urlTrimmed`. Nothing reads a file from its
 * address: `pnpm fetch` reads it out of the GovDocs1 archive by number. A named file may be one
 * since left out, in `leftOut`; any other name it does not know is an error.
 */
export function trimOrigins<
  T extends { name: string; origin: string; urlTrimmed?: true },
>(files: readonly T[], named: readonly string[], leftOut: readonly string[]): T[] {
  const listed = new Set(files.map((file) => file.name))
  const unknown = named.filter((name) => !listed.has(name) && !leftOut.includes(name))
  if (unknown.length > 0) {
    throw new Error(`${unknown.join(', ')} is neither listed nor left out`)
  }
  return files.map((file) => {
    if (!named.includes(file.name)) return file
    const path = file.origin.split(/[?#]/, 1)[0]!
    return { ...file, origin: path.slice(0, path.lastIndexOf('/') + 1), urlTrimmed: true }
  })
}

const root = fileURLToPath(new URL('..', import.meta.url))

/** Where `corpus.json` is and where the fetch script puts the files. */
export const CORPUS_JSON = `${root}corpus.json`
export const CORPUS_DIR = `${root}.corpus`

/** How many names apart the picks are: `Math.floor(count / want)`, and at least 1. */
export const strideOf = (count: number, want: number): number =>
  Math.max(1, Math.floor(count / want))

/**
 * Every `stride`th name of the sorted list, starting at the one at `offset`, where `stride` is
 * `strideOf(names.length, want)`. Sorting first makes the choice independent of the order the
 * names arrive in. Throws when `offset` is not a whole number from 0 to `stride - 1`.
 */
export function pick(names: readonly string[], want: number, offset = 0): string[] {
  const sorted = [...names].sort((a, b) => a.localeCompare(b, 'en'))
  const stride = strideOf(sorted.length, want)
  if (!Number.isInteger(offset) || offset < 0 || offset >= stride) {
    throw new Error(`offset ${offset} is not within a stride of ${stride}`)
  }
  return sorted.filter((_, i) => i % stride === offset)
}

/**
 * Where the files added by hand go among the passes. One the first pass chose is a pick of the
 * rule like any other and is not added. One a later pass would choose was added before that pass
 * existed and was read then: it stays added by hand, as it was, and leaves the later pass. The
 * passes keep their order and so do the names in each.
 */
export function placeByHand(
  passes: readonly (readonly string[])[],
  byHand: readonly string[]
): { passes: string[][]; byHand: string[] } {
  const first = new Set(passes[0] ?? [])
  const added = byHand.filter((name) => !first.has(name))
  const set = new Set(added)
  return {
    passes: passes.map((names, p) =>
      p === 0 ? [...names] : names.filter((name) => !set.has(name))
    ),
    byHand: added,
  }
}

/** Where each of `passes` passes starts: the first at 0, the others an even share of `stride` on. */
export const passOffsets = (stride: number, passes: number): number[] =>
  Array.from({ length: passes }, (_, k) => Math.floor((stride * k) / passes))

/**
 * One `pick` per offset, in the order given. Passes at different offsets of the same stride
 * never take the same name. Throws when an offset repeats or is outside the stride.
 */
export function pickPasses(
  names: readonly string[],
  want: number,
  offsets: readonly number[]
): string[][] {
  const repeated = offsets.find((offset, i) => offsets.indexOf(offset) !== i)
  if (repeated !== undefined) throw new Error(`offset ${repeated} is given twice`)
  return offsets.map((offset) => pick(names, want, offset))
}

/**
 * The .gov names registered to the federal government, from the registry's
 * published list. States, cities, counties and tribes register .gov names too,
 * so the top-level name alone says nothing.
 */
const FEDERAL_GOV_DOMAINS: ReadonlySet<string> = new Set(
  readFileSync(`${root}federal-gov-domains.txt`, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'))
)

/**
 * Federal hosts whose documents are often not works of the United States
 * Government: laboratories run by contractors, whose staff are not federal
 * employees, and the schools whose faculty own their writing under
 * 17 U.S.C. 105(b). A host matches when it is one of these or ends with
 * `.` and one of these.
 */
export const NOT_FEDERAL_WORK_HOSTS: readonly string[] = [
  // Department of Energy laboratories and sites run by contractors.
  'ameslab.gov',
  'anl.gov',
  'arm.gov',
  'bnl.gov',
  'fnal.gov',
  'hanford.gov',
  'inl.gov',
  'lanl.gov',
  'lbl.gov',
  'llnl.gov',
  'nersc.gov',
  'nnss.gov',
  'nrel.gov',
  'orau.gov',
  'ornl.gov',
  'pnl.gov',
  'pnnl.gov',
  'pppl.gov',
  'sandia.gov',
  'srnl.gov',
  'srs.gov',
  // The Department of Energy's report library, mostly papers from those laboratories.
  'osti.gov',
  // Run by Caltech for NASA.
  'jpl.nasa.gov',
  // The Frederick National Laboratory, run by a contractor for the NIH.
  'ncifcrf.gov',
  'frederick.cancer.gov',
  // Schools named in 17 U.S.C. 105(d)(2) that publish under .mil.
  'au.af.mil',
  'maxwell.af.mil',
  'usafa.af.mil',
  'carlisle.army.mil',
  'strategicstudiesinstitute.army.mil',
  'leavenworth.army.mil',
  'usma.army.mil',
  'nwc.navy.mil',
  'nps.navy.mil',
  'usna.navy.mil',
  'mcu.usmc.mil',
  'usuhs.mil',
]

function matches(host: string, suffix: string): boolean {
  return host === suffix || host.endsWith(`.${suffix}`)
}

/**
 * Whether a document served from `host` is taken to be a federal one: a `.mil`
 * host, or a `.gov` host whose registered name (its last two labels) is on the
 * federal list, and in either case not one of `NOT_FEDERAL_WORK_HOSTS`.
 */
export function isFederalHost(host: string): boolean {
  const name = host.trim().toLowerCase().replace(/\.$/, '')
  const labels = name.split('.')
  if (labels.length < 2 || labels.some((label) => label === '')) return false
  if (NOT_FEDERAL_WORK_HOSTS.some((suffix) => matches(name, suffix))) return false
  const top = labels.at(-1)
  if (top === 'mil') return true
  if (top === 'gov') return FEDERAL_GOV_DOMAINS.has(labels.slice(-2).join('.'))
  return false
}

const COPYRIGHT_NOTICE =
  /©|\(c\)\s*(?:19|20)\d\d|\bcopyright[\s,]+(?:(?:©|\(c\)|c)\s*)?(?:19|20)\d\d|\ball\s+rights\s+reserved\b/i

/**
 * Whether the text carries a copyright notice: `©`, `(c)` or `Copyright`
 * followed by a year, or `All rights reserved`. A federal document that holds
 * someone else's work usually says so this way.
 */
export function hasCopyrightNotice(text: string): boolean {
  return COPYRIGHT_NOTICE.test(text)
}

/**
 * The outside set's files, where the fetch script puts them: those whose pages have been read,
 * or with `'pending'` those whose pages have not. Every run that draws for the results, scores
 * or publishes takes its outside files from here, so a pending file reaches none of them.
 */
export function outsideFiles(
  which: 'read' | 'pending' = 'read',
  corpusJson: string = CORPUS_JSON
): { name: string; path: string }[] {
  const corpus = JSON.parse(readFileSync(corpusJson, 'utf8')) as Corpus
  const files = which === 'read' ? readFiles(corpus.files) : pendingFiles(corpus.files)
  return files.map(({ name }) => ({ name, path: `${CORPUS_DIR}/${name}.pdf` }))
}
