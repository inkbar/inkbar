// What the site shows of a run: which pages, with what words, and which pictures go with them.
// No file access: the export script reads the results and writes to the site's repository.
import { join, relative, resolve, sep } from 'node:path'

import { agreeing, pairKey } from './score.ts'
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
}

/** How the outside set was chosen, from `corpus.json`. */
export interface Selection {
  /** Files the selection rule chose, in all its passes. */
  picked: number
  /** Files added outside the rule. */
  byHand: number
  /** Files left out after a read-through, from those picked or added. */
  removed: number
  passes: PassSummary[]
}

/**
 * Whether each pass of `corpus.json`, in order, was read before the comparison drew it.
 * `SOURCES.md` tells it: the first pass was drawn and scored before its two read-throughs; the
 * further passes were held out as pending, drawn with Poppler alone, and read before any other
 * renderer drew them. A new pass needs its entry here, and the export refuses to run without one.
 */
export const READ_BEFORE_DRAWING: readonly boolean[] = [false, true, true]

/**
 * The site's account of the selection: the totals and each pass. Throws while any file is
 * pending, since its pages are not yet read and the set is not settled; when `readBeforeDrawing`
 * does not give one entry per pass; and when the passes do not add up to the totals.
 */
export function selectionOf(
  govdocs1: Corpus['govdocs1'],
  readBeforeDrawing: readonly boolean[] = READ_BEFORE_DRAWING
): Selection {
  const { passes, picked, byHand, removed, removedByHand, pending } = govdocs1
  if (pending > 0) {
    throw new Error(
      `${pending} outside files are pending: read their pages and clear the flag before exporting`
    )
  }
  if (readBeforeDrawing.length !== passes.length) {
    throw new Error(
      `corpus.json has ${passes.length} passes, but when they were read is known for ${readBeforeDrawing.length}`
    )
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
    removed,
    passes: passes.map((pass, i) => ({
      picked: pass.picked,
      leftOut: pass.leftOut,
      readBeforeDrawing: readBeforeDrawing[i]!,
    })),
  }
}

/** What the export knows about the sets beyond the results. */
export interface SetsInfo {
  selection?: Selection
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

const keyOf = (p: { set: SetName; file: string; page: number }) =>
  `${p.set}/${p.file}/${p.page}`
const nameOf = (p: { set: SetName; file: string; page: number }) =>
  `${p.set}/${p.file} page ${p.page}`

/** A page that counts: comparable and drawn by all five. */
const counted = (p: PageResult) =>
  p.group === 'comparable' && p.drawn.length === RENDERERS.length

const inkbarDiffers = (p: PageResult) => counted(p) && agreeing(p, 'inkbar') < 3
const isSplit = (p: PageResult) =>
  counted(p) && RENDERERS.every((r) => agreeing(p, r) < 3)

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
  { selection, byHand = () => false }: SetsInfo = {}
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
      selection: { ...selection, passes: selection.passes.map((p) => ({ ...p })) },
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
      if (i === 0 && s.diffWith !== undefined) {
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
