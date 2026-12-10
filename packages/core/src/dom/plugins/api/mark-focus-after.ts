/*
 * Where focus goes when an action removes a plugin mark: the next of the same `marks()` call's
 * marks, else the previous one, else the scroll area. The order is read before the action, while
 * the mark is still there to count from; the card and a host-rendered mark's inline actions both
 * use it.
 */

/**
 * Reads where focus would go if `from` goes: the marks after it in `marks`, then those before it
 * nearest first, then the scroll area it is in. Returns the function that focuses the first of
 * them still connected, called once the action has run.
 */
export function focusAfterRemoval(marks: HTMLElement[], from: HTMLElement): () => void {
  const i = marks.indexOf(from)
  const after = i < 0 ? [] : [...marks.slice(i + 1), ...marks.slice(0, i).reverse()]
  const scroll = from.closest<HTMLElement>('[data-ink-scroll]')
  return () => {
    ;[...after, scroll].find((m) => m?.isConnected)?.focus({ preventScroll: true })
  }
}
