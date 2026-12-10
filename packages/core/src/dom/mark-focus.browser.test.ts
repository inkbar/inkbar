import { afterEach, describe, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'

import { writable } from '../model/readable'

import { compareMarks, listMarks, MARK_SELECTOR, refOf, type MarkRef } from './mark-list'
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
 * container starts with `tabindex="0"`, as `createViewer`'s scroll area does.
 */
async function setup({
  empty = false,
  ...viewer
}: Partial<MountViewerOptions> & { empty?: boolean } = {}) {
  const doc = await openFixtureInBrowser('mixed-page-sizes')
  const container = mountContainer(800, 600)
  container.tabIndex = 0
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
    container.remove()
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
  return { doc, container, engine, plugins, findings, stops, refs, same, before, after }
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
