export * from "./clipboard";

export {
  createEditorState,
  imageSrcCompartment,
  modeCompartment,
  normalizeLineEndings,
  placeholderCompartment,
  readOnlyCompartment,
  readOnlyExtensions,
  setEditorUiCopyEffect,
  setImageSrcResolverEffect,
  setModeEffect,
  setPlaceholderEffect,
  setReadOnlyEffect,
  setThemeEffect,
  setTypographyEffect,
  themeCompartment,
  typographyCompartment,
  uiCopyCompartment,
} from "./createEditor";
export type { CreateEditorStateOptions } from "./createEditor";
export {
  DEFAULT_EDITOR_UI_COPY,
  EDITOR_COPY_SCHEMA_VERSION,
  editorUiCopy,
  localizeWidget,
  CopyAwareWidget,
  editorCopyChanged,
  type EditorUiCopy,
  type LocalizeWidgetOptions,
} from "./i18n";
export {
  attachments,
  type AttachmentsOptions,
  type ImageAttachment,
} from "./extensions/attachments";
export { basicExtensions, createBasicExtensions } from "./extensions/basic";
export { codeLanguages, languageForFilename } from "./extensions/languages";
export { markdownExtensions, qingmoHighlightStyle } from "./extensions/markdown";
export { codeBlockSelectAll, selectAllInCodeBlock } from "./extensions/select-all";
export { qingmoEditorTheme, themeExtension, type EditorTheme } from "./extensions/theme";
export { typographyExtension } from "./extensions/typography";
export {
  PREVIEW_FULL_MAX_UNITS,
  PREVIEW_PARTIAL_MAX_UNITS,
  MAX_LINE_UNITS,
  SYNTAX_TREE_BUDGET_MS,
  OUTLINE_SCAN_MAX_UNITS,
  OUTLINE_SAFETY_MAX_ENTRIES,
  OUTLINE_PANEL_MAX_ENTRIES,
  OUTLINE_PARSE_CHUNK_UNITS,
  OUTLINE_PARSE_MAX_ATTEMPTS_PER_CHUNK,
  OUTLINE_PARSE_CHROMIUM_SLICE_MS,
  OUTLINE_PARSE_WEBKIT_DELAY_MS,
  OUTLINE_PARSE_WEBKIT_SLICE_MS,
  OUTLINE_SCROLL_MARGIN,
  previewTierFor,
  type PreviewTier,
} from "./limits";
export {
  buildHeadingOutline,
  headingOutline,
  outlineParseDriver,
  readHeadingOutline,
  sameHeadingOutline,
  type HeadingOutlineEntry,
  type HeadingOutlineLimitReason,
  type HeadingOutlineState,
  type HeadingOutlineStatus,
} from "./live-preview/outline";
export { readDetailsRanges, scanDetailsTags } from "./live-preview/details-range";
export type { DetailsRange, DetailsTag } from "./live-preview/details-range";
export { buildLivePreviewDecorations, livePreview, livePreviewPlugin } from "./live-preview/plugin";
export { imageSrcResolver, resolveImageSrc, type ImageSrcResolver } from "./live-preview/image-src";
export {
  collectDecorationSpecs,
  readTable,
  type DecorationSpec,
  type LivePreviewWidgetSpec,
  type ParsedTable,
  type TableAlignment,
  type TableCellRange,
  type VisibleRange,
} from "./live-preview/specs";
export { tableBlockPreview } from "./live-preview/table-blocks";
export {
  editorOpenExternal,
  isOpenableHref,
  linkHrefAt,
  openExternalLink,
  type EditorOpenExternalPort,
} from "./live-preview/link-click";
export { codeBlockPreview, type CodeBlockRange } from "./live-preview/code-blocks";
export { mathBlockPreview } from "./live-preview/math-blocks";
export { mermaidBlockPreview } from "./live-preview/mermaid-blocks";
export { frontMatterPreview, readFrontMatter } from "./live-preview/frontmatter";
export type {
  FrontMatterEntry,
  FrontMatterFormat,
  ParsedFrontMatter,
} from "./live-preview/frontmatter";
export { tocPreview } from "./live-preview/toc";
export { definitionListPreview, parseDefinitionList } from "./live-preview/definition-lists";
export type { DefinitionListData } from "./live-preview/definition-lists";
export { detailsBlockPreview, readDetailsBlocks } from "./live-preview/details";
export type { DetailsBlock } from "./live-preview/details";
export { mediaBlockPreview, readMediaBlocks } from "./live-preview/media-blocks";
export type { MediaBlock, MediaKind, MediaSource } from "./live-preview/media-blocks";
export { commentBlockPreview, readCommentBlocks } from "./live-preview/comment-blocks";
export type { CommentBlock, CommentKind } from "./live-preview/comment-blocks";
export { renderMermaid, type MermaidTheme } from "./live-preview/mermaid-render";
export {
  MERMAID_THEME_VERSION,
  buildMermaidTheme,
  diagramInfo,
  diagramKind,
  isMermaidDiagramKind,
  mermaidDiagramConfig,
  mermaidElkConfig,
  mermaidLayout,
  mermaidPaletteKey,
  resolveMermaidPalette,
  sanitizeMermaidPalette,
  type MermaidDiagramInfo,
  type MermaidDiagramKind,
  type MermaidPalette,
  type MermaidThemeConfig,
} from "./live-preview/mermaid-theme";
export { sanitizeMermaidSvg } from "./live-preview/mermaid-sanitize";
export { livePreviewTheme } from "./live-preview/theme";
export { minimapExtension } from "./minimap/minimap";
export type { MinimapOptions, MinimapState } from "./minimap/minimap";
export {
  detectFormatContext,
  INLINE_NODE_NAMES,
  readFormatState,
  type FormatContext,
  type FormatLink,
  type FormatRegion,
  type FormatState,
  type InlineFormat,
} from "./format/context";
export {
  detectSetext,
  isSetextUnderline,
  parseLinePrefix,
  renderLinePrefix,
  withHeading,
  withList,
  withoutHeading,
  withoutList,
  withoutQuote,
  type LinePrefix,
  type ParsedLinePrefix,
} from "./format/prefix";
export { applyBlockFormat, type BlockAction } from "./format/block";
export { protectedLines } from "./format/protected";
export {
  applyInlineFormat,
  applyInlineUnwrapAll,
  applyLink,
  INLINE_FORMATS,
} from "./format/inline";
export {
  applyClearFormat,
  applyFormatCommand,
  isolateHistory,
  type FormatCommand,
} from "./format/commands";

/**
 * Editor presentation modes. The CodeMirror mode compartment reconfigures
 * between these values without recreating the editor view.
 */
export const EDITOR_MODE = {
  source: "source",
  livePreview: "live-preview",
} as const;

export type EditorMode = (typeof EDITOR_MODE)[keyof typeof EDITOR_MODE];
