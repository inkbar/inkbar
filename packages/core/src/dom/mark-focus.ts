/*
 * The `markFocus` option. In `'tab'` mode (the default) every mark is a Tab stop of its own: the
 * overlay sets each annotation element's `tabIndex`, and the plugin marks are buttons. In
 * `'roving'` mode this controller makes the viewer's marks one Tab stop, the entry: one mark has
 * `tabIndex` 0 and the rest -1, and while there is an entry the scroll area is no stop either.
 *
 * The entry is, in turn: the mark that has focus; else the last mark that had focus, while it is
 * mounted on a page in view; else the first selected mark (an annotation in the store's
 * selection, or a record in its plugin's selection) mounted on a page in view; else the first
 * mounted mark on the pages in view; else none, and the scroll area is the stop again. Reading
 * order is `compareMarks`. The entry is chosen again, once per turn, whenever marks mount or
 * go, the pages in view change, or a selection changes, and it never moves while a mark has
 * focus.
 *
 * The browser's own Tab follows the DOM, where each page's links and fields come before its
 * marks, so the controller steers two hops itself: Tab from outside onto anything in the viewer
 * but the entry goes on to the entry, and Tab from a mark goes to the first field or link (else
 * out of the viewer), Shift+Tab out of the viewer.
 *
 * ArrowDown and ArrowUp on a mark go to the next and previous mark in reading order, across
 * annotations and plugin marks and across pages, without wrapping at the ends. A mark on a page
 * that isn't mounted is scrolled to and focused once it mounts.
 */
import {
  compareMarks,
  elementOf,
  listMarks,
  MARK_SELECTOR,
  refOf,
  type MarkRef,
} from './mark-list'

import type { PluginHost } from './plugins/host'
import type { Viewport } from './viewport'
import type { AnnotationStore } from '../model/annotations/store'
import type { InkDocument } from '../model/document'
import type { Readable } from '../model/readable'
import type { RecordBase } from '../model/records'

export type MarkFocus = 'tab' | 'roving'

export interface MarkFocusOptions {
  /** The scroll area the pages are in (`mountViewer`'s container). */
  container: HTMLElement
  viewport: Viewport
  document: InkDocument
  store: AnnotationStore
  plugins?: PluginHost | undefined
  mode: Readable<MarkFocus>
  /** The fields and links Tab stops at on the mounted pages, in Tab order. */
  fieldStops(): HTMLElement[]
  /** Where Tab (`back`: Shift+Tab) leaves the viewer to, if anywhere. */
  outside(back: boolean): HTMLElement | undefined
}

export interface MarkFocusController {
  /** The one mark with tabIndex 0, or undefined (then the scroll area is the stop). */
  entry(): HTMLElement | undefined
  destroy(): void
}

/** The plugin marks: buttons, so Tab stops by default once their `tabindex` goes. */
const PLUGIN_MARKS = '.ink-plugin-layer > button[data-records][data-record]'

/** A key for a mark's ref, the same for the ref and its element. */
const keyOf = (ref: { kind: string; id: string; key?: string }): string =>
  ref.kind === 'annotation' ? `a ${ref.id}` : `r ${ref.key} ${ref.id}`

/** How long an arrow key waits for the next mark's page to mount before giving up. */
const MOUNT_WAIT_MS = 1000

export function createMarkFocus(opts: MarkFocusOptions): MarkFocusController {
  const { container: el, viewport, document: doc, store, plugins } = opts
  /** The container's own `tabindex`, put back whenever there is no entry. */
  const original = el.getAttribute('tabindex')
  let entry: HTMLElement | undefined
  /** The last mark that had focus. */
  let last: HTMLElement | undefined
  /** Whether the indexes are this controller's now: the mode is `'roving'`. */
  let owning = false
  let queued = false
  let destroyed = false

  const roving = (): boolean => !destroyed && opts.mode.get() === 'roving'
  const isMark = (e: unknown): e is HTMLElement =>
    e instanceof HTMLElement && el.contains(e) && e.matches(MARK_SELECTOR)
  const focused = (): Element | null => {
    const root = el.getRootNode()
    return root instanceof Document || root instanceof ShadowRoot
      ? root.activeElement
      : null
  }
  const pageOf = (mark: Element): number =>
    Number(mark.closest<HTMLElement>('[data-page]')?.dataset.page)

  function restoreContainer(): void {
    if (original === null) el.removeAttribute('tabindex')
    else if (el.getAttribute('tabindex') !== original)
      el.setAttribute('tabindex', original)
  }

  /** The ref of a mounted mark on `page`, with its rect from the store or its registration. */
  function mountedRef(mark: Element, page: number): MarkRef | undefined {
    const ref = refOf(mark)
    if (ref?.kind === 'annotation') {
      const a = store.get(ref.id)
      return a && { ...ref, page, rect: a.rect }
    }
    if (!ref || !plugins) return undefined
    const record = plugins.records<RecordBase & { page: number }>(ref.key).find(ref.id)
    const reg = record && plugins.marks.resolve(ref.key, record)
    return reg && { ...ref, page, rect: reg.rect(record) }
  }

  /** The entry by the rules above, among the marks mounted now. */
  function choose(): HTMLElement | undefined {
    const active = focused()
    if (isMark(active)) return active
    const inView = new Set(viewport.visible.get())
    if (last && last.isConnected && isMark(last) && inView.has(pageOf(last))) return last
    // Only the marks mounted on the pages in view, placed as `listMarks` places them: this
    // runs on every change to the scroll area, so it never reads the whole document.
    const mounted = new Map<string, HTMLElement>()
    const shown: MarkRef[] = []
    for (const mark of el.querySelectorAll<HTMLElement>(MARK_SELECTOR)) {
      const page = pageOf(mark)
      if (!inView.has(page)) continue
      const ref = mountedRef(mark, page)
      if (!ref) continue
      mounted.set(keyOf(ref), mark)
      shown.push(ref)
    }
    if (shown.length === 0) return undefined
    shown.sort(compareMarks)
    const selected = new Set(
      store.selection.get().map((id) => keyOf({ kind: 'annotation', id }))
    )
    for (const key of plugins?.marks.keys() ?? []) {
      const id = plugins!.selection(key).selected.get()
      if (id !== null) selected.add(keyOf({ kind: 'record', key, id }))
    }
    const pick = shown.find((ref) => selected.has(keyOf(ref))) ?? shown[0]
    return pick && mounted.get(keyOf(pick))
  }

  /** Gives the entry `tabIndex` 0 and every other mark -1. */
  function apply(): void {
    queued = false
    if (!roving()) return
    entry = choose()
    for (const mark of el.querySelectorAll<HTMLElement>(MARK_SELECTOR)) {
      // The attribute, not `tabIndex`: an annotation element without one reads -1 but cannot
      // take focus from script, which arrow keys and focus handoffs need.
      const index = mark === entry ? '0' : '-1'
      if (mark.getAttribute('tabindex') !== index) mark.setAttribute('tabindex', index)
    }
    if (!entry) restoreContainer()
    else if (el.getAttribute('tabindex') !== '-1') el.tabIndex = -1
  }

  const schedule = (): void => {
    if (queued || !roving()) return
    queued = true
    queueMicrotask(apply)
  }

  const Observer = el.ownerDocument.defaultView?.MutationObserver
  const observer = Observer && new Observer(schedule)

  /** Takes the indexes over: `'roving'` began. */
  function own(): void {
    owning = true
    observer?.observe(el, { childList: true, subtree: true })
    apply()
  }

  /**
   * Gives the indexes back: the plugin marks are buttons again, the container has its own. The
   * overlay re-applies its annotations' indexes when the mode changes.
   */
  function release(): void {
    owning = false
    queued = false
    entry = undefined
    cancelWait()
    observer?.disconnect()
    for (const mark of el.querySelectorAll(PLUGIN_MARKS)) mark.removeAttribute('tabindex')
    restoreContainer()
  }

  /** The arrow key's wait for a mark to mount, if one is pending. */
  let mountWait: (() => void) | undefined
  const cancelWait = (): void => mountWait?.()

  /** Scrolls to `ref` and focuses its mark once it mounts, within `MOUNT_WAIT_MS`. */
  function awaitMark(ref: MarkRef): void {
    viewport.scrollToRect(ref.page, ref.rect)
    const now = elementOf(el, ref)
    if (now) {
      now.focus({ preventScroll: true })
      return
    }
    const done = (): void => {
      watcher?.disconnect()
      clearTimeout(timer)
      if (mountWait === done) mountWait = undefined
    }
    const watcher =
      Observer &&
      new Observer(() => {
        const mark = elementOf(el, ref)
        if (!mark) return
        done()
        mark.focus({ preventScroll: true })
      })
    watcher?.observe(el, { childList: true, subtree: true })
    const timer = setTimeout(done, MOUNT_WAIT_MS)
    mountWait = done
  }

  /**
   * ArrowDown and ArrowUp, no modifiers, on a mark (not in its free text editor): the next or
   * previous mark in reading order. A mark the list lacks (the overlay may draw one `listMarks`
   * leaves out) is placed by its own page and rect, and a listed mark with no element on a
   * mounted page is passed over, so neither strands the user.
   */
  const onArrow = (e: KeyboardEvent): void => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    if (e.shiftKey || e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return
    const target = e.target
    if (!roving() || !isMark(target)) return
    if (target.closest('[contenteditable], [data-ink-editor]')) return
    e.preventDefault()
    const here = mountedRef(target, pageOf(target))
    if (!here) return
    const list = listMarks({ store, document: doc, plugins })
    const key = keyOf(here)
    let at = list.findIndex((ref) => keyOf(ref) === key)
    const down = e.key === 'ArrowDown'
    // Not listed: start from where it would sit.
    if (at < 0) {
      const after = list.findIndex((ref) => compareMarks(ref, here) > 0)
      at = (after < 0 ? list.length : after) - (down ? 1 : 0)
    }
    for (let i = at + (down ? 1 : -1); i >= 0 && i < list.length; i += down ? 1 : -1) {
      const ref = list[i]!
      const mark = elementOf(el, ref)
      if (mark) {
        viewport.scrollToRect(ref.page, ref.rect)
        mark.focus({ preventScroll: true })
        return
      }
      if (viewport.hostFor(ref.page)) continue
      awaitMark(ref)
      return
    }
  }

  /**
   * The Tab key pressed now, and whether with Shift: set on its keydown, wherever focus is, and
   * cleared once the browser has moved focus for it, as the engine's own tracking does.
   */
  let tabbing: { back: boolean } | undefined
  /** Any key also ends a pending arrow key's wait: the user has moved on. */
  const onTabKey = (e: KeyboardEvent): void => {
    cancelWait()
    if (e.key !== 'Tab') return
    const press = { back: e.shiftKey }
    tabbing = press
    setTimeout(() => {
      if (tabbing === press) tabbing = undefined
    })
  }

  /** Tab from a mark: on to the first field or link, else out; Shift+Tab out. */
  const onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented)
      return
    if (!roving() || !isMark(e.target)) return
    const to = e.shiftKey
      ? opts.outside(true)
      : (opts.fieldStops()[0] ?? opts.outside(false))
    // Nowhere to go: the browser's Tab leaves the page, as it would from the last stop.
    if (!to) return
    e.preventDefault()
    to.focus()
  }

  /** A focus change anywhere ends a pending arrow key's wait. */
  const onAnyFocus = (): void => cancelWait()

  const onFocusIn = (e: FocusEvent): void => {
    if (!roving()) return
    const target = e.target
    const from = e.relatedTarget
    // Tab from before the viewer lands on its first stop in DOM order: go on to the entry.
    if (
      tabbing &&
      !tabbing.back &&
      entry &&
      target !== entry &&
      entry.isConnected &&
      !(from instanceof Node && el.contains(from))
    ) {
      entry.focus()
      return
    }
    if (isMark(target)) last = target
    schedule()
  }

  const stopMode = opts.mode.subscribe((mode) => {
    if (destroyed) return
    if (mode === 'roving' && !owning) own()
    else if (mode !== 'roving' && owning) release()
  })
  const stopVisible = viewport.visible.subscribe(schedule)
  const stopSelection = store.selection.subscribe(schedule)
  /** One subscription per records key with marks, renewed as marks calls come and go. */
  let stopRecords: (() => void)[] = []
  const followRecords = (): void => {
    for (const stop of stopRecords) stop()
    stopRecords = (plugins?.marks.keys() ?? []).map((key) =>
      plugins!.selection(key).selected.subscribe(schedule)
    )
    schedule()
  }
  const stopWatch = plugins?.marks.watch(followRecords)
  followRecords()
  el.addEventListener('keydown', onKey)
  el.addEventListener('keydown', onArrow)
  el.addEventListener('focusin', onFocusIn)
  el.addEventListener('focusout', schedule)
  el.ownerDocument.addEventListener('keydown', onTabKey, true)
  el.ownerDocument.addEventListener('focusin', onAnyFocus, true)
  if (opts.mode.get() === 'roving') own()

  return {
    entry: () => (roving() ? entry : undefined),
    destroy() {
      if (destroyed) return
      if (owning) release()
      destroyed = true
      stopMode()
      stopVisible()
      stopSelection()
      for (const stop of stopRecords) stop()
      stopWatch?.()
      cancelWait()
      el.removeEventListener('keydown', onKey)
      el.removeEventListener('keydown', onArrow)
      el.removeEventListener('focusin', onFocusIn)
      el.removeEventListener('focusout', schedule)
      el.ownerDocument.removeEventListener('keydown', onTabKey, true)
      el.ownerDocument.removeEventListener('focusin', onAnyFocus, true)
    },
  }
}
