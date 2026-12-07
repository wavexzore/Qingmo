/**
 * Inline format markers and syntax-node names. Kept in their own module so
 * both the writer (`inline.ts`) and the reader (`context.ts`) can depend on
 * it without a circular import; dependency-cruiser counts type-only imports.
 */
export type InlineFormat = "bold" | "italic" | "strike" | "highlight" | "inlineCode";

export interface InlineSpec {
  marker: string;
  node: string;
  mark: string;
}

export const INLINE_SPECS: Readonly<Record<InlineFormat, InlineSpec>> = {
  bold: { marker: "**", node: "StrongEmphasis", mark: "EmphasisMark" },
  italic: { marker: "*", node: "Emphasis", mark: "EmphasisMark" },
  strike: { marker: "~~", node: "Strikethrough", mark: "StrikethroughMark" },
  inlineCode: { marker: "`", node: "InlineCode", mark: "CodeMark" },
  highlight: { marker: "==", node: "Highlight", mark: "HighlightMark" },
};

/** Canonical toolbar/menu order; desktop projects it instead of mirroring it. */
export const INLINE_FORMATS: readonly InlineFormat[] = Object.keys(INLINE_SPECS) as InlineFormat[];

/** Read-side node lookup, derived so a rename cannot drift from the writer. */
export const INLINE_NODE_NAMES: Readonly<Record<InlineFormat, string>> = Object.fromEntries(
  Object.entries(INLINE_SPECS).map(([format, spec]) => [format, spec.node]),
) as Record<InlineFormat, string>;
