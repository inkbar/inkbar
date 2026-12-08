// Pair verdicts for one page and the counts over a set. No file access: the script reads the
// pictures and writes the results.
import { compare } from './compare.ts'
import { RENDERERS } from './types.ts'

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

const pairKey = (a: Renderer, b: Renderer): string =>
  RENDERERS.indexOf(a) < RENDERERS.indexOf(b) ? `${a}|${b}` : `${b}|${a}`

export interface PageInput {
  set: SetName
  file: string
  page: number
  group: Group
  drawings: Partial<Record<Renderer, Picture>>
  /** Called for each pair that differs and could be fitted, with the pictures as fitted. */
  onDifference?: (a: Renderer, b: Renderer, fitted: [Picture, Picture]) => void
}

/** Which renderers drew a page, whether it is blank, and whether each pair of drawings agrees. */
export function pageResult(input: PageInput): PageResult {
  const { set, file, page, group, drawings, onDifference } = input
  const drawn = RENDERERS.filter((r) => drawings[r] !== undefined)
  const agree: Record<string, boolean> = {}
  for (const [i, a] of drawn.entries()) {
    for (const b of drawn.slice(i + 1)) {
      const fitted = fit(drawings[a]!, drawings[b]!)
      const same = fitted !== null && compare(fitted[0], fitted[1]).same
      agree[pairKey(a, b)] = same
      if (fitted !== null && !same) onDifference?.(a, b, fitted)
    }
  }
  const blank = drawn.length > 0 && drawn.every((r) => allWhite(drawings[r]!))
  return { set, file, page, group, drawn, blank, agree }
}

const GROUPS: Group[] = ['comparable', 'standard-fonts', 'other-fonts', 'no-appearance']

/** How many of the four pairs `renderer` is in agree on this page. */
function agreeing(page: PageResult, renderer: Renderer): number {
  return RENDERERS.filter(
    (other) => other !== renderer && page.agree[pairKey(renderer, other)]
  ).length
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
    if (page.group !== 'comparable' || page.drawn.length !== RENDERERS.length) continue
    result.pages += 1
    if (page.blank) result.blank += 1
    const tallies = RENDERERS.map((r) => agreeing(page, r))
    if (tallies.every((n) => n < 3)) result.split += 1
    for (const [i, r] of RENDERERS.entries()) {
      const count = byRenderer[r]
      if (tallies[i]! >= 3) count.agreesWithMost += 1
      // None of its own pairs agree and the other six all do.
      const others = RENDERERS.filter((o) => o !== r)
      const restAgree = others.every((a) =>
        others.every((b) => a >= b || page.agree[pairKey(a, b)])
      )
      if (tallies[i] === 0 && restAgree) count.standsAlone += 1
      if (r === 'inkbar' || page.agree[pairKey('inkbar', r)]) count.agreesWithInkbar += 1
    }
  }
  return result
}
