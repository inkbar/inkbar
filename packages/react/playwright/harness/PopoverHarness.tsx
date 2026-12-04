import { allTools } from '@inkbar/core/dom'
import { useEffect, useState } from 'react'

import { InkRoot } from '../../src/components/InkRoot'
import { InkThreadPopover } from '../../src/components/InkThreadPopover'
import { InkViewport } from '../../src/components/InkViewport'

import type { Annotation, DocumentSource, PdfAssets } from '@inkbar/core'
import type { ToolId } from '@inkbar/core/dom'

export interface PopoverHarnessProps {
  src: DocumentSource
  assets: PdfAssets
  /** The host owns the list. */
  controlled?: boolean | undefined
  /** Controlled only: apply each proposal this many ms late, like a slow host. */
  applyDelay?: number | undefined
  /** Fill annotation elements with host content (a button). */
  customAnnotations?: boolean | undefined
  /** Replace the thread popover's default content with one render-prop Remove button. */
  customNote?: boolean | undefined
  tool?: ToolId | undefined
}

type HostWindow = Window & { __inkHostRemove?: ((id: string) => void) | undefined }

export function PopoverHarness(props: PopoverHarnessProps) {
  const [list, setList] = useState<Annotation[]>([])
  const [proposals, setProposals] = useState(0)
  const [tools] = useState(allTools)
  const delay = props.applyDelay
  function onAnnotationsChange(next: Annotation[]): void {
    setProposals((n) => n + 1)
    // InkRoot flushes proposals made outside a React event itself, so an immediate host
    // needs no flush here.
    if (delay === undefined) setList(next)
    else setTimeout(() => setList(next), delay)
  }
  // Test-only: the host drops an annotation from its own list, outside any popover.
  useEffect(() => {
    ;(window as HostWindow).__inkHostRemove = (id) =>
      setList((l) => l.filter((a) => a.id !== id))
    return () => {
      ;(window as HostWindow).__inkHostRemove = undefined
    }
  }, [])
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
      {/* Test-only box: the scroll container needs a bounded height to scroll. */}
      <div style={{ height: 600, width: 900 }}>
        <InkViewport
          renderAnnotation={
            props.customAnnotations
              ? ({ annotation, locked }) => (
                  <button
                    type="button"
                    data-testid="pin"
                    data-slot-locked={locked ? '' : undefined}
                  >
                    Pin {annotation.type}
                  </button>
                )
              : undefined
          }
        />
      </div>
      {props.customNote ? (
        <InkThreadPopover>
          {({ remove, update, lockSentence }) => (
            <>
              {lockSentence !== undefined ? (
                <output data-testid="custom-lock">{lockSentence}</output>
              ) : null}
              <button type="button" data-testid="custom-remove" onClick={remove}>
                Remove
              </button>
              <button
                type="button"
                data-testid="custom-update"
                onClick={() => update('Changed by the slot')}
              >
                Change
              </button>
            </>
          )}
        </InkThreadPopover>
      ) : (
        <InkThreadPopover />
      )}
    </InkRoot>
  )
}
