<script setup lang="ts">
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
 *
 * In the default content, each comment whose text the store lets change (`canEditText`) has an
 * Edit button. It swaps the comment's text for a box holding it, with Save and Cancel; one
 * comment is edited at a time. The box, its draft and its focus stay while the list changes, and
 * go when the thread changes, the comment leaves the list or its text becomes locked. Escape in
 * the box cancels the edit and leaves the popover open.
 */
import { formatDate, isAbandonedNote, threadOf, threadRoot } from '@inkbar/core'
import { fileLockSentence, threadDeleteLabel, threadPopoverLabel } from '@inkbar/core/dom'
import { PopoverContent, PopoverPortal, PopoverRoot } from 'reka-ui'
import { computed, nextTick, ref, watch } from 'vue'

import { useAnnotations } from '../composables/useAnnotations'
import { injectInkContext } from '../context'

import { useAnnotationElement } from './annotation-element'
import { keepOpenOnAnnotation, useFocusReturn } from './popover-focus'

import type { Annotation, ThreadRoot } from '@inkbar/core'
import type { ThreadPopoverSlotProps } from '@inkbar/core/dom'

export type { ThreadPopoverSlotProps } from '@inkbar/core/dom'

defineSlots<{ default?(props: ThreadPopoverSlotProps): unknown }>()

const ctx = injectInkContext()
const messages = ctx.messages
const locale = ctx.locale
const { annotations, add, update, remove } = useAnnotations()

const find = (id: string | undefined) =>
  id ? annotations.value.find((a) => a.id === id) : undefined

const note = computed<ThreadRoot | null>(() => {
  const a = find(ctx.activated.value ?? undefined)
  return a ? threadRoot(annotations.value, a) : null
})
const anchor = useAnnotationElement(
  ctx,
  computed(() => note.value?.id ?? null)
)
const focusReturn = useFocusReturn(ctx)
const open = computed(() => note.value !== null && anchor.value !== null)
const thread = computed<Annotation[]>(() =>
  note.value ? threadOf(annotations.value, note.value) : []
)

/**
 * The root cannot be removed, or its text changed, as core's store decides in its mode (the
 * replies that would go with it included). Read with the list, so a change to the thread is seen.
 */
const fixed = computed(() => {
  const root = note.value
  const store = ctx.document.value?.annotations
  return (
    root !== null && annotations.value.length >= 0 && (!store || !store.canRemove(root))
  )
})
const textFixed = computed(() => {
  const root = note.value
  const store = ctx.document.value?.annotations
  return root !== null && (!store || !store.canEditText(root))
})
/** Why the root cannot be changed, for one of the file's that is locked. */
const lockSentence = computed(() =>
  note.value ? fileLockSentence(note.value, messages.value, !fixed.value) : undefined
)
/**
 * True while the default form writes the root's own text rather than a reply: an empty,
 * unlocked root of the session's. A note from the file keeps its author's text: what is typed
 * in its thread is a reply.
 */
const editingRoot = computed(() => {
  const root = note.value
  return (
    root !== null &&
    root.source !== 'pdf' &&
    root.locked !== true &&
    !root.contents?.trim()
  )
})

/**
 * The comments of the thread whose text can be changed, as core's store decides. Read with the
 * list, so a change to the thread or to a lock is seen. No store: none.
 * A lone, empty root of the session's shows no list, so nothing in it is edited.
 */
const editable = computed<ReadonlySet<string>>(() => {
  const store = ctx.document.value?.annotations
  const listShown = !editingRoot.value || thread.value.length > 1
  return new Set(
    store && listShown
      ? thread.value.filter((a) => store.canEditText(a)).map((a) => a.id)
      : []
  )
})

const draft = ref('')
/** The comment whose text is being edited, and its text when the edit began. */
const editing = ref<{ id: string; before: string } | null>(null)
const editDraft = ref('')
const noteId = () => note.value?.id
// Synchronous, so a render for another thread never shows the old draft or the old edit.
watch(
  noteId,
  () => {
    draft.value = ''
    editing.value = null
  },
  { flush: 'sync' }
)
// An edit ends when its comment is gone or its text can no longer be changed.
watch(
  editable,
  (ids) => {
    if (editing.value && !ids.has(editing.value.id)) editing.value = null
  },
  { flush: 'sync' }
)
watch(noteId, (_next, previous) => {
  // Activation moved on from a note that never got any text: drop it.
  if (previous !== undefined) dropIfEmpty(previous)
})

/**
 * Roots this popover wrote text or a reply for. In controlled mode the write is a proposal
 * the host may not have applied yet, so the applied list still shows the note empty; these
 * are never dropped as abandoned.
 */
const written = new Set<string>()
/** Notes this popover has already asked to remove, so a slow host is asked once. */
const dropped = new Set<string>()

/** Removes an unlocked root note with no text and no replies. True when it did. */
function dropIfEmpty(id: string): boolean {
  const a = find(id)
  if (!a || dropped.has(id) || written.has(id) || !isAbandonedNote(a, annotations.value))
    return false
  dropped.add(id)
  remove(id)
  return true
}

function reply(text: string): void {
  const root = note.value
  const contents = text.trim()
  if (!root || !contents) return
  written.add(root.id)
  add({ type: 'text', page: root.page, rect: root.rect, contents, inReplyTo: root.id })
  draft.value = ''
}
function close(): void {
  const root = note.value
  if (root && find(root.id) && isEmptyRoot(root)) {
    focusReturn.beforeRemove(anchor.value)
    dropIfEmpty(root.id)
  }
  ctx.setActivated(null)
}
/** A note that closing now would remove. */
function isEmptyRoot(root: ThreadRoot): boolean {
  return !written.has(root.id) && isAbandonedNote(root, annotations.value)
}
function submit(): void {
  const text = draft.value.trim()
  if (!text) return
  if (editingRoot.value) {
    updateContents(text)
    draft.value = ''
  } else reply(text)
}
/** Roots that cannot be removed: removing one does nothing and keeps the popover. */
function removeThread(): void {
  const root = note.value
  if (!root || fixed.value) return
  focusReturn.beforeRemove(anchor.value)
  // Under a slow controlled host the root stays listed for a while; it is not asked for again.
  dropped.add(root.id)
  remove(root.id)
  ctx.setActivated(null)
}
function updateContents(contents: string): void {
  if (!note.value || textFixed.value) return
  if (contents.trim()) written.add(note.value.id)
  update(note.value.id, { contents })
}
function onOpenChange(next: boolean): void {
  if (!next) close()
}

/** The thread item an element of the default content is in. */
const itemOf = (el: EventTarget | null): HTMLElement | null =>
  el instanceof Element ? el.closest<HTMLElement>('[data-ink-thread-item]') : null

function startEdit(item: Annotation, event: Event): void {
  if (!editable.value.has(item.id)) return
  const li = itemOf(event.currentTarget)
  const before = item.contents ?? ''
  editing.value = { id: item.id, before }
  editDraft.value = before
  void nextTick(() => {
    const textarea = li?.querySelector('textarea')
    if (!textarea) return
    textarea.focus()
    // The caret goes to the end: an edit most often fixes a word, not the whole text.
    textarea.setSelectionRange(textarea.value.length, textarea.value.length)
  })
}
/** Leaves the edit; focus goes to the comment's Edit button. */
function endEdit(event: Event): void {
  if (!editing.value) return
  const li = itemOf(event.currentTarget)
  editing.value = null
  void nextTick(() => li?.querySelector<HTMLElement>('[data-ink-thread-edit]')?.focus())
}
/** Save is offered once the trimmed text is not empty and differs from the comment's. */
const editUnchanged = computed(() => {
  const text = editDraft.value.trim()
  return !text || text === editing.value?.before.trim()
})
function saveEdit(event: Event): void {
  const root = note.value
  const edit = editing.value
  if (!root || !edit || editUnchanged.value) return
  written.add(root.id)
  endEdit(event)
  update(edit.id, { contents: editDraft.value.trim() })
}
/** Escape in the edit box leaves the edit only: the popover stays. */
function keepOpenWhileEditing(event: KeyboardEvent): void {
  if (
    event.target instanceof Element &&
    event.target.closest('[data-ink-thread-edit-form]')
  )
    event.preventDefault()
}
/**
 * Focus goes to the form's text box on opening, not to the first Edit button above it. A host's
 * slot content has no such form and keeps the library's choice.
 */
function focusForm(event: Event): void {
  // The content also opens again when core replaces the annotation's element, which can happen
  // during an edit: focus then stays in the edit box.
  const textarea =
    event.target instanceof Element
      ? (event.target.querySelector<HTMLElement>(
          '[data-ink-thread-edit-form] textarea'
        ) ?? event.target.querySelector<HTMLElement>('[data-ink-thread-reply] textarea'))
      : null
  if (!textarea) return
  event.preventDefault()
  textarea.focus()
}
</script>

<template>
  <PopoverRoot :open="open" @update:open="onOpenChange">
    <PopoverPortal>
      <PopoverContent
        v-if="note && anchor"
        :reference="anchor"
        class="ink-thread-popover"
        data-ink-thread-popover
        side="right"
        :side-offset="8"
        :collision-padding="8"
        v-bind="{ 'aria-label': threadPopoverLabel(note, messages) }"
        @interact-outside="keepOpenOnAnnotation"
        @escape-key-down="keepOpenWhileEditing"
        @open-auto-focus="focusForm"
        @close-auto-focus="focusReturn.onCloseAutoFocus($event, anchor)"
      >
        <slot
          :root="note"
          :replies="thread.slice(1)"
          :reply="reply"
          :update="updateContents"
          :remove="removeThread"
          :close="close"
          :lock-sentence="lockSentence"
        >
          <ol v-if="!editingRoot || thread.length > 1" class="ink-thread" data-ink-thread>
            <li
              v-for="item in thread"
              :key="item.id"
              class="ink-thread-item"
              data-ink-thread-item
              :data-reply="item.inReplyTo ? '' : undefined"
            >
              <span class="ink-thread-author">{{
                item.author ?? messages.notes.anonymous
              }}</span>
              <time class="ink-thread-time" :datetime="item.createdAt">
                {{ formatDate(Date.parse(item.createdAt), locale) }}
              </time>
              <button
                v-if="editable.has(item.id) && editing?.id !== item.id"
                type="button"
                class="ink-thread-edit"
                data-ink-thread-edit
                :data-for="item.id"
                :aria-label="messages.notes.editComment"
                @click="startEdit(item, $event)"
              >
                {{ messages.notes.edit }}
              </button>
              <form
                v-if="editing?.id === item.id"
                class="ink-thread-edit-form"
                data-ink-thread-edit-form
                @submit.prevent.stop="saveEdit"
              >
                <textarea
                  v-model="editDraft"
                  :aria-label="messages.notes.editComment"
                  rows="2"
                  @keydown.esc.prevent.stop="endEdit"
                />
                <div class="ink-thread-actions">
                  <button type="submit" :disabled="editUnchanged">
                    {{ messages.notes.save }}
                  </button>
                  <button type="button" @click="endEdit">
                    {{ messages.notes.cancel }}
                  </button>
                </div>
              </form>
              <p v-else class="ink-thread-text">{{ item.contents }}</p>
            </li>
          </ol>
          <form class="ink-thread-reply" data-ink-thread-reply @submit.prevent="submit">
            <p
              v-if="lockSentence !== undefined"
              class="ink-thread-locked"
              data-ink-thread-locked
            >
              {{ lockSentence }}
            </p>
            <textarea
              v-model="draft"
              :aria-label="editingRoot ? messages.notes.comment : messages.notes.reply"
              rows="2"
              :placeholder="editingRoot ? messages.notes.comment : messages.notes.reply"
            />
            <div class="ink-thread-actions">
              <button type="submit" :disabled="!draft.trim()">
                {{ editingRoot ? messages.notes.comment : messages.notes.reply }}
              </button>
              <button v-if="!fixed" type="button" @click="removeThread">
                {{ threadDeleteLabel(note, messages) }}
              </button>
              <button type="button" @click="close">{{ messages.notes.close }}</button>
            </div>
          </form>
        </slot>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>
