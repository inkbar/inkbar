import { readonly, writable, type Readable } from '../model/readable'

import { getSelectionQuads, selectionLayerRanges, type SelectionQuads } from './selection'
import { rangeRects } from './selection-drag'

import type { PageTransform } from './transform'

/** The settled text selection in one viewer. */
export interface TextSelection {
  /** One entry per page the selection touches, in page order. */
  pages: SelectionQuads[]
  /** All pages' text, joined with '\n'. */
  text: string
  /**
   * The selection's bounding box in viewport (client) CSS pixels when it settled. It goes stale
   * on scroll and zoom.
   */
  rect: { left: number; top: number; width: number; height: number }
  /** Settled from a touch or pen selection, where the system's own menu sits above it. */
  touch: boolean
}

/** How long a touch or pen selection must go without changing before it settles, in ms. */
export const TOUCH_SETTLE_MS = 300

export interface TextSelectionTracker {
  readonly state: Readable<TextSelection | null>
  /**
   * Re-reads the live selection now (tool switch, page unmount). While a menu press holds the
   * value it keeps it, unless `enabled` has turned false: then it publishes null.
   */
  refresh(): void
  /** Publishes null and removes this root's DOM ranges. */
  clear(): void
  destroy(): void
}

export interface TrackTextSelectionOptions {
  root: HTMLElement
  pageFor: (host: HTMLElement) => { page: number; transform: PageTransform } | undefined
  /** False suppresses publishing (wrong tool, paused editing): state is null. */
  enabled: () => boolean
}

const MENU = '[data-ink-selection-menu]'

/**
 * Follows the DOM selection in `root`'s text layers and publishes it once it settles: on release
 * of a press in `root`, and on each `selectionchange` while no pointer is pressed. After a touch
 * or pen press it waits for `TOUCH_SETTLE_MS` without a change, or for `touchend`. A collapse, or
 * a selection with no text in `root`, publishes null at once. A press inside a selection menu
 * holds the value until that press's click has run.
 */
export function trackTextSelection(
  opts: TrackTextSelectionOptions
): TextSelectionTracker {
  const { root, pageFor, enabled } = opts
  const doc = root.ownerDocument
  const win = doc.defaultView ?? window
  const state = writable<TextSelection | null>(null)
  /** The pointer pressed in `root`, until its release. */
  let pressed: { touch: boolean } | undefined
  /** The last press in `root` was touch or pen. */
  let touch = false
  /** A press in a selection menu is under way. */
  let holding = false
  /** The pointer of that press, so another pointer's cancel does not end the hold. */
  let holdPointer: number | undefined
  let quietTimer: ReturnType<typeof setTimeout> | undefined
  let holdTimer: ReturnType<typeof setTimeout> | undefined

  const stopQuiet = (): void => {
    clearTimeout(quietTimer)
    quietTimer = undefined
  }

  const read = (): TextSelection | null => {
    if (!enabled()) return null
    const pages = getSelectionQuads(root, pageFor)
    if (pages.length === 0) return null
    return {
      pages,
      text: pages.map((p) => p.text).join('\n'),
      rect: clientRect(root, pageFor),
      touch,
    }
  }

  const publish = (next: TextSelection | null): void => {
    const prev = state.get()
    if (next && prev && samePages(next, prev)) return
    state.set(next)
  }

  const settle = (): void => {
    if (holding) return
    stopQuiet()
    publish(read())
  }

  const onSelectionChange = (): void => {
    if (holding) return
    const next = read()
    if (!next) {
      stopQuiet()
      publish(null)
    } else if (pressed ? pressed.touch : touch) {
      stopQuiet()
      quietTimer = setTimeout(settle, TOUCH_SETTLE_MS)
    } else if (!pressed) {
      publish(next)
    }
  }

  const onRootDown = (e: PointerEvent): void => {
    touch = e.pointerType === 'touch' || e.pointerType === 'pen'
    pressed = { touch }
  }

  const releaseHold = (): void => {
    clearTimeout(holdTimer)
    holdTimer = undefined
    if (!holding) return
    holding = false
    holdPointer = undefined
    settle()
  }

  const onDocDown = (e: PointerEvent): void => {
    if (!(e.target instanceof Element) || !e.target.closest(MENU)) {
      // A press elsewhere means the menu press's click is not coming.
      releaseHold()
      return
    }
    holding = true
    holdPointer = e.pointerId
    stopQuiet()
    clearTimeout(holdTimer)
  }

  const onUp = (e: PointerEvent): void => {
    if (!pressed) return
    pressed = undefined
    if (e.type === 'pointercancel' && touch) {
      // The browser took over the touch (a selection or a scroll): wait for it to go quiet.
      stopQuiet()
      quietTimer = setTimeout(settle, TOUCH_SETTLE_MS)
    } else {
      settle()
    }
  }

  const onCancel = (e: PointerEvent): void => {
    onUp(e)
    if (e.pointerId === holdPointer) releaseHold()
  }

  const onClick = (): void => {
    if (!holding) return
    clearTimeout(holdTimer)
    holdTimer = setTimeout(releaseHold, 0)
  }

  const onTouchEnd = (): void => {
    if (touch && !pressed) settle()
  }

  root.addEventListener('pointerdown', onRootDown)
  doc.addEventListener('pointerdown', onDocDown, true)
  doc.addEventListener('pointerup', onUp)
  doc.addEventListener('pointercancel', onCancel)
  doc.addEventListener('click', onClick)
  doc.addEventListener('touchend', onTouchEnd)
  doc.addEventListener('selectionchange', onSelectionChange)

  return {
    state: readonly(state),
    refresh() {
      if (holding) {
        // A held value stays for the menu's click, unless publishing stopped meanwhile.
        if (!enabled()) publish(null)
        return
      }
      stopQuiet()
      publish(read())
    },
    clear() {
      stopQuiet()
      state.set(null)
      const sel = win.getSelection()
      if (!sel) return
      const layers = [...root.querySelectorAll('[data-ink-text-layer]')]
      if (root.matches('[data-ink-text-layer]')) layers.push(root)
      for (let i = sel.rangeCount - 1; i >= 0; i--) {
        const range = sel.getRangeAt(i)
        if (layers.some((l) => range.intersectsNode(l))) sel.removeRange(range)
      }
    },
    destroy() {
      stopQuiet()
      clearTimeout(holdTimer)
      root.removeEventListener('pointerdown', onRootDown)
      doc.removeEventListener('pointerdown', onDocDown, true)
      doc.removeEventListener('pointerup', onUp)
      doc.removeEventListener('pointercancel', onCancel)
      doc.removeEventListener('click', onClick)
      doc.removeEventListener('touchend', onTouchEnd)
      doc.removeEventListener('selectionchange', onSelectionChange)
    },
  }
}

/** The union of the selection's client rects inside `root`'s text layers, as a plain object. */
function clientRect(
  root: HTMLElement,
  pageFor: TrackTextSelectionOptions['pageFor']
): TextSelection['rect'] {
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  for (const { host, layer, range } of selectionLayerRanges(root)) {
    if (!pageFor(host)) continue
    for (const r of rangeRects(range, layer)) {
      if (r.width === 0 || r.height === 0) continue
      left = Math.min(left, r.left)
      top = Math.min(top, r.top)
      right = Math.max(right, r.right)
      bottom = Math.max(bottom, r.bottom)
    }
  }
  if (left > right) return { left: 0, top: 0, width: 0, height: 0 }
  return { left, top, width: right - left, height: bottom - top }
}

/** Same pages, quads and text; the rect is left out, as scrolling alone changes it. */
function samePages(a: TextSelection, b: TextSelection): boolean {
  return a.text === b.text && JSON.stringify(a.pages) === JSON.stringify(b.pages)
}
