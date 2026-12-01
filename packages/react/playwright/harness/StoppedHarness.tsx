/*
 * A document whose stopped flag the test sets, as `window.__setStopped(true)`. The flag stands in
 * for the document's `engineStopped`: the harness swaps it in when the root says the document is
 * ready, before the viewport mounts, so the viewer follows it as it would a real stop. Nothing
 * actually stops. The codes of the errors the root reports show in `errors`.
 */
import { useState } from 'react'

import { InkRoot } from '../../src/components/InkRoot'
import { InkViewport } from '../../src/components/InkViewport'

import type {} from './stopped'
import type { DocumentSource, InkDocument, PdfAssets } from '@inkbar/core'

/** A boolean store with the document's `engineStopped` shape. */
function flag() {
  let value = false
  const subs = new Set<(v: boolean) => void>()
  return {
    get: () => value,
    subscribe(fn: (v: boolean) => void) {
      subs.add(fn)
      return () => {
        subs.delete(fn)
      }
    },
    set(next: boolean) {
      if (next === value) return
      value = next
      for (const fn of [...subs]) fn(value)
    },
  }
}

export function StoppedHarness({
  src,
  assets,
}: {
  src: DocumentSource
  assets: PdfAssets
}) {
  const [errors, setErrors] = useState<string[]>([])
  const onReady = (doc: InkDocument): void => {
    const stopped = flag()
    Object.defineProperty(doc, 'engineStopped', { value: stopped })
    window.__setStopped = (on) => stopped.set(on)
  }
  return (
    <InkRoot
      src={src}
      assets={assets}
      zoom={1}
      onReady={onReady}
      onError={(e) => setErrors((prev) => [...prev, e.code])}
    >
      {/* Test-only box: the scroll container needs a bounded height. */}
      <div style={{ height: 400, width: 600 }}>
        <InkViewport />
      </div>
      <output data-testid="errors">{errors.join(' ')}</output>
    </InkRoot>
  )
}
