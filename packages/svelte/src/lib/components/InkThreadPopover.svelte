<script module lang="ts">
  import type { ThreadPopoverSlotProps } from '@inkbar/core/dom'
  import type { Snippet } from 'svelte'

  export interface InkThreadPopoverProps {
    children?: Snippet<[ThreadPopoverSlotProps]> | undefined
  }
</script>

<script lang="ts">
  /*
   * The thread for the activated note or text markup, anchored to the root's overlay
   * element. Activating a reply opens the whole thread from its root. Closing (Close, Escape,
   * a press outside) clears `activated`.
   *
   * A new note, or a highlight, has no text. While its root is empty (and unlocked) the
   * default form writes the root's own `contents`, labelled "Comment", and the thread list
   * stays hidden until there is something in it; after that the form adds replies. Closing a
   * note that is still empty and has no replies removes it, so an abandoned note does not stay
   * on the page. Markup stays: the mark is the point.
   *
   * A root from the file that is locked, or whose text is, says why in one sentence
   * (`p.ink-thread-locked`) at the top of the form, as core's popover does.
   *
   * In the default content, each comment whose text the store lets change (`canEditText`) has
   * an Edit button. It swaps the comment's text for a box holding it, with Save and Cancel; one
   * comment is edited at a time. The box, its draft and its focus stay while the list changes,
   * and go when the thread changes, the comment leaves the list or its text becomes locked.
   * Escape in the box cancels the edit and leaves the popover open.
   */
  import { formatDate, isAbandonedNote, threadOf, threadRoot } from '@inkbar/core'
  import {
    fileLockSentence,
    threadDeleteLabel,
    threadPopoverLabel,
  } from '@inkbar/core/dom'
  import { Popover } from 'bits-ui'
  import { tick, untrack } from 'svelte'
  import { SvelteSet } from 'svelte/reactivity'

  import { useInkContext } from '../context.js'
  import { useAnnotations } from '../hooks/useAnnotations.svelte.js'

  import { useAnnotationElement } from './annotation-element.svelte.js'
  import { keepOpenOnAnnotation, useFocusReturn } from './popover-focus.js'
  import ThreadForm from './ThreadForm.svelte'

  import type { Annotation, ThreadRoot } from '@inkbar/core'

  let { children }: InkThreadPopoverProps = $props()

  const ctx = useInkContext('InkThreadPopover')
  const store = useAnnotations()

  const note = $derived.by<ThreadRoot | null>(() => {
    const a = ctx.activated
      ? store.annotations.find((x) => x.id === ctx.activated)
      : undefined
    return a ? threadRoot(store.annotations, a) : null
  })
  const anchorRef = useAnnotationElement(
    () => ctx.rootEl,
    () => note?.id ?? null
  )
  const anchor = $derived(anchorRef.current)
  const focusReturn = useFocusReturn(ctx)
  const open = $derived(note !== null && anchor !== null)
  /** The root, then every reply below it, depth first, each level in creation order. */
  const thread = $derived<Annotation[]>(note ? threadOf(store.annotations, note) : [])
  /**
   * The root cannot be removed, or its text changed, as core's store decides in its mode (the
   * replies that would go with it included). Read with the list, so a change to the thread is
   * seen.
   */
  const fixed = $derived.by(() => {
    const doc = ctx.document?.annotations
    return (
      note !== null && store.annotations.length >= 0 && (!doc || !doc.canRemove(note))
    )
  })
  /** Why the root cannot be changed, for one of the file's that is locked. */
  const lockSentence = $derived(
    note ? fileLockSentence(note, ctx.messages, !fixed) : undefined
  )
  const textFixed = $derived.by(() => {
    const doc = ctx.document?.annotations
    return note !== null && (!doc || !doc.canEditText(note))
  })
  /**
   * True while the default form writes the root's own text rather than a reply: an empty,
   * unlocked root of the session's. A note from the file keeps its author's text: what is typed
   * in its thread is a reply.
   */
  const editingRoot = $derived(
    note !== null &&
      note.source !== 'pdf' &&
      note.locked !== true &&
      !note.contents?.trim()
  )

  /**
   * The comments of the thread whose text can be changed, as core's store decides. Read with
   * the list, so a change to the thread or to a lock is seen. No store: none.
   * A lone, empty root of the session's shows no list, so nothing in it is edited.
   */
  const editable = $derived.by<ReadonlySet<string>>(() => {
    const doc = ctx.document?.annotations
    const listShown = !editingRoot || thread.length > 1
    return new SvelteSet(
      doc && listShown ? thread.filter((a) => doc.canEditText(a)).map((a) => a.id) : []
    )
  })
  /** The comment whose text is being edited, and its text when the edit began. */
  let editing = $state<{ id: string; before: string } | null>(null)
  let editDraft = $state('')
  /**
   * An edit ends when the popover moves to another thread, its comment is gone or its text can
   * no longer be changed. The box goes in the same render; the state is cleared after it.
   */
  const editingId = $derived(editing && editable.has(editing.id) ? editing.id : null)
  $effect(() => {
    if (editing && editingId === null) editing = null
  })
  /** Save is offered once the trimmed text is not empty and differs from the comment's. */
  const editUnchanged = $derived.by(() => {
    const text = editDraft.trim()
    return !text || text === editing?.before.trim()
  })
  /** The popover's content element. */
  let content = $state<HTMLElement | null>(null)

  /**
   * Roots this popover wrote text or a reply for. In controlled mode the write is a proposal
   * the host may not have applied yet, so the applied list still shows the note empty; these
   * are never dropped as abandoned. Bookkeeping only: nothing renders from it.
   */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const written = new Set<string>()
  /** Notes this popover has already asked to remove, so a slow host is asked once. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const dropped = new Set<string>()

  /** Removes an unlocked root note with no text and no replies. True when it did. */
  function dropIfEmpty(id: string): boolean {
    const a = store.annotations.find((x) => x.id === id)
    if (
      !a ||
      dropped.has(id) ||
      written.has(id) ||
      !isAbandonedNote(a, store.annotations)
    )
      return false
    dropped.add(id)
    store.remove(id)
    return true
  }

  // Activation moved on from a note that never got any text: drop it.
  let previousId: string | undefined
  $effect(() => {
    const id = note?.id
    const previous = previousId
    if (previous === id) return
    previousId = id
    if (previous !== undefined) untrack(() => dropIfEmpty(previous))
  })

  function reply(text: string): void {
    const root = note
    const contents = text.trim()
    if (!root || !contents) return
    written.add(root.id)
    store.add({
      type: 'text',
      page: root.page,
      rect: root.rect,
      contents,
      inReplyTo: root.id,
    })
  }
  /** A note that closing now would remove. */
  function isEmptyRoot(root: ThreadRoot): boolean {
    return !written.has(root.id) && isAbandonedNote(root, store.annotations)
  }
  function close(): void {
    const root = note
    if (root && store.annotations.some((a) => a.id === root.id) && isEmptyRoot(root)) {
      focusReturn.beforeRemove(anchor)
      dropIfEmpty(root.id)
    }
    ctx.setActivated(null)
  }
  function updateContents(contents: string): void {
    if (!note || textFixed) return
    if (contents.trim()) written.add(note.id)
    store.update(note.id, { contents })
  }
  /** Roots that cannot be removed: removing one does nothing and keeps the popover. */
  function removeThread(): void {
    const root = note
    if (!root || fixed) return
    focusReturn.beforeRemove(anchor)
    // Under a slow controlled host the root stays listed for a while; it is not asked for again.
    dropped.add(root.id)
    store.remove(root.id)
    ctx.setActivated(null)
  }
  function onOpenChange(next: boolean): void {
    if (!next) close()
  }

  function startEdit(item: Annotation): void {
    if (!editable.has(item.id)) return
    const before = item.contents ?? ''
    editing = { id: item.id, before }
    editDraft = before
    void tick().then(() => {
      const textarea = content?.querySelector<HTMLTextAreaElement>(
        '[data-ink-thread-edit-form] textarea'
      )
      if (!textarea) return
      textarea.focus()
      // The caret goes to the end: an edit most often fixes a word, not the whole text.
      textarea.setSelectionRange(textarea.value.length, textarea.value.length)
    })
  }
  /** Leaves the edit; focus goes to the comment's Edit button. */
  function endEdit(): void {
    const id = editingId
    if (id === null) return
    editing = null
    void tick().then(() =>
      content
        ?.querySelector<HTMLElement>(
          `[data-ink-thread-edit][data-for="${CSS.escape(id)}"]`
        )
        ?.focus()
    )
  }
  function saveEdit(e: SubmitEvent): void {
    e.preventDefault()
    // The reply form below the thread is not this one's to submit.
    e.stopPropagation()
    const id = editingId
    if (!note || id === null || editUnchanged) return
    written.add(note.id)
    endEdit()
    store.update(id, { contents: editDraft.trim() })
  }
  /** Escape in the edit box leaves the edit only: the popover stays. */
  function onEditKeydown(e: KeyboardEvent): void {
    if (e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    endEdit()
  }
  /**
   * Focus goes to the form's text box on opening, not to the first Edit button above it. A
   * host's snippet has no such form and keeps the library's choice.
   */
  function onOpenAutoFocus(e: Event): void {
    focusReturn.onOpenAutoFocus(e)
    // The content also opens again when core replaces the annotation's element, which can
    // happen during an edit: focus then stays in the edit box.
    const textarea =
      content?.querySelector<HTMLElement>('[data-ink-thread-edit-form] textarea') ??
      content?.querySelector<HTMLElement>('[data-ink-thread-reply] textarea')
    if (!textarea) return
    e.preventDefault()
    textarea.focus()
  }
</script>

<svelte:document
  onpointerdowncapture={(e) =>
    open && focusReturn.onPressOutside(e, '[data-ink-thread-popover]', close)}
  onpointerup={focusReturn.onPressEnd}
  onpointercancel={focusReturn.onPressEnd}
/>

<Popover.Root bind:open={() => open, onOpenChange}>
  <Popover.Portal>
    {#if note && anchor}
      <Popover.Content
        bind:ref={content}
        class="ink-thread-popover"
        data-ink-thread-popover=""
        role="dialog"
        side="right"
        sideOffset={8}
        collisionPadding={8}
        aria-label={threadPopoverLabel(note, ctx.messages)}
        customAnchor={anchor}
        onInteractOutside={keepOpenOnAnnotation}
        {onOpenAutoFocus}
        onCloseAutoFocus={(e) => focusReturn.onCloseAutoFocus(e, anchor)}
      >
        {#if children}
          {@render children({
            root: note,
            replies: thread.slice(1),
            reply,
            update: updateContents,
            remove: removeThread,
            close,
            lockSentence,
          })}
        {:else}
          {#if !editingRoot || thread.length > 1}
            <ol class="ink-thread" data-ink-thread="">
              {#each thread as item (item.id)}
                <li
                  class="ink-thread-item"
                  data-ink-thread-item=""
                  data-reply={item.inReplyTo ? '' : undefined}
                >
                  <span class="ink-thread-author"
                    >{item.author ?? ctx.messages.notes.anonymous}</span
                  >
                  <time class="ink-thread-time" datetime={item.createdAt}>
                    {formatDate(Date.parse(item.createdAt), ctx.locale)}
                  </time>
                  {#if editable.has(item.id) && editingId !== item.id}
                    <button
                      type="button"
                      class="ink-thread-edit"
                      data-ink-thread-edit=""
                      data-for={item.id}
                      aria-label={ctx.messages.notes.editComment}
                      onclick={() => startEdit(item)}>{ctx.messages.notes.edit}</button
                    >
                  {/if}
                  {#if editingId === item.id}
                    <form
                      class="ink-thread-edit-form"
                      data-ink-thread-edit-form=""
                      onsubmit={saveEdit}
                    >
                      <textarea
                        bind:value={editDraft}
                        aria-label={ctx.messages.notes.editComment}
                        rows="2"
                        onkeydown={onEditKeydown}></textarea>
                      <div class="ink-thread-actions">
                        <button type="submit" disabled={editUnchanged}
                          >{ctx.messages.notes.save}</button
                        >
                        <button type="button" onclick={endEdit}
                          >{ctx.messages.notes.cancel}</button
                        >
                      </div>
                    </form>
                  {:else}
                    <p class="ink-thread-text">{item.contents}</p>
                  {/if}
                </li>
              {/each}
            </ol>
          {/if}
          <!-- Keyed by root: moving to another thread starts with an empty draft at once. -->
          {#key note.id}
            <ThreadForm
              {editingRoot}
              locked={fixed}
              {lockSentence}
              deleteLabel={threadDeleteLabel(note, ctx.messages)}
              onSubmit={(text) => (editingRoot ? updateContents(text) : reply(text))}
              onRemove={removeThread}
              onClose={close}
            />
          {/key}
        {/if}
      </Popover.Content>
    {/if}
  </Popover.Portal>
</Popover.Root>
