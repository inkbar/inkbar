// Which of a file's own annotations can be changed, on the files that imitate other programs:
// the lock state each annotation takes once the reads after `ready` have settled.
import { fixtureBytes, manifest, type FixtureName } from '@inkbar/fixtures'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { nodeAssets } from '../test-support/node-assets'

import { unsupportedBy } from './annotations/file-lock'
import { openDocument, type InkDocument, type OpenOptions } from './document'

import type * as EmbeddedFields from './annotations/embedded-fields'
import type { Annotation } from './annotations/types'

// The lift pass waits for as long as the test says, as on a reader that does not answer. The
// read of the late fields fails for the ids `failing` names, or as a whole.
const lifting = vi.hoisted(() => ({
  hang: false,
  failing: new Set<string>(),
  failAll: false,
}))
vi.mock('./annotations/embedded-fields', async (importOriginal) => {
  const real = await importOriginal<typeof EmbeddedFields>()
  return {
    ...real,
    readLifted: (...args: Parameters<typeof real.readLifted>) =>
      lifting.hang ? new Promise<never>(() => undefined) : real.readLifted(...args),
    readEmbeddedFields: (...args: Parameters<typeof real.readEmbeddedFields>) => {
      if (lifting.failAll) return Promise.reject(new Error('the pass failed'))
      const [annotations, targets, read, unread] = args
      return real.readEmbeddedFields(
        annotations,
        targets,
        (page, ref, rect) =>
          lifting.failing.has(`pdf:${page}:${ref.num}R`)
            ? Promise.reject(new Error('this read failed'))
            : read(page, ref, rect),
        unread
      )
    },
  }
})

const opened: InkDocument[] = []
afterEach(() => {
  lifting.hang = false
  lifting.failing.clear()
  lifting.failAll = false
  opened.splice(0).forEach((d) => d.destroy())
})

async function open(
  name: FixtureName,
  options: Partial<OpenOptions> = {}
): Promise<InkDocument> {
  const { password } = manifest[name]
  const doc = await openDocument(await fixtureBytes(name), {
    assets: nodeAssets(),
    ...(password ? { password } : {}),
    ...options,
  })
  opened.push(doc)
  await doc.ready
  return doc
}

/** The file's own annotations once the reads after `ready` have settled. */
async function settledFileAnnotations(
  name: FixtureName,
  options: Partial<OpenOptions> = {}
): Promise<{ doc: InkDocument; file: Annotation[] }> {
  const doc = await open(name, options)
  await doc._liftSettled
  return { doc, file: doc.annotations.list.get().filter((a) => a.source === 'pdf') }
}

/** Each file annotation's lock state, by its contents. */
const states = (file: readonly Annotation[]) =>
  Object.fromEntries(
    file.map((a) => [
      a.contents ?? a.id,
      a.locked
        ? {
            reason: a.lockReason,
            deletable: a.deletable === true,
            textLocked: a.textLocked === true,
          }
        : 'editable',
    ])
  )

/** The rule each file annotation of page 0 fails, by its contents, else its id. */
async function rulesOf(doc: InkDocument): Promise<Record<string, string | undefined>> {
  const raw = await doc._reader.annotations(0)
  return Object.fromEntries(
    raw
      .filter((a) => a.subtype !== 'Popup')
      .map((a) => [a.contents || a.id, unsupportedBy(a)])
  )
}

describe('which file annotations can be changed', () => {
  /** Locked for what a redraw would lose: its text may still change. */
  const drawing = { reason: 'unsupported', deletable: true, textLocked: false }
  /** Locked, its text too. */
  const whole = { reason: 'unsupported', deletable: true, textLocked: true }

  it('leaves every annotation of a file from a browser viewer editable, its Multiply highlights included', async () => {
    const { doc, file } = await settledFileAnnotations('other-c')
    expect(file).toHaveLength(5)
    for (const a of file) {
      expect(a.locked, a.id).toBeUndefined()
      expect(a.lockReason, a.id).toBeUndefined()
      expect(a.deletable, a.id).toBeUndefined()
      expect(a.textLocked, a.id).toBeUndefined()
    }
    const raw = await doc._reader.annotations(0)
    expect(
      raw.filter((a) => a.subtype === 'Highlight').map((a) => a.written?.appearanceBlend)
    ).toEqual([['Multiply'], ['Multiply']])
    expect(Object.values(await rulesOf(doc)).every((r) => r === undefined)).toBe(true)
  })

  it.each(['other-a', 'other-a-encrypted'] as const)(
    'leaves the ordinary annotations of a desktop editor’s file editable, on %s',
    async (name) => {
      const { doc, file } = await settledFileAnnotations(name)
      // Its Redact annotation, 'Private name', was adopted as a mark and left the list.
      expect(states(file)).toEqual({
        // Drawn with Multiply, as most programs draw a highlight.
        'Worth keeping': 'editable',
        'Check this figure': 'editable',
        'Remove these words': 'editable',
        'Spelling?': 'editable',
        'Please confirm the date': 'editable',
        'Confirmed for the third': 'editable',
        // Each free text's /DS writes the `font` shorthand with the family before the size
        // (`font: Helvetica,sans-serif 12.0pt`), which is read. The first two give the border
        // colour with RG in /DA, which the model does not hold.
        'Approved for the second draft': whole,
        'Move this line up': whole,
        'Typed straight onto the page': 'editable',
        'Box around the figure': 'editable',
        'Ring this': 'editable',
        'Points at the total': 'editable',
        'This area': 'editable',
        'Follow this path': 'editable',
        'Signed off': 'editable',
      })
      const rules = await rulesOf(doc)
      expect(rules['Worth keeping']).toBe(undefined)
      expect(rules['Approved for the second draft']).toBe('default-appearance')
      expect(rules['Move this line up']).toBe('default-appearance')
      expect(rules['Typed straight onto the page']).toBe(undefined)
    }
  )

  it('locks every annotation of a file whose writer adds private keys', async () => {
    const { doc, file } = await settledFileAnnotations('other-b')
    // Its Redact annotation was adopted as a mark.
    expect(file).toHaveLength(12)
    for (const a of file)
      expect(a, a.id).toMatchObject({
        locked: true,
        lockReason: 'unsupported',
        deletable: true,
        textLocked: true,
      })
    const rules = await rulesOf(doc)
    for (const [contents, rule] of Object.entries(rules))
      expect(rule, contents).toBe('key')
  })

  it('leaves a browser-based editor’s annotations editable, their /Rotate 0', async () => {
    const { doc, file } = await settledFileAnnotations('other-d')
    expect(file.map((a) => a.locked)).toEqual([undefined, undefined, undefined])
    const raw = await doc._reader.annotations(0)
    expect(raw.map((a) => a.written?.rotate)).toEqual([0, 0, 0])
    expect(Object.values(await rulesOf(doc))).toEqual([undefined, undefined, undefined])
  })

  it('leaves another program’s replies editable, the hidden state reply included', async () => {
    const { file } = await settledFileAnnotations('other-replies')
    expect(states(file)).toEqual({
      'Can this paragraph be shorter?': 'editable',
      'Yes, by half.': 'editable',
      'Accepted set by Second reviewer': 'editable',
    })
  })

  it('keeps a free text locked when its late fields could not be read, and the rest as they are', async () => {
    lifting.failing.add('pdf:0:34R')
    const { file } = await settledFileAnnotations('other-a')
    const states = new Map(file.map((a) => [a.id, a]))
    expect(states.get('pdf:0:34R')).toMatchObject({
      locked: true,
      lockReason: 'unsupported',
      deletable: true,
      textLocked: true,
    })
    // The notes, the other targets of the read, and the rest are read and editable.
    for (const id of ['pdf:0:22R', 'pdf:0:25R', 'pdf:0:37R'])
      expect(states.get(id)?.locked, id).toBeUndefined()
  })

  it("does not read a free text back from Inkbar's data when its late fields could not be read", async () => {
    const doc = await open('other-a')
    await doc._liftSettled
    const text = doc.annotations.get('pdf:0:34R')!
    if (text.type !== 'freetext') throw new Error('not a free text')
    doc.annotations.update(text.id, {
      defaultStyle: { ...text.defaultStyle, fontFamily: 'Georgia' },
    })
    const bytes = await doc.save()
    const read = async () => {
      const back = await openDocument(bytes.slice(), { assets: nodeAssets() })
      opened.push(back)
      await back.ready
      await back._liftSettled
      return back.annotations.get('pdf:0:34R')!
    }
    expect(await read()).toMatchObject({ defaultStyle: { fontFamily: 'Georgia' } })
    lifting.failing.add('pdf:0:34R')
    const back = await read()
    // Nothing to compare its font, inset and callout with: as the import read it, and locked.
    expect(back).toMatchObject({ locked: true, lockReason: 'unsupported' })
    expect(back.type === 'freetext' && back.defaultStyle.fontFamily).not.toBe('Georgia')
  })

  it('keeps every target of the late read locked when the whole read fails, but a reply', async () => {
    lifting.failAll = true
    const { file } = await settledFileAnnotations('other-a')
    const states = new Map(file.map((a) => [a.id, a]))
    expect(states.get('pdf:0:34R')).toMatchObject({ locked: true, textLocked: true })
    // A note whose icon was not read: locked, its text may change.
    expect(states.get('pdf:0:22R')).toMatchObject({
      locked: true,
      lockReason: 'unsupported',
    })
    expect(states.get('pdf:0:22R')?.textLocked).toBeUndefined()
    // A reply is never redrawn: its icon does not matter.
    expect(states.get('pdf:0:25R')?.locked).toBeUndefined()
    // Not a target: as before.
    expect(states.get('pdf:0:37R')?.locked).toBeUndefined()
  })

  /** What each fixture name in `other-locked` must give. */
  const EXPECTED: Record<
    string,
    {
      locked: boolean
      reason: string
      deletable: boolean
      textLocked: boolean
      rule?: string
    }
  > = {
    'private-key': { ...whole, locked: true, rule: 'key' },
    'rich-text': { ...whole, locked: true, rule: 'rich-text' },
    measure: { ...drawing, locked: true, rule: 'feature' },
    cloud: { ...drawing, locked: true, rule: 'feature' },
    // /Cap repeats the text as a caption: the text is locked too.
    leader: { ...whole, locked: true, rule: 'key' },
    intent: { ...drawing, locked: true, rule: 'intent' },
    'optional-content': { ...drawing, locked: true, rule: 'feature' },
    'two-states': { ...drawing, locked: true, rule: 'appearance' },
    'read-only': { locked: true, reason: 'author', deletable: false, textLocked: true },
    locked: { locked: true, reason: 'author', deletable: false, textLocked: false },
    // Only its text is locked.
    'locked-contents': {
      locked: false,
      reason: 'author',
      deletable: true,
      textLocked: true,
    },
    direct: { locked: true, reason: 'inline', deletable: false, textLocked: true },
    'unknown-ending': { ...drawing, locked: true, rule: 'line-endings' },
    'beveled-border': { ...drawing, locked: true, rule: 'border' },
    'interior-differs': { ...drawing, locked: true, rule: 'line-fill' },
    'opacity-out-of-range': { ...drawing, locked: true, rule: 'opacity' },
    'wide-border': { ...drawing, locked: true, rule: 'border' },
    // Two reasons each: these prove nothing about a single rule.
    'polygon-cloud': { ...drawing, locked: true },
    'polyline-dimension': { ...drawing, locked: true },
  }

  it.each(['other-locked', 'other-locked-encrypted'] as const)(
    'gives each annotation of %s the reason its name says',
    async (name) => {
      const { doc, file } = await settledFileAnnotations(name)
      const names = manifest[name].lockReasons!
      expect(Object.keys(EXPECTED)).toEqual(names)
      expect(file.map((a) => a.author)).toEqual(names)
      const rules = new Map(
        (await doc._reader.annotations(0)).map((a) => [a.author, unsupportedBy(a)])
      )
      for (const a of file) {
        const want = EXPECTED[a.author!]!
        expect(
          {
            locked: a.locked === true,
            reason: a.lockReason,
            // Every unlocked annotation may be deleted.
            deletable: a.locked ? a.deletable === true : true,
            textLocked: a.textLocked === true,
          },
          a.author
        ).toEqual({
          locked: want.locked,
          reason: want.reason,
          deletable: want.deletable,
          textLocked: want.textLocked,
        })
        if (want.rule) expect(rules.get(a.author), a.author).toBe(want.rule)
      }
    }
  )

  it('keeps every file annotation locked, none deletable, when the host says so', async () => {
    const { file } = await settledFileAnnotations('other-c', {
      fileAnnotations: 'locked',
    })
    expect(file).toHaveLength(5)
    for (const a of file)
      expect(a, a.id).toMatchObject({
        locked: true,
        lockReason: 'host',
        textLocked: true,
      })
    for (const a of file) expect(a.deletable).toBeUndefined()
  })

  it('keeps every file annotation locked until the reads after ready have settled', async () => {
    lifting.hang = true
    const doc = await open('other-c')
    const file = doc.annotations.list.get().filter((a) => a.source === 'pdf')
    expect(file).toHaveLength(5)
    for (const a of file) {
      expect(a.locked).toBe(true)
      expect(a.lockReason).toBeUndefined()
      expect(a.deletable).toBeUndefined()
    }
  })

  it('takes the lock states in one replace change with reason file, after the late fields', async () => {
    const doc = await open('other-c')
    const changes: { reason: string | undefined; locked: boolean }[] = []
    doc.annotations.on('change', (c) =>
      changes.push({
        reason: c.kind === 'replace' ? c.reason : undefined,
        locked: doc.annotations.list.get().some((a) => a.locked),
      })
    )
    await doc._liftSettled
    expect(changes).toEqual([
      { reason: 'embedded', locked: true },
      { reason: 'file', locked: false },
    ])
  })

  it('keeps the lock states through undo and redo of an edit made before they arrived', async () => {
    lifting.hang = false
    const doc = await open('other-c')
    doc.annotations.add({
      type: 'square',
      page: 0,
      rect: { x: 10, y: 10, width: 20, height: 20 },
    })
    await doc._liftSettled
    const states = () =>
      doc.annotations.list
        .get()
        .filter((a) => a.source === 'pdf')
        .map((a) => a.locked)
    const settled = [undefined, undefined, undefined, undefined, undefined]
    expect(states()).toEqual(settled)
    doc.history.undo()
    expect(doc.annotations.list.get().some((a) => a.source === 'session')).toBe(false)
    expect(states()).toEqual(settled)
    doc.history.redo()
    expect(states()).toEqual(settled)
  })

  it('gives a controlled host nothing for the lock states', async () => {
    const onChange = vi.fn()
    const { file } = await settledFileAnnotations('other-c', {
      annotations: { mode: 'controlled', initial: [], onChange },
    })
    expect(file.every((a) => a.locked === undefined)).toBe(true)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('lets an editable file annotation be edited and deleted in the list', async () => {
    const { doc, file } = await settledFileAnnotations('other-c')
    const ink = file.find((a) => a.type === 'ink')!
    expect(ink.locked).toBeUndefined()
    const rect = { x: 0, y: 0, width: 5, height: 5 }
    expect(doc.annotations.update(ink.id, { rect })).toMatchObject({ rect })
    expect(doc.annotations.update(ink.id, { contents: 'New text' })).toMatchObject({
      contents: 'New text',
    })
    expect(doc.changed.get()).toBe(true)
    expect(doc.annotations.remove(ink.id)).toBe(true)
    expect(doc.annotations.get(ink.id)).toBeUndefined()
  })

  it('refuses edits and deletion of each author-locked annotation as its flags say', async () => {
    const { doc, file } = await settledFileAnnotations('other-locked')
    const named = (author: string) => file.find((a) => a.author === author)!
    const rect = { x: 0, y: 0, width: 5, height: 5 }
    const readOnly = named('read-only')
    expect(doc.annotations.update(readOnly.id, { rect })).toBeUndefined()
    expect(doc.annotations.update(readOnly.id, { contents: 'x' })).toBeUndefined()
    expect(doc.annotations.remove(readOnly.id)).toBe(false)
    const locked = named('locked')
    expect(doc.annotations.update(locked.id, { rect })).toBeUndefined()
    expect(doc.annotations.remove(locked.id)).toBe(false)
    expect(doc.annotations.update(locked.id, { contents: 'x' })?.contents).toBe('x')
    const lockedContents = named('locked-contents')
    expect(doc.annotations.update(lockedContents.id, { contents: 'x' })).toBeUndefined()
    expect(doc.annotations.update(lockedContents.id, { rect })).toMatchObject({ rect })
    expect(doc.annotations.remove(lockedContents.id)).toBe(true)
    // Locked for what a redraw would lose: deletable, never moved.
    const measure = named('measure')
    expect(doc.annotations.update(measure.id, { rect })).toBeUndefined()
    expect(doc.annotations.remove(measure.id)).toBe(true)
  })
})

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

/** A stream object's body. */
const stream = (dict: string, content: string) =>
  `<< ${dict} /Length ${content.length} >>\nstream\n${content}\nendstream`

/** A box as `/Rect` writes it: left, bottom, right, top. */
type Box = readonly [number, number, number, number]

/** An appearance stream over `[l b r t]` that fills it with `fill`. */
const look = ([l, b, r, t]: Box, fill = '1 0 0 rg') =>
  stream(
    `/Type /XObject /Subtype /Form /BBox [${l} ${b} ${r} ${t}]`,
    `${fill} ${l} ${b} ${r - l} ${t - b} re f`
  )

/**
 * A page turned by `rotate` holding, in order: a note with `noteFlags`, a square, a highlight and
 * a line (each printable, none NoRotate), and a free text, each with an appearance of its own.
 */
function turnedPage(rotate: number, noteFlags: number): Uint8Array {
  const note: Box = [100, 600, 120, 620]
  const square: Box = [100, 400, 200, 460]
  const mark: Box = [100, 300, 200, 320]
  const line: Box = [100, 200, 200, 240]
  const text: Box = [300, 600, 450, 640]
  const quads = `${mark[0]} ${mark[3]} ${mark[2]} ${mark[3]} ${mark[0]} ${mark[1]} ${mark[2]} ${mark[1]}`
  return pdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Rotate ${rotate} /Annots [4 0 R 6 0 R 8 0 R 10 0 R 12 0 R] >>`,
    `<< /Type /Annot /Subtype /Text /Rect [${note.join(' ')}] /F ${noteFlags} /C [1 1 0] /Name /Comment /Contents (A note) /AP << /N 5 0 R >> >>`,
    look(note, '1 1 0 rg'),
    `<< /Type /Annot /Subtype /Square /Rect [${square.join(' ')}] /F 4 /C [1 0 0] /BS << /W 1 >> /Contents (A square) /AP << /N 7 0 R >> >>`,
    look(square),
    `<< /Type /Annot /Subtype /Highlight /Rect [${mark.join(' ')}] /F 4 /C [1 1 0] /QuadPoints [${quads}] /Contents (A highlight) /AP << /N 9 0 R >> >>`,
    look(mark, '1 1 0 rg'),
    `<< /Type /Annot /Subtype /Line /Rect [${line.join(' ')}] /F 4 /C [1 0 0] /L [${line[0]} ${line[1]} ${line[2]} ${line[3]}] /BS << /W 1 >> /Contents (A line) /AP << /N 11 0 R >> >>`,
    look(line),
    `<< /Type /Annot /Subtype /FreeText /Rect [${text.join(' ')}] /F 4 /DA (/Helv 12 Tf 0 0 0 rg) /Contents (Some words) /AP << /N 13 0 R >> >>`,
    stream(
      `/Type /XObject /Subtype /Form /BBox [${text.join(' ')}] /Resources << /Font << /Helv << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >>`,
      `BT /Helv 12 Tf 0 0 0 rg ${text[0] + 2} ${text[3] - 14} Td (Some words) Tj ET`
    ),
  ])
}

describe('a file annotation on a turned page', () => {
  /** The lock states of a hand-built file, by contents, once the reads after `ready` settled. */
  async function lockStates(bytes: Uint8Array) {
    const doc = await openDocument(bytes, { assets: nodeAssets() })
    opened.push(doc)
    await doc.ready
    await doc._liftSettled
    return {
      doc,
      states: states(doc.annotations.list.get().filter((a) => a.source === 'pdf')),
    }
  }
  const drawing = { reason: 'unsupported', deletable: true, textLocked: false }
  const whole = { reason: 'unsupported', deletable: true, textLocked: true }

  it('keeps a NoRotate note and a free text locked, and leaves the rest editable', async () => {
    const { doc, states: turned } = await lockStates(turnedPage(90, 4 | 16))
    expect(doc.pages[0]!.rotate).toBe(90)
    expect(turned).toEqual({
      'A note': drawing,
      'A square': 'editable',
      'A highlight': 'editable',
      'A line': 'editable',
      'Some words': whole,
    })
    const raw = await doc._reader.annotations(0)
    expect(
      raw.map((a) => unsupportedBy(a, { pageRotate: doc.pages[0]!.rotate }))
    ).toEqual(['no-rotate', undefined, undefined, undefined, 'rotated-free-text'])
    // Still deletable.
    const note = doc.annotations.list.get().find((a) => a.contents === 'A note')!
    expect(doc.annotations.remove(note.id)).toBe(true)
  })

  it('leaves the note editable without NoRotate', async () => {
    const { states: turned } = await lockStates(turnedPage(90, 4))
    expect(turned['A note']).toBe('editable')
  })

  it('leaves the same NoRotate note and free text editable on an upright page', async () => {
    const { states: upright } = await lockStates(turnedPage(0, 4 | 16))
    expect(upright).toEqual({
      'A note': 'editable',
      'A square': 'editable',
      'A highlight': 'editable',
      'A line': 'editable',
      'Some words': 'editable',
    })
  })
})

describe('a file annotation judged by what its appearance draws', () => {
  const whole = { reason: 'unsupported', deletable: true, textLocked: true }
  const drawing = { reason: 'unsupported', deletable: true, textLocked: false }
  const HELVETICA = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'

  /** A one-page file holding `annots`, each an annotation's dictionary and its appearance. */
  const page = (annots: readonly (readonly [string, string])[], rest: string[] = []) => {
    const refs = annots.map((_, i) => `${4 + i * 2} 0 R`).join(' ')
    return pdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [${refs}] >>`,
      ...annots.flatMap(([dict, appearance], i) => [
        dict.replace('AP_N', `${5 + i * 2} 0 R`),
        appearance,
      ]),
      ...rest,
    ])
  }

  /** The states, and the rule each fails, of a hand-built file's annotations, by contents. */
  async function judged(bytes: Uint8Array) {
    const doc = await openDocument(bytes, { assets: nodeAssets() })
    opened.push(doc)
    await doc.ready
    await doc._liftSettled
    const file = doc.annotations.list.get().filter((a) => a.source === 'pdf')
    return { doc, file, states: states(file), rules: await rulesOf(doc) }
  }

  const box: Box = [300, 600, 450, 640]
  /**
   * A bordered free text, its words red and its `/DA` naming no border colour, whose appearance
   * strokes `strokes` and shows its words in `font`.
   */
  const freeText = (contents: string, strokes: string, font = HELVETICA) =>
    [
      `<< /Type /Annot /Subtype /FreeText /Rect [${box.join(' ')}] /F 4 /BS << /W 1 >> /DA (/Helv 12 Tf 1 0 0 rg) /Contents (${contents}) /AP << /N AP_N >> >>`,
      stream(
        `/Type /XObject /Subtype /Form /BBox [${box.join(' ')}] /Resources << /Font << /Helv ${font} >> >>`,
        `${strokes} BT /Helv 12 Tf 1 0 0 rg ${box[0] + 3} ${box[3] - 14} Td (${contents}) Tj ET`
      ),
    ] as const
  const border = (colour: string) =>
    `${colour} RG ${box[0] + 0.5} ${box[1] + 0.5} ${box[2] - box[0] - 1} ${box[3] - box[1] - 1} re S`

  it('opens a bordered text box editable when its appearance strokes in one colour, and keeps that colour', async () => {
    const {
      doc,
      file,
      states: read,
    } = await judged(page([freeText('Blue border', border('0 0.2 0.8'))]))
    expect(read).toEqual({ 'Blue border': 'editable' })
    expect(file[0]).toMatchObject({
      type: 'freetext',
      width: 1,
      borderColor: '#0033CC',
      defaultStyle: { color: '#FF0000' },
    })
    // Redrawn with other words, the saved appearance still strokes in the file's blue, and the
    // annotation comes back from Inkbar's own data with it.
    doc.annotations.update(file[0]!.id, { contents: 'Other words' })
    const back = await judged(await doc.save())
    expect(back.states).toEqual({ 'Other words': 'editable' })
    expect(back.file[0]).toMatchObject({
      borderColor: '#0033CC',
      defaultStyle: { color: '#FF0000' },
    })
    const [raw] = await back.doc._reader.annotations(0)
    expect(raw!.written?.savedData).toBe(true)
    expect(raw!.written?.appearanceStroke).toEqual({ color: [0, 0.2, 0.8], rect: true })
  })

  it('keeps a bordered text box locked when its appearance strokes in two colours, or strokes nothing', async () => {
    const two = await judged(
      page([
        freeText(
          'Two colours',
          `${border('0 0.2 0.8')} 0 0.6 0 RG 310 605 m 440 605 l S`
        ),
      ])
    )
    expect(two.states).toEqual({ 'Two colours': whole })
    expect(two.rules).toEqual({ 'Two colours': 'border-colour' })
    expect(two.file[0]).not.toHaveProperty('borderColor')
    const none = await judged(page([freeText('No stroke', '')]))
    expect(none.states).toEqual({ 'No stroke': whole })
    expect(none.rules).toEqual({ 'No stroke': 'border-colour' })
  })

  it('keeps a bordered text box locked when the one colour its appearance strokes in is not a rectangle’s', async () => {
    const [l, b, r, t] = box
    // The border as a filled frame: the box filled in blue, then its inside in white.
    const frame = `0 0.2 0.8 rg ${l} ${b} ${r - l} ${t - b} re f 1 1 1 rg ${l + 1} ${b + 1} ${r - l - 2} ${t - b - 2} re f`
    const cases = [
      // A green rule under the words, the only stroke.
      ['Underline only', `0 0.6 0 RG ${l + 3} ${t - 16} m ${l + 60} ${t - 16} l S`],
      ['Strike only', `0 0.6 0 RG ${l + 3} ${t - 10} m ${l + 60} ${t - 10} l S`],
      [
        'Frame and underline',
        `${frame} 0 0.6 0 RG ${l + 3} ${t - 16} m ${l + 60} ${t - 16} l S`,
      ],
      // A callout's leader in another colour than the frame.
      [
        'Frame and leader',
        `${frame} 0 0 1 RG ${l - 40} ${b - 30} m ${l - 10} ${b + 20} l ${l} ${b + 20} l S`,
      ],
      // Four sides, not closed: no rectangle.
      [
        'Open sides',
        `0 0.2 0.8 RG ${l + 0.5} ${b + 0.5} m ${r - 0.5} ${b + 0.5} l ${r - 0.5} ${t - 0.5} l ${l + 0.5} ${t - 0.5} l S`,
      ],
    ] as const
    for (const [contents, strokes] of cases) {
      const {
        states: read,
        rules,
        file,
        doc,
      } = await judged(page([freeText(contents, strokes)]))
      expect(read, contents).toEqual({ [contents]: whole })
      expect(rules, contents).toEqual({ [contents]: 'border-colour' })
      expect(file[0], contents).not.toHaveProperty('borderColor')
      const [raw] = await doc._reader.annotations(0)
      expect(raw!.written?.appearanceStroke, contents).not.toHaveProperty('rect')
      expect(raw!.written?.appearanceStroke, contents).not.toHaveProperty('mixed')
    }
  })

  it('keeps a black-worded text box locked when its appearance strokes in a colour that is not its border’s and not black', async () => {
    const [l, b] = box
    /** The same box with black words, whose `/DA` a reader strokes the border in black by. */
    const blackText = (contents: string, strokes: string) => {
      const [dict, appearance] = freeText(contents, strokes)
      return [
        dict.replace('1 0 0 rg', '0 g'),
        appearance.replace('1 0 0 rg', '0 g'),
      ] as const
    }
    const leader = (colour: string) =>
      `${colour} RG ${l - 40} ${b - 30} m ${l - 10} ${b + 20} l ${l} ${b + 20} l S`
    // A callout drawn leader first, then the border, both in red: as Inkbar saves one. Read
    // without Inkbar's data, the red is not known to be the border's, and a redraw in the
    // words' black would change both.
    const red = await judged(
      page([blackText('Red leader first', `${leader('1 0 0')} ${border('1 0 0')}`)])
    )
    expect(red.states).toEqual({ 'Red leader first': whole })
    expect(red.rules).toEqual({ 'Red leader first': 'border-colour' })
    expect(red.file[0]).not.toHaveProperty('borderColor')
    // Leader and border in two colours.
    const two = await judged(
      page([blackText('Two colours', `${leader('0 0 0')} ${border('1 0 0')}`)])
    )
    expect(two.rules).toEqual({ 'Two colours': 'border-colour' })

    // All in black, the border a reader draws by default: editable, as is one that strokes
    // nothing, and one whose first stroke is its red border.
    for (const [contents, strokes, borderColor] of [
      ['Black leader first', `${leader('0 G')} ${border('0 G')}`, undefined],
      ['No stroke', '', undefined],
      ['Red border', border('1 0 0'), '#FF0000'],
      // Black in CMYK, which the model cannot hold and black draws.
      ['CMYK black border', border('0 0 0 1').replace(' RG ', ' K '), undefined],
    ] as const) {
      const read = await judged(
        page([blackText(contents, strokes.replaceAll('0 G RG', '0 G'))])
      )
      expect(read.states, contents).toEqual({ [contents]: 'editable' })
      expect(
        read.file[0]?.type === 'freetext' && read.file[0].borderColor,
        contents
      ).toBe(borderColor ?? undefined)
    }
  })

  it('keeps a text box with no border locked when its appearance draws one', async () => {
    const borderless = (contents: string, strokes: string) => {
      const [dict, appearance] = freeText(contents, strokes)
      return [dict.replace('/BS << /W 1 >>', '/BS << /W 0 >>'), appearance] as const
    }
    const drawn = await judged(page([borderless('Drawn border', border('0 0.2 0.8'))]))
    expect(drawn.states).toEqual({ 'Drawn border': whole })
    expect(drawn.rules).toEqual({ 'Drawn border': 'border-colour' })
    expect(drawn.file[0]).toMatchObject({ type: 'freetext', width: 0 })
    // Nothing stroked, or only a line under the words: no border to lose.
    const [l, , , t] = box
    for (const [contents, strokes] of [
      ['No stroke', ''],
      ['Underlined', `0 0.6 0 RG ${l + 3} ${t - 16} m ${l + 60} ${t - 16} l S`],
    ] as const) {
      const read = await judged(page([borderless(contents, strokes)]))
      expect(read.states, contents).toEqual({ [contents]: 'editable' })
    }
  })

  it('keeps a text box locked when its appearance shows its words in another face, a subset or an embedded font', async () => {
    const stroke = border('0 0.2 0.8')
    const named = (base: string) => `<< /Type /Font /Subtype /Type1 /BaseFont /${base} >>`
    const cases = [
      ['Bold face', named('Helvetica-Bold')],
      ['Another family', named('Times-Roman')],
      ['A subset', named('ABCDEF+Helvetica')],
      ['Not a standard face', named('Calibri')],
      // The name /DA gives the font, which is no /BaseFont of a standard face.
      ['A resource name', named('Helv')],
      [
        'Embedded',
        '<< /Type /Font /Subtype /TrueType /BaseFont /Helvetica /FontDescriptor << /Type /FontDescriptor /FontName /Helvetica /FontFile2 6 0 R >> >>',
      ],
    ] as const
    for (const [contents, font] of cases) {
      const { states: read, rules } = await judged(
        page([freeText(contents, stroke, font)], [stream('/Length1 4', 'abcd')])
      )
      expect(read, contents).toEqual({ [contents]: whole })
      expect(rules, contents).toEqual({ [contents]: 'font' })
    }
    // The face /DA names, not embedded.
    const same = await judged(page([freeText('Same face', stroke)]))
    expect(same.states).toEqual({ 'Same face': 'editable' })
  })

  const shape: Box = [100, 400, 200, 460]
  /** An annotation over `shape` whose appearance paints one form, drawn with `resources`. */
  const formed = (subtype: string, contents: string, resources: string, extra = '') =>
    [
      [
        `<< /Type /Annot /Subtype /${subtype} /Rect [${shape.join(' ')}] /F 4 /C [1 0 0] ${extra} /Contents (${contents}) /AP << /N AP_N >> >>`,
        stream(
          `/Type /XObject /Subtype /Form /BBox [${shape.join(' ')}] /Resources << /XObject << /Fm0 6 0 R >> >>`,
          '/Fm0 Do'
        ),
      ] as const,
      stream(
        `/Type /XObject /Subtype /Form /BBox [${shape.join(' ')}] /Resources << ${resources} >>`,
        `/GS0 gs 1 0 0 rg ${shape[0]} ${shape[1]} 100 60 re f`
      ),
    ] as const
  const quads = `/QuadPoints [${shape[0]} ${shape[3]} ${shape[2]} ${shape[3]} ${shape[0]} ${shape[1]} ${shape[2]} ${shape[1]}]`
  const gs = (entries: string) =>
    `/ExtGState << /GS0 << /Type /ExtGState ${entries} >> >>`

  it.each([
    ['an opacity /CA does not state', gs('/ca 0.5'), 'alpha'],
    ['a blend mode Inkbar does not draw with', gs('/BM /Darken'), 'blend'],
    ['Multiply, on a type Inkbar does not multiply', gs('/BM /Multiply'), 'blend'],
  ] as const)(
    'keeps a square locked when a form its appearance paints sets %s',
    async (_, resources, rule) => {
      const [annot, form] = formed('Square', 'A square', resources, '/BS << /W 1 >>')
      const { states: read, rules } = await judged(page([annot], [form]))
      expect(read).toEqual({ 'A square': drawing })
      expect(rules).toEqual({ 'A square': rule })
    }
  )

  it('leaves a square and text markup editable when the form they paint sets nothing Inkbar cannot draw', async () => {
    for (const [subtype, extra] of [
      ['Square', '/BS << /W 1 >>'],
      ['Underline', quads],
      ['Highlight', quads],
    ] as const) {
      const [annot, form] = formed(subtype, 'Plain form', '', extra)
      const { states: read, doc } = await judged(page([annot], [form]))
      expect(read, subtype).toEqual({ 'Plain form': 'editable' })
      const [raw] = await doc._reader.annotations(0)
      expect(raw!.written?.appearanceForms, subtype).toBe(true)
    }
    // The opacity /CA states, set inside the form.
    const [annot, form] = formed(
      'Underline',
      'Faint',
      gs('/ca 0.4 /CA 0.4'),
      `${quads} /CA 0.4`
    )
    expect((await judged(page([annot], [form]))).states).toEqual({ Faint: 'editable' })
  })

  it('keeps an annotation locked, its text too, when its appearance could not be followed to its end', async () => {
    // A soft mask draws what the facts do not give.
    const [annot, form] = formed(
      'Square',
      'Masked',
      gs('/SMask << /Type /Mask /S /Alpha /G 6 0 R >>'),
      '/BS << /W 1 >>'
    )
    const { states: read, rules, doc } = await judged(page([annot], [form]))
    const [raw] = await doc._reader.annotations(0)
    expect(raw!.written?.truncated).toBe(true)
    expect(read).toEqual({ Masked: whole })
    expect(rules).toEqual({ Masked: 'cut' })
  })
})
