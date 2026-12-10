import { browserAssets, fixtureUrl } from '@inkbar/fixtures/urls'
import { expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-svelte'

import { guardConsole } from './console-guard.js'
import { count, focused, q, qa } from './dom.js'
import MarkSlotHarness, {
  type MarkSlotHarnessProps,
} from './harness/MarkSlotHarness.svelte'

const assets = browserAssets()
guardConsole()

const plain = { src: fixtureUrl('text-simple'), assets, initial: 2 }
const props = { ...plain, customMarks: ['sandbox.suggestions'] }
const harness = (extra: Partial<MarkSlotHarnessProps> = {}) =>
  render(MarkSlotHarness, { ...props, ...extra })
const mark = (id: string, tag = '') => `[data-ink-scroll] ${tag}[data-record="${id}"]`
const el = (selector: string) => document.querySelector<HTMLElement>(selector)
const buttonIn = (id: string, name: string) =>
  qa<HTMLButtonElement>(`${mark(id)} > button`).find((b) => b.textContent === name) ??
  null
const testId = () => focused()?.getAttribute('data-testid') ?? null

it('host content renders in each mark with one box per line', async () => {
  await harness()
  await expect.poll(count(`${mark('s0')}[data-custom]`)).toBe(1)
  await expect.poll(count(`${mark('s0')} > .line`)).toBe(2)
  await expect.poll(count(`${mark('s1')} > .line`)).toBe(1)
  expect(qa(`${mark('s0')} > button`).map((b) => b.textContent)).toEqual([
    'Accept',
    'Reject',
  ])
})

it('host content reads app context', async () => {
  await harness()
  const value = await q(`${mark('s0')} [data-testid="app-value"]`)
  expect(value.textContent).toBe('from the app')
})

it('an inline action is one undo step', async () => {
  await harness()
  await expect.poll(count(`${mark('s0')} > .line`)).toBe(2)
  await userEvent.click(buttonIn('s0', 'Accept')!)
  await expect.poll(count(mark('s0'))).toBe(0)
  expect(count(mark('s1'))()).toBe(1)
  const undo = await q<HTMLButtonElement>('button[data-ink-undo]')
  await expect.poll(() => undo.disabled).toBe(false)
  await userEvent.click(undo)
  await expect.poll(count(`${mark('s0')} > .line`)).toBe(2)
  await expect.poll(() => undo.disabled).toBe(true)
})

it('clicking a mark selects it and opens no card', async () => {
  await harness()
  const s0 = await q(mark('s0'))
  await expect.poll(count(`${mark('s0')} > .line`)).toBe(2)
  expect(s0.hasAttribute('data-selected')).toBe(false)
  // By test id: a selector built from the bare span can match the page's own text first.
  await userEvent.click(page.getByTestId('line-s0-0'))
  await expect.poll(() => el(mark('s0'))?.hasAttribute('data-selected')).toBe(true)
  const value = () => el(`${mark('s0')} [data-testid="app-value"]`)
  await expect.poll(() => value()?.dataset.state).toBe('selected')
  await expect.poll(() => value()?.dataset.focused).toBe('true')
  // A card opens in the same task as the press and takes focus: with the selection shown and
  // focus still on the mark, none opened.
  expect(focused()).toBe(el(mark('s0')))
  const cards = qa('[data-ink-popover].ink-card').filter((c) => c.checkVisibility())
  expect(cards).toHaveLength(0)
})

it('a press in a gap reaches the page', async () => {
  await harness()
  await expect.poll(count(`${mark('s0')} > .line`)).toBe(2)
  const s0 = el(mark('s0'))!
  // Right of the short second line, inside the container's box.
  const second = s0.querySelectorAll('.line')[1]!.getBoundingClientRect()
  const box = s0.getBoundingClientRect()
  const x = (second.right + box.right) / 2
  const y = (second.top + second.bottom) / 2
  const hit = document.elementFromPoint(x, y)
  const pageEl = s0.closest('.ink-page')
  expect({
    inside: x < box.right && y < box.bottom,
    inMark: s0.contains(hit),
    inPage: !!hit && !!pageEl && pageEl.contains(hit),
  }).toEqual({ inside: true, inMark: false, inPage: true })
})

it('without customMarks the marks stay buttons', async () => {
  await render(MarkSlotHarness, plain)
  await expect.poll(count(mark('s0', 'button'))).toBe(1)
  await expect.poll(count(mark('s1', 'button'))).toBe(1)
  expect(count('.line')()).toBe(0)
})

it('customMarks without the snippet keeps the buttons', async () => {
  await harness({ noSnippet: true })
  await expect.poll(count(mark('s0', 'button'))).toBe(1)
  await expect.poll(count(mark('s1', 'button'))).toBe(1)
  expect(count('[data-record][data-custom]')()).toBe(0)
})

it('customMarks changed to none turns the containers back into buttons in place', async () => {
  const screen = await harness()
  await expect.poll(count(`${mark('s0')} > .line`)).toBe(2)
  const host = el('.ink-page[data-page="0"]')
  await screen.rerender({ customMarks: [] })
  await expect.poll(count(mark('s0', 'button'))).toBe(1)
  await expect.poll(count(mark('s1', 'button'))).toBe(1)
  expect(count('.line')()).toBe(0)
  // No rebuild: the page host is the same node.
  expect(host?.isConnected).toBe(true)
  expect(el('.ink-page[data-page="0"]')).toBe(host)
  await screen.rerender({ customMarks: ['sandbox.suggestions'] })
  await expect.poll(count(`${mark('s0')} > .line`)).toBe(2)
  expect(el('.ink-page[data-page="0"]')).toBe(host)
})

it("roving: Tab enters once, steps through the mark's controls, and leaves", async () => {
  await harness({ initial: 1, markFocus: 'roving' })
  await expect.poll(count(`${mark('s0')} > .line`)).toBe(2)
  const accept = buttonIn('s0', 'Accept')!
  const reject = buttonIn('s0', 'Reject')!
  expect(accept.tabIndex).toBe(-1)
  ;(await q('[data-testid="before"]')).focus()
  await userEvent.keyboard('{Tab}')
  await expect.poll(focused).toBe(el(mark('s0')))
  await userEvent.keyboard('{Tab}')
  await expect.poll(focused).toBe(accept)
  await userEvent.keyboard('{Shift>}{Tab}{/Shift}')
  await expect.poll(focused).toBe(el(mark('s0')))
  await userEvent.keyboard('{Tab}')
  await expect.poll(focused).toBe(accept)
  await userEvent.keyboard('{Tab}')
  await expect.poll(focused).toBe(reject)
  await userEvent.keyboard('{Tab}')
  await expect.poll(testId).toBe('after')
  // Out of the mark, its controls leave the Tab order again.
  await expect.poll(() => accept.tabIndex).toBe(-1)
  await expect.poll(() => reject.tabIndex).toBe(-1)
})

it('roving: ArrowDown the host content leaves unhandled moves to the next mark', async () => {
  await harness({ markFocus: 'roving' })
  await expect.poll(count(`${mark('s0')} > .line`)).toBe(2)
  // `s1` sits above `s0`'s two lines, so it comes first.
  ;(await q('[data-testid="before"]')).focus()
  await userEvent.keyboard('{Tab}')
  await expect.poll(focused).toBe(el(mark('s1')))
  await userEvent.keyboard('{Tab}')
  await expect.poll(focused).toBe(buttonIn('s1', 'Accept'))
  await userEvent.keyboard('{ArrowDown}')
  await expect.poll(focused).toBe(el(mark('s0')))
})

it('roving: a keydown handler that prevents ArrowDown keeps focus where it is', async () => {
  await harness({ markFocus: 'roving', blockArrows: true })
  await expect.poll(count(`${mark('s0')} > .line`)).toBe(2)
  const accept = buttonIn('s1', 'Accept')!
  ;(await q('[data-testid="before"]')).focus()
  await userEvent.keyboard('{Tab}')
  await expect.poll(focused).toBe(el(mark('s1')))
  await userEvent.keyboard('{Tab}')
  await expect.poll(focused).toBe(accept)
  // Core decides on the document, in the same dispatch as the handler: once the keyboard
  // event has been delivered, a move would already have happened. A second key confirms the
  // focus is still on the control and the mark still takes keys.
  await userEvent.keyboard('{ArrowDown}')
  expect(focused()).toBe(accept)
  await userEvent.keyboard('{Shift>}{Tab}{/Shift}')
  await expect.poll(focused).toBe(el(mark('s1')))
})
