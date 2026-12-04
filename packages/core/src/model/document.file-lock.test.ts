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
