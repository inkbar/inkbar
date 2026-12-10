/*
 * One page the viewer engine mounted. Renders nothing in place; portals go into the host
 * (page error) and into each annotation's overlay element (custom annotations).
 *
 * The overlay creates and removes those elements as the annotation list changes, outside
 * React. So the portal targets come from a list read after every overlay render: this
 * component subscribes to the store after the overlay does (the engine created the mount
 * first), and core notifies subscribers in order, so the elements already exist when the list
 * arrives here.
 *
 * With `renderMark`, it also portals the host's content into each host-rendered plugin mark on
 * the page. Core draws those containers and publishes them per page after each layer draw, so
 * they too exist when the list arrives.
 *
 * The engine tracks page errors and sets `data-state="error"` on the host; this component
 * portals the page-error slot into it while `error` is set.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

import { useInkContext } from '../context'
import { useReadable } from '../use-readable'

import { InkAnnotation } from './InkAnnotation'
import { InkMark } from './InkMark'

import type { Annotation, InkError } from '@inkbar/core'
import type {
  AnnotationSlotProps,
  MarkSlotProps,
  MarkTarget,
  PageMount,
} from '@inkbar/core/dom'

export interface InkPageProps {
  page: number
  host: HTMLElement
  /** The engine's page mount in `host`. */
  mount: PageMount
  /** The engine's error for this page, `null` while it renders. */
  error: InkError | null
  /** Fixed for the life of the mount: the engine rebuilds when it changes. */
  customAnnotations?: boolean
  renderAnnotation?: ((props: AnnotationSlotProps) => ReactNode) | undefined
  /** Renders the page's host-rendered plugin marks; the viewport's `renderMark`. */
  renderMark?: ((props: MarkSlotProps) => ReactNode) | undefined
  renderPageError?: ((props: { error: InkError; page: number }) => ReactNode) | undefined
}

const NO_TARGETS: readonly MarkTarget[] = []

interface Target {
  annotation: Annotation
  el: HTMLElement
}

function sameTargets(a: readonly Target[], b: readonly Target[]): boolean {
  return (
    a.length === b.length &&
    a.every((t, i) => t.annotation === b[i]!.annotation && t.el === b[i]!.el)
  )
}

export function InkPage({
  page,
  host,
  mount,
  error,
  customAnnotations = false,
  renderAnnotation,
  renderMark,
  renderPageError,
}: InkPageProps) {
  const { document: doc, messages, pluginHost } = useInkContext('InkPage')
  const [targets, setTargets] = useState<Target[]>([])
  const customMarks = !!renderMark
  const markList = useMemo(
    () => (customMarks && pluginHost ? pluginHost.markTargets(page) : null),
    [customMarks, pluginHost, page]
  )
  const markTargets = useReadable(markList, NO_TARGETS)

  useEffect(() => {
    if (!doc || !customAnnotations) return
    const read = (): void => {
      const next = doc.annotations.byPage(page).flatMap((annotation) => {
        const el = mount.overlay.elementFor(annotation.id)
        return el ? [{ annotation, el }] : []
      })
      // A change elsewhere in the document leaves this page's targets as they were.
      setTargets((prev) => (sameTargets(prev, next) ? prev : next))
    }
    const stop = doc.annotations.list.subscribe(read)
    read()
    return () => {
      stop()
      setTargets([])
    }
  }, [doc, page, mount, customAnnotations])

  return (
    <>
      {error
        ? createPortal(
            <div className="ink-page-error" data-ink-page-error="" role="alert">
              {renderPageError ? (
                renderPageError({ error, page })
              ) : (
                <>
                  <p>{messages.viewer.pageFailed({ page: page + 1 })}</p>
                  <code className="ink-error-code">{error.code}</code>
                </>
              )}
            </div>,
            host
          )
        : null}
      {renderAnnotation
        ? targets.map((t) =>
            createPortal(
              <InkAnnotation annotation={t.annotation} element={t.el}>
                {renderAnnotation}
              </InkAnnotation>,
              t.el,
              t.annotation.id
            )
          )
        : null}
      {renderMark
        ? markTargets.map((t) =>
            createPortal(
              <InkMark target={t}>{renderMark}</InkMark>,
              t.element,
              `${t.key}:${t.record.id}`
            )
          )
        : null}
    </>
  )
}
