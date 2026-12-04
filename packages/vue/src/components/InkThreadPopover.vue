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
 */
import { formatDate, isAbandonedNote, threadOf, threadRoot } from '@inkbar/core'
import { fileLockSentence, threadDeleteLabel, threadPopoverLabel } from '@inkbar/core/dom'
import { PopoverContent, PopoverPortal, PopoverRoot } from 'reka-ui'
import { computed, ref, watch } from 'vue'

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

const draft = ref('')
const noteId = () => note.value?.id
// Synchronous, so a render for another thread never shows the old draft.
watch(noteId, () => (draft.value = ''), { flush: 'sync' })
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
              <p class="ink-thread-text">{{ item.contents }}</p>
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
