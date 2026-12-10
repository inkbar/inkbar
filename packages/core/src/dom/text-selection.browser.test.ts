import { afterEach, describe, expect, it, vi } from 'vitest'

import { TOUCH_SETTLE_MS, trackTextSelection, type TextSelection } from './text-selection'
import { createPageTransform } from './transform'

// Captured before any test fakes timers, so `changed()` can still time out.
const realSetTimeout = globalThis.setTimeout.bind(globalThis)

const transform = createPageTransform(
  {
    index: 0,
    box: { x: 0, y: 0, width: 612, height: 792 },
    rotate: 0,
    userUnit: 1,
    width: 612,
    height: 792,
  },
  1
)

const cleanup: (() => void)[] = []
afterEach(() => {
  vi.useRealTimers()
  window.getSelection()?.removeAllRanges()
  cleanup.splice(0).forEach((f) => f())
})

/** A viewer root holding one page host with a two-line text layer. */
function mountViewer(enabled: () => boolean = () => true) {
  const root = document.createElement('div')
  const host = document.createElement('div')
  host.dataset.page = '0'
  host.style.cssText = 'position:relative;width:612px;height:200px;'
  const layer = document.createElement('div')
  layer.dataset.inkTextLayer = ''
  layer.style.cssText = 'position:absolute;inset:0;font:16px sans-serif;'
  layer.innerHTML = '<span>Hello Inkbar.</span><br><span>Second line here</span>'
  host.append(layer)
  root.append(host)
  document.body.append(root)
  const tracker = trackTextSelection({
    root,
    pageFor: (h) => (h === host ? { page: 0, transform } : undefined),
    enabled,
  })
  const published: (TextSelection | null)[] = []
  const stop = tracker.state.subscribe((v) => published.push(v))
  cleanup.push(() => (stop(), tracker.destroy(), root.remove()))
  const [first, second] = [...layer.querySelectorAll('span')].map(
    (s) => s.firstChild as Text
  )
  return { root, host, layer, tracker, published, first: first!, second: second! }
}

/** Resolves after the next `selectionchange` on the document, or after 200 ms without one. */
function changed(): Promise<void> {
  return new Promise((resolve) => {
    document.addEventListener('selectionchange', () => resolve(), { once: true })
    realSetTimeout(resolve, 200)
  })
}

function press(target: Element, type: string, pointerType = 'mouse', pointerId = 1) {
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      pointerType,
      pointerId,
    })
  )
}

/** A `[data-ink-selection-menu]` panel on the body holding one button. */
function mountMenu() {
  const menu = document.createElement('div')
  menu.dataset.inkSelectionMenu = ''
  const button = document.createElement('button')
  menu.append(button)
  document.body.append(menu)
  cleanup.push(() => menu.remove())
  return { menu, button }
}

describe('trackTextSelection', () => {
  it('publishes once on release, not during a drag', async () => {
    const { layer, published, first, second } = mountViewer()
    press(layer, 'pointerdown')
    const sel = window.getSelection()!
    sel.setBaseAndExtent(first, 0, first, 1)
    await changed()
    sel.extend(first, 5)
    await changed()
    sel.extend(second, 3)
    await changed()
    sel.extend(second, 6)
    await changed()
    expect(published).toEqual([])
    press(document.body, 'pointerup')
    expect(published).toHaveLength(1)
    const value = published[0]!
    expect(value.pages).toHaveLength(1)
    expect(value.pages[0]!.page).toBe(0)
    expect(value.pages[0]!.quads.length).toBeGreaterThan(0)
    expect(value.text).toBe('Hello Inkbar.\nSecond')
    expect(value.touch).toBe(false)
    expect(Object.getPrototypeOf(value.rect)).toBe(Object.prototype)
    expect(value.rect.width).toBeGreaterThan(0)
    expect(value.rect.height).toBeGreaterThan(0)
    await changed()
    expect(published).toHaveLength(1)
  })

  it('keyboard selection publishes on each change', async () => {
    const { published, first } = mountViewer()
    const sel = window.getSelection()!
    sel.setBaseAndExtent(first, 0, first, 3)
    await changed()
    sel.extend(first, 5)
    await changed()
    expect(published.map((v) => v?.text)).toEqual(['Hel', 'Hello'])
    expect(published[1]!.touch).toBe(false)
  })

  it('touch selection waits for quiet', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { layer, published, first } = mountViewer()
    expect(TOUCH_SETTLE_MS).toBe(300)
    press(layer, 'pointerdown', 'touch')
    const sel = window.getSelection()!
    sel.setBaseAndExtent(first, 0, first, 2)
    await changed()
    vi.advanceTimersByTime(100)
    sel.extend(first, 4)
    await changed()
    vi.advanceTimersByTime(100)
    sel.extend(first, 5)
    await changed()
    vi.advanceTimersByTime(250)
    expect(published).toEqual([])
    vi.advanceTimersByTime(50)
    expect(published).toHaveLength(1)
    expect(published[0]!.text).toBe('Hello')
    expect(published[0]!.touch).toBe(true)
  })

  it('publishes a touch selection at once on touchend', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { layer, published, first } = mountViewer()
    press(layer, 'pointerdown', 'touch')
    press(layer, 'pointercancel', 'touch')
    window.getSelection()!.setBaseAndExtent(first, 0, first, 5)
    await changed()
    expect(published).toEqual([])
    document.dispatchEvent(new Event('touchend'))
    expect(published.map((v) => v?.touch)).toEqual([true])
  })

  it('collapse publishes null at once, even mid-drag', async () => {
    const { layer, published, first } = mountViewer()
    const sel = window.getSelection()!
    sel.setBaseAndExtent(first, 0, first, 5)
    await changed()
    expect(published).toHaveLength(1)
    press(layer, 'pointerdown')
    sel.collapse(first, 2)
    await changed()
    expect(published).toEqual([expect.objectContaining({ text: 'Hello' }), null])
  })

  it('partial selection from outside covers only the viewer text', async () => {
    const { root, published, first } = mountViewer()
    const outside = document.createElement('p')
    outside.textContent = 'Outside text'
    root.before(outside)
    cleanup.push(() => outside.remove())
    window.getSelection()!.setBaseAndExtent(outside.firstChild!, 0, first, 5)
    await changed()
    expect(published).toHaveLength(1)
    expect(published[0]!.text).toBe('Hello')
    expect(published[0]!.pages[0]!.quads).toHaveLength(1)
  })

  it('selection in a form field or text box editor is not reported', async () => {
    const { host, published, first } = mountViewer()
    const input = document.createElement('input')
    input.value = 'field text'
    const editor = document.createElement('div')
    editor.contentEditable = 'true'
    editor.textContent = 'Text box words'
    host.append(input, editor)
    const sel = window.getSelection()!
    sel.setBaseAndExtent(first, 0, first, 5)
    await changed()
    expect(published).toHaveLength(1)
    sel.selectAllChildren(editor)
    await changed()
    expect(published).toEqual([expect.anything(), null])
    input.focus()
    input.select()
    await changed()
    expect(published).toEqual([expect.anything(), null])
  })

  it('identical selection does not republish', async () => {
    const { tracker, published, first } = mountViewer()
    const sel = window.getSelection()!
    sel.setBaseAndExtent(first, 0, first, 5)
    await changed()
    sel.setBaseAndExtent(first, 5, first, 0)
    await changed()
    tracker.refresh()
    expect(published).toHaveLength(1)
  })

  it('press hold ends after the click', async () => {
    const { published, first } = mountViewer()
    const menu = document.createElement('div')
    menu.dataset.inkSelectionMenu = ''
    const button = document.createElement('button')
    menu.append(button)
    document.body.append(menu)
    cleanup.push(() => menu.remove())
    const sel = window.getSelection()!
    sel.setBaseAndExtent(first, 0, first, 5)
    await changed()
    expect(published).toHaveLength(1)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    press(button, 'pointerdown')
    sel.removeAllRanges()
    await changed()
    press(button, 'pointerup')
    expect(published).toHaveLength(1)
    let heldAtClick: TextSelection | null = null
    button.addEventListener('click', () => (heldAtClick = published.at(-1) ?? null))
    button.click()
    expect(heldAtClick).not.toBeNull()
    expect(published).toHaveLength(1)
    vi.runAllTimers()
    expect(published).toEqual([expect.anything(), null])
  })

  it('press hold ends on pointercancel', async () => {
    const { published, first } = mountViewer()
    const menu = document.createElement('div')
    menu.dataset.inkSelectionMenu = ''
    document.body.append(menu)
    cleanup.push(() => menu.remove())
    const sel = window.getSelection()!
    sel.setBaseAndExtent(first, 0, first, 5)
    await changed()
    press(menu, 'pointerdown', 'touch')
    sel.removeAllRanges()
    await changed()
    expect(published).toHaveLength(1)
    press(menu, 'pointercancel', 'touch', 2)
    expect(published).toHaveLength(1)
    press(menu, 'pointercancel', 'touch')
    expect(published).toEqual([expect.anything(), null])
  })

  it('press hold outlasts a late click', async () => {
    const { published, first } = mountViewer()
    const { button } = mountMenu()
    const sel = window.getSelection()!
    sel.setBaseAndExtent(first, 0, first, 5)
    await changed()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    press(button, 'pointerdown', 'touch')
    sel.removeAllRanges()
    await changed()
    press(button, 'pointerup', 'touch')
    // iOS Safari can hold a tap's click back about 350 ms on pages that allow double-tap zoom.
    vi.advanceTimersByTime(400)
    expect(published).toHaveLength(1)
    button.click()
    vi.runAllTimers()
    expect(published).toEqual([expect.anything(), null])
  })

  it('a press outside the menu ends the hold', async () => {
    const { layer, published, first } = mountViewer()
    const { button } = mountMenu()
    const sel = window.getSelection()!
    sel.setBaseAndExtent(first, 0, first, 5)
    await changed()
    press(button, 'pointerdown')
    sel.removeAllRanges()
    await changed()
    expect(published).toHaveLength(1)
    press(document.body, 'pointerdown')
    expect(published).toEqual([expect.anything(), null])
    sel.setBaseAndExtent(first, 0, first, 3)
    await changed()
    press(layer, 'pointerdown')
    press(layer, 'pointerup')
    expect(published.at(-1)?.text).toBe('Hel')
  })

  it('enabled false gives null', async () => {
    let enabled = true
    const { tracker, published, first } = mountViewer(() => enabled)
    window.getSelection()!.setBaseAndExtent(first, 0, first, 5)
    await changed()
    expect(published).toHaveLength(1)
    enabled = false
    tracker.refresh()
    expect(tracker.state.get()).toBeNull()
    window.getSelection()!.setBaseAndExtent(first, 0, first, 3)
    await changed()
    expect(published).toEqual([expect.anything(), null])
  })

  it('refresh publishes null through a hold once disabled', async () => {
    let enabled = true
    const { tracker, published, first } = mountViewer(() => enabled)
    const { button } = mountMenu()
    const sel = window.getSelection()!
    sel.setBaseAndExtent(first, 0, first, 5)
    await changed()
    press(button, 'pointerdown')
    tracker.refresh()
    expect(published).toHaveLength(1)
    enabled = false
    tracker.refresh()
    expect(published).toEqual([expect.anything(), null])
    press(button, 'pointerup')
    button.click()
    await changed()
    expect(published).toEqual([expect.anything(), null])
  })

  it('clear publishes null and removes the viewer range', async () => {
    const { tracker, first } = mountViewer()
    const sel = window.getSelection()!
    sel.setBaseAndExtent(first, 0, first, 5)
    await changed()
    expect(tracker.state.get()).not.toBeNull()
    tracker.clear()
    expect(tracker.state.get()).toBeNull()
    expect(sel.rangeCount).toBe(0)
  })
})
