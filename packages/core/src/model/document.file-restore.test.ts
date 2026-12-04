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
import { drawnBounds } from './save/write-input'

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
 * `bytes` with the first digit at or after `from` in object `n`'s dictionary, past the key `key`,
 * changed to the next digit, the bytes' length kept: as if another program had changed that
 * entry since, leaving `/M` alone.
 */
function changedDigit(bytes: Uint8Array, n: number, key: RegExp): Uint8Array {
  const text = Buffer.from(bytes).toString('latin1')
  const start = text.search(new RegExp(`(^|\\s)${n} 0 obj`))
  const found = key.exec(text.slice(start))!
  const after = start + found.index + found[0].length
  const at = after + /\d/.exec(text.slice(after))!.index
  const out = new Uint8Array(bytes)
  out[at] = 0x30 + ((Number(text[at]) + 1) % 10)
  return out
}

/**
 * `bytes` with the first number of object `n`'s /Rect changed in its first digit, in its whole
 * part: as if another program had moved it since.
 */
const movedRect = (bytes: Uint8Array, n: number) =>
  changedDigit(bytes, n, /\/Rect\s*\[\s*-?/)

/** The edits that make Inkbar draw an annotation again. */
const EDITS: readonly (readonly [string, (a: Annotation) => AnnotationPatch])[] = [
  ['recoloured', () => ({ color: '#22AA44' })],
  // A dashed border, on what has a border.
  ['dashed', (a) => ('width' in a ? { width: 3, dashes: [5, 3] } : { color: '#22AA44' })],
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
        // Saved again untouched: it is written as it was.
        const untouched = await objects(await back.save(), password)
        expect(untouched.get(num(id)), type).toEqual(
          (await objects(first, password)).get(num(id))
        )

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
      // The free text, untouched by that save, is written as it was.
      expect((await objects(again)).get(34)).toEqual(after.get(34))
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

describe('a square on a turned page Inkbar redrew and saved', () => {
  /** A page turned by `rotate` with one square of another program's over 100 400 200 460. */
  const turned = (rotate: number) =>
    pdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Rotate ${rotate} /Annots [4 0 R] >>`,
      '<< /Type /Annot /Subtype /Square /Rect [100 400 200 460] /F 4 /C [1 0 0] /BS << /W 2 >> /Contents (A square) /AP << /N 5 0 R >> >>',
      '<< /Type /XObject /Subtype /Form /BBox [100 400 200 460] /Length 31 >>\nstream\n1 0 0 RG 2 w 101 401 98 58 re S\nendstream',
    ])

  it.each([90, 180, 270])(
    'comes back at /Rotate %s where it was saved, editable',
    async (rotate) => {
      const doc = await openBytes(turned(rotate))
      const id = 'pdf:0:4R'
      expect(byId(doc, id).locked).toBeUndefined()
      doc.annotations.update(id, {
        color: '#22AA44',
        ...translated(byId(doc, id), 7, -5),
      })
      expect(doc._redrawn.get().has(id)).toBe(true)
      const saved = byId(doc, id)
      const back = await openBytes(await doc.save())
      const again = byId(back, id)
      expect(again.locked).toBeUndefined()
      expect(again).toMatchObject({ source: 'pdf', color: '#22AA44' })
      expect(again.rect).toEqual(saved.rect)
      expect(plain(again)).toEqual(plain(asRedrawn(saved)))
    }
  )
})

describe("Inkbar's data under an annotation's own id", () => {
  it('is ignored when it is of another type than the object it is stored with', async () => {
    const at = '2026-12-03T10:00:00.000Z'
    const square = {
      id: 'pdf:0:4R',
      type: 'square',
      page: 0,
      rect: { x: 10, y: 10, width: 50, height: 50 },
      color: '#0000FF',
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
    expect(byId(back, 'pdf:0:4R')).toMatchObject({ color: '#0000FF', cornerRadius: 4 })
    expect(byId(back, 'pdf:0:4R').locked).toBeUndefined()
  })
})

describe.skipIf(!qpdfAvailable)('a free text Inkbar redrew, end to end', () => {
  const FREE_TEXT = 'pdf:0:34R'
  const cases: [string, AnnotationPatch][] = [
    ['a corner radius and a border', { cornerRadius: 5, width: 2 }],
    [
      'a callout with a closed ending',
      {
        callout: [
          { x: 250, y: 380 },
          { x: 320, y: 450 },
        ],
        head: 'ClosedArrow',
        intent: 'FreeTextCallout',
      },
    ],
    [
      'a border and coloured text, its border colour not in /DA',
      {
        width: 2,
        defaultStyle: { color: '#C02020', fontFamily: 'Helvetica', fontSize: 12 },
      },
    ],
    [
      'a speech bubble: a callout with a corner radius',
      {
        callout: [
          { x: 250, y: 380 },
          { x: 320, y: 450 },
        ],
        intent: 'FreeTextCallout',
        cornerRadius: 6,
        width: 1,
      },
    ],
    [
      'a family of its own in the Times face, italic and larger',
      {
        defaultStyle: {
          color: '#1A1A80',
          fontFamily: 'Georgia',
          fontStyle: 'italic',
          fontSize: 15,
        },
      },
    ],
  ]
  it.each(cases)('comes back with %s, editable and as it was saved', async (_, patch) => {
    const doc = await openBytes(await fixtureBytes('other-a'))
    expect(doc.annotations.update(FREE_TEXT, patch)).toBeDefined()
    const saved = byId(doc, FREE_TEXT)
    const back = await openBytes(await doc.save())
    const again = byId(back, FREE_TEXT)
    expect(again.locked).toBeUndefined()
    expect(again.source).toBe('pdf')
    expect(plain(again)).toEqual(plain(saved))
    expect(back.changed.get()).toBe(false)
  })
})

/** A one-page file of `annotations`, objects 4 onwards, each body as given. */
const page = (...annotations: string[]) =>
  pdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [${annotations
      .map((body, i) => (body.startsWith('<< /Type /Annot') ? `${i + 4} 0 R` : ''))
      .filter(Boolean)
      .join(' ')}] >>`,
    ...annotations,
  ])

/** The stream an annotation's `/INKB_Gloss` names. */
const dataStream = (json: string) =>
  `<< /Length ${json.length} >>\nstream\n${json}\nendstream`

const AT = '2026-12-03T10:00:00.000Z'
const M = '/M (D:20261203100000Z)'

describe.skipIf(!qpdfAvailable)("Inkbar's data that disagrees with the file", () => {
  /** A note at the top left, as a reply's parent. */
  const NOTE =
    '<< /Type /Annot /Subtype /Text /Rect [20 150 42 172] /C [1 1 0] /Contents (Question) /Name /Comment >>'
  /** What the data claims of the reply 5R, with no `inReplyTo`. */
  const unthreaded = savedDataFor(
    {
      id: 'pdf:0:5R',
      type: 'text',
      page: 0,
      rect: { x: 20, y: 150, width: 22, height: 22 },
      color: '#FFFF00',
      opacity: 1,
      contents: 'Yes',
      icon: 'Comment',
      createdAt: AT,
      modifiedAt: AT,
      source: 'pdf',
    },
    { x: 20, y: 150, width: 22, height: 22 }
  )

  it.each([
    ['hidden', '/F 2', []],
    [
      'with two appearance states',
      '/AP << /N << /On 7 0 R /Off 7 0 R >> >> /AS /On',
      [
        '<< /Type /XObject /Subtype /Form /BBox [0 0 22 22] /Length 7 >>\nstream\n0 0 m S\nendstream',
      ],
    ],
  ] as const)(
    'leaves a %s reply a reply when the data drops its thread',
    async (_, entries, more) => {
      const doc = await openBytes(
        page(
          NOTE,
          `<< /Type /Annot /Subtype /Text /IRT 4 0 R ${entries} /Rect [20 150 42 172] /C [1 1 0] /Contents (Yes) /Name /Comment ${M} /INKB_Gloss 6 0 R >>`,
          dataStream(unthreaded),
          ...more
        )
      )
      const reply = byId(doc, 'pdf:0:5R')
      expect(reply.inReplyTo).toBe('pdf:0:4R')
      doc.annotations.update(reply.id, { rect: { ...reply.rect, x: 120 } })
      expect(byId(doc, reply.id).rect).toEqual(reply.rect)
      expect(doc._redrawn.get().size).toBe(0)
    }
  )

  /** A blue square 4R with data saying `over` of it. */
  const square = (
    over: Partial<Annotation>,
    written = { x: 10, y: 10, width: 50, height: 50 }
  ) =>
    page(
      `<< /Type /Annot /Subtype /Square /Rect [10 10 60 60] /C [0 0 1] /Border [3 3 1] ${M} /INKB_Gloss 5 0 R >>`,
      dataStream(
        savedDataFor(
          {
            id: 'pdf:0:4R',
            type: 'square',
            page: 0,
            rect: { x: 10, y: 10, width: 50, height: 50 },
            color: '#0000FF',
            opacity: 1,
            width: 1,
            cornerRadius: 3,
            createdAt: AT,
            modifiedAt: AT,
            source: 'pdf',
            ...over,
          } as Annotation,
          written
        )
      ),
      NOTE
    )

  it('reads back data that agrees, and ignores it once it adds a thread or moves the square', async () => {
    expect(byId(await openBytes(square({})), 'pdf:0:4R')).toMatchObject({
      cornerRadius: 3,
    })
    const threaded = byId(await openBytes(square({ inReplyTo: 'pdf:0:6R' })), 'pdf:0:4R')
    expect(threaded).not.toHaveProperty('inReplyTo')
    expect(threaded).not.toHaveProperty('cornerRadius')
    const elsewhere = byId(
      await openBytes(square({ rect: { x: 120, y: 120, width: 30, height: 30 } })),
      'pdf:0:4R'
    )
    expect(elsewhere.rect).toEqual({ x: 10, y: 10, width: 50, height: 50 })
    expect(elsewhere).not.toHaveProperty('cornerRadius')
  })

  describe('a line Inkbar gave closed endings, changed since by another program', () => {
    const LINE = 'pdf:0:43R'
    async function saved() {
      const doc = await openBytes(await fixtureBytes('other-a'))
      doc.annotations.update(LINE, {
        head: 'ClosedArrow',
        tail: 'Circle',
        color: '#22AA44',
      })
      const bytes = await doc.save()
      expect(byId(await openBytes(bytes), LINE).locked).toBeUndefined()
      return bytes
    }
    /** `bytes` with `from` replaced by `to`, of the same length, inside object `n`. */
    function renamed(bytes: Uint8Array, n: number, from: string, to: string): Uint8Array {
      const text = Buffer.from(bytes).toString('latin1')
      const start = text.search(new RegExp(`(^|\\s)${n} 0 obj`))
      const at = text.indexOf(from, start)
      return new Uint8Array(
        Buffer.from(text.slice(0, at) + to + text.slice(at + from.length), 'latin1')
      )
    }

    it.each([
      ['its colour', (b: Uint8Array) => changedDigit(b, 43, /\/C\s*\[\s*/)],
      ['an ending', (b: Uint8Array) => renamed(b, 43, '/Circle', '/Square')],
      ['its fill', (b: Uint8Array) => changedDigit(b, 43, /\/IC\s*\[\s*/)],
    ] as const)('is read from its entries once %s changed', async (_, change) => {
      const back = await openBytes(change(await saved()))
      const line = byId(back, LINE)
      // The data is not used: the ordinary rules judge it, and its fill no longer is /C.
      expect(line).toMatchObject({ locked: true, lockReason: 'unsupported' })
    })

    it('is read from its entries once a fill is added', async () => {
      const at = '2026-12-03T10:00:00.000Z'
      const json = savedDataFor(
        {
          id: 'pdf:0:4R',
          type: 'line',
          page: 0,
          rect: { x: 10, y: 10, width: 100, height: 50 },
          start: { x: 20, y: 20 },
          end: { x: 100, y: 50 },
          head: 'ClosedArrow',
          color: '#FF0000',
          opacity: 1,
          width: 1,
          createdAt: at,
          modifiedAt: at,
          source: 'pdf',
        },
        { x: 10, y: 10, width: 100, height: 50 },
        undefined,
        null
      )
      const line = (fill: string) =>
        page(
          `<< /Type /Annot /Subtype /Line /Rect [10 10 110 60] /L [20 20 100 50] /C [1 0 0] /BS << /W 1 >> /LE [/ClosedArrow /None] ${fill} ${M} /INKB_Gloss 5 0 R >>`,
          dataStream(json)
        )
      expect(byId(await openBytes(line('')), 'pdf:0:4R').locked).toBeUndefined()
      expect(byId(await openBytes(line('/IC [0 0 1]')), 'pdf:0:4R')).toMatchObject({
        locked: true,
        lockReason: 'unsupported',
      })
    })
  })

  /** A probe only Inkbar's data holds: present when the data was used. */
  const PROBE = { probe: 1 }

  describe('a free text whose data claims another font or inset than the file', () => {
    const RECT = { x: 20, y: 100, width: 160, height: 30 }
    /** The free text 4R with /DA `da` (and `more` entries), and data saying `over` of it. */
    const freeText = (over: object, da = '/Helv 12 Tf 0 g', more = '') =>
      page(
        `<< /Type /Annot /Subtype /FreeText /Rect [20 100 180 130] /Contents (Hello) /DA (${da}) ${more} ${M} /INKB_Gloss 5 0 R >>`,
        dataStream(
          savedDataFor(
            {
              id: 'pdf:0:4R',
              type: 'freetext',
              page: 0,
              rect: RECT,
              contents: 'Hello',
              width: 0,
              opacity: 1,
              defaultStyle: {
                color: '#000000',
                fontFamily: 'Arial',
                fontSize: 12,
                textAlign: 'left',
              },
              createdAt: AT,
              modifiedAt: AT,
              source: 'pdf',
              custom: PROBE,
              ...over,
            },
            RECT
          )
        )
      )
    const TIMES =
      '/DR << /Font << /TiRo << /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >> >> >>'
    const style = (over: object) => ({
      defaultStyle: {
        color: '#000000',
        fontFamily: 'Arial',
        fontSize: 12,
        textAlign: 'left',
        ...over,
      },
    })

    it('uses data whose face and size the /DA names, in its family class', async () => {
      expect(byId(await openBytes(freeText({})), 'pdf:0:4R')).toMatchObject({
        custom: PROBE,
        defaultStyle: { fontFamily: 'Arial' },
      })
      const georgia = byId(
        await openBytes(
          freeText(style({ fontFamily: 'Georgia' }), '/TiRo 12 Tf 0 g', TIMES)
        ),
        'pdf:0:4R'
      )
      expect(georgia).toMatchObject({
        custom: PROBE,
        defaultStyle: { fontFamily: 'Georgia' },
      })
    })

    it.each([
      ['another size', style({ fontSize: 30 }), '/Helv 12 Tf 0 g', ''],
      ['a bold face', style({ fontWeight: 'bold' }), '/Helv 12 Tf 0 g', ''],
      ['an italic face', style({ fontStyle: 'italic' }), '/Helv 12 Tf 0 g', ''],
      ['a Times face', style({ fontFamily: 'Georgia' }), '/Helv 12 Tf 0 g', ''],
      ['a Helvetica face over Times', style({}), '/TiRo 12 Tf 0 g', TIMES],
      [
        'an inset the file has not',
        { fringe: { left: 2, top: 2, right: 2, bottom: 2 } },
        '/Helv 12 Tf 0 g',
        '',
      ],
      ['no inset where the file has one', {}, '/Helv 12 Tf 0 g', '/RD [2 2 2 2]'],
      [
        'another inset',
        { fringe: { left: 2, top: 2, right: 2, bottom: 3 } },
        '/Helv 12 Tf 0 g',
        '/RD [2 2 2 2]',
      ],
    ] as const)('ignores data claiming %s', async (_, over, da, more) => {
      const text = byId(await openBytes(freeText(over, da, more)), 'pdf:0:4R')
      expect(text).not.toHaveProperty('custom')
      expect(text.type === 'freetext' && text.defaultStyle.fontFamily).not.toBe('Arial')
    })
  })

  it("leaves the file's /Subj as it is when the data holds another subject", async () => {
    const json = savedDataFor(
      {
        id: 'pdf:0:4R',
        type: 'square',
        page: 0,
        rect: { x: 10, y: 10, width: 50, height: 50 },
        color: '#0000FF',
        opacity: 1,
        width: 1,
        subject: 'Data subject',
        createdAt: AT,
        modifiedAt: AT,
        source: 'pdf',
        custom: PROBE,
      },
      { x: 10, y: 10, width: 50, height: 50 }
    )
    const doc = await openBytes(
      page(
        `<< /Type /Annot /Subtype /Square /Rect [10 10 60 60] /C [0 0 1] /Border [0 0 1] /Subj (File subject) ${M} /INKB_Gloss 5 0 R >>`,
        dataStream(json)
      )
    )
    const square = byId(doc, 'pdf:0:4R')
    expect(square).toMatchObject({ custom: PROBE })
    expect(square).not.toHaveProperty('subject')
    expect(square.locked).toBeUndefined()
    doc.annotations.update(square.id, { color: '#00AA00' })
    const after = await objects(await doc.save())
    expect(after.get(4)!['/Subj']).toBe('u:File subject')
  })

  it("ignores data whose creation date is not the file's", async () => {
    const square = (created: string) =>
      page(
        `<< /Type /Annot /Subtype /Square /Rect [10 10 60 60] /C [0 0 1] /Border [0 0 1] /CreationDate (${created}) ${M} /INKB_Gloss 5 0 R >>`,
        dataStream(
          savedDataFor(
            {
              id: 'pdf:0:4R',
              type: 'square',
              page: 0,
              rect: { x: 10, y: 10, width: 50, height: 50 },
              color: '#0000FF',
              opacity: 1,
              width: 1,
              createdAt: '2026-12-01T09:00:00.000Z',
              modifiedAt: AT,
              source: 'pdf',
              custom: PROBE,
            },
            { x: 10, y: 10, width: 50, height: 50 }
          )
        )
      )
    expect(byId(await openBytes(square('D:20261201090000Z')), 'pdf:0:4R')).toMatchObject({
      custom: PROBE,
    })
    expect(
      byId(await openBytes(square('D:20261202090000Z')), 'pdf:0:4R')
    ).not.toHaveProperty('custom')
  })

  it.each([
    ['of no size', { x: 60, y: 10, width: 0, height: 0 }],
    ['in a corner of the /Rect', { x: 50, y: 10, width: 10, height: 10 }],
  ])('ignores data whose square is %s', async (_, rect) => {
    const back = byId(await openBytes(square({ rect })), 'pdf:0:4R')
    expect(back.rect).toEqual({ x: 10, y: 10, width: 50, height: 50 })
    expect(back).not.toHaveProperty('cornerRadius')
  })

  it.each([
    ['only /BS', '/BS << /W 1 >>'],
    ['a /Border with no radius', '/Border [0 0 1]'],
  ])('ignores a corner radius the file does not carry, with %s', async (_, border) => {
    const json = savedDataFor(
      {
        id: 'pdf:0:4R',
        type: 'square',
        page: 0,
        rect: { x: 10, y: 10, width: 50, height: 50 },
        color: '#0000FF',
        opacity: 1,
        width: 1,
        cornerRadius: 3,
        createdAt: AT,
        modifiedAt: AT,
        source: 'pdf',
      },
      { x: 10, y: 10, width: 50, height: 50 }
    )
    const back = byId(
      await openBytes(
        page(
          `<< /Type /Annot /Subtype /Square /Rect [10 10 60 60] /C [0 0 1] ${border} ${M} /INKB_Gloss 5 0 R >>`,
          dataStream(json)
        )
      ),
      'pdf:0:4R'
    )
    expect(back).not.toHaveProperty('cornerRadius')
  })

  describe("a free text's /RD through a save in place", () => {
    const RECT = { x: 20, y: 100, width: 160, height: 30 }
    /** The free text 4R with `more` entries, and data giving it no fringe. */
    const freeText = (more: string) =>
      page(
        `<< /Type /Annot /Subtype /FreeText /Rect [20 100 180 130] /Contents (Hello) /DA (/Helv 12 Tf 0 g) ${more} ${M} /INKB_Gloss 5 0 R >>`,
        dataStream(
          savedDataFor(
            {
              id: 'pdf:0:4R',
              type: 'freetext',
              page: 0,
              rect: RECT,
              contents: 'Hello',
              width: 0,
              opacity: 1,
              defaultStyle: {
                color: '#000000',
                fontFamily: 'Arial',
                fontSize: 12,
                textAlign: 'left',
              },
              createdAt: AT,
              modifiedAt: AT,
              source: 'pdf',
              custom: PROBE,
            },
            RECT
          )
        )
      )
    /** `bytes` with 4R given a new text colour and saved: what the file holds of 4R then. */
    async function recoloured(bytes: Uint8Array): Promise<Dict> {
      const doc = await openBytes(bytes)
      const text = byId(doc, 'pdf:0:4R')
      if (text.type !== 'freetext') throw new Error('not a free text')
      expect(text).toMatchObject({ custom: PROBE })
      expect(text).not.toHaveProperty('fringe')
      doc.annotations.update(text.id, {
        defaultStyle: { ...text.defaultStyle, color: '#AA2244' },
      })
      return (await objects(await doc.save())).get(4)!
    }

    it('keeps an /RD of zeros the file holds, and adds none where it holds none', async () => {
      expect((await recoloured(freeText('/RD [0 0 0 0]')))['/RD']).toEqual([0, 0, 0, 0])
      expect(await recoloured(freeText(''))).not.toHaveProperty('/RD')
    })

    it('saves a fringe the host made wider than the rect', async () => {
      const doc = await openBytes(freeText(''))
      doc.annotations.update('pdf:0:4R', {
        fringe: { left: 100, top: 0, right: 100, bottom: 0 },
      })
      const saved = await doc.save()
      const rd = (await objects(saved)).get(4)!['/RD'] as number[]
      expect(rd.every((n) => n >= 0)).toBe(true)
      // Still the file's own, in place: the text box of no width it leaves stays locked.
      expect(annots(await objects(saved))).toEqual([4])
      expect(byId(await openBytes(saved), 'pdf:0:4R').source).toBe('pdf')
    })
  })

  describe('a callout free text whose data puts its text box elsewhere', () => {
    const BOX = { x: 20, y: 100, width: 60, height: 30 }
    const CALLOUT = [
      { x: 150, y: 20 },
      { x: 80, y: 110 },
    ]
    const text = (rect: typeof BOX, fringe?: object) =>
      ({
        id: 'pdf:0:4R',
        type: 'freetext',
        page: 0,
        rect,
        contents: 'Hello',
        width: 0,
        opacity: 1,
        intent: 'FreeTextCallout',
        callout: CALLOUT,
        defaultStyle: {
          color: '#000000',
          fontFamily: 'Arial',
          fontSize: 12,
          textAlign: 'left',
        },
        ...(fringe ? { fringe } : {}),
        createdAt: AT,
        modifiedAt: AT,
        source: 'pdf',
        custom: PROBE,
      }) as Annotation
    /**
     * The file as Inkbar's redraw of the box `BOX` leaves it: its /Rect the drawing's box (the
     * callout reaching past the box), its /RD the insets to the box. The data says `data`.
     */
    const file = (data: Annotation) => {
      const box = { x: 0, y: 0, width: 200, height: 200 }
      const w = drawnBounds(text(BOX), { box, rotate: 0, userUnit: 1 })!
      const rd = [
        BOX.x - w.x,
        w.y + w.height - (BOX.y + BOX.height),
        w.x + w.width - (BOX.x + BOX.width),
        BOX.y - w.y,
      ]
      const bytes = page(
        `<< /Type /Annot /Subtype /FreeText /IT /FreeTextCallout /Rect [${w.x} ${w.y} ${w.x + w.width} ${w.y + w.height}] /CL [150 20 80 110] /RD [${rd.join(' ')}] /Contents (Hello) /DA (/Helv 12 Tf 0 g) ${M} /INKB_Gloss 5 0 R >>`,
        dataStream(savedDataFor(data, w))
      )
      const [left, top, right, bottom] = rd as [number, number, number, number]
      return { bytes, fringe: { left, top, right, bottom } }
    }

    it('uses data whose text box is the one the /Rect and /RD give', async () => {
      const { bytes } = file(text(BOX))
      expect(byId(await openBytes(bytes), 'pdf:0:4R')).toMatchObject({
        custom: PROBE,
        rect: BOX,
      })
    })

    it.each([
      ['of no size', { x: 30, y: 30, width: 0, height: 0 }],
      ['in a corner', { x: 140, y: 20, width: 10, height: 10 }],
    ])('ignores data whose text box is %s, all else matching', async (_, rect) => {
      const { fringe } = file(text(BOX))
      const back = byId(await openBytes(file(text(rect, fringe)).bytes), 'pdf:0:4R')
      expect(back).not.toHaveProperty('custom')
      expect(back.rect).not.toEqual(rect)
    })
  })

  describe('ink whose data puts its rect away from its strokes', () => {
    const strokes = [
      [
        { x: 20, y: 20 },
        { x: 40, y: 40 },
        { x: 60, y: 30 },
      ],
    ]
    const ink = (rect: { x: number; y: number; width: number; height: number }) =>
      ({
        id: 'pdf:0:4R',
        type: 'ink',
        page: 0,
        rect,
        inklist: strokes,
        color: '#FF0000',
        opacity: 1,
        width: 2,
        createdAt: AT,
        modifiedAt: AT,
        source: 'pdf',
        custom: PROBE,
      }) as Annotation
    /**
     * The file as Inkbar's redraw of `rect`'s ink leaves it: its /Rect the drawing's box grown to
     * hold the rect.
     */
    const file = (rect: { x: number; y: number; width: number; height: number }) => {
      const box = { x: 0, y: 0, width: 200, height: 200 }
      const drawn = drawnBounds(ink(rect), { box, rotate: 0, userUnit: 1 })!
      const left = Math.min(drawn.x, rect.x)
      const bottom = Math.min(drawn.y, rect.y)
      const right = Math.max(drawn.x + drawn.width, rect.x + rect.width)
      const top = Math.max(drawn.y + drawn.height, rect.y + rect.height)
      const written = { x: left, y: bottom, width: right - left, height: top - bottom }
      return page(
        `<< /Type /Annot /Subtype /Ink /Rect [${left} ${bottom} ${right} ${top}] /InkList [[20 20 40 40 60 30]] /C [1 0 0] /BS << /W 2 >> /Border [0 0 2] ${M} /INKB_Gloss 5 0 R >>`,
        dataStream(savedDataFor(ink(rect), written))
      )
    }

    it('uses data whose rect holds its strokes, and ignores one that does not', async () => {
      const around = { x: 18, y: 18, width: 44, height: 24 }
      expect(byId(await openBytes(file(around)), 'pdf:0:4R')).toMatchObject({
        custom: PROBE,
        rect: around,
      })
      // Down and to the right of the strokes, the /Rect grown to hold it: off the strokes.
      const away = { x: 45, y: -60, width: 44, height: 24 }
      const back = byId(await openBytes(file(away)), 'pdf:0:4R')
      expect(back).not.toHaveProperty('custom')
      expect(back.rect).not.toEqual(away)
    })
  })
})
