import { afterEach, describe, expect, it } from 'vitest'

import { guardSelectionDrag, rangeRects } from './selection-drag'

const cleanup: (() => void)[] = []
afterEach(() => {
  window.getSelection()?.removeAllRanges()
  cleanup.splice(0).forEach((f) => f())
})

/** A viewer root holding one page: a canvas layer, a two-line text layer and an overlay. */
function mountPage() {
  const root = document.createElement('div')
  const host = document.createElement('div')
  host.dataset.page = '0'
  host.style.cssText = 'position:relative;width:612px;height:200px;'
  const canvas = document.createElement('div')
  canvas.dataset.inkCanvasLayer = ''
  const layer = document.createElement('div')
  layer.dataset.inkTextLayer = ''
  layer.style.cssText = 'position:absolute;inset:0;font:16px sans-serif;'
  layer.innerHTML = '<span>Hello Inkbar.</span><br><span>Second line here</span>'
  const overlay = document.createElement('div')
  overlay.dataset.inkOverlay = ''
  const mark = document.createElement('div')
  overlay.append(mark)
  host.append(canvas, layer, overlay)
  root.append(host)
  document.body.append(root)
  const stop = guardSelectionDrag(root)
  cleanup.push(() => (stop(), root.remove()))
  const [first, second] = [...layer.querySelectorAll('span')]
  return { root, canvas, layer, overlay, mark, first: first!, second: second!, stop }
}

const end = (layer: Element) => layer.querySelector<HTMLElement>('[data-ink-text-end]')

function press(target: Element, init: MouseEventInit = {}): MouseEvent {
  const e = new MouseEvent('mousedown', {
    bubbles: true,
    cancelable: true,
    button: 0,
    ...init,
  })
  target.dispatchEvent(e)
  return e
}

/** A mouse move over `target` at a client point. */
function moveTo(target: Element, clientX: number, clientY: number): void {
  target.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX, clientY }))
}

const midY = (el: Element): number => {
  const box = el.getBoundingClientRect()
  return box.top + box.height / 2
}

function lift(type = 'pointerup', pointerType = 'mouse'): void {
  window.dispatchEvent(new PointerEvent(type, { pointerType, bubbles: true }))
}

/** Resolves after the next `selectionchange` on the document, or after 200 ms without one. */
function changed(): Promise<void> {
  return new Promise((resolve) => {
    document.addEventListener('selectionchange', () => resolve(), { once: true })
    setTimeout(resolve, 200)
  })
}

async function select(
  anchor: Node,
  anchorOffset: number,
  focus: Node,
  focusOffset: number
): Promise<void> {
  const wait = changed()
  window.getSelection()!.setBaseAndExtent(anchor, anchorOffset, focus, focusOffset)
  await wait
}

describe('guardSelectionDrag', () => {
  it('makes the layers above the text inert for the length of a press on text', () => {
    const { first, overlay, canvas, layer } = mountPage()
    press(first)
    expect(overlay.inert).toBe(true)
    expect(canvas.inert).toBe(false)
    expect(layer.inert).toBe(false)
    lift()
    expect(overlay.inert).toBe(false)
  })

  it('leaves a prevented press, another button and a press off the text alone', () => {
    const { root, first, mark, overlay, layer } = mountPage()
    root.addEventListener('mousedown', (e) => e.preventDefault(), { once: true })
    press(first)
    press(first, { button: 2 })
    press(mark)
    press(document.body)
    expect(overlay.inert).toBe(false)
    expect(end(layer)).toBeNull()
  })

  it('keeps a layer that was inert already as it was', () => {
    const { first, overlay } = mountPage()
    overlay.inert = true
    press(first)
    lift()
    expect(overlay.inert).toBe(true)
  })

  it('does not end the press on a touch release', () => {
    const { first, overlay } = mountPage()
    press(first)
    lift('pointerup', 'touch')
    expect(overlay.inert).toBe(true)
  })

  it('stretches the end element under the pressed layer and rests it on release', () => {
    const { first, layer } = mountPage()
    press(first)
    const el = end(layer)!
    expect(el.getBoundingClientRect().height).toBe(200)
    expect(getComputedStyle(el).userSelect).toBe('none')
    lift()
    expect(el.getBoundingClientRect().height).toBe(0)
    expect(layer.lastElementChild).toBe(el)
  })

  it('keeps the end element after the span a forward selection ends in', async () => {
    const { first, second, layer } = mountPage()
    press(first)
    await select(first.firstChild!, 2, first.firstChild!, 8)
    const el = end(layer)!
    expect(first.nextSibling).toBe(el)
    expect(el.style.userSelect).toBe('text')
    await select(first.firstChild!, 2, second.firstChild!, 4)
    expect(second.nextSibling).toBe(el)
    lift()
    expect(layer.lastElementChild).toBe(el)
    expect(el.style.userSelect).toBe('none')
  })

  it('puts the end element before the span a backward selection ends in', async () => {
    const { first, second, layer } = mountPage()
    press(second)
    await select(second.firstChild!, 6, first.firstChild!, 3)
    expect(first.previousSibling).toBe(end(layer))
  })

  it('puts it after the line before when a forward selection ends at a line start', async () => {
    const { first, second, layer } = mountPage()
    press(first)
    await select(first.firstChild!, 2, second.firstChild!, 0)
    expect(first.nextSibling).toBe(end(layer))
  })

  it('puts the end element before a line when the pointer moves to its left', () => {
    const { first, second, layer } = mountPage()
    layer.style.paddingLeft = '40px'
    press(second)
    moveTo(layer, first.getBoundingClientRect().left - 8, midY(first))
    const el = end(layer)!
    expect(first.previousSibling).toBe(el)
    expect(el.style.userSelect).toBe('text')
  })

  it('puts the end element after a line when the pointer moves past its end', () => {
    const { first, second, layer } = mountPage()
    press(second)
    moveTo(layer, first.getBoundingClientRect().right + 20, midY(first))
    expect(first.nextSibling).toBe(end(layer))
  })

  it('reads which end is the start from the text of a line turned half way round', () => {
    const { first, second, layer } = mountPage()
    layer.style.paddingLeft = '40px'
    first.style.cssText = 'display:inline-block;transform:rotate(180deg);'
    press(second)
    moveTo(layer, first.getBoundingClientRect().left - 8, midY(first))
    expect(first.nextSibling).toBe(end(layer))
  })

  it('leaves the end element where the selection ends on a move between two lines', async () => {
    const { first, second, layer } = mountPage()
    press(first)
    await select(first.firstChild!, 2, first.firstChild!, 8)
    const box = second.getBoundingClientRect()
    moveTo(layer, box.left + 4, box.bottom + 30)
    expect(first.nextSibling).toBe(end(layer))
  })

  it('places an end element nothing placed yet by the nearer end of the line', () => {
    const { first, second, layer } = mountPage()
    press(first)
    const box = second.getBoundingClientRect()
    moveTo(layer, box.left + 4, box.bottom + 30)
    expect(second.previousSibling).toBe(end(layer))
    moveTo(layer, box.right - 4, box.bottom + 30)
    expect(second.previousSibling).toBe(end(layer))
  })

  it('leaves a move over a run of text, and a move with no press, alone', () => {
    const { first, layer } = mountPage()
    layer.style.paddingLeft = '40px'
    moveTo(layer, first.getBoundingClientRect().left - 8, midY(first))
    expect(end(layer)).toBeNull()
    press(first)
    moveTo(first, first.getBoundingClientRect().left + 4, midY(first))
    expect(layer.lastElementChild).toBe(end(layer))
  })

  it('does not move the end element once the press is over', async () => {
    const { first, second, layer } = mountPage()
    press(first)
    lift()
    await select(first.firstChild!, 2, second.firstChild!, 4)
    expect(layer.lastElementChild).toBe(end(layer))
  })

  it('makes a new end element when the layer lost its own', () => {
    const { first, layer } = mountPage()
    press(first)
    lift()
    end(layer)!.remove()
    press(first)
    expect(end(layer)).not.toBeNull()
  })

  it('stops on teardown', () => {
    const { first, overlay, stop } = mountPage()
    press(first)
    stop()
    expect(overlay.inert).toBe(false)
    press(first)
    expect(overlay.inert).toBe(false)
  })
})

describe('rangeRects', () => {
  it('leaves out the box of a stretched end element the range reaches', async () => {
    const { first, second, layer } = mountPage()
    press(first)
    await select(first.firstChild!, 2, first.firstChild!, 8)
    const range = document.createRange()
    range.setStart(first.firstChild!, 2)
    range.setEnd(second.firstChild!, 4)
    expect(range.intersectsNode(end(layer)!)).toBe(true)
    const heights = rangeRects(range, layer).map((r) => r.height)
    expect(heights.length).toBeGreaterThan(0)
    expect(Math.max(...heights)).toBeLessThan(40)
  })

  it('returns every rect when the layer has no end element', () => {
    const { first, layer } = mountPage()
    const range = document.createRange()
    range.selectNodeContents(first)
    expect(rangeRects(range, layer)).toHaveLength(range.getClientRects().length)
  })
})
