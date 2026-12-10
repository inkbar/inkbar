/*
 * Marks drawn from records: one `<button>` per matching record on its page, in the plugin's
 * own layer, placed from the record's rect in user space through the page transform. Marks are
 * keyed by record id and reconciled in place, so a mark that stays keeps its element, and with
 * it focus, through a zoom, a rotation or another record's change. They redraw whenever the
 * records change (undo and redo included), when the viewer's messages change (so `label` can
 * read the host's language) and on `refresh()`. With `scrollToFirst()`, the viewer
 * scrolls to records as they start to get a mark.
 *
 * Presses and clicks on a default mark are the plugin's: they go no further, so neither the
 * active tool nor listeners on the viewer's root see them. Enter and Space activate it, as on any button.
 * Each mark is a Tab stop, unless the viewer's `markFocus` is `'roving'`: then the marks are one
 * Tab stop together and the arrow keys move between them.
 *
 * Each call registers its options with the host's marks registry under the records' key, so
 * lists and thumbnails show a record as its mark does. Activating a mark selects its record in
 * the host's selection for that key, and the selected record's mark carries `data-selected`.
 *
 * When the host renders a records key's marks (the host's `customMarks`), each mark is an empty
 * `div` with `role="group"` and `data-custom` in place of the button, placed the same way. Core
 * draws nothing inside it and never removes what the host puts there. It lets presses through,
 * so only the host's content takes them. It stops no events: presses from that content bubble on
 * to the host's own handlers (a framework's delegated listeners on its root, say), as presses on
 * a host-rendered annotation's content do. The tool controller ignores presses inside a plugin
 * layer's marks, so no tool acts on them. A click or a focus inside it selects its record; it
 * opens no card. A key that switches between the two
 * replaces its marks, keeping focus on the new one when the old one had it.
 *
 * After each draw, a page's host-rendered marks are published to the host as mark targets: the
 * container, its record, its boxes, and the card's actions to run inline. An inline action does
 * nothing while the document takes no edits, and is one undo step; a throw is logged. When it
 * removes the mark with focus on or inside it, focus moves to the next mark, else the previous,
 * else the scroll area, in `'tab'` mode; in `'roving'` mode the roving controller moves it.
 */
import { editingPaused } from '../../editing-paused'
import { hostInternalsOf, type CssBox, type MarkTarget } from '../host'
import { readingOrder } from '../registry'

import { cardActions, createCard, type CardSpec } from './card'
import { focusAfterRemoval } from './mark-focus-after'

import type { Records } from './records'
import type { Rect } from '../../../model/geometry'
import type { RecordBase, RecordChange } from '../../../model/records'
import type { PageTransform } from '../../transform'
import type { PluginContext } from '../define'

export interface MarksOptions<T extends RecordBase & { page: number }> {
  /** Where the record's mark goes on its page, in user space. */
  rect(record: T): Rect
  /**
   * One rect per line of the record, in user space, for a mark the host renders. Default marks
   * ignore it; without it the host gets `[rect]`.
   */
  rects?(record: T): Rect[]
  /** The mark's accessible name; called again whenever the viewer's messages change. */
  label(record: T): string
  /** Only records that pass get a mark. Default: all. */
  where?(record: T): boolean
  /**
   * Inline style for the mark, camel-case properties and `--custom` properties alike. Core draws
   * nothing else: the look is the plugin's CSS.
   */
  style?(record: T): Partial<CSSStyleDeclaration> & { [property: `--${string}`]: string }
  /** Classes every mark gets. */
  className?: string
  /**
   * More attributes (`data-*`, `aria-*`). `data-record`, `data-records`, `data-plugin`,
   * `data-selected` and `aria-label` stay core's, and so do `aria-haspopup` and `aria-expanded`
   * on a mark with a card; `style`, `class` and `type` are skipped (use `style` and
   * `className`).
   */
  attrs?(record: T): Record<string, string>
  /**
   * The card a mark opens when activated: a popover next to it, styled by the theme. Each
   * action is one undo step. The mark gets `aria-haspopup="dialog"`, and `aria-expanded` true
   * while its card is open.
   */
  card?(record: T): CardSpec
  /**
   * Runs when the mark is clicked, or activated with Enter or Space, after `card` opens. On a
   * mark the host renders, a click from a control inside it (a button, a link, a field, or
   * anything with a `tabindex`) doesn't count, and Enter and Space count only while the mark
   * itself has focus.
   */
  onActivate?(record: T, mark: HTMLElement): void
}

export interface MarksHandle {
  /** Redraws every mark, for marks that read state outside the records. */
  refresh(): void
  /**
   * From now on, when records start to get a mark (added, or changed to pass `where`), the
   * viewer scrolls to the first of them in reading order, unless it is in view already. Records
   * a document opens with, and undo and redo, never scroll. Focus stays where it is. Returns
   * the handle.
   */
  scrollToFirst(): MarksHandle
}

/** Events stopped on a default mark, so the viewer's root never sees a press on it. */
const STOPPED = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click'] as const

/** Where a click inside a host-rendered mark comes from a control of the host's. */
const CONTROLS = 'button, a[href], input, select, textarea, [contenteditable], [tabindex]'

/** Attributes the plugin's `attrs` cannot set: core sets them, or they have options of their own. */
const RESERVED = new Set(['style', 'class', 'type'])

/** What a mark last had applied, so the next draw can drop what is no longer asked for. */
interface Applied<T> {
  record: T
  style: string[]
  attrs: string[]
}

export function createMarks<T extends RecordBase & { page: number }>(
  ctx: PluginContext,
  records: Records<T>,
  opts: MarksOptions<T>
): MarksHandle {
  const applied = new WeakMap<HTMLElement, Applied<T>>()
  const marked = (record: T) => opts.where?.(record) ?? true

  const spec = opts.card?.bind(opts)
  const host = hostInternalsOf(ctx)
  const selection = host.selection(records.key)
  host.marks.add(records.key, {
    plugin: ctx.id,
    where: marked,
    label: opts.label.bind(opts),
    rect: opts.rect.bind(opts),
    ...(opts.rects && { rects: opts.rects.bind(opts) }),
    ...(spec && { card: spec }),
    ...(opts.className !== undefined && { className: opts.className }),
    ...(opts.style && { style: opts.style.bind(opts) }),
    batch: (fn) => ctx.history.batch(fn),
  })
  /** This call's marks under `root`, in document order. */
  const marksIn = (root: ParentNode) =>
    [
      ...root.querySelectorAll<HTMLElement>(
        `.ink-plugin-layer[data-plugin="${ctx.id}"] > [data-record]`
      ),
    ].filter((mark) => applied.has(mark))
  const card = spec && createCard(ctx, records, { spec, marked, marks: marksIn })
  /** What this call publishes its targets as, to the host. */
  const source = {}

  /**
   * Runs `fn` as `record`'s inline action from `mark`: not while editing is paused, in one undo
   * step, and moving focus on when the mark goes with focus on or inside it.
   */
  const runInline = (record: T, mark: HTMLElement, fn: () => void) => {
    const doc = ctx.document.get()
    if (doc && editingPaused(doc).get()) return
    const active = () => mark.ownerDocument.activeElement
    const had = host.markFocus.get() === 'tab' && mark.contains(active())
    const root = mark.closest<HTMLElement>('[data-ink-scroll]') ?? mark.ownerDocument
    const moveFocus = had ? focusAfterRemoval(marksIn(root), mark) : undefined
    try {
      ctx.history.batch(fn)
    } catch (error) {
      console.error(error)
    }
    const now = records.find(record.id)
    if (now && marked(now)) return
    // Only focus the removal lost: the action may have moved it on itself.
    const lost = active()
    if (!lost || lost === mark.ownerDocument.body || mark.contains(lost)) moveFocus?.()
  }

  /** The card's actions for `record`; none, and the error logged, if the card throws. */
  const actionsOf = (record: T) => {
    if (!spec) return []
    try {
      return cardActions(spec(record))
    } catch (error) {
      console.error(error)
      return []
    }
  }

  /** `mark`'s target, drawn for `record` through `transform`. */
  const targetOf = (
    record: T,
    mark: HTMLElement,
    transform: PageTransform
  ): MarkTarget => {
    const box = transform.toCssRect(opts.rect(record))
    const rects: CssBox[] = opts.rects
      ? opts.rects(record).map((r) => {
          const css = transform.toCssRect(r)
          return {
            left: css.left - box.left,
            top: css.top - box.top,
            width: css.width,
            height: css.height,
          }
        })
      : [{ left: 0, top: 0, width: box.width, height: box.height }]
    return {
      key: records.key,
      plugin: ctx.id,
      records: records.key,
      record,
      element: mark,
      rects,
      box: { left: box.left, top: box.top, width: box.width, height: box.height },
      // A target equal to the published one is not published again, so the host keeps the
      // earlier `run` closures; they act the same, as the card spec is built from the record.
      actions: actionsOf(record).map(({ key, label, run }) => ({
        key,
        label,
        run: () => runInline(record, mark, run),
      })),
      select: () => selection.select(record.id),
    }
  }

  /** What activating a mark does; a host-rendered one opens no card. */
  const activate = (record: T, mark: HTMLElement) => {
    selection.select(record.id)
    if (!isCustom(mark)) card?.open(record, mark)
    opts.onActivate?.(record, mark)
  }

  /** The record `mark` was last drawn for. */
  const recordOf = (mark: HTMLElement) => applied.get(mark)?.record

  /** A button, or for a key the host renders, an empty group. */
  const create = (doc: Document, custom: boolean): HTMLElement => {
    const mark: HTMLElement = doc.createElement(custom ? 'div' : 'button')
    if (opts.className) mark.className = opts.className
    if (!custom) {
      for (const type of STOPPED) mark.addEventListener(type, (e) => e.stopPropagation())
      // A button's click comes from Enter and Space too.
      mark.addEventListener('click', () => {
        const record = recordOf(mark)
        if (record) activate(record, mark)
      })
      return mark
    }
    // The roving controller, when there is one, sets it from here on.
    mark.tabIndex = 0
    mark.addEventListener('click', (e) => {
      const record = recordOf(mark)
      if (!record) return
      const from = e.target instanceof Element ? e.target.closest(CONTROLS) : null
      if (from && from !== mark && mark.contains(from)) selection.select(record.id)
      else activate(record, mark)
    })
    mark.addEventListener('focusin', () => {
      const record = recordOf(mark)
      if (record) selection.select(record.id)
    })
    mark.addEventListener('keydown', (e) => {
      if (e.target !== mark || (e.key !== 'Enter' && e.key !== ' ')) return
      const record = recordOf(mark)
      if (!record) return
      // Space would scroll the viewer, as it doesn't on a button.
      e.preventDefault()
      activate(record, mark)
    })
    return mark
  }

  /** Brings `mark` up to date with `record`, placed through `transform`. */
  const apply = (mark: HTMLElement, record: T, transform: PageTransform) => {
    const prev = applied.get(mark)
    const style = (opts.style?.(record) ?? {}) as Record<string, string>
    const styleNames = Object.keys(style).map(toCssName)
    const attrs = Object.fromEntries(
      Object.entries(opts.attrs?.(record) ?? {}).filter(
        ([name]) => !RESERVED.has(name.toLowerCase())
      )
    )
    for (const name of prev?.style ?? [])
      if (!styleNames.includes(name)) mark.style.removeProperty(name)
    for (const key of prev?.attrs ?? []) if (!(key in attrs)) mark.removeAttribute(key)
    for (const [key, value] of Object.entries(style))
      mark.style.setProperty(toCssName(key), value)
    for (const [name, value] of Object.entries(attrs)) mark.setAttribute(name, value)
    // Core's own, whatever the plugin asked for.
    const custom = isCustom(mark)
    if (custom) {
      mark.setAttribute('role', 'group')
      mark.style.pointerEvents = 'none'
    } else (mark as HTMLButtonElement).type = 'button'
    mark.toggleAttribute('data-custom', custom)
    mark.style.position = 'absolute'
    mark.dataset.record = record.id
    mark.dataset.records = records.key
    mark.dataset.plugin = ctx.id
    mark.setAttribute('aria-label', opts.label(record))
    mark.toggleAttribute('data-selected', selection.selected.get() === record.id)
    if (card && !custom) {
      mark.setAttribute('aria-haspopup', 'dialog')
      mark.setAttribute('aria-expanded', String(card.expanded(mark)))
    }
    const r = transform.toCssRect(opts.rect(record))
    mark.style.left = `${r.left}px`
    mark.style.top = `${r.top}px`
    mark.style.width = `${r.width}px`
    mark.style.height = `${r.height}px`
    applied.set(mark, {
      record,
      style: styleNames,
      attrs: Object.keys(attrs),
    })
  }

  /**
   * Makes `el`'s marks match the page's records, in list order: marks that stay are moved,
   * new ones inserted, the rest removed. A mark of the wrong kind (a button where the host now
   * renders the key, or the other way round) is replaced, and its replacement takes focus if it
   * had it.
   */
  const draw = (el: HTMLElement, page: number, transform: PageTransform) => {
    const custom = host.customMarks.get().has(records.key)
    const tag = custom ? 'DIV' : 'BUTTON'
    const list = records.list.get().filter((r) => r.page === page && marked(r))
    const ids = new Set(list.map((r) => r.id))
    const kept = new Map<string, HTMLElement>()
    let refocus: string | undefined
    for (const mark of [...el.children] as HTMLElement[]) {
      const id = mark.dataset.record
      if (id === undefined || !ids.has(id) || kept.has(id)) mark.remove()
      else if (mark.tagName === tag) kept.set(id, mark)
      else {
        if (mark.contains(el.ownerDocument.activeElement)) refocus = id
        mark.remove()
      }
    }
    let next = el.firstElementChild
    const targets: MarkTarget[] = []
    for (const record of list) {
      const mark = kept.get(record.id) ?? create(el.ownerDocument, custom)
      apply(mark, record, transform)
      if (mark === next) next = mark.nextElementSibling
      else el.insertBefore(mark, next)
      if (record.id === refocus) mark.focus({ preventScroll: true })
      if (custom) targets.push(targetOf(record, mark, transform))
    }
    host.publishTargets(source, page, targets)
  }

  let scrolling = false
  /** Ids that started to get a mark in the change under way, read once it settles. */
  const fresh = new Set<string>()

  /** Scrolls to the first fresh record still marked, so a batch of adds scrolls once. */
  const reveal = () => {
    const [first] = [...fresh]
      .map((id) => records.find(id))
      .filter((r): r is T => r !== undefined && marked(r))
      .sort(readingOrder((r) => opts.rect(r)))
    fresh.clear()
    if (first)
      ctx.scrollTo(first.page, opts.rect(first), {
        behavior: reducedMotion() ? 'instant' : 'smooth',
      })
  }

  /** Notes a record that starts to get a mark; replaces (undo, redo, reset) never count. */
  const watch = (change: RecordChange<T>) => {
    const record =
      change.kind === 'add'
        ? change.record
        : change.kind === 'update' && !marked(change.before)
          ? change.after
          : undefined
    if (!record || !marked(record)) return
    if (fresh.size === 0) queueMicrotask(reveal)
    fresh.add(record.id)
  }

  const layer = ctx.layer({
    render: draw,
    destroy: (_, page) => host.publishTargets(source, page, []),
  })
  ctx.onDocument(() => {
    const stopDraw = records.list.subscribe(() => layer.invalidate())
    const stopSelected = selection.selected.subscribe(() => layer.invalidate())
    const stopMessages = host.messages.subscribe(() => layer.invalidate())
    const stopCustom = host.customMarks.subscribe(() => layer.invalidate())
    const stopWatch = records.store()?.on('change', (change) => {
      if (scrolling) watch(change)
    })
    return () => {
      stopDraw()
      stopSelected()
      stopMessages()
      stopCustom()
      stopWatch?.()
      // A reveal still pending belongs to this document, not the next one.
      fresh.clear()
    }
  })
  const handle: MarksHandle = {
    refresh: () => layer.invalidate(),
    scrollToFirst() {
      scrolling = true
      return handle
    },
  }
  return handle
}

/** Whether `mark` is a host-rendered one; by tag, so a mark from another window counts too. */
function isCustom(mark: HTMLElement): boolean {
  return mark.tagName !== 'BUTTON'
}

function reducedMotion(): boolean {
  return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
}

/**
 * `borderColor` → `border-color`, as `setProperty` takes it; `--custom` names stay as given.
 * @internal For thumbnails, which copy a mark's style.
 */
export function toCssName(key: string): string {
  return key.startsWith('--') ? key : key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)
}
