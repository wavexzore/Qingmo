import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";

import { SYNTAX_TREE_BUDGET_MS } from "../limits";
import { commentBlockPreview } from "../live-preview/comment-blocks";
import { codeBlockPreview } from "../live-preview/code-blocks";
import { detailsBlockPreview } from "../live-preview/details";
import { frontMatterPreview, readFrontMatter } from "../live-preview/frontmatter";
import { mathBlockPreview } from "../live-preview/math-blocks";
import { mediaBlockPreview } from "../live-preview/media-blocks";
import { mermaidBlockPreview } from "../live-preview/mermaid-blocks";
import { tableBlockPreview } from "../live-preview/table-blocks";
import { tocPreview } from "../live-preview/toc";

import { treeAt } from "./inline";
import { INLINE_NODE_NAMES, type InlineFormat } from "./markers";
import { parseLinePrefix } from "./prefix";
import { hasInlineHints, hasStructuralHints, protectedLines } from "./protected";
import { formatLine, selectedLineNumbers, setextUnderlines, withUnderlinedHeading } from "./lines";

export type FormatRegion =
  | "prose"
  | "link"
  | "inlineCode"
  | "inlineMath"
  | "codeBlock"
  | "table"
  | "frontmatter"
  | "html"
  | "mathBlock"
  | "mermaid"
  | "widget";

export interface FormatLink {
  href: string;
  from: number;
  to: number;
  textFrom: number;
  textTo: number;
  hrefFrom: number;
  hrefTo: number;
}

export interface FormatContext {
  region: FormatRegion;
  pos: number;
  link: FormatLink | null;
}

export type { InlineFormat } from "./markers";
export { INLINE_NODE_NAMES } from "./markers";

export interface FormatState {
  inlineAvailable: boolean;
  inline: Record<InlineFormat, "on" | "off" | "mixed">;
  heading: 0 | 1 | 2 | 3 | 4 | 5 | 6 | "mixed";
  list: "none" | "ul" | "ol" | "task" | "mixed";
  quote: boolean | "mixed";
  /** Every selection head sits in a fenced or indented code block. */
  inCodeBlock: boolean;
  /** Link at the main selection; falls back to the first range that has one. */
  link: FormatLink | null;
}

interface Range {
  from: number;
  to: number;
}

function intersects(ranges: readonly Range[], from: number, to: number): boolean {
  return ranges.some((range) => range.from <= to && range.to >= from);
}

function decodeDestination(raw: string): string {
  return raw
    .trim()
    .replace(/^<|>$/g, "")
    .replace(/\\([!-/:-@[-`{-~])/g, "$1")
    .replace(/&(?:amp|lt|gt|quot|#39);/g, (entity) =>
      entity === "&amp;"
        ? "&"
        : entity === "&lt;"
          ? "<"
          : entity === "&gt;"
            ? ">"
            : entity === "&quot;"
              ? '"'
              : "'",
    );
}

function linkAt(state: EditorState, node: SyntaxNode): FormatLink | null {
  const { doc } = state;
  const marks: { from: number; to: number; text: string }[] = [];
  let url: { from: number; to: number } | null = null;
  for (let child: SyntaxNode | null = node.firstChild; child; child = child.nextSibling) {
    if (child.name === "LinkMark") {
      const text = doc.sliceString(child.from, child.to);
      if (text === "[" || text === "]") marks.push({ from: child.from, to: child.to, text });
    } else if (child.name === "URL") {
      url = { from: child.from, to: child.to };
    }
  }
  const opening = marks.find((mark) => mark.text === "[");
  const closing = marks.find((mark) => mark.text === "]");
  if (!opening || !closing) return null;

  let hrefFrom = opening.to;
  let hrefTo = closing.from;
  if (url) {
    hrefFrom = url.from;
    hrefTo = url.to;
    if (doc.sliceString(hrefFrom, hrefFrom + 1) === "<") hrefFrom += 1;
    if (hrefTo > hrefFrom && doc.sliceString(hrefTo - 1, hrefTo) === ">") hrefTo -= 1;
  }
  return {
    href: url ? decodeDestination(doc.sliceString(hrefFrom, hrefTo)) : "",
    from: node.from,
    to: node.to,
    textFrom: opening.to,
    textTo: closing.from,
    hrefFrom,
    hrefTo,
  };
}

/**
 * Finds a `$$` fence pair around the line. Code fences are already caught by
 * `codeBlockPreview` before this runs, so their ranges are reused instead of
 * rescanning every line of the document.
 */
function insideMathFence(state: EditorState, pos: number): boolean {
  const { doc } = state;
  const line = doc.lineAt(pos);
  if (line.text.trim() === "$$") return true;
  const limit = 200;
  const code = state.field(codeBlockPreview, false)?.ranges ?? [];
  const isDelimiter = (number: number): boolean => {
    const candidate = doc.line(number);
    if (candidate.text.trim() !== "$$") return false;
    return !code.some((range) => range.from <= candidate.to && range.to >= candidate.from);
  };

  let opening = -1;
  for (let number = line.number - 1; number >= 1 && number >= line.number - limit; number -= 1) {
    if (isDelimiter(number)) {
      opening = number;
      break;
    }
  }
  if (opening < 0) return false;
  for (
    let number = line.number + 1;
    number <= doc.lines && number <= line.number + limit;
    number += 1
  ) {
    if (isDelimiter(number)) return true;
  }
  return false;
}

function blocked(field: { blocked?: readonly Range[] } | null | undefined): readonly Range[] {
  return field?.blocked ?? [];
}

function widgetRanges(
  field: { ranges: readonly Range[]; blocked: readonly Range[] } | null | undefined,
): readonly Range[] {
  return field ? [...field.blocked, ...field.ranges] : [];
}

/**
 * Read-only region detection used before opening the format menu. Block-level
 * sources of truth run first so a link inside a table still counts as a table.
 */
export function detectFormatContext(
  state: EditorState,
  pos: number,
  assoc: -1 | 1 = -1,
  providedTree?: import("@lezer/common").Tree,
): FormatContext {
  const clamped = Math.max(0, Math.min(pos, state.doc.length));
  const line = state.doc.lineAt(clamped);
  const lineFrom = line.from;
  const lineTo = line.to;

  if (intersects(state.field(codeBlockPreview, false)?.ranges ?? [], lineFrom, lineTo)) {
    return { region: "codeBlock", pos: clamped, link: null };
  }

  const table = state.field(tableBlockPreview, false);
  if (table) {
    // `blocked` and `gated` are exact table bodies; only HTML tables keep the
    // extra neighbouring-line tolerance because their Lezer block can span it.
    if (intersects(table.blocked, lineFrom, lineTo) || intersects(table.gated, lineFrom, lineTo)) {
      return { region: "table", pos: clamped, link: null };
    }
    const previous = line.number > 1 ? state.doc.line(line.number - 1) : line;
    const next = line.number < state.doc.lines ? state.doc.line(line.number + 1) : line;
    if (
      intersects(table.gated, previous.from, previous.to) ||
      intersects(table.gated, next.from, next.to)
    ) {
      return { region: "table", pos: clamped, link: null };
    }
  }

  const frontMatter = readFrontMatter(state.doc);
  if (frontMatter && clamped >= frontMatter.from && clamped <= frontMatter.to) {
    return { region: "frontmatter", pos: clamped, link: null };
  }

  for (const ranges of [
    widgetRanges(state.field(mermaidBlockPreview, false)),
    widgetRanges(state.field(tocPreview, false)),
    widgetRanges(state.field(detailsBlockPreview, false)),
    widgetRanges(state.field(mediaBlockPreview, false)),
    widgetRanges(state.field(commentBlockPreview, false)),
  ]) {
    if (intersects(ranges, lineFrom, lineTo)) {
      return { region: "widget", pos: clamped, link: null };
    }
  }
  if (intersects(blocked(state.field(frontMatterPreview, false)), lineFrom, lineTo)) {
    return { region: "frontmatter", pos: clamped, link: null };
  }
  if (hasMathHint(state)) {
    if (intersects(widgetRanges(state.field(mathBlockPreview, false)), lineFrom, lineTo)) {
      return { region: "mathBlock", pos: clamped, link: null };
    }
    if (insideMathFence(state, clamped)) {
      return { region: "mathBlock", pos: clamped, link: null };
    }
  }

  // The 8 ms budget is a hint, not a hard frame slice: `ensureSyntaxTree`
  // first drains whatever the shared parser has queued, so the first probe of
  // a 1 MiB document measures ~100 ms while later probes are microseconds.
  // Keep the returned tree: the state field still holds the pre-parse one.
  let tree =
    providedTree && providedTree.length >= clamped
      ? providedTree
      : (ensureSyntaxTree(state, clamped, SYNTAX_TREE_BUDGET_MS) ?? syntaxTree(state));
  // A cold parse can stop short of the caret; one longer retry beats resolving
  // against a prefix thousands of characters away.
  if (tree.length < clamped) tree = ensureSyntaxTree(state, clamped, 48) ?? tree;
  let link: FormatLink | null = null;
  for (let node: SyntaxNode | null = tree.resolveInner(clamped, assoc); node; node = node.parent) {
    switch (node.name) {
      case "FencedCode":
      case "CodeBlock":
        return { region: "codeBlock", pos: clamped, link: null };
      case "HTMLBlock":
        return { region: "html", pos: clamped, link: null };
      case "Table":
      case "TableHeader":
      case "TableRow":
      case "TableCell":
        return { region: "table", pos: clamped, link: null };
      case "InlineCode":
        return { region: "inlineCode", pos: clamped, link: null };
      case "InlineMath":
        return { region: "inlineMath", pos: clamped, link: null };
      case "Link":
        link ??= linkAt(state, node);
        break;
      default:
        break;
    }
  }
  if (link) return { region: "link", pos: clamped, link };
  return { region: "prose", pos: clamped, link: null };
}

const INLINE_NAMES: ReadonlyMap<string, InlineFormat> = new Map(
  Object.entries(INLINE_NODE_NAMES).map(([format, name]) => [name, format as InlineFormat]),
);

function inlineMarksAt(
  state: EditorState,
  pos: number,
  assoc: 1 | -1 = 1,
  providedTree?: import("@lezer/common").Tree,
): Set<InlineFormat> {
  const tree =
    providedTree && providedTree.length >= pos
      ? providedTree
      : (ensureSyntaxTree(state, pos, SYNTAX_TREE_BUDGET_MS) ?? syntaxTree(state));
  const found = new Set<InlineFormat>();
  for (let node: SyntaxNode | null = tree.resolveInner(pos, assoc); node; node = node.parent) {
    const format = INLINE_NAMES.get(node.name);
    if (format) found.add(format);
  }
  return found;
}

function mergeValue<T>(values: readonly T[], fallback: T): T | "mixed" {
  if (values.length === 0) return fallback;
  const first = values[0] as T;
  return values.every((value) => value === first) ? first : "mixed";
}

/**
 * Snapshot of the formatting state for the current selection. Values merge to
 * `mixed` across selections/lines; nothing is written back.
 */
const formatStateCache = new WeakMap<EditorState, FormatState>();

export function readFormatState(state: EditorState): FormatState {
  const cached = formatStateCache.get(state);
  if (cached) return cached;
  const result = computeFormatState(state);
  formatStateCache.set(state, result);
  return result;
}

const mathHintCache = new WeakMap<import("@codemirror/state").Text, boolean>();

/** Cached per document: most documents have no `$$` block at all. */
function hasMathHint(state: EditorState): boolean {
  const cached = mathHintCache.get(state.doc);
  if (cached !== undefined) return cached;
  const value = state.doc.toString().includes("$$");
  mathHintCache.set(state.doc, value);
  return value;
}

function computeFormatState(state: EditorState): FormatState {
  const ranges = state.selection.ranges;
  const firstLine = Math.min(...ranges.map((range) => state.doc.lineAt(range.from).number));
  const lastLine = Math.max(...ranges.map((range) => state.doc.lineAt(range.to).number));
  // One parse for protection and every probe; cold 100-cursor reads used to
  // replay the 8 ms slice against the same prefix until each range timed out.
  // Structural documents get the same tree so HTML/table probes see ancestors
  // far above the caret; plain documents skip the parse entirely.
  const hintFrom = state.doc.line(Math.max(1, firstLine - 100)).from;
  const hintTo = state.doc.line(Math.min(state.doc.lines, lastLine + 100)).to;
  const sharedTree =
    hasInlineHints(state) || hasStructuralHints(state, hintFrom, hintTo)
      ? treeAt(
          state,
          Math.max(
            ...ranges.map((range) =>
              Math.max(range.to, Math.min(range.head + 1, state.doc.length)),
            ),
          ),
        )
      : null;
  // Block state ignores fence content; inline marks may still exist there.
  const guarded = protectedLines(state, firstLine, lastLine, false, sharedTree ?? undefined);
  const inlineGuarded = protectedLines(state, firstLine, lastLine, true, sharedTree ?? undefined);
  const inlineValues: Record<InlineFormat, ("on" | "off" | "mixed")[]> = {
    bold: [],
    italic: [],
    strike: [],
    highlight: [],
    inlineCode: [],
  };
  const headings: number[] = [];
  const lists: ("none" | "ul" | "ol" | "task")[] = [];
  const quotes: boolean[] = [];
  let inlineAvailable = false;
  let link: FormatLink | null = null;
  let mainLink: FormatLink | null = null;
  let inCodeBlock = true;
  const main = state.selection.main;

  for (const range of ranges) {
    const head = Math.max(0, Math.min(range.head, state.doc.length));
    const context = detectFormatContext(state, head, -1, sharedTree ?? undefined);
    link ??= context.link;
    if (range === main) mainLink = context.link;
    inCodeBlock &&= context.region === "codeBlock";
    // Probe both ends of a selection: a mark covering only one end is mixed.
    // An empty caret keeps the single head probe.
    const empty = new Set<InlineFormat>();
    const headLine = state.doc.lineAt(head).number;
    let startMark: Set<InlineFormat>;
    let endMark: Set<InlineFormat>;
    if (range.empty) {
      startMark = inlineGuarded.has(headLine)
        ? empty
        : inlineMarksAt(state, head, 1, sharedTree ?? undefined);
      endMark = startMark;
    } else {
      const firstLine = state.doc.lineAt(range.from);
      const lastLine = state.doc.lineAt(range.to).number;
      const prefixEnd = firstLine.from + parseLinePrefix(firstLine.text).end;
      const start = Math.min(range.to, Math.max(range.from, prefixEnd) + 1);
      const end = Math.max(range.from, range.to - 1);
      startMark = inlineGuarded.has(firstLine.number)
        ? empty
        : inlineMarksAt(state, start, 1, sharedTree ?? undefined);
      endMark =
        inlineGuarded.has(lastLine) || end === start
          ? startMark
          : inlineMarksAt(state, end, -1, sharedTree ?? undefined);
    }
    for (const format of INLINE_NAMES.values()) {
      const startOn = startMark.has(format);
      const endOn = endMark.has(format);
      inlineValues[format].push(startOn && endOn ? "on" : startOn || endOn ? "mixed" : "off");
    }

    // A caret on a Setext underline refers to the heading above it; the shared
    // projection keeps this identical to the block commands.
    const entries = withUnderlinedHeading(
      state,
      selectedLineNumbers(state, range.from, range.to).map((number) => formatLine(state, number)),
    );
    const underlines = setextUnderlines(entries);

    const writable = (index: number, line: import("@codemirror/state").Line, prefixEnd: number) => {
      if (range.empty) return true;
      const from = index === 0 ? Math.max(range.from, line.from + prefixEnd) : line.from;
      const to = index === entries.length - 1 ? Math.min(range.to, line.to) : line.to;
      return state.doc.sliceString(Math.max(line.from, from), Math.min(line.to, to)).trim() !== "";
    };

    for (let index = 0; index < entries.length; index += 1) {
      const { number, line, prefix, content, setext } = entries[index]!;
      if (!inlineGuarded.has(number) && writable(index, line, prefix.end)) inlineAvailable = true;
      if (guarded.has(number)) continue;
      // Blank lines carry no block state (but a quoted blank line still is
      // quoted), and making them look like heading 0 flipped the H2 toggle.
      if (!underlines.has(number)) {
        // Blank lines carry no heading/list state, but a quoted blank line is
        // still quoted; only the quote merge sees it.
        if (content.trim() !== "") {
          headings.push(prefix.heading?.level ?? setext ?? 0);
          lists.push((prefix.list?.kind ?? "none") as "none" | "ul" | "ol" | "task");
        }
        if (content.trim() !== "" || prefix.quote.length > 0) quotes.push(prefix.quote.length > 0);
      }
    }
  }

  return {
    inlineAvailable,
    inline: {
      bold: mergeValue(inlineValues.bold, "off"),
      italic: mergeValue(inlineValues.italic, "off"),
      strike: mergeValue(inlineValues.strike, "off"),
      highlight: mergeValue(inlineValues.highlight, "off"),
      inlineCode: mergeValue(inlineValues.inlineCode, "off"),
    },
    heading: mergeValue(headings, 0) as FormatState["heading"],
    list: mergeValue(lists, "none") as FormatState["list"],
    quote: mergeValue(quotes, false) as FormatState["quote"],
    inCodeBlock,
    link: mainLink ?? link,
  };
}
