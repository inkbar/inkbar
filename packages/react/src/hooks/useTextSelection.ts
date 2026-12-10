import { useMemo } from 'react'

import { useInkContext } from '../context'
import { useReadable } from '../use-readable'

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
  selection: TextSelection | null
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
 * The viewer's text selection, and the actions on it. The component re-renders when the
 * selection settles on a new value; `markAs` and `clear` stay the same functions for the
 * life of the viewer.
 */
export function useTextSelection(): TextSelectionHandle {
  const engine = useInkContext('useTextSelection()').engine
  const selection = useReadable(engine?.textSelection, null)
  const actions = useMemo<Pick<TextSelectionHandle, 'markAs' | 'clear'>>(
    () => ({
      markAs: (type, overrides) => engine?.markSelection(type, overrides) ?? [],
      clear: () => engine?.clearTextSelection(),
    }),
    [engine]
  )
  return { selection, ...actions }
}
