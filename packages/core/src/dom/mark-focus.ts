/*
 * The `markFocus` option. In `'tab'` mode (the default) every mark is a Tab stop of its own: the
 * overlay sets each annotation element's `tabIndex`, and the plugin marks are buttons. In
 * `'roving'` mode this controller makes the viewer's marks one Tab stop, the entry: one mark has
 * `tabIndex` 0 and the rest -1, and while there is an entry the scroll area is no stop either.
 *
 * The entry is, in turn: the mark that has focus; else the last mark that had focus, while it is
 * in view; else the first selected mark (an annotation in the store's selection, or a record in
 * its plugin's selection) in view; else the first mark in view; else none, and the scroll area
 * is the stop again. The marks in view are those some of whose box shows in the scroll area;
 * when none does (a page taller than the view, its marks all above or below it), every mark
 * mounted on the pages in view. Reading order is `compareMarks`. The entry is chosen again, once
 * per turn, whenever marks mount or go, the view scrolls, or a selection changes, and it never
 * moves while a mark has focus.
 *
 * The browser's own Tab follows the DOM, where each page's links and fields come before its
 * marks, so the controller steers two hops itself: Tab from outside onto anything in the viewer
 * but the entry goes on to the entry, and Tab from a mark goes to the first field or link (else
 * out of the viewer), Shift+Tab out of the viewer. Shift+Tab from outside onto a mark goes on to
 * the last field or link, if any, where it went before marks were one stop.
 *
 * ArrowDown and ArrowUp on a mark go to the next and previous mark in reading order, across
 * annotations and plugin marks and across pages, without wrapping at the ends. A mark on a page
 * that isn't mounted is scrolled to and focused once it mounts.
 *
 * A mark the host renders is a container for the host's content, and focus anywhere in it
 * counts as focus on the mark. Tab on the container goes to its first tabbable control, if it has
 * any, and on through them as the browser's Tab does; Tab with no shown control after it (on
 * the last, or on a container with none) is steered as Tab from a mark is. Shift+Tab within it is
 * the browser's, and from the container is steered as from a mark. Arrow keys the host's content
 * leaves unhandled (not `defaultPrevented`) move between marks as from the container, except in a
 * control that takes arrows itself (a field, a list, a slider). Keys from inside a host-rendered
 * mark are decided on the document, once the host's own handlers (a React root above the
 * viewer's, say) have run.
 *
 * Focus stays in the viewer when the focused mark goes. Removed from a page still mounted (a
 * Delete, or a plugin removing its record), focus goes to the next mark in reading order among
 * the marks in view, else the previous one, else the scroll area; gone with its page (the view
 * moved), to the new entry, else the scroll area. Neither scrolls the view. A viewport key on a
 * mark (PageDown, Home, a zoom) that leaves it out of sight hands focus on the same way, to the
 * new entry, else the scroll area, so the next arrow key does not pull the view back. An inline
 * action that removes a host-rendered mark with focus in it is handed on the same way.
 *
 * `'none'` mode is `'roving'` with no entry: every mark has `tabIndex` -1 and the scroll area
 * stays the stop, so Tab never lands on a mark. A press on a mark, or the host's own code,
 * still focuses one, and from there the arrow keys, Tab and the handing on of focus work as in
 * `'roving'` mode.
 */
import { HOST_WIDGETS } from './host-widgets'
import {
  compareMarks,
  elementOf,
  listMarks,
  MARK_SELECTOR,
  refOf,
  type MarkRef,
} from './mark-list'
import { VIEWPORT_KEYS } from './viewport-keys'

import type { PluginHost } from './plugins/host'
import type { Viewport } from './viewport'
import type { AnnotationStore } from '../model/annotations/store'
import type { InkDocument } from '../model/document'
import type { Readable } from '../model/readable'
import type { RecordBase } from '../model/records'

/**
 * How Tab reaches the marks. `'tab'`: each mark is a stop. `'roving'`: the marks are one stop
 * together. `'none'`: no mark is a stop, and a press or the host's own code puts focus on one.
 */
export type MarkFocus = 'tab' | 'roving' | 'none'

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
  /**
   * Takes the entry out of Tab order for the Tab key pressed now, so the browser's own Tab
   * passes the marks by, and puts it back once that key is done.
   */
  passOver(): void
  destroy(): void
}

/** The plugin marks: buttons, so Tab stops by default once their `tabindex` goes. */
const PLUGIN_MARKS = '.ink-plugin-layer > button[data-records][data-record]'

/** The host-rendered marks: containers, which Tab stops at only with `tabindex` 0. */
const CUSTOM_MARKS = '.ink-plugin-layer > [data-custom][data-records][data-record]'

/** What can take focus in a host-rendered mark; Tab stops at those with `tabIndex` 0 or more. */
const FOCUSABLE = [
  'a[href]',
  'area[href]',
  'button',
  'input',
  'select',
  'textarea',
  'iframe',
  'summary',
  '[tabindex]',
  '[contenteditable]',
].join(', ')

/** The element a key went to, from the document too, through any shadow root. */
const targetOf = (e: Event): EventTarget | null => e.composedPath()[0] ?? e.target

/** Whether `el` is drawn: not `display: none`, itself or through an ancestor (`hidden`, `v-show`). */
const rendered = (el: HTMLElement): boolean =>
  typeof el.checkVisibility === 'function'
    ? el.checkVisibility()
    : el.getClientRects().length > 0

/**
 * Whether Tab (`back`: Shift+Tab) from `target`, in the host-rendered `mark`, stays among the
 * mark's controls, for the browser to move: forward while a shown control, read now, follows
 * `target` in the document; back from anywhere but the mark.
 */
function staysInside(mark: HTMLElement, target: Element, back: boolean): boolean {
  if (back) return target !== mark
  return [...mark.querySelectorAll<HTMLElement>(FOCUSABLE)].some(
    (c) =>
      c.tabIndex >= 0 &&
      !c.matches(':disabled') &&
      target.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING &&
      rendered(c)
  )
}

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
  /** Whether the indexes are this controller's now: the mode is `'roving'` or `'none'`. */
  let owning = false
  let queued = false
  let destroyed = false
  /** Set while the Tab key pressed now passes the marks by (`passOver`). */
  let passing = false

  /** Whether this controller runs the marks: every mode but `'tab'`. */
  const roving = (): boolean => !destroyed && opts.mode.get() !== 'tab'
  /** Whether the marks have a Tab stop, the entry: not in `'none'` mode. */
  const stops = (): boolean => opts.mode.get() === 'roving'
  const isMark = (e: unknown): e is HTMLElement =>
    e instanceof HTMLElement && el.contains(e) && e.matches(MARK_SELECTOR)
  /**
   * The mark `e` is, or the host-rendered mark it is in, if any: focus in a host's content
   * counts as on its mark. An annotation's own parts (its free text editor) don't.
   */
  const markOf = (e: unknown): HTMLElement | undefined => {
    if (!(e instanceof Element)) return undefined
    const mark = e.closest(MARK_SELECTOR)
    if (!isMark(mark)) return undefined
    return mark === e || mark.hasAttribute('data-custom') ? mark : undefined
  }
  const focused = (): Element | null => {
    const root = el.getRootNode()
    return root instanceof Document || root instanceof ShadowRoot
      ? root.activeElement
      : null
  }
  const pageOf = (mark: Element): number =>
    Number(mark.closest<HTMLElement>('[data-page]')?.dataset.page)

  function restoreContainer(): void {
    // A container focused by a handoff keeps the index that let it take focus.
    if (original === null) {
      if (focused() !== el) el.removeAttribute('tabindex')
    } else if (el.getAttribute('tabindex') !== original)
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

  /** Whether some of `mark`'s box shows in the scroll area, whose box is `view`. */
  const inSight = (mark: Element, view: DOMRect): boolean => {
    const r = mark.getBoundingClientRect()
    return (
      r.bottom > view.top &&
      r.top < view.bottom &&
      r.right > view.left &&
      r.left < view.right
    )
  }

  /**
   * The marks in view, as the header has them, in reading order and placed as `listMarks`
   * places them: this runs on every scroll, so it reads only the marks mounted on the pages in
   * view, never the whole document.
   */
  function marksInView(): { ref: MarkRef; mark: HTMLElement }[] {
    const inView = new Set(viewport.visible.get())
    const shown: { ref: MarkRef; mark: HTMLElement }[] = []
    for (const mark of el.querySelectorAll<HTMLElement>(MARK_SELECTOR)) {
      const page = pageOf(mark)
      if (!inView.has(page)) continue
      const ref = mountedRef(mark, page)
      if (ref) shown.push({ ref, mark })
    }
    // Focus moved without a scroll: a mark out of sight would take it, ring and all, where the
    // user cannot see it.
    const view = el.getBoundingClientRect()
    const sighted = shown.filter(({ mark }) => inSight(mark, view))
    return (sighted.length > 0 ? sighted : shown).sort((a, b) =>
      compareMarks(a.ref, b.ref)
    )
  }

  /** The entry by the rules above, among the marks mounted now. */
  function choose(): HTMLElement | undefined {
    return markOf(focused()) ?? pick(marksInView())
  }

  /** The entry by the rules above but the first, among `shown`. */
  function pick(shown: { ref: MarkRef; mark: HTMLElement }[]): HTMLElement | undefined {
    if (last && shown.some(({ mark }) => mark === last)) return last
    if (shown.length === 0) return undefined
    const selected = new Set(
      store.selection.get().map((id) => keyOf({ kind: 'annotation', id }))
    )
    for (const key of plugins?.marks.keys() ?? []) {
      const id = plugins!.selection(key).selected.get()
      if (id !== null) selected.add(keyOf({ kind: 'record', key, id }))
    }
    return (shown.find(({ ref }) => selected.has(keyOf(ref))) ?? shown[0])?.mark
  }

  /** The mark that has focus and its ref, kept up to date until focus moves elsewhere. */
  let held: { mark: HTMLElement; ref: MarkRef } | undefined
  const hold = (mark: HTMLElement): void => {
    const ref = mountedRef(mark, pageOf(mark))
    held = ref ? { mark, ref } : undefined
  }

  /**
   * Focuses `mark` without scrolling. A mark mounted this turn has no `tabindex` yet, until the
   * queued apply, and an annotation element without one cannot take focus from script.
   */
  function focusMark(mark: HTMLElement): void {
    if (!mark.hasAttribute('tabindex')) mark.setAttribute('tabindex', '-1')
    mark.focus({ preventScroll: true })
  }

  /** Focuses the scroll area, which takes focus from script even with no `tabindex` of its own. */
  function focusContainer(): void {
    if (!el.hasAttribute('tabindex')) el.tabIndex = -1
    el.focus({ preventScroll: true })
  }

  /**
   * When the focused mark has left the DOM and taken focus with it, focus goes on as the header
   * says. Not while an arrow key waits for its mark: moving the view to that mark often unmounts
   * this one's page, and the arrow key places focus itself.
   */
  function handOff(): void {
    if (!held || held.mark.isConnected || mountWait || !roving()) return
    const { ref } = held
    held = undefined
    const active = el.ownerDocument.activeElement
    if (active && active !== el.ownerDocument.body) return
    let to: HTMLElement | undefined
    if (viewport.hostFor(ref.page)) {
      // A page drawn again puts the same mark back: keep focus on it.
      to = elementOf(el, ref)
      if (!to) {
        const shown = marksInView()
        to =
          shown.find((m) => compareMarks(m.ref, ref) > 0)?.mark ??
          shown.filter((m) => compareMarks(m.ref, ref) < 0).at(-1)?.mark
      }
    } else to = choose()
    if (to) focusMark(to)
    if (!to || focused() !== to) focusContainer()
  }

  const onMutation = (): void => {
    handOff()
    schedule()
  }

  /** Gives the entry `tabIndex` 0 and every other mark -1. */
  function apply(): void {
    queued = false
    if (!roving()) return
    entry = stops() ? choose() : undefined
    for (const mark of el.querySelectorAll<HTMLElement>(MARK_SELECTOR)) {
      // The attribute, not `tabIndex`: an annotation element without one reads -1 but cannot
      // take focus from script, which arrow keys and focus handoffs need.
      const index = mark === entry && !passing ? '0' : '-1'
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
  const observer = Observer && new Observer(onMutation)

  /** Takes the indexes over: `'roving'` or `'none'` began. */
  function own(): void {
    owning = true
    observer?.observe(el, { childList: true, subtree: true })
    apply()
  }

  /**
   * Gives the indexes back: the plugin marks are buttons again, host-rendered ones stops of
   * their own, the container has its own. The overlay re-applies its annotations' indexes when
   * the mode changes.
   */
  function release(): void {
    owning = false
    queued = false
    entry = undefined
    held = undefined
    cancelWait()
    observer?.disconnect()
    for (const mark of el.querySelectorAll(PLUGIN_MARKS)) mark.removeAttribute('tabindex')
    for (const mark of el.querySelectorAll(CUSTOM_MARKS))
      mark.setAttribute('tabindex', '0')
    restoreContainer()
  }

  /** The arrow key's wait for a mark to mount, if one is pending. */
  let mountWait: (() => void) | undefined
  /** Ends a pending wait; focus lost meanwhile is handed on as usual. */
  const cancelWait = (): void => {
    if (!mountWait) return
    mountWait()
    handOff()
  }

  /** Scrolls to `ref` and focuses its mark once it mounts, within `MOUNT_WAIT_MS`. */
  function awaitMark(ref: MarkRef): void {
    viewport.scrollToRect(ref.page, ref.rect)
    const now = elementOf(el, ref)
    if (now) {
      focusMark(now)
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
        focusMark(mark)
      })
    watcher?.observe(el, { childList: true, subtree: true })
    const timer = setTimeout(cancelWait, MOUNT_WAIT_MS)
    mountWait = done
  }

  /**
   * ArrowDown and ArrowUp, no modifiers, on a mark or in a host-rendered one (not in an
   * editor): the next or previous mark in reading order. A mark the list lacks (the overlay may
   * draw one `listMarks` leaves out) is placed by its own page and rect, and a listed mark with
   * no element on a mounted page is passed over, so neither strands the user.
   */
  const onArrow = (e: KeyboardEvent): void => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    if (e.shiftKey || e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return
    const from = targetOf(e) as Element
    const target = markOf(from)
    if (!roving() || !target) return
    if (from.closest('[contenteditable], [data-ink-editor]')) return
    const own = target.hasAttribute('data-custom') && from.closest(HOST_WIDGETS)
    if (own && target.contains(own)) return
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
        focusMark(mark)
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
  let tabbing: { back: boolean; top: number; left: number } | undefined
  /**
   * Any key also ends a pending arrow key's wait: the user has moved on. And a key on a mark
   * brings its ref up to date first, so a mark moved by the arrow keys and then deleted hands
   * focus on from where it now is.
   */
  const onTabKey = (e: KeyboardEvent): void => {
    cancelWait()
    if (held && markOf(e.target) === held.mark) hold(held.mark)
    if (e.key !== 'Tab') return
    // Where the view was: the browser scrolls to the stop it Tabs onto, which the steer undoes.
    const press = { back: e.shiftKey, top: el.scrollTop, left: el.scrollLeft }
    tabbing = press
    setTimeout(() => {
      if (tabbing === press) tabbing = undefined
    })
  }

  /**
   * Tab from a mark: on to the first field or link, else out; Shift+Tab out. In a host-rendered
   * mark, the browser's Tab moves among its controls first.
   */
  const onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented)
      return
    const from = targetOf(e) as Element
    const mark = markOf(from)
    if (!roving() || !mark) return
    if (mark.hasAttribute('data-custom') && staysInside(mark, from, e.shiftKey)) return
    const to = e.shiftKey
      ? opts.outside(true)
      : (opts.fieldStops()[0] ?? opts.outside(false))
    // Nowhere to go: the browser's Tab leaves the page, as it would from the last stop.
    if (!to) return
    e.preventDefault()
    to.focus()
  }

  /**
   * A viewport key the viewer handled on the focused mark or in it: out of sight now, it hands
   * focus to the new entry, else the scroll area, without scrolling. On the document, so that it
   * runs after the viewer's own listeners, and from the composed path, which a shadow root hides
   * from the target there.
   */
  const onViewKey = (e: KeyboardEvent): void => {
    if (!e.defaultPrevented || !VIEWPORT_KEYS.has(e.key)) return
    const mark = markOf(e.composedPath()[0])
    if (!roving() || !mark || !mark.contains(focused())) return
    if (inSight(mark, el.getBoundingClientRect())) return
    const to = pick(marksInView().filter((m) => m.mark !== mark))
    if (to) focusMark(to)
    if (!to || focused() !== to) focusContainer()
  }

  /** Whether `e` came from in a host-rendered mark, whose keys are decided on the document. */
  const fromHost = (e: Event): boolean =>
    markOf(targetOf(e))?.hasAttribute('data-custom') === true
  /** Keys from the marks the viewer draws, on the scroll area. */
  const onMarkKey = (e: KeyboardEvent): void => {
    if (fromHost(e)) return
    onKey(e)
    onArrow(e)
  }
  /** Keys from host-rendered marks, after every handler between them and the document. */
  const onHostKey = (e: KeyboardEvent): void => {
    if (!fromHost(e)) return
    onKey(e)
    onArrow(e)
  }

  /** A focus change anywhere ends a pending arrow key's wait, and focus on a mark is held. */
  const onAnyFocus = (e: FocusEvent): void => {
    cancelWait()
    const mark = markOf(e.target)
    if (mark && roving()) hold(mark)
    else held = undefined
  }

  /**
   * Focus leaving the held mark while it stays in the DOM was the user's own move (a press on
   * something that takes no focus leaves it on the body with no focusin): nothing to hand on
   * when the mark goes later. Chrome blurs a mark as it is removed, while it is still in the
   * DOM, so the check waits until the end of the turn, when a removed mark is out of it. A mark
   * that has focus again by then was only moved (the overlay puts a page's marks in order again)
   * and stays held. Focus moving within a host-rendered mark stays on it.
   */
  const onFocusOut = (e: FocusEvent): void => {
    const mark = held?.mark
    if (mark && markOf(e.target) === mark)
      queueMicrotask(() => {
        if (held?.mark === mark && mark.isConnected && !mark.contains(focused()))
          held = undefined
      })
    schedule()
  }

  const onFocusIn = (e: FocusEvent): void => {
    if (!roving()) return
    const target = e.target
    const from = e.relatedTarget
    const outside = !(from instanceof Node && el.contains(from))
    // Tab from before the viewer lands on its first stop in DOM order: go on to the entry, with
    // the view put back where the browser's scroll to that stop took it from.
    if (
      tabbing &&
      !tabbing.back &&
      outside &&
      entry &&
      target !== entry &&
      entry.isConnected
    ) {
      el.scrollTo({ top: tabbing.top, left: tabbing.left, behavior: 'instant' })
      entry.focus({ preventScroll: true })
      return
    }
    // Shift+Tab from after the viewer lands on its last stop in DOM order, which the marks
    // follow: go on to the last field or link, as the scroll area's Shift+Tab does today.
    if (tabbing?.back && outside && markOf(target)) {
      const to = opts.fieldStops().at(-1)
      if (to) {
        to.focus()
        return
      }
    }
    last = markOf(target) ?? last
    schedule()
  }

  const stopMode = opts.mode.subscribe((mode) => {
    if (destroyed) return
    if (mode === 'tab') {
      if (owning) release()
    } else if (!owning) own()
    // Between `'roving'` and `'none'`: the entry comes or goes.
    else apply()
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
  el.addEventListener('keydown', onMarkKey)
  el.ownerDocument.addEventListener('keydown', onHostKey)
  el.addEventListener('focusin', onFocusIn)
  el.addEventListener('focusout', onFocusOut)
  el.addEventListener('scroll', schedule, { passive: true })
  el.ownerDocument.addEventListener('keydown', onTabKey, true)
  el.ownerDocument.addEventListener('keydown', onViewKey)
  el.ownerDocument.addEventListener('focusin', onAnyFocus, true)
  if (opts.mode.get() !== 'tab') own()

  return {
    // Between a change to the marks and the turn that chooses again, the entry may be gone.
    entry: () => (roving() && entry?.isConnected ? entry : undefined),
    passOver() {
      if (!roving() || passing) return
      passing = true
      entry?.setAttribute('tabindex', '-1')
      setTimeout(() => {
        passing = false
        schedule()
      })
    },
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
      el.removeEventListener('keydown', onMarkKey)
      el.ownerDocument.removeEventListener('keydown', onHostKey)
      el.removeEventListener('focusin', onFocusIn)
      el.removeEventListener('focusout', onFocusOut)
      el.removeEventListener('scroll', schedule)
      el.ownerDocument.removeEventListener('keydown', onTabKey, true)
      el.ownerDocument.removeEventListener('keydown', onViewKey)
      el.ownerDocument.removeEventListener('focusin', onAnyFocus, true)
    },
  }
}
