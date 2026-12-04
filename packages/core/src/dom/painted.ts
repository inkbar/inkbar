// Who paints each annotation of a page: the page canvas (the engine, for the file's own), or the
// overlay. The page overlay and the thumbnails ask the same questions here, so an annotation
// shows once wherever its page is drawn.
import { paintedByCanvas } from '../model/annotations/drawing/describe'
import { undrawnFileReply } from '../model/annotations/file-lock'
import { withoutReplies } from '../model/annotations/threads'

import type { CanvasCopies } from './overlay'
import type { Annotation } from '../model/annotations/types'

/**
 * Whether the overlay draws the file annotation `a` in place of the file's copy: Inkbar has taken
 * its drawing over (`takenOver`: an edit changed what it shows, or a gesture or an editor holds
 * it), or the canvas on screen still leaves its copy out (an edit was undone, or a removal, and
 * the render that paints it again has not landed: the overlay draws it until then, so it never
 * goes missing). Never a reply the viewer does not draw (`undrawnFileReply`).
 *
 * @internal
 */
export function drawnInPlace(
  a: Annotation,
  takenOver: ReadonlySet<string>,
  copies: CanvasCopies | undefined
): boolean {
  return (
    a.source === 'pdf' &&
    !undrawnFileReply(a) &&
    (takenOver.has(a.id) || copies?.leftOut?.(a) === true)
  )
}

/**
 * Whether the page canvas on screen paints `a`, so the overlay gives it only a hit area: one of
 * the file's that is not drawn in place (`drawnInPlace`) and that the engine draws at all
 * (`paintedByCanvas`), or a lifted annotation whose file copy is still on the canvas
 * (`copies.onCanvas`).
 *
 * @internal
 */
export function paintedOnCanvas(
  a: Annotation,
  takenOver: ReadonlySet<string>,
  copies: CanvasCopies | undefined
): boolean {
  if (copies?.onCanvas(a) === true) return true
  return paintedByCanvas(a, takenOver) && !drawnInPlace(a, takenOver, copies)
}

/**
 * The annotations of `list` on `page` that get an element of their own: all but the replies,
 * which show in their thread, and with the replies the overlay draws in place of the file's copy
 * (a free text that replies to a note, once edited). In list order.
 *
 * @internal
 */
export function onPage(
  list: readonly Annotation[],
  page: number,
  takenOver: ReadonlySet<string>,
  copies: CanvasCopies | undefined
): Annotation[] {
  const roots = new Set(withoutReplies(list))
  return list.filter(
    (a) => a.page === page && (roots.has(a) || drawnInPlace(a, takenOver, copies))
  )
}
