/*
 * The thread for the activated note or text markup, anchored to the root's overlay element.
 * Activating a reply opens the whole thread from its root. Closing (Close, Escape, a press
 * outside) clears `activated`.
 *
 * A new note, or a highlight, has no text. While its root is empty (and unlocked) the default
 * form writes the root's own `contents`, labelled "Comment", and the thread list stays hidden
 * until there is something in it; after that the form adds replies. Closing a note that is
 * still empty and has no replies removes it, so an abandoned note does not stay on the page.
 * Markup stays: the mark is the point.
 *
 * A root from the file that is locked, or whose text is, says why in one sentence
 * (`p.ink-thread-locked`) at the top of the form, as core's popover does.
 */
import { formatDate, isAbandonedNote, threadOf, threadRoot } from '@inkbar/core'
import { fileLockSentence, threadDeleteLabel, threadPopoverLabel } from '@inkbar/core/dom'
import { Popover } from 'radix-ui'
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react'

import { useInkContext } from '../context'
import { useAnnotations } from '../hooks/useAnnotations'
import { useLatest } from '../use-latest'

import { useAnnotationElement } from './annotation-element'
import { keepOpenOnAnnotation, useFocusReturn } from './popover-focus'

import type { Annotation, InkMessages, ThreadRoot } from '@inkbar/core'
import type { ThreadPopoverSlotProps } from '@inkbar/core/dom'

export interface InkThreadPopoverProps {
  children?: ((props: ThreadPopoverSlotProps) => ReactNode) | undefined
}

export function InkThreadPopover({ children }: InkThreadPopoverProps) {
  const ctx = useInkContext('InkThreadPopover')
  const { annotations, add, update, remove } = useAnnotations()

  const note = useMemo<ThreadRoot | null>(() => {
    const a = ctx.activated ? annotations.find((x) => x.id === ctx.activated) : undefined
    return a ? threadRoot(annotations, a) : null
  }, [annotations, ctx.activated])
  const anchor = useAnnotationElement(ctx.rootEl, note?.id ?? null)
  const anchorRef = useMemo(() => ({ current: anchor }), [anchor])
  const focusReturn = useFocusReturn(ctx)
  const open = note !== null && anchor !== null
  /** The root, then every reply below it, depth first, each level in creation order. */
  const thread = useMemo<Annotation[]>(
    () => (note ? threadOf(annotations, note) : []),
    [annotations, note]
  )
  const store = ctx.document?.annotations
  /**
   * The root cannot be removed, or its text changed, as core's store decides in its mode (the
   * replies that would go with it included).
   */
  const fixed = note !== null && (!store || !store.canRemove(note))
  const textFixed = note !== null && (!store || !store.canEditText(note))
  /** Why the root cannot be changed, for one of the file's that is locked. */
  const lockSentence = note ? fileLockSentence(note, ctx.messages, !fixed) : undefined
  /**
   * True while the default form writes the root's own text rather than a reply: an empty,
   * unlocked root of the session's. A note from the file keeps its author's text: what is typed
   * in its thread is a reply.
   */
  const editingRoot =
    note !== null &&
    note.source !== 'pdf' &&
    note.locked !== true &&
    !note.contents?.trim()

  /**
   * Roots this popover wrote text or a reply for. In controlled mode the write is a proposal
   * the host may not have applied yet, so the applied list still shows the note empty; these
   * are never dropped as abandoned.
   */
  const written = useRef(new Set<string>())
  /** Notes this popover has already asked to remove, so a slow host is asked once. */
  const dropped = useRef(new Set<string>())
  const latest = useLatest({ annotations, remove })

  function dropIfEmpty(id: string): boolean {
    const list = latest.current.annotations
    const a = list.find((x) => x.id === id)
    if (
      !a ||
      dropped.current.has(id) ||
      written.current.has(id) ||
      !isAbandonedNote(a, list)
    )
      return false
    dropped.current.add(id)
    latest.current.remove(id)
    return true
  }

  // Activation moved on from a note that never got any text: drop it.
  const noteId = note?.id
  const previousId = useRef<string | undefined>(undefined)
  useEffect(() => {
    const previous = previousId.current
    if (previous === noteId) return
    previousId.current = noteId
    if (previous !== undefined) dropIfEmpty(previous)
    // dropIfEmpty reads through `latest`; it is stable for the effect's purposes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId])

  function reply(text: string): void {
    const root = note
    const contents = text.trim()
    if (!root || !contents) return
    written.current.add(root.id)
    add({ type: 'text', page: root.page, rect: root.rect, contents, inReplyTo: root.id })
  }
  /** A note that closing now would remove. */
  function isEmptyRoot(root: ThreadRoot): boolean {
    return !written.current.has(root.id) && isAbandonedNote(root, annotations)
  }
  function close(): void {
    const root = note
    if (root && annotations.some((a) => a.id === root.id) && isEmptyRoot(root)) {
      focusReturn.beforeRemove(anchor)
      dropIfEmpty(root.id)
    }
    ctx.setActivated(null)
  }
  function updateContents(contents: string): void {
    if (!note || textFixed) return
    if (contents.trim()) written.current.add(note.id)
    update(note.id, { contents })
  }
  /** Roots that cannot be removed: removing one does nothing and keeps the popover. */
  function removeThread(): void {
    const root = note
    if (!root || fixed) return
    focusReturn.beforeRemove(anchor)
    // Under a slow controlled host the root stays listed for a while; it is not asked for again.
    dropped.current.add(root.id)
    remove(root.id)
    ctx.setActivated(null)
  }

  return (
    <Popover.Root open={open} onOpenChange={(next) => !next && close()}>
      <Popover.Anchor virtualRef={anchorRef} />
      <Popover.Portal>
        {note && anchor ? (
          <Popover.Content
            className="ink-thread-popover"
            data-ink-thread-popover=""
            side="right"
            sideOffset={8}
            collisionPadding={8}
            aria-label={threadPopoverLabel(note, ctx.messages)}
            onInteractOutside={keepOpenOnAnnotation}
            onCloseAutoFocus={(e) => focusReturn.onCloseAutoFocus(e, anchor)}
          >
            {children ? (
              children({
                root: note,
                replies: thread.slice(1),
                reply,
                update: updateContents,
                remove: removeThread,
                close,
                lockSentence,
              })
            ) : (
              <>
                {!editingRoot || thread.length > 1 ? (
                  <ol className="ink-thread" data-ink-thread="">
                    {thread.map((item) => (
                      <li
                        key={item.id}
                        className="ink-thread-item"
                        data-ink-thread-item=""
                        data-reply={item.inReplyTo ? '' : undefined}
                      >
                        <span className="ink-thread-author">
                          {item.author ?? ctx.messages.notes.anonymous}
                        </span>
                        <time className="ink-thread-time" dateTime={item.createdAt}>
                          {formatDate(Date.parse(item.createdAt), ctx.locale)}
                        </time>
                        <p className="ink-thread-text">{item.contents}</p>
                      </li>
                    ))}
                  </ol>
                ) : null}
                <ThreadForm
                  // Keyed by root: moving to another thread starts with an empty draft at once.
                  key={note.id}
                  editingRoot={editingRoot}
                  locked={fixed}
                  lockSentence={lockSentence}
                  deleteLabel={threadDeleteLabel(note, ctx.messages)}
                  messages={ctx.messages}
                  onSubmit={(text) => (editingRoot ? updateContents(text) : reply(text))}
                  onRemove={removeThread}
                  onClose={close}
                />
              </>
            )}
          </Popover.Content>
        ) : null}
      </Popover.Portal>
    </Popover.Root>
  )
}

/** The default form: the root's own text while it is empty, replies after that. */
function ThreadForm({
  editingRoot,
  locked,
  lockSentence,
  deleteLabel,
  messages: m,
  onSubmit,
  onRemove,
  onClose,
}: {
  editingRoot: boolean
  locked: boolean
  /** Why the root cannot be changed, for one of the file's that is locked. */
  lockSentence: string | undefined
  deleteLabel: string
  messages: InkMessages
  onSubmit: (text: string) => void
  onRemove: () => void
  onClose: () => void
}) {
  const [draft, setDraft] = useState('')
  const action = editingRoot ? m.notes.comment : m.notes.reply
  function submit(e: FormEvent): void {
    e.preventDefault()
    const text = draft.trim()
    if (!text) return
    onSubmit(text)
    setDraft('')
  }
  return (
    <form className="ink-thread-reply" data-ink-thread-reply="" onSubmit={submit}>
      {lockSentence !== undefined ? (
        <p className="ink-thread-locked" data-ink-thread-locked="">
          {lockSentence}
        </p>
      ) : null}
      <textarea
        aria-label={action}
        rows={2}
        placeholder={action}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
      />
      <div className="ink-thread-actions">
        <button type="submit" disabled={!draft.trim()}>
          {action}
        </button>
        {!locked ? (
          <button type="button" onClick={onRemove}>
            {deleteLabel}
          </button>
        ) : null}
        <button type="button" onClick={onClose}>
          {m.notes.close}
        </button>
      </div>
    </form>
  )
}
