import { useRef, useState } from 'react'

import { InkRoot } from '../../src/components/InkRoot'

import { HookProbe } from './HookProbe'

import type { Annotation, InkDocument, PdfAssets } from '@inkbar/core'

/**
 * A host that owns the list, turns every edit and deletion down with
 * `refuse()`, the way an app with rules of its own would.
 */
export function RefusingHost({ src, assets }: { src: string; assets: PdfAssets }) {
  const [list, setList] = useState<Annotation[]>([])
  const [refused, setRefused] = useState<string[]>([])
  const doc = useRef<InkDocument | undefined>(undefined)
  return (
    <InkRoot
      src={src}
      assets={assets}
      annotations={list}
      history
      onReady={(d) => {
        doc.current = d
      }}
      onAnnotationsChange={(next, change) => {
        if (change.kind !== 'update' && change.kind !== 'remove') {
          setList(next)
          return
        }
        setRefused((kinds) => [...kinds, change.kind])
        doc.current?.annotations.refuse()
      }}
    >
      <HookProbe />
      <output data-testid="host-list">
        {JSON.stringify(list.map(({ id, rect }) => ({ id, x: rect.x })))}
      </output>
      <output data-testid="refused">{refused.join(' ')}</output>
    </InkRoot>
  )
}
