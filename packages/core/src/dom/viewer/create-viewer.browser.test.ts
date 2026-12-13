import { browserAssets, fixtureUrl, type FixtureName } from '@inkbar/fixtures/urls'
import themeCss from '@inkbar/theme/theme.css?inline'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'

import { setEngineFactory } from '../../model/engine-factory'
import { InkError } from '../../model/errors'
import { writable, type Readable } from '../../model/readable'
import {
  createStorageSignatureStore,
  type SignatureTemplate,
} from '../../model/signatures'
import { createMemoryStorage } from '../../model/storage'
import { sandboxLoader } from '../../pdfjs/sandbox'
import { oneOfEach } from '../../test-support/annotations'
import { stoppableEngines } from '../../test-support/stoppable-engines'
import { definePlugin } from '../plugins/define'
import { redactionBusy } from '../redaction-actions'
import { createSidebar } from '../sidebar/sidebar'
import { mountContainer, settle, until } from '../test-utils'
import {
  allTools,
  freetextTool,
  highlightTool,
  noteTool,
  shapeTool,
  signatureTool,
} from '../tools'

import { createColorMenu } from './color-menu'
import {
  createApplyRedactionsButton,
  createBack,
  createCommandButton,
  createDownloadButton,
  createForward,
  createNextPage,
  createPageCount,
  createPageInput,
  createPrevPage,
  createPrintButton,
  createRedo,
  createToolbar,
  createToolbarSeparator,
  createToolButton,
  createUndo,
  createZoomIn,
  createZoomOut,
  createZoomSelect,
} from './controls'
import { createViewer, type CreateViewerOptions, type Viewer } from './create-viewer'
import { createHighlightMenu } from './highlight-menu'
import { createShapeMenu } from './shape-menu'
import { createSignatureDialog } from './signature-dialog'
import { createSignatureMenu } from './signature-menu'
import { createLineStyleMenu } from './style-menu'
import { createTextStyleMenu } from './text-style-menu'

import type { CoreEngine } from '../../engine-reader/types'
import type { AnnotationChange } from '../../model/annotations/store'
import type { Annotation } from '../../model/annotations/types'
import type { InkDocument } from '../../model/document'
import type { FieldsChange, FieldValues } from '../../model/form/types'
import type { RecordStore } from '../../model/records'
import type { Tool } from '../tools/controller'
import type { ViewerEngine } from '../viewer-engine'

// The theme is not loaded here: give the scroll element a height so pages mount and unmount.
beforeAll(() => {
  const style = document.createElement('style')
  style.textContent = '.ink-scroll { height: 500px; }'
  document.head.append(style)
})

let cleanup: (() => void)[] = []
afterEach(() => {
  cleanup.forEach((f) => f())
  cleanup = []
})

function make(
  name: FixtureName = 'annotated-notes-threaded',
  opts: Partial<CreateViewerOptions> = {}
) {
  const host = mountContainer(800, 600)
  const viewer = createViewer(host, {
    source: fixtureUrl(name),
    assets: browserAssets(),
    zoom: 1,
    ...opts,
  })
  cleanup.push(() => {
    viewer.destroy()
    host.remove()
  })
  return { host, viewer }
}

async function ready(
  viewer: Viewer
): Promise<{ doc: InkDocument; engine: ViewerEngine }> {
  await until(() => viewer.status.get().state === 'ready' && viewer.engine.get() !== null)
  return { doc: viewer.document.get()!, engine: viewer.engine.get()! }
}

/** Holds the page's fetches of URLs containing `pattern` until `release`. */
function gateFetch(pattern: string): { release(): void; restore(): void } {
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const original = window.fetch
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  window.fetch = async (input, init) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (url.includes(pattern)) await gate
    return original.call(window, input, init)
  }
  return {
    release,
    restore() {
      window.fetch = original
    },
  }
}

const threadPopover = (): HTMLElement | null =>
  document.querySelector<HTMLElement>('[data-ink-thread-popover]')
const isOpen = (el: HTMLElement | null): boolean => !!el && !el.hidden
const focused = (): Element | null => document.activeElement

function annotationEl(viewer: Viewer, id: string): HTMLElement | null {
  return viewer.element.querySelector<HTMLElement>(`[data-annotation="${id}"]`)
}

function key(el: Element, k: string): void {
  el.dispatchEvent(
    new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })
  )
}

/** Focuses an annotation and presses Enter on it: the overlay's keyboard activation. */
function activate(el: HTMLElement): void {
  el.focus()
  key(el, 'Enter')
}

function pointer(
  el: Element,
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  clientX: number,
  clientY: number
): void {
  el.dispatchEvent(
    new PointerEvent(type, {
      clientX,
      clientY,
      bubbles: true,
      pointerId: 1,
      button: 0,
      buttons: type === 'pointerup' ? 0 : 1,
      isPrimary: true,
    })
  )
}

async function rootNote(viewer: Viewer, doc: InkDocument): Promise<HTMLElement> {
  // The root and the standalone note: the root's two replies are not drawn on the page.
  await until(() => viewer.element.querySelectorAll('[data-annotation]').length === 2)
  const note = doc.annotations.list.get().find((a) => a.contents === 'Root note')!
  return annotationEl(viewer, note.id)!
}

describe('createViewer', () => {
  const sig: SignatureTemplate = {
    id: 'sig-1',
    kind: 'ink',
    inklist: [
      [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ],
    ],
    aspect: 3,
  }

  it('createViewer saves signatures through storage', async () => {
    const storage = createMemoryStorage()
    const { viewer } = make('text-simple', { storage })
    const { engine } = await ready(viewer)
    expect(engine.storage).toBe(storage)
    await engine.signatures.save(sig)
    expect(await storage.get('signatures')).toEqual([sig])
  })

  it('opens a document and renders the viewer and pages', async () => {
    const onReady = vi.fn()
    const { viewer } = make('annotated-notes-threaded', { onReady })
    expect(viewer.status.get().state).toBe('loading')
    expect(viewer.element.querySelector('.ink-status')?.textContent).toBe(
      'Loading document…'
    )
    const { doc } = await ready(viewer)
    expect(viewer.element.matches('[data-ink-root][data-state="ready"]')).toBe(true)
    expect(viewer.element.querySelector('.ink-viewport-root .ink-scroll')).not.toBeNull()
    expect(viewer.element.querySelector('[data-ink-toolbar]')).toBeNull()
    await until(
      () => viewer.element.querySelector('.ink-page[data-page="0"] canvas') !== null
    )
    expect(viewer.element.querySelector('.ink-status')).toBeNull()
    expect(doc.status.get().state).toBe('ready')
    expect(onReady).toHaveBeenCalledTimes(1)
    expect(onReady).toHaveBeenCalledWith(doc)
  })

  it("gives the file's annotations the lock state fileAnnotations asks for", async () => {
    const editable = make('other-c')
    const { doc: open } = await ready(editable.viewer)
    await open._liftSettled
    const fromFile = (d: typeof open) =>
      d.annotations.list.get().filter((a) => a.source === 'pdf')
    expect(fromFile(open)).toHaveLength(5)
    expect(fromFile(open).every((a) => a.locked === undefined)).toBe(true)
    const locked = make('other-c', { fileAnnotations: 'locked' })
    const { doc } = await ready(locked.viewer)
    await doc._liftSettled
    expect(fromFile(doc)).toHaveLength(5)
    for (const a of fromFile(doc))
      expect(a).toMatchObject({ locked: true, lockReason: 'host', textLocked: true })
  })

  it('shows the error state, then recovers on the next open', async () => {
    const onError = vi.fn()
    const onReady = vi.fn()
    const { viewer } = make('text-simple', {
      source: new Uint8Array([1, 2, 3]),
      onError,
      onReady,
    })
    await until(() => viewer.status.get().state === 'error')
    expect(viewer.element.dataset.state).toBe('error')
    const status = viewer.element.querySelector('.ink-status.ink-error')!
    expect(status.getAttribute('role')).toBe('alert')
    expect(status.querySelector('.ink-error-title')?.textContent).toBe(
      'This document could not be opened.'
    )
    const code = status.querySelector('code.ink-error-code')!
    expect(code.textContent).toBe('InvalidPdf')
    expect(code.getAttribute('title')).toBeTruthy()
    expect(onError).toHaveBeenCalledTimes(1)
    expect(onError.mock.calls[0]![0]).toMatchObject({ code: 'InvalidPdf' })
    expect(onReady).not.toHaveBeenCalled()

    viewer.open(fixtureUrl('text-simple'))
    await ready(viewer)
    expect(viewer.element.querySelector('.ink-error')).toBeNull()
    await until(() => viewer.element.querySelector('.ink-page[data-page="0"]') !== null)
    expect(onReady).toHaveBeenCalledTimes(1)
  })

  it("gives each opened document's engine a tool style bound to that document", async () => {
    const stale = {}
    // @ts-expect-error A tool style belongs to one document's store: not a viewer option.
    const options: Partial<CreateViewerOptions> = { toolStyle: stale }
    // An untyped caller's style is ignored rather than handed to every engine.
    const { viewer } = make('text-simple', options)
    const first = await ready(viewer)
    expect(first.engine.toolStyle).not.toBe(stale)
    viewer.open(fixtureUrl('annotated-notes-threaded'))
    await until(() => viewer.document.get() !== first.doc)
    const second = await ready(viewer)
    expect(second.engine.toolStyle).not.toBe(first.engine.toolStyle)
    const a = second.doc.annotations.add({
      type: 'square',
      page: 0,
      rect: { x: 10, y: 10, width: 40, height: 40 },
    })
    second.doc.annotations.select([a.id])
    second.engine.toolStyle.set({ width: 5 })
    expect(second.doc.annotations.get(a.id)).toMatchObject({ width: 5 })
  })

  it('shows the error state when openDocument itself rejects', async () => {
    const onError = vi.fn()
    const { viewer } = make('text-simple', {
      assets: undefined as unknown as CreateViewerOptions['assets'],
      onError,
    })
    await until(() => viewer.status.get().state === 'error')
    expect(viewer.element.querySelector('.ink-error-title')?.textContent).toBe(
      'This document could not be opened.'
    )
    expect(onError).toHaveBeenCalledTimes(1)
    expect(viewer.engine.get()).toBeNull()
  })

  it("opens an encrypted file with the password given to open, else the constructor's", async () => {
    const { viewer } = make('text-simple', { passwordPrompt: false })
    await ready(viewer)
    viewer.open(fixtureUrl('encrypted-aes'))
    await until(() => viewer.status.get().state === 'error')
    const status = viewer.status.get()
    expect(status.state === 'error' && status.error.code).toBe('PasswordRequired')

    viewer.open(fixtureUrl('encrypted-aes'), { password: 'inkbar' })
    const { doc } = await ready(viewer)
    expect(doc.pages).toHaveLength(1)
    await until(() => viewer.element.querySelector('.ink-page[data-page="0"]') !== null)

    // The constructor's password is the fallback when open passes none.
    const other = make('encrypted-aes', {
      password: 'inkbar',
      passwordPrompt: false,
    }).viewer
    await ready(other)
    other.open(fixtureUrl('encrypted-rc4'))
    const { doc: rc4 } = await ready(other)
    expect(rc4.pages).toHaveLength(1)
    // A password given to open replaces the constructor's for that load.
    other.open(fixtureUrl('encrypted-rc4'), { password: 'wrong' })
    await until(() => other.status.get().state === 'error')
    const wrong = other.status.get()
    expect(wrong.state === 'error' && wrong.error).toMatchObject({
      code: 'PasswordRequired',
      details: { passwordSupplied: true, incorrect: true },
    })
  })

  describe('locked files', () => {
    const dialog = (): HTMLElement | null =>
      document.querySelector<HTMLElement>('[data-ink-password-dialog]')
    const field = (): HTMLInputElement =>
      dialog()!.querySelector<HTMLInputElement>('.ink-password-input')!
    async function enter(password: string): Promise<void> {
      await userEvent.type(field(), password)
      await userEvent.keyboard('{Enter}')
    }
    const locked = (viewer: Viewer, incorrect: boolean) =>
      until(() => {
        const s = viewer.status.get()
        return s.state === 'locked' && s.incorrect === incorrect
      })

    it('a locked file prompts instead of erroring', async () => {
      const onError = vi.fn()
      const { viewer } = make('encrypted-aes', { onError })
      await locked(viewer, false)
      expect(viewer.status.get()).toEqual({ state: 'locked', incorrect: false })
      expect(viewer.element.dataset.state).toBe('locked')
      expect(
        viewer.element.querySelector<HTMLElement>('[data-ink-viewport-root]')!.dataset
          .state
      ).toBe('locked')
      expect(dialog()).not.toBeNull()
      expect(document.activeElement).toBe(field())
      expect(viewer.element.querySelector('.ink-error')).toBeNull()
      expect(onError).toHaveBeenCalledTimes(1)
      expect(onError.mock.calls[0]![0]).toMatchObject({ code: 'PasswordRequired' })
    })

    it('the right password opens it', async () => {
      const onReady = vi.fn()
      const { viewer } = make('encrypted-aes', { onReady })
      await locked(viewer, false)
      await enter('inkbar')
      await ready(viewer)
      expect(dialog()).toBeNull()
      expect(onReady).toHaveBeenCalledTimes(1)
      expect(viewer.element.querySelector('.ink-locked')).toBeNull()
    })

    it('a wrong password keeps the dialog open', async () => {
      const onError = vi.fn()
      const { viewer } = make('encrypted-aes', { onError })
      await locked(viewer, false)
      await enter('nope')
      await locked(viewer, true)
      expect(dialog()).not.toBeNull()
      expect(dialog()!.querySelector('.ink-password-error')?.textContent).toBe(
        'Incorrect password. Try again.'
      )
      expect(field().value).toBe('')
      expect(onError).toHaveBeenCalledTimes(2)

      // The prompt is not stuck pending: a second try goes through.
      await enter('inkbar')
      await ready(viewer)
      expect(dialog()).toBeNull()
    })

    it('cancel shows the locked panel and the button reopens', async () => {
      const { viewer } = make('encrypted-aes')
      await locked(viewer, false)
      await userEvent.keyboard('{Escape}')
      expect(dialog()).toBeNull()
      const panel = viewer.element.querySelector('.ink-locked')!
      expect(document.activeElement).toBe(panel.querySelector('[data-ink-unlock]'))
      expect(panel.getAttribute('role')).toBe('status')
      expect(panel.querySelector('.ink-locked-title')?.textContent).toBe(
        'This document is password protected.'
      )
      const unlock = panel.querySelector<HTMLButtonElement>('[data-ink-unlock]')!
      expect(unlock.textContent).toBe('Enter password')
      expect(viewer.status.get()).toEqual({ state: 'locked', incorrect: false })
      unlock.click()
      expect(dialog()).not.toBeNull()
      expect(document.activeElement).toBe(field())
    })

    it('a cancel during a wrong retry keeps the dialog closed', async () => {
      const { viewer } = make('encrypted-aes')
      await locked(viewer, false)
      await userEvent.type(field(), 'nope')
      // The retry's fetch is held until the reader has cancelled, however fast it would fail.
      const gate = gateFetch('encrypted-aes.pdf')
      try {
        dialog()!.querySelector('form')!.requestSubmit()
        expect(viewer.status.get().state).toBe('loading')
        await userEvent.keyboard('{Escape}')
        expect(dialog()).toBeNull()
      } finally {
        gate.release()
        gate.restore()
      }
      await locked(viewer, true)
      await settle()
      expect(dialog()).toBeNull()
      const unlock = viewer.element.querySelector<HTMLButtonElement>('[data-ink-unlock]')!
      expect(document.activeElement).toBe(unlock)
      unlock.click()
      // The prompt is not stuck pending: the next try goes through.
      await enter('inkbar')
      await ready(viewer)
      // The unlock button went with the panel: the document has focus.
      expect(document.activeElement).toBe(
        viewer.element.querySelector('[data-ink-scroll]')
      )
    })

    it('an onError that throws during a wrong retry leaves the prompt usable', async () => {
      const boom = new Error('host bug')
      let calls = 0
      const rejections: unknown[] = []
      const onRejection = (e: PromiseRejectionEvent): void => {
        rejections.push(e.reason)
        e.preventDefault()
      }
      window.addEventListener('unhandledrejection', onRejection)
      cleanup.push(() => window.removeEventListener('unhandledrejection', onRejection))
      const { viewer } = make('encrypted-aes', {
        onError: () => {
          if (calls++ > 0) throw boom
        },
      })
      await locked(viewer, false)
      await enter('nope')
      await locked(viewer, true)
      await settle()
      expect(rejections).toEqual([boom])
      expect(dialog()!.querySelector('.ink-password-error')?.textContent).toBe(
        'Incorrect password. Try again.'
      )
      const open = dialog()!.querySelector<HTMLButtonElement>('button[type="submit"]')!
      await userEvent.type(field(), 'inkbar')
      expect(open.disabled).toBe(false)
    })

    it('a wrong host password opens the prompt marked incorrect', async () => {
      const { viewer } = make('encrypted-aes', { password: 'nope' })
      await locked(viewer, true)
      expect(dialog()).not.toBeNull()
      expect(dialog()!.querySelector('.ink-password-error')?.textContent).toBe(
        'Incorrect password. Try again.'
      )
    })

    it("passwordPrompt false keeps today's error", async () => {
      const onError = vi.fn()
      const { viewer } = make('encrypted-aes', { passwordPrompt: false, onError })
      await until(() => viewer.status.get().state === 'error')
      const s = viewer.status.get()
      expect(s.state === 'error' && s.error.code).toBe('PasswordRequired')
      expect(viewer.element.querySelector('.ink-error')).not.toBeNull()
      expect(dialog()).toBeNull()
      expect(onError).toHaveBeenCalledTimes(1)
    })

    it('the typed password is not kept', async () => {
      const onError = vi.fn()
      const { viewer } = make('encrypted-aes', { onError })
      await locked(viewer, false)
      await enter('nope')
      await locked(viewer, true)
      await enter('inkbar')
      await ready(viewer)
      expect(JSON.stringify(viewer.status.get())).not.toContain('inkbar')
      for (const [error] of onError.mock.calls as [InkError][]) {
        expect(error.message).not.toContain('nope')
        expect(JSON.stringify(error.details)).not.toContain('nope')
      }
      expect(onError).toHaveBeenCalledTimes(2)
    })

    it('open() of another source closes the dialog', async () => {
      const { viewer } = make('encrypted-aes')
      await locked(viewer, false)
      await userEvent.type(field(), 'nope')
      viewer.open(fixtureUrl('text-simple'))
      await ready(viewer)
      expect(dialog()).toBeNull()
      expect(viewer.element.querySelector('.ink-locked')).toBeNull()
    })

    it('a new locked source prompts fresh', async () => {
      const { viewer } = make('encrypted-aes')
      await locked(viewer, false)
      await enter('nope')
      await locked(viewer, true)
      viewer.open(fixtureUrl('encrypted-rc4'))
      await locked(viewer, false)
      expect(dialog()).not.toBeNull()
      expect(dialog()!.querySelector('.ink-password-error')).toBeNull()
    })

    it('destroy removes the dialog', async () => {
      const { viewer } = make('encrypted-aes')
      await locked(viewer, false)
      viewer.destroy()
      expect(dialog()).toBeNull()
      expect(document.querySelector('[data-ink-dialog-overlay]')).toBeNull()
    })
  })

  it('lets the latest open win', async () => {
    const onReady = vi.fn()
    const { viewer } = make('text-simple', { onReady })
    viewer.open(fixtureUrl('annotated-notes-threaded'))
    const { doc } = await ready(viewer)
    await settle(300)
    expect(onReady).toHaveBeenCalledTimes(1)
    expect(onReady).toHaveBeenCalledWith(doc)
    expect(viewer.document.get()).toBe(doc)
    // text-simple has three pages, the notes fixture one.
    expect(doc.pages).toHaveLength(1)
    expect(viewer.element.querySelectorAll('.ink-page')).toHaveLength(1)
  })

  it('keeps tool options across documents', async () => {
    const { viewer } = make('text-simple', { tools: [shapeTool()] })
    const { engine: first } = await ready(viewer)
    first.tools.set('shape', { kind: 'ellipse' })
    viewer.open(fixtureUrl('annotated-notes-threaded'))
    const { engine } = await ready(viewer)
    expect(engine).not.toBe(first)
    expect(engine.tools.options('shape').get()).toMatchObject({ kind: 'ellipse' })
  })

  it('destroys the previous document when another opens', async () => {
    const { viewer } = make('text-simple')
    const { doc: first } = await ready(viewer)
    viewer.open(fixtureUrl('annotated-notes-threaded'))
    expect(viewer.engine.get()).toBeNull()
    await expect(first.text(0)).rejects.toMatchObject({ code: 'DocumentDestroyed' })
    const { doc } = await ready(viewer)
    expect(doc).not.toBe(first)
  })

  describe('toggles', () => {
    it('threads: false opens no thread popover', async () => {
      const { viewer } = make('annotated-notes-threaded', { threads: false })
      const { doc } = await ready(viewer)
      activate(await rootNote(viewer, doc))
      await settle()
      expect(threadPopover()).toBeNull()
    })
  })

  describe('extension points', () => {
    it('exposes the activated annotation and lets the host clear it', async () => {
      const { viewer } = make()
      const { doc } = await ready(viewer)
      expect(viewer.activated.get()).toBeNull()
      const note = await rootNote(viewer, doc)
      activate(note)
      expect(viewer.activated.get()).toBe(note.dataset.annotation)
      expect(isOpen(threadPopover())).toBe(true)
      viewer.setActivated(null)
      expect(viewer.activated.get()).toBeNull()
      expect(isOpen(threadPopover())).toBe(false)
    })

    it('activates by id without calling onActivate, and ignores unknown ids', async () => {
      const onActivate = vi.fn()
      const { viewer } = make('annotated-notes-threaded', { onActivate })
      const { doc } = await ready(viewer)
      const note = await rootNote(viewer, doc)
      const id = note.dataset.annotation!
      viewer.setActivated(id)
      expect(viewer.activated.get()).toBe(id)
      viewer.setActivated('no-such-annotation')
      expect(viewer.activated.get()).toBe(id)
      viewer.setActivated(null)
      expect(viewer.activated.get()).toBeNull()
      expect(onActivate).not.toHaveBeenCalled()
    })

    it('passes decorateAnnotation to every page', async () => {
      const { viewer } = make('text-simple', {
        decorateAnnotation: (a) =>
          a.page === 1 ? { data: { 'my-flag': 'on' } } : undefined,
      })
      const { doc } = await ready(viewer)
      const a = doc.annotations.add({
        type: 'square',
        page: 1,
        rect: { x: 72, y: 600, width: 50, height: 20 },
      })
      const scroll = viewer.element.querySelector<HTMLElement>('.ink-scroll')!
      scroll.scrollTop = scroll.scrollHeight
      await until(() => annotationEl(viewer, a.id) !== null)
      expect(annotationEl(viewer, a.id)!.dataset.myFlag).toBe('on')
    })

    it('writes the title from decorateAnnotation with a plugin registered', async () => {
      const plugin = definePlugin({
        id: 'tint',
        setup(ctx) {
          ctx.decorate(() => ({ classes: ['tinted'] }))
        },
      })
      const { viewer } = make('text-simple', {
        plugins: [plugin],
        decorateAnnotation: () => ({
          title: 'Made by a reviewer',
          description: 'Needs review',
        }),
      })
      const { doc } = await ready(viewer)
      const a = doc.annotations.add({
        type: 'square',
        page: 0,
        rect: { x: 72, y: 600, width: 50, height: 20 },
      })
      await until(() => annotationEl(viewer, a.id) !== null)
      const el = annotationEl(viewer, a.id)!
      expect(el.title).toBe('Made by a reviewer')
      expect(el.getAttribute('aria-description')).toBe('Needs review')
      expect(el.classList.contains('tinted')).toBe(true)
    })
  })

  describe('controls', () => {
    it('roves between buttons; the select and the page input are their own Tab stops', async () => {
      const { viewer } = make('text-simple', { tools: allTools() })
      const { tools, status } = bars(viewer)
      // Disabled until a document is ready.
      expect([...status.querySelectorAll('button')].every((b) => b.disabled)).toBe(true)
      await ready(viewer)
      expect(tools.getAttribute('role')).toBe('toolbar')
      expect(tools.getAttribute('aria-label')).toBe('Document tools')
      expect(tools.getAttribute('aria-orientation')).toBe('horizontal')
      const buttons = [...tools.querySelectorAll<HTMLElement>('button')]
      expect(buttons).toHaveLength(5)
      expect(buttons.filter((c) => c.tabIndex === 0)).toHaveLength(1)
      expect(status.getAttribute('aria-label')).toBe('Page and zoom')
      // On the first page, Previous page is disabled and leaves the rotation.
      const statusButtons = [...status.querySelectorAll<HTMLButtonElement>('button')]
      expect(statusButtons.map((b) => b.getAttribute('aria-label'))).toEqual([
        'Previous page',
        'Next page',
        'Zoom out',
        'Zoom in',
      ])
      expect(statusButtons[0]!.disabled).toBe(true)
      const select = status.querySelector<HTMLSelectElement>('.ink-zoom-select')!
      const input = status.querySelector<HTMLInputElement>('[data-ink-page-input]')!
      expect(select.tabIndex).toBe(0)
      expect(input.tabIndex).toBe(0)

      // Tab from before the viewer: the tools once, the document, then the status bar's
      // buttons once, the page input and the select in document order.
      const before = document.createElement('button')
      before.textContent = 'before'
      viewer.element.before(before)
      cleanup.push(() => before.remove())
      before.focus()
      await userEvent.tab()
      expect(focused()).toBe(buttons[0])
      await userEvent.tab()
      expect(focused()?.matches('[data-ink-scroll]')).toBe(true)
      await userEvent.tab()
      expect(focused()).toBe(input)
      await userEvent.tab()
      expect(focused()).toBe(statusButtons[1])
      await userEvent.tab()
      expect(focused()).toBe(select)
      await userEvent.tab()
      expect(status.contains(focused())).toBe(false)

      buttons[0]!.focus()
      await userEvent.keyboard('{ArrowRight}')
      expect(focused()).toBe(buttons[1])
      expect(buttons[1]!.tabIndex).toBe(0)
      expect(buttons.filter((c) => c.tabIndex === 0)).toHaveLength(1)
      await userEvent.keyboard('{ArrowLeft}')
      await userEvent.keyboard('{ArrowLeft}')
      expect(focused()).toBe(buttons[4])
      await userEvent.keyboard('{ArrowRight}')
      expect(focused()).toBe(buttons[0])
      await userEvent.keyboard('{End}')
      expect(focused()).toBe(buttons[4])
      await userEvent.keyboard('{Home}')
      expect(focused()).toBe(buttons[0])
      // Zoom out to zoom in skips the select between them.
      statusButtons[2]!.focus()
      await userEvent.keyboard('{ArrowRight}')
      expect(focused()).toBe(statusButtons[3])
      // The select keeps its keys.
      select.focus()
      await userEvent.keyboard('{ArrowRight}')
      expect(focused()).toBe(select)
    })

    it("keeps a host field's own tabindex", async () => {
      const { viewer } = make('text-simple', { tools: allTools() })
      const { tools } = bars(viewer)
      await ready(viewer)
      const skipped = document.createElement('input')
      skipped.setAttribute('aria-label', 'Skipped')
      skipped.tabIndex = -1
      const plain = document.createElement('textarea')
      plain.setAttribute('aria-label', 'Plain')
      tools.append(skipped, plain)
      await settle()
      // A button added afterwards makes the toolbar sync its Tab stops again.
      tools.append(document.createElement('button'))
      await settle()
      expect(skipped.tabIndex).toBe(-1)
      expect(plain.tabIndex).toBe(0)
    })

    it('roves to buttons a host adds and leaves a host text input its keys', async () => {
      const { viewer } = make('text-simple', { tools: allTools() })
      const { tools } = bars(viewer)
      await ready(viewer)
      const extra = document.createElement('button')
      extra.textContent = 'Extra'
      const field = document.createElement('input')
      field.type = 'text'
      field.setAttribute('aria-label', 'Search')
      field.value = 'abc'
      tools.append(extra, field)
      await settle()
      expect(extra.tabIndex).toBe(-1)
      expect(field.tabIndex).toBe(0)
      tools.querySelector<HTMLElement>('[data-tool="note"]')!.focus()
      await userEvent.keyboard('{ArrowRight}')
      expect(focused()).toBe(extra)

      field.focus()
      field.setSelectionRange(3, 3)
      await userEvent.keyboard('{ArrowLeft}')
      expect(focused()).toBe(field)
      expect(field.selectionStart).toBe(2)
      await userEvent.keyboard('{Home}')
      expect(focused()).toBe(field)
      expect(field.selectionStart).toBe(0)
    })

    it('the text tool button is named Text box, shows its icon and picks the text box tool', async () => {
      const { viewer } = make('text-simple', { tools: allTools() })
      const { tools: t } = bars(viewer)
      const text = createToolButton(viewer, 'freetext')
      t.append(text)
      const { engine } = await ready(viewer)
      expect(text.getAttribute('aria-label')).toBe('Text box')
      expect(text.querySelector('svg.ink-icon')).not.toBeNull()
      text.click()
      expect(text.getAttribute('aria-pressed')).toBe('true')
      expect(engine.tools.active.get()).toBe('freetext')
    })

    it("a tool button takes the tool's own label and icon", async () => {
      const { viewer } = make('text-simple', { tools: allTools() })
      const { tools: t } = bars(viewer)
      const shape = createToolButton(viewer, 'shape')
      t.append(shape)
      await ready(viewer)
      expect(shape.getAttribute('aria-label')).toBe('Shape')
      expect(shape.querySelector('svg')).not.toBeNull()
    })

    it('the sketch tool button is named Sketch, shows its icon and picks the sketch tool', async () => {
      const { viewer } = make('text-simple', { tools: allTools() })
      const { tools: t } = bars(viewer)
      const sketch = createToolButton(viewer, 'sketch')
      t.append(sketch)
      const { engine } = await ready(viewer)
      expect(sketch.getAttribute('aria-label')).toBe('Sketch')
      expect(sketch.querySelector('svg.ink-icon')).not.toBeNull()
      sketch.click()
      expect(sketch.getAttribute('aria-pressed')).toBe('true')
      expect(engine.tools.active.get()).toBe('sketch')
    })

    it('the draw tool button is named Draw, shows its icon and picks the draw tool', async () => {
      const { viewer } = make('text-simple', { tools: allTools() })
      const { tools: t } = bars(viewer)
      const draw = createToolButton(viewer, 'draw')
      t.append(draw)
      const { engine } = await ready(viewer)
      expect(draw.getAttribute('aria-label')).toBe('Draw')
      expect(draw.querySelector('svg.ink-icon')).not.toBeNull()
      draw.click()
      expect(draw.getAttribute('aria-pressed')).toBe('true')
      expect(engine.tools.active.get()).toBe('draw')
    })

    it('drives the tools, zoom and page', async () => {
      const { viewer } = make('text-simple', { tools: allTools() })
      const { tools: t, status: s } = bars(viewer)
      const { engine } = await ready(viewer)
      const highlight = t.querySelector<HTMLButtonElement>('[data-tool="highlight"]')!
      expect(highlight.getAttribute('aria-label')).toBe('Highlight')
      // The icon is decoration; the label names the button.
      expect(highlight.querySelector('svg.ink-icon')?.getAttribute('aria-hidden')).toBe(
        'true'
      )
      highlight.click()
      expect(highlight.getAttribute('aria-pressed')).toBe('true')
      expect(highlight.dataset.state).toBe('on')
      expect(engine.tools.active.get()).toBe('highlight')
      expect(
        t.querySelector('[data-tool="select-text"]')!.getAttribute('aria-pressed')
      ).toBe('false')

      const select = s.querySelector<HTMLSelectElement>('.ink-zoom-select')!
      expect(select.value).toBe('1')
      select.value = '2'
      select.dispatchEvent(new Event('change'))
      expect(engine.viewport.zoom.get()).toBe(2)
      s.querySelector<HTMLButtonElement>('[data-ink-zoom-out]')!.click()
      expect(engine.viewport.zoom.get()).toBeCloseTo(1.6)
      expect(select.value).toBe('custom')
      expect(select.selectedOptions[0]!.textContent).toBe('160%')
      // In order among the levels.
      expect(select.selectedOptions[0]!.previousElementSibling!.textContent).toBe('150%')

      expect(s.querySelector('[data-ink-page-count]')!.textContent).toBe('of 3')
      const input = s.querySelector<HTMLInputElement>('[data-ink-page-input]')!
      expect(input.value).toBe('1')
      input.value = '3'
      input.dispatchEvent(new Event('change'))
      await until(() => engine.viewport.currentPage.get() === 2)
      input.value = '9'
      input.dispatchEvent(new Event('change'))
      expect(input.value).toBe('3')

      const prev = s.querySelector<HTMLButtonElement>('[data-ink-prev-page]')!
      const next = s.querySelector<HTMLButtonElement>('[data-ink-next-page]')!
      expect(next.disabled).toBe(true)
      prev.click()
      await until(() => engine.viewport.currentPage.get() === 1)
      expect(prev.disabled).toBe(false)
      expect(next.disabled).toBe(false)
      next.click()
      await until(() => engine.viewport.currentPage.get() === 2)
    })

    it('undo and redo follow the history; the separator divides the toolbar', async () => {
      const { viewer } = make('text-simple')
      const bar = createToolbar()
      const separator = createToolbarSeparator()
      const undo = createUndo(viewer)
      const redo = createRedo(viewer)
      bar.append(createToolButton(viewer, 'select'), separator, undo, redo)
      viewer.element.prepend(bar)
      expect(separator.getAttribute('role')).toBe('separator')
      expect(separator.getAttribute('aria-orientation')).toBe('vertical')
      expect(undo.getAttribute('aria-label')).toBe('Undo')
      expect(undo.disabled).toBe(true)
      const { doc } = await ready(viewer)
      expect(undo.disabled).toBe(true)
      expect(redo.disabled).toBe(true)
      doc.annotations.add({
        type: 'text',
        page: 0,
        rect: { x: 0, y: 0, width: 20, height: 20 },
      })
      expect(undo.disabled).toBe(false)
      undo.click()
      expect(doc.annotations.list.get()).toHaveLength(0)
      expect(undo.disabled).toBe(true)
      expect(redo.disabled).toBe(false)
      redo.click()
      expect(doc.annotations.list.get()).toHaveLength(1)
      expect(redo.disabled).toBe(true)
    })

    it('follows the new viewport after a rebuild and disables while nothing is open', async () => {
      const { viewer } = make('text-simple', { tools: allTools() })
      const { status: s } = bars(viewer)
      const { engine } = await ready(viewer)
      const before = viewer.viewport.get()
      engine.rebuild({ gap: 24 })
      expect(viewer.viewport.get()).not.toBe(before)
      s.querySelector<HTMLButtonElement>('[data-ink-zoom-in]')!.click()
      expect(viewer.viewport.get()!.zoom.get()).toBe(1.25)
      expect(s.querySelector<HTMLSelectElement>('.ink-zoom-select')!.value).toBe('1.25')

      viewer.open(fixtureUrl('text-simple'))
      expect(viewer.viewport.get()).toBeNull()
      expect([...s.querySelectorAll('button')].every((b) => b.disabled)).toBe(true)
      expect(s.querySelector('[data-ink-page-count]')!.textContent).toBe('')
      await ready(viewer)
      expect(s.querySelector('[data-ink-page-count]')!.textContent).toBe('of 3')
    })
  })

  describe('line style menu', () => {
    const lineAt = (y: number, width: number) =>
      ({
        type: 'line',
        page: 0,
        start: { x: 50, y },
        end: { x: 150, y },
        width,
      }) as const
    const menu = (): HTMLElement | null =>
      document.querySelector<HTMLElement>('[data-ink-menu="line-style"][role="menu"]')
    const item = (name: string): HTMLButtonElement =>
      [...menu()!.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')].find(
        (b) => b.textContent?.trim() === name
      )!

    it('line style menu sets width on the selected line', async () => {
      const { viewer } = make('text-simple')
      const trigger = createLineStyleMenu(viewer)
      viewer.element.prepend(trigger)
      expect(trigger.getAttribute('aria-label')).toBe('Line style')
      expect(trigger.disabled).toBe(true)
      const { doc } = await ready(viewer)
      const line = doc.annotations.add(lineAt(700, 1))
      expect(trigger.disabled).toBe(true)
      doc.annotations.select([line.id])
      expect(trigger.disabled).toBe(false)
      trigger.click()
      expect(trigger.getAttribute('aria-expanded')).toBe('true')
      expect(item('1 pt').getAttribute('aria-checked')).toBe('true')
      item('4 pt').click()
      expect(doc.annotations.get(line.id)).toMatchObject({ width: 4 })
      expect(item('4 pt').getAttribute('aria-checked')).toBe('true')
      item('Dashed').click()
      item('Arrowhead at end').click()
      expect(doc.annotations.get(line.id)).toMatchObject({
        dashes: [3, 3],
        tail: 'OpenArrow',
        head: 'None',
      })
      item('Solid').click()
      expect(doc.annotations.get(line.id)).not.toHaveProperty('dashes', [3, 3])
    })

    it('an ending Inkbar does not draw shows as no arrowhead', async () => {
      const { viewer } = make('text-simple')
      const trigger = createLineStyleMenu(viewer)
      viewer.element.prepend(trigger)
      const { doc } = await ready(viewer)
      const line = doc.annotations.add({
        ...lineAt(700, 1),
        head: 'Foo_1',
        tail: 'Square',
      })
      doc.annotations.select([line.id])
      trigger.click()
      expect(item('Arrowhead at end').getAttribute('aria-checked')).toBe('true')
      expect(item('Arrowheads at both ends').getAttribute('aria-checked')).toBe('false')
    })

    it('arrowheads section is disabled for a selected square', async () => {
      const { viewer } = make('text-simple')
      const trigger = createLineStyleMenu(viewer)
      viewer.element.prepend(trigger)
      const { doc } = await ready(viewer)
      const sq = doc.annotations.add({
        type: 'square',
        page: 0,
        rect: { x: 50, y: 500, width: 100, height: 60 },
      })
      doc.annotations.select([sq.id])
      trigger.click()
      const arrows = menu()!.querySelector('[aria-label="Arrowheads"]')!
      expect(arrows.getAttribute('aria-disabled')).toBe('true')
      expect(item('Arrowhead at end').disabled).toBe(true)
      expect(item('2 pt').disabled).toBe(false)
      expect(item('Dashed').disabled).toBe(false)
    })

    it('shows mixed for two lines with different widths', async () => {
      const { viewer } = make('text-simple')
      const trigger = createLineStyleMenu(viewer)
      viewer.element.prepend(trigger)
      const { doc } = await ready(viewer)
      const a = doc.annotations.add(lineAt(700, 1))
      const b = doc.annotations.add(lineAt(650, 3))
      doc.annotations.select([a.id, b.id])
      expect(trigger.hasAttribute('data-mixed')).toBe(true)
      trigger.click()
      const weights = menu()!.querySelector('[aria-label="Weight"]')!
      expect(weights.querySelectorAll('[aria-checked="true"]')).toHaveLength(0)
      expect(weights.querySelectorAll('.ink-select-indicator')).toHaveLength(0)
      item('2 pt').click()
      expect(trigger.hasAttribute('data-mixed')).toBe(false)
    })

    it('ArrowDown on the trigger opens the menu on the first enabled item', async () => {
      const { viewer } = make('text-simple')
      const trigger = createLineStyleMenu(viewer)
      viewer.element.prepend(trigger)
      const { doc } = await ready(viewer)
      doc.annotations.select([doc.annotations.add(lineAt(700, 3)).id])
      trigger.focus()
      key(trigger, 'ArrowDown')
      expect(menu()).not.toBeNull()
      expect(focused()).toBe(item('0.5 pt'))
    })

    it('closes when the selection clears and the control disables', async () => {
      const { viewer } = make('text-simple')
      const trigger = createLineStyleMenu(viewer)
      viewer.element.prepend(trigger)
      const { doc } = await ready(viewer)
      doc.annotations.select([doc.annotations.add(lineAt(700, 3)).id])
      trigger.click()
      expect(menu()).not.toBeNull()
      doc.annotations.select([])
      expect(trigger.disabled).toBe(true)
      expect(menu()).toBeNull()
      expect(trigger.getAttribute('aria-expanded')).toBe('false')
    })

    it('dismisses on an outside press', async () => {
      const { viewer } = make('text-simple')
      const trigger = createLineStyleMenu(viewer)
      viewer.element.prepend(trigger)
      const { doc } = await ready(viewer)
      doc.annotations.select([doc.annotations.add(lineAt(700, 3)).id])
      trigger.click()
      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
      expect(menu()).toBeNull()
    })

    it('moves with the arrow keys, and Escape closes and returns focus', async () => {
      const { viewer } = make('text-simple')
      const trigger = createLineStyleMenu(viewer)
      viewer.element.prepend(trigger)
      const { doc } = await ready(viewer)
      doc.annotations.select([doc.annotations.add(lineAt(700, 3)).id])
      trigger.focus()
      trigger.click()
      expect(focused()).toBe(item('3 pt'))
      key(focused()!, 'ArrowDown')
      expect(focused()).toBe(item('4 pt'))
      key(focused()!, 'Home')
      expect(focused()).toBe(item('0.5 pt'))
      key(focused()!, 'Escape')
      expect(menu()).toBeNull()
      expect(focused()).toBe(trigger)
      expect(trigger.getAttribute('aria-expanded')).toBe('false')
    })
  })

  describe('colour menus', () => {
    const square = {
      type: 'square',
      page: 0,
      rect: { x: 50, y: 500, width: 100, height: 60 },
    } as const
    const menu = (): HTMLElement | null =>
      document.querySelector<HTMLElement>('[data-ink-menu^="color"][role="menu"]')
    const item = (name: string): HTMLButtonElement =>
      [...menu()!.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]')].find(
        (b) => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === name
      )!

    it('border menu sets color on a selected square', async () => {
      const { viewer } = make('text-simple')
      const trigger = createColorMenu(viewer, { property: 'border' })
      viewer.element.prepend(trigger)
      expect(trigger.getAttribute('aria-label')).toBe('Border colour')
      expect(trigger.disabled).toBe(true)
      const { doc } = await ready(viewer)
      const sq = doc.annotations.add({ ...square, color: '#FF3B30' })
      doc.annotations.select([sq.id])
      expect(trigger.disabled).toBe(false)
      trigger.click()
      expect(menu()!.getAttribute('aria-label')).toBe('Border colour')
      expect(item('#FF3B30').getAttribute('aria-checked')).toBe('true')
      expect(
        menu()!.querySelector('[aria-label="No fill"], [data-key="no-fill"]')
      ).toBeNull()
      item('#007AFF').click()
      expect(doc.annotations.get(sq.id)).toMatchObject({ color: '#007AFF' })
      expect(item('#007AFF').getAttribute('aria-checked')).toBe('true')
      expect(trigger.querySelector('[data-ink-swatch]')!.getAttribute('data-color')).toBe(
        '#007AFF'
      )
    })

    it('fill menu has No fill and it clears interiorColor', async () => {
      const { viewer } = make('text-simple')
      const trigger = createColorMenu(viewer, { property: 'fill' })
      viewer.element.prepend(trigger)
      const { doc } = await ready(viewer)
      const sq = doc.annotations.add({ ...square, interiorColor: '#34C759' })
      doc.annotations.select([sq.id])
      trigger.click()
      expect(item('#34C759').getAttribute('aria-checked')).toBe('true')
      item('No fill').click()
      expect(
        (doc.annotations.get(sq.id) as { interiorColor?: string }).interiorColor
      ).toBeUndefined()
      expect(item('No fill').getAttribute('aria-checked')).toBe('true')
      expect(trigger.querySelector('[data-ink-swatch]')!.getAttribute('data-kind')).toBe(
        'none'
      )
    })

    const picker = (): HTMLInputElement =>
      document.querySelector<HTMLInputElement>('input[data-ink-color-input="border"]')!

    it('Custom opens a native color input and applies its value', async () => {
      const { viewer } = make('text-simple')
      const trigger = createColorMenu(viewer, { property: 'border' })
      viewer.element.prepend(trigger)
      const { doc } = await ready(viewer)
      const sq = doc.annotations.add(square)
      doc.annotations.select([sq.id])
      trigger.click()
      let opened = 0
      document.addEventListener('click', (e) => {
        if ((e.target as Element).matches?.('input[type="color"]')) opened++
      })
      item('Custom…').click()
      const input = picker()
      expect(opened).toBe(1)
      expect(input.getAttribute('aria-label')).toBe('Custom colour')
      input.value = '#123abc'
      input.dispatchEvent(new Event('change', { bubbles: true }))
      expect(doc.annotations.get(sq.id)).toMatchObject({ color: '#123ABC' })
    })

    it('Custom: the input survives the menu closing while the picker is open', async () => {
      const { viewer } = make('text-simple')
      const trigger = createColorMenu(viewer, { property: 'border' })
      viewer.element.prepend(trigger)
      const { doc } = await ready(viewer)
      const sq = doc.annotations.add(square)
      doc.annotations.select([sq.id])
      trigger.click()
      item('Custom…').click()
      const input = picker()
      key(focused() ?? input, 'Escape')
      expect(menu()).toBeNull()
      expect(input.isConnected).toBe(true)
      input.value = '#abcdef'
      input.dispatchEvent(new Event('change', { bubbles: true }))
      expect(doc.annotations.get(sq.id)).toMatchObject({ color: '#ABCDEF' })
    })

    it('a mixed selection shows a mixed trigger', async () => {
      const { viewer } = make('text-simple')
      const trigger = createColorMenu(viewer, { property: 'border' })
      viewer.element.prepend(trigger)
      const { doc } = await ready(viewer)
      const a = doc.annotations.add({ ...square, color: '#FF3B30' })
      const b = doc.annotations.add({ ...square, color: '#007AFF' })
      doc.annotations.select([a.id, b.id])
      expect(trigger.hasAttribute('data-mixed')).toBe(true)
      expect(trigger.querySelector('[data-ink-swatch]')!.getAttribute('data-kind')).toBe(
        'mixed'
      )
    })

    it('fill menu is disabled when only a line is selected', async () => {
      const { viewer } = make('text-simple')
      const border = createColorMenu(viewer, { property: 'border' })
      const fill = createColorMenu(viewer, { property: 'fill' })
      viewer.element.prepend(border, fill)
      const { doc } = await ready(viewer)
      const line = doc.annotations.add({
        type: 'line',
        page: 0,
        start: { x: 50, y: 700 },
        end: { x: 150, y: 700 },
      })
      doc.annotations.select([line.id])
      expect(border.disabled).toBe(false)
      expect(fill.disabled).toBe(true)
    })

    it('keyboard: arrows move between swatches, Enter applies, Escape returns focus', async () => {
      const { viewer } = make('text-simple')
      const trigger = createColorMenu(viewer, { property: 'fill' })
      viewer.element.prepend(trigger)
      const { doc } = await ready(viewer)
      const sq = doc.annotations.add(square)
      doc.annotations.select([sq.id])
      trigger.focus()
      key(trigger, 'ArrowDown')
      expect(focused()).toBe(item('No fill'))
      key(focused()!, 'ArrowDown')
      expect(focused()).toBe(item('#FF3B30'))
      key(focused()!, 'ArrowRight')
      expect(focused()).toBe(item('#FF9500'))
      key(focused()!, 'ArrowDown')
      // One row down is the greys.
      expect(focused()).toBe(item('#E8E8E8'))
      key(focused()!, 'ArrowLeft')
      expect(focused()).toBe(item('#FFFFFF'))
      key(focused()!, 'ArrowUp')
      expect(focused()).toBe(item('#FF3B30'))
      key(focused()!, 'ArrowUp')
      expect(focused()).toBe(item('No fill'))
      key(focused()!, 'ArrowDown')
      await userEvent.keyboard('{Enter}')
      expect(doc.annotations.get(sq.id)).toMatchObject({ interiorColor: '#FF3B30' })
      key(focused()!, 'Escape')
      expect(menu()).toBeNull()
      expect(focused()).toBe(trigger)
    })
  })

  describe('text style menu', () => {
    const box = {
      type: 'freetext',
      page: 0,
      rect: { x: 50, y: 500, width: 200, height: 40 },
      contents: 'Hello',
      defaultStyle: {
        fontFamily: 'Helvetica',
        fontSize: 12,
        color: '#000000',
        textAlign: 'left',
      },
    } as const
    const panel = (): HTMLElement | null =>
      document.querySelector<HTMLElement>('[data-ink-menu="text-style"]')
    const byLabel = <T extends HTMLElement>(label: string): T =>
      panel()!.querySelector<T>(`[aria-label="${label}"]`)!
    const setup = async () => {
      const { viewer } = make('text-simple', { tools: [freetextTool()] })
      const trigger = createTextStyleMenu(viewer)
      viewer.element.prepend(trigger)
      const { doc, engine } = await ready(viewer)
      return { viewer, trigger, doc, engine }
    }

    it('bold toggle sets defaultStyle.fontWeight on the selected text box', async () => {
      const { trigger, doc } = await setup()
      expect(trigger.getAttribute('aria-label')).toBe('Text style')
      expect(trigger.disabled).toBe(true)
      const tb = doc.annotations.add(box)
      doc.annotations.select([tb.id])
      expect(trigger.disabled).toBe(false)
      trigger.click()
      expect(panel()!.getAttribute('role')).toBe('dialog')
      expect(panel()!.getAttribute('aria-label')).toBe('Text style')
      const bold = byLabel('Bold')
      expect(bold.getAttribute('aria-pressed')).toBe('false')
      bold.click()
      expect(bold.getAttribute('aria-pressed')).toBe('true')
      expect(doc.annotations.get(tb.id)).toMatchObject({
        defaultStyle: { fontWeight: 'bold' },
      })
      bold.click()
      expect(
        (doc.annotations.get(tb.id) as { defaultStyle: object }).defaultStyle
      ).not.toHaveProperty('fontWeight')
      byLabel('Align centre').click()
      const font = byLabel<HTMLSelectElement>('Font')
      font.value = 'Times'
      font.dispatchEvent(new Event('change', { bubbles: true }))
      expect(doc.annotations.get(tb.id)).toMatchObject({
        defaultStyle: { textAlign: 'center', fontFamily: 'Times' },
      })
      expect(byLabel('Align centre').getAttribute('aria-checked')).toBe('true')
    })

    it('size stepper clamps to 1..144', async () => {
      const { trigger, doc } = await setup()
      const tb = doc.annotations.add(box)
      doc.annotations.select([tb.id])
      trigger.click()
      const size = byLabel<HTMLInputElement>('Font size')
      const fontSize = () =>
        (doc.annotations.get(tb.id) as { defaultStyle: { fontSize: number } })
          .defaultStyle.fontSize
      expect(size.value).toBe('12')
      size.value = '500'
      size.dispatchEvent(new Event('input', { bubbles: true }))
      key(size, 'Enter')
      expect(fontSize()).toBe(144)
      expect(size.value).toBe('144')
      byLabel('Increase font size').click()
      expect(size.value).toBe('144')
      size.value = '0'
      size.dispatchEvent(new Event('input', { bubbles: true }))
      key(size, 'Enter')
      expect(size.value).toBe('1')
      byLabel('Decrease font size').click()
      expect(size.value).toBe('1')
      byLabel('Increase font size').click()
      expect(fontSize()).toBe(2)
    })

    it('menu disabled with only a square selected and the select tool active', async () => {
      const { trigger, doc, engine } = await setup()
      engine.tools.set('select')
      const sq = doc.annotations.add({
        type: 'square',
        page: 0,
        rect: { x: 50, y: 400, width: 100, height: 60 },
      })
      doc.annotations.select([sq.id])
      expect(trigger.disabled).toBe(true)
    })

    it('with the text tool active and nothing selected, changes become the text group default for the next box', async () => {
      const { trigger, engine } = await setup()
      engine.tools.set('freetext')
      expect(trigger.disabled).toBe(false)
      trigger.click()
      byLabel('Italic').click()
      byLabel('Align right').click()
      expect(engine.toolStyle.get('text')).toMatchObject({
        fontStyle: 'italic',
        textAlign: 'right',
      })
    })

    it('nests the text colour menu, and Escape closes it first, then the panel', async () => {
      const { trigger, doc } = await setup()
      const tb = doc.annotations.add(box)
      doc.annotations.select([tb.id])
      trigger.focus()
      key(trigger, 'ArrowDown')
      expect(focused()).toBe(byLabel('Font'))
      const colour = byLabel<HTMLButtonElement>('Text colour')
      colour.click()
      const swatches = document.querySelector<HTMLElement>(
        '[data-ink-menu="color-textColor"]'
      )!
      swatches.querySelector<HTMLElement>('[aria-label="#FF3B30"]')!.click()
      expect(doc.annotations.get(tb.id)).toMatchObject({
        defaultStyle: { color: '#FF3B30' },
      })
      expect(panel()).not.toBeNull()
      key(focused()!, 'Escape')
      expect(document.querySelector('[data-ink-menu="color-textColor"]')).toBeNull()
      expect(panel()).not.toBeNull()
      expect(focused()).toBe(colour)
      key(focused()!, 'Escape')
      expect(panel()).toBeNull()
      expect(focused()).toBe(trigger)
    })

    const fontValues = (): string[] =>
      [...byLabel<HTMLSelectElement>('Font').options].map((o) => o.value)

    it('the font select offers the host fonts', async () => {
      const { viewer } = make('text-simple', { fonts: ['Georgia', 'Verdana'] })
      const trigger = createTextStyleMenu(viewer)
      viewer.element.prepend(trigger)
      const { doc } = await ready(viewer)
      const tb = doc.annotations.add(box)
      doc.annotations.select([tb.id])
      trigger.click()
      // The box uses Helvetica, which the host list lacks: it stays selectable.
      expect(fontValues()).toEqual(['Georgia', 'Verdana', 'Helvetica'])
      const font = byLabel<HTMLSelectElement>('Font')
      font.value = 'Verdana'
      font.dispatchEvent(new Event('change', { bubbles: true }))
      expect(doc.annotations.get(tb.id)).toMatchObject({
        defaultStyle: { fontFamily: 'Verdana' },
      })
    })

    it('falls back to the built-in fonts without a host list', async () => {
      const { trigger, doc } = await setup()
      const tb = doc.annotations.add(box)
      doc.annotations.select([tb.id])
      trigger.click()
      expect(fontValues()).toEqual(['Helvetica', 'Times', 'Courier'])
    })

    it('closes when the selection clears and the control disables', async () => {
      const { trigger, doc } = await setup()
      const tb = doc.annotations.add(box)
      doc.annotations.select([tb.id])
      trigger.click()
      expect(panel()).not.toBeNull()
      doc.annotations.select([])
      expect(trigger.disabled).toBe(true)
      expect(panel()).toBeNull()
    })
  })

  describe('highlight menu', () => {
    const panel = (): HTMLElement | null =>
      document.querySelector<HTMLElement>('[data-ink-menu="highlight"][role="menu"]')
    const item = (name: string): HTMLButtonElement =>
      [...panel()!.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')].find(
        (b) => b.textContent?.trim() === name
      )!
    const parts = (root: HTMLElement) => ({
      main: root.querySelector<HTMLButtonElement>('[data-ink-highlight-button]')!,
      chevron: root.querySelector<HTMLButtonElement>(
        '[data-ink-highlight-menu-trigger]'
      )!,
    })

    it('the main button activates the highlight tool with the current kind', async () => {
      const { viewer } = make('text-simple', { tools: [highlightTool()] })
      const root = createHighlightMenu(viewer)
      viewer.element.prepend(root)
      const { main, chevron } = parts(root)
      expect(main.disabled).toBe(true)
      expect(chevron.disabled).toBe(true)
      const { engine } = await ready(viewer)
      expect(main.getAttribute('aria-label')).toBe('Highlight')
      main.click()
      expect(engine.tools.active.get()).toBe('highlight')
      expect(main.getAttribute('aria-pressed')).toBe('true')
      expect(engine.tools.options('highlight').get()).toEqual({ kind: 'highlight' })
    })

    it('choosing underline activates highlight with kind underline', async () => {
      const { viewer } = make('text-simple', { tools: [highlightTool()] })
      const root = createHighlightMenu(viewer)
      viewer.element.prepend(root)
      const { main, chevron } = parts(root)
      const { engine } = await ready(viewer)
      chevron.click()
      expect(panel()!.getAttribute('aria-label')).toBe('Highlights')
      expect(
        [...panel()!.querySelectorAll('[role="menuitemradio"]')].map((b) =>
          b.textContent?.trim()
        )
      ).toEqual(['Highlight', 'Underline', 'Strikethrough', 'Squiggly underline'])
      expect(item('Highlight').getAttribute('aria-checked')).toBe('true')
      item('Underline').click()
      expect(engine.tools.active.get()).toBe('highlight')
      expect(engine.tools.options('highlight').get()).toEqual({ kind: 'underline' })
      expect(main.getAttribute('aria-label')).toBe('Underline')
      expect(panel()).toBeNull()
      expect(document.activeElement).toBe(chevron)
    })

    it("the colour row shows the chosen kind's default colour until a colour is picked", async () => {
      const { viewer } = make('text-simple', { tools: [highlightTool()] })
      const root = createHighlightMenu(viewer)
      viewer.element.prepend(root)
      const { chevron } = parts(root)
      const { doc } = await ready(viewer)
      const swatch = (): HTMLElement =>
        panel()!.querySelector<HTMLElement>('.ink-highlight-colour .ink-swatch')!
      chevron.click()
      expect(swatch().dataset.kind).toBe('color')
      expect(swatch().dataset.color).toBe(doc.annotations.defaults.color('highlight'))
      item('Underline').click()
      chevron.click()
      expect(swatch().dataset.color).toBe(doc.annotations.defaults.color('underline'))
    })

    it('the colour sets the markup group under any tool, and recolours selected markup', async () => {
      const { viewer } = make('text-simple', { tools: [highlightTool()] })
      const root = createHighlightMenu(viewer)
      viewer.element.prepend(root)
      const { chevron } = parts(root)
      const { doc, engine } = await ready(viewer)
      expect(engine.tools.active.get()).toBe('select-text')
      chevron.click()
      const colour = panel()!.querySelector<HTMLButtonElement>(
        '[data-ink-color-menu="border"]'
      )!
      expect(colour.getAttribute('aria-label')).toBe('Highlight colour')
      expect(colour.disabled).toBe(false)
      colour.click()
      const swatches = document.querySelector<HTMLElement>(
        '[data-ink-menu="color-border"][role="menu"]'
      )!
      // The nested menu keeps the highlight menu open.
      expect(panel()).not.toBeNull()
      swatches.querySelector<HTMLButtonElement>('.ink-swatch-item')!.click()
      const picked = engine.toolStyle.get('markup').border
      expect(picked).toMatch(/^#[0-9A-F]{6}$/)
      const p = (x: number, y: number) => ({ x, y })
      const hl = doc.annotations.add(
        engine.toolStyle.resolve('markup', {
          type: 'highlight' as const,
          page: 0,
          quads: [{ p1: p(72, 712), p2: p(200, 712), p3: p(72, 700), p4: p(200, 700) }],
        })
      )
      expect(hl.color).toBe(picked)
      doc.annotations.select([hl.id])
      engine.toolStyle.scoped('markup').set({ border: '#112233' })
      expect(doc.annotations.get(hl.id)?.color).toBe('#112233')
      await userEvent.keyboard('{Escape}')
      expect(panel()).not.toBeNull()
    })

    it('keyboard: ArrowDown opens on the first kind and moves on to the colour', async () => {
      const { viewer } = make('text-simple', { tools: [highlightTool()] })
      const root = createHighlightMenu(viewer)
      viewer.element.prepend(root)
      const { chevron } = parts(root)
      await ready(viewer)
      chevron.focus()
      key(chevron, 'ArrowDown')
      expect(document.activeElement).toBe(item('Highlight'))
      const press = (k: string) =>
        document.activeElement!.dispatchEvent(
          new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })
        )
      press('End')
      const colour = panel()!.querySelector('[data-ink-color-menu="border"]')
      expect(document.activeElement).toBe(colour)
      // ArrowDown moves on rather than opening the nested menu.
      press('ArrowDown')
      expect(document.activeElement).toBe(item('Highlight'))
      expect(document.querySelector('[data-ink-menu="color-border"]')).toBeNull()
      press('Escape')
      expect(panel()).toBeNull()
      expect(document.activeElement).toBe(chevron)
    })
  })

  describe('shape menu', () => {
    const panel = (): HTMLElement | null =>
      document.querySelector<HTMLElement>('[data-ink-menu="shape"][role="menu"]')
    const item = (name: string): HTMLButtonElement =>
      [...panel()!.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')].find(
        (b) => b.textContent?.trim() === name
      )!
    const parts = (root: HTMLElement) => ({
      main: root.querySelector<HTMLButtonElement>('[data-ink-shape-button]')!,
      chevron: root.querySelector<HTMLButtonElement>('[data-ink-shape-menu-trigger]')!,
    })

    it('the main button activates the shape tool with the current kind', async () => {
      const { viewer } = make('text-simple', { tools: [shapeTool()] })
      const root = createShapeMenu(viewer)
      viewer.element.prepend(root)
      const { main, chevron } = parts(root)
      expect(main.disabled).toBe(true)
      expect(chevron.disabled).toBe(true)
      const { engine } = await ready(viewer)
      expect(main.disabled).toBe(false)
      expect(main.getAttribute('aria-pressed')).toBe('false')
      main.click()
      expect(engine.tools.active.get()).toBe('shape')
      expect(main.getAttribute('aria-pressed')).toBe('true')
      expect(main.dataset.state).toBe('on')
      expect(engine.tools.options('shape').get()).toMatchObject({ kind: 'rectangle' })
    })

    it('the panel lines up under the whole split button, not the chevron', async () => {
      const { viewer } = make('text-simple', { tools: [shapeTool()] })
      const root = createShapeMenu(viewer)
      root.style.marginLeft = '120px'
      viewer.element.prepend(root)
      const { chevron } = parts(root)
      await ready(viewer)
      chevron.click()
      const left = panel()!.getBoundingClientRect().left
      expect(left).toBeCloseTo(root.getBoundingClientRect().left, 0)
      expect(left).toBeLessThan(chevron.getBoundingClientRect().left)
    })

    it('choosing ellipse activates shape with kind ellipse', async () => {
      const { viewer } = make('text-simple', { tools: [shapeTool()] })
      const root = createShapeMenu(viewer)
      viewer.element.prepend(root)
      const { chevron } = parts(root)
      const { engine } = await ready(viewer)
      chevron.click()
      expect(panel()!.getAttribute('aria-label')).toBe('Shapes')
      expect(item('Rectangle').getAttribute('aria-checked')).toBe('true')
      expect(item('Speech bubble')).toBeDefined()
      expect(item('Loupe')).toBeDefined()
      expect(item('Mask')).toBeDefined()
      expect(item('Oval mask')).toBeDefined()
      item('Ellipse').click()
      expect(engine.tools.active.get()).toBe('shape')
      expect(engine.tools.options('shape').get()).toMatchObject({ kind: 'ellipse' })
      expect(panel()).toBeNull()
      expect(document.activeElement).toBe(chevron)
      chevron.click()
      expect(item('Ellipse').getAttribute('aria-checked')).toBe('true')
      item('Speech bubble').click()
      expect(engine.tools.options('shape').get()).toMatchObject({ kind: 'bubble' })
      chevron.click()
      item('Loupe').click()
      expect(engine.tools.options('shape').get()).toMatchObject({ kind: 'loupe' })
      chevron.click()
      item('Mask').click()
      expect(engine.tools.options('shape').get()).toMatchObject({ kind: 'mask' })
      chevron.click()
      item('Oval mask').click()
      expect(engine.tools.options('shape').get()).toMatchObject({ kind: 'ovalMask' })
    })

    it('the trigger icon follows the current kind', async () => {
      const { viewer } = make('text-simple', { tools: [shapeTool()] })
      const root = createShapeMenu(viewer)
      viewer.element.prepend(root)
      const { main } = parts(root)
      const { engine } = await ready(viewer)
      const rectangle = main.innerHTML
      expect(main.getAttribute('aria-label')).toBe('Shape: Rectangle')
      engine.tools.setOptions('shape', { kind: 'star' })
      expect(main.dataset.kind).toBe('star')
      expect(main.getAttribute('aria-label')).toBe('Shape: Star')
      expect(main.innerHTML).not.toBe(rectangle)
      // Changing the kind alone does not switch tools.
      expect(engine.tools.active.get()).not.toBe('shape')
    })

    it('keyboard: ArrowDown opens on the first kind, arrows move through the grid, Escape returns focus', async () => {
      const { viewer } = make('text-simple', { tools: [shapeTool()] })
      const root = createShapeMenu(viewer)
      viewer.element.prepend(root)
      const { chevron } = parts(root)
      const { engine } = await ready(viewer)
      chevron.focus()
      chevron.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'ArrowDown',
          bubbles: true,
          cancelable: true,
        })
      )
      const press = (key: string) =>
        document.activeElement!.dispatchEvent(
          new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
        )
      expect(document.activeElement).toBe(item('Line'))
      press('ArrowRight')
      expect(document.activeElement).toBe(item('Arrow'))
      press('ArrowDown')
      expect(document.activeElement).toBe(item('Rounded rectangle'))
      press('ArrowLeft')
      expect(document.activeElement).toBe(item('Rectangle'))
      press('ArrowUp')
      expect(document.activeElement).toBe(item('Line'))
      press('Escape')
      expect(panel()).toBeNull()
      expect(document.activeElement).toBe(chevron)
      expect(engine.tools.active.get()).not.toBe('shape')
    })
  })

  describe('signature menu', () => {
    const panel = (): HTMLElement | null =>
      document.querySelector<HTMLElement>('[data-ink-menu="signature"][role="menu"]')
    const dialog = (): HTMLElement | null =>
      document.querySelector<HTMLElement>('[data-ink-signature-dialog]')
    const parts = (root: HTMLElement) => ({
      main: root.querySelector<HTMLButtonElement>('[data-ink-signature-button]')!,
      chevron: root.querySelector<HTMLButtonElement>(
        '[data-ink-signature-menu-trigger]'
      )!,
    })
    const INK: SignatureTemplate = {
      id: 'sig-a',
      kind: 'ink',
      inklist: [
        [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
        ],
      ],
      aspect: 3,
    }
    const IMAGE: SignatureTemplate = {
      id: 'sig-b',
      kind: 'image',
      imagedata:
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAMAAAABCAYAAAAb4BS0AAAADklEQVR4nGP4z8DwH4YBJuYF+2EsXwgAAAAASUVORK5CYII=',
      aspect: 3,
    }
    function scribble(pad: Element): void {
      const r = pad.getBoundingClientRect()
      const at = (type: string, x: number, y: number) =>
        pad.dispatchEvent(
          new PointerEvent(type, {
            clientX: r.left + x,
            clientY: r.top + y,
            bubbles: true,
            pointerId: 3,
            buttons: type === 'pointerup' ? 0 : 1,
            isPrimary: true,
          })
        )
      at('pointerdown', 10, 40)
      at('pointermove', 60, 10)
      at('pointermove', 120, 50)
      at('pointerup', 120, 50)
    }
    async function mounted(templates: SignatureTemplate[] = []) {
      const storage = createMemoryStorage({ signatures: templates })
      const store = createStorageSignatureStore(storage)
      const { viewer } = make('text-simple', {
        storage,
        tools: [signatureTool()],
      })
      const root = createSignatureMenu(viewer)
      viewer.element.prepend(root)
      const { engine } = await ready(viewer)
      await until(() => engine.signatures.templates.get().length === templates.length)
      return { viewer, engine, store, ...parts(root) }
    }

    it('create a drawn signature, it appears in the menu and is selected', async () => {
      const { engine, store, main, chevron } = await mounted()
      expect(main.getAttribute('aria-label')).toBe('Sign')
      chevron.click()
      expect(panel()!.getAttribute('aria-label')).toBe('Signatures')
      expect(panel()!.querySelectorAll('[role="menuitemradio"]')).toHaveLength(0)
      const create = panel()!.querySelector<HTMLButtonElement>(
        '[data-ink-signature-create]'
      )!
      expect(create.textContent?.trim()).toBe('Create signature')
      create.click()
      expect(panel()).toBeNull()
      const d = dialog()!
      expect(d.getAttribute('role')).toBe('dialog')
      expect(d.getAttribute('aria-modal')).toBe('true')
      expect(document.activeElement?.getAttribute('role')).toBe('tab')
      expect(document.activeElement?.textContent).toBe('Draw')
      const save = d.querySelector<HTMLButtonElement>('[data-ink-signature-save]')!
      expect(save.disabled).toBe(true)
      scribble(d.querySelector('[data-ink-signature-pad]')!)
      expect(save.disabled).toBe(false)
      save.click()
      await until(() => dialog() === null)
      const [saved] = await store.list()
      expect(saved).toMatchObject({ kind: 'ink' })
      expect(engine.tools.active.get()).toBe('signature')
      expect(engine.tools.options('signature').get()).toEqual({ templateId: saved!.id })
      expect(document.activeElement).toBe(main)
      expect(main.getAttribute('aria-pressed')).toBe('true')
      chevron.click()
      const items = panel()!.querySelectorAll<HTMLElement>('[role="menuitemradio"]')
      expect(items).toHaveLength(1)
      expect(items[0]!.getAttribute('aria-label')).toBe('Signature 1')
      expect(items[0]!.getAttribute('aria-checked')).toBe('true')
      expect(items[0]!.querySelector('svg path')).not.toBeNull()
    })

    it('closes when the document stops reading, with focus back on its trigger', async () => {
      const stop = stoppableEngines()
      cleanup.push(() => stop.restore())
      const { viewer, chevron } = await mounted([INK])
      chevron.click()
      expect(panel()!.contains(document.activeElement)).toBe(true)

      await stop.stop(viewer.document.get()!)
      expect(panel()).toBeNull()
      expect(chevron.getAttribute('aria-expanded')).toBe('false')
      expect(document.activeElement).toBe(chevron)
    })

    it('choosing a saved signature selects it; the main button then activates it', async () => {
      const { engine, main, chevron } = await mounted([INK, IMAGE])
      // Nothing chosen yet: the main button opens the menu.
      main.click()
      expect(panel()).not.toBeNull()
      const items = panel()!.querySelectorAll<HTMLElement>('[role="menuitemradio"]')
      expect([...items].map((i) => i.getAttribute('aria-label'))).toEqual([
        'Signature 1',
        'Signature 2',
      ])
      expect(items[1]!.querySelector('img')!.getAttribute('src')).toBe(
        IMAGE.kind === 'image' ? IMAGE.imagedata : ''
      )
      items[1]!.click()
      expect(engine.tools.active.get()).toBe('signature')
      expect(engine.tools.options('signature').get()).toEqual({ templateId: 'sig-b' })
      expect(document.activeElement).toBe(chevron)
      engine.tools.set('select')
      main.click()
      expect(panel()).toBeNull()
      expect(engine.tools.active.get()).toBe('signature')
    })

    it('remove deletes from the store', async () => {
      const { engine, store, chevron } = await mounted([INK, IMAGE])
      chevron.click()
      const remove = panel()!.querySelector<HTMLButtonElement>(
        '[data-ink-signature-remove][data-key="sig-a"]'
      )!
      expect(remove.getAttribute('aria-label')).toBe('Remove signature 1')
      remove.focus()
      remove.click()
      await until(() => engine.signatures.templates.get().length === 1)
      expect(await store.list()).toEqual([IMAGE])
      const items = panel()!.querySelectorAll<HTMLElement>('[role="menuitemradio"]')
      expect(items).toHaveLength(1)
      expect(items[0]!.dataset.key).toBe('sig-b')
      await until(() => document.activeElement === items[0])
    })

    it('a save the store refuses shows an error and keeps the dialog open', async () => {
      const storage = createMemoryStorage()
      const store = createStorageSignatureStore(storage)
      storage.set = () => Promise.reject(new Error('full'))
      const { viewer } = make('text-simple', {
        storage,
        tools: [signatureTool()],
      })
      const root = createSignatureMenu(viewer)
      viewer.element.prepend(root)
      await ready(viewer)
      parts(root).chevron.click()
      panel()!.querySelector<HTMLButtonElement>('[data-ink-signature-create]')!.click()
      const d = dialog()!
      const error = d.querySelector<HTMLElement>('[data-ink-signature-save-error]')!
      expect(error.hidden).toBe(true)
      scribble(d.querySelector('[data-ink-signature-pad]')!)
      d.querySelector<HTMLButtonElement>('[data-ink-signature-save]')!.click()
      await until(() => !error.hidden)
      expect(error.getAttribute('role')).toBe('alert')
      expect(error.textContent).toMatch(/could not be saved/)
      expect(dialog()).not.toBeNull()
      expect(await store.list()).toEqual([])
    })

    it('a full browser storage is named in the save error, and only then', async () => {
      for (const [failure, text] of [
        [new DOMException('', 'QuotaExceededError'), /storage is full/],
        [new Error('500'), /^The signature could not be saved\. Try again\.$/],
      ] as const) {
        const storage = createMemoryStorage()
        storage.set = () => Promise.reject(failure)
        const { viewer } = make('text-simple', { storage, tools: [signatureTool()] })
        const root = createSignatureMenu(viewer)
        viewer.element.prepend(root)
        await ready(viewer)
        parts(root).chevron.click()
        panel()!.querySelector<HTMLButtonElement>('[data-ink-signature-create]')!.click()
        const d = dialog()!
        const error = d.querySelector<HTMLElement>('[data-ink-signature-save-error]')!
        scribble(d.querySelector('[data-ink-signature-pad]')!)
        d.querySelector<HTMLButtonElement>('[data-ink-signature-save]')!.click()
        await until(() => !error.hidden)
        expect(error.textContent).toMatch(text)
        viewer.destroy()
      }
    })

    it('a removal the store refuses shows an error in the menu', async () => {
      const storage = createMemoryStorage({ signatures: [INK, IMAGE] })
      const store = createStorageSignatureStore(storage)
      storage.set = () => Promise.reject(new Error('full'))
      const { viewer } = make('text-simple', {
        storage,
        tools: [signatureTool()],
      })
      const root = createSignatureMenu(viewer)
      viewer.element.prepend(root)
      const { engine } = await ready(viewer)
      await until(() => engine.signatures.templates.get().length === 2)
      parts(root).chevron.click()
      panel()!
        .querySelector<HTMLButtonElement>(
          '[data-ink-signature-remove][data-key="sig-a"]'
        )!
        .click()
      await until(() =>
        /could not be removed/.test(
          panel()?.querySelector('[data-ink-signature-remove-error]')?.textContent ?? ''
        )
      )
      const error = panel()!.querySelector<HTMLElement>(
        '[data-ink-signature-remove-error]'
      )!
      expect(error.getAttribute('role')).toBe('alert')
      expect(error.textContent).toMatch(/could not be removed/)
      expect(panel()!.querySelectorAll('[role="menuitemradio"]')).toHaveLength(2)
      expect(await store.list()).toEqual([INK, IMAGE])
    })

    it('dialog traps focus and Escape closes', async () => {
      const { main, chevron } = await mounted()
      chevron.click()
      panel()!.querySelector<HTMLButtonElement>('[data-ink-signature-create]')!.click()
      const d = dialog()!
      const draw = d.querySelector<HTMLElement>('[role="tab"][data-key="draw"]')!
      expect(document.activeElement).toBe(draw)
      // Arrow keys move between the tabs and open them.
      await userEvent.keyboard('{ArrowRight}')
      const type = d.querySelector<HTMLElement>('[role="tab"][data-key="type"]')!
      expect(document.activeElement).toBe(type)
      expect(type.getAttribute('aria-selected')).toBe('true')
      expect(
        d.querySelector<HTMLElement>('[role="tabpanel"][data-key="type"]')!.hidden
      ).toBe(false)
      // Save is disabled with no name, so Cancel is the last stop: Tab wraps both ways.
      const cancel = d.querySelector<HTMLElement>('[data-ink-signature-cancel]')!
      await userEvent.keyboard('{Shift>}{Tab}{/Shift}')
      expect(document.activeElement).toBe(cancel)
      await userEvent.keyboard('{Tab}')
      expect(document.activeElement).toBe(type)
      await userEvent.keyboard('{Escape}')
      expect(dialog()).toBeNull()
      expect(document.activeElement).toBe(main)
    })

    it('the Type tab saves the name in the chosen font as an image template', async () => {
      const storage = createMemoryStorage()
      const store = createStorageSignatureStore(storage)
      const { viewer } = make('text-simple', {
        storage,
        tools: [signatureTool()],
        signatureFonts: ['serif', 'cursive'],
      })
      const root = createSignatureMenu(viewer)
      viewer.element.prepend(root)
      const { engine } = await ready(viewer)
      parts(root).chevron.click()
      panel()!.querySelector<HTMLButtonElement>('[data-ink-signature-create]')!.click()
      const d = dialog()!
      d.querySelector<HTMLElement>('[role="tab"][data-key="type"]')!.click()
      const fonts = d.querySelectorAll<HTMLElement>('[role="radio"]')
      expect([...fonts].map((f) => f.getAttribute('aria-label'))).toEqual([
        'serif',
        'cursive',
      ])
      expect(fonts[0]!.getAttribute('aria-checked')).toBe('true')
      const name = d.querySelector<HTMLInputElement>('[data-ink-signature-name]')!
      name.focus()
      await userEvent.keyboard('Ada Lovelace')
      expect(fonts[1]!.textContent).toBe('Ada Lovelace')
      fonts[1]!.click()
      expect(fonts[1]!.getAttribute('aria-checked')).toBe('true')
      d.querySelector<HTMLButtonElement>('[data-ink-signature-save]')!.click()
      await until(() => dialog() === null)
      const [saved] = await store.list()
      expect(saved).toMatchObject({ kind: 'image' })
      expect(saved!.aspect).toBeGreaterThan(1)
      expect(engine.tools.options('signature').get()).toEqual({ templateId: saved!.id })
    })
  })

  describe('thread popover', () => {
    it('opens with its thread, hands over to another annotation, and Escape returns focus', async () => {
      const { viewer } = make('annotated-notes-threaded')
      const { doc } = await ready(viewer)
      await doc._liftSettled
      const anchor = await rootNote(viewer, doc)
      activate(anchor)
      const popover = threadPopover()!
      expect(isOpen(popover)).toBe(true)
      expect(popover.matches('[role="dialog"][aria-label="Note thread"]')).toBe(true)
      expect(popover.querySelectorAll('[data-ink-thread-item]')).toHaveLength(3)
      expect(popover.querySelector('[data-ink-thread-item]')!.textContent).toContain(
        'Root note'
      )
      expect(popover.querySelectorAll('[data-reply]')).toHaveLength(2)
      expect(popover.querySelector('time')?.getAttribute('datetime')).toBeTruthy()
      // The file's root note is locked for its colour, which a redraw would not keep, and may
      // still be deleted: Delete is offered once its lock state has arrived.
      expect(doc.annotations.get(anchor.dataset.annotation!)).toMatchObject({
        locked: true,
        deletable: true,
      })
      expect([...popover.querySelectorAll('button')].map((b) => b.textContent)).toEqual([
        // One for each of the thread's three comments.
        'Edit',
        'Edit',
        'Edit',
        'Reply',
        'Delete',
        'Close',
      ])
      expect(focused()).toBe(popover.querySelector('textarea[aria-label="Reply"]'))

      // A press on another annotation does not close: its activation takes over.
      const standalone = doc.annotations.list
        .get()
        .find((a) => a.type === 'text' && !a.inReplyTo && a.contents !== 'Root note')!
      const other = annotationEl(viewer, standalone.id)!
      pointer(other, 'pointerdown', 0, 0)
      expect(isOpen(popover)).toBe(true)
      activate(other)
      expect(isOpen(popover)).toBe(true)
      expect(popover.querySelectorAll('[data-ink-thread-item]')).toHaveLength(1)

      activate(anchor)
      expect(popover.querySelectorAll('[data-ink-thread-item]')).toHaveLength(3)
      popover.querySelector('textarea')!.focus()
      await userEvent.keyboard('{Escape}')
      expect(isOpen(popover)).toBe(false)
      await until(() => focused() === anchor)

      // A press outside closes.
      activate(anchor)
      expect(isOpen(popover)).toBe(true)
      pointer(document.body, 'pointerdown', 0, 0)
      expect(isOpen(popover)).toBe(false)
    })

    it('writes a new note, keeps the draft through list changes, and removes an abandoned one', async () => {
      const { viewer } = make('text-simple', { tools: [noteTool()] })
      const { doc, engine } = await ready(viewer)
      engine.tools.set('note')
      const scroll = viewer.element.querySelector<HTMLElement>('.ink-scroll')!
      scroll.focus()
      key(scroll, 'Enter')
      const [note] = doc.annotations.list.get()
      expect(note?.type).toBe('text')
      const popover = threadPopover()!
      expect(isOpen(popover)).toBe(true)
      const textarea = popover.querySelector<HTMLTextAreaElement>(
        'textarea[aria-label="Comment"]'
      )!
      expect(textarea).not.toBeNull()
      expect(popover.querySelector('[data-ink-thread]')).toBeNull()
      const submit = popover.querySelector<HTMLButtonElement>('button[type="submit"]')!
      expect(submit.textContent).toBe('Comment')
      expect(submit.disabled).toBe(true)
      await userEvent.type(textarea, 'draft')
      expect(submit.disabled).toBe(false)

      doc.annotations.add({
        type: 'redact',
        page: 1,
        rect: { x: 72, y: 600, width: 50, height: 20 },
      })
      expect(popover.querySelector('textarea')).toBe(textarea)
      expect(textarea.value).toBe('draft')

      // Close with the draft unsent: the note never got text, so it goes.
      popover
        .querySelectorAll('button')
        .forEach((b) => b.textContent === 'Close' && b.click())
      expect(isOpen(popover)).toBe(false)
      expect(doc.annotations.get(note!.id)).toBeUndefined()
      await until(() => focused() === scroll)
    })

    it('an outside press that drops an empty note switches without placing another', async () => {
      const { viewer } = make('text-simple', { tools: [noteTool()] })
      const { doc, engine } = await ready(viewer)
      await until(() => engine.viewport.hostFor(0) !== undefined)
      engine.tools.set('note')
      const scroll = viewer.element.querySelector<HTMLElement>('.ink-scroll')!
      const h = engine.viewport.hostFor(0)!.getBoundingClientRect()
      pointer(scroll, 'pointerdown', h.left + 200, h.top + 100)
      pointer(scroll, 'pointerup', h.left + 200, h.top + 100)
      expect(doc.annotations.list.get().map((a) => a.type)).toEqual(['text'])
      expect(isOpen(threadPopover())).toBe(true)
      pointer(scroll, 'pointerdown', h.left + 400, h.top + 300)
      pointer(scroll, 'pointerup', h.left + 400, h.top + 300)
      expect(isOpen(threadPopover())).toBe(false)
      expect(doc.annotations.list.get()).toEqual([])
      expect(engine.tools.active.get()).toBe('select-text')
    })

    it('a written comment turns the form into a reply', async () => {
      const { viewer } = make('text-simple', { tools: [noteTool()] })
      const { doc, engine } = await ready(viewer)
      engine.tools.set('note')
      const scroll = viewer.element.querySelector<HTMLElement>('.ink-scroll')!
      scroll.focus()
      key(scroll, 'Enter')
      const [note] = doc.annotations.list.get()
      const popover = threadPopover()!
      const textarea = popover.querySelector<HTMLTextAreaElement>('textarea')!
      await userEvent.type(textarea, 'First')
      popover.querySelector<HTMLButtonElement>('button[type="submit"]')!.click()
      expect(doc.annotations.get(note!.id)?.contents).toBe('First')
      expect(textarea.value).toBe('')
      expect(textarea.getAttribute('aria-label')).toBe('Reply')
      expect(popover.querySelectorAll('[data-ink-thread-item]')).toHaveLength(1)
      await userEvent.type(textarea, 'Second')
      popover.querySelector<HTMLButtonElement>('button[type="submit"]')!.click()
      expect(popover.querySelectorAll('[data-ink-thread-item]')).toHaveLength(2)
      expect(doc.annotations.list.get().at(-1)).toMatchObject({
        contents: 'Second',
        inReplyTo: note!.id,
      })
    })
  })

  describe('thread popover on text markup', () => {
    async function highlighted(viewer: Viewer, doc: InkDocument) {
      const p = (x: number, y: number) => ({ x, y })
      const hl = doc.annotations.add({
        type: 'highlight',
        page: 0,
        quads: [{ p1: p(72, 712), p2: p(200, 712), p3: p(72, 700), p4: p(200, 700) }],
      })
      await until(() => annotationEl(viewer, hl.id) !== null)
      return { hl, el: annotationEl(viewer, hl.id)! }
    }

    it('activating a highlight opens the thread popover rooted at it', async () => {
      const { viewer } = make('text-simple')
      const { doc } = await ready(viewer)
      const { el } = await highlighted(viewer, doc)
      activate(el)
      const popover = threadPopover()!
      expect(isOpen(popover)).toBe(true)
      expect(popover.getAttribute('aria-label')).toBe('Comment thread')
      expect(focused()).toBe(popover.querySelector('textarea[aria-label="Comment"]'))
      expect(popover.querySelector('[data-ink-thread]')).toBeNull()
      // Delete removes the highlight itself, and says so.
      const labels = [...popover.querySelectorAll('button')].map((b) => b.textContent)
      expect(labels).toContain('Delete highlight')
      expect(labels).not.toContain('Delete')
    })

    it('first comment sets the highlight contents; next adds a reply', async () => {
      const { viewer } = make('text-simple')
      const { doc } = await ready(viewer)
      const { hl, el } = await highlighted(viewer, doc)
      activate(el)
      const popover = threadPopover()!
      const textarea = popover.querySelector<HTMLTextAreaElement>('textarea')!
      const send = popover.querySelector<HTMLButtonElement>('button[type="submit"]')!
      await userEvent.type(textarea, 'Why?')
      send.click()
      expect(doc.annotations.get(hl.id)?.contents).toBe('Why?')
      expect(textarea.getAttribute('aria-label')).toBe('Reply')
      await userEvent.type(textarea, 'Because')
      send.click()
      expect(popover.querySelectorAll('[data-ink-thread-item]')).toHaveLength(2)
      expect(doc.annotations.list.get().at(-1)).toMatchObject({
        type: 'text',
        contents: 'Because',
        inReplyTo: hl.id,
      })
      await until(() => el.querySelector('.ink-comment-marker') !== null)
    })

    it('closing an empty highlight thread keeps the highlight', async () => {
      const { viewer } = make('text-simple')
      const { doc } = await ready(viewer)
      const { hl, el } = await highlighted(viewer, doc)
      activate(el)
      const popover = threadPopover()!
      popover
        .querySelectorAll('button')
        .forEach((b) => b.textContent === 'Close' && b.click())
      expect(isOpen(popover)).toBe(false)
      expect(doc.annotations.get(hl.id)).toBeDefined()
      await until(() => focused() === el)
    })
  })

  it('the note popover closes when undo removes its note', async () => {
    const { viewer } = make('text-simple')
    const { doc } = await ready(viewer)
    const note = doc.annotations.add({
      type: 'text',
      page: 0,
      rect: { x: 72, y: 670, width: 20, height: 20 },
      contents: 'Check this',
    })
    await until(() => annotationEl(viewer, note.id) !== null)
    activate(annotationEl(viewer, note.id)!)
    expect(isOpen(threadPopover())).toBe(true)
    doc.history.undo()
    expect(doc.annotations.get(note.id)).toBeUndefined()
    expect(isOpen(threadPopover())).toBe(false)
  })

  it('deleting a note from its popover moves focus to the next annotation', async () => {
    const { viewer } = make('text-simple')
    const { doc } = await ready(viewer)
    const note = (y: number, contents: string) =>
      doc.annotations.add({
        type: 'text',
        page: 0,
        rect: { x: 72, y, width: 20, height: 20 },
        contents,
      })
    const a = note(670, 'First')
    const b = note(610, 'Second')
    await until(() => annotationEl(viewer, b.id) !== null)
    activate(annotationEl(viewer, a.id)!)
    const popover = threadPopover()!
    expect(isOpen(popover)).toBe(true)
    ;[...popover.querySelectorAll('button')]
      .find((x) => x.textContent === 'Delete')!
      .click()
    expect(doc.annotations.get(a.id)).toBeUndefined()
    expect(isOpen(popover)).toBe(false)
    await until(() => focused() === annotationEl(viewer, b.id))
  })

  it('loops Tab inside an open popover', async () => {
    const { viewer } = make('annotated-notes-threaded')
    const { doc } = await ready(viewer)
    activate(await rootNote(viewer, doc))
    const popover = threadPopover()!
    const textarea = popover.querySelector('textarea')!
    await userEvent.type(textarea, 'x')
    const close = [...popover.querySelectorAll('button')].at(-1)!
    expect(close.textContent).toBe('Close')
    close.focus()
    await userEvent.tab()
    // The thread's first Edit button is the first stop in the popover.
    expect(focused()).toBe(popover.querySelector('[data-ink-thread-edit]'))
    await userEvent.tab({ shift: true })
    expect(focused()).toBe(close)
    expect(popover.hasAttribute('aria-modal')).toBe(false)
  })

  it('destroys a document that arrives after destroy, and mounts nothing', async () => {
    const onReady = vi.fn()
    const onError = vi.fn()
    const { host, viewer } = make('text-simple', { onReady, onError })
    viewer.destroy()
    // A second viewer loading the same file marks when the first load has had time to land.
    const other = make('text-simple')
    await ready(other.viewer)
    await settle(200)
    other.viewer.destroy()
    expect(host.childNodes).toHaveLength(0)
    expect(document.querySelector('.ink-page')).toBeNull()
    expect(viewer.document.get()).toBeNull()
    expect(viewer.engine.get()).toBeNull()
    expect(onReady).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
  })

  it('a popover follows its annotation when its page unmounts and mounts again', async () => {
    const { viewer } = make('text-simple', { buffer: 0 })
    const { doc } = await ready(viewer)
    const note = doc.annotations.add({
      type: 'text',
      page: 0,
      rect: { x: 100, y: 700, width: 20, height: 20 },
      contents: 'Keep me',
    })
    await until(() => annotationEl(viewer, note.id) !== null)
    activate(annotationEl(viewer, note.id)!)
    const popover = threadPopover()!
    expect(isOpen(popover)).toBe(true)
    const placed = (): boolean => {
      const r = popover.getBoundingClientRect()
      return !(r.left === 0 && r.top === 0)
    }
    expect(placed()).toBe(true)

    const scroll = viewer.element.querySelector<HTMLElement>('.ink-scroll')!
    scroll.scrollTop = scroll.scrollHeight
    await until(() => viewer.element.querySelector('.ink-page[data-page="0"]') === null)
    await settle()
    // Its anchor is gone: the panel hides rather than sit clamped somewhere unrelated.
    expect(isOpen(popover)).toBe(false)

    scroll.scrollTop = 0
    await until(() => annotationEl(viewer, note.id) !== null)
    await until(() => isOpen(popover))
    expect(placed()).toBe(true)
    const anchor = annotationEl(viewer, note.id)!.getBoundingClientRect()
    const r = popover.getBoundingClientRect()
    const below = Math.abs(r.top - (anchor.bottom + 6)) < 1
    const above = Math.abs(r.bottom - (anchor.top - 6)) < 1
    expect(below || above).toBe(true)
  })

  it('closes on Escape from inside the panel or the viewer, not from elsewhere on the page', async () => {
    const { viewer } = make('text-simple')
    const { doc } = await ready(viewer)
    const note = doc.annotations.add({
      type: 'text',
      page: 0,
      rect: { x: 100, y: 700, width: 20, height: 20 },
      contents: 'Keep me',
    })
    await until(() => annotationEl(viewer, note.id) !== null)
    activate(annotationEl(viewer, note.id)!)
    const popover = threadPopover()!
    expect(isOpen(popover)).toBe(true)

    // A host dialog elsewhere on the page owns this Escape.
    const dialog = document.createElement('button')
    document.body.append(dialog)
    cleanup.push(() => dialog.remove())
    key(dialog, 'Escape')
    await settle()
    expect(isOpen(popover)).toBe(true)

    key(popover.querySelector('textarea')!, 'Escape')
    await until(() => !isOpen(popover))
  })

  it('keeps the keyboard in the viewer while the anchor is gone and restores the draft focus', async () => {
    const { viewer } = make('text-simple', { buffer: 0 })
    const { doc } = await ready(viewer)
    const note = doc.annotations.add({
      type: 'text',
      page: 0,
      rect: { x: 100, y: 700, width: 20, height: 20 },
      contents: 'Keep me',
    })
    await until(() => annotationEl(viewer, note.id) !== null)
    activate(annotationEl(viewer, note.id)!)
    const popover = threadPopover()!
    const textarea = popover.querySelector('textarea')!
    textarea.focus()
    await userEvent.keyboard('draft text')
    expect(textarea.value).toBe('draft text')

    const scroll = viewer.element.querySelector<HTMLElement>('[data-ink-scroll]')!
    scroll.scrollTop = scroll.scrollHeight
    await until(() => viewer.element.querySelector('.ink-page[data-page="0"]') === null)
    await until(() => !isOpen(popover))
    expect(focused()).toBe(scroll)

    scroll.scrollTop = 0
    await until(() => isOpen(popover))
    await until(() => focused() === textarea)
    expect(textarea.value).toBe('draft text')
  })

  it('closes on Escape pressed on the scroll element', async () => {
    const { viewer } = make('text-simple')
    const { doc } = await ready(viewer)
    const note = doc.annotations.add({
      type: 'text',
      page: 0,
      rect: { x: 100, y: 700, width: 20, height: 20 },
      contents: 'Keep me',
    })
    await until(() => annotationEl(viewer, note.id) !== null)
    activate(annotationEl(viewer, note.id)!)
    const popover = threadPopover()!
    expect(isOpen(popover)).toBe(true)
    key(viewer.element.querySelector('[data-ink-scroll]')!, 'Escape')
    await until(() => !isOpen(popover))
  })

  it('leaves focus on a host element clicked while the panel is hidden', async () => {
    const { viewer } = make('text-simple', { buffer: 0 })
    const { doc } = await ready(viewer)
    const note = doc.annotations.add({
      type: 'text',
      page: 0,
      rect: { x: 100, y: 700, width: 20, height: 20 },
      contents: 'Keep me',
    })
    await until(() => annotationEl(viewer, note.id) !== null)
    activate(annotationEl(viewer, note.id)!)
    const popover = threadPopover()!
    popover.querySelector('textarea')!.focus()

    const scroll = viewer.element.querySelector<HTMLElement>('[data-ink-scroll]')!
    scroll.scrollTop = scroll.scrollHeight
    await until(() => !isOpen(popover))
    expect(focused()).toBe(scroll)

    const host = document.createElement('button')
    document.body.append(host)
    cleanup.push(() => host.remove())
    host.focus()
    scroll.scrollTop = 0
    await until(() => isOpen(popover))
    await settle(100)
    expect(focused()).toBe(host)
  })

  it('shows a page error in the page host and clears it on recovery', async () => {
    const { viewer } = make('text-simple')
    const { doc, engine } = await ready(viewer)
    await until(
      () => viewer.element.querySelector('.ink-page[data-page="0"] canvas') !== null
    )
    let failing = true
    const reader = doc._reader
    const original = reader.draw.bind(reader)
    reader.draw = async (request, ...rest) => {
      if (failing && request.page === 0) throw new Error('The page could not be drawn')
      return original(request, ...rest)
    }
    engine.viewport.setZoom(0.5)
    await until(() => viewer.element.querySelector('.ink-page-error') !== null)
    const host = viewer.element.querySelector<HTMLElement>('.ink-page[data-page="0"]')!
    const shown = host.querySelector('.ink-page-error[role="alert"]')!
    expect(shown).not.toBeNull()
    expect(shown.querySelector('p')?.textContent).toBe('Page 1 could not be shown.')
    expect(shown.querySelector('code.ink-error-code')?.textContent).toBe('InvalidPdf')
    await settle(100)
    expect(viewer.element.querySelectorAll('.ink-page-error')).toHaveLength(1)

    failing = false
    engine.viewport.setZoom(0.75)
    await until(() => viewer.element.querySelector('.ink-page-error') === null)
  })

  it('tears everything down on destroy', async () => {
    const { host, viewer } = make('annotated-notes-threaded')
    const { doc } = await ready(viewer)
    activate(await rootNote(viewer, doc))
    expect(isOpen(threadPopover())).toBe(true)
    viewer.destroy()
    viewer.destroy()
    expect(host.childNodes).toHaveLength(0)
    expect(threadPopover()).toBeNull()
    expect(viewer.engine.get()).toBeNull()
    await expect(doc.text(0)).rejects.toMatchObject({ code: 'DocumentDestroyed' })
  })
})

/** A tools bar above the document and a page and zoom bar below it, as a host builds them. */
function bars(viewer: Viewer): { tools: HTMLElement; status: HTMLElement } {
  const tools = createToolbar()
  tools.append(
    ...(['select-text', 'select', 'highlight', 'redact-area', 'note'] as const).map((t) =>
      createToolButton(viewer, t)
    )
  )
  const status = createToolbar({ label: 'Page and zoom' })
  status.append(
    createPrevPage(viewer),
    createPageInput(viewer),
    createPageCount(viewer),
    createNextPage(viewer),
    createZoomOut(viewer),
    createZoomSelect(viewer),
    createZoomIn(viewer)
  )
  viewer.element.prepend(tools)
  viewer.element.append(status)
  return { tools, status }
}

describe('a viewer with no creation tools', () => {
  it('a bare viewer shows and edits every annotation already in the file', async () => {
    const { viewer } = make('text-simple')
    const lineStyle = createLineStyleMenu(viewer)
    viewer.element.prepend(lineStyle)
    const { doc, engine } = await ready(viewer)
    // No creation tool is registered.
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      engine.tools.set('highlight')
      expect((error.mock.calls[0]?.[0] as InkError).code).toBe('UnknownTool')
    } finally {
      error.mockRestore()
    }
    const ids = oneOfEach().map((a) => doc.annotations.add(a).id)
    doc.annotations.select([])
    await until(() => ids.every((id) => annotationEl(viewer, id) !== null))
    const byType = (type: string) =>
      doc.annotations.list.get().find((a) => a.type === type)!

    engine.tools.set('select')
    const scroll = viewer.element.querySelector<HTMLElement>('.ink-scroll')!
    const h = engine.viewport.hostFor(0)!.getBoundingClientRect()

    // A drag on the square moves it.
    const square = byType('square')
    const sq = annotationEl(viewer, square.id)!
    const at = { x: h.left + 100, y: h.top + (792 - 540) }
    pointer(sq, 'pointerdown', at.x, at.y)
    pointer(scroll, 'pointermove', at.x + 20, at.y + 10)
    pointer(scroll, 'pointermove', at.x + 40, at.y + 20)
    pointer(scroll, 'pointerup', at.x + 40, at.y + 20)
    expect(doc.annotations.get(square.id)!.rect).toMatchObject({ x: 112, y: 480 })

    // A drag on a corner handle resizes it.
    doc.annotations.select([square.id])
    const grip = sq.querySelector<HTMLElement>(':scope > [data-handle="se"]')!
    const before = doc.annotations.get(square.id)!.rect
    const g = grip.getBoundingClientRect()
    const gx = g.left + g.width / 2
    const gy = g.top + g.height / 2
    pointer(grip, 'pointerdown', gx, gy)
    pointer(scroll, 'pointermove', gx + 10, gy + 10)
    pointer(scroll, 'pointermove', gx + 20, gy + 20)
    pointer(scroll, 'pointerup', gx + 20, gy + 20)
    const after = doc.annotations.get(square.id)!.rect
    expect(after.width).toBeGreaterThan(before.width)
    expect(after.height).toBeGreaterThan(before.height)

    // The line style menu restyles the selected line.
    const line = byType('line')
    doc.annotations.select([line.id])
    lineStyle.click()
    ;[
      ...document.querySelectorAll<HTMLButtonElement>(
        '[data-ink-menu="line-style"] [role="menuitemradio"]'
      ),
    ]
      .find((b) => b.textContent?.trim() === '4 pt')!
      .click()
    expect(doc.annotations.get(line.id)).toMatchObject({ width: 4 })

    // Delete removes the selected circle.
    const circle = byType('circle')
    doc.annotations.select([circle.id])
    const el = annotationEl(viewer, circle.id)!
    el.focus()
    await userEvent.keyboard('{Delete}')
    expect(doc.annotations.get(circle.id)).toBeUndefined()

    // Enter reopens the text box's editor.
    const box = byType('freetext')
    doc.annotations.select([box.id])
    const boxEl = annotationEl(viewer, box.id)!
    boxEl.focus()
    key(boxEl, 'Enter')
    const editor = boxEl.querySelector<HTMLElement>('[data-ink-editor]')
    expect(editor?.textContent).toBe('Box')
  })

  describe('missing tools', () => {
    const errors = () => vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const codes = (spy: { mock: { calls: unknown[][] } }) =>
      spy.mock.calls.map((c) => (c[0] as InkError).code)
    const FACTORIES = {
      highlight: createHighlightMenu,
      shape: createShapeMenu,
      signature: (v: Viewer) => createSignatureMenu(v),
    }

    it('a tool button for a missing tool is disabled and hidden', async () => {
      const { viewer } = make('text-simple')
      const spy = errors()
      try {
        const b = createToolButton(viewer, 'highlight')
        viewer.element.prepend(b)
        await ready(viewer)
        expect(b.disabled).toBe(true)
        expect(b.getAttribute('aria-hidden')).toBe('true')
        expect(b.hasAttribute('aria-label')).toBe(false)
        expect(b.hasAttribute('title')).toBe(false)
        expect(codes(spy)).toEqual(['UnknownTool'])
      } finally {
        spy.mockRestore()
      }
    })

    it('a menu for a missing tool renders nothing', async () => {
      for (const [id, create] of Object.entries(FACTORIES)) {
        const { viewer } = make('text-simple')
        const spy = errors()
        try {
          const root = create(viewer)
          viewer.element.prepend(root)
          const { engine } = await ready(viewer)
          const set = vi.spyOn(engine.tools, 'set')
          expect(root.hidden, id).toBe(true)
          expect(root.childElementCount, id).toBe(0)
          root.click()
          expect(set, id).not.toHaveBeenCalled()
          expect(codes(spy), id).toEqual(['UnknownTool'])
        } finally {
          spy.mockRestore()
        }
      }
    })

    it('a menu for a present tool still works', async () => {
      for (const [id, create] of Object.entries(FACTORIES)) {
        const { viewer } = make('text-simple', { tools: allTools() })
        const spy = errors()
        try {
          const root = create(viewer)
          viewer.element.prepend(root)
          await ready(viewer)
          expect(root.hidden, id).toBe(false)
          expect(root.childElementCount, id).toBeGreaterThan(0)
          expect(codes(spy), id).toEqual([])
        } finally {
          spy.mockRestore()
        }
      }
    })

    it('the signature dialog saves without the signature tool', async () => {
      const storage = createMemoryStorage({ signatures: [] })
      const store = createStorageSignatureStore(storage)
      const { viewer } = make('text-simple', { storage })
      const spy = errors()
      try {
        const { engine } = await ready(viewer)
        const set = vi.spyOn(engine.tools, 'set')
        const dialog = createSignatureDialog(viewer)
        const scribble = (pad: Element) => {
          const r = pad.getBoundingClientRect()
          const at = (type: string, x: number, y: number) =>
            pad.dispatchEvent(
              new PointerEvent(type, {
                clientX: r.left + x,
                clientY: r.top + y,
                bubbles: true,
                pointerId: 3,
                buttons: type === 'pointerup' ? 0 : 1,
                isPrimary: true,
              })
            )
          at('pointerdown', 10, 40)
          at('pointermove', 60, 10)
          at('pointermove', 120, 50)
          at('pointerup', 120, 50)
        }
        const save = async () => {
          const d = document.querySelector<HTMLElement>('[data-ink-signature-dialog]')!
          scribble(d.querySelector('[data-ink-signature-pad]')!)
          d.querySelector<HTMLButtonElement>('[data-ink-signature-save]')!.click()
          await until(
            () => document.querySelector('[data-ink-signature-dialog]') === null
          )
        }
        dialog.open()
        await save()
        expect(await store.list()).toHaveLength(1)
        expect(set).not.toHaveBeenCalled()

        const onSave = vi.fn()
        dialog.open({ onSave })
        await save()
        expect(onSave).toHaveBeenCalledOnce()
        expect(onSave.mock.calls[0]![0]).toMatchObject({ kind: 'ink' })
        expect(set).not.toHaveBeenCalled()
        expect(codes(spy)).toEqual([])
      } finally {
        spy.mockRestore()
      }
    })
  })

  it('a registered tool without a label is named by its id', () => {
    const stamp: Tool = {
      id: 'stamp-x',
      cursor: 'crosshair',
      activate: () => undefined,
      deactivate: () => undefined,
    }
    const { viewer } = make('text-simple', { tools: [stamp] })
    const labelled = createToolButton(viewer, 'stamp-x', { label: 'Stamp' })
    const bare = createToolButton(viewer, 'stamp-x')
    expect(labelled.getAttribute('aria-label')).toBe('Stamp')
    expect(bare.getAttribute('aria-label')).toBe('stamp-x')
  })

  it('a plugin tool works with no creation tools', async () => {
    const activate = vi.fn()
    const plugin = definePlugin({
      id: 'p',
      setup(ctx) {
        ctx.tools.add({
          id: 'stamp',
          label: 'Stamp',
          cursor: 'crosshair',
          activate,
          deactivate: () => undefined,
        })
      },
    })
    const { viewer } = make('text-simple', { plugins: [plugin] })
    const b = createToolButton(viewer, 'p.stamp')
    viewer.element.append(b)
    expect(b.getAttribute('aria-label')).toBe('Stamp')
    const { engine } = await ready(viewer)
    await until(() => !b.disabled)
    b.click()
    expect(engine.tools.active.get()).toBe('p.stamp')
    expect(activate).toHaveBeenCalled()
  })
})

describe('createViewer plugins', () => {
  it('runs a plugin command from createCommandButton and reports busy and status', async () => {
    const status = writable('')
    let finish: () => void = () => undefined
    const plugin = definePlugin({
      id: 'sandbox',
      setup(ctx) {
        ctx.commands.add({
          id: 'work',
          label: 'Do work',
          status,
          run: () =>
            new Promise<void>((resolve) => {
              status.set('Working')
              finish = () => {
                status.set('Done')
                resolve()
              }
            }),
        })
      },
    })
    const { viewer } = make('annotated-notes-threaded', { plugins: [plugin] })
    const el = createCommandButton(viewer, 'sandbox.work')
    viewer.element.append(el)
    const b = el.querySelector<HTMLButtonElement>('button[data-command="sandbox.work"]')!
    const live = el.querySelector<HTMLElement>('.ink-command-status')!
    expect(el.matches('div.ink-command')).toBe(true)
    expect(b.getAttribute('aria-label')).toBe('Do work')
    expect(live.getAttribute('role')).toBe('status')
    expect(b.disabled).toBe(true)
    await ready(viewer)
    await until(() => !b.disabled)
    b.focus()
    b.click()
    await until(() => b.getAttribute('aria-busy') === 'true')
    // Disabled for assistive tech, but not natively, so focus stays on it.
    expect(b.getAttribute('aria-disabled')).toBe('true')
    expect(b.disabled).toBe(false)
    expect(document.activeElement).toBe(b)
    expect(live.textContent).toBe('Working')
    finish()
    await until(() => b.getAttribute('aria-busy') !== 'true')
    expect(b.disabled).toBe(false)
    expect(b.hasAttribute('aria-disabled')).toBe(false)
    expect(live.textContent).toBe('Done')
    expect(viewer.commands.get('sandbox.work')?.label).toBe('Do work')
    expect(viewer.commands.get('nope')).toBeUndefined()
  })

  it('shows a command without an icon as its label, and one with an icon as the icon', () => {
    const plugin = definePlugin({
      id: 'sandbox',
      setup(ctx) {
        ctx.commands.add({
          id: 'plain',
          label: 'Suggest redactions',
          run: () => undefined,
        })
        ctx.commands.add({
          id: 'drawn',
          label: 'Stamp',
          icon: [['circle', { cx: '12', cy: '12', r: '8' }]],
          run: () => undefined,
        })
      },
    })
    const { viewer } = make('annotated-notes-threaded', { plugins: [plugin] })
    const plain = createCommandButton(viewer, 'sandbox.plain').querySelector('button')!
    const drawn = createCommandButton(viewer, 'sandbox.drawn').querySelector('button')!
    expect(plain.textContent).toBe('Suggest redactions')
    expect(plain.querySelector('svg')).toBeNull()
    expect(drawn.textContent).toBe('')
    expect(drawn.querySelector('svg.ink-icon')).not.toBeNull()
  })

  it('logs UnknownCommand and returns a disabled hidden button for an id no plugin registered', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      const plugin = definePlugin({
        id: 'sandbox',
        setup: (ctx) =>
          void ctx.commands.add({ id: 'real', label: 'Real', run: () => undefined }),
      })
      const { viewer } = make('annotated-notes-threaded', { plugins: [plugin] })
      const wrap = createCommandButton(viewer, 'sandbox.nope')
      const b = wrap.querySelector('button')!
      expect(wrap.className).toBe('ink-command')
      expect(b.dataset['command']).toBe('sandbox.nope')
      expect(b.disabled).toBe(true)
      expect(b.getAttribute('aria-hidden')).toBe('true')
      expect(b.hasAttribute('aria-label')).toBe(false)
      expect(b.hasAttribute('title')).toBe(false)
      expect(b.textContent).toBe('')
      expect(wrap.querySelector('span.ink-command-status')?.getAttribute('role')).toBe(
        'status'
      )
      expect(viewer.commands.get('sandbox.nope')).toBeUndefined()
      expect(error).toHaveBeenCalledTimes(1)
      const logged = error.mock.calls[0]![0] as InkError
      expect(logged).toBeInstanceOf(InkError)
      expect(logged).toMatchObject({
        code: 'UnknownCommand',
        details: { id: 'sandbox.nope', registered: ['sandbox.real'] },
      })
      expect(logged.message).toContain('sandbox.nope')
      expect(logged.message).toContain('sandbox.real')
      // The rest of the viewer keeps working.
      await ready(viewer)
      expect(
        createCommandButton(viewer, 'sandbox.real').querySelector('button')!.disabled
      ).toBe(false)
      expect(error).toHaveBeenCalledTimes(1)
    } finally {
      error.mockRestore()
    }
  })

  it('a plugin tool works with createToolButton and shows its own label', async () => {
    const activate = vi.fn()
    const plugin = definePlugin({
      id: 'sandbox',
      setup(ctx) {
        ctx.tools.add({
          id: 'stamp',
          label: 'Stamp',
          icon: [['circle', { cx: '12', cy: '12', r: '8' }]],
          cursor: 'crosshair',
          activate,
          deactivate: () => undefined,
        })
      },
    })
    const { viewer } = make('annotated-notes-threaded', { plugins: [plugin] })
    const b = createToolButton(viewer, 'sandbox.stamp')
    viewer.element.append(b)
    expect(b.getAttribute('aria-label')).toBe('Stamp')
    expect(b.querySelector('svg.ink-icon')).not.toBeNull()
    await ready(viewer)
    await until(() => !b.disabled)
    b.click()
    expect(viewer.tools.get()?.active.get()).toBe('sandbox.stamp')
    expect(b.getAttribute('aria-pressed')).toBe('true')
    expect(activate).toHaveBeenCalled()
  })

  it('a class-based plugin tool with private fields activates and takes presses', async () => {
    class StampTool {
      readonly id = 'stamp'
      readonly label = 'Stamp'
      #presses: { x: number; y: number }[] = []
      #active = false
      get cursor() {
        return this.#active ? 'crosshair' : 'default'
      }
      get presses() {
        return this.#presses
      }
      activate() {
        this.#active = true
      }
      deactivate() {
        this.#active = false
      }
      onPointerDown(
        _e: PointerEvent,
        hit: { user: { x: number; y: number } } | undefined
      ) {
        if (hit) this.#presses.push(hit.user)
      }
    }
    const tool = new StampTool()
    const plugin = definePlugin({
      id: 'sandbox',
      setup: (ctx) => ctx.tools.add(tool),
    })
    const { viewer } = make('text-simple', { plugins: [plugin] })
    const { engine } = await ready(viewer)
    await until(() => engine.viewport.hostFor(0) !== undefined)
    const b = createToolButton(viewer, 'sandbox.stamp')
    viewer.element.append(b)
    await until(() => !b.disabled)
    b.click()
    expect(engine.tools.active.get()).toBe('sandbox.stamp')
    const scroll = viewer.element.querySelector<HTMLElement>('.ink-scroll')!
    expect(scroll.closest<HTMLElement>('[data-ink-tool]')?.style.cursor).toBe('crosshair')
    const h = engine.viewport.hostFor(0)!.getBoundingClientRect()
    pointer(scroll, 'pointerdown', h.left + 200, h.top + 100)
    pointer(scroll, 'pointerup', h.left + 200, h.top + 100)
    expect(tool.presses).toHaveLength(1)
    expect(tool.id).toBe('stamp')
  })

  it('a plain-object plugin tool keeps state on itself between presses', async () => {
    const tool: Tool & { pressedAt?: number; released?: number[] } = {
      id: 'probe',
      label: 'Probe',
      cursor: 'crosshair',
      activate() {},
      deactivate() {},
      onPointerDown(e) {
        this.pressedAt = e.clientX
        return true
      },
      onPointerUp() {
        ;(this.released ??= []).push(this.pressedAt!)
      },
    }
    const plugin = definePlugin({ id: 'sandbox', setup: (ctx) => ctx.tools.add(tool) })
    const { viewer } = make('text-simple', { plugins: [plugin] })
    const { engine } = await ready(viewer)
    await until(() => engine.viewport.hostFor(0) !== undefined)
    engine.tools.set('sandbox.probe')
    const scroll = viewer.element.querySelector<HTMLElement>('.ink-scroll')!
    const h = engine.viewport.hostFor(0)!.getBoundingClientRect()
    pointer(scroll, 'pointerdown', h.left + 200, h.top + 100)
    pointer(scroll, 'pointerup', h.left + 200, h.top + 100)
    expect(tool.released).toEqual([h.left + 200])
  })

  it('plugin records undo with annotations in createViewer', async () => {
    let store: Readable<RecordStore<{ id: string }> | null> | undefined
    const plugin = definePlugin({
      id: 'sandbox',
      setup(ctx) {
        store = ctx.store<{ id: string }>('marks')
        ctx.onAnnotationEdit((edit) => {
          if (edit.kind === 'add') store?.get()?.add({ id: edit.annotation.id })
        })
      },
    })
    const { viewer } = make('annotated-notes-threaded', { plugins: [plugin] })
    const { doc } = await ready(viewer)
    const a = doc.annotations.add({
      type: 'square',
      page: 0,
      rect: { x: 10, y: 10, width: 40, height: 40 },
    })
    expect(
      store
        ?.get()
        ?.list.get()
        .map((r) => r.id)
    ).toEqual([a.id])
    doc.history.undo()
    expect(store?.get()?.list.get()).toEqual([])
    doc.history.redo()
    expect(
      store
        ?.get()
        ?.list.get()
        .map((r) => r.id)
    ).toEqual([a.id])
  })

  it('a command batching with no document open runs its function', async () => {
    const fn = vi.fn()
    const plugin = definePlugin({
      id: 'sandbox',
      setup(ctx) {
        ctx.commands.add({
          id: 'work',
          label: 'Do work',
          enabled: writable(true),
          run: () => ctx.history.batch(fn),
        })
      },
    })
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { viewer } = make('annotated-notes-threaded', { plugins: [plugin] })
    expect(viewer.document.get()).toBeNull()
    await viewer.commands.get('sandbox.work')!.run()
    expect(fn).toHaveBeenCalledOnce()
    expect(error).not.toHaveBeenCalled()
    error.mockRestore()
  })

  it('opening another document gives plugins fresh stores', async () => {
    let store: Readable<RecordStore<{ id: string }> | null> | undefined
    const plugin = definePlugin({
      id: 'sandbox',
      setup(ctx) {
        store = ctx.store<{ id: string }>('marks')
      },
    })
    const { viewer } = make('annotated-notes-threaded', { plugins: [plugin] })
    const first = await ready(viewer)
    const firstStore = store!.get()!
    firstStore.add({ id: 'one' })
    viewer.open(fixtureUrl('annotated-notes-threaded'))
    await until(
      () => viewer.document.get() !== null && viewer.document.get() !== first.doc
    )
    const second = store!.get()!
    expect(second).not.toBe(firstStore)
    expect(second.list.get()).toEqual([])
    // The new document's history tracks the new store.
    const doc = viewer.document.get()!
    second.add({ id: 'two' })
    doc.history.undo()
    expect(second.list.get()).toEqual([])
  })
})

describe('forms', () => {
  const PNG =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAMAAAABCAYAAAAb4BS0AAAADklEQVR4nGP4z8DwH4YBJuYF+2EsXwgAAAAASUVORK5CYII='
  const IMAGE: SignatureTemplate = {
    id: 'sig-img',
    kind: 'image',
    imagedata: PNG,
    aspect: 3,
  }

  const widgetBox = (viewer: Viewer, field: string): HTMLElement | null =>
    viewer.element.querySelector<HTMLElement>(
      `[data-ink-form-layer] [data-ink-field="${field}"]`
    )
  const fieldMenu = (field: string): HTMLElement | null =>
    document.querySelector<HTMLElement>(`[data-ink-sign-field-menu="${field}"]`)

  async function signatures(opts: Partial<CreateViewerOptions> = {}) {
    const storage = createMemoryStorage({ signatures: [IMAGE] })
    const store = createStorageSignatureStore(storage)
    const { viewer, host } = make('form-fields', { storage, ...opts })
    const { doc, engine } = await ready(viewer)
    await until(() => engine.signatures.templates.get().length === 1)
    const sig = doc.form.fields.get().find((f) => f.name === 'sig')!
    engine.viewport.scrollToRect(0, sig.widgets[0]!.rect)
    await until(() => widgetBox(viewer, 'sig') !== null)
    const box = widgetBox(viewer, 'sig')!
    const button = box.querySelector<HTMLButtonElement>('[data-ink-sign-field]')!
    return { viewer, host, doc, engine, store, box, button }
  }

  it('clicking an empty signature field opens the signature menu anchored to it', async () => {
    const { viewer, box, button } = await signatures()
    expect(viewer.form.get()).toBe(viewer.document.get()!.form)
    expect(button.textContent).toBe('Sign')
    expect(button.getAttribute('aria-label')).toBe('Sign this field: sig')
    button.click()
    const menu = fieldMenu('sig')!
    expect(menu.getAttribute('role')).toBe('menu')
    expect(menu.getAttribute('data-ink-menu')).toBe('signature')
    expect(menu.querySelectorAll('.ink-signature-item')).toHaveLength(1)
    expect(menu.querySelector('[data-ink-signature-create]')).not.toBeNull()
    const b = box.getBoundingClientRect()
    const m = menu.getBoundingClientRect()
    expect(Math.abs(m.left - Math.max(8, b.left))).toBeLessThanOrEqual(1)
    expect(
      Math.abs(m.top - (b.bottom + 6)) <= 1 || Math.abs(m.bottom - (b.top - 6)) <= 1
    ).toBe(true)
    // The first signature has focus, as in the toolbar's menu.
    expect(document.activeElement?.classList.contains('ink-signature-item')).toBe(true)
    expect(button.getAttribute('aria-expanded')).toBe('true')
    // Closed, the button is no menu trigger: it keeps no menu state.
    await userEvent.keyboard('{Escape}')
    expect(fieldMenu('sig')).toBeNull()
    expect(button.hasAttribute('aria-expanded')).toBe(false)
    expect(button.hasAttribute('data-state')).toBe(false)
  })

  it('an open signature menu closes when redaction marks start being applied', async () => {
    const { viewer, doc, button } = await signatures({ onError: () => undefined })
    button.click()
    expect(fieldMenu('sig')).not.toBeNull()
    let fail!: () => void
    vi.spyOn(doc, '_applyRedactions').mockReturnValue(
      new Promise<never>((_, reject) => {
        fail = () => reject(new InkError('RedactionFailed', 'held', { stage: 'apply' }))
      })
    )
    const applying = viewer.applyRedactions()
    await until(() => redactionBusy(doc).get())
    expect(fieldMenu('sig')).toBeNull()
    fail()
    await expect(applying).resolves.toBeNull()
    button.click()
    expect(fieldMenu('sig')).not.toBeNull()
  })

  it('an open signature menu closes when the document stops, and focus moves from it to the notice’s button', async () => {
    const stop = stoppableEngines()
    cleanup.push(() => stop.restore())
    const { viewer, doc, button } = await signatures({ onError: () => undefined })
    button.click()
    expect(fieldMenu('sig')).not.toBeNull()
    // Focus is in the menu, a panel of its own outside the pages.
    expect(fieldMenu('sig')!.contains(document.activeElement)).toBe(true)
    expect(viewer.element.contains(document.activeElement)).toBe(false)
    await stop.stop(doc)
    expect(fieldMenu('sig')).toBeNull()
    const retry = viewer.element.querySelector<HTMLElement>('[data-ink-engine-retry]')
    expect(retry).not.toBeNull()
    await until(() => document.activeElement === retry)
    // Once started again the field opens its menu as before.
    stop.allow()
    retry!.click()
    await until(() => !doc.engineStopped.get())
    button.click()
    expect(fieldMenu('sig')).not.toBeNull()
  })

  it('picking a template signs the field', async () => {
    const { viewer, doc, button } = await signatures()
    button.click()
    fieldMenu('sig')!.querySelector<HTMLButtonElement>('.ink-signature-item')!.click()
    expect(fieldMenu('sig')).toBeNull()
    const value = doc.form.get('sig') as { signature: string }
    expect(typeof value.signature).toBe('string')
    const a = doc.annotations.get(value.signature)!
    expect(a).toMatchObject({ type: 'stamp', subject: 'Signature', imagedata: PNG })
    // Signed: no "Sign", and the signature shows over the box, pinned.
    expect(button.textContent).toBe('')
    expect(button.hasAttribute('data-ink-signed')).toBe(true)
    expect(button.getAttribute('aria-label')).toBe('sig')
    expect(button.hasAttribute('aria-expanded')).toBe(false)
    expect(button.hasAttribute('data-state')).toBe(false)
    expect(document.activeElement).toBe(button)
    await until(() => annotationEl(viewer, a.id) !== null)
    expect(annotationEl(viewer, a.id)!.hasAttribute('data-ink-pinned')).toBe(true)
    // A signed field asks nothing more.
    button.click()
    expect(fieldMenu('sig')).toBeNull()
    // One undo step.
    doc.history.undo()
    expect(doc.form.get('sig')).toBeUndefined()
    expect(doc.annotations.get(a.id)).toBeUndefined()
    expect(button.textContent).toBe('Sign')
  })

  it('a signature created from the field menu signs the field', async () => {
    const { doc, store, button } = await signatures()
    button.click()
    fieldMenu('sig')!
      .querySelector<HTMLButtonElement>('[data-ink-signature-create]')!
      .click()
    const dialog = document.querySelector<HTMLElement>('[data-ink-signature-dialog]')!
    const pad = dialog.querySelector('[data-ink-signature-pad]')!
    const r = pad.getBoundingClientRect()
    const at = (type: string, x: number, y: number) =>
      pad.dispatchEvent(
        new PointerEvent(type, {
          clientX: r.left + x,
          clientY: r.top + y,
          bubbles: true,
          pointerId: 3,
          buttons: type === 'pointerup' ? 0 : 1,
          isPrimary: true,
        })
      )
    at('pointerdown', 10, 40)
    at('pointermove', 60, 10)
    at('pointermove', 120, 50)
    at('pointerup', 120, 50)
    dialog.querySelector<HTMLButtonElement>('[data-ink-signature-save]')!.click()
    await until(() => doc.form.get('sig') !== undefined)
    expect(await store.list()).toHaveLength(2)
    const { signature } = doc.form.get('sig') as { signature: string }
    expect(doc.annotations.get(signature)?.type).toBe('ink')
    expect(document.activeElement).toBe(button)
  })

  it('an annotation over a field takes presses on its shape; the field takes the rest', async () => {
    const { viewer, doc, box, button } = await signatures({ tool: 'select' })
    button.click()
    fieldMenu('sig')!.querySelector<HTMLButtonElement>('.ink-signature-item')!.click()
    const { signature: id } = doc.form.get('sig') as { signature: string }
    await until(() => annotationEl(viewer, id)?.querySelector('.ink-stamp') !== null)
    const el = annotationEl(viewer, id)!
    const s = el.getBoundingClientRect()
    const b = box.getBoundingClientRect()
    const hit = (x: number, y: number) => document.elementFromPoint(x, y)
    expect(
      hit(s.left + s.width / 2, s.top + s.height / 2)?.closest('[data-annotation]')
    ).toBe(el)
    expect(hit(b.left + 2, b.top + 2)?.closest('[data-ink-widget]')).toBe(box)

    // The signature selects for deletion, but has no handles to move or resize it.
    await userEvent.click(el.querySelector('rect[data-ink-hit-area]')!)
    expect(doc.annotations.selection.get()).toEqual([id])
    expect(el.querySelectorAll('[data-handle]')).toHaveLength(0)
    expect(document.activeElement).toBe(el)
    await userEvent.keyboard('{Delete}')
    expect(doc.annotations.get(id)).toBeUndefined()
    expect(doc.form.get('sig')).toBeUndefined()
    expect(button.textContent).toBe('Sign')

    // Any annotation over a field works the same; unpinned, it gets its handles.
    const name = doc.form.fields.get().find((f) => f.name === 'name')!.widgets[0]!
    const stamp = doc.annotations.add({
      type: 'stamp',
      page: 0,
      imagedata: PNG,
      rect: {
        x: name.rect.x + 20,
        y: name.rect.y,
        width: name.rect.height * 3,
        height: name.rect.height,
      },
    })
    viewer.viewport.get()!.scrollToRect(0, name.rect)
    await until(
      () => annotationEl(viewer, stamp.id)?.querySelector('.ink-stamp') !== null
    )
    await settle()
    const over = annotationEl(viewer, stamp.id)!
    const o = over.getBoundingClientRect()
    const nameBox = widgetBox(viewer, 'name')!.getBoundingClientRect()
    expect(
      hit(o.left + o.width / 2, o.top + o.height / 2)?.closest('[data-annotation]')
    ).toBe(over)
    expect(
      hit(nameBox.left + 4, nameBox.top + nameBox.height / 2)?.closest('input')
    ).toBe(widgetBox(viewer, 'name')!.querySelector('input'))
    await userEvent.click(over.querySelector('rect[data-ink-hit-area]')!)
    expect(doc.annotations.selection.get()).toEqual([stamp.id])
    expect(over.querySelectorAll('[data-handle]').length).toBeGreaterThan(0)
  })

  it('onAction receives a form submit action', async () => {
    const onAction = vi.fn()
    const { viewer } = make('form-scripted', { onAction })
    await ready(viewer)
    await until(() => widgetBox(viewer, 'send') !== null)
    widgetBox(viewer, 'send')!.querySelector<HTMLButtonElement>('button')!.click()
    expect(onAction).toHaveBeenCalledTimes(1)
    expect(onAction.mock.calls[0]![0]).toMatchObject({
      kind: 'submit',
      url: 'https://example.com/xfdf',
      format: 'xfdf',
    })
  })

  it('shows a script alert, and reports script errors to onError', async () => {
    const onError = vi.fn()
    const { viewer } = make('form-scripted', { onError })
    const { doc } = await ready(viewer)
    await until(() => widgetBox(viewer, 'hello') !== null)
    const hello = widgetBox(viewer, 'hello')!.querySelector<HTMLButtonElement>('button')!
    hello.focus()
    hello.click()
    await until(() => document.querySelector('[data-ink-form-alert]') !== null)
    const alert = document.querySelector<HTMLElement>('[data-ink-form-alert]')!
    expect(alert.querySelector('[data-ink-form-alert-message]')!.textContent).toBe(
      'Hello'
    )
    expect(document.activeElement).toBe(alert.querySelector('[data-ink-form-alert-ok]'))
    await userEvent.keyboard('{Escape}')
    expect(document.querySelector('[data-ink-form-alert]')).toBeNull()
    expect(document.activeElement).toBe(hello)

    const error = new InkError('FormScriptError', 'A form script failed')
    doc.form._error(error)
    expect(onError).toHaveBeenCalledWith(error)
  })

  it('Escape closes a validator’s alert, and a second Escape puts the value back', async () => {
    const { viewer } = make('form-range')
    const { doc } = await ready(viewer)
    await until(() => widgetBox(viewer, 'score') !== null)
    const score = widgetBox(viewer, 'score')!.querySelector('input')!
    await userEvent.click(score)
    await userEvent.keyboard('7{Enter}')
    expect(doc.form.get('score')).toBe('7')
    await userEvent.keyboard('{Backspace}50{Enter}')
    await until(() => document.querySelector('[data-ink-form-alert]') !== null)
    expect(score.getAttribute('aria-invalid')).toBe('true')
    // The first Escape is the alert's: the refused text stays, still marked.
    await userEvent.keyboard('{Escape}')
    expect(document.querySelector('[data-ink-form-alert]')).toBeNull()
    expect(document.activeElement).toBe(score)
    expect(score.value).toBe('50')
    expect(score.getAttribute('aria-invalid')).toBe('true')
    // The second is the field's: the committed value comes back, unmarked, and focus stays.
    await userEvent.keyboard('{Escape}')
    expect(score.value).toBe('7')
    expect(score.hasAttribute('aria-invalid')).toBe(false)
    expect(document.activeElement).toBe(score)
    expect(doc.form.get('score')).toBe('7')
    // Typing goes on from the committed value.
    await userEvent.keyboard('{End}{Backspace}3{Enter}')
    expect(doc.form.get('score')).toBe('3')
  })

  it('keeps a value a validator refuses with an alert, and validates it once', async () => {
    const { viewer } = make('form-range')
    const { doc } = await ready(viewer)
    const alerts: string[] = []
    doc.form.on('alert', (m) => alerts.push(m))
    await until(() => widgetBox(viewer, 'score') !== null)
    const score = widgetBox(viewer, 'score')!.querySelector('input')!
    await userEvent.click(score)
    await userEvent.keyboard('50{Enter}')
    await until(() => document.querySelector('[data-ink-form-alert]') !== null)
    expect(alerts).toHaveLength(1)
    expect(doc.form.get('score')).toBe('')
    expect(score.value).toBe('50')
    expect(score.getAttribute('aria-invalid')).toBe('true')
    await userEvent.keyboard('{Escape}')
    expect(document.querySelector('[data-ink-form-alert]')).toBeNull()
    expect(document.activeElement).toBe(score)
    expect(score.value).toBe('50')
    // Typing builds on the kept text.
    await userEvent.keyboard('{Backspace}{Enter}')
    expect(doc.form.get('score')).toBe('5')
    expect(score.hasAttribute('aria-invalid')).toBe(false)

    // Refused again, then left: the stored value shows, and Validate does not run twice.
    score.select()
    await userEvent.keyboard('99{Enter}')
    await until(() => alerts.length === 2)
    await userEvent.keyboard('{Escape}')
    expect(score.value).toBe('99')
    const note = widgetBox(viewer, 'note')!.querySelector('input')!
    await userEvent.click(note)
    expect(alerts).toHaveLength(2)
    expect(score.value).toBe('5')
  })

  it('reports a sandbox that fails while the document opens to onError', async () => {
    vi.spyOn(sandboxLoader, 'load').mockRejectedValue(new Error('offline'))
    cleanup.push(() => vi.restoreAllMocks())
    const onError = vi.fn<(e: InkError) => void>()
    const { viewer } = make('form-scripted', { onError })
    await ready(viewer)
    await until(() => onError.mock.calls.length > 0)
    expect(onError.mock.calls.map(([e]) => e.code)).toEqual(['FormScriptError'])
  })

  it('reports an error from while the document opened only after onReady', async () => {
    vi.spyOn(sandboxLoader, 'load').mockRejectedValue(new Error('offline'))
    cleanup.push(() => vi.restoreAllMocks())
    const heard: string[] = []
    const { viewer } = make('form-scripted', {
      onReady: () => heard.push('ready'),
      onError: (e) => heard.push(e.code),
    })
    await ready(viewer)
    await until(() => heard.length > 1)
    expect(heard).toEqual(['ready', 'FormScriptError'])
  })

  it('keeps open-time errors for onError when onReady listens to the form too', async () => {
    vi.spyOn(sandboxLoader, 'load').mockRejectedValue(new Error('offline'))
    cleanup.push(() => vi.restoreAllMocks())
    const heard: string[] = []
    const { viewer } = make('form-scripted', {
      onReady: (doc) => {
        doc.form.on('error', (e) => heard.push(`host ${e.code}`))
      },
      onError: (e) => heard.push(e.code),
    })
    await ready(viewer)
    await until(() => heard.includes('FormScriptError'))
    expect(heard).toEqual(['FormScriptError'])
  })

  it('controlled fields round-trip through onFieldsChange', async () => {
    const onChange = vi.fn<(next: FieldValues, change: FieldsChange) => void>()
    const { viewer } = make('form-fields', {
      fields: { mode: 'controlled', initial: { name: 'Ada' }, onChange },
    })
    await ready(viewer)
    const form = viewer.form.get()!
    expect(form.get('name')).toBe('Ada')
    await until(() => widgetBox(viewer, 'name') !== null)
    const input = widgetBox(viewer, 'name')!.querySelector('input')!
    expect(input.value).toBe('Ada')
    await userEvent.click(input)
    await userEvent.keyboard('{End}x{Enter}')
    expect(onChange).toHaveBeenCalledTimes(1)
    const [next, change] = onChange.mock.calls[0]!
    expect(next).toMatchObject({ name: 'Adax' })
    expect(change).toEqual({ kind: 'commit', names: ['name'] })
    // The host pushes back what it heard: nothing more is reported.
    form.setControlledValue(next)
    expect(onChange).toHaveBeenCalledTimes(1)
    // The host's own push wins and shows.
    form.setControlledValue({ ...next, name: 'Bo' })
    expect(form.get('name')).toBe('Bo')
    input.blur()
    await until(() => input.value === 'Bo')
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('createViewer takes a controlled annotation list', async () => {
    // Borrow a complete annotation from an uncontrolled viewer.
    const donorViewer = make('text-simple').viewer
    const donor = await ready(donorViewer)
    const seed = donor.doc.annotations.add({
      type: 'highlight',
      page: 0,
      quads: [
        {
          p1: { x: 72, y: 715 },
          p2: { x: 300, y: 715 },
          p3: { x: 72, y: 695 },
          p4: { x: 300, y: 695 },
        },
      ],
    })
    donorViewer.destroy()
    const onChange = vi.fn<(next: Annotation[], change: AnnotationChange) => void>()
    let hostList: Annotation[] = [seed]
    const hooks: { onReady?: (doc: InkDocument) => void } = {}
    const { viewer } = make('text-simple', {
      annotations: { mode: 'controlled', initial: [seed], onChange },
      onReady: (doc) => hooks.onReady?.(doc),
    })
    const { doc } = await ready(viewer)
    await until(() => annotationEl(viewer, seed.id) !== null)
    expect(doc.annotations.mode).toBe('controlled')

    const note = doc.annotations.add({
      type: 'text',
      page: 0,
      rect: { x: 400, y: 600, width: 20, height: 20 },
    })
    expect(onChange).toHaveBeenCalledTimes(1)
    const [next] = onChange.mock.calls[0]!
    expect(next.map((a) => a.id)).toEqual([seed.id, note.id])
    // The host has not pushed yet, so the viewer shows nothing new.
    expect(annotationEl(viewer, note.id)).toBeNull()
    doc.annotations.setControlledValue(next)
    await until(() => annotationEl(viewer, note.id) !== null)
    expect(onChange).toHaveBeenCalledTimes(1)
    hostList = next

    // A reopened document starts from `initial`; the host pushes its own list in onReady.
    let startedWith: string[] = []
    hooks.onReady = (d) => {
      startedWith = d.annotations.list.get().map((a) => a.id)
      d.annotations.setControlledValue(hostList)
    }
    viewer.open(fixtureUrl('text-simple'))
    await until(() => viewer.document.get() !== doc && viewer.document.get() !== null)
    const reopened = viewer.document.get()!
    await until(() => annotationEl(viewer, note.id) !== null)
    expect(reopened.annotations.list.get().map((a) => a.id)).toEqual([seed.id, note.id])
    onChange.mockClear()
    expect(startedWith).toEqual([seed.id])
    reopened.annotations.remove(note.id)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange.mock.calls.at(-1)![0].map((a) => a.id)).toEqual([seed.id])
  })

  it('formHighlight false turns the tint off', async () => {
    const { viewer } = make('form-fields', { formHighlight: false })
    await ready(viewer)
    await until(() => viewer.element.querySelector('[data-ink-form-layer]') !== null)
    expect(
      viewer.element
        .querySelector('[data-ink-form-layer]')!
        .getAttribute('data-ink-form-highlight')
    ).toBe('off')
  })

  it('setFormHighlight applies to the open document and the next one', async () => {
    const { viewer } = make('form-fields', { formHighlight: false })
    await ready(viewer)
    await until(() => viewer.element.querySelector('[data-ink-form-layer]') !== null)
    const layer = () =>
      viewer.element
        .querySelector('[data-ink-form-layer]')!
        .getAttribute('data-ink-form-highlight')
    const scroll = viewer.element.querySelector<HTMLElement>('[data-ink-scroll]')!
    const doc = viewer.document.get()
    expect(scroll.dataset.inkFormHighlight).toBe('off')
    viewer.setFormHighlight(true)
    expect(layer()).toBe('on')
    expect(scroll.dataset.inkFormHighlight).toBeUndefined()
    // No new document: the open one keeps going.
    expect(viewer.document.get()).toBe(doc)
    viewer.setFormHighlight(false)
    expect(layer()).toBe('off')
    expect(scroll.dataset.inkFormHighlight).toBe('off')
    viewer.setFormHighlight(true)
    viewer.open(fixtureUrl('form-fields'))
    await until(
      () => viewer.document.get() !== doc && viewer.status.get().state === 'ready'
    )
    await until(() => viewer.element.querySelector('[data-ink-form-layer]') !== null)
    expect(layer()).toBe('on')
  })

  it('viewer.form is null until a document is ready', async () => {
    const { viewer } = make('form-fields')
    expect(viewer.form.get()).toBeNull()
    await ready(viewer)
    expect(viewer.form.get()).not.toBeNull()
    viewer.destroy()
    expect(viewer.form.get()).toBeNull()
  })
})

describe('undo and redo keys', () => {
  const chord = (el: Element, init: KeyboardEventInit): KeyboardEvent => {
    const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
    el.dispatchEvent(e)
    return e
  }
  const square = (doc: InkDocument) =>
    doc.annotations.add({
      type: 'square',
      page: 0,
      rect: { x: 300, y: 100, width: 40, height: 40 },
    })

  it('leaves the file keys it is told not to take', async () => {
    const { viewer } = make('form-fields', { fileKeys: { save: false } })
    await ready(viewer)
    expect(chord(viewer.element, { key: 's', ctrlKey: true }).defaultPrevented).toBe(
      false
    )
    const off = make('form-fields', { fileKeys: false }).viewer
    await ready(off)
    expect(chord(off.element, { key: 's', metaKey: true }).defaultPrevented).toBe(false)
    expect(chord(off.element, { key: 'p', ctrlKey: true }).defaultPrevented).toBe(false)
  })

  it('undo with Ctrl or Cmd+Z, redo with Ctrl or Cmd+Shift+Z and Ctrl+Y', async () => {
    const { viewer } = make('form-fields')
    const { doc } = await ready(viewer)
    const root = viewer.element
    doc.form.set({ name: 'Ada' })
    expect(chord(root, { key: 'z', ctrlKey: true }).defaultPrevented).toBe(true)
    expect(doc.form.get('name')).toBe('Sam')
    chord(root, { key: 'Z', ctrlKey: true, shiftKey: true })
    expect(doc.form.get('name')).toBe('Ada')
    chord(root, { key: 'z', metaKey: true })
    expect(doc.form.get('name')).toBe('Sam')
    chord(root, { key: 'z', metaKey: true, shiftKey: true })
    expect(doc.form.get('name')).toBe('Ada')
    chord(root, { key: 'z', ctrlKey: true })
    chord(root, { key: 'y', ctrlKey: true })
    expect(doc.form.get('name')).toBe('Ada')
    // Alt chords and Cmd+Y are not the shortcut.
    expect(chord(root, { key: 'z', ctrlKey: true, altKey: true }).defaultPrevented).toBe(
      false
    )
    chord(root, { key: 'y', metaKey: true })
    expect(doc.form.get('name')).toBe('Ada')
  })

  it('act only while the Undo or Redo button is enabled', async () => {
    const { viewer } = make('form-fields')
    const { doc } = await ready(viewer)
    const undo = createUndo(viewer)
    const redo = createRedo(viewer)
    expect(undo.disabled).toBe(true)
    expect(chord(viewer.element, { key: 'z', ctrlKey: true }).defaultPrevented).toBe(
      false
    )
    expect(chord(viewer.element, { key: 'y', ctrlKey: true }).defaultPrevented).toBe(
      false
    )
    doc.form.set({ name: 'Ada' })
    expect(undo.disabled).toBe(false)
    expect(chord(viewer.element, { key: 'z', ctrlKey: true }).defaultPrevented).toBe(true)
    expect(redo.disabled).toBe(false)
    expect(undo.disabled).toBe(true)
    expect(chord(viewer.element, { key: 'z', ctrlKey: true }).defaultPrevented).toBe(
      false
    )
  })

  it('work from a toolbar in the root, a checkbox and an annotation', async () => {
    const { viewer } = make('form-fields')
    const { doc } = await ready(viewer)
    const bar = createToolbar()
    const undo = createUndo(viewer)
    bar.append(createToolButton(viewer, 'select'), undo)
    viewer.element.prepend(bar)
    doc.form.set({ name: 'Ada' })
    doc.form.set({ name: 'Grace' })
    await userEvent.click(undo)
    expect(doc.form.get('name')).toBe('Ada')
    // Focus is on the Undo button, which still has a step to undo.
    expect(document.activeElement).toBe(undo)
    await userEvent.keyboard('{ControlOrMeta>}z{/ControlOrMeta}')
    expect(doc.form.get('name')).toBe('Sam')
    bar.querySelector<HTMLElement>('[data-tool="select"]')!.focus()
    await userEvent.keyboard('{ControlOrMeta>}{Shift>}z{/Shift}{/ControlOrMeta}')
    expect(doc.form.get('name')).toBe('Ada')
    await userEvent.keyboard('{Control>}y{/Control}')
    expect(doc.form.get('name')).toBe('Grace')

    const root = viewer.element
    await until(() => root.querySelector('[data-ink-field="agree"] button') !== null)
    const agree = root.querySelector<HTMLElement>('[data-ink-field="agree"] button')!
    const before = doc.form.get('agree')
    await userEvent.click(agree)
    expect(doc.form.get('agree')).not.toEqual(before)
    await userEvent.keyboard('{ControlOrMeta>}z{/ControlOrMeta}')
    expect(doc.form.get('agree')).toEqual(before)

    const s = square(doc)
    await until(() => root.querySelector(`[data-annotation="${s.id}"]`) !== null)
    root.querySelector<HTMLElement>(`[data-annotation="${s.id}"]`)!.focus()
    await userEvent.keyboard('{ControlOrMeta>}z{/ControlOrMeta}')
    expect(doc.annotations.get(s.id)).toBeUndefined()
  })

  it('keep focus in the viewer when Undo undoes the only step, so Shift+Z redoes', async () => {
    const { viewer } = make('form-fields')
    const { doc } = await ready(viewer)
    // A toolbar outside the root, as a host may place it.
    const bar = createToolbar()
    const undo = createUndo(viewer)
    bar.append(undo)
    document.body.append(bar)
    cleanup.push(() => bar.remove())
    doc.form.set({ name: 'Ada' })
    await userEvent.click(undo)
    expect(doc.form.get('name')).toBe('Sam')
    expect(undo.disabled).toBe(true)
    const scroll = viewer.element.querySelector('[data-ink-scroll]')
    expect(document.activeElement).toBe(scroll)
    await userEvent.keyboard('{ControlOrMeta>}{Shift>}z{/Shift}{/ControlOrMeta}')
    expect(doc.form.get('name')).toBe('Ada')
    // The same from the key with focus on Undo, in a toolbar inside the root.
    viewer.element.prepend(bar)
    undo.focus()
    await userEvent.keyboard('{ControlOrMeta>}z{/ControlOrMeta}')
    expect(doc.form.get('name')).toBe('Sam')
    expect(document.activeElement).toBe(scroll)
  })

  it('ignore a chord while composing text, and one already handled', async () => {
    const { viewer } = make('form-fields')
    const { doc } = await ready(viewer)
    doc.form.set({ name: 'Ada' })
    expect(
      chord(viewer.element, { key: 'z', ctrlKey: true, isComposing: true })
        .defaultPrevented
    ).toBe(false)
    expect(doc.form.get('name')).toBe('Ada')
    const scroll = viewer.element.querySelector<HTMLElement>('[data-ink-scroll]')!
    const handled = (e: Event) => e.preventDefault()
    scroll.addEventListener('keydown', handled)
    chord(scroll, { key: 'z', ctrlKey: true })
    scroll.removeEventListener('keydown', handled)
    expect(doc.form.get('name')).toBe('Ada')
    expect(doc.history.canUndo.get()).toBe(true)
  })

  it('leave the keys to a text field inside a shadow root', async () => {
    const { viewer } = make('form-fields')
    const { doc } = await ready(viewer)
    doc.form.set({ name: 'Ada' })
    const host = document.createElement('div')
    const input = document.createElement('input')
    host.attachShadow({ mode: 'open' }).append(input)
    viewer.element.append(host)
    const e = new KeyboardEvent('keydown', {
      key: 'z',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
      composed: true,
    })
    input.dispatchEvent(e)
    expect(e.defaultPrevented).toBe(false)
    expect(doc.form.get('name')).toBe('Ada')
    host.remove()
  })

  it('step back on each repeat of a held chord, and stop at the first step', async () => {
    const { viewer } = make('form-fields')
    const { doc } = await ready(viewer)
    doc.form.set({ name: 'Ada' })
    doc.form.set({ name: 'Grace' })
    const held = { key: 'z', ctrlKey: true, repeat: true }
    expect(chord(viewer.element, { key: 'z', ctrlKey: true }).defaultPrevented).toBe(true)
    expect(chord(viewer.element, held).defaultPrevented).toBe(true)
    expect(doc.form.get('name')).toBe('Sam')
    expect(chord(viewer.element, held).defaultPrevented).toBe(false)
  })

  it('leave the keys to a focused text field, a select and editable content', async () => {
    const { viewer } = make('form-fields')
    const { doc } = await ready(viewer)
    const root = viewer.element
    await until(() => root.querySelector('[data-ink-field="name"] input') !== null)
    doc.form.set({ name: 'Ada' })
    const input = root.querySelector<HTMLInputElement>('[data-ink-field="name"] input')!
    await userEvent.click(input)
    await userEvent.keyboard('{End}x')
    expect(input.value).toBe('Adax')
    await userEvent.keyboard('{ControlOrMeta>}z{/ControlOrMeta}')
    // The field's native undo took the typed letter back; the history kept its step.
    expect(input.value).toBe('Ada')
    expect(doc.form.get('name')).toBe('Ada')
    expect(doc.history.canUndo.get()).toBe(true)
    for (const el of [
      document.createElement('textarea'),
      document.createElement('select'),
      Object.assign(document.createElement('div'), { contentEditable: 'true' }),
    ]) {
      root.append(el)
      expect(chord(el, { key: 'z', ctrlKey: true }).defaultPrevented).toBe(false)
      el.remove()
    }
    expect(doc.form.get('name')).toBe('Ada')
  })

  it('undo annotations when the host controls the fields, as the Undo button does', async () => {
    const { viewer } = make('form-fields', {
      fields: { mode: 'controlled', initial: {}, onChange: () => undefined },
    })
    const { doc } = await ready(viewer)
    const undo = createUndo(viewer)
    const s = square(doc)
    expect(undo.disabled).toBe(false)
    expect(chord(viewer.element, { key: 'z', ctrlKey: true }).defaultPrevented).toBe(true)
    expect(doc.annotations.get(s.id)).toBeUndefined()
  })

  it('do nothing with history off', async () => {
    const { viewer } = make('form-fields', { history: false })
    const { doc } = await ready(viewer)
    doc.form.set({ name: 'Ada' })
    expect(chord(viewer.element, { key: 'z', ctrlKey: true }).defaultPrevented).toBe(
      false
    )
    expect(doc.form.get('name')).toBe('Ada')
  })

  it('stop when the viewer is destroyed', async () => {
    const { viewer } = make('form-fields')
    const { doc } = await ready(viewer)
    const root = viewer.element
    doc.form.set({ name: 'Ada' })
    const spy = vi.spyOn(doc.history, 'undo')
    viewer.destroy()
    chord(root, { key: 'z', ctrlKey: true })
    expect(spy).not.toHaveBeenCalled()
  })
})

describe('back and forward', () => {
  it('Back button follows history', async () => {
    const { viewer } = make('outline')
    const { engine } = await ready(viewer)
    const back = createBack(viewer)
    const forward = createForward(viewer)
    expect(back.getAttribute('aria-label')).toBe('Back')
    expect(back.hasAttribute('data-ink-back')).toBe(true)
    expect(forward.getAttribute('aria-label')).toBe('Forward')
    expect(forward.hasAttribute('data-ink-forward')).toBe(true)
    expect(back.disabled).toBe(true)
    expect(forward.disabled).toBe(true)

    await viewer.follow({ kind: 'resolved', dest: { page: 3, fit: 'fit' } })
    await until(() => engine.viewport.currentPage.get() === 3)
    expect(viewer.canGoBack.get()).toBe(true)
    expect(back.disabled).toBe(false)
    expect(forward.disabled).toBe(true)

    back.click()
    await until(() => engine.viewport.currentPage.get() === 0)
    expect(back.disabled).toBe(true)
    expect(forward.disabled).toBe(false)
    expect(viewer.canGoForward.get()).toBe(true)

    forward.click()
    await until(() => engine.viewport.currentPage.get() === 3)
    expect(forward.disabled).toBe(true)
    viewer.back()
    await until(() => engine.viewport.currentPage.get() === 0)
    viewer.forward()
    await until(() => engine.viewport.currentPage.get() === 3)
  })

  it('opening another document clears history', async () => {
    const { viewer } = make('outline')
    await ready(viewer)
    const back = createBack(viewer)
    await viewer.follow({ kind: 'named', action: 'LastPage' })
    expect(viewer.canGoBack.get()).toBe(true)
    expect(back.disabled).toBe(false)
    viewer.open(fixtureUrl('outline'))
    // Disabled while the next document loads, and still once it is ready.
    expect(back.disabled).toBe(true)
    await ready(viewer)
    expect(viewer.canGoBack.get()).toBe(false)
    expect(back.disabled).toBe(true)
  })

  it('form goto is undoable with Back', async () => {
    const { viewer } = make('form-goto')
    const { doc, engine } = await ready(viewer)
    const scroll = viewer.element.querySelector<HTMLElement>('[data-ink-scroll]')!
    // Partway down the first page: Back returns to this point, not to the page top.
    scroll.scrollTop = 200
    await settle()
    const widget = doc.form.fields.get().find((f) => f.name === 'explicit')!.widgets[0]!
    doc.form._dispatch({ widget: widget.id, name: 'Action' })
    await until(() => engine.viewport.currentPage.get() === 2)
    expect(viewer.canGoBack.get()).toBe(true)
    viewer.back()
    await until(() => engine.viewport.currentPage.get() === 0)
    expect(scroll.scrollTop).toBeCloseTo(200, 0)
  })

  it('onAction receives open-url and the viewer never opens it', async () => {
    const onAction = vi.fn()
    const { viewer } = make('outline', { onAction })
    await ready(viewer)
    const open = vi.spyOn(window, 'open')
    await viewer.follow({ kind: 'url', url: 'https://example.com/x', newWindow: false })
    expect(onAction).toHaveBeenCalledWith({
      kind: 'open-url',
      url: 'https://example.com/x',
      newWindow: false,
    })
    expect(open).not.toHaveBeenCalled()
    open.mockRestore()
  })
})

describe('a floating sidebar beside the viewer', () => {
  const style = document.createElement('style')
  beforeAll(() => {
    style.textContent = themeCss
    document.head.append(style)
  })
  afterAll(() => style.remove())

  /** A viewer in a 700px row with a right rail sidebar floating open over its pages. */
  async function floating(name: FixtureName, opts: Partial<CreateViewerOptions> = {}) {
    const row = document.createElement('div')
    row.style.cssText = 'display: flex; width: 700px; height: 600px'
    const host = document.createElement('div')
    host.style.cssText = 'flex: 1; min-width: 0; height: 600px; position: relative'
    row.append(host)
    document.body.append(row)
    const viewer = createViewer(host, {
      source: fixtureUrl(name),
      assets: browserAssets(),
      zoom: 1,
      ...opts,
    })
    const { element, controller } = createSidebar({
      side: 'right',
      panels: [{ id: 'pages', label: 'Pages' }],
      content: { pages: document.createElement('div') },
    })
    element.style.flex = 'none'
    row.append(element)
    cleanup.push(() => {
      controller.destroy()
      viewer.destroy()
      row.remove()
    })
    const { doc, engine } = await ready(viewer)
    await until(() => engine.pages.size > 0)
    await engine.pages.get(0)!.textLayer.ready
    // No room at the first measurement: it starts closed, so open it over the pages.
    await until(() => controller.state.get().open.length === 0)
    controller.toggle('pages')
    await until(() => element.hasAttribute('data-overlay'))
    /** A mouse tap at user-space `p` on page 0. */
    const tap = (p: { x: number; y: number }) => {
      const box = engine.viewport.hostFor(0)!.getBoundingClientRect()
      const css = engine.viewport.transformFor(0).toCss(p)
      const at = { x: box.left + css.x, y: box.top + css.y }
      const target = document.elementFromPoint(at.x, at.y)!
      expect(element.contains(target)).toBe(false)
      for (const type of ['pointerdown', 'pointerup'] as const)
        target.dispatchEvent(
          new PointerEvent(type, {
            clientX: at.x,
            clientY: at.y,
            bubbles: true,
            cancelable: true,
            pointerId: 1,
            pointerType: 'mouse',
            button: 0,
            buttons: type === 'pointerdown' ? 1 : 0,
            isPrimary: true,
          })
        )
      target.dispatchEvent(
        new MouseEvent('click', {
          clientX: at.x,
          clientY: at.y,
          bubbles: true,
          cancelable: true,
        })
      )
    }
    return { viewer, doc, engine, controller, tap }
  }

  it('the closing press does not draw', async () => {
    const { doc, engine, controller, tap } = await floating('links', {
      tools: allTools(),
    })
    engine.tools.set('draw')
    const inks = () => doc.annotations.list.get().filter((a) => a.type === 'ink').length
    const before = inks()
    tap({ x: 100, y: 300 })
    await settle()
    expect(controller.state.get().open).toEqual([])
    expect(inks()).toBe(before)
    // With the panel closed, the same tap draws a dot.
    tap({ x: 100, y: 300 })
    await until(() => inks() === before + 1)
  })

  it('the closing press does not follow a link', async () => {
    const onAction = vi.fn()
    const { controller, tap } = await floating('links', { onAction })
    // Example A, a URI link on page 0.
    tap({ x: 106, y: 645 })
    await settle()
    expect(controller.state.get().open).toEqual([])
    expect(onAction).not.toHaveBeenCalled()
    tap({ x: 106, y: 645 })
    await until(() => onAction.mock.calls.length > 0)
    expect(onAction).toHaveBeenCalledWith({
      kind: 'open-url',
      url: 'https://example.com/a',
      newWindow: false,
    })
  })
})

describe('applying redactions', () => {
  /** Makes `factory` the engine every document opened from here on uses; spread into options. */
  const using = (factory: () => Promise<CoreEngine>): Record<string, never> => {
    setEngineFactory(factory)
    return {}
  }

  /** The real engine, in this page. */
  const real = async () => (await import('@inkbar/engine')).createEngine()

  /**
   * The engines `make` makes, with the `redact` of each document opened in them waiting for
   * `gate`. The reader never calls it.
   */
  const gated =
    (make: () => Promise<CoreEngine>, gate?: Promise<void>) =>
    async (): Promise<CoreEngine> => {
      const engine = await make()
      return new Proxy(engine, {
        get(target, key) {
          const value: unknown = Reflect.get(target, key, target)
          if (key !== 'open')
            return typeof value === 'function'
              ? (value as (...a: unknown[]) => unknown).bind(target)
              : value
          return async (...args: Parameters<typeof engine.open>) => {
            const doc = await target.open(...args)
            return new Proxy(doc, {
              get(d, name) {
                const member: unknown = Reflect.get(d, name, d)
                if (typeof member !== 'function') return member
                const call = (member as (...a: unknown[]) => unknown).bind(d)
                if (name !== 'redact') return call
                return async (...a: unknown[]) => {
                  await gate
                  return call(...a)
                }
              },
            })
          }
        },
      })
    }

  /** The real engine, in this page; `gate` holds the apply until resolved. */
  const realEngine = (gate?: Promise<void>) => using(gated(real, gate))

  /** The real engine, whose check of the redacted file finds content under every mark. */
  const failingCheck = async (): Promise<CoreEngine> => {
    const engine = await real()
    return new Proxy(engine, {
      get(target, key) {
        if (key === 'checkRedaction')
          return async (...args: Parameters<typeof engine.checkRedaction>) => {
            const found = await target.checkRedaction(...args)
            return {
              ...found,
              candidates: found.candidates.map((c) => ({
                ...c,
                verdict: 'content-remains' as const,
              })),
            }
          }
        const value: unknown = Reflect.get(target, key, target)
        return typeof value === 'function'
          ? (value as (...a: unknown[]) => unknown).bind(target)
          : value
      },
    })
  }

  /** A mark over SECRET-ALPHA in `redact-text`: the fixture's region. */
  const markSecret = (doc: InkDocument) =>
    doc.annotations.add({
      type: 'redact',
      page: 0,
      rect: { x: 45, y: 190, width: 170, height: 35 },
    })
  const addSquare = (doc: InkDocument) =>
    doc.annotations.add({
      type: 'square',
      page: 0,
      rect: { x: 300, y: 400, width: 100, height: 60 },
    })

  /** Resolves once the viewer shows a document other than `doc`, ready. */
  async function reopened(viewer: Viewer, doc: InkDocument): Promise<InkDocument> {
    await until(
      () =>
        viewer.document.get() !== null &&
        viewer.document.get() !== doc &&
        viewer.status.get().state === 'ready' &&
        viewer.engine.get() !== null,
      15_000
    )
    return viewer.document.get()!
  }

  const alertText = () =>
    document.querySelector('[data-ink-form-alert-message]')?.textContent ?? null
  const dialog = () => document.querySelector<HTMLElement>('[data-ink-redaction-dialog]')

  afterEach(() => {
    setEngineFactory(undefined)
    vi.restoreAllMocks()
    document.querySelectorAll('[data-ink-form-alert]').forEach((a) => a.remove())
  })

  it('applies, tells the host and reopens at the same page and zoom', async () => {
    const onRedacted = vi.fn<(e: { bytes: Uint8Array; result: unknown }) => void>()
    const { viewer } = make('text-simple', {
      ...realEngine(),
      tools: allTools(),
      onRedacted,
    })
    const control = createApplyRedactionsButton(viewer)
    viewer.element.prepend(control)
    const { doc, engine } = await ready(viewer)
    expect(control.textContent).toBe('Apply redactions')
    doc.annotations.add({
      type: 'redact',
      page: 1,
      rect: { x: 72, y: 600, width: 200, height: 40 },
    })
    engine.viewport.setZoom(1.5)
    engine.viewport.setRotation(90)
    engine.viewport.scrollToPage(1)
    engine.tools.set('redact-area')
    await until(() => viewer.viewport.get()!.currentPage.get() === 1)

    control.focus()
    control.click()
    await until(() => dialog() !== null)
    expect(dialog()!.textContent).toContain(
      'This removes the content under 1 mark on 1 page.'
    )
    dialog()!.querySelector<HTMLButtonElement>('[data-ink-redaction-confirm]')!.click()
    expect(dialog()).toBeNull()

    const next = await reopened(viewer, doc)
    expect(onRedacted).toHaveBeenCalledTimes(1)
    const [{ bytes, result }] = onRedacted.mock.calls[0]!
    expect(bytes.byteLength).toBeGreaterThan(0)
    expect(result).toMatchObject({ marks: 1, pages: 1 })
    expect(next.key).toBe(doc.key)
    expect(next.annotations.list.get().filter((a) => a.type === 'redact')).toEqual([])
    const vp = viewer.viewport.get()!
    expect(vp.zoom.get()).toBe(1.5)
    expect(vp.rotation.get()).toBe(90)
    expect(vp.currentPage.get()).toBe(1)
    expect(viewer.tools.get()!.active.get()).toBe('redact-area')
    await until(() => alertText() !== null)
    expect(alertText()).toBe('1 redaction applied.')

    // A fit mode is kept as the mode, not as the scale it came to.
    next.annotations.add({
      type: 'redact',
      page: 0,
      rect: { x: 72, y: 700, width: 200, height: 20 },
    })
    vp.setZoom('fit-page')
    const applying = viewer.applyRedactions()
    await until(() => dialog() !== null)
    dialog()!.querySelector<HTMLButtonElement>('[data-ink-redaction-confirm]')!.click()
    await expect(applying).resolves.toMatchObject({ marks: 1 })
    const third = await reopened(viewer, next)
    expect(viewer.viewport.get()!.zoom.get()).toBe('fit-page')
    expect(third.key).toBe(doc.key)
  })

  it('the redacted text cannot be selected or found by search', async () => {
    const { viewer } = make('redact-text', {
      ...realEngine(),
      redactionConfirm: false,
    })
    const { doc } = await ready(viewer)
    const textLayer = () => viewer.element.querySelector('.ink-text-layer')
    await until(() => (textLayer()?.textContent ?? '').includes('KEEP-BETA'))
    expect(textLayer()!.textContent).toContain('SECRET')
    markSecret(doc)
    const result = await viewer.applyRedactions()
    expect(result).toMatchObject({ marks: 1 })
    await reopened(viewer, doc)
    await until(() => (textLayer()?.textContent ?? '').includes('KEEP-BETA'))
    expect(textLayer()!.textContent).not.toContain('SECRET')
    expect(textLayer()!.textContent).not.toContain('ALPHA')

    viewer.search.open('SECRET')
    await until(() => {
      const s = viewer.search.state.get()
      return s.query === 'SECRET' && !s.scanning
    })
    await settle()
    expect(viewer.search.state.get().hits).toEqual([])
    viewer.search.setQuery('KEEP')
    await until(() => viewer.search.state.get().hits.length === 1)
  })

  it('Download after applying gives the redacted bytes', async () => {
    const clicked: HTMLAnchorElement[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      clicked.push(this)
    })
    const onRedacted = vi.fn<(e: { bytes: Uint8Array }) => void>()
    const { viewer } = make('redact-text', {
      ...realEngine(),
      redactionConfirm: false,
      onRedacted,
    })
    const { doc } = await ready(viewer)
    markSecret(doc)
    await viewer.applyRedactions()
    await reopened(viewer, doc)
    await viewer.download()
    expect(clicked).toHaveLength(1)
    const downloaded = new Uint8Array(await (await fetch(clicked[0]!.href)).arrayBuffer())
    expect([...downloaded]).toEqual([...onRedacted.mock.calls[0]![0].bytes])
  })

  it('undo is unavailable after applying', async () => {
    const { viewer } = make('redact-text', {
      ...realEngine(),
      redactionConfirm: false,
    })
    const undo = createUndo(viewer)
    const { doc } = await ready(viewer)
    const square = addSquare(doc)
    markSecret(doc)
    expect(doc.history.canUndo.get()).toBe(true)
    expect(undo.disabled).toBe(false)
    await viewer.applyRedactions()
    const next = await reopened(viewer, doc)
    // The square came back from the file, as after any save.
    await until(() => next.annotations.get(square.id)?.source === 'session')
    expect(next.history.canUndo.get()).toBe(false)
    expect(next.history.canRedo.get()).toBe(false)
    expect(undo.disabled).toBe(true)
  })

  it('a controlled host sees one list without the marks', async () => {
    let hostList: Annotation[] = []
    const reasons: string[] = []
    const onChange = (next: Annotation[], change: AnnotationChange) => {
      reasons.push(change.kind === 'replace' ? change.reason : change.kind)
      hostList = next
      viewer.document.get()?.annotations.setControlledValue(next)
    }
    const { viewer } = make('redact-text', {
      ...realEngine(),
      redactionConfirm: false,
      annotations: { mode: 'controlled', initial: [], onChange },
      onReady: (d) => d.annotations.setControlledValue(hostList),
    })
    const { doc } = await ready(viewer)
    const square = addSquare(doc)
    const mark = markSecret(doc)
    expect(hostList.map((a) => a.id)).toEqual([square.id, mark.id])
    reasons.length = 0

    const result = await viewer.applyRedactions()
    expect(result).toMatchObject({ marks: 1 })
    // The proposal before the reopen: the host's list without the mark.
    expect(reasons[0]).toBe('redaction')
    const next = await reopened(viewer, doc)
    await until(() => next.annotations.get(square.id) !== undefined)
    await settle()
    expect(hostList.map((a) => a.id)).toEqual([square.id])
    expect(next.annotations.list.get().map((a) => a.id)).toEqual([square.id])
    expect(reasons.filter((r) => r !== 'redaction' && r !== 'file')).toEqual([])
    expect(reasons.filter((r) => r === 'redaction')).toHaveLength(1)
  })

  it('a controlled host that throws on the proposal still sees the redacted file open', async () => {
    // What the flow rethrows from a microtask, caught here.
    const thrown: unknown[] = []
    const original = globalThis.queueMicrotask.bind(globalThis)
    vi.spyOn(globalThis, 'queueMicrotask').mockImplementation((cb) => {
      original(() => {
        try {
          cb()
        } catch (error) {
          thrown.push(error)
        }
      })
    })
    const host = new Error('host failed')
    let hostList: Annotation[] = []
    const onChange = (next: Annotation[], change: AnnotationChange) => {
      if (change.kind === 'replace' && change.reason === 'redaction') throw host
      hostList = next
      viewer.document.get()?.annotations.setControlledValue(next)
    }
    const { viewer } = make('redact-text', {
      ...realEngine(),
      redactionConfirm: false,
      annotations: { mode: 'controlled', initial: [], onChange },
      onReady: (d) => d.annotations.setControlledValue(hostList),
    })
    const { doc } = await ready(viewer)
    markSecret(doc)
    await expect(viewer.applyRedactions()).resolves.toMatchObject({ marks: 1 })
    const next = await reopened(viewer, doc)
    expect(redactionBusy(next).get()).toBe(false)
    await until(() => alertText() !== null)
    expect(alertText()).toBe('1 redaction applied.')
    expect(thrown).toContain(host)
  })

  it('a controlled host and the viewer agree in a file with annotations of its own', async () => {
    let hostList: Annotation[] = []
    const proposals: { reason: string; ids: string[] }[] = []
    const onChange = (next: Annotation[], change: AnnotationChange) => {
      proposals.push({
        reason: change.kind === 'replace' ? change.reason : change.kind,
        ids: next.map((a) => a.id),
      })
      hostList = next
      viewer.document.get()?.annotations.setControlledValue(next)
    }
    const { viewer } = make('redact-annotations', {
      ...realEngine(),
      redactionConfirm: false,
      annotations: { mode: 'controlled', initial: [], onChange },
      onReady: (d) => d.annotations.setControlledValue(hostList),
    })
    const { doc } = await ready(viewer)
    await until(() => doc.annotations.list.get().some((a) => a.source === 'pdf'))
    const kept = addSquare(doc)
    // Under the mark: it goes with the content.
    const under = doc.annotations.add({
      type: 'square',
      page: 0,
      rect: { x: 60, y: 170, width: 40, height: 30 },
    })
    const mark = doc.annotations.add({
      type: 'redact',
      page: 0,
      rect: { x: 40, y: 150, width: 200, height: 100 },
    })
    expect(hostList.map((a) => a.id)).toEqual([kept.id, under.id, mark.id])
    proposals.length = 0

    const result = await viewer.applyRedactions()
    expect(result!.removed.session).toEqual([under.id])
    expect(result!.removed.file).toBeGreaterThan(0)
    const redaction = proposals.filter((p) => p.reason === 'redaction')
    expect(redaction).toEqual([{ reason: 'redaction', ids: [kept.id] }])
    const next = await reopened(viewer, doc)
    await until(() => next.annotations.get(kept.id) !== undefined)
    await settle()
    const session = () =>
      next.annotations.list
        .get()
        .filter((a) => a.source !== 'pdf')
        .map((a) => a.id)
    expect(hostList.map((a) => a.id)).toEqual([kept.id])
    expect(session()).toEqual(hostList.map((a) => a.id))
    expect(next.annotations.list.get().some((a) => a.type === 'redact')).toBe(false)
  })

  it('keeps the file name for Download after applying', async () => {
    const clicked: HTMLAnchorElement[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      clicked.push(this)
    })
    const data = await (await fetch(fixtureUrl('redact-text'))).arrayBuffer()
    const { viewer } = make('redact-text', {
      source: new File([data], 'contract.pdf', { type: 'application/pdf' }),
      ...realEngine(),
      redactionConfirm: false,
    })
    const { doc } = await ready(viewer)
    expect(doc.fileName).toBe('contract.pdf')
    markSecret(doc)
    await viewer.applyRedactions()
    const next = await reopened(viewer, doc)
    expect(next.fileName).toBe('contract.pdf')
    expect(next.key).toBe(doc.key)
    await viewer.download()
    expect(clicked.map((a) => a.download)).toEqual(['contract.pdf'])
  })

  it('a throwing onRedacted still reopens and tells the reader', async () => {
    const errors: InkError[] = []
    const thrown = new Error('host failed')
    const { viewer } = make('redact-text', {
      ...realEngine(),
      redactionConfirm: false,
      onRedacted: () => {
        throw thrown
      },
      onError: (e) => errors.push(e),
    })
    const { doc } = await ready(viewer)
    markSecret(doc)
    await expect(viewer.applyRedactions()).resolves.toMatchObject({ marks: 1 })
    expect(errors).toHaveLength(1)
    expect(errors[0]!.cause).toBe(thrown)
    await reopened(viewer, doc)
    await until(() => alertText() !== null)
    expect(alertText()).toBe('1 redaction applied.')
  })

  it('focus goes to the document once the redacted file shows, not to the page body', async () => {
    const { viewer } = make('redact-text', { ...realEngine() })
    const control = createApplyRedactionsButton(viewer)
    viewer.element.prepend(control)
    const { doc } = await ready(viewer)
    markSecret(doc)
    control.focus()
    control.click()
    await until(() => dialog() !== null)
    dialog()!.querySelector<HTMLButtonElement>('[data-ink-redaction-confirm]')!.click()
    await reopened(viewer, doc)
    await until(() => alertText() !== null)
    document.querySelector<HTMLButtonElement>('[data-ink-form-alert-ok]')!.click()
    await settle()
    expect(document.activeElement).toBe(viewer.element.querySelector('[data-ink-scroll]'))
  })

  it('focus goes to the document when a failed apply’s message closes and the control cannot take it', async () => {
    const { viewer } = make('redact-text', {
      ...using(failingCheck),
      redactionConfirm: false,
      onError: () => undefined,
    })
    const control = createApplyRedactionsButton(viewer)
    viewer.element.prepend(control)
    const { doc } = await ready(viewer)
    const mark = markSecret(doc)
    control.focus()
    // The host removes the mark once the apply has started: the control is disabled after.
    const removing = redactionBusy(doc).subscribe((on) => {
      if (on) queueMicrotask(() => doc.annotations.remove(mark.id))
    })
    control.click()
    await until(() => alertText() !== null)
    removing()
    expect(control.disabled).toBe(true)
    document.querySelector<HTMLButtonElement>('[data-ink-form-alert-ok]')!.click()
    await settle()
    expect(document.activeElement).toBe(viewer.element.querySelector('[data-ink-scroll]'))
  })

  it('the message once the redacted file shows is in the words of that moment', async () => {
    let first: InkDocument | undefined
    const held: { viewer?: Viewer } = {}
    const { viewer } = make('redact-text', {
      ...realEngine(),
      redactionConfirm: false,
      onReady: (d) => {
        first ??= d
        // The language changes while the redacted file opens.
        if (d !== first)
          held.viewer!.setMessages({
            viewer: { redactDone: ({ marks }) => `${marks} fertig.` },
          })
      },
    })
    held.viewer = viewer
    const { doc } = await ready(viewer)
    markSecret(doc)
    await viewer.applyRedactions()
    await reopened(viewer, doc)
    await until(() => alertText() !== null)
    expect(alertText()).toBe('1 fertig.')
  })

  it('a reopen that fails shows only the open failure', async () => {
    const errors: InkError[] = []
    /** The real engine, whose redacted bytes are spoiled once the check has passed them. */
    const spoiling = async (): Promise<CoreEngine> => {
      const engine = await real()
      return new Proxy(engine, {
        get(target, key) {
          if (key === 'checkRedaction')
            return async (...args: Parameters<typeof engine.checkRedaction>) => {
              const found = await target.checkRedaction(...args)
              args[0].fill(0)
              return found
            }
          const value: unknown = Reflect.get(target, key, target)
          return typeof value === 'function'
            ? (value as (...a: unknown[]) => unknown).bind(target)
            : value
        },
      })
    }
    const { viewer } = make('redact-text', {
      ...using(spoiling),
      redactionConfirm: false,
      onError: (e) => errors.push(e),
    })
    const { doc } = await ready(viewer)
    markSecret(doc)
    await viewer.applyRedactions()
    await until(() => viewer.status.get().state === 'error')
    await settle()
    expect(errors.map((e) => e.code)).toEqual(['InvalidPdf'])
    expect(alertText()).toBeNull()
  })

  it.each([
    ['zeroes', (bytes: Uint8Array) => bytes.fill(0)],
    [
      'transfers',
      (bytes: Uint8Array) => void structuredClone(bytes, { transfer: [bytes.buffer] }),
    ],
  ])(
    'a host that %s the bytes it is given still sees the redacted file reopen',
    async (_, spoil) => {
      const errors: InkError[] = []
      const { viewer } = make('redact-text', {
        ...realEngine(),
        redactionConfirm: false,
        onRedacted: ({ bytes }) => spoil(bytes),
        onError: (e) => errors.push(e),
      })
      const { doc } = await ready(viewer)
      markSecret(doc)
      await viewer.applyRedactions()
      const next = await reopened(viewer, doc)
      expect(errors).toEqual([])
      expect(next.pages).toHaveLength(doc.pages.length)
      const textLayer = () => viewer.element.querySelector('.ink-text-layer')
      await until(() => (textLayer()?.textContent ?? '').includes('KEEP-BETA'))
      expect(textLayer()!.textContent).not.toContain('SECRET')
    }
  )

  it('the dialog closes, answering no, when its document is replaced', async () => {
    const errors: InkError[] = []
    const onRedacted = vi.fn()
    const { viewer } = make('redact-text', {
      ...realEngine(),
      onRedacted,
      onError: (e) => errors.push(e),
    })
    const { doc } = await ready(viewer)
    markSecret(doc)
    const applying = viewer.applyRedactions()
    await until(() => dialog() !== null)
    viewer.open(fixtureUrl('text-simple'))
    expect(dialog()).toBeNull()
    await expect(applying).resolves.toBeNull()
    await reopened(viewer, doc)
    expect(onRedacted).not.toHaveBeenCalled()
    expect(errors).toEqual([])
    expect(document.querySelector('[data-ink-dialog-overlay]')).toBeNull()
  })

  it('destroying the viewer while the dialog is open closes it and applies nothing', async () => {
    const onRedacted = vi.fn()
    const { viewer } = make('redact-text', { ...realEngine(), onRedacted })
    const { doc } = await ready(viewer)
    markSecret(doc)
    const apply = vi.spyOn(doc, '_applyRedactions')
    const applying = viewer.applyRedactions()
    await until(() => dialog() !== null)
    viewer.destroy()
    expect(dialog()).toBeNull()
    expect(document.querySelector('[data-ink-dialog-overlay]')).toBeNull()
    await expect(applying).resolves.toBeNull()
    expect(apply).not.toHaveBeenCalled()
    expect(onRedacted).not.toHaveBeenCalled()
  })

  it('destroying the viewer during the reopen shows nothing', async () => {
    const onReady = vi.fn()
    const errors: InkError[] = []
    const { viewer } = make('redact-text', {
      ...realEngine(),
      redactionConfirm: false,
      onReady,
      onError: (e) => errors.push(e),
      // The reopen starts right after the host hears.
      onRedacted: () => queueMicrotask(() => viewer.destroy()),
    })
    const { doc } = await ready(viewer)
    markSecret(doc)
    await viewer.applyRedactions()
    await settle()
    await new Promise((r) => setTimeout(r, 300))
    expect(onReady).toHaveBeenCalledTimes(1)
    expect(errors).toEqual([])
    expect(alertText()).toBeNull()
  })

  it('keeps the single-page layout', async () => {
    const { viewer } = make('text-simple', {
      ...realEngine(),
      redactionConfirm: false,
    })
    const { doc, engine } = await ready(viewer)
    engine.viewport.setMode('single')
    doc.annotations.add({
      type: 'redact',
      page: 0,
      rect: { x: 72, y: 600, width: 200, height: 40 },
    })
    await viewer.applyRedactions()
    await reopened(viewer, doc)
    expect(viewer.viewport.get()!.mode.get()).toBe('single')
  })

  it('a failed check leaves the document and its marks as they were and says why', async () => {
    const errors: InkError[] = []
    const onRedacted = vi.fn()
    const { viewer } = make('redact-text', {
      ...using(failingCheck),
      redactionConfirm: false,
      onRedacted,
      onError: (e) => errors.push(e),
    })
    const control = createApplyRedactionsButton(viewer)
    viewer.element.prepend(control)
    const { doc } = await ready(viewer)
    const mark = markSecret(doc)
    const list = doc.annotations.list.get()
    await expect(viewer.applyRedactions()).resolves.toBeNull()
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatchObject({
      code: 'RedactionFailed',
      details: { stage: 'verify' },
    })
    expect(alertText()).toBe('Some content could not be removed, so nothing was changed.')
    expect(onRedacted).not.toHaveBeenCalled()
    expect(viewer.document.get()).toBe(doc)
    expect(viewer.status.get().state).toBe('ready')
    expect(doc.annotations.list.get()).toBe(list)
    expect(doc.annotations.get(mark.id)).toBeDefined()
    expect(control.disabled).toBe(false)
    expect(control.getAttribute('aria-busy')).toBe('false')
  })

  it('a mark over a hatch is refused, named and selected, and nothing changes', async () => {
    const errors: InkError[] = []
    const onRedacted = vi.fn()
    const { viewer } = make('redact-drawing-hatch', {
      ...realEngine(),
      redactionConfirm: false,
      onRedacted,
      onError: (e) => errors.push(e),
    })
    const { doc } = await ready(viewer)
    // The fixture's region, over the band the hatch pattern fills.
    const mark = doc.annotations.add({
      type: 'redact',
      page: 0,
      rect: { x: 110, y: 110, width: 80, height: 80 },
    })
    doc.annotations.select([])
    const list = doc.annotations.list.get()
    await expect(viewer.applyRedactions()).resolves.toBeNull()
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatchObject({
      code: 'RedactionFailed',
      details: {
        stage: 'apply',
        reason: 'unremovable-content',
        annotations: [mark.id],
        kinds: ['pattern'],
      },
    })
    expect(alertText()).toBe(
      '1 mark covers content that cannot be removed. Move or delete it and try again.'
    )
    expect(doc.annotations.selection.get()).toEqual([mark.id])
    expect(onRedacted).not.toHaveBeenCalled()
    expect(viewer.document.get()).toBe(doc)
    expect(doc.annotations.list.get()).toBe(list)
  })

  it('destroying the viewer mid-apply does not reopen', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const onRedacted = vi.fn()
    const onReady = vi.fn()
    const errors: InkError[] = []
    const { viewer } = make('redact-text', {
      ...realEngine(gate),
      redactionConfirm: false,
      onRedacted,
      onReady,
      onError: (e) => errors.push(e),
    })
    const { doc } = await ready(viewer)
    markSecret(doc)
    const applying = viewer.applyRedactions()
    await until(() => redactionBusy(doc).get())
    viewer.destroy()
    release()
    await expect(applying).resolves.toBeNull()
    await settle()
    expect(onRedacted).not.toHaveBeenCalled()
    expect(onReady).toHaveBeenCalledTimes(1)
    expect(errors).toEqual([])
    expect(alertText()).toBeNull()
  })

  it('an encrypted file reopens with the password it was opened with', async () => {
    const onRedacted = vi.fn<(e: { bytes: Uint8Array }) => void>()
    const errors: InkError[] = []
    const { viewer } = make('text-simple', {
      ...realEngine(),
      redactionConfirm: false,
      onRedacted,
      onError: (e) => errors.push(e),
    })
    await ready(viewer)
    viewer.open(fixtureUrl('encrypted-aes'), { password: 'inkbar' })
    await until(() => viewer.document.get()?.key.includes('encrypted-aes') === true)
    const { doc } = await ready(viewer)
    // Over "Enc" of the file's one word, Encrypted, on the baseline y 700.
    doc.annotations.add({
      type: 'redact',
      page: 0,
      rect: { x: 70, y: 695, width: 25, height: 20 },
    })
    const result = await viewer.applyRedactions()
    expect(errors).toEqual([])
    expect(result).toMatchObject({ marks: 1 })
    const next = await reopened(viewer, doc)
    expect(next.key).toBe(doc.key)
    expect(viewer.status.get().state).toBe('ready')
    // The redacted file is still locked: without the password it does not open.
    const bytes = onRedacted.mock.calls[0]![0].bytes
    const { viewer: other } = make('text-simple', { passwordPrompt: false })
    await ready(other)
    other.open(bytes.slice())
    await until(() => other.status.get().state === 'error')
  })

  it('the control is disabled without marks', async () => {
    const { viewer } = make('redact-text', { ...realEngine() })
    const control = createApplyRedactionsButton(viewer)
    expect(control.disabled).toBe(true)
    expect(control.dataset.inkApplyRedactions).toBe('')
    const { doc } = await ready(viewer)
    expect(control.disabled).toBe(true)
    const mark = markSecret(doc)
    expect(control.disabled).toBe(false)
    doc.annotations.remove(mark.id)
    expect(control.disabled).toBe(true)
  })

  it('the pages take no input while the marks are applied, and take it again after a failure', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const errors: InkError[] = []
    const { viewer } = make('redact-text', {
      ...using(gated(failingCheck, gate)),
      redactionConfirm: false,
      tools: [noteTool()],
      onError: (e) => errors.push(e),
    })
    const { doc, engine } = await ready(viewer)
    markSecret(doc)
    const notes = () => doc.annotations.list.get().filter((a) => a.type === 'text')
    const scroll = viewer.element.querySelector<HTMLElement>('.ink-scroll')!
    const page = () => scroll.querySelector<HTMLElement>('[data-page="0"]')!
    await until(() => page() !== null)
    expect(scroll.inert).toBe(false)

    engine.tools.set('note')
    const applying = viewer.applyRedactions()
    await until(() => redactionBusy(doc).get())
    expect(scroll.inert).toBe(true)
    // A real press: the browser sends it past the inert pages.
    await userEvent.click(page(), { force: true, position: { x: 200, y: 300 } })
    await settle()
    expect(notes()).toEqual([])

    release()
    await expect(applying).resolves.toBeNull()
    expect(errors.map((e) => e.code)).toEqual(['RedactionFailed'])
    expect(scroll.inert).toBe(false)
    engine.tools.set('note')
    await userEvent.click(page(), { force: true, position: { x: 200, y: 300 } })
    await until(() => notes().length === 1)
  })

  it('the pages take no input until the redacted file has replaced the old one', async () => {
    const { viewer } = make('redact-text', {
      ...realEngine(),
      redactionConfirm: false,
    })
    const { doc } = await ready(viewer)
    markSecret(doc)
    // Each time the pages take input again, whether the old document is still the one shown.
    const seen: boolean[] = []
    const observer = new MutationObserver((records) => {
      for (const r of records)
        if (
          r.target instanceof HTMLElement &&
          r.target.isConnected &&
          !r.target.hasAttribute('inert')
        )
          seen.push(viewer.document.get() === doc)
    })
    observer.observe(viewer.element, {
      attributes: true,
      attributeFilter: ['inert'],
      subtree: true,
    })
    await viewer.applyRedactions()
    await reopened(viewer, doc)
    observer.disconnect()
    expect(seen).not.toContain(true)
  })

  it('Download and Print are disabled and do nothing while the marks are applied', async () => {
    const clicked = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined)
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const { viewer } = make('redact-text', {
      ...realEngine(gate),
      redactionConfirm: false,
    })
    const download = createDownloadButton(viewer)
    const print = createPrintButton(viewer)
    viewer.element.prepend(download, print)
    const { doc } = await ready(viewer)
    markSecret(doc)
    expect(download.disabled).toBe(false)
    expect(print.disabled).toBe(false)

    const applying = viewer.applyRedactions()
    await until(() => redactionBusy(doc).get())
    expect(download.disabled).toBe(true)
    expect(print.disabled).toBe(true)
    await viewer.download()
    await viewer.print()
    expect(clicked).not.toHaveBeenCalled()
    expect(document.querySelector('[data-ink-print-frame]')).toBeNull()
    // The keys do what the buttons would.
    const keys = { bubbles: true, cancelable: true, ctrlKey: true }
    viewer.element.dispatchEvent(new KeyboardEvent('keydown', { ...keys, key: 's' }))
    await settle()
    expect(clicked).not.toHaveBeenCalled()

    release()
    await applying
    await reopened(viewer, doc)
    expect(download.disabled).toBe(false)
    expect(print.disabled).toBe(false)
    await viewer.download()
    expect(clicked).toHaveBeenCalledTimes(1)
  })

  /**
   * Starts `viewer.applyRedactions()` with `doc`'s apply held, so the marks stay being applied
   * until `fail` rejects it.
   */
  function holdApply(viewer: Viewer, doc: InkDocument) {
    let fail!: () => void
    const held = new Promise<never>((_, reject) => {
      fail = () => reject(new InkError('RedactionFailed', 'held', { stage: 'apply' }))
    })
    vi.spyOn(doc, '_applyRedactions').mockReturnValue(held)
    const applying = viewer.applyRedactions()
    return { applying, fail }
  }

  it('a polite live region says the marks are being applied, and is emptied after', async () => {
    const { viewer } = make('text-simple', { onError: () => undefined })
    const { doc } = await ready(viewer)
    const region = () =>
      viewer.element.querySelector<HTMLElement>('[data-ink-redaction-status]')
    expect(region()).not.toBeNull()
    expect(region()!.getAttribute('aria-live')).toBe('polite')
    expect(region()!.classList.contains('ink-visually-hidden')).toBe(true)
    expect(region()!.textContent).toBe('')

    const { applying, fail } = holdApply(viewer, doc)
    await until(() => redactionBusy(doc).get())
    expect(region()!.textContent).toBe('Applying redactions…')
    // Outside the pages, which take no input meanwhile: inert content is not read out.
    expect(region()!.closest('[inert]')).toBeNull()
    viewer.setMessages({ viewer: { redacting: 'Redacting…' } })
    expect(region()!.textContent).toBe('Redacting…')

    fail()
    await expect(applying).resolves.toBeNull()
    expect(region()!.textContent).toBe('')
  })

  it('comment threads close, and none opens, while the marks are applied', async () => {
    const { viewer } = make('text-simple', { onError: () => undefined })
    const { doc } = await ready(viewer)
    const note = doc.annotations.add({
      type: 'text',
      page: 0,
      rect: { x: 100, y: 600, width: 20, height: 20 },
      contents: 'Before',
    })
    viewer.setActivated(note.id)
    await until(() => isOpen(threadPopover()))
    const list = doc.annotations.list.get()

    const { applying, fail } = holdApply(viewer, doc)
    await until(() => redactionBusy(doc).get())
    expect(isOpen(threadPopover())).toBe(false)
    expect(viewer.activated.get()).toBeNull()
    // Neither the API nor the keyboard opens one meanwhile.
    viewer.setActivated(note.id)
    await until(() => annotationEl(viewer, note.id) !== null)
    activate(annotationEl(viewer, note.id)!)
    await settle()
    expect(viewer.activated.get()).toBeNull()
    expect(isOpen(threadPopover())).toBe(false)
    expect(doc.annotations.list.get()).toBe(list)

    fail()
    await expect(applying).resolves.toBeNull()
    viewer.setActivated(note.id)
    await until(() => isOpen(threadPopover()))
  })

  it('Undo and Redo do nothing while the marks are applied', async () => {
    const { viewer } = make('text-simple', { onError: () => undefined })
    const undo = createUndo(viewer)
    const redo = createRedo(viewer)
    viewer.element.prepend(undo, redo)
    const { doc } = await ready(viewer)
    addSquare(doc)
    addSquare(doc)
    doc.history.undo()
    expect(undo.disabled).toBe(false)
    expect(redo.disabled).toBe(false)
    const list = doc.annotations.list.get()
    const press = (shiftKey: boolean) =>
      viewer.element.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'z',
          ctrlKey: true,
          shiftKey,
          bubbles: true,
          cancelable: true,
        })
      )

    const { applying, fail } = holdApply(viewer, doc)
    await until(() => redactionBusy(doc).get())
    expect(undo.disabled).toBe(true)
    expect(redo.disabled).toBe(true)
    press(false)
    press(true)
    expect(doc.annotations.list.get()).toBe(list)

    fail()
    await expect(applying).resolves.toBeNull()
    expect(undo.disabled).toBe(false)
    expect(redo.disabled).toBe(false)
    press(false)
    expect(doc.annotations.list.get()).toHaveLength(list.length - 1)
  })

  it('the control is busy while the marks are applied', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const { viewer } = make('redact-text', {
      ...realEngine(gate),
      redactionConfirm: false,
    })
    const control = createApplyRedactionsButton(viewer)
    viewer.element.prepend(control)
    const { doc } = await ready(viewer)
    markSecret(doc)
    control.focus()
    control.click()
    await until(() => control.getAttribute('aria-busy') === 'true')
    expect(control.getAttribute('aria-disabled')).toBe('true')
    expect(control.textContent).toBe('Applying redactions…')
    expect(document.activeElement).toBe(control)
    release()
    await reopened(viewer, doc)
    expect(control.getAttribute('aria-busy')).toBe('false')
    expect(control.textContent).toBe('Apply redactions')
  })
})

describe('a document whose engine has stopped', () => {
  /** Engines the test can stop, as the document's, until the test ends. */
  function engines() {
    const made = stoppableEngines()
    cleanup.push(() => made.restore())
    return made
  }

  const square = (doc: InkDocument) =>
    doc.annotations.add({
      type: 'square',
      page: 0,
      rect: { x: 100, y: 600, width: 50, height: 50 },
    })

  const retry = (viewer: Viewer) =>
    viewer.element.querySelector<HTMLButtonElement>('[data-ink-engine-retry]')

  it('tells the host once per stop, and again when it stops after starting again', async () => {
    const stop = engines()
    const errors: InkError[] = []
    const { viewer } = make('text-simple', { onError: (e) => errors.push(e) })
    const { doc } = await ready(viewer)
    expect(errors).toEqual([])

    await stop.stop(doc)
    expect(errors.map((e) => e.code)).toEqual(['EngineUnavailable'])
    // More reads fail while stopped: the host has heard already.
    await doc.text(1).catch(() => undefined)
    viewer.viewport.get()!.setZoom(1.5)
    await settle(200)
    expect(errors).toHaveLength(1)

    stop.allow()
    await doc.restartEngine()
    await stop.stop(doc)
    expect(errors.map((e) => e.code)).toEqual(['EngineUnavailable', 'EngineUnavailable'])
  })

  it('pauses annotating: no annotation activates, a tool makes nothing, the history keys and buttons do nothing', async () => {
    const stop = engines()
    const { viewer } = make('text-simple', { tools: [noteTool()] })
    const undo = createUndo(viewer)
    const redo = createRedo(viewer)
    viewer.element.prepend(undo, redo)
    const { doc, engine } = await ready(viewer)
    const added = square(doc)
    square(doc)
    doc.history.undo()
    const list = doc.annotations.list.get()
    const scroll = viewer.element.querySelector<HTMLElement>('.ink-scroll')!
    const page = () => scroll.querySelector<HTMLElement>('[data-page="0"]')!
    const press = (shiftKey: boolean) =>
      viewer.element.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'z',
          ctrlKey: true,
          shiftKey,
          bubbles: true,
          cancelable: true,
        })
      )

    await stop.stop(doc)
    expect(undo.disabled).toBe(true)
    expect(redo.disabled).toBe(true)
    press(false)
    press(true)
    expect(doc.annotations.list.get()).toBe(list)
    viewer.setActivated(added.id)
    expect(viewer.activated.get()).toBeNull()
    engine.tools.set('note')
    await userEvent.click(page(), { force: true, position: { x: 200, y: 300 } })
    await settle()
    expect(doc.annotations.list.get()).toBe(list)

    stop.allow()
    retry(viewer)!.click()
    await until(() => !doc.engineStopped.get())
    expect(undo.disabled).toBe(false)
    expect(redo.disabled).toBe(false)
    viewer.setActivated(added.id)
    expect(viewer.activated.get()).toBe(added.id)
    press(false)
    expect(doc.annotations.list.get()).toHaveLength(list.length - 1)
  })

  it('keeps Apply redactions on, and says redaction is not available when no engine starts for it', async () => {
    const stop = engines()
    const errors: InkError[] = []
    const { viewer } = make('text-simple', {
      onError: (e) => errors.push(e),
      redactionConfirm: false,
    })
    const control = createApplyRedactionsButton(viewer)
    viewer.element.prepend(control)
    const { doc } = await ready(viewer)
    doc.annotations.add({
      type: 'redact',
      page: 0,
      rect: { x: 72, y: 600, width: 200, height: 40 },
      interiorColor: '#000000',
    })
    await stop.stop(doc)
    expect(control.disabled).toBe(false)
    await expect(viewer.applyRedactions()).resolves.toBeNull()
    await until(() => document.querySelector('[data-ink-form-alert]') !== null)
    expect(document.querySelector('[data-ink-form-alert-message]')!.textContent).toBe(
      'Redaction is not available while the viewer is stopped.'
    )
    expect(errors.map((e) => e.code)).toEqual(['EngineUnavailable', 'EngineUnavailable'])
  })

  it('a plugin command that edits annotations, and the style controls, do nothing meanwhile', async () => {
    const stop = engines()
    const made: { viewer?: Viewer } = {}
    const plugin = definePlugin({
      id: 'sandbox',
      setup(ctx) {
        ctx.commands.add({
          id: 'add',
          label: 'Add a square',
          run: () => {
            const doc = made.viewer?.document.get()
            if (doc) square(doc)
          },
        })
      },
    })
    const { viewer } = make('text-simple', { plugins: [plugin] })
    made.viewer = viewer
    const { doc, engine } = await ready(viewer)
    const command = viewer.commands.get('sandbox.add')!
    const selected = square(doc)
    doc.annotations.select([selected.id])
    await until(() => command.enabled.get())
    const list = doc.annotations.list.get()

    await stop.stop(doc)
    expect(command.enabled.get()).toBe(false)
    await command.run()
    engine.toolStyle.set({ border: '#00FF00', width: 3 })
    expect(doc.annotations.list.get()).toBe(list)

    stop.allow()
    await doc.restartEngine()
    expect(command.enabled.get()).toBe(true)
    await command.run()
    expect(doc.annotations.list.get()).toHaveLength(list.length + 1)
  })

  it('keeps the file buttons on: without changes they hand over the file, with changes and no engine to write them they say saving is not available', async () => {
    const clicked = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined)
    const stop = engines()
    const errors: InkError[] = []
    const { viewer } = make('text-simple', { onError: (e) => errors.push(e) })
    const download = createDownloadButton(viewer)
    const print = createPrintButton(viewer)
    viewer.element.prepend(download, print)
    const { doc } = await ready(viewer)
    await stop.stop(doc)
    expect(errors.map((e) => e.code)).toEqual(['EngineUnavailable'])
    expect(download.disabled).toBe(false)
    expect(print.disabled).toBe(false)

    await viewer.download()
    expect(clicked).toHaveBeenCalledTimes(1)
    expect(document.querySelector('[data-ink-form-alert]')).toBeNull()

    square(doc)
    await expect(viewer.download()).rejects.toMatchObject({ code: 'EngineUnavailable' })
    expect(clicked).toHaveBeenCalledTimes(1)
    await until(() => document.querySelector('[data-ink-form-alert]') !== null)
    expect(document.querySelector('[data-ink-form-alert-message]')!.textContent).toBe(
      'Saving is not available while the viewer is stopped.'
    )
    // The press reports its own failure, as a failed download does.
    expect(errors.map((e) => e.code)).toEqual(['EngineUnavailable', 'EngineUnavailable'])
    expect(download.disabled).toBe(false)
  })
})

describe('markFocus', () => {
  const stops = (viewer: Viewer): HTMLElement[] =>
    [...viewer.element.querySelectorAll<HTMLElement>('.ink-annotation')].filter(
      (e) => e.tabIndex === 0
    )
  const marks = (viewer: Viewer): number =>
    viewer.element.querySelectorAll('.ink-annotation').length

  it('roving makes the marks one Tab stop', async () => {
    const { viewer } = make('annotated-shapes', { markFocus: 'roving' })
    await ready(viewer)
    await until(() => marks(viewer) > 1)
    await until(() => stops(viewer).length === 1)
    expect(stops(viewer)).toHaveLength(1)
  })

  it('roving carries over to a new document', async () => {
    const { viewer } = make('annotated-shapes', { markFocus: 'roving' })
    const first = await ready(viewer)
    await until(() => stops(viewer).length === 1)
    viewer.open(fixtureUrl('annotated-notes-threaded'))
    await until(() => viewer.document.get() !== first.doc)
    await ready(viewer)
    await until(() => marks(viewer) > 1)
    await until(() => stops(viewer).length === 1)
    expect(stops(viewer)).toHaveLength(1)
  })

  it('setMarkFocus before a document opens applies when it does', async () => {
    const { viewer } = make('annotated-shapes')
    viewer.setMarkFocus('roving')
    await ready(viewer)
    await until(() => marks(viewer) > 1)
    await until(() => stops(viewer).length === 1)
    expect(stops(viewer)).toHaveLength(1)
  })
})

describe('createViewer text selection', () => {
  afterEach(() => window.getSelection()?.removeAllRanges())

  /** Selects the first text on page 0 and waits for the viewer to publish it. */
  async function selectText(viewer: Viewer, engine: ViewerEngine): Promise<void> {
    await until(() => engine.pages.has(0))
    await engine.pages.get(0)!.textLayer.ready
    const span = viewer.element.querySelector<HTMLElement>(
      '.ink-page[data-page="0"] [data-ink-text-layer] span'
    )!
    window.getSelection()!.selectAllChildren(span)
    await until(() => viewer.textSelection.get() !== null)
  }

  it('closing the document clears the selection', async () => {
    const { viewer } = make('text-simple')
    expect(viewer.textSelection.get()).toBeNull()
    expect(viewer.markSelection('redact')).toEqual([])
    const { doc, engine } = await ready(viewer)
    const readable = viewer.textSelection
    await selectText(viewer, engine)
    expect(viewer.textSelection.get()).toBe(engine.textSelection.get())

    viewer.open(fixtureUrl('text-simple'))
    expect(viewer.textSelection).toBe(readable)
    expect(readable.get()).toBeNull()
    expect(viewer.markSelection('redact')).toEqual([])
    expect(doc.annotations.list.get()).toEqual([])

    // The next document's selection reaches the same readable, and marks on it.
    const next = await ready(viewer)
    await selectText(viewer, next.engine)
    const ids = viewer.markSelection('highlight')
    expect(ids).toHaveLength(1)
    expect(next.doc.annotations.list.get().map((a) => a.id)).toEqual(ids)
    expect(readable.get()).toBeNull()

    await selectText(viewer, next.engine)
    viewer.clearTextSelection()
    expect(readable.get()).toBeNull()
    expect(window.getSelection()!.rangeCount).toBe(0)
  })

  it('keeps the selection readable across an engine rebuild', async () => {
    const { viewer } = make('text-simple')
    const { engine } = await ready(viewer)
    const readable = viewer.textSelection
    await selectText(viewer, engine)
    engine.rebuild({ gap: 24 })
    expect(viewer.textSelection).toBe(readable)
    expect(readable.get()).toBeNull()
    await selectText(viewer, engine)
    expect(readable.get()).not.toBeNull()
  })
})
