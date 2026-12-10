import { browserAssets, fixtureUrl } from '@inkbar/fixtures/urls'
import { expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-svelte'

import { guardConsole } from './console-guard.js'
import { count, focused, q } from './dom.js'
import MarkFocusHarness, {
  type MarkFocusHarnessProps,
} from './harness/MarkFocusHarness.svelte'

const assets = browserAssets()
guardConsole()

const harness = (props: Partial<MarkFocusHarnessProps>) =>
  render(MarkFocusHarness, {
    src: fixtureUrl('text-simple'),
    assets,
    initial: 12,
    ...props,
  })
const MARKS = 'button[data-record]'
const tabbable = () =>
  [...document.querySelectorAll<HTMLElement>(MARKS)].filter((el) => el.tabIndex >= 0)
    .length

it('markFocus roving: Tab enters the viewer once and leaves', async () => {
  await harness({ markFocus: 'roving' })
  await expect.poll(count(MARKS)).toBe(12)
  ;(await q<HTMLElement>('[data-testid="before"]')).focus()
  await userEvent.keyboard('{Tab}')
  await expect.poll(() => document.querySelectorAll(`${MARKS}:focus`).length).toBe(1)
  await userEvent.keyboard('{Tab}')
  await expect
    .poll(() => document.activeElement?.getAttribute('data-testid'))
    .toBe('after')
})

it('ArrowDown moves to the next suggestion', async () => {
  await harness({ markFocus: 'roving' })
  await expect.poll(count(MARKS)).toBe(12)
  ;(await q<HTMLElement>('[data-testid="before"]')).focus()
  await userEvent.keyboard('{Tab}')
  await expect.poll(() => focused()?.getAttribute('data-record')).toBe('s0')
  await userEvent.keyboard('{ArrowDown}')
  await expect.poll(() => focused()?.getAttribute('data-record')).toBe('s1')
})

it('a markFocus change applies in place', async () => {
  const screen = await harness({ markFocus: 'roving' })
  await expect.poll(count(MARKS)).toBe(12)
  await expect.poll(tabbable).toBe(1)
  await screen.rerender({ markFocus: 'tab' })
  await expect.poll(tabbable).toBe(12)
  await screen.rerender({ markFocus: 'roving' })
  await expect.poll(tabbable).toBe(1)
})
