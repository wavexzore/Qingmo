import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import {
  EditorSelection,
  type EditorState,
  type Text,
  type TransactionSpec,
} from "@codemirror/state";

import {
  parseLinePrefix,
  renderLinePrefix,
  withHeading,
  withList,
  withoutHeading,
  withoutList,
  withoutQuote,
  type LinePrefix,
} from "./prefix";
import { readFormatLines, setextUnderlines, withUnderlinedHeading, type FormatLine } from "./lines";
import { closesFence, contentColumn, protectedLines } from "./protected";

interface Change {
  from: number;
  to: number;
  insert: string;
}

// Markers may be separated by spaces (`* * *`), which `parseLinePrefix` would
// otherwise strip as a list marker. Mixed markers are a list item containing a
// rule (`- * * *`), so the character must repeat.
const THEMATIC_BREAK = /^[ \t]*([-*_])[ \t]*(?:\1[ \t]*){2,}$/;

const HEADING_LEVELS: Readonly<Record<string, 1 | 2 | 3 | 4 | 5 | 6>> = {
  heading1: 1,
  heading2: 2,
  heading3: 3,
  heading4: 4,
  heading5: 5,
  heading6: 6,
};

/** `push(...arr)` overflows the stack on six-digit selections. */
function pushAll<T>(target: T[], source: readonly T[]): void {
  for (const item of source) target.push(item);
}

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
  // A select-all drags along leading/trailing blank lines; they sit outside the
  // fence and must not make the removal bail out (or be deleted).
  let start = 0;
  let end = lines.length - 1;
  const blank = (line: FormatLine): boolean => state.doc.line(line.number).text.trim() === "";
  while (start <= end && blank(lines[start]!)) start += 1;
  while (end >= start && blank(lines[end]!)) end -= 1;
  if (start > end) return null;
  const first = state.doc.line(lines[start]!.number);
  const last = state.doc.line(lines[end]!.number);
  // `ensureSyntaxTree` does not write the parsed tree back into the state;
  // reading `syntaxTree` here would inspect the pre-parse tree.
  let tree = ensureSyntaxTree(state, last.to, 50) ?? syntaxTree(state);
  for (let round = 0; round < 2 && tree.length < last.to; round += 1) {
    tree = ensureSyntaxTree(state, last.to, 50) ?? tree;
  }
  // Walk to the first selected line that is an opening fence. A selection may
  // start on prose (`- item`) before a list fence; those lines are not deleted.
  let node: import("@lezer/common").SyntaxNode | null = null;
  for (let index = start; index <= end && !node; index += 1) {
    const line = state.doc.line(lines[index]!.number);
    let candidate: import("@lezer/common").SyntaxNode | null = tree.resolveInner(
      line.from + lines[index]!.prefix.end,
      1,
    );
    while (candidate && candidate.name !== "FencedCode") candidate = candidate.parent;
    if (candidate) node = candidate;
  }
  if (!node) return null;

  const opening = state.doc.lineAt(node.from);
  const openingPrefix = parseLinePrefix(opening.text);
  const quoteDepth = (openingPrefix.quote.match(/>/g) ?? []).length;
  const indent = Math.max(openingPrefix.indent.length, contentColumn(openingPrefix, opening.text));
  const lastContent = state.doc.lineAt(Math.min(node.to, state.doc.length));
  // An unclosed fence has no closing line: the last content line must stay.
  // The closer also has to use the opener's character, run length and quote
  // nesting, or a content line starting with ``` is mistaken for the close.
  const fence = /([`~])\1{2,}/.exec(opening.text);
  const marker = fence?.[1] ?? "`";
  const run = fence?.[0].length ?? 3;
  const closed = closesFence(lastContent.text, quoteDepth, marker, run, indent);
  // A deeper quote fence ("> ```\n> x\n> > ```") implicitly closes the outer
  // fence; keeping it would leave a new opener. Prefer the lowest one so a
  // selection that continues past it still removes both.
  let deeper: import("@codemirror/state").Line | null = null;
  if (!closed) {
    for (let number = last.number; number > opening.number; number -= 1) {
      const line = state.doc.line(number);
      if (hasFenceAfterDeeperQuote(line.text, quoteDepth, marker, run)) {
        deeper = line;
        break;
      }
    }
  }
  const closing = closed ? lastContent : deeper;
  if (closing && opening.number === closing.number) return null;
  // A closed fence that stops before the selected tail means another block
  // follows (`body` + ````): wrapping is safer than partial unwrapping.
  if (closed && node.to < last.from) return null;
  // Leading prose is kept (it is not deleted), so only accept it when it is
  // the same list around the fence: `- item` + `- ```…` removes; prose + a
  // later fence wraps.
  if (opening.number > first.number) {
    let container = node.parent;
    while (container && container.name !== "BulletList" && container.name !== "OrderedList") {
      container = container.parent;
    }
    if (!container) return null;
    for (let number = first.number; number < opening.number; number += 1) {
      const line = state.doc.line(number);
      if (line.text.trim() === "") continue;
      const contentStart = line.from + parseLinePrefix(line.text).end;
      if (contentStart < container.from || line.to > container.to) return null;
    }
  }
  const deletions = [deleteLine(state.doc, opening.number)];
  if (closing) deletions.push(deleteLine(state.doc, closing.number));
  deletions.sort((a, b) => a.from - b.from);
  return {
    changes: deletions,
    selection: mappedSelection(state, deletions, first.from, last.to),
  };
}

/** A fence line nested one or more quote levels deeper than the opener. */
function hasFenceAfterDeeperQuote(
  text: string,
  quoteDepth: number,
  char: string,
  run: number,
): boolean {
  let body = text.replace(/^[ \t]*/, "");
  let depth = 0;
  while (body.startsWith(">")) {
    depth += 1;
    body = body.slice(1).replace(/^[ \t]?/, "");
  }
  return depth > quoteDepth && closesFence(body, 0, char, run);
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
  const selected = withUnderlinedHeading(state, readFormatLines(state));
  if (selected.length === 0) return null;

  if (action === "codeBlock") {
    return fenceRemoval(state, selected) ?? fenceAddition(state, selected);
  }

  // Fenced code/table/frontmatter/math/widget lines own their prefixes; only
  // ordinary prose lines may be rewritten.
  const guarded = protectedLines(
    state,
    selected[0]?.number ?? 1,
    selected[selected.length - 1]?.number ?? 1,
  );
  const lines = selected.filter((line) => !guarded.has(line.number));
  if (lines.length === 0) return null;
  const firstLine = state.doc.line(lines[0]?.number ?? 1);
  const lastLine = state.doc.line(lines[lines.length - 1]?.number ?? 1);

  // An underline disappears entirely, so it must not also receive a prefix
  // rewrite: both changes would start at the same position and ChangeSet keeps
  // only one of them. The deletion subsumes the rewrite.
  const deleted = setextUnderlines(lines);
  const editable = lines.filter((line) => !deleted.has(line.number));
  const headingLevel = HEADING_LEVELS[action];
  const changes: Change[] = [];

  if (action === "paragraph" || action === "clear") {
    pushAll(
      changes,
      rewritePrefixes(state, editable, (line) => {
        if (THEMATIC_BREAK.test(state.doc.line(line.number).text)) return line.prefix;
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
      !line.setext && THEMATIC_BREAK.test(state.doc.line(line.number).text);
    // Blank lines never carry a heading; they must not make an otherwise
    // uniform selection look mixed.
    const headingLines = editable.filter((line) => line.content.trim() !== "" && !isBreak(line));
    const allSame =
      headingLines.length > 0 &&
      headingLines.every(
        (line) => line.prefix.heading?.level === headingLevel || line.setext === headingLevel,
      );
    pushAll(
      changes,
      rewritePrefixes(state, editable, (line) => {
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
    pushAll(
      changes,
      rewritePrefixes(state, editable, (line) => {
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
    pushAll(
      changes,
      rewritePrefixes(state, editable, (line) => {
        if (line.content.trim() === "") return line.prefix;
        if (THEMATIC_BREAK.test(state.doc.line(line.number).text)) return line.prefix;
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
    pushAll(
      changes,
      rewritePrefixes(state, editable, (line) => {
        if (line.content.trim() === "") return line.prefix;
        if (THEMATIC_BREAK.test(state.doc.line(line.number).text)) return line.prefix;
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
    pushAll(
      changes,
      rewritePrefixes(state, editable, (line) => {
        const base = line.setext
          ? withHeading(withoutHeading(line.prefix), line.setext)
          : line.prefix;
        if (THEMATIC_BREAK.test(state.doc.line(line.number).text)) return line.prefix;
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

  for (const number of deleted) changes.push(deleteLine(state.doc, number));

  if (changes.length === 0) return null;
  changes.sort((a, b) => a.from - b.from || a.to - b.to);
  return {
    changes,
    selection: mappedSelection(state, changes, firstLine.from, lastLine.to),
  };
}
