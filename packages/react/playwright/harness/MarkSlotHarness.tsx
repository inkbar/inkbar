/*
 * The suggestions plugin with `renderMark`. `s0` spans two lines; the rendered content reads a
 * value from a React context the harness provides around InkRoot.
 */
import { createContext, useContext, useState, type KeyboardEvent } from 'react'

import { InkRoot } from '../../src/components/InkRoot'
import { InkToolbar } from '../../src/components/InkToolbar'
import { InkUndo } from '../../src/components/InkUndo'
import { InkViewport } from '../../src/components/InkViewport'

import { suggestions, suggestionsPlugin } from './suggestions-plugin'

import type { MarkSlotProps } from '../../src'
import type { DocumentSource, PdfAssets } from '@inkbar/core'
import type { MarkFocus } from '@inkbar/core/dom'

const AppValue = createContext('missing')

/**
 * Host content for one mark: a box per line, the context's value and a button per action. A
 * fragment, so each element lands directly in the mark's container and takes presses on its own.
 */
function MarkProbe({ mark, blockArrows }: { mark: MarkSlotProps; blockArrows: boolean }) {
  const appValue = useContext(AppValue)
  const onKeyDown = (e: KeyboardEvent): void => {
    if (blockArrows && e.key === 'ArrowDown') e.preventDefault()
  }
  return (
    <>
      {mark.rects.map((r, i) => (
        <span
          key={i}
          className="line"
          style={{
            position: 'absolute',
            left: r.left,
            top: r.top,
            width: r.width,
            height: r.height,
            background: 'rgb(255 200 0 / 0.4)',
          }}
        />
      ))}
      <span
        data-testid="app-value"
        data-state={mark.state}
        data-focused={String(mark.focused)}
      >
        {appValue}
      </span>
      {mark.actions.map((a) => (
        <button
          key={a.key}
          type="button"
          tabIndex={mark.tabbable ? 0 : -1}
          style={{
            position: 'absolute',
            left: a.key === 'Accept' ? 0 : 60,
            bottom: -20,
            fontSize: 10,
          }}
          onClick={() => a.run()}
          onKeyDown={onKeyDown}
        >
          {a.label}
        </button>
      ))}
    </>
  )
}

export interface MarkSlotHarnessProps {
  src: DocumentSource | null
  assets: PdfAssets
  /** How many open suggestions the document starts with. */
  initial: number
  customMarks?: string[]
  markFocus?: MarkFocus
  /** The probe's buttons call `preventDefault` on ArrowDown. */
  blockArrows?: boolean
}

export function MarkSlotHarness({
  src,
  assets,
  initial,
  customMarks,
  markFocus,
  blockArrows = false,
}: MarkSlotHarnessProps) {
  const [plugins] = useState(() => {
    // `s0`: two lines with a gap between them, its rect their union.
    const list = suggestions(initial).map((s, i) =>
      i === 0
        ? {
            ...s,
            rect: { x: 72, y: 560, width: 240, height: 60 },
            lines: [
              { x: 72, y: 606, width: 240, height: 14 },
              { x: 72, y: 560, width: 100, height: 14 },
            ],
          }
        : s
    )
    return [suggestionsPlugin({ initial: list, reject: true })]
  })
  return (
    <AppValue.Provider value="from the app">
      <button data-testid="before">Before</button>
      <InkRoot src={src} assets={assets} zoom={1} plugins={plugins} markFocus={markFocus}>
        <InkToolbar>
          <InkUndo />
        </InkToolbar>
        <div style={{ height: 450, width: 600 }}>
          <InkViewport
            customMarks={customMarks}
            renderMark={(mark) => <MarkProbe mark={mark} blockArrows={blockArrows} />}
          />
        </div>
      </InkRoot>
      <button data-testid="after">After</button>
    </AppValue.Provider>
  )
}
