/*
 * The thread for the activated note or text markup, anchored to the root's overlay element.
 * Activating a reply opens the whole thread from its root. Closing (Close, Escape, a press
 * outside) clears the activation.
 *
 * A new note, or a highlight, has no text. While its root is empty (and unlocked) the form
 * writes the root's own `contents`, labelled "Comment", and the thread list stays hidden until
 * there is something in it; after that the form adds replies. A note closed, or left for
 * another annotation, while still empty and without replies is removed; markup stays, since
 * the mark is the point. The thread list re-renders on every store change; the form, and the
 * draft in it, stays until the popover moves to another thread or the root is gone.
 *
 * A root from the file that is locked, or whose text is, says why in one sentence
 * (`p.ink-thread-locked`) above the form.
 *
 * Each comment whose text the store lets change (`canEditText`) has an Edit button. It swaps
 * the comment's text for a box holding it, with Save and Cancel; one comment is edited at a
 * time. The box, its draft and its focus stay through re-renders, and go when the thread
 * changes, the comment leaves the list or its text becomes locked. Escape in the box cancels
 * the edit and leaves the popover open.
 */
import { formatDate, type InkMessages } from '../../messages'
import {
  isAbandonedNote,
  isThreadRoot,
  threadOf,
  threadRoot,
  type ThreadRoot,
} from '../../model/annotations/threads'
import { ENGLISH, type MessageState } from '../messages-state'
import { fileLockSentence, threadDeleteLabel, threadPopoverLabel } from '../ui'

import { button, h } from './dom'
import { createPopover } from './popover'

import type { AnnotationStore } from '../../model/annotations/store'
import type { Annotation } from '../../model/annotations/types'
import type { Readable, Writable } from '../../model/readable'
import type { FocusReturn } from '../popover-focus'

export interface ThreadPopoverOptions {
  root: HTMLElement
  store: AnnotationStore
  activated: Writable<string | null>
  focusReturn: FocusReturn
  /**
   * The words, and the locale dates are shown in; English and the browser's when omitted. An
   * open popover relabels in place when they change, its draft and focus kept.
   */
  messages?: Readable<MessageState>
}

export function createThreadPopover(opts: ThreadPopoverOptions): { destroy(): void } {
  const { root, store, activated, focusReturn } = opts
  const messages = opts.messages ?? ENGLISH
  const words = (): InkMessages => messages.get().messages
  const popover = createPopover({
    root,
    attrs: {
      class: 'ink-thread-popover',
      'data-ink-thread-popover': '',
      'aria-label': words().notes.noteThread,
    },
    focusReturn,
    onDismiss: close,
  })
  const thread = h('ol', { class: 'ink-thread', 'data-ink-thread': '' })
  let form: ThreadForm | null = null
  /** The thread root shown now. */
  let current: string | null = null
  /** Roots given text or a reply here: never dropped as abandoned. */
  const written = new Set<string>()
  /** Notes already removed from here, so they are not removed twice. */
  const dropped = new Set<string>()
  /** The comment whose text is being edited, with its box. */
  let editing: CommentEditor | null = null

  function startEdit(id: string): void {
    const a = store.get(id)
    const n = shown()
    if (!a || !n || !store.canEditText(a)) return
    editing = createCommentEditor(a, words, {
      save: (text) => {
        written.add(n.id)
        endEdit()
        store.update(id, { contents: text })
      },
      cancel: endEdit,
    })
    renderThread(n)
    const { textarea } = editing
    textarea.focus()
    // The caret goes to the end: an edit most often fixes a word, not the whole text.
    textarea.setSelectionRange(textarea.value.length, textarea.value.length)
  }

  const editButton = (id: string): HTMLElement | null =>
    thread.querySelector<HTMLElement>(
      `[data-ink-thread-edit][data-for="${CSS.escape(id)}"]`
    )

  /** Leaves the edit; focus goes to the comment's Edit button. */
  function endEdit(): void {
    if (!editing) return
    const { id } = editing
    editing = null
    const n = shown()
    if (!n) return
    renderThread(n)
    editButton(id)?.focus()
  }

  function shown(): ThreadRoot | null {
    const a = current ? store.get(current) : undefined
    return a && isThreadRoot(a) ? a : null
  }

  function target(): ThreadRoot | null {
    const list = store.list.get()
    const id = activated.get()
    const a = id === null ? undefined : list.find((x) => x.id === id)
    return a ? threadRoot(list, a) : null
  }

  const editingRoot = (n: ThreadRoot): boolean => writesRoot(n)

  /** A note that closing now would remove. */
  function isEmptyRoot(n: ThreadRoot): boolean {
    return !written.has(n.id) && isAbandonedNote(n, store.list.get())
  }

  function dropIfEmpty(id: string): void {
    const list = store.list.get()
    const a = list.find((x) => x.id === id)
    if (!a || dropped.has(id) || written.has(id) || !isAbandonedNote(a, list)) return
    dropped.add(id)
    store.remove(id)
  }

  function renderThread(n: ThreadRoot): void {
    const items = threadOf(store.list.get(), n)
    if (editingRoot(n) && items.length === 1) {
      // No list is shown, so nothing in it is edited.
      editing = null
      thread.remove()
      return
    }
    const { messages: m, locale } = messages.get()
    // An edit ends when its comment is gone or its text can no longer be changed.
    const edited = editing ? items.find((a) => a.id === editing?.id) : undefined
    if (editing && (!edited || !store.canEditText(edited))) editing = null
    const box = editing
    // Re-inserting the box drops its focus, and a new Edit button replaces the focused one:
    // focus is given back to either.
    const active = document.activeElement as HTMLElement | null
    const focused = box && active && box.element.contains(active) ? active : null
    const focusedEdit = active?.matches('[data-ink-thread-edit]')
      ? (active.getAttribute('data-for') ?? undefined)
      : undefined
    thread.replaceChildren(
      ...items.map((a) =>
        threadItem(a, m, locale, {
          editor: box?.id === a.id ? box.element : undefined,
          edit: store.canEditText(a) ? () => startEdit(a.id) : undefined,
        })
      )
    )
    if (!thread.isConnected) popover.panel.prepend(thread)
    if (focused) focused.focus()
    else if (focusedEdit !== undefined && thread.contains(active) === false)
      editButton(focusedEdit)?.focus()
  }

  function update(): void {
    const n = target()
    const id = n?.id ?? null
    if (id === current) {
      if (n && form) {
        renderThread(n)
        form.sync(n)
      }
      return
    }
    const previous = current
    current = id
    editing = null
    if (n) {
      const hadFocus = popover.panel.contains(document.activeElement)
      const opening = popover.panel.hidden
      form = createThreadForm(n, words, store, {
        submit,
        remove: removeThread,
        close,
      })
      popover.panel.replaceChildren(form.element)
      popover.panel.setAttribute('aria-label', threadPopoverLabel(n, words()))
      renderThread(n)
      popover.show(n.id)
      if ((opening || hadFocus) && !popover.panel.hidden) form.textarea.focus()
    } else {
      form = null
      popover.hide()
    }
    // Activation moved on from a note that never got any text: drop it. This can re-enter
    // `update`, which finds `current` already settled.
    if (previous !== null) dropIfEmpty(previous)
  }

  function submit(text: string): void {
    const n = shown()
    if (!n) return
    written.add(n.id)
    if (editingRoot(n)) store.update(n.id, { contents: text })
    else
      store.add({
        type: 'text',
        page: n.page,
        rect: n.rect,
        contents: text,
        inReplyTo: n.id,
      })
  }

  /** Roots that cannot be removed: Delete is not offered for them. */
  function removeThread(): void {
    const n = shown()
    if (!n || !store.canRemove(n)) return
    focusReturn.beforeRemove(popover.anchor)
    dropped.add(n.id)
    store.remove(n.id)
    activated.set(null)
  }

  function close(): void {
    const n = shown()
    if (n && isEmptyRoot(n)) focusReturn.beforeRemove(popover.anchor)
    // `update` hides the popover and drops the note if it is still empty.
    activated.set(null)
  }

  /** New words or locale: the open thread relabels in place; the draft and focus stay. */
  function relabel(): void {
    const n = shown()
    if (!n || !form) return
    popover.panel.setAttribute('aria-label', threadPopoverLabel(n, words()))
    editing?.relabel()
    renderThread(n)
    form.sync(n)
  }

  const stops = [
    store.list.subscribe(update),
    activated.subscribe(update),
    messages.subscribe(relabel),
  ]
  update()

  return {
    destroy() {
      for (const stop of stops) stop()
      popover.destroy()
    },
  }
}

function threadItem(
  a: Annotation,
  m: InkMessages,
  locale: string | undefined,
  opts: {
    /** The box editing this comment's text, shown in place of the text. */
    editor: HTMLElement | undefined
    /** Starts an edit of this comment's text; absent when its text cannot be changed. */
    edit: (() => void) | undefined
  }
): HTMLLIElement {
  const editButton =
    opts.edit && !opts.editor
      ? h(
          'button',
          {
            type: 'button',
            class: 'ink-thread-edit',
            'data-ink-thread-edit': '',
            'data-for': a.id,
            'aria-label': m.notes.editComment,
          },
          m.notes.edit
        )
      : undefined
  editButton?.addEventListener('click', opts.edit!)
  return h(
    'li',
    {
      class: 'ink-thread-item',
      'data-ink-thread-item': '',
      ...(a.inReplyTo ? { 'data-reply': '' } : {}),
    },
    h('span', { class: 'ink-thread-author' }, a.author ?? m.notes.anonymous),
    h(
      'time',
      { class: 'ink-thread-time', datetime: a.createdAt },
      formatDate(Date.parse(a.createdAt), locale)
    ),
    ...(editButton ? [editButton] : []),
    opts.editor ?? h('p', { class: 'ink-thread-text' }, a.contents ?? '')
  )
}

interface CommentEditor {
  /** The comment being edited. */
  readonly id: string
  readonly element: HTMLFormElement
  readonly textarea: HTMLTextAreaElement
  /** Takes the words now. */
  relabel(): void
}

/**
 * The box that edits one comment's text: it starts with the text as it is, and Save is offered
 * once the trimmed text is not empty and differs from it.
 */
function createCommentEditor(
  a: Annotation,
  words: () => InkMessages,
  actions: { save: (text: string) => void; cancel: () => void }
): CommentEditor {
  const before = a.contents ?? ''
  const textarea = h('textarea', { rows: '2' })
  textarea.value = before
  const save = h('button', { type: 'submit' })
  const cancel = button(words().notes.cancel, actions.cancel)
  const element = h(
    'form',
    { class: 'ink-thread-edit-form', 'data-ink-thread-edit-form': '' },
    textarea,
    h('div', { class: 'ink-thread-actions' }, save, cancel)
  )
  const syncSave = (): void => {
    const text = textarea.value.trim()
    save.disabled = !text || text === before.trim()
  }
  textarea.addEventListener('input', syncSave)
  textarea.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return
    // The popover stays: Escape here leaves the edit only.
    e.preventDefault()
    e.stopPropagation()
    actions.cancel()
  })
  element.addEventListener('submit', (e) => {
    e.preventDefault()
    // The reply form around the thread is not this one's to submit.
    e.stopPropagation()
    const text = textarea.value.trim()
    if (!text || text === before.trim()) return
    actions.save(text)
  })
  function relabel(): void {
    const m = words()
    textarea.setAttribute('aria-label', m.notes.editComment)
    save.textContent = m.notes.save
    cancel.textContent = m.notes.cancel
  }
  relabel()
  syncSave()
  return { id: a.id, element, textarea, relabel }
}

interface ThreadForm {
  readonly element: HTMLFormElement
  readonly textarea: HTMLTextAreaElement
  /**
   * Follows the root's state, "Comment" while its own text is empty and "Reply" after, and the
   * words now.
   */
  sync(n: ThreadRoot): void
}

/**
 * Whether the form writes the root's own text, not a reply: an empty, unlocked note or markup of
 * the session's. A note from the file keeps the text its author gave it, empty or not: what is
 * typed in its thread is a reply.
 */
function writesRoot(n: ThreadRoot): boolean {
  return n.source !== 'pdf' && n.locked !== true && !n.contents?.trim()
}

function createThreadForm(
  n: ThreadRoot,
  words: () => InkMessages,
  store: AnnotationStore,
  actions: { submit: (text: string) => void; remove: () => void; close: () => void }
): ThreadForm {
  const textarea = h('textarea', { rows: '2' })
  const send = h('button', { type: 'submit' })
  const remove = button(threadDeleteLabel(n, words()), actions.remove)
  const closeButton = button(words().notes.close, actions.close)
  const actionRow = h('div', { class: 'ink-thread-actions' }, send, remove, closeButton)
  /** Why the root cannot be changed, for one of the file's that is locked. */
  const locked = h('p', { class: 'ink-thread-locked', 'data-ink-thread-locked': '' })
  const element = h(
    'form',
    { class: 'ink-thread-reply', 'data-ink-thread-reply': '' },
    textarea,
    actionRow
  )
  const syncSend = (): void => {
    send.disabled = !textarea.value.trim()
  }
  textarea.addEventListener('input', syncSend)
  element.addEventListener('submit', (e) => {
    e.preventDefault()
    const text = textarea.value.trim()
    if (!text) return
    // Cleared first: the store change re-renders the thread straight away.
    textarea.value = ''
    syncSend()
    actions.submit(text)
  })

  function sync(root: ThreadRoot): void {
    const m = words()
    const label = writesRoot(root) ? m.notes.comment : m.notes.reply
    textarea.setAttribute('aria-label', label)
    textarea.placeholder = label
    send.textContent = label
    remove.textContent = threadDeleteLabel(root, m)
    closeButton.textContent = m.notes.close
    const refused = !store.canRemove(root)
    if (refused) remove.remove()
    else if (!remove.isConnected) send.after(remove)
    const sentence = fileLockSentence(root, m, !refused)
    if (sentence === undefined) locked.remove()
    else {
      locked.textContent = sentence
      if (!locked.isConnected) element.prepend(locked)
    }
  }
  sync(n)
  syncSend()
  return { element, textarea, sync }
}
