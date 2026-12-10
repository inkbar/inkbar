/** A label a host sets: text, or a function called each time the label is read. */
export type Label = string | (() => string)

/** A message that takes values: a template or a plural, built by `template` and `plural`. */
export type MessageFn<P> = (params: P) => string

type Page = { page: number }
type Total = { current: number; total: number }

/** Every string Inkbar shows, by group. Each group has a complete English default (`en`). */
export interface InkMessages {
  /** The language the set is written in, as a BCP 47 tag: `en`, `fr`, `de`. */
  lang: string
  viewer: {
    document: string
    loading: string
    openFailed: string
    pageFailed: MessageFn<Page>
    /** A download or print could not write the changes into its copy of the file. */
    saveFailed: string
    /** A download or print with changes, while the viewer has stopped reading the document. */
    saveUnavailable: string
    /** Shown in the tab a print opens on iOS while its copy is written. */
    preparingFile: string
    /** The notice over the pages once the viewer has stopped reading the document. */
    engineStopped: string
    /** The notice's button, which starts the viewer again. */
    engineRetry: string
    /** The notice's words while the viewer starts again. */
    engineRestarting: string
    /** The control that applies the redaction marks, removing the content under them. */
    applyRedactions: string
    /** The confirmation's title. */
    redactTitle: string
    /** The confirmation's first line: the marks and the pages they are on. */
    redactSummary: MessageFn<{ marks: number; pages: number }>
    redactPermanent: string
    /** Other annotations a mark overlaps, which go with the content under it. */
    redactOverlapped: MessageFn<{ count: number }>
    /** The file holds a digital signature. */
    redactSigned: string
    /** The confirmation's button that applies. */
    redactConfirm: string
    /** The confirmation's button that closes it, applying nothing. */
    redactCancel: string
    /** The control's text while the marks are applied. */
    redacting: string
    redactFailed: string
    /**
     * Marks lie over content the apply cannot remove (a pattern, a mesh or function-based
     * gradient, soft-masked artwork): `count` of them.
     */
    redactUnremovable: MessageFn<{ count: number }>
    /** The check of the redacted file found content left under a mark. */
    redactUnverified: string
    /** An apply asked for while the viewer has stopped reading the document. */
    redactUnavailable: string
    redactDone: MessageFn<{ marks: number }>
    /** Shown with `redactDone` when the file has hidden layers, which are not cleaned. */
    redactHiddenLayers: string
    /** Shown with `redactDone`: Redact annotations from other programs, left unapplied. */
    redactForeign: MessageFn<{ count: number }>
  }
  toolbar: {
    label: string
    find: string
    download: string
    print: string
    undo: string
    redo: string
    back: string
    forward: string
    zoomIn: string
    zoomOut: string
    zoom: string
    fitWidth: string
    fitPage: string
    zoomPercent: MessageFn<{ percent: number }>
    page: string
    pageOf: MessageFn<{ total: number }>
    previousPage: string
    nextPage: string
  }
  find: {
    field: string
    previous: string
    next: string
    matchCase: string
    close: string
    noResults: string
    count: MessageFn<Total>
    countScanning: MessageFn<Total>
    announce: MessageFn<Total & Page>
    announceScanning: MessageFn<Total & Page>
  }
  search: {
    field: string
    placeholder: string
    prompt: string
    noResults: string
    resultCount: MessageFn<{ count: number }>
    matchPage: MessageFn<Page>
    match: MessageFn<{ index: number }>
  }
  records: {
    empty: string
    itemCount: MessageFn<{ count: number }>
  }
  sidebar: {
    tab: MessageFn<{ label: string; badge: string }>
    resizeLeft: string
    resizeRight: string
  }
  outline: {
    label: string
    empty: string
  }
  thumbnails: {
    page: MessageFn<Page>
  }
  annotations: {
    highlight: string
    underline: string
    strikeout: string
    squiggly: string
    text: string
    freetext: string
    square: string
    circle: string
    line: string
    polyline: string
    polygon: string
    ink: string
    stamp: string
    loupe: string
    mask: string
    redact: string
    signature: string
    withComment: MessageFn<{ name: string }>
    byAuthor: MessageFn<{ name: string; author: string }>
  }
  links: {
    unsupported: string
    goToLink: string
    goToPage: MessageFn<Page>
  }
  tools: {
    'select-text': string
    select: string
    draw: string
    shape: string
    note: string
    highlight: string
    freetext: string
    sketch: string
    signature: string
    'redact-area': string
  }
  lineStyle: {
    label: string
    weight: string
    weightValue: MessageFn<{ points: number }>
    pattern: string
    solid: string
    dashed: string
    arrowheads: string
    arrowNone: string
    arrowStart: string
    arrowEnd: string
    arrowBoth: string
  }
  color: {
    border: string
    fill: string
    textColor: string
    noFill: string
    swatches: string
    custom: string
    customColour: string
  }
  textStyle: {
    label: string
    font: string
    fontSize: string
    bold: string
    italic: string
    underline: string
    alignment: string
    alignLeft: string
    alignCenter: string
    alignRight: string
    alignJustify: string
    size: string
    decrease: string
    increase: string
    emphasis: string
    mixed: string
  }
  highlight: {
    label: string
    choose: string
    menu: string
    kinds: string
    colour: string
    highlightColour: string
    highlight: string
    underline: string
    strikeout: string
    squiggly: string
  }
  shape: {
    label: string
    choose: string
    menu: string
    current: MessageFn<{ kind: string }>
    line: string
    arrow: string
    rectangle: string
    roundedRectangle: string
    ellipse: string
    bubble: string
    star: string
    polygon: string
    loupe: string
    mask: string
    ovalMask: string
  }
  notes: {
    noteThread: string
    commentThread: string
    anonymous: string
    close: string
    comment: string
    reply: string
    delete: string
    deleteHighlight: string
    /** The button that starts an edit of one comment's text, and the name it is announced by. */
    edit: string
    editComment: string
    /** The buttons that keep, and drop, an edit of a comment's text. */
    save: string
    cancel: string
  }
  selection: {
    /** The name of the toolbar of actions that shows by selected text. */
    menu: string
  }
  /**
   * Why one of the file's own annotations cannot be changed, in one sentence, shown where it is
   * selected and in its thread.
   */
  fileAnnotationLocked: {
    /** It carries what Inkbar cannot draw again, and cannot be deleted either. */
    unsupported: string
    /** As `unsupported`, and it may be deleted. */
    unsupportedDeletable: string
    /**
     * As `unsupported`, for a note or text markup that may still be deleted and replied to in its
     * thread.
     */
    unsupportedComment: string
    /**
     * As `unsupported`, for a note or text markup that may not be deleted and may still be
     * replied to in its thread.
     */
    unsupportedReply: string
    /** Its author's flags lock it. */
    author: string
    /** Its author's flags lock it in place, and its text may still change: a free text. */
    authorText: string
    /** The host locks every annotation the file holds. */
    host: string
  }
  signature: {
    sign: string
    trigger: string
    menu: string
    saved: string
    create: string
    dialog: string
    tabs: string
    draw: string
    type: string
    image: string
    pad: string
    clear: string
    name: string
    namePlaceholder: string
    fonts: string
    file: string
    cancel: string
    save: string
    item: MessageFn<{ n: number }>
    remove: MessageFn<{ n: number }>
    imageTooLarge: string
    imageType: string
    storageFull: string
    saveFailed: string
    removeFailed: string
  }
  password: {
    dialog: string
    description: string
    field: string
    submit: string
    cancel: string
    incorrect: string
    locked: string
    unlock: string
  }
  forms: {
    unnamed: string
    sign: string
    signField: MessageFn<{ label: string }>
    signFieldTitle: string
    /** A radio's name: its option, then the group's name. */
    radioOption: MessageFn<{ option: string; label: string }>
    alert: string
    ok: string
  }
  plugins: {
    commandFailed: string
  }
}

type Group = Exclude<keyof InkMessages, 'lang'>

/**
 * What a host passes: any group, any subset of its keys. `lang` names the language it is
 * written in; without a `locale`, the viewer uses it for the root's `lang` and for dates.
 */
export type InkMessagesInput = { lang?: string } & {
  [G in Group]?: Partial<InkMessages[G]>
}
