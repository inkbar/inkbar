import { afterEach, describe, expect, it, vi } from 'vitest'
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
import type { FixtureName } from '@inkbar/fixtures/urls'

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
 * A viewer of `fixture` (`mixed-page-sizes`) between `#before` and `#after` buttons, with five
 * squares and five marked `sandbox.findings` records on each of the pages `on` (0 to 3; none
 * with `empty`). The container starts with `tabindex="0"`, as `createViewer`'s scroll area
 * does, and sits in a `data-ink-root` element as that does. With `card`, each record's mark
 * opens a card with one action; with `accept`, one whose action closes the record.
 */
async function setup({
  empty = false,
  card = false,
  accept = false,
  fixture = 'mixed-page-sizes',
  on = [0, 1, 2, 3],
  ...viewer
}: Partial<MountViewerOptions> & {
  empty?: boolean
  card?: boolean
  accept?: boolean
  fixture?: FixtureName
  on?: number[]
} = {}) {
  const doc = await openFixtureInBrowser(fixture)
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
    : on.flatMap((page) =>
        rects(300).map((rect, i) => ({ id: `f${page}-${i}`, page, rect, open: true }))
      )
  if (!empty)
    for (const page of on)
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
      ...(accept && {
        card: (f: Finding) => ({
          title: f.id,
          actions: { Accept: () => findings.update(f.id, { open: false }) },
        }),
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

describe('markFocus none', () => {
  it('no mark is a Tab stop, and Tab passes through the scroll area', async () => {
    const { container, stops, before, after } = await setup({ markFocus: 'none' })
    expect(container.querySelectorAll(MARK_SELECTOR).length).toBeGreaterThan(0)
    expect(stops()).toEqual([container])
    before.focus()
    await userEvent.tab()
    expect(document.activeElement).toBe(container)
    await userEvent.tab()
    expect(document.activeElement).toBe(after)
    await userEvent.tab({ shift: true })
    expect(document.activeElement).toBe(container)
    await userEvent.tab({ shift: true })
    expect(document.activeElement).toBe(before)
  })

  it('a mark focused from script takes the arrow keys, and stays out of the Tab order', async () => {
    const { stops, container, refs, same, focusRef } = await setup({ markFocus: 'none' })
    const order = refs()
    const mark = await focusRef(order[0]!)
    expect(document.activeElement).toBe(mark)
    await userEvent.keyboard('{ArrowDown}')
    expect(same(document.activeElement, order[1])).toBe(true)
    await userEvent.keyboard('{ArrowUp}')
    expect(document.activeElement).toBe(mark)
    await settle()
    expect(stops()).toEqual([container])
  })

  it('Tab from a focused mark leaves the viewer', async () => {
    const { refs, focusRef, before, after } = await setup({ markFocus: 'none' })
    await focusRef(refs()[0]!)
    await userEvent.tab()
    expect(document.activeElement).toBe(after)
    await focusRef(refs()[0]!)
    await userEvent.tab({ shift: true })
    expect(document.activeElement).toBe(before)
  })

  it('follows a change of mode', async () => {
    const { engine, container, stops } = await setup({ markFocus: 'roving' })
    expect(stops()).toHaveLength(1)
    expect(stops()[0]).not.toBe(container)
    engine.setMarkFocus('none')
    await settle()
    expect(stops()).toEqual([container])
    engine.setMarkFocus('roving')
    await settle()
    expect(stops()).toHaveLength(1)
    expect(stops()[0]).not.toBe(container)
    engine.setMarkFocus('none')
    engine.setMarkFocus('tab')
    await settle()
    expect(stops().length).toBeGreaterThan(2)
  })
})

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

    // Page 1, whose marks all lie inside it: on page 2 the first sits above the page, out of
    // sight, and so is passed over.
    engine.viewport.scrollToPage(1)
    await settle()
    const top = container.scrollTop
    const first = refs().find((r) => r.page === 1)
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

  it('the entry is a mark in sight, not one on the same page above the view', async () => {
    const { container, engine, stops, refs, same } = await setup({
      markFocus: 'roving',
      zoom: 2,
    })
    const page0 = refs().filter((r) => r.page === 0)
    // Page 0 is taller than the view: bring its third row into view, its first above it.
    engine.viewport.scrollToRect(0, page0[4]!.rect)
    await settle()
    expect(engine.viewport.visible.get()).toEqual([0])
    const view = container.getBoundingClientRect()
    const inSight = (ref: MarkRef) => {
      const r = elementOf(container, ref)!.getBoundingClientRect()
      return r.bottom > view.top && r.top < view.bottom
    }
    expect(inSight(page0[0]!)).toBe(false)
    const first = page0.find(inSight)
    expect(first).toBeDefined()
    await until(() => same(stops()[0], first))
    expect(stops()).toHaveLength(1)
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

describe('markFocus roving handoffs', () => {
  it('PageDown and End work from a focused mark', async () => {
    const { doc, engine, refs, focusRef } = await setup({ markFocus: 'roving' })
    // The browser scrolls the area itself on these keys: check that the viewport took them.
    const handled: string[] = []
    const onKey = (e: KeyboardEvent) => void (e.defaultPrevented && handled.push(e.key))
    window.addEventListener('keydown', onKey)
    cleanup.push(() => window.removeEventListener('keydown', onKey))
    await focusRef(refs()[0]!)
    expect(engine.viewport.currentPage.get()).toBe(0)
    await userEvent.keyboard('{PageDown}')
    await until(() => engine.viewport.currentPage.get() === 1)
    await userEvent.keyboard('{End}')
    await until(() => engine.viewport.currentPage.get() === doc.pages.length - 1)
    expect(handled).toEqual(['PageDown', 'End'])
  })

  it('PageDown from a focused mark leaves focus in sight', async () => {
    const { container, engine, refs, focusRef } = await setup({ markFocus: 'roving' })
    await focusRef(refs()[0]!)
    await userEvent.keyboard('{PageDown}')
    await until(() => engine.viewport.currentPage.get() === 1)
    await settle()
    // Page 0 is still mounted, but its marks are out of sight.
    expect(engine.pages.has(0)).toBe(true)
    expect(engine.viewport.visible.get()).not.toContain(0)
    const active = document.activeElement as HTMLElement
    const view = container.getBoundingClientRect()
    if (active !== container) {
      expect(active.matches(MARK_SELECTOR)).toBe(true)
      const r = active.getBoundingClientRect()
      expect(r.bottom > view.top && r.top < view.bottom).toBe(true)
    }
    await userEvent.keyboard('{ArrowDown}')
    await settle()
    expect(engine.viewport.visible.get()).not.toContain(0)
  })

  it('deleting the focused mark focuses the next in view', async () => {
    const { doc, container, refs, same, focusRef } = await setup({ markFocus: 'roving' })
    const page0 = refs().filter((r) => r.page === 0)
    const first = page0[0]!
    expect(first.kind).toBe('annotation')
    await focusRef(first)
    await settle()
    const top = container.scrollTop
    await userEvent.keyboard('{Delete}')
    expect(doc.annotations.get(first.id)).toBeUndefined()
    await until(() => same(document.activeElement, page0[1]))
    await settle()
    expect(container.scrollTop).toBe(top)
  })

  it('deleting the focused mark after its page reorders still focuses the next', async () => {
    const { doc, refs, same, focusRef } = await setup({ markFocus: 'roving' })
    const page0 = refs().filter((r) => r.page === 0)
    const mark = page0[2]!
    expect(mark.kind).toBe('annotation')
    await focusRef(mark)
    await settle()
    // Earlier in reading order on the same page: the overlay puts its elements in order again,
    // and the focused one blurs and takes focus back on the way.
    doc.annotations.add({
      type: 'square',
      page: 0,
      rect: { x: 40, y: 720, width: 60, height: 30 },
    })
    await settle()
    expect(same(document.activeElement, mark)).toBe(true)
    await userEvent.keyboard('{Delete}')
    expect(doc.annotations.get(mark.id)).toBeUndefined()
    await until(() => same(document.activeElement, page0[3]))
  })

  it('deleting the last mark in view focuses the previous in view, else the scroll area', async () => {
    // Zoomed out so that all of page 0 shows, and no other page.
    const { doc, container, engine, findings, refs, same } = await setup({
      markFocus: 'roving',
      on: [0, 3],
      zoom: 0.75,
    })
    expect(engine.viewport.visible.get()).toEqual([0])
    const remove = (ref: MarkRef) =>
      ref.kind === 'annotation' ? doc.annotations.remove(ref.id) : findings.remove(ref.id)
    // Focused where they are: page 0 is the only page in view, so all its marks are in view.
    const focus = (ref: MarkRef) =>
      elementOf(container, ref)!.focus({ preventScroll: true })
    const page0 = refs().filter((r) => r.page === 0)
    const top = container.scrollTop
    focus(page0.at(-1)!)
    remove(page0.at(-1)!)
    await until(() => same(document.activeElement, page0.at(-2)))
    // Down to one mark in view: removing it leaves the scroll area, though page 3 has marks.
    for (const ref of page0.slice(1, -1)) remove(ref)
    await settle()
    focus(page0[0]!)
    remove(page0[0]!)
    await until(() => document.activeElement === container)
    await settle()
    expect(container.scrollTop).toBe(top)
    expect(engine.viewport.visible.get()).toEqual([0])
    expect(refs().some((r) => r.page === 3)).toBe(true)
  })

  it('removing a focused record hands focus on', async () => {
    const { findings, refs, same, focusRef } = await setup({ markFocus: 'roving' })
    const page0 = refs().filter((r) => r.page === 0)
    const at = page0.findIndex((r) => r.kind === 'record')
    await focusRef(page0[at]!)
    findings.remove(page0[at]!.id)
    await until(() => same(document.activeElement, page0[at + 1]))
  })

  it("scrolling the focused mark's page away keeps focus in the viewer", async () => {
    const { container, engine, stops, refs, focusRef } = await setup({
      markFocus: 'roving',
      buffer: 0,
    })
    await focusRef(refs()[0]!)
    await userEvent.keyboard('{End}')
    await until(() => !engine.pages.has(0))
    await settle()
    expect(document.activeElement).not.toBe(document.body)
    expect(container.contains(document.activeElement)).toBe(true)
    expect([stops()[0], container]).toContain(document.activeElement)
  })

  it('ArrowDown to a mark on an unmounted page lands there as the page goes', async () => {
    const { doc, engine, refs, same, focusRef } = await setup({
      markFocus: 'roving',
      on: [0],
      buffer: 0,
    })
    // Page 3 is a 300pt square: a mark inside it, so scrolling to it shows the page.
    doc.annotations.add({
      type: 'square',
      page: 3,
      rect: { x: 100, y: 100, width: 60, height: 30 },
    })
    const list = refs()
    expect(new Set(list.map((r) => r.page))).toEqual(new Set([0, 3]))
    const last0 = list.filter((r) => r.page === 0).at(-1)!
    const first3 = list.find((r) => r.page === 3)!
    expect(engine.pages.has(3)).toBe(false)
    await focusRef(last0)
    // The view mounts the page it scrolls to at once. Put the scroll off a moment, as a layout
    // still settling would, so that the key waits for its mark and the old page goes meanwhile.
    const scroll = engine.viewport.scrollToRect.bind(engine.viewport)
    engine.viewport.scrollToRect = (...args) => void setTimeout(() => scroll(...args), 20)
    await userEvent.keyboard('{ArrowDown}')
    await until(() => same(document.activeElement, first3))
    expect(engine.pages.has(0)).toBe(false)
    await settle()
    expect(same(document.activeElement, first3)).toBe(true)
    // Back up: the new entry would be page 0's first mark, not the last one the key goes to.
    await userEvent.keyboard('{ArrowUp}')
    await until(() => same(document.activeElement, last0))
    expect(engine.pages.has(3)).toBe(false)
    await settle()
    expect(same(document.activeElement, last0)).toBe(true)
  })

  it('focus that has left the marks is left alone as the page goes', async () => {
    const { engine, refs, focusRef } = await setup({
      markFocus: 'roving',
      buffer: 0,
    })
    const mark = await focusRef(refs()[0]!)
    // A press on something that takes no focus leaves it on the body, with no focusin.
    mark.blur()
    expect(document.activeElement).toBe(document.body)
    await settle()
    // The view moves on in a later turn, as the wheel would, and the mark's page unmounts.
    engine.viewport.scrollToPage(3)
    await until(() => !engine.pages.has(0))
    await settle()
    expect(document.activeElement).toBe(document.body)
  })

  it('focus that has left the marks is left alone as the mark goes', async () => {
    const { findings, refs, focusRef } = await setup({ markFocus: 'roving' })
    const record = refs().find((r) => r.page === 0 && r.kind === 'record')!
    const mark = await focusRef(record)
    mark.blur()
    // A press away and a removal come in separate turns.
    await settle()
    findings.remove(record.id)
    await settle()
    expect(mark.isConnected).toBe(false)
    expect(document.activeElement).toBe(document.body)
  })

  it('an arrow key that gives up waiting hands focus on', async () => {
    const { doc, container, engine, stops, refs, focusRef } = await setup({
      markFocus: 'roving',
      on: [0, 1],
      buffer: 0,
    })
    doc.annotations.add({
      type: 'square',
      page: 3,
      rect: { x: 100, y: 100, width: 60, height: 30 },
    })
    await focusRef(
      refs()
        .filter((r) => r.page === 1)
        .at(-1)!
    )
    // The scroll to page 3 never comes, and the view moves elsewhere while the key waits.
    engine.viewport.scrollToRect = () => {}
    // The key's one-second give-up is held back until the test lets it go, so the check that
    // nothing happens before it cannot race it on a slow runner.
    let giveUp: (() => void) | undefined
    const realTimeout = window.setTimeout.bind(window)
    const timeouts = vi.spyOn(window, 'setTimeout').mockImplementation(((
      handler: TimerHandler,
      ms?: number,
      ...rest: unknown[]
    ) => {
      if (ms !== 1000 || giveUp) return realTimeout(handler, ms, ...rest)
      giveUp = handler as () => void
      return 0
    }) as typeof window.setTimeout)
    try {
      await userEvent.keyboard('{ArrowDown}')
    } finally {
      timeouts.mockRestore()
    }
    expect(giveUp).toBeDefined()
    engine.viewport.scrollToPage(0)
    await until(() => !engine.pages.has(1))
    await settle()
    expect(document.activeElement).toBe(document.body)
    giveUp!()
    await until(() => document.activeElement !== document.body)
    expect([stops()[0], container]).toContain(document.activeElement)
    expect(engine.pages.has(3)).toBe(false)
  })
})

/** The id of the link or field `el` is part of, if any. */
const stopName = (el: Element | null | undefined) =>
  el?.closest<HTMLElement>('[data-ink-widget]')?.dataset.inkField ??
  el?.closest<HTMLElement>('[data-ink-link]')?.dataset.inkLink

describe('markFocus roving with links and fields', () => {
  const linksSetup = (buffer?: number) =>
    setup({
      markFocus: 'roving',
      fixture: 'links',
      on: [0, 1, 2],
      ...(buffer !== undefined && { buffer }),
    })
  /** The fields and links Tab stops at on the mounted pages, in Tab order. */
  const fieldStops = (engine: {
    pages: ReadonlyMap<number, { tabStops(): HTMLElement[] }>
  }) => [...engine.pages].sort(([a], [b]) => a - b).flatMap(([, m]) => m.tabStops())

  it('Tab from before the viewer lands on the entry, not a link', async () => {
    const { container, engine, stops, before } = await linksSetup()
    engine.viewport.scrollToPage(1)
    await settle()
    const first = fieldStops(engine)[0]!
    expect(first.getBoundingClientRect().bottom).toBeLessThan(
      container.getBoundingClientRect().top
    )
    const top = container.scrollTop
    before.focus()
    await userEvent.tab()
    await settle()
    expect(document.activeElement).toBe(stops()[0])
    expect(document.activeElement!.matches(MARK_SELECTOR)).toBe(true)
    expect(container.scrollTop).toBe(top)
  })

  it('Tab from the entry goes to the first link, then on through the links, then out', async () => {
    // No buffer: the last page's links mount only as Tab reaches them, and its marks then hold
    // the entry, which comes after them in the DOM.
    const { doc, container, engine, stops, before, after } = await linksSetup(0)
    before.focus()
    await userEvent.tab()
    expect(document.activeElement).toBe(stops()[0])
    const first = fieldStops(engine)[0]!
    await userEvent.tab()
    expect(document.activeElement).toBe(first)
    const seen = [stopName(first)]
    for (let i = 0; i < 40 && document.activeElement !== after; i++) {
      const was = document.activeElement
      await userEvent.tab()
      await until(() => document.activeElement !== was)
      expect(container.contains(document.activeElement)).toBe(
        document.activeElement !== after
      )
      if (document.activeElement !== after) {
        expect(document.activeElement!.matches(MARK_SELECTOR)).toBe(false)
        seen.push(stopName(document.activeElement))
      }
    }
    expect(document.activeElement).toBe(after)
    const links = [0, 1, 2].flatMap((page) =>
      doc
        .links(page)
        .filter((l) => l.target.kind !== 'unsupported')
        .map((l) => l.id)
    )
    expect(links.length).toBeGreaterThan(1)
    expect(new Set(seen)).toEqual(new Set(links))
  })

  it('Tab from the last link, with nothing after the viewer, does not come round to the entry', async () => {
    // No buffer: on the last page the entry follows its links in the DOM.
    const { doc, container, engine, stops, after } = await linksSetup(0)
    after.remove()
    const page = doc.pages.length - 1
    engine.viewport.scrollToPage(page)
    await until(() => engine.viewport.visible.get().join() === String(page))
    await settle()
    const last = fieldStops(engine).at(-1)!
    const entry = stops()[0]!
    expect(entry.matches(MARK_SELECTOR)).toBe(true)
    expect(
      last.compareDocumentPosition(entry) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    last.focus()
    await userEvent.tab()
    await settle()
    expect(container.contains(document.activeElement)).toBe(false)
    // Again, from wherever the browser's Tab left focus: not on to the marks' stop.
    await userEvent.tab()
    await settle()
    expect(document.activeElement?.matches(MARK_SELECTOR)).toBe(false)
    expect(entry.tabIndex).toBe(0)
  })

  it('Shift+Tab from after the viewer lands on the last link', async () => {
    // No buffer: the last stop in the DOM is the entry, on the only mounted page.
    const { engine, after } = await linksSetup(0)
    after.focus()
    await userEvent.tab({ shift: true })
    await settle()
    expect(document.activeElement).toBe(fieldStops(engine).at(-1))
  })

  it('Shift+Tab from the first link goes to the entry', async () => {
    const { engine, stops, refs, same } = await linksSetup()
    const first = fieldStops(engine)[0]!
    first.focus()
    await userEvent.tab({ shift: true })
    expect(document.activeElement).toBe(stops()[0])
    expect(same(document.activeElement, refs()[0])).toBe(true)
  })

  it('fields keep their Tab stops after the entry', async () => {
    const { engine, stops, before } = await setup({
      markFocus: 'roving',
      fixture: 'form-fields',
      on: [0, 1],
    })
    await until(() => fieldStops(engine).length > 1)
    const fields = fieldStops(engine)
    before.focus()
    await userEvent.tab()
    const entry = stops()[0]
    expect(document.activeElement).toBe(entry)
    await userEvent.tab()
    expect(document.activeElement).toBe(fields[0])
    await userEvent.tab()
    expect(document.activeElement).toBe(fields[1])
    await userEvent.tab({ shift: true })
    expect(document.activeElement).toBe(fields[0])
    await userEvent.tab({ shift: true })
    expect(document.activeElement).toBe(entry)
  })
})

/**
 * `setup` in `'roving'` mode with the `sandbox.findings` marks rendered by the host. With
 * `controls` (the default) the host puts two buttons in each mark, which Tab stops at only
 * while focus is on the mark or in it, as a host applying `tabbable` does.
 */
async function customSetup({
  controls = true,
  ...opts
}: Parameters<typeof setup>[0] & { controls?: boolean } = {}) {
  const s = await setup({ markFocus: 'roving', ...opts })
  const { container, plugins } = s
  plugins.setCustomMarks(['sandbox.findings'])
  const fill = () => {
    if (!controls) return
    for (const mark of container.querySelectorAll('[data-custom]'))
      if (!mark.firstChild)
        for (const n of [1, 2]) {
          const button = document.createElement('button')
          button.textContent = `inner ${n}`
          button.tabIndex = -1
          mark.append(button)
        }
  }
  const observer = new MutationObserver(fill)
  observer.observe(container, { childList: true, subtree: true })
  const tabbable = (mark: Element, on: boolean) => {
    for (const b of mark.querySelectorAll<HTMLElement>('button')) b.tabIndex = on ? 0 : -1
  }
  const onIn = (e: FocusEvent) => {
    const mark = (e.target as Element).closest('[data-custom]')
    if (mark) tabbable(mark, true)
  }
  const onOut = (e: FocusEvent) => {
    const mark = (e.target as Element).closest('[data-custom]')
    const to = e.relatedTarget
    if (mark && !(to instanceof Node && mark.contains(to))) tabbable(mark, false)
  }
  container.addEventListener('focusin', onIn)
  container.addEventListener('focusout', onOut)
  cleanup.push(() => {
    observer.disconnect()
    container.removeEventListener('focusin', onIn)
    container.removeEventListener('focusout', onOut)
  })
  fill()
  await until(() => container.querySelector('[data-custom]') !== null)
  await settle()
  /** The host's buttons in `mark`. */
  const inner = (mark: Element) => [...mark.querySelectorAll<HTMLElement>('button')]
  /** Removes page 0's first annotation, so a host-rendered mark is first in reading order. */
  const recordFirst = async () => {
    const first = s.refs()[0]!
    if (first.kind === 'annotation') s.doc.annotations.remove(first.id)
    await settle()
    expect(s.refs()[0]!.kind).toBe('record')
    const mark = elementOf(container, s.refs()[0]!)!
    expect(mark.hasAttribute('data-custom')).toBe(true)
    return mark
  }
  return { ...s, inner, recordFirst }
}

describe('markFocus roving with host-rendered marks', () => {
  it('a host-rendered mark can be the one stop', async () => {
    const { stops, recordFirst } = await customSetup()
    const mark = await recordFirst()
    expect(mark.tabIndex).toBe(0)
    expect(stops()).toEqual([mark])
  })

  it('ArrowDown reaches host-rendered marks in reading order', async () => {
    const { refs, same, focusRef } = await customSetup()
    const list = refs()
    expect(new Set(list.map((r) => r.kind)).size).toBe(2)
    await focusRef(list[0]!)
    for (const ref of list.slice(1)) {
      await userEvent.keyboard('{ArrowDown}')
      await until(() => same(document.activeElement, ref))
      if (ref.kind === 'record')
        expect(document.activeElement!.hasAttribute('data-custom')).toBe(true)
    }
  })

  it('an arrow the host leaves unhandled moves on', async () => {
    const { refs, same, focusRef, inner } = await customSetup()
    const page0 = refs().filter((r) => r.page === 0)
    const at = page0.findIndex((r) => r.kind === 'record')
    const mark = await focusRef(page0[at]!)
    const [first] = inner(mark)
    first!.focus()
    await userEvent.keyboard('{ArrowDown}')
    await until(() => same(document.activeElement, page0[at + 1]))

    first!.addEventListener('keydown', (e) => e.preventDefault())
    first!.focus()
    await userEvent.keyboard('{ArrowDown}')
    await settle()
    expect(document.activeElement).toBe(first)
  })

  it("arrows in a host's field or list stay there", async () => {
    const { container, refs, focusRef } = await customSetup()
    const record = refs().find((r) => r.kind === 'record')!
    const mark = await focusRef(record)
    const textarea = document.createElement('textarea')
    textarea.value = 'one\ntwo'
    const select = document.createElement('select')
    for (const v of ['a', 'b']) select.append(new Option(v, v))
    mark.append(textarea, select)
    textarea.focus()
    textarea.setSelectionRange(0, 0)
    await userEvent.keyboard('{ArrowDown}')
    await settle()
    expect(document.activeElement).toBe(textarea)
    select.focus()
    await userEvent.keyboard('{ArrowDown}')
    await settle()
    expect(document.activeElement).toBe(select)
    expect(container.contains(select)).toBe(true)
  })

  it('a handler above the viewer keeps an arrow or a Tab', async () => {
    const { before, inner, recordFirst } = await customSetup()
    const mark = await recordFirst()
    // Stands in for a React root above the viewer, whose handlers run after the viewer's own.
    const keep = (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown' || e.key === 'Tab') e.preventDefault()
    }
    document.body.addEventListener('keydown', keep)
    cleanup.push(() => document.body.removeEventListener('keydown', keep))
    const [one, two] = inner(mark)
    one!.focus()
    await userEvent.keyboard('{ArrowDown}')
    await settle()
    expect(document.activeElement).toBe(one)
    two!.focus()
    await userEvent.tab()
    await settle()
    expect(document.activeElement).toBe(two)
    mark.focus()
    await userEvent.tab({ shift: true })
    await settle()
    expect(document.activeElement).toBe(mark)
    expect(document.activeElement).not.toBe(before)
  })

  it("Tab steps through a focused mark's controls, then out", async () => {
    const { before, after, inner, recordFirst } = await customSetup()
    const mark = await recordFirst()
    const [one, two] = inner(mark)
    before.focus()
    await userEvent.tab()
    expect(document.activeElement).toBe(mark)
    await userEvent.tab()
    expect(document.activeElement).toBe(one)
    await userEvent.tab()
    expect(document.activeElement).toBe(two)
    await userEvent.tab()
    expect(document.activeElement).toBe(after)

    one!.focus()
    await userEvent.tab({ shift: true })
    expect(document.activeElement).toBe(mark)
    await userEvent.tab({ shift: true })
    expect(document.activeElement).toBe(before)
  })

  it('a mark with no controls is left by Tab', async () => {
    const { before, after, recordFirst } = await customSetup({ controls: false })
    const mark = await recordFirst()
    expect(mark.childElementCount).toBe(0)
    before.focus()
    await userEvent.tab()
    expect(document.activeElement).toBe(mark)
    await userEvent.tab()
    expect(document.activeElement).toBe(after)
  })

  it('focus inside keeps the mark the entry', async () => {
    const { doc, container, stops, refs, inner } = await customSetup()
    const page0 = refs().filter((r) => r.page === 0)
    const record = page0.filter((r) => r.kind === 'record')[2]!
    const mark = elementOf(container, record)!
    // Straight onto the control, as a click would: the mark itself never had focus.
    inner(mark)[0]!.focus()
    doc.annotations.select([page0.find((r) => r.kind === 'annotation')!.id])
    await settle()
    expect(stops()).toEqual([mark])
    doc.annotations.select([])
    await settle()
    expect(mark.tabIndex).toBe(0)
    expect(stops()).toEqual([mark])
  })

  it('an inline action hands focus to the next mark in view', async () => {
    const { container, plugins, refs, same, focusRef, inner } = await customSetup({
      accept: true,
    })
    const page0 = refs().filter((r) => r.page === 0)
    const at = page0.findIndex((r) => r.kind === 'record')
    const ref = page0[at]!
    const mark = await focusRef(ref)
    inner(mark)[0]!.focus()
    await settle()
    const top = container.scrollTop
    const target = plugins
      .markTargets(0)
      .get()
      .find((t) => t.record.id === ref.id)!
    target.actions.find((a) => a.key === 'Accept')!.run()
    await until(() => same(document.activeElement, page0[at + 1]))
    await settle()
    expect(container.scrollTop).toBe(top)
    expect(refs().some((r) => r.page > 0)).toBe(true)
  })

  it('PageDown on a control in a host-rendered mark hands focus on once the mark leaves view', async () => {
    const { container, engine, inner, recordFirst } = await customSetup()
    const mark = await recordFirst()
    const [one] = inner(mark)
    one!.focus()
    await userEvent.keyboard('{PageDown}')
    await until(() => engine.viewport.currentPage.get() === 1)
    await settle()
    expect(engine.viewport.visible.get()).not.toContain(0)
    const active = document.activeElement as HTMLElement
    expect(mark.contains(active)).toBe(false)
    expect(container === active || container.contains(active)).toBe(true)
    if (active !== container) {
      expect(active.matches(MARK_SELECTOR)).toBe(true)
      const view = container.getBoundingClientRect()
      const r = active.getBoundingClientRect()
      expect(r.bottom > view.top && r.top < view.bottom).toBe(true)
    }
  })

  it('view keys in a widget in a host-rendered mark are left to it', async () => {
    const { inner, recordFirst } = await customSetup()
    const mark = await recordFirst()
    const list = document.createElement('div')
    list.setAttribute('role', 'listbox')
    list.tabIndex = 0
    const option = document.createElement('div')
    option.setAttribute('role', 'option')
    option.tabIndex = -1
    option.textContent = 'one'
    list.append(option)
    mark.append(list)
    const handled: string[] = []
    const onKey = (e: KeyboardEvent) => void (e.defaultPrevented && handled.push(e.key))
    window.addEventListener('keydown', onKey)
    cleanup.push(() => window.removeEventListener('keydown', onKey))
    option.focus()
    await userEvent.keyboard('{PageDown}{End}{Home}{PageUp}')
    await settle()
    expect(handled).toEqual([])
    expect(document.activeElement).toBe(option)
    // A plain control in the mark still passes them to the viewer.
    inner(mark)[0]!.focus()
    await userEvent.keyboard('{End}')
    expect(handled).toEqual(['End'])
  })

  it('Tab from the last shown control of a host-rendered mark is steered', async () => {
    const { engine, inner, recordFirst } = await customSetup({
      fixture: 'links',
      on: [0, 1, 2],
    })
    const mark = await recordFirst()
    const fields = [...engine.pages]
      .sort(([a], [b]) => a - b)
      .flatMap(([, m]) => m.tabStops())
    expect(fields.length).toBeGreaterThan(1)
    const [one, two] = inner(mark)
    // Hidden as `v-show` hides it.
    two!.style.display = 'none'
    mark.focus()
    await userEvent.tab()
    expect(document.activeElement).toBe(one)
    await userEvent.tab()
    expect(document.activeElement).toBe(fields[0])

    // A part the host focuses from script, after the last control.
    two!.style.display = ''
    const part = document.createElement('span')
    part.tabIndex = -1
    part.textContent = 'part'
    mark.append(part)
    part.focus()
    await userEvent.tab()
    expect(document.activeElement).toBe(fields[0])
  })

  it('Tab from a mark reached by ArrowDown goes through its controls, then to the first link', async () => {
    const { engine, refs, same, focusRef, inner } = await customSetup({
      fixture: 'links',
      on: [0, 1, 2],
    })
    const page0 = refs().filter((r) => r.page === 0)
    const at = page0.findIndex((r, i) => i > 0 && r.kind === 'record')
    await focusRef(page0[at - 1]!)
    await userEvent.keyboard('{ArrowDown}')
    await until(() => same(document.activeElement, page0[at]))
    const mark = document.activeElement as HTMLElement
    const [one, two] = inner(mark)
    await userEvent.tab()
    expect(document.activeElement).toBe(one)
    await userEvent.tab()
    expect(document.activeElement).toBe(two)
    await userEvent.tab()
    const fields = [...engine.pages]
      .sort(([a], [b]) => a - b)
      .flatMap(([, m]) => m.tabStops())
    expect(document.activeElement).toBe(fields[0])
  })

  it('switching to tab mode makes each host-rendered mark a stop again', async () => {
    const { container, engine } = await customSetup()
    const marks = () => [...container.querySelectorAll<HTMLElement>('[data-custom]')]
    expect(marks().some((m) => m.tabIndex === -1)).toBe(true)
    engine.setMarkFocus('tab')
    await settle()
    expect(marks().length).toBeGreaterThan(0)
    for (const m of marks()) expect(m.getAttribute('tabindex')).toBe('0')
  })
})

describe('markFocus tab', () => {
  it("the plugin host follows the viewer's mode", async () => {
    const { engine, plugins } = await setup({ markFocus: 'roving' })
    expect(plugins.markFocus.get()).toBe('roving')
    engine.setMarkFocus('tab')
    expect(plugins.markFocus.get()).toBe('tab')
    engine.setMarkFocus('roving')
    expect(plugins.markFocus.get()).toBe('roving')
  })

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
