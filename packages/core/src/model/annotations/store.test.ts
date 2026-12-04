import { describe, expect, it, vi } from 'vitest'

import { normalizeColor, staticDefaults } from './defaults'
import { createHistory } from './history'
import { createAnnotationStore, deriveRect, type AnnotationChange } from './store'

import type { EmbeddedFieldPatch } from './embedded'
import type { Annotation } from './types'

const quads = [
  {
    p1: { x: 72, y: 715 },
    p2: { x: 300, y: 715 },
    p3: { x: 72, y: 695 },
    p4: { x: 300, y: 695 },
  },
]
const ids = (() => {
  let n = 0
  return () => `id-${++n}`
})()
const now = () => '2026-10-12T12:00:00.000Z'

function store(initial: Annotation[] = []) {
  return createAnnotationStore({
    mode: { mode: 'uncontrolled', initial },
    defaults: staticDefaults,
    id: ids,
    now,
  })
}

describe('deriveRect', () => {
  it('derives from quads, paths, line and vertices', () => {
    expect(deriveRect({ type: 'highlight', page: 0, quads })).toEqual({
      x: 72,
      y: 695,
      width: 228,
      height: 20,
    })
    expect(
      deriveRect({
        type: 'ink',
        page: 0,
        inklist: [
          [
            { x: 0, y: 0 },
            { x: 10, y: 4 },
          ],
        ],
        width: 2,
      })
    ).toEqual({ x: -1, y: -1, width: 12, height: 6 })
    expect(
      deriveRect({ type: 'line', page: 0, start: { x: 5, y: 5 }, end: { x: 1, y: 9 } })
    ).toEqual({ x: 1, y: 5, width: 4, height: 4 })
    expect(
      deriveRect({
        type: 'polygon',
        page: 0,
        vertices: [
          { x: 0, y: 0 },
          { x: 4, y: 0 },
          { x: 2, y: 3 },
        ],
      })
    ).toEqual({ x: 0, y: 0, width: 4, height: 3 })
  })
  it('throws when a rect-based type has no rect', () => {
    expect(() => deriveRect({ type: 'text', page: 0 })).toThrow(/rect is required/)
  })
})

describe('normalizeColor', () => {
  it('accepts hex and rgb forms', () => {
    expect(normalizeColor('#abc')).toBe('#AABBCC')
    expect(normalizeColor(' #f2c230 ')).toBe('#F2C230')
    expect(normalizeColor('rgb(242, 194, 48)')).toBe('#F2C230')
    expect(normalizeColor('rgb(242 194 48)')).toBe('#F2C230')
    expect(normalizeColor('tomato')).toBeUndefined()
  })
})

describe('AnnotationStore (uncontrolled)', () => {
  it('completes input with id, timestamps, source, defaults and derived rect', () => {
    const s = store()
    const a = s.add({ type: 'highlight', page: 0, quads })
    expect(a).toMatchObject({
      id: 'id-1',
      type: 'highlight',
      source: 'session',
      createdAt: now(),
      modifiedAt: now(),
      color: staticDefaults.color('highlight'),
      opacity: staticDefaults.opacity('highlight'),
      rect: { x: 72, y: 695, width: 228, height: 20 },
    })
    expect(s.list.get()).toEqual([a])
    expect(s.get('id-1')).toBe(a)
  })

  it('fills the redact interiorColor default', () => {
    const a = store().add({
      type: 'redact',
      page: 1,
      rect: { x: 1, y: 1, width: 5, height: 5 },
    })
    expect(a.type).toBe('redact')
    if (a.type === 'redact') {
      expect(a.interiorColor).toBe(staticDefaults.fill())
    }
  })

  it('rejects invalid input through zod', () => {
    expect(() => store().add({ type: 'highlight', page: -1, quads })).toThrow()
  })

  it('updates bump modifiedAt and emit before/after', () => {
    let t = 0
    const s = createAnnotationStore({
      mode: { mode: 'uncontrolled' },
      defaults: staticDefaults,
      id: ids,
      now: () => `2026-10-12T12:00:0${++t}.000Z`,
    })
    const a = s.add({
      type: 'text',
      page: 0,
      rect: { x: 0, y: 0, width: 20, height: 20 },
      contents: 'hi',
    })
    const fn = vi.fn()
    s.on('change', fn)
    const b = s.update(a.id, { contents: 'edited' })
    expect(b?.contents).toBe('edited')
    expect(b?.modifiedAt).toBe('2026-10-12T12:00:02.000Z')
    expect(b?.createdAt).toBe('2026-10-12T12:00:01.000Z')
    expect(fn).toHaveBeenCalledWith({ kind: 'update', id: a.id, before: a, after: b })
    expect(s.update('missing', { contents: 'x' })).toBeUndefined()
  })

  it('fills a free-text box text colour from the defaults and leaves it unfilled', () => {
    const a = store().add({
      type: 'freetext',
      page: 0,
      rect: { x: 0, y: 0, width: 20, height: 20 },
      contents: 'hi',
    })
    expect(a).not.toHaveProperty('color')
    expect(a).toMatchObject({
      width: 0,
      defaultStyle: {
        color: staticDefaults.color('freetext'),
        fontFamily: 'Helvetica',
        fontSize: 12,
        textAlign: 'left',
      },
    })
  })

  it('merges a defaultStyle patch one level deep', () => {
    const s = store()
    const a = s.add({
      type: 'freetext',
      page: 0,
      rect: { x: 0, y: 0, width: 20, height: 20 },
      contents: 'hi',
      defaultStyle: { fontSize: 18, color: '#123456' },
    })
    const b = s.update(a.id, { defaultStyle: { fontWeight: 'bold' } })
    expect(b).toMatchObject({
      defaultStyle: {
        fontSize: 18,
        color: '#123456',
        fontFamily: 'Helvetica',
        textAlign: 'left',
        fontWeight: 'bold',
      },
    })
    // An `undefined` key in the patch removes it.
    const c = s.update(a.id, { defaultStyle: { fontWeight: undefined } })
    expect(c && 'defaultStyle' in c && c.defaultStyle).not.toHaveProperty('fontWeight')
    expect(c).toMatchObject({ defaultStyle: { fontSize: 18 } })
  })

  it('refuses to move a locked annotation but allows selecting it', () => {
    const s = store()
    const a = s.add({
      type: 'text',
      page: 0,
      rect: { x: 0, y: 0, width: 20, height: 20 },
    })
    s.update(a.id, { locked: true })
    expect(
      s.update(a.id, { rect: { x: 5, y: 5, width: 20, height: 20 } })
    ).toBeUndefined()
    s.select([a.id])
    expect(s.selection.get()).toEqual([a.id])
  })

  it('refuses to turn a locked stamp', () => {
    const s = store()
    const a = s.add({
      type: 'stamp',
      page: 0,
      rect: { x: 0, y: 0, width: 30, height: 10 },
      imagedata: 'data:image/png;base64,iVBORw0KGgo=',
    })
    s.update(a.id, { locked: true })
    expect(s.update(a.id, { rotation: 90 })).toBeUndefined()
    expect(s.get(a.id)).not.toHaveProperty('rotation')
  })

  it('removes and prunes selection, returns false for unknown ids', () => {
    const s = store()
    const a = s.add({
      type: 'text',
      page: 0,
      rect: { x: 0, y: 0, width: 20, height: 20 },
    })
    s.select([a.id])
    expect(s.remove(a.id)).toBe(true)
    expect(s.selection.get()).toEqual([])
    expect(s.remove(a.id)).toBe(false)
  })

  it('removing a note removes its replies', () => {
    const s = store()
    const root = s.add({
      type: 'text',
      page: 0,
      rect: { x: 0, y: 0, width: 20, height: 20 },
    })
    const reply = s.add({
      type: 'text',
      page: 0,
      rect: { x: 0, y: 0, width: 20, height: 20 },
      inReplyTo: root.id,
    })
    const nested = s.add({
      type: 'text',
      page: 0,
      rect: { x: 0, y: 0, width: 20, height: 20 },
      inReplyTo: reply.id,
    })
    const fn = vi.fn()
    s.on('change', fn)
    s.remove(root.id)
    expect(s.get(reply.id)).toBeUndefined()
    expect(s.get(nested.id)).toBeUndefined()
    // The change lists every removal, the target first, so a host can delete each one.
    expect(fn).toHaveBeenCalledWith({
      kind: 'remove',
      annotation: root,
      removed: [root, reply, nested],
    })
  })

  it('throws when the id generator repeats an id', () => {
    const s = createAnnotationStore({
      mode: { mode: 'uncontrolled' },
      defaults: staticDefaults,
      id: () => 'fixed',
      now,
    })
    s.add({ type: 'text', page: 0, rect: { x: 0, y: 0, width: 20, height: 20 } })
    expect(() =>
      s.add({ type: 'text', page: 0, rect: { x: 0, y: 0, width: 20, height: 20 } })
    ).toThrow(/fixed/)
    expect(s.list.get()).toHaveLength(1)
  })

  it('throws when add reuses an existing id, naming it', () => {
    const s = store()
    s.add({
      id: 'dup',
      type: 'text',
      page: 0,
      rect: { x: 0, y: 0, width: 20, height: 20 },
    })
    expect(() =>
      s.add({
        id: 'dup',
        type: 'text',
        page: 1,
        rect: { x: 0, y: 0, width: 20, height: 20 },
      })
    ).toThrow(/dup/)
    expect(s.list.get()).toHaveLength(1)
  })

  it('byPage filters and replaceAll emits a replace change', () => {
    const s = store()
    s.add({ type: 'text', page: 0, rect: { x: 0, y: 0, width: 20, height: 20 } })
    const b = s.add({
      type: 'text',
      page: 2,
      rect: { x: 0, y: 0, width: 20, height: 20 },
    })
    expect(s.byPage(2)).toEqual([b])
    const fn = vi.fn()
    s.on('change', fn)
    s.replaceAll([b], 'import')
    expect(s.list.get()).toEqual([b])
    expect(fn).toHaveBeenCalledWith({ kind: 'replace', reason: 'import' })
  })
})

describe('AnnotationStore (controlled warning timing)', () => {
  it('warns only when the host never applies the change', async () => {
    vi.useFakeTimers()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const s = createAnnotationStore({
        mode: {
          mode: 'controlled',
          initial: [],
          onChange: (next) => {
            // Like Vue's v-model: the host applies the list a microtask later.
            void Promise.resolve().then(() => {
              s.setControlledValue(next)
            })
          },
        },
        defaults: staticDefaults,
        id: ids,
        now,
      })
      s.add({ type: 'text', page: 0, rect: { x: 0, y: 0, width: 20, height: 20 } })
      await vi.runAllTimersAsync()
      expect(warn).not.toHaveBeenCalled()
      expect(s.list.get()).toHaveLength(1)

      const ignoring = createAnnotationStore({
        mode: { mode: 'controlled', initial: [], onChange: () => undefined },
        defaults: staticDefaults,
        id: ids,
        now,
      })
      ignoring.add({ type: 'text', page: 0, rect: { x: 0, y: 0, width: 20, height: 20 } })
      await vi.runAllTimersAsync()
      expect(warn).toHaveBeenCalledOnce()
      expect(warn.mock.calls[0]?.[0]).toMatch(/ControlledMutationIgnored/)
    } finally {
      warn.mockRestore()
      vi.useRealTimers()
    }
  })
})

describe('AnnotationStore (controlled warning window)', () => {
  const note = {
    type: 'text',
    page: 0,
    rect: { x: 0, y: 0, width: 20, height: 20 },
  } as const

  it('does not warn for a host that applies after one macrotask', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const s = createAnnotationStore({
        mode: {
          mode: 'controlled',
          initial: [],
          onChange: (next) => {
            void new Promise((r) => setTimeout(r, 0)).then(() => {
              s.setControlledValue(next)
            })
          },
        },
        defaults: staticDefaults,
        id: ids,
        now,
      })
      s.add(note)
      await new Promise((r) => setTimeout(r, 20))
      expect(warn).not.toHaveBeenCalled()
      expect(s.list.get()).toHaveLength(1)
    } finally {
      warn.mockRestore()
    }
  })

  it('warns exactly once after two macrotasks when the host never applies', async () => {
    vi.useFakeTimers()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const s = createAnnotationStore({
        mode: { mode: 'controlled', initial: [], onChange: () => undefined },
        defaults: staticDefaults,
        id: ids,
        now,
      })
      s.add(note)
      // The check is two chained zero-delay timers: fire the first alone, then the rest.
      await vi.advanceTimersToNextTimerAsync()
      expect(warn).not.toHaveBeenCalled()
      await vi.runAllTimersAsync()
      expect(warn).toHaveBeenCalledOnce()
    } finally {
      warn.mockRestore()
      vi.useRealTimers()
    }
  })
})

describe('AnnotationStore embedded guard (uncontrolled)', () => {
  const embedded: Annotation = {
    id: 'pdf:0:1R',
    type: 'text',
    icon: 'Comment',
    page: 0,
    rect: { x: 0, y: 0, width: 20, height: 20 },
    color: '#FFD400',
    opacity: 1,
    contents: 'from the file',
    createdAt: '2026-10-12T12:00:00.000Z',
    modifiedAt: '2026-10-12T12:00:00.000Z',
    source: 'pdf',
    locked: true,
  }
  /** As the file's reads leave it once they settle: editable. */
  const { locked: _, ...editable } = embedded
  const make = (item: Annotation = embedded) => {
    const s = createAnnotationStore({
      mode: { mode: 'uncontrolled' },
      defaults: staticDefaults,
    })
    s._setEmbedded([item])
    return s
  }

  it('ignores locked and source in an update to an embedded annotation', () => {
    const s = make(editable)
    const after = s.update(embedded.id, {
      locked: true,
      source: 'session',
      color: '#000000',
    })
    expect(after).toMatchObject({ source: 'pdf', color: '#000000' })
    expect(after?.locked).toBeUndefined()
    // Locked until the reads after `ready` settle: no edit, no removal.
    const locked = make()
    expect(locked.update(embedded.id, { locked: false, color: '#000000' })).toBe(
      undefined
    )
    expect(locked.remove(embedded.id)).toBe(false)
    // Its page is the file's too: PDF.js paints it there.
    expect(s.update(embedded.id, { page: 3 })).toBeUndefined()
    expect(s.get(embedded.id)!.page).toBe(0)
    expect(() =>
      s.add({ id: embedded.id, type: 'text', page: 0, rect: embedded.rect })
    ).toThrow(embedded.id)
  })

  it('replaceAll cannot erase, unlock or forge embedded annotations', () => {
    const s = make()
    const note = s.add({ type: 'text', page: 0, rect: embedded.rect })
    s.replaceAll([], 'import')
    expect(s.list.get()).toEqual([embedded])

    s.replaceAll(
      [
        {
          ...embedded,
          locked: false,
          source: 'session',
          contents: 'edited',
          color: '#000000',
        },
        { ...note, id: 'pdf:9:9R', source: 'pdf' },
        note,
      ],
      'sync'
    )
    // Locked: nothing of the list's version is taken.
    expect(s.list.get()).toEqual([embedded, note])
    const open = make(editable)
    open.replaceAll(
      [{ ...editable, locked: true, source: 'session', color: '#000000', page: 2 }],
      'sync'
    )
    expect(open.list.get()).toEqual([{ ...editable, color: '#000000' }])
  })

  it('_patchEmbedded merges fields onto the current version and emits reason embedded', () => {
    const s = make(editable)
    const note = s.add({ type: 'text', page: 0, rect: embedded.rect })
    // An edit made before the fields arrive is kept.
    s.update(embedded.id, { color: '#000000' })
    const changes: AnnotationChange[] = []
    s.on('change', (c) => changes.push(c))
    s._patchEmbedded(
      new Map<string, EmbeddedFieldPatch>([
        [embedded.id, { icon: 'Key' }],
        // Not in the list: ignored.
        ['pdf:0:9R', { icon: 'Key' }],
        // A session annotation: never patched.
        [note.id, { icon: 'Key' }],
      ])
    )
    expect(s.get(embedded.id)).toMatchObject({ icon: 'Key', color: '#000000' })
    expect(s.get(embedded.id)?.locked).toBeUndefined()
    expect(s.get(note.id)).toBe(note)
    expect(changes).toEqual([
      {
        kind: 'replace',
        reason: 'embedded',
        fields: new Map([[embedded.id, { icon: 'Key' }]]),
      },
    ])
  })

  it('_patchEmbedded skips fields that do not fit or fail the schema, and then emits nothing', () => {
    const s = make()
    const fn = vi.fn()
    s.on('change', fn)
    // It says which it could not merge, so they can stay locked.
    expect(
      s._patchEmbedded(
        new Map<string, EmbeddedFieldPatch>([
          ['pdf:0:9R', { icon: 'Key' }],
          // A note takes no callout.
          [embedded.id, { head: 'Slash' }],
        ])
      )
    ).toEqual(new Set(['pdf:0:9R', embedded.id]))
    expect(s._patchEmbedded(new Map([[embedded.id, { icon: 'not a name' }]]))).toEqual(
      new Set([embedded.id])
    )
    expect(fn).not.toHaveBeenCalled()
    expect(s.get(embedded.id)).toBe(embedded)
  })

  it('_patchEmbedded applies in controlled mode without proposing to onChange', () => {
    const onChange = vi.fn()
    const s = createAnnotationStore({
      mode: { mode: 'controlled', initial: [], onChange },
      defaults: staticDefaults,
    })
    s._setEmbedded([embedded])
    const changes: AnnotationChange[] = []
    s.on('change', (c) => changes.push(c))
    expect(s._patchEmbedded(new Map([[embedded.id, { icon: 'Key' }]]))).toEqual(new Set())
    expect(s.get(embedded.id)).toEqual({ ...embedded, icon: 'Key' })
    expect(onChange).not.toHaveBeenCalled()
    expect(changes).toMatchObject([{ kind: 'replace', reason: 'embedded' }])
  })

  const saved = (id: string): Annotation => {
    const { locked: _locked, ...rest } = embedded
    return { ...rest, id, contents: 'saved by Inkbar', source: 'session' }
  }

  it('_setLifted swaps file copies for session annotations, in order, as one change', () => {
    const s = make()
    const h = createHistory(s)
    const note = s.add({ type: 'text', page: 0, rect: embedded.rect })
    s.select([embedded.id, note.id])
    const changes: AnnotationChange[] = []
    s.on('change', (c) => changes.push(c))
    const [a, b] = [saved('a'), saved('b')]
    // A repeated id joins once; an id the list holds keeps the list's copy.
    s._setLifted(
      [a, b, { ...a, contents: 'again' }, { ...note, contents: 'file' }],
      [
        embedded.id,
        'pdf:0:9R',
        // Only embedded annotations leave.
        note.id,
      ]
    )
    expect(s.list.get()).toEqual([note, a, b])
    expect(s.selection.get()).toEqual([note.id])
    expect(changes).toEqual([
      { kind: 'replace', reason: 'file', lifted: [a, b], removed: [embedded.id] },
    ])
    // The add before it is still the one undo step.
    h.undo()
    expect(s.list.get()).toEqual([a, b])
    expect(h.canUndo.get()).toBe(false)
  })

  it('_setLifted with nothing to do emits nothing, and does nothing once destroyed', () => {
    const s = make()
    const fn = vi.fn()
    s.on('change', fn)
    s._setLifted([], ['pdf:0:9R'])
    expect(fn).not.toHaveBeenCalled()
    s.destroy()
    s._setLifted([saved('a')], [embedded.id])
    expect(s.list.get()).toEqual([embedded])
  })

  it('_setLifted in controlled mode removes the file copies and proposes the rest once', () => {
    const onChange = vi.fn()
    const host = saved('b')
    const s = createAnnotationStore({
      mode: { mode: 'controlled', initial: [host], onChange },
      defaults: staticDefaults,
    })
    s._setEmbedded([embedded])
    const changes: AnnotationChange[] = []
    s.on('change', (c) => changes.push(c))
    const a = saved('a')
    s._setLifted([a, { ...host, contents: 'file' }], [embedded.id])
    expect(s.list.get()).toEqual([host])
    expect(changes).toEqual([
      { kind: 'replace', reason: 'file', lifted: [], removed: [embedded.id] },
    ])
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith([host, a], {
      kind: 'replace',
      reason: 'file',
      lifted: [a],
      removed: [],
    })
  })

  it('still undoes an edit to an embedded annotation', () => {
    const s = make(editable)
    const h = createHistory(s)
    s.update(embedded.id, { color: '#000000' })
    h.undo()
    expect(s.get(embedded.id)).toEqual(editable)
    h.redo()
    expect(s.get(embedded.id)?.color).toBe('#000000')
  })
})

describe('one mask per page', () => {
  const rect = { x: 10, y: 10, width: 100, height: 80 }
  const mask = (page: number, shape: 'rect' | 'ellipse' = 'rect') =>
    ({ type: 'mask', page, rect, shape }) as const

  it('a second mask on a page replaces the first; one undo restores the first', () => {
    const s = store()
    const history = createHistory(s)
    const note = s.add({
      type: 'text',
      page: 0,
      rect: { x: 0, y: 0, width: 20, height: 20 },
    })
    const first = s.add(mask(0))
    const elsewhere = s.add(mask(1))
    const second = s.add(mask(0, 'ellipse'))
    expect(s.list.get()).toEqual([note, elsewhere, second])
    expect(s.get(first.id)).toBeUndefined()
    history.undo()
    expect(s.list.get()).toEqual([note, first, elsewhere])
    history.redo()
    expect(s.list.get()).toEqual([note, elsewhere, second])
  })

  it('drops the replaced mask from the selection', () => {
    const s = store()
    const first = s.add(mask(0))
    s.select([first.id])
    const second = s.add(mask(0))
    expect(s.selection.get()).toEqual([])
    s.select([second.id])
    expect(s.selection.get()).toEqual([second.id])
  })

  it('controlled: the replacement is one onChange, the new list without the old mask', () => {
    const onChange = vi.fn<(next: Annotation[], change: AnnotationChange) => void>()
    const s = createAnnotationStore({
      mode: { mode: 'controlled', initial: [], onChange },
      defaults: staticDefaults,
      id: ids,
      now,
    })
    const first = s.add(mask(0))
    expect(onChange).toHaveBeenCalledTimes(1)
    // The host has not applied the first yet: the next add builds on what was proposed.
    const second = s.add(mask(0, 'ellipse'))
    expect(onChange).toHaveBeenCalledTimes(2)
    const [next, change] = onChange.mock.calls[1]!
    expect(next).toEqual([second])
    expect(change).toMatchObject({ kind: 'add', annotation: { id: second.id } })
    expect(next).not.toContainEqual(expect.objectContaining({ id: first.id }))
    expect(s.list.get()).toEqual([])
  })
})

describe('AnnotationStore edit event', () => {
  it('edit fires before change for add, update and remove', () => {
    const s = store()
    const order: string[] = []
    s.on('edit', (e) => order.push(`edit:${e.kind}`))
    s.on('change', (c) => order.push(`change:${c.kind}`))
    const a = s.add({ type: 'highlight', page: 0, quads })
    s.update(a.id, { contents: 'x' })
    s.remove(a.id)
    expect(order).toEqual([
      'edit:add',
      'change:add',
      'edit:update',
      'change:update',
      'edit:remove',
      'change:remove',
    ])
  })

  it('edit fires before the list is set', () => {
    const s = store()
    let seen = -1
    s.on('edit', () => (seen = s.list.get().length))
    s.add({ type: 'highlight', page: 0, quads })
    expect(seen).toBe(0)
  })

  it('replaceAll fires no edit', () => {
    const s = store()
    const fn = vi.fn()
    s.on('edit', fn)
    s.replaceAll([], 'history')
    expect(fn).not.toHaveBeenCalled()
  })
})
