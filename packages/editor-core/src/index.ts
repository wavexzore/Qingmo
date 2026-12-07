export { writeClipboardText } from "./clipboard";

export {
  createEditorState,
  normalizeLineEndings,
  setEditorUiCopyEffect,
  setImageSrcResolverEffect,
  setModeEffect,
  setPlaceholderEffect,
  setReadOnlyEffect,
  setThemeEffect,
  setTypographyEffect,
} from "./createEditor";
export type { CreateEditorStateOptions } from "./createEditor";
export {
  DEFAULT_EDITOR_UI_COPY,
  EDITOR_COPY_SCHEMA_VERSION,
  editorUiCopy,
  type EditorUiCopy,
} from "./i18n";
export { attachments } from "./extensions/attachments";
export { themeExtension } from "./extensions/theme";
export {
  PREVIEW_FULL_MAX_UNITS,
  PREVIEW_PARTIAL_MAX_UNITS,
  OUTLINE_SCAN_MAX_UNITS,
  OUTLINE_SAFETY_MAX_ENTRIES,
  OUTLINE_PANEL_MAX_ENTRIES,
  OUTLINE_SCROLL_MARGIN,
  previewTierFor,
  type PreviewTier,
} from "./limits";
export {
  headingOutline,
  readHeadingOutline,
  type HeadingOutlineEntry,
  type HeadingOutlineState,
  type HeadingOutlineStatus,
} from "./live-preview/outline";
export { livePreview, livePreviewPlugin } from "./live-preview/plugin";
export { imageSrcResolver } from "./live-preview/image-src";
export { editorOpenExternal, isOpenableHref, openExternalLink } from "./live-preview/link-click";
export type { MermaidDiagramKind } from "./live-preview/mermaid-theme";
export { minimapExtension } from "./minimap/minimap";
export {
  detectFormatContext,
  readFormatState,
  type FormatContext,
  type FormatLink,
  type FormatRegion,
  type FormatState,
  type InlineFormat,
} from "./format/context";
export { parseLinePrefix } from "./format/prefix";
export { applyBlockFormat, type BlockAction } from "./format/block";
export { protectedLines } from "./format/protected";
export { INLINE_FORMATS } from "./format/inline";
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
