import { readFile } from 'node:fs/promises'

import { fixtureBytes, manifest, type FixtureName } from '@inkbar/fixtures'
import { qpdfAvailable, qpdfObjects, requireQpdfInCi } from '@inkbar/fixtures/qpdf'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

import { createEngine, EngineError, type Engine, type EngineDocument } from './index.ts'
import { ownedKeys, type UpdatableType } from './native/annotation-entries.ts'

import type {
  AnnotationFacts,
  Appearance,
  FileText,
  Rect,
  RenderedPage,
  UpdateAnnotation,
} from './types.ts'
import type { Annotation as GlossAnnotation, Point, Quad } from 'gloss-format'

// Made before the tests are collected: the thirteen types' cases are read from the fixture.
const engine: Engine = await createEngine({
  wasm: await readFile(new URL('../vendor/inkbar-pdfium.wasm', import.meta.url)),
  worker: false,
})

beforeAll(() => {
  requireQpdfInCi()
})

afterAll(async () => {
  await engine.destroy()
})

const passwordOf = (name: FixtureName): string | undefined =>
  (manifest[name] as { password?: string }).password

async function opened<T>(
  bytes: Uint8Array,
  use: (doc: EngineDocument) => Promise<T>,
  password?: string
): Promise<T> {
  const doc = await engine.open(bytes, password ? { password } : {})
  try {
    return await use(doc)
  } finally {
    await doc.close()
  }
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

/** An appearance that fills its bounds with one RGB colour. */
function fill(bounds: Rect, rgb: [number, number, number] = [0, 0, 1]): Appearance {
  const { x, y, width, height } = bounds
  return {
    bounds,
    content: new TextEncoder().encode(
      `${rgb.join(' ')} rg ${x} ${y} ${width} ${height} re f`
    ),
  }
}

const GLOSS_TYPES: Record<string, GlossAnnotation['type']> = {
  Highlight: 'highlight',
  Underline: 'underline',
  StrikeOut: 'strikeout',
  Squiggly: 'squiggly',
  Text: 'text',
  FreeText: 'freetext',
  Square: 'square',
  Circle: 'circle',
  Line: 'line',
  PolyLine: 'polyline',
  Polygon: 'polygon',
  Ink: 'ink',
  Redact: 'redact',
}

const text = (value: FileText | undefined) =>
  typeof value === 'string' ? value : undefined
const hex = (color: (number | null)[] | undefined) =>
  color?.length === 3
    ? `#${color
        .map((c) =>
          Math.round((c ?? 0) * 255)
            .toString(16)
            .padStart(2, '0')
        )
        .join('')}`
    : undefined
const points = (flat: (number | null)[]): Point[] => {
  const out: Point[] = []
  for (let i = 0; i + 1 < flat.length; i += 2) out.push({ x: flat[i]!, y: flat[i + 1]! })
  return out
}
const quads = (flat: (number | null)[]): Quad[] => {
  const out: Quad[] = []
  for (let i = 0; i + 7 < flat.length; i += 8) {
    const [p1, p2, p3, p4] = points(flat.slice(i, i + 8)) as [Point, Point, Point, Point]
    out.push({ p1, p2, p3, p4 })
  }
  return out
}
const box = (rect: (number | null)[]): Rect => {
  const [l, b, r, t] = rect as number[]
  return {
    x: Math.min(l!, r!),
    y: Math.min(b!, t!),
    width: Math.abs(r! - l!),
    height: Math.abs(t! - b!),
  }
}

/**
 * The annotation in Gloss form, read from its facts as a caller would read it, with an id and
 * dates of its own: an update writes neither.
 */
function glossOf(facts: AnnotationFacts): GlossAnnotation {
  const type = GLOSS_TYPES[facts.subtype]
  if (!type) throw new Error(`no Gloss type for ${facts.subtype}`)
  const width = facts.borderStyle?.width ?? facts.border?.[2] ?? undefined
  const dash = facts.borderStyle?.dash
  const base: Record<string, unknown> = {
    id: `pdf:0:${facts.objectNumber}R`,
    type,
    page: 0,
    rect: box(facts.rect!),
    opacity: facts.opacity ?? 1,
    createdAt: '2020-01-01T00:00:00Z',
    modifiedAt: '2026-12-03T10:00:00Z',
    ...(hex(facts.color) && { color: hex(facts.color) }),
    ...(text(facts.contents) !== undefined && { contents: text(facts.contents) }),
    ...(text(facts.author) !== undefined && { author: text(facts.author) }),
    ...(facts.intent !== undefined && { intent: facts.intent }),
    ...(facts.inReplyTo && { inReplyTo: 'pdf:0:somewhere' }),
  }
  if (width !== null && width !== undefined) base.width = width
  if (dash && dash.length > 0) base.dashes = dash
  if (hex(facts.interiorColor)) base.interiorColor = hex(facts.interiorColor)
  switch (type) {
    case 'highlight':
    case 'underline':
    case 'strikeout':
    case 'squiggly':
    case 'redact':
      if (facts.quads) base.quads = quads(facts.quads)
      if (text(facts.overlayText) !== undefined)
        base.overlayText = text(facts.overlayText)
      break
    case 'text':
      if (facts.icon) base.icon = facts.icon
      break
    case 'freetext':
      base.defaultStyle = { fontFamily: 'Helvetica', fontSize: 12, color: '#000000' }
      if (facts.callout) base.callout = points(facts.callout)
      if (facts.lineEnding) base.head = facts.lineEnding
      if (facts.fringe) {
        const [left, top, right, bottom] = facts.fringe as number[]
        base.fringe = { left, top, right, bottom }
      }
      break
    case 'line': {
      const [start, end] = points(facts.line!)
      Object.assign(base, { start, end })
      const [head, tail] = facts.lineEndings ?? []
      if (head && head !== 'None') base.head = head
      if (tail && tail !== 'None') base.tail = tail
      break
    }
    case 'polyline':
    case 'polygon': {
      base.vertices = points(facts.vertices!)
      const [head, tail] = facts.lineEndings ?? []
      if (head && head !== 'None') base.head = head
      if (tail && tail !== 'None') base.tail = tail
      break
    }
    case 'ink':
      base.inklist = (facts.inkLists ?? []).map((path) => points(path ?? []))
      break
  }
  return base as unknown as GlossAnnotation
}

const isAnnotation = (a: AnnotationFacts) => a.subtype in GLOSS_TYPES

/** The opened file's annotations of the thirteen types on page 0, with its facts. */
async function factsOf(name: FixtureName) {
  return opened(
    await fixtureBytes(name),
    async (doc) => (await doc.pageAnnotations(0)).annotations,
    passwordOf(name)
  )
}

/** One saved file's dictionaries as qpdf reads them, by object number. */
const dictionaries = (bytes: Uint8Array, password?: string) =>
  qpdfObjects(bytes, password) as Promise<Map<number, Record<string, unknown>>>

/** The entries of `dict` whose keys are not in `skip`, with their slashes dropped. */
function outside(dict: Record<string, unknown>, skip: readonly string[]) {
  return Object.fromEntries(
    Object.entries(dict).filter(([key]) => !skip.includes(key.slice(1)))
  )
}

const sameRender = (a: RenderedPage, b: RenderedPage) =>
  a.width === b.width && Buffer.compare(Buffer.from(a.data), Buffer.from(b.data)) === 0

interface Run {
  /** Page 0's box. */
  box: Rect
  before: AnnotationFacts[]
  after: AnnotationFacts[]
  saved: Uint8Array
  renders: [RenderedPage, RenderedPage]
}

/** Opens a fixture, renders, writes `update`, renders and saves. */
async function updated(name: FixtureName, update: UpdateAnnotation[]): Promise<Run> {
  const password = passwordOf(name)
  return opened(
    await fixtureBytes(name),
    async (doc) => {
      const before = (await doc.pageAnnotations(0)).annotations
      const first = await doc.renderPage(0)
      await doc.write({ update })
      const after = (await doc.pageAnnotations(0)).annotations
      const second = await doc.renderPage(0)
      const { box } = await doc.pageInfo(0)
      return { box, before, after, saved: await doc.save(), renders: [first, second] }
    },
    password
  )
}

const byNumber = (list: AnnotationFacts[], objectNumber: number) =>
  list.find((a) => a.objectNumber === objectNumber)!

/** The facts an update never changes. */
const kept = (a: AnnotationFacts) => ({
  objectNumber: a.objectNumber,
  generation: a.generation,
  subtype: a.subtype,
  flags: a.flags,
  created: a.created,
  inReplyTo: a.inReplyTo,
  popup: a.popup,
  popupRef: a.popupRef,
})

const NEVER_WRITTEN = ['NM', 'F', 'CreationDate', 'IRT', 'Popup', 'P', 'Type', 'Subtype']

/** A reference as qpdf's JSON writes it, `"7 0 R"`, as its object number. */
const refNumber = (value: unknown) =>
  typeof value === 'string' && /^\d+ \d+ R$/.test(value)
    ? Number.parseInt(value, 10)
    : undefined

/** The dictionary of an object `qpdfObjects` gave with `data`: its own, or its stream's. */
const dictOf = (value: unknown): Record<string, unknown> | undefined => {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return undefined
  const record = value as Record<string, unknown>
  return 'sha256' in record ? (record.dict as Record<string, unknown>) : record
}

/**
 * Asserts that a save changed no object of the file but the updated annotations and what an
 * update may change for them: their pop-ups, the page objects that list them (their /Annots),
 * the catalog's /AcroForm with its /DR and font list, and objects the save made new. Every other
 * object is equal by value, a stream by its dictionary and the hash of its stored bytes. An
 * object only the updated annotations reached, such as an appearance replaced, may be gone.
 */
async function expectOthersUnchanged(
  before: Uint8Array,
  after: Uint8Array,
  updated: readonly number[],
  password?: string
) {
  const was = await qpdfObjects(before, password, { data: true })
  const now = await qpdfObjects(after, password, { data: true })
  const exempt = new Set<number>(updated)
  for (const n of updated) {
    const popup = refNumber(dictOf(was.get(n))?.['/Popup'])
    if (popup !== undefined) exempt.add(popup)
  }
  const catalogs = new Set<number>()
  for (const objects of [was, now])
    for (const [n, value] of objects) {
      const dict = dictOf(value)
      if (!dict) continue
      if (dict['/Type'] === '/Page') {
        const annots = dict['/Annots']
        const listed = Array.isArray(annots) ? annots.map(refNumber) : []
        if (listed.some((r) => r !== undefined && updated.includes(r))) exempt.add(n)
        const indirect = refNumber(annots)
        if (indirect !== undefined) exempt.add(indirect)
      }
      if (dict['/Type'] === '/Catalog') {
        catalogs.add(n)
        const form = refNumber(dict['/AcroForm'])
        const formDict =
          form === undefined ? dictOf(dict['/AcroForm']) : dictOf(objects.get(form))
        if (form !== undefined) exempt.add(form)
        const dr = refNumber(formDict?.['/DR'])
        const drDict =
          dr === undefined ? dictOf(formDict?.['/DR']) : dictOf(objects.get(dr))
        if (dr !== undefined) exempt.add(dr)
        const fonts = refNumber(drDict?.['/Font'])
        if (fonts !== undefined) exempt.add(fonts)
      }
    }
  // What only the updated annotations reach, not through their page, pop-up or replies.
  const reached = new Set<number>()
  const walk = (value: unknown, top: boolean) => {
    const n = refNumber(value)
    if (n !== undefined) {
      if (reached.has(n) || exempt.has(n)) return
      const dict = dictOf(was.get(n))
      if (dict?.['/Type'] === '/Page' || dict?.['/Type'] === '/Pages') return
      reached.add(n)
      walk(was.get(n), false)
    } else if (Array.isArray(value)) for (const v of value) walk(v, false)
    else if (typeof value === 'object' && value !== null) {
      const record = value as Record<string, unknown>
      if ('sha256' in record) return walk(record.dict, false)
      for (const [key, v] of Object.entries(record))
        if (!(top && ['/P', '/Popup', '/IRT', '/Parent'].includes(key))) walk(v, false)
    }
  }
  for (const n of updated) walk(was.get(n), true)
  const withoutForm = (value: unknown) => {
    const { ['/AcroForm']: _, ...rest } = value as Record<string, unknown>
    return rest
  }
  for (const [n, value] of was) {
    if (exempt.has(n)) continue
    if (!now.has(n)) {
      expect(reached.has(n), `object ${n} is gone`).toBe(true)
      continue
    }
    if (catalogs.has(n))
      expect(withoutForm(now.get(n)), `object ${n}`).toEqual(withoutForm(value))
    else expect(now.get(n), `object ${n}`).toEqual(value)
  }
}

describe.skipIf(!qpdfAvailable).each(['other-a', 'other-a-encrypted'] as const)(
  'each of the thirteen types on %s',
  async (name) => {
    const facts = (await factsOf(name)).filter(isAnnotation)
    const password = passwordOf(name)

    test('the file holds all thirteen types', () => {
      expect(new Set(facts.map((a) => a.subtype)).size).toBe(13)
    })

    describe.each(facts.map((a) => [`${a.subtype} ${a.objectNumber}`, a] as const))(
      '%s',
      (_, target) => {
        const ref = { page: 0, objectNumber: target.objectNumber! }
        const gloss = glossOf(target)

        test('a change of text writes the text entries and leaves the drawing alone', async () => {
          const run = await updated(name, [
            { ref, annotation: { ...gloss, contents: 'Changed text' } },
          ])
          const before = byNumber(run.before, ref.objectNumber)
          const after = byNumber(run.after, ref.objectNumber)
          expect(after.contents).toBe('Changed text')
          expect(after.modified).toBe('D:20261203100000Z')
          expect(kept(after)).toEqual(kept(before))
          // Not moved: no appearance.
          expect(after.index).toBe(before.index)
          expect(run.after.map((a) => a.objectNumber)).toEqual(
            run.before.map((a) => a.objectNumber)
          )
          // The rich text would disagree with the new text, so it goes.
          expect(after.richText).toBeUndefined()
          expect(after.keys).toEqual(before.keys.filter((k) => k !== 'RC' && k !== 'DS'))
          expect(sameRender(...run.renders)).toBe(true)
          const was = (await dictionaries(await fixtureBytes(name), password)).get(
            ref.objectNumber
          )!
          const now = (await dictionaries(run.saved, password)).get(ref.objectNumber)!
          const owned = ownedKeys(gloss.type as UpdatableType, false)
          expect(owned).not.toContain('AP')
          expect(outside(now, owned)).toEqual(outside(was, owned))
          for (const key of NEVER_WRITTEN) expect(now[`/${key}`]).toEqual(was[`/${key}`])
          await expectOthersUnchanged(
            await fixtureBytes(name),
            run.saved,
            [ref.objectNumber],
            password
          )
        })

        test('a redraw writes the owned entries, the drawing and the order', async () => {
          const rect = gloss.rect
          const moved = { ...rect, x: rect.x + 10, y: rect.y - 6 }
          const run = await updated(name, [
            {
              ref,
              annotation: {
                ...gloss,
                rect: moved,
                color: '#00ff00',
                opacity: 1,
              },
              appearance: fill(moved),
            },
          ])
          const before = byNumber(run.before, ref.objectNumber)
          const after = byNumber(run.after, ref.objectNumber)
          expect(kept(after)).toEqual(kept(before))
          expect(after.color).toEqual([0, 1, 0])
          expect(after.opacity).toBeUndefined()
          expect(after.rect).toEqual([
            moved.x,
            moved.y,
            moved.x + moved.width,
            moved.y + moved.height,
          ])
          expect(after.richText).toBeUndefined()
          expect(after.keys).not.toContain('RC')
          expect(after.keys).not.toContain('DS')
          // Last in /Annots, the others in their order.
          expect(run.after.at(-1)?.objectNumber).toBe(ref.objectNumber)
          expect(run.after.slice(0, -1).map((a) => a.objectNumber)).toEqual(
            run.before.map((a) => a.objectNumber).filter((n) => n !== ref.objectNumber)
          )
          // The pop-up moves with it.
          const popupBefore = byNumber(run.before, before.popupRef!.objectNumber)
          const popupAfter = byNumber(run.after, before.popupRef!.objectNumber)
          const [l, b, r, t] = popupBefore.rect as number[]
          const dx = moved.x - rect.x
          const dy = moved.y + moved.height - (rect.y + rect.height)
          expect(popupAfter.rect).toEqual([l! + dx, b! + dy, r! + dx, t! + dy])
          // The page shows the new look, on top.
          expect(sameRender(...run.renders)).toBe(false)
          const page = run.renders[1]
          const x = Math.round(moved.x + moved.width / 2 - run.box.x)
          const y = Math.round(run.box.y + run.box.height - (moved.y + moved.height / 2))
          const at = (y * page.width + x) * 4
          expect([...page.data.subarray(at, at + 3)]).toEqual([0, 0, 255])
          const was = (await dictionaries(await fixtureBytes(name), password)).get(
            ref.objectNumber
          )!
          const now = (await dictionaries(run.saved, password)).get(ref.objectNumber)!
          const owned = ownedKeys(gloss.type as UpdatableType, true)
          expect(outside(now, owned)).toEqual(outside(was, owned))
          for (const key of NEVER_WRITTEN) expect(now[`/${key}`]).toEqual(was[`/${key}`])
          expect(Object.keys(now['/AP'] as object)).toEqual(['/N'])
          await expectOthersUnchanged(
            await fixtureBytes(name),
            run.saved,
            [ref.objectNumber],
            password
          )
        })
      }
    )
  }
)

describe.skipIf(!qpdfAvailable)('owned entries are cleared and lists replaced', () => {
  test('a fill removed, opacity 1 and a solid border leave no /IC, /CA or dash', async () => {
    const facts = await factsOf('other-a')
    const square = facts.find((a) => a.subtype === 'Square')!
    expect(square).toMatchObject({
      opacity: 0.7,
      borderStyle: { style: 'D', dash: [4, 2] },
    })
    expect(square.interiorColor).toBeDefined()
    const gloss = glossOf(square) as GlossAnnotation & { interiorColor?: string }
    delete gloss.interiorColor
    const annotation = { ...gloss, opacity: 1, dashes: undefined } as GlossAnnotation
    const run = await updated('other-a', [
      {
        ref: { page: 0, objectNumber: square.objectNumber! },
        annotation,
        appearance: fill(gloss.rect),
      },
    ])
    const after = byNumber(run.after, square.objectNumber!)
    expect(after.interiorColor).toBeUndefined()
    expect(after.opacity).toBeUndefined()
    expect(after.borderStyle).toEqual({ width: 2, style: 'S' })
    expect(after.keys).not.toContain('RD')
    const now = (await dictionaries(run.saved)).get(square.objectNumber!)!
    expect(now['/IC']).toBeUndefined()
    expect(now['/CA']).toBeUndefined()
    expect((now['/BS'] as Record<string, unknown>)['/D']).toBeUndefined()
  })

  test('line endings and an intent removed leave no /LE or /IT', async () => {
    const line = (await factsOf('other-a')).find((a) => a.subtype === 'Line')!
    const gloss = glossOf(line) as GlossAnnotation & { tail?: string; intent?: string }
    delete gloss.tail
    delete gloss.intent
    const run = await updated('other-a', [
      {
        ref: { page: 0, objectNumber: line.objectNumber! },
        annotation: gloss,
        appearance: fill(gloss.rect),
      },
    ])
    const after = byNumber(run.after, line.objectNumber!)
    expect(after.lineEndings).toBeUndefined()
    expect(after.intent).toBeUndefined()
  })

  test("a free text's fringe and callout are written, and removed when absent", async () => {
    const boxes = (await factsOf('other-a')).filter((a) => a.subtype === 'FreeText')
    const callout = boxes.find((a) => a.callout)!
    const gloss = glossOf(callout)
    const fringe = { left: 20, top: 2, right: 3, bottom: 4 }
    const tip = [
      { x: 300, y: 470 },
      { x: 320, y: 500 },
    ]
    const run = await updated('other-a', [
      {
        ref: { page: 0, objectNumber: callout.objectNumber! },
        annotation: { ...gloss, fringe, callout: tip },
        appearance: fill(gloss.rect),
      },
    ])
    const after = byNumber(run.after, callout.objectNumber!)
    expect(after.fringe).toEqual([20, 2, 3, 4])
    expect(after.callout).toEqual([300, 470, 320, 500])
    expect(after.lineEnding).toBe('OpenArrow')
    const plain = glossOf(callout)
    delete plain.callout
    delete plain.head
    delete plain.fringe
    const bare = await updated('other-a', [
      {
        ref: { page: 0, objectNumber: callout.objectNumber! },
        annotation: plain,
        appearance: fill(gloss.rect),
      },
    ])
    const cleared = byNumber(bare.after, callout.objectNumber!)
    expect(cleared.callout).toBeUndefined()
    expect(cleared.fringe).toBeUndefined()
    expect(cleared.lineEnding).toBeUndefined()
  })

  test('quads, vertices and ink strokes replace the old ones', async () => {
    const facts = await factsOf('other-a')
    const highlight = facts.find((a) => a.subtype === 'Highlight')!
    const polygon = facts.find((a) => a.subtype === 'Polygon')!
    const ink = facts.find((a) => a.subtype === 'Ink')!
    const quad = {
      p1: { x: 10, y: 30 },
      p2: { x: 50, y: 30 },
      p3: { x: 10, y: 20 },
      p4: { x: 50, y: 20 },
    }
    const vertices = [
      { x: 10, y: 10 },
      { x: 40, y: 10 },
      { x: 25, y: 40 },
    ]
    const stroke = [
      { x: 1, y: 2 },
      { x: 3, y: 4 },
    ]
    const at = { x: 5, y: 5, width: 60, height: 60 }
    const run = await updated('other-a', [
      {
        ref: { page: 0, objectNumber: highlight.objectNumber! },
        annotation: { ...glossOf(highlight), rect: at, quads: [quad] },
        appearance: fill(at),
      },
      {
        ref: { page: 0, objectNumber: polygon.objectNumber! },
        annotation: { ...glossOf(polygon), rect: at, vertices },
        appearance: fill(at),
      },
      {
        ref: { page: 0, objectNumber: ink.objectNumber! },
        annotation: { ...glossOf(ink), rect: at, inklist: [stroke] },
        appearance: fill(at),
      },
    ])
    expect(byNumber(run.after, highlight.objectNumber!).quads).toEqual([
      10, 30, 50, 30, 10, 20, 50, 20,
    ])
    expect(byNumber(run.after, polygon.objectNumber!).vertices).toEqual([
      10, 10, 40, 10, 25, 40,
    ])
    expect(byNumber(run.after, ink.objectNumber!).inkLists).toEqual([[1, 2, 3, 4]])
    // Moved to the end in the order given.
    expect(run.after.slice(-3).map((a) => a.objectNumber)).toEqual([
      highlight.objectNumber,
      polygon.objectNumber,
      ink.objectNumber,
    ])
  })
})

describe('the text entries', () => {
  test('a text left as it was keeps the rich text', async () => {
    const note = (await factsOf('other-a')).find((a) => a.subtype === 'Text')!
    const run = await updated('other-a', [
      {
        ref: { page: 0, objectNumber: note.objectNumber! },
        annotation: { ...glossOf(note), author: 'Someone else' },
      },
    ])
    const after = byNumber(run.after, note.objectNumber!)
    expect(after.author).toBe('Someone else')
    expect(after.richText).toBe(note.richText)
  })

  test('an author absent is removed, and a /Subj with no subject given is left', async () => {
    const note = (await factsOf('other-a')).find((a) => a.subtype === 'Text')!
    const gloss = glossOf(note) as GlossAnnotation & { author?: string }
    delete gloss.author
    const run = await updated('other-a', [
      { ref: { page: 0, objectNumber: note.objectNumber! }, annotation: gloss },
    ])
    const after = byNumber(run.after, note.objectNumber!)
    expect(after.author).toBeUndefined()
    expect(after.keys).toContain('Subj')
    if (qpdfAvailable) {
      const was = (await dictionaries(await fixtureBytes('other-a'))).get(
        note.objectNumber!
      )!
      const now = (await dictionaries(run.saved)).get(note.objectNumber!)!
      expect(was['/Subj']).toBe('u:Sticky Note')
      expect(now['/Subj']).toBe(was['/Subj'])
    }
  })

  test('a subject given is written', async () => {
    const note = (await factsOf('other-a')).find((a) => a.subtype === 'Text')!
    const doc = await engine.open(await fixtureBytes('other-a'))
    try {
      await doc.write({
        update: [
          {
            ref: { page: 0, objectNumber: note.objectNumber! },
            annotation: { ...glossOf(note), subject: 'Query' },
          },
        ],
      })
      if (qpdfAvailable) {
        const now = (await dictionaries(await doc.save())).get(note.objectNumber!)!
        expect(now['/Subj']).toBe('u:Query')
      }
    } finally {
      await doc.close()
    }
  })

  test("another program's hidden state reply stays what it is", async () => {
    const facts = await factsOf('other-replies')
    const state = facts.find((a) => a.subtype === 'Text' && a.flags & 2)!
    const run = await updated('other-replies', [
      {
        ref: { page: 0, objectNumber: state.objectNumber! },
        annotation: {
          ...glossOf(state),
          contents: 'Accepted, with a note',
        },
      },
    ])
    const after = byNumber(run.after, state.objectNumber!)
    expect(after.contents).toBe('Accepted, with a note')
    expect(kept(after)).toEqual(kept(state))
    expect(after.keys).toEqual(state.keys)
    expect(after.icon).toBe(state.icon)
  })
})

describe('data', () => {
  test('is stored with or without an appearance, and left when absent', async () => {
    const facts = await factsOf('other-a')
    const [note, square] = [
      facts.find((a) => a.subtype === 'Text')!,
      facts.find((a) => a.subtype === 'Square')!,
    ]
    const circle = facts.find((a) => a.subtype === 'Circle')!
    await opened(await fixtureBytes('other-a'), async (doc) => {
      await doc.write({
        update: [
          {
            ref: { page: 0, objectNumber: note.objectNumber! },
            annotation: glossOf(note),
            data: '{"text":true}',
          },
          {
            ref: { page: 0, objectNumber: square.objectNumber! },
            annotation: glossOf(square),
            appearance: fill(glossOf(square).rect),
            data: '{"drawn":true}',
          },
          {
            ref: { page: 0, objectNumber: circle.objectNumber! },
            annotation: glossOf(circle),
          },
        ],
      })
      const read = async (objectNumber: number) => {
        const data = await doc.annotationData(0, { objectNumber, generation: 0 })
        return data && new TextDecoder().decode(data)
      }
      expect(await read(note.objectNumber!)).toBe('{"text":true}')
      expect(await read(square.objectNumber!)).toBe('{"drawn":true}')
      expect(await read(circle.objectNumber!)).toBeUndefined()
      const after = (await doc.pageAnnotations(0)).annotations
      expect(byNumber(after, circle.objectNumber!).savedData).toBeUndefined()
    })
  })
})

describe('an update the engine refuses writes nothing', () => {
  /** A save of the document as opened, which an unchanged document gives again. */
  const untouched = (bytes: Uint8Array, password?: string) =>
    opened(bytes, (doc) => doc.save({ mode: 'incremental' }), password)

  async function refused(
    name: FixtureName,
    input: Parameters<EngineDocument['write']>[0],
    id: string
  ) {
    const bytes = await fixtureBytes(name)
    const password = passwordOf(name)
    const unchanged = await untouched(bytes, password)
    // A plain file saved unchanged is its own bytes.
    if (!password)
      expect(Buffer.compare(Buffer.from(unchanged), Buffer.from(bytes))).toBe(0)
    await opened(
      bytes,
      async (doc) => {
        const error = await doc.write(input).then(
          () => undefined,
          (e: unknown) => e
        )
        expect(error).toBeInstanceOf(EngineError)
        expect(error).toMatchObject({ code: 'write-failed', annotation: id })
        expect((error as Error).message).toContain(id)
        const saved = await doc.save({ mode: 'incremental' })
        expect(Buffer.compare(Buffer.from(saved), Buffer.from(unchanged))).toBe(0)
      },
      password
    )
  }

  test('a ref that names no annotation on its page, with other parts that would succeed', async () => {
    const facts = await factsOf('other-a')
    const note = facts.find((a) => a.subtype === 'Text')!
    const square = facts.find((a) => a.subtype === 'Square')!
    await refused(
      'other-a',
      {
        update: [
          {
            ref: { page: 0, objectNumber: note.objectNumber! },
            annotation: { ...glossOf(note), contents: 'x' },
          },
          {
            ref: { page: 0, objectNumber: 9999 },
            annotation: { ...glossOf(square), id: 'missing' },
          },
        ],
        remove: [{ page: 0, objectNumber: square.objectNumber! }],
      },
      'missing'
    )
  })

  test("a type that does not correspond to the object's subtype", async () => {
    const facts = await factsOf('other-a')
    const square = facts.find((a) => a.subtype === 'Square')!
    const circle = facts.find((a) => a.subtype === 'Circle')!
    await refused(
      'other-a',
      {
        update: [
          {
            ref: { page: 0, objectNumber: square.objectNumber! },
            annotation: { ...glossOf(circle), id: 'wrong-type' },
          },
        ],
      },
      'wrong-type'
    )
  })

  test('a pop-up, and a stamp, are not updated', async () => {
    const facts = await factsOf('other-a')
    const popup = facts.find((a) => a.subtype === 'Popup')!
    const square = facts.find((a) => a.subtype === 'Square')!
    await refused(
      'other-a',
      {
        update: [
          {
            ref: { page: 0, objectNumber: popup.objectNumber! },
            annotation: { ...glossOf(square), id: 'on-popup' },
          },
        ],
      },
      'on-popup'
    )
    const stamp = (await factsOf('other-replies')).find((a) => a.subtype === 'Stamp')!
    await refused(
      'other-replies',
      {
        update: [
          {
            ref: { page: 0, objectNumber: stamp.objectNumber! },
            annotation: {
              id: 'a-stamp',
              type: 'stamp',
              page: 0,
              rect: { x: 0, y: 0, width: 10, height: 10 },
              opacity: 1,
              imagedata: 'data:image/png;base64,iVBORw0KGgo=',
            },
          },
        ],
      },
      'a-stamp'
    )
  })

  test('an annotation the same call removes, and one updated twice', async () => {
    const square = (await factsOf('other-a')).find((a) => a.subtype === 'Square')!
    const ref = { page: 0, objectNumber: square.objectNumber! }
    await refused(
      'other-a',
      {
        remove: [ref],
        update: [{ ref, annotation: { ...glossOf(square), id: 'removed' } }],
      },
      'removed'
    )
    await refused(
      'other-a',
      {
        update: [
          { ref, annotation: glossOf(square) },
          { ref, annotation: { ...glossOf(square), id: 'twice' } },
        ],
      },
      'twice'
    )
  })

  test('a value it cannot write, found before anything is written', async () => {
    const facts = await factsOf('other-a')
    const note = facts.find((a) => a.subtype === 'Text')!
    const square = facts.find((a) => a.subtype === 'Square')!
    await refused(
      'other-a',
      {
        update: [
          {
            ref: { page: 0, objectNumber: note.objectNumber! },
            annotation: { ...glossOf(note), contents: 'first' },
          },
          {
            ref: { page: 0, objectNumber: square.objectNumber! },
            annotation: {
              ...glossOf(square),
              id: 'bad-colour',
              color: 'red',
            },
            appearance: fill(glossOf(square).rect),
          },
        ],
      },
      'bad-colour'
    )
  })

  test('an update with no modifiedAt, since an update sets /M', async () => {
    const note = (await factsOf('other-a')).find((a) => a.subtype === 'Text')!
    const gloss = { ...glossOf(note), id: 'no-date' } as GlossAnnotation & {
      modifiedAt?: string
    }
    delete gloss.modifiedAt
    await refused(
      'other-a',
      {
        update: [
          { ref: { page: 0, objectNumber: note.objectNumber! }, annotation: gloss },
        ],
      },
      'no-date'
    )
  })

  test('a redraw of an object its page lists twice', async () => {
    const bytes = pdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [4 0 R 5 0 R 4 0 R] >>',
      '<< /Type /Annot /Subtype /Square /Rect [10 10 50 50] /Contents (A) >>',
      '<< /Type /Annot /Subtype /Circle /Rect [60 60 90 90] >>',
    ])
    const rect = { x: 20, y: 20, width: 30, height: 30 }
    const square = {
      id: 'twice-listed',
      type: 'square',
      page: 0,
      rect,
      opacity: 1,
      contents: 'B',
      modifiedAt: '2026-12-03T10:00:00Z',
    } as GlossAnnotation
    await opened(bytes, async (doc) => {
      await expect(
        doc.write({
          update: [
            {
              ref: { page: 0, objectNumber: 5 },
              annotation: { ...square, id: 'c', type: 'circle' } as GlossAnnotation,
            },
            {
              ref: { page: 0, objectNumber: 4 },
              annotation: square,
              appearance: fill(rect),
            },
          ],
        })
      ).rejects.toMatchObject({ code: 'write-failed', annotation: 'twice-listed' })
      expect(
        Buffer.compare(
          Buffer.from(await doc.save({ mode: 'incremental' })),
          Buffer.from(bytes)
        )
      ).toBe(0)
      // Without an appearance nothing moves, so the text changes.
      await doc.write({
        update: [{ ref: { page: 0, objectNumber: 4 }, annotation: square }],
      })
      expect(byNumber((await doc.pageAnnotations(0)).annotations, 4).contents).toBe('B')
    })
  })

  test('a failure after the checks leaves the document as opened', async () => {
    const facts = await factsOf('other-a')
    const note = facts.find((a) => a.subtype === 'Text')!
    const square = facts.find((a) => a.subtype === 'Square')!
    const bytes = await fixtureBytes('other-a')
    const rect = glossOf(square).rect
    await opened(bytes, async (doc) => {
      const error: unknown = await doc
        .write({
          update: [
            {
              ref: { page: 0, objectNumber: note.objectNumber! },
              annotation: { ...glossOf(note), contents: 'first' },
            },
            {
              ref: { page: 0, objectNumber: square.objectNumber! },
              annotation: { ...glossOf(square), id: 'bad-image' },
              // Bytes that are not a PNG: only the appearance builder finds out.
              appearance: {
                ...fill(rect),
                images: { Im: { format: 'png', data: new Uint8Array([1, 2, 3]) } },
              },
            },
          ],
        })
        .then(
          () => undefined,
          (e: unknown) => e
        )
      expect(error).toMatchObject({ code: 'write-failed', annotation: 'bad-image' })
      expect(
        Buffer.compare(
          Buffer.from(await doc.save({ mode: 'incremental' })),
          Buffer.from(bytes)
        )
      ).toBe(0)
      expect(
        byNumber((await doc.pageAnnotations(0)).annotations, note.objectNumber!).contents
      ).toBe('Please confirm the date')
    })
  })

  test('in an encrypted file', async () => {
    await refused(
      'other-a-encrypted',
      {
        update: [
          {
            ref: { page: 0, objectNumber: 9999 },
            annotation: {
              ...glossOf((await factsOf('other-a')).find(isAnnotation)!),
              id: 'nowhere',
            },
          },
        ],
      },
      'nowhere'
    )
  })
})

describe.skipIf(!qpdfAvailable)('objects other annotations share', () => {
  /** A square drawn as its appearance: a stroke of `gray` round its box. */
  const form = (gray: number) => {
    const content = `${gray} G 2 w 1 1 48 48 re S`
    return `<< /Type /XObject /Subtype /Form /BBox [0 0 50 50] /Length ${content.length} >>\nstream\n${content}\nendstream`
  }
  /**
   * Pairs that share one indirect object for each entry the update writes in place: two squares
   * share /BS (with an indirect /D), /C, /IC and /Border; two lines /L and /LE; two polygons
   * /Vertices; two free texts /CL. One of each pair is updated.
   */
  const bytes = () =>
    pdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] /Annots [4 0 R 5 0 R 14 0 R 15 0 R 18 0 R 19 0 R 21 0 R 22 0 R] >>',
      '<< /Type /Annot /Subtype /Square /Rect [10 10 60 60] /BS 6 0 R /C 7 0 R /IC 8 0 R /Border 9 0 R /AP << /N 10 0 R >> >>',
      '<< /Type /Annot /Subtype /Square /Rect [100 10 150 60] /BS 6 0 R /C 7 0 R /IC 8 0 R /Border 9 0 R /AP << /N 11 0 R >> >>',
      '<< /Type /Border /W 3 /S /D /D 12 0 R >>',
      '[1 0 0]',
      '[0 0 1]',
      '[0 0 3]',
      form(0.2),
      form(0.6),
      '[4 2]',
      '[10 100 60 150]',
      '<< /Type /Annot /Subtype /Line /Rect [0 90 70 160] /L 13 0 R /LE 16 0 R /C 7 0 R >>',
      '<< /Type /Annot /Subtype /Line /Rect [0 90 70 160] /L 13 0 R /LE 16 0 R /C 7 0 R >>',
      '[/OpenArrow /None]',
      '[200 200 250 200 225 250]',
      '<< /Type /Annot /Subtype /Polygon /Rect [200 200 250 250] /Vertices 17 0 R >>',
      '<< /Type /Annot /Subtype /Polygon /Rect [200 200 250 250] /Vertices 17 0 R >>',
      '[300 300 320 320 340 320]',
      '<< /Type /Annot /Subtype /FreeText /Rect [300 300 390 390] /CL 20 0 R /DA (0 g /Helv 12 Tf) /Contents (Box) >>',
      '<< /Type /Annot /Subtype /FreeText /Rect [300 300 390 390] /CL 20 0 R /DA (0 g /Helv 12 Tf) /Contents (Box) >>',
    ])

  test('an update leaves every object another annotation uses as it was', async () => {
    const original = bytes()
    const at = (x: number, y: number) => ({ x, y, width: 50, height: 50 })
    const common = { page: 0, opacity: 1, modifiedAt: '2026-12-03T10:00:00Z' }
    const update: UpdateAnnotation[] = [
      {
        ref: { page: 0, objectNumber: 4 },
        annotation: {
          ...common,
          id: 'square',
          type: 'square',
          rect: at(10, 10),
          color: '#00ff00',
          interiorColor: '#ff00ff',
          width: 5,
          dashes: [1, 1],
          cornerRadius: 2,
        },
        appearance: fill(at(10, 10)),
      },
      {
        ref: { page: 0, objectNumber: 14 },
        annotation: {
          ...common,
          id: 'line',
          type: 'line',
          rect: at(0, 90),
          start: { x: 5, y: 95 },
          end: { x: 55, y: 135 },
          head: 'Circle',
          tail: 'Square',
          color: '#00ff00',
        } as GlossAnnotation,
        appearance: fill(at(0, 90)),
      },
      {
        ref: { page: 0, objectNumber: 18 },
        annotation: {
          ...common,
          id: 'polygon',
          type: 'polygon',
          rect: at(200, 200),
          vertices: [
            { x: 201, y: 201 },
            { x: 240, y: 201 },
            { x: 220, y: 240 },
          ],
        } as GlossAnnotation,
        appearance: fill(at(200, 200)),
      },
      {
        ref: { page: 0, objectNumber: 21 },
        annotation: {
          ...common,
          id: 'box',
          type: 'freetext',
          rect: at(300, 300),
          contents: 'Box',
          callout: [
            { x: 280, y: 280 },
            { x: 300, y: 310 },
          ],
        } as GlossAnnotation,
        appearance: fill(at(300, 300)),
      },
    ]
    await opened(original, async (doc) => {
      const hide = [4, 14, 18, 21]
      const before = await doc.renderPage(0, { hide })
      await doc.write({ update })
      const after = await doc.renderPage(0, { hide })
      expect(sameRender(before, after)).toBe(true)
      const annotations = (await doc.pageAnnotations(0)).annotations
      expect(byNumber(annotations, 4)).toMatchObject({
        color: [0, 1, 0],
        interiorColor: [1, 0, 1],
        borderStyle: { width: 5, style: 'D', dash: [1, 1] },
        border: [2, 2, 5],
      })
      expect(byNumber(annotations, 5)).toMatchObject({
        color: [1, 0, 0],
        interiorColor: [0, 0, 1],
        borderStyle: { width: 3, style: 'D', dash: [4, 2] },
        border: [0, 0, 3],
      })
      expect(byNumber(annotations, 14)).toMatchObject({
        line: [5, 95, 55, 135],
        lineEndings: ['Circle', 'Square'],
      })
      expect(byNumber(annotations, 15)).toMatchObject({
        line: [10, 100, 60, 150],
        lineEndings: ['OpenArrow', 'None'],
        color: [1, 0, 0],
      })
      expect(byNumber(annotations, 19).vertices).toEqual([200, 200, 250, 200, 225, 250])
      expect(byNumber(annotations, 22).callout).toEqual([300, 300, 320, 320, 340, 320])
      const saved = await doc.save()
      await expectOthersUnchanged(original, saved, hide)
      const now = await dictionaries(saved)
      for (const [n, keys] of [
        [5, ['/BS', '/C', '/IC', '/Border']],
        [15, ['/L', '/LE', '/C']],
        [19, ['/Vertices']],
        [22, ['/CL']],
      ] as const)
        for (const key of keys)
          expect(refNumber(now.get(n)![key]), `${n} ${key}`).toBeDefined()
    })
  })
})

describe('objects that are not what they seem', () => {
  /** Two pages that both list one square, object 5, in their /Annots. */
  const sharedSquare = () =>
    pdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [5 0 R] >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [5 0 R 6 0 R] >>',
      '<< /Type /Annot /Subtype /Square /Rect [10 10 50 50] /P 3 0 R /C [1 0 0] /Contents (A) >>',
      '<< /Type /Annot /Subtype /Circle /Rect [60 60 90 90] /P 4 0 R >>',
    ])

  test('an annotation listed on two pages is changed once, for both', async () => {
    await opened(sharedSquare(), async (doc) => {
      const square = {
        id: 's',
        type: 'square',
        page: 1,
        rect: { x: 20, y: 20, width: 40, height: 40 },
        opacity: 1,
        modifiedAt: '2026-12-03T10:00:00Z',
        color: '#0000ff',
        contents: 'B',
      } as GlossAnnotation
      await doc.write({
        update: [
          {
            ref: { page: 1, objectNumber: 5 },
            annotation: square,
            appearance: fill(square.rect),
          },
        ],
      })
      const [first, second] = [await doc.pageAnnotations(0), await doc.pageAnnotations(1)]
      expect(first.annotations.map((a) => [a.objectNumber, a.contents, a.color])).toEqual(
        [[5, 'B', [0, 0, 1]]]
      )
      expect(second.annotations.map((a) => a.objectNumber)).toEqual([6, 5])
    })
  })

  test.skipIf(!qpdfAvailable)(
    'a redraw drops the rollover and down appearances and the state',
    async () => {
      const form = (gray: number) =>
        `<< /Type /XObject /Subtype /Form /BBox [0 0 40 40] /Length 20 >>\nstream\n${gray} g 0 0 40 40 re f\nendstream`
      const bytes = pdf([
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [4 0 R] >>',
        '<< /Type /Annot /Subtype /Square /Rect [10 10 50 50] /AP << /N 5 0 R /R 6 0 R /D 7 0 R >> /AS /On /Zz 1 >>',
        form(0.1),
        form(0.5),
        form(0.9),
      ])
      const rect = { x: 10, y: 10, width: 40, height: 40 }
      const saved = await opened(bytes, async (doc) => {
        await doc.write({
          update: [
            {
              ref: { page: 0, objectNumber: 4 },
              annotation: {
                id: 'q',
                type: 'square',
                page: 0,
                rect,
                opacity: 1,
                modifiedAt: '2026-12-03T10:00:00Z',
              } as GlossAnnotation,
              appearance: fill(rect),
            },
          ],
        })
        return doc.save()
      })
      const dict = (await dictionaries(saved)).get(4)!
      expect(Object.keys(dict['/AP'] as object)).toEqual(['/N'])
      expect(dict['/AS']).toBeUndefined()
      expect(dict['/Zz']).toBe(1)
    }
  )

  test('a pop-up two annotations share moves only with its parent', async () => {
    const bytes = pdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [4 0 R 5 0 R 6 0 R] >>',
      '<< /Type /Annot /Subtype /Square /Rect [10 10 50 50] /Popup 6 0 R >>',
      '<< /Type /Annot /Subtype /Square /Rect [60 10 90 50] /Popup 6 0 R >>',
      '<< /Type /Annot /Subtype /Popup /Rect [100 100 180 180] /Parent 4 0 R >>',
    ])
    const square = (rect: Rect) =>
      ({
        id: 'q',
        type: 'square',
        page: 0,
        rect,
        opacity: 1,
        modifiedAt: '2026-12-03T10:00:00Z',
      }) as GlossAnnotation
    const popupAfter = (ref: number, rect: Rect) =>
      opened(bytes, async (doc) => {
        await doc.write({
          update: [
            {
              ref: { page: 0, objectNumber: ref },
              annotation: square(rect),
              appearance: fill(rect),
            },
          ],
        })
        return byNumber((await doc.pageAnnotations(0)).annotations, 6).rect
      })
    expect(await popupAfter(5, { x: 65, y: 15, width: 30, height: 40 })).toEqual([
      100, 100, 180, 180,
    ])
    // A redraw whose top-left corner stays, within 0.01 pt, leaves the pop-up.
    expect(await popupAfter(4, { x: 10.004, y: 5, width: 50, height: 45.005 })).toEqual([
      100, 100, 180, 180,
    ])
    expect(await popupAfter(4, { x: 15, y: 15, width: 40, height: 40 })).toEqual([
      105, 105, 185, 185,
    ])
  })

  test('an annotation with no /AP and no pop-up takes a text change and a redraw', async () => {
    const note = (await factsOf('other-b')).find((a) => a.subtype === 'Text')!
    expect(note.hasAppearance).toBe(false)
    expect(note.popup).toBeUndefined()
    const ref = { page: 0, objectNumber: note.objectNumber! }
    const text = await updated('other-b', [
      { ref, annotation: { ...glossOf(note), contents: 'Plain' } },
    ])
    expect(byNumber(text.after, ref.objectNumber)).toMatchObject({
      contents: 'Plain',
      hasAppearance: false,
    })
    const rect = { x: 100, y: 100, width: 22, height: 22 }
    const drawn = await updated('other-b', [
      {
        ref,
        annotation: { ...glossOf(note), rect },
        appearance: fill(rect),
      },
    ])
    expect(byNumber(drawn.after, ref.objectNumber)).toMatchObject({
      hasAppearance: true,
      rect: [100, 100, 122, 122],
    })
  })

  test('an encrypted file takes an update and opens with it', async () => {
    const square = (await factsOf('other-a-encrypted')).find(
      (a) => a.subtype === 'Square'
    )!
    const run = await updated('other-a-encrypted', [
      {
        ref: { page: 0, objectNumber: square.objectNumber! },
        annotation: { ...glossOf(square), contents: 'Secret change' },
        appearance: fill(glossOf(square).rect, [1, 0, 0]),
      },
    ])
    const reopened = await opened(
      run.saved,
      async (doc) => (await doc.pageAnnotations(0)).annotations,
      'inkbar'
    )
    expect(byNumber(reopened, square.objectNumber!).contents).toBe('Secret change')
    expect(reopened.at(-1)?.objectNumber).toBe(square.objectNumber)
  })

  test('a signed file saves the update after its original bytes', async () => {
    // A square written into the signed file, saved incrementally, is the annotation to change.
    const signed = await opened(await fixtureBytes('signed'), async (doc) => {
      const rect = { x: 300, y: 300, width: 40, height: 40 }
      await doc.write({
        annotations: [
          {
            page: 0,
            annotation: {
              id: 'mine',
              type: 'square',
              page: 0,
              rect,
              opacity: 1,
            } as GlossAnnotation,
            appearance: fill(rect),
            data: '{}',
          },
        ],
      })
      return doc.save()
    })
    await opened(signed, async (doc) => {
      const square = (await doc.pageAnnotations(0)).annotations.find(
        (a) => a.subtype === 'Square'
      )!
      const rect = { x: 310, y: 300, width: 40, height: 40 }
      await doc.write({
        update: [
          {
            ref: { page: 0, objectNumber: square.objectNumber! },
            annotation: {
              ...glossOf(square),
              rect,
              contents: 'Moved',
            },
            appearance: fill(rect),
          },
        ],
      })
      const saved = await doc.save()
      expect(saved.length).toBeGreaterThan(signed.length)
      expect(
        Buffer.compare(Buffer.from(saved.subarray(0, signed.length)), Buffer.from(signed))
      ).toBe(0)
      const after = await opened(
        saved,
        async (again) => (await again.pageAnnotations(0)).annotations
      )
      expect(byNumber(after, square.objectNumber!).contents).toBe('Moved')
    })
  })
})

describe("beneath a page's mask", () => {
  /** Session annotations to write on page 0: a mask over the page, then a square of its own. */
  const session = (box: Rect) => [
    {
      page: 0,
      annotation: {
        id: 'mask',
        type: 'square',
        page: 0,
        rect: { x: 100, y: 100, width: 50, height: 50 },
        opacity: 1,
        width: 0,
        color: '#000000',
        custom: { inkbar: { type: 'mask' } },
      } as GlossAnnotation,
      appearance: fill(box, [0, 0, 0]),
      data: '{}',
    },
    {
      page: 0,
      annotation: {
        id: 'own',
        type: 'square',
        page: 0,
        rect: { x: 10, y: 10, width: 20, height: 20 },
        opacity: 1,
        width: 1,
        color: '#FF0000',
      } as GlossAnnotation,
      appearance: fill({ x: 10, y: 10, width: 20, height: 20 }, [1, 0, 0]),
      data: '{}',
    },
  ]

  /** What a redraw of `square` sends: its own entries, a new colour and an appearance. */
  const redraw = (square: AnnotationFacts): UpdateAnnotation => ({
    ref: { page: 0, objectNumber: square.objectNumber! },
    annotation: { ...glossOf(square), color: '#1F5FD6' },
    appearance: fill(box(square.rect!), [0.12, 0.37, 0.84]),
  })

  /** Page 0's /Annots after `change`, by object number, with the session's last two marked. */
  async function order(
    change: (doc: EngineDocument, square: AnnotationFacts) => Promise<unknown>
  ) {
    const before = await factsOf('other-a')
    const square = before.find((a) => a.subtype === 'Square')!
    return opened(await fixtureBytes('other-a'), async (doc) => {
      await change(doc, square)
      const after = (await doc.pageAnnotations(0)).annotations
      const written = new Set(before.map((a) => a.objectNumber))
      const label = (a: AnnotationFacts) =>
        a.objectNumber === square.objectNumber
          ? 'square'
          : written.has(a.objectNumber)
            ? a.objectNumber
            : a.subtype
      return {
        before: before.filter((a) => a.objectNumber !== square.objectNumber).map(label),
        after: after.map(label),
      }
    })
  }

  test('a save writes the mask before the file annotation it redraws', async () => {
    const run = await order(async (doc, square) => {
      const { box: page } = await doc.pageInfo(0)
      await doc.write({ update: [redraw(square)], annotations: session(page) })
    })
    // The file's untouched annotations as they were, then the mask, the redrawn square above
    // it, and the session's own after them.
    expect(run.after).toEqual([...run.before, 'Stamp', 'square', 'Square'])
  })

  test('a redaction writes the mask before the file annotation it redraws', async () => {
    const run = await order(async (doc, square) => {
      const { box: page } = await doc.pageInfo(0)
      await doc.redact({
        update: [redraw(square)],
        marks: [],
        annotations: session(page),
      })
    })
    expect(run.after).toEqual([...run.before, 'Stamp', 'square', 'Square'])
  })

  test('a redaction that removes the redrawn annotation still writes the mask', async () => {
    const run = await order(async (doc, square) => {
      const { box: page } = await doc.pageInfo(0)
      const area = box(square.rect!)
      await doc.redact({
        update: [redraw(square)],
        marks: [
          {
            page: 0,
            annotation: {
              id: 'mark',
              type: 'redact',
              page: 0,
              rect: area,
              opacity: 1,
            } as GlossAnnotation,
            appearance: fill(area, [0, 0, 0]),
            data: '{}',
          },
        ],
        annotations: session(page),
      })
    })
    expect(run.after).not.toContain('square')
    expect(run.after.slice(-2)).toEqual(['Stamp', 'Square'])
  })

  test('without a mask the order is as before: the redrawn annotation, then the session', async () => {
    const run = await order(async (doc, square) => {
      const { box: page } = await doc.pageInfo(0)
      await doc.write({ update: [redraw(square)], annotations: session(page).slice(1) })
    })
    expect(run.after).toEqual([...run.before, 'square', 'Square'])
  })
})

describe('in a redaction', () => {
  test('updates come after the removals and before the marks', async () => {
    const facts = await factsOf('other-a')
    const highlight = facts.find((a) => a.subtype === 'Highlight')!
    const underline = facts.find((a) => a.subtype === 'Underline')!
    const area = box(highlight.rect!)
    const mark = (id: string, rect: Rect) => ({
      page: 0,
      annotation: { id, type: 'redact', page: 0, rect, opacity: 1 } as GlossAnnotation,
      appearance: fill(rect, [0, 0, 0]),
      data: '{}',
    })
    // The highlight moves out of the mark's way; the underline moves under the other mark.
    const away = { x: 20, y: 20, width: 30, height: 10 }
    const under = { x: 400, y: 20, width: 60, height: 20 }
    await opened(await fixtureBytes('other-a'), async (doc) => {
      const result = await doc.redact({
        update: [
          {
            ref: { page: 0, objectNumber: highlight.objectNumber! },
            annotation: {
              ...glossOf(highlight),
              rect: away,
              quads: [],
            },
            appearance: fill(away),
          },
          {
            ref: { page: 0, objectNumber: underline.objectNumber! },
            annotation: {
              ...glossOf(underline),
              rect: under,
              quads: [],
            },
            appearance: fill(under),
          },
        ],
        marks: [mark('over-old-place', area), mark('over-new-place', under)],
      })
      expect(result.pages).toHaveLength(1)
      const after = (await doc.pageAnnotations(0)).annotations
      expect(after.some((a) => a.objectNumber === highlight.objectNumber)).toBe(true)
      expect(after.some((a) => a.objectNumber === underline.objectNumber)).toBe(false)
    })
  })

  test('an update of an annotation the call removes is refused', async () => {
    const square = (await factsOf('other-a')).find((a) => a.subtype === 'Square')!
    const ref = { page: 0, objectNumber: square.objectNumber! }
    await opened(await fixtureBytes('other-a'), async (doc) => {
      await expect(
        doc.redact({
          remove: [ref],
          update: [{ ref, annotation: { ...glossOf(square), id: 'gone' } }],
          marks: [],
        })
      ).rejects.toMatchObject({ code: 'write-failed', annotation: 'gone' })
    })
  })
})
