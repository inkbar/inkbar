<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/inkbar/inkbar/main/.github/assets/inkbar-mark-on-dark.svg">
    <img src="https://raw.githubusercontent.com/inkbar/inkbar/main/.github/assets/inkbar-mark-on-light.svg" alt="Inkbar" width="72" height="72">
  </picture>
</p>

<h1 align="center">@inkbar/vue</h1>

<p align="center">
  A PDF viewer and editor for Vue 3. No licence fee.
</p>

<p align="center">
  <a href="https://inkbar.dev">Website</a> ·
  <a href="https://inkbar.dev/docs/">Docs</a> ·
  <a href="https://sandbox.inkbar.dev">Sandbox</a> ·
  <a href="https://github.com/inkbar/inkbar">GitHub</a>
</p>

---

Drop a PDF viewer into your Vue app and let people highlight text, leave notes with replies and redact. `@inkbar/vue` gives you components and composables to build your own toolbars, plus a popover for comment threads, all styled by `@inkbar/theme`.

Annotations are plain typed objects. Bind them with `v-model` to keep them in your own state, or let Inkbar hold them with undo and redo.

## Install

```sh
pnpm add @inkbar/vue @inkbar/core @inkbar/theme
```

Vue 3.5 or later is a peer dependency. Add the Vite plugin from `@inkbar/core/vite` so Inkbar can load its engine, fonts and form script sandbox; the [`@inkbar/core` README](https://github.com/inkbar/inkbar/tree/main/packages/core#serving-inkbars-files) covers it.

## Usage

```vue
<script setup lang="ts">
import { ref } from 'vue'
import {
  InkRoot,
  InkViewport,
  InkToolbar,
  InkToolButton,
  InkToolbarSeparator,
  InkUndo,
  InkRedo,
  InkPrevPage,
  InkPageInput,
  InkPageCount,
  InkNextPage,
  InkZoomSelect,
  InkThreadPopover,
} from '@inkbar/vue'
import { highlightTool, noteTool, redactAreaTool } from '@inkbar/core/dom'
import type { Annotation } from '@inkbar/core'
import { assets } from 'virtual:inkbar-assets'
import '@inkbar/theme/theme.css'

defineProps<{ signedUrl: string; documentId: string }>()

const annotations = ref<Annotation[]>([])
const tools = [highlightTool(), redactAreaTool(), noteTool()]
</script>

<template>
  <InkRoot
    :src="{ url: signedUrl, key: documentId }"
    :assets="assets"
    :tools="tools"
    v-model:annotations="annotations"
    :history="true"
  >
    <InkToolbar>
      <InkToolButton tool="select-text" />
      <InkToolButton tool="select" />
      <InkToolButton tool="highlight" />
      <InkToolButton tool="redact-area" />
      <InkToolButton tool="note" />
      <InkToolbarSeparator />
      <InkUndo />
      <InkRedo />
    </InkToolbar>
    <InkViewport />
    <InkToolbar label="Page and zoom">
      <InkPrevPage />
      <InkPageInput />
      <InkPageCount />
      <InkNextPage />
      <InkZoomSelect />
    </InkToolbar>
    <InkThreadPopover />
  </InkRoot>
</template>
```

`select-text` and `select` are always there. Every other tool is opt-in: pass the ones you offer through `tools`, from the tool factories in `@inkbar/core/dom`, or `allTools()` for all of them. A button for a tool you did not pass renders empty and disabled, and is hidden from assistive technology but still takes its place in the layout. The highlight, shape and signature menus render nothing. Each logs an `InkError('UnknownTool')` to the console once. If the active tool leaves `tools`, the viewer switches to `select-text` and reports it through `update:tool`.

Each control is a separate component, so put them in any order or leave some out. Buttons show icons from `@inkbar/icons`. Put your own in a button's default slot to replace one, and use `InkIcon` to put the same icons on your own buttons. For a button of your own, such as `<InkToolbarButton @click="download">Download</InkToolbarButton>`, use `InkToolbarButton`: it joins the toolbar's arrow-key focus and looks like the other buttons.

`v-model:annotations` makes your list the source of truth. Leave it off and Inkbar keeps the state itself, with undo and redo on by default. In controlled mode undo and redo need `:history="true"`, as in the example; see Controlled mode.

`InkRoot` also takes `password` for an encrypted file (see [Locked files](#locked-files)), `passwordPrompt` (on by default) to ask the reader for a locked file's password, `storage` for what the viewer keeps between visits (see [Storage](#storage)), `minDocumentWidth` for how narrow the document may get before a rail sidebar's panel floats over it (see [Sidebars](#sidebars)), `messages` and `locale` for the viewer's language (see [Translations](#translations)), `redaction-confirm` and the `redacted` event, which go with applying the redaction marks (see [Redaction](#redaction)), `defaults` for annotation colours, `fonts` for the families the text style menu offers, `decorateAnnotation` (a `DecorateAnnotation` function that adds `data-*` attributes, classes, a screen-reader description and a hover title to each annotation), and `v-model:tool`, `v-model:page` and `v-model:zoom`. `fileAnnotations` (`'editable'` by default) says whether the user may edit and delete the annotations a file brought with it; `'locked'` keeps them as they are. It emits `ready` with the `InkDocument`, `error` with an `InkError` (including `EngineUnavailable` once each time the viewer stops working; see [When the engine stops](https://github.com/inkbar/inkbar/tree/main/packages/core#when-the-engine-stops)), `change` with each annotation change and `activate` with an annotation id. Its default slot receives `{ status, document }`.

## Viewport

`InkViewport` takes `mode`, `rotation`, `gap` (CSS pixels between pages, 16), `buffer` (pages kept mounted either side of the visible ones, 2) and `pinchZoom` (default `true`; `false` leaves pinches to the browser, which zooms the whole page). Changing `gap`, `buffer` or `pinchZoom` rebuilds the viewer engine (the viewport, page layers and tools that `InkViewport` mounts). `fitPadding` is the space the fit zooms keep between a page and the edges of the scroll area: a number of CSS pixels for every side, or `{ x, y }` for the sides and for above and below. It defaults to `gap`, and a change applies in place. `links` (`true` by default) and `forms` (`'editable'` by default) say what the pages do with the file's links and form fields. `links` set to `false` leaves the links out: no link elements and no Tab stops. `forms` set to `'readonly'` shows the fields with their values and gives them no input, focus or Tab stop, and `'off'` mounts no field controls, so the page shows the fields as the file draws them. A change to either rebuilds the viewer engine too.

On a touch screen, two fingers pinch to zoom the document and scroll it. With `draw`, `sketch`, `shape`, `redact-area` and `freetext`, one finger draws; a finger tap draws nothing, and a pen that lands while a palm rests on the screen takes over. A shape, area redaction or text box gives one-finger scrolling back once it has made something.

## Locked files

When a file needs a password, the viewer asks for it in a dialog. `InkViewport` mounts `InkPasswordDialog` for you. A wrong password keeps the dialog open with a message; Cancel closes it and leaves a panel with an "Enter password" button. While the file is locked, `status` is `{ state: 'locked', incorrect }` and `data-state` reads `locked`. `error` still fires once for each failed open.

Inkbar uses the typed password for that one load and for no other file. The open document keeps the password until it closes, because a save, and a restart after the engine stops, open the file again in the engine. A `password` you pass still applies first; if it's wrong, the dialog opens with the message showing. Pass `:password-prompt="false"` to keep the plain `PasswordRequired` error and handle it yourself.

To replace the panel that shows while the dialog is closed, fill the `locked` slot of `InkViewport`. It receives `{ incorrect, promptPassword }`, and `promptPassword` reopens the dialog.

```vue
<InkViewport>
  <template #locked="{ promptPassword }">
    <button @click="promptPassword">Unlock this file</button>
  </template>
</InkViewport>
```

To build your own flow, use the exported `InkPasswordDialog`. It takes `v-model:open`, `incorrect` and `pending`, and emits `submit` with the password. Inside `InkRoot`, `injectInkContext().passwordPrompt` is a ref that holds the controller that drives it, or `null` when the prompt is off.

## Controlled mode

With `v-model:annotations`, Inkbar proposes each change through `update:annotations` and shows whatever list you pass back. To change annotations yourself, replace the array: `annotations.value = [...annotations.value, next]`. In-place mutation (`push`, `splice`, editing an item) is not observed, so the viewer never sees it.

`update:annotations` carries the change that made the proposal as its second argument. To turn a proposal down, handle the event yourself, leave your list as it is and call `refuse()` on the document's annotations. The `ready` event gives you the document:

```vue
<script setup lang="ts">
const annotations = ref<Annotation[]>([])
const doc = shallowRef<InkDocument>()

function onProposal(next: Annotation[], change: AnnotationChange) {
  if (allowed(change)) annotations.value = next
  else doc.value?.annotations.refuse()
}
</script>

<template>
  <InkRoot
    :src="src"
    :assets="assets"
    :annotations="annotations"
    @update:annotations="onProposal"
    @ready="(d) => (doc = d)"
  >
    <InkViewport />
  </InkRoot>
</template>
```

A refused move, edit or deletion leaves the annotation as your list holds it, a refused add goes away, and the next change starts from your list. Call `refuse()` in the handler or later, when a server says no. A proposal you neither apply nor refuse logs `ControlledMutationIgnored` in a development build.

When you open a file Inkbar saved, its annotations reach you as one proposal through `update:annotations`, with `reason: 'file'` on the change: your list with the saved annotations added. `v-model` applies it for you; a handler of your own must assign it. Until your list holds them the viewer does not show them, though every save still keeps them in the file. The proposal is not an undo step, so undo does not remove them.

Undo and redo are off in controlled mode unless you pass `:history="true"`. Inkbar then keeps a stack of your list's past values and applies undo and redo through `v-model`. Every change to the list is a step, including the list you load from your server when the document opens. Clear the history once that load has reached the viewer, so the first undo does not empty the list:

```ts
import { nextTick, useTemplateRef } from 'vue'
import type { InkDocument } from '@inkbar/core'

// <InkRoot ref="root" @ready="onReady" ...>
const root = useTemplateRef<InstanceType<typeof InkRoot>>('root')

async function onReady(doc: InkDocument) {
  annotations.value = await loadAnnotations(doc.key)
  await nextTick()
  root.value?.history.clear()
}
```

Inside `InkRoot`, `useHistory()` returns the same object. Its `batch(fn)` runs `fn` and records what it changes as one undo step. With `:history="true"` on a controlled list, you still get one `update:annotations` event per add. The step lands when the current task ends, and `canUndo` updates then. Any other change you apply to the list in that window joins the step. In both modes, `fn` must be synchronous.

`key` identifies the document. Reuse the same key when only the signed URL changes and the document is not reloaded.

The annotations a file brought with it stay out of your list until the user changes one. An edit reaches you as an entry under the file's id (`pdf:<page>:<object>`), and a deletion as that entry with `removed: true`. Either applies once you hand back a new list; drop the entry and the file's own copy comes back. Ids like `pdf:0:12R` repeat across files, so key the list you store by document. Once you save and reopen the saved file, its bytes hold the edits, so drop the file entries then. To keep the file's annotations as they are, pass `file-annotations="locked"`. Inkbar holds your entries under the file's ids back, and shows the file's copies, until it has read the file a moment after `ready`; then they apply. An entry whose type, page or reply link is not the file annotation's, or that changes what the annotation's lock forbids, is ignored. Core's [Annotations from other programs](https://github.com/inkbar/inkbar/tree/main/packages/core#annotations-from-other-programs) has the lock reasons, how a save writes an edit, how export and import carry edits, and the limits.

## Forms

`InkViewport` fills the PDF's form fields and runs the form's scripts; the form props belong to `InkRoot`. `useForm()` returns the fields, their values, and `set` and `reset`. Bind `v-model:fields` on `InkRoot` to hold the values in your own state. The form never submits, opens a link, sends mail or prints: `@action` on `InkRoot` hands each request to you; so does a link to a URL. `:form-highlight="false"` turns off the field tint, and a change applies to the open document in place. A form script that fails is reported through `InkRoot`'s `error` event.

The [forms guide](https://inkbar.dev/docs/guides/forms/) covers controlled fields, form actions, scripts, signature fields and saving values as Gloss.

## Thread popover

`InkThreadPopover` opens the comment thread of the activated note or text markup (a highlight, underline, strikeout or squiggly). A new note or highlight has no text yet, so the form first writes its own `contents` (labelled "Comment"); after that it adds replies. A highlight with a comment shows a small marker at its end. Replies show in the thread only; the page draws just the note or highlight they answer.

A note or highlight from the file keeps the text its author gave it, so what you type in its thread is a reply. When one of them is locked, the form says why in one sentence (`p.ink-thread-locked`) above the text box. A thread you render yourself with the default slot receives that sentence as `lockSentence`, which is undefined when there is nothing to say.

Each comment whose text can be changed (`canEditText` on the annotation store) has an Edit button (`button.ink-thread-edit`) after its author and date, the file's comments and replies included. It swaps the text for a box holding it (`form.ink-thread-edit-form`), with Save and Cancel; `Escape` in the box cancels the edit and leaves the thread open. Saving changes that comment's `contents` and adds no reply. A thread you render yourself has no Edit buttons.

A root note with no text and no replies is removed when its popover closes, or when activation moves to another annotation, so abandoned notes do not stay on the page. A highlight stays: the mark is the point. Locked annotations are never removed. If you add notes yourself (`add({ type: 'text', ... })`), give them `contents`, or they will be removed the first time someone opens and closes them.

The highlight tool leaves `contents` free for the comment. `await doc.text(page)` returns the page's text content; match the markup's `quads` against its `items` to get the marked text. `InkHighlightMenu` is a split button for the tool: it picks the markup kind and its colour.

## Text selection

`useTextSelection()` returns `{ selection, markAs, clear }`. `selection` is a ref to the text selected in the pages, or `null`. It changes once the selection settles: when the reader releases the mouse button, after each keyboard change, and on touch once the selection handles stop moving. It is `null` while nothing is selected, while a tool other than `select-text` is active, while Inkbar applies redactions, and while no document is ready. A value has `pages` (one entry per page, each with `page`, `quads` in PDF points and `text`), `text` (every page's text, joined with line breaks), `rect` and `touch` (true for a selection made by touch or pen).

`markAs(type, overrides)` marks the selection as `'redact'` or a markup kind (`'highlight'`, `'underline'`, `'strikeout'` or `'squiggly'`). It adds one annotation per page in one undo step, styled as the tool would style it, with `overrides` such as `{ color }` on top. A redaction also takes its own fields, such as `{ interiorColor, overlayText }`. Then it clears the selection, selects the new annotations and returns their ids. With nothing selected it returns `[]`. Controlled, the marks reach you through `update:annotations` like any other add. `clear()` clears the selection.

`InkSelectionMenu` is a toolbar for your own buttons that shows next to the selection while there is one. Its default slot receives `{ selection, markAs, clear }`:

```vue
<InkRoot :src="src" :assets="assets">
  <InkViewport />
  <InkSelectionMenu v-slot="{ markAs }">
    <button type="button" @click="markAs('redact')">Redact</button>
    <button type="button" @click="markAs('highlight')">Highlight</button>
  </InkSelectionMenu>
</InkRoot>
```

The menu shows only under the `select-text` tool: the highlight and redaction tools mark a selection as soon as you make it. It sits above the selection, or below a touch selection to stay clear of the system's own menu, and follows the selection as the pages scroll and zoom. `placement="bottom"` puts it below a mouse or keyboard selection too, for an app that shows something of its own above the text. It does not take focus when it shows. Pressing it keeps the selection, so a button's click still marks what the reader selected. Tab from the pages moves to its first button, Shift+Tab from there goes back, the arrow keys move between its buttons, and Escape clears the selection. A press anywhere else clears the selection too, which closes the menu. The panel is a `role="toolbar"` element on `<body>` marked `data-ink-selection-menu`, which the theme styles. Its `aria-label` is "Text selection actions" (`selection.menu` in `messages`); attributes such as `class` and `aria-label` go to the panel. Inkbar positions the panel, so leave `top` and `left` out of its `style`. Put buttons and other controls in it. A text field won't work there: focusing it clears the selection.

## Signatures

`InkSignatureMenu` lists saved signatures, picks one for the `signature` tool, removes them, and opens `InkSignatureDialog` to draw, type or upload a new one. The menu needs `signatureTool()` in `tools`. The dialog and signature form fields work without it; the dialog then only saves the signature. These are marks on the page, not cryptographic signatures. `InkRoot` keeps them in its `storage` under the key `signatures`, so without a store they last until reload. `signatureFonts` lists the handwriting fonts the Type tab offers; load them with `@font-face`. A placed signature keeps its aspect ratio when resized.

## Storage

`InkRoot` keeps a few small things between visits: saved signatures, sidebar widths and plugin settings. Pass `storage` to choose where. `createLocalStorage()` from `@inkbar/core` keeps them in `localStorage`, and any `InkStorage` works, including an async one that talks to your server. The default is `createMemoryStorage()`, which forgets everything on reload. Inkbar never touches `localStorage`, cookies or the network unless the store you pass does. The root reads `storage` once, when it is created. See the [`@inkbar/core` README](https://github.com/inkbar/inkbar/tree/main/packages/core#storage) for the keys.

```vue
<script setup lang="ts">
import { createLocalStorage } from '@inkbar/core'
const storage = createLocalStorage()
</script>

<InkRoot :src="src" :assets="assets" :storage="storage">
```

## Plugins

A plugin from `definePlugin` (in `@inkbar/core/dom`) adds commands, tools, decorations, page layers and its own record stores. Pass plugins to `InkRoot` once: the prop is read when the root is created. Nothing a plugin registers shows until you place it:

```vue
<InkRoot :src="src" :assets="assets" :plugins="[suggestions]">
  <InkToolbar>
    <InkCommand id="sandbox.suggest" />
    <InkToolButton tool="sandbox.stamp" />
  </InkToolbar>
  <InkViewport />
</InkRoot>
```

`InkCommand` is a button named by the command's label, disabled while the command is, and its status in a live region beside it. While the command runs, the button keeps focus and has `aria-busy` and `aria-disabled`, and pressing it does nothing. It shows the command's icon, or its label as text when the command has no icon. To build your own, `useCommand(id)` returns `run`, `enabled`, `busy`, `status`, `label` and `icon`. Plugins are set up once `InkRoot` has mounted in the browser, never on the server. Until then the command is disabled and has no label, and `InkCommand` keeps its button out of the accessibility tree (`aria-hidden`). `label` and `icon` are refs, like `enabled`, so they fill in then. An id no plugin registered stays that way: `InkCommand` and `useCommand` log an `InkError('UnknownCommand')` to the console once, naming the id and the registered ones, and nothing throws. A plugin whose `setup` throws does not stop the document opening; its error is rethrown to Vue's error handling (`onErrorCaptured`, `app.config.errorHandler`). `InkToolButton` takes a plugin tool's own label and icon.

Plugin stores undo with annotations. In controlled mode with `:history="true"`, each undo step also snapshots the plugin stores, so accepting something and undoing it restores both.

## Search

`InkFindBar` is the find bar and `InkSearchButton` opens it. Place the bar anywhere inside `InkRoot`, once `InkViewport` is there; Ctrl/Cmd+F opens it while it is mounted. `useSearch()` returns the search `state` and its actions (`open(query?)`, `setQuery`, `setMatchCase`, `next`, `previous`, `select(index)`, `close`) for your own control. See the [`@inkbar/core` README](https://github.com/inkbar/inkbar/tree/main/packages/core#search) for the API.

## Sidebars

`InkSidebar` holds `InkPanel`s and places nothing itself: put it beside `InkViewport` with your own flex or grid layout. Each panel has an `id`, a `label`, an optional `icon` (an `IconNode` from `@inkbar/icons`, which you install alongside `@inkbar/vue`) and an optional `badge`, a number or short string hidden when empty or 0. Its default slot is the panel's content, your own component or one of Inkbar's.

```vue
<script setup lang="ts">
import { Square, MessageSquare } from '@inkbar/icons'
</script>

<InkRoot :src="src" :assets="assets">
  <div class="app">
    <InkSidebar side="left" layout="rail" v-model:open="open">
      <InkPanel id="pages" label="Pages" :icon="Square">
        <InkThumbnails />
      </InkPanel>
      <InkPanel id="notes" label="Notes" :icon="MessageSquare" :badge="noteCount">
        <MyNotes />
      </InkPanel>
    </InkSidebar>
    <InkViewport />
  </div>
</InkRoot>
```

`layout` is `rail` (default: icon buttons beside the document, and activating the open panel's button closes it), `tabs` (labelled tabs, one panel open) or `stack` (a header per panel, any number expanded). `side` (`left` by default) decides which edge the rail and border sit on. `v-model:open` is the open panel's id, or `null`, for rail and tabs, and the expanded ids for stack. Left unbound, the first panel starts open, unless the sidebar has no room (see below). When the open panel goes (a `v-if`), rail and tabs open the first one left and stack drops it, and `v-model:open` receives the new value. In the rail, the open panel shows its label as a title above its content. `visible` (default `true`) shows or hides the whole sidebar; it keeps the open panel, its content and its scroll for when it shows again. Your code decides when: `:visible="hits > 0"` keeps a results sidebar out of the way until a search finds something.

Panels take their place in the order they appear in the template, including one added later with `v-if`. A closed panel stays mounted and hidden, so its content keeps its state and scroll position, across layout changes too. The keys and ARIA are core's: see the [`@inkbar/core` README](https://github.com/inkbar/inkbar/tree/main/packages/core#sidebars). The sidebar needs no document and works outside `InkRoot`. On the server it renders its frame at its width with the open panel showing, the stack headers and the resize handle; rail and tab buttons follow once it has mounted.

Each sidebar has a resize handle on its inner edge. Drag it, or focus it and use the arrow keys (16px a step), Home and End. Enter or a double-click resets the width. The width starts at `defaultWidth` (320) and stays between `minWidth` (240) and `maxWidth` (480). The handle is labelled "Resize left sidebar" or "Resize right sidebar"; pass `handle-label` to name it yourself. The sidebar sets `--ink-sidebar-width` inline, so a CSS override of it no longer applies. Pass `defaultWidth` instead. Inside `InkRoot` the sidebar saves its width in the root's `storage` under `sidebar.<name>.width`, where `name` defaults to the side; give two sidebars on one side different names. Pass `storage` to the sidebar to use another store, or to save its width outside `InkRoot`. The sidebar reads `storage`, `name`, `minDocumentWidth` and `handleLabel` once, when it is created. `v-model:width` hands you the width: bind it to a number. The handle then only updates the model, and the sidebar neither reads nor writes storage. A model that starts `undefined` becomes controlled after the first change and stops saving.

```vue
<InkSidebar name="tools" side="right" :default-width="360" v-model:width="toolsWidth">
```

Sidebars that share a parent element make room for the document together. While the document beside them would be narrower than `minDocumentWidth` (480 by default), a rail sidebar's open panel floats over the pages like a drawer, and the rail stays in place to close and reopen it. When the parent grows again, the panel goes back beside the document. Tabs and stack sidebars never float: they narrow toward `minWidth` instead. Either way, the saved width and `v-model:width` stay the width the reader chose. Set `min-document-width` on `InkRoot` for every sidebar inside it, or on one `InkSidebar`, whose own wins.

A floating panel closes on a tap anywhere else in the parent (the pages, say), on `Escape`, or when the find bar opens. The closing tap does nothing else: no tool draws, no link is followed and no field takes focus. An unbound sidebar with no room when it mounts starts with its panel closed. A bound `v-model:open` is never changed for you: a close goes through `v-model:open`, and a host that keeps it open keeps the panel floating. On the server the sidebar renders beside the document as usual; floating and starting closed are decided in the browser once it has mounted.

```vue
<InkRoot :src="src" :assets="assets" :min-document-width="600">
```

## Thumbnails

`InkThumbnail` draws one page (0-based `page`) as a small image, with its annotations and plugin marks. Give it a `width` or a `height` and the other follows the page; with neither it is as wide as `--ink-thumbnail-width` when that is a positive px value, else 120px. `:annotations="false"` and `:marks="false"` leave those out, and `label` replaces its accessible name ("Page 4" for page 3). It is an image with no focus or click behaviour, so wrap it in the control you need, a checkbox label in a dialog for instance.

`InkThumbnails` lists the pages as thumbnails, each a button that scrolls the viewport to its page, with the current page marked `aria-current="page"`. It fills its parent's height and scrolls. `pages` lists the pages to show, in order. The thumbnails fill the list's width less a 16px gutter each side and follow it as it resizes. Set `--ink-thumbnail-width` to a positive px value to draw them that wide instead, never wider than that fit. `width` fixes them at that many pixels whatever the list's width. `annotations` and `marks` pass to each thumbnail. Only the items near the visible part are mounted. The `item` slot adds to each item after its page number:

```vue
<InkThumbnails>
  <template #item="{ page, current }">
    <span class="page-count">{{ counts[page] }}</span>
  </template>
</InkThumbnails>
```

An item's height is worked out from its page alone, so position what you add absolutely. The `item` slot renders inside the item's `<button>`: keep it non-interactive, with no links, buttons or inputs. Both need `InkRoot` and render empty on the server.

## Outline and Back

`InkOutline` shows the document's outline as a tree. Clicking an item, or Enter on it, follows it: a destination scrolls there (without changing the zoom), a web address goes to the host as an `open-url` action. The chevron expands and collapses an item without following it. The item the reader has reached is marked `aria-current="location"` and kept in view. It fills its parent's height and scrolls, so put it in a panel:

```vue
<InkPanel id="outline" label="Outline" :icon="List">
  <InkOutline empty-text="No outline" />
</InkPanel>
```

`empty-text` is shown when the document has no outline. The `item` slot, given `{ item, current, expanded }`, replaces an item's title. The keys and ARIA are core's, as in the thumbnails. Needs `InkRoot`; the tree renders empty on the server.

`InkBack` and `InkForward` return to where the view was before a jump (a link, an outline item) and undo that. Each is disabled until there is somewhere to go, and takes `as-child`. Put them in an `InkToolbar`.

## Record lists

`InkRecordList` lists a plugin's records as cards, the same cards their marks open, with the same actions. Name the records `<plugin>.<name>`:

```vue
<InkPanel id="suggestions" label="Suggestions" :icon="MessageSquare" :badge="count">
  <InkRecordList records="review.suggestions" @update:count="count = $event">
    <template #empty>No suggestions left.</template>
  </InkRecordList>
</InkPanel>
```

The list and the marks share one selection: choosing a card selects its mark and scrolls the viewer there, and activating a mark selects its card. Each action runs in one undo step. `card`, `where` and `sort` replace the marks' card, filter and reading order. Changing one rebuilds the list, so define them once in your script, not inline in the template. `update:count` gives the number listed whenever it changes, ready for a panel badge. The `empty` slot replaces "Nothing here yet.". To list something of your own, pass a `source` (a `RecordListSource`, as core's `recordsSource` and `searchSource` build) in place of `records`: it gets the same cards, keys and selection. With both, `source` wins.

`InkSearchResults` is the same list over the document search: one card per hit, titled with its page ("Page 2"), with its place on that page ("Match 3") and the text around it. Choosing a card makes its hit current, as the find bar's next and previous do. It has its own field, labelled "Find in document", above the cards and the find bar's match count in a footer below them; `:field="false"` leaves the field out when a find bar is on the page. Field and find bar share the search state, so they never disagree.

To build your own, `useRecords<T>(name)` returns the live `records` and the `handle` to read and write them, each write one undo step, and `useRecordSelection(name)` returns `selected` and `select(id | null)`. Both need `InkRoot`. Plugins are set up once it has mounted, so until then `handle` is null, `records` is empty and nothing is selected. Both lists fill their parent's height and render empty on the server. The keys, focus and announcements are core's: see the [`@inkbar/core` README](https://github.com/inkbar/inkbar/tree/main/packages/core#record-lists).

## Saving

`InkDownloadButton`, `InkPrintButton` and Ctrl or Cmd+S and +P hand over the file with this session's annotations and changed form values written into it: standard PDF annotations other programs can read, each drawn as it is on screen. With no changes they give the bytes the file was opened from. `fileKeys` on `InkRoot` turns the keys off: `false` leaves both to the page, and `{ save: false }` or `{ print: false }` leaves one, for an app that saves in its own way. In a wrapper component, give your own `fileKeys` prop a default of `undefined`: Vue turns an absent prop that may be a boolean into `false`. With changes they write through the document's engine. While the viewer has stopped working they start an engine of their own for that one write; only when it cannot start or stops too do they give nothing, and the message box says saving is not available ([When the engine stops](https://github.com/inkbar/inkbar/tree/main/packages/core#when-the-engine-stops)).

Open a file Inkbar saved and its annotations come back ready to edit. Annotations from other programs can be edited and deleted in place, unless one holds something Inkbar cannot draw again or its author locked it; [Annotations from other programs](https://github.com/inkbar/inkbar/tree/main/packages/core#annotations-from-other-programs) has the rules. An unapplied redaction mark from another program opens as an editable mark; the [`@inkbar/core` README](https://github.com/inkbar/inkbar/tree/main/packages/core#opening-a-saved-file) says when it stays locked. A redaction mark is saved as a Redact annotation and is not applied: the content under it stays in the file until you apply it (see [Redaction](#redaction)). A signed file is saved by appending, so its signature still verifies. When the file cannot be written, Download and Print hand over nothing, the viewer says so, and the `error` event hears a `SaveFailed` error.

The [`@inkbar/core` README](https://github.com/inkbar/inkbar/tree/main/packages/core#saving-into-the-pdf) has the details, including where the saved file differs from the screen.

## Redaction

`InkApplyRedactions` removes the content under every redaction mark of the session. It is disabled while no document is ready and while there is no mark. It shows "Applying redactions…" while it works, keeps focus with `aria-busy` and `aria-disabled`, and a press then does nothing. The document takes no input while Inkbar applies redactions, until the redacted file has replaced it or the apply has failed: the pages, comment threads, plugin commands and cards, undo and redo, and Download and Print are off. Meanwhile a visually hidden polite live region beside the pages says "Applying redactions…" for screen readers. A `click` listener that calls `preventDefault()` stops the apply.

```vue
<InkRoot :src="url" :assets="assets" @redacted="store">
  <InkToolbar>
    <InkToolButton tool="redact-area" />
    <InkApplyRedactions />
  </InkToolbar>
  <InkViewport />
</InkRoot>
```

A press asks first with the built-in "Apply redactions?" dialog. It says how many marks on how many pages, says the change cannot be undone, and adds a line when the marks overlap other annotations and when the file is signed. Focus starts on Cancel. To ask your own way, pass `:redaction-confirm="(preview) => ask(preview)"`, a function that gets `doc.redactionPreview()` and resolves true to apply. `:redaction-confirm="false"` applies without asking.

After the apply, the `redacted` event hears `{ bytes, result }`: the redacted file, which a host that stores files stores, and what was done. `InkRoot` then shows those bytes in place of `src`, with the same key, file name, page, zoom, layout mode, rotation and tool, and with the password the file was opened with. `src` stays as you passed it, and a new `src` opens as usual. A new `src` means a new source identity: a different `key`, or for a source without one, a different URL string, `File` or bytes object. Passing the stored bytes back under the same `key` reopens nothing. The marks are gone, undo history starts over, and Download and Print give the redacted file. The message box says how many redactions were applied, and adds a line when the file has hidden layers or other programs' marks were left in place. A `redacted` listener that throws goes to Vue's own error handling (`app.config.errorHandler` or `onErrorCaptured`), not to the `error` event, and the redacted file still opens. A `src` change made inside the `redacted` listener opens that source instead: the redacted file, its kept view and its message are skipped.

With `v-model:annotations`, Inkbar proposes your list without the marks it applied and without the annotations removed with them, through `update:annotations`, before the redacted file opens. The `change` event that goes with it carries `reason: 'redaction'`. A mark you add while the apply runs stays in that list. With `:history="true"`, the list you answer with is no undo step, however late it comes: the history starts from it. Until you answer, the redacted file shows the proposed list, not the one you still hold.

When the apply fails, the document stays as it was, the message box says why, and the `error` event hears a `RedactionFailed`, `EngineUnavailable` or `NothingToRedact` error. Inkbar refuses a mark over patterned fills, some gradients or some soft-masked artwork, since the engine cannot remove that content ([the exact rule](https://github.com/inkbar/inkbar/tree/main/packages/core#applying-redactions) is in core's README); the message says how many marks and the viewer selects them. Move or delete those marks and apply again.

`useRedaction()` gives the same action for a control of your own: `canRedact` and `busy` are refs, and `apply()` resolves with `result`, or with null when the reader cancelled, nothing was applied, the apply failed, or the root unmounted or another document opened while it ran. It never rejects for a failure the viewer has already shown. A `disabled` prop turns `InkApplyRedactions` off whatever the state, and its default slot receives `{ label, busy, disabled }`.

Inkbar does not clean hidden layers or find copies of content hidden elsewhere in the file, and the removed words may still appear in places it does not look, such as bookmark titles. A signed file's signature stops verifying. The [`@inkbar/core` README](https://github.com/inkbar/inkbar/tree/main/packages/core#applying-redactions) has the details: what the engine removes, what it refuses, the errors, what `result` holds, and the full list of limits.

## Custom rendering

Slots let you render parts yourself. `InkViewport` has `loading`, `empty`, `error`, `locked`, `annotation`, `mark`, `draft` and `page-error` slots. `InkThreadPopover` has a scoped default slot that receives `{ root, replies, reply, update, remove, close, lockSentence }`, the default slot of `InkToolButton` receives `{ active, label }`, and that of `InkCommand` receives `{ label, busy }`. Use the `draft` slot to draw the box you drag out for an area redaction or a text box with your own component. It receives `{ tool, rect }`, where `rect` is in CSS pixels relative to the page. The box takes no pointer events, and your content inherits that. The props are typed as `AnnotationSlotProps`, `MarkSlotProps`, `DraftSlotProps` and `ThreadPopoverSlotProps`, the same types the React and Svelte packages export.

`InkDownloadButton` and `InkPrintButton` download and print the open PDF; `filename` names the download (the opened `File`'s name, else the URL's last segment, else `document.pdf`). Printing loads the file into a hidden frame and opens the browser's print dialog for it; on iOS the PDF opens in a new tab instead. They give the file with this session's changes written into it (see [Saving](#saving)).

`InkRoot`, `InkToolbar`, `InkToolButton`, `InkCommand`, `InkUndo`, `InkRedo`, `InkDownloadButton`, `InkPrintButton`, `InkApplyRedactions`, `InkPrevPage`, `InkNextPage`, `InkBack`, `InkForward`, `InkZoomIn`, `InkZoomOut`, `InkSearchButton` and `InkToolbarButton` take `as-child` to render your own element in place of theirs, such as a button from your design system. Put that element in the default slot. The control keeps its behaviour and accessible name.

### Plugin marks

A plugin's marks are buttons by default. To draw a plugin's marks with your own components, list its records keys in `custom-marks` and give `InkViewport` a `mark` slot. Core still places each mark and makes it focusable, and your content goes inside it.

```vue
<script setup lang="ts">
import type { Suggestion } from './suggestions'
</script>

<InkRoot :src="src" :assets="assets" :plugins="[suggestions]">
  <InkViewport :custom-marks="['sandbox.suggestions']">
    <template #mark="{ record, rects, actions, tabbable }">
      <span
        v-for="(r, i) in rects"
        :key="i"
        class="suggestion-line"
        :style="{ position: 'absolute', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` }"
        :title="(record as Suggestion).reason"
      />
      <button
        v-for="a in actions"
        :key="a.key"
        type="button"
        :tabindex="tabbable ? 0 : -1"
        @click="a.run()"
      >
        {{ a.label }}
      </button>
    </template>
  </InkViewport>
</InkRoot>
```

`record` is typed as `RecordBase`, so cast it to your plugin's record type, as above. A key needs both: a key listed without the slot keeps the default look, and so does a slot with no keys. One slot serves every listed key, so branch on `key` if you list more than one. Other plugins' marks are unaffected. The slot renders inside your app, so `inject` and your own components work in it. Changing `custom-marks` redraws those marks without reloading the viewer.

The mark's container ignores presses, and only your top-level elements take them. Give each box `position: absolute`, one per line, and a press between lines reaches the page, where it can start a text selection. A click or focus inside the mark selects its record. It opens no card.

The slot receives `MarkSlotProps`:

| Prop                       | What it holds                                                                                                                                                                                                                                  |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `key`, `plugin`, `records` | The records key, `<plugin>.<records>`, and its two parts.                                                                                                                                                                                      |
| `record`                   | The record.                                                                                                                                                                                                                                    |
| `rects`                    | One box per line, in CSS pixels relative to the mark (its top-left is 0,0). From the plugin's `rects`, else `[rect]`.                                                                                                                          |
| `box`                      | The mark's own box, in CSS pixels relative to the page.                                                                                                                                                                                        |
| `state`                    | `'selected'` while the record is selected, else `'idle'`.                                                                                                                                                                                      |
| `focused`                  | True while focus is on the mark or inside it.                                                                                                                                                                                                  |
| `tabbable`                 | Whether your controls belong in the Tab order. Set `tabindex="-1"` on them while it is false.                                                                                                                                                  |
| `paused`                   | True while the document takes no edits. Actions do nothing then.                                                                                                                                                                               |
| `select()`                 | Selects the record.                                                                                                                                                                                                                            |
| `actions`                  | The card's actions, in order: `{ key, label, run }`. `key` is the action's name when the card's `actions` is an object, and its index (`"0"`, `"1"`…) when it is an array. `label` is in the viewer's language. Each `run()` is one undo step. |

## Keyboard

The scroll area takes focus. From there:

- With the `highlight` or `redact-area` tool active, `Enter` turns the text selection into a mark.
- With the `note` tool active, `Enter` places a note at the centre of the current page and opens it.
- With the `signature` tool active, `Enter` places the chosen signature at the centre of the current page.
- `Ctrl` or `Cmd` + `Z` undoes. `Ctrl` or `Cmd` + `Shift` + `Z`, or `Ctrl` + `Y`, redoes. `Ctrl` and `Cmd` both work on every platform. The keys do what `InkUndo` and `InkRedo` do, from anywhere in `InkRoot`, toolbars included, and act only while that button is enabled. In a text field or editable content the keys stay with the element, so a field keeps its own text undo. In a `<select>` they are left to the browser, which does nothing with them.
- `Ctrl` or `Cmd` + `P` prints the PDF and `Ctrl` or `Cmd` + `S` downloads it, as `InkPrintButton` and `InkDownloadButton` do, from anywhere in `InkRoot` once the document is ready. Outside `InkRoot` the browser keeps them.

On a focused annotation:

- `Enter` or `Space` selects and activates it. A note or text markup opens its thread; other types are only selected. `Enter` on an editable text box opens its editor instead.
- `ArrowUp` and `ArrowDown` move to the previous or next annotation on the page.
- `Shift` + arrow moves it by 1 pt, or by 10 pt with `Alt` as well.
- `Ctrl` or `Cmd` + `Shift` + arrow resizes an area redaction, text box or shape.
- `Delete` or `Backspace` removes it.
- `Escape` clears the selection.

The full table, with the zoom and page keys, is in the [`@inkbar/core` README](https://github.com/inkbar/inkbar/tree/main/packages/core#tools-and-keyboard).

Set `mark-focus` to `"roving"` on `InkRoot` to make every annotation and plugin mark one Tab stop, and move between them with `ArrowUp` and `ArrowDown`. The default, `"tab"`, gives each mark its own stop. `"none"` gives the marks no Tab stop at all: Tab passes through the pages, a press on a mark or your own code (a list beside the document, say) puts focus on one, and the arrow keys move on from there. You can switch while a document is open. A mark from the `mark` slot is one of those marks. Tab on it steps through your controls in the mark, then leaves the viewer, and Shift + Tab steps back. Its `tabbable` prop is false until focus enters the mark, so your controls stay out of the Tab order until then. If your `@keydown` calls `preventDefault()` on an arrow key, focus stays on your control. A handler that calls `stopPropagation()` on a key also stops the viewer from moving focus for it. Arrow keys and the viewer's keys (`Home`, `End`, `PageUp`, `PageDown`, `+`, `=` and `-`) in a native field (`input`, `textarea`, `select`) or an ARIA widget (textbox, listbox, combobox, slider, spinbutton, radiogroup, menu, grid, tree, tablist) inside a mark stay with that control. [ACCESSIBILITY.md](https://github.com/inkbar/inkbar/blob/main/ACCESSIBILITY.md) has the details.

## Style menus

`InkColorMenu` (with `property="border"`, `"fill"` or `"text"`), `InkLineStyleMenu` (weight, dashes, arrowheads) and `InkTextStyleMenu` (font, size, colour, bold, italic, underline, alignment) edit the selection, or the active tool's style when nothing is selected. They disable when nothing supports their properties. `InkShapeMenu` is a split button for the `shape` tool and renders nothing unless `shapeTool` is in `tools`. `fonts` on `InkRoot` sets the families the text style menu offers.

## Translations

`InkRoot` takes `messages` and `locale`. English is the default; French and German ship as separate entry points, so a bundler drops the ones you don't import. Both are drafts: corrections are welcome as issues.

```vue
<script setup lang="ts">
import { ref } from 'vue'
import {
  InkRoot,
  InkViewport,
  InkToolbar,
  InkToolButton,
  InkSidebar,
  InkPanel,
} from '@inkbar/vue'
import { de } from '@inkbar/core/locales/de'
import { fr } from '@inkbar/core/locales/fr'
import { assets } from 'virtual:inkbar-assets'
import type { InkMessagesInput } from '@inkbar/core'

defineProps<{ src: string }>()

// Your app's translator. Keep it on the same language as `messages`.
declare function t(key: string, params?: object): string

const messages = ref<InkMessagesInput>(fr)
const switchToGerman = () => (messages.value = de)
</script>

<template>
  <button @click="switchToGerman">Deutsch</button>
  <InkRoot :src="src" :assets="assets" :messages="messages">
    <InkToolbar :label="() => t('toolbar')">
      <InkToolButton tool="select-text" />
    </InkToolbar>
    <InkSidebar>
      <InkPanel id="pages" :label="() => t('pages')"></InkPanel>
    </InkSidebar>
    <InkViewport />
  </InkRoot>
</template>
```

Changing `messages` or `locale` relabels the viewer in place. The viewer does not remount, the scroll position holds, and an open menu, popover or dialog stays open. A set carries its `lang`, and without a `locale` the root's `lang` and note dates follow it. Pass `locale` to override.

A message with values is a function of one params object, so `find: { count: ({ current, total }) => t('find.count', { current, total }) }` works with any translation function. Text you supply is yours to translate. `label` on `InkToolButton`, `InkToolbar`, `InkColorMenu`, `InkPanel` and `InkThumbnail`, `handleLabel` on `InkSidebar`, `emptyText` on `InkOutline` and plugin command labels each take a string or a function. Inkbar calls the function again when `messages` or `locale` change. The [`@inkbar/core` README](https://github.com/inkbar/inkbar/tree/main/packages/core#translations) covers `template` and `plural`.

## Styling

Components carry state on data attributes, for example `[data-annotation][data-state="selected"]` and `[data-tool="highlight"][data-state="on"]`. `@inkbar/theme` gives a default look. Your own CSS overrides it without `!important`.

## Composables

`useDocument`, `useAnnotations`, `useTool`, `useSelection`, `useZoom`, `usePage`, `useHistory`, `useEmbedded`, `useCommand`, `useRecords`, `useRecordSelection`, `useSearch`, `useForm`, `useRedaction`, `useTextSelection`, `useToolStyle` and `useToolOptions` read the state of the nearest `InkRoot`. Build your own toolbar or side panel from them. `useZoom` returns the zoom, `setZoom`, `zoomIn` and `zoomOut`, along with `canZoomIn` and `canZoomOut` (false at the largest and smallest scale, so a button can disable itself) and the limits as `min` and `max`. `useToolOptions(id)` reads and sets a tool's options, such as the shape kind, without switching tools; they last as long as `InkRoot`. The tool style that `useToolStyle` reads and sets (colours, line style, text style) belongs to the document: opening another one starts again from the theme's defaults.

## Licence

[MIT](https://github.com/inkbar/inkbar/blob/main/LICENSE). From the team behind [Redactr](https://redactr.io).
