import assert from 'node:assert/strict'
import { test } from 'node:test'

import { changeSummary } from './annotation-change.ts'

import type { Annotation } from '@inkbar/core'

const square = { id: 'pdf:0:37R', type: 'square' } as Annotation

void test('changeSummary names the annotation an edit or a deletion touched', () => {
  assert.deepEqual(
    changeSummary({ kind: 'update', id: square.id, before: square, after: square }),
    {
      kind: 'update',
      id: 'pdf:0:37R',
    }
  )
  assert.deepEqual(
    changeSummary({ kind: 'remove', annotation: square, removed: [square] }),
    {
      kind: 'remove',
      id: 'pdf:0:37R',
    }
  )
})

void test('changeSummary gives the reason for a replace', () => {
  assert.deepEqual(changeSummary({ kind: 'replace', reason: 'history' }), {
    kind: 'replace',
    reason: 'history',
  })
})
