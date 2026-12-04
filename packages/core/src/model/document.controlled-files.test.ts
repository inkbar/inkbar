// A controlled host holding edits and deletions of a file's own annotations in its list: what the
// document draws, counts as changed and saves from the entries it applies, and nothing from those
// it ignores.
import {
  createEngine as createRealEngine,
  type Engine,
  type WriteInput,
} from '@inkbar/engine'
import { fixtureBytes } from '@inkbar/fixtures'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { nodeAssets } from '../test-support/node-assets'

import { openDocument, type InkDocument, type OpenOptions } from './document'
import { setEngineFactory } from './engine-factory'

import type { Annotation } from './annotations/types'

/** The real engine, in this thread, with every `write` recorded; `refuse` fails the next one. */
function realEngine() {
  const writes: WriteInput[] = []
  const state = { refuse: false }
  setEngineFactory(async (): Promise<Engine> => {
    const engine = await createRealEngine({ worker: false })
    return new Proxy(engine, {
      get(target, key, receiver) {
        if (key !== 'open') return Reflect.get(target, key, receiver) as unknown
        return async (...args: Parameters<Engine['open']>) => {
          const d = await target.open(...args)
          return new Proxy(d, {
            get(doc, name, r) {
              const value = Reflect.get(doc, name, r) as unknown
              if (typeof value !== 'function') return value
              const bound = (value as (...a: unknown[]) => unknown).bind(doc)
              if (name !== 'write') return bound
              return (input: WriteInput) => {
                writes.push(input)
                if (!state.refuse) return bound(input)
                state.refuse = false
                return bound({
                  ...input,
                  update: input.update!.map((u) => ({
                    ...u,
                    ref: { ...u.ref, objectNumber: 9999 },
                  })),
                })
              }
            },
          })
        }
      },
    })
  })
  return { writes, state }
}

let engine: ReturnType<typeof realEngine>
beforeEach(() => {
  engine = realEngine()
})
const opened: InkDocument[] = []
afterEach(() => {
  setEngineFactory(undefined)
  opened.splice(0).forEach((d) => d.destroy())
})

const square = 'pdf:0:37R'
const circle = 'pdf:0:40R'

/**
 * `bytes` opened by a host that applies every proposal at once, the reads after `ready` settled;
 * under the document key `key` when one is given.
 */
async function hosted(
  bytes?: Uint8Array,
  initial: Annotation[] = [],
  options: Partial<OpenOptions> = {},
  settle = true,
  key?: string
) {
  const host: { value: Annotation[]; doc?: InkDocument } = { value: initial }
  const data = (bytes ?? (await fixtureBytes('other-a'))).slice()
  const doc = await openDocument(key === undefined ? data : { data, key }, {
    assets: nodeAssets(),
    annotations: {
      mode: 'controlled',
      initial,
      onChange: (next) => {
        host.value = next
        host.doc?.annotations.setControlledValue(next)
      },
    },
    ...options,
  })
  host.doc = doc
  opened.push(doc)
  await doc.ready
  if (settle) await doc._liftSettled
  return {
    doc,
    value: () => host.value,
    push: (list: Annotation[]) => {
      host.value = list
      doc.annotations.setControlledValue(list)
    },
  }
}

/** The entries of a host's list under the file's ids, and the list without them. */
const fileEntries = (list: readonly Annotation[]) =>
  list.filter((a) => a.id.startsWith('pdf:'))
const others = (list: readonly Annotation[]) =>
  list.filter((a) => !a.id.startsWith('pdf:'))

const get = (doc: InkDocument, id: string): Annotation => {
  const a = doc.annotations.get(id)
  if (!a) throw new Error(`no ${id}`)
  return a
}

/** The object numbers of a write's updates and removals. */
const updated = (input: WriteInput | undefined) =>
  (input?.update ?? []).map((u) => u.ref.objectNumber)
const removed = (input: WriteInput | undefined) =>
  (input?.remove ?? []).map((r) => r.objectNumber)

/** A session annotation, so a save writes even when no file annotation changed. */
const addOne = (doc: InkDocument) =>
  doc.annotations.add({
    type: 'square',
    page: 0,
    rect: { x: 20, y: 20, width: 10, height: 10 },
  })

describe('an edit a controlled host holds', () => {
  it('is drawn by the overlay, changes the document and is saved in place, once', async () => {
    const { doc, value } = await hosted()
    doc.annotations.update(square, { color: '#00AA00' })
    expect(fileEntries(value())).toEqual([
      expect.objectContaining({ id: square, color: '#00AA00' }),
    ])
    expect(doc.changed.get()).toBe(true)
    expect(doc._redrawn.get()).toEqual(new Set([square]))
    expect(doc._hiddenCopies.get().get(0)).toContain('37R')
    const bytes = await doc.save()
    expect(updated(engine.writes[0])).toEqual([37])
    expect(removed(engine.writes[0])).not.toContain(37)
    // The same session again writes nothing new.
    expect(await doc.save()).toEqual(bytes)
    expect(engine.writes).toHaveLength(1)
    const back = await hosted(bytes)
    expect(get(back.doc, square).color).toBe('#00AA00')
  })

  it('dropped, brings the file’s copy back, and a save writes nothing for it', async () => {
    const { doc, value, push } = await hosted()
    doc.annotations.update(square, { color: '#00AA00' })
    push(others(value()))
    expect(get(doc, square)).toBe(doc.annotations._fileOriginal(square))
    expect(doc.changed.get()).toBe(false)
    expect(doc._redrawn.get()).toEqual(new Set())
    expect(doc._hiddenCopies.get().get(0) ?? new Set()).not.toContain('37R')
    addOne(doc)
    await doc.save()
    expect(engine.writes.at(-1)!.update).toBeUndefined()
  })

  it('equal to the file’s copy writes nothing', async () => {
    const { doc, value, push } = await hosted()
    push([...value(), { ...get(doc, square), modifiedAt: '2030-01-01T00:00:00.000Z' }])
    expect(doc.changed.get()).toBe(false)
    addOne(doc)
    await doc.save()
    expect(engine.writes.at(-1)!.update).toBeUndefined()
  })

  it('that a write fails on leaves the host’s list as it was, and the next save writes it', async () => {
    const { doc, value } = await hosted()
    doc.annotations.update(square, { color: '#00AA00' })
    const list = doc.annotations.list.get()
    const held = value()
    engine.state.refuse = true
    await expect(doc.save()).rejects.toMatchObject({
      code: 'SaveFailed',
      details: { annotation: square },
    })
    expect(doc.annotations.list.get()).toBe(list)
    expect(value()).toBe(held)
    expect(doc.changed.get()).toBe(true)
    const back = await hosted(await doc.save())
    expect(get(back.doc, square).color).toBe('#00AA00')
  })
})

describe('a deletion a controlled host holds', () => {
  it('hides the file’s copy and is saved as a removal; dropping the marker writes nothing', async () => {
    const { doc, value, push } = await hosted()
    doc.annotations.remove(circle)
    expect(fileEntries(value())).toEqual([
      expect.objectContaining({ id: circle, removed: true }),
    ])
    expect(doc.annotations.get(circle)).toBeUndefined()
    expect(doc.changed.get()).toBe(true)
    expect(doc._hiddenCopies.get().get(0)).toContain('40R')
    await doc.save()
    expect(removed(engine.writes[0])).toContain(40)
    push(others(value()))
    expect(get(doc, circle)).toBe(doc.annotations._fileOriginal(circle))
    expect(doc.changed.get()).toBe(false)
    expect(doc._hiddenCopies.get().get(0) ?? new Set()).not.toContain('40R')
    addOne(doc)
    await doc.save()
    expect(removed(engine.writes.at(-1))).not.toContain(40)
  })
})

describe('entries a controlled host holds that do not fit the file', () => {
  it('are not shown, saved or proposed back', async () => {
    const { doc, value, push } = await hosted()
    const copy = get(doc, square)
    const lifted = value()
    push([
      ...lifted,
      { ...copy, type: 'circle', color: '#00AA00' } as Annotation,
      { ...copy, id: 'pdf:0:999R', color: '#00AA00' },
      { ...copy, page: 1 },
    ])
    expect(doc.annotations.list.get().filter((a) => a.id === square)).toEqual([copy])
    expect(doc.annotations.get('pdf:0:999R')).toBeUndefined()
    expect(doc.changed.get()).toBe(false)
    const mine = addOne(doc)
    expect(value()).toEqual([...lifted, mine])
    await doc.save()
    expect(engine.writes.at(-1)!.update).toBeUndefined()
  })

  it('are all ignored when the file’s annotations are kept locked', async () => {
    const plain = await hosted()
    const copy = { ...get(plain.doc, square) }
    const { doc } = await hosted(
      undefined,
      [
        { ...copy, color: '#00AA00' },
        { ...get(plain.doc, circle), removed: true },
      ],
      { fileAnnotations: 'locked' }
    )
    expect(get(doc, square).color).toBe(copy.color)
    expect(doc.annotations.get(circle)).toBeDefined()
    expect(doc.changed.get()).toBe(false)
  })
})

describe('a list a controlled host passes at creation', () => {
  it('shows the file’s copies until the reads after `ready` settle, then its entries', async () => {
    const plain = await hosted()
    const copy = get(plain.doc, square)
    const { doc } = await hosted(
      undefined,
      [
        { ...copy, color: '#00AA00' },
        { ...get(plain.doc, circle), removed: true },
      ],
      {},
      false
    )
    expect(get(doc, square)).toMatchObject({ color: copy.color, locked: true })
    expect(doc.annotations.get(circle)).toBeDefined()
    expect(doc.changed.get()).toBe(false)
    await doc._liftSettled
    expect(get(doc, square)).toMatchObject({ color: '#00AA00', source: 'pdf' })
    expect(get(doc, square).locked).toBeUndefined()
    expect(doc.annotations.get(circle)).toBeUndefined()
    expect(doc.changed.get()).toBe(true)
  })
})

describe('an export imported into a fresh controlled open of the same file', () => {
  it('reproduces the edits, and a save writes them', async () => {
    const first = await hosted()
    first.doc.annotations.update(square, { color: '#00AA00' })
    first.doc.annotations.remove(circle)
    const out = JSON.stringify(first.doc.exportAnnotations('json'))
    const { doc, value } = await hosted()
    const result = doc.importAnnotations(out)
    expect(result.errors).toEqual([])
    expect(fileEntries(value()).map((a) => a.id)).toEqual([square])
    expect(get(doc, square).color).toBe('#00AA00')
    // A deletion is not exported.
    expect(doc.annotations.get(circle)).toBeDefined()
    await doc.save()
    expect(updated(engine.writes.at(-1))).toEqual([37])
  })
})

describe('an entry the host changes in place and pushes again', () => {
  it('is judged again, and the save’s update carries what it holds now', async () => {
    const { doc, value, push } = await hosted()
    const entry = { ...get(doc, square), color: '#00AA00' }
    push([...value(), entry])
    expect(get(doc, square).color).toBe('#00AA00')
    entry.color = '#0000AA'
    push([...others(value()), entry])
    expect(get(doc, square).color).toBe('#0000AA')
    const bytes = await doc.save()
    expect(updated(engine.writes.at(-1))).toEqual([37])
    const back = await hosted(bytes)
    expect(get(back.doc, square).color).toBe('#0000AA')
  })
})

describe('a marker whose other fields differ from the file’s copy', () => {
  it('is saved as a removal, nothing of it in the update', async () => {
    const { doc, value, push } = await hosted()
    push([...value(), { ...get(doc, circle), color: '#00AA00', removed: true }])
    expect(doc.annotations.get(circle)).toBeUndefined()
    await doc.save()
    expect(removed(engine.writes.at(-1))).toContain(40)
    expect(updated(engine.writes.at(-1))).not.toContain(40)
  })
})

describe('an export from another document', () => {
  it('has its entries under the file’s ids skipped and reported on import', async () => {
    const first = await hosted(undefined, [], {}, true, 'one')
    first.doc.annotations.update(square, { color: '#00AA00' })
    const out = first.doc.exportAnnotations('json')
    expect(out.documentKey).toBe('one')
    const same = await hosted(undefined, [], {}, true, 'one')
    expect(same.doc.importAnnotations(out).errors).toEqual([])
    expect(get(same.doc, square).color).toBe('#00AA00')
    const { doc, value } = await hosted(undefined, [], {}, true, 'two')
    const result = doc.importAnnotations(out)
    expect(result.errors).toEqual([
      { index: 0, issues: [expect.stringMatching(/another document/)] },
    ])
    expect(fileEntries(value())).toEqual([])
    expect(get(doc, square)).toBe(doc.annotations._fileOriginal(square))
  })
})

describe('a host keeping its list across a save and a reopen', () => {
  it('has its entries equal to the saved copies left untouched', async () => {
    const first = await hosted()
    first.doc.annotations.update(square, { color: '#00AA00', contents: 'edited' })
    first.doc.annotations.remove(circle)
    const kept = first.value()
    const bytes = await first.doc.save()
    const writes = engine.writes.length
    const { doc, value } = await hosted(bytes, kept)
    expect(value()).toBe(kept)
    // The square's entry equals the saved copy; the circle's marker names nothing now.
    expect(doc.changed.get()).toBe(false)
    expect(get(doc, square)).toBe(doc.annotations._fileOriginal(square))
    expect(doc.annotations.get(circle)).toBeUndefined()
    await doc.save()
    expect(engine.writes.length).toBe(writes)
  })

  it('applies an entry the save did not keep exactly as an edit: a note moved to a larger box', async () => {
    const note = 'pdf:0:22R'
    const first = await hosted()
    const rect = { ...get(first.doc, note).rect, width: 40, height: 40 }
    first.doc.annotations.update(note, { rect, contents: 'moved' })
    const kept = first.value()
    const { doc } = await hosted(await first.doc.save(), kept)
    // The file keeps a note's icon box, 22 pt square, and the host's entry differs from it.
    expect(doc.annotations._fileOriginal(note)!.rect).toMatchObject({
      width: 22,
      height: 22,
    })
    expect(get(doc, note).rect).toEqual(rect)
    expect(doc.changed.get()).toBe(true)
  })
})
