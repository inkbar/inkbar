import { afterEach, describe, expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'

import { resolveLabel } from '../../../messages'
import { writable } from '../../../model/readable'
import { redactionApplying } from '../../../model/redaction/busy'
import { ENGLISH, type MessageState } from '../../messages-state'
import { mountContainer, openFixtureInBrowser, until } from '../../test-utils'
import { markSlotProps } from '../../ui'
import { mountViewer } from '../../viewer-engine'
import { definePlugin } from '../define'
import { createPluginHost, type MarkTarget } from '../host'

import type { CardSpec } from './card'
import type { MarksOptions } from './marks'
import type { Records } from './records'
import type { Rect } from '../../../model/geometry'
import type { RecordBase } from '../../../model/records'

interface Finding extends RecordBase {
  page: number
  rect: Rect
  reason: string
  open: boolean
}

const finding = (id: string, y = 500): Finding => ({
  id,
  page: 0,
  rect: { x: 100, y, width: 144, height: 40 },
  reason: `Reason ${id}`,
  open: true,
})

const cleanup: (() => void)[] = []
afterEach(() => cleanup.splice(0).forEach((f) => f()))

type CardFor = (f: Finding, findings: Records<Finding>) => CardSpec

/** Accept closes the finding (its mark goes); Dismiss renames it. */
const defaultCard: CardFor = (f, findings) => ({
  title: f.reason,
  actions: {
    Accept: () => findings.update(f.id, { open: false }),
    Dismiss: () => findings.update(f.id, { reason: `${f.reason}!` }),
  },
})

/**
 * A viewer, in a root and scroll element as `createViewer` makes them, whose one plugin,
 * `sandbox`, draws its open `findings` as marks with `opts` and cards from `card` (none with
 * `card: null`). The host renders `sandbox.findings` unless `custom` is false.
 */
async function setup(
  initial: Finding[],
  {
    card = defaultCard,
    custom = true,
    opts = {},
    messages,
  }: {
    card?: CardFor | null
    custom?: boolean
    opts?: Partial<MarksOptions<Finding>>
    messages?: ReturnType<typeof writable<MessageState>>
  } = {}
) {
  const doc = await openFixtureInBrowser('text-simple')
  const root = mountContainer(800, 600)
  root.setAttribute('data-ink-root', '')
  const container = document.createElement('div')
  container.setAttribute('data-ink-scroll', '')
  container.tabIndex = 0
  container.style.cssText = 'width:100%;height:100%;position:relative;'
  root.append(container)
  let findings!: Records<Finding>
  const factory = definePlugin('sandbox', (plugin) => {
    findings = plugin.records<Finding>('findings', { initial: () => initial })
    plugin.marks(findings, {
      where: (f) => f.open,
      rect: (f) => f.rect,
      label: (f) => f.reason,
      ...(card && { card: (f: Finding) => card(f, findings) }),
      ...opts,
    })
  })
  const plugins = createPluginHost({
    plugins: [factory()],
    document: writable(doc),
    history: () => doc.history,
    activated: writable<string | null>(null),
    setActivated() {},
    root: writable<HTMLElement | null>(container),
    ...(messages && { messages }),
  })
  if (custom) plugins.setCustomMarks(['sandbox.findings'])
  const engine = mountViewer({ container, document: doc, zoom: 1, plugins })
  cleanup.push(() => {
    engine.destroy()
    plugins.destroy()
    doc.destroy()
    root.remove()
  })
  await until(() => engine.pages.size > 0)
  const markFor = (id: string) =>
    container.querySelector<HTMLElement>(`.ink-plugin-layer > [data-record="${id}"]`)
  const targets = () => plugins.markTargets(0).get()
  const targetFor = (id: string) => targets().find((t) => t.record.id === id)
  /** Runs `id`'s action labelled `label`. */
  const run = (id: string, label: string) =>
    targetFor(id)!
      .actions.find((a) => resolveLabel(a.label) === label)!
      .run()
  return { doc, container, engine, plugins, findings, markFor, targets, targetFor, run }
}

/** Appends a `<button>` to `parent`, standing in for the host's content. */
const hostButton = (parent: HTMLElement) => {
  const button = document.createElement('button')
  button.textContent = 'Host'
  parent.append(button)
  return button
}

const live = {
  selected: false,
  focused: false,
  markFocus: 'tab',
  paused: false,
} as const

describe('mark targets', () => {
  it("targets list the page's host-rendered marks with their elements", async () => {
    const { targets, markFor } = await setup([
      finding('a', 600),
      { ...finding('b', 500), open: false },
      finding('c', 400),
    ])
    const list = targets()
    expect(list.map((t) => t.record.id)).toEqual(['a', 'c'])
    expect(list.map((t) => t.element)).toEqual([markFor('a'), markFor('c')])
    expect(list[0]).toMatchObject({
      key: 'sandbox.findings',
      plugin: 'sandbox',
      records: 'sandbox.findings',
    })
  })

  it('rects are per line, relative to the element', async () => {
    const lines: Rect[] = [
      { x: 100, y: 520, width: 144, height: 20 },
      { x: 100, y: 500, width: 80, height: 20 },
    ]
    const { engine, plugins, targetFor, markFor } = await setup([finding('a')], {
      opts: { rects: () => lines },
    })
    // The registration carries `rects`, for lists and thumbnails.
    expect(plugins.marks.of('sandbox.findings')[0]!.rects!(finding('a'))).toEqual(lines)
    const transform = engine.viewport.transformFor(0)
    const box = transform.toCssRect(finding('a').rect)
    const target = targetFor('a')!
    expect(target.box).toEqual(box)
    const mark = markFor('a')!
    expect(mark.style.left).toBe(`${box.left}px`)
    expect(target.rects).toEqual(
      lines.map((r) => {
        const css = transform.toCssRect(r)
        return {
          left: css.left - box.left,
          top: css.top - box.top,
          width: css.width,
          height: css.height,
        }
      })
    )
  })

  it('without rects, one box covers the element', async () => {
    const { engine, targetFor } = await setup([finding('a')])
    const box = engine.viewport.transformFor(0).toCssRect(finding('a').rect)
    expect(targetFor('a')!.rects).toEqual([
      { left: 0, top: 0, width: box.width, height: box.height },
    ])
  })

  it('actions come from the card in order', async () => {
    const { targetFor } = await setup([finding('a')])
    expect(targetFor('a')!.actions.map((a) => resolveLabel(a.label))).toEqual([
      'Accept',
      'Dismiss',
    ])
    const props = markSlotProps(targetFor('a')!, live)
    expect(props.actions.map((a) => a.label)).toEqual(['Accept', 'Dismiss'])
  })

  it('a card that throws for one record leaves the rest of the page drawn', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    cleanup.push(() => error.mockRestore())
    const thrown = new Error('no card')
    const { markFor, targets, targetFor } = await setup(
      [finding('a', 600), finding('b', 500), finding('c', 400)],
      {
        card: (f, findings) => {
          if (f.id === 'b') throw thrown
          return defaultCard(f, findings)
        },
      }
    )
    for (const id of ['a', 'b', 'c'])
      expect(markFor(id)?.hasAttribute('data-custom')).toBe(true)
    expect(targets().map((t) => t.record.id)).toEqual(['a', 'b', 'c'])
    expect(targetFor('b')!.actions).toEqual([])
    expect(targetFor('a')!.actions.map((a) => a.key)).toEqual(['Accept', 'Dismiss'])
    expect(targetFor('c')!.actions.map((a) => a.key)).toEqual(['Accept', 'Dismiss'])
    expect(error).toHaveBeenCalledTimes(1)
    expect(error).toHaveBeenCalledWith(thrown)
  })

  it('with no card there are no actions', async () => {
    const { targetFor } = await setup([finding('a')], { card: null })
    expect(targetFor('a')!.actions).toEqual([])
  })

  it('an action is one undo step', async () => {
    const { doc, run, targetFor } = await setup([finding('a')])
    run('a', 'Accept')
    expect(targetFor('a')).toBeUndefined()
    doc.history.undo()
    expect(targetFor('a')).toBeDefined()
    doc.history.redo()
    expect(targetFor('a')).toBeUndefined()
  })

  it('select selects the record', async () => {
    const { plugins, targetFor } = await setup([finding('a')])
    targetFor('a')!.select()
    expect(plugins.selection('sandbox.findings').selected.get()).toBe('a')
  })

  it('focus moves on after an action removes the mark', async () => {
    const { container, run, markFor } = await setup([
      finding('a', 600),
      finding('b', 500),
      finding('c', 400),
    ])
    hostButton(markFor('a')!).focus()
    run('a', 'Accept')
    expect(markFor('a')).toBeNull()
    expect(document.activeElement).toBe(markFor('b'))
    markFor('c')!.focus()
    run('c', 'Accept')
    expect(document.activeElement).toBe(markFor('b'))
    run('b', 'Accept')
    expect(document.activeElement).toBe(container)
  })

  it('focus elsewhere stays put', async () => {
    const { run, markFor } = await setup([finding('a', 600), finding('b', 500)])
    const outside = hostButton(document.body)
    cleanup.push(() => outside.remove())
    outside.focus()
    run('a', 'Accept')
    expect(markFor('a')).toBeNull()
    expect(document.activeElement).toBe(outside)
  })

  it('in roving mode the action leaves focus to the roving controller', async () => {
    const { plugins, run, markFor } = await setup([finding('a', 600), finding('b', 500)])
    plugins.setMarkFocus('roving')
    expect(plugins.markFocus.get()).toBe('roving')
    hostButton(markFor('a')!).focus()
    run('a', 'Accept')
    expect(document.activeElement).not.toBe(markFor('b'))
  })

  it('actions do nothing while editing is paused', async () => {
    const { doc, findings, run, targetFor } = await setup([finding('a')])
    const target = targetFor('a')!
    redactionApplying(doc.annotations).set(true)
    run('a', 'Accept')
    expect(findings.find('a')?.open).toBe(true)
    expect(targetFor('a')).toBe(target)
    expect(markSlotProps(target, { ...live, paused: true }).paused).toBe(true)
    redactionApplying(doc.annotations).set(false)
  })

  it('a throwing action is logged and the mark keeps focus', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    cleanup.push(() => error.mockRestore())
    const { doc, findings, run, markFor } = await setup([finding('a')], {
      card: (f, findings) => ({
        title: f.reason,
        actions: {
          Break: () => {
            findings.update(f.id, { reason: 'Changed' })
            throw new Error('boom')
          },
        },
      }),
    })
    const mark = markFor('a')!
    mark.focus()
    expect(() => run('a', 'Break')).not.toThrow()
    expect(error).toHaveBeenCalledTimes(1)
    expect(findings.find('a')?.reason).toBe('Changed')
    expect(document.activeElement).toBe(mark)
    doc.history.undo()
    expect(findings.find('a')?.reason).toBe('Reason a')
  })

  it('targets re-publish when messages change', async () => {
    const messages = writable<MessageState>(ENGLISH.get())
    let word = 'Accept'
    const { plugins, targetFor } = await setup([finding('a')], {
      messages,
      card: (f) => ({ title: f.reason, actions: [{ label: () => word, run() {} }] }),
    })
    const seen = vi.fn<(list: readonly MarkTarget[]) => void>()
    const stop = plugins.markTargets(0).subscribe(seen)
    cleanup.push(stop)
    word = 'Annehmen'
    messages.set({ ...ENGLISH.get() })
    expect(seen).toHaveBeenCalled()
    expect(resolveLabel(targetFor('a')!.actions[0]!.label)).toBe('Annehmen')
  })

  it('equal lists are not re-published', async () => {
    const { plugins, findings } = await setup([finding('a')])
    const seen = vi.fn()
    cleanup.push(plugins.markTargets(0).subscribe(seen))
    findings.update('a', { reason: 'Changed' })
    expect(seen).toHaveBeenCalledTimes(1)
    // Redraws page 0 with nothing on it changed.
    findings.add({ ...finding('z'), page: 1 })
    expect(seen).toHaveBeenCalledTimes(1)
  })

  it('a key the host stops rendering empties its targets', async () => {
    const { plugins, targets } = await setup([finding('a')])
    expect(targets()).toHaveLength(1)
    plugins.setCustomMarks([])
    expect(targets()).toEqual([])
  })

  it('tabbable follows focus only in roving', async () => {
    const { targetFor } = await setup([finding('a')])
    const target = targetFor('a')!
    expect(markSlotProps(target, live).tabbable).toBe(true)
    expect(markSlotProps(target, { ...live, markFocus: 'roving' }).tabbable).toBe(false)
    expect(
      markSlotProps(target, { ...live, markFocus: 'roving', focused: true }).tabbable
    ).toBe(true)
    const props = markSlotProps(target, { ...live, selected: true })
    expect(props.state).toBe('selected')
    expect(markSlotProps(target, live).state).toBe('idle')
    expect(props.select).toBe(target.select)
    expect(props.actions[0]!.run).toBe(target.actions[0]!.run)
  })

  it('a card open on a mark the host starts rendering closes', async () => {
    const { plugins, markFor } = await setup([finding('a')], { custom: false })
    await userEvent.click(markFor('a')!)
    const shown = () =>
      [...document.querySelectorAll<HTMLElement>('[data-ink-popover].ink-card')].find(
        (el) => !el.hidden
      )
    expect(shown()).toBeDefined()
    plugins.setCustomMarks(['sandbox.findings'])
    expect(markFor('a')!.tagName).toBe('DIV')
    expect(shown()).toBeUndefined()
  })
})
