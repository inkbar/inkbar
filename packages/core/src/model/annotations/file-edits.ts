// What an edit of one of the file's own annotations (`source: 'pdf'`) changed, measured against
// the file's copy as the store first held it with its lock state: the imported values, so an
// edit put back exactly is no edit, whatever rounding the import did to the file's entries.
import { undrawnFileReply } from './file-lock'

import type { Annotation } from './types'

/** The viewer's own state on an annotation: never an edit. */
const VIEWER_STATE: ReadonlySet<string> = new Set([
  'source',
  'locked',
  'lockReason',
  'deletable',
  'textLocked',
  'hasAppearance',
  'textOffset',
  'removed',
])

/** What every edit sets, and so never an edit by itself. */
const STAMP = 'modifiedAt'

/**
 * Keys an annotation's drawing does not show: its text, which a pop-up or the thread shows (but a
 * free text's, which is its drawing), its author, its subject and a host's `custom` data. A
 * change to these alone leaves the file's drawing in place.
 */
const UNDRAWN: ReadonlySet<string> = new Set(['contents', 'author', 'subject', 'custom'])

/**
 * @internal The keys whose values differ between `a` and `b`, viewer state and `modifiedAt` left
 * out.
 */
export function differing(a: Annotation, b: Annotation): string[] {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  return [...keys].filter(
    (k) =>
      k !== STAMP &&
      !VIEWER_STATE.has(k) &&
      !same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])
  )
}

/**
 * Structural equality of plain JSON values; a key holding `undefined` counts as absent. Numbers
 * compare with `===`, so `-0` equals `0` (a coordinate put back by hand may come back as either);
 * NaN equals NaN too, though the schema refuses it in an annotation, so none should reach here.
 */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number')
    return a === b || (Number.isNaN(a) && Number.isNaN(b))
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null)
    return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const ra = a as Record<string, unknown>
  const rb = b as Record<string, unknown>
  const keys = new Set([...Object.keys(ra), ...Object.keys(rb)])
  return [...keys].every((k) => same(ra[k], rb[k]))
}

/**
 * True when `current` differs from the file's `original` in something its drawing shows, so
 * Inkbar must draw it in place of the file's copy. False when only its text (but a free text's,
 * which is its drawing), its author, its subject, its `custom` data or `modifiedAt` differ (each
 * still an edit: see `edited`), and always false for a reply the
 * viewer never draws (any reply but a free text): its edits are its text alone.
 */
export function needsRedraw(original: Annotation, current: Annotation): boolean {
  if (original === current || undrawnFileReply(original)) return false
  const freeText = current.type === 'freetext'
  return differing(original, current).some(
    (k) => !UNDRAWN.has(k) || (freeText && k === 'contents')
  )
}

/** True when `current` differs from `original` at all, ignoring viewer state and modifiedAt. */
export function edited(original: Annotation, current: Annotation): boolean {
  return original !== current && differing(original, current).length > 0
}

/** True when `current`'s `custom` data differs from the file's `original`'s. */
export function customChanged(original: Annotation, current: Annotation): boolean {
  return !same(original.custom, current.custom)
}
