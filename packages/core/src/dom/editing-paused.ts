/*
 * Whether a document takes edits from the viewer: not while its redaction marks are applied, and
 * not while it has stopped reading.
 */
import { redactionBusy } from './redaction-actions'

import type { InkDocument } from '../model/document'
import type { Readable } from '../model/readable'

const pausedByDoc = new WeakMap<InkDocument, Readable<boolean>>()

/**
 * True while `doc` takes no edits from the viewer: while its redaction marks are applied
 * (`redactionBusy`), and while it has stopped reading (`doc.engineStopped`). Meanwhile the pages
 * take no input, no annotation activates, and undo and redo do nothing. The same store on every
 * call.
 */
export function editingPaused(doc: InkDocument): Readable<boolean> {
  const found = pausedByDoc.get(doc)
  if (found) return found
  const busy = redactionBusy(doc)
  const now = (): boolean => busy.get() || doc.engineStopped.get()
  const subs = new Set<(paused: boolean) => void>()
  let last = false
  let stops: (() => void)[] | undefined
  const changed = (): void => {
    const next = now()
    if (next === last) return
    last = next
    for (const sub of [...subs]) sub(next)
  }
  const paused: Readable<boolean> = {
    get: () => (stops ? last : now()),
    subscribe(sub) {
      if (!stops) {
        last = now()
        stops = [busy.subscribe(changed), doc.engineStopped.subscribe(changed)]
      }
      subs.add(sub)
      return () => {
        if (!subs.delete(sub) || subs.size > 0) return
        for (const stop of stops ?? []) stop()
        stops = undefined
      }
    },
  }
  pausedByDoc.set(doc, paused)
  return paused
}
