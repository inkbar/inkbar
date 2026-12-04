import type { InkDocument } from '../model/document'

/** No file copy left out. */
const NONE: ReadonlySet<string> = new Set()

/**
 * The file copies every render of `page` leaves out now (`_hiddenCopies`): those of the
 * annotations lifted into the session, of those Inkbar draws in place of the file's, and of those
 * removed. The same set object until that page's set changes.
 *
 * @internal
 */
export function hiddenCopiesOn(doc: InkDocument, page: number): ReadonlySet<string> {
  return doc._hiddenCopies.get().get(page) ?? NONE
}

/**
 * What a render of `page` leaves out: the annotations `ids` names (form widgets the form layer
 * draws) plus the file copies the overlay draws in their place or that are gone
 * (`hiddenCopiesOn`).
 *
 * @internal
 */
export function hiddenAppearances(
  doc: InkDocument,
  page: number,
  ids: Iterable<string> = []
): ReadonlySet<string> {
  return new Set([...ids, ...hiddenCopiesOn(doc, page)])
}
