/*
 * The marks of a document, mounted or not, in one reading order: the annotations the overlay
 * draws and the marks the plugin marks API draws from records (buttons, or the containers of
 * marks the host renders). The roving Tab stop
 * (`mark-focus.ts`) picks its entry from them, and moves between them, by this order.
 */
import { withoutReplies } from '../model/annotations/threads'

import { drawnInPlace } from './painted'
import { readingOrder } from './plugins/registry'

import type { PluginHost } from './plugins/host'
import type { AnnotationStore } from '../model/annotations/store'
import type { InkDocument } from '../model/document'
import type { Rect } from '../model/geometry'
import type { RecordBase } from '../model/records'

export type MarkRef =
  | { kind: 'annotation'; id: string; page: number; rect: Rect }
  | { kind: 'record'; key: string; id: string; page: number; rect: Rect }

/**
 * Annotation elements the overlay makes, and the marks the plugin marks API makes: buttons, and
 * the containers of host-rendered marks.
 */
export const MARK_SELECTOR =
  '.ink-annotation[data-annotation], .ink-plugin-layer > [data-records][data-record]'

const byRect = readingOrder<MarkRef>((m) => m.rect)

/**
 * Page, then top to bottom and left to right by rect, as `readingOrder` in the plugin registry
 * orders records; annotations before records on a tie.
 */
export function compareMarks(a: MarkRef, b: MarkRef): number {
  return byRect(a, b) || (a.kind === b.kind ? 0 : a.kind === 'annotation' ? -1 : 1)
}

/**
 * Every mark of the document in reading order: the annotations the overlay would draw on each
 * page (no replies, as there), and every record that resolves to a marks registration, placed
 * by that registration's rect.
 */
export function listMarks(deps: {
  store: AnnotationStore
  document: InkDocument
  plugins?: PluginHost | undefined
}): MarkRef[] {
  const { store, document, plugins } = deps
  const list = store.list.get()
  const takenOver = document._takenOver.get()
  const refs: MarkRef[] = []
  // What `onPage` keeps on each page, in one pass: this runs on every arrow key, and asking
  // page by page would find the replies again for each page.
  const roots = new Set(withoutReplies(list))
  for (const a of list)
    if (
      a.page >= 0 &&
      a.page < document.pages.length &&
      (roots.has(a) || drawnInPlace(a, takenOver, undefined))
    )
      refs.push({ kind: 'annotation', id: a.id, page: a.page, rect: a.rect })
  for (const key of plugins?.marks.keys() ?? []) {
    const records = plugins!.records<RecordBase & { page: number }>(key).list.get()
    for (const r of records) {
      const reg = plugins!.marks.resolve(key, r)
      if (reg)
        refs.push({ kind: 'record', key, id: r.id, page: r.page, rect: reg.rect(r) })
    }
  }
  return refs.sort(compareMarks)
}

/** The mounted element for `ref` under `root`, if any. */
export function elementOf(root: ParentNode, ref: MarkRef): HTMLElement | undefined {
  const id = CSS.escape(ref.id)
  const selector =
    ref.kind === 'annotation'
      ? `.ink-annotation[data-annotation="${id}"]`
      : `.ink-plugin-layer > [data-records="${CSS.escape(ref.key)}"][data-record="${id}"]`
  return root.querySelector<HTMLElement>(selector) ?? undefined
}

/** The ref an element is the mark for, if it is one. */
export function refOf(
  el: Element
):
  | { kind: 'annotation'; id: string }
  | { kind: 'record'; key: string; id: string }
  | undefined {
  if (!el.matches(MARK_SELECTOR)) return undefined
  const id = el.getAttribute('data-annotation')
  if (id !== null) return { kind: 'annotation', id }
  return {
    kind: 'record',
    key: el.getAttribute('data-records')!,
    id: el.getAttribute('data-record')!,
  }
}
