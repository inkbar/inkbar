// Which of a file's own annotations can be changed, on the files that imitate other programs:
// the lock state each annotation takes once the reads after `ready` have settled.
import { fixtureBytes, manifest, type FixtureName } from '@inkbar/fixtures'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { nodeAssets } from '../test-support/node-assets'

import { unsupportedBy } from './annotations/file-lock'
import { openDocument, type InkDocument, type OpenOptions } from './document'

import type * as EmbeddedFields from './annotations/embedded-fields'
import type { Annotation } from './annotations/types'

// The lift pass waits for as long as the test says, as on a reader that does not answer.
const lifting = vi.hoisted(() => ({ hang: false }))
vi.mock('./annotations/embedded-fields', async (importOriginal) => {
  const real = await importOriginal<typeof EmbeddedFields>()
  return {
    ...real,
    readLifted: (...args: Parameters<typeof real.readLifted>) =>
      lifting.hang ? new Promise<never>(() => undefined) : real.readLifted(...args),
  }
})

const opened: InkDocument[] = []
afterEach(() => {
  lifting.hang = false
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
  it('leaves every annotation of a file from a viewer that writes only what it needs editable', async () => {
    const { file } = await settledFileAnnotations('other-c')
    expect(file).toHaveLength(5)
    for (const a of file) {
      expect(a.locked, a.id).toBeUndefined()
      expect(a.lockReason, a.id).toBeUndefined()
      expect(a.deletable, a.id).toBeUndefined()
      expect(a.textLocked, a.id).toBeUndefined()
    }
  })

  it.each(['other-a', 'other-a-encrypted'] as const)(
    'leaves the ordinary annotations of a desktop editor’s file editable, on %s',
    async (name) => {
      const { doc, file } = await settledFileAnnotations(name)
      const locked = { reason: 'unsupported', deletable: true, textLocked: true }
      // Its Redact annotation, 'Private name', was adopted as a mark and left the list.
      expect(states(file)).toEqual({
        'Worth keeping': 'editable',
        'Check this figure': 'editable',
        'Remove these words': 'editable',
        'Spelling?': 'editable',
        'Please confirm the date': 'editable',
        'Confirmed for the third': 'editable',
        // Its /DA gives the border colour with RG, which the model does not hold.
        'Approved for the second draft': locked,
        'Move this line up': locked,
        'Typed straight onto the page': 'editable',
        'Box around the figure': 'editable',
        'Ring this': 'editable',
        'Points at the total': 'editable',
        'This area': 'editable',
        'Follow this path': 'editable',
        'Signed off': 'editable',
      })
      const rules = await rulesOf(doc)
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

  it('leaves a browser-based editor’s annotations editable, their /Rotate 0', async () => {
    const { doc, file } = await settledFileAnnotations('other-d')
    expect(file).toHaveLength(3)
    for (const a of file) expect(a.locked, a.id).toBeUndefined()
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

  /** What each fixture name in `other-locked` must give. */
  const EXPECTED: Record<
    string,
    { reason: string; deletable: boolean; textLocked: boolean; rule?: string }
  > = {
    'private-key': {
      reason: 'unsupported',
      deletable: true,
      textLocked: true,
      rule: 'key',
    },
    'rich-text': {
      reason: 'unsupported',
      deletable: true,
      textLocked: true,
      rule: 'rich-text',
    },
    measure: { reason: 'unsupported', deletable: true, textLocked: true, rule: 'key' },
    cloud: { reason: 'unsupported', deletable: true, textLocked: true, rule: 'key' },
    leader: { reason: 'unsupported', deletable: true, textLocked: true, rule: 'key' },
    intent: { reason: 'unsupported', deletable: true, textLocked: true, rule: 'intent' },
    'optional-content': {
      reason: 'unsupported',
      deletable: true,
      textLocked: true,
      rule: 'key',
    },
    'two-states': {
      reason: 'unsupported',
      deletable: true,
      textLocked: true,
      rule: 'appearance',
    },
    'read-only': { reason: 'author', deletable: false, textLocked: true },
    locked: { reason: 'author', deletable: false, textLocked: false },
    'locked-contents': { reason: 'author', deletable: true, textLocked: true },
    direct: { reason: 'inline', deletable: false, textLocked: true },
    'unknown-ending': {
      reason: 'unsupported',
      deletable: true,
      textLocked: true,
      rule: 'line-endings',
    },
    'beveled-border': {
      reason: 'unsupported',
      deletable: true,
      textLocked: true,
      rule: 'border',
    },
    'interior-differs': {
      reason: 'unsupported',
      deletable: true,
      textLocked: true,
      rule: 'line-fill',
    },
    'opacity-out-of-range': {
      reason: 'unsupported',
      deletable: true,
      textLocked: true,
      rule: 'opacity',
    },
    'wide-border': {
      reason: 'unsupported',
      deletable: true,
      textLocked: true,
      rule: 'border',
    },
    // Two reasons each: these prove nothing about a single rule.
    'polygon-cloud': { reason: 'unsupported', deletable: true, textLocked: true },
    'polyline-dimension': { reason: 'unsupported', deletable: true, textLocked: true },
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
        expect(a.locked, a.author).toBe(true)
        expect(
          {
            reason: a.lockReason,
            deletable: a.deletable === true,
            textLocked: a.textLocked === true,
          },
          a.author
        ).toEqual({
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
    expect(states().every((l) => l === undefined)).toBe(true)
    doc.history.undo()
    expect(doc.annotations.list.get().some((a) => a.source === 'session')).toBe(false)
    expect(states().every((l) => l === undefined)).toBe(true)
    doc.history.redo()
    expect(states().every((l) => l === undefined)).toBe(true)
  })

  it('gives a controlled host nothing for the lock states', async () => {
    const onChange = vi.fn()
    const { file } = await settledFileAnnotations('other-c', {
      annotations: { mode: 'controlled', initial: [], onChange },
    })
    expect(file.every((a) => a.locked === undefined)).toBe(true)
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
