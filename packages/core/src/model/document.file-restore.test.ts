// Reopening a file whose own annotations Inkbar changed in place: each comes back as the data
// Inkbar stored with it says it was saved, still one of the file's, in place and editable. Read
// with the real engine, and checked with qpdf.
import { fixtureBytes, manifest, type FixtureName } from '@inkbar/fixtures'
import { qpdfAvailable, qpdfObjects, requireQpdfInCi } from '@inkbar/fixtures/qpdf'
import { afterEach, describe, expect, it } from 'vitest'

import { nodeAssets } from '../test-support/node-assets'

import { asRedrawn } from './annotations/drawing/describe'
import { translated } from './annotations/edit'
import { toGloss } from './annotations/json'
import { savedDataFor } from './annotations/saved-data'
import { openDocument, type InkDocument, type OpenOptions } from './document'

import type { AnnotationChange } from './annotations/store'
import type { Annotation, AnnotationPatch } from './annotations/types'

requireQpdfInCi()

const opened: InkDocument[] = []
afterEach(() => {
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

const byId = (doc: InkDocument, id: string): Annotation => {
  const a = doc.annotations.get(id)
  if (!a) throw new Error(`no ${id}`)
  return a
}

/** The object number of a file annotation's id. */
const num = (id: string) => Number(/(\d+)R$/.exec(id)![1])

type Dict = Record<string, unknown>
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

/** The annotation as a Gloss file holds it: without the viewer's state. */
const plain = (a: Annotation) => toGloss(a)

/**
 * `bytes` with the first number of object `n`'s /Rect changed in its last digit, the bytes'
 * length kept: as if another program had moved it a little since.
 */
function movedRect(bytes: Uint8Array, n: number): Uint8Array {
  const text = Buffer.from(bytes).toString('latin1')
  const start = text.search(new RegExp(`(^|\\s)${n} 0 obj`))
  const rect = text.indexOf('/Rect', start)
  const digits = /\[\s*-?[\d.]*\d/.exec(text.slice(rect))!
  const at = rect + digits.index + digits[0].length - 1
  const out = new Uint8Array(bytes)
  out[at] = 0x30 + ((Number(text[at]) + 1) % 10)
  return out
}

/** The edits that make Inkbar draw an annotation again. */
const EDITS: readonly (readonly [string, (a: Annotation) => AnnotationPatch])[] = [
  ['recoloured', () => ({ color: '#22AA44' })],
  ['moved', (a) => translated(a, 7, -5)],
  // An opacity whose graphics state the appearance writes as a rounded number.
  ['faded', () => ({ opacity: 0.373 })],
  // Closed endings, which Inkbar fills with the line's colour, on what has endings.
  [
    'with closed endings',
    (a) =>
      a.type === 'line' || a.type === 'polyline'
        ? { head: 'ClosedArrow', tail: 'Circle', color: '#22AA44' }
        : { color: '#22AA44' },
  ],
]

describe.skipIf(!qpdfAvailable).each([
  ['other-a', EDITS],
  ['other-a-encrypted', EDITS.slice(0, 1)],
] as const)('a file annotation of %s Inkbar redrew and saved', (name, edits) => {
  const password = passwordOf(name)
  const open = async (bytes?: Uint8Array) =>
    openBytes(bytes ?? (await fixtureBytes(name)), password ? { password } : {})

  /** The file's annotations Inkbar can redraw: unlocked, and not a reply it never draws. */
  const redrawable = async () =>
    (await open()).annotations.list
      .get()
      .filter(
        (a) =>
          a.source === 'pdf' &&
          a.locked === undefined &&
          (a.inReplyTo === undefined || a.type === 'freetext')
      )
      .map((a) => [a.type, a.id] as const)

  it('covers every type the file holds that can be edited', async () => {
    expect(new Set((await redrawable()).map(([type]) => type))).toEqual(
      new Set([
        'highlight',
        'underline',
        'strikeout',
        'squiggly',
        'text',
        'freetext',
        'square',
        'circle',
        'line',
        'polygon',
        'polyline',
        'ink',
      ])
    )
  })

  for (const [how, edit] of edits)
    it(`comes back ${how}, in place, editable and as it was saved, for every type`, async () => {
      const failures: string[] = []
      for (const [type, id] of await redrawable()) {
        const doc = await open()
        doc.annotations.update(id, edit(byId(doc, id)))
        expect(doc._redrawn.get().has(id), `${type} redrawn`).toBe(true)
        const saved = byId(doc, id)
        const first = await doc.save()

        const back = await open(first)
        const again = back.annotations.get(id)
        if (!again || again.locked) {
          failures.push(`${type}: ${again ? again.lockReason : 'missing'}`)
          continue
        }
        expect(again.source, type).toBe('pdf')
        expect(again.lockReason, type).toBeUndefined()
        expect(plain(again), type).toEqual(plain(asRedrawn(saved)))
        // The file's own copy is what came back, so nothing is edited.
        expect(back.annotations._fileOriginal(id), type).toBe(again)
        expect(back.changed.get(), type).toBe(false)
        expect(back._redrawn.get().size, type).toBe(0)

        // Edited again and saved: still the one object, and nothing else of the file's own
        // changed. (The mark adopted at the first open is Inkbar's now: lifted, and written anew
        // by every save.)
        back.annotations.update(id, { color: '#AA2244' })
        const second = await back.save()
        const before = await objects(first, password)
        const after = await objects(second, password)
        expect(
          annots(after).filter((n) => n === num(id)),
          type
        ).toHaveLength(1)
        for (const n of annots(before))
          if (n !== num(id) && before.get(n)!['/INKB_Gloss'] === undefined)
            expect(after.get(n), `${type}: object ${n}`).toEqual(before.get(n))
        const last = await open(second)
        expect(byId(last, id), type).toMatchObject({ source: 'pdf', color: '#AA2244' })
        expect(byId(last, id).locked, type).toBeUndefined()
      }
      expect(failures).toEqual([])
    })
})

describe.skipIf(!qpdfAvailable)(
  'what only Inkbar holds on a file annotation it redrew',
  () => {
    const SQUARE = 'pdf:0:37R'
    const FREE_TEXT = 'pdf:0:34R'

    /** other-a with a corner radius on its square and its plain free text bold and right-aligned. */
    async function styled() {
      const doc = await openBytes(await fixtureBytes('other-a'))
      doc.annotations.update(SQUARE, { cornerRadius: 6 })
      const text = byId(doc, FREE_TEXT)
      if (text.type !== 'freetext') throw new Error('not a free text')
      doc.annotations.update(FREE_TEXT, {
        defaultStyle: { ...text.defaultStyle, fontWeight: 'bold', textAlign: 'right' },
      })
      return { doc, bytes: await doc.save() }
    }

    it('comes back on reopening, in place and editable', async () => {
      const { bytes } = await styled()
      const back = await openBytes(bytes)
      expect(byId(back, SQUARE)).toMatchObject({ source: 'pdf', cornerRadius: 6 })
      expect(byId(back, FREE_TEXT)).toMatchObject({
        source: 'pdf',
        defaultStyle: { fontWeight: 'bold', textAlign: 'right' },
      })
      for (const id of [SQUARE, FREE_TEXT]) expect(byId(back, id).locked).toBeUndefined()
      const after = await objects(bytes)
      expect(after.get(37)!['/Border']).toEqual([6, 6, 2])
      // Edited again: the radius stays, and the square is still one object.
      back.annotations.update(SQUARE, { color: '#00AA00' })
      const again = await back.save()
      expect(annots(await objects(again)).filter((n) => n === 37)).toHaveLength(1)
      const last = await openBytes(again)
      expect(byId(last, SQUARE)).toMatchObject({ cornerRadius: 6, color: '#00AA00' })
      expect(byId(last, FREE_TEXT)).toMatchObject({
        defaultStyle: { fontWeight: 'bold', textAlign: 'right' },
      })
    })

    it("lands with the lock states, in the one change after ready's reads", async () => {
      const { bytes } = await styled()
      const back = await openDocument(bytes.slice(), { assets: nodeAssets() })
      opened.push(back)
      await back.ready
      // At `ready`, as the import read it: locked, with no radius.
      expect(byId(back, SQUARE).locked).toBe(true)
      expect(byId(back, SQUARE)).not.toHaveProperty('cornerRadius')
      const changes: AnnotationChange[] = []
      back.annotations.on('change', (c) => changes.push(c))
      await back._liftSettled
      const locks = changes.filter(
        (c) =>
          c.kind === 'replace' &&
          c.reason === 'file' &&
          c.lifted.length === 0 &&
          c.removed.length === 0
      )
      expect(locks).toHaveLength(1)
      expect(changes.at(-1)).toBe(locks[0])
      expect(byId(back, SQUARE)).toMatchObject({ cornerRadius: 6 })
      expect(byId(back, SQUARE).locked).toBeUndefined()
    })

    it("brings a host's custom data back", async () => {
      const doc = await openBytes(await fixtureBytes('other-a'))
      const custom = { host: { tag: 'checked', round: 2 } }
      doc.annotations.update(SQUARE, { custom })
      const back = await openBytes(await doc.save())
      expect(byId(back, SQUARE)).toMatchObject({ source: 'pdf', custom })
      expect(byId(back, SQUARE).locked).toBeUndefined()
      expect(back.changed.get()).toBe(false)
    })

    it('is ignored once the file no longer matches it, and the rules judge the entries', async () => {
      const { bytes } = await styled()
      const back = await openBytes(movedRect(bytes, 37))
      // Read from its entries: no radius, and the radius in /Border locks it.
      expect(byId(back, SQUARE)).not.toHaveProperty('cornerRadius')
      expect(byId(back, SQUARE)).toMatchObject({
        locked: true,
        lockReason: 'unsupported',
      })
      // The free text, untouched since, still comes back.
      expect(byId(back, FREE_TEXT)).toMatchObject({
        defaultStyle: { fontWeight: 'bold', textAlign: 'right' },
      })

      // A recoloured line, moved by another program since: no exemption for its /IC.
      const doc = await openBytes(await fixtureBytes('other-a'))
      doc.annotations.update('pdf:0:43R', { color: '#22AA44' })
      const saved = await doc.save()
      expect(byId(await openBytes(saved), 'pdf:0:43R').locked).toBeUndefined()
      const moved = await openBytes(movedRect(saved, 43))
      expect(byId(moved, 'pdf:0:43R')).toMatchObject({
        locked: true,
        lockReason: 'unsupported',
      })
    })
  }
)

describe("Inkbar's data under an annotation's own id", () => {
  it('is ignored when it is of another type than the object it is stored with', async () => {
    const at = '2026-12-03T10:00:00.000Z'
    const square = {
      id: 'pdf:0:4R',
      type: 'square',
      page: 0,
      rect: { x: 10, y: 10, width: 50, height: 50 },
      color: '#FF0000',
      opacity: 1,
      width: 1,
      cornerRadius: 4,
      createdAt: at,
      modifiedAt: at,
      source: 'pdf',
    } as Annotation
    const json = savedDataFor(square, square.rect)
    const bytes = pdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [4 0 R] >>',
      '<< /Type /Annot /Subtype /Circle /Rect [10 10 60 60] /C [0 0 1] /Border [4 4 1] /M (D:20261203100000Z) /INKB_Gloss 5 0 R >>',
      `<< /Length ${json.length} >>\nstream\n${json}\nendstream`,
    ])
    const doc = await openBytes(bytes)
    // Read from its entries: a circle, locked by the radius in its /Border.
    expect(byId(doc, 'pdf:0:4R')).toMatchObject({
      type: 'circle',
      color: '#0000FF',
      locked: true,
      lockReason: 'unsupported',
    })
    // The same data on a square of its own is read back, radius and all.
    const own = pdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [4 0 R] >>',
      '<< /Type /Annot /Subtype /Square /Rect [10 10 60 60] /C [0 0 1] /Border [4 4 1] /M (D:20261203100000Z) /INKB_Gloss 5 0 R >>',
      `<< /Length ${json.length} >>\nstream\n${json}\nendstream`,
    ])
    const back = await openBytes(own)
    expect(byId(back, 'pdf:0:4R')).toMatchObject({ color: '#FF0000', cornerRadius: 4 })
    expect(byId(back, 'pdf:0:4R').locked).toBeUndefined()
  })
})
