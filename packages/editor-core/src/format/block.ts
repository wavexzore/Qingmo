import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import {
  EditorSelection,
  type EditorState,
  type Text,
  type TransactionSpec,
} from "@codemirror/state";

import {
  renderLinePrefix,
  withHeading,
  withList,
  withoutHeading,
  withoutList,
  withoutQuote,
  type LinePrefix,
} from "./prefix";
import { readFormatLines, setextUnderlines, withUnderlinedHeading, type FormatLine } from "./lines";

interface Change {
  from: number;
  to: number;
  insert: string;
}

const THEMATIC_BREAK = /^[ \t]*(?:-{3,}|\*{3,}|_{3,}|={3,})[ \t]*$/;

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

/** Rewrites only `[line.from, prefixEnd)` and preserves everything else. */
function rewritePrefixes(
  state: EditorState,
  lines: readonly FormatLine[],
  next: (line: FormatLine, index: number) => LinePrefix,
): Change[] {
  const changes: Change[] = [];
  lines.forEach((line, index) => {
    const prefix = next(line, index);
    const source = state.doc.line(line.number);
    const text = renderLinePrefix(prefix);
    if (text !== source.text.slice(0, line.prefix.end)) {
      changes.push({ from: source.from, to: source.from + line.prefix.end, insert: text });
    }
  });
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

function fenceRemoval(state: EditorState, lines: readonly FormatLine[]): TransactionSpec | null {
  const first = state.doc.line(lines[0]?.number ?? 1);
  const last = state.doc.line(lines[lines.length - 1]?.number ?? 1);
  // `ensureSyntaxTree` does not write the parsed tree back into the state;
  // reading `syntaxTree` here would inspect the pre-parse tree.
  let tree = ensureSyntaxTree(state, last.to, 50) ?? syntaxTree(state);
  for (let round = 0; round < 2 && tree.length < last.to; round += 1) {
    tree = ensureSyntaxTree(state, last.to, 50) ?? tree;
  }
  let node: import("@lezer/common").SyntaxNode | null = tree.resolveInner(first.from, 1);
  while (node && node.name !== "FencedCode") node = node.parent;
  if (!node || node.from > first.from || node.to < last.to) return null;

  const opening = state.doc.lineAt(node.from);
  const lastContent = state.doc.lineAt(Math.min(node.to, state.doc.length));
  // An unclosed fence has no closing line: the last content line must stay.
  // The closer also has to use the opener's character and run length, or
  // `~~~` above a content line starting with ``` is mistaken for the close.
  const marker = opening.text.trimStart().charAt(0);
  const run = opening.text.match(/^[`~]{3,}/)?.[0].length ?? 3;
  const closed = new RegExp(`^[ \\t]*\\${marker}{${run},}[ \\t]*$`).test(lastContent.text);
  const closing = closed ? lastContent : null;
  if (closing && opening.number === closing.number) return null;
  const deletions = [deleteLine(state.doc, opening.number)];
  if (closing) deletions.push(deleteLine(state.doc, closing.number));
  deletions.sort((a, b) => a.from - b.from);
  return {
    changes: deletions,
    selection: mappedSelection(state, deletions, opening.from, lastContent.to),
  };
}

function fenceAddition(state: EditorState, lines: readonly FormatLine[]): TransactionSpec | null {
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
  const lines = withUnderlinedHeading(state, readFormatLines(state));
  if (lines.length === 0) return null;
  const firstLine = state.doc.line(lines[0]?.number ?? 1);
  const lastLine = state.doc.line(lines[lines.length - 1]?.number ?? 1);

  if (action === "codeBlock") {
    return fenceRemoval(state, lines) ?? fenceAddition(state, lines);
  }

  // An underline disappears entirely, so it must not also receive a prefix
  // rewrite: both changes would start at the same position and ChangeSet keeps
  // only one of them. The deletion subsumes the rewrite.
  const deleted = setextUnderlines(lines);
  const editable = lines.filter((line) => !deleted.has(line.number));
  const headingLevel = HEADING_LEVELS[action];
  const changes: Change[] = [];

  if (action === "paragraph" || action === "clear") {
    changes.push(
      ...rewritePrefixes(state, editable, (line) => {
        const base =
          action === "clear"
            ? { ...withoutList(withoutHeading(line.prefix)), quote: "" }
            : line.prefix;
        return withoutList(withoutHeading(base));
      }),
    );
  } else if (headingLevel) {
    // A thematic break below a heading (`A\n---\n---`) is its own block; an
    // ATX prefix would turn it into literal text.
    const isBreak = (line: FormatLine): boolean =>
      !line.setext && THEMATIC_BREAK.test(line.content);
    // Blank lines never carry a heading; they must not make an otherwise
    // uniform selection look mixed.
    const headingLines = editable.filter((line) => line.content.trim() !== "" && !isBreak(line));
    const allSame =
      headingLines.length > 0 &&
      headingLines.every(
        (line) => line.prefix.heading?.level === headingLevel || line.setext === headingLevel,
      );
    changes.push(
      ...rewritePrefixes(state, editable, (line) => {
        if (isBreak(line) || line.content.trim() === "") return line.prefix;
        const base = line.setext ? withoutHeading(line.prefix) : line.prefix;
        return allSame ? withoutHeading(base) : withHeading(base, headingLevel);
      }),
    );
  } else if (action === "quote") {
    // Blank lines must not veto the toggle: no editor turns a quoted list off
    // by leaving an unquoted blank line in the middle.
    const quoteLines = editable.filter(
      (line) => line.content.trim() !== "" || line.prefix.quote.length > 0,
    );
    const allQuoted =
      quoteLines.length > 0 && quoteLines.every((line) => line.prefix.quote.length > 0);
    changes.push(
      ...rewritePrefixes(state, editable, (line) => {
        if (line.content.trim() === "") {
          return allQuoted && line.prefix.quote.length > 0
            ? withoutQuote(line.prefix)
            : line.prefix;
        }
        const base = line.setext
          ? withHeading(withoutHeading(line.prefix), line.setext)
          : line.prefix;
        if (allQuoted) return withoutQuote(base);
        return line.prefix.quote.length > 0 ? base : { ...base, quote: `> ${base.quote}` };
      }),
    );
  } else if (action === "noList") {
    changes.push(
      ...rewritePrefixes(state, editable, (line) => {
        if (line.content.trim() === "") return line.prefix;
        const base = line.setext
          ? withHeading(withoutHeading(line.prefix), line.setext)
          : line.prefix;
        return withoutList(base);
      }),
    );
  } else if (action === "bulletList" || action === "taskList") {
    const kind = action === "bulletList" ? "ul" : "task";
    const listLines = editable.filter((line) => line.content.trim() !== "");
    const allUl =
      listLines.length > 0 && listLines.every((line) => line.prefix.list?.kind === "ul");
    const allTask =
      listLines.length > 0 && listLines.every((line) => line.prefix.list?.kind === "task");
    changes.push(
      ...rewritePrefixes(state, editable, (line) => {
        if (line.content.trim() === "") return line.prefix;
        const base = line.setext
          ? withHeading(withoutHeading(line.prefix), line.setext)
          : line.prefix;
        if (kind === "ul") {
          if (allUl) return withoutList(base);
          return withList(base, "ul", 1);
        }
        if (allTask) return withoutList(base);
        return withList(base, "task", 1);
      }),
    );
  } else if (action === "orderedList") {
    const listLines = editable.filter((line) => line.content.trim() !== "");
    const allOl =
      listLines.length > 0 && listLines.every((line) => line.prefix.list?.kind === "ol");
    let counter = 1;
    changes.push(
      ...rewritePrefixes(state, editable, (line) => {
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
  }

  changes.push(...[...deleted].map((number) => deleteLine(state.doc, number)));

  if (changes.length === 0) return null;
  changes.sort((a, b) => a.from - b.from || a.to - b.to);
  return {
    changes,
    selection: mappedSelection(state, changes, firstLine.from, lastLine.to),
  };
}
