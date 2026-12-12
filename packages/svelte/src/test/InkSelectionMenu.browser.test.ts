/// <reference types="@vitest/browser-playwright" />
import { browserAssets, fixtureUrl } from '@inkbar/fixtures/urls'
import { afterEach, describe, expect, it } from 'vitest'
import { cdp, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-svelte'

import { guardConsole } from './console-guard.js'
import { focused, q } from './dom.js'
import SelectionMenuHarness from './harness/SelectionMenuHarness.svelte'

const assets = browserAssets()
guardConsole()

const src = fixtureUrl('text-simple')

type Stored = { id: string; type: string; page: number }
type RootEl = HTMLElement & {
  __inkDocument?: {
    annotations: { list: { get(): Stored[] }; selection: { get(): string[] } }
  }
}

const root = () => document.querySelector<RootEl>('[data-ink-root]')!
const stored = () => root().__inkDocument!.annotations.list.get()
const menu = () => document.querySelector<HTMLElement>('[data-ink-selection-menu]')
const anchor = () => document.querySelector<HTMLElement>('[data-ink-selection-anchor]')!
const scrollEl = () => document.querySelector<HTMLElement>('[data-ink-scroll]')!
const testText = (id: string) => () =>
  document.querySelector(`[data-testid="${id}"]`)?.textContent ?? null
const button = (name: string) =>
  [...(menu()?.querySelectorAll('button') ?? [])].find(
    (b) => b.textContent?.trim() === name
  )!

/** Waits for the first page's text layer and returns its first span. */
const firstSpan = () =>
  q<HTMLElement>('.ink-page[data-page="0"] [data-ink-text-layer] span')

afterEach(() => window.getSelection()?.removeAllRanges())

/** A mouse event through the browser's own input, at a point in the page. */
function mouse(
  type: 'mousePressed' | 'mouseMoved' | 'mouseReleased',
  x: number,
  y: number
): Promise<unknown> {
  return cdp().send('Input.dispatchMouseEvent', {
    type,
    x,
    y,
    button: 'left',
    buttons: type === 'mouseReleased' ? 0 : 1,
    clickCount: 1,
  })
}

/** Drags the mouse across `span`'s text, as a reader selects. */
async function dragAcross(span: HTMLElement): Promise<void> {
  const r = span.getBoundingClientRect()
  const y = r.top + r.height / 2
  await mouse('mousePressed', r.left + 1, y)
  for (let i = 1; i <= 5; i++)
    await mouse('mouseMoved', r.left + 1 + ((r.width - 2) * i) / 5, y)
  await mouse('mouseReleased', r.right - 1, y)
}

/** A click with the mouse at a point in the page. */
async function clickAt(x: number, y: number): Promise<void> {
  await mouse('mousePressed', x, y)
  await mouse('mouseReleased', x, y)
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

const shown = () => menu() !== null
const boxes = () => ({
  menu: menu()!.getBoundingClientRect(),
  anchor: anchor().getBoundingClientRect(),
})

describe('InkSelectionMenu', () => {
  it('placement puts the menu below the selection, and follows a change', async () => {
    const screen = await render(SelectionMenuHarness, {
      src,
      assets,
      placement: 'bottom',
    })
    const span = await firstSpan()
    scrollEl().focus()
    await dragAcross(span)
    await expect.poll(shown).toBe(true)
    const below = boxes()
    expect(below.menu.top).toBeGreaterThanOrEqual(below.anchor.bottom - 0.5)
    expect(below.menu.top - below.anchor.bottom).toBeLessThan(12)
    await screen.rerender({ placement: 'top' })
    await expect.poll(() => boxes().menu.bottom <= boxes().anchor.top + 0.5).toBe(true)
  })

  it('menu appears above a mouse selection with the host buttons', async () => {
    await render(SelectionMenuHarness, { src, assets })
    const span = await firstSpan()
    expect(menu()).toBeNull()
    const scroll = scrollEl()
    scroll.focus()
    await dragAcross(span)
    await expect.poll(shown).toBe(true)
    const el = menu()!
    expect(el.parentElement).toBe(document.body)
    expect(el.getAttribute('role')).toBe('toolbar')
    expect(el.getAttribute('aria-label')).toBe('Text selection actions')
    expect(el.classList.contains('host-menu')).toBe(true)
    expect([...el.querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual([
      'Redact',
      'Highlight',
      'Dismiss',
    ])
    await expect.poll(testText('selection')).not.toBe('none')
    const { menu: m, anchor: a } = boxes()
    expect(m.bottom).toBeLessThanOrEqual(a.top + 0.5)
    expect(a.top - m.bottom).toBeLessThan(12)
    // Showing the menu leaves focus where the reader was.
    expect(focused()).toBe(scroll)
  })

  it('takes the host’s aria-label', async () => {
    await render(SelectionMenuHarness, { src, assets, label: 'Mark text' })
    await dragAcross(await firstSpan())
    await expect.poll(shown).toBe(true)
    expect(menu()!.getAttribute('aria-label')).toBe('Mark text')
  })

  it('button marks and closes the menu', async () => {
    await render(SelectionMenuHarness, { src, assets })
    await dragAcross(await firstSpan())
    await expect.poll(shown).toBe(true)
    // A press on the menu's own text keeps the selection.
    await userEvent.click(menu()!.querySelector('span')!)
    expect(window.getSelection()!.isCollapsed).toBe(false)
    expect(shown()).toBe(true)
    await userEvent.click(button('Redact'))
    await expect.poll(shown).toBe(false)
    await expect.poll(testText('selection')).toBe('none')
    const made = stored()
    expect(made).toHaveLength(1)
    expect(made[0]).toMatchObject({ type: 'redact', page: 0 })
    const clicks = JSON.parse(testText('clicks')() ?? '[]') as {
      text: string
      ids: string[]
    }[]
    expect(clicks).toHaveLength(1)
    expect(clicks[0]!.text.length).toBeGreaterThan(0)
    expect(clicks[0]!.ids).toEqual([made[0]!.id])
    expect(root().__inkDocument!.annotations.selection.get()).toEqual([made[0]!.id])
  })

  it('clear from the snippet closes the menu without marking', async () => {
    await render(SelectionMenuHarness, { src, assets })
    await dragAcross(await firstSpan())
    await expect.poll(shown).toBe(true)
    await userEvent.click(button('Dismiss'))
    await expect.poll(shown).toBe(false)
    await expect.poll(testText('selection')).toBe('none')
    expect(stored()).toEqual([])
  })

  it('controlled mode proposes the mark through the annotations binding', async () => {
    await render(SelectionMenuHarness, { src, assets, controlled: true })
    await dragAcross(await firstSpan())
    await expect.poll(shown).toBe(true)
    await userEvent.click(button('Highlight'))
    await expect.poll(testText('proposals')).toBe('1')
    await expect.poll(shown).toBe(false)
    const made = stored()
    expect(made).toHaveLength(1)
    expect(made[0]).toMatchObject({ type: 'highlight', page: 0 })
  })

  it('Escape and an outside click close it', async () => {
    await render(SelectionMenuHarness, { src, assets })
    const span = await firstSpan()
    const scroll = scrollEl()
    scroll.focus()
    await dragAcross(span)
    await expect.poll(shown).toBe(true)
    button('Highlight').focus()
    await userEvent.keyboard('{Escape}')
    await expect.poll(shown).toBe(false)
    await expect.poll(focused).toBe(scroll)
    await expect.poll(testText('selection')).toBe('none')

    await dragAcross(span)
    await expect.poll(shown).toBe(true)
    // A press on the page outside the text collapses the selection.
    await clickAt(5, 5)
    await expect.poll(shown).toBe(false)
    await expect.poll(testText('selection')).toBe('none')
    expect(stored()).toEqual([])
  })

  it('Tab from the text reaches the menu; Shift+Tab returns', async () => {
    await render(SelectionMenuHarness, { src, assets })
    const span = await firstSpan()
    const scroll = scrollEl()
    scroll.focus()
    await dragAcross(span)
    await expect.poll(shown).toBe(true)
    await userEvent.keyboard('{Tab}')
    await expect.poll(focused).toBe(button('Redact'))
    await userEvent.keyboard('{ArrowRight}')
    await expect.poll(focused).toBe(button('Highlight'))
    await userEvent.keyboard('{ArrowLeft}')
    await userEvent.keyboard('{Shift>}{Tab}{/Shift}')
    await expect.poll(focused).toBe(scroll)
    expect(shown()).toBe(true)
    // The menu still closes with the selection when focus is in it, and the keyboard stays in
    // the viewer.
    await userEvent.keyboard('{Tab}')
    await expect.poll(focused).toBe(button('Redact'))
    window.getSelection()!.removeAllRanges()
    await expect.poll(shown).toBe(false)
    await expect.poll(focused).toBe(scroll)
  })

  it('follows the selection as the pages scroll', async () => {
    await render(SelectionMenuHarness, { src, assets })
    await dragAcross(await firstSpan())
    await expect.poll(shown).toBe(true)
    const before = menu()!.getBoundingClientRect().top
    scrollEl().scrollTop += 20
    await expect
      .poll(() => Math.round(menu()!.getBoundingClientRect().top))
      .toBe(Math.round(before - 20))
    const { menu: m, anchor: a } = boxes()
    expect(m.bottom).toBeLessThanOrEqual(a.top + 0.5)
  })

  it('touch selection places it below', async () => {
    await render(SelectionMenuHarness, { src, assets })
    const span = await firstSpan()
    // A touch press the browser takes over for a selection, then the finger lifts.
    const layer = span.closest('[data-ink-text-layer]')!
    layer.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        pointerType: 'touch',
        pointerId: 2,
      })
    )
    scrollEl().dispatchEvent(
      new PointerEvent('pointercancel', {
        bubbles: true,
        pointerType: 'touch',
        pointerId: 2,
      })
    )
    window.getSelection()!.selectAllChildren(span)
    document.dispatchEvent(new Event('touchend'))
    await expect.poll(shown).toBe(true)
    const { menu: m, anchor: a } = boxes()
    expect(m.top).toBeGreaterThanOrEqual(a.bottom - 0.5)
    expect(m.top - a.bottom).toBeLessThan(12)
    // A tap on a button marks what was selected.
    await tap(button('Highlight'))
    await expect.poll(shown).toBe(false)
    expect(stored()).toMatchObject([{ type: 'highlight', page: 0 }])
  })
})
