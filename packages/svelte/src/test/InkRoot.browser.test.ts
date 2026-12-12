import { browserAssets, fixtureUrl } from '@inkbar/fixtures/urls'
import { flushSync } from 'svelte'
import { describe, expect, it, vi } from 'vitest'
import { page as browserPage, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-svelte'

import InkRoot from '../lib/components/InkRoot.svelte'

import { guardConsole } from './console-guard.js'
import { attr, count, gateFetch, q, sleep } from './dom.js'
import BoundHost from './harness/BoundHost.svelte'
import ControlledHost from './harness/ControlledHost.svelte'
import EventHost from './harness/EventHost.svelte'
import PasswordHarness from './harness/PasswordHarness.svelte'
import PluginHarness from './harness/PluginHarness.svelte'
import RefusingHost from './harness/RefusingHost.svelte'
import ToolbarHarness from './harness/ToolbarHarness.svelte'
import ToolSetHarness from './harness/ToolSetHarness.svelte'
import UnboundHost from './harness/UnboundHost.svelte'
import UncontrolledHost from './harness/UncontrolledHost.svelte'

import type { Annotation } from '@inkbar/core'

const assets = browserAssets()
const consoleGuard = guardConsole()

type DocHandle = {
  annotations: {
    mode: string
    add(i: unknown): void
    list: { get(): unknown[] }
  }
  history: { canUndo: { get(): boolean } }
}
type RootEl = HTMLElement & { __inkDocument?: DocHandle & { __marker?: number } }

const root = () => document.querySelector<RootEl>('[data-ink-root]')!
const doc = () => root().__inkDocument!
const note = { type: 'text', page: 0, rect: { x: 0, y: 0, width: 20, height: 20 } }
/** The page's `fetch` as a value: compared by identity, never called. */
// eslint-disable-next-line @typescript-eslint/unbound-method
const currentFetch = (): unknown => window.fetch

describe('InkRoot', () => {
  // React: 'calls onReady and reflects state on the root element'
  it('calls onReady and reflects state on the root element', async () => {
    const events: string[] = []
    await render(InkRoot, {
      src: fixtureUrl('text-simple'),
      assets,
      onReady: () => events.push('ready'),
      onError: () => events.push('error'),
    })
    const el = await q('[data-ink-root]')
    expect(el.getAttribute('data-ink-root')).toBe('')
    await expect.poll(attr('[data-ink-root]', 'data-state')).toBe('ready')
    expect(events).toEqual(['ready'])
  })

  // React: 'is loading from the moment the document starts opening'
  it('is loading from the moment the document starts opening', async () => {
    const fetchBefore = currentFetch()
    const gate = gateFetch('text-simple.pdf')
    try {
      expect(currentFetch()).not.toBe(fetchBefore)
      await render(InkRoot, { src: fixtureUrl('text-simple'), assets })
      await expect.poll(attr('[data-ink-root]', 'data-state')).toBe('loading')
      await sleep(100)
      expect(attr('[data-ink-root]', 'data-state')()).toBe('loading')
      gate.release()
      await expect.poll(attr('[data-ink-root]', 'data-state')).toBe('ready')
    } finally {
      gate.restore()
    }
    // The gate puts back the very function it replaced, not a copy of it.
    expect(currentFetch()).toBe(fetchBefore)
  })

  // React: 'stays idle without a source'
  it('stays idle without a source', async () => {
    await render(InkRoot, { src: null, assets })
    const el = await q('[data-ink-root]')
    expect(el.getAttribute('data-state')).toBe('idle')
  })

  // React: 'calls onError with the code for an encrypted file and opens with the password'
  it('calls onError with the code for an encrypted file and opens with the password', async () => {
    const screen = await render(EventHost, {
      src: fixtureUrl('encrypted-aes'),
      assets,
      passwordPrompt: false,
    })
    await expect.poll(attr('[data-ink-root]', 'data-state')).toBe('error')
    await expect
      .element(screen.getByTestId('error-codes'))
      .toHaveTextContent('PasswordRequired')
    await screen.rerender({ password: 'inkbar', passwordPrompt: false })
    await expect.poll(attr('[data-ink-root]', 'data-state')).toBe('ready')
    await expect
      .element(screen.getByTestId('error-codes'))
      .toHaveTextContent('PasswordRequired')
  })

  // React: 'retries a byte source with a password: wrong, then right, with the host bytes intact'
  it('retries a byte source with a password: wrong, then right, with the host bytes intact', async () => {
    const size = (await (await fetch(fixtureUrl('encrypted-aes'))).arrayBuffer())
      .byteLength
    const screen = await render(EventHost, {
      src: null,
      assets,
      bytesFrom: fixtureUrl('encrypted-aes'),
      password: 'wrong',
      passwordPrompt: false,
    })
    await expect.poll(attr('[data-ink-root]', 'data-state')).toBe('error')
    await expect
      .element(screen.getByTestId('error-codes'))
      .toHaveTextContent('PasswordRequired')
    await expect
      .element(screen.getByTestId('byte-length'))
      .toHaveTextContent(String(size))
    await screen.rerender({ password: 'inkbar', passwordPrompt: false })
    await expect.poll(attr('[data-ink-root]', 'data-state')).toBe('ready')
    await expect
      .element(screen.getByTestId('error-codes'))
      .toHaveTextContent('PasswordRequired')
    await expect
      .element(screen.getByTestId('byte-length'))
      .toHaveTextContent(String(size))
  })

  describe('locked files', () => {
    const encrypted = fixtureUrl('encrypted-aes')
    const dialog = () => document.querySelector<HTMLElement>('[data-ink-password-dialog]')
    const field = () => dialog()?.querySelector<HTMLInputElement>('.ink-password-input')
    const alertEl = () => dialog()?.querySelector('.ink-password-error') ?? null
    const rootState = attr('[data-ink-root]', 'data-state')
    const enter = async (password: string): Promise<void> => {
      const input = await vi.waitUntil(() => field())
      await userEvent.fill(browserPage.elementLocator(input), password)
      await userEvent.keyboard('{Enter}')
    }
    const text = (testId: string) => (): string =>
      document.querySelector(`[data-testid="${testId}"]`)?.textContent?.trim() ?? ''
    const open = async (props: Record<string, unknown> = {}) => {
      const screen = await render(PasswordHarness, { src: encrypted, assets, ...props })
      await expect.poll(rootState).not.toBe('loading')
      return screen
    }

    it('a locked file prompts instead of erroring', async () => {
      await open()
      expect(rootState()).toBe('locked')
      await expect.poll(text('error-codes')).toBe('PasswordRequired')
      await expect.poll(dialog).not.toBeNull()
      await expect.poll(() => document.activeElement).toBe(field())
      expect(field()!.type).toBe('password')
      expect(field()!.getAttribute('autocomplete')).toBe('off')
      expect(alertEl()).toBeNull()
      expect(count('.ink-error')()).toBe(0)
      expect(attr('[data-ink-viewport-root]', 'data-state')()).toBe('locked')
    })

    it('the right password opens it', async () => {
      await open()
      await enter('inkbar')
      await expect.poll(rootState).toBe('ready')
      await expect.poll(dialog).toBeNull()
      expect(count('.ink-locked')()).toBe(0)
      expect(text('error-codes')()).toBe('PasswordRequired')
      // The unlock button and the dialog are gone: the document has focus.
      await expect
        .poll(() => document.activeElement)
        .toBe(document.querySelector('[data-ink-scroll]'))
    })

    it('a wrong password keeps the dialog open and is announced each time', async () => {
      await open()
      await enter('nope')
      await expect
        .poll(() => alertEl()?.textContent?.trim())
        .toBe('Incorrect password. Try again.')
      const first = alertEl()!
      expect(first.getAttribute('role')).toBe('alert')
      expect(field()!.value).toBe('')
      await expect.poll(() => document.activeElement).toBe(field())
      expect(field()!.getAttribute('aria-invalid')).toBe('true')
      expect(field()!.getAttribute('aria-describedby')).toBeTruthy()
      await expect.poll(text('error-codes')).toBe('PasswordRequired,PasswordRequired')
      // A second wrong try inserts a new alert element.
      await enter('nope again')
      await expect
        .poll(text('error-codes'))
        .toBe('PasswordRequired,PasswordRequired,PasswordRequired')
      await expect.poll(() => alertEl() !== first && alertEl() !== null).toBe(true)
      // Not stuck pending.
      await enter('inkbar')
      await expect.poll(rootState).toBe('ready')
      await expect.poll(dialog).toBeNull()
      await expect
        .poll(() => document.activeElement)
        .toBe(document.querySelector('[data-ink-scroll]'))
    })

    it('Open is disabled while the field is empty', async () => {
      await open()
      await expect.poll(dialog).not.toBeNull()
      const submit = dialog()!.querySelector<HTMLButtonElement>('button[type="submit"]')!
      expect(submit.disabled).toBe(true)
      await userEvent.fill(browserPage.elementLocator(field()!), 'x')
      expect(submit.disabled).toBe(false)
    })

    it('cancel shows the locked panel and the button reopens', async () => {
      await open()
      await expect.poll(dialog).not.toBeNull()
      await userEvent.keyboard('{Escape}')
      await expect.poll(dialog).toBeNull()
      const unlock = await q('[data-ink-unlock]')
      await expect.poll(() => document.activeElement).toBe(unlock)
      expect(attr('.ink-locked', 'role')()).toBe('status')
      expect(document.querySelector('.ink-locked-title')!.textContent).toBe(
        'This document is password protected.'
      )
      expect(unlock.textContent?.trim()).toBe('Enter password')
      expect(rootState()).toBe('locked')
      unlock.click()
      await expect.poll(dialog).not.toBeNull()
      await expect.poll(() => document.activeElement).toBe(field())
    })

    it('a wrong try then cancel reopens still marked incorrect', async () => {
      await open()
      await enter('nope')
      await expect.poll(alertEl).not.toBeNull()
      dialog()!
        .querySelector<HTMLButtonElement>('.ink-dialog-actions button[type="button"]')!
        .click()
      await expect.poll(dialog).toBeNull()
      const unlock = await q('[data-ink-unlock]')
      await expect.poll(() => document.activeElement).toBe(unlock)
      unlock.click()
      await expect.poll(alertEl).not.toBeNull()
    })

    it('a wrong host password opens the prompt marked incorrect', async () => {
      await open({ password: 'nope' })
      expect(rootState()).toBe('locked')
      await expect
        .poll(() => alertEl()?.textContent?.trim())
        .toBe('Incorrect password. Try again.')
    })

    it("passwordPrompt false keeps today's error", async () => {
      await open({ passwordPrompt: false })
      expect(rootState()).toBe('error')
      expect(text('error-codes')()).toBe('PasswordRequired')
      expect(count('.ink-error')()).toBe(1)
      expect(dialog()).toBeNull()
    })

    it('a new source closes the dialog', async () => {
      const screen = await open()
      await expect.poll(dialog).not.toBeNull()
      await screen.rerender({ src: fixtureUrl('text-simple') })
      await expect.poll(rootState).toBe('ready')
      await expect.poll(dialog).toBeNull()
    })

    it('a new locked source opens the prompt fresh', async () => {
      const screen = await open()
      await enter('nope')
      await expect.poll(alertEl).not.toBeNull()
      await expect.poll(text('status')).toBe('locked:true')
      await screen.rerender({ src: fixtureUrl('encrypted-rc4') })
      await expect.poll(text('status')).toBe('locked:false')
      await expect.poll(dialog).not.toBeNull()
      expect(alertEl()).toBeNull()
      expect(field()!.getAttribute('aria-invalid')).toBe('false')
    })

    it('a cancel during a retry does not steal focus for the next locked source', async () => {
      const screen = await open()
      await enter('nope')
      await expect.poll(alertEl).not.toBeNull()
      const gate = gateFetch('encrypted-aes.pdf')
      try {
        await enter('again')
        await expect.poll(rootState).toBe('loading')
        await userEvent.keyboard('{Escape}')
        await expect.poll(dialog).toBeNull()
        const stolen: Element[] = []
        const watch = (e: FocusEvent): void => {
          if ((e.target as Element).matches('[data-ink-unlock]'))
            stolen.push(e.target as Element)
        }
        document.addEventListener('focusin', watch)
        try {
          await screen.rerender({ src: fixtureUrl('encrypted-rc4') })
          await expect.poll(text('status')).toBe('locked:false')
          await expect.poll(dialog).not.toBeNull()
          await expect.poll(() => document.activeElement).toBe(field())
          expect(stolen).toEqual([])
        } finally {
          document.removeEventListener('focusin', watch)
        }
      } finally {
        gate.release()
        gate.restore()
      }
    })

    it('Cancel focuses the first control of the locked snippet', async () => {
      await open({ customLocked: true })
      await expect.poll(dialog).not.toBeNull()
      dialog()!
        .querySelector<HTMLButtonElement>('.ink-dialog-actions button[type="button"]')!
        .click()
      await expect.poll(dialog).toBeNull()
      await expect
        .poll(() => document.activeElement)
        .toBe(document.querySelector('[data-testid="custom-unlock"]'))
    })

    it('a retry in the same flush as a new source does not hand it the typed password', async () => {
      // Both files open with "inkbar": the new one stays locked only if the typed try was dropped.
      await open({ switchTo: fixtureUrl('encrypted-rc4') })
      await expect.poll(dialog).not.toBeNull()
      ;(await q('[data-testid="submit-and-switch"]')).click()
      await expect.poll(text('error-codes')).toBe('PasswordRequired,PasswordRequired')
      expect(text('status')()).toBe('locked:false')
      await expect.poll(dialog).not.toBeNull()
      expect(alertEl()).toBeNull()
      // Not stuck pending: the new file's own try opens it.
      await enter('inkbar')
      await expect.poll(rootState).toBe('ready')
    })

    it('the locked snippet replaces the panel', async () => {
      await open({ customLocked: true })
      await expect.poll(dialog).not.toBeNull()
      await userEvent.keyboard('{Escape}')
      await expect.poll(dialog).toBeNull()
      expect(count('[data-ink-unlock]')()).toBe(0)
      const custom = await q('[data-testid="custom-unlock"]')
      custom.click()
      await expect.poll(dialog).not.toBeNull()
    })
  })

  // React: 'calls onError when the file fails to load after openDocument resolves'
  it('calls onError when the file fails to load after openDocument resolves', async () => {
    // openDocument resolves for load failures and reports them through status, not by rejecting.
    const screen = await render(EventHost, {
      src: fixtureUrl('malformed-truncated'),
      assets,
    })
    await expect.poll(attr('[data-ink-root]', 'data-state')).toBe('error')
    await expect
      .element(screen.getByTestId('error-codes'))
      .toHaveTextContent('InvalidPdf')
    // The PDF engine's recovery warnings come from its worker and never reach this console.
    expect(consoleGuard.problems).toEqual([])
  })

  // React: 'surfaces a missing asset config through status and onError instead of throwing'
  it('surfaces a missing asset config through status and onError instead of throwing', async () => {
    const screen = await render(EventHost, {
      src: fixtureUrl('text-simple'),
      assets: { ...assets, worker: '' },
    })
    await expect.poll(attr('[data-ink-root]', 'data-state')).toBe('error')
    await expect
      .element(screen.getByTestId('error-codes'))
      .toHaveTextContent('AssetConfigMissing')
  })

  // React: 'does not reload when only the URL or a callback changes but the key is stable; reloads on a new key'
  it('does not reload when only the URL or a callback changes but the key is stable; reloads on a new key', async () => {
    let ready = 0
    const screen = await render(InkRoot, {
      src: { url: fixtureUrl('text-simple') + '?sig=1', key: 'doc-1' },
      assets,
      onReady: () => ready++,
    })
    await expect.poll(attr('[data-ink-root]', 'data-state')).toBe('ready')
    expect(ready).toBe(1)
    doc().__marker = 1
    // New URL, new callback identities, same key.
    await screen.rerender({
      src: { url: fixtureUrl('text-simple') + '?sig=2', key: 'doc-1' },
      onReady: () => ready++,
      onAnnotationsChange: () => undefined,
    })
    await sleep(300)
    expect(ready).toBe(1)
    // Same document object: nothing was destroyed and reopened behind our back.
    expect(doc().__marker).toBe(1)
    await screen.rerender({
      src: { url: fixtureUrl('text-simple') + '?sig=3', key: 'doc-2' },
    })
    await expect.poll(() => ready).toBe(2)
    expect(doc().__marker).toBeUndefined()
  })

  // React: 'controlled annotations: onAnnotationsChange receives proposals and the store follows the prop'
  it('a function binding receives proposals and the store follows only what the host applies (Review Focus 2)', async () => {
    const received: Annotation[][] = []
    const changes: string[] = []
    const screen = await render(BoundHost, {
      src: fixtureUrl('text-simple'),
      assets,
      withhold: true,
      onProposal: (next: Annotation[]) => received.push(next),
      onChange: (kind: string) => changes.push(kind),
    })
    await expect.poll(attr('[data-ink-root]', 'data-state')).toBe('ready')
    doc().annotations.add(note)
    await expect.poll(() => received.length).toBe(1)
    expect(changes).toEqual(['add'])
    expect(doc().annotations.list.get().length).toBe(0)
    await expect.element(screen.getByTestId('host-count')).toHaveTextContent('0')
    // Core warns when the host has not applied a proposal yet; that is the state under test.
    await expect.poll(() => consoleGuard.problems.length).toBe(1)
    expect(consoleGuard.problems[0]).toContain('ControlledMutationIgnored')
    consoleGuard.clear()
    await screen.getByTestId('apply').click()
    await expect.element(screen.getByTestId('host-count')).toHaveTextContent('1')
    await expect.poll(() => doc().annotations.list.get().length).toBe(1)
  })

  // New: the plain `bind:annotations` path a Svelte host would use.
  it('bind:annotations applies each proposal at once and the host sees the list', async () => {
    const screen = await render(BoundHost, { src: fixtureUrl('text-simple'), assets })
    await expect.poll(attr('[data-ink-root]', 'data-state')).toBe('ready')
    doc().annotations.add(note)
    await expect.element(screen.getByTestId('host-count')).toHaveTextContent('1')
    await expect.poll(() => doc().annotations.list.get().length).toBe(1)
    await sleep(100)
    expect(consoleGuard.problems).toEqual([])
  })

  // New: the other half of Review Focus 2, a host that passes the prop without binding it.
  it('an unbound annotations prop is overridden locally: the store follows, the host only hears the callback', async () => {
    const received: Annotation[][] = []
    const screen = await render(UnboundHost, {
      src: fixtureUrl('text-simple'),
      assets,
      onProposal: (next: Annotation[]) => received.push(next),
    })
    await expect.poll(attr('[data-ink-root]', 'data-state')).toBe('ready')
    doc().annotations.add(note)
    await expect.element(screen.getByTestId('heard')).toHaveTextContent('1')
    expect(received[0]?.length).toBe(1)
    await expect.poll(() => doc().annotations.list.get().length).toBe(1)
    // The host's own list never moved, and Svelte raised no ownership or binding warning.
    await expect.element(screen.getByTestId('host-count')).toHaveTextContent('0')
    await sleep(100)
    expect(consoleGuard.problems).toEqual([])
    // A new value from the host takes the prop back.
    await screen.getByTestId('reset').click()
    await expect.poll(() => doc().annotations.list.get().length).toBe(0)
  })

  // React: 'passing the annotations prop to an open uncontrolled document leaves its mode alone'
  it('passing the annotations prop to an open uncontrolled document leaves its mode alone', async () => {
    const received: Annotation[][] = []
    const screen = await render(InkRoot, { src: fixtureUrl('text-simple'), assets })
    await expect.poll(attr('[data-ink-root]', 'data-state')).toBe('ready')
    doc().__marker = 1
    await screen.rerender({
      annotations: [],
      onAnnotationsChange: (next: Annotation[]) => received.push(next),
    })
    await sleep(100)
    // Same document, still uncontrolled: an add lands in the store and proposes nothing.
    expect(doc().__marker).toBe(1)
    doc().annotations.add(note)
    expect(doc().annotations.mode).toBe('uncontrolled')
    expect(doc().annotations.list.get().length).toBe(1)
    await sleep(50)
    expect(received).toEqual([])
    // Dropping the prop again changes nothing either.
    await screen.rerender({ annotations: undefined, onAnnotationsChange: undefined })
    expect(doc().annotations.list.get().length).toBe(1)
  })

  // React: 'controlled annotations that change while the document opens reach the store'
  it('controlled annotations that change while the document opens reach the store', async () => {
    const late: Annotation = {
      id: 'late-note',
      type: 'text',
      icon: 'Comment',
      page: 0,
      rect: { x: 10, y: 10, width: 20, height: 20 },
      color: '#ffd400',
      opacity: 1,
      createdAt: '2026-10-12T00:00:00.000Z',
      modifiedAt: '2026-10-12T00:00:00.000Z',
      source: 'session',
    }
    const gate = gateFetch('text-simple.pdf')
    try {
      const screen = await render(InkRoot, {
        src: fixtureUrl('text-simple'),
        assets,
        annotations: [],
      })
      await expect.poll(attr('[data-ink-root]', 'data-state')).toBe('loading')
      await screen.rerender({ annotations: [late] })
      gate.release()
      await expect.poll(attr('[data-ink-root]', 'data-state')).toBe('ready')
      const ids = doc()
        .annotations.list.get()
        .map((a) => (a as { id: string }).id)
      expect(ids).toEqual(['late-note'])
    } finally {
      gate.restore()
    }
  })

  // React: 'controlled lists proposed outside a React event reach the store before core checks'
  it('controlled lists proposed from outside any event reach the store before core checks', async () => {
    const screen = await render(ControlledHost, {
      src: fixtureUrl('text-simple'),
      assets,
    })
    await expect.poll(attr('[data-testid="probe"]', 'data-ready')).toBe('true')
    await Promise.resolve()
    for (let i = 0; i < 3; i++) doc().annotations.add(note)
    await sleep(100)
    await expect.element(screen.getByTestId('host-count')).toHaveTextContent('3')
    expect(consoleGuard.problems).toEqual([])
  })

  it('a controlled host turns a change down with refuse: its list stands and nothing warns', async () => {
    const screen = await render(RefusingHost, { src: fixtureUrl('text-simple'), assets })
    await expect.poll(attr('[data-testid="probe"]', 'data-ready')).toBe('true')
    type Store = {
      add(i: unknown): { id: string }
      update(id: string, patch: unknown): void
      remove(id: string): void
      get(id: string): { rect: { x: number } } | undefined
      list: { get(): unknown[] }
    }
    const store = doc().annotations as unknown as Store
    const rect = { x: 100, y: 600, width: 50, height: 30 }
    const { id } = store.add({ type: 'square', page: 0, rect })
    const hostList = screen.getByTestId('host-list')
    await expect.element(hostList).toHaveTextContent(JSON.stringify([{ id, x: 100 }]))
    store.update(id, { rect: { ...rect, x: 150 } })
    await expect.element(screen.getByTestId('refused')).toHaveTextContent('update')
    store.remove(id)
    await expect.element(screen.getByTestId('refused')).toHaveTextContent('update remove')
    // Past the store's check for a change the host never answered.
    await sleep(100)
    await expect.element(hostList).toHaveTextContent(JSON.stringify([{ id, x: 100 }]))
    expect(store.get(id)?.rect.x).toBe(100)
    expect(store.list.get()).toHaveLength(1)
    expect(consoleGuard.problems).toEqual([])
    // The refused changes are no undo steps: one undo takes the add back.
    await screen.getByTestId('undo').click()
    await expect.element(hostList).toHaveTextContent('[]')
    await expect.poll(attr('[data-testid="probe"]', 'data-can-undo')).toBe('false')
  })

  // React: 'a host that adds from a useEffect after ready raises no React or core warnings'
  it('a host that adds from an effect after ready raises no warnings', async () => {
    const screen = await render(ControlledHost, {
      src: fixtureUrl('text-simple'),
      assets,
      addOnReady: true,
    })
    await expect.element(screen.getByTestId('host-count')).toHaveTextContent('1')
    await sleep(100)
    await expect.element(screen.getByTestId('host-count')).toHaveTextContent('1')
    expect(consoleGuard.problems).toEqual([])
  })

  // React: 'uncontrolled by default, with history enabled'
  it('uncontrolled by default, with history enabled', async () => {
    await render(InkRoot, { src: fixtureUrl('text-simple'), assets })
    await expect.poll(attr('[data-ink-root]', 'data-state')).toBe('ready')
    doc().annotations.add(note)
    expect(doc().history.canUndo.get()).toBe(true)
  })

  // React: 'hooks bind to the document, tool and core history'
  it('hooks bind to the document, tool and core history (Review Focus 1)', async () => {
    const screen = await render(UncontrolledHost, {
      src: fixtureUrl('text-simple'),
      assets,
    })
    const probe = '[data-testid="probe"]'
    await expect.poll(attr(probe, 'data-ready')).toBe('true')
    await expect.poll(attr(probe, 'data-pages')).toBe('3')
    await expect.poll(attr(probe, 'data-count')).toBe('3')
    await expect.poll(attr(probe, 'data-current')).toBe('0')
    await expect.poll(attr(probe, 'data-embedded')).toBe('0')
    await expect.poll(attr(probe, 'data-tool')).toBe('select-text')
    await expect.poll(attr(probe, 'data-zoom')).toBe('fit-width')
    // No viewport is mounted here: no step is possible and there are no limits.
    await expect
      .poll(attr(probe, 'data-zoom-limits'))
      .toBe('false false undefined undefined')
    await expect.poll(attr(probe, 'data-can-undo')).toBe('false')

    await screen.getByTestId('add').click()
    await expect.poll(attr(probe, 'data-annotations')).toBe('1')
    await expect.poll(attr(probe, 'data-can-undo')).toBe('true')
    await screen.getByTestId('select').click()
    await expect.poll(attr(probe, 'data-selection')).not.toBe('')
    await screen.getByTestId('undo').click()
    await expect.poll(attr(probe, 'data-annotations')).toBe('0')
    await expect.poll(attr(probe, 'data-selection')).toBe('')
    await expect.poll(attr(probe, 'data-can-redo')).toBe('true')
    await screen.getByTestId('highlight').click()
    await expect.poll(attr(probe, 'data-tool')).toBe('highlight')
  })

  // React: 'embedded summary comes from the file'
  it('embedded summary comes from the file', async () => {
    await render(UncontrolledHost, { src: fixtureUrl('annotated-markup'), assets })
    const probe = '[data-testid="probe"]'
    await expect.poll(attr(probe, 'data-ready')).toBe('true')
    await expect.poll(attr(probe, 'data-embedded')).not.toBe('0')
  })

  // React: 'controlled hosts get a snapshot undo stack through useHistory'
  it('controlled hosts get a snapshot undo stack through useHistory', async () => {
    const screen = await render(ControlledHost, {
      src: fixtureUrl('text-simple'),
      assets,
      history: true,
    })
    const probe = '[data-testid="probe"]'
    const hostCount = screen.getByTestId('host-count')
    await expect.poll(attr(probe, 'data-ready')).toBe('true')
    await expect.poll(attr(probe, 'data-can-undo')).toBe('false')

    await screen.getByTestId('add').click()
    await screen.getByTestId('add').click()
    await expect.element(hostCount).toHaveTextContent('2')
    await expect.poll(attr(probe, 'data-annotations')).toBe('2')
    await expect.poll(attr(probe, 'data-can-undo')).toBe('true')

    await screen.getByTestId('undo').click()
    await expect.element(hostCount).toHaveTextContent('1')
    await expect.poll(attr(probe, 'data-annotations')).toBe('1')
    await expect.poll(attr(probe, 'data-can-redo')).toBe('true')
    await screen.getByTestId('undo').click()
    await expect.element(hostCount).toHaveTextContent('0')
    await expect.poll(attr(probe, 'data-can-undo')).toBe('false')

    await screen.getByTestId('redo').click()
    await expect.element(hostCount).toHaveTextContent('1')
    await screen.getByTestId('add').click()
    await expect.element(hostCount).toHaveTextContent('2')
    await expect.poll(attr(probe, 'data-can-redo')).toBe('false')
  })

  // React: 'opening a file Inkbar saved in a controlled host with history is no undo step'
  it('opening a file Inkbar saved in a controlled host with history is no undo step', async () => {
    const screen = await render(ControlledHost, {
      src: fixtureUrl('saved-tampered'),
      assets,
      history: true,
    })
    const probe = '[data-testid="probe"]'
    const hostCount = screen.getByTestId('host-count')
    await expect.poll(attr(probe, 'data-ready')).toBe('true')
    // The host takes the proposal: the square Inkbar saved is its own now, beside the two
    // annotations another program changed, which stay the file's.
    await expect.element(hostCount).toHaveTextContent('1')
    await expect.poll(attr(probe, 'data-annotations')).toBe('3')
    await expect.poll(attr(probe, 'data-can-undo')).toBe('false')
    // The file's summary no longer counts it.
    await expect.poll(attr(probe, 'data-embedded')).toBe('2')

    await screen.getByTestId('add').click()
    await expect.element(hostCount).toHaveTextContent('2')
    await expect.poll(attr(probe, 'data-can-undo')).toBe('true')
    // Undo takes back the edit and leaves what was lifted.
    await screen.getByTestId('undo').click()
    await expect.element(hostCount).toHaveTextContent('1')
    await expect.poll(attr(probe, 'data-annotations')).toBe('3')
    await expect.poll(attr(probe, 'data-can-undo')).toBe('false')
    await expect.poll(attr(probe, 'data-can-redo')).toBe('true')
  })

  // React: 'a host passing a fresh array of the same content each render keeps one undo step'
  it('a host handing back a fresh array of the same content keeps one undo step', async () => {
    const screen = await render(ControlledHost, {
      src: fixtureUrl('text-simple'),
      assets,
      history: true,
      spreadOnRender: true,
    })
    const probe = '[data-testid="probe"]'
    const hostCount = screen.getByTestId('host-count')
    await expect.poll(attr(probe, 'data-ready')).toBe('true')
    await screen.getByTestId('add').click()
    await expect.element(hostCount).toHaveTextContent('1')
    await expect.poll(attr(probe, 'data-can-undo')).toBe('true')

    await screen.getByTestId('bump').click()
    await screen.getByTestId('bump').click()
    await expect.element(screen.getByTestId('bump')).toHaveTextContent('2')
    await expect.element(hostCount).toHaveTextContent('1')
    await expect.poll(attr(probe, 'data-can-undo')).toBe('true')
    await expect.poll(attr(probe, 'data-can-redo')).toBe('false')
    // One undo step only: a snapshot loop would have pushed more.
    await screen.getByTestId('undo').click()
    await expect.element(hostCount).toHaveTextContent('0')
    await expect.poll(attr(probe, 'data-can-undo')).toBe('false')
  })

  it('batch records a run of additions as one undo step', async () => {
    const screen = await render(UncontrolledHost, {
      src: fixtureUrl('text-simple'),
      assets,
    })
    const probe = '[data-testid="probe"]'
    await expect.poll(attr(probe, 'data-ready')).toBe('true')
    await screen.getByTestId('batch9').click()
    await expect.poll(attr(probe, 'data-annotations')).toBe('9')
    await screen.getByTestId('undo').click()
    await expect.poll(attr(probe, 'data-annotations')).toBe('0')
    await expect.poll(attr(probe, 'data-can-redo')).toBe('true')
  })

  it('batch in a controlled host reaches the host as one undo step', async () => {
    const screen = await render(ControlledHost, {
      src: fixtureUrl('text-simple'),
      assets,
      history: true,
    })
    const probe = '[data-testid="probe"]'
    const hostCount = screen.getByTestId('host-count')
    await expect.poll(attr(probe, 'data-ready')).toBe('true')
    await screen.getByTestId('batch3').click()
    await expect.element(hostCount).toHaveTextContent('3')
    await expect.poll(attr(probe, 'data-annotations')).toBe('3')
    await screen.getByTestId('undo').click()
    await expect.element(hostCount).toHaveTextContent('0')
    await expect.poll(attr(probe, 'data-can-undo')).toBe('false')
  })

  /** `other-a`'s square, its highlight and its circle, each editable once the reads after `ready` settle. */
  const SQUARE = 'pdf:0:37R'
  const HIGHLIGHT = 'pdf:0:7R'
  const CIRCLE = 'pdf:0:40R'
  type FileDoc = {
    _liftSettled: Promise<void>
    annotations: {
      get(
        id: string
      ): { color?: string; locked?: boolean; lockReason?: string } | undefined
      update(id: string, patch: unknown): void
      remove(id: string): void
    }
  }
  const fileDoc = () => doc() as unknown as FileDoc
  /** What the viewer shows for `id` now: its colour and lock, or null when it is gone. */
  const viewed = (id: string) => {
    const a = fileDoc().annotations.get(id)
    return a ? { color: a.color, locked: a.locked, lockReason: a.lockReason } : null
  }
  type HostEntry = { id: string; color?: string; removed?: boolean }
  /** Viewer state the host's list never carries for the file's annotations. */
  const VIEWER_STATE = [
    'locked',
    'lockReason',
    'deletable',
    'textLocked',
    'source',
  ] as const
  /** Each entry under a file id holds none of the viewer's state. */
  const expectNoViewerState = (list: readonly HostEntry[]): void => {
    for (const entry of list)
      for (const key of VIEWER_STATE)
        expect(entry, `${entry.id} ${key}`).not.toHaveProperty(key)
  }
  const entries = (): HostEntry[] =>
    JSON.parse(
      document.querySelector('[data-testid="host-list"]')?.textContent || '[]'
    ) as HostEntry[]
  /** The host's entries under the file's ids; the list also holds the mark lifting adopted. */
  const hostList = () => entries().filter((e) => e.id.startsWith('pdf:'))

  // React: 'fileAnnotations reaches the document: locked keeps every file annotation locked for the host'
  it('fileAnnotations reaches the document: locked keeps every file annotation locked for the host', async () => {
    await render(ControlledHost, {
      src: fixtureUrl('other-a'),
      assets,
      fileAnnotations: 'locked',
    })
    await expect.poll(attr('[data-testid="probe"]', 'data-ready')).toBe('true')
    await fileDoc()._liftSettled
    expect(viewed(SQUARE)).toMatchObject({ locked: true, lockReason: 'host' })
  })

  // React: 'with history, an edit and a deletion of the file's annotations sit in the host's list, and undo and redo walk them'
  it("with history, an edit and a deletion of the file's annotations sit in the host's list, and undo and redo walk them", async () => {
    const screen = await render(ControlledHost, {
      src: fixtureUrl('other-a'),
      assets,
      history: true,
    })
    const probe = '[data-testid="probe"]'
    await expect.poll(attr(probe, 'data-ready')).toBe('true')
    await fileDoc()._liftSettled
    const highlight = () => viewed(HIGHLIGHT) !== null
    const fileColor = viewed(SQUARE)!.color
    expect(viewed(SQUARE)).toMatchObject({ locked: undefined })
    expect(hostList()).toEqual([])
    const lifted = entries()
    expect(lifted).toHaveLength(1)
    await expect.poll(attr(probe, 'data-can-undo')).toBe('false')

    fileDoc().annotations.update(SQUARE, { color: '#00AA00' })
    // The edit is an entry under the file's id, with no viewer state.
    await expect.poll(hostList).toEqual([{ id: SQUARE, color: '#00AA00' }])
    expect(viewed(SQUARE)?.color).toBe('#00AA00')
    fileDoc().annotations.remove(HIGHLIGHT)
    // The deletion is the same entry marked as removed.
    await expect.poll(hostList).toMatchObject([
      { id: SQUARE, color: '#00AA00' },
      { id: HIGHLIGHT, removed: true },
    ])
    expectNoViewerState(hostList())
    await expect.poll(highlight).toBe(false)

    await screen.getByTestId('undo').click()
    await expect.poll(hostList).toEqual([{ id: SQUARE, color: '#00AA00' }])
    await expect.poll(highlight).toBe(true)
    await screen.getByTestId('undo').click()
    // No entry: the file's own copy is back.
    await expect.poll(hostList).toEqual([])
    await expect.poll(() => viewed(SQUARE)?.color).toBe(fileColor)
    await expect.poll(attr(probe, 'data-can-undo')).toBe('false')

    await screen.getByTestId('redo').click()
    await expect.poll(hostList).toEqual([{ id: SQUARE, color: '#00AA00' }])
    await expect.poll(() => viewed(SQUARE)?.color).toBe('#00AA00')
    await expect.poll(highlight).toBe(true)
    await screen.getByTestId('redo').click()
    await expect.poll(hostList).toMatchObject([
      { id: SQUARE, color: '#00AA00' },
      { id: HIGHLIGHT, removed: true },
    ])
    expectNoViewerState(hostList())
    await expect.poll(highlight).toBe(false)
    await expect.poll(attr(probe, 'data-can-redo')).toBe('false')
    // The annotation nobody touched is still the file's, and the adopted mark is still the host's.
    expect(viewed(CIRCLE)).not.toBeNull()
    expect(entries().filter((e) => !e.id.startsWith('pdf:'))).toEqual(lifted)
  })

  // React: 'controlled hosts without history get inert undo'
  it('controlled hosts without history get inert undo', async () => {
    const screen = await render(ControlledHost, {
      src: fixtureUrl('text-simple'),
      assets,
    })
    const probe = '[data-testid="probe"]'
    await expect.poll(attr(probe, 'data-ready')).toBe('true')
    await screen.getByTestId('add').click()
    await expect.element(screen.getByTestId('host-count')).toHaveTextContent('1')
    await expect.poll(attr(probe, 'data-can-undo')).toBe('false')
    // Controlled documents never enable core's own stack.
    expect(doc().history.canUndo.get()).toBe(false)
  })

  // New: the instance exports and the `ref` binding.
  it('exposes history, getDocument, getStatus and the root element to a bound host', async () => {
    const screen = await render(BoundHost, {
      src: fixtureUrl('text-simple'),
      assets,
      history: true,
    })
    await expect.poll(attr('[data-ink-root]', 'data-state')).toBe('ready')
    await expect.element(screen.getByTestId('handle-status')).toHaveTextContent('ready')
    await expect
      .element(screen.getByTestId('handle-has-document'))
      .toHaveTextContent('true')
    await expect
      .element(screen.getByTestId('handle-ref'))
      .toHaveTextContent('data-ink-root')
    doc().annotations.add(note)
    await expect.element(screen.getByTestId('host-count')).toHaveTextContent('1')
    // The handle's history is the live one: it reports the undo step, and clearing drops it.
    await expect.element(screen.getByTestId('handle-can-undo')).toHaveTextContent('true')
    await expect.poll(attr('[data-testid="probe"]', 'data-can-undo')).toBe('true')
    await screen.getByTestId('clear-history').click()
    flushSync()
    expect(count('[data-ink-root]')()).toBe(1)
    await expect.element(screen.getByTestId('handle-can-undo')).toHaveTextContent('false')
    await expect.poll(attr('[data-testid="probe"]', 'data-can-undo')).toBe('false')
    // The list itself is untouched.
    await expect.element(screen.getByTestId('host-count')).toHaveTextContent('1')
  })

  // New: `usePage().next()` and `previous()` pass the neighbouring index on and core clamps it.
  it('usePage next and previous stop at the first and the last page', async () => {
    const screen = await render(UncontrolledHost, {
      src: fixtureUrl('text-simple'),
      assets,
      withViewport: true,
    })
    const probe = '[data-testid="probe"]'
    const scrollTop = () => document.querySelector('[data-ink-scroll]')!.scrollTop
    await q('.ink-page[data-page="0"] canvas')
    await expect.poll(attr(probe, 'data-count')).toBe('3')
    expect(attr(probe, 'data-current')()).toBe('0')

    await screen.getByTestId('previous').click()
    await sleep(100)
    expect(attr(probe, 'data-current')()).toBe('0')
    expect(scrollTop()).toBe(0)

    await screen.getByTestId('next').click()
    await expect.poll(attr(probe, 'data-current')).toBe('1')
    await screen.getByTestId('next').click()
    await expect.poll(attr(probe, 'data-current')).toBe('2')
    const last = scrollTop()
    expect(last).toBeGreaterThan(1500)
    await screen.getByTestId('next').click()
    await sleep(100)
    expect(attr(probe, 'data-current')()).toBe('2')
    expect(scrollTop()).toBe(last)

    // And back down from the last page, so the clamp did not leave the hook stuck.
    await screen.getByTestId('previous').click()
    await expect.poll(attr(probe, 'data-current')).toBe('1')
    expect(consoleGuard.problems).toEqual([])
  })

  // New: the `child` snippet.
  it('renders the host element through the child snippet and still provides the context', async () => {
    const screen = await render(BoundHost, {
      src: fixtureUrl('text-simple'),
      assets,
      asChild: true,
    })
    const el = await q('section[data-ink-root]')
    await expect.poll(attr('section[data-ink-root]', 'data-state')).toBe('ready')
    expect(el.classList.contains('host-root')).toBe(true)
    await expect.poll(attr('[data-testid="probe"]', 'data-ready')).toBe('true')
    await expect
      .element(screen.getByTestId('handle-ref'))
      .toHaveTextContent('data-ink-root')
  })

  // New: without a `defaults` prop the colours come from the theme variables on the root
  // element, which the open has to have in hand however that element is rendered.
  it('takes colour defaults from the theme variables on the root element, its own or the child snippet one', async () => {
    for (const asChild of [false, true]) {
      const screen = await render(BoundHost, {
        src: fixtureUrl('text-simple'),
        assets,
        asChild,
        noteColor: '#12ab34',
      })
      const selector = asChild ? 'section[data-ink-root]' : 'div[data-ink-root]'
      await expect.poll(attr(selector, 'data-state')).toBe('ready')
      doc().annotations.add(note)
      await expect.element(screen.getByTestId('host-count')).toHaveTextContent('1')
      const colours = doc()
        .annotations.list.get()
        .map((a) => (a as { color: string }).color)
      expect(colours).toEqual(['#12AB34'])
      await screen.unmount()
    }
  })

  // React: 'the theme keeps a .light root light inside a .dark ancestor'
  it('the theme keeps a .light root light inside a .dark ancestor', async () => {
    const inkBg = (el: Element) =>
      getComputedStyle(el).getPropertyValue('--ink-bg').trim()
    document.body.classList.add('dark')
    try {
      const dark = await render(InkRoot, { src: null, assets })
      await expect.poll(() => inkBg(dark.container.firstElementChild!)).toBe('#0f1217')
      await dark.unmount()
      const light = await render(InkRoot, { src: null, assets, class: 'light' })
      const el = light.container.firstElementChild!
      expect(el.classList.contains('light')).toBe(true)
      await expect.poll(() => inkBg(el)).toBe('#f1f2f5')
    } finally {
      document.body.classList.remove('dark')
    }
  })

  // React: 'a one-shot tool switching back to select text reaches onToolChange and the toolbar'
  it('a one-shot tool switching back to select text reaches onToolChange and the toolbar', async () => {
    const tools: string[] = []
    await render(ToolbarHarness, {
      src: fixtureUrl('text-simple'),
      assets,
      tool: 'shape',
      onToolChange: (t: string) => tools.push(t),
    })
    const scroll = await q('[data-ink-scroll]')
    const box = (await q('[data-ink-scroll] .ink-page canvas')).getBoundingClientRect()
    const click = (x: number, y: number) => {
      for (const type of ['pointerdown', 'pointerup'])
        scroll.dispatchEvent(
          new PointerEvent(type, {
            clientX: box.left + x,
            clientY: box.top + y,
            bubbles: true,
            pointerId: 1,
            button: 0,
            buttons: type === 'pointerup' ? 0 : 1,
            isPrimary: true,
          })
        )
    }
    click(200, 300)
    await expect.poll(count('[data-annotation]')).toBe(1)
    click(400, 500)
    await expect
      .poll(attr('[data-ink-toolbar] [data-tool="select-text"]', 'aria-pressed'))
      .toBe('true')
    expect(count('[data-annotation]')()).toBe(1)
    expect(tools).toEqual(['select-text'])
  })

  /** The ids of the tools the console reported as missing so far. */
  const missingTools = () =>
    consoleGuard.problems.map((m) => /No tool (\S+) is registered/.exec(m)?.[1] ?? m)

  it('dropping the active tool falls back to select-text', async () => {
    const tools: string[] = []
    const props = {
      src: fixtureUrl('text-simple'),
      assets,
      tool: 'shape',
      follow: true,
      onToolChange: (t: string) => tools.push(t),
    }
    const screen = await render(ToolSetHarness, props)
    await q('.ink-page canvas')
    await expect.poll(attr('[data-ink-scroll]', 'data-ink-tool')).toBe('shape')
    await screen.rerender({ ...props, bare: true })
    await expect.poll(attr('[data-ink-scroll]', 'data-ink-tool')).toBe('select-text')
    await sleep(100)
    expect(tools).toEqual(['select-text'])
    expect(missingTools()).toEqual(['shape'])
    consoleGuard.clear()
  })

  it('a controlled tool the host keeps on a missing id is not applied again', async () => {
    const tools: string[] = []
    const props = {
      src: fixtureUrl('text-simple'),
      assets,
      tool: 'highlight',
      bare: true,
      onToolChange: (t: string) => tools.push(t),
    }
    const screen = await render(ToolSetHarness, props)
    await q('.ink-page canvas')
    await expect.poll(attr('[data-ink-scroll]', 'data-ink-tool')).toBe('select-text')
    // The host keeps passing the missing tool; a re-render does not apply it again.
    await screen.rerender({ ...props })
    await sleep(100)
    expect(attr('[data-ink-scroll]', 'data-ink-tool')()).toBe('select-text')
    expect(tools).toEqual(['select-text'])
    expect(missingTools()).toEqual(['highlight'])
    consoleGuard.clear()
  })

  it('a plugin tool works with no tools prop', async () => {
    await render(PluginHarness, { src: fixtureUrl('text-simple'), assets })
    await expect.poll(attr('[data-ink-root]', 'data-state')).toBe('ready')
    const stamp = '[data-ink-tool-button][data-tool="sandbox.stamp"]'
    const button = await q<HTMLButtonElement>(stamp)
    await expect
      .element(browserPage.getByRole('button', { name: 'Stamp', exact: true }))
      .toBeVisible()
    expect(button.disabled).toBe(false)
    expect(button.hasAttribute('aria-hidden')).toBe(false)
    await browserPage.elementLocator(button).click()
    await expect.poll(attr(stamp, 'aria-pressed')).toBe('true')
    await expect.poll(attr('[data-ink-scroll]', 'data-ink-tool')).toBe('sandbox.stamp')
    expect(missingTools()).toEqual([])
  })

  describe('plugins', () => {
    const PROBE = '[data-testid="probe"]'
    const click = async (selector: string) =>
      browserPage.elementLocator(await q(selector)).click()
    const hostCount = () =>
      document.querySelector('[data-testid="host-count"]')?.textContent

    // React: 'accept then undo restores both stores, uncontrolled'
    it('accept then undo restores both stores, uncontrolled', async () => {
      await render(PluginHarness, { src: fixtureUrl('text-simple'), assets })
      await expect.poll(attr('[data-ink-root]', 'data-state')).toBe('ready')
      await expect.poll(attr(PROBE, 'data-marks')).toBe('suggested')
      await click('button[data-command="sandbox.accept"]')
      await expect.poll(attr(PROBE, 'data-marks')).toBe('accepted')
      await expect.poll(attr(PROBE, 'data-annotations')).toBe('1')
      await click('[data-ink-undo]')
      await expect.poll(attr(PROBE, 'data-marks')).toBe('suggested')
      await expect.poll(attr(PROBE, 'data-annotations')).toBe('0')
      await click('[data-ink-redo]')
      await expect.poll(attr(PROBE, 'data-marks')).toBe('accepted')
      await expect.poll(attr(PROBE, 'data-annotations')).toBe('1')
    })

    // React: 'accept then undo restores both stores, controlled with history'
    it('accept then undo restores both stores, controlled with history', async () => {
      await render(PluginHarness, {
        src: fixtureUrl('text-simple'),
        assets,
        controlled: true,
        history: true,
      })
      await expect.poll(attr('[data-ink-root]', 'data-state')).toBe('ready')
      await click('button[data-command="sandbox.accept"]')
      await expect.poll(hostCount).toBe('1')
      await expect.poll(attr(PROBE, 'data-marks')).toBe('accepted')
      await expect.poll(attr(PROBE, 'data-can-undo')).toBe('true')
      await click('[data-ink-undo]')
      await expect.poll(hostCount).toBe('0')
      await expect.poll(attr(PROBE, 'data-marks')).toBe('suggested')
      await expect.poll(attr(PROBE, 'data-can-undo')).toBe('false')
      await click('[data-ink-redo]')
      await expect.poll(hostCount).toBe('1')
      await expect.poll(attr(PROBE, 'data-marks')).toBe('accepted')
    })

    // React: 'deleting a reacted annotation under a controlled host is one undo step'
    it('deleting a reacted annotation under a controlled host is one undo step', async () => {
      await render(PluginHarness, {
        src: fixtureUrl('text-simple'),
        assets,
        controlled: true,
        history: true,
      })
      await expect.poll(attr('[data-ink-root]', 'data-state')).toBe('ready')
      await click('button[data-command="sandbox.accept"]')
      await expect.poll(hostCount).toBe('1')
      await expect.poll(attr(PROBE, 'data-marks')).toBe('accepted')
      // The reaction puts the mark back in the delete's own step.
      await click('[data-testid="remove"]')
      await expect.poll(hostCount).toBe('0')
      await expect.poll(attr(PROBE, 'data-marks')).toBe('suggested')
      await click('[data-ink-undo]')
      await expect.poll(hostCount).toBe('1')
      await expect.poll(attr(PROBE, 'data-marks')).toBe('accepted')
      // One more undo takes back the accept: the delete was one step, not two.
      await click('[data-ink-undo]')
      await expect.poll(hostCount).toBe('0')
      await expect.poll(attr(PROBE, 'data-marks')).toBe('suggested')
      await expect.poll(attr(PROBE, 'data-can-undo')).toBe('false')
    })

    it('unmounting tears down the plugin layers before the plugins', async () => {
      const log: string[] = []
      const screen = await render(PluginHarness, {
        src: fixtureUrl('text-simple'),
        assets,
        log,
      })
      await expect.poll(attr('[data-ink-root]', 'data-state')).toBe('ready')
      await q('.ink-page[data-page="0"]')
      await screen.unmount()
      await expect.poll(() => log).toEqual(['layer destroyed', 'plugin cleaned up'])
    })
  })
})
