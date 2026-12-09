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
  /** The address the corpus downloaded the file from. */
  origin: string
  licence: string
  /** Why the file was added outside the selection rule. */
  byHand?: string
}

export interface Corpus {
  govdocs1: {
    subsets: string[]
    /** Files the selection rule chose. */
    picked: number
    /** Files added outside the rule. */
    byHand: number
    /** Files left out after a read-through, from those picked or added. */
    removed: number
  }
  files: CorpusFile[]
}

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
 * `corpus` with `removals` applied, downloading nothing. `removals` is the whole list, earlier
 * removals included: those name files `corpus` no longer lists, and there must be exactly as many
 * of them as `corpus` counts as removed. The rest must be files it lists. Throws otherwise, since
 * a file once removed can only come back through a full run of the rule.
 */
export function reviseCorpus(corpus: Corpus, removals: readonly Removal[]): Corpus {
  const listed = new Set(corpus.files.map((file) => file.name))
  const absent = removals.filter(({ name }) => !listed.has(name))
  if (absent.length !== corpus.govdocs1.removed) {
    throw new Error(
      `corpus.json counts ${corpus.govdocs1.removed} files removed, but ${absent.length} of the removals name files it does not list (${absent.map((r) => r.name).join(', ') || 'none'}); run the full list instead`
    )
  }
  const files = applyRemovals(
    corpus.files,
    removals.filter(({ name }) => listed.has(name))
  )
  return {
    govdocs1: { ...corpus.govdocs1, removed: removals.length },
    files,
  }
}

const root = fileURLToPath(new URL('..', import.meta.url))

/** Where `corpus.json` is and where the fetch script puts the files. */
export const CORPUS_JSON = `${root}corpus.json`
export const CORPUS_DIR = `${root}.corpus`

/**
 * Every `stride`th name of the sorted list, starting at the first, where `stride` is
 * `Math.floor(names.length / want)` and at least 1. Sorting first makes the
 * choice independent of the order the names arrive in.
 */
export function pick(names: string[], want: number): string[] {
  const sorted = [...names].sort((a, b) => a.localeCompare(b, 'en'))
  const stride = Math.max(1, Math.floor(sorted.length / want))
  return sorted.filter((_, i) => i % stride === 0)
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

/** The outside set's files, where the fetch script puts them. */
export function outsideFiles(): { name: string; path: string }[] {
  const corpus = JSON.parse(readFileSync(CORPUS_JSON, 'utf8')) as Corpus
  return corpus.files.map(({ name }) => ({ name, path: `${CORPUS_DIR}/${name}.pdf` }))
}
