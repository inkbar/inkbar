import { allTools } from '@inkbar/core/dom'
import { useState } from 'react'

import { InkRoot } from '../../src/components/InkRoot'
import { InkSelectionMenu } from '../../src/components/InkSelectionMenu'
import { InkViewport } from '../../src/components/InkViewport'
import { useTextSelection } from '../../src/hooks/useTextSelection'

import type { Annotation, DocumentSource, PdfAssets } from '@inkbar/core'
import type { ToolId } from '@inkbar/core/dom'

export interface SelectionMenuHarnessProps {
  src: DocumentSource
  assets: PdfAssets
  /** The host owns the list. */
  controlled?: boolean | undefined
  tool?: ToolId | undefined
  /** Passed to the menu as its `aria-label`. */
  label?: string | undefined
  placement?: 'top' | 'bottom' | undefined
}

function SelectionProbe() {
  const { selection } = useTextSelection()
  return <output data-testid="selection">{selection?.text ?? 'none'}</output>
}

export function SelectionMenuHarness(props: SelectionMenuHarnessProps) {
  const [list, setList] = useState<Annotation[]>([])
  const [proposals, setProposals] = useState(0)
  const [tools] = useState(allTools)
  /** What each button's click saw, and the ids `markAs` returned. */
  const [clicks, setClicks] = useState<{ text: string; ids: string[] }[]>([])
  function onAnnotationsChange(next: Annotation[]): void {
    setProposals((n) => n + 1)
    setList(next)
  }
  return (
    <InkRoot
      src={props.src}
      assets={props.assets}
      zoom={1}
      tool={props.tool}
      tools={tools}
      annotations={props.controlled ? list : undefined}
      onAnnotationsChange={onAnnotationsChange}
    >
      <output data-testid="proposals">{proposals}</output>
      <output data-testid="clicks">{JSON.stringify(clicks)}</output>
      <SelectionProbe />
      {/* Test-only box: the scroll container needs a bounded height to scroll. */}
      <div style={{ height: 600, width: 900, marginTop: 120 }}>
        <InkViewport />
      </div>
      <InkSelectionMenu
        className="host-menu"
        placement={props.placement}
        {...(props.label ? { 'aria-label': props.label } : {})}
      >
        {({ selection, markAs, clear }) => {
          const mark = (type: 'redact' | 'highlight') => {
            const text = selection.text
            const ids = markAs(type)
            setClicks((c) => [...c, { text, ids }])
          }
          return (
            <>
              <span>Mark as</span>
              <button type="button" onClick={() => mark('redact')}>
                Redact
              </button>
              <button type="button" onClick={() => mark('highlight')}>
                Highlight
              </button>
              <button type="button" onClick={clear}>
                Dismiss
              </button>
            </>
          )
        }}
      </InkSelectionMenu>
    </InkRoot>
  )
}
