// Pair verdicts for one page and the counts over a set. No file access: the script reads the
// pictures and writes the results.
import { compare, prepare } from './compare.ts'
import { RENDERERS } from './types.ts'

import type { Prepared } from './compare.ts'
import type {
  Counts,
  Group,
  PageResult,
  Picture,
  Renderer,
  RendererCount,
  SetName,
} from './types.ts'

/**
 * Pixels. Renderers round a page's size differently, so two drawings whose width and height each
 * differ by at most this are cropped from the top-left to the common size and compared. A larger
 * difference is a different page size, and the pair does not agree.
 */
export const FIT_TOLERANCE = 2

/** The two pictures cropped to their common size, or null when a side differs by more than `FIT_TOLERANCE`. */
export function fit(a: Picture, b: Picture): [Picture, Picture] | null {
  if (
    Math.abs(a.width - b.width) > FIT_TOLERANCE ||
    Math.abs(a.height - b.height) > FIT_TOLERANCE
  ) {
    return null
  }
  const width = Math.min(a.width, b.width)
  const height = Math.min(a.height, b.height)
  return [crop(a, width, height), crop(b, width, height)]
}

function crop(picture: Picture, width: number, height: number): Picture {
  if (picture.width === width && picture.height === height) return picture
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    const from = y * picture.width * 4
    data.set(picture.data.subarray(from, from + width * 4), y * width * 4)
  }
  return { width, height, data }
}

function allWhite(picture: Picture): boolean {
  const { data } = picture
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] !== 255 || data[i + 1] !== 255 || data[i + 2] !== 255) return false
  }
  return true
}

/** The `agree` key of a pair: `a|b` in RENDERERS order. */
export const pairKey = (a: Renderer, b: Renderer): string =>
  RENDERERS.indexOf(a) < RENDERERS.indexOf(b) ? `${a}|${b}` : `${b}|${a}`

export interface PageInput {
  set: SetName
  file: string
  page: number
  group: Group
  drawings: Partial<Record<Renderer, Picture>>
  /**
   * Called for each pair that differs and could be fitted, with the pictures as fitted and
   * prepared for `compare` and `differenceImage`.
   */
  onDifference?: (a: Renderer, b: Renderer, fitted: [Prepared, Prepared]) => void
}

/** Which renderers drew a page, whether it is blank, and whether each pair of drawings agrees. */
export function pageResult(input: PageInput): PageResult {
  const { set, file, page, group, drawings, onDifference } = input
  const drawn = RENDERERS.filter((r) => drawings[r] !== undefined)
  const agree: Record<string, boolean> = {}
  // Each drawing is prepared once for each size it is compared at: its own, or cropped to fit.
  const cache = new Map<string, Prepared>()
  const prepared = (renderer: Renderer, picture: Picture): Prepared => {
    const key = `${renderer} ${picture.width} ${picture.height}`
    let entry = cache.get(key)
    if (entry === undefined) {
      entry = prepare(picture)
      cache.set(key, entry)
    }
    return entry
  }
  for (const [i, a] of drawn.entries()) {
    for (const b of drawn.slice(i + 1)) {
      const fitted = fit(drawings[a]!, drawings[b]!)
      if (fitted === null) {
        agree[pairKey(a, b)] = false
        continue
      }
      const pair: [Prepared, Prepared] = [prepared(a, fitted[0]), prepared(b, fitted[1])]
      const same = compare(pair[0], pair[1]).same
      agree[pairKey(a, b)] = same
      if (!same) onDifference?.(a, b, pair)
    }
  }
  const blank = drawn.length > 0 && drawn.every((r) => allWhite(drawings[r]!))
  return { set, file, page, group, drawn, blank, agree }
}

const GROUPS: Group[] = ['comparable', 'standard-fonts', 'other-fonts', 'no-appearance']

/** How many of the four pairs `renderer` is in agree on this page. */
export function agreeing(page: PageResult, renderer: Renderer): number {
  return RENDERERS.filter(
    (other) => other !== renderer && page.agree[pairKey(renderer, other)]
  ).length
}

/** A page that counts: comparable, and drawn by all five. */
export const counted = (page: PageResult): boolean =>
  page.group === 'comparable' && page.drawn.length === RENDERERS.length

/** On a counted page, `renderer` agrees with at least three of the other four. */
export const agreesWithMost = (page: PageResult, renderer: Renderer): boolean =>
  agreeing(page, renderer) >= 3

/** A counted page on which no renderer agrees with three of the others. */
export const isSplit = (page: PageResult): boolean =>
  counted(page) && RENDERERS.every((r) => !agreesWithMost(page, r))

/** `renderer` agrees with none of the others, and those four all agree with each other. */
export function standsAlone(page: PageResult, renderer: Renderer): boolean {
  const others = RENDERERS.filter((o) => o !== renderer)
  return (
    agreeing(page, renderer) === 0 &&
    others.every((a) => others.every((b) => a >= b || page.agree[pairKey(a, b)]))
  )
}

/**
 * The counts of one set. Only comparable pages that all five renderers drew count towards
 * `pages`; each renderer's figures come from its own pair verdicts, never from clusters.
 */
export function counts(pages: PageResult[], set: SetName): Counts {
  const inSet = pages.filter((p) => p.set === set)
  const byRenderer = Object.fromEntries(
    RENDERERS.map((r): [Renderer, RendererCount] => [
      r,
      { agreesWithMost: 0, standsAlone: 0, agreesWithInkbar: 0, notDrawn: 0 },
    ])
  ) as Record<Renderer, RendererCount>
  const groups = Object.fromEntries(GROUPS.map((g) => [g, 0])) as Record<Group, number>
  const result: Counts = { pages: 0, blank: 0, split: 0, byRenderer, groups }

  for (const page of inSet) {
    groups[page.group] += 1
    for (const r of RENDERERS) {
      if (!page.drawn.includes(r)) byRenderer[r].notDrawn += 1
    }
    if (!counted(page)) continue
    result.pages += 1
    if (page.blank) result.blank += 1
    if (isSplit(page)) result.split += 1
    for (const r of RENDERERS) {
      const count = byRenderer[r]
      if (agreesWithMost(page, r)) count.agreesWithMost += 1
      if (standsAlone(page, r)) count.standsAlone += 1
      if (r === 'inkbar' || page.agree[pairKey('inkbar', r)]) count.agreesWithInkbar += 1
    }
  }
  return result
}
