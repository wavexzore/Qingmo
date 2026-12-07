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
const structuralHintCache = new WeakMap<Text, boolean>();

const INLINE_HINT = /[\\*_~=`[\]<>]/;

/** Whether the document contains anything an inline format could touch. */
/** Table/HTML/code markers that make a syntax-tree scan worthwhile. */
const STRUCTURAL_HINT = /\||<|%|^(?: {4}|\t)/m;

function hasStructuralHints(state: EditorState): boolean {
  const cached = structuralHintCache.get(state.doc);
  if (cached !== undefined) return cached;
  const value = STRUCTURAL_HINT.test(state.doc.toString());
  structuralHintCache.set(state.doc, value);
  return value;
}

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
function delimiterLines(doc: Text): LineSets {
  const cached = lineCache.get(doc);
  if (cached) return cached;
  const sets: LineSets = { all: new Set(), delimiters: new Set() };
  lineCache.set(doc, sets);
  const source = doc.toString();
  if (!source.includes("```") && !source.includes("~~~") && !source.includes("$$")) {
    return sets;
  }

  let fence: { char: string; run: number; quoteDepth: number } | null = null;
  let math = false;
  const lines = source.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const number = index + 1;
    const raw = lines[index]!;
    if (fence) {
      // Closing fences may repeat the opener's quote container and list
      // indentation, but a list marker inside a fence is content.
      let body = raw.replace(/^[ \t]*/, "");
      for (let depth = 0; depth < fence.quoteDepth; depth += 1) {
        body = body.replace(/^>[ \t]?/, "");
      }
      const match = /^(`{3,}|~{3,})/.exec(body);
      const closes =
        match !== null &&
        match[1]!.charAt(0) === fence.char &&
        match[1]!.length >= fence.run &&
        body.slice(match[1]!.length).trim() === "";
      if (closes) {
        sets.delimiters.add(number);
        fence = null;
        continue;
      }
      sets.all.add(number);
      continue;
    }

    // Openers may sit behind indentation, quotes and a list marker.
    const prefix = parseLinePrefix(raw);
    const body = raw.slice(prefix.end);
    const match = /^(`{3,}|~{3,})/.exec(body);
    if (match) {
      fence = {
        char: match[1]!.charAt(0),
        run: match[1]!.length,
        quoteDepth: (prefix.quote.match(/>/g) ?? []).length,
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
  const needsTree = hasStructuralHints(state);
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
