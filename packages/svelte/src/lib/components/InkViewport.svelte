<script module lang="ts">
  import type { InkError } from '@inkbar/core'
  import type {
    AnnotationSlotProps,
    DraftSlotProps,
    FitPadding,
    FormsMode,
    LayoutMode,
    MarkSlotProps,
    ViewRotation,
  } from '@inkbar/core/dom'
  import type { Snippet } from 'svelte'
  import type { HTMLAttributes } from 'svelte/elements'

  export interface InkViewportProps extends Omit<
    HTMLAttributes<HTMLDivElement>,
    'children'
  > {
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
    loading?: Snippet | undefined
    empty?: Snippet | undefined
    error?: Snippet<[{ error: InkError }]> | undefined
    /**
     * Replaces the panel shown for a locked file while its dialog is closed. `promptPassword`
     * opens the dialog.
     */
    locked?: Snippet<[{ incorrect: boolean; promptPassword: () => void }]> | undefined
    annotation?: Snippet<[AnnotationSlotProps]> | undefined
    /**
     * Records keys (`<plugin>.<records>`) whose marks the `mark` snippet renders. Without the
     * snippet, the marks keep their default look.
     */
    customMarks?: readonly string[] | undefined
    /** Renders each mark of the records keys in `customMarks`, inside the container core draws. */
    mark?: Snippet<[MarkSlotProps]> | undefined
    /**
     * Rendered inside the box an area redaction or text box draws while it is dragged out.
     * `rect` is in CSS pixels relative to the page. It takes no pointer events.
     */
    draft?: Snippet<[DraftSlotProps]> | undefined
    /** Shown inside a page that failed to render. The rest of the document stays usable. */
    pageError?: Snippet<[{ error: InkError; page: number }]> | undefined
  }
</script>

<script lang="ts">
  /*
   * The scroll element is handed to core's `mountViewer`, which builds the viewport, the page
   * layers, the tool controller and the keyboard shortcuts in it; Svelte never renders children
   * into it. The engine reports each page host it mounts, and InkPage components rendered here
   * (they render nothing visible in place) portal the page-error, annotation and mark snippets
   * into them.
   *
   * Two-way zoom and page: the viewport's own changes are reported through the context, and
   * the host's props are applied only when they differ from the viewport's state, so the echo
   * of a reported value does nothing.
   *
   * Form fields render in the engine's form layer. A signature field's "Sign" opens
   * `InkSignFieldPopover`, and a form script's alert shows in `InkFormAlert`; both are mounted
   * here, so hosts compose nothing for them.
   */
  import { mountViewer } from '@inkbar/core/dom'
  import { untrack } from 'svelte'

  import { useInkContext } from '../context.js'
  import { toolIdsOf } from '../hooks/useRegisteredTool.svelte.js'
  import { useMessageStore } from '../message-store.js'
  import { useReadable } from '../use-readable.svelte.js'

  import InkFormAlert from './InkFormAlert.svelte'
  import InkPage from './InkPage.svelte'
  import InkPasswordDialog from './InkPasswordDialog.svelte'
  import InkSignFieldPopover from './InkSignFieldPopover.svelte'
  import { portal } from './portal.js'

  import type { InkDocument, InkStatus, Readable } from '@inkbar/core'
  import type {
    DraftState,
    PageMount,
    PasswordPromptState,
    SignFieldRequest,
    ToolId,
    ViewerEngine,
    ZoomValue,
  } from '@inkbar/core/dom'

  let {
    mode = 'continuous',
    rotation = 0,
    gap = 16,
    fitPadding,
    buffer = 2,
    pinchZoom = true,
    links = true,
    forms = 'editable',
    loading,
    empty,
    error,
    locked,
    annotation,
    customMarks,
    mark,
    draft,
    pageError,
    class: className,
    ...rest
  }: InkViewportProps = $props()

  const IDLE_PROMPT: PasswordPromptState = { asking: false, pending: false }
  /** The controls a host's own locked panel may hold, for focus after Cancel. */
  const FOCUSABLE =
    'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'

  interface MountedPage {
    /** The engine build the host belongs to; part of the InkPage key. */
    build: number
    page: number
    host: HTMLElement
    mount: PageMount
    error: InkError | null
    /** Whether the build that mounted the page renders the annotation snippet. */
    custom: boolean
  }

  const ctx = useInkContext('InkViewport')
  const messageStore = useMessageStore()
  let scroll = $state<HTMLDivElement | null>(null)
  /** Page hosts, mounts and errors the engine reported; InkPage renders portals for them. */
  let pages = $state.raw<MountedPage[]>([])
  /** The signature field whose menu is open. */
  let signRequest = $state.raw<SignFieldRequest | null>(null)
  /** The form script's message on show, and how many have been shown. */
  let alert = $state.raw<{ message: string; shown: number } | null>(null)
  // A download or print that could not write its copy shows its message in the same box.
  $effect(() =>
    ctx.onFileMessage((message) => {
      alert = { message, shown: (alert?.shown ?? 0) + 1 }
    })
  )

  let engine: ViewerEngine | null = null
  /**
   * Numbered before each build starts, so the pages a build mounts carry its own number. A
   * rebuild gives each page a new host and mount, so pages from an earlier build must remount,
   * not be reused.
   */
  let build = 0
  /** The construction options the engine was last built with, so a rebuild runs only on a change. */
  let builtWith: {
    gap: number
    buffer: number
    pinchZoom: boolean
    links: boolean
    forms: FormsMode
    custom: boolean
    customDrafts: boolean
  } | null = null
  /** The engine's live draft, for the draft snippet; it lasts across rebuilds. */
  let draftSource = $state<Readable<DraftState | null> | null>(null)
  const liveDraft = useReadable(() => draftSource, null)
  let stops: (() => void)[] = []
  /** The zoom and page last reported to the host. */
  let lastReportedZoom: ZoomValue | undefined
  let lastReportedPage: number | undefined

  // The engine's page callbacks fire synchronously inside the effects below (and on scroll).
  // They read and write `pages`, so every call into the engine from an effect runs untracked:
  // tracked, the effect would depend on the list it changes and run again.
  function teardown(): void {
    for (const stop of stops) stop()
    stops = []
    // Unmounts every page, which empties `pages` through `onPageUnmount`.
    engine?.destroy()
    engine = null
    draftSource = null
    builtWith = null
    ctx.setOpenedToolIds(null)
    ctx.setViewport(null, null)
    ctx.setNavigation(null)
    ctx.setEngine(null)
    if (pages.length > 0) pages = []
    // Their fields and the document they came from are gone.
    signRequest = null
    alert = null
  }

  function setup(
    doc: InkDocument | null,
    state: InkStatus['state'],
    el: HTMLDivElement | null
  ): void {
    lastReportedZoom = undefined
    lastReportedPage = undefined
    if (!doc || !el || state !== 'ready') return
    let first = true
    build += 1
    const custom = !!annotation
    const customDrafts = !!draft
    builtWith = { gap, buffer, pinchZoom, links, forms, custom, customDrafts }
    // The tools this viewer registers, from the same inputs; a later `tools` waits for a rebuild.
    ctx.setOpenedToolIds(toolIdsOf(ctx.hostTools, ctx.pluginHost))
    // Opened on redacted bytes: the view of the document it replaced. It is handed over once, so
    // only this first build of the reopened document starts from it.
    const kept = ctx.keptView(doc)
    engine = mountViewer({
      container: el,
      document: doc,
      zoom: kept?.zoom ?? ctx.zoomModel ?? 'fit-width',
      ...(kept
        ? { page: kept.page }
        : ctx.pageModel === undefined
          ? {}
          : { page: ctx.pageModel }),
      mode: kept?.mode ?? mode,
      rotation: kept?.rotation ?? rotation,
      gap,
      ...(fitPadding === undefined ? {} : { fitPadding }),
      buffer,
      pinchZoom,
      links,
      forms,
      tool: kept?.tool ?? ctx.tool,
      ...(ctx.hostTools ? { tools: ctx.hostTools } : {}),
      // The engine adds the plugins' tools and layers, and decorates through the host, which
      // reads `decorateAnnotation` first.
      ...(ctx.pluginHost ? { plugins: ctx.pluginHost } : {}),
      // The highlights draw from the shared search.
      ...(ctx.search ? { search: ctx.search } : {}),
      // Read through, so the effect below can re-apply a new function without a rebuild.
      decorateAnnotation: (a) => ctx.decorateAnnotation?.(a),
      ...(ctx.toolStyle ? { toolStyle: ctx.toolStyle } : {}),
      toolHistory: { batch: (fn) => ctx.history.batch(fn) },
      toolOptions: ctx.toolOptions,
      fonts: [...ctx.fonts],
      signatureLibrary: () => ctx.signatures,
      customAnnotations: custom,
      customDrafts,
      // The root's message state, shared: a new `messages` or `locale` relabels in place.
      _messageState: messageStore,
      ...(ctx.formHighlight === undefined ? {} : { formHighlight: ctx.formHighlight }),
      ...(ctx.markFocus === undefined ? {} : { markFocus: ctx.markFocus }),
      // The field's own button again, while its menu is open, closes the menu.
      onSignField: (req) => {
        signRequest = signRequest?.widget === req.widget ? null : req
      },
      onAction: (a) => ctx.reportAction(a),
      // The document stopped reading: once per stop, as the root's `onError`.
      onError: (error) => ctx.reportError(error),
      onFormAlert: (message) => {
        alert = { message, shown: (alert?.shown ?? 0) + 1 }
      },
      onActivate: (id) => ctx.setActivated(id),
      onBuild: (vp, tc) => {
        ctx.setViewport(vp, tc)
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
          if (id !== ctx.tool) ctx.setTool(id)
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
        // `build` and `builtWith` belong to the build in progress: both are set before it starts.
        const own = {
          build,
          page,
          host,
          mount,
          error: null,
          custom: builtWith?.custom ?? false,
        }
        pages = [...pages, own]
      },
      onPageUnmount: (page) => {
        pages = pages.filter((p) => p.page !== page)
      },
      onPageError: (page, err) => {
        pages = pages.map((p) => (p.page === page ? { ...p, error: err } : p))
      },
    })
    // The engine exists from here; its navigation lasts for its life, across rebuilds.
    ctx.setNavigation(engine.navigation)
    ctx.setEngine(engine)
    draftSource = engine.draft
  }

  // The plugins' `root`. Before the build below, so it is set when the engine mounts.
  $effect(() => {
    const el = scroll
    const { viewportEl } = ctx
    viewportEl.set(el)
    return () => {
      if (viewportEl.get() === el) viewportEl.set(null)
    }
  })

  // Which records keys the `mark` snippet renders: none without it. The plugin host redraws the
  // affected marks; the engine is not rebuilt. Declared before the build, so a first build
  // already draws containers. A change sets the new keys over the old ones, so marks whose key
  // stays are not drawn as buttons in between; unmount (or a new host) clears them. The keys
  // are compared joined, so a new array with the same keys changes nothing.
  const markKeys = $derived(mark ? (customMarks ?? []).join('\n') : '')
  $effect(() => {
    const host = ctx.pluginHost
    const keys = markKeys
    untrack(() => host?.setCustomMarks(keys ? keys.split('\n') : []))
  })
  $effect(() => {
    const host = ctx.pluginHost
    return () => untrack(() => host?.setCustomMarks([]))
  })

  // Build for a new document or status; tear down on the next change and on unmount. Only the
  // values read before `untrack` are dependencies, each through a derived, which notifies only
  // when the value changes: the status is a new object on every engine report.
  const buildDocument = $derived(ctx.document)
  const buildState = $derived(ctx.status.state)
  $effect(() => {
    const doc = buildDocument
    const state = buildState
    const el = scroll
    untrack(() => setup(doc, state, el))
    return () => untrack(teardown)
  })

  // Construction-only options rebuild the engine for the same document, keeping zoom and page.
  // The deriveds notify only on a real change: a host that spreads its props invalidates `gap`
  // and `buffer` without changing them. One effect for all of them, so a gap and a snippet change
  // in the same tick rebuild once. It skips its first run (and any run after a build that
  // already used these values) by comparing with `builtWith`.
  //
  // A snippet toggle never puts a portal into an overlay built with the other setting. The
  // template updates before this effect runs, so for a moment the old build's pages see the new
  // `annotation` prop, but each InkPage reads targets only when the build that mounted it was
  // custom (`p.custom`), and shows them only while the snippet is given. Then this effect swaps
  // `pages` for the new build's pages. The rebuild keeps the scroll position.
  const buildGap = $derived(gap)
  const buildBuffer = $derived(buffer)
  const buildPinchZoom = $derived(pinchZoom)
  const buildLinks = $derived(links)
  const buildForms = $derived(forms)
  const buildCustom = $derived(!!annotation)
  const buildCustomDrafts = $derived(!!draft)
  $effect(() => {
    const next = {
      gap: buildGap,
      buffer: buildBuffer,
      pinchZoom: buildPinchZoom,
      links: buildLinks,
      forms: buildForms,
      custom: buildCustom,
      customDrafts: buildCustomDrafts,
    }
    untrack(() => {
      const built = builtWith
      if (!engine || !built) return
      if (
        built.gap === next.gap &&
        built.buffer === next.buffer &&
        built.pinchZoom === next.pinchZoom &&
        built.links === next.links &&
        built.forms === next.forms &&
        built.custom === next.custom &&
        built.customDrafts === next.customDrafts
      )
        return
      build += 1
      builtWith = next
      engine.rebuild({
        gap: next.gap,
        buffer: next.buffer,
        pinchZoom: next.pinchZoom,
        links: next.links,
        forms: next.forms,
        customAnnotations: next.custom,
        customDrafts: next.customDrafts,
      })
    })
  })

  // A new decorateAnnotation re-applies to the mounted annotation elements at once.
  const decorate = $derived(ctx.decorateAnnotation)
  $effect(() => {
    void decorate
    untrack(() => engine?.redecorate())
  })

  // The setters below run untracked: core relays out inside them and the engine's page
  // callbacks read and write `pages`. Tracked, each effect would depend on the list it changes
  // and run again, without end when the host holds a zoom the viewport clamps.
  $effect(() => {
    const z = ctx.zoomModel
    const vp = engine?.viewport
    if (vp && z !== undefined && z !== vp.zoom.get()) untrack(() => vp.setZoom(z))
  })
  $effect(() => {
    const p = ctx.pageModel
    const vp = engine?.viewport
    if (!vp || p === undefined || p === lastReportedPage) return
    if (p !== vp.currentPage.get()) untrack(() => vp.scrollToPage(p))
  })
  $effect(() => {
    const t = ctx.tool
    const tc = engine?.tools
    if (tc && tc.active.get() !== t) untrack(() => tc.set(t))
  })
  // The tint follows `formHighlight` in place, without a new document.
  $effect(() => {
    const on = ctx.formHighlight ?? true
    untrack(() => engine?.setFormHighlight(on))
  })
  // Mark focus follows `markFocus` in place too.
  $effect(() => {
    const focus = ctx.markFocus ?? 'tab'
    untrack(() => engine?.setMarkFocus(focus))
  })
  // And the fit padding: the engine ignores a new object with the same lengths.
  $effect(() => {
    const padding = typeof fitPadding === 'object' ? { ...fitPadding } : fitPadding
    untrack(() => engine?.setFitPadding(padding))
  })
  // The build applied both; these only act on a later change, not on mount.
  $effect(() => {
    const m = mode
    const vp = engine?.viewport
    if (vp && vp.mode.get() !== m) untrack(() => vp.setMode(m))
  })
  $effect(() => {
    const r = rotation
    const vp = engine?.viewport
    if (vp && vp.rotation.get() !== r) untrack(() => vp.setRotation(r))
  })

  // Not `state`: next to the `$state` rune, Svelte reads that name as a store.
  const viewState = $derived(buildState)

  const prompt = $derived(ctx.passwordPrompt)
  const promptState = useReadable<PasswordPromptState>(() => prompt?.state, IDLE_PROMPT)
  /** Whether the last locked result was a wrong password; kept while a retry loads. */
  let incorrect = $state(false)
  $effect.pre(() => {
    const s = ctx.status
    if (s.state === 'locked') incorrect = s.incorrect
  })

  // Deriveds, so an effect wakes only when the value itself changes, not the state object.
  const asking = $derived(promptState.current.asking)
  const pending = $derived(promptState.current.pending)

  let unlock = $state<HTMLButtonElement | null>(null)
  let lockedPanel = $state<HTMLDivElement | null>(null)
  /** The reader cancelled: focus goes to the locked panel once it is there. */
  let focusUnlock = false
  /** The reader submitted a password: when it opens the document, focus must not be lost. */
  let unlocking = false

  function cancelPrompt(): void {
    prompt?.cancel()
    unlocking = false
    focusUnlock = true
  }

  /**
   * Focuses the locked panel: its unlock button, else the first control of a host's own panel,
   * else the document. False while the panel is not showing.
   */
  function focusLocked(): boolean {
    if (!lockedPanel) return false
    const target =
      unlock ?? lockedPanel.querySelector<HTMLElement>(FOCUSABLE) ?? scroll ?? null
    target?.focus({ preventScroll: true })
    return target !== null
  }

  /** The dialog has closed: focus goes to the locked panel, or waits for it (see `focusUnlock`). */
  function onCloseAutoFocus(e: Event): void {
    if (focusUnlock && focusLocked()) {
      focusUnlock = false
      e.preventDefault()
    } else if (unlocking && viewState === 'ready') {
      // The reader opened the document from the dialog: it takes the focus the dialog held.
      unlocking = false
      scroll?.focus({ preventScroll: true })
      e.preventDefault()
    }
  }

  function submitPassword(password: string): void {
    unlocking = true
    prompt?.submit(password)
  }

  $effect(() => {
    const st = viewState
    const isAsking = asking
    untrack(() => {
      if (st === 'locked') {
        // A wrong try leaves the dialog open and the document shut: nothing to move focus to.
        unlocking = false
        if (focusUnlock && !isAsking && focusLocked()) focusUnlock = false
      } else if (st !== 'loading') {
        // Ready, an error or no source: whatever focus was waiting for is moot.
        focusUnlock = false
        if (st !== 'ready') unlocking = false
      }
    })
  })
  // A new source: the prompt resets while the file loads, so no try is waiting on it.
  $effect(() => {
    if (!pending && viewState === 'loading') unlocking = false
  })
  // The dialog is open again (the reader asked, or a new locked file): nothing waits to focus.
  $effect(() => {
    if (asking) focusUnlock = false
  })
  const err = $derived(ctx.status.state === 'error' ? ctx.status.error : null)
</script>

<div
  {...rest}
  class={['ink-viewport-root', className]}
  data-ink-viewport-root=""
  data-state={viewState}
>
  {#if viewState === 'loading'}
    <div class="ink-status" role="status" aria-live="polite">
      {#if loading}{@render loading()}{:else}{ctx.messages.viewer.loading}{/if}
    </div>
  {:else if err}
    <div class="ink-status ink-error" role="alert">
      {#if error}
        {@render error({ error: err })}
      {:else}
        <p class="ink-error-title">{ctx.messages.viewer.openFailed}</p>
        <!-- The message comes from the PDF engine and is not written for readers: it stays
             off the page, on the code's tooltip. -->
        <p><code class="ink-error-code" title={err.message}>{err.code}</code></p>
      {/if}
    </div>
  {:else if viewState === 'locked'}
    <div bind:this={lockedPanel} class="ink-status ink-locked" role="status">
      {#if locked}
        {@render locked({ incorrect, promptPassword: () => prompt?.ask() })}
      {:else}
        <p class="ink-locked-title">{ctx.messages.password.locked}</p>
        <button
          bind:this={unlock}
          type="button"
          class="ink-button"
          data-ink-unlock=""
          onclick={() => prompt?.ask()}
        >
          {ctx.messages.password.unlock}
        </button>
      {/if}
    </div>
  {:else if viewState === 'idle'}
    <div class="ink-status ink-empty">{@render empty?.()}</div>
  {/if}
  <!-- The scroll element takes focus so the keyboard can scroll, zoom and page through it. -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div
    bind:this={scroll}
    class="ink-scroll"
    data-ink-scroll=""
    tabindex="0"
    role="document"
    aria-label={ctx.messages.viewer.document}
  ></div>
  {#if prompt}
    <InkPasswordDialog
      open={asking}
      onOpenChange={(next) => {
        if (!next) cancelPrompt()
      }}
      {incorrect}
      {pending}
      onSubmit={submitPassword}
      {onCloseAutoFocus}
    />
  {/if}
  {#each pages as p (`${p.build}:${p.page}`)}
    <InkPage
      page={p.page}
      host={p.host}
      mount={p.mount}
      error={p.error}
      customAnnotations={p.custom}
      {annotation}
      {mark}
      {pageError}
    />
  {/each}
  {#if draft && liveDraft.current}
    {@const d = liveDraft.current}
    <div hidden {@attach portal(d.element)}>
      {@render draft({ tool: d.tool, rect: d.rect })}
    </div>
  {/if}
  <!-- Keyed by document, so the menu and its dialog start afresh for each one. -->
  {#key buildDocument}
    <InkSignFieldPopover request={signRequest} onClose={() => (signRequest = null)} />
  {/key}
  <InkFormAlert
    message={alert?.message ?? null}
    shown={alert?.shown ?? 0}
    fallback={() => scroll}
    onClose={() => (alert = null)}
  />
</div>
