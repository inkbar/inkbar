import { browserAssets, fixtureUrl } from '@inkbar/fixtures/urls'
import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-svelte'

import { guardConsole } from './console-guard.js'
import { attr, count, q } from './dom.js'
import StoppedHarness from './harness/StoppedHarness.svelte'

import type { InkError } from '@inkbar/core'

const assets = browserAssets()
guardConsole()

describe('a document that stops', () => {
  // React: 'a document that stops shows the notice and calls onError once with EngineUnavailable'
  it('shows the notice and calls onError once with EngineUnavailable', async () => {
    const errors: InkError[] = []
    let setStopped: ((stopped: boolean) => void) | undefined
    await render(StoppedHarness, {
      src: fixtureUrl('text-simple'),
      assets,
      onError: (e: InkError) => errors.push(e),
      onStopper: (set: (stopped: boolean) => void) => (setStopped = set),
    })
    await q('[data-ink-scroll] .ink-page canvas')
    expect(setStopped).toBeTypeOf('function')
    expect(errors).toEqual([])
    const codes = () => errors.map((e) => e.code)
    const pagesInert = attr('[data-ink-scroll] > [data-ink-pages]', 'inert')

    setStopped!(true)
    const notice = await q('[data-ink-engine-notice]')
    expect(notice.getAttribute('role')).toBe('alert')
    expect((await q('[data-ink-engine-retry]')).textContent).toBe('Try again')
    await expect.poll(codes).toEqual(['EngineUnavailable'])
    expect(errors[0]!.name).toBe('InkError')
    // The pages take no input; the scroll area around them still scrolls.
    await expect.poll(pagesInert).toBe('')
    expect(attr('[data-ink-scroll]', 'inert')()).toBeNull()

    // Still stopped: onError hears nothing more.
    setStopped!(true)
    expect(codes()).toEqual(['EngineUnavailable'])

    setStopped!(false)
    await expect.poll(count('[data-ink-engine-notice]')).toBe(0)
    await expect.poll(pagesInert).toBeNull()
    expect(codes()).toEqual(['EngineUnavailable'])

    // A second stop is told again.
    setStopped!(true)
    await expect.poll(codes).toEqual(['EngineUnavailable', 'EngineUnavailable'])
  })
})
