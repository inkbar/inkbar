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

  it('leaves a browser viewer’s file editable but its highlights, drawn with Multiply', async () => {
    const { doc, file } = await settledFileAnnotations('other-c')
    expect(file).toHaveLength(5)
    expect(file.map((a) => [a.type, a.locked === true])).toEqual([
      ['highlight', true],
      ['highlight', true],
      ['ink', false],
      ['ink', false],
      ['freetext', false],
    ])
    for (const a of file.filter((a) => a.locked))
      expect({
        reason: a.lockReason,
        deletable: a.deletable,
        textLocked: a.textLocked,
      }).toEqual({ reason: 'unsupported', deletable: true, textLocked: undefined })
    for (const a of file.filter((a) => !a.locked)) {
      expect(a.lockReason, a.id).toBeUndefined()
      expect(a.deletable, a.id).toBeUndefined()
      expect(a.textLocked, a.id).toBeUndefined()
    }
    expect(Object.values(await rulesOf(doc))).toEqual([
      'blend',
      'blend',
      undefined,
      undefined,
      undefined,
    ])
  })

  it.each(['other-a', 'other-a-encrypted'] as const)(
    'leaves the ordinary annotations of a desktop editor’s file editable, on %s',
    async (name) => {
      const { doc, file } = await settledFileAnnotations(name)
      // Its Redact annotation, 'Private name', was adopted as a mark and left the list.
      expect(states(file)).toEqual({
        // Drawn with Multiply, which Inkbar does not draw with: its text may still change.
        'Worth keeping': drawing,
        'Check this figure': 'editable',
        'Remove these words': 'editable',
        'Spelling?': 'editable',
        'Please confirm the date': 'editable',
        'Confirmed for the third': 'editable',
        // Its /DA gives the border colour with RG, which the model does not hold.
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
      expect(rules['Worth keeping']).toBe('blend')
      expect(rules['Approved for the second draft']).toBe('default-appearance')
      expect(rules['Move this line up']).toBe('default-appearance')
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

  it('leaves a browser-based editor’s annotations editable, their /Rotate 0, but its highlight', async () => {
    const { doc, file } = await settledFileAnnotations('other-d')
    expect(file.map((a) => a.locked)).toEqual([true, undefined, undefined])
    const raw = await doc._reader.annotations(0)
    expect(raw.map((a) => a.written?.rotate)).toEqual([0, 0, 0])
    expect(Object.values(await rulesOf(doc))).toEqual(['blend', undefined, undefined])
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
        // The inks and the free text: the highlights stay locked.
        locked: doc.annotations.list
          .get()
          .some((a) => a.locked && a.type !== 'highlight'),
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
    // The highlights stay locked, the rest do not.
    const settled = [true, true, undefined, undefined, undefined]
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
    expect(file.map((a) => a.locked)).toEqual([
      true,
      true,
      undefined,
      undefined,
      undefined,
    ])
    expect(onChange).not.toHaveBeenCalled()
  })

  it('still refuses edits and deletion of an editable file annotation', async () => {
    const { doc, file } = await settledFileAnnotations('other-c')
    const ink = file.find((a) => a.type === 'ink')!
    expect(ink.locked).toBeUndefined()
    expect(
      doc.annotations.update(ink.id, { rect: { x: 0, y: 0, width: 5, height: 5 } })
    ).toBe(undefined)
    expect(doc.annotations.update(ink.id, { contents: 'New text' })).toBe(undefined)
    expect(doc.annotations.remove(ink.id)).toBe(false)
    expect(doc.annotations.get(ink.id)).toEqual(ink)
    expect(doc.changed.get()).toBe(false)
  })
})
