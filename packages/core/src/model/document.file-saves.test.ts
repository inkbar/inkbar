// Saving what the session did to a file's own annotations: each one edited is changed where it is,
// each one deleted is removed with its pop-up, and nothing else of the file's is touched. Read
// back by core and by qpdf.
import {
  createEngine as createRealEngine,
  type Engine,
  type WriteInput,
} from '@inkbar/engine'
import { fixtureBytes, manifest, type FixtureName } from '@inkbar/fixtures'
import { qpdfAvailable, qpdfObjects, requireQpdfInCi } from '@inkbar/fixtures/qpdf'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { drawn, FakeImageData, heldEngines } from '../test-support/held-engines'
import { nodeAssets } from '../test-support/node-assets'

import { describeAnnotation } from './annotations/drawing/describe'
import { standardMeasure } from './annotations/drawing/text/measure'
import { translated } from './annotations/edit'
import { importEmbeddedPage } from './annotations/embedded'
import { openDocument, type InkDocument, type OpenOptions } from './document'
import { setEngineFactory } from './engine-factory'

import type { DrawContext } from './annotations/drawing/types'
import type { Annotation } from './annotations/types'

requireQpdfInCi()

/**
 * The real engine, in this thread, with every `write` and `redact` recorded. `change` rewrites
 * the next write's input before the engine takes it, so a test can hand the engine what it
 * refuses; `incremental` saves append to the original bytes, as a signed file's do.
 */
function realEngine() {
  const writes: WriteInput[] = []
  const redacts: WriteInput[] = []
  const state: {
    change?: ((input: WriteInput) => WriteInput) | undefined
    incremental: boolean
  } = {
    incremental: false,
  }
  const createEngine = vi.fn(async (): Promise<Engine> => {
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
              if (name === 'write')
                return (input: WriteInput) => {
                  writes.push(input)
                  const change = state.change
                  state.change = undefined
                  return bound(change ? change(input) : input)
                }
              if (name === 'redact')
                return (input: WriteInput) => {
                  redacts.push(input)
                  return bound(input)
                }
              if (name === 'save')
                return (options?: { mode?: string }) =>
                  bound(state.incremental ? { mode: 'incremental' } : options)
              return bound
            },
          })
        }
      },
    })
  })
  setEngineFactory(createEngine)
  return { writes, redacts, state }
}

let engine: ReturnType<typeof realEngine>
beforeEach(() => {
  engine = realEngine()
})

const opened: InkDocument[] = []
afterEach(() => {
  setEngineFactory(undefined)
  vi.unstubAllGlobals()
  opened.splice(0).forEach((d) => d.destroy())
})

const passwordOf = (name: FixtureName) =>
  (manifest[name] as { password?: string }).password

/** `bytes` opened, with the reads after `ready` settled. */
async function openBytes(
  bytes: Uint8Array,
  options: Partial<OpenOptions> = {}
): Promise<InkDocument> {
  const doc = await openDocument(bytes.slice(), { assets: nodeAssets(), ...options })
  opened.push(doc)
  await doc.ready
  await doc._liftSettled
  return doc
}

const open = async (name: FixtureName) => {
  const password = passwordOf(name)
  return openBytes(await fixtureBytes(name), password ? { password } : {})
}

/** The file's own annotations in the list. */
const fileOnes = (doc: InkDocument) =>
  doc.annotations.list.get().filter((a) => a.source === 'pdf')

const byId = (doc: InkDocument, id: string): Annotation => {
  const a = doc.annotations.get(id)
  if (!a) throw new Error(`no ${id}`)
  return a
}

/** The file's first annotation of `type`; a reply only when `reply`. */
const fileOne = (
  doc: InkDocument,
  type: Annotation['type'],
  reply = false
): Annotation => {
  const a = fileOnes(doc).find(
    (x) => x.type === type && (x.inReplyTo !== undefined) === reply
  )
  if (!a) throw new Error(`no ${type}`)
  return a
}

/** The object number of a file annotation's id. */
const num = (id: string) => Number(/(\d+)R$/.exec(id)![1])

type Dict = Record<string, unknown>
const byNumber = (a: number, b: number) => a - b
const objects = async (bytes: Uint8Array, password?: string) =>
  (await qpdfObjects(bytes, password)) as Map<number, Dict>
/** A reference as qpdf writes it, `"7 0 R"`, as its object number. */
const refNumber = (value: unknown) =>
  typeof value === 'string' && /^\d+ \d+ R$/.test(value)
    ? Number.parseInt(value, 10)
    : undefined
/** The object numbers page 0 lists in its /Annots. */
function annots(file: Map<number, Dict>): number[] {
  for (const dict of file.values())
    if (dict['/Type'] === '/Page') {
      const list = dict['/Annots']
      return Array.isArray(list) ? list.flatMap((r) => refNumber(r) ?? []) : []
    }
  return []
}

/**
 * The objects a save removes whatever the session did: other programs' Redact annotations, which
 * are adopted as Inkbar's marks, and their pop-ups.
 */
function adopted(file: Map<number, Dict>): Set<number> {
  const out = new Set<number>()
  for (const [n, dict] of file)
    if (dict['/Subtype'] === '/Redact') {
      out.add(n)
      const popup = refNumber(dict['/Popup'])
      if (popup !== undefined) out.add(popup)
    }
  return out
}

/**
 * Page 0's /Annots without the objects every save replaces (`adopted`). With `of`, the file as
 * opened, only the objects it listed: what a save added is left out.
 */
const kept = (file: Map<number, Dict>, of: Map<number, Dict> = file) => {
  const gone = adopted(of)
  const listed = new Set(annots(of))
  return annots(file).filter((n) => listed.has(n) && !gone.has(n))
}

/** A PDF of `bodies`, object n at bodies[n - 1] and object 1 the catalog. */
function pdf(bodies: string[]): Uint8Array {
  let text = '%PDF-1.7\n'
  const offsets: number[] = []
  bodies.forEach((body, i) => {
    offsets.push(text.length)
    text += `${i + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = text.length
  text += `xref\n0 ${bodies.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) text += `${String(offset).padStart(10, '0')} 00000 n \n`
  text += `trailer\n<< /Size ${bodies.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new Uint8Array(Buffer.from(text, 'latin1'))
}

/** A session annotation, so a save writes even when no file annotation changed. */
const addOne = (doc: InkDocument) =>
  doc.annotations.add({
    type: 'square',
    page: 0,
    rect: { x: 20, y: 20, width: 10, height: 10 },
  })

describe.skipIf(!qpdfAvailable).each(['other-a', 'other-a-encrypted'] as const)(
  'a save of %s',
  (name) => {
    const password = passwordOf(name)
    const reopen = (bytes: Uint8Array) => openBytes(bytes, password ? { password } : {})

    it('changes a recoloured square where it is, keeping its pop-up', async () => {
      const doc = await open(name)
      const square = fileOne(doc, 'square')
      const n = num(square.id)
      doc.annotations.update(square.id, { color: '#00AA00' })
      const bytes = await doc.save()

      const back = await reopen(bytes)
      const squares = fileOnes(back).filter((a) => a.type === 'square')
      expect(squares).toHaveLength(1)
      expect(squares[0]).toMatchObject({ id: square.id, color: '#00AA00' })
      expect(squares[0]!.rect).toEqual(square.rect)
      // The square is the same object, now last of the file's in /Annots, its pop-up unmoved
      // and its own.
      const before = await objects(await fixtureBytes(name), password)
      const after = await objects(bytes, password)
      const [r, g, b] = after.get(n)!['/C'] as number[]
      expect([r, b]).toEqual([0, 0])
      expect(g! * 255).toBeCloseTo(170, 3)
      const popup = refNumber(before.get(n)!['/Popup'])!
      expect(refNumber(after.get(n)!['/Popup'])).toBe(popup)
      expect(after.get(popup)).toEqual(before.get(popup))
      expect(kept(after, before).at(-1)).toBe(n)
      expect(kept(after, before).sort(byNumber)).toEqual(kept(before).sort(byNumber))
      expect(after.get(n)!['/NM']).toEqual(before.get(n)!['/NM'])
      expect(after.get(n)!['/CreationDate']).toEqual(before.get(n)!['/CreationDate'])
      // Inkbar's data goes with it, under its file id.
      expect(after.get(n)!['/INKB_Gloss']).toBeDefined()
    })

    it('changes a recoloured note in place, its reply from another program still on it', async () => {
      const doc = await open(name)
      const note = fileOne(doc, 'text')
      const reply = fileOne(doc, 'text', true)
      doc.annotations.update(note.id, { color: '#3366FF' })
      const bytes = await doc.save()
      const before = await objects(await fixtureBytes(name), password)
      const after = await objects(bytes, password)
      // Its reply still answers it, and its pop-up has not moved: the icon box keeps the
      // /Rect's top-left.
      expect(refNumber(after.get(num(reply.id))!['/IRT'])).toBe(num(note.id))
      const popup = refNumber(before.get(num(note.id))!['/Popup'])!
      expect(after.get(popup)).toEqual(before.get(popup))
      const [x1, , , y2] = before.get(num(note.id))!['/Rect'] as number[]
      const rect = after.get(num(note.id))!['/Rect'] as number[]
      expect([rect[0], rect[3]]).toEqual([x1, y2])
      expect([rect[2]! - rect[0]!, rect[3]! - rect[1]!]).toEqual([22, 22])

      const back = await reopen(bytes)
      expect(byId(back, note.id).color).toBe('#3366FF')
      expect(byId(back, reply.id).inReplyTo).toBe(note.id)
    })

    it("changes a note's text alone, leaving its drawing and the page's pixels", async () => {
      const doc = await open(name)
      const note = fileOne(doc, 'text')
      const n = num(note.id)
      addOne(doc)
      doc.annotations.update(note.id, { contents: 'Confirmed: the third' })
      const bytes = await doc.save()
      const sent = engine.writes.at(-1)!.update!
      expect(sent).toHaveLength(1)
      expect(sent[0]).not.toHaveProperty('appearance')
      const before = await objects(await fixtureBytes(name), password)
      const after = await objects(bytes, password)
      expect(after.get(n)!['/INKB_Gloss']).toBeUndefined()
      expect(after.get(n)!['/AP']).toEqual(before.get(n)!['/AP'])
      expect(after.get(n)!['/Rect']).toEqual(before.get(n)!['/Rect'])
      expect(after.get(n)!['/Contents']).toBe('u:Confirmed: the third')
      expect(kept(after, before)).toEqual(kept(before))
      // The page draws as the same save without the text change draws it.
      const other = await open(name)
      addOne(other)
      expect(await pixels(bytes, password)).toEqual(
        await pixels(await other.save(), password)
      )
      const back = await reopen(bytes)
      expect(byId(back, note.id).contents).toBe('Confirmed: the third')
    })

    it('removes a deleted note with its replies and its pop-up', async () => {
      const doc = await open(name)
      const note = fileOne(doc, 'text')
      const reply = fileOne(doc, 'text', true)
      const mine = doc.annotations.add({
        type: 'text',
        page: 0,
        rect: note.rect,
        contents: 'One of mine',
        inReplyTo: note.id,
      })
      const before = await objects(await fixtureBytes(name), password)
      const popup = refNumber(before.get(num(note.id))!['/Popup'])!
      const replyPopup = refNumber(before.get(num(reply.id))!['/Popup'])
      doc.annotations.remove(note.id)
      expect(doc.annotations.get(mine.id)).toBeUndefined()
      const bytes = await doc.save()
      const after = await objects(bytes, password)
      const listed = annots(after)
      for (const n of [
        num(note.id),
        num(reply.id),
        popup,
        ...(replyPopup === undefined ? [] : [replyPopup]),
      ])
        expect(listed).not.toContain(n)
      // Nothing else of the file's went.
      const gone = new Set([num(note.id), num(reply.id), popup, replyPopup])
      expect(kept(after, before)).toEqual(kept(before).filter((n) => !gone.has(n)))
      const back = await reopen(bytes)
      expect(back.annotations.list.get().filter((a) => a.type === 'text')).toEqual([])
    })

    it('leaves every file annotation equal in value when none of them changed', async () => {
      const doc = await open(name)
      addOne(doc)
      const bytes = await doc.save()
      expect(engine.writes.at(-1)!.update).toBeUndefined()
      const before = await objects(await fixtureBytes(name), password)
      const after = await objects(bytes, password)
      for (const n of kept(before))
        expect(after.get(n), `object ${n}`).toEqual(before.get(n))
      expect(kept(after, before)).toEqual(kept(before))
    })

    it('leaves every other file annotation equal in value when one changed', async () => {
      const doc = await open(name)
      const circle = num(fileOne(doc, 'circle').id)
      doc.annotations.update(fileOne(doc, 'circle').id, { opacity: 0.5 })
      const bytes = await doc.save()
      const before = await objects(await fixtureBytes(name), password)
      const after = await objects(bytes, password)
      for (const n of kept(before))
        if (n !== circle) expect(after.get(n), `object ${n}`).toEqual(before.get(n))
      expect(after.get(circle)!['/CA']).toBe(0.5)
    })

    it('writes each edit once, from the file as opened, at every save', async () => {
      const doc = await open(name)
      const square = fileOne(doc, 'square').id
      const circle = fileOne(doc, 'circle').id
      doc.annotations.update(square, { color: '#00AA00' })
      const first = await doc.save()
      doc.annotations.update(circle, { color: '#AA0000' })
      const second = await doc.save()
      const again = await doc.save()
      expect(again).toEqual(second)
      expect(engine.writes).toHaveLength(2)
      expect(
        engine.writes[1]!.update!.map((u) => u.ref.objectNumber).sort(byNumber)
      ).toEqual([num(square), num(circle)].sort(byNumber))
      const before = await objects(await fixtureBytes(name), password)
      for (const bytes of [first, second]) {
        const after = await objects(bytes, password)
        expect(kept(after, before).sort(byNumber)).toEqual(kept(before).sort(byNumber))
      }
      const back = await reopen(second)
      expect(fileOnes(back).filter((a) => a.type === 'square')).toMatchObject([
        { id: square, color: '#00AA00' },
      ])
      expect(fileOnes(back).filter((a) => a.type === 'circle')).toMatchObject([
        { id: circle, color: '#AA0000' },
      ])
    })
  }
)

/** Page 0 of `bytes` as the engine draws it with its annotations, as one buffer. */
async function pixels(bytes: Uint8Array, password?: string): Promise<Buffer> {
  const e = await createRealEngine({ worker: false })
  try {
    const d = await e.open(bytes, password ? { password } : {})
    const page = await d.renderPage(0, { size: { width: 306, height: 396 } })
    await d.close()
    return Buffer.from(page.data)
  } finally {
    await e.destroy()
  }
}

describe('what the import keeps for a save', () => {
  it("each annotation's own pop-up, its /Rect, /Border and /CreationDate, and which text entries it has", async () => {
    const doc = await open('other-a')
    const raw = await doc._reader.annotations(0)
    const { saveFacts } = importEmbeddedPage(0, raw, '2026-12-03T00:00:00.000Z')
    const before = await objects(await fixtureBytes('other-a'))
    const square = saveFacts.get('pdf:0:37R')!
    expect(square).toEqual({
      popup: `${refNumber(before.get(37)!['/Popup'])}R`,
      rect: { x: 72, y: 340, width: 120, height: 90 },
      interior: before.get(37)!['/IC'],
      ...(before.get(37)!['/Border'] === undefined
        ? {}
        : { border: before.get(37)!['/Border'] }),
      created: (before.get(37)!['/CreationDate'] as string).replace(/^u:/, ''),
      savedData: false,
      contents: true,
      author: true,
      fringe: before.get(37)!['/RD'] !== undefined,
    })
    const plain = await open('other-c')
    const ink = fileOne(plain, 'ink')
    const { saveFacts: plainFacts } = importEmbeddedPage(
      0,
      await plain._reader.annotations(0),
      '2026-12-03T00:00:00.000Z'
    )
    expect(plainFacts.get(ink.id)).toMatchObject({
      savedData: false,
      contents: false,
      author: false,
    })
    expect(plainFacts.get(ink.id)).not.toHaveProperty('popup')
  })
})

describe('what a save sends the engine', () => {
  it('sends no update for an edit undone, nor for one put back by hand', async () => {
    const doc = await open('other-a')
    addOne(doc)
    doc.annotations.update('pdf:0:37R', { color: '#00AA00' })
    doc.history.undo()
    doc.annotations.update('pdf:0:40R', { opacity: 0.2 })
    doc.annotations.update('pdf:0:40R', { opacity: byId(doc, 'pdf:0:40R').opacity })
    doc.annotations.update('pdf:0:40R', { opacity: 0.8 })
    await doc.save()
    expect(engine.writes).toHaveLength(1)
    expect(engine.writes[0]!.update).toBeUndefined()
    // Only the adopted mark's copy and its pop-up go, as at every save of this file.
    const gone = adopted(await objects(await fixtureBytes('other-a')))
    expect(engine.writes[0]!.remove!.map((r) => r.objectNumber).sort(byNumber)).toEqual(
      [...gone].sort(byNumber)
    )
  })

  it('sends a text-only update for a reply another program wrote', async () => {
    const doc = await open('other-a')
    doc.annotations.update('pdf:0:25R', { contents: 'Confirmed for the fourth' })
    await doc.save()
    const sent = engine.writes[0]!.update!
    expect(sent).toHaveLength(1)
    expect(Object.keys(sent[0]!).sort()).toEqual(['annotation', 'ref'])
    expect(sent[0]!.ref).toEqual({ page: 0, objectNumber: 25 })
    expect(sent[0]!.annotation).toMatchObject({
      id: 'pdf:0:25R',
      contents: 'Confirmed for the fourth',
      modifiedAt: byId(doc, 'pdf:0:25R').modifiedAt,
    })
  })

  it('writes a text entry the file lacks only once it holds text', async () => {
    const doc = await open('other-c')
    const ink = fileOnes(doc).find((a) => a.type === 'ink')!
    expect(ink.contents).toBeUndefined()
    expect(ink.author).toBeUndefined()
    // No text before or after: the entries stay absent.
    doc.annotations.update(ink.id, { color: '#00AA00' })
    const first = await doc.save()
    expect(engine.writes[0]!.update![0]!.annotation).not.toHaveProperty('contents')
    expect(engine.writes[0]!.update![0]!.annotation).not.toHaveProperty('author')
    const n = Number(/(\d+)R$/.exec(ink.id)![1])
    expect((await objects(first)).get(n)).not.toHaveProperty('/Contents')
    expect((await objects(first)).get(n)).not.toHaveProperty('/T')
    // Text given: written.
    doc.annotations.update(ink.id, { contents: 'Now with a comment' })
    const second = await doc.save()
    expect((await objects(second)).get(n)!['/Contents']).toBe('u:Now with a comment')
  })

  it('writes the empty text when text the file had is cleared', async () => {
    const doc = await open('other-a')
    doc.annotations.update('pdf:0:37R', { contents: '' })
    const bytes = await doc.save()
    expect(engine.writes[0]!.update![0]!.annotation).toMatchObject({ contents: '' })
    expect((await objects(bytes)).get(37)!['/Contents']).toBe('u:')
    const back = await openBytes(bytes)
    expect(byId(back, 'pdf:0:37R').contents).toBeUndefined()
  })

  it('sends nothing to remove for a deletion undone', async () => {
    const doc = await open('other-a')
    addOne(doc)
    doc.annotations.remove('pdf:0:40R')
    doc.history.undo()
    await doc.save()
    const gone = adopted(await objects(await fixtureBytes('other-a')))
    expect(engine.writes[0]!.remove!.map((r) => r.objectNumber).sort(byNumber)).toEqual(
      [...gone].sort(byNumber)
    )
    expect(engine.writes[0]!.update).toBeUndefined()
  })

  it("sends a host's custom data with a change that needs no drawing", async () => {
    const doc = await open('other-a')
    const custom = { host: { tag: 'checked', round: 2 } }
    doc.annotations.update('pdf:0:37R', { custom })
    await doc.save()
    const sent = engine.writes[0]!.update!
    expect(sent).toHaveLength(1)
    expect(sent[0]).not.toHaveProperty('appearance')
    expect(JSON.parse(sent[0]!.data!)).toMatchObject({
      annotation: { id: 'pdf:0:37R', custom },
    })
  })

  it('removes a deleted reply on its own, and its pop-up', async () => {
    const doc = await open('other-a')
    doc.annotations.remove('pdf:0:25R')
    await doc.save()
    const before = await objects(await fixtureBytes('other-a'))
    const popup = refNumber(before.get(25)!['/Popup'])
    const gone = adopted(before)
    expect(engine.writes[0]!.remove!.filter((r) => !gone.has(r.objectNumber))).toEqual([
      { page: 0, objectNumber: 25 },
      ...(popup === undefined ? [] : [{ page: 0, objectNumber: popup }]),
    ])
    expect(engine.writes[0]!.update).toBeUndefined()
  })
})

describe.skipIf(!qpdfAvailable)('a note with replies of three kinds', () => {
  it('removes the replies the list holds and leaves the Stamp pointing at nothing', async () => {
    const doc = await open('other-replies')
    const before = await objects(await fixtureBytes('other-replies'))
    const stamp = [...before].find(([, d]) => d['/Subtype'] === '/Stamp')![0]
    const listed = fileOnes(doc).map((a) => a.id)
    doc.annotations.remove('pdf:0:7R')
    expect(fileOnes(doc)).toEqual([])
    const bytes = await doc.save()
    const after = await objects(bytes)
    // Every annotation the list held is gone from the page.
    for (const id of listed)
      expect(annots(after)).not.toContain(Number(/(\d+)R$/.exec(id)![1]))
    // The Stamp, which Inkbar does not import, stays, its /IRT naming what is no longer there:
    // the recorded limit.
    expect(annots(after)).toContain(stamp)
    expect(refNumber(after.get(stamp)!['/IRT'])).toBe(7)
    expect(annots(after)).not.toContain(7)
  })
})

describe.skipIf(!qpdfAvailable).each(['signed', 'certified'] as const)(
  'a save of the %s file',
  (name) => {
    it('appends no revision of any annotation when none was touched', async () => {
      const original = await fixtureBytes(name)
      const doc = await open(name)
      addOne(doc)
      const bytes = await doc.save()
      expect(Buffer.from(bytes.subarray(0, original.length))).toEqual(
        Buffer.from(original)
      )
      const appended = Buffer.from(bytes.subarray(original.length)).toString('latin1')
      const revised = [...appended.matchAll(/(\d+) 0 obj/g)].map((m) => Number(m[1]))
      const before = await objects(original)
      const annotations = [...before]
        .filter(([, d]) => d['/Type'] === '/Annot' || d['/Subtype'] === '/Widget')
        .map(([n]) => n)
      expect(annotations.length).toBeGreaterThan(0)
      expect(revised.filter((n) => annotations.includes(n))).toEqual([])
    })
  }
)

describe.skipIf(!qpdfAvailable)('an incremental save, as of a signed file', () => {
  it('appends only the annotation edited, after the original bytes', async () => {
    engine.state.incremental = true
    const original = await fixtureBytes('other-a')
    const doc = await open('other-a')
    addOne(doc)
    doc.annotations.update('pdf:0:40R', { color: '#AA0000' })
    const bytes = await doc.save()
    expect(Buffer.from(bytes.subarray(0, original.length))).toEqual(Buffer.from(original))
    const appended = Buffer.from(bytes.subarray(original.length)).toString('latin1')
    const revised = [...appended.matchAll(/(\d+) 0 obj/g)].map((m) => Number(m[1]))
    const before = await objects(original)
    const fileAnnotations = annots(before)
    // Of the file's annotations, only the edited one has a new revision; the page that lists
    // it does, since it moves to the end of /Annots.
    expect(revised.filter((n) => fileAnnotations.includes(n))).toEqual([40])
  })

  it('appends no revision of any file annotation when none changed', async () => {
    engine.state.incremental = true
    const original = await fixtureBytes('other-a')
    const doc = await open('other-a')
    addOne(doc)
    const bytes = await doc.save()
    const appended = Buffer.from(bytes.subarray(original.length)).toString('latin1')
    const revised = [...appended.matchAll(/(\d+) 0 obj/g)].map((m) => Number(m[1]))
    const fileAnnotations = annots(await objects(original))
    expect(revised.filter((n) => fileAnnotations.includes(n))).toEqual([])
  })
})

describe('a write the engine refuses', () => {
  const refusals: [string, (input: WriteInput) => WriteInput][] = [
    [
      'an object that names nothing',
      (input) => ({
        ...input,
        update: input.update!.map((u) => ({
          ...u,
          ref: { ...u.ref, objectNumber: 9999 },
        })),
      }),
    ],
    [
      'a type that differs from the object',
      (input) => ({
        ...input,
        update: input.update!.map((u) => ({
          ...u,
          annotation: { ...u.annotation, type: 'circle' } as typeof u.annotation,
        })),
      }),
    ],
    [
      'an object listed twice',
      (input) => ({ ...input, update: [...input.update!, ...input.update!] }),
    ],
  ]

  it.each(refusals)('(%s) leaves the session as it was', async (_, change) => {
    const doc = await open('other-a')
    doc.annotations.update('pdf:0:37R', { color: '#00AA00' })
    doc.annotations.remove('pdf:0:40R')
    const list = doc.annotations.list.get()
    const removed = doc.annotations._fileRemoved.get()
    engine.state.change = change
    await expect(doc.save()).rejects.toMatchObject({
      name: 'InkError',
      code: 'SaveFailed',
      details: { stage: 'write', annotation: 'pdf:0:37R' },
    })
    expect(doc.annotations.list.get()).toBe(list)
    expect(doc.annotations._fileRemoved.get()).toBe(removed)
    expect(doc.changed.get()).toBe(true)
    expect(doc.history.canUndo.get()).toBe(true)
    doc.history.undo()
    expect(doc.annotations.get('pdf:0:40R')).toBeDefined()
    doc.history.redo()
    // The next save writes them.
    const bytes = await doc.save()
    const back = await openBytes(bytes)
    expect(byId(back, 'pdf:0:37R').color).toBe('#00AA00')
    expect(back.annotations.get('pdf:0:40R')).toBeUndefined()
  })
})

describe('an object listed twice', () => {
  it('locks it on both, and the one only one page lists stays editable', async () => {
    const bytes = pdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [5 0 R 6 0 R] >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [5 0 R] >>',
      '<< /Type /Annot /Subtype /Square /Rect [10 10 60 60] /C [1 0 0] /Border [0 0 1] >>',
      '<< /Type /Annot /Subtype /Square /Rect [100 100 150 150] /C [0 0 1] /Border [0 0 1] >>',
    ])
    const doc = await openBytes(bytes)
    for (const id of ['pdf:0:5R', 'pdf:1:5R']) {
      expect(byId(doc, id).locked).toBe(true)
      expect(byId(doc, id).deletable).not.toBe(true)
      expect(doc.annotations.update(id, { color: '#00FF00' })).toBeUndefined()
      expect(doc.annotations.remove(id)).toBe(false)
    }
    expect(byId(doc, 'pdf:0:6R').locked).toBeUndefined()
    expect(doc.annotations.update('pdf:0:6R', { color: '#00FF00' })).toBeDefined()
  })

  it('locks one its page lists twice, and the other stays editable', async () => {
    const bytes = pdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [4 0 R 5 0 R 4 0 R] >>',
      '<< /Type /Annot /Subtype /Square /Rect [10 10 60 60] /C [1 0 0] /Border [0 0 1] >>',
      '<< /Type /Annot /Subtype /Square /Rect [100 100 150 150] /C [0 0 1] /Border [0 0 1] >>',
    ])
    const doc = await openBytes(bytes)
    expect(byId(doc, 'pdf:0:4R')).toMatchObject({
      locked: true,
      lockReason: 'unsupported',
    })
    expect(byId(doc, 'pdf:0:4R').deletable).not.toBe(true)
    expect(doc.annotations.update('pdf:0:4R', { color: '#00FF00' })).toBeUndefined()
    expect(doc.annotations.remove('pdf:0:4R')).toBe(false)
    expect(byId(doc, 'pdf:0:5R').locked).toBeUndefined()
    expect(doc.annotations.update('pdf:0:5R', { color: '#00FF00' })).toBeDefined()
  })
})

describe('text holding a language code', () => {
  it('locks an annotation whose /Contents or /T holds one, not one whose /Subj does', async () => {
    // UTF-16BE: an escape, the code "en", an escape, then "Hi".
    const coded = '<FEFF001B0065006E001B00480069>'
    const square = (n: number, entry: string) =>
      `<< /Type /Annot /Subtype /Square /Rect [${n} 10 ${n + 40} 50] /C [1 0 0] /Border [0 0 1] ${entry} >>`
    const bytes = pdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [4 0 R 5 0 R 6 0 R] >>',
      square(10, `/Contents ${coded}`),
      square(60, `/T ${coded}`),
      square(110, `/Subj ${coded}`),
    ])
    const doc = await openBytes(bytes)
    expect(byId(doc, 'pdf:0:4R')).toMatchObject({
      contents: 'Hi',
      locked: true,
      lockReason: 'unsupported',
      textLocked: true,
    })
    expect(doc.annotations.update('pdf:0:4R', { contents: 'Hello' })).toBeUndefined()
    expect(byId(doc, 'pdf:0:5R')).toMatchObject({ author: 'Hi', locked: true })
    expect(byId(doc, 'pdf:0:6R').locked).toBeUndefined()
  })
})

describe('the engine stopped while a file annotation was edited', () => {
  it('writes the edits made before the stop once it restarts', async () => {
    vi.stubGlobal('ImageData', FakeImageData)
    const held = heldEngines()
    let refuse = false
    setEngineFactory(() =>
      refuse ? Promise.reject(new Error('no engine')) : held.factory()
    )
    const doc = await open('other-a')
    doc.annotations.update('pdf:0:37R', { color: '#00AA00' })
    doc.annotations.remove('pdf:0:40R')
    // Stopped under a draw, with no engine able to start again until the restart.
    refuse = true
    held.stopOnNext('renderPage')
    await expect(drawn(doc)).rejects.toMatchObject({ code: 'EngineUnavailable' })
    expect(doc.engineStopped.get()).toBe(true)
    refuse = false
    await doc.restartEngine()
    expect(doc.engineStopped.get()).toBe(false)
    const back = await openBytes(await doc.save())
    expect(byId(back, 'pdf:0:37R').color).toBe('#00AA00')
    expect(back.annotations.get('pdf:0:40R')).toBeUndefined()
  })
})

describe.skipIf(!qpdfAvailable)(
  'applying redactions over edited file annotations',
  () => {
    /** A mark over where the circle is in the file. */
    const markOverCircle = (doc: InkDocument) =>
      doc.annotations.add({
        type: 'redact',
        page: 0,
        rect: { x: 225, y: 345, width: 110, height: 80 },
        interiorColor: '#000000',
      })

    it('removes the one moved onto a mark, keeps the one moved off it, and counts them', async () => {
      const doc = await open('other-a')
      markOverCircle(doc)
      const square = byId(doc, 'pdf:0:37R')
      const circle = byId(doc, 'pdf:0:40R')
      expect(doc.redactionPreview().overlapped).toBe(1)
      doc.annotations.update(circle.id, { rect: { ...circle.rect, x: 400, y: 600 } })
      doc.annotations.update(square.id, { rect: { ...square.rect, x: 230 } })
      const preview = doc.redactionPreview()
      expect(preview.overlapped).toBe(1)
      const { bytes, result } = await doc.applyRedactions()
      // Both edits went in as updates, before the marks; the engine removed the square there.
      const sent = engine.redacts.at(-1)!
      expect(sent.update!.map((u) => u.ref.objectNumber).sort(byNumber)).toEqual([37, 40])
      const before = await objects(await fixtureBytes('other-a'))
      // Neither is removed by core: only the adopted mark's copy and its pop-up are.
      expect(sent.remove!.map((r) => r.objectNumber).sort(byNumber)).toEqual(
        [...adopted(before)].sort(byNumber)
      )
      const squarePopup = refNumber(before.get(37)!['/Popup'])
      // The square and its pop-up.
      expect(result.removed.file).toBe(squarePopup === undefined ? 1 : 2)
      const back = await openBytes(bytes)
      expect(back.annotations.get('pdf:0:37R')).toBeUndefined()
      expect(byId(back, 'pdf:0:40R').rect).toMatchObject({ x: 400, y: 600 })
    })

    it('removes a deleted one first, and the confirmation does not count it', async () => {
      const doc = await open('other-a')
      markOverCircle(doc)
      doc.annotations.remove('pdf:0:40R')
      expect(doc.redactionPreview().overlapped).toBe(0)
      const { bytes, result } = await doc.applyRedactions()
      const sent = engine.redacts.at(-1)!
      expect(sent.remove!.map((r) => r.objectNumber)).toContain(40)
      expect(result.removed.file).toBe(0)
      const back = await openBytes(bytes)
      expect(back.annotations.get('pdf:0:40R')).toBeUndefined()
    })
  }
)

/** How a page of the hand-written files above is drawn. */
const drawContext: DrawContext = {
  page: { box: { x: 0, y: 0, width: 200, height: 200 }, rotate: 0, userUnit: 1 },
  measure: standardMeasure,
}

/** The opacity the overlay draws `id` at. */
const drawnOpacity = (doc: InkDocument, id: string) =>
  (
    describeAnnotation(byId(doc, id), drawContext, doc._redrawn.get())!.items[0] as {
      opacity: number
    }
  ).opacity

describe.skipIf(!qpdfAvailable)('a note with no appearance of its own', () => {
  const bare = () =>
    pdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [4 0 R] >>',
      '<< /Type /Annot /Subtype /Text /Rect [20 120 60 170] /C [1 1 0] /CA 0.4 /Contents (Hi) /F 4 >>',
    ])
  const id = 'pdf:0:4R'

  it('is drawn opaque while untouched', async () => {
    const doc = await openBytes(bare())
    expect(byId(doc, id)).toMatchObject({ opacity: 0.4, hasAppearance: false })
    expect(byId(doc, id).locked).toBeUndefined()
    expect(drawnOpacity(doc, id)).toBe(1)
  })

  it('keeps its /CA when it is moved: drawn and saved at its own opacity', async () => {
    const doc = await openBytes(bare())
    doc.annotations.update(id, translated(byId(doc, id), 10, -10))
    expect(doc._redrawn.get().has(id)).toBe(true)
    expect(drawnOpacity(doc, id)).toBe(0.4)
    const saved = await doc.save()
    expect(engine.writes.at(-1)!.update![0]!.annotation).toMatchObject({ opacity: 0.4 })
    expect((await objects(saved)).get(4)!['/CA']).toBeCloseTo(0.4, 5)
  })

  it('is drawn and saved at the opacity an edit gave it', async () => {
    const doc = await openBytes(bare())
    doc.annotations.update(id, { opacity: 0.7 })
    expect(drawnOpacity(doc, id)).toBe(0.7)
    expect((await objects(await doc.save())).get(4)!['/CA']).toBeCloseTo(0.7, 5)
  })
})

describe.skipIf(!qpdfAvailable)('a redrawn note under a mark', () => {
  it('is counted and kept by its icon box, not the /Rect it had', async () => {
    const bytes = pdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [4 0 R] >>',
      '<< /Type /Annot /Subtype /Text /Rect [20 20 180 180] /C [1 1 0] /Contents (Big) /Name /Comment /AP << /N 5 0 R >> /F 4 >>',
      '<< /Type /XObject /Subtype /Form /BBox [0 0 160 160] /Length 7 >>\nstream\n0 0 m S\nendstream',
    ])
    const id = 'pdf:0:4R'
    const doc = await openBytes(bytes)
    expect(byId(doc, id).locked).toBeUndefined()
    // Under the /Rect, away from the icon box at its top-left (20..42, 158..180).
    doc.annotations.add({
      type: 'redact',
      page: 0,
      rect: { x: 100, y: 40, width: 50, height: 50 },
      interiorColor: '#000000',
    })
    expect(doc.redactionPreview().overlapped).toBe(1)
    doc.annotations.update(id, { color: '#3366FF' })
    expect(doc.redactionPreview().overlapped).toBe(0)
    const { bytes: redacted } = await doc.applyRedactions()
    const back = await openBytes(redacted)
    expect(byId(back, id).color).toBe('#3366FF')
  })
})
