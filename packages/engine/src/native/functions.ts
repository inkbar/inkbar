// Argument and return kinds for every function the WebAssembly build exports.
// This is a 32-bit build: pointers, size_t and unsigned long are all 32 bits.
type Kind = 'ptr' | 'i32' | 'f32' | 'void' | 'i64'

export const FUNCTIONS = {
  malloc: { args: ['i32'], ret: 'ptr' },
  free: { args: ['ptr'], ret: 'void' },
  INK_Init: { args: [], ret: 'void' },
  INK_Destroy: { args: [], ret: 'void' },
  // (FPDF_DOCUMENT doc, unsigned long flags) -> InkWriter*
  INK_Save: { args: ['ptr', 'i32'], ret: 'ptr' },
  INK_WriterData: { args: ['ptr'], ret: 'ptr' },
  INK_WriterSize: { args: ['ptr'], ret: 'i32' },
  INK_WriterFree: { args: ['ptr'], ret: 'void' },
  // (const void* data_buf, size_t size, FPDF_BYTESTRING password)
  FPDF_LoadMemDocument64: { args: ['ptr', 'i32', 'ptr'], ret: 'ptr' },
  FPDF_CloseDocument: { args: ['ptr'], ret: 'void' },
  FPDF_GetLastError: { args: [], ret: 'i32' },
  FPDF_GetPageCount: { args: ['ptr'], ret: 'i32' },
  FPDF_LoadPage: { args: ['ptr', 'i32'], ret: 'ptr' },
  FPDF_ClosePage: { args: ['ptr'], ret: 'void' },
  FPDF_GetPageWidthF: { args: ['ptr'], ret: 'f32' },
  FPDF_GetPageHeightF: { args: ['ptr'], ret: 'f32' },
  FPDFPage_GetRotation: { args: ['ptr'], ret: 'i32' },
  // (int width, int height, int format, void* first_scan, int stride)
  FPDFBitmap_CreateEx: { args: ['i32', 'i32', 'i32', 'ptr', 'i32'], ret: 'ptr' },
  // (bitmap, int left, int top, int width, int height, FPDF_DWORD color)
  FPDFBitmap_FillRect: { args: ['ptr', 'i32', 'i32', 'i32', 'i32', 'i32'], ret: 'i32' },
  FPDFBitmap_GetBuffer: { args: ['ptr'], ret: 'ptr' },
  FPDFBitmap_GetStride: { args: ['ptr'], ret: 'i32' },
  FPDFBitmap_Destroy: { args: ['ptr'], ret: 'void' },
  // (bitmap, page, int start_x, int start_y, int size_x, int size_y, int rotate, int flags)
  FPDF_RenderPageBitmap: {
    args: ['ptr', 'ptr', 'i32', 'i32', 'i32', 'i32', 'i32', 'i32'],
    ret: 'void',
  },
  // (FPDF_DOCUMENT doc, float left, float bottom, float right, float top,
  //  const unsigned char* content, size_t content_len, int transparency_group)
  INK_Appearance_New: {
    args: ['ptr', 'f32', 'f32', 'f32', 'f32', 'ptr', 'i32', 'i32'],
    ret: 'ptr',
  },
  // (INK_APPEARANCE* a, const char* name, const char* base_font)
  INK_Appearance_AddFont: { args: ['ptr', 'ptr', 'ptr'], ret: 'i32' },
  // (INK_APPEARANCE* a, const char* name, float fill, float stroke)
  INK_Appearance_AddOpacity: { args: ['ptr', 'ptr', 'f32', 'f32'], ret: 'i32' },
  // (INK_APPEARANCE* a, const char* name, int mode)
  INK_Appearance_AddBlend: { args: ['ptr', 'ptr', 'i32'], ret: 'i32' },
  // (INK_APPEARANCE* a, const char* name, int format, const unsigned char* data, size_t len)
  INK_Appearance_AddImage: { args: ['ptr', 'ptr', 'i32', 'ptr', 'i32'], ret: 'i32' },
  // (INK_APPEARANCE* a, const char* name, int page_index)
  INK_Appearance_AddPage: { args: ['ptr', 'ptr', 'i32'], ret: 'i32' },
  // (INK_APPEARANCE* a, const char* name, INK_APPEARANCE* child)
  INK_Appearance_AddForm: { args: ['ptr', 'ptr', 'ptr'], ret: 'i32' },
  INK_Appearance_Free: { args: ['ptr'], ret: 'void' },
  // (FPDF_ANNOTATION annot, INK_APPEARANCE* a)
  INK_Annot_SetAppearance: { args: ['ptr', 'ptr'], ret: 'i32' },
  // (FPDF_ANNOTATION annot, const unsigned char* json, size_t len)
  INK_Annot_SetData: { args: ['ptr', 'ptr', 'i32'], ret: 'i32' },
  // (FPDF_ANNOTATION annot, const char* key) -> 1 removed, 0 absent, -1 refused
  INK_Annot_RemoveKey: { args: ['ptr', 'ptr'], ret: 'i32' },
  // (FPDF_ANNOTATION annot, float left, float top, float right, float bottom) -> 1, -1 refused
  INK_Annot_SetFringe: { args: ['ptr', 'f32', 'f32', 'f32', 'f32'], ret: 'i32' },
  // (FPDF_PAGE page, FPDF_ANNOTATION annot) -> 1 moved or already last, 0 refused
  INK_Annot_MoveToEnd: { args: ['ptr', 'ptr'], ret: 'i32' },
  // (FPDF_PAGE page, FPDF_ANNOTATION annot) -> the pop-up's handle, closed with
  //  FPDFPage_CloseAnnot, or NULL
  INK_Annot_Popup: { args: ['ptr', 'ptr'], ret: 'ptr' },
  // (FPDF_PAGE page, FS_RECTF* rect)
  FPDF_GetPageBoundingBox: { args: ['ptr', 'ptr'], ret: 'i32' },
  // (FPDF_DOCUMENT document, FPDF_BOOL enabled)
  EPDF_SetRuntimeOwnerPermissions: { args: ['ptr', 'i32'], ret: 'i32' },
  // (FPDF_PAGE page, FPDF_ANNOTATION_SUBTYPE subtype)
  FPDFPage_CreateAnnot: { args: ['ptr', 'i32'], ret: 'ptr' },
  FPDFPage_CloseAnnot: { args: ['ptr'], ret: 'void' },
  // (FPDF_PAGE page, unsigned int obj_num); the handle is closed with FPDFPage_CloseAnnot
  EPDFPage_GetAnnotByObjectNumber: { args: ['ptr', 'i32'], ret: 'ptr' },
  // (FPDF_PAGE page, unsigned int obj_num)
  EPDFPage_RemoveAnnotByObjectNumber: { args: ['ptr', 'i32'], ret: 'i32' },
  // Not called here: the build's own check of the binary reads object numbers with it.
  EPDFAnnot_GetObjectNumber: { args: ['ptr'], ret: 'i32' },
  // (FPDF_ANNOTATION annot, const FS_RECTF* rect)
  FPDFAnnot_SetRect: { args: ['ptr', 'ptr'], ret: 'i32' },
  FPDFAnnot_SetFlags: { args: ['ptr', 'i32'], ret: 'i32' },
  // (FPDF_ANNOTATION annot, FPDF_BYTESTRING key, FPDF_WIDESTRING value)
  FPDFAnnot_SetStringValue: { args: ['ptr', 'ptr', 'ptr'], ret: 'i32' },
  // (FPDF_ANNOTATION annot, const FS_QUADPOINTSF* quad_points)
  FPDFAnnot_AppendAttachmentPoints: { args: ['ptr', 'ptr'], ret: 'i32' },
  // (FPDF_ANNOTATION annot, const FS_POINTF* points, size_t point_count)
  FPDFAnnot_AddInkStroke: { args: ['ptr', 'ptr', 'i32'], ret: 'i32' },
  // (FPDF_ANNOTATION annot, float horizontal_radius, float vertical_radius, float border_width)
  FPDFAnnot_SetBorder: { args: ['ptr', 'f32', 'f32', 'f32'], ret: 'i32' },
  // (FPDF_ANNOTATION annot, FPDF_ANNOT_BORDER_STYLE style, float width)
  EPDFAnnot_SetBorderStyle: { args: ['ptr', 'i32', 'f32'], ret: 'i32' },
  // (FPDF_ANNOTATION annot, const float* dash_array, unsigned long count)
  EPDFAnnot_SetBorderDashPattern: { args: ['ptr', 'ptr', 'i32'], ret: 'i32' },
  // (FPDF_ANNOTATION annot, FPDFANNOT_COLORTYPE type, unsigned int R, G, B)
  EPDFAnnot_SetColor: { args: ['ptr', 'i32', 'i32', 'i32', 'i32'], ret: 'i32' },
  EPDFAnnot_SetOpacity: { args: ['ptr', 'f32'], ret: 'i32' },
  // (FPDF_ANNOTATION annot, const FS_POINTF* points, unsigned long count)
  EPDFAnnot_SetVertices: { args: ['ptr', 'ptr', 'i32'], ret: 'i32' },
  // (FPDF_ANNOTATION annot, const FS_POINTF* start, const FS_POINTF* end)
  EPDFAnnot_SetLine: { args: ['ptr', 'ptr', 'ptr'], ret: 'i32' },
  // (FPDF_ANNOTATION annot, FPDF_ANNOT_LINE_END start_style, FPDF_ANNOT_LINE_END end_style)
  EPDFAnnot_SetLineEndings: { args: ['ptr', 'i32', 'i32'], ret: 'i32' },
  // (FPDF_ANNOTATION annot, FPDF_BYTESTRING intent)
  EPDFAnnot_SetIntent: { args: ['ptr', 'ptr'], ret: 'i32' },
  // (FPDF_ANNOTATION annot, const FS_POINTF* points, unsigned long count)
  EPDFAnnot_SetCalloutLine: { args: ['ptr', 'ptr', 'i32'], ret: 'i32' },
  // (FPDF_ANNOTATION annot, FPDF_STANDARD_FONT font, float font_size, unsigned int R, G, B)
  EPDFAnnot_SetDefaultAppearance: {
    args: ['ptr', 'i32', 'f32', 'i32', 'i32', 'i32'],
    ret: 'i32',
  },
  // (FPDF_ANNOTATION annot, FPDF_TEXT_ALIGNMENT alignment)
  EPDFAnnot_SetTextAlignment: { args: ['ptr', 'i32'], ret: 'i32' },
  // (FPDF_ANNOTATION annot, FPDF_BYTESTRING key, FPDF_ANNOTATION linked_annot)
  EPDFAnnot_SetLinkedAnnot: { args: ['ptr', 'ptr', 'ptr'], ret: 'i32' },
  // (FPDF_ANNOTATION annot, FPDF_BYTESTRING name)
  EPDFAnnot_SetName: { args: ['ptr', 'ptr'], ret: 'i32' },
  // (FPDF_DOCUMENT document) -> EPDF_FORM_MODEL
  EPDFForm_LoadModel: { args: ['ptr'], ret: 'ptr' },
  EPDFForm_CloseModel: { args: ['ptr'], ret: 'void' },
  EPDFForm_CountFields: { args: ['ptr'], ret: 'i32' },
  // (EPDF_FORM_MODEL model, int field_index) -> uint32_t
  EPDFForm_GetFieldObjNum: { args: ['ptr', 'i32'], ret: 'i32' },
  // (model, int field_index, FPDF_WCHAR* buffer, unsigned long buflen) -> unsigned long
  EPDFForm_GetFieldName: { args: ['ptr', 'i32', 'ptr', 'i32'], ret: 'i32' },
  EPDFForm_GetFieldFamily: { args: ['ptr', 'i32'], ret: 'i32' },
  // (EPDF_FORM_MODEL model, int field_index) -> uint32_t, the effective /Ff flags
  EPDFForm_GetFieldFlags: { args: ['ptr', 'i32'], ret: 'i32' },
  // (EPDF_FORM_MODEL model, int field_index) -> int, an EPDF_FORM_VALUE_* shape of /V
  EPDFForm_GetFieldValueKind: { args: ['ptr', 'i32'], ret: 'i32' },
  // (EPDF_FORM_MODEL model, int field_index) -> int, the number of /Opt options
  EPDFForm_CountFieldOptions: { args: ['ptr', 'i32'], ret: 'i32' },
  // (model, int field_index, int option_index, FPDF_WCHAR* buffer, unsigned long buflen)
  //  -> unsigned long
  EPDFForm_GetFieldOptionValue: { args: ['ptr', 'i32', 'i32', 'ptr', 'i32'], ret: 'i32' },
  EPDFForm_CountFieldWidgets: { args: ['ptr', 'i32'], ret: 'i32' },
  // (model, int field_index, int widget_index, void* buffer, unsigned long buflen)
  EPDFForm_GetFieldWidgetOnState: {
    args: ['ptr', 'i32', 'i32', 'ptr', 'i32'],
    ret: 'i32',
  },
  // (FPDF_DOCUMENT document, uint32_t field_objnum, int kind,
  //  const FPDF_WIDESTRING* values, unsigned long value_count)
  EPDFForm_SetFieldValue: { args: ['ptr', 'i32', 'i32', 'ptr', 'i32'], ret: 'i32' },
  // (FPDF_DOCUMENT document, uint32_t field_objnum, const int* indices, unsigned long index_count)
  EPDFForm_SetFieldSelectedIndices: { args: ['ptr', 'i32', 'ptr', 'i32'], ret: 'i32' },
  // (document, uint32_t field_objnum, const FPDF_BOOL* checked, unsigned long checked_count,
  //  uint32_t* changed_widget_objnums, unsigned long buffer_size, unsigned long* out_changed_count)
  EPDFForm_SetFieldWidgetsChecked: {
    args: ['ptr', 'i32', 'ptr', 'i32', 'ptr', 'i32', 'ptr'],
    ret: 'i32',
  },
  // (document, uint32_t field_objnum, uint32_t* changed_widget_objnums,
  //  unsigned long buffer_size, unsigned long* out_changed_count)
  EPDFForm_RedrawFieldWidgets: { args: ['ptr', 'i32', 'ptr', 'i32', 'ptr'], ret: 'i32' },
  // (document, uint32_t field_objnum, FPDF_WIDESTRING appearance_text,
  //  uint32_t* changed_widget_objnums, unsigned long buffer_size, unsigned long* out_changed_count)
  EPDFForm_SetFieldAppearanceText: {
    args: ['ptr', 'i32', 'ptr', 'ptr', 'i32', 'ptr'],
    ret: 'i32',
  },
  // Not called here: INK_Redact_ApplyPage calls both. (FPDF_PAGE page,
  //  FPDF_ANNOTATION* annots, int count, uint32_t* out_removed) -> FPDF_BOOL
  EPDFPage_ApplyRedactions: { args: ['ptr', 'ptr', 'i32', 'ptr'], ret: 'i32' },
  FPDFPage_GenerateContent: { args: ['ptr'], ret: 'i32' },
  // (FPDF_DOCUMENT doc, FPDF_ANNOTATION annot, INK_APPEARANCE* appearance); takes the appearance
  INK_Redact_SetOverlay: { args: ['ptr', 'ptr', 'ptr'], ret: 'i32' },
  // (FPDF_DOCUMENT doc, FPDF_PAGE page, const FPDF_ANNOTATION* marks, int count,
  //  unsigned* out_removed, unsigned* out_left) -> 1 applied, 0 none, -1 failed
  INK_Redact_ApplyPage: {
    args: ['ptr', 'ptr', 'ptr', 'i32', 'ptr', 'ptr'],
    ret: 'i32',
  },
  // (FPDF_DOCUMENT doc, int page_index, const float* quads, int count) -> char* JSON report of
  //  what the apply cannot remove under each quad, freed with INK_Inspect_Free; NULL when it
  //  could not look
  INK_Redact_Unremovable: { args: ['ptr', 'i32', 'ptr', 'i32'], ret: 'ptr' },
  // (FPDF_DOCUMENT doc, unsigned* out_removed, unsigned* out_attachment_count)
  INK_Sanitize: { args: ['ptr', 'ptr', 'ptr'], ret: 'i32' },
  // Not called yet. (FPDF_DOCUMENT doc, int page_index, const float* quads, int count)
  //  -> char* JSON report, freed with INK_Inspect_Free
  INK_Inspect_Page: { args: ['ptr', 'i32', 'ptr', 'i32'], ret: 'ptr' },
  // (FPDF_DOCUMENT doc, const unsigned char* bytes, unsigned long size) -> char* JSON report
  INK_Inspect_File: { args: ['ptr', 'ptr', 'i32'], ret: 'ptr' },
  INK_Inspect_Free: { args: ['ptr'], ret: 'void' },
  // (bitmap, page, int start_x, int start_y, int size_x, int size_y, int rotate, int flags,
  //  const unsigned int* skip, int skip_count, const int* skip_at, int skip_at_count)
  //  -> InkRender*
  INK_Render_Start: {
    args: [
      'ptr',
      'ptr',
      'i32',
      'i32',
      'i32',
      'i32',
      'i32',
      'i32',
      'ptr',
      'i32',
      'ptr',
      'i32',
    ],
    ret: 'ptr',
  },
  // (InkRender* r, int slice_ms)
  INK_Render_Continue: { args: ['ptr', 'i32'], ret: 'i32' },
  INK_Render_Close: { args: ['ptr'], ret: 'void' },
  // (FPDF_PAGE page)
  INK_Page_UserUnit: { args: ['ptr'], ret: 'f32' },
  // (FPDF_DOCUMENT doc, int page_index, float* out): left, bottom, right, top, rotation, user unit
  INK_Page_Facts: { args: ['ptr', 'i32', 'ptr'], ret: 'i32' },
  // (int key_bit, const unsigned char* data, size_t len)
  INK_Fonts_Register: { args: ['i32', 'ptr', 'i32'], ret: 'i32' },
  // (FPDF_DOCUMENT doc, int page_index)
  INK_Fonts_PageNeeds: { args: ['ptr', 'i32'], ret: 'i32' },
  INK_Fonts_TakeMisses: { args: [], ret: 'i32' },
  // (FPDF_DOCUMENT doc, int page_index) -> InkText*; NULL when the page cannot be read
  INK_Text_Page: { args: ['ptr', 'i32'], ret: 'ptr' },
  // (const InkText* t) -> the number of characters
  INK_Text_Count: { args: ['ptr'], ret: 'i32' },
  // Count unsigned ints, owned by the InkText
  INK_Text_Codes: { args: ['ptr'], ret: 'ptr' },
  // Count x 15 floats, owned by the InkText
  INK_Text_Geometry: { args: ['ptr'], ret: 'ptr' },
  // Count bytes, owned by the InkText
  INK_Text_Flags: { args: ['ptr'], ret: 'ptr' },
  // Count unsigned shorts, owned by the InkText
  INK_Text_Fonts: { args: ['ptr'], ret: 'ptr' },
  // NUL-terminated UTF-8 JSON, owned by the InkText
  INK_Text_FontTable: { args: ['ptr'], ret: 'ptr' },
  // (const InkText* t) -> 1 when the page had more than 1,000,000 characters
  INK_Text_Truncated: { args: ['ptr'], ret: 'i32' },
  INK_Text_Free: { args: ['ptr'], ret: 'void' },
  // (FPDF_DOCUMENT doc, int page_index) -> char* JSON, freed with INK_Json_Free; NULL on failure
  INK_Links_Page: { args: ['ptr', 'i32'], ret: 'ptr' },
  // (FPDF_DOCUMENT doc) -> char* JSON, freed with INK_Json_Free
  INK_Outline: { args: ['ptr'], ret: 'ptr' },
  // (FPDF_DOCUMENT doc, const unsigned char* name, int len) -> char* JSON, freed with INK_Json_Free
  INK_Dest_Named: { args: ['ptr', 'ptr', 'i32'], ret: 'ptr' },
  // (FPDF_DOCUMENT doc, int page_index) -> char* JSON, freed with INK_Json_Free; NULL on failure
  INK_Annots_Page: { args: ['ptr', 'i32'], ret: 'ptr' },
  // (FPDF_DOCUMENT doc, int page_index) -> char* JSON, freed with INK_Json_Free; NULL on failure
  INK_Struct_Order: { args: ['ptr', 'i32'], ret: 'ptr' },
  // (FPDF_DOCUMENT doc, int page_index, int object_number, int generation, int* out_size)
  //  -> the decoded /INKB_Gloss stream, freed with INK_Json_Free; NULL when there is none
  INK_Annot_SavedData: { args: ['ptr', 'i32', 'i32', 'i32', 'ptr'], ret: 'ptr' },
  // (FPDF_BITMAP bitmap, FPDF_PAGE page, int annot_index, const char* state,
  //  const float* matrix) -> 1 when it drew
  INK_Annot_Draw: { args: ['ptr', 'ptr', 'i32', 'ptr', 'ptr'], ret: 'i32' },
  // (FPDF_DOCUMENT doc) -> char* JSON, freed with INK_Json_Free
  INK_Form: { args: ['ptr'], ret: 'ptr' },
  // (FPDF_DOCUMENT doc) -> char* JSON, freed with INK_Json_Free
  INK_Scripts: { args: ['ptr'], ret: 'ptr' },
  // (FPDF_DOCUMENT doc) -> char* JSON, freed with INK_Json_Free
  INK_Doc_Facts: { args: ['ptr'], ret: 'ptr' },
  INK_Json_Free: { args: ['ptr'], ret: 'void' },
} as const satisfies Record<string, { args: readonly Kind[]; ret: Kind }>

type Returned<R extends Kind> = R extends 'void' ? void : number

export type Native = {
  [K in keyof typeof FUNCTIONS]: (
    ...args: number[]
  ) => Returned<(typeof FUNCTIONS)[K]['ret']>
}
