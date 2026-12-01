/*
 * What the viewer shows while its document has stopped reading (`doc.engineStopped`): a notice
 * over the pages with a button that starts it again (`doc.restartEngine()`), and the host told
 * once per stop. Editing is paused meanwhile: see `editingPaused` in `editing-paused.ts`.
 */
import { InkError } from '../model/errors'

import type { MessageState } from './messages-state'
import type { InkDocument } from '../model/document'
import type { Readable } from '../model/readable'

/** How many times each document has stopped, and how many of those a host has been told of. */
const stopsByDoc = new WeakMap<InkDocument, { count: number; told: number }>()

/**
 * `doc`'s stop count, followed for the document's life from the first call, so a viewer
 * mounted again on a document that is still stopped does not tell the host a second time.
 */
function stopsOf(doc: InkDocument): { count: number; told: number } {
  let found = stopsByDoc.get(doc)
  if (!found) {
    const state = { count: doc.engineStopped.get() ? 1 : 0, told: 0 }
    doc.engineStopped.subscribe((stopped) => {
      if (stopped) state.count++
    })
    stopsByDoc.set(doc, state)
    found = state
  }
  return found
}

export interface EngineNoticeOptions {
  /** The scroll element: the notice goes just before it, over the top of the pages. */
  container: HTMLElement
  document: InkDocument
  messages: Readable<MessageState>
  /** Hears `EngineUnavailable` once each time the document stops. */
  onError?(error: InkError): void
  /**
   * Takes the pages out of use while the document is stopped (`true`), and gives them back once
   * it reads again (`false`). Called after the notice has looked where focus is and moved it, and
   * before it moves focus back, so focus is never read from inside pages that are already out of
   * use.
   */
  pause?(on: boolean): void
}

export interface EngineNotice {
  destroy(): void
}

/**
 * Shows `div[data-ink-engine-notice][role="alert"]` while the document is stopped, with
 * `viewer.engineStopped` and a `button[data-ink-engine-retry]` that calls `restartEngine()`.
 * While that runs the button is `aria-busy` and the words are `viewer.engineRestarting`; a
 * second press does nothing. A failed restart brings the first words back; a restart that works
 * removes the notice. Focus in the container when the notice shows moves to its button, and
 * focus on its button when it goes moves back to the container.
 */
export function createEngineNotice(opts: EngineNoticeOptions): EngineNotice {
  const { container, document: doc, messages } = opts
  const stops = stopsOf(doc)
  let notice:
    { root: HTMLElement; text: HTMLElement; button: HTMLButtonElement } | undefined
  let restarting = false
  let destroyed = false

  const relabel = (): void => {
    if (!notice) return
    const v = messages.get().messages.viewer
    const text = restarting ? v.engineRestarting : v.engineStopped
    if (notice.text.textContent !== text) notice.text.textContent = text
    if (notice.button.textContent !== v.engineRetry)
      notice.button.textContent = v.engineRetry
    notice.button.setAttribute('aria-busy', String(restarting))
    // Busy, but not `disabled`, so the button keeps focus.
    if (restarting) notice.button.setAttribute('aria-disabled', 'true')
    else notice.button.removeAttribute('aria-disabled')
  }

  const retry = (): void => {
    if (restarting || destroyed) return
    restarting = true
    relabel()
    // A failure leaves the document stopped and the notice up; a success has removed it.
    const done = (): void => {
      restarting = false
      if (!destroyed) relabel()
    }
    doc.restartEngine().then(done, done)
  }

  const show = (): void => {
    if (!notice) {
      const owner = container.ownerDocument
      const root = owner.createElement('div')
      root.className = 'ink-engine-notice'
      root.setAttribute('data-ink-engine-notice', '')
      root.setAttribute('role', 'alert')
      const text = owner.createElement('p')
      text.className = 'ink-engine-notice-text'
      const button = owner.createElement('button')
      button.type = 'button'
      button.className = 'ink-button'
      button.setAttribute('data-ink-engine-retry', '')
      button.addEventListener('click', retry)
      root.append(text, button)
      notice = { root, text, button }
      relabel()
      // Focus in the pages, which take no input now, moves to the button, the one thing to do.
      // Read before the pages are paused: focus inside them is lost once they are.
      const inPages = container.contains(owner.activeElement)
      container.before(root)
      if (inPages) button.focus({ preventScroll: true })
    }
    if (stops.told < stops.count) {
      stops.told = stops.count
      const error = new InkError(
        'EngineUnavailable',
        'The engine stopped and could not be started again: the document reads nothing until it is restarted'
      )
      // Heard from inside the reader's own work: what the host throws surfaces as an uncaught
      // error, and the reader goes on.
      try {
        opts.onError?.(error)
      } catch (thrown) {
        queueMicrotask(() => {
          throw thrown
        })
      }
    }
  }

  const hide = (): void => {
    if (!notice) return
    const held = notice.root.contains(container.ownerDocument.activeElement)
    notice.root.remove()
    notice = undefined
    if (held) container.focus({ preventScroll: true })
  }

  const follow = (stopped: boolean): void => {
    if (stopped) {
      show()
      opts.pause?.(true)
    } else {
      opts.pause?.(false)
      hide()
    }
  }
  const stopFollowing = doc.engineStopped.subscribe(follow)
  const stopWords = messages.subscribe(relabel)
  if (doc.engineStopped.get()) follow(true)

  return {
    destroy() {
      if (destroyed) return
      destroyed = true
      stopFollowing()
      stopWords()
      notice?.root.remove()
      notice = undefined
    },
  }
}
