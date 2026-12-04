import { describeFreeText } from './freetext'
import { describeInk } from './ink'
import { describeLine } from './lines'
import { describeLoupe } from './loupe'
import { describeMarkup, describeRedact } from './markup'
import { describeMask } from './mask'
import { describeNote } from './note'
import { describeShape } from './shapes'
import { describeStamp } from './stamp'

import type { Annotation, MaskAnnotation } from '../types'
import type { DrawContext, Drawing } from './types'

/**
 * Whether the page canvas draws `a`, so the overlay gives it only a hit area. The engine paints
 * the file's own annotations, with a stand-in for most that have no appearance stream, but draws
 * no icon for a note without one: the overlay draws that note's icon itself. Nor does it paint
 * one whose id is in `redrawn`: the file's annotations Inkbar draws in place of the file's copy,
 * which every render of the page leaves out (one an edit changed in what its drawing shows, or
 * one a gesture or an editor holds).
 */
export function paintedByCanvas(a: Annotation, redrawn: ReadonlySet<string>): boolean {
  return (
    a.source === 'pdf' &&
    !(a.type === 'text' && a.hasAppearance === false) &&
    !redrawn.has(a.id)
  )
}

/** No annotation drawn in place of the file's copy. */
const NONE: ReadonlySet<string> = new Set()

/** The size of the icon a note with no appearance of its own is drawn at, in points. */
const BARE_NOTE_ICON = 22

/** The drawn copy of each file note with no appearance, so drawings cached by object are reused. */
const bareNotes = new WeakMap<Annotation, Annotation>()
/** The same for each file note with an appearance that Inkbar draws in place of the file's copy. */
const redrawnNotes = new WeakMap<Annotation, Annotation>()

/** The 22-point box at the top-left of `rect`, where a file note's icon is drawn. */
function iconBox(rect: Annotation['rect']): Annotation['rect'] {
  return {
    x: rect.x,
    y: rect.y + rect.height - BARE_NOTE_ICON,
    width: BARE_NOTE_ICON,
    height: BARE_NOTE_ICON,
  }
}

/**
 * File notes with no appearance whose opacity an edit changed from the file's, and their drawn
 * copies: each is drawn at its own opacity (see `asDrawn`). Kept by object, as the store
 * replaces an annotation on every edit: whether one is here never changes.
 */
const ownOpacity = new WeakSet<Annotation>()

/**
 * @internal Says `a`, a file note with no appearance of its own, holds an opacity an edit changed
 * from the file's, so it is drawn at that opacity from now on, on screen and in a save. The store
 * marks each such note as it enters the list; one put back to the file's opacity is not marked.
 */
export function drawAtOwnOpacity(a: Annotation): void {
  ownOpacity.add(a)
}

/**
 * `a` as the overlay and thumbnails draw it, place it and hit-test it. A note the file gives no
 * appearance of its own is drawn as readers draw one (ISO 32000-1, 12.5.6.4): its icon at a fixed
 * size, in a 22-point box at its rect's top-left, and opaque, whatever its rect and `/CA` say,
 * until an edit changes its opacity from the file's (`drawAtOwnOpacity`): then at that opacity.
 * Its `rect` and `opacity` in the model stay the file's. Any other annotation is `a` itself.
 */
export function asDrawn(a: Annotation): Annotation {
  if (a.type !== 'text' || a.source !== 'pdf' || a.hasAppearance !== false) return a
  let drawn = bareNotes.get(a)
  if (!drawn) {
    const own = ownOpacity.has(a)
    drawn = { ...a, rect: iconBox(a.rect), opacity: own ? a.opacity : 1 }
    // The copy is drawn the same when it is described again.
    if (own) ownOpacity.add(drawn)
    bareNotes.set(a, drawn)
  }
  return drawn
}

/**
 * `a` as Inkbar draws, places and hit-tests it in place of the file's copy. A file note's model
 * `rect` is its `/Rect`, which may be any size, while Inkbar draws a note as its icon filling
 * `rect`: so a file note is drawn, whatever its `/Rect`, as its icon in the 22-point box at the
 * top-left of its rect, where a note with no appearance is drawn (`asDrawn`), at its own opacity
 * when it has an appearance (when it has none, as `asDrawn` says). Moving it moves that
 * box with the rect. The model keeps `rect` as it is; a save writes the drawing in this box. Any
 * other annotation is `a` itself.
 */
export function asRedrawn(a: Annotation): Annotation {
  if (a.type !== 'text' || a.source !== 'pdf') return a
  if (a.hasAppearance === false) return asDrawn(a)
  let drawn = redrawnNotes.get(a)
  if (!drawn) {
    drawn = { ...a, rect: iconBox(a.rect) }
    redrawnNotes.set(a, drawn)
  }
  return drawn
}

/** Reading order in user space: top edge first (y grows upwards), then left edge. */
export function readingOrder(a: Annotation, b: Annotation): number {
  return b.rect.y + b.rect.height - (a.rect.y + a.rect.height) || a.rect.x - b.rect.x
}

/**
 * The mask a page dims for: the first of `list` in reading order. A page has one dimming
 * layer, so wherever a page is drawn (the viewer, a thumbnail) this picks the same mask.
 */
export function dimmingMask(list: readonly Annotation[]): MaskAnnotation | undefined {
  return list.filter((a): a is MaskAnnotation => a.type === 'mask').sort(readingOrder)[0]
}

/**
 * The drawing of `a`, or `undefined` for one the page canvas paints. `redrawn`: the file's
 * annotations Inkbar draws in place of the file's copy (see `paintedByCanvas`).
 */
export function describeAnnotation(
  a: Annotation,
  context: DrawContext,
  redrawn: ReadonlySet<string> = NONE
): Drawing | undefined {
  return paintedByCanvas(a, redrawn) ? undefined : describeDrawing(a, context)
}

/**
 * The drawing of `a` wherever it comes from. A draft or a copy of an embedded annotation (a
 * drag preview, an edited text box) is drawn with this: the canvas paints the original, not
 * the draft. A file note is drawn in its icon box (`asRedrawn`). A reply has a drawing too: whether an annotation is a reply depends on the list it
 * is in (`withoutReplies`), so whoever draws a page leaves the replies out before asking.
 */
export function describeDrawing(
  a: Annotation,
  context: DrawContext
): Drawing | undefined {
  switch (a.type) {
    case 'highlight':
    case 'underline':
    case 'strikeout':
    case 'squiggly':
      return describeMarkup(a)
    case 'redact':
      return describeRedact(a)
    case 'square':
    case 'circle':
      return describeShape(a)
    case 'line':
    case 'polyline':
    case 'polygon':
      return describeLine(a)
    case 'text':
      // Whatever reaches here Inkbar draws itself: a file note in its icon box (`asRedrawn`).
      return describeNote(asRedrawn(a) as typeof a, context)
    case 'freetext':
      return describeFreeText(a, context)
    case 'ink':
      return describeInk(a)
    case 'stamp':
      return describeStamp(a)
    case 'loupe':
      return describeLoupe(a)
    case 'mask':
      return describeMask(a, context)
    default:
      return undefined
  }
}
