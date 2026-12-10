import { useInkContext } from '../context.js'
import { useReadable } from '../use-readable.svelte.js'

import type {
  SelectionMarkOverrides,
  SelectionMarkType,
  TextSelection,
} from '@inkbar/core/dom'

export interface TextSelectionHandle {
  /**
   * The text selected in the pages once it settles, or `null`: while nothing is selected, under
   * a tool other than `select-text`, while redactions are being applied, and while no viewer is
   * built.
   */
  readonly selection: TextSelection | null
  /**
   * Marks the selection as `type`, one annotation per page in one undo step, styled as the
   * tool would with `overrides` on top; a redaction also takes its own fields, such as
   * `interiorColor`. Clears the selection, selects the new annotations and returns their ids;
   * `[]` with nothing selected.
   */
  markAs: <T extends SelectionMarkType>(
    type: T,
    overrides?: SelectionMarkOverrides<T>
  ) => string[]
  /** Clears the selection. */
  clear: () => void
}

/**
 * The viewer's text selection, and the actions on it. `selection` is a getter: read it in a
 * template or an effect and it tracks. `markAs` and `clear` act on whichever viewer is built
 * when they are called.
 */
export function useTextSelection(): TextSelectionHandle {
  const ctx = useInkContext('useTextSelection()')
  const selection = useReadable(() => ctx.engine?.textSelection, null)
  return {
    get selection() {
      return selection.current
    },
    markAs: (type, overrides) => ctx.engine?.markSelection(type, overrides) ?? [],
    clear: () => ctx.engine?.clearTextSelection(),
  }
}
