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
 * Whether the page canvas draws `a`, so the overlay gives it only a hit area. PDF.js paints
 * embedded annotations, with a stand-in for most that have no appearance stream, but draws no
 * icon for a note without one: the overlay draws that note's icon itself.
 */
export function paintedByCanvas(a: Annotation): boolean {
  return a.source === 'pdf' && !(a.type === 'text' && a.hasAppearance === false)
}

/** The size of the icon a note with no appearance of its own is drawn at, in points. */
const BARE_NOTE_ICON = 22

/** The drawn copy of each file note with no appearance, so drawings cached by object are reused. */
const bareNotes = new WeakMap<Annotation, Annotation>()

/**
 * `a` as the overlay and thumbnails draw it, place it and hit-test it. A note the file gives no
 * appearance of its own is drawn as readers draw one (ISO 32000-1, 12.5.6.4): its icon at a fixed
 * size, in a 22-point box at its rect's top-left, and opaque, whatever its rect and `/CA` say.
 * Its `rect` and `opacity` in the model stay the file's. Any other annotation is `a` itself.
 */
export function asDrawn(a: Annotation): Annotation {
  if (a.type !== 'text' || a.source !== 'pdf' || a.hasAppearance !== false) return a
  let drawn = bareNotes.get(a)
  if (!drawn) {
    const top = a.rect.y + a.rect.height
    drawn = {
      ...a,
      rect: {
        x: a.rect.x,
        y: top - BARE_NOTE_ICON,
        width: BARE_NOTE_ICON,
        height: BARE_NOTE_ICON,
      },
      opacity: 1,
    }
    bareNotes.set(a, drawn)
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
 * The drawing of `a`, or `undefined` for one the page canvas paints.
 */
export function describeAnnotation(
  a: Annotation,
  context: DrawContext
): Drawing | undefined {
  return paintedByCanvas(a) ? undefined : describeDrawing(a, context)
}

/**
 * The drawing of `a` wherever it comes from. A draft or a copy of an embedded annotation (a
 * drag preview, an edited text box) is drawn with this: the canvas paints the original, not
 * the draft. A reply has a drawing too: whether an annotation is a reply depends on the list it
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
      return describeNote(asDrawn(a) as typeof a, context)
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
