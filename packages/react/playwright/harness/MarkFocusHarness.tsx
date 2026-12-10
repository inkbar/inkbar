/* A viewport of the suggestions plugin's marks between two focusable buttons. */
import { useState } from 'react'

import { InkRoot } from '../../src/components/InkRoot'
import { InkViewport } from '../../src/components/InkViewport'

import { suggestions, suggestionsPlugin } from './suggestions-plugin'

import type { DocumentSource, PdfAssets } from '@inkbar/core'
import type { MarkFocus } from '@inkbar/core/dom'

export interface MarkFocusHarnessProps {
  src: DocumentSource | null
  assets: PdfAssets
  /** How many open suggestions the document starts with. */
  initial: number
  markFocus?: MarkFocus
}

export function MarkFocusHarness({
  src,
  assets,
  initial,
  markFocus,
}: MarkFocusHarnessProps) {
  const [plugins] = useState(() => [suggestionsPlugin({ initial: suggestions(initial) })])
  return (
    <>
      <button data-testid="before">Before</button>
      <InkRoot src={src} assets={assets} zoom={1} plugins={plugins} markFocus={markFocus}>
        <div style={{ height: 450, width: 600 }}>
          <InkViewport />
        </div>
      </InkRoot>
      <button data-testid="after">After</button>
    </>
  )
}
