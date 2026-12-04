// How far the file's own appearance starts a free text's first line from where Inkbar's layout
// would start it (`textOffset` on the annotation). Worked out from the file at each open, once
// the annotation has every field the layout reads, and never stored.
import { freeTextBox } from './callout'
import { freeTextFrame, freeTextText, freeTextTextHeight } from './drawing/freetext'
import { showsNoText } from './drawing/pdf/paint'
import { EPSILON, LINE_HEIGHT } from './drawing/text/layout'

import type { Point } from '../geometry'
import type { DrawContext, TextMeasure } from './drawing/types'
import type { Annotation, FreeTextAnnotation, TextOffset } from './types'

/** An offset is kept to a thousandth of a point: finer than a saved file's four decimals move it. */
const STEP = 1000

const rounded = (n: number): number => {
  const r = Math.round(n * STEP) / STEP
  return r === 0 ? 0 : r
}

/** As many passes as settle an offset whose own padding moves the first line's break. */
const PASSES = 6

/**
 * How far a file's number may pass an edge and still be on it: the file's reals are single
 * floats, set against doubles that a fringe has been taken from.
 */
const EDGE = 0.001

/** How near its file's start a redrawn first line must be: a hundredth of a point. */
const NEAR = 0.01

/** The first run with text of the first line of `a` as Inkbar draws it: where its text starts. */
function firstRun(
  a: FreeTextAnnotation,
  context: DrawContext
): { text: string; origin: Point; outside: boolean } | undefined {
  for (const line of freeTextText(a, context).lines)
    for (const run of line.segments ?? [line]) if (run.text !== '') return run
  return undefined
}

/**
 * Whether Inkbar's drawing of `a`, which carries a text offset, is the file's: the one check an
 * offset must pass to be kept. `bare` is `a` without the offset and `origin` where the file's
 * appearance starts its text, on a page that is not turned.
 *
 * - The text area lies inside the area the box has without the offset: no padding is negative,
 *   so no text is laid out under the border or past the clip.
 * - The first text starts at `origin`, within a hundredth of a point.
 * - Every line lies inside the box's area across, within what the layout lets a line pass its
 *   width by.
 * - The padding costs the file's own text nothing it had: a text that fitted the height of the
 *   area still fits, so an untouched box does not grow, and a text of one line is still one.
 *
 * Inkbar's own save read back from its data (`own`) is held to the first two alone. Its
 * appearance was drawn by this layout with this offset, so the lines are where the file has
 * them, whatever a box made smaller since leaves room for.
 */
function placed(
  a: FreeTextAnnotation,
  bare: FreeTextAnnotation,
  origin: Point,
  context: DrawContext,
  own: boolean
): boolean {
  const inner = freeTextFrame(bare, 0).area
  const { area } = freeTextFrame(a, 0)
  const left = inner.topLeft.x
  const right = left + inner.width
  if (area.topLeft.x < left - EDGE || area.topLeft.x + area.width > right + EDGE)
    return false
  if (area.topLeft.y > inner.topLeft.y + EDGE) return false

  const start = firstRun(a, context)?.origin
  if (!start) return false
  if (Math.abs(start.x - origin.x) > NEAR || Math.abs(start.y - origin.y) > NEAR)
    return false
  if (own) return true

  const { lines } = freeTextText(a, context)
  for (const line of lines)
    if (line.origin.x < left - EPSILON || line.origin.x + line.width > right + EPSILON)
      return false

  const was = freeTextText(bare, context).lines.length
  if (was === 1 && lines.length !== 1) return false
  const fitted = freeTextTextHeight(bare, context) <= inner.height + 1e-6
  return !fitted || freeTextTextHeight(a, context) <= area.height + 1e-6
}

/**
 * @internal What the file's start of a free text's first text says of `a`, one of the file's
 * annotations: `origin` is where its appearance starts the first text it shows, in page user
 * space, and `measure` the one the document lays text out with, on screen and in a save.
 * `own` says `a` is Inkbar's own save read back from its data.
 *
 * - `offset`: the `textOffset` with which Inkbar's own drawing of `a` (`freeTextText`, the layout
 *   every drawing uses) starts its first text at `origin` and keeps all of it inside the box:
 *   `x` along the text and `y` down the page, each to a thousandth of a point, with the
 *   alignment they were measured with. It is found by drawing: the offset is corrected by what
 *   the drawing still misses, since the padding of centred or right-aligned text can change
 *   where its first line breaks, and so where it starts. Then the drawing is checked (`placed`),
 *   and only an offset that passes is returned.
 * - `unplaced`: no offset redraws the text where the file has it. The appearance starts its text
 *   outside the text box (`origin` is not within `freeTextBox(a)`, the rect less its fringe,
 *   edges included): Inkbar clips a text to its box. Or the offset found does not pass the check:
 *   the file's lines are not Inkbar's, so the start it gives belongs to another first line, or
 *   the text would leave the box. Or the first line is one a save shows no text for (a picture,
 *   or nothing left to set: the painter's own test, `showsNoText`) and the start is a line or
 *   more below it: a file saved before the start of such a text was marked
 *   shows the start of a later line. That last case is not held against Inkbar's own save,
 *   which has the mark.
 * - Neither, so no offset and nothing held against `a`, when `a` is not a free text, the page is
 *   turned (a free text there stays locked), `origin` is absent or not two finite numbers,
 *   Inkbar draws no text for `a`, or it already starts it at `origin`.
 */
export function fileTextOffset(
  a: Annotation,
  origin: readonly [number, number] | undefined,
  page: DrawContext['page'],
  measure: TextMeasure,
  own = false
): { offset?: TextOffset; unplaced?: true } {
  if (a.type !== 'freetext' || !origin || page.rotate !== 0) return {}
  const [ox, oy] = origin
  if (!Number.isFinite(ox) || !Number.isFinite(oy)) return {}
  const { textOffset: _offset, ...bare } = a
  const box = freeTextBox(bare)
  if (
    ox < box.x - EDGE ||
    ox > box.x + box.width + EDGE ||
    oy < box.y - EDGE ||
    oy > box.y + box.height + EDGE
  )
    return { unplaced: true }
  const context = { page, measure }
  const textAlign = bare.defaultStyle.textAlign
  let offset: TextOffset = { x: 0, y: 0, textAlign }
  for (let pass = 0; pass < PASSES; pass++) {
    const start = firstRun({ ...bare, textOffset: offset }, context)?.origin
    if (!start) return {}
    // The page is not turned: along the text is x, and down the page is towards less y.
    const x = rounded(offset.x + ox - start.x)
    const y = rounded(offset.y + start.y - oy)
    if (x === offset.x && y === offset.y) {
      // Nothing to correct on the first pass: Inkbar already starts the text there.
      if (pass === 0) return {}
      break
    }
    // Near enough to pass the check: a further correction would only chase a start the
    // layout holds back (an offset the box has no room for is applied in part).
    if (pass > 0 && Math.abs(ox - start.x) <= NEAR && Math.abs(start.y - oy) <= NEAR)
      break
    offset = { x, y, textAlign }
  }
  // Whatever the passes ended on, an offset of nothing included (corrections that cancel each
  // other out), is kept only if drawing with it is checked to start the text at `origin`.
  const drawn = { ...bare, textOffset: offset }
  if (!placed(drawn, bare, { x: ox, y: oy }, context, own)) return { unplaced: true }
  const first = firstRun(drawn, context)
  const unmarked = first !== undefined && showsNoText(first)
  if (unmarked && !own && offset.y >= LINE_HEIGHT * bare.defaultStyle.fontSize - NEAR)
    return { unplaced: true }
  return offset.x === 0 && offset.y === 0 ? {} : { offset }
}
