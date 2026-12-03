// Editing and deleting the file's own annotations, as the document sees it: `changed`, the ids
// core would draw in place of the engine, and undo putting it all back.
import { fixtureBytes, manifest, type FixtureName } from '@inkbar/fixtures'
import { afterEach, describe, expect, it } from 'vitest'

import { nodeAssets } from '../test-support/node-assets'

import { edited } from './annotations/file-edits'
import { openDocument, type InkDocument } from './document'

import type { Annotation } from './annotations/types'

const opened: InkDocument[] = []
afterEach(() => {
  opened.splice(0).forEach((d) => d.destroy())
})

/** `name` opened, with the reads after `ready` settled. */
async function settled(name: FixtureName): Promise<InkDocument> {
  const { password } = manifest[name]
  const doc = await openDocument(await fixtureBytes(name), {
    assets: nodeAssets(),
    ...(password ? { password } : {}),
  })
  opened.push(doc)
  await doc.ready
  await doc._liftSettled
  return doc
}

/** Whether each of the file's annotations in the list differs from the file's copy. */
const anyEdited = (doc: InkDocument) =>
  doc.annotations.list
    .get()
    .some(
      (a) => a.source === 'pdf' && edited(doc.annotations._fileOriginal(a.id) ?? a, a)
    )

describe('editing a file annotation', () => {
  it('is a change until undone, and core draws it only while its drawing differs', async () => {
    const doc = await settled('other-c')
    const ink = doc.annotations.list
      .get()
      .find((a) => a.type === 'ink' && a.source === 'pdf')!
    expect(ink.locked).toBeUndefined()
    expect(doc.annotations._fileOriginal(ink.id)).toBe(ink)
    expect(doc.changed.get()).toBe(false)
    expect(doc._redrawn.get()).toEqual(new Set())

    const rect = { ...ink.rect, x: ink.rect.x + 20 }
    expect(doc.annotations.update(ink.id, { rect })).toMatchObject({ rect })
    expect(doc.changed.get()).toBe(true)
    expect(doc._redrawn.get()).toEqual(new Set([ink.id]))

    doc.history.undo()
    expect(doc.annotations.get(ink.id)).toEqual(ink)
    expect(anyEdited(doc)).toBe(false)
    expect(doc._redrawn.get()).toEqual(new Set())
    expect(doc.changed.get()).toBe(false)

    doc.history.redo()
    expect(doc.changed.get()).toBe(true)
    expect(doc._redrawn.get()).toEqual(new Set([ink.id]))
  })

  it('put back by hand is no change, and nothing is drawn by core', async () => {
    const doc = await settled('other-c')
    const ink = doc.annotations.list
      .get()
      .find((a) => a.type === 'ink' && a.source === 'pdf')!
    doc.annotations.update(ink.id, { color: '#123456' })
    expect(doc.changed.get()).toBe(true)
    doc.annotations.update(ink.id, { color: ink.color })
    expect(doc.annotations.get(ink.id)!.modifiedAt).not.toBe(ink.modifiedAt)
    expect(anyEdited(doc)).toBe(false)
    expect(doc._redrawn.get()).toEqual(new Set())
    expect(doc.changed.get()).toBe(false)
  })

  it('of its text alone is a change that core does not draw', async () => {
    const doc = await settled('other-c')
    const ink = doc.annotations.list
      .get()
      .find((a) => a.type === 'ink' && a.source === 'pdf')!
    doc.annotations.update(ink.id, { contents: 'A new comment' })
    expect(doc.changed.get()).toBe(true)
    expect(doc._redrawn.get()).toEqual(new Set())
    doc.history.undo()
    expect(doc.changed.get()).toBe(false)
  })
})

describe('deleting a file annotation', () => {
  it('takes its replies, is a change, and one undo restores the thread exactly', async () => {
    const doc = await settled('other-replies')
    const list = doc.annotations.list.get()
    const root = list.find((a) => a.source === 'pdf' && a.inReplyTo === undefined)!
    const mine = doc.annotations.add({
      type: 'text',
      page: root.page,
      rect: root.rect,
      contents: 'One of mine',
      inReplyTo: root.id,
    })
    const before = doc.annotations.list.get()
    const changedBefore = doc.changed.get()
    expect(doc.annotations.remove(root.id)).toBe(true)
    const removed = new Set(
      before.filter((a: Annotation) => a.source === 'pdf').map((a) => a.id)
    )
    expect(doc.annotations._fileRemoved.get()).toEqual(removed)
    expect(doc.annotations.get(mine.id)).toBeUndefined()
    expect(doc.annotations.list.get()).toEqual([])
    expect(doc.changed.get()).toBe(true)

    doc.history.undo()
    expect(doc.annotations.list.get()).toEqual(before)
    expect(doc.annotations._fileRemoved.get()).toEqual(new Set())
    expect(doc.changed.get()).toBe(changedBefore)
    // Without the reply of mine, nothing differs from the file.
    doc.history.undo()
    expect(doc.changed.get()).toBe(false)
  })
})
