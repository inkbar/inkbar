import { useInkContext } from '../context'
import { useReadable } from '../use-readable'

import type {
  SelectionMarkOverrides,
  SelectionMarkType,
  TextSelection,
} from '@inkbar/core/dom'
import type { Ref } from 'vue'

export interface TextSelectionHandle {
  /**
   * The text selected in the pages once it settles, or `null`: while nothing is selected, under
   * a tool other than `select-text`, while redactions are being applied, and while no viewer is
   * built.
   */
  selection: Readonly<Ref<TextSelection | null>>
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

/** The viewer's text selection, and the actions on it. */
export function useTextSelection(): TextSelectionHandle {
  const ctx = useInkContext('useTextSelection()')
  const selection = useReadable(() => ctx.engine.value?.textSelection, null)
  return {
    selection,
    markAs: (type, overrides) => ctx.engine.value?.markSelection(type, overrides) ?? [],
    clear: () => ctx.engine.value?.clearTextSelection(),
  }
}
