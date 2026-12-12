import themeCss from '@inkbar/theme/theme.css?inline'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { page as browserPage } from 'vitest/browser'

import { template } from '../messages'
import standardCallout from '../model/annotations/__fixtures__/standard-callout.json'
import {
  calloutStroke,
  freeTextBox,
  withCalloutBounds,
} from '../model/annotations/callout'
import { cssVariableDefaults, staticDefaults } from '../model/annotations/defaults'
import { describeDrawing } from '../model/annotations/drawing/describe'
import { isTextMarkup } from '../model/annotations/edit'
import { createHistory } from '../model/annotations/history'
import { importAnnotations } from '../model/annotations/json'
import { createAnnotationStore } from '../model/annotations/store'
import { oneOfEach } from '../test-support/annotations'
import { renderRegion } from '../test-support/render-region'

import { drawContext } from './drawing-context'
import { createMessageState } from './messages-state'
import { createOverlay, type OverlayOptions } from './overlay'
import { handleBox, renderAnnotationContent, renderHitArea } from './overlay-render'
import { createPageMount } from './page-mount'
import {
  mountContainer,
  openFixtureInBrowser,
  parkPointer,
  TEXT_LAYER_CSS,
} from './test-utils'
import { FONT_STACKS } from './text-fonts'
import { createPageTransform } from './transform'

import type { PageInfo } from '../model/pages'

const page: PageInfo = {
  index: 0,
  box: { x: 0, y: 0, width: 612, height: 792 },
  rotate: 0,
  userUnit: 1,
  width: 612,
  height: 792,
}
const quads = [
  {
    p1: { x: 72, y: 715 },
    p2: { x: 300, y: 715 },
    p3: { x: 72, y: 695 },
    p4: { x: 300, y: 695 },
  },
]
const cleanup: (() => void)[] = []
afterEach(() => cleanup.splice(0).forEach((f) => f()))

function setup(zoom = 1) {
  const store = createAnnotationStore({
    mode: { mode: 'uncontrolled' },
    defaults: staticDefaults,
  })
  const host = mountContainer(612 * zoom, 792 * zoom)
  const onActivate = vi.fn()
  const overlay = createOverlay({
    host,
    page: 0,
    store,
    transform: createPageTransform(page, zoom, 0),
    onActivate,
  })
  cleanup.push(() => (overlay.destroy(), host.remove()))
  return { store, host, overlay, onActivate }
}

/** A page point (user space, zoom 1) as a point in the local space of annotation `id`'s svg. */
function overlayPoint(
  overlay: { elementFor(id: string): HTMLElement | undefined },
  id: string,
  x: number,
  y: number
): DOMPoint {
  const box = overlay.elementFor(id)!.getBoundingClientRect()
  const origin = overlay.elementFor(id)!.parentElement!.getBoundingClientRect()
  return new DOMPoint(origin.left + x - box.left, origin.top + (792 - y) - box.top)
}

describe('createOverlay', () => {
  describe('decorate', () => {
    const rect = { x: 72, y: 600, width: 100, height: 20 }
    function decorated(decorate: OverlayOptions['decorate']) {
      const messages = createMessageState()
      const store = createAnnotationStore({
        mode: { mode: 'uncontrolled' },
        defaults: staticDefaults,
      })
      const host = mountContainer(612, 792)
      const overlay = createOverlay({
        host,
        page: 0,
        store,
        transform: createPageTransform(page, 1, 0),
        messages,
        ...(decorate ? { decorate } : {}),
      })
      cleanup.push(() => (overlay.destroy(), host.remove()))
      const elementOf = (id: string) =>
        host.querySelector<HTMLElement>(`[data-annotation="${id}"]`)!
      return { store, overlay, elementOf, messages }
    }

    it('applies data attributes and classes from decorate', () => {
      const { store, elementOf } = decorated(() => ({
        data: { 'my-flag': 'on' },
        classes: ['my-mark'],
      }))
      const a = store.add({ type: 'square', page: 0, rect })
      const el = elementOf(a.id)
      expect(el.dataset.myFlag).toBe('on')
      expect(el.classList.contains('my-mark')).toBe(true)
      expect(el.classList.contains('ink-annotation')).toBe(true)
    })

    it('removes data attributes and classes a later decoration drops', () => {
      const { store, elementOf } = decorated((a) =>
        a.contents === 'plain'
          ? undefined
          : { data: { 'my-flag': 'on' }, classes: ['my-mark'] }
      )
      const a = store.add({ type: 'square', page: 0, rect })
      const el = elementOf(a.id)
      expect(el.dataset.myFlag).toBe('on')
      expect(el.classList.contains('my-mark')).toBe(true)
      store.update(a.id, { contents: 'plain' })
      expect(el.hasAttribute('data-my-flag')).toBe(false)
      expect(el.classList.contains('my-mark')).toBe(false)
      expect(el.classList.contains('ink-annotation')).toBe(true)
    })

    it("ignores decorations that clash with core's own attributes", () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      cleanup.push(() => warn.mockRestore())
      const { store, elementOf } = decorated(() => ({
        data: { state: 'x', type: 'y', annotation: 'z', 'Bad Key': '1' },
        classes: ['ink-annotation', 'ink-x'],
      }))
      const a = store.add({ type: 'square', page: 0, rect })
      store.update(a.id, { contents: 'again' })
      const el = elementOf(a.id)
      expect(el.dataset.state).toBe('idle')
      expect(el.dataset.type).toBe('square')
      expect(el.dataset.annotation).toBe(a.id)
      expect(
        [...el.attributes].some((at) => at.name.toLowerCase().startsWith('data-bad'))
      ).toBe(false)
      expect([...el.classList].filter((c) => c.startsWith('ink-'))).toEqual([
        'ink-annotation',
      ])
      // Once per key or class, however often it renders.
      for (const what of [
        'data key "state"',
        'data key "type"',
        'data key "annotation"',
        'data key "Bad Key"',
        'class "ink-annotation"',
        'class "ink-x"',
      ]) {
        const calls = warn.mock.calls.filter(([message]) =>
          String(message).includes(`skipped ${what}:`)
        )
        expect(calls, what).toHaveLength(1)
      }
    })

    it('writes the title as title and removes it when dropped', () => {
      const { store, elementOf } = decorated((a) =>
        a.contents === 'plain' ? undefined : { title: 'Highlighted by Sam' }
      )
      const a = store.add({ type: 'square', page: 0, rect })
      const el = elementOf(a.id)
      expect(el.title).toBe('Highlighted by Sam')
      store.update(a.id, { contents: 'plain' })
      expect(el.hasAttribute('title')).toBe(false)
    })

    it('keeps the title through a change of words', () => {
      const { store, elementOf, messages } = decorated(() => ({
        title: 'Highlighted by Sam',
      }))
      const a = store.add({ type: 'square', page: 0, rect })
      messages.setMessages({ annotations: { square: 'Box' } })
      const el = elementOf(a.id)
      expect(el.getAttribute('aria-label')).toBe('Box')
      expect(el.title).toBe('Highlighted by Sam')
    })

    it('writes the description as aria-description and removes it when dropped', () => {
      const { store, elementOf } = decorated((a) =>
        a.contents === 'plain' ? undefined : { description: 'Flagged for review' }
      )
      const a = store.add({ type: 'square', page: 0, rect })
      const el = elementOf(a.id)
      expect(el.getAttribute('aria-description')).toBe('Flagged for review')
      expect(el.getAttribute('aria-label')).toBe('Rectangle')
      store.update(a.id, { contents: 'plain' })
      expect(el.hasAttribute('aria-description')).toBe(false)
    })

    it('re-applies decorations on redecorate without an annotation change', () => {
      let flag = 'on'
      const { store, overlay, elementOf } = decorated(() =>
        flag === 'off'
          ? undefined
          : { data: { 'my-flag': flag }, classes: [`my-${flag}`], description: flag }
      )
      const a = store.add({ type: 'square', page: 0, rect })
      const el = elementOf(a.id)
      expect(el.dataset.myFlag).toBe('on')
      flag = 'later'
      overlay.redecorate()
      expect(el.dataset.myFlag).toBe('later')
      expect(el.classList.contains('my-later')).toBe(true)
      expect(el.classList.contains('my-on')).toBe(false)
      expect(el.getAttribute('aria-description')).toBe('later')
      flag = 'off'
      overlay.redecorate()
      expect(el.hasAttribute('data-my-flag')).toBe(false)
      expect(el.classList.contains('my-later')).toBe(false)
      expect(el.hasAttribute('aria-description')).toBe(false)
      expect(elementOf(a.id)).toBe(el)
    })

    it('renders the annotation without decoration when decorateAnnotation throws', () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      cleanup.push(() => error.mockRestore())
      const { store, elementOf } = decorated(() => {
        throw new Error('boom')
      })
      const a = store.add({ type: 'square', page: 0, rect })
      const el = elementOf(a.id)
      expect(el).not.toBeNull()
      expect(el.dataset.type).toBe('square')
      expect(el.dataset.state).toBe('idle')
      expect(el.className).toBe('ink-annotation')
      expect(error).toHaveBeenCalledTimes(1)
    })
  })

  it('renders annotations for its page with the data-attribute contract and geometry', () => {
    const { store, host } = setup(2)
    const hl = store.add({ type: 'highlight', page: 0, quads, author: 'Ed' })
    store.add({ type: 'text', page: 1, rect: { x: 0, y: 0, width: 20, height: 20 } })
    const redact = store.add({
      type: 'redact',
      page: 0,
      rect: { x: 72, y: 600, width: 100, height: 20 },
    })
    const els = host.querySelectorAll('[data-annotation]')
    expect(els).toHaveLength(2)
    const el = host.querySelector(`[data-annotation="${hl.id}"]`) as HTMLElement
    expect(el.dataset.type).toBe('highlight')
    expect(el.dataset.state).toBe('idle')
    expect(el.dataset.source).toBe('session')
    expect(el.getAttribute('role')).toBe('button')
    expect(el.getAttribute('aria-label')).toBe('Highlight by Ed')
    expect(el.style.left).toBe('144px')
    expect(el.style.top).toBe(`${(792 - 715) * 2}px`)
    expect(el.style.width).toBe('456px')
    expect(el.querySelector('svg polygon')).not.toBeNull()
    const r = host.querySelector(`[data-annotation="${redact.id}"]`) as HTMLElement
    expect(r.getAttribute('aria-label')).toBe('Redaction')
  })

  it('reflects selection and hover in data-state and aria-pressed', () => {
    const { store, host } = setup()
    const a = store.add({
      type: 'text',
      page: 0,
      rect: { x: 10, y: 10, width: 20, height: 20 },
    })
    const el = host.querySelector(`[data-annotation="${a.id}"]`) as HTMLElement
    el.dispatchEvent(new PointerEvent('pointerenter'))
    expect(el.dataset.state).toBe('hover')
    store.select([a.id])
    expect(el.dataset.state).toBe('selected')
    expect(el.getAttribute('aria-pressed')).toBe('true')
    store.select([])
    el.dispatchEvent(new PointerEvent('pointerleave'))
    expect(el.dataset.state).toBe('idle')
  })

  it('keyboard: enter activates, delete removes unless locked, arrows move focus, escape clears', () => {
    const { store, host, onActivate } = setup()
    const top = store.add({
      type: 'text',
      page: 0,
      rect: { x: 10, y: 700, width: 20, height: 20 },
    })
    const bottom = store.add({
      type: 'text',
      page: 0,
      rect: { x: 10, y: 100, width: 20, height: 20 },
    })
    const locked = store.add({
      type: 'text',
      page: 0,
      rect: { x: 300, y: 100, width: 20, height: 20 },
    })
    store.update(locked.id, { locked: true })
    const topEl = host.querySelector(`[data-annotation="${top.id}"]`) as HTMLElement
    topEl.focus()
    topEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(store.selection.get()).toEqual([top.id])
    expect(onActivate).toHaveBeenCalledWith(top.id)
    topEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    expect(document.activeElement?.getAttribute('data-annotation')).toBe(bottom.id)
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    )
    expect(store.selection.get()).toEqual([])
    const lockedEl = host.querySelector(`[data-annotation="${locked.id}"]`) as HTMLElement
    expect(lockedEl.dataset.locked).toBe('')
    lockedEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))
    expect(store.get(locked.id)).toBeDefined()
    topEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))
    expect(store.get(top.id)).toBeUndefined()
    expect(host.querySelector(`[data-annotation="${top.id}"]`)).toBeNull()
  })

  it('update re-projects geometry and custom annotations get no default content', () => {
    const store = createAnnotationStore({
      mode: { mode: 'uncontrolled' },
      defaults: staticDefaults,
    })
    const host = mountContainer(612, 792)
    const overlay = createOverlay({
      host,
      page: 0,
      store,
      transform: createPageTransform(page, 1, 0),
      isCustom: (a) => a.type === 'text',
    })
    cleanup.push(() => (overlay.destroy(), host.remove()))
    const a = store.add({
      type: 'text',
      page: 0,
      rect: { x: 100, y: 100, width: 20, height: 20 },
    })
    const el = overlay.elementFor(a.id)!
    expect(el.dataset.custom).toBe('')
    expect(el.childElementCount).toBe(0)
    overlay.update(createPageTransform(page, 2, 0))
    expect(el.style.left).toBe('200px')
  })

  it('primary pointerdown selects and activates without reaching the page root', () => {
    const { store, host, overlay, onActivate } = setup()
    const a = store.add({
      type: 'text',
      page: 0,
      rect: { x: 10, y: 10, width: 20, height: 20 },
    })
    const onRoot = vi.fn()
    host.addEventListener('pointerdown', onRoot)
    const el = overlay.elementFor(a.id)!
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 2 }))
    expect(store.selection.get()).toEqual([])
    expect(onActivate).not.toHaveBeenCalled()
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
    expect(store.selection.get()).toEqual([a.id])
    expect(onActivate).toHaveBeenCalledWith(a.id)
    expect(onRoot).toHaveBeenCalledTimes(1)
  })

  it('space activates; roving tabindex follows selection on this page', () => {
    const { store, overlay, onActivate } = setup()
    const a = store.add({
      type: 'text',
      page: 0,
      rect: { x: 10, y: 10, width: 20, height: 20 },
    })
    const b = store.add({
      type: 'text',
      page: 0,
      rect: { x: 100, y: 10, width: 20, height: 20 },
    })
    const other = store.add({
      type: 'text',
      page: 1,
      rect: { x: 10, y: 10, width: 20, height: 20 },
    })
    const ea = overlay.elementFor(a.id)!
    const eb = overlay.elementFor(b.id)!
    expect([ea.tabIndex, eb.tabIndex]).toEqual([0, 0])
    store.select([other.id])
    expect([ea.tabIndex, eb.tabIndex]).toEqual([0, 0])
    eb.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))
    expect(store.selection.get()).toEqual([b.id])
    expect(onActivate).toHaveBeenCalledWith(b.id)
    expect([ea.tabIndex, eb.tabIndex]).toEqual([-1, 0])
    expect(ea.getAttribute('aria-pressed')).toBe('false')
  })

  it('orders arrow navigation top to bottom, then left to right, in user space', () => {
    const { store, overlay } = setup()
    const right = store.add({
      type: 'text',
      page: 0,
      rect: { x: 300, y: 400, width: 20, height: 20 },
    })
    const bottom = store.add({
      type: 'text',
      page: 0,
      rect: { x: 10, y: 100, width: 20, height: 20 },
    })
    const left = store.add({
      type: 'text',
      page: 0,
      rect: { x: 10, y: 400, width: 20, height: 20 },
    })
    const top = store.add({
      type: 'text',
      page: 0,
      rect: { x: 500, y: 700, width: 20, height: 20 },
    })
    const focused = () => document.activeElement?.getAttribute('data-annotation')
    overlay.elementFor(top.id)!.focus()
    const seen = [focused()]
    for (let i = 0; i < 4; i++) {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })
      )
      seen.push(focused())
    }
    expect(seen).toEqual([top.id, left.id, right.id, bottom.id, bottom.id])
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })
    )
    expect(focused()).toBe(right.id)
    // Tab order matches reading order too.
    const order = [...overlay.element.querySelectorAll('[data-annotation]')].map((e) =>
      e.getAttribute('data-annotation')
    )
    expect(order).toEqual([top.id, left.id, right.id, bottom.id])
  })

  it('keeps focus on a surviving neighbour when the focused annotation is removed', () => {
    const { store, overlay } = setup()
    const a = store.add({
      type: 'text',
      page: 0,
      rect: { x: 10, y: 700, width: 20, height: 20 },
    })
    const b = store.add({
      type: 'text',
      page: 0,
      rect: { x: 10, y: 400, width: 20, height: 20 },
    })
    overlay.elementFor(a.id)!.focus()
    store.remove(a.id)
    expect(document.activeElement).toBe(overlay.elementFor(b.id))
  })

  it('moves focus to the scroll element when the last annotation on the page is removed', () => {
    const { store, host, overlay } = setup()
    // The viewport container the page host lives in, focusable like InkViewport's.
    const scroll = document.createElement('div')
    scroll.dataset.inkViewport = ''
    scroll.tabIndex = 0
    document.body.append(scroll)
    scroll.append(host)
    cleanup.push(() => scroll.remove())
    const only = store.add({
      type: 'text',
      page: 0,
      rect: { x: 10, y: 700, width: 20, height: 20 },
    })
    const el = overlay.elementFor(only.id)!
    el.focus()
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))
    expect(store.get(only.id)).toBeUndefined()
    expect(document.activeElement).toBe(scroll)
  })

  it('makes a scroll container without tabindex focusable before falling back to it', () => {
    const { store, host, overlay } = setup()
    const scroll = document.createElement('div')
    scroll.dataset.inkViewport = ''
    document.body.append(scroll)
    scroll.append(host)
    cleanup.push(() => scroll.remove())
    expect(scroll.hasAttribute('tabindex')).toBe(false)
    const only = store.add({
      type: 'text',
      page: 0,
      rect: { x: 10, y: 700, width: 20, height: 20 },
    })
    overlay.elementFor(only.id)!.focus()
    store.remove(only.id)
    expect(scroll.tabIndex).toBe(-1)
    expect(document.activeElement).toBe(scroll)
  })

  it('expresses visuals as SVG attributes and scales strokes with zoom', () => {
    const { store, overlay } = setup(2)
    const sq = store.add({
      type: 'square',
      page: 0,
      rect: { x: 100, y: 100, width: 50, height: 50 },
      width: 3,
    })
    const ink = store.add({
      type: 'ink',
      page: 0,
      inklist: [
        [
          { x: 10, y: 10 },
          { x: 40, y: 40 },
        ],
      ],
      width: 2,
    })
    const el = overlay.elementFor(sq.id)!
    expect(el.querySelector('rect')?.getAttribute('stroke-width')).toBe('6')
    const inkEl = overlay.elementFor(ink.id)!
    expect(inkEl.querySelector('polyline:not([data-ink-hit-stroke])')).toBeNull()
    const stroke = inkEl.querySelector('path.ink-stroke')!
    expect(stroke.getAttribute('fill')).toBe(ink.color)
    // The 30pt diagonal is 60 CSS px at zoom 2 (the outline ends short of the endpoints).
    expect((stroke as SVGGraphicsElement).getBBox().height).toBeGreaterThan(50)
    // A level stroke's outline is as tall as its width: 2pt at zoom 2 is 4 CSS px.
    const level = store.add({
      type: 'ink',
      page: 0,
      inklist: [
        [
          { x: 100, y: 300 },
          { x: 200, y: 300 },
        ],
      ],
      width: 2,
    })
    const levelStroke = overlay
      .elementFor(level.id)!
      .querySelector<SVGGraphicsElement>('path.ink-stroke')!
    expect(levelStroke.getBBox().height).toBeCloseTo(4, 0)
    store.add({
      type: 'freetext',
      page: 0,
      rect: { x: 300, y: 300, width: 100, height: 40 },
      contents: 'Hi',
    })
    store.add({ type: 'text', page: 0, rect: { x: 400, y: 400, width: 20, height: 20 } })
    // A justified box with a no-break space on a line that is not its last: that space is set
    // apart in a piece of its own.
    store.add({
      type: 'freetext',
      page: 0,
      rect: { x: 100, y: 200, width: 90, height: 80 },
      contents: 'one two three\u00a0four five six seven eight nine ten',
      defaultStyle: { textAlign: 'justify' },
    })
    expect(overlay.element.querySelector('tspan')).not.toBeNull()
    // Descendants carry no inline style, except `pointer-events` on the HTML children the
    // overlay creates, the style of a drawn line of text and its underline (no kerning, spaces
    // kept, font and colour), and the paint and opacity of a drawn shape, which keep a host's
    // rules off them.
    for (const node of overlay.element.querySelectorAll('[data-annotation] *')) {
      const style = node.getAttribute('style')
      if (style === null) continue
      if (node instanceof SVGTextElement) {
        // A justified line's style is reserialised when its word spacing is set.
        expect(style).toMatch(
          /^font-kerning:\s*none\s*!important;\s*white-space:\s*pre\s*!important;\s*font-family:/
        )
        continue
      }
      if (node instanceof SVGTSpanElement) {
        expect(style).toBe('word-spacing: 0px !important;')
        continue
      }
      // The paint of a shape, drawn or only taking presses, and a group's opacity.
      if (node instanceof SVGElement) {
        expect(style).toMatch(/^(fill|stroke|opacity):/)
        // Every declaration has priority important, so no host rule can change it.
        for (const declaration of style.split(';').filter((d) => d.trim() !== ''))
          expect(declaration, style).toMatch(/\s!important$/)
        continue
      }
      expect(node).toBeInstanceOf(HTMLElement)
      const rest = style.replace(/--ink-[\w-]+:[^;]*;\s*/g, '').trim()
      expect(rest).toBe('pointer-events: auto;')
    }
    expect(el.style.cssText).toMatch(
      /^position: absolute; left: [\d.]+px; top: [\d.]+px; width: [\d.]+px; height: [\d.]+px; pointer-events: none;$/
    )
    overlay.update(createPageTransform(page, 1, 0))
    expect(el.querySelector('rect')?.getAttribute('stroke-width')).toBe('3')
  })

  it('draws free text as svg text with its size, family, colour and alignment from the annotation', () => {
    const { store, overlay } = setup(2)
    const a = store.add({
      type: 'freetext',
      page: 0,
      rect: { x: 100, y: 100, width: 200, height: 50 },
      contents: 'Hello',
      defaultStyle: { fontSize: 12, textAlign: 'center' },
    })
    const el = overlay.elementFor(a.id)!
    const text = el.querySelector('g[data-ink-part="text"] > text')!
    expect(text.textContent).toBe('Hello')
    // Zoom 2: 24 px type. Centred in a 400 px box, so it starts past the left edge.
    expect(text.getAttribute('font-size')).toBe('24')
    expect(Number(text.getAttribute('x'))).toBeGreaterThan(100)
    expect(text.getAttribute('font-family')).toBe(FONT_STACKS.Helvetica)
    expect(text.getAttribute('fill')).toBe(staticDefaults.color('freetext'))
    // Nothing for CSS to style: no custom properties, no attributes the theme read, and the
    // press area is an svg shape with inline paint, not an HTML box a host rule could fill.
    expect(el.querySelector('.ink-free-text')).toBeNull()
    const area = el.querySelector('[data-ink-text-area]')!
    expect(area.localName).toBe('rect')
    expect(area.getAttribute('fill')).toBe('transparent')
    expect(el.hasAttribute('data-align')).toBe(false)
  })

  it('freetext draws fill, border, dashes and defaultStyle (bold, italic, underline) from the annotation', () => {
    const { store, overlay } = setup(2)
    const a = store.add({
      type: 'freetext',
      page: 0,
      rect: { x: 100, y: 100, width: 200, height: 50 },
      contents: 'Styled',
      color: '#FFFF00',
      borderColor: '#FF0000',
      width: 2,
      dashes: [3, 3],
      cornerRadius: 4,
      defaultStyle: {
        color: '#0000FF',
        textAlign: 'justify',
        fontWeight: 'bold',
        fontStyle: 'italic',
        textDecoration: 'underline',
      },
    })
    const el = overlay.elementFor(a.id)!
    const fill = el.querySelector('rect[data-ink-part="box"]')!
    // The fill covers the whole box, with its own radius, under the border.
    expect(fill.getAttribute('fill')).toBe('#FFFF00')
    expect(fill.getAttribute('x')).toBe('0')
    expect(fill.getAttribute('rx')).toBe('8')
    expect(fill.hasAttribute('stroke')).toBe(false)
    const rect = el.querySelector('rect[data-ink-part="border"]')!
    expect(rect.getAttribute('stroke')).toBe('#FF0000')
    // Zoom 2: a 2 pt border is 4 px, drawn inside the box, so the rect is inset by 2 px.
    expect(rect.getAttribute('stroke-width')).toBe('4')
    expect(rect.getAttribute('stroke-dasharray')).toBe('6 6')
    expect(rect.getAttribute('x')).toBe('2')
    // The radius is the centre line's: 4 pt less half the border, in px.
    expect(rect.getAttribute('rx')).toBe('6')
    const text = el.querySelector('g[data-ink-part="text"] > text')!
    expect(text.getAttribute('fill')).toBe('#0000FF')
    expect(text.getAttribute('font-weight')).toBe('bold')
    expect(text.getAttribute('font-style')).toBe('italic')
    expect(el.querySelector('g[data-ink-part="text"] > line')).not.toBeNull()
    // A one-line paragraph is the last line, which justify leaves alone.
    expect(text.hasAttribute('word-spacing')).toBe(false)

    // No fill, no border, no text style: nothing painted for them.
    const plain = store.add({
      type: 'freetext',
      page: 0,
      rect: { x: 100, y: 300, width: 200, height: 50 },
      contents: 'Plain',
    })
    const p = overlay.elementFor(plain.id)!
    const box = p.querySelector('rect[data-ink-part="box"]')!
    expect(box.getAttribute('fill')).toBe('none')
    expect(p.querySelector('rect[data-ink-part="border"]')).toBeNull()
    const t = p.querySelector('g[data-ink-part="text"] > text')!
    expect(t.getAttribute('font-weight')).toBe('normal')
    expect(t.getAttribute('font-style')).toBe('normal')
    expect(p.querySelector('g[data-ink-part="text"] > line')).toBeNull()

    // A border with no colour of its own takes the text colour, as a bubble's outline does.
    const bordered = store.add({
      type: 'freetext',
      page: 0,
      rect: { x: 100, y: 500, width: 200, height: 50 },
      contents: 'Bordered',
      width: 1,
      defaultStyle: { color: '#00FF00' },
    })
    expect(
      overlay
        .elementFor(bordered.id)!
        .querySelector('rect[data-ink-part="border"]')!
        .getAttribute('stroke')
    ).toBe('#00FF00')
  })

  it('draws a standard callout: the box inset by its fringe and a leader line to the tip', () => {
    const style = document.createElement('style')
    style.textContent = themeCss
    document.head.append(style)
    cleanup.push(() => style.remove())
    const { store, overlay, host } = setup(2)
    const t = createPageTransform(page, 2, 0)
    const result = importAnnotations(store, JSON.stringify(standardCallout), {
      mode: 'replace',
    })
    expect(result.errors).toEqual([])
    const a = store.get('standard-callout-1')!
    if (a.type !== 'freetext') throw new Error('expected free text')
    const el = overlay.elementFor(a.id)!
    // The element covers the whole rect, leader line included.
    const rect = t.toCssRect(a.rect)
    expect(parseFloat(el.style.left)).toBeCloseTo(rect.left)
    expect(parseFloat(el.style.width)).toBeCloseTo(rect.width)

    const line = el.querySelector('polyline.ink-callout-line')!
    const points = line
      .getAttribute('points')!
      .split(' ')
      .map((p) => p.split(',').map(Number))
    expect(points).toHaveLength(3)
    a.callout!.forEach((p, i) => {
      const c = t.toCss(p)
      expect(points[i]![0]).toBeCloseTo(c.x - rect.left)
      expect(points[i]![1]).toBeCloseTo(c.y - rect.top)
    })
    // No border colour: the text colour at the border's 1 pt.
    expect(line.getAttribute('stroke')).toBe('#D00000')
    expect(line.getAttribute('stroke-width')).toBe(String(t.toCssLength(1)))
    expect(line.getAttribute('stroke-linecap')).toBe('butt')
    const ending = el.querySelector('path[data-ending="head"]')!
    expect(ending.getAttribute('d')).not.toBe('')
    expect(ending.getAttribute('fill')).toBe('none')

    const text = el.querySelector('[data-ink-text-area]') as HTMLElement
    // The box is outlined at 1 pt, as the fixture PDF's appearance strokes it.
    expect(
      el.querySelector('rect[data-ink-part="border"]')!.getAttribute('stroke-width')
    ).toBe(String(t.toCssLength(1)))
    const at = text.getBoundingClientRect()
    const origin = host.getBoundingClientRect()
    const box = t.toCssRect(freeTextBox(a))
    expect(at.left - origin.left).toBeCloseTo(box.left)
    expect(at.top - origin.top).toBeCloseTo(box.top)
    expect(at.width).toBeCloseTo(box.width)
    expect(at.height).toBeCloseTo(box.height)

    // The line takes presses as well as the box; the empty rest of the rect does not.
    const bend = t.toCss(a.callout![1]!)
    expect(document.elementFromPoint(origin.left + bend.x, origin.top + bend.y)).toBe(
      line
    )
    const box2 = text.getBoundingClientRect()
    expect(
      document
        .elementFromPoint(box2.left + 4, box2.top + 4)
        ?.closest('[data-ink-text-area]')
    ).toBe(text)
    const empty = t.toCss({ x: 270, y: 530 })
    expect(
      document
        .elementFromPoint(origin.left + empty.x, origin.top + empty.y)
        ?.closest('[data-annotation]')
    ).toBeNull()
  })

  it("outlines a selected callout's text box, where its corners sit, not its whole rect", () => {
    const style = document.createElement('style')
    style.textContent = themeCss
    document.head.append(style)
    cleanup.push(() => style.remove())
    const { store, overlay, host } = setup(2)
    // The ring colour token lives on the viewer root.
    host.setAttribute('data-ink-root', '')
    const t = createPageTransform(page, 2, 0)
    importAnnotations(store, JSON.stringify(standardCallout), { mode: 'replace' })
    const a = store.get('standard-callout-1')!
    if (a.type !== 'freetext') throw new Error('expected free text')
    store.select([a.id])
    const el = overlay.elementFor(a.id)!
    expect(el.dataset.state).toBe('selected')
    const frame = el.querySelector<HTMLElement>(':scope > .ink-selection-frame')!
    const origin = host.getBoundingClientRect()
    const at = frame.getBoundingClientRect()
    const box = t.toCssRect(freeTextBox(a))
    expect(at.left - origin.left).toBeCloseTo(box.left)
    expect(at.top - origin.top).toBeCloseTo(box.top)
    expect(at.width).toBeCloseTo(box.width)
    expect(at.height).toBeCloseTo(box.height)
    // The ring is on the frame; the element round the whole rect shows none.
    const ring = getComputedStyle(frame)
    expect(ring.outlineStyle).toBe('solid')
    expect(ring.outlineWidth).toBe('2px')
    expect(getComputedStyle(el).outlineColor).toBe('rgba(0, 0, 0, 0)')
  })

  it("dashes a standard callout's leader line as its border", () => {
    const { store, overlay } = setup()
    importAnnotations(store, JSON.stringify(standardCallout), { mode: 'replace' })
    store.update('standard-callout-1', { width: 2, dashes: [3, 1] })
    const line = overlay
      .elementFor('standard-callout-1')!
      .querySelector('polyline.ink-callout-line')!
    expect(line.getAttribute('stroke-dasharray')).toBe('3 1')
  })

  it("Ctrl/Meta+Shift+Arrow resizes a callout's text box and refits rect and fringe, in one step", () => {
    const { store, host } = setup()
    importAnnotations(store, JSON.stringify(standardCallout), { mode: 'replace' })
    const history = createHistory(store)
    cleanup.push(() => history.destroy())
    const a = store.get('standard-callout-1')!
    if (a.type !== 'freetext') throw new Error('expected free text')
    const changes: unknown[] = []
    store.on('change', (c) => changes.push(c))
    const el = host.querySelector('[data-annotation="standard-callout-1"]') as HTMLElement
    el.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowDown',
        shiftKey: true,
        ctrlKey: true,
        bubbles: true,
      })
    )
    expect(changes).toHaveLength(1)
    const next = store.get('standard-callout-1')!
    if (next.type !== 'freetext') throw new Error('expected free text')
    // Down grows the box downwards by 1 pt, its top edge fixed.
    const box = freeTextBox(a)
    const to = { ...box, y: box.y - 1, height: box.height + 1 }
    expect(freeTextBox(next)).toEqual(to)
    // The edge point keeps its third of the way up the left edge; tip and bend stay.
    expect(next.callout!.slice(0, 2)).toEqual(a.callout!.slice(0, 2))
    expect(next.callout![2]!.x).toBe(100)
    expect(next.callout![2]!.y).toBeCloseTo(to.y + to.height / 3)
    expect(next).toMatchObject(
      withCalloutBounds(to, next.callout!, calloutStroke(next).width, next.head)
    )
    history.undo()
    expect(store.get('standard-callout-1')).toEqual(a)
  })

  const bubble = {
    type: 'freetext',
    page: 0,
    rect: { x: 100, y: 300, width: 120, height: 60 },
    contents: 'Hi',
    intent: 'FreeTextCallout',
    cornerRadius: 8,
    width: 1,
    callout: [
      { x: 106, y: 276 },
      { x: 130, y: 300 },
    ],
  } as const

  it('bubble renders one path for box and tail', () => {
    const { store, overlay } = setup()
    const a = store.add({ ...bubble, callout: [...bubble.callout] })
    const el = overlay.elementFor(a.id)!
    const paths = el.querySelectorAll('svg path')
    expect(paths).toHaveLength(1)
    expect(paths[0]!.classList.contains('ink-bubble')).toBe(true)
    // The outline, then the text drawn over it, in the one svg.
    const drawn = [...el.querySelector('svg')!.children]
    expect(drawn.map((c) => c.localName)).toEqual(['path', 'g'])
    expect(drawn[1]!.getAttribute('data-ink-part')).toBe('text')
    expect(drawn[1]!.querySelector('text')!.textContent).toBe('Hi')
    // The press area is in a later sibling svg, so it takes presses above the outline.
    const [first, second] = [...el.children]
    expect(first!.tagName.toLowerCase()).toBe('svg')
    expect(second!.querySelector('[data-ink-text-area]')).not.toBeNull()
    // The path reaches the tip (6, 24 px below the box's bottom edge in css).
    const d = paths[0]!.getAttribute('d')!
    expect(d).toContain('6 84')
  })

  describe('text boxes drawn from the annotation', () => {
    const text = (
      extra: Record<string, unknown> = {},
      defaultStyle: Record<string, unknown> = {}
    ) =>
      ({
        type: 'freetext',
        page: 0,
        rect: { x: 100, y: 600, width: 200, height: 60 },
        contents: 'Hello there',
        ...extra,
        defaultStyle,
      }) as never

    /** The element for a new annotation, in an overlay at `zoom` and view rotation `rotation`. */
    function drawn(input: never, zoom = 1, rotation: 0 | 90 = 0) {
      const store = createAnnotationStore({
        mode: { mode: 'uncontrolled' },
        defaults: staticDefaults,
      })
      const host = mountContainer(792 * zoom, 792 * zoom)
      const overlay = createOverlay({
        host,
        page: 0,
        store,
        transform: createPageTransform(page, zoom, rotation),
      })
      cleanup.push(() => (overlay.destroy(), host.remove()))
      const a = store.add(input)
      return { el: overlay.elementFor(a.id)!, store, host }
    }

    it('a Times box renders in the serif stack, a Courier box in the monospace one', () => {
      for (const family of ['Times', 'Courier'] as const) {
        const { el } = drawn(text({}, { fontFamily: family }))
        const t = el.querySelector('g[data-ink-part="text"] > text')!
        expect(getComputedStyle(t).fontFamily).toBe(FONT_STACKS[family])
      }
    })

    it('a dashed box border follows the annotation dashes at any zoom', () => {
      const { el } = drawn(text({ width: 2, dashes: [4, 2] }), 2)
      expect(
        el.querySelector('rect[data-ink-part="border"]')!.getAttribute('stroke-dasharray')
      ).toBe('8 4')
    })

    it('with the view turned 90 the text turns with the page: its box is taller than wide', () => {
      const { el } = drawn(text({ contents: 'Hello' }), 1, 90)
      const t = el.querySelector('g[data-ink-part="text"] > text')!
      const r = t.getBoundingClientRect()
      expect(r.height).toBeGreaterThan(r.width)
      expect(t.getAttribute('transform')).toMatch(/^rotate\(90 /)
      // On an unturned view it is wider than tall.
      const flat = drawn(text({ contents: 'Hello' }))
        .el.querySelector('g[data-ink-part="text"] > text')!
        .getBoundingClientRect()
      expect(flat.width).toBeGreaterThan(flat.height)
    })

    it('text wraps to the box as the file shows it, whatever the view', () => {
      const long = 'one two three four five six seven eight nine ten'
      const lines = (rotation: 0 | 90) =>
        drawn(text({ contents: long }), 1, rotation).el.querySelectorAll(
          'g[data-ink-part="text"] > text'
        ).length
      // Same lines: the view turns the text, it does not re-wrap it.
      expect(lines(90)).toBe(lines(0))
    })

    it('a box in a font other than the three shows in the nearest, and keeps its name', () => {
      const { el, store } = drawn(text({}, { fontFamily: 'Georgia' }))
      const t = el.querySelector('g[data-ink-part="text"] > text')!
      expect(t.getAttribute('font-family')).toBe(FONT_STACKS.Times)
      expect(store.list.get()[0]).toMatchObject({
        defaultStyle: { fontFamily: 'Georgia' },
      })
    })

    /** A quarter of the 131 blue pixels "Hello" measured, so one stray pixel does not pass. */
    const MIN_GLYPH_PIXELS = 32

    it('host rules on .ink-free-text and on the text elements neither restyle nor cover the text', async () => {
      const style = document.createElement('style')
      style.textContent = `
        .ink-free-text { color: red !important; font-size: 40px !important; background: red !important; border: 4px solid red !important }
        [data-type=freetext] text { font-family: cursive; fill: red; font-size: 40px }
        [data-type=freetext] line { stroke: red }
        [data-type=freetext] rect { fill: red; stroke: red }
        svg rect { fill: currentColor }
        [data-type=freetext] text { fill: red !important; font-family: cursive !important; font-size: 40px !important }
        [data-type=freetext] line { stroke: red !important }
        [data-type=freetext] rect { fill: red !important; stroke: red !important }`
      document.head.append(style)
      cleanup.push(() => style.remove())
      const { el, host } = drawn(
        text({ contents: 'Hello' }, { color: '#0000FF', textDecoration: 'underline' })
      )
      const t = el.querySelector('g[data-ink-part="text"] > text')!
      expect(t.getAttribute('fill')).toBe('#0000FF')
      expect(t.getAttribute('font-size')).toBe('12')
      const cs = getComputedStyle(t)
      expect(cs.fill).toBe('rgb(0, 0, 255)')
      expect(cs.fontSize).toBe('12px')
      expect(cs.fontFamily).toBe(FONT_STACKS.Helvetica)
      expect(getComputedStyle(el.querySelector('line')!).stroke).toBe('rgb(0, 0, 255)')
      // The press area and the edge band keep their own paint, so a host rule on svg rects cannot
      // fill the area over the text or outline the box in a band.
      const area = getComputedStyle(el.querySelector('[data-ink-text-area]')!)
      expect([area.fill, area.stroke]).toEqual(['rgba(0, 0, 0, 0)', 'none'])
      const band = getComputedStyle(el.querySelector('[data-ink-edge]')!)
      expect([band.fill, band.stroke]).toEqual(['none', 'rgba(0, 0, 0, 0)'])
      // And on screen: the text is on top. Over the glyphs' pixels there is blue, and none of the
      // press area's red.
      host.style.background = '#fff'
      await parkPointer()
      const png = await browserPage.screenshot({ element: host, save: false })
      const bitmap = await createImageBitmap(
        new Blob([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], {
          type: 'image/png',
        })
      )
      const canvas = document.createElement('canvas')
      canvas.width = bitmap.width
      canvas.height = bitmap.height
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!
      ctx.drawImage(bitmap, 0, 0)
      // Box {100, 600, 200 x 60}: css left 100, top 792 - 660 = 132. "Hello" is 12 px type at its
      // top-left. Each pixel is blue or red or neither: how many glyph pixels there are depends
      // on anti-aliasing and the pixel ratio, so the count is logged, and only the kind decides.
      const { data } = ctx.getImageData(100, 132, 32, 14)
      let blue = 0
      let red = 0
      for (let i = 0; i < data.length; i += 4) {
        const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!]
        if (b - Math.max(r, g) > 60) blue++
        else if (r - Math.max(g, b) > 60) red++
      }
      console.log(`[host-rule] text box pixels: blue ${blue}, red ${red}`)
      expect(red).toBe(0)
      expect(blue).toBeGreaterThanOrEqual(MIN_GLYPH_PIXELS)
    })

    it('every drawn shape keeps its paint under a host rule on svg shapes, notes included', () => {
      const { store, overlay } = setup()
      const rect = { x: 100, y: 500, width: 120, height: 80 }
      const squiggle = { x: 300, y: 420, width: 100, height: 20 }
      const ends = { start: { x: 100, y: 300 }, end: { x: 300, y: 340 }, rect }
      const inputs = [
        ...oneOfEach(),
        {
          type: 'square',
          page: 0,
          rect,
          width: 4,
          dashes: [3, 2],
          interiorColor: '#00FF00',
          cornerRadius: 5,
        },
        { type: 'circle', page: 0, rect, width: 3, dashes: [4, 4], opacity: 0.5 },
        { type: 'text', page: 0, rect: { ...rect, width: 24, height: 24 }, icon: 'Key' },
        { type: 'line', page: 0, ...ends, width: 3, head: 'OpenArrow', tail: 'Circle' },
        { type: 'polyline', page: 0, rect, vertices: [ends.start, ends.end], width: 3 },
        { type: 'squiggly', page: 0, quads: [quads[0]!] },
        { type: 'strikeout', page: 0, quads: [quads[0]!] },
        { type: 'redact', page: 0, rect: squiggle },
        { type: 'loupe', page: 0, rect, width: 3 },
        {
          type: 'freetext',
          page: 0,
          rect,
          contents: 'Hello world',
          width: 3,
          cornerRadius: 6,
          intent: 'FreeTextCallout',
          callout: [
            { x: 80, y: 480 },
            { x: 130, y: 500 },
          ],
        },
      ] as never[]
      for (const input of inputs) store.add(input)
      const shapes = [
        ...overlay.element.querySelectorAll<SVGElement>(
          'path, rect, ellipse, circle, polygon, polyline'
        ),
      ].filter((el) => el.getAttribute('style')?.includes('fill-opacity:'))
      expect(shapes.length).toBeGreaterThan(inputs.length)
      // What a stroke looks like matters only where there is one.
      const look = () =>
        shapes.map((el) => {
          const cs = getComputedStyle(el)
          return [
            cs.fill,
            cs.fillOpacity,
            cs.stroke,
            ...(cs.stroke === 'none'
              ? []
              : [
                  cs.strokeWidth,
                  cs.strokeDasharray,
                  cs.strokeLinejoin,
                  cs.strokeLinecap,
                ]),
          ]
        })
      const before = look()
      const style = document.createElement('style')
      style.textContent =
        'rect, circle, path, polyline, polygon, ellipse { fill: red; fill-opacity: 0.2; stroke: red; stroke-width: 9px; stroke-dasharray: 1; stroke-linejoin: bevel; stroke-linecap: square }'
      document.head.append(style)
      cleanup.push(() => style.remove())
      expect(look()).toEqual(before)
      // Not even with priority.
      style.textContent = style.textContent
        .replace(/;/g, ' !important;')
        .replace(/ }$/, ' !important }')
      expect(style.textContent).toContain('stroke-linecap: square !important')
      expect(look()).toEqual(before)
    })

    it('transparent hit shapes keep their paint under a host rule on svg shapes', () => {
      const style = document.createElement('style')
      style.textContent =
        'rect, circle, path, polyline, ellipse { fill: red; stroke: red; stroke-width: 9px }'
      document.head.append(style)
      cleanup.push(() => style.remove())
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 4
      const stamp = canvas.toDataURL('image/png')
      const { store, overlay } = setup()
      const shapes: [string, string, string, string][] = [
        // [annotation id, selector, expected fill, expected stroke]
      ]
      const add = (input: never, selector: string, fill: string, stroke: string) => {
        const a = store.add(input)
        shapes.push([a.id, selector, fill, stroke])
      }
      const rect = { x: 100, y: 500, width: 120, height: 80 }
      const clear = 'rgba(0, 0, 0, 0)'
      add(
        { type: 'stamp', page: 0, rect, imagedata: stamp } as never,
        'rect[data-ink-hit-area]',
        clear,
        'none'
      )
      add(
        { type: 'loupe', page: 0, rect, width: 2 } as never,
        'circle[data-ink-hit-area]',
        clear,
        'none'
      )
      add(
        { type: 'mask', page: 0, rect, shape: 'rect' } as never,
        '.ink-mask-shape',
        'none',
        clear
      )
      add(
        {
          type: 'line',
          page: 0,
          start: { x: 100, y: 300 },
          end: { x: 300, y: 320 },
          rect,
          width: 2,
        } as never,
        '[data-ink-hit-stroke]',
        'none',
        clear
      )
      add(
        {
          type: 'ink',
          page: 0,
          inklist: [
            [
              { x: 100, y: 200 },
              { x: 200, y: 220 },
            ],
          ],
          width: 2,
        } as never,
        '[data-ink-hit-stroke]',
        'none',
        clear
      )
      add(
        {
          type: 'square',
          page: 0,
          rect: { x: 300, y: 500, width: 80, height: 60 },
          width: 2,
        } as never,
        '[data-ink-hit-stroke]',
        'none',
        clear
      )
      add(
        {
          type: 'freetext',
          page: 0,
          rect: { x: 300, y: 300, width: 120, height: 40 },
          contents: 'Hi',
        } as never,
        '[data-ink-text-area]',
        clear,
        'none'
      )
      add(
        {
          type: 'freetext',
          page: 0,
          rect: { x: 300, y: 200, width: 120, height: 40 },
          contents: 'Hi',
        } as never,
        '[data-ink-edge]',
        'none',
        clear
      )
      add(
        {
          type: 'polygon',
          page: 0,
          rect: { x: 100, y: 100, width: 80, height: 60 },
          vertices: [
            { x: 100, y: 100 },
            { x: 180, y: 100 },
            { x: 140, y: 160 },
          ],
          width: 2,
        } as never,
        '[data-ink-hit-stroke]',
        'none',
        clear
      )
      add(
        {
          type: 'circle',
          page: 0,
          rect: { x: 300, y: 100, width: 80, height: 60 },
          width: 2,
        } as never,
        '[data-ink-hit-stroke]',
        'none',
        clear
      )
      // The hit areas of annotations the overlay does not draw: one polygon to a quad, or a rect.
      const t = createPageTransform(page, 1, 0)
      const hitAreas = [
        { type: 'highlight', page: 0, rect, quads: [quads[0]!] },
        { type: 'square', page: 0, rect, width: 2 },
      ].map((input) => {
        const el = document.createElement('div')
        renderHitArea(el, store.add(input as never), t)
        document.body.append(el)
        cleanup.push(() => el.remove())
        return el.querySelector('svg[data-ink-hit] > polygon, svg[data-ink-hit] > rect')!
      })
      expect(hitAreas.map((h) => h.tagName)).toEqual(['polygon', 'rect'])
      let joins: string[] = []
      const check = () => {
        joins = []
        for (const [id, selector, fill, stroke] of shapes) {
          const shape = overlay.elementFor(id)!.querySelector(selector)
          expect(shape, `${selector} of ${id}`).not.toBeNull()
          const cs = getComputedStyle(shape!)
          expect([selector, cs.fill, cs.stroke]).toEqual([selector, fill, stroke])
          if (selector === '[data-ink-hit-stroke]')
            joins.push(`${id} ${cs.strokeLinejoin} ${cs.strokeLinecap}`)
        }
        for (const hit of hitAreas) {
          const cs = getComputedStyle(hit)
          expect([hit.tagName, cs.fill, cs.stroke]).toEqual([hit.tagName, clear, 'none'])
        }
      }
      check()
      const plain = joins
      expect(plain.length).toBeGreaterThan(0)
      // The same rule with priority important, joins and caps included, changes nothing either.
      style.textContent =
        'rect, circle, path, polyline, polygon, ellipse { fill: red !important; stroke: red !important; stroke-width: 9px !important; stroke-linecap: square !important; stroke-linejoin: bevel !important }'
      check()
      expect(joins).toEqual(plain)
    })

    it('a bubble below full opacity is one group: outline and text together', () => {
      const { el } = drawn(
        text({
          rect: { x: 100, y: 300, width: 120, height: 60 },
          intent: 'FreeTextCallout',
          cornerRadius: 8,
          width: 1,
          opacity: 0.5,
          callout: [
            { x: 106, y: 276 },
            { x: 130, y: 300 },
          ],
        })
      )
      const svg = el.querySelector('svg')!
      // The opacity is on the svg once; neither the outline nor the text carries its own.
      expect(svg.getAttribute('opacity')).toBe('0.5')
      for (const part of svg.querySelectorAll('path, g, text, rect')) {
        expect(part.hasAttribute('opacity')).toBe(false)
      }
    })

    it('a callout is the leader and its head, the box and the text, in one svg', () => {
      const { el } = drawn(
        text({
          rect: { x: 60, y: 560, width: 240, height: 120 },
          fringe: { left: 80, top: 10, right: 10, bottom: 50 },
          intent: 'FreeTextCallout',
          callout: [
            { x: 70, y: 570 },
            { x: 100, y: 600 },
          ],
          head: 'OpenArrow',
          width: 1,
        })
      )
      expect(el.querySelector('polyline.ink-callout-line')).not.toBeNull()
      expect(el.querySelector('path[data-ending="head"]')).not.toBeNull()
      expect(el.querySelector('rect[data-ink-part="box"]')).not.toBeNull()
      expect(el.querySelector('g[data-ink-part="text"]')).not.toBeNull()
    })
  })

  it('border and fill colour apply to the bubble outline and inside', () => {
    const { store, overlay } = setup()
    const a = store.add({
      ...bubble,
      callout: [...bubble.callout],
      borderColor: '#FF0000',
      color: '#FFFF00',
      width: 2,
      dashes: [3, 3],
    })
    const path = overlay.elementFor(a.id)!.querySelector('path.ink-bubble')!
    expect(path.getAttribute('stroke')).toBe('#FF0000')
    expect(path.getAttribute('fill')).toBe('#FFFF00')
    expect(path.getAttribute('stroke-width')).toBe('2')
    expect(path.getAttribute('stroke-dasharray')).toBe('3 3')
    const none = store.add({ ...bubble, callout: [...bubble.callout], width: 0 })
    const plain = overlay.elementFor(none.id)!.querySelector('path.ink-bubble')!
    expect(plain.getAttribute('fill')).toBe('none')
    // No border: nothing is stroked.
    expect(plain.hasAttribute('stroke')).toBe(false)
  })

  it('a free-text box with a callout but no bubble intent stays a plain box', () => {
    const { store, overlay } = setup()
    const a = store.add({ ...bubble, intent: undefined, callout: [...bubble.callout] })
    expect(overlay.elementFor(a.id)!.querySelector('path.ink-bubble')).toBeNull()
  })

  it('destroy removes the container and stops listening', () => {
    const { store, host, overlay } = setup()
    overlay.destroy()
    expect(host.querySelector('.ink-overlay')).toBeNull()
    const a = store.add({
      type: 'text',
      page: 0,
      rect: { x: 10, y: 10, width: 20, height: 20 },
    })
    expect(overlay.elementFor(a.id)).toBeUndefined()
  })

  it('gives embedded annotations geometry and chrome but draws nothing over the canvas', async () => {
    const doc = await openFixtureInBrowser('annotated-markup')
    const info = doc.pages[0]!
    const transform = createPageTransform(info, 1.5, 0)
    const host = mountContainer(transform.cssWidth, transform.cssHeight)
    const overlay = createOverlay({ host, page: 0, store: doc.annotations, transform })
    cleanup.push(() => (overlay.destroy(), host.remove(), doc.destroy()))
    const embedded = doc.annotations.byPage(0)
    expect(embedded.length).toBeGreaterThan(0)
    for (const a of embedded) {
      const el = overlay.elementFor(a.id)!
      const box = transform.toCssRect(a.rect)
      expect(el.dataset.source).toBe('pdf')
      expect(el.dataset.locked).toBe('')
      expect(parseFloat(el.style.left)).toBeCloseTo(box.left)
      expect(parseFloat(el.style.top)).toBeCloseTo(box.top)
      expect(parseFloat(el.style.width)).toBeCloseTo(box.width)
      expect(parseFloat(el.style.height)).toBeCloseTo(box.height)
      // Nothing drawn: only the invisible hit area, which follows the quads, and the comment
      // marker on commented markup, which PDF.js does not paint.
      const commented = isTextMarkup(a) && !!a.contents?.trim()
      expect(el.childElementCount).toBe(commented ? 2 : 1)
      expect(el.querySelectorAll('.ink-comment-marker')).toHaveLength(commented ? 1 : 0)
      const hit = el.firstElementChild as SVGElement
      expect(hit.dataset.inkHit).toBe('')
      expect(hit.querySelectorAll('polygon')).toHaveLength(
        'quads' in a && a.quads ? a.quads.length : 0
      )
      for (const shape of hit.children) {
        expect(shape.getAttribute('fill')).toBe('transparent')
        expect(shape.getAttribute('stroke')).toBe('none')
        expect(shape.getAttribute('pointer-events')).toBe('all')
      }
    }
    // A click on the hit area selects the embedded item (text markup: on the release).
    const target = embedded[0]!
    const poly = overlay.elementFor(target.id)!.querySelector('polygon')!
    const r = poly.getBoundingClientRect()
    const hitEl = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    expect(hitEl).toBe(poly)
    hitEl!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
    hitEl!.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 }))
    expect(doc.annotations.selection.get()).toEqual([target.id])
  })

  it("draws a file's note with no appearance in a 22-point box at its rect's top-left", async () => {
    const doc = await openFixtureInBrowser('annotated-notes-threaded')
    const transform = createPageTransform(doc.pages[0]!, 1, 0)
    const host = mountContainer(transform.cssWidth, transform.cssHeight)
    const overlay = createOverlay({ host, page: 0, store: doc.annotations, transform })
    cleanup.push(() => (overlay.destroy(), host.remove(), doc.destroy()))
    const note = doc.annotations.get('pdf:0:7R')!
    expect(note).toMatchObject({ type: 'text', source: 'pdf', hasAppearance: false })
    // The model holds the file's /Rect [400 700 420 720].
    expect(note.rect).toEqual({ x: 400, y: 700, width: 20, height: 20 })
    // On screen it sits where it always has: 22 points square from the rect's top-left.
    const el = overlay.elementFor(note.id)!
    const box = transform.toCssRect({ x: 400, y: 698, width: 22, height: 22 })
    expect(parseFloat(el.style.left)).toBeCloseTo(box.left)
    expect(parseFloat(el.style.top)).toBeCloseTo(box.top)
    expect(parseFloat(el.style.width)).toBeCloseTo(22)
    expect(parseFloat(el.style.height)).toBeCloseTo(22)
    const icon = el.querySelector('path.ink-note-icon')!.getBoundingClientRect()
    expect(icon.width).toBeCloseTo(22, 0)
    expect(icon.height).toBeCloseTo(22, 0)
  })

  it('hit-tests by shape: a press between the lines of a highlight reaches the page', async () => {
    const doc = await openFixtureInBrowser('text-simple')
    const transform = createPageTransform(doc.pages[0]!, 1, 0)
    const host = mountContainer(transform.cssWidth, transform.cssHeight)
    const onActivate = vi.fn()
    const overlay = createOverlay({
      host,
      page: 0,
      store: doc.annotations,
      transform,
      onActivate,
    })
    cleanup.push(() => (overlay.destroy(), host.remove(), doc.destroy()))
    const { items } = await doc.text(0)
    const first = items.find((i) => i.str.startsWith('Hello'))!
    const second = items.find((i) => i.str.startsWith('National Insurance'))!
    const hl = doc.annotations.add({
      type: 'highlight',
      page: 0,
      quads: [first.quad, second.quad],
    })
    const onRoot = vi.fn()
    host.addEventListener('pointerdown', onRoot)
    const click = (x: number, y: number) => {
      const r = host.getBoundingClientRect()
      const target = document.elementFromPoint(r.left + x, r.top + y)!
      const init = { bubbles: true, button: 0, clientX: r.left + x, clientY: r.top + y }
      target.dispatchEvent(new PointerEvent('pointerdown', init))
      target.dispatchEvent(new PointerEvent('pointerup', init))
      return target
    }
    // Between the bottom of line one and the top of line two, inside the highlight's box.
    const gapTop = transform.toCssRect(first.rect)
    const gapBottom = transform.toCssRect(second.rect)
    const gapY = (gapTop.top + gapTop.height + gapBottom.top) / 2
    expect(gapBottom.top).toBeGreaterThan(gapTop.top + gapTop.height)
    const box = transform.toCssRect(hl.rect)
    expect(gapY).toBeGreaterThan(box.top)
    expect(gapY).toBeLessThan(box.top + box.height)
    const x = gapTop.left + 5
    expect(overlay.elementFor(hl.id)!.contains(click(x, gapY))).toBe(false)
    expect(doc.annotations.selection.get()).toEqual([])
    expect(onRoot).toHaveBeenCalledTimes(1)
    // A click on the first line's polygon selects and activates it. The press itself goes on
    // to the page: until the release it may still be a text drag.
    const onLine = click(x, gapTop.top + gapTop.height / 2)
    expect(onLine.tagName).toBe('polygon')
    expect(doc.annotations.selection.get()).toEqual([hl.id])
    expect(onActivate).toHaveBeenCalledWith(hl.id)
    expect(onRoot).toHaveBeenCalledTimes(2)
  })

  it('marks the overlay root and keeps custom elements hittable as a whole', () => {
    const store = createAnnotationStore({
      mode: { mode: 'uncontrolled' },
      defaults: staticDefaults,
    })
    const host = mountContainer(612, 792)
    const overlay = createOverlay({
      host,
      page: 0,
      store,
      transform: createPageTransform(page, 1, 0),
      isCustom: (a) => a.type === 'text',
    })
    cleanup.push(() => (overlay.destroy(), host.remove()))
    expect(host.querySelector('[data-ink-overlay]')).toBe(overlay.element)
    const custom = store.add({
      type: 'text',
      page: 0,
      rect: { x: 100, y: 100, width: 20, height: 20 },
    })
    const drawn = store.add({ type: 'highlight', page: 0, quads })
    expect(overlay.elementFor(custom.id)!.style.pointerEvents).toBe('auto')
    expect(overlay.elementFor(drawn.id)!.style.pointerEvents).toBe('none')
  })

  it('leaves keys and presses on custom slot content to that content', () => {
    const store = createAnnotationStore({
      mode: { mode: 'uncontrolled' },
      defaults: staticDefaults,
    })
    const host = mountContainer(612, 792)
    const onActivate = vi.fn()
    const overlay = createOverlay({
      host,
      page: 0,
      store,
      transform: createPageTransform(page, 1, 0),
      onActivate,
      isCustom: () => true,
    })
    cleanup.push(() => (overlay.destroy(), host.remove()))
    const a = store.add({
      type: 'text',
      page: 0,
      rect: { x: 100, y: 100, width: 40, height: 40 },
    })
    const el = overlay.elementFor(a.id)!
    // What a host's slot would put inside the custom element.
    const button = document.createElement('button')
    const input = document.createElement('input')
    el.append(button, input)
    const onRoot = vi.fn()
    host.addEventListener('pointerdown', onRoot)

    for (const key of ['Enter', ' ']) {
      const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      button.dispatchEvent(e)
      expect(e.defaultPrevented).toBe(false)
    }
    const back = new KeyboardEvent('keydown', {
      key: 'Backspace',
      bubbles: true,
      cancelable: true,
    })
    input.dispatchEvent(back)
    expect(back.defaultPrevented).toBe(false)
    expect(store.get(a.id)).toBeDefined()
    expect(store.selection.get()).toEqual([])
    expect(onActivate).not.toHaveBeenCalled()

    const onOverlayRoot = vi.fn()
    overlay.element.addEventListener('pointerdown', onOverlayRoot)
    button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
    expect(store.selection.get()).toEqual([])
    expect(onActivate).not.toHaveBeenCalled()
    // The press bubbles on, so delegated handlers above the slot content see it.
    expect(onOverlayRoot).toHaveBeenCalledTimes(1)
    expect(onRoot).toHaveBeenCalledTimes(1)

    // A press on the element itself is still kept from the page root.
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
    expect(store.selection.get()).toEqual([a.id])
    expect(onRoot).toHaveBeenCalledTimes(1)
    store.select([])
    onActivate.mockClear()

    // The element itself still behaves as before.
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(store.selection.get()).toEqual([a.id])
    expect(onActivate).toHaveBeenCalledWith(a.id)
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))
    expect(store.get(a.id)).toBeUndefined()
  })
  it('gives a horizontal line a box padded by its stroke, so it draws and is hittable', () => {
    const { store, host, overlay, onActivate } = setup(2)
    const line = store.add({
      type: 'line',
      page: 0,
      start: { x: 100, y: 700 },
      end: { x: 200, y: 700 },
      width: 2,
    })
    expect(line.rect.height).toBe(0)
    const el = overlay.elementFor(line.id)!
    // 2pt at zoom 2 = 4px of stroke: 2px of padding on each side, and 4px more for the
    // wider hit twin.
    expect(el.style.left).toBe('194px')
    expect(el.style.top).toBe(`${(792 - 700) * 2 - 6}px`)
    expect(el.style.width).toBe('212px')
    expect(el.style.height).toBe('12px')
    const svg = el.querySelector('svg')!
    expect(svg.getAttribute('viewBox')).toBe('0 0 212 12')
    const polyline = svg.querySelector('polyline')!
    expect(polyline.getAttribute('points')).toBe('6,6 206,6')
    // Within the window, so elementFromPoint can see it.
    const h = host.getBoundingClientRect()
    const hit = document.elementFromPoint(h.left + 300, h.top + (792 - 700) * 2)
    expect(hit?.getAttribute('points')).toBe(polyline.getAttribute('points'))
    hit!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
    expect(store.selection.get()).toEqual([line.id])
    expect(onActivate).toHaveBeenCalledWith(line.id)
  })

  it('dashed square renders stroke-dasharray in css px', () => {
    const { store, overlay } = setup(2)
    const sq = store.add({
      type: 'square',
      page: 0,
      rect: { x: 50, y: 500, width: 100, height: 60 },
      dashes: [3, 3],
    })
    const rect = overlay.elementFor(sq.id)!.querySelector('rect')!
    expect(rect.getAttribute('stroke-dasharray')).toBe('6 6')
    store.update(sq.id, { dashes: undefined })
    expect(
      overlay.elementFor(sq.id)!.querySelector('rect')!.hasAttribute('stroke-dasharray')
    ).toBe(false)
  })

  it('a note with an icon name Inkbar does not know still draws the note icon', () => {
    const { store, overlay } = setup()
    const note = store.add({
      type: 'text',
      page: 0,
      rect: { x: 100, y: 100, width: 20, height: 20 },
      icon: 'Check',
    })
    const icon = overlay.elementFor(note.id)!.querySelector('.ink-note-icon')
    expect(icon).not.toBeNull()
    expect((icon as HTMLElement).dataset.icon).toBe('Check')
  })

  it('paints nothing for an embedded annotation of any drawn kind, but a note with no appearance', () => {
    const { store, host, overlay } = setup()
    const scratch = createAnnotationStore({
      mode: { mode: 'uncontrolled' },
      defaults: staticDefaults,
    })
    const rect = { x: 100, y: 500, width: 120, height: 80 }
    const added = [
      ...oneOfEach(),
      { type: 'loupe', page: 0, rect, width: 2 },
      { type: 'mask', page: 0, rect, shape: 'rect' },
      { type: 'redact', page: 0, rect },
      { type: 'squiggly', page: 0, quads },
      { type: 'circle', page: 0, rect },
      { type: 'polyline', page: 0, rect, vertices: [rect, { x: 300, y: 300 }] },
    ].map((input) => scratch.add(input as never))
    store._setEmbedded(
      added.map((a) => ({
        ...a,
        source: 'pdf' as const,
        locked: true,
        // The one note drawn on purpose.
        ...(a.type === 'text' ? { hasAppearance: false } : {}),
      }))
    )
    const painted = (id: string) =>
      overlay
        .elementFor(id)!
        .querySelectorAll('[style*="fill-opacity"], text, image, canvas')
    for (const a of added) {
      const count = painted(a.id).length
      if (a.type === 'text') expect(count, a.type).toBeGreaterThan(0)
      else expect(count, a.type).toBe(0)
    }
    expect(host.querySelector('.ink-mask-layer')).toBeNull()
  })

  it('an ink stroke of one point has a hit shape a press beside the dot reaches, and an empty stroke has none', () => {
    const { store, overlay } = setup()
    const dot = { x: 200, y: 500 }
    const ink = store.add({
      type: 'ink',
      page: 0,
      inklist: [
        [dot],
        [
          { x: 300, y: 400 },
          { x: 340, y: 420 },
        ],
      ],
      width: 2,
    })
    const twins = overlay
      .elementFor(ink.id)!
      .querySelectorAll<SVGGeometryElement>('[data-ink-hit-stroke]')
    expect(twins).toHaveLength(2)
    // 3 css px off the dot: inside the 8 px hit width, though the dot is 2 px across.
    expect(twins[0]!.isPointInStroke(overlayPoint(overlay, ink.id, 203, 500))).toBe(true)
    expect(twins[0]!.isPointInStroke(overlayPoint(overlay, ink.id, 215, 500))).toBe(false)

    const withEmpty = { ...store.get(ink.id)!, inklist: [[], [dot]] } as never
    const holder = document.createElement('div')
    document.body.append(holder)
    try {
      renderAnnotationContent(holder, withEmpty, createPageTransform(page, 1, 0))
      expect(holder.querySelectorAll('[data-ink-hit-stroke]')).toHaveLength(1)
    } finally {
      holder.remove()
    }
  })

  it("a line's handle box holds its endings at every zoom, thin line included", () => {
    for (const zoom of [1, 2, 4, 8]) {
      const t = createPageTransform(page, zoom, 0)
      for (const ending of [
        'OpenArrow',
        'ClosedArrow',
        'Square',
        'Diamond',
        'Circle',
      ] as const) {
        const { store } = setup(zoom)
        const line = store.add({
          type: 'line',
          page: 0,
          start: { x: 100, y: 600 },
          end: { x: 180, y: 640 },
          width: 0.5,
          head: ending,
          tail: ending,
        } as never)
        const box = handleBox(line, t)
        const drawing = describeDrawing(line, drawContext(t))!
        const [group] = drawing.items
        if (group?.kind !== 'group') throw new Error('expected a group')
        const half = (0.5 * zoom) / 2
        for (const item of group.items) {
          if (item.kind !== 'path') continue
          for (const c of item.commands) {
            if (c.op !== 'M' && c.op !== 'L') continue
            const p = t.toCss(c.to)
            const where = `${ending} at zoom ${zoom}`
            expect(p.x - half, where).toBeGreaterThanOrEqual(box.left - 1e-6)
            expect(p.y - half, where).toBeGreaterThanOrEqual(box.top - 1e-6)
            expect(p.x + half, where).toBeLessThanOrEqual(box.left + box.width + 1e-6)
            expect(p.y + half, where).toBeLessThanOrEqual(box.top + box.height + 1e-6)
          }
        }
      }
    }
  })

  it('a line ending with a name Inkbar does not know draws no ending and keeps the name', () => {
    const { store, overlay } = setup()
    const line = store.add({
      type: 'line',
      page: 0,
      start: { x: 100, y: 700 },
      end: { x: 200, y: 700 },
      width: 2,
      tail: 'Wobble',
    })
    expect(
      overlay.elementFor(line.id)!.querySelectorAll('path[data-ending]')
    ).toHaveLength(0)
    expect(store.list.get()[0]).toMatchObject({ tail: 'Wobble' })
  })

  it('line tail openArrow renders an arrowhead path', () => {
    const { store, overlay } = setup()
    const line = store.add({
      type: 'line',
      page: 0,
      start: { x: 100, y: 700 },
      end: { x: 200, y: 700 },
      width: 2,
      tail: 'OpenArrow',
    })
    const el = overlay.elementFor(line.id)!
    const heads = el.querySelectorAll('path[data-ending]')
    expect(heads).toHaveLength(1)
    expect((heads[0] as SVGElement).dataset.ending).toBe('tail')
    expect(heads[0]!.getAttribute('d')).toMatch(/^M/)
    // Padded for the arrowhead: wider than the line's own 100px.
    expect(parseFloat(el.style.width)).toBeGreaterThan(100)
  })

  it('draws butt and slash endings with square-cut caps, others round', () => {
    const { store, overlay } = setup()
    const line = store.add({
      type: 'line',
      page: 0,
      start: { x: 100, y: 700 },
      end: { x: 200, y: 700 },
      width: 2,
      head: 'Butt',
      tail: 'Slash',
    })
    const cap = (id: string, end: string) =>
      overlay
        .elementFor(id)!
        .querySelector(`path[data-ending="${end}"]`)!
        .getAttribute('stroke-linecap')
    expect(cap(line.id, 'head')).toBe('butt')
    expect(cap(line.id, 'tail')).toBe('butt')
    store.update(line.id, { head: 'OpenArrow' })
    expect(cap(line.id, 'head')).toBe('round')
  })

  it('polyline head renders', () => {
    const { store, overlay } = setup()
    const pl = store.add({
      type: 'polyline',
      page: 0,
      vertices: [
        { x: 100, y: 700 },
        { x: 150, y: 650 },
        { x: 200, y: 700 },
      ],
      head: 'ClosedArrow',
    })
    const el = overlay.elementFor(pl.id)!
    expect(el.querySelectorAll('path[data-ending="head"]')).toHaveLength(1)
    expect(el.querySelectorAll('path[data-ending="tail"]')).toHaveLength(0)
  })

  it('pads even a zero-width stroke to a 1px box', () => {
    const { store, overlay } = setup()
    const v = store.add({
      type: 'line',
      page: 0,
      start: { x: 100, y: 100 },
      end: { x: 100, y: 200 },
      width: 0,
    })
    const el = overlay.elementFor(v.id)!
    // 1px of stroke and 4px of hit padding either side.
    expect(el.style.width).toBe('9px')
    expect(el.style.height).toBe('109px')
  })
  it('pads session ink once, from its path bounds, whatever its derived rect', () => {
    const { store, overlay } = setup()
    const ink = store.add({
      type: 'ink',
      page: 0,
      inklist: [
        [
          { x: 10, y: 10 },
          { x: 40, y: 40 },
        ],
      ],
      width: 2,
    })
    // The store's derived rect already carries half the stroke...
    expect(ink.rect).toEqual({ x: 9, y: 9, width: 32, height: 32 })
    // ...and the element is the path bounds (10..40) padded by 1px, not padded again, and by
    // 4px more for the hit twin.
    const el = overlay.elementFor(ink.id)!
    expect(el.style.left).toBe('5px')
    expect(el.style.top).toBe(`${792 - 40 - 5}px`)
    expect(el.style.width).toBe('40px')
    expect(el.style.height).toBe('40px')
  })

  it('keeps custom elements on the annotation rect, unpadded', () => {
    const store = createAnnotationStore({
      mode: { mode: 'uncontrolled' },
      defaults: staticDefaults,
    })
    const host = mountContainer(612, 792)
    const transform = createPageTransform(page, 2, 0)
    const overlay = createOverlay({
      host,
      page: 0,
      store,
      transform,
      isCustom: () => true,
    })
    cleanup.push(() => (overlay.destroy(), host.remove()))
    for (const a of [
      store.add({
        type: 'line',
        page: 0,
        start: { x: 100, y: 300 },
        end: { x: 200, y: 300 },
        width: 3,
      }),
      store.add({
        type: 'ink',
        page: 0,
        inklist: [
          [
            { x: 10, y: 10 },
            { x: 40, y: 40 },
          ],
        ],
        width: 2,
      }),
    ]) {
      const el = overlay.elementFor(a.id)!
      const box = transform.toCssRect(a.rect)
      expect([el.style.left, el.style.top, el.style.width, el.style.height]).toEqual(
        [box.left, box.top, box.width, box.height].map((n) => `${n}px`)
      )
    }
  })

  it('Shift+Arrow nudges a focused annotation 1 pt in user space, Shift+Alt+Arrow 10 pt', () => {
    const { store, host } = setup(2)
    const a = store.add({
      type: 'redact',
      page: 0,
      rect: { x: 100, y: 600, width: 50, height: 30 },
    })
    const el = host.querySelector(`[data-annotation="${a.id}"]`) as HTMLElement
    el.focus()
    const key = (k: string, init: KeyboardEventInit = {}) =>
      el.dispatchEvent(
        new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init })
      )
    key('ArrowRight', { shiftKey: true })
    expect(store.get(a.id)!.rect).toEqual({ x: 101, y: 600, width: 50, height: 30 })
    // Up is +y in user space.
    key('ArrowUp', { shiftKey: true })
    expect(store.get(a.id)!.rect).toEqual({ x: 101, y: 601, width: 50, height: 30 })
    key('ArrowLeft', { shiftKey: true, altKey: true })
    key('ArrowDown', { shiftKey: true, altKey: true })
    expect(store.get(a.id)!.rect).toEqual({ x: 91, y: 591, width: 50, height: 30 })
    // Drawn where the store says, through the transform (zoom 2).
    expect(el.style.left).toBe('182px')
    expect(document.activeElement).toBe(el)

    // Text marks move their quads with the rect.
    const hl = store.add({ type: 'highlight', page: 0, quads })
    const hlEl = host.querySelector(`[data-annotation="${hl.id}"]`) as HTMLElement
    hlEl.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true })
    )
    const moved = store.get(hl.id)
    if (moved?.type === 'highlight') expect(moved.quads[0]!.p1).toEqual({ x: 73, y: 715 })

    // Locked items ignore it.
    store.update(a.id, { locked: true })
    key('ArrowRight', { shiftKey: true })
    expect(store.get(a.id)!.rect.x).toBe(91)
  })

  it('Ctrl/Meta+Shift+Arrow resizes a rect-shaped annotation by 1 pt, never below 1 pt', () => {
    const { store, host } = setup()
    const a = store.add({
      type: 'redact',
      page: 0,
      rect: { x: 100, y: 600, width: 2, height: 2 },
    })
    const el = host.querySelector(`[data-annotation="${a.id}"]`) as HTMLElement
    const key = (k: string, init: KeyboardEventInit) =>
      el.dispatchEvent(
        new KeyboardEvent('keydown', { key: k, shiftKey: true, bubbles: true, ...init })
      )
    key('ArrowRight', { ctrlKey: true })
    expect(store.get(a.id)!.rect).toEqual({ x: 100, y: 600, width: 3, height: 2 })
    // Down grows downwards: the top edge (y + height) stays.
    key('ArrowDown', { metaKey: true })
    expect(store.get(a.id)!.rect).toEqual({ x: 100, y: 599, width: 3, height: 3 })
    key('ArrowLeft', { ctrlKey: true })
    key('ArrowLeft', { ctrlKey: true })
    key('ArrowLeft', { ctrlKey: true })
    key('ArrowUp', { ctrlKey: true })
    key('ArrowUp', { ctrlKey: true })
    key('ArrowUp', { ctrlKey: true })
    expect(store.get(a.id)!.rect).toEqual({ x: 100, y: 601, width: 1, height: 1 })

    // A note icon and a text mark are not rect-shaped: no resize.
    const note = store.add({
      type: 'text',
      page: 0,
      rect: { x: 10, y: 10, width: 20, height: 20 },
    })
    host.querySelector(`[data-annotation="${note.id}"]`)!.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowRight',
        shiftKey: true,
        ctrlKey: true,
        bubbles: true,
      })
    )
    expect(store.get(note.id)!.rect.width).toBe(20)

    store.update(a.id, { locked: true })
    key('ArrowRight', { ctrlKey: true })
    expect(store.get(a.id)!.rect.width).toBe(1)
  })

  it('arrows without Shift still move focus and leave geometry alone', () => {
    const { store, host } = setup()
    const top = store.add({
      type: 'redact',
      page: 0,
      rect: { x: 10, y: 700, width: 20, height: 20 },
    })
    const bottom = store.add({
      type: 'redact',
      page: 0,
      rect: { x: 10, y: 100, width: 20, height: 20 },
    })
    const topEl = host.querySelector(`[data-annotation="${top.id}"]`) as HTMLElement
    topEl.focus()
    topEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    expect(document.activeElement?.getAttribute('data-annotation')).toBe(bottom.id)
    expect(store.get(top.id)!.rect.y).toBe(700)
  })

  it('draws corner handles on a selected, unlocked rect-shaped annotation only', () => {
    const { store, host } = setup()
    // Handles need the select tool on the tool root; the controller would set this.
    const toolRoot = document.createElement('div')
    toolRoot.dataset.inkTool = 'select'
    document.body.append(toolRoot)
    toolRoot.append(host)
    cleanup.push(() => toolRoot.remove())
    const area = store.add({
      type: 'redact',
      page: 0,
      rect: { x: 100, y: 600, width: 50, height: 30 },
    })
    const text = store.add({ type: 'redact', page: 0, quads })
    const note = store.add({
      type: 'text',
      page: 0,
      rect: { x: 10, y: 10, width: 20, height: 20 },
    })
    const handles = (id: string) =>
      [...host.querySelectorAll(`[data-annotation="${id}"] > .ink-handle`)].map(
        (h) => (h as HTMLElement).dataset.handle
      )
    expect(handles(area.id)).toEqual([])
    store.select([area.id, text.id, note.id])
    expect(handles(area.id)).toEqual(['nw', 'ne', 'sw', 'se', 'n', 'e', 's', 'w'])
    expect(handles(text.id)).toEqual([])
    expect(handles(note.id)).toEqual([])
    const se = host.querySelector(
      `[data-annotation="${area.id}"] > [data-handle="se"]`
    ) as HTMLElement
    expect(se.style.pointerEvents).toBe('auto')
    expect(se.style.width).toBe('8px')
    // A redraw (new geometry) keeps them.
    store.update(area.id, { rect: { x: 100, y: 600, width: 60, height: 30 } })
    expect(handles(area.id)).toHaveLength(8)
    store.update(area.id, { locked: true })
    expect(handles(area.id)).toEqual([])
    store.update(area.id, { locked: false })
    store.select([])
    expect(handles(area.id)).toEqual([])
  })

  it('draws handles under a creation tool while the root is marked made', async () => {
    const style = document.createElement('style')
    style.textContent = themeCss
    document.head.append(style)
    cleanup.push(() => style.remove())
    // The tool root is in place before the overlay, as the controller's is, so the overlay
    // watches it.
    const toolRoot = document.createElement('div')
    toolRoot.dataset.inkTool = 'shape'
    document.body.append(toolRoot)
    cleanup.push(() => toolRoot.remove())
    const host = mountContainer(612, 792)
    toolRoot.append(host)
    const store = createAnnotationStore({
      mode: { mode: 'uncontrolled' },
      defaults: staticDefaults,
    })
    const overlay = createOverlay({
      host,
      page: 0,
      store,
      transform: createPageTransform(page, 1, 0),
      onActivate: vi.fn(),
    })
    cleanup.push(() => overlay.destroy())
    const area = store.add({
      type: 'redact',
      page: 0,
      rect: { x: 100, y: 600, width: 50, height: 30 },
    })
    const handles = () => [
      ...host.querySelectorAll<HTMLElement>(
        `[data-annotation="${area.id}"] > .ink-handle`
      ),
    ]
    store.select([area.id])
    expect(handles()).toEqual([])
    toolRoot.dataset.inkMade = ''
    await vi.waitFor(() => expect(handles()).toHaveLength(8))
    for (const h of handles()) expect(getComputedStyle(h).display).not.toBe('none')
    delete toolRoot.dataset.inkMade
    await vi.waitFor(() => expect(handles()).toEqual([]))
  })

  describe('press rule', () => {
    /** A real page (canvas, text layer, overlay) of `text-simple` at zoom 1. */
    async function mountPage(isCustom?: OverlayOptions['isCustom']) {
      const style = document.createElement('style')
      style.textContent = TEXT_LAYER_CSS
      document.head.append(style)
      const doc = await openFixtureInBrowser('text-simple')
      const transform = createPageTransform(doc.pages[0]!, 1, 0)
      const host = mountContainer(transform.cssWidth, transform.cssHeight)
      const onActivate = vi.fn()
      const mount = createPageMount({
        document: doc,
        page: 0,
        host,
        transform,
        store: doc.annotations,
        onActivate,
        ...(isCustom ? { isCustom } : {}),
      })
      cleanup.push(() => {
        mount.destroy()
        host.remove()
        doc.destroy()
        style.remove()
        window.getSelection()?.removeAllRanges()
      })
      await mount.textLayer.ready
      const { items } = await doc.text(0)
      const first = items.find((i) => i.str.startsWith('Hello'))!
      return { doc, host, transform, onActivate, overlay: mount.overlay, first }
    }

    const fire = (
      target: Element,
      type: 'pointerdown' | 'pointermove' | 'pointerup',
      clientX: number,
      clientY: number
    ) =>
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          clientX,
          clientY,
          button: 0,
          buttons: type === 'pointerup' ? 0 : 1,
          pointerId: 1,
          isPrimary: true,
        })
      )

    it('a drag across a highlight selects text, not the highlight', async () => {
      const { doc, host, transform, first } = await mountPage()
      const hl = doc.annotations.add({ type: 'highlight', page: 0, quads: [first.quad] })
      const box = transform.toCssRect(first.rect)
      const r = host.getBoundingClientRect()
      const x = r.left + box.left + 4
      const y = r.top + box.top + box.height / 2
      const target = document.elementFromPoint(x, y)!
      expect(target.tagName).toBe('polygon')
      expect(target.closest('[data-annotation]')?.getAttribute('data-annotation')).toBe(
        hl.id
      )
      fire(target, 'pointerdown', x, y)
      expect(doc.annotations.selection.get()).toEqual([])
      fire(target, 'pointermove', x + 20, y)
      fire(target, 'pointermove', x + 40, y)
      fire(target, 'pointerup', x + 40, y)
      expect(doc.annotations.selection.get()).toEqual([])
      expect(window.getSelection()?.toString()).not.toBe('')
    })

    /** A highlight over the first line that the host draws: its element holds `content`. */
    async function mountHostHighlight() {
      const page = await mountPage(() => true)
      const { doc, host, transform, first } = page
      const hl = doc.annotations.add({ type: 'highlight', page: 0, quads: [first.quad] })
      const node = host.querySelector<HTMLElement>(`[data-annotation="${hl.id}"]`)!
      const content = document.createElement('div')
      content.style.cssText = 'position:absolute;inset:0;'
      node.append(content)
      const box = transform.toCssRect(first.rect)
      const r = host.getBoundingClientRect()
      const x = r.left + box.left + 4
      const y = r.top + box.top + box.height / 2
      /** A cancelable press on `target`; true when something prevented it. */
      const press = (target: Element): boolean =>
        !target.dispatchEvent(
          new PointerEvent('pointerdown', {
            bubbles: true,
            cancelable: true,
            clientX: x,
            clientY: y,
            button: 0,
            buttons: 1,
            pointerId: 1,
            isPrimary: true,
          })
        )
      return { ...page, hl, node, content, x, y, press }
    }

    it('a drag from the content of a highlight the host draws selects text', async () => {
      const { doc, content, onActivate, x, y, press } = await mountHostHighlight()
      expect(document.elementFromPoint(x, y)).toBe(content)
      expect(press(content)).toBe(true)
      fire(content, 'pointermove', x + 20, y)
      fire(content, 'pointermove', x + 40, y)
      const text = window.getSelection()?.toString() ?? ''
      expect(text.length).toBeGreaterThan(0)
      expect('Hello Inkbar. This document exercises text selection.').toContain(text)
      const clicked = vi.fn()
      content.addEventListener('click', clicked)
      fire(content, 'pointerup', x + 40, y)
      // The click the browser sends after the drag does not reach the host's content.
      content.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      expect(clicked).not.toHaveBeenCalled()
      expect(doc.annotations.selection.get()).toEqual([])
      expect(onActivate).not.toHaveBeenCalled()
      // A later click does.
      await new Promise((resolve) => setTimeout(resolve, 0))
      content.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      expect(clicked).toHaveBeenCalledTimes(1)
    })

    it('a click on that content stays the host’s: nothing is selected or activated', async () => {
      const { doc, content, onActivate, x, y, press } = await mountHostHighlight()
      const clicked = vi.fn()
      content.addEventListener('click', clicked)
      press(content)
      fire(content, 'pointermove', x + 2, y)
      fire(content, 'pointerup', x + 2, y)
      content.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      expect(clicked).toHaveBeenCalledTimes(1)
      expect(doc.annotations.selection.get()).toEqual([])
      expect(onActivate).not.toHaveBeenCalled()
      expect(window.getSelection()?.toString()).toBe('')
    })

    it('a press on a control in that content is the control’s', async () => {
      const { content, x, y, press } = await mountHostHighlight()
      const button = document.createElement('button')
      content.append(button)
      expect(press(button)).toBe(false)
      fire(button, 'pointermove', x + 40, y)
      expect(window.getSelection()?.toString()).toBe('')
    })

    it('a press the host’s content prevents starts no text drag', async () => {
      const { content, x, y, press } = await mountHostHighlight()
      content.addEventListener('pointerdown', (e) => e.preventDefault())
      press(content)
      fire(content, 'pointermove', x + 40, y)
      expect(window.getSelection()?.toString()).toBe('')
    })

    it('a press on the content of another kind the host draws is left alone', async () => {
      const { doc, host } = await mountPage(() => true)
      const sq = doc.annotations.add({
        type: 'square',
        page: 0,
        rect: { x: 300, y: 300, width: 60, height: 40 },
      })
      const node = host.querySelector<HTMLElement>(`[data-annotation="${sq.id}"]`)!
      const content = document.createElement('div')
      node.append(content)
      const e = new PointerEvent('pointerdown', { bubbles: true, cancelable: true })
      content.dispatchEvent(e)
      expect(e.defaultPrevented).toBe(false)
      expect(doc.annotations.selection.get()).toEqual([])
    })

    it('a press inside a mask reaches the text layer', async () => {
      const { doc, host, transform, first } = await mountPage()
      const { x, y, width, height } = first.rect
      doc.annotations.add({
        type: 'mask',
        page: 0,
        rect: { x: x - 40, y: y - 40, width: width + 80, height: height + 80 },
        shape: 'rect',
      })
      const box = transform.toCssRect(first.rect)
      const r = host.getBoundingClientRect()
      const target = document.elementFromPoint(
        r.left + box.left + 4,
        r.top + box.top + box.height / 2
      )!
      expect(target.closest('[data-annotation]')).toBeNull()
      expect(target.closest('.ink-text-layer')).not.toBeNull()
    })

    it('a click on a highlight selects and activates it', async () => {
      const { doc, host, transform, onActivate, first } = await mountPage()
      const hl = doc.annotations.add({ type: 'highlight', page: 0, quads: [first.quad] })
      const box = transform.toCssRect(first.rect)
      const r = host.getBoundingClientRect()
      const x = r.left + box.left + 4
      const y = r.top + box.top + box.height / 2
      const target = document.elementFromPoint(x, y)!
      fire(target, 'pointerdown', x, y)
      // Nothing yet: the press might still become a text drag.
      expect(doc.annotations.selection.get()).toEqual([])
      expect(onActivate).not.toHaveBeenCalled()
      fire(target, 'pointermove', x + 2, y)
      fire(target, 'pointerup', x + 2, y)
      expect(doc.annotations.selection.get()).toEqual([hl.id])
      expect(onActivate).toHaveBeenCalledWith(hl.id)
    })

    it('a press on a filled square selects it immediately', async () => {
      const { doc, host, transform, onActivate } = await mountPage()
      const sq = doc.annotations.add({
        type: 'square',
        page: 0,
        rect: { x: 300, y: 300, width: 60, height: 40 },
        interiorColor: '#00ff00',
      })
      const box = transform.toCssRect(sq.rect)
      const r = host.getBoundingClientRect()
      const x = r.left + box.left + box.width / 2
      const y = r.top + box.top + box.height / 2
      const target = document.elementFromPoint(x, y)!
      expect(target.closest('[data-annotation]')?.getAttribute('data-annotation')).toBe(
        sq.id
      )
      fire(target, 'pointerdown', x, y)
      expect(doc.annotations.selection.get()).toEqual([sq.id])
      expect(onActivate).toHaveBeenCalledWith(sq.id)
    })
  })
})

describe('loupe', () => {
  /** An overlay over `name`'s first page with the document, at a device pixel ratio of 1. */
  async function mountLoupePage(
    name: 'text-simple' | 'text-rotated-90' = 'text-simple',
    zoom = 1,
    rotation: 0 | 90 | 180 | 270 = 0
  ) {
    const doc = await openFixtureInBrowser(name)
    const transform = createPageTransform(doc.pages[0]!, zoom, rotation)
    const host = mountContainer(transform.cssWidth, transform.cssHeight)
    // Counts the lens's renders: each is one draw by the reader.
    const renders = vi.spyOn(doc._reader, 'draw')
    const overlay = createOverlay({
      host,
      page: 0,
      store: doc.annotations,
      transform,
      document: doc,
      devicePixelRatio: 1,
    })
    cleanup.push(() => {
      overlay.destroy()
      host.remove()
      void doc.destroy()
    })
    return { doc, host, overlay, transform, renders }
  }

  const lens = (host: HTMLElement) =>
    host.querySelector<HTMLCanvasElement>('[data-annotation] canvas[data-ink-loupe]')

  const dark = (c: HTMLCanvasElement): number => {
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
    let n = 0
    for (let i = 0; i < d.length; i += 4) if (d[i]! < 128) n++
    return n
  }

  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

  it('loupe shows a circular canvas magnifying the content under its centre', async () => {
    const { doc, host, renders } = await mountLoupePage()
    const loupe = doc.annotations.add({
      type: 'loupe',
      page: 0,
      rect: { x: 60, y: 680, width: 80, height: 80 },
    })
    const el = host.querySelector<HTMLElement>(`[data-annotation="${loupe.id}"]`)!
    expect(el.dataset.type).toBe('loupe')
    expect(el.getAttribute('aria-label')).toBe('Loupe')
    const canvas = lens(host)!
    expect(canvas).not.toBeNull()
    expect(canvas.style.clipPath).toMatch(/^circle\(/)
    // The rim is the annotation's colour and width, drawn over the canvas.
    const rim = el.querySelector('svg circle')!
    expect(rim.getAttribute('stroke')).toBe(loupe.color)
    expect(rim.getAttribute('stroke-width')).toBe('2')
    expect(
      canvas.compareDocumentPosition(rim) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    await expect.poll(() => canvas.width).toBe(80)
    expect(canvas.height).toBe(80)
    expect(dark(canvas)).toBeGreaterThan(0)

    // Same pixels as the 40pt square under the centre, rendered at twice the zoom.
    const expected = document.createElement('canvas')
    await renderRegion(doc, 0, { x: 80, y: 700, width: 40, height: 40 }, 2, expected)
    const a = canvas.getContext('2d')!.getImageData(0, 0, 80, 80).data
    const b = expected.getContext('2d')!.getImageData(0, 0, 80, 80).data
    let diff = 0
    for (let i = 0; i < a.length; i++) diff += Math.abs(a[i]! - b[i]!)
    expect(diff / a.length).toBeLessThan(4)

    // A move re-renders, debounced: nothing at once, one render after the pause.
    const before = renders.mock.calls.length
    doc.annotations.update(loupe.id, { rect: { x: 300, y: 300, width: 80, height: 80 } })
    doc.annotations.update(loupe.id, { rect: { x: 310, y: 300, width: 80, height: 80 } })
    expect(renders.mock.calls.length).toBe(before)
    expect(lens(host)).toBe(canvas)
    await expect.poll(() => renders.mock.calls.length).toBe(before + 1)
    await wait(150)
    expect(renders.mock.calls.length).toBe(before + 1)
    expect(lens(host)).toBe(canvas)
  })

  it('loupe re-renders when the device pixel ratio changes', async () => {
    const original = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio')
    const setDpr = (value: number) =>
      Object.defineProperty(window, 'devicePixelRatio', { value, configurable: true })
    cleanup.push(() => {
      if (original) Object.defineProperty(window, 'devicePixelRatio', original)
      else delete (window as { devicePixelRatio?: number }).devicePixelRatio
    })
    // A controllable stand-in for the resolution media queries.
    const listeners = new Map<string, Set<() => void>>()
    const matchMedia = vi.spyOn(window, 'matchMedia').mockImplementation((media) => {
      const set = listeners.get(media) ?? new Set<() => void>()
      listeners.set(media, set)
      return {
        media,
        matches: true,
        addEventListener: (_: string, fn: () => void) => set.add(fn),
        removeEventListener: (_: string, fn: () => void) => set.delete(fn),
      } as unknown as MediaQueryList
    })
    cleanup.unshift(() => matchMedia.mockRestore())
    setDpr(1)
    const doc = await openFixtureInBrowser('text-simple')
    const transform = createPageTransform(doc.pages[0]!, 1, 0)
    const host = mountContainer(transform.cssWidth, transform.cssHeight)
    const overlay = createOverlay({
      host,
      page: 0,
      store: doc.annotations,
      transform,
      document: doc,
    })
    cleanup.push(() => {
      overlay.destroy()
      host.remove()
      void doc.destroy()
    })
    doc.annotations.add({
      type: 'loupe',
      page: 0,
      rect: { x: 60, y: 680, width: 80, height: 80 },
      magnification: 2,
    })
    const canvas = lens(host)!
    await expect.poll(() => canvas.width).toBe(80)
    setDpr(2)
    for (const fn of listeners.get('(resolution: 1dppx)') ?? []) fn()
    await expect.poll(() => canvas.width).toBe(160)
    overlay.destroy()
    expect([...listeners.values()].every((set) => set.size === 0)).toBe(true)
  })

  it('loupe re-renders debounced on zoom', async () => {
    const { doc, host, overlay, renders } = await mountLoupePage()
    doc.annotations.add({
      type: 'loupe',
      page: 0,
      rect: { x: 60, y: 680, width: 80, height: 80 },
      magnification: 3,
    })
    const canvas = lens(host)!
    await expect.poll(() => canvas.width).toBe(80)
    await wait(150)
    const before = renders.mock.calls.length
    for (const zoom of [1.25, 1.5, 2])
      overlay.update(createPageTransform(doc.pages[0]!, zoom, 0))
    expect(renders.mock.calls.length).toBe(before)
    // The old bitmap stretches with the element until the new one lands.
    expect(canvas.style.width).toBe('100%')
    await expect.poll(() => canvas.width).toBe(160)
    await wait(150)
    expect(renders.mock.calls.length).toBe(before + 1)
  })

  it.each([0, 270] as const)(
    'magnifies the region as the page shows it on a /Rotate 90 page at view rotation %i',
    async (view) => {
      const { doc, host, transform } = await mountLoupePage('text-rotated-90', 1, view)
      doc.annotations.add({
        type: 'loupe',
        page: 0,
        rect: { x: 60, y: 680, width: 80, height: 80 },
      })
      const canvas = lens(host)!
      await expect.poll(() => canvas.width).toBe(80)
      const expected = document.createElement('canvas')
      const region = { x: 80, y: 700, width: 40, height: 40 }
      await renderRegion(doc, 0, region, 2, expected, undefined, transform.totalRotation)
      const a = canvas.getContext('2d')!.getImageData(0, 0, 80, 80).data
      const b = expected.getContext('2d')!.getImageData(0, 0, 80, 80).data
      let diff = 0
      for (let i = 0; i < a.length; i++) diff += Math.abs(a[i]! - b[i]!)
      expect(dark(canvas)).toBeGreaterThan(0)
      expect(diff / a.length).toBeLessThan(4)
    }
  )

  it('draws only the rim without a document, and drops the canvas when removed', () => {
    const { store, host } = setup()
    const loupe = store.add({
      type: 'loupe',
      page: 0,
      rect: { x: 60, y: 680, width: 80, height: 80 },
    })
    const el = host.querySelector<HTMLElement>(`[data-annotation="${loupe.id}"]`)!
    expect(el.querySelector('svg circle')).not.toBeNull()
    expect(lens(host)).toBeNull()
    store.remove(loupe.id)
    expect(host.querySelector('[data-annotation]')).toBeNull()
  })

  it('a page mount passes its document, so its loupes magnify', async () => {
    const doc = await openFixtureInBrowser('text-simple')
    const transform = createPageTransform(doc.pages[0]!, 1, 0)
    const host = mountContainer(transform.cssWidth, transform.cssHeight)
    const mount = createPageMount({
      document: doc,
      page: 0,
      host,
      transform,
      store: doc.annotations,
      devicePixelRatio: 2,
    })
    cleanup.push(() => {
      mount.destroy()
      host.remove()
      void doc.destroy()
    })
    doc.annotations.add({
      type: 'loupe',
      page: 0,
      rect: { x: 60, y: 680, width: 80, height: 80 },
    })
    const canvas = lens(host)!
    // Device pixels: the element's 80 CSS px at a ratio of 2.
    await expect.poll(() => canvas.width).toBe(160)
  })
})

describe('mask', () => {
  const SVG_NS = 'http://www.w3.org/2000/svg'

  /** An overlay over `name`'s first page, at `zoom` and a view `rotation`. */
  async function mountMaskPage(
    name: 'text-simple' | 'text-rotated-90' = 'text-simple',
    zoom = 1,
    rotation: 0 | 90 | 180 | 270 = 0
  ) {
    const doc = await openFixtureInBrowser(name)
    const transform = createPageTransform(doc.pages[0]!, zoom, rotation)
    const host = mountContainer(transform.cssWidth, transform.cssHeight)
    const overlay = createOverlay({ host, page: 0, store: doc.annotations, transform })
    cleanup.push(() => {
      overlay.destroy()
      host.remove()
      void doc.destroy()
    })
    return { doc, host, overlay, transform }
  }

  const layer = (host: HTMLElement) =>
    host.querySelector<SVGSVGElement>('svg[data-ink-mask-layer]')

  type Pt = [number, number]
  /**
   * A path's subpaths, each with whether it is closed and its end points sorted: the order a
   * path visits its corners in is not behaviour. Points are numbers, compared with a tolerance
   * (`samePoints`).
   */
  const subpaths = (d: string): { closed: boolean; points: Pt[] }[] =>
    d
      .split(/(?=M)/)
      .filter(Boolean)
      .map((sub) => {
        const points = [...sub.matchAll(/[MLA]([^MLAZ]*)/g)]
          .map((m): Pt => {
            const n = (m[1]!.match(/-?\d+(\.\d+)?/g) ?? []).map(Number)
            return [n[n.length - 2]!, n[n.length - 1]!]
          })
          .sort((p, q) => p[0] - q[0] || p[1] - q[1])
        // A corner a path visits twice is one point.
        const distinct = points.filter(
          (p, i) =>
            i === 0 ||
            Math.hypot(p[0] - points[i - 1]![0], p[1] - points[i - 1]![1]) > 1e-6
        )
        return { closed: sub.trimEnd().endsWith('Z'), points: distinct }
      })

  /** The corner points of a rectangle, sorted as `subpaths` sorts them. */
  const corners = (l: number, t: number, r: number, b: number): Pt[] =>
    (
      [
        [l, t],
        [r, t],
        [r, b],
        [l, b],
      ] as Pt[]
    ).sort((p, q) => p[0] - q[0] || p[1] - q[1])

  /** Whether `got` is `want`, point for point, to within 0.0005 on each coordinate. */
  const samePoints = (got: Pt[], want: Pt[], what = 'points'): void => {
    expect(got, what).toHaveLength(want.length)
    got.forEach((p, i) => {
      expect(p[0], `${what}[${i}].x`).toBeCloseTo(want[i]![0], 3)
      expect(p[1], `${what}[${i}].y`).toBeCloseTo(want[i]![1], 3)
    })
  }

  it('mask layer covers the page minus the shape with an even-odd path at dim opacity', async () => {
    const { doc, host, overlay } = await mountMaskPage('text-simple', 2)
    expect(layer(host)).toBeNull()
    const mask = doc.annotations.add({
      type: 'mask',
      page: 0,
      rect: { x: 100, y: 500, width: 200, height: 100 },
      shape: 'rect',
      dim: 0.7,
    })
    const svg = layer(host)!
    // Above the page canvas and text layer, below the annotation overlay, and never a target.
    expect(svg.namespaceURI).toBe(SVG_NS)
    expect(svg.nextElementSibling).toBe(overlay.element)
    expect(svg.style.pointerEvents).toBe('none')
    expect(svg.getAttribute('width')).toBe('1224')
    expect(svg.getAttribute('height')).toBe('1584')
    const paths = svg.querySelectorAll('path')
    expect(paths).toHaveLength(1)
    const path = paths[0]!
    expect(path.getAttribute('fill-rule')).toBe('evenodd')
    expect(path.getAttribute('fill')).toBe(mask.color)
    expect(path.getAttribute('fill-opacity')).toBe('0.7')
    // The page outline, then the shape's: css (200, 384) to (600, 584) at 2x.
    const outlines = subpaths(path.getAttribute('d')!)
    expect(outlines.map((sub) => sub.closed)).toEqual([true, true])
    samePoints(outlines[0]!.points, corners(0, 0, 1224, 1584), 'the page')
    samePoints(outlines[1]!.points, corners(200, 384, 600, 584), 'the shape')

    // A change to the mask redraws it; removing it removes the layer.
    doc.annotations.update(mask.id, { dim: 0.2, shape: 'ellipse' })
    const ellipse = layer(host)!.querySelector('path')!
    expect(ellipse.getAttribute('fill-opacity')).toBe('0.2')
    expect(ellipse.getAttribute('d')).toMatch(/A/)
    // The ellipse's bounding box is the rect's: end points at its left and right, mid-height.
    const cut = subpaths(ellipse.getAttribute('d')!)
    expect(cut.map((c) => c.closed)).toEqual([true, true])
    samePoints(
      cut[1]!.points,
      [
        [200, 484],
        [600, 484],
      ],
      'the ellipse'
    )
    // Both arcs have the rect's radii (200 x 100 pt at zoom 2: rx 200, ry 100 CSS px), the
    // first ending at the right of the ellipse (600, 484), the second back at its left (200, 484).
    const arcs = [...ellipse.getAttribute('d')!.matchAll(/A([^MLAZ]*)/g)].map((m) =>
      m[1]!.trim().split(/[ ,]+/).map(Number)
    )
    expect(arcs).toEqual([
      [200, 100, 0, 1, 0, 600, 484],
      [200, 100, 0, 1, 0, 200, 484],
    ])
    expect(ellipse.getAttribute('fill-rule')).toBe('evenodd')
    doc.annotations.remove(mask.id)
    expect(layer(host)).toBeNull()
  })

  it('mask only covers its own page and follows zoom', async () => {
    const { doc, host, overlay } = await mountMaskPage()
    doc.annotations.add({
      type: 'mask',
      page: 1,
      rect: { x: 0, y: 0, width: 10, height: 10 },
      shape: 'rect',
    })
    expect(layer(host)).toBeNull()
    doc.annotations.add({
      type: 'mask',
      page: 0,
      rect: { x: 100, y: 500, width: 200, height: 100 },
      shape: 'rect',
    })
    overlay.update(createPageTransform(doc.pages[0]!, 0.5, 0))
    const d = layer(host)!.querySelector('path')!.getAttribute('d')!
    const cut = subpaths(d)
    expect(cut.map((sub) => sub.closed)).toEqual([true, true])
    samePoints(cut[0]!.points, corners(0, 0, 306, 396), 'the page')
    samePoints(cut[1]!.points, corners(50, 96, 150, 146), 'the shape')
    expect(layer(host)!.getAttribute('width')).toBe('306')
  })

  it('mask on the rotated fixture covers the whole page at view rotation 0 and 270', async () => {
    for (const view of [0, 270] as const) {
      const { doc, host, transform } = await mountMaskPage('text-rotated-90', 1, view)
      const rect = { x: 100, y: 300, width: 200, height: 100 }
      doc.annotations.add({ type: 'mask', page: 0, rect, shape: 'rect' })
      const svg = layer(host)!
      expect(svg.getAttribute('width')).toBe(String(transform.cssWidth))
      expect(svg.getAttribute('height')).toBe(String(transform.cssHeight))
      const cut = subpaths(svg.querySelector('path')!.getAttribute('d')!)
      expect(cut.map((sub) => sub.closed)).toEqual([true, true])
      samePoints(
        cut[0]!.points,
        corners(0, 0, transform.cssWidth, transform.cssHeight),
        `the page at ${view}`
      )
      // The shape is the rect's own css box under the page's turn.
      const c = transform.toCssRect(rect)
      samePoints(
        cut[1]!.points,
        corners(c.left, c.top, c.left + c.width, c.top + c.height),
        `the shape at ${view}`
      )
      // /Rotate 90 plus the view: sides swap at a quarter turn, not at a half or full one.
      const swapped = transform.totalRotation % 180 !== 0
      expect(c.width, String(view)).toBeCloseTo(swapped ? rect.height : rect.width)
      expect(c.height, String(view)).toBeCloseTo(swapped ? rect.width : rect.height)
      expect(c.left + c.width).toBeLessThanOrEqual(transform.cssWidth)
      expect(c.top + c.height).toBeLessThanOrEqual(transform.cssHeight)
    }
  })

  it('mask is selectable by its edge, not its inside or the dimmed area', async () => {
    const { doc, host } = await mountMaskPage()
    const mask = doc.annotations.add({
      type: 'mask',
      page: 0,
      rect: { x: 100, y: 500, width: 200, height: 100 },
      shape: 'ellipse',
    })
    const el = host.querySelector<HTMLElement>(`[data-annotation="${mask.id}"]`)!
    expect(el.dataset.type).toBe('mask')
    expect(el.getAttribute('aria-label')).toBe('Mask')
    const box = host.getBoundingClientRect()
    // css box: left 100..300, top 192..292. The ellipse's left edge is at (100, 242).
    const at = (x: number, y: number) =>
      document.elementFromPoint(box.left + x, box.top + y)
    expect(at(102, 242)?.closest('[data-annotation]')).toBe(el)
    // The spotlight inside the edge belongs to the page, as does the box corner.
    expect(at(200, 242)?.closest('[data-annotation]')).toBeNull()
    expect(at(102, 194)?.closest('[data-annotation]')).toBeNull()
    // Far outside the shape, in the dimmed area.
    expect(at(450, 500)?.closest('[data-annotation]')).toBeNull()
    expect(at(450, 500)?.closest('[data-ink-mask-layer]')).toBeNull()
    // A press on the edge selects the mask.
    at(102, 242)?.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, button: 0, isPrimary: true })
    )
    expect(doc.annotations.selection.get()).toEqual([mask.id])
  })

  it('a rect mask takes presses along its edge only', async () => {
    const { doc, host } = await mountMaskPage()
    const mask = doc.annotations.add({
      type: 'mask',
      page: 0,
      rect: { x: 100, y: 500, width: 200, height: 100 },
      shape: 'rect',
    })
    const el = host.querySelector<HTMLElement>(`[data-annotation="${mask.id}"]`)!
    const box = host.getBoundingClientRect()
    const at = (x: number, y: number) =>
      document.elementFromPoint(box.left + x, box.top + y)
    expect(at(102, 194)?.closest('[data-annotation]')).toBe(el)
    expect(at(200, 290)?.closest('[data-annotation]')).toBe(el)
    expect(at(98, 194)?.closest('[data-annotation]')).toBeNull()
    expect(at(200, 242)?.closest('[data-annotation]')).toBeNull()
  })
})

describe('hit areas', () => {
  /** The annotation under a point `x`,`y` CSS px into the host. */
  function under(host: HTMLElement, x: number, y: number) {
    const r = host.getBoundingClientRect()
    return document.elementFromPoint(r.left + x, r.top + y)?.closest('[data-annotation]')
  }

  it('a press 3px off a 1pt line hits it', () => {
    const { store, host, overlay } = setup()
    const line = store.add({
      type: 'line',
      page: 0,
      start: { x: 100, y: 700 },
      end: { x: 200, y: 700 },
      width: 1,
    })
    const el = overlay.elementFor(line.id)!
    expect(under(host, 150, 92 + 3)).toBe(el)
    expect(under(host, 150, 92 - 3)).toBe(el)
    expect(under(host, 150, 92 + 6)).toBeNull()
    const twin = el.querySelector('[data-ink-hit-stroke]')!
    expect(twin.getAttribute('stroke')).toBe('transparent')
    expect(twin.getAttribute('stroke-width')).toBe('8')
    expect(twin.getAttribute('pointer-events')).toBe('stroke')
  })

  it("a press 3px outside an unfilled square's border hits it", () => {
    const { store, host, overlay } = setup()
    const sq = store.add({
      type: 'square',
      page: 0,
      rect: { x: 100, y: 500, width: 100, height: 100 },
    })
    const el = overlay.elementFor(sq.id)!
    // The rect spans CSS left 100..200, top 192..292.
    expect(under(host, 97, 242)).toBe(el)
    expect(under(host, 103, 242)).toBe(el)
    expect(under(host, 150, 295)).toBe(el)
  })

  it('a press in the middle of an unfilled square misses it', () => {
    const { store, host } = setup()
    store.add({
      type: 'square',
      page: 0,
      rect: { x: 100, y: 500, width: 100, height: 100 },
    })
    expect(under(host, 150, 242)).toBeNull()
  })

  it("puts an unfilled square's handles on its rect, not its padded element", () => {
    const { store, host, overlay } = setup()
    // Handles need the select tool on the tool root; the controller would set this.
    const toolRoot = document.createElement('div')
    toolRoot.dataset.inkTool = 'select'
    document.body.append(toolRoot)
    toolRoot.append(host)
    cleanup.push(() => toolRoot.remove())
    const rect = { x: 100, y: 500, width: 100, height: 100 }
    const sq = store.add({ type: 'square', page: 0, rect })
    store.select([sq.id])
    const el = overlay.elementFor(sq.id)!
    const nw = el.querySelector<HTMLElement>('[data-handle="nw"]')!
    const se = el.querySelector<HTMLElement>('[data-handle="se"]')!
    // The rect spans CSS left 100..200, top 192..292, in an element 4px larger each side.
    expect(parseFloat(el.style.left)).toBeLessThan(100)
    const at = (h: HTMLElement) => [
      parseFloat(el.style.left) + parseFloat(h.style.left) + h.offsetWidth / 2,
      parseFloat(el.style.top) + parseFloat(h.style.top) + h.offsetHeight / 2,
    ]
    expect(at(nw)).toEqual([100, 192])
    expect(at(se)).toEqual([200, 292])
  })

  it('a press 3px off an ink stroke hits it', () => {
    const { store, host, overlay } = setup()
    const ink = store.add({
      type: 'ink',
      page: 0,
      inklist: [
        [
          { x: 100, y: 100 },
          { x: 200, y: 100 },
        ],
      ],
      width: 1,
    })
    const el = overlay.elementFor(ink.id)!
    expect(under(host, 150, 692 + 3)).toBe(el)
    expect(under(host, 150, 692 - 3)).toBe(el)
    expect(under(host, 150, 692 + 8)).toBeNull()
  })

  it('a filled square has no hit twin', () => {
    const { store, host, overlay } = setup()
    const sq = store.add({
      type: 'square',
      page: 0,
      rect: { x: 100, y: 500, width: 100, height: 100 },
      interiorColor: '#00ff00',
    })
    const el = overlay.elementFor(sq.id)!
    expect(el.querySelector('[data-ink-hit-stroke]')).toBeNull()
    expect(el.style.left).toBe('100px')
    expect(under(host, 150, 242)).toBe(el)
    expect(under(host, 97, 242)).toBeNull()
  })
})

describe('overlay labels from messages', () => {
  it('labels from messages, and relabels the same element on a change', () => {
    const messages = createMessageState()
    const store = createAnnotationStore({
      mode: { mode: 'uncontrolled' },
      defaults: staticDefaults,
    })
    const host = mountContainer(612, 792)
    const overlay = createOverlay({
      host,
      page: 0,
      store,
      transform: createPageTransform(page, 1, 0),
      messages,
    })
    cleanup.push(() => (overlay.destroy(), host.remove()))
    const hl = store.add({
      type: 'highlight',
      page: 0,
      quads,
      author: 'Ann',
      contents: 'Hi',
    })
    const el = host.querySelector<HTMLElement>(`[data-annotation="${hl.id}"]`)!
    expect(el.getAttribute('aria-label')).toBe('Highlight with comment by Ann')
    messages.setMessages({
      annotations: {
        highlight: 'Surlignage',
        withComment: template('fr', '{name} avec commentaire'),
        byAuthor: template('fr', '{name} par {author}'),
      },
    })
    const same = host.querySelector<HTMLElement>(`[data-annotation="${hl.id}"]`)!
    expect(same).toBe(el)
    expect(el.getAttribute('aria-label')).toBe('Surlignage avec commentaire par Ann')
  })
})

describe('notes', () => {
  const rect = { x: 100, y: 100, width: 20, height: 20 }

  /** An overlay over a page, with the theme loaded, and the note's element after `make` ran. */
  function noted(
    opts: {
      zoom?: number
      rotation?: 0 | 90
      pageRotate?: 0 | 90
      defaults?: ReturnType<typeof cssVariableDefaults>
    } = {}
  ) {
    const style = document.createElement('style')
    style.textContent = themeCss
    document.head.append(style)
    const store = createAnnotationStore({
      mode: { mode: 'uncontrolled' },
      defaults: opts.defaults ?? staticDefaults,
    })
    const host = mountContainer(612 * (opts.zoom ?? 1), 792 * (opts.zoom ?? 1))
    const overlay = createOverlay({
      host,
      page: 0,
      store,
      transform: createPageTransform(
        { ...page, rotate: opts.pageRotate ?? 0 },
        opts.zoom ?? 1,
        opts.rotation ?? 0
      ),
    })
    cleanup.push(() => (overlay.destroy(), host.remove(), style.remove()))
    const el = (id: string) =>
      host.querySelector<HTMLElement>(`[data-annotation="${id}"]`)!
    return { store, host, overlay, el }
  }

  it('shows its own colour, not the theme variable', () => {
    const { store, host, el } = noted()
    host.style.setProperty('--ink-note', '#ff0000')
    const note = store.add({
      type: 'text',
      page: 0,
      rect,
      icon: 'Comment',
      color: '#3366CC',
    })
    const square = el(note.id).querySelector<SVGPathElement>('path.ink-note-icon')!
    expect(square.getAttribute('fill')).toBe('#3366CC')
    expect(getComputedStyle(square).fill).toBe('rgb(51, 102, 204)')
  })

  it('--ink-note colours a note made afterwards and leaves an existing one alone', () => {
    const root = mountContainer(10, 10)
    cleanup.push(() => root.remove())
    const { store, el } = noted({ defaults: cssVariableDefaults(root) })
    const first = store.add({ type: 'text', page: 0, rect, icon: 'Comment' })
    expect(first.color).toBe('#F2C230')
    root.style.setProperty('--ink-note', '#00aa55')
    const second = store.add({
      type: 'text',
      page: 0,
      rect: { ...rect, x: 200 },
      icon: 'Comment',
    })
    expect(second.color).toBe('#00AA55')
    const fillOf = (id: string) =>
      el(id).querySelector('path.ink-note-icon')!.getAttribute('fill')
    expect(fillOf(first.id)).toBe('#F2C230')
    expect(fillOf(second.id)).toBe('#00AA55')
  })

  it('a note from the file with no appearance is drawn in the file’s colour', () => {
    const { store, el } = noted()
    const made = store.add({ type: 'text', page: 0, rect, icon: 'Comment' })
    store._setEmbedded([
      {
        ...made,
        id: 'from-file',
        color: '#00AA55',
        source: 'pdf',
        locked: true,
        hasAppearance: false,
      },
    ])
    const square = el('from-file').querySelector('path.ink-note-icon')!
    expect(square.getAttribute('fill')).toBe('#00AA55')
  })

  it('stays pressable over its whole square, glyph and corners included', () => {
    const { store, el } = noted({ zoom: 2 })
    const note = store.add({ type: 'text', page: 0, rect, icon: 'Comment' })
    el(note.id).scrollIntoView({ block: 'center' })
    const box = el(note.id).getBoundingClientRect()
    expect(box.width).toBe(40)
    // The middle of the glyph, a spot between its strokes, and the four corners of the square,
    // which the rounded corners leave unpainted.
    const spots: [number, number][] = [
      [0.5, 0.5],
      [0.35, 0.65],
      [0.02, 0.02],
      [0.98, 0.02],
      [0.98, 0.98],
      [0.02, 0.98],
    ]
    for (const [fx, fy] of spots) {
      const hit = document.elementFromPoint(
        box.left + box.width * fx,
        box.top + box.height * fy
      )
      expect(hit?.closest('[data-annotation]'), `${fx},${fy}`).toBe(el(note.id))
      expect(hit?.hasAttribute('data-ink-hit-area'), `${fx},${fy}`).toBe(true)
    }
    // The press area is painted inline, so a host rule cannot fill it.
    const style = document.createElement('style')
    style.textContent = 'svg rect { fill: red; stroke: blue }'
    document.head.append(style)
    cleanup.push(() => style.remove())
    const hit = el(note.id).querySelector('rect[data-ink-hit-area]')!
    expect(getComputedStyle(hit).fill).toBe('rgba(0, 0, 0, 0)')
  })

  it('keeps the shadow, once, on the note’s own svg', () => {
    const { store, el } = noted({ zoom: 2 })
    const note = store.add({ type: 'text', page: 0, rect, icon: 'Check' })
    const filtered = [el(note.id), ...el(note.id).querySelectorAll('*')].filter(
      (n) => getComputedStyle(n).filter !== 'none'
    )
    expect(filtered).toHaveLength(1)
    expect(filtered[0]).toBe(el(note.id).querySelector(':scope > svg[data-ink-note]'))
    expect(getComputedStyle(filtered[0]!).filter).toMatch(/drop-shadow/)
  })

  it('marks the svg only while the element holds a note', () => {
    const { store, el } = noted()
    const note = store.add({ type: 'text', page: 0, rect, icon: 'Comment' })
    const node = el(note.id)
    expect(node.querySelector('svg[data-ink-note]')).not.toBeNull()
    // The element is reused when a type changes: draw another type into it.
    const square = store.add({ type: 'square', page: 0, rect, width: 2 })
    renderAnnotationContent(node, store.get(square.id)!, createPageTransform(page, 1, 0))
    expect(node.querySelector('svg[data-ink-note]')).toBeNull()
    expect(getComputedStyle(node.querySelector('svg')!).filter).toBe('none')
  })

  it('turns its glyph with the view', () => {
    // Insert is a chevron: its middle point is its apex, which points up on the page as shown.
    const apex = (rotation: 0 | 90): { x: number; y: number }[] => {
      const { store, el } = noted({ rotation })
      const note = store.add({ type: 'text', page: 0, rect, icon: 'Insert' })
      const glyph = el(note.id).querySelector('path[data-ink-part="note-glyph"]')!
      const nums = glyph
        .getAttribute('d')!
        .match(/-?[\d.]+/g)!
        .map(Number)
      return [0, 2, 4].map((i) => ({ x: nums[i]!, y: nums[i + 1]! }))
    }
    const [a, b, c] = apex(0)
    expect(b!.y).toBeLessThan(a!.y)
    expect(b!.y).toBeLessThan(c!.y)
    const [d, e, f] = apex(90)
    expect(e!.x).toBeGreaterThan(d!.x)
    expect(e!.x).toBeGreaterThan(f!.x)
  })

  it('is upright for the page as the file displays it', () => {
    const { store, el } = noted({ pageRotate: 90 })
    const note = store.add({ type: 'text', page: 0, rect, icon: 'Insert' })
    const nums = el(note.id)
      .querySelector('path[data-ink-part="note-glyph"]')!
      .getAttribute('d')!
      .match(/-?[\d.]+/g)!
      .map(Number)
    expect(nums[3]).toBeLessThan(nums[1]!)
    expect(nums[3]).toBeLessThan(nums[5]!)
  })

  it('names its icon on the square', () => {
    const { store, el } = noted()
    const note = store.add({ type: 'text', page: 0, rect, icon: 'Help' })
    expect(el(note.id).querySelector<SVGElement>('.ink-note-icon')!.dataset.icon).toBe(
      'Help'
    )
  })
})
