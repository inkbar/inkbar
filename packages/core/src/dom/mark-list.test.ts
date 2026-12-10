import { describe, expect, it } from 'vitest'

import { staticDefaults } from '../model/annotations/defaults'
import { createHistory } from '../model/annotations/history'
import { createAnnotationStore } from '../model/annotations/store'
import { writable } from '../model/readable'

import { compareMarks, listMarks, type MarkRef } from './mark-list'
import { definePlugin } from './plugins/define'
import { createPluginHost } from './plugins/host'

import type { InkDocument } from '../model/document'
import type { Rect } from '../model/geometry'
import type { RecordBase } from '../model/records'

interface Finding extends RecordBase {
  page: number
  rect: Rect
  open: boolean
}

const rect = (x: number, bottom: number): Rect => ({
  x,
  y: bottom,
  width: 50,
  height: 20,
})

/** A document of four pages, as `listMarks` reads it. */
function fakeDocument(): InkDocument {
  return {
    key: 'a',
    pages: [0, 1, 2, 3].map((index) => ({ index })),
    status: writable({ state: 'ready' }),
    _takenOver: writable(new Set<string>()),
  } as unknown as InkDocument
}

function newStore() {
  return createAnnotationStore({
    mode: { mode: 'uncontrolled' },
    defaults: staticDefaults,
  })
}

describe('compareMarks', () => {
  it('orders by page, then top to bottom, then left to right', () => {
    const refs: MarkRef[] = [
      { kind: 'annotation', id: 'p1-low', page: 1, rect: rect(10, 500) },
      { kind: 'annotation', id: 'p1-high', page: 1, rect: rect(300, 700) },
      { kind: 'annotation', id: 'p0-right', page: 0, rect: rect(300, 500) },
      { kind: 'annotation', id: 'p0-left', page: 0, rect: rect(10, 500) },
      { kind: 'annotation', id: 'p0-high', page: 0, rect: rect(300, 700) },
    ]
    expect(refs.sort(compareMarks).map((r) => r.id)).toEqual([
      'p0-high',
      'p0-left',
      'p0-right',
      'p1-high',
      'p1-low',
    ])
  })

  it('an annotation goes before a record with the same rect', () => {
    const refs: MarkRef[] = [
      { kind: 'record', key: 'sandbox.findings', id: 'r', page: 0, rect: rect(10, 500) },
      { kind: 'annotation', id: 'a', page: 0, rect: rect(10, 500) },
    ]
    expect(refs.sort(compareMarks).map((r) => r.kind)).toEqual(['annotation', 'record'])
  })
})

describe('listMarks', () => {
  it('listMarks takes records only when they resolve to a registration', () => {
    const store = newStore()
    const document = writable<InkDocument | null>(null)
    const history = createHistory(newStore())
    const plugin = definePlugin('sandbox', (api) => {
      const findings = api.records<Finding>('findings', {
        initial: () => [
          { id: 'open', page: 1, rect: rect(10, 500), open: true },
          { id: 'closed', page: 0, rect: rect(10, 500), open: false },
        ],
      })
      api.marks(findings, {
        where: (r) => r.open,
        rect: (r) => r.rect,
        label: (r) => r.id,
      })
    })
    const plugins = createPluginHost({
      plugins: [plugin()],
      document,
      history: () => history,
      activated: writable<string | null>(null),
      setActivated() {},
      root: writable<HTMLElement | null>(null),
    })
    const doc = fakeDocument()
    document.set(doc)
    const a = store.add({ type: 'square', page: 0, rect: rect(10, 300) })

    expect(listMarks({ store, document: doc, plugins })).toEqual([
      { kind: 'annotation', id: a.id, page: 0, rect: a.rect },
      {
        kind: 'record',
        key: 'sandbox.findings',
        id: 'open',
        page: 1,
        rect: rect(10, 500),
      },
    ])
    plugins.destroy()
  })

  it('listMarks leaves out replies', () => {
    const store = newStore()
    const note = store.add({ type: 'text', page: 0, rect: rect(10, 500) })
    store.add({ type: 'text', page: 0, rect: rect(10, 500), inReplyTo: note.id })
    expect(listMarks({ store, document: fakeDocument() }).map((r) => r.id)).toEqual([
      note.id,
    ])
  })
})
