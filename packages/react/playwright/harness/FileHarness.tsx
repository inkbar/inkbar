/*
 * Download and print buttons in a toolbar over a document. `engine` makes the held engine
 * (core's `test-support/held-write-engine.ts`) the one the root's document uses, through core's engine factory: `held`
 * holds its writes, `unavailable` stops it at its first write with no engine starting after it.
 * The codes of the errors the root reports show in `errors`.
 */
import { _setEngineFactory } from '@inkbar/core'
import { useEffect, useState } from 'react'

import { holdEngine } from '../../../core/src/test-support/held-write-engine'
import { InkDownloadButton } from '../../src/components/InkDownloadButton'
import { InkPrintButton } from '../../src/components/InkPrintButton'
import { InkRoot } from '../../src/components/InkRoot'
import { InkToolbar } from '../../src/components/InkToolbar'
import { InkViewport } from '../../src/components/InkViewport'

import type { DocumentSource, PdfAssets } from '@inkbar/core'
import type { FileKeys } from '@inkbar/core/dom'

export function FileHarness({
  src,
  assets,
  filename,
  fileKeys,
  engine,
}: {
  src: DocumentSource
  assets: PdfAssets
  filename?: string
  fileKeys?: FileKeys
  engine?: 'held' | 'unavailable'
}) {
  // Core's engine factory, cleared on unmount.
  const [release] = useState(() =>
    engine ? holdEngine(_setEngineFactory, engine === 'unavailable') : undefined
  )
  useEffect(() => release, [release])
  const [errors, setErrors] = useState<string[]>([])
  return (
    <InkRoot
      src={src}
      assets={assets}
      zoom={1}
      fileKeys={fileKeys}
      onError={(e) => setErrors((prev) => [...prev, e.code])}
    >
      <InkToolbar>
        <InkDownloadButton filename={filename} />
        <InkPrintButton />
      </InkToolbar>
      {/* Test-only box: the scroll container needs a bounded height. */}
      <div style={{ height: 400, width: 600 }}>
        <InkViewport />
      </div>
      <output data-testid="errors">{errors.join(' ')}</output>
    </InkRoot>
  )
}
