<script setup lang="ts">
/*
 * The scroll element is handed to core's `mountViewer`, which builds the viewport, the page
 * layers, the tool controller and the keyboard shortcuts in it; Vue never renders children
 * into it. The engine reports each page host it mounts, and InkPage components rendered here
 * (they render nothing in place) teleport the page-error and custom-annotation slots into them.
 *
 * Two-way zoom and page: the viewport's own changes are reported through the context, and
 * the host's v-model values are applied only when they differ from the viewport's state, so
 * the echo of a reported value does nothing.
 *
 * Form fields render in the engine's form layer. A signature field's "Sign" opens
 * `InkSignFieldPopover`, and a form script's alert shows in `InkFormAlert`; both are mounted
 * here, so hosts compose nothing for them.
 */
import { mountViewer } from '@inkbar/core/dom'
import {
  computed,
  onBeforeUnmount,
  onBeforeUpdate,
  onMounted,
  shallowRef,
  useTemplateRef,
  watch,
} from 'vue'

import { toolIdsOf } from '../composables/useRegisteredTool'
import { injectInkContext } from '../context'
import { injectMessageStore } from '../message-store'
import { useReadable } from '../use-readable'

import InkFormAlert from './InkFormAlert.vue'
import InkPage from './InkPage.vue'
import InkPasswordDialog from './InkPasswordDialog.vue'
import InkSignFieldPopover from './InkSignFieldPopover.vue'

import type { AnnotationSlotProps, DraftSlotProps } from './annotation-slot'
import type { InkDocument, InkError } from '@inkbar/core'
import type {
  DraftState,
  FitPadding,
  FormsMode,
  LayoutMode,
  MarkSlotProps,
  PageMount,
  SignFieldRequest,
  ToolId,
  ViewerEngine,
  ViewRotation,
  ZoomValue,
} from '@inkbar/core/dom'

const props = withDefaults(
  defineProps<{
    mode?: LayoutMode
    rotation?: ViewRotation
    /** Gap between pages, CSS px. */
    gap?: number
    /**
     * The space the fit zooms keep around a page, CSS px: a number for every side, or `x`
     * (left and right) and `y` (above and below). Default: the gap. A change applies in place.
     */
    fitPadding?: FitPadding | undefined
    /** Pages kept mounted either side of the visible ones. */
    buffer?: number
    /** Pinch to zoom the pages. Off leaves the browser's own touch handling alone. */
    pinchZoom?: boolean
    /** False leaves the file's links out: no link elements and no Tab stops. Default true. */
    links?: boolean
    /**
     * What the pages do with the file's form fields: `'editable'` (the default), `'readonly'`
     * (values shown; no input, focus or Tab stop) or `'off'` (no field controls; the page shows
     * the fields as the file draws them).
     */
    forms?: FormsMode
    /**
     * Records keys (`<plugin>.<records>`) whose marks the `mark` slot renders. Without the slot,
     * the marks keep their default look.
     */
    customMarks?: readonly string[] | undefined
  }>(),
  {
    mode: 'continuous',
    rotation: 0,
    gap: 16,
    fitPadding: undefined,
    buffer: 2,
    pinchZoom: true,
    links: true,
    forms: 'editable',
    customMarks: undefined,
  }
)

const slots = defineSlots<{
  loading?(): unknown
  error?(props: { error: InkError }): unknown
  empty?(): unknown
  /**
   * Replaces the panel shown for a locked file while its dialog is closed. `promptPassword`
   * opens the dialog.
   */
  locked?(props: { incorrect: boolean; promptPassword: () => void }): unknown
  annotation?(props: AnnotationSlotProps): unknown
  /** Renders each mark of the records keys in `customMarks`, inside the container core draws. */
  mark?(props: MarkSlotProps): unknown
  /**
   * Rendered inside the box an area redaction or text box draws while it is dragged out.
   * `rect` is in CSS pixels relative to the page. It takes no pointer events.
   */
  draft?(props: DraftSlotProps): unknown
  /** Shown inside a page that failed to render. The rest of the document stays usable. */
  'page-error'?(props: { error: InkError; page: number }): unknown
}>()

const ctx = injectInkContext()
const messages = ctx.messages
const messageStore = injectMessageStore()
const scroll = useTemplateRef<HTMLElement>('scroll')

interface MountedPage {
  /** The engine build the host belongs to; part of the InkPage key. */
  build: number
  page: number
  host: HTMLElement
  mount: PageMount
  error: InkError | null
  /** Whether the build that mounted the page renders the annotation slot. */
  custom: boolean
}
/** A key per document, so the field menu and its dialog start afresh for each one. */
const documentKeys = new WeakMap<InkDocument, number>()
let documentKeyCount = 0
function documentKey(doc: InkDocument | null): number {
  if (!doc) return 0
  let key = documentKeys.get(doc)
  if (key === undefined) {
    key = ++documentKeyCount
    documentKeys.set(doc, key)
  }
  return key
}

/** Page hosts, mounts and errors the engine reported; InkPage renders Teleports for them. */
const pages = shallowRef<MountedPage[]>([])

const state = computed(() => ctx.status.value.state)
const error = computed<InkError | null>(() =>
  ctx.status.value.state === 'error' ? ctx.status.value.error : null
)

/** Whether the last locked result was a wrong password; kept while a retry loads. */
const incorrect = shallowRef(false)
watch(
  () => ctx.status.value,
  (s) => {
    if (s.state === 'locked') incorrect.value = s.incorrect
  },
  { immediate: true }
)
const prompt = computed(() => ctx.passwordPrompt.value)
const promptState = useReadable(() => prompt.value?.state ?? null, {
  asking: false,
  pending: false,
})
const asking = computed({
  get: () => promptState.value.asking,
  // Only the reader closes it this way; a success or a new source resets the prompt instead.
  set: (open) => {
    if (!open) cancelPrompt()
  },
})
/** The controls a host's own locked panel may hold, for focus after Cancel. */
const FOCUSABLE =
  'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
const unlock = useTemplateRef<HTMLElement>('unlock')
const lockedPanel = useTemplateRef<HTMLElement>('lockedPanel')
/** The reader cancelled: focus goes to the locked panel once it is there. */
let focusUnlock = false
/** The reader submitted a password: when it opens the document, focus must not be lost. */
let unlocking = false

function cancelPrompt(): void {
  prompt.value?.cancel()
  unlocking = false
  focusUnlock = true
}

/**
 * Focuses the locked panel: its unlock button, else the first control of a host's own panel,
 * else the document. False while the panel is not showing.
 */
function focusLocked(): boolean {
  const panel = lockedPanel.value
  if (!panel) return false
  const target =
    unlock.value ?? panel.querySelector<HTMLElement>(FOCUSABLE) ?? scroll.value
  target?.focus({ preventScroll: true })
  return target !== null
}

/** The dialog has closed: focus goes to the locked panel, or waits for it (see `focusUnlock`). */
function onCloseAutoFocus(e: Event): void {
  if (focusUnlock && focusLocked()) {
    focusUnlock = false
    e.preventDefault()
  } else if (unlocking && state.value === 'ready') {
    // The reader opened the document from the dialog: it takes the focus the dialog held.
    unlocking = false
    scroll.value?.focus({ preventScroll: true })
    e.preventDefault()
  }
}

function submitPassword(password: string): void {
  unlocking = true
  prompt.value?.submit(password)
}

// After the DOM update, so the locked panel is there to focus.
watch(
  [state, () => promptState.value.asking],
  ([st, isAsking]) => {
    if (st === 'locked') {
      // A wrong try leaves the dialog open and the document shut: nothing to move focus to.
      unlocking = false
      if (focusUnlock && !isAsking && focusLocked()) focusUnlock = false
    } else if (st !== 'loading') {
      // Ready, an error or no source: whatever focus was waiting for is moot.
      focusUnlock = false
      if (st !== 'ready') unlocking = false
    }
  },
  { flush: 'post' }
)
// A new source: the prompt resets while the file loads, so no try is waiting on it.
watch([() => promptState.value.pending, state], ([pending, st]) => {
  if (!pending && st === 'loading') unlocking = false
})
// The dialog is open again (the reader asked, or a new locked file): nothing waits to focus.
watch(
  () => promptState.value.asking,
  (isAsking) => {
    if (isAsking) focusUnlock = false
  }
)

const engine = shallowRef<ViewerEngine | null>(null)
/** The signature field whose menu is open. */
const signRequest = shallowRef<SignFieldRequest | null>(null)
/** The form script's message on show, and how many have been shown. */
const alertMessage = shallowRef<string | null>(null)
const alertsShown = shallowRef(0)
/** A download or print that could not write its copy shows its message in the same box. */
const stopFileMessages = ctx.onFileMessage((message) => {
  alertMessage.value = message
  alertsShown.value += 1
})
onBeforeUnmount(stopFileMessages)
/**
 * Numbered before each build starts, so the pages a build mounts carry its own number. A
 * rebuild gives each page a new host and mount, so pages from an earlier build must remount,
 * not be reused.
 */
let build = 0
/** Whether the current build renders the annotation slot. */
let custom = false
/** Whether the current build renders the draft slot. */
let customDrafts = false
/** The live draft the engine published, for the draft slot. */
const draft = shallowRef<DraftState | null>(null)
let stopDraft: (() => void) | undefined
let stops: (() => void)[] = []
/** The zoom and page last reported to the host. */
let lastReportedZoom: ZoomValue | undefined
let lastReportedPage: number | undefined

function teardown(): void {
  for (const stop of stops) stop()
  stops = []
  stopDraft?.()
  stopDraft = undefined
  draft.value = null
  // Unmounts every page, which empties `pages` through `onPageUnmount`.
  engine.value?.destroy()
  engine.value = null
  if (ctx.viewport.value) ctx.viewport.value = null
  if (ctx.tools.value) ctx.tools.value = null
  if (ctx.navigation.value) ctx.navigation.value = null
  if (ctx.engine.value) ctx.engine.value = null
  ctx.openedToolIds.value = null
  pages.value = []
  // Their fields and the document they came from are gone.
  signRequest.value = null
  alertMessage.value = null
}

function rebuild(opts: Parameters<ViewerEngine['rebuild']>[0]): void {
  const e = engine.value
  if (!e) return
  build += 1
  if (opts.customAnnotations !== undefined) custom = opts.customAnnotations
  if (opts.customDrafts !== undefined) customDrafts = opts.customDrafts
  e.rebuild(opts)
}

// Build for a new document or status; the previous engine is torn down first.
function setup(): void {
  teardown()
  lastReportedZoom = undefined
  lastReportedPage = undefined
  const doc = ctx.document.value
  const el = scroll.value
  if (!doc || !el || ctx.status.value.state !== 'ready') return
  let first = true
  build += 1
  custom = !!slots.annotation
  customDrafts = !!slots.draft
  // Opened on redacted bytes: the view of the document it replaced. It is handed over once, so
  // only this first build of the reopened document starts from it.
  const kept = ctx.keptView(doc)
  // The tools this viewer registers, from the same inputs; a later `tools` waits for a rebuild.
  ctx.openedToolIds.value = toolIdsOf(ctx.hostTools.value, ctx.pluginHost.value)
  engine.value = mountViewer({
    container: el,
    document: doc,
    zoom: kept?.zoom ?? ctx.zoomModel.value ?? 'fit-width',
    ...(kept
      ? { page: kept.page }
      : ctx.pageModel.value === undefined
        ? {}
        : { page: ctx.pageModel.value }),
    mode: kept?.mode ?? props.mode,
    rotation: kept?.rotation ?? props.rotation,
    gap: props.gap,
    ...(props.fitPadding === undefined ? {} : { fitPadding: props.fitPadding }),
    buffer: props.buffer,
    pinchZoom: props.pinchZoom,
    links: props.links,
    forms: props.forms,
    tool: kept?.tool ?? ctx.tool.value,
    ...(ctx.hostTools.value ? { tools: ctx.hostTools.value } : {}),
    // The engine adds the plugins' tools and layers, and decorates through the host, which
    // reads `decorateAnnotation` first.
    ...(ctx.pluginHost.value ? { plugins: ctx.pluginHost.value } : {}),
    // The engine draws the search matches on the pages.
    ...(ctx.search.value ? { search: ctx.search.value } : {}),
    // Read through, so the watch below can re-apply a new function without a rebuild.
    decorateAnnotation: (a) => ctx.decorateAnnotation.value?.(a),
    ...(ctx.toolStyle.value ? { toolStyle: ctx.toolStyle.value } : {}),
    toolHistory: { batch: (fn) => ctx.history.batch(fn) },
    toolOptions: ctx.toolOptions,
    fonts: [...ctx.fonts.value],
    signatureLibrary: () => ctx.signatures,
    customAnnotations: custom,
    customDrafts,
    // The root's message state, shared: a new `messages` or `locale` relabels in place.
    _messageState: messageStore,
    ...(ctx.formHighlight.value === undefined
      ? {}
      : { formHighlight: ctx.formHighlight.value }),
    ...(ctx.markFocus.value === undefined ? {} : { markFocus: ctx.markFocus.value }),
    // The field's own button again, while its menu is open, closes the menu.
    onSignField: (req) => {
      signRequest.value = signRequest.value?.widget === req.widget ? null : req
    },
    onAction: (a) => ctx.reportAction(a),
    // The document stopped reading: once per stop, as the root's `error` event.
    onError: (error) => ctx.reportError(error),
    onFormAlert: (message) => {
      alertMessage.value = message
      alertsShown.value += 1
    },
    onActivate: (id) => ctx.setActivated(id),
    onBuild: (vp, tc) => {
      ctx.viewport.value = vp
      ctx.tools.value = tc
      if (first) {
        // A new document starts from where the viewport opens (its zoom, on the first page:
        // `createViewport` always starts at page 0); only later changes are reported, the
        // restored page among them, since the engine has already scrolled to it.
        first = false
        lastReportedZoom = vp.zoom.get()
        lastReportedPage = 0
      }
      for (const stop of stops) stop()
      const reportZoom = (z: ZoomValue): void => {
        if (z === lastReportedZoom) return
        lastReportedZoom = z
        ctx.reportZoom(z)
      }
      const reportPage = (p: number): void => {
        if (p === lastReportedPage) return
        lastReportedPage = p
        ctx.reportPage(p)
      }
      // A tool that switches itself (a one-shot tool once used) is reported as a pick.
      const followTool = (id: ToolId): void => {
        if (id !== ctx.tool.value) ctx.setTool(id)
      }
      stops = [
        vp.zoom.subscribe(reportZoom),
        vp.currentPage.subscribe(reportPage),
        tc.active.subscribe(followTool),
      ]
      // Whatever the build restored is reported once; nothing is when it matched.
      reportZoom(vp.zoom.get())
      reportPage(vp.currentPage.get())
    },
    onPageMount: (page, mount, host) => {
      pages.value = [...pages.value, { build, page, host, mount, error: null, custom }]
    },
    onPageUnmount: (page) => {
      pages.value = pages.value.filter((p) => p.page !== page)
    },
    onPageError: (page, err) => {
      pages.value = pages.value.map((p) => (p.page === page ? { ...p, error: err } : p))
    },
  })
  ctx.engine.value = engine.value
  // The engine exists from here; its navigation lasts for its life, across rebuilds.
  ctx.navigation.value = engine.value.navigation
  // So is its draft, which the draft slot is teleported into.
  stopDraft = engine.value.draft.subscribe((d) => (draft.value = d))
}

onMounted(() => {
  ctx.viewportEl.value = scroll.value
  watch([() => ctx.document.value, () => ctx.status.value.state], setup, {
    immediate: true,
  })
})

// A new decorateAnnotation re-applies to the mounted annotation elements at once.
watch(
  () => ctx.decorateAnnotation.value,
  () => engine.value?.redecorate()
)
// The tint follows `formHighlight` in place, without a new document.
watch(
  () => ctx.formHighlight.value,
  (on) => engine.value?.setFormHighlight(on ?? true)
)
// Mark focus follows `markFocus` in place too.
watch(
  () => ctx.markFocus.value,
  (mode) => engine.value?.setMarkFocus(mode ?? 'tab')
)
// And the fit padding: the engine ignores a new object with the same lengths.
watch(
  () => props.fitPadding,
  (padding) => engine.value?.setFitPadding(padding)
)
watch(
  () => ctx.zoomModel.value,
  (z: ZoomValue | undefined) => {
    const vp = engine.value?.viewport
    if (vp && z !== undefined && z !== vp.zoom.get()) vp.setZoom(z)
  }
)
watch(
  () => ctx.pageModel.value,
  (p) => {
    const vp = engine.value?.viewport
    if (!vp || p === undefined || p === lastReportedPage) return
    if (p !== vp.currentPage.get()) vp.scrollToPage(p)
  }
)
watch(
  () => ctx.tool.value,
  (t) => {
    const tc = engine.value?.tools
    if (tc && tc.active.get() !== t) tc.set(t)
  }
)
watch(
  () => props.mode,
  (m) => engine.value?.viewport.setMode(m)
)
watch(
  () => props.rotation,
  (r) => engine.value?.viewport.setRotation(r)
)
// Gap, buffer, pinch zoom, links and forms are construction options: rebuild for the same document, keeping zoom and page.
// The slots are already updated when this runs, so it carries the annotation slot too: a slot
// toggle in the same tick is then recorded here and `onBeforeUpdate` finds nothing left to do.
watch(
  [
    () => props.gap,
    () => props.buffer,
    () => props.pinchZoom,
    () => props.links,
    () => props.forms,
  ],
  ([gap, buffer, pinchZoom, links, forms]) =>
    rebuild({
      gap,
      buffer,
      pinchZoom,
      links,
      forms,
      customAnnotations: !!slots.annotation,
      customDrafts: !!slots.draft,
    })
)

/**
 * Tells the plugin host which records keys the `mark` slot renders: none without the slot. The
 * host redraws the affected marks; the engine is not rebuilt.
 */
function syncCustomMarks(): void {
  ctx.pluginHost.value?.setCustomMarks(slots.mark ? (props.customMarks ?? []) : [])
}
watch([() => props.customMarks, () => ctx.pluginHost.value], syncCustomMarks, {
  immediate: true,
})

// Slots are not reactive, so a change to whether the annotation slot is given is caught here.
// `onBeforeUpdate` runs after the new slots are in place and before this render: the rebuild
// swaps `pages` for the new build's pages synchronously, so the render that follows never pairs
// the annotation slot with an overlay built without it (or the reverse). The rebuild keeps the
// scroll position.
onBeforeUpdate(() => {
  // A `mark` slot given or removed. The host skips a set equal to the last.
  syncCustomMarks()
  const next = !!slots.annotation
  const nextDrafts = !!slots.draft
  if (engine.value && (next !== custom || nextDrafts !== customDrafts))
    rebuild({ customAnnotations: next, customDrafts: nextDrafts })
})

onBeforeUnmount(() => {
  ctx.pluginHost.value?.setCustomMarks([])
  teardown()
  if (ctx.viewportEl.value === scroll.value) ctx.viewportEl.value = null
})
</script>

<template>
  <div class="ink-viewport-root" data-ink-viewport-root :data-state="state">
    <div v-if="state === 'loading'" class="ink-status" role="status" aria-live="polite">
      <slot name="loading">{{ messages.viewer.loading }}</slot>
    </div>
    <div v-else-if="error" class="ink-status ink-error" role="alert">
      <slot name="error" :error="error">
        <p class="ink-error-title">{{ messages.viewer.openFailed }}</p>
        <!-- The message comes from the PDF engine and is not written for readers: it stays
             off the page, on the code's tooltip. -->
        <p>
          <code class="ink-error-code" :title="error.message">{{ error.code }}</code>
        </p>
      </slot>
    </div>
    <div
      v-else-if="state === 'locked'"
      ref="lockedPanel"
      class="ink-status ink-locked"
      role="status"
    >
      <slot name="locked" :incorrect="incorrect" :prompt-password="() => prompt?.ask()">
        <p class="ink-locked-title">{{ messages.password.locked }}</p>
        <button
          ref="unlock"
          type="button"
          class="ink-button"
          data-ink-unlock
          @click="prompt?.ask()"
        >
          {{ messages.password.unlock }}
        </button>
      </slot>
    </div>
    <div v-else-if="state === 'idle'" class="ink-status ink-empty">
      <slot name="empty" />
    </div>
    <div
      ref="scroll"
      class="ink-scroll"
      data-ink-scroll
      tabindex="0"
      role="document"
      :aria-label="messages.viewer.document"
    />
    <InkPasswordDialog
      v-if="prompt"
      v-model:open="asking"
      :incorrect="incorrect"
      :pending="promptState.pending"
      @submit="submitPassword"
      @close-auto-focus="onCloseAutoFocus"
    />
    <InkPage
      v-for="p in pages"
      :key="`${p.build}:${p.page}`"
      :page="p.page"
      :host="p.host"
      :mount="p.mount"
      :error="p.error"
      :custom-annotations="p.custom"
      :custom-marks="!!slots.mark"
    >
      <template v-if="slots.annotation" #annotation="slotProps">
        <slot name="annotation" v-bind="slotProps" />
      </template>
      <template v-if="slots.mark" #mark="slotProps">
        <slot name="mark" v-bind="slotProps" />
      </template>
      <template v-if="slots['page-error']" #page-error="slotProps">
        <slot name="page-error" v-bind="slotProps" />
      </template>
    </InkPage>
    <Teleport v-if="draft && slots.draft" :to="draft.element">
      <slot name="draft" :tool="draft.tool" :rect="draft.rect" />
    </Teleport>
    <!-- Keyed by document, so the menu and its dialog start afresh for each one. -->
    <InkSignFieldPopover
      :key="documentKey(ctx.document.value)"
      :request="signRequest"
      @close="signRequest = null"
    />
    <InkFormAlert
      :message="alertMessage"
      :shown="alertsShown"
      :fallback="scroll"
      @close="alertMessage = null"
    />
  </div>
</template>
