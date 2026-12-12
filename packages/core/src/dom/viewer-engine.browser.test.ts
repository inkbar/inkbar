import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { redactionApplying } from '../model/redaction/busy'
import {
  createMemorySignatureStore,
  createSignatureLibrary,
  type SignatureLibrary,
} from '../model/signatures'

import { getSelectionQuads } from './selection'
import {
  mountContainer,
  openFixtureInBrowser,
  settle,
  TEXT_LAYER_CSS,
  until,
} from './test-utils'
import {
  createToolOptions,
  drawTool,
  highlightTool,
  redactAreaTool,
  shapeTool,
  signatureTool,
} from './tools'
import { mountViewer, type MountViewerOptions, type ViewerEngine } from './viewer-engine'

import type { Annotation } from '../model/annotations/types'
import type { OpenOptions } from '../model/document'
import type { InkError } from '../model/errors'
import type { FixtureName } from '@inkbar/fixtures/urls'

let cleanup: (() => void)[] = []
afterEach(() => {
  cleanup.forEach((f) => f())
  cleanup = []
})

async function setup(
  name: FixtureName = 'text-simple',
  opts: Partial<MountViewerOptions> = {},
  open: Partial<OpenOptions> = {}
) {
  const doc = await openFixtureInBrowser(name, open)
  const container = mountContainer(800, 600)
  container.tabIndex = 0
  const onPageMount = vi.fn()
  const onPageUnmount = vi.fn()
  const onPageError = vi.fn()
  const onBuild = vi.fn()
  const onActivate = vi.fn()
  const engine: ViewerEngine = mountViewer({
    container,
    document: doc,
    zoom: 0.5,
    onPageMount,
    onPageUnmount,
    onPageError,
    onBuild,
    onActivate,
    ...opts,
  })
  cleanup.push(() => {
    engine.destroy()
    doc.destroy()
    container.remove()
  })
  return {
    doc,
    container,
    engine,
    onPageMount,
    onPageUnmount,
    onPageError,
    onBuild,
    onActivate,
  }
}

const press = (
  el: HTMLElement,
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  x: number,
  y: number
): void => {
  el.dispatchEvent(
    new PointerEvent(type, {
      clientX: x,
      clientY: y,
      bubbles: true,
      cancelable: true,
      pointerId: 1,
      button: 0,
      buttons: type === 'pointerup' ? 0 : 1,
      isPrimary: true,
    })
  )
}

/** Presses on page 0 with redact-area and drags; returns the release. */
async function startDraft(container: HTMLElement, engine: ViewerEngine) {
  await until(() => engine.viewport.hostFor(0) !== undefined)
  engine.tools.set('redact-area')
  const h = engine.viewport.hostFor(0)!.getBoundingClientRect()
  press(container, 'pointerdown', h.left + 40, h.top + 40)
  press(container, 'pointermove', h.left + 90, h.top + 80)
  return () => press(container, 'pointerup', h.left + 90, h.top + 80)
}

const key = (el: HTMLElement, k: string): void => {
  el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }))
}

describe('mountViewer', () => {
  it('mounts pages with their layers', async () => {
    const { container, engine, onPageMount } = await setup()
    await until(() => engine.pages.size > 0)
    const host = container.querySelector<HTMLElement>('.ink-page[data-page="0"]')!
    await until(() => host.querySelector('canvas[data-ink-canvas]') !== null)
    expect(onPageMount).toHaveBeenCalledWith(0, expect.anything(), host)
    expect(engine.pages.get(0)).toBe(onPageMount.mock.calls[0]![1])
  })

  it('offers the PDF standard font families unless the host passes its own', async () => {
    const { engine } = await setup()
    expect(engine.fonts).toEqual(['Helvetica', 'Times', 'Courier'])
    const custom = await setup('text-simple', { fonts: ['Inter', 'Helvetica'] })
    expect(custom.engine.fonts).toEqual(['Inter', 'Helvetica'])
  })

  it('wires the tools and the viewport keys', async () => {
    const { container, engine } = await setup()
    expect(engine.tools.active.get()).toBe('select-text')
    const before = engine.viewport.scale.get()
    key(container, '+')
    expect(engine.viewport.scale.get()).toBeGreaterThan(before)
    const other = await setup('text-simple', {
      tool: 'highlight',
      tools: [highlightTool()],
    })
    expect(other.engine.tools.active.get()).toBe('highlight')
  })

  it('reports activation of an annotation', async () => {
    const { container, engine, onActivate } = await setup('annotated-notes-threaded', {
      zoom: 1,
    })
    await until(() => container.querySelector('[data-annotation]') !== null)
    expect(engine.pages.size).toBeGreaterThan(0)
    const el = container.querySelector<HTMLElement>('[data-annotation]')!
    el.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, button: 0, cancelable: true })
    )
    expect(onActivate).toHaveBeenCalledWith(el.getAttribute('data-annotation'))
  })

  it('flags a failed page and clears it once it renders again', async () => {
    const doc = await openFixtureInBrowser('mixed-page-sizes')
    let failing = true
    const reader = doc._reader
    const original = reader.draw.bind(reader)
    reader.draw = async (request, ...rest) => {
      if (failing && request.page === 1) throw new Error('The page could not be drawn')
      return original(request, ...rest)
    }
    const container = mountContainer(800, 600)
    const onPageError = vi.fn()
    const engine = mountViewer({
      container,
      document: doc,
      zoom: 0.25,
      buffer: 5,
      onPageError,
    })
    cleanup.push(() => {
      engine.destroy()
      doc.destroy()
      container.remove()
    })
    await until(() => onPageError.mock.calls.length > 0)
    await settle(100)
    const failures = onPageError.mock.calls.filter((c) => c[0] === 1)
    // The page reports once, even where its canvas and text layer both fail (PDF.js's pages).
    expect(failures).toHaveLength(1)
    const err = failures[0]![1] as InkError
    expect(err.code).toBe('InvalidPdf')
    const host = container.querySelector<HTMLElement>('.ink-page[data-page="1"]')!
    expect(host.getAttribute('data-state')).toBe('error')

    failing = false
    engine.viewport.setZoom(0.75)
    await until(() => onPageError.mock.calls.some((c) => c[0] === 1 && c[1] === null))
    expect(host.hasAttribute('data-state')).toBe(false)
  })

  it('rebuilds with a new viewport and keeps zoom, page and tool', async () => {
    const { doc, container, engine, onBuild, onPageMount, onPageUnmount } =
      await setup('mixed-page-sizes')
    await until(() => engine.pages.size > 0)
    engine.viewport.setZoom(1.5)
    engine.viewport.setMode('single')
    engine.viewport.setRotation(90)
    const last = doc.pages.length - 1
    engine.viewport.scrollToPage(last)
    await until(() => engine.viewport.currentPage.get() === last)
    engine.tools.set('select')
    const old = engine.viewport
    const oldHosts = [...container.querySelectorAll<HTMLElement>('.ink-page')]
    const oldPages = [...engine.pages.keys()]
    expect(oldHosts.length).toBeGreaterThan(0)

    onPageUnmount.mockClear()
    onPageMount.mockClear()
    engine.rebuild({ gap: 32 })

    expect(engine.viewport).not.toBe(old)
    expect(engine.viewport.zoom.get()).toBe(1.5)
    expect(engine.viewport.currentPage.get()).toBe(last)
    expect(engine.tools.active.get()).toBe('select')
    expect(engine.viewport.mode.get()).toBe('single')
    expect(engine.viewport.rotation.get()).toBe(90)
    expect(onBuild).toHaveBeenCalledTimes(2)
    expect(oldHosts.every((h) => !h.isConnected)).toBe(true)
    // The teardown's unmounts come before any page of the new build mounts.
    const firstMount = onPageMount.mock.invocationCallOrder[0]!
    const torn = onPageUnmount.mock.calls
      .filter((_c, i) => onPageUnmount.mock.invocationCallOrder[i]! < firstMount)
      .map((c: unknown[]) => c[0] as number)
    expect(torn.sort()).toEqual([...oldPages].sort())
    await until(() => engine.pages.size > 0)
  })

  it("keeps a drag tool's claim on one-finger touches across a pinchZoom rebuild", async () => {
    const { container, engine } = await setup('text-simple', { tools: [drawTool()] })
    await until(() => engine.pages.size > 0)
    engine.tools.set('draw')
    const pagesEl = () =>
      container.querySelector<HTMLElement>(':scope > [data-ink-pages]')!
    const old = pagesEl()
    expect(old.style.touchAction).toBe('pinch-zoom')
    engine.rebuild({ pinchZoom: false })
    expect(pagesEl()).not.toBe(old)
    expect(pagesEl().style.touchAction).toBe('pinch-zoom')
    engine.rebuild({ pinchZoom: true })
    expect(engine.tools.active.get()).toBe('draw')
    expect(pagesEl().style.touchAction).toBe('pinch-zoom')
  })

  it("fires a build's page mounts before its onBuild, on the first build and on a rebuild", async () => {
    const events: string[] = []
    const { engine } = await setup('text-simple', {
      onPageMount: (page) => events.push(`mount:${page}`),
      onBuild: () => events.push('build'),
    })
    await until(() => engine.pages.size > 0)
    engine.rebuild({ gap: 24 })
    const first = events.indexOf('build')
    const second = events.indexOf('build', first + 1)
    expect(first).toBeGreaterThan(0)
    expect(events[0]).toMatch(/^mount:/)
    expect(second).toBeGreaterThan(first)
    expect(events.slice(first + 1, second).some((e) => e.startsWith('mount:'))).toBe(true)
    expect(events.slice(second + 1)).not.toContain('build')
  })

  it('keeps the scroll position within the page across a rebuild', async () => {
    const { container, engine } = await setup('text-simple', { zoom: 1 })
    await until(() => engine.pages.size > 0)
    const box = engine.viewport.layout.get().boxes.find((b) => b.index === 1)!
    container.scrollTop = box.top + 137
    container.scrollLeft = 23
    await until(() => engine.viewport.currentPage.get() === 1)
    // Where page 2's top-left sits relative to the container: the visible point.
    const offset = (): { x: number; y: number } => {
      const host = container.querySelector<HTMLElement>('.ink-page[data-page="1"]')!
      const r = host.getBoundingClientRect()
      const c = container.getBoundingClientRect()
      return { x: r.left - c.left, y: r.top - c.top }
    }
    const before = offset()
    const scrollTop = container.scrollTop

    engine.rebuild({ customAnnotations: true })
    expect(Math.abs(container.scrollTop - scrollTop)).toBeLessThanOrEqual(2)
    expect(Math.abs(offset().y - before.y)).toBeLessThanOrEqual(2)
    expect(Math.abs(offset().x - before.x)).toBeLessThanOrEqual(2)

    // A new gap moves every page, so compare the visible point rather than the scroll offset.
    engine.rebuild({ gap: 48 })
    expect(Math.abs(offset().y - before.y)).toBeLessThanOrEqual(2)
    expect(Math.abs(offset().x - before.x)).toBeLessThanOrEqual(2)
    await settle(100)
    expect(engine.viewport.currentPage.get()).toBe(1)
    expect(Math.abs(offset().y - before.y)).toBeLessThanOrEqual(2)
  })

  it('keeps a view resting at a page boundary at that boundary under a new gap', async () => {
    const { container, engine } = await setup('text-simple', { zoom: 1 })
    await until(() => engine.pages.size > 0)
    engine.viewport.scrollToPage(1)
    await until(() => engine.viewport.currentPage.get() === 1)
    engine.rebuild({ gap: 48 })
    const box = engine.viewport.layout.get().boxes.find((b) => b.index === 1)!
    expect(container.scrollTop).toBe(box.top - 48)
    expect(engine.viewport.currentPage.get()).toBe(1)
  })

  it('anchors a rebuild on the page just below the gap, not the most visible page', async () => {
    // At 0.25 the first page is 198 tall and the second 210.5, so with the top of the view in
    // the margin above the first page, the second is the most visible although it is not the
    // page the view reaches first.
    const doc = await openFixtureInBrowser('mixed-page-sizes')
    const container = mountContainer(800, 432)
    const engine = mountViewer({ container, document: doc, zoom: 0.25 })
    cleanup.push(() => {
      engine.destroy()
      doc.destroy()
      container.remove()
    })
    await until(() => engine.pages.size > 0)
    const first = engine.viewport.layout.get().boxes.find((b) => b.index === 0)!
    container.scrollTop = first.top / 2
    await until(() => engine.viewport.currentPage.get() === 1)
    expect(container.scrollTop).toBeLessThan(first.top)

    engine.rebuild({ gap: 32 })
    const rebuilt = engine.viewport.layout.get().boxes.find((b) => b.index === 0)!
    expect(container.scrollTop).toBe(rebuilt.top - 32)
  })

  it('lands a rebuild on the page below an interior gap', async () => {
    // No gap in this fixture has a taller later page, so the most visible page is the one
    // below the gap here; what this pins is that the scroll really runs for a page after the
    // first one (the first is covered by the margin test above).
    const doc = await openFixtureInBrowser('mixed-page-sizes')
    const container = mountContainer(800, 200)
    const engine = mountViewer({ container, document: doc, zoom: 0.25 })
    cleanup.push(() => {
      engine.destroy()
      doc.destroy()
      container.remove()
    })
    await until(() => engine.pages.size > 0)
    const boxes = engine.viewport.layout.get().boxes
    const above = boxes.find((b) => b.index === 1)!
    container.scrollTop = above.top + above.height + 8
    await until(() => engine.viewport.currentPage.get() === 2)

    engine.rebuild({ gap: 32 })
    const rebuilt = engine.viewport.layout.get().boxes.find((b) => b.index === 2)!
    expect(Math.abs(container.scrollTop - (rebuilt.top - 32))).toBeLessThanOrEqual(1)
  })

  it('cleans up on destroy', async () => {
    const { container, engine, onPageUnmount } = await setup()
    await until(() => engine.pages.size > 0)
    const mounted = [...engine.pages.keys()]
    const zoom = engine.viewport.zoom.get()
    engine.destroy()
    expect(engine.pages.size).toBe(0)
    expect(onPageUnmount).toHaveBeenCalledTimes(mounted.length)
    expect(onPageUnmount.mock.calls.map((c: unknown[]) => c[0] as number).sort()).toEqual(
      [...mounted].sort()
    )
    expect(container.querySelector('.ink-page')).toBeNull()
    key(container, '+')
    expect(engine.viewport.zoom.get()).toBe(zoom)
    const calls = onPageUnmount.mock.calls.length
    expect(() => engine.destroy()).not.toThrow()
    expect(onPageUnmount.mock.calls).toHaveLength(calls)
  })

  it('shares a host tool-options registry, so options outlive the engine', async () => {
    const toolOptions = createToolOptions()
    const first = await setup('text-simple', { toolOptions, tools: [shapeTool()] })
    first.engine.tools.set('shape', { kind: 'star', points: 6 })
    first.engine.destroy()
    const next = await setup('text-simple', { toolOptions, tools: [shapeTool()] })
    expect(next.engine.tools.options('shape').get()).toMatchObject({
      kind: 'star',
      points: 6,
    })
  })

  it('reads a host signature library through a getter, so a swap reaches the tool', async () => {
    const empty = createSignatureLibrary(createMemorySignatureStore())
    const next = createSignatureLibrary(
      createMemorySignatureStore([
        {
          id: 'sig',
          kind: 'ink',
          inklist: [
            [
              { x: 0, y: 0 },
              { x: 1, y: 1 },
            ],
          ],
          aspect: 2,
        },
      ])
    )
    await next.refresh()
    let current: SignatureLibrary = empty
    const { doc, container, engine } = await setup('text-simple', {
      zoom: 1,
      signatureLibrary: () => current,
      tools: [signatureTool()],
    })
    expect(engine.signatures).toBe(empty)
    current = next
    expect(engine.signatures).toBe(next)
    engine.tools.set('signature', { templateId: 'sig' })
    await until(() => engine.viewport.hostFor(0) !== undefined)
    const h = engine.viewport.hostFor(0)!.getBoundingClientRect()
    for (const type of ['pointerdown', 'pointerup'] as const)
      container.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          clientX: h.left + 200,
          clientY: h.top + 200,
          button: 0,
          buttons: type === 'pointerup' ? 0 : 1,
          pointerId: 1,
          isPrimary: true,
        })
      )
    expect(doc.annotations.list.get()).toMatchObject([
      { type: 'ink', subject: 'Signature' },
    ])
  })

  it('draws the icon of an embedded note the file gives no appearance', async () => {
    // PDF.js paints no note without an appearance stream, so the overlay draws its icon.
    const { container } = await setup('annotated-notes-threaded', { zoom: 1 })
    await until(
      () => container.querySelector('[data-annotation][data-type="text"]') !== null
    )
    const notes = [
      ...container.querySelectorAll<HTMLElement>('[data-annotation][data-type="text"]'),
    ]
    expect(notes.length).toBeGreaterThan(0)
    for (const note of notes) expect(note.querySelector('.ink-note-icon')).not.toBeNull()
  })

  it('draws an embedded note that has no colour in the file in the default colour', async () => {
    // The file gives these notes no /C, so each takes the default note colour; a note that does
    // carry one is drawn in it (overlay.browser.test.ts).
    const { doc, container } = await setup('annotated-notes-threaded', { zoom: 1 })
    await until(
      () => container.querySelector('[data-annotation][data-type="text"]') !== null
    )
    const notes = doc.annotations.list
      .get()
      .filter((a) => a.type === 'text' && a.hasAppearance === false && !a.inReplyTo)
    expect(notes.length).toBeGreaterThan(0)
    for (const note of notes) {
      expect(note.color?.toLowerCase()).toBe('#f2c230')
      const square = container.querySelector(
        `[data-annotation="${note.id}"] path.ink-note-icon`
      )!
      expect(square.getAttribute('fill')?.toLowerCase()).toBe('#f2c230')
    }
  })

  it('leaves an embedded note with its own appearance to the canvas', async () => {
    const { container } = await setup('note-icon-ap', { zoom: 1 })
    await until(
      () => container.querySelector('[data-annotation][data-type="text"]') !== null
    )
    const note = container.querySelector<HTMLElement>(
      '[data-annotation][data-type="text"]'
    )!
    expect(note.querySelector('.ink-note-icon')).toBeNull()
    expect(note.querySelector('[data-ink-hit]')).not.toBeNull()
  })

  it('renders annotation shells for the host when customAnnotations is on', async () => {
    const { container, engine } = await setup('annotated-notes-threaded', {
      zoom: 1,
      customAnnotations: true,
    })
    await until(() => container.querySelector('[data-annotation][data-custom]') !== null)
    engine.rebuild({ customAnnotations: false })
    await until(() => container.querySelector('[data-annotation]') !== null)
    expect(container.querySelector('[data-annotation][data-custom]')).toBeNull()
  })

  it('customDrafts publishes the live draft and clears it on release', async () => {
    const { container, engine } = await setup('text-simple', {
      customDrafts: true,
      tools: [redactAreaTool()],
    })
    expect(engine.draft.get()).toBeNull()
    const release = await startDraft(container, engine)
    const d = engine.draft.get()
    expect(d).toMatchObject({
      page: 0,
      tool: 'redact-area',
      rect: { left: 40, top: 40, width: 50, height: 40 },
    })
    expect(d!.element.hasAttribute('data-custom')).toBe(true)
    expect(d!.element.isConnected).toBe(true)
    release()
    expect(engine.draft.get()).toBeNull()
  })

  it('without customDrafts the draft is never published', async () => {
    const { container, engine } = await setup('text-simple', {
      tools: [redactAreaTool()],
    })
    const seen: unknown[] = []
    engine.draft.subscribe((d) => seen.push(d))
    const release = await startDraft(container, engine)
    expect(container.querySelector('[data-ink-draft]:not([data-custom])')).not.toBeNull()
    release()
    expect(seen).toEqual([])
    expect(engine.draft.get()).toBeNull()
  })

  it('a rebuild mid-drag clears the published draft', async () => {
    const { container, engine } = await setup('text-simple', {
      customDrafts: true,
      tools: [redactAreaTool()],
    })
    await startDraft(container, engine)
    expect(engine.draft.get()).not.toBeNull()
    engine.rebuild({ customDrafts: true })
    expect(engine.draft.get()).toBeNull()
    expect(container.querySelector('[data-ink-draft]')).toBeNull()
  })

  it('clears the published draft when its page scrolls out and unmounts', async () => {
    const { container, engine } = await setup('text-simple', {
      zoom: 1,
      buffer: 1,
      customDrafts: true,
      tools: [redactAreaTool()],
    })
    await startDraft(container, engine)
    const element = engine.draft.get()!.element
    const layout = engine.viewport.layout.get()
    container.scrollTop = layout.boxes[layout.boxes.length - 1]!.top
    container.dispatchEvent(new Event('scroll'))
    await until(() => engine.viewport.hostFor(0) === undefined)
    expect(element.isConnected).toBe(false)
    expect(engine.draft.get()).toBeNull()
  })

  it('rebuild turns host drafts on and off', async () => {
    const { container, engine } = await setup('text-simple', {
      tools: [redactAreaTool()],
    })
    engine.rebuild({ customDrafts: true })
    let release = await startDraft(container, engine)
    expect(engine.draft.get()).not.toBeNull()
    release()
    engine.rebuild({ customDrafts: false })
    release = await startDraft(container, engine)
    expect(engine.draft.get()).toBeNull()
    expect(container.querySelector('[data-ink-draft][data-custom]')).toBeNull()
    expect(container.querySelector('[data-ink-draft]')).not.toBeNull()
    release()
  })

  it('re-applies decorations on redecorate when only their output changed', async () => {
    let flag = 'on'
    const { container, engine } = await setup('annotated-notes-threaded', {
      zoom: 1,
      decorateAnnotation: () => ({ data: { 'my-flag': flag } }),
    })
    await until(() => container.querySelector('[data-annotation]') !== null)
    const els = [...container.querySelectorAll<HTMLElement>('[data-annotation]')]
    expect(els.map((el) => el.dataset.myFlag)).toEqual(els.map(() => 'on'))
    flag = 'off'
    engine.redecorate()
    expect(els.map((el) => el.dataset.myFlag)).toEqual(els.map(() => 'off'))
  })
})

describe('text selection', () => {
  let style: HTMLStyleElement
  beforeAll(() => {
    style = document.createElement('style')
    style.textContent = TEXT_LAYER_CSS
    document.head.append(style)
  })
  afterAll(() => style.remove())
  afterEach(() => window.getSelection()?.removeAllRanges())

  /** Waits for `pages` to mount with their text layers. */
  async function textReady(engine: ViewerEngine, pages = [0, 1]): Promise<void> {
    await until(() => pages.every((p) => engine.pages.has(p)))
    await Promise.all(pages.map((p) => engine.pages.get(p)!.textLayer.ready))
  }

  /** The text layer span on `page` holding `text`. */
  function span(container: HTMLElement, page: number, text = 'QQ123456C'): HTMLElement {
    return [
      ...container.querySelectorAll<HTMLElement>(
        `.ink-page[data-page="${page}"] [data-ink-text-layer] span`
      ),
    ].find((s) => s.textContent?.includes(text))!
  }

  /** Selects from the number on page 0 to the end of the number on page 1. */
  function selectAcross(container: HTMLElement): HTMLElement {
    const first = span(container, 0)
    const last = span(container, 1)
    window.getSelection()!.setBaseAndExtent(first, 0, last, last.childNodes.length)
    return last
  }

  /** What the tools mark: the selection quads they read. */
  function toolQuads(engine: ViewerEngine, container: HTMLElement) {
    return getSelectionQuads(container, (host) => {
      const page = Number(host.dataset.page)
      return { page, transform: engine.viewport.transformFor(page) }
    })
  }

  function release(container: HTMLElement, at: HTMLElement): void {
    const r = at.getBoundingClientRect()
    for (const type of ['pointerdown', 'pointerup'] as const)
      container.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          clientX: r.right,
          clientY: r.bottom,
          button: 0,
          buttons: type === 'pointerup' ? 0 : 1,
          pointerId: 1,
          isPrimary: true,
        })
      )
  }

  /** The fields two marks share: all but their ids and dates. */
  const fields = (a: Annotation) => {
    const { id: _id, createdAt: _c, modifiedAt: _m, ...rest } = a
    return rest
  }

  const escape = (el: Element): KeyboardEvent => {
    const e = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    })
    el.dispatchEvent(e)
    return e
  }

  it('textSelection matches what the tools would mark', async () => {
    const { container, engine } = await setup()
    await textReady(engine)
    expect(engine.textSelection.get()).toBeNull()
    selectAcross(container)
    await until(() => engine.textSelection.get() !== null)
    const state = engine.textSelection.get()!
    expect(state.pages.map((p) => p.page)).toEqual([0, 1])
    expect(state.pages).toEqual(toolQuads(engine, container))
  })

  it.each([
    ['redact', 'redact-area'],
    ['highlight', 'highlight'],
  ] as const)("markSelection('%s') equals the %s tool's result", async (type, tool) => {
    const { doc, container, engine } = await setup('text-simple', {
      tools: [redactAreaTool(), highlightTool()],
    })
    await textReady(engine)
    selectAcross(container)
    await until(() => engine.textSelection.get() !== null)
    const ids = engine.markSelection(type)
    expect(ids).toHaveLength(2)
    const marked = doc.annotations.list.get()
    expect(marked.map((a) => a.id)).toEqual(ids)
    expect(marked.map((a) => [a.type, a.page])).toEqual([
      [type, 0],
      [type, 1],
    ])
    expect(doc.annotations.selection.get()).toEqual(ids)
    expect(window.getSelection()!.rangeCount).toBe(0)
    expect(engine.textSelection.get()).toBeNull()
    // One undo removes every page's mark.
    doc.history.undo()
    expect(doc.annotations.list.get()).toEqual([])

    engine.tools.set(tool)
    const last = selectAcross(container)
    release(container, last)
    await settle()
    const made = doc.annotations.list.get()
    expect(made).toHaveLength(2)
    expect(made.map(fields)).toEqual(marked.map(fields))
  })

  it('marks the snapshot after the DOM selection collapsed', async () => {
    const { doc, container, engine } = await setup()
    await textReady(engine)
    selectAcross(container)
    await until(() => engine.textSelection.get() !== null)
    const seen = engine.textSelection.get()!
    // A press on a selection menu's button holds the value while the press collapses the
    // DOM selection.
    const menu = document.createElement('div')
    menu.dataset.inkSelectionMenu = ''
    const button = document.createElement('button')
    menu.append(button)
    document.body.append(menu)
    cleanup.push(() => menu.remove())
    button.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, button: 0 })
    )
    window.getSelection()!.removeAllRanges()
    await settle()
    expect(engine.textSelection.get()).toBe(seen)
    const ids = engine.markSelection('underline')
    expect(doc.annotations.list.get().map((a) => [a.id, a.type, a.page])).toEqual([
      [ids[0], 'underline', 0],
      [ids[1], 'underline', 1],
    ])
    expect(
      doc.annotations.list.get().map((a) => (a as { quads: unknown }).quads)
    ).toEqual(seen.pages.map((p) => p.quads))
  })

  it('returns [] with nothing selected', async () => {
    const { doc, engine } = await setup()
    await textReady(engine)
    expect(engine.markSelection('redact')).toEqual([])
    expect(doc.annotations.list.get()).toEqual([])
  })

  it('controlled mode proposes the adds', async () => {
    const proposed: Annotation[][] = []
    const { doc, container, engine } = await setup(
      'text-simple',
      {},
      {
        annotations: {
          mode: 'controlled',
          initial: [],
          onChange: (next) => proposed.push(next),
        },
      }
    )
    await textReady(engine)
    selectAcross(container)
    await until(() => engine.textSelection.get() !== null)
    const ids = engine.markSelection('strikeout', { contents: 'Check' })
    expect(ids).toHaveLength(2)
    const last = proposed.at(-1)!
    expect(last.map((a) => [a.id, a.type, a.page, a.contents])).toEqual([
      [ids[0], 'strikeout', 0, 'Check'],
      [ids[1], 'strikeout', 1, 'Check'],
    ])
    // Nothing shows until the host pushes the list back.
    expect(doc.annotations.list.get()).toEqual([])
  })

  it('is null under the highlight tool and while editing is paused', async () => {
    const { doc, container, engine } = await setup('text-simple', {
      tools: [highlightTool()],
    })
    await textReady(engine)
    selectAcross(container)
    await until(() => engine.textSelection.get() !== null)
    engine.tools.set('highlight')
    expect(engine.textSelection.get()).toBeNull()
    expect(engine.markSelection('highlight')).toEqual([])
    selectAcross(container)
    engine.tools.set('select-text')
    expect(engine.textSelection.get()).not.toBeNull()

    const busy = redactionApplying(doc.annotations)
    busy.set(true)
    cleanup.unshift(() => busy.set(false))
    expect(engine.textSelection.get()).toBeNull()
    busy.set(false)
    expect(engine.textSelection.get()).not.toBeNull()
  })

  it('a held selection goes null and marks nothing once editing pauses', async () => {
    const { doc, container, engine } = await setup()
    await textReady(engine)
    selectAcross(container)
    await until(() => engine.textSelection.get() !== null)
    const menu = document.createElement('div')
    menu.dataset.inkSelectionMenu = ''
    const button = document.createElement('button')
    menu.append(button)
    document.body.append(menu)
    cleanup.push(() => menu.remove())
    button.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, button: 0 })
    )
    const busy = redactionApplying(doc.annotations)
    busy.set(true)
    cleanup.unshift(() => busy.set(false))
    expect(engine.textSelection.get()).toBeNull()
    expect(engine.markSelection('redact')).toEqual([])
    expect(doc.annotations.list.get()).toEqual([])
  })

  it('a held selection goes null and marks nothing after a tool switch', async () => {
    const { doc, container, engine } = await setup('text-simple', {
      tools: [highlightTool()],
    })
    await textReady(engine)
    selectAcross(container)
    await until(() => engine.textSelection.get() !== null)
    const menu = document.createElement('div')
    menu.dataset.inkSelectionMenu = ''
    document.body.append(menu)
    cleanup.push(() => menu.remove())
    menu.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, button: 0 })
    )
    engine.tools.set('highlight')
    expect(engine.textSelection.get()).toBeNull()
    expect(engine.markSelection('underline')).toEqual([])
    expect(doc.annotations.list.get()).toEqual([])
  })

  it('marks in one toolHistory batch when one is given', async () => {
    const batch = vi.fn((fn: () => void) => fn())
    const { doc, container, engine } = await setup('text-simple', {
      toolHistory: { batch },
    })
    await textReady(engine)
    selectAcross(container)
    await until(() => engine.textSelection.get() !== null)
    batch.mockClear()
    const ids = engine.markSelection('highlight')
    expect(ids).toHaveLength(2)
    expect(batch).toHaveBeenCalledOnce()
    expect(doc.annotations.list.get().map((a) => a.id)).toEqual(ids)
  })

  it('sets the type-specific overrides', async () => {
    const { doc, container, engine } = await setup()
    await textReady(engine)
    selectAcross(container)
    await until(() => engine.textSelection.get() !== null)
    const ids = engine.markSelection('redact', {
      interiorColor: '#123456',
      overlayText: 'Withheld',
    })
    expect(
      doc.annotations.list
        .get()
        .map((a) => [a.id, a.type === 'redact' && a.interiorColor])
    ).toEqual(ids.map((id) => [id, '#123456']))
    expect(
      doc.annotations.list.get().map((a) => a.type === 'redact' && a.overlayText)
    ).toEqual(['Withheld', 'Withheld'])
    // `pnpm typecheck` covers this call: a highlight has no fill colour.
    // @ts-expect-error `interiorColor` belongs to a redaction, not a highlight.
    expect(engine.markSelection('highlight', { interiorColor: '#123456' })).toEqual([])
  })

  it('Escape clears the selection', async () => {
    const { container, engine } = await setup()
    await textReady(engine)
    selectAcross(container)
    await until(() => engine.textSelection.get() !== null)
    // An Escape something in the viewer handled, even from the document, is left alone.
    const consume = (e: KeyboardEvent) => e.preventDefault()
    document.addEventListener('keydown', consume)
    escape(container)
    document.removeEventListener('keydown', consume)
    expect(engine.textSelection.get()).not.toBeNull()
    expect(window.getSelection()!.isCollapsed).toBe(false)

    const e = escape(span(container, 0))
    expect(e.defaultPrevented).toBe(true)
    expect(engine.textSelection.get()).toBeNull()
    expect(window.getSelection()!.rangeCount).toBe(0)
    // With nothing selected, Escape is not taken.
    expect(escape(container).defaultPrevented).toBe(false)
  })

  it('unmounting a selected page shrinks the state', async () => {
    const { container, engine } = await setup('text-simple', { zoom: 1, buffer: 0 })
    const boxes = () => engine.viewport.layout.get().boxes
    // The bottom of page 0 and the top of page 1 in view, so both mount.
    container.scrollTop = boxes()[1]!.top - 300
    await textReady(engine)
    selectAcross(container)
    await until(() => engine.textSelection.get()?.pages.length === 2)
    container.scrollTop = boxes()[1]!.top + 100
    await until(() => !engine.pages.has(0))
    await until(() => engine.textSelection.get()?.pages.length !== 2)
    expect(engine.textSelection.get()?.pages.map((p) => p.page) ?? []).not.toContain(0)
  })

  it('two viewers keep separate selections', async () => {
    const a = await setup()
    const b = await setup()
    await textReady(a.engine)
    await textReady(b.engine)
    selectAcross(a.container)
    await until(() => a.engine.textSelection.get() !== null)
    expect(b.engine.textSelection.get()).toBeNull()
    expect(b.engine.markSelection('redact')).toEqual([])
    selectAcross(b.container)
    await until(() => b.engine.textSelection.get() !== null)
    await until(() => a.engine.textSelection.get() === null)
    // Clearing one viewer's selection leaves the other's ranges alone.
    a.engine.clearTextSelection()
    expect(window.getSelection()!.isCollapsed).toBe(false)
    expect(b.engine.textSelection.get()).not.toBeNull()
  })

  it('keeps one readable across a rebuild and is null after destroy', async () => {
    const { container, engine } = await setup()
    await textReady(engine)
    const readable = engine.textSelection
    selectAcross(container)
    await until(() => engine.textSelection.get() !== null)
    engine.rebuild({ gap: 24 })
    expect(engine.textSelection).toBe(readable)
    expect(readable.get()).toBeNull()
    await textReady(engine)
    selectAcross(container)
    await until(() => readable.get() !== null)
    engine.destroy()
    expect(readable.get()).toBeNull()
    expect(engine.markSelection('redact')).toEqual([])
  })
})

describe('links and forms options', () => {
  const canvasShown = (container: HTMLElement) =>
    until(() => container.querySelector('.ink-page[data-page="0"] canvas') !== null)

  it('links: false mounts no links, and a rebuild brings them back', async () => {
    const { container, engine } = await setup('links', { links: false })
    await canvasShown(container)
    await settle()
    expect(container.querySelector('[data-ink-link-layer]')).toBeNull()
    expect(container.querySelector('.ink-link')).toBeNull()
    expect(engine.pages.get(0)!.links).toBeUndefined()
    engine.rebuild({ links: true })
    await until(() => container.querySelector('.ink-link') !== null)
  })

  it('forms: readonly shows the fields and gives them no input or Tab stop', async () => {
    const { container, engine } = await setup('form-fields', { forms: 'readonly' })
    await until(() => container.querySelector('.ink-form-control') !== null)
    await settle()
    const controls = () => [
      ...container.querySelectorAll<HTMLElement>('.ink-form-control'),
    ]
    const boxes = () => [...container.querySelectorAll<HTMLElement>('.ink-form-widget')]
    expect(controls().length).toBeGreaterThan(1)
    expect(controls().every((c) => c.tabIndex === -1)).toBe(true)
    expect(boxes().every((b) => b.style.pointerEvents === 'none')).toBe(true)
    engine.rebuild({ forms: 'editable' })
    await until(() => controls().some((c) => c.tabIndex === 0))
    expect(boxes().some((b) => b.style.pointerEvents === 'auto')).toBe(true)
  })

  it('forms: off mounts no fields and leaves them to the canvas', async () => {
    const { container, engine } = await setup('form-fields', { forms: 'off' })
    await canvasShown(container)
    await settle()
    expect(container.querySelector('[data-ink-form-layer]')).toBeNull()
    expect(container.querySelector('.ink-form-control')).toBeNull()
    const mount = engine.pages.get(0)!
    expect(mount.form).toBeUndefined()
    // The canvas leaves no widget out: it draws them as the file does.
    expect(mount.renderer.leftOut.get().size).toBe(0)
    engine.rebuild({ forms: 'editable' })
    await until(() => container.querySelector('.ink-form-control') !== null)
    await until(() => engine.pages.get(0)!.renderer.leftOut.get().size > 0)
  })
})
