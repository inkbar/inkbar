// `@inkbar/core/dom`. Nothing here may evaluate PDF.js at module load: frameworks import this
// entry during server rendering.
// Before anything that builds a schema.
import '../model/schema-build'

export { createPageTransform, normalizeRotation } from './transform'
export type { CssRect, PageTransform, ViewRotation } from './transform'
export {
  computeCssLayout,
  fitZoomCss,
  mostVisiblePageCss,
  visibleRangeCss,
} from './layout'
export type { CssLayout, CssLayoutInput, CssPageBox, LayoutMode } from './layout'
export { createViewport } from './viewport'
export type {
  FitPadding,
  Viewport,
  ViewportHit,
  ViewportOptions,
  ZoomValue,
} from './viewport'
export { attachViewportKeys } from './viewport-keys'
export type { ViewportKeysOptions } from './viewport-keys'
export {
  attachTouchPinch,
  attachTrackpadPinch,
  createZoomPreview,
  pinchFrame,
  wheelFactor,
} from './pinch'
export type {
  PinchFrame,
  TouchPinchOptions,
  TrackpadPinchOptions,
  ZoomPreview,
} from './pinch'
export {
  attachFileKeys,
  downloadDocument,
  fileActionFailure,
  fileBusy,
  printDocument,
} from './file-actions'
export type {
  DownloadOptions,
  FileKeys,
  FileKeysOptions,
  PrintOptions,
} from './file-actions'
export {
  applyRedactionsFlow,
  canRedact,
  redactionBusy,
  redactionDoneMessage,
  redactionFailure,
  runRedaction,
} from './redaction-actions'
export type {
  RedactionFlowOptions,
  RedactionReopen,
  RedactionView,
  RunRedactionOptions,
} from './redaction-actions'
export { editingPaused } from './editing-paused'
export { attachHistoryKeys, keepHistoryFocus } from './history-keys'
export type { HistoryKeysTarget } from './history-keys'
export { createPageRenderer } from './page-renderer'
export type { PageRenderer, PageRendererOptions } from './page-renderer'
export { createTextLayer } from './text-layer'
export type { TextLayerHandle, TextLayerOptions } from './text-layer'
export { cssRectsToUserRects, getSelectionQuads } from './selection'
export type { SelectionQuads } from './selection'
export { TOUCH_SETTLE_MS } from './text-selection'
export type { TextSelection } from './text-selection'
export { createOverlay } from './overlay'
export type {
  AnnotationDecoration,
  DecorateAnnotation,
  Overlay,
  OverlayOptions,
} from './overlay'
export { renderAnnotationContent } from './overlay-render'
export { definePlugin } from './plugins/define'
export type {
  Command,
  CommandSpec,
  InkPlugin,
  LayerSpec,
  PluginContext,
  PluginLayerHandle,
  PluginStoreOptions,
} from './plugins/define'
export type { PluginApi, PluginOptions } from './plugins/api/api'
export type { CommandOptions, CommandRun } from './plugins/api/command'
export type { Records } from './plugins/api/records'
export type { MarksHandle, MarksOptions } from './plugins/api/marks'
export { cardActions } from './plugins/api/card'
export type { CardAction, CardActionEntry, CardSpec } from './plugins/api/card'
export type {
  AnnotationInputOf,
  AnnotationLink,
  AnnotationLinkSpec,
} from './plugins/api/links'
export { commandLabel, unknownCommand } from './plugins/commands'
export { createPluginHost } from './plugins/host'
export type {
  CssBox,
  HostRecords,
  MarkTarget,
  PluginHost,
  PluginHostOptions,
} from './plugins/host'
export type {
  MarksRegistration,
  MarksRegistry,
  RecordSelection,
} from './plugins/registry'
export { createPluginLayers } from './plugins/layer'
export type {
  LayerEvent,
  LayerSource,
  PageLayers,
  PluginLayer,
  PluginLayers,
} from './plugins/layer'
export { createPageMount } from './page-mount'
export type { PageLayer, PageMount, PageMountOptions } from './page-mount'
export type { FormLayer, FormsMode, SignFieldRequest } from './form-layer'
export {
  allTools,
  createToolController,
  createToolOptions,
  drawTool,
  freetextTool,
  highlightTool,
  hitFor,
  noteTool,
  redactAreaTool,
  selectTextTool,
  selectTool,
  shapeTool,
  signatureTool,
  sketchTool,
  trackToolStyle,
  unknownTool,
  withHostTools,
} from './tools'
export type {
  CoreToolId,
  PageHit,
  Tool,
  DraftReporter,
  DraftState,
  ToolContext,
  ToolController,
  ToolControllerOptions,
  ToolId,
  ToolKind,
  PagePress,
  PressKind,
  ToolOptions,
  ToolStyleTracker,
} from './tools'
export {
  DEFAULT_CORNER_RADIUS,
  DEFAULT_FREETEXT_WIDTH,
  DEFAULT_HIGHLIGHT_OPTIONS,
  DEFAULT_SHAPE_SIZE,
  MARKUP_KINDS,
  SHAPE_KINDS,
} from './tools'
export { markSelection } from './tools/mark-selection'
export type { SelectionMarkOverrides, SelectionMarkType } from './tools/mark-selection'
export type {
  HighlightOptions,
  MarkupKind,
  RedactAreaToolOptions,
  ShapeKind,
  ShapeOptions,
  SignatureOptions,
} from './tools'
export type {
  CurrentStyle,
  ScopedToolStyle,
  StyleGroup,
  StyleKey,
  StyleProps,
  ToolStyle,
} from '../model/annotations/tool-style'
export { cssVariableDefaults } from '../model/annotations/defaults'
export { savePictures } from './save-pictures'
export {
  ARROWHEAD_CHOICES,
  ARROWHEAD_ENDING,
  COLOR_COLUMNS,
  DASH_PATTERN,
  FONT_FAMILIES,
  LINE_WEIGHTS,
  SHAPE_COLUMNS,
  SIGNATURE_FONTS,
  SIGNATURE_TABS,
  ZOOM_LEVELS,
  arrowheadChoice,
  clampFontSize,
  colorMenuModel,
  fileLockSentence,
  highlightMenuModel,
  markSlotProps,
  lineStyleMenuModel,
  shapeMenuModel,
  signatureMenuModel,
  textStyleMenuModel,
  threadDeleteLabel,
  threadPopoverLabel,
  toolName,
} from './ui'
export { createPasswordPrompt, lockedStatus } from './password-prompt'
export type { LockedStatus, PasswordPrompt, PasswordPromptState } from './password-prompt'
export { PALETTE } from './palette'
export type { Palette } from './palette'
export type {
  ArrowheadChoice,
  ColorMenuModel,
  ColorMenuSwatch,
  ColorProperty,
  ColorTrigger,
  HighlightMenuItem,
  HighlightMenuModel,
  LineStyleMenuItem,
  LineStyleMenuModel,
  LineStyleMenuSection,
  ShapeMenuItem,
  ShapeMenuModel,
  SignatureMenuItem,
  SignatureMenuModel,
  SignatureTab,
  TextAlignChoice,
  TextAlignKey,
  TextStyleMenuModel,
  TextStyleToggle,
  TextToggleKey,
} from './ui'
export type {
  AnnotationSlotProps,
  AnnotationState,
  MarkSlotProps,
  DraftSlotProps,
  ThreadPopoverSlotProps,
} from './ui'
export { editFreeText } from './freetext-editor'
export type {
  EditorCloseReason,
  FreeTextEditor,
  FreeTextEditorOptions,
} from './freetext-editor'
export {
  focusInitialMenuItem,
  handleMenuKeys,
  handleRadioKeys,
  handleTabKeys,
  menuItems,
  trapTab,
} from './menu-keys'
export { annotationElementFor, observeAnnotationElement } from './annotation-element'
export { observeSelectionAnchor } from './selection-anchor'
export { bindSelectionMenu } from './selection-menu'
export {
  createFocusReturn,
  shouldKeepOpenOnAnnotation,
  watchDetached,
} from './popover-focus'
export type { FocusReturn, FocusReturnOptions } from './popover-focus'
export { createPopover, placePanel } from './viewer/popover'
export type { Popover, PopoverOptions } from './viewer/popover'
export { createSelectionMenu } from './viewer/selection-menu'
export type { SelectionMenu, SelectionMenuOptions } from './viewer/selection-menu'
export { createMessageState } from './messages-state'
export type { MessageState, MessageStore } from './messages-state'
export { mountViewer } from './viewer-engine'
export type { MountViewerOptions, ViewerEngine } from './viewer-engine'
export type { MarkFocus } from './mark-focus'
export { createFindBar } from './search/find-bar'
export {
  handleFindKey,
  handleResultsFieldKey,
  pageSelectionText,
} from './search/find-key'
export { findAnnouncer, findCountText } from './search/find-text'
export { isBlankQuery } from '../model/search-text'
export { createSearchController, viewerSearchOf } from './search/controller'
export type {
  SearchController,
  SearchControllerOptions,
  SearchState,
  ViewerSearch,
} from './search/controller'
export { createRecordList, createRecordListController } from './records/list'
export type { RecordListController, RecordListRow } from './records/list'
export { recordsSource, searchSource } from './records/source'
export type {
  ListItem,
  RecordListSource,
  RecordsSourceDeps,
  RecordsSourceOptions,
} from './records/source'
export { createSearchResults } from './records/search-results'
export type { SearchResultsOptions } from './records/search-results'
export {
  createSidebarController,
  SIDEBAR_WIDTH,
  sidebarBadge,
} from './sidebar/controller'
export type {
  SidebarController,
  SidebarControllerOptions,
  SidebarLayout,
  SidebarOpen,
  SidebarPanelInfo,
  SidebarSide,
  SidebarState,
} from './sidebar/controller'
export { createSidebar } from './sidebar/sidebar'
export { MIN_DOCUMENT_WIDTH } from './sidebar/placement'
export { createThumbnails, createThumbnailsController } from './thumbnails/list'
export type {
  ThumbnailsController,
  ThumbnailsDeps,
  ThumbnailsOptions,
  ThumbnailsState,
} from './thumbnails/list'
export {
  createThumbnail,
  createThumbnailPainter,
  THUMBNAIL_WIDTH,
  thumbnailSize,
} from './thumbnails/thumbnail'
export type {
  ThumbnailDeps,
  ThumbnailOptions,
  ThumbnailPainter,
} from './thumbnails/thumbnail'
export type { Navigation, NavigationDeps } from './navigation'
export { createOutlineController, outlineTreeAttrs } from './outline/controller'
export type { OutlineController, OutlineControllerDeps } from './outline/controller'
export { createOutline } from './outline/outline'
export type { OutlineOptions } from './outline/outline'
export { createViewer } from './viewer/create-viewer'
export type { CreateViewerOptions, Viewer } from './viewer/create-viewer'
export {
  createApplyRedactionsButton,
  createBack,
  createCommandButton,
  createForward,
  createIcon,
  createNextPage,
  createPageCount,
  createPageInput,
  createPrevPage,
  createRedo,
  createToolbar,
  createToolbarSeparator,
  createToolButton,
  createDownloadButton,
  createPrintButton,
  createUndo,
  createZoomIn,
  createZoomOut,
  createSearchButton,
  createZoomSelect,
} from './viewer/controls'
export { createLineStyleMenu } from './viewer/style-menu'
export { createColorMenu } from './viewer/color-menu'
export { createTextStyleMenu } from './viewer/text-style-menu'
export { createShapeMenu } from './viewer/shape-menu'
export { createHighlightMenu } from './viewer/highlight-menu'
export { SHAPE_ICONS } from './shape-icons'
export { MARKUP_ICONS } from './markup-icons'
export type { ColorMenuOptions } from './viewer/color-menu'
export { createMenu } from './viewer/menu'
export type { Menu, MenuOptions } from './viewer/menu'
export {
  createImageSignature,
  createSignaturePad,
  createTypedSignature,
  fontFamilyValue,
  renderTypedSignature,
  SIGNATURE_IMAGE_MAX_LENGTH,
  SIGNATURE_IMAGE_MAX_SIDE,
  SIGNATURE_IMAGE_TYPES,
  signaturePreview,
} from './signature-pad'
export type { SignaturePad, TypedSignatureOptions } from './signature-pad'
export { createSignatureDraft } from './signature-draft'
export type { SignatureDraft, SignatureDraftState } from './signature-draft'
export {
  createSignatureMenu,
  createSignaturePreview,
  createSignFieldMenu,
} from './viewer/signature-menu'
export type { SignFieldMenu, SignFieldMenuOptions } from './viewer/signature-menu'
export { createFormAlert } from './viewer/form-alert'
export type { FormAlert } from './viewer/form-alert'
export { signField } from '../model/form/sign'
export { createSignatureDialog } from './viewer/signature-dialog'
export type { SignatureDialog, SignatureDialogOptions } from './viewer/signature-dialog'
export { createPasswordDialog } from './viewer/password-dialog'
export type { PasswordDialog, PasswordDialogOptions } from './viewer/password-dialog'
export { createRedactionDialog } from './viewer/redaction-dialog'
export type { RedactionDialog, RedactionDialogOptions } from './viewer/redaction-dialog'
