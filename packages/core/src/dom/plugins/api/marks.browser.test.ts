import { afterEach, describe, expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'

import { writable } from '../../../model/readable'
import { mountContainer, openFixtureInBrowser, settle, until } from '../../test-utils'
import { allTools } from '../../tools'
import { mountViewer, type MountViewerOptions } from '../../viewer-engine'
import { definePlugin } from '../define'
import { createPluginHost } from '../host'

import type { MarksHandle, MarksOptions } from './marks'
import type { Records } from './records'
import type { InkDocument } from '../../../model/document'
import type { Rect } from '../../../model/geometry'
import type { RecordBase } from '../../../model/records'
import type { Tool } from '../../tools/controller'
import type { Viewport } from '../../viewport'
import type { FixtureName } from '@inkbar/fixtures/urls'

interface Finding extends RecordBase {
  page: number
  rect: Rect
  reason: string
  open: boolean
}

const finding = (id: string, page: number, y = 500): Finding => ({
  id,
  page,
  rect: { x: 100, y, width: 144, height: 40 },
  reason: `Reason ${id}`,
  open: true,
})

const cleanup: (() => void)[] = []
afterEach(() => cleanup.splice(0).forEach((f) => f()))

/**
 * A viewer whose one plugin, `sandbox`, keeps `initial` as its `findings` records and draws
 * the open ones as marks with `opts`, calling `scrollToFirst()` on them when asked.
 */
async function setup(
  initial: Finding[],
  opts: Partial<MarksOptions<Finding>> = {},
  {
    fixture = 'text-simple',
    scrollToFirst = false,
    notes,
    ...viewer
  }: Partial<MountViewerOptions> & {
    fixture?: FixtureName
    scrollToFirst?: boolean
    /** Records under a second key, `sandbox.notes`, drawn with default marks. */
    notes?: Finding[]
  } = {}
) {
  const doc = await openFixtureInBrowser(fixture)
  const container = mountContainer(800, 600)
  let findings!: Records<Finding>
  let handle!: MarksHandle
  const factory = definePlugin('sandbox', (plugin) => {
    findings = plugin.records<Finding>('findings', { initial: () => initial })
    handle = plugin.marks(findings, {
      where: (f) => f.open,
      rect: (f) => f.rect,
      label: (f) => f.reason,
      ...opts,
    })
    if (scrollToFirst) handle.scrollToFirst()
    if (notes) {
      const second = plugin.records<Finding>('notes', { initial: () => notes })
      plugin.marks(second, { rect: (f) => f.rect, label: (f) => f.reason })
    }
  })
  /** Set once the viewer mounts, for `ctx.scrollTo`. */
  const view: { viewport?: Viewport } = {}
  const current = writable<InkDocument | null>(doc)
  const plugins = createPluginHost({
    plugins: [factory()],
    document: current,
    history: () => doc.history,
    activated: writable<string | null>(null),
    setActivated() {},
    root: writable<HTMLElement | null>(container),
    viewport: () => view.viewport,
  })
  const engine = mountViewer({ container, document: doc, zoom: 1, plugins, ...viewer })
  view.viewport = engine.viewport
  cleanup.push(() => {
    engine.destroy()
    plugins.destroy()
    doc.destroy()
    container.remove()
  })
  await until(() => engine.pages.size > 0)
  const marksOn = (page: number) => [
    ...(engine.viewport
      .hostFor(page)
      ?.querySelectorAll<HTMLButtonElement>(
        '.ink-plugin-layer[data-plugin="sandbox"] > button'
      ) ?? []),
  ]
  const markFor = (id: string) =>
    container.querySelector<HTMLButtonElement>(`button[data-record="${id}"]`)
  return { doc, current, container, engine, plugins, findings, handle, marksOn, markFor }
}

describe('plugin.marks', () => {
  it('draws one button per matching record on its page, positioned from rect', async () => {
    const closed = { ...finding('c', 0, 300), open: false }
    const { engine, marksOn } = await setup(
      [finding('a', 0), finding('b', 1, 200), closed, finding('d', 0, 100)],
      {},
      { fixture: 'mixed-page-sizes' }
    )
    await until(() => engine.pages.has(1))
    const page0 = marksOn(0)
    expect(page0.map((m) => m.dataset.record)).toEqual(['a', 'd'])
    expect(marksOn(1).map((m) => m.dataset.record)).toEqual(['b'])

    const [a] = page0
    expect(a!.tagName).toBe('BUTTON')
    expect(a!.type).toBe('button')
    expect(a!.getAttribute('aria-label')).toBe('Reason a')
    expect(getComputedStyle(a!).position).toBe('absolute')
    const css = engine.viewport.transformFor(0).toCssRect(finding('a', 0).rect)
    expect(a!.style.left).toBe(`${css.left}px`)
    expect(a!.style.top).toBe(`${css.top}px`)
    expect(a!.style.width).toBe(`${css.width}px`)
    expect(a!.style.height).toBe(`${css.height}px`)
  })

  it('redraws on record changes, undo included, with no invalidate', async () => {
    const { doc, findings, marksOn } = await setup([finding('a', 0)])
    findings.add(finding('b', 0, 200))
    expect(marksOn(0).map((m) => m.dataset.record)).toEqual(['a', 'b'])
    findings.update('a', { reason: 'Changed', open: true })
    expect(marksOn(0)[0]!.getAttribute('aria-label')).toBe('Changed')
    findings.update('a', { open: false })
    expect(marksOn(0).map((m) => m.dataset.record)).toEqual(['b'])
    doc.history.undo()
    expect(marksOn(0).map((m) => m.dataset.record)).toEqual(['a', 'b'])
    doc.history.undo()
    doc.history.undo()
    expect(marksOn(0).map((m) => m.dataset.record)).toEqual(['a'])
    expect(marksOn(0)[0]!.getAttribute('aria-label')).toBe('Reason a')
    doc.history.redo()
    expect(marksOn(0).map((m) => m.dataset.record)).toEqual(['a', 'b'])
  })

  it("a mark that stays keeps its element and focus through a zoom and another record's change", async () => {
    const { engine, findings, markFor } = await setup([
      finding('a', 0),
      finding('b', 0, 200),
    ])
    const a = markFor('a')!
    a.focus()
    const before = a.getBoundingClientRect()
    engine.viewport.setZoom(2)
    await until(() => a.getBoundingClientRect().width > before.width * 1.5)
    findings.update('b', { reason: 'Changed' })
    findings.add(finding('c', 0, 100))
    findings.remove('b')
    expect(markFor('a')).toBe(a)
    expect(a.isConnected).toBe(true)
    expect(document.activeElement).toBe(a)
  })

  it("press and click on a mark don't reach the active tool or the root's listeners", async () => {
    const onPointerDown = vi.fn()
    const tool: Tool = {
      id: 'probe',
      cursor: 'crosshair',
      activate() {},
      deactivate() {},
      onPointerDown,
    }
    const onActivate = vi.fn()
    const { container, engine, markFor } = await setup(
      [finding('a', 0)],
      { onActivate },
      { tools: [tool] }
    )
    engine.tools.set('probe')
    const heard = vi.fn()
    for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click'])
      container.addEventListener(type, heard)
    await userEvent.click(markFor('a')!)
    expect(onActivate).toHaveBeenCalledTimes(1)
    expect(onPointerDown).not.toHaveBeenCalled()
    expect(heard).not.toHaveBeenCalled()
  })

  it('Enter on a focused mark calls onActivate with the record and the mark', async () => {
    const onActivate = vi.fn()
    const { findings, markFor } = await setup([finding('a', 0)], { onActivate })
    findings.update('a', { reason: 'Latest' })
    const mark = markFor('a')!
    mark.focus()
    await userEvent.keyboard('{Enter}')
    expect(onActivate).toHaveBeenCalledTimes(1)
    expect(onActivate).toHaveBeenCalledWith(findings.find('a'), mark)
  })

  it('attrs, style and className apply; data-record and data-plugin are always set', async () => {
    const { findings, markFor } = await setup([finding('a', 0)], {
      className: 'sandbox-finding extra',
      style: (f) => ({ borderColor: f.reason === 'Reason a' ? 'red' : 'blue' }),
      attrs: (f) => ({
        'data-reason': f.reason,
        'aria-describedby': 'help',
        'data-record': 'spoofed',
        'data-plugin': 'spoofed',
      }),
    })
    let mark = markFor('a')!
    expect(mark.classList.contains('sandbox-finding')).toBe(true)
    expect(mark.classList.contains('extra')).toBe(true)
    expect(mark.style.borderColor).toBe('red')
    expect(mark.dataset.reason).toBe('Reason a')
    expect(mark.getAttribute('aria-describedby')).toBe('help')
    expect(mark.dataset.record).toBe('a')
    expect(mark.dataset.plugin).toBe('sandbox')
    // Only a mark with a card opens a popup.
    expect(mark.hasAttribute('aria-haspopup')).toBe(false)
    expect(mark.hasAttribute('aria-expanded')).toBe(false)

    findings.update('a', { reason: 'Other' })
    mark = markFor('a')!
    expect(mark.style.borderColor).toBe('blue')
    expect(mark.dataset.reason).toBe('Other')
  })

  it('style sets custom properties, and drops one the next draw no longer asks for', async () => {
    const { findings, markFor } = await setup([finding('a', 0)], {
      style: (f) => (f.reason === 'Reason a' ? { '--x': '4px', borderColor: 'red' } : {}),
    })
    let mark = markFor('a')!
    expect(mark.style.getPropertyValue('--x')).toBe('4px')
    expect(mark.style.borderColor).toBe('red')

    findings.update('a', { reason: 'Other' })
    mark = markFor('a')!
    expect(mark.style.getPropertyValue('--x')).toBe('')
    expect(mark.style.borderColor).toBe('')
  })

  it("the plugin's style and attrs can't change the mark's type, position, style or class", async () => {
    const { markFor } = await setup([finding('a', 0)], {
      className: 'sandbox-finding',
      style: () => ({ position: 'static', borderColor: 'red' }),
      attrs: () => ({
        type: 'submit',
        class: 'spoofed',
        style: 'color: blue',
        'data-reason': 'kept',
      }),
    })
    const mark = markFor('a')!
    expect(mark.type).toBe('button')
    expect(mark.style.position).toBe('absolute')
    expect(mark.className).toBe('sandbox-finding')
    expect(mark.style.color).toBe('')
    expect(mark.style.borderColor).toBe('red')
    expect(mark.dataset.reason).toBe('kept')
  })

  it('drops a style property the plugin no longer asks for', async () => {
    const { findings, markFor } = await setup([finding('a', 0)], {
      style: (f) => (f.reason === 'Reason a' ? { borderColor: 'red' } : {}),
    })
    expect(markFor('a')!.style.borderColor).toBe('red')
    findings.update('a', { reason: 'Other' })
    expect(markFor('a')!.style.borderColor).toBe('')
  })

  it("a record on a page that isn't mounted, or beyond the page count, draws nothing and doesn't throw", async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    cleanup.push(() => error.mockRestore())
    const { doc, engine, findings, marksOn, container } = await setup(
      [finding('a', 0)],
      {},
      { fixture: 'mixed-page-sizes', mode: 'single', buffer: 0 }
    )
    const last = doc.pages.length - 1
    expect(engine.pages.has(last)).toBe(false)
    findings.add(finding('far', last))
    findings.add(finding('beyond', 10_000))
    expect(container.querySelectorAll('button[data-record]')).toHaveLength(1)
    expect(marksOn(0).map((m) => m.dataset.record)).toEqual(['a'])

    // The mark appears when its page mounts.
    engine.viewport.scrollToPage(last)
    await until(() => engine.pages.has(last))
    await settle()
    expect(marksOn(last).map((m) => m.dataset.record)).toEqual(['far'])
    expect(error).not.toHaveBeenCalled()
  })

  it('refresh() redraws marks that read outside state', async () => {
    let shown = true
    const { handle, marksOn } = await setup([finding('a', 0)], { where: () => shown })
    expect(marksOn(0)).toHaveLength(1)
    shown = false
    expect(marksOn(0)).toHaveLength(1)
    handle.refresh()
    expect(marksOn(0)).toHaveLength(0)
  })

  describe('registry and selection', () => {
    it('registers its options under the records key', async () => {
      const label = (f: Finding) => `Label ${f.id}`
      const card = (f: Finding) => ({ title: f.reason, actions: {} })
      const { plugins } = await setup([finding('a', 0)], {
        label,
        card,
        className: 'sandbox-finding',
      })
      const [reg, ...rest] = plugins.marks.of('sandbox.findings')
      expect(rest).toEqual([])
      expect(reg!.plugin).toBe('sandbox')
      // Bound to the options, as the marks call them.
      expect(reg!.label(finding('a', 0))).toBe('Label a')
      expect(reg!.rect(finding('a', 0))).toEqual(finding('a', 0).rect)
      expect(reg!.className).toBe('sandbox-finding')
      expect(reg!.card?.(finding('a', 0)).title).toBe('Reason a')
      expect(reg!.where(finding('a', 0))).toBe(true)
      expect(reg!.where({ ...finding('a', 0), open: false })).toBe(false)
      expect(plugins.marks.keys()).toEqual(['sandbox.findings'])
    })

    it('clicking a mark selects its record', async () => {
      const { container, plugins, markFor } = await setup(
        [finding('a', 0), finding('b', 0, 200)],
        { card: (f) => ({ title: f.reason, actions: { Accept() {} } }) }
      )
      // The card opens in the viewer root the mark is in.
      container.setAttribute('data-ink-root', '')
      const selection = plugins.selection('sandbox.findings')
      await userEvent.click(markFor('a')!)
      expect(selection.selected.get()).toBe('a')
      expect(markFor('a')!.hasAttribute('data-selected')).toBe(true)
      expect(markFor('b')!.hasAttribute('data-selected')).toBe(false)
      expect(markFor('a')!.getAttribute('aria-expanded')).toBe('true')
      expect(document.querySelector('.ink-card')).not.toBeNull()
    })

    it('select from outside marks the mark', async () => {
      const { plugins, findings, markFor } = await setup([finding('a', 0)])
      const selection = plugins.selection('sandbox.findings')
      selection.select('a')
      const mark = markFor('a')!
      expect(mark.hasAttribute('data-selected')).toBe(true)
      selection.select(null)
      expect(markFor('a')).toBe(mark)
      expect(mark.hasAttribute('data-selected')).toBe(false)

      // A record that stops passing `where` loses its mark and the selection.
      selection.select('a')
      findings.update('a', { open: false })
      expect(selection.selected.get()).toBeNull()
      findings.update('a', { open: true })
      expect(markFor('a')!.hasAttribute('data-selected')).toBe(false)
    })
  })

  describe('host-rendered marks', () => {
    /** `setup` with `sandbox.findings` rendered by the host. */
    async function custom(...args: Parameters<typeof setup>) {
      const view = await setup(...args)
      view.plugins.setCustomMarks(['sandbox.findings'])
      const containerFor = (id: string) =>
        view.container.querySelector<HTMLElement>(
          `.ink-plugin-layer > [data-record="${id}"]`
        )
      return { ...view, containerFor }
    }

    /** Appends `tag` to `parent`, standing in for the host's content. */
    const append = <K extends keyof HTMLElementTagNameMap>(
      parent: HTMLElement,
      tag: K
    ) => {
      const child = document.createElement(tag)
      child.textContent = 'Host'
      parent.append(child)
      return child
    }

    it('a custom key draws a focusable group, not a button', async () => {
      const { engine, containerFor } = await custom([finding('a', 0)])
      const mark = containerFor('a')!
      expect(mark.tagName).toBe('DIV')
      expect(mark.getAttribute('role')).toBe('group')
      expect(mark.getAttribute('aria-label')).toBe('Reason a')
      expect(mark.tabIndex).toBe(0)
      expect(mark.hasAttribute('data-custom')).toBe(true)
      expect(mark.dataset.records).toBe('sandbox.findings')
      expect(mark.dataset.plugin).toBe('sandbox')
      expect(mark.hasAttribute('aria-haspopup')).toBe(false)
      expect(mark.children).toHaveLength(0)
      const css = engine.viewport.transformFor(0).toCssRect(finding('a', 0).rect)
      expect(mark.style.left).toBe(`${css.left}px`)
      expect(mark.style.top).toBe(`${css.top}px`)
      expect(mark.style.width).toBe(`${css.width}px`)
      expect(mark.style.height).toBe(`${css.height}px`)
    })

    it('other keys keep their buttons', async () => {
      const { container, containerFor } = await custom(
        [finding('a', 0)],
        {},
        {
          notes: [finding('n', 0, 200)],
        }
      )
      expect(containerFor('a')!.tagName).toBe('DIV')
      const note = container.querySelector<HTMLElement>('[data-records="sandbox.notes"]')
      expect(note!.tagName).toBe('BUTTON')
    })

    it('a click in host content selects and opens no card', async () => {
      const { container, plugins, containerFor } = await custom([finding('a', 0)], {
        card: (f) => ({ title: f.reason, actions: { Accept() {} } }),
      })
      container.setAttribute('data-ink-root', '')
      const mark = containerFor('a')!
      await userEvent.click(append(mark, 'span'))
      expect(plugins.selection('sandbox.findings').selected.get()).toBe('a')
      expect(mark.hasAttribute('data-selected')).toBe(true)
      const card = document.querySelector<HTMLElement>('.ink-card')
      expect(card === null || !card.checkVisibility()).toBe(true)
    })

    it('onActivate skips clicks from controls inside', async () => {
      const onActivate = vi.fn()
      const { plugins, findings, containerFor } = await custom([finding('a', 0)], {
        onActivate,
      })
      const mark = containerFor('a')!
      const button = append(mark, 'button')
      const span = append(mark, 'span')
      await userEvent.click(button)
      expect(onActivate).not.toHaveBeenCalled()
      expect(plugins.selection('sandbox.findings').selected.get()).toBe('a')

      await userEvent.click(span)
      expect(onActivate).toHaveBeenCalledTimes(1)
      expect(onActivate).toHaveBeenLastCalledWith(findings.find('a'), mark)

      mark.focus()
      await userEvent.keyboard('{Enter}')
      expect(onActivate).toHaveBeenCalledTimes(2)
      expect(onActivate).toHaveBeenLastCalledWith(findings.find('a'), mark)
    })

    it('a press in the gap reaches the page', async () => {
      const tall = {
        ...finding('a', 0),
        rect: { x: 100, y: 400, width: 144, height: 120 },
      }
      const { engine, containerFor } = await custom([tall])
      const mark = containerFor('a')!
      const line = append(mark, 'span')
      line.style.display = 'block'
      line.style.height = '33%'
      const box = mark.getBoundingClientRect()
      const hit = document.elementFromPoint(
        box.left + box.width / 2,
        box.top + box.height * 0.75
      )
      expect(hit).not.toBeNull()
      expect(mark.contains(hit)).toBe(false)
      expect(hit!.closest('.ink-plugin-layer')).toBeNull()
      expect(engine.viewport.hostFor(0)!.contains(hit)).toBe(true)
      // The host's content takes presses.
      const top = document.elementFromPoint(box.left + box.width / 2, box.top + 4)
      expect(top).toBe(line)
    })

    it('presses from host content bubble on and no tool acts', async () => {
      const { doc, engine, container, plugins, containerFor } = await custom(
        [finding('a', 0)],
        {},
        { tools: allTools() }
      )
      const heard: string[] = []
      for (const type of ['pointerdown', 'click'])
        container.addEventListener(type, (e) => heard.push(e.type))
      const content = append(containerFor('a')!, 'span')

      // The select tool, with an annotation selected away from the mark.
      const note = doc.annotations.add({
        type: 'redact',
        page: 0,
        rect: { x: 300, y: 650, width: 50, height: 30 },
      })
      doc.annotations.select([note.id])
      await settle()
      engine.tools.set('select')
      expect(engine.tools.active.get()).toBe('select')
      await userEvent.click(content)
      expect(heard).toEqual(['pointerdown', 'click'])
      // The mark's own rule: its record is selected. The annotation selection is untouched.
      expect(plugins.selection('sandbox.findings').selected.get()).toBe('a')
      expect(doc.annotations.selection.get()).toEqual([note.id])

      // A drawing tool: a press-drag that starts on the content draws nothing.
      engine.tools.set('redact-area')
      expect(engine.tools.active.get()).toBe('redact-area')
      const before = doc.annotations.list.get().length
      const box = content.getBoundingClientRect()
      const at = (type: string, dx: number, dy: number) =>
        content.dispatchEvent(
          new PointerEvent(type, {
            clientX: box.left + dx,
            clientY: box.top + dy,
            bubbles: true,
            pointerId: 1,
            isPrimary: true,
            button: 0,
            buttons: type === 'pointerup' ? 0 : 1,
            pointerType: 'mouse',
          })
        )
      at('pointerdown', 2, 2)
      at('pointermove', 80, 60)
      at('pointerup', 80, 60)
      await settle()
      expect(container.querySelector('[data-ink-draft]')).toBeNull()
      expect(doc.annotations.list.get()).toHaveLength(before)
    })

    it('a release on a control in host content leaves the highlight tool alone', async () => {
      const { doc, engine, containerFor } = await custom(
        [finding('a', 0)],
        {},
        { tools: allTools() }
      )
      const button = append(containerFor('a')!, 'button')
      engine.tools.set('highlight')
      expect(engine.tools.active.get()).toBe('highlight')
      // Text selected on the page, as with the keyboard.
      const textSpan = () =>
        [
          ...engine.viewport.hostFor(0)!.querySelectorAll('[data-ink-text-layer] span'),
        ].find((s) => s.textContent?.includes('QQ123456C'))
      await until(() => textSpan() !== undefined)
      const span = textSpan()!
      const range = document.createRange()
      range.selectNodeContents(span)
      window.getSelection()!.removeAllRanges()
      window.getSelection()!.addRange(range)
      const box = button.getBoundingClientRect()
      const init = {
        clientX: box.left + 2,
        clientY: box.top + 2,
        bubbles: true,
        pointerId: 1,
        isPrimary: true,
        button: 0,
        pointerType: 'mouse',
      }
      button.dispatchEvent(new PointerEvent('pointerdown', { ...init, buttons: 1 }))
      button.dispatchEvent(new PointerEvent('pointerup', { ...init, buttons: 0 }))
      button.dispatchEvent(new MouseEvent('click', init))
      await settle()
      expect(doc.annotations.list.get()).toHaveLength(0)
    })

    it('redraws keep host children', async () => {
      const { engine, containerFor } = await custom([finding('a', 0)])
      const mark = containerFor('a')!
      const child = append(mark, 'span')
      const before = mark.getBoundingClientRect()
      engine.viewport.setZoom(2)
      await until(() => mark.getBoundingClientRect().width > before.width * 1.5)
      await settle()
      expect(containerFor('a')).toBe(mark)
      expect(child.parentElement).toBe(mark)
    })

    it('switching a key back to default replaces the mark and keeps focus on it', async () => {
      const { plugins, containerFor } = await custom([finding('a', 0)])
      containerFor('a')!.focus()
      plugins.setCustomMarks([])
      await settle()
      const mark = containerFor('a')!
      expect(mark.tagName).toBe('BUTTON')
      expect(document.activeElement).toBe(mark)
    })

    it('customMarks changes redraw without a rebuild', async () => {
      const { engine, plugins } = await setup([finding('a', 0)])
      const page = engine.pages.get(0)
      await until(() => engine.viewport.hostFor(0)!.querySelector('canvas') !== null)
      const canvas = engine.viewport.hostFor(0)!.querySelector('canvas')
      plugins.setCustomMarks(['sandbox.findings'])
      await settle()
      expect(
        engine.viewport.hostFor(0)!.querySelector('[data-record="a"]')!.tagName
      ).toBe('DIV')
      expect(engine.viewport.hostFor(0)!.querySelector('canvas')).toBe(canvas)
      expect(engine.pages.get(0)).toBe(page)
    })
  })

  describe('scrollToFirst()', () => {
    /** Spies on the viewport's scrollToRect, the call `ctx.scrollTo` makes. */
    const spyScroll = (engine: { viewport: Viewport }) =>
      vi.spyOn(engine.viewport, 'scrollToRect')

    it('returns the handle', async () => {
      const { handle } = await setup([])
      expect(handle.scrollToFirst()).toBe(handle)
    })

    it('scrolls once to the first new mark in reading order: page, then top to bottom', async () => {
      const { engine, findings } = await setup(
        [],
        {},
        { fixture: 'mixed-page-sizes', scrollToFirst: true }
      )
      const scroll = spyScroll(engine)
      findings.addMissing([
        finding('low', 1, 100),
        finding('high', 1, 600),
        finding('b', 2),
      ])
      await settle()
      expect(scroll).toHaveBeenCalledTimes(1)
      expect(scroll.mock.calls[0]!.slice(0, 2)).toEqual([1, finding('high', 1, 600).rect])
    })

    it('scrolls the viewer to a new mark on a page out of view, moving no focus', async () => {
      const { container, engine, findings } = await setup(
        [],
        {},
        { fixture: 'mixed-page-sizes', scrollToFirst: true }
      )
      const last = engine.viewport.layout.get().boxes.length - 1
      const before = container.scrollTop
      const focused = document.activeElement
      findings.add(finding('far', last))
      await until(() => engine.pages.has(last))
      expect(container.scrollTop).toBeGreaterThan(before)
      expect(document.activeElement).toBe(focused)
    })

    it("doesn't scroll for the records a document opens with, undo or redo", async () => {
      const { doc, engine, findings } = await setup(
        [finding('a', 0)],
        {},
        { scrollToFirst: true }
      )
      const scroll = spyScroll(engine)
      await settle()
      expect(scroll).not.toHaveBeenCalled()
      findings.add(finding('b', 0, 200))
      await settle()
      expect(scroll).toHaveBeenCalledTimes(1)
      doc.history.undo()
      doc.history.redo()
      await settle()
      expect(scroll).toHaveBeenCalledTimes(1)
    })

    it('scrolls when a record changes to pass where, not when a marked one changes', async () => {
      const closed = { ...finding('c', 0, 300), open: false }
      const { engine, findings } = await setup(
        [finding('a', 0), closed],
        {},
        { scrollToFirst: true }
      )
      const scroll = spyScroll(engine)
      findings.update('a', {
        reason: 'Moved',
        rect: { x: 0, y: 0, width: 10, height: 10 },
      })
      findings.add({ ...finding('d', 0), open: false })
      await settle()
      expect(scroll).not.toHaveBeenCalled()
      findings.update('c', { open: true })
      await settle()
      expect(scroll).toHaveBeenCalledWith(0, closed.rect, expect.anything())
    })

    it('skips a new record that stops passing where before the change settles', async () => {
      const { engine, findings } = await setup([], {}, { scrollToFirst: true })
      const scroll = spyScroll(engine)
      findings.add(finding('a', 0))
      findings.update('a', { open: false })
      await settle()
      expect(scroll).not.toHaveBeenCalled()
    })

    it("doesn't scroll to a record of the next document when one closes before the change settles", async () => {
      // Every document opens with `initial`, so the next one has the same id.
      const initial: Finding[] = []
      const { current, engine, findings } = await setup(
        initial,
        {},
        { scrollToFirst: true }
      )
      const next = await openFixtureInBrowser('text-simple')
      cleanup.push(() => next.destroy())
      const scroll = spyScroll(engine)
      findings.add(finding('a', 0))
      initial.push(finding('a', 0))
      current.set(next)
      expect(findings.has('a')).toBe(true)
      await settle()
      expect(scroll).not.toHaveBeenCalled()
    })

    it("doesn't scroll without scrollToFirst()", async () => {
      const { engine, findings } = await setup([])
      const scroll = spyScroll(engine)
      findings.add(finding('a', 0))
      await settle()
      expect(scroll).not.toHaveBeenCalled()
    })

    it('scrolls smoothly, or at once when the user asks for reduced motion', async () => {
      const { engine, findings } = await setup([], {}, { scrollToFirst: true })
      const scroll = spyScroll(engine)
      findings.add(finding('a', 0))
      await settle()
      expect(scroll.mock.calls[0]![2]).toEqual({ behavior: 'smooth' })

      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: query.includes('reduce'),
      }))
      cleanup.push(() => vi.unstubAllGlobals())
      findings.add(finding('b', 0, 200))
      await settle()
      expect(scroll.mock.calls[1]![2]).toEqual({ behavior: 'instant' })
    })
  })
})
