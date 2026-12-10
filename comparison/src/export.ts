// What the site shows of a run: which pages, with what words, and which pictures go with them.
// No file access: the export script reads the results and writes to the site's repository.
import { join, relative, resolve, sep } from 'node:path'

import { agreeing, agreesWithMost, counted, isSplit, pairKey } from './score.ts'
import { RENDERERS } from './types.ts'

import type { Corpus } from './corpus.ts'
import type { Group, PageResult, Picture, Renderer, Results, SetName } from './types.ts'

/** One page the site shows. */
export interface Shown {
  set: SetName
  file: string
  page: number
  /** A short label a visitor understands, such as "Table with CMYK fills". */
  title: string
  /**
   * One sentence under the drawings. Where Inkbar differs: what differs and which renderers
   * agree. For a hard page: what makes it hard. For a page left out: why its group is separate.
   */
  cause?: string
  /** Where the file comes from: its address for an outside file, a description for a fixture. */
  source: string
  /** The page's group in the results, so a page outside the counts can say so. */
  group?: Group
  /** Where Inkbar differs: the renderer its difference image compares it with. */
  diffWith?: Renderer
  /** Set when the file was added to its set by hand, outside the selection rule. */
  byHand?: true
  /**
   * Set where Inkbar differs and its difference picture shows no mark at the width the site
   * shows it in a row. Decided afresh by every export.
   */
  diffTooFine?: true
  /**
   * Set as well when the marks do not show even at `MAX_WIDTH`, the size the site copies; the
   * picture is then not copied.
   */
  diffHidden?: true
}

/** One pass of the selection rule, as the site tells it. */
export interface PassSummary {
  /** Files the pass chose. */
  picked: number
  /** Files of the pass left out after a read-through. */
  leftOut: number
  /**
   * Whether the pass's files were read for whether they are fit to publish before any renderer
   * but Poppler drew them; false when they were read after the comparison had drawn them.
   */
  readBeforeDrawing: boolean
  /**
   * Whether the files the pass left out, after drawing, included pages where a renderer other
   * than Inkbar stood alone and pages where Inkbar differed. Never true for a pass read first.
   */
  leftOutShowedDifferences: boolean
  /** The pass's counted pages in the current results; set by `withTallies`. */
  counted?: Tally
}

/** Counted outside pages, and those on which Inkbar agrees with at least three others. */
export interface Tally {
  pages: number
  inkbarAgreesWithMost: number
}

/** How the outside set was chosen, from `corpus.json`. */
export interface Selection {
  /** Files the selection rule chose, in all its passes. */
  picked: number
  /** Files added outside the rule. */
  byHand: number
  /** Of the files added by hand, those later left out. */
  byHandLeftOut: number
  /** Files left out after a read-through, from those picked or added. */
  removed: number
  passes: PassSummary[]
  /** The counted pages of the files added by hand; set by `withTallies`. */
  byHandCounted?: Tally
}

/**
 * `selection` with the counted outside pages of each pass, and of the files added by hand, from
 * `results`. `passOf` gives a file's pass, from 0, or `byHand`. Throws on a file in neither.
 */
export function withTallies(
  selection: Selection,
  results: Results,
  passOf: (file: string) => number | 'byHand' | undefined
): Selection {
  const tally = (): Tally => ({ pages: 0, inkbarAgreesWithMost: 0 })
  const passes = selection.passes.map(tally)
  const byHand = tally()
  for (const page of results.pages) {
    if (page.set !== 'outside' || !counted(page)) continue
    const pass = passOf(page.file)
    const into =
      pass === 'byHand' ? byHand : pass === undefined ? undefined : passes[pass]
    if (into === undefined) throw new Error(`outside file ${page.file} is in no pass`)
    into.pages += 1
    if (agreesWithMost(page, 'inkbar')) into.inkbarAgreesWithMost += 1
  }
  return {
    ...selection,
    passes: selection.passes.map((pass, i) => ({ ...pass, counted: passes[i]! })),
    byHandCounted: byHand,
  }
}

/**
 * The site's account of the selection: the totals and each pass. Throws while any file is
 * pending, since its pages are not yet read and the set is not settled; when a pass does not say
 * whether it was read before drawing, or claims what the drawings of its left-out files showed
 * though it was read first; and when the passes and the files added by hand do not add up to
 * the totals.
 */
export function selectionOf(govdocs1: Corpus['govdocs1']): Selection {
  const { passes, picked, byHand, removed, removedByHand, pending } = govdocs1
  if (pending > 0) {
    throw new Error(
      `${pending} outside files are pending: read their pages and clear the flag before exporting`
    )
  }
  for (const [i, pass] of passes.entries()) {
    if (pass.readBeforeDrawing === undefined) {
      throw new Error(
        `pass ${i + 1} does not say whether it was read before drawing; set it in PASSES in scripts/list.ts`
      )
    }
    if (pass.readBeforeDrawing && pass.leftOutShowedDifferences) {
      throw new Error(
        `pass ${i + 1} was read before drawing, so its left-out files showed nothing drawn`
      )
    }
  }
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)
  if (sum(passes.map((pass) => pass.picked)) !== picked) {
    throw new Error(
      `the passes picked ${sum(passes.map((p) => p.picked))}, not ${picked}`
    )
  }
  const leftOut = sum(passes.map((pass) => pass.leftOut)) + removedByHand.length
  if (leftOut !== removed) {
    throw new Error(
      `the passes and the files added by hand left out ${leftOut}, not ${removed}`
    )
  }
  return {
    picked,
    byHand,
    byHandLeftOut: removedByHand.length,
    removed,
    passes: passes.map((pass) => ({
      picked: pass.picked,
      leftOut: pass.leftOut,
      readBeforeDrawing: pass.readBeforeDrawing!,
      leftOutShowedDifferences: pass.leftOutShowedDifferences === true,
    })),
  }
}

/** How many counted fixture pages and files there are, and how many come from PDFium's tests. */
export interface PdfiumShare {
  pages: number
  files: number
  fromPdfium: { pages: number; files: number }
}

/**
 * The counted fixture pages and their files, in all and from PDFium's tests, as `fromPdfium`
 * names them. The names come from the fixtures manifest, so the site never guesses from a name.
 */
export function pdfiumShare(
  results: Results,
  fromPdfium: ReadonlySet<string>
): PdfiumShare {
  const pages = results.pages.filter((p) => p.set === 'fixtures' && counted(p))
  const ours = pages.filter((p) => fromPdfium.has(p.file))
  const files = (list: PageResult[]) => new Set(list.map((p) => p.file)).size
  return {
    pages: pages.length,
    files: files(pages),
    fromPdfium: { pages: ours.length, files: files(ours) },
  }
}

/** What the export knows about the sets beyond the results. */
export interface SetsInfo {
  selection?: Selection
  /** The fixtures' counted pages, and those from PDFium's tests. */
  fixtures?: PdfiumShare
  /** Whether a file was added to its set by hand. */
  byHand?: (set: SetName, file: string) => boolean
}

/** `src/data/rendering/shown.json` in the site's repository. */
export interface ShownFile {
  /**
   * Every drawing is made at `pixelsPerPoint`, scaled down to at most `maxWidth` pixels wide and
   * written in `format`, lossless.
   */
  images: { maxWidth: number; pixelsPerPoint: number; format: typeof FORMAT }
  /** How the outside set was chosen. */
  selection?: Selection
  /** The fixtures' counted pages and files, and those from PDFium's tests. */
  fixtures?: PdfiumShare
  /** Every comparable page all five drew where Inkbar agrees with fewer than three others. */
  differs: Shown[]
  /** Every comparable page all five drew where no renderer agrees with three others. */
  split: Shown[]
  /** Pages with features that are hard to draw, where Inkbar agrees with at least three others. */
  hard: Shown[]
  /** Pages from the groups left out of the counts, showing why they are separate. */
  leftOut: Shown[]
}

/** The most bytes all the pictures copied to the site may take together. */
export const BUDGET = 14_000_000

/** The pictures' format on the site: lossless WebP, so every pixel stays as drawn. */
export const FORMAT = 'webp'

/** The widest a picture on the site is: half the drawn width of a Letter page. */
export const MAX_WIDTH = 612

/** The width the site shows each picture at in a page's row, before it is opened. */
export const THUMBNAIL_WIDTH = 180

/**
 * How far apart a pixel's strongest and weakest channels must be, out of 255, for it to read as
 * a mark: the faded copy under the marks is grey, and the marks are red, blue and orange.
 */
const MARK_CHROMA = 48

/**
 * Whether a difference picture, scaled to `THUMBNAIL_WIDTH`, still shows a mark. A line one
 * pixel wide at the drawn size fades into the grey there, and a picture whose only marks are
 * such lines looks blank on the site.
 */
export function marksShow(picture: Picture, width = THUMBNAIL_WIDTH): boolean {
  const { data } = scaleToWidth(picture, width)
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]!
    const g = data[i + 1]!
    const b = data[i + 2]!
    if (Math.max(r, g, b) - Math.min(r, g, b) >= MARK_CHROMA) return true
  }
  return false
}

/** How far a difference picture's marks show: in a row, only once opened, or not at all. */
export type Fineness = 'shows' | 'full-size-only' | 'hidden'

/**
 * `shown` with `diffTooFine` set on every differing or split entry with a difference picture
 * whose marks `fineness` says do not show in a row, and `diffHidden` as well where they do not
 * show at full size either.
 */
export function markTooFine(
  shown: ShownFile,
  fineness: (entry: Shown) => Fineness
): ShownFile {
  const mark = (entry: Shown): Shown => {
    if (entry.diffWith === undefined) return entry
    const level = fineness(entry)
    if (level === 'shows') return entry
    return {
      ...entry,
      diffTooFine: true,
      ...(level === 'hidden' && { diffHidden: true }),
    }
  }
  return { ...shown, differs: shown.differs.map(mark), split: shown.split.map(mark) }
}

const keyOf = (p: { set: SetName; file: string; page: number }) =>
  `${p.set}/${p.file}/${p.page}`
const nameOf = (p: { set: SetName; file: string; page: number }) =>
  `${p.set}/${p.file} page ${p.page}`

const inkbarDiffers = (p: PageResult) => counted(p) && !agreesWithMost(p, 'inkbar')

/**
 * The renderer Inkbar's difference image is made against: of those Inkbar does not agree with,
 * the one that agrees with the most others, the first in RENDERERS order on a tie, passing over
 * any for which `hasDiff` says there is no difference image (a pair that could not be fitted).
 * Undefined when none has one.
 */
export function diffWith(
  page: PageResult,
  hasDiff: (renderer: Renderer) => boolean = () => true
): Renderer | undefined {
  return RENDERERS.filter(
    (r) => r !== 'inkbar' && page.agree[pairKey('inkbar', r)] === false
  )
    .sort((a, b) => agreeing(page, b) - agreeing(page, a))
    .find((r) => hasDiff(r))
}

/**
 * The lists for `shown.json`. `differs` and `split` are rebuilt from the results every time, so
 * no page can be left off by hand; each keeps the title and cause an earlier entry for the same
 * page gave it, from the same list or else the other. `hard` and `leftOut` are kept as they were,
 * and each entry must still fit its list; only their known fields are kept. Every source and
 * group is taken afresh. `hasDiff` says whether a page has a difference image against a renderer.
 * `sets` gives how the outside set was chosen and which files were added by hand, both written
 * into the result.
 */
export function buildShown(
  results: Results,
  previous: ShownFile | undefined,
  sourceOf: (set: SetName, file: string) => string,
  hasDiff: (page: PageResult, renderer: Renderer) => boolean = () => true,
  { selection, fixtures, byHand = () => false }: SetsInfo = {}
): ShownFile {
  const handMark = (p: { set: SetName; file: string }) =>
    byHand(p.set, p.file) ? { byHand: true as const } : {}
  const before = (list: Shown[] | undefined) =>
    new Map((list ?? []).map((s) => [keyOf(s), s]))
  const oldDiffers = before(previous?.differs)
  const oldSplit = before(previous?.split)
  const rebuild = (
    pages: PageResult[],
    own: Map<string, Shown>,
    other: Map<string, Shown>
  ) =>
    pages.map((p): Shown => {
      const old = own.get(keyOf(p)) ?? other.get(keyOf(p))
      const diff = diffWith(p, (r) => hasDiff(p, r))
      return {
        set: p.set,
        file: p.file,
        page: p.page,
        title: old?.title ?? '',
        cause: old?.cause ?? '',
        source: sourceOf(p.set, p.file),
        group: p.group,
        ...(diff !== undefined && { diffWith: diff }),
        ...handMark(p),
      }
    })

  const byKey = new Map(results.pages.map((p) => [keyOf(p), p]))
  const kept = (
    list: Shown[] | undefined,
    what: string,
    fits: (p: PageResult) => boolean
  ): Shown[] => {
    const seen = new Set<string>()
    return (list ?? []).map((entry) => {
      const page = byKey.get(keyOf(entry))
      if (page === undefined) throw new Error(`${nameOf(entry)} is not in the results`)
      if (seen.has(keyOf(entry))) throw new Error(`${nameOf(entry)} is listed twice`)
      seen.add(keyOf(entry))
      if (!fits(page)) throw new Error(`${nameOf(entry)} is not ${what}`)
      return {
        set: entry.set,
        file: entry.file,
        page: entry.page,
        title: entry.title,
        ...(entry.cause !== undefined && { cause: entry.cause }),
        source: sourceOf(entry.set, entry.file),
        group: page.group,
        ...handMark(entry),
      }
    })
  }

  return {
    images: { maxWidth: MAX_WIDTH, pixelsPerPoint: 2, format: FORMAT },
    ...(selection !== undefined && {
      selection: {
        ...selection,
        passes: selection.passes.map((p) => ({ ...p })),
      },
    }),
    ...(fixtures !== undefined && {
      fixtures: { ...fixtures, fromPdfium: { ...fixtures.fromPdfium } },
    }),
    differs: rebuild(results.pages.filter(inkbarDiffers), oldDiffers, oldSplit),
    split: rebuild(results.pages.filter(isSplit), oldSplit, oldDiffers),
    hard: kept(
      previous?.hard,
      'a page all five drew where Inkbar agrees with at least three others',
      (p) => p.drawn.length === RENDERERS.length && agreeing(p, 'inkbar') >= 3
    ),
    leftOut: kept(
      previous?.leftOut,
      'a page from a group left out of the counts',
      (p) => p.group !== 'comparable' && p.drawn.length === RENDERERS.length
    ),
  }
}

/** One picture to copy: from the drawing folder, to a path under the site's picture folder. */
export interface Copy {
  from: string
  to: string
}

/**
 * Every picture the site needs, each once: the five drawings of every page shown, and for a page
 * where Inkbar differs, the difference image of Inkbar against `diffWith`.
 */
export function imagesOf(shown: ShownFile, outDir: string): Copy[] {
  const copies = new Map<string, Copy>()
  const add = (s: Shown, from: string, name: string) => {
    const to = `${s.set}/${s.file}-${s.page}-${name}.${FORMAT}`
    if (!copies.has(to)) copies.set(to, { from: join(outDir, s.set, s.file, from), to })
  }
  const lists = [shown.differs, shown.split, shown.hard, shown.leftOut]
  for (const [i, list] of lists.entries()) {
    for (const s of list) {
      for (const r of RENDERERS) add(s, `page-${s.page}-${r}.png`, r)
      if (i === 0 && s.diffWith !== undefined && !s.diffHidden) {
        add(s, `page-${s.page}-inkbar-${s.diffWith}-diff.png`, 'inkbar-diff')
      }
    }
  }
  return [...copies.values()]
}

export interface PublishRules {
  /** The drawing runs' output folder. */
  outDir: string
  /** Where the tool's own tests write pictures; nothing there is published. */
  checksDir: string
  /** The files of each set as they are now. */
  files: Record<SetName, ReadonlySet<string>>
}

const inside = (dir: string, path: string) => {
  const rel = relative(resolve(dir), resolve(path))
  return rel !== '' && !rel.startsWith('..') && !rel.startsWith(sep)
}

/**
 * Throws, naming the picture, unless `path` is a drawing of a file in the current sets:
 * `<outDir>/<set>/<file>/<name>.png`, not under `checksDir`.
 */
export function checkPublishable(path: string, rules: PublishRules): void {
  if (inside(rules.checksDir, path)) {
    throw new Error(`${path} is under the checks folder, which holds test pictures`)
  }
  if (!inside(rules.outDir, path)) {
    throw new Error(`${path} is not in the drawing folder ${rules.outDir}`)
  }
  const parts = relative(resolve(rules.outDir), resolve(path)).split(sep)
  const [set, file] = parts
  if (parts.length !== 3 || (set !== 'outside' && set !== 'fixtures')) {
    throw new Error(`${path} is not a drawing of a set's file`)
  }
  if (!rules.files[set].has(file!)) {
    throw new Error(
      set === 'outside'
        ? `${path}: outside file ${file} is not in corpus.json`
        : `${path}: fixture ${file} is not in the fixtures set`
    )
  }
}

/** Throws, naming the total, when the pictures take more than `BUDGET` bytes. */
export function checkBudget(total: number): void {
  if (total > BUDGET) {
    throw new Error(
      `the pictures take ${total.toLocaleString('en')} bytes, more than ${BUDGET.toLocaleString('en')}`
    )
  }
}

/** One pass of an area-average resize along one axis: `from` cells to `to` cells. */
function weights(from: number, to: number): { start: number; parts: number[] }[] {
  const scale = from / to
  return Array.from({ length: to }, (_, i) => {
    const lo = i * scale
    const hi = (i + 1) * scale
    const start = Math.floor(lo)
    const parts: number[] = []
    for (let s = start; s < Math.min(from, Math.ceil(hi)); s++) {
      parts.push((Math.min(hi, s + 1) - Math.max(lo, s)) / scale)
    }
    return { start, parts }
  })
}

/**
 * `picture` scaled down to `width` pixels wide, keeping its shape, each output pixel the average
 * of the source pixels it covers, weighted by how much of each it covers. A picture no wider
 * than `width` is returned as it is.
 */
export function scaleToWidth(picture: Picture, width: number): Picture {
  if (picture.width <= width) return picture
  const height = Math.max(1, Math.round((picture.height * width) / picture.width))
  const across = weights(picture.width, width)
  const down = weights(picture.height, height)
  // Across first, into floats, then down.
  const middle = new Float64Array(width * picture.height * 4)
  for (let y = 0; y < picture.height; y++) {
    for (const [x, { start, parts }] of across.entries()) {
      for (const [k, w] of parts.entries()) {
        const s = (y * picture.width + start + k) * 4
        const d = (y * width + x) * 4
        for (let c = 0; c < 4; c++)
          middle[d + c] = middle[d + c]! + picture.data[s + c]! * w
      }
    }
  }
  const data = new Uint8ClampedArray(width * height * 4)
  for (const [y, { start, parts }] of down.entries()) {
    for (let x = 0; x < width; x++) {
      const d = (y * width + x) * 4
      for (let c = 0; c < 4; c++) {
        let sum = 0
        for (const [k, w] of parts.entries())
          sum += middle[((start + k) * width + x) * 4 + c]! * w
        data[d + c] = Math.round(sum)
      }
    }
  }
  return { width, height, data }
}
