import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import type { EditorState, Text } from "@codemirror/state";
import type { Tree } from "@lezer/common";

import { readFrontMatter } from "../live-preview/frontmatter";
import { parseLinePrefix } from "./prefix";

interface Range {
  from: number;
  to: number;
}

interface LineSets {
  /** Every line of a fenced/math block, delimiters included. */
  all: Set<number>;
  /** Only the opening/closing delimiter lines. */
  delimiters: Set<number>;
}

const lineCache = new WeakMap<Text, LineSets>();
const hintCache = new WeakMap<Text, boolean>();
const structuralHintCache = new WeakMap<Text, { from: number; to: number; value: boolean }>();

const INLINE_HINT = /[\\*_~=`[\]<>]/;
/** Table/HTML/code markers that make a syntax-tree scan worthwhile. */
const STRUCTURAL_HINT = /\||<|%|^(?: {4}|\t)/m;

/** Contiguous non-blank block around the selection, capped at 100 lines each way. */
export function structuralHintRange(
  state: EditorState,
  first: number,
  last: number,
): { from: number; to: number } {
  let hintFirst = first;
  while (
    hintFirst > 1 &&
    first - hintFirst < 1_000 &&
    state.doc.line(hintFirst - 1).text.trim() !== ""
  ) {
    hintFirst -= 1;
  }
  let hintLast = last;
  while (
    hintLast < state.doc.lines &&
    hintLast - last < 1_000 &&
    state.doc.line(hintLast + 1).text.trim() !== ""
  ) {
    hintLast += 1;
  }
  return { from: state.doc.line(hintFirst).from, to: state.doc.line(hintLast).to };
}

export function hasStructuralHints(state: EditorState, from: number, to: number): boolean {
  const cached = structuralHintCache.get(state.doc);
  if (cached && cached.from === from && cached.to === to) return cached.value;
  const value = STRUCTURAL_HINT.test(state.doc.sliceString(from, to));
  structuralHintCache.set(state.doc, { from, to, value });
  return value;
}

/** Whether the document contains anything an inline format could touch. */
export function hasInlineHints(state: EditorState): boolean {
  const cached = hintCache.get(state.doc);
  if (cached !== undefined) return cached;
  const value = INLINE_HINT.test(state.doc.toString());
  hintCache.set(state.doc, value);
  return value;
}

/**
 * Fenced and block-math delimiters. The preview fields are built from the
 * initial parse slice, so a document opened with 1000 tables only has its
 * first ~3 KB described; scanning the source is the only stable source here.
 * Delimiters and content stay apart: inline commands may bold a content line
 * inside a fence but not the ```` ``` ```` line itself.
 */
function indentColumns(indent: string): number {
  let columns = 0;
  for (const char of indent) columns = char === "\t" ? columns + 4 - (columns % 4) : columns + 1;
  return columns;
}

/** Column where the line's content starts, including quote markers. */
export function contentColumn(prefix: ReturnType<typeof parseLinePrefix>, text: string): number {
  const quoteEnd = prefix.indent.length + prefix.quote.length;
  const rest = /^[ \t]*/.exec(text.slice(quoteEnd))?.[0] ?? "";
  return indentColumns(prefix.indent) + prefix.quote.length + indentColumns(rest);
}

/** Column of the fence characters themselves (after a list marker or spaces). */
export function fenceColumn(prefix: ReturnType<typeof parseLinePrefix>, text: string): number {
  let end = prefix.end;
  while (end < text.length && (text.charAt(end) === " " || text.charAt(end) === "\t")) end += 1;
  return indentColumns(text.slice(0, end));
}

/**
 * Four-space lines are usually indented code, but inside a list item the item's
 * content indent is already consumed, so `1. item\n    ````
 * is a fence. Returns the enclosing list's content column, or null. A line with
 * less indentation than the list item ends the list.
 */
function listContentIndent(doc: Text, lineNumber: number, content: number): number | null {
  const stop = Math.max(1, lineNumber - 20_000);
  // The line directly below each blank must reach the item's content indent;
  // lines inside the marker's own block are lazy continuations and may not.
  let lastIndent = Infinity;
  let hasLineBelow = false;
  let strictMin = Infinity;
  for (let number = lineNumber - 1; number >= stop; number -= 1) {
    const text = doc.line(number).text;
    if (text.trim() === "") {
      if (hasLineBelow) strictMin = Math.min(strictMin, lastIndent);
      continue;
    }
    const prefix = parseLinePrefix(text);
    const indent = indentColumns(prefix.indent) + prefix.quote.length;
    if (prefix.list) {
      const start = indent + indentColumns(`${prefix.list.marker}${prefix.list.gap}`);
      if (strictMin < start) return null;
      return start <= content ? start : null;
    }
    lastIndent = indent;
    hasLineBelow = true;
  }
  return null;
}

function delimiterLines(doc: Text): LineSets {
  const cached = lineCache.get(doc);
  if (cached) return cached;
  const sets: LineSets = { all: new Set(), delimiters: new Set() };
  lineCache.set(doc, sets);
  const source = doc.toString();
  if (!source.includes("```") && !source.includes("~~~") && !source.includes("$$")) {
    return sets;
  }

  let fence: {
    char: string;
    run: number;
    quoteDepth: number;
    indent: number;
    closerIndent: number;
    listCol: number | null;
    inList: boolean;
  } | null = null;
  let math = false;
  const lines = source.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const number = index + 1;
    const raw = lines[index]!;
    if (fence) {
      // Closing fences may repeat the opener's quote container and list
      // indentation, but a list marker inside a fence is content.
      const prefix = parseLinePrefix(raw);
      const content = contentColumn(prefix, raw);
      if (
        closesFence(raw, fence.quoteDepth, fence.char, fence.run, fence.closerIndent)
      ) {
        sets.delimiters.add(number);
        fence = null;
        continue;
      }
      // A non-blank line leaving the opener's quote/list container ends the
      // fence implicitly; reprocess the line as ordinary source.
      if (raw.trim() !== "") {
        const quoteDepth = (prefix.quote.match(/>/g) ?? []).length;
        const indent = contentColumn(prefix, raw);
        const listCol = prefix.list ? indentColumns(prefix.indent) + prefix.quote.length : null;
        if (
          quoteDepth < fence.quoteDepth ||
          (fence.inList && quoteDepth === fence.quoteDepth && indent < fence.indent) ||
          (fence.listCol !== null && listCol !== null && listCol <= fence.listCol)
        ) {
          fence = null;
        } else {
          sets.all.add(number);
          continue;
        }
      } else {
        sets.all.add(number);
        continue;
      }
    }

    // Openers may sit behind indentation, quotes, list markers and up to three
    // spaces of container indentation (`>   ``` ` is a fenced quote line).
    const prefix = parseLinePrefix(raw);
    let body = raw.slice(prefix.end);
    if (prefix.quote !== "") body = body.replace(/^[ \t]{0,3}/, "");
    const match = /^(`{3,}|~{3,})/.exec(body);
    // An ATX heading (`# ```js`) and 4-space code (`    ```js`) are not
    // fences, and a backtick info string may not contain backticks — those are
    // inline code inside a paragraph/list item.
    const info = match ? body.slice(match[1]!.length) : "";
    const content = contentColumn(prefix, raw);
    const maybeIndented = content >= 4 && !prefix.list && !prefix.quote;
    // Only real fence candidates need the (linearly backtracking) list lookup;
    // it also supplies the opener indent used by closer matching below.
    const listIndent =
      match && prefix.heading === null && !prefix.list
        ? listContentIndent(doc, number, content)
        : null;
    const markerBase = prefix.list
      ? indentColumns(prefix.indent) +
        prefix.quote.length +
        indentColumns(`${prefix.list.marker}${prefix.list.gap}`)
      : null;
    const indentedCode = maybeIndented && listIndent === null;
    if (
      match &&
      prefix.heading === null &&
      !indentedCode &&
      !(match[1]![0] === "`" && info.includes("`"))
    ) {
      fence = {
        char: match[1]!.charAt(0),
        run: match[1]!.length,
        quoteDepth: (prefix.quote.match(/>/g) ?? []).length,
        indent: listIndent ?? markerBase ?? content,
        closerIndent: Math.max(fenceColumn(prefix, raw), listIndent ?? 0),
        listCol: prefix.list ? indentColumns(prefix.indent) + prefix.quote.length : null,
        inList: markerBase !== null || listIndent !== null,
      };
      sets.delimiters.add(number);
      continue;
    }
    if (body.trim() === "$$") {
      math = !math;
      sets.delimiters.add(number);
      continue;
    }
    if (math) sets.all.add(number);
  }
  for (const number of sets.delimiters) sets.all.add(number);
  return sets;
}

/**
 * Closing fence in the opener's container. Each quote marker may be indented
 * up to three columns and take one following space; the fence may then sit up
 * to three columns past the opener (`indent`), which keeps list fences aligned.
 */
export function closesFence(
  text: string,
  quoteDepth: number,
  char: string,
  run: number,
  indent = 0,
): boolean {
  const strip = (source: string): string => {
    let count = 0;
    let column = 0;
    while (count < source.length && /[ \t]/.test(source.charAt(count))) {
      // Tabs stop at the next four-column boundary; four columns is content,
      // not closer indentation (CommonMark allows at most three).
      const next = source.charAt(count) === "\t" ? column + 4 - (column % 4) : column + 1;
      if (next > indent + 3) break;
      column = next;
      count += 1;
    }
    return source.slice(count);
  };
  let body = strip(text);
  for (let depth = 0; depth < quoteDepth; depth += 1) {
    if (!body.startsWith(">")) return false;
    body = body.slice(1).replace(/^[ \t]?/, "");
    body = strip(body);
  }
  const match = /^(`{3,}|~{3,})/.exec(body);
  return (
    match !== null &&
    match[1]!.charAt(0) === char &&
    match[1]!.length >= run &&
    body.slice(match[1]!.length).trim() === ""
  );
}

/** Nodes whose whole source must not receive line prefixes or markers. */
const STRUCTURAL_NODES = new Set(["Table", "HTMLBlock", "CodeBlock", "CommentBlock"]);

/**
 * Line numbers in `[first, last]` that formatting must skip. With `inline`,
 * fence/math content lines stay writable (only delimiter lines are skipped);
 * block commands keep every protected line intact.
 */
export function protectedLines(
  state: EditorState,
  first: number,
  last: number,
  inline = false,
  providedTree?: Tree,
): Set<number> {
  const lines = new Set<number>();
  if (first > last) return lines;
  const addRange = (range: Range): void => {
    const from = Math.max(first, state.doc.lineAt(Math.max(0, range.from)).number);
    const to = Math.min(last, state.doc.lineAt(Math.min(range.to, state.doc.length)).number);
    for (let number = from; number <= to; number += 1) lines.add(number);
  };

  // Parent fields on purpose: a document reload keeps the same command table.
  const frontMatter = readFrontMatter(state.doc);
  if (frontMatter) addRange(frontMatter);

  const endPos = state.doc.line(Math.max(1, Math.min(last, state.doc.lines))).to;
  // Enough for the selected span, capped like `treeAt`; 50 ms cannot cover a
  // multi-megabyte select-all and would leave every table unguarded.
  // The tree only has to cover the selection: a table at the top of a long
  // document must not make a single tail command parse the whole file. Extend
  // over the contiguous block only, so a table far above a separated paragraph
  // does not trigger a parse.
  const hint = structuralHintRange(state, first, last);
  const hintFrom = hint.from;
  const hintTo = hint.to;
  const needsTree = hasStructuralHints(state, hintFrom, hintTo);
  let tree =
    providedTree && providedTree.length >= endPos
      ? providedTree
      : needsTree
        ? (ensureSyntaxTree(state, endPos, Math.min(4_000, Math.max(50, endPos / 32))) ??
          syntaxTree(state))
        : null;
  for (let round = 0; tree && round < 2 && tree.length < endPos; round += 1) {
    tree = ensureSyntaxTree(state, endPos, 1_000) ?? tree;
  }
  if (tree && tree.length > 0) {
    tree.iterate({
      from: 0,
      to: endPos,
      enter(node) {
        if (!STRUCTURAL_NODES.has(node.name)) return;
        // A tab/four-space line that still parses as a list item is written as
        // a list by users (`	- a`), not as indented code.
        if (node.name === "CodeBlock") {
          const line = state.doc.lineAt(node.from);
          if (parseLinePrefix(line.text).list) return;
        }
        addRange({ from: node.from, to: node.to });
        return false;
      },
    });
  }
  if (tree && tree.length < endPos) {
    // Still truncated: leave the unparsed tail untouched rather than risk
    // prefixing table/HTML lines we cannot see.
    addRange({ from: Math.max(0, tree.length), to: state.doc.length });
  }

  const blocks = delimiterLines(state.doc);
  const addSet = (numbers: Set<number>): void => {
    for (const number of numbers) {
      if (number >= first && number <= last) lines.add(number);
    }
  };
  addSet(blocks.delimiters);
  if (!inline) addSet(blocks.all);
  return lines;
}

/** Single-line convenience for availability checks. */
export function lineProtected(state: EditorState, number: number, inline = false): boolean {
  return protectedLines(state, number, number, inline).has(number);
}
