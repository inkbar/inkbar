import { StrictMode, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'

import { InkRoot } from '../../src/components/InkRoot'
import { InkViewport } from '../../src/components/InkViewport'

import { suggestions, suggestionsPlugin } from './suggestions-plugin'

import type { PdfAssets } from '@inkbar/core'

interface TreeProps {
  src: string
  assets: PdfAssets
  /** Two suggestions whose marks `renderMark` draws as `.my-mark`. */
  marks?: boolean
}

function Tree({ src, assets, marks = false }: TreeProps) {
  const [plugins] = useState(() =>
    marks ? [suggestionsPlugin({ initial: suggestions(2) })] : undefined
  )
  return (
    <InkRoot src={src} assets={assets} zoom={1} plugins={plugins}>
      {/* Test-only box: the scroll container needs a bounded height to scroll. */}
      <div style={{ height: 700, width: 900 }}>
        <InkViewport
          buffer={0}
          {...(marks && {
            customMarks: ['sandbox.suggestions'],
            renderMark: ({ record }) => <span className="my-mark">{record.id}</span>,
          })}
          renderAnnotation={({ annotation }) => (
            <span className="my-pin" data-type={annotation.type}>
              Pin
            </span>
          )}
        />
      </div>
    </InkRoot>
  )
}

/**
 * Development StrictMode for the viewport: every effect mounts, unmounts and mounts again, so
 * the viewport is built, torn down and built once more before the first paint settles. The
 * component-test runner's own root does not replay effects for a nested `<StrictMode>`, so the
 * tree gets a root of its own.
 */
export function StrictViewportHost({ src, assets, marks = false }: TreeProps) {
  const el = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const root = createRoot(el.current!)
    root.render(
      <StrictMode>
        <Tree src={src} assets={assets} marks={marks} />
      </StrictMode>
    )
    return () => root.unmount()
  }, [src, assets, marks])
  return <div ref={el} />
}
