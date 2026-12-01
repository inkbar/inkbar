/*
 * The apply redactions control in a toolbar over a document. `engine: 'held'` makes the held
 * engine (`held-engine.ts`) the one the root's document uses; `own` renders the host's own
 * button through `asChild`, and `own: 'div'` a `div` in its place. The toolbar holds Download and Print too, and the root
 * a thread popover, with `window.__inkActivate` to open it.
 * `confirm` passes `redactionConfirm` as a function answering yes or no, recording the marks
 * of each preview in `previews`; `confirm: 'dialog'` leaves the built-in dialog; without it the
 * root applies without asking. `throwing` makes `onRedacted` throw, and `shown: false` unmounts
 * the root. `controlled` keeps the annotations in the host with history on, answering each
 * proposal at once; with `late` the one that follows `onRedacted` waits for the page to call
 * `window.__releaseAnswer()`, and with `never` it is dropped. Their types show in `list`, and
 * the types of every proposal the host hears in `proposals` (one list per `|`). `disabled` is
 * the host's own `disabled` on the control. A `retry` button submits the password prompt, which
 * opens the document's source again. `swap` is a source `onRedacted` passes as the new `src`. `relabel` passes new
 * words for the done message as the redacted file opens (in its `onReady`). `strict` renders it all in StrictMode. The errors the root reports show in
 * `errors` (code, and the callback when there is one), the `onRedacted` calls in `redacted`,
 * and `useRedaction` in `probe`.
 */
import { _setEngineFactory } from '@inkbar/core'
import { allTools } from '@inkbar/core/dom'
import { StrictMode, useEffect, useRef, useState } from 'react'

import { holdEngine } from '../../../core/src/test-support/held-write-engine'
import { InkApplyRedactions } from '../../src/components/InkApplyRedactions'
import { InkDownloadButton } from '../../src/components/InkDownloadButton'
import { InkPrintButton } from '../../src/components/InkPrintButton'
import { InkRoot } from '../../src/components/InkRoot'
import { InkThreadPopover } from '../../src/components/InkThreadPopover'
import { InkToolbar } from '../../src/components/InkToolbar'
import { InkToolButton } from '../../src/components/InkToolButton'
import { InkUndo } from '../../src/components/InkUndo'
import { InkViewport } from '../../src/components/InkViewport'
import { useInkContext } from '../../src/context'
import { useRedaction } from '../../src/hooks/useRedaction'

import type {
  Annotation,
  DocumentSource,
  InkError,
  InkMessagesInput,
  PdfAssets,
  RedactionPreview,
} from '@inkbar/core'

const tools = allTools()

/** What `useRedaction` says, as data attributes. */
function RedactionProbe() {
  const { canRedact, busy } = useRedaction()
  return (
    <output
      data-testid="probe"
      data-can-redact={String(canRedact)}
      data-busy={String(busy)}
    />
  )
}

/**
 * Hands the page `window.__inkActivate`, which activates an annotation as the viewer does, and
 * `window.__inkApply`, which applies the marks from code.
 */
function ActivateHook() {
  const { setActivated, applyRedactions } = useInkContext('ActivateHook')
  window.__inkActivate = setActivated
  window.__inkApply = applyRedactions
  return null
}

/** Submits the password prompt: the root opens the document's source again. */
function RetryButton() {
  const { passwordPrompt } = useInkContext('RetryButton')
  return (
    <button
      type="button"
      data-testid="retry"
      onClick={() => passwordPrompt?.submit('again')}
    >
      Retry
    </button>
  )
}

declare global {
  interface Window {
    /** Hands the host's held answer to the redaction proposal back to the root. */
    __releaseAnswer?: () => void
    /** Activates an annotation, opening its thread. */
    __inkActivate?: (id: string | null) => void
    /** Applies the marks from code, as `useRedaction().apply` does. */
    __inkApply?: () => Promise<unknown>
  }
}

export interface RedactionHarnessProps {
  src: DocumentSource
  assets: PdfAssets
  engine?: 'held' | undefined
  own?: boolean | 'div'
  confirm?: 'yes' | 'no' | 'dialog' | undefined
  throwing?: boolean
  shown?: boolean
  controlled?: 'now' | 'late' | 'never' | undefined
  disabled?: boolean
  swap?: DocumentSource | undefined
  relabel?: boolean
  strict?: boolean
}

function Harness({
  src,
  assets,
  own = false,
  confirm,
  throwing = false,
  shown = true,
  controlled,
  swap,
  relabel = false,
  disabled: hostDisabled,
}: Omit<RedactionHarnessProps, 'engine' | 'strict'>) {
  const [errors, setErrors] = useState<string[]>([])
  const [previews, setPreviews] = useState<number[]>([])
  const [redacted, setRedacted] = useState(0)
  const [list, setList] = useState<Annotation[]>([])
  const [proposals, setProposals] = useState<string[]>([])
  const [swapped, setSwapped] = useState<DocumentSource | null>(null)
  const [messages, setMessages] = useState<InkMessagesInput | undefined>(undefined)
  /** The documents that have been ready, so `relabel` waits for the redacted one. */
  const readies = useRef(0)
  /** Set by `onRedacted`: the next proposal is the redaction's. */
  const redactionNext = useRef(false)
  const confirmRef = useRef(confirm)
  confirmRef.current = confirm
  const [ask] = useState(() => (preview: RedactionPreview) => {
    setPreviews((prev) => [...prev, preview.marks])
    return Promise.resolve(confirmRef.current === 'yes')
  })
  const onError = (e: InkError) => {
    const callback = e.details['callback']
    setErrors((prev) => [
      ...prev,
      typeof callback === 'string' ? `${e.code}:${callback}` : e.code,
    ])
  }
  const answer = (next: Annotation[]) => {
    setProposals((prev) => [...prev, next.map((a) => a.type).join(' ')])
    const held = controlled !== 'now' && redactionNext.current
    redactionNext.current = false
    if (!held) setList(next)
    else if (controlled === 'late') window.__releaseAnswer = () => setList(next)
  }
  const model = controlled
    ? { annotations: list, onAnnotationsChange: answer, history: true }
    : {}
  return (
    <div>
      {shown ? (
        <InkRoot
          {...model}
          src={swapped ?? src}
          assets={assets}
          zoom={1}
          tools={tools}
          redactionConfirm={confirm === 'dialog' ? undefined : confirm ? ask : false}
          messages={messages}
          onReady={() => {
            readies.current += 1
            if (relabel && readies.current === 2)
              setMessages({ viewer: { redactDone: ({ marks }) => `${marks} fertig.` } })
          }}
          onError={onError}
          onRedacted={() => {
            setRedacted((n) => n + 1)
            redactionNext.current = true
            if (swap) setSwapped(swap)
            if (throwing) throw new Error('host failed')
          }}
        >
          <InkToolbar>
            <InkToolButton tool="select-text" />
            <InkToolButton tool="redact-area" />
            <InkUndo />
            {own === 'div' ? (
              <InkApplyRedactions asChild disabled={hostDisabled}>
                {({ label, disabled }) => (
                  <div
                    role="button"
                    className="host-apply"
                    data-disabled={String(disabled)}
                  >
                    {label}
                  </div>
                )}
              </InkApplyRedactions>
            ) : own ? (
              <InkApplyRedactions asChild disabled={hostDisabled}>
                {({ label, busy, disabled }) => (
                  <button
                    type="button"
                    className="host-apply"
                    data-busy={String(busy)}
                    data-disabled={String(disabled)}
                  >
                    {label}
                  </button>
                )}
              </InkApplyRedactions>
            ) : (
              <InkApplyRedactions />
            )}
            <InkDownloadButton />
            <InkPrintButton />
          </InkToolbar>
          {/* Test-only box: the scroll container needs a bounded height. */}
          <div style={{ height: 400, width: 600 }}>
            <InkViewport />
          </div>
          <RedactionProbe />
          <InkThreadPopover />
          <ActivateHook />
          <RetryButton />
        </InkRoot>
      ) : null}
      <output data-testid="errors">{errors.join(' ')}</output>
      <output data-testid="previews">{previews.join(' ')}</output>
      <output data-testid="redacted">{redacted}</output>
      <output data-testid="proposals">{proposals.join('|')}</output>
      <output data-testid="list">{list.map((a) => a.type).join(' ')}</output>
    </div>
  )
}

export function RedactionHarness({
  strict = false,
  engine,
  ...props
}: RedactionHarnessProps) {
  // Made outside StrictMode, which runs a state initialiser twice and would leave the page's
  // `__heldEngine` pointing at the copy React threw away. The factory is cleared on unmount.
  const [release] = useState(() => (engine ? holdEngine(_setEngineFactory) : undefined))
  useEffect(() => release, [release])
  return strict ? (
    <StrictMode>
      <Harness {...props} />
    </StrictMode>
  ) : (
    <Harness {...props} />
  )
}
