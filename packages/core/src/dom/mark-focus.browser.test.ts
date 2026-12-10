import { afterEach, describe, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'

import { writable } from '../model/readable'

import {
  compareMarks,
  elementOf,
  listMarks,
  MARK_SELECTOR,
  refOf,
  type MarkRef,
} from './mark-list'
import { definePlugin } from './plugins/define'
import { createPluginHost } from './plugins/host'
import { mountContainer, openFixtureInBrowser, settle, until } from './test-utils'
import { mountViewer, type MountViewerOptions } from './viewer-engine'

import type { Records } from './plugins/api/records'
import type { Viewport } from './viewport'
import type { InkDocument } from '../model/document'
import type { Rect } from '../model/geometry'
import type { RecordBase } from '../model/records'

interface Finding extends RecordBase {
  page: number
  rect: Rect
  open: boolean
}

const cleanup: (() => void)[] = []
afterEach(() => cleanup.splice(0).forEach((f) => f()))

/** Five rects down page `page`, starting at `x`, for annotations or records. */
const rects = (x: number) =>
  [0, 1, 2, 3, 4].map((i): Rect => ({
    x: x + i * 20,
    y: 650 - i * 120,
    width: 60,
    height: 30,
  }))

/**
 * A viewer of `mixed-page-sizes` between `#before` and `#after` buttons, with 20 squares and
 * 20 marked `sandbox.findings` records spread over pages 0 to 3 (none with `empty`). The
 * container starts with `tabindex="0"`, as `createViewer`'s scroll area does, and sits in a
 * `data-ink-root` element as that does. With `card`, each record's mark opens a card with one
 * action.
 */
async function setup({
  empty = false,
  card = false,
  ...viewer
}: Partial<MountViewerOptions> & { empty?: boolean; card?: boolean } = {}) {
  const doc = await openFixtureInBrowser('mixed-page-sizes')
  const container = mountContainer(800, 600)
  container.tabIndex = 0
  const root = document.createElement('div')
  root.setAttribute('data-ink-root', '')
  container.replaceWith(root)
  root.append(container)
  const before = document.createElement('button')
  before.id = 'before'
  before.textContent = 'before'
  const after = document.createElement('button')
  after.id = 'after'
  after.textContent = 'after'
  container.before(before)
  container.after(after)
  const initial: Finding[] = empty
    ? []
    : [0, 1, 2, 3].flatMap((page) =>
        rects(300).map((rect, i) => ({ id: `f${page}-${i}`, page, rect, open: true }))
      )
  if (!empty)
    for (const page of [0, 1, 2, 3])
      for (const rect of rects(40)) doc.annotations.add({ type: 'square', page, rect })
  let findings!: Records<Finding>
  const factory = definePlugin('sandbox', (plugin) => {
    findings = plugin.records<Finding>('findings', { initial: () => initial })
    plugin.marks(findings, {
      where: (f) => f.open,
      rect: (f) => f.rect,
      label: (f) => f.id,
      ...(card && {
        card: (f: Finding) => ({ title: f.id, actions: { Keep: () => {} } }),
      }),
    })
  })
  const view: { viewport?: Viewport } = {}
  const current = writable<InkDocument | null>(doc)
  const plugins = createPluginHost({
    plugins: [factory()],
    document: current,
    history: () => doc.history,
    activated: writable<string | null>(null),
    setActivated() {},
    root: writable<HTMLElement | null>(container),
    viewport: () => view.viewport,
  })
  const engine = mountViewer({ container, document: doc, zoom: 1, plugins, ...viewer })
  view.viewport = engine.viewport
  cleanup.push(() => {
    engine.destroy()
    plugins.destroy()
    doc.destroy()
    root.remove()
    before.remove()
    after.remove()
  })
  await until(() => engine.pages.size > 0)
  await settle()
  /** The marks and the scroll area that Tab can stop at. */
  const stops = () =>
    [container, ...container.querySelectorAll<HTMLElement>(MARK_SELECTOR)].filter(
      (e) => e.tabIndex >= 0
    )
  const refs = () =>
    listMarks({ store: doc.annotations, document: doc, plugins }).sort(compareMarks)
  const same = (el: Element | null | undefined, ref: MarkRef | undefined) => {
    const of = el ? refOf(el) : undefined
    return (
      of !== undefined &&
      ref !== undefined &&
      of.kind === ref.kind &&
      of.id === ref.id &&
      (of.kind === 'annotation' || (ref.kind === 'record' && of.key === ref.key))
    )
  }
  /** Waits until `ref`'s mark is mounted, scrolling to it, and focuses it. */
  const focusRef = async (ref: MarkRef) => {
    engine.viewport.scrollToRect(ref.page, ref.rect)
    await until(() => elementOf(container, ref) !== undefined)
    const mark = elementOf(container, ref)!
    mark.focus({ preventScroll: true })
    return mark
  }
  return {
    doc,
    container,
    engine,
    plugins,
    findings,
    stops,
    refs,
    same,
    focusRef,
    before,
    after,
  }
}

describe('markFocus roving', () => {
  it('one mark is the Tab stop', async () => {
    const { container, stops } = await setup({ markFocus: 'roving' })
    expect(stops()).toHaveLength(1)
    expect(stops()[0]!.matches(MARK_SELECTOR)).toBe(true)
    expect(container.tabIndex).toBe(-1)
  })

  it('Tab enters once and leaves', async () => {
    const { stops, before, after } = await setup({ markFocus: 'roving' })
    const [entry] = stops()
    before.focus()
    await userEvent.tab()
    expect(document.activeElement).toBe(entry)
    await userEvent.tab()
    expect(document.activeElement).toBe(after)
    await userEvent.tab({ shift: true })
    expect(document.activeElement).toBe(entry)
    await userEvent.tab({ shift: true })
    expect(document.activeElement).toBe(before)
  })

  it('the entry is the first mark in reading order on the pages in view', async () => {
    const { container, engine, stops, refs, same } = await setup({ markFocus: 'roving' })
    expect(
      same(
        stops()[0],
        refs().find((r) => r.page === 0)
      )
    ).toBe(true)

    engine.viewport.scrollToPage(2)
    await settle()
    const top = container.scrollTop
    const first = refs().find((r) => r.page === 2)
    await until(() => same(stops()[0], first))
    expect(stops()).toHaveLength(1)
    expect(container.scrollTop).toBe(top)
  })

  it('a selected annotation is the entry', async () => {
    const { doc, stops, refs, same } = await setup({ markFocus: 'roving' })
    const ref = refs().filter((r) => r.page === 0 && r.kind === 'annotation')[2]!
    doc.annotations.select([ref.id])
    await settle()
    expect(stops()).toHaveLength(1)
    expect(same(stops()[0], ref)).toBe(true)
  })

  it('a selected record is the entry', async () => {
    const { plugins, stops, refs, same } = await setup({ markFocus: 'roving' })
    const ref = refs().filter((r) => r.page === 0 && r.kind === 'record')[3]!
    plugins.selection('sandbox.findings').select(ref.id)
    await settle()
    expect(stops()).toHaveLength(1)
    expect(same(stops()[0], ref)).toBe(true)
  })

  it('several selected: the first in reading order', async () => {
    const { doc, stops, refs, same } = await setup({ markFocus: 'roving' })
    const page0 = refs().filter((r) => r.page === 0 && r.kind === 'annotation')
    doc.annotations.select([page0[3]!.id, page0[1]!.id])
    await settle()
    expect(stops()).toHaveLength(1)
    expect(same(stops()[0], page0[1])).toBe(true)
  })

  it('the focused mark stays the entry', async () => {
    const { doc, container, stops, refs, same } = await setup({ markFocus: 'roving' })
    const ref = refs().filter((r) => r.page === 0)[4]!
    const mark = container.querySelector<HTMLElement>(
      `.ink-annotation[data-annotation="${ref.id}"], button[data-record="${ref.id}"]`
    )!
    doc.annotations.select([refs().filter((r) => r.page === 0)[1]!.id])
    mark.focus({ preventScroll: true })
    await settle()
    expect(stops()).toEqual([mark])
    doc.annotations.select([])
    container.scrollTop += 20
    await settle()
    expect(same(stops()[0], ref)).toBe(true)
    expect(stops()).toHaveLength(1)
    expect(mark.tabIndex).toBe(0)
  })

  it('no marks: the scroll area is the stop', async () => {
    const { container, stops } = await setup({ markFocus: 'roving', empty: true })
    expect(container.querySelector(MARK_SELECTOR)).toBeNull()
    expect(container.tabIndex).toBe(0)
    expect(stops()).toEqual([container])
  })

  it('the last focused mark stays the entry once focus leaves the viewer', async () => {
    const { container, stops, refs, same, before } = await setup({ markFocus: 'roving' })
    const page0 = refs().filter((r) => r.page === 0)
    const ref = page0[3]!
    const mark = container.querySelector<HTMLElement>(
      `.ink-annotation[data-annotation="${ref.id}"], button[data-record="${ref.id}"]`
    )!
    mark.focus({ preventScroll: true })
    await settle()
    before.focus()
    await settle()
    // Not the first in reading order: the one the user left.
    expect(same(stops()[0], page0[0])).toBe(false)
    expect(stops()).toEqual([mark])
    expect(container.tabIndex).toBe(-1)
  })

  it('the scroll area is the stop again once the last mark goes', async () => {
    const { doc, container, findings, stops } = await setup({ markFocus: 'roving' })
    expect(container.tabIndex).toBe(-1)
    for (const a of [...doc.annotations.list.get()]) doc.annotations.remove(a.id)
    for (const f of [...findings.list.get()]) findings.remove(f.id)
    await settle()
    expect(container.querySelector(MARK_SELECTOR)).toBeNull()
    expect(container.tabIndex).toBe(0)
    expect(stops()).toEqual([container])
  })

  it('a zoom keeps one stop and the focus', async () => {
    const { engine, stops } = await setup({ markFocus: 'roving' })
    const [entry] = stops()
    entry!.focus()
    engine.viewport.zoomBy(1.5)
    await settle()
    expect(stops()).toHaveLength(1)
    expect(document.activeElement).toBe(entry)
  })
})

describe('markFocus roving arrow keys', () => {
  it('ArrowDown visits every mark in reading order', async () => {
    const { engine, refs, same, focusRef } = await setup({ markFocus: 'roving' })
    const list = refs()
    expect(list.some((r) => !engine.pages.has(r.page))).toBe(true)
    expect(new Set(list.map((r) => r.kind)).size).toBe(2)
    await focusRef(list[0]!)
    for (const ref of list.slice(1)) {
      await userEvent.keyboard('{ArrowDown}')
      await until(() => same(document.activeElement, ref))
    }
  })

  it('ArrowUp goes back', async () => {
    const { refs, same, focusRef } = await setup({ markFocus: 'roving' })
    const list = refs()
    await focusRef(list.at(-1)!)
    for (const ref of list.slice(0, -1).reverse()) {
      await userEvent.keyboard('{ArrowUp}')
      await until(() => same(document.activeElement, ref))
    }
  })

  it('the ends do not wrap', async () => {
    const { container, refs, focusRef } = await setup({ markFocus: 'roving' })
    const list = refs()
    const first = await focusRef(list[0]!)
    const top = container.scrollTop
    await userEvent.keyboard('{ArrowUp}')
    await settle()
    expect(document.activeElement).toBe(first)
    expect(container.scrollTop).toBe(top)
    const last = await focusRef(list.at(-1)!)
    await settle()
    const bottom = container.scrollTop
    await userEvent.keyboard('{ArrowDown}')
    await settle()
    expect(document.activeElement).toBe(last)
    expect(container.scrollTop).toBe(bottom)
  })

  it('a listed mark with no element on a mounted page is passed over', async () => {
    const { container, refs, same, focusRef } = await setup({ markFocus: 'roving' })
    const page0 = refs().filter((r) => r.page === 0)
    await focusRef(page0[0]!)
    elementOf(container, page0[1]!)!.remove()
    await userEvent.keyboard('{ArrowDown}')
    await until(() => same(document.activeElement, page0[2]))
  })

  it('Shift+Arrow still moves an annotation', async () => {
    const { doc, refs, focusRef } = await setup({ markFocus: 'roving' })
    const ref = refs().find((r) => r.kind === 'annotation')!
    const mark = await focusRef(ref)
    const y = doc.annotations.get(ref.id)!.rect.y
    await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}')
    await settle()
    expect(doc.annotations.get(ref.id)!.rect.y).toBe(y - 1)
    expect(document.activeElement).toBe(mark)
  })

  it('Enter, Space, Delete and Escape work on a mark', async () => {
    const { doc, plugins, refs, focusRef } = await setup({ markFocus: 'roving' })
    const page0 = refs().filter((r) => r.page === 0)
    const annotation = page0.find((r) => r.kind === 'annotation')!
    await focusRef(annotation)
    await userEvent.keyboard('{Enter}')
    expect(doc.annotations.selection.get()).toEqual([annotation.id])
    await userEvent.keyboard('{Escape}')
    expect(doc.annotations.selection.get()).toEqual([])

    const record = page0.find((r) => r.kind === 'record')!
    await focusRef(record)
    await userEvent.keyboard(' ')
    expect(plugins.selection('sandbox.findings').selected.get()).toBe(record.id)

    await focusRef(annotation)
    await userEvent.keyboard('{Delete}')
    expect(doc.annotations.get(annotation.id)).toBeUndefined()
  })

  it('a card opens and Escape brings focus back', async () => {
    const { refs, focusRef } = await setup({ markFocus: 'roving', card: true })
    const record = refs().find((r) => r.kind === 'record')!
    const mark = await focusRef(record)
    await userEvent.keyboard('{Enter}')
    const card = () =>
      [...document.querySelectorAll<HTMLElement>('[data-ink-popover].ink-card')].find(
        (e) => !e.hidden
      )
    await until(() => card() !== undefined)
    expect(card()!.getAttribute('role')).toBe('dialog')
    await userEvent.keyboard('{Escape}')
    await until(() => card() === undefined)
    expect(document.activeElement).toBe(mark)
    await settle()
    expect(mark.tabIndex).toBe(0)
  })

  it('arrows in a free text editor move the caret', async () => {
    const { doc, focusRef } = await setup({ markFocus: 'roving' })
    const { id, rect } = doc.annotations.add({
      type: 'freetext',
      page: 0,
      rect: { x: 420, y: 500, width: 120, height: 40 },
      contents: 'Hello\nthere',
    })
    const mark = await focusRef({ kind: 'annotation', id, page: 0, rect })
    await userEvent.keyboard('{Enter}')
    const editor = () => mark.querySelector('[data-ink-editor]')
    await until(() => editor()?.contains(document.activeElement) === true)
    await userEvent.keyboard('{ArrowDown}')
    await settle()
    expect(editor()?.contains(document.activeElement)).toBe(true)
  })
})

describe('markFocus tab', () => {
  it('tab mode is unchanged', async () => {
    const { container, engine } = await setup()
    const host = engine.viewport.hostFor(0)!
    const annotations = [...host.querySelectorAll<HTMLElement>('.ink-annotation')]
    expect(annotations).toHaveLength(5)
    for (const a of annotations) expect(a.tabIndex).toBe(0)
    const buttons = [
      ...container.querySelectorAll<HTMLElement>('.ink-plugin-layer > button'),
    ]
    expect(buttons.length).toBeGreaterThan(0)
    for (const b of buttons) expect(b.tabIndex).toBe(0)
    expect(container.tabIndex).toBe(0)
  })

  it('setMarkFocus switches in place', async () => {
    const { container, engine, stops } = await setup({ markFocus: 'roving' })
    expect(stops()).toHaveLength(1)
    engine.setMarkFocus('tab')
    await settle()
    for (const a of container.querySelectorAll<HTMLElement>('.ink-annotation'))
      expect(a.tabIndex).toBe(0)
    for (const b of container.querySelectorAll<HTMLElement>('.ink-plugin-layer > button'))
      expect(b.tabIndex).toBe(0)
    expect(container.tabIndex).toBe(0)
    engine.setMarkFocus('roving')
    await settle()
    expect(stops()).toHaveLength(1)
    expect(container.tabIndex).toBe(-1)
  })
})
