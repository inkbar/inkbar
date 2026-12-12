import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { staticDefaults } from './defaults'
import { createSnapshotHistory } from './snapshot-history'
import { createAnnotationStore, type AnnotationChange } from './store'
import { createToolStyle } from './tool-style'

import type { Annotation } from './types'

const rect = { x: 0, y: 0, width: 20, height: 20 }
const fixedNow = () => '2026-10-12T12:00:00.000Z'

function controlledStore(initial: Annotation[] = []) {
  let value: Annotation[] = initial
  const onChange = vi.fn((next: Annotation[], _change: AnnotationChange) => {
    value = next
  })
  const s = createAnnotationStore({
    mode: { mode: 'controlled', initial, onChange },
    defaults: staticDefaults,
  })
  return { s, onChange, apply: () => s.setControlledValue(value), value: () => value }
}

function ignoringStore(initial: Annotation[] = [], now?: () => string) {
  const nexts: Annotation[][] = []
  const s = createAnnotationStore({
    mode: {
      mode: 'controlled',
      initial,
      onChange: (next) => {
        nexts.push(next)
      },
    },
    defaults: staticDefaults,
    ...(now ? { now } : {}),
  })
  return { s, nexts }
}

describe('AnnotationStore (controlled)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('proposes changes without applying them until the host pushes a value', () => {
    const { s, onChange, apply } = controlledStore()
    const a = s.add({ type: 'text', page: 0, rect })
    expect(s.list.get()).toEqual([])
    expect(onChange).toHaveBeenCalledWith([a], { kind: 'add', annotation: a })
    apply()
    expect(s.list.get()).toEqual([a])
  })

  it('leaves the list unchanged after update and remove until the host applies, and reports the right shapes', () => {
    const { s, onChange, apply, value } = controlledStore()
    const a = s.add({ type: 'text', page: 0, rect, contents: 'one' })
    apply()
    const b = s.update(a.id, { contents: 'two' })
    expect(b?.contents).toBe('two')
    expect(s.get(a.id)?.contents).toBe('one')
    expect(onChange).toHaveBeenLastCalledWith([b], {
      kind: 'update',
      id: a.id,
      before: a,
      after: b,
    })
    apply()
    expect(s.get(a.id)?.contents).toBe('two')
    expect(s.remove(a.id)).toBe(true)
    expect(s.list.get()).toHaveLength(1)
    expect(onChange).toHaveBeenLastCalledWith([], {
      kind: 'remove',
      annotation: b,
      removed: [b],
    })
    expect(value()).toEqual([])
    apply()
    expect(s.list.get()).toEqual([])
  })

  it('reconciles by id when the host passes a new list', () => {
    const { s, apply, value } = controlledStore()
    const a = s.add({ type: 'text', page: 0, rect })
    apply()
    s.select([a.id])
    const serverVersion: Annotation = { ...a, contents: 'server edit' }
    s.setControlledValue([serverVersion, ...value().filter((x) => x.id !== a.id)])
    expect(s.get(a.id)?.contents).toBe('server edit')
    expect(s.selection.get()).toEqual([a.id])
    s.setControlledValue([])
    expect(s.selection.get()).toEqual([])
  })

  it('warns when the host ignores a mutation', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { s } = ignoringStore()
    const a = s.add({ type: 'text', page: 0, rect })
    vi.runAllTimers()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]![0]).toContain('ControlledMutationIgnored')
    expect(warn.mock.calls[0]![0]).toContain(`for annotation ${a.id}.`)
    expect(s.list.get()).toEqual([])
  })

  it('drops an ignored add from the selection', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { s } = ignoringStore()
    const a = s.add({ type: 'text', page: 0, rect })
    s.select([a.id])
    expect(s.selection.get()).toEqual([a.id])
    vi.runAllTimers()
    expect(s.selection.get()).toEqual([])
  })

  it('does not warn when the host applies before the macrotask fires', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { s, apply } = controlledStore()
    s.add({ type: 'text', page: 0, rect })
    apply()
    vi.runAllTimers()
    expect(warn).not.toHaveBeenCalled()
  })

  it('does not warn in production builds', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.stubEnv('NODE_ENV', 'production')
    const { s } = ignoringStore()
    s.add({ type: 'text', page: 0, rect })
    vi.runAllTimers()
    expect(warn).not.toHaveBeenCalled()
  })

  it('warns once, naming the second change, when only the first of two same-millisecond updates is applied', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const a: Annotation = {
      ...controlledStore().s.completeInput({
        type: 'text',
        page: 0,
        rect,
        contents: 'zero',
      }),
    }
    const { s, nexts } = ignoringStore([a], fixedNow)
    s.update(a.id, { contents: 'first' })
    s.update(a.id, { contents: 'second' })
    s.setControlledValue(nexts[0]!)
    vi.runAllTimers()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]![0]).toContain('update')
    expect(s.get(a.id)?.contents).toBe('first')
  })

  it('does not warn when the host applies an update but re-stamps modifiedAt', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const base = controlledStore().s.completeInput({ type: 'text', page: 0, rect })
    const { s, nexts } = ignoringStore([base], fixedNow)
    s.update(base.id, { contents: 'edited' })
    s.setControlledValue(
      nexts[0]!.map((x) => ({ ...x, modifiedAt: '2030-01-01T00:00:00.000Z' }))
    )
    vi.runAllTimers()
    expect(warn).not.toHaveBeenCalled()
  })

  it('does not collide with an annotation whose id is "replace"', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { s } = ignoringStore()
    const a = s.add({ type: 'text', page: 0, rect, id: 'replace' })
    s.replaceAll([], 'import')
    vi.runAllTimers()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]![0]).toContain(a.id)
  })

  it('does not arm a warning for replace changes', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { s } = ignoringStore()
    s.replaceAll([], 'import')
    expect(vi.getTimerCount()).toBe(0)
    vi.runAllTimers()
    expect(warn).not.toHaveBeenCalled()
  })

  it('destroy cancels a pending warning and makes later calls no-ops', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { s, onChange } = controlledStore()
    s.add({ type: 'text', page: 0, rect })
    s.destroy()
    expect(vi.getTimerCount()).toBe(0)
    onChange.mockClear()
    const a = s.completeInput({ type: 'text', page: 0, rect })
    s.setControlledValue([a])
    expect(s.list.get()).toEqual([])
    expect(s.add({ type: 'text', page: 0, rect })).toBeDefined()
    expect(s.update(a.id, { contents: 'x' })).toBeUndefined()
    expect(s.remove(a.id)).toBe(false)
    s.replaceAll([a], 'import')
    expect(onChange).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
    vi.runAllTimers()
    expect(warn).not.toHaveBeenCalled()
  })

  it('destroyed uncontrolled stores ignore mutations too', () => {
    const s = createAnnotationStore({
      mode: { mode: 'uncontrolled' },
      defaults: staticDefaults,
    })
    s.destroy()
    s.add({ type: 'text', page: 0, rect })
    expect(s.list.get()).toEqual([])
  })

  it('does not alias the host array', () => {
    const { s } = controlledStore()
    const a = s.completeInput({ type: 'text', page: 0, rect })
    const hostList = [a]
    s.setControlledValue(hostList)
    hostList.push(s.completeInput({ type: 'text', page: 1, rect }))
    expect(s.list.get()).toHaveLength(1)

    const initial = [a]
    const u = createAnnotationStore({
      mode: { mode: 'uncontrolled', initial },
      defaults: staticDefaults,
    })
    initial.pop()
    expect(u.list.get()).toHaveLength(1)
  })

  it('setControlledValue throws in uncontrolled mode', () => {
    const s = createAnnotationStore({
      mode: { mode: 'uncontrolled' },
      defaults: staticDefaults,
    })
    expect(() => s.setControlledValue([])).toThrow(TypeError)
  })
})

describe('AnnotationStore (controlled): refuse', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  /** A host that holds `initial` and answers each proposal as `answer` says. */
  function host(initial: Annotation[], answer: (change: AnnotationChange) => boolean) {
    let value = initial
    const nexts: Annotation[][] = []
    const s = createAnnotationStore({
      mode: {
        mode: 'controlled',
        initial,
        onChange: (next, change) => {
          nexts.push(next)
          if (answer(change)) {
            value = next
            s.setControlledValue(value)
          } else s.refuse()
        },
      },
      defaults: staticDefaults,
    })
    return { s, nexts, value: () => value }
  }

  function seeded() {
    const seed = createAnnotationStore({
      mode: { mode: 'uncontrolled' },
      defaults: staticDefaults,
    })
    const a = seed.add({ type: 'square', page: 0, rect })
    const b = seed.add({ type: 'square', page: 0, rect: { ...rect, x: 100 } })
    return [a, b] as const
  }

  it('a refused remove leaves the annotation, warns nothing and tells the views', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const [a, b] = seeded()
    const { s } = host([a, b], (c) => c.kind !== 'remove')
    const changes: AnnotationChange[] = []
    s.on('change', (c) => changes.push(c))
    s.remove(a.id)
    vi.runAllTimers()
    expect(warn).not.toHaveBeenCalled()
    expect(s.list.get().map((x) => x.id)).toEqual([a.id, b.id])
    expect(s._getProposed(a.id)).toEqual(s.get(a.id))
    expect(changes).toEqual([{ kind: 'replace', reason: 'sync' }])
  })

  it('a refused move leaves the annotation where the host holds it', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const [a] = seeded()
    const { s } = host([a], (c) => c.kind !== 'update')
    s.update(a.id, { rect: { ...rect, x: 50 } })
    vi.runAllTimers()
    expect(warn).not.toHaveBeenCalled()
    expect(s.get(a.id)!.rect.x).toBe(0)
    expect(s._getProposed(a.id)!.rect.x).toBe(0)
  })

  it('the proposal after a refusal starts from the host’s list', () => {
    const [a, b] = seeded()
    const { s, nexts } = host([a, b], (c) => c.kind !== 'remove')
    s.remove(a.id)
    const added = s.add({ type: 'text', page: 0, rect })
    expect(nexts.at(-1)!.map((x) => x.id)).toEqual([a.id, b.id, added.id])
    expect(s.list.get().map((x) => x.id)).toEqual([a.id, b.id, added.id])
  })

  it('refuses every proposal the host has not answered, later ones included', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const [a, b] = seeded()
    const nexts: Annotation[][] = []
    const s = createAnnotationStore({
      mode: { mode: 'controlled', initial: [a, b], onChange: (next) => nexts.push(next) },
      defaults: staticDefaults,
    })
    s.remove(a.id)
    s.remove(b.id)
    expect(nexts.at(-1)).toEqual([])
    s.refuse()
    vi.runAllTimers()
    expect(warn).not.toHaveBeenCalled()
    expect(s.list.get().map((x) => x.id)).toEqual([a.id, b.id])
    s.update(a.id, { contents: 'kept' })
    expect(nexts.at(-1)!.map((x) => x.id)).toEqual([a.id, b.id])
  })

  it('drops a refused add from the selection at once', () => {
    const { s } = host([], () => false)
    const a = s.add({ type: 'text', page: 0, rect })
    s.select([a.id])
    expect(s.selection.get()).toEqual([])
    expect(s.list.get()).toEqual([])
  })

  it('still warns about a proposal made after the refusal and never answered', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const [a] = seeded()
    const s = createAnnotationStore({
      mode: { mode: 'controlled', initial: [a], onChange: () => undefined },
      defaults: staticDefaults,
    })
    s.remove(a.id)
    s.refuse()
    s.update(a.id, { contents: 'unanswered' })
    vi.runAllTimers()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]![0]).toContain('a update for')
  })

  it('adds no step to a controlled host’s history', () => {
    const [a] = seeded()
    const { s, value } = host([a], () => false)
    const history = createSnapshotHistory({ enabled: () => true, apply: () => undefined })
    history.observe(value())
    s.update(a.id, { rect: { ...rect, x: 50 } })
    history.observe(value())
    vi.runAllTimers()
    expect(history.canUndo.get()).toBe(false)
  })

  it('with nothing proposed it changes nothing and tells no one', () => {
    const [a] = seeded()
    const { s } = host([a], () => true)
    const changes: AnnotationChange[] = []
    s.on('change', (c) => changes.push(c))
    s.refuse()
    expect(changes).toEqual([])
    expect(s.list.get().map((x) => x.id)).toEqual([a.id])
  })

  it('throws in uncontrolled mode and does nothing once destroyed', () => {
    const plain = createAnnotationStore({
      mode: { mode: 'uncontrolled' },
      defaults: staticDefaults,
    })
    expect(() => plain.refuse()).toThrow(TypeError)
    const { s } = host([], () => true)
    s.destroy()
    expect(() => s.refuse()).not.toThrow()
  })
})

describe('AnnotationStore (controlled) with embedded annotations', () => {
  const embedded: Annotation = {
    id: 'pdf:0:1R',
    type: 'text',
    icon: 'Comment',
    page: 0,
    rect,
    color: '#FFD400',
    opacity: 1,
    createdAt: '2026-10-12T12:00:00.000Z',
    modifiedAt: '2026-10-12T12:00:00.000Z',
    source: 'pdf',
    locked: true,
  }

  it('keeps embedded items in the store and out of onChange', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.useFakeTimers()
    try {
      const { s, onChange, apply } = controlledStore()
      s._setEmbedded([embedded])
      expect(onChange).not.toHaveBeenCalled()
      expect(s.list.get()).toEqual([embedded])

      // Locked until the reads after `ready` settle: nothing changes it, nothing is proposed.
      expect(s.update(embedded.id, { color: '#000000' })).toBeUndefined()
      expect(onChange).not.toHaveBeenCalled()

      const note = s.add({ type: 'text', page: 0, rect })
      expect(onChange.mock.calls[0]?.[0]).toEqual([note])
      apply()
      expect(s.list.get().map((a) => a.id)).toEqual([embedded.id, note.id])

      // A host entry under its id waits for the lock state: the file's copy shows meanwhile.
      s.setControlledValue([{ ...embedded, source: 'session', contents: 'x' }])
      expect(s.list.get()).toEqual([embedded])

      expect(s.remove(embedded.id)).toBe(false)
      vi.runAllTimers()
      expect(warn).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
      warn.mockRestore()
    }
  })

  describe('pending proposals', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })
    afterEach(() => {
      vi.useRealTimers()
      vi.restoreAllMocks()
    })

    it('composes a second add on the first before the host applies', () => {
      const { s, onChange, apply } = controlledStore()
      const a = s.add({ type: 'text', page: 0, rect })
      const b = s.add({ type: 'text', page: 1, rect })
      expect(onChange).toHaveBeenLastCalledWith([a, b], { kind: 'add', annotation: b })
      apply()
      expect(s.list.get()).toEqual([a, b])
    })

    it('composes removals, so the second proposal holds neither', () => {
      const { s, onChange, apply } = controlledStore()
      const a = s.add({ type: 'text', page: 0, rect })
      const b = s.add({ type: 'text', page: 0, rect })
      const c = s.add({ type: 'text', page: 0, rect })
      apply()
      s.select([a.id, b.id])
      expect(s.remove(a.id)).toBe(true)
      expect(s.remove(b.id)).toBe(true)
      expect(onChange.mock.lastCall![0]).toEqual([c])
      // A second remove of an id already proposed away is a no-op.
      expect(s.remove(a.id)).toBe(false)
      apply()
      expect(s.list.get()).toEqual([c])
      expect(s.selection.get()).toEqual([])
    })

    it('lets select take an id that is only proposed so far', () => {
      const { s, apply } = controlledStore()
      const a = s.add({ type: 'text', page: 0, rect })
      s.select([a.id])
      expect(s.selection.get()).toEqual([a.id])
      apply()
      expect(s.list.get()).toEqual([a])
      expect(s.selection.get()).toEqual([a.id])
    })

    it('composes an update on a pending add', () => {
      const { s, onChange, apply } = controlledStore()
      const a = s.add({ type: 'text', page: 0, rect, contents: 'one' })
      const b = s.update(a.id, { contents: 'two' })
      expect(b?.contents).toBe('two')
      expect(onChange.mock.lastCall![0]).toEqual([b])
      apply()
      expect(s.get(a.id)?.contents).toBe('two')
    })

    it('keeps newer pending proposals when an older check fires', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      const { s, nexts } = ignoringStore()
      // Timers due together fire in creation order. This interleaves them so a's check fires
      // while b is still pending, and c is added between a's check and b's.
      let b: Annotation | undefined
      let c: Annotation | undefined
      let atC: Annotation[] | undefined
      // The check takes two macrotasks, so this chain is one hop longer than the check's.
      setTimeout(() => {
        setTimeout(() => {
          setTimeout(() => {
            expect(warn).toHaveBeenCalledTimes(1)
            c = s.add({ type: 'text', page: 0, rect })
            atC = nexts.at(-1)
          }, 0)
        }, 0)
        b = s.add({ type: 'text', page: 0, rect })
      }, 0)
      const a = s.add({ type: 'text', page: 0, rect })
      vi.runAllTimers()
      expect(atC).toEqual([a, b, c])
      expect(warn).toHaveBeenCalledTimes(3)
      // Every check has fired: the basis is the applied list again.
      const d = s.add({ type: 'text', page: 0, rect })
      expect(nexts.at(-1)).toEqual([d])
    })

    it('resets the basis to the applied list once the check fires without the host applying', () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      const { s, nexts } = ignoringStore()
      const a = s.add({ type: 'text', page: 0, rect })
      vi.runAllTimers()
      const b = s.add({ type: 'text', page: 0, rect })
      expect(nexts.at(-1)).toEqual([b])
      expect(a.id).not.toBe(b.id)
      s.select([a.id])
      expect(s.selection.get()).toEqual([])
    })
  })
})

describe('AnnotationStore (controlled) ids', () => {
  it('throws when add reuses an id, including one only proposed so far', () => {
    const { s, apply } = controlledStore()
    s.add({ id: 'dup', type: 'text', page: 0, rect })
    expect(() => s.add({ id: 'dup', type: 'text', page: 0, rect })).toThrow(/dup/)
    apply()
    expect(() => s.add({ id: 'dup', type: 'text', page: 0, rect })).toThrow(/dup/)
    expect(s.list.get()).toHaveLength(1)
  })
})

describe('tool style in controlled mode', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('toolStyle.set on a selection proposes one update per annotation inside one batch, and applies nothing first', () => {
    const { s, onChange, apply } = controlledStore()
    const a = s.add({ type: 'square', page: 0, rect })
    const b = s.add({ type: 'circle', page: 0, rect })
    apply()
    s.select([a.id, b.id])
    onChange.mockClear()
    const batches: number[] = []
    const history = {
      batch(fn: () => void) {
        batches.push(onChange.mock.calls.length)
        fn()
        batches.push(onChange.mock.calls.length)
      },
    }
    const style = createToolStyle({ store: s, history, activeGroup: () => undefined })
    style.set({ border: '#00FF00', width: 3 })
    expect(batches).toEqual([0, 2])
    const changes = onChange.mock.calls.map((c) => c[1])
    expect(changes.map((c) => c.kind)).toEqual(['update', 'update'])
    expect(changes.map((c) => (c.kind === 'update' ? c.id : ''))).toEqual([a.id, b.id])
    expect(onChange.mock.calls[1]![0]).toEqual([
      expect.objectContaining({ id: a.id, color: '#00FF00', width: 3 }),
      expect.objectContaining({ id: b.id, color: '#00FF00', width: 3 }),
    ])
    // Not applied until the host pushes the value back.
    expect(s.get(a.id)).toEqual(a)
    expect(s.get(b.id)).toEqual(b)
    apply()
    expect(s.get(a.id)).toMatchObject({ color: '#00FF00', width: 3 })
    expect(s.get(b.id)).toMatchObject({ color: '#00FF00', width: 3 })
  })

  it('edit fires before onChange for a controlled remove', () => {
    const order: string[] = []
    const s = createAnnotationStore({
      mode: {
        mode: 'controlled',
        initial: [],
        onChange: (_next, change) => {
          order.push(`onChange:${change.kind}`)
        },
      },
      defaults: staticDefaults,
      now: fixedNow,
    })
    s.on('edit', (e) => order.push(`edit:${e.kind}`))
    const a = s.add({ type: 'square', page: 0, rect })
    s.remove(a.id)
    expect(order).toEqual(['edit:add', 'onChange:add', 'edit:remove', 'onChange:remove'])
  })
})

describe('a controlled host holding the file’s annotations', () => {
  const at = '2026-12-01T10:00:00.000Z'
  const base = {
    page: 0,
    rect: { x: 10, y: 10, width: 20, height: 20 },
    color: '#FFD400',
    opacity: 1,
    contents: 'from the file',
    author: 'Reviewer',
    createdAt: at,
    modifiedAt: at,
    source: 'pdf',
  } as const
  const note: Annotation = { ...base, id: 'pdf:0:1R', type: 'text', icon: 'Comment' }
  const square: Annotation = {
    ...base,
    id: 'pdf:0:2R',
    type: 'square',
    rect: { x: 100, y: 100, width: 50, height: 50 },
    width: 1,
  }
  const answer: Annotation = { ...note, id: 'pdf:0:3R', inReplyTo: note.id }
  /** Ink whose author locked it: no move or delete, its text may change. */
  const authorLocked: Annotation = {
    ...base,
    id: 'pdf:0:4R',
    type: 'ink',
    width: 2,
    inklist: [
      [
        { x: 10, y: 10 },
        { x: 30, y: 30 },
      ],
    ],
  }
  /** Locked for what a redraw would lose: deletable, its text may change. */
  const unsupported: Annotation = { ...square, id: 'pdf:0:5R' }
  /** A note whose author locked only its text. */
  const lockedContents: Annotation = { ...note, id: 'pdf:0:6R' }
  const FILE = [note, square, answer, authorLocked, unsupported, lockedContents]
  type Lock = {
    locked: boolean
    reason?: 'author' | 'unsupported' | 'host' | 'cut' | 'inline'
    deletable: boolean
    textLocked: boolean
  }
  const open: Lock = { locked: false, deletable: true, textLocked: false }
  const LOCKS = new Map<string, Lock>([
    [note.id, open],
    [square.id, open],
    [answer.id, open],
    [
      authorLocked.id,
      { locked: true, reason: 'author' as const, deletable: false, textLocked: false },
    ],
    [
      unsupported.id,
      {
        locked: true,
        reason: 'unsupported' as const,
        deletable: true,
        textLocked: false,
      },
    ],
    [
      lockedContents.id,
      { locked: false, reason: 'author' as const, deletable: true, textLocked: true },
    ],
  ])
  const mine = (over: Partial<Annotation> = {}): Annotation =>
    ({
      ...base,
      id: 'mine',
      type: 'square',
      width: 1,
      source: 'session',
      ...over,
    }) as unknown as Annotation

  let tick = 0
  /**
   * A controlled store whose host applies every proposal at once, holding the file's
   * annotations with their lock state, the reads after `ready` settled (unless `settle` is false).
   */
  function hosted(
    initial: Annotation[] = [],
    {
      settle = true,
      locks = LOCKS,
      file = FILE,
    }: {
      settle?: boolean
      locks?: Map<string, Lock>
      file?: Annotation[]
    } = {}
  ) {
    let value: Annotation[] = initial
    const proposals: Annotation[][] = []
    let applying = true
    const s = createAnnotationStore({
      mode: {
        mode: 'controlled',
        initial,
        onChange: (next) => {
          proposals.push(next)
          value = next
          if (applying) s.setControlledValue(next)
        },
      },
      defaults: staticDefaults,
      now: () => `2026-12-03T09:00:${String(tick++ % 60).padStart(2, '0')}.000Z`,
    })
    s._setEmbedded(file.map((a) => ({ ...a, locked: true })))
    if (settle) s._setFileLocks(locks)
    return {
      s,
      proposals,
      value: () => value,
      push(list: Annotation[]) {
        value = list
        s.setControlledValue(list)
      },
      hold(fn: () => void) {
        applying = false
        try {
          fn()
        } finally {
          applying = true
        }
      },
      get: (id: string) => s.get(id)!,
    }
  }
  /** The ids of the list, each once: nothing shown twice. */
  const ids = (list: readonly Annotation[]) => list.map((a) => a.id)

  describe('proposals', () => {
    it('an edit is proposed as the host’s list with that annotation added, and shows once the host applies it', () => {
      const other = mine()
      const h = hosted([other])
      h.hold(() => {
        const after = h.s.update(square.id, { color: '#0000FF' })
        expect(after).toMatchObject({ id: square.id, color: '#0000FF', source: 'pdf' })
      })
      expect(h.get(square.id).color).toBe(square.color)
      expect(h.proposals.at(-1)).toEqual([
        other,
        expect.objectContaining({ id: square.id, color: '#0000FF' }),
      ])
      expect(h.proposals.at(-1)![1]).not.toHaveProperty('source')
      h.push(h.value())
      expect(h.get(square.id)).toMatchObject({ color: '#0000FF', source: 'pdf' })
      expect(h.get(square.id).locked).toBeUndefined()
      expect(ids(h.s.list.get())).toEqual([...ids(FILE), other.id])
    })

    it('a second edit replaces the entry where the host keeps it', () => {
      const a = mine({ id: 'a' })
      const b = mine({ id: 'b' })
      const h = hosted()
      h.push([a, { ...square, color: '#0000FF' }, b])
      h.s.update(square.id, { opacity: 0.5 })
      expect(h.value()).toEqual([
        a,
        expect.objectContaining({ id: square.id, color: '#0000FF', opacity: 0.5 }),
        b,
      ])
    })

    it('a deletion is proposed as the entry marked removed, replacing an edit entry', () => {
      const h = hosted()
      h.s.update(square.id, { color: '#0000FF' })
      expect(h.s.remove(square.id)).toBe(true)
      expect(h.value()).toEqual([
        expect.objectContaining({ id: square.id, color: '#0000FF', removed: true }),
      ])
      expect(h.s.get(square.id)).toBeUndefined()
      expect(h.s._fileRemoved.get()).toEqual(new Set([square.id]))
      // A deletion of one the host held no entry for adds the marker.
      expect(h.s.remove(unsupported.id)).toBe(true)
      expect(h.value()).toEqual([
        expect.objectContaining({ id: square.id, removed: true }),
        expect.objectContaining({ id: unsupported.id, removed: true }),
      ])
    })

    it('a thread’s deletion proposes a marker for each file annotation in it and drops the session replies', () => {
      const reply = mine({
        id: 'reply',
        type: 'text',
        icon: 'Comment',
        inReplyTo: note.id,
      })
      const h = hosted([reply])
      expect(h.s.remove(note.id)).toBe(true)
      expect(h.value()).toEqual([
        expect.objectContaining({ id: note.id, removed: true }),
        expect.objectContaining({ id: answer.id, removed: true }),
      ])
      expect(h.s.get(note.id)).toBeUndefined()
      expect(h.s.get(answer.id)).toBeUndefined()
      expect(h.s.get(reply.id)).toBeUndefined()
    })

    it('an edit put back by hand drops the entry', () => {
      const h = hosted()
      h.s.update(square.id, { color: '#0000FF' })
      h.s.update(square.id, { color: square.color })
      expect(h.value()).toEqual([])
      expect(h.get(square.id)).toBe(h.s._fileOriginal(square.id))
    })

    it('keeps every valid entry the host holds, an untouched one and a marker included, when the user adds one', () => {
      const untouched = { ...note }
      const edit = { ...square, color: '#0000FF' }
      const marker = { ...unsupported, removed: true as const }
      const h = hosted()
      h.push([untouched, edit, marker])
      const added = h.s.add({ type: 'square', page: 0, rect: square.rect })
      expect(h.value()).toEqual([untouched, edit, marker, added])
    })

    it('refuses an edit, and a deletion, of a file annotation before the reads after `ready` settle', () => {
      const h = hosted([], { settle: false })
      expect(h.s.update(square.id, { color: '#000000' })).toBeUndefined()
      expect(h.s.update(square.id, { contents: 'x' })).toBeUndefined()
      expect(h.s.remove(square.id)).toBe(false)
      expect(h.proposals).toEqual([])
    })

    it('gives every interface the same rules as uncontrolled mode', () => {
      const h = hosted()
      expect(h.s.canEdit(h.get(square.id))).toBe(true)
      expect(h.s.canEditText(h.get(square.id))).toBe(true)
      expect(h.s.canRemove(h.get(square.id))).toBe(true)
      expect(h.s.canEdit(h.get(answer.id))).toBe(false)
      expect(h.s.canEdit(h.get(unsupported.id))).toBe(false)
      expect(h.s.canRemove(h.get(unsupported.id))).toBe(true)
      expect(h.s.canRemove(h.get(authorLocked.id))).toBe(false)
      expect(h.s.canEditText(h.get(lockedContents.id))).toBe(false)
    })
  })

  describe('what the host’s list applies', () => {
    it('recomputes the viewer state of an entry, never taking it from the host', () => {
      const h = hosted()
      h.push([
        {
          ...square,
          color: '#0000FF',
          source: 'session',
          locked: true,
          lockReason: 'host',
          deletable: true,
          textLocked: true,
          hasAppearance: false,
        },
      ])
      const shown = h.get(square.id)
      expect(shown).toMatchObject({ color: '#0000FF', source: 'pdf' })
      for (const key of [
        'locked',
        'lockReason',
        'deletable',
        'textLocked',
        'hasAppearance',
      ])
        expect(shown, key).not.toHaveProperty(key)
      expect(h.s.canEdit(shown)).toBe(true)
    })

    it('shows the file’s own copy for an entry equal to it', () => {
      const h = hosted()
      h.push([{ ...square, modifiedAt: '2030-01-01T00:00:00.000Z' }])
      expect(h.get(square.id)).toBe(h.s._fileOriginal(square.id))
    })

    it('dropping the entry, or the marker, brings the file’s own copy back', () => {
      const h = hosted()
      h.push([
        { ...square, color: '#0000FF' },
        { ...note, removed: true },
      ])
      expect(h.get(square.id).color).toBe('#0000FF')
      expect(h.s.get(note.id)).toBeUndefined()
      expect(h.s.get(answer.id)).toBeUndefined()
      expect(h.s._fileRemoved.get()).toEqual(new Set([note.id, answer.id]))
      h.push([])
      expect(h.get(square.id)).toBe(h.s._fileOriginal(square.id))
      expect(h.get(note.id)).toBe(h.s._fileOriginal(note.id))
      expect(h.s._fileRemoved.get()).toEqual(new Set())
      expect(ids(h.s.list.get())).toEqual(ids(FILE))
    })

    it.each([
      ['its type differs', { ...square, type: 'circle', color: '#0000FF' }],
      [
        'it matches nothing in the file',
        { ...square, id: 'pdf:0:99R', color: '#0000FF' },
      ],
      ['it moves to another page', { ...square, page: 1 }],
      ['it changes the reply link', { ...answer, contents: 'x', inReplyTo: square.id }],
      ['it drops the reply link', { ...answer, contents: 'x', inReplyTo: undefined }],
      ['it fails the schema', { ...square, opacity: 7 }],
    ] as [string, Annotation][])(
      'ignores an entry when %s: not shown, not proposed back',
      (_, entry) => {
        const h = hosted()
        h.push([entry])
        expect(ids(h.s.list.get())).toEqual(ids(FILE))
        for (const a of FILE) expect(h.get(a.id)).toBe(h.s._fileOriginal(a.id))
        expect(h.s._fileRemoved.get()).toEqual(new Set())
        const added = h.s.add({ type: 'square', page: 0, rect: square.rect })
        expect(h.value()).toEqual([added])
      }
    )

    it('ignores a marker on a session id and an entry claiming to be the file’s under any other id', () => {
      const h = hosted()
      const kept = mine({ id: 'kept' })
      h.push([
        mine({ id: 'marked', removed: true }),
        mine({ id: 'claims', source: 'pdf' }),
        kept,
      ])
      expect(ids(h.s.list.get())).toEqual([...ids(FILE), kept.id])
      h.s.update(kept.id, { color: '#000000' })
      expect(ids(h.value())).toEqual([kept.id])
    })

    it('applies the first entry under an id and ignores the rest', () => {
      const h = hosted()
      h.push([
        { ...square, color: '#0000FF' },
        { ...square, color: '#00FF00' },
      ])
      expect(h.get(square.id).color).toBe('#0000FF')
      expect(h.s.list.get().filter((a) => a.id === square.id)).toHaveLength(1)
      h.s.update(square.id, { opacity: 0.5 })
      expect(h.value()).toEqual([
        expect.objectContaining({ color: '#0000FF', opacity: 0.5 }),
      ])
    })

    describe('the lock rules hold for the host', () => {
      it.each([
        ['a locked one restyled', { ...unsupported, color: '#0000FF' }],
        [
          'a locked one moved',
          { ...authorLocked, rect: { x: 0, y: 0, width: 5, height: 5 } },
        ],
        ['a text-locked one given new text', { ...lockedContents, contents: 'new' }],
        ['a text-locked one given a new author', { ...lockedContents, author: 'Me' }],
        ['a reply from the file restyled', { ...answer, color: '#0000FF' }],
        [
          'a locked one given new text and a colour',
          { ...authorLocked, contents: 'new', color: '#000000' },
        ],
      ] as [string, Annotation][])('ignores %s, as a whole', (_, entry) => {
        const h = hosted()
        h.push([entry])
        expect(h.get(entry.id)).toBe(h.s._fileOriginal(entry.id))
        h.s.add({ type: 'square', page: 0, rect: square.rect })
        expect(ids(h.value())).not.toContain(entry.id)
      })

      it.each([
        ['a text-locked one restyled', { ...lockedContents, color: '#0000FF' }, 'color'],
        [
          'a locked one given new text, its author allowing it',
          { ...authorLocked, contents: 'new' },
          'contents',
        ],
        [
          'a locked one given new text, its lock not reaching it',
          { ...unsupported, contents: 'new' },
          'contents',
        ],
        [
          'a reply from the file given new text',
          { ...answer, contents: 'new', author: 'Me' },
          'contents',
        ],
      ] as [string, Annotation, keyof Annotation][])('applies %s', (_, entry, key) => {
        const h = hosted()
        h.push([entry])
        expect(h.get(entry.id)[key]).toEqual(entry[key])
      })

      it('ignores a marker on one that may not be deleted, and applies one on a locked one that may', () => {
        const h = hosted()
        h.push([
          { ...authorLocked, removed: true },
          { ...unsupported, removed: true },
        ])
        expect(h.get(authorLocked.id)).toBe(h.s._fileOriginal(authorLocked.id))
        expect(h.s.get(unsupported.id)).toBeUndefined()
        h.s.add({ type: 'square', page: 0, rect: square.rect })
        expect(h.value().slice(0, -1)).toEqual([{ ...unsupported, removed: true }])
      })

      it.each(['host', 'cut', 'inline', 'author'] as const)(
        'ignores a marker on a thread whose reply is locked for %s',
        (reason) => {
          const locks = new Map(LOCKS)
          locks.set(answer.id, {
            locked: true,
            reason,
            deletable: false,
            textLocked: true,
          })
          const h = hosted([], { locks })
          h.push([{ ...note, removed: true }])
          expect(h.get(note.id)).toBeDefined()
          expect(h.get(answer.id)).toBeDefined()
          expect(h.s._fileRemoved.get()).toEqual(new Set())
        }
      )

      it('ignores every entry and marker when the host keeps the file’s annotations locked', () => {
        const locked = {
          locked: true,
          reason: 'host' as const,
          deletable: false,
          textLocked: true,
        }
        const h = hosted([], {
          locks: new Map<string, Lock>(FILE.map((a) => [a.id, locked])),
        })
        h.push([
          { ...square, color: '#0000FF' },
          { ...note, removed: true },
          { ...unsupported, removed: true },
        ])
        for (const a of FILE) expect(h.get(a.id)).toBe(h.s._fileOriginal(a.id))
        h.s.add({ type: 'square', page: 0, rect: square.rect })
        expect(h.value().map((a) => a.source)).toEqual(['session'])
      })
    })
  })

  describe('a list pushed before the reads after `ready` settle', () => {
    it('is held back, the file’s copies shown, then applied in the change the lock state lands in', () => {
      const entry = { ...square, color: '#0000FF' }
      const marker = { ...unsupported, removed: true as const }
      const other = mine()
      const h = hosted([entry, marker, other], { settle: false })
      // The file's copies, locked, and the host's own annotation.
      expect(ids(h.s.list.get())).toEqual([...ids(FILE), other.id])
      expect(h.get(square.id)).toMatchObject({ color: square.color, locked: true })
      // A change made meanwhile keeps what is held back.
      const added = h.s.add({ type: 'square', page: 0, rect: square.rect })
      expect(h.value()).toEqual([entry, marker, other, added])
      const changes: AnnotationChange[] = []
      h.s.on('change', (c) => changes.push(c))
      h.s._setFileLocks(LOCKS)
      expect(changes).toEqual([
        { kind: 'replace', reason: 'file', lifted: [], removed: [] },
      ])
      expect(h.get(square.id)).toMatchObject({ color: '#0000FF', source: 'pdf' })
      expect(h.get(square.id).locked).toBeUndefined()
      expect(h.s.get(unsupported.id)).toBeUndefined()
    })

    it('shows nothing under a file id before the file is read, and keeps it in proposals', () => {
      const entry = { ...square, color: '#0000FF' }
      const onChange = vi.fn()
      const s = createAnnotationStore({
        mode: { mode: 'controlled', initial: [entry], onChange },
        defaults: staticDefaults,
      })
      expect(s.list.get()).toEqual([])
      const added = s.add({ type: 'square', page: 0, rect: square.rect })
      expect(onChange).toHaveBeenLastCalledWith([entry, added], expect.anything())
    })
  })

  describe('an annotation read back from the data Inkbar saved with it', () => {
    it('measures a host entry against what the data restored, not the import’s reading', () => {
      const restored = {
        ...square,
        color: '#00AA00',
        modifiedAt: '2026-12-02T00:00:00.000Z',
      }
      const h = hosted([], { settle: false })
      h.push([{ ...restored }, { ...unsupported, color: '#00AA00' }])
      h.s._setFileLocks(LOCKS, new Map([[square.id, restored]]))
      const original = h.s._fileOriginal(square.id)!
      expect(original.color).toBe('#00AA00')
      // Equal to the restored copy: untouched, and the copy is shown.
      expect(h.get(square.id)).toBe(original)
      expect(h.get(unsupported.id)).toBe(h.s._fileOriginal(unsupported.id))
    })
  })

  describe('lifting', () => {
    it('ignores an entry or a marker under an id lifting took, and under an adopted mark’s', () => {
      const h = hosted([], { settle: false })
      const { source: _, ...rest } = square
      const lifted: Annotation = { ...rest, id: 'lifted', source: 'session' }
      h.s._setLifted([lifted], [square.id, unsupported.id])
      h.s._setFileLocks(LOCKS)
      h.push([lifted, { ...square, color: '#0000FF' }, { ...unsupported, removed: true }])
      expect(h.s.list.get().filter((a) => a.id === square.id)).toEqual([])
      expect(h.s.list.get().filter((a) => a.id === 'lifted')).toHaveLength(1)
      expect(h.s.list.get().filter((a) => a.id === unsupported.id)).toEqual([])
      expect(h.s._fileRemoved.get()).toEqual(new Set())
      h.s.update('lifted', { color: '#000000' })
      expect(ids(h.value())).toEqual(['lifted'])
    })
  })

  describe('an entry dropped while its annotation is being dragged', () => {
    it('shows the file’s copy once, keeps the hold, and the drag’s end proposes from that copy', () => {
      const h = hosted()
      h.push([{ ...square, color: '#0000FF' }])
      const release = h.s._holdDrawing(square.id)
      h.push([])
      expect(h.s.list.get().filter((a) => a.id === square.id)).toEqual([
        h.s._fileOriginal(square.id),
      ])
      expect(h.s._held.get()).toEqual(new Set([square.id]))
      const rect = { x: 120, y: 120, width: 50, height: 50 }
      h.s.update(square.id, { rect })
      release()
      expect(h.value()).toEqual([
        expect.objectContaining({ id: square.id, rect, color: square.color }),
      ])
    })
  })

  describe('replaceAll', () => {
    it('proposes the list without the entries it ignores', () => {
      const h = hosted()
      const kept = { ...square, color: '#0000FF' }
      h.s.replaceAll(
        [
          kept,
          { ...note, type: 'square' } as unknown as Annotation,
          { ...square, id: 'pdf:9:9R' },
        ],
        'history'
      )
      expect(h.value()).toEqual([kept])
    })
  })

  describe('undo and redo through the snapshot history', () => {
    function withHistory() {
      const h = hosted()
      const history = createSnapshotHistory({
        apply: (list) => h.s.replaceAll(list, 'history'),
        enabled: () => true,
      })
      h.s.setControlledValue = ((set) => (list: Annotation[]) => {
        set(list)
        history.observe(list)
      })(h.s.setControlledValue.bind(h.s))
      history.observe([])
      return { ...h, history }
    }

    it('of an edit', () => {
      const h = withHistory()
      h.s.update(square.id, { color: '#0000FF' })
      expect(h.value()).toHaveLength(1)
      h.history.undo()
      expect(h.value()).toEqual([])
      expect(h.get(square.id)).toBe(h.s._fileOriginal(square.id))
      h.history.redo()
      expect(h.get(square.id).color).toBe('#0000FF')
      expect(h.history.canUndo.get()).toBe(true)
      expect(h.history.canRedo.get()).toBe(false)
    })

    it('of a deletion, the marker in the snapshot', () => {
      const h = withHistory()
      h.s.update(square.id, { color: '#0000FF' })
      h.s.remove(square.id)
      expect(h.value()).toEqual([
        expect.objectContaining({ id: square.id, removed: true }),
      ])
      h.history.undo()
      expect(h.get(square.id).color).toBe('#0000FF')
      expect(h.value()[0]).not.toHaveProperty('removed')
      h.history.undo()
      expect(h.get(square.id)).toBe(h.s._fileOriginal(square.id))
      h.history.redo()
      h.history.redo()
      expect(h.s.get(square.id)).toBeUndefined()
      expect(h.s._fileRemoved.get()).toEqual(new Set([square.id]))
    })
  })

  describe('an entry the host changes in place', () => {
    it('is judged again when the host pushes a new list holding the same object', () => {
      const entry = { ...square, color: '#0000FF' }
      const h = hosted()
      h.push([entry])
      expect(h.get(square.id).color).toBe('#0000FF')
      entry.color = '#00FF00'
      h.push([entry])
      expect(h.get(square.id).color).toBe('#00FF00')
    })

    it('is ignored once the change makes it one the lock refuses', () => {
      const entry = { ...lockedContents, color: '#0000FF' }
      const h = hosted()
      h.push([entry])
      expect(h.get(lockedContents.id).color).toBe('#0000FF')
      entry.contents = 'new'
      h.push([entry])
      expect(h.get(lockedContents.id)).toBe(h.s._fileOriginal(lockedContents.id))
      h.s.add({ type: 'square', page: 0, rect: square.rect })
      expect(ids(h.value())).not.toContain(lockedContents.id)
    })

    it('is judged again when the store proposes it back', () => {
      const entry = { ...lockedContents, color: '#0000FF' }
      const h = hosted()
      h.push([entry])
      h.hold(() => {
        entry.contents = 'new'
        h.s.add({ type: 'square', page: 0, rect: square.rect })
      })
      expect(ids(h.proposals.at(-1)!)).not.toContain(lockedContents.id)
    })
  })

  describe('what the store proposes under a file id', () => {
    it('carries no viewer state but `removed`, in an edit entry or a marker', () => {
      const h = hosted()
      h.s.update(square.id, { color: '#0000FF' })
      h.s.update(unsupported.id, { contents: 'new' })
      h.s.remove(note.id)
      const entries = h.value()
      expect(ids(entries)).toEqual([square.id, unsupported.id, note.id, answer.id])
      for (const entry of entries)
        for (const key of [
          'source',
          'locked',
          'lockReason',
          'deletable',
          'textLocked',
          'hasAppearance',
        ])
          expect(entry, `${entry.id} ${key}`).not.toHaveProperty(key)
      expect(entries.map((a) => a.removed)).toEqual([undefined, undefined, true, true])
      // The host applying them shows them as before.
      expect(h.get(square.id)).toMatchObject({ color: '#0000FF', source: 'pdf' })
      expect(h.get(unsupported.id)).toMatchObject({
        contents: 'new',
        locked: true,
        lockReason: 'unsupported',
      })
      expect(h.s.get(note.id)).toBeUndefined()
    })
  })

  describe('a marker the host pushes on one of the file’s roots', () => {
    it('hides the session replies to it, which stay in the host’s list as it holds them', () => {
      const reply = mine({
        id: 'reply',
        type: 'text',
        icon: 'Comment',
        inReplyTo: note.id,
      })
      const deeper = mine({
        id: 'deeper',
        type: 'text',
        icon: 'Comment',
        inReplyTo: reply.id,
      })
      const other = mine({ id: 'other' })
      const marker = { ...note, removed: true as const }
      const h = hosted()
      h.push([reply, deeper, marker, other])
      expect(h.s.get(reply.id)).toBeUndefined()
      expect(h.s.get(deeper.id)).toBeUndefined()
      expect(h.s.get(answer.id)).toBeUndefined()
      expect(ids(h.s.list.get())).toEqual([
        square.id,
        authorLocked.id,
        unsupported.id,
        lockedContents.id,
        other.id,
      ])
      h.s.update(other.id, { color: '#000000' })
      expect(h.value()).toEqual([
        reply,
        deeper,
        marker,
        expect.objectContaining({ id: other.id, color: '#000000' }),
      ])
      // Dropping the marker shows them again.
      h.push([reply, deeper, other])
      expect(h.get(reply.id)).toMatchObject({ inReplyTo: note.id })
      expect(h.get(deeper.id)).toBeDefined()
    })
  })

  describe('a marker that fails the match rule', () => {
    it.each([
      ['it is on another page', { ...note, page: 1, removed: true }],
      ['it answers another', { ...note, inReplyTo: square.id, removed: true }],
      ['it drops the reply link', { ...answer, inReplyTo: undefined, removed: true }],
    ] as [string, Annotation][])('is ignored when %s', (_, marker) => {
      const h = hosted()
      h.push([marker])
      expect(h.get(marker.id)).toBe(h.s._fileOriginal(marker.id))
      expect(h.s._fileRemoved.get()).toEqual(new Set())
      h.s.add({ type: 'square', page: 0, rect: square.rect })
      expect(ids(h.value())).not.toContain(marker.id)
    })
  })

  describe('add under a file id', () => {
    it.each(['uncontrolled', 'controlled'] as const)(
      'throws, naming the id, as for a taken one (%s)',
      (mode) => {
        const onChange = vi.fn()
        const s = createAnnotationStore({
          mode:
            mode === 'controlled'
              ? { mode: 'controlled', initial: [], onChange }
              : { mode: 'uncontrolled' },
          defaults: staticDefaults,
        })
        s._setEmbedded(FILE.map((a) => ({ ...a, locked: true })))
        s._setFileLocks(LOCKS)
        const before = s.list.get()
        for (const id of ['pdf:0:77R', square.id])
          expect(() =>
            s.add({ id, type: 'square', page: 0, rect: square.rect })
          ).toThrowError(new RegExp(id))
        expect(onChange).not.toHaveBeenCalled()
        expect(s.list.get()).toBe(before)
      }
    )
  })

  describe('a held-back entry under an id lifting takes later', () => {
    it('is dropped when lifting lands', () => {
      const entry = { ...square, color: '#0000FF' }
      const other = mine()
      const h = hosted([entry, other], { settle: false })
      const { source: _, ...rest } = square
      const lifted: Annotation = { ...rest, id: 'lifted', source: 'session' }
      h.s._setLifted([lifted], [square.id])
      expect(ids(h.value())).toEqual([other.id, lifted.id])
      h.s._setFileLocks(LOCKS)
      expect(h.s.list.get().filter((a) => a.id === square.id)).toEqual([])
      expect(ids(h.value())).toEqual([other.id, lifted.id])
    })
  })
})
