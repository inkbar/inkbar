/*
 * Slot props for one host-rendered plugin mark. It renders only its children: core draws the
 * mark's empty container, and InkPage portals this into it. It tracks what the target does not
 * carry: the host's selection for the mark's key, focus on or inside the container, whether
 * editing is paused, and InkRoot's `markFocus`.
 */
import { editingPaused, markSlotProps } from '@inkbar/core/dom'
import { useEffect, useMemo, useState, type ReactNode } from 'react'

import { useInkContext } from '../context'
import { useReadable } from '../use-readable'

import type { MarkSlotProps, MarkTarget } from '@inkbar/core/dom'

export interface InkMarkProps {
  target: MarkTarget
  children: (props: MarkSlotProps) => ReactNode
}

const hasFocus = (el: HTMLElement): boolean => el.contains(el.ownerDocument.activeElement)

export function InkMark({ target, children }: InkMarkProps) {
  const { pluginHost, document: doc, markFocus } = useInkContext('InkMark')
  const selection = useMemo(
    () => pluginHost?.selection(target.key).selected ?? null,
    [pluginHost, target.key]
  )
  const selectedId = useReadable(selection, null)
  const pausedReadable = useMemo(() => (doc ? editingPaused(doc) : null), [doc])
  const paused = useReadable(pausedReadable, false)

  const { element } = target
  const [focused, setFocused] = useState(() => hasFocus(element))
  useEffect(() => {
    setFocused(hasFocus(element))
    const onIn = (): void => setFocused(true)
    // Focus moving between the container and its content stays inside.
    const onOut = (e: FocusEvent): void =>
      setFocused(e.relatedTarget instanceof Node && element.contains(e.relatedTarget))
    element.addEventListener('focusin', onIn)
    element.addEventListener('focusout', onOut)
    return () => {
      element.removeEventListener('focusin', onIn)
      element.removeEventListener('focusout', onOut)
    }
  }, [element])

  const selected = selectedId === target.record.id
  const mode = markFocus ?? 'tab'
  const slotProps = useMemo(
    () => markSlotProps(target, { selected, focused, markFocus: mode, paused }),
    [target, selected, focused, mode, paused]
  )
  return <>{children(slotProps)}</>
}
