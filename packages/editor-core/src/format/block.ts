import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import {
  EditorSelection,
  type EditorState,
  type Text,
  type TransactionSpec,
} from "@codemirror/state";

import {
  detectSetext,
  parseLinePrefix,
  renderLinePrefix,
  withHeading,
  withList,
  withoutHeading,
  withoutList,
  withoutQuote,
  type LinePrefix,
  type ParsedLinePrefix,
} from "./prefix";

export type BlockAction =
  | "paragraph"
  | "heading1"
  | "heading2"
  | "heading3"
  | "heading4"
  | "heading5"
  | "heading6"
  | "quote"
  | "bulletList"
  | "orderedList"
  | "taskList"
  | "noList"
  | "clear"
  | "codeBlock";

interface Change {
  from: number;
  to: number;
  insert: string;
}

interface SelectedLine {
  number: number;
  prefix: ParsedLinePrefix;
  content: string;
  setext: 1 | 2 | null;
}

const HEADING_LEVELS: Readonly<Record<string, 1 | 2 | 3 | 4 | 5 | 6>> = {
  heading1: 1,
  heading2: 2,
  heading3: 3,
  heading4: 4,
  heading5: 5,
  heading6: 6,
};

function deleteLine(doc: Text, number: number): Change {
  const line = doc.line(number);
  return { from: line.from, to: line.to < doc.length ? line.to + 1 : line.to, insert: "" };
}

function selectedLines(state: EditorState): SelectedLine[] {
  const numbers = new Set<number>();
  for (const range of state.selection.ranges) {
    const first = state.doc.lineAt(range.from).number;
    let last = state.doc.lineAt(range.to).number;
    if (!range.empty && last > first && state.doc.line(last).from === range.to) last -= 1;
    for (let number = first; number <= last; number += 1) numbers.add(number);
  }
  return [...numbers]
    .sort((a, b) => a - b)
    .map((number) => {
      const line = state.doc.line(number);
      const prefix = parseLinePrefix(line.text);
      return {
        number,
        prefix,
        content: line.text.slice(prefix.end),
        setext:
          detectSetext(state.doc, number, line.text.slice(prefix.end), prefix.heading !== null)
            ?.level ?? null,
      };
    });
}

/** Rewrites only `[line.from, prefixEnd)` and preserves everything else. */
function rewritePrefixes(
  state: EditorState,
  lines: readonly SelectedLine[],
  next: (line: SelectedLine, index: number) => LinePrefix | null,
): Change[] {
  const changes: Change[] = [];
  lines.forEach((line, index) => {
    const prefix = next(line, index);
    if (!prefix) return;
    const source = state.doc.line(line.number);
    const text = renderLinePrefix(prefix);
    if (text !== source.text.slice(0, line.prefix.end)) {
      changes.push({ from: source.from, to: source.from + line.prefix.end, insert: text });
    }
  });
  return changes;
}

function withoutSetext(
  state: EditorState,
  lines: readonly SelectedLine[],
  skip: ReadonlySet<number>,
): Change[] {
  void skip;
  const seen = new Set<number>();
  const changes: Change[] = [];
  for (const line of lines) {
    if (!line.setext || seen.has(line.number + 1)) continue;
    seen.add(line.number + 1);
    changes.push(deleteLine(state.doc, line.number + 1));
  }
  return changes;
}

function mappedSelection(
  state: EditorState,
  changes: readonly Change[],
  from: number,
  to: number,
  includeStartInsert = false,
) {
  const changeSet = state.changes(changes);
  return EditorSelection.range(
    changeSet.mapPos(from, includeStartInsert ? 1 : -1),
    changeSet.mapPos(to, -1),
  );
}

function fenceRemoval(state: EditorState, lines: readonly SelectedLine[]): TransactionSpec | null {
  const first = state.doc.line(lines[0]?.number ?? 1);
  const last = state.doc.line(lines[lines.length - 1]?.number ?? 1);
  ensureSyntaxTree(state, last.to, 50);
  let node: import("@lezer/common").SyntaxNode | null = syntaxTree(state).resolveInner(
    first.from,
    1,
  );
  while (node && node.name !== "FencedCode") node = node.parent;
  if (!node || node.from > first.from || node.to < last.to) return null;

  const opening = state.doc.lineAt(node.from);
  const closing = state.doc.lineAt(Math.min(node.to, state.doc.length));
  if (opening.number === closing.number) return null;
  const deletions = [
    deleteLine(state.doc, closing.number),
    deleteLine(state.doc, opening.number),
  ].sort((a, b) => a.from - b.from);
  return {
    changes: deletions,
    selection: mappedSelection(state, deletions, opening.from, closing.to),
  };
}

function fenceAddition(state: EditorState, lines: readonly SelectedLine[]): TransactionSpec | null {
  const first = state.doc.line(lines[0]?.number ?? 1);
  const last = state.doc.line(lines[lines.length - 1]?.number ?? 1);
  const content = state.doc.sliceString(first.from, last.to);
  const indent = lines[0]?.prefix.indent ?? "";
  const fenceChar = lines.some((line) =>
    state.doc.line(line.number).text.trimStart().startsWith("```"),
  )
    ? "~"
    : "`";
  let longest = 0;
  for (const run of content.match(fenceChar === "`" ? /`+/g : /~+/g) ?? []) {
    longest = Math.max(longest, run.length);
  }
  const fence = fenceChar.repeat(Math.max(3, longest + 1));
  const changes: Change[] = [];
  changes.push({ from: first.from, to: first.from, insert: `${indent}${fence}\n` });
  for (const line of lines) {
    const docLine = state.doc.line(line.number);
    if (indent && !docLine.text.startsWith(indent)) {
      changes.push({ from: docLine.from, to: docLine.from, insert: indent });
    }
  }
  changes.push({ from: last.to, to: last.to, insert: `\n${indent}${fence}` });
  changes.sort((a, b) => a.from - b.from || a.to - b.to);

  return {
    changes,
    selection: mappedSelection(state, changes, first.from, last.to, true),
  };
}

/**
 * Applies a block-level command to every selected line. Only prefixes are
 * rewritten; content, indentation and paragraph attributes stay untouched.
 */
export function applyBlockFormat(state: EditorState, action: BlockAction): TransactionSpec | null {
  const lines = selectedLines(state);
  if (lines.length === 0) return null;
  const firstLine = state.doc.line(lines[0]?.number ?? 1);
  const lastLine = state.doc.line(lines[lines.length - 1]?.number ?? 1);

  if (action === "codeBlock") {
    return fenceRemoval(state, lines) ?? fenceAddition(state, lines);
  }

  const skip = new Set<number>();
  for (const line of lines) {
    if (line.setext) skip.add(line.number + 1);
  }
  const headingLevel = HEADING_LEVELS[action];
  const changes: Change[] = [];

  if (action === "paragraph" || action === "clear") {
    changes.push(
      ...rewritePrefixes(
        state,
        lines.filter((line) => !skip.has(line.number)),
        (line) => {
          const base =
            action === "clear"
              ? { ...withoutList(withoutHeading(line.prefix)), quote: "" }
              : line.prefix;
          return withoutList(withoutHeading(base));
        },
      ),
    );
    changes.push(...withoutSetext(state, lines, skip));
  } else if (headingLevel) {
    changes.push(
      ...rewritePrefixes(
        state,
        lines.filter((line) => !skip.has(line.number)),
        (line) => {
          const same = line.prefix.heading?.level === headingLevel || line.setext === headingLevel;
          return same ? withoutHeading(line.prefix) : withHeading(line.prefix, headingLevel);
        },
      ),
    );
    changes.push(...withoutSetext(state, lines, skip));
  } else if (action === "quote") {
    const all = lines.every((line) => line.prefix.quote.length > 0);
    changes.push(
      ...rewritePrefixes(state, lines, (line) => {
        const base = line.setext
          ? withHeading(withoutHeading(line.prefix), line.setext)
          : line.prefix;
        return all ? withoutQuote(base) : { ...base, quote: `> ${base.quote}` };
      }),
    );
    changes.push(...withoutSetext(state, lines, skip));
  } else if (action === "noList") {
    changes.push(
      ...rewritePrefixes(state, lines, (line) => {
        const base = line.setext
          ? withHeading(withoutHeading(line.prefix), line.setext)
          : line.prefix;
        return withoutList(base);
      }),
    );
    changes.push(...withoutSetext(state, lines, skip));
  } else if (action === "bulletList" || action === "taskList") {
    const kind = action === "bulletList" ? "ul" : "task";
    const allUl = lines.every((line) => line.prefix.list?.kind === "ul");
    const allTask = lines.every((line) => line.prefix.list?.kind === "task");
    changes.push(
      ...rewritePrefixes(state, lines, (line) => {
        const base = line.setext
          ? withHeading(withoutHeading(line.prefix), line.setext)
          : line.prefix;
        if (kind === "ul") {
          if (allUl) return withoutList(base);
          if (allTask) return withList(base, "ul", 1);
          return withList(base, "ul", 1);
        }
        if (allTask) return withList(base, "ul", 1);
        return withList(base, "task", 1);
      }),
    );
    changes.push(...withoutSetext(state, lines, skip));
  } else if (action === "orderedList") {
    const allOl = lines.every((line) => line.prefix.list?.kind === "ol");
    let counter = 1;
    changes.push(
      ...rewritePrefixes(state, lines, (line) => {
        const base = line.setext
          ? withHeading(withoutHeading(line.prefix), line.setext)
          : line.prefix;
        if (allOl) return withoutList(base);
        const blank = line.content.trim() === "";
        if (blank) {
          counter = 1;
          return withoutList(base);
        }
        const list = withList(base, "ol", counter);
        counter += 1;
        return list;
      }),
    );
    changes.push(...withoutSetext(state, lines, skip));
  }

  if (changes.length === 0) return null;
  changes.sort((a, b) => a.from - b.from || a.to - b.to);
  return {
    changes,
    selection: mappedSelection(state, changes, firstLine.from, lastLine.to),
  };
}
