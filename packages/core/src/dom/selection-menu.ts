/*
 * What every text selection menu does, whichever framework draws it: it keeps the selection
 * and the keyboard where the reader left them, and joins the viewer's Tab order while shown.
 */
import { tabbablesIn } from './popover-focus'

/** Input types that take typing; a press in one has to reach it. */
const NOT_TEXT = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
])

/** Whether `target` is in a field the user types in, which needs the caret keys. */
function isTextInput(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  const field = target.closest('input, textarea, [contenteditable]')
  if (!field) return false
  if (field instanceof HTMLInputElement) return !NOT_TEXT.has(field.type)
  if (field instanceof HTMLTextAreaElement) return true
  return (field as HTMLElement).isContentEditable
}

/** Whether `target` is in a form control, which needs its own presses (a dropdown, a slider). */
function isFormControl(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest('input, select, textarea, [contenteditable]') !== null
  )
}

/** Whether `target` uses the arrow keys itself: a text field, a dropdown, a slider or a radio. */
function usesArrows(target: EventTarget | null): boolean {
  return (
    isTextInput(target) ||
    (target instanceof Element &&
      target.closest('select, input[type="range"], input[type="radio"]') !== null)
  )
}

/** The keys that move focus between the panel's controls. */
const ARROWS = new Set(['ArrowLeft', 'ArrowRight', 'Home', 'End'])

/** The element the viewer takes focus on: its scroll element, else `root` itself. */
function viewerFocus(root: HTMLElement): HTMLElement {
  if (root.matches('[data-ink-scroll]')) return root
  return root.querySelector<HTMLElement>('[data-ink-scroll]') ?? root
}

/**
 * Gives `panel` the behaviour of a text selection menu over the viewer at `root` (the viewer's
 * root or its scroll element). It marks the panel `data-ink-selection-menu`, which the viewer's
 * selection tracking knows.
 *
 * A press in the panel neither collapses the selection nor takes focus from the text:
 * `mousedown` and `pointerdown` have their default prevented, except on a form control (input,
 * select, textarea, contenteditable), which needs its own presses to open, slide or take focus.
 * `touchstart` is left alone: cancelling it stops a tap's click, so the button would never act.
 *
 * While the panel is shown (connected and not `hidden`), Tab from the pages' text moves to the
 * panel's first tabbable element, and Shift+Tab from that element goes back to the viewer. Tab
 * from the viewer's toolbars, sidebars or a focused annotation moves on as usual. In the panel,
 * Left and Right move between its controls, wrapping, and Home and End go to the first and last;
 * text fields and dropdowns keep those keys and are skipped. Escape in the panel calls
 * `onEscape` (clear the selection there) and returns focus to the viewer. Returns a function
 * that removes the behaviour.
 */
export function bindSelectionMenu(
  root: HTMLElement,
  panel: HTMLElement,
  opts: { onEscape(): void }
): () => void {
  panel.setAttribute('data-ink-selection-menu', '')
  const doc = root.ownerDocument

  const keep = (e: Event): void => {
    if (!isFormControl(e.target)) e.preventDefault()
  }

  /** Tab from the viewer's text, ahead of the viewer's own Tab handling. */
  const onRootTab = (e: KeyboardEvent): void => {
    if (e.key !== 'Tab' || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return
    if (e.defaultPrevented || !panel.isConnected || panel.hidden) return
    const target = e.target
    // Only from the pages' text: the toolbars and sidebars around them, a focused annotation, and
    // a form field or link on a page keep their own Tab order.
    if (
      !(target instanceof Element) ||
      !viewerFocus(root).contains(target) ||
      isTextInput(target) ||
      target.closest('[data-annotation], [data-ink-form-layer], [data-ink-link-layer]')
    )
      return
    const first = tabbablesIn(panel)[0]
    if (!first) return
    e.preventDefault()
    first.focus({ preventScroll: true })
  }

  const onPanelKey = (e: KeyboardEvent): void => {
    if (e.defaultPrevented || e.isComposing) return
    if (e.key === 'Escape') {
      e.preventDefault()
      opts.onEscape()
      viewerFocus(root).focus({ preventScroll: true })
      return
    }
    if (e.altKey || e.ctrlKey || e.metaKey) return
    if (ARROWS.has(e.key)) {
      if (usesArrows(e.target)) return
      const items = tabbablesIn(panel).filter((el) => !usesArrows(el))
      if (items.length === 0) return
      const at = items.indexOf(doc.activeElement as HTMLElement)
      const n = items.length
      const next =
        e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? n - 1
            : e.key === 'ArrowRight'
              ? (at + 1) % n
              : at < 0
                ? n - 1
                : (at - 1 + n) % n
      e.preventDefault()
      items[next]!.focus()
      return
    }
    if (e.key !== 'Tab' || !e.shiftKey) return
    if (doc.activeElement !== tabbablesIn(panel)[0]) return
    e.preventDefault()
    viewerFocus(root).focus({ preventScroll: true })
  }

  panel.addEventListener('mousedown', keep)
  panel.addEventListener('pointerdown', keep)
  panel.addEventListener('keydown', onPanelKey)
  root.addEventListener('keydown', onRootTab, true)
  return () => {
    panel.removeEventListener('mousedown', keep)
    panel.removeEventListener('pointerdown', keep)
    panel.removeEventListener('keydown', onPanelKey)
    root.removeEventListener('keydown', onRootTab, true)
  }
}
