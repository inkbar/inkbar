import { afterEach, describe, expect, it } from 'vitest'

import { rectFromQuads } from '../model/geometry'

import { observeSelectionAnchor } from './selection-anchor'
import { mountContainer, openFixtureInBrowser, until } from './test-utils'
import { mountViewer, type ViewerEngine } from './viewer-engine'

let cleanup: (() => void)[] = []
afterEach(() => {
  cleanup.forEach((f) => f())
  cleanup = []
})

async function setup(opts: { zoom?: number; buffer?: number } = {}) {
  const doc = await openFixtureInBrowser('text-simple')
  const container = mountContainer(800, 600)
  container.tabIndex = 0
  const engine: ViewerEngine = mountViewer({
    container,
    document: doc,
    zoom: 0.5,
    ...opts,
  })
  cleanup.push(() => {
    engine.destroy()
    doc.destroy()
    container.remove()
  })
  await until(() => [0, 1].every((p) => engine.pages.has(p)))
  await Promise.all([0, 1].map((p) => engine.pages.get(p)!.textLayer.ready))
  return { container, engine }
}

function span(container: HTMLElement, page: number): HTMLElement {
  return [
    ...container.querySelectorAll<HTMLElement>(
      `.ink-page[data-page="${page}"] [data-ink-text-layer] span`
    ),
  ].find((s) => s.textContent?.includes('QQ123456C'))!
}

function select(container: HTMLElement, from: number, to: number): void {
  const a = span(container, from)
  const b = span(container, to)
  window.getSelection()!.setBaseAndExtent(a, 0, b, b.childNodes.length)
}

const anchorOf = (container: HTMLElement) =>
  container.querySelector<HTMLElement>('[data-ink-selection-anchor]')

/** The union of the last page's quads, in CSS pixels from the page's top-left. */
function expected(engine: ViewerEngine) {
  const last = engine.textSelection.get()!.pages.at(-1)!
  return {
    page: last.page,
    css: engine.viewport.transformFor(last.page).toCssRect(rectFromQuads(last.quads)),
  }
}

function expectBox(
  el: HTMLElement,
  css: { left: number; top: number; width: number; height: number }
) {
  const page = el.closest<HTMLElement>('.ink-page')!.getBoundingClientRect()
  const r = el.getBoundingClientRect()
  expect(Math.abs(r.left - page.left - css.left)).toBeLessThan(1)
  expect(Math.abs(r.top - page.top - css.top)).toBeLessThan(1)
  expect(Math.abs(r.width - css.width)).toBeLessThan(1)
  expect(Math.abs(r.height - css.height)).toBeLessThan(1)
}

describe('selection anchor', () => {
  it("anchor covers the last page's quads", async () => {
    const { container, engine } = await setup()
    expect(anchorOf(container)).toBeNull()
    select(container, 0, 1)
    await until(() => engine.textSelection.get() !== null)
    const el = anchorOf(container)!
    const { page, css } = expected(engine)
    expect(page).toBe(1)
    expect(el.closest('.ink-page')!.getAttribute('data-page')).toBe('1')
    expect(el.parentElement).toBe(engine.pages.get(1)!.overlay.element)
    expect(el.style.position).toBe('absolute')
    expect(el.style.pointerEvents).toBe('none')
    expect(el.style.visibility).toBe('hidden')
    expect(css.width).toBeGreaterThan(0)
    expectBox(el, css)
    expect(container.querySelectorAll('[data-ink-selection-anchor]')).toHaveLength(1)
  })

  it('anchor follows zoom', async () => {
    const { container, engine } = await setup()
    select(container, 0, 1)
    await until(() => engine.textSelection.get() !== null)
    const before = anchorOf(container)!.getBoundingClientRect()
    engine.viewport.setZoom(1)
    await until(() => engine.viewport.transformFor(1).zoom === 1)
    await until(() => {
      const el = anchorOf(container)
      return !!el && Math.abs(el.getBoundingClientRect().width - before.width * 2) < 1
    })
    const el = anchorOf(container)!
    expectBox(el, expected(engine).css)
    expect(Math.abs(el.getBoundingClientRect().height - before.height * 2)).toBeLessThan(
      1
    )
  })

  it('anchor moves when the state shrinks to another page', async () => {
    const doc = await openFixtureInBrowser('text-simple')
    const container = mountContainer(800, 600)
    container.tabIndex = 0
    const engine = mountViewer({ container, document: doc, zoom: 1, buffer: 0 })
    cleanup.push(() => {
      engine.destroy()
      doc.destroy()
      container.remove()
    })
    const boxes = () => engine.viewport.layout.get().boxes
    // The bottom of page 0 and the top of page 1 in view, so both mount.
    container.scrollTop = boxes()[1]!.top - 300
    await until(() => [0, 1].every((p) => engine.pages.has(p)))
    await Promise.all([0, 1].map((p) => engine.pages.get(p)!.textLayer.ready))
    select(container, 0, 1)
    await until(() => engine.textSelection.get()?.pages.length === 2)
    expect(anchorOf(container)!.closest('.ink-page')!.getAttribute('data-page')).toBe('1')
    // Page 1 unmounts: the selection shrinks to page 0 and the anchor moves there.
    container.scrollTop = 0
    await until(() => !engine.pages.has(1))
    await until(() => engine.textSelection.get()?.pages.length === 1)
    const el = anchorOf(container)!
    expect(el.closest('.ink-page')!.getAttribute('data-page')).toBe('0')
    expect(container.querySelectorAll('[data-ink-selection-anchor]')).toHaveLength(1)
    expectBox(el, expected(engine).css)
    // Page 0 unmounts too: the state goes null and the anchor goes.
    container.scrollTop = boxes()[1]!.top + 100
    await until(() => !engine.pages.has(0))
    await until(() => engine.textSelection.get() === null)
    expect(anchorOf(container)).toBeNull()
  })

  it('observeSelectionAnchor reports null after clear', async () => {
    const { container, engine } = await setup()
    const seen: (HTMLElement | null)[] = []
    const stop = observeSelectionAnchor(container, (el) => seen.push(el))
    cleanup.push(stop)
    expect(seen).toEqual([null])
    select(container, 0, 1)
    await until(() => seen.length > 1)
    expect(seen.at(-1)).toBe(anchorOf(container))
    engine.clearTextSelection()
    await until(() => seen.at(-1) === null)
    expect(anchorOf(container)).toBeNull()
  })

  it('is removed when the viewer is destroyed', async () => {
    const { container, engine } = await setup()
    select(container, 0, 1)
    await until(() => engine.textSelection.get() !== null)
    engine.destroy()
    expect(anchorOf(container)).toBeNull()
  })
})
