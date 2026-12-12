/// <reference types="@vitest/browser-playwright" />
import { browserAssets, fixtureUrl } from '@inkbar/fixtures/urls'
import themeCss from '@inkbar/theme/theme.css?inline'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { cdp, userEvent } from 'vitest/browser'

import { mountContainer, until } from '../test-utils'

import { createViewer, type Viewer } from './create-viewer'
import { placePanel } from './popover'
import { createSelectionMenu, type SelectionMenuOptions } from './selection-menu'

const style = document.createElement('style')
beforeAll(() => {
  style.textContent = themeCss
  document.head.append(style)
})
afterAll(() => style.remove())

let cleanup: (() => void)[] = []
afterEach(() => {
  cleanup.forEach((f) => f())
  cleanup = []
  window.getSelection()?.removeAllRanges()
})

/** A viewer of `text-simple` with a selection menu holding two host buttons. */
async function setup(opts: SelectionMenuOptions = {}) {
  const host = mountContainer(800, 600)
  const viewer = createViewer(host, {
    source: fixtureUrl('text-simple'),
    assets: browserAssets(),
    zoom: 1,
  })
  const menu = createSelectionMenu(viewer, opts)
  const highlight = document.createElement('button')
  highlight.textContent = 'Highlight'
  const clicks: { collapsed: boolean; focus: Element | null }[] = []
  highlight.addEventListener('click', () => {
    clicks.push({
      collapsed: window.getSelection()!.isCollapsed,
      focus: document.activeElement,
    })
    viewer.markSelection('highlight')
  })
  const copy = document.createElement('button')
  copy.textContent = 'Copy'
  const label = document.createElement('span')
  label.textContent = 'Mark as'
  menu.panel.append(label, highlight, copy)
  cleanup.push(() => {
    menu.destroy()
    viewer.destroy()
    host.remove()
  })
  await until(() => viewer.status.get().state === 'ready' && viewer.engine.get() !== null)
  const engine = viewer.engine.get()!
  await until(() => engine.pages.has(0))
  await engine.pages.get(0)!.textLayer.ready
  const scroll = viewer.element.querySelector<HTMLElement>('[data-ink-scroll]')!
  const span = viewer.element.querySelector<HTMLElement>(
    '.ink-page[data-page="0"] [data-ink-text-layer] span'
  )!
  return { host, viewer, menu, label, highlight, copy, clicks, scroll, span }
}

/** Selects `span`'s text and waits for the viewer to publish it and the menu to show. */
async function select(
  viewer: Viewer,
  panel: HTMLElement,
  span: HTMLElement
): Promise<void> {
  window.getSelection()!.selectAllChildren(span)
  await until(() => viewer.textSelection.get() !== null && !panel.hidden)
}

/** Taps `el` with a finger, through the browser's own touch input. */
async function tap(el: HTMLElement): Promise<void> {
  const r = el.getBoundingClientRect()
  const point = { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  await cdp().send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [point],
  })
  await cdp().send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

const anchorOf = (viewer: Viewer): HTMLElement =>
  viewer.element.querySelector<HTMLElement>('[data-ink-selection-anchor]')!

describe('createSelectionMenu', () => {
  it('is a labelled toolbar on the body, hidden until text is selected', async () => {
    const { menu } = await setup()
    const { panel } = menu
    expect(panel.parentElement).toBe(document.body)
    expect(panel.getAttribute('role')).toBe('toolbar')
    expect(panel.getAttribute('aria-label')).toBe('Text selection actions')
    expect(panel.hasAttribute('data-ink-selection-menu')).toBe(true)
    expect(panel.hidden).toBe(true)
  })

  it("takes the host's attributes, its aria-label over the default", () => {
    const host = mountContainer(800, 600)
    const viewer = createViewer(host, {
      source: fixtureUrl('text-simple'),
      assets: browserAssets(),
    })
    const menu = createSelectionMenu(viewer, {
      attrs: { class: 'my-menu', 'aria-label': 'Mark text', role: 'dialog' },
    })
    cleanup.push(() => (menu.destroy(), viewer.destroy(), host.remove()))
    expect(menu.panel.classList.contains('my-menu')).toBe(true)
    expect(menu.panel.getAttribute('aria-label')).toBe('Mark text')
    expect(menu.panel.getAttribute('role')).toBe('toolbar')
    viewer.setLocale('fr')
    expect(menu.panel.getAttribute('aria-label')).toBe('Mark text')
  })

  it('follows the viewer’s words', async () => {
    const { viewer, menu } = await setup()
    viewer.setMessages({ selection: { menu: 'Selection tools' } })
    expect(menu.panel.getAttribute('aria-label')).toBe('Selection tools')
  })

  it('shows above the selection for mouse, below for touch', async () => {
    const { viewer, menu, span, scroll } = await setup()
    await select(viewer, menu.panel, span)
    expect(viewer.textSelection.get()!.touch).toBe(false)
    let anchor = anchorOf(viewer).getBoundingClientRect()
    let panel = menu.panel.getBoundingClientRect()
    expect(menu.panel.style.position).toBe('fixed')
    expect(panel.bottom).toBeLessThanOrEqual(anchor.top)
    expect(anchor.top - panel.bottom).toBeLessThan(12)

    window.getSelection()!.removeAllRanges()
    await until(() => menu.panel.hidden === true)
    // A touch press that the browser takes over for a selection, then the finger lifts.
    const layer = span.closest('[data-ink-text-layer]')!
    for (const type of ['pointerdown', 'pointercancel'])
      (type === 'pointerdown' ? layer : scroll).dispatchEvent(
        new PointerEvent(type, { bubbles: true, pointerType: 'touch', pointerId: 2 })
      )
    window.getSelection()!.selectAllChildren(span)
    document.dispatchEvent(new Event('touchend'))
    await until(() => viewer.textSelection.get() !== null && !menu.panel.hidden)
    expect(viewer.textSelection.get()!.touch).toBe(true)
    anchor = anchorOf(viewer).getBoundingClientRect()
    panel = menu.panel.getBoundingClientRect()
    expect(panel.top).toBeGreaterThanOrEqual(anchor.bottom)
    expect(panel.top - anchor.bottom).toBeLessThan(12)
  })

  it('shows below the selection when placed at the bottom', async () => {
    const { viewer, menu, span } = await setup({ placement: 'bottom' })
    await select(viewer, menu.panel, span)
    const anchor = anchorOf(viewer).getBoundingClientRect()
    const panel = menu.panel.getBoundingClientRect()
    expect(panel.top).toBeGreaterThanOrEqual(anchor.bottom)
    expect(panel.top - anchor.bottom).toBeLessThan(12)
  })

  it('follows the selection as the pages scroll', async () => {
    const { viewer, menu, span, scroll } = await setup()
    await select(viewer, menu.panel, span)
    const before = menu.panel.getBoundingClientRect().top
    scroll.scrollTop += 20
    await until(() => menu.panel.getBoundingClientRect().top !== before)
    const anchor = anchorOf(viewer).getBoundingClientRect()
    expect(menu.panel.getBoundingClientRect().bottom).toBeLessThanOrEqual(anchor.top)
  })

  it('does not take focus on show', async () => {
    const { viewer, menu, span, scroll } = await setup()
    scroll.focus()
    await select(viewer, menu.panel, span)
    expect(document.activeElement).toBe(scroll)
  })

  it('button press keeps the selection and its click marks it', async () => {
    const { viewer, menu, span, label, highlight, clicks, scroll } = await setup()
    scroll.focus()
    await select(viewer, menu.panel, span)
    // A press on the panel's own text would otherwise collapse the selection.
    await userEvent.click(label)
    expect(window.getSelection()!.isCollapsed).toBe(false)
    expect(menu.panel.hidden).toBe(false)
    await userEvent.click(highlight)
    expect(clicks).toEqual([{ collapsed: false, focus: scroll }])
    const doc = viewer.document.get()!
    const made = doc.annotations.list.get()
    expect(made).toHaveLength(1)
    expect(made[0]!.type).toBe('highlight')
    expect(document.activeElement).toBe(scroll)
    await until(() => menu.panel.hidden === true)
    expect(viewer.textSelection.get()).toBeNull()
  })

  it('a tap on a button runs its click and marks the selection', async () => {
    const { viewer, menu, span, highlight, clicks } = await setup()
    await select(viewer, menu.panel, span)
    await tap(highlight)
    await until(() => clicks.length > 0)
    expect(viewer.document.get()!.annotations.list.get()).toHaveLength(1)
    await until(() => menu.panel.hidden === true)
  })

  it('Tab from the text reaches the first button; Shift+Tab returns', async () => {
    const { viewer, menu, span, highlight, scroll } = await setup()
    scroll.focus()
    await select(viewer, menu.panel, span)
    await userEvent.keyboard('{Tab}')
    expect(document.activeElement).toBe(highlight)
    expect(viewer.textSelection.get()).not.toBeNull()
    await userEvent.keyboard('{Shift>}{Tab}{/Shift}')
    expect(document.activeElement).toBe(scroll)
    expect(menu.panel.hidden).toBe(false)
  })

  it('Tab from a control around the pages moves on as usual', async () => {
    const { viewer, menu, span } = await setup()
    const first = document.createElement('button')
    first.textContent = 'Zoom out'
    const second = document.createElement('button')
    second.textContent = 'Zoom in'
    viewer.element.prepend(first, second)
    await select(viewer, menu.panel, span)
    first.focus()
    await userEvent.keyboard('{Tab}')
    expect(document.activeElement).toBe(second)
    expect(menu.panel.hidden).toBe(false)
  })

  it('Left, Right, Home and End move between its controls', async () => {
    const { viewer, menu, span, highlight, copy, scroll } = await setup()
    const field = document.createElement('input')
    const share = document.createElement('button')
    share.textContent = 'Share'
    menu.panel.append(field, share)
    scroll.focus()
    await select(viewer, menu.panel, span)
    await userEvent.keyboard('{Tab}')
    expect(document.activeElement).toBe(highlight)
    await userEvent.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(copy)
    // The text field keeps its arrow keys, so it is skipped.
    await userEvent.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(share)
    await userEvent.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(highlight)
    await userEvent.keyboard('{ArrowLeft}')
    expect(document.activeElement).toBe(share)
    await userEvent.keyboard('{Home}')
    expect(document.activeElement).toBe(highlight)
    await userEvent.keyboard('{End}')
    expect(document.activeElement).toBe(share)
    // An arrow key typed in the text field moves its caret, not the focus.
    const key = new KeyboardEvent('keydown', {
      key: 'ArrowLeft',
      bubbles: true,
      cancelable: true,
    })
    field.dispatchEvent(key)
    expect(key.defaultPrevented).toBe(false)
    expect(document.activeElement).toBe(share)
  })

  it('leaves the arrow keys to a slider or radio and moves Left from elsewhere to the last', async () => {
    const { viewer, menu, span, highlight, copy } = await setup()
    const slider = document.createElement('input')
    slider.type = 'range'
    const radio = document.createElement('input')
    radio.type = 'radio'
    const note = document.createElement('span')
    note.tabIndex = -1
    menu.panel.append(slider, radio, note)
    await select(viewer, menu.panel, span)
    for (const control of [slider, radio]) {
      control.focus()
      const key = new KeyboardEvent('keydown', {
        key: 'ArrowRight',
        bubbles: true,
        cancelable: true,
      })
      control.dispatchEvent(key)
      expect(key.defaultPrevented).toBe(false)
      expect(document.activeElement).toBe(control)
    }
    // From an element that is not one of the stops, Left goes to the last stop.
    note.focus()
    await userEvent.keyboard('{ArrowLeft}')
    expect(document.activeElement).toBe(copy)
    note.focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(highlight)
  })

  it('leaves presses on form controls alone', async () => {
    const { menu, highlight } = await setup()
    const choice = document.createElement('select')
    choice.append(new Option('Yellow'), new Option('Green'))
    const slider = document.createElement('input')
    slider.type = 'range'
    menu.panel.append(choice, slider)
    const pressed = (el: Element, type: string): boolean => {
      const e =
        type === 'mousedown'
          ? new MouseEvent(type, { bubbles: true, cancelable: true })
          : new PointerEvent(type, { bubbles: true, cancelable: true })
      el.dispatchEvent(e)
      return e.defaultPrevented
    }
    for (const type of ['mousedown', 'pointerdown']) {
      expect(pressed(choice, type)).toBe(false)
      expect(pressed(slider, type)).toBe(false)
      expect(pressed(highlight, type)).toBe(true)
    }
  })

  it('moves to a new selection the same size as the last', async () => {
    const { viewer, menu } = await setup()
    // Two runs of the same characters on different lines: the anchor keeps its size and moves.
    const spans = [
      ...viewer.element.querySelectorAll<HTMLElement>(
        '.ink-page[data-page="0"] [data-ink-text-layer] span'
      ),
    ].filter((el) => (el.textContent ?? '').length >= 1)
    const top = (el: HTMLElement) => Math.round(el.getBoundingClientRect().top)
    const a = spans[0]!
    const b = spans.find((el) => top(el) > top(a) + 5)!
    expect(b).toBeDefined()
    const range = (el: HTMLElement): Range => {
      const r = document.createRange()
      r.setStart(el.firstChild!, 0)
      r.setEnd(el.firstChild!, 1)
      return r
    }
    window.getSelection()!.addRange(range(a))
    await until(() => viewer.textSelection.get() !== null && !menu.panel.hidden)
    // What a subscriber that runs after the menu's own sees, at once.
    const seen: { panel: number; anchor: number }[] = []
    const stop = viewer.textSelection.subscribe((value) => {
      if (!value) return
      seen.push({
        panel: menu.panel.getBoundingClientRect().bottom,
        anchor: anchorOf(viewer).getBoundingClientRect().top,
      })
    })
    cleanup.push(stop)
    const sel = window.getSelection()!
    sel.removeAllRanges()
    sel.addRange(range(b))
    await until(() => seen.length > 0)
    const last = seen.at(-1)!
    const target = range(b).getBoundingClientRect().top
    expect(Math.abs(last.anchor - target)).toBeLessThan(3)
    expect(target - last.panel).toBeGreaterThanOrEqual(0)
    expect(target - last.panel).toBeLessThan(12)
  })

  it('Escape clears and returns focus', async () => {
    const { viewer, menu, span, copy, scroll } = await setup()
    scroll.focus()
    await select(viewer, menu.panel, span)
    copy.focus()
    await userEvent.keyboard('{Escape}')
    expect(viewer.textSelection.get()).toBeNull()
    expect(window.getSelection()!.isCollapsed).toBe(true)
    expect(document.activeElement).toBe(scroll)
    await until(() => menu.panel.hidden === true)
  })

  it('returns focus to the pages when it hides with focus inside', async () => {
    const { viewer, menu, span, highlight, scroll } = await setup()
    scroll.focus()
    await select(viewer, menu.panel, span)
    await userEvent.keyboard('{Tab}')
    expect(document.activeElement).toBe(highlight)
    await userEvent.keyboard('{Enter}')
    await until(() => menu.panel.hidden === true)
    expect(viewer.document.get()!.annotations.list.get()).toHaveLength(1)
    expect(document.activeElement).toBe(scroll)
  })

  it('hides when the selection collapses from an outside press', async () => {
    const { viewer, menu, span } = await setup()
    const outside = document.createElement('p')
    outside.textContent = 'Elsewhere on the page'
    document.body.append(outside)
    cleanup.push(() => outside.remove())
    await select(viewer, menu.panel, span)
    await userEvent.click(outside)
    await until(() => menu.panel.hidden === true)
    expect(viewer.textSelection.get()).toBeNull()
  })

  it('goes with the viewer', async () => {
    const { viewer, menu } = await setup()
    viewer.destroy()
    expect(menu.panel.isConnected).toBe(false)
  })
})

describe('placePanel', () => {
  /** A 100 × 40 panel on the body. */
  function panel(): HTMLElement {
    const el = document.createElement('div')
    el.style.cssText = 'width:100px;height:40px;'
    document.body.append(el)
    cleanup.push(() => el.remove())
    return el
  }

  it('places above when told to, and flips below at the top edge', () => {
    const el = panel()
    placePanel(el, new DOMRect(50, 300, 80, 20), 'above')
    expect(el.getBoundingClientRect().bottom).toBe(300 - 6)
    placePanel(el, new DOMRect(50, 20, 80, 20), 'above')
    expect(el.getBoundingClientRect().top).toBe(40 + 6)
  })

  it('places below by default, and flips above at the bottom edge', () => {
    const el = panel()
    placePanel(el, new DOMRect(50, 300, 80, 20))
    expect(el.getBoundingClientRect().top).toBe(320 + 6)
    const bottom = window.innerHeight - 10
    placePanel(el, new DOMRect(50, bottom - 20, 80, 20))
    expect(el.getBoundingClientRect().bottom).toBe(bottom - 20 - 6)
  })
})
