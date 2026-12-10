import type { MarkupKind } from './highlight'
import type { AnnotationStore } from '../../model/annotations/store'
import type { ToolStyle } from '../../model/annotations/tool-style'
import type {
  RedactAnnotation,
  TextMarkupAnnotation,
} from '../../model/annotations/types'
import type { Quad } from '../../model/geometry'

type MarkInput = Parameters<ToolStyle['resolve']>[1]

/** What a text selection can be turned into: a redaction or one of the text markup kinds. */
export type SelectionMarkType = 'redact' | MarkupKind

/** The annotation a mark of `type` becomes: a redaction, or a text markup. */
type MarkOf<T extends SelectionMarkType> = T extends 'redact'
  ? RedactAnnotation
  : TextMarkupAnnotation

/**
 * Fields a caller sets on marks of `type` over the tool style's values: colour and contents for
 * any mark, plus the fill colour, overlay text and the like for a redaction. Without `T` it holds
 * only the fields every mark has.
 */
export type SelectionMarkOverrides<T extends SelectionMarkType = SelectionMarkType> =
  Partial<Omit<MarkOf<T>, 'id' | 'type' | 'page' | 'quads'>>

/**
 * Adds one mark of `type` per entry of `pages` in one history batch and selects them. Returns
 * their ids, or `[]` when there are no entries. It does not clear the DOM text selection:
 * callers do.
 */
export function markSelection<T extends SelectionMarkType>(
  deps: {
    store: AnnotationStore
    toolStyle: ToolStyle
    history?: { batch(fn: () => void): void }
  },
  pages: readonly { page: number; quads: Quad[] }[],
  type: T,
  overrides: SelectionMarkOverrides<T> = {}
): string[] {
  if (pages.length === 0) return []
  const group = type === 'redact' ? 'redact' : 'markup'
  const ids: string[] = []
  const run = deps.history
    ? deps.history.batch.bind(deps.history)
    : (fn: () => void) => fn()
  run(() => {
    for (const { page, quads } of pages) {
      const input = {
        ...deps.toolStyle.resolve(group, { type, page, quads } as MarkInput),
        ...overrides,
      }
      ids.push(deps.store.add(input).id)
    }
  })
  deps.store.select(ids)
  return ids
}
