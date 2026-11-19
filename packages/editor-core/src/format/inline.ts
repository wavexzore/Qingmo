import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import {
  EditorSelection,
  type EditorState,
  type SelectionRange,
  type Text,
  type TransactionSpec,
} from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";

import { parseLinePrefix } from "./prefix";
import type { InlineFormat } from "./context";

export type { InlineFormat } from "./context";

interface InlineSpec {
  marker: string;
  node: string;
  mark: string;
}

const INLINE_SPECS: Readonly<Record<InlineFormat, InlineSpec>> = {
  bold: { marker: "**", node: "StrongEmphasis", mark: "EmphasisMark" },
  italic: { marker: "*", node: "Emphasis", mark: "EmphasisMark" },
  strike: { marker: "~~", node: "Strikethrough", mark: "StrikethroughMark" },
  highlight: { marker: "==", node: "Highlight", mark: "HighlightMark" },
  inlineCode: { marker: "`", node: "InlineCode", mark: "CodeMark" },
};

const NODE_FORMATS: ReadonlyMap<string, InlineFormat> = new Map(
  (Object.entries(INLINE_SPECS) as [InlineFormat, InlineSpec][]).map(([format, spec]) => [
    spec.node,
    format,
  ]),
);

interface Segment {
  from: number;
  to: number;
}

interface MarkRange {
  contentFrom: number;
  contentTo: number;
  opening: { from: number; to: number }[];
  closing: { from: number; to: number }[];
}

interface Item {
  segment: Segment;
  owner: number;
  mode: "wrap" | "unwrap" | "keep";
  marks: MarkRange | null;
  open: string;
  close: string;
  closeAt: number;
  empty: boolean;
}

interface Prepared {
  items: Item[];
  changesByOwner: Map<number, { from: number; to: number; insert: string }[]>;
  allCovered: boolean;
  anyChanges: boolean;
}

function exactMarks(state: EditorState, segment: Segment, format: InlineFormat): MarkRange | null {
  if (segment.from >= segment.to) return null;
  const spec = INLINE_SPECS[format];
  const { doc } = state;
  ensureSyntaxTree(state, segment.to, 50);
  let node: SyntaxNode | null = syntaxTree(state).resolveInner(segment.from, 1);
  while (node && (node.name !== spec.node || node.from > segment.from || node.to < segment.to)) {
    node = node.parent;
  }
  if (!node) return null;

  const marks: SyntaxNode[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name === spec.mark) marks.push(child);
  }
  const includedOpen = marks.find((mark) => mark.from === segment.from);
  const includedClose = marks.find((mark) => mark.to === segment.to);
  const first =
    includedOpen ??
    marks.find(
      (mark) => mark.to <= segment.from && /^[ \t]*$/.test(doc.sliceString(mark.to, segment.from)),
    );
  const last =
    includedClose ??
    marks.find(
      (mark) => mark.from >= segment.to && /^[ \t]*$/.test(doc.sliceString(segment.to, mark.from)),
    );
  if (!first || !last || first.to > last.from) return null;

  let contentFrom = first.to;
  let contentTo = last.from;
  const opening = [{ from: first.from, to: first.to }];
  const closing = [{ from: last.from, to: last.to }];
  const edge = spec.marker.charAt(0);
  if (format === "inlineCode") {
    if (doc.sliceString(contentFrom, contentFrom + 1) === " ") {
      opening[0] = { from: first.from, to: contentFrom + 1 };
      contentFrom += 1;
    }
    if (contentTo > contentFrom && doc.sliceString(contentTo - 1, contentTo) === " ") {
      closing[0] = { from: contentTo - 1, to: last.to };
      contentTo -= 1;
    }
  } else if (doc.sliceString(contentFrom, contentFrom + 1) === "\\") {
    opening[0] = { from: first.from, to: contentFrom + 1 };
    contentFrom += 1;
  }
  if (format !== "inlineCode" && contentTo > contentFrom) {
    if (doc.sliceString(contentTo - 1, contentTo) === "\\") {
      closing[0] = { from: contentTo - 1, to: last.to };
      contentTo -= 1;
    } else if (
      doc.sliceString(contentTo - 1, contentTo) === edge &&
      doc.sliceString(contentTo - 2, contentTo - 1) === "\\"
    ) {
      closing.unshift({ from: contentTo - 2, to: contentTo - 1 });
    }
  }
  if (contentFrom > contentTo) return null;
  return { contentFrom, contentTo, opening, closing };
}

function segmentForLine(
  state: EditorState,
  lineFrom: number,
  lineTo: number,
  from: number,
  to: number,
): Segment | null {
  const line = state.doc.lineAt(lineFrom);
  const prefixEnd = parseLinePrefix(line.text).end;
  let start = Math.max(from, line.from + prefixEnd);
  let end = Math.min(to, lineTo);
  const text = state.doc.sliceString(start, end);
  const leading = text.length - text.trimStart().length;
  const trailing = text.length - text.trimEnd().length;
  start += leading;
  end -= trailing;
  return start < end ? { from: start, to: end } : null;
}

function segmentsForRange(state: EditorState, range: SelectionRange): Segment[] {
  const segments: Segment[] = [];
  const first = state.doc.lineAt(range.from).number;
  const last = state.doc.lineAt(range.to).number;
  for (let number = first; number <= last; number += 1) {
    const line = state.doc.line(number);
    const segment = segmentForLine(
      state,
      line.from,
      line.to,
      Math.max(range.from, line.from),
      Math.min(range.to, line.to),
    );
    if (segment) segments.push(segment);
  }
  return segments;
}

/** Longest run of backticks in the content plus one, never below one. */
function codeFence(text: string): string {
  let longest = 0;
  for (const run of text.match(/`+/g) ?? []) longest = Math.max(longest, run.length);
  return "`".repeat(longest + 1);
}

function wrapped(state: EditorState, format: InlineFormat, segment: Segment): Item {
  const spec = INLINE_SPECS[format];
  const text = state.doc.sliceString(segment.from, segment.to);
  const base = {
    segment,
    owner: 0,
    marks: null,
    empty: segment.from === segment.to,
    closeAt: segment.to,
  };
  if (format === "inlineCode") {
    const fence = codeFence(text);
    const pad =
      text.startsWith("`") || text.endsWith("`") || text.startsWith(" ") || text.endsWith(" ")
        ? " "
        : "";
    return { ...base, mode: "wrap", open: fence + pad, close: pad + fence };
  }
  const edge = spec.marker.charAt(0);
  const escapeStart = text.startsWith(edge);
  const escapeEnd = text.endsWith(edge) && !(text.length === 1 && escapeStart);
  return {
    ...base,
    mode: "wrap",
    open: spec.marker + (escapeStart ? "\\" : ""),
    close: (escapeEnd ? "\\" : "") + spec.marker,
    closeAt: escapeEnd ? segment.to - 1 : segment.to,
  };
}

function unwrapped(item: Item): Item {
  return { ...item, mode: "unwrap", open: "", close: "" };
}

function prepare(state: EditorState, format: InlineFormat | null, unwrapAll: boolean): Prepared {
  const ranges = state.selection.ranges;
  const produced: { segment: Segment; owner: number; empty: boolean }[] = [];
  ranges.forEach((range, owner) => {
    if (range.empty) {
      const word = state.wordAt(range.head);
      if (word) {
        produced.push({ segment: { from: word.from, to: word.to }, owner, empty: false });
      } else {
        const caret = Math.max(0, Math.min(range.head, state.doc.length));
        produced.push({ segment: { from: caret, to: caret }, owner, empty: true });
      }
      return;
    }
    for (const segment of segmentsForRange(state, range)) {
      produced.push({ segment, owner, empty: false });
    }
  });
  produced.sort((a, b) => a.segment.from - b.segment.from || a.segment.to - b.segment.to);

  const merged: { segment: Segment; owner: number; empty: boolean }[] = [];
  for (const entry of produced) {
    const previous = merged[merged.length - 1];
    if (!entry.empty && previous && !previous.empty && entry.segment.from <= previous.segment.to) {
      previous.segment.to = Math.max(previous.segment.to, entry.segment.to);
      continue;
    }
    merged.push({ segment: { ...entry.segment }, owner: entry.owner, empty: entry.empty });
  }

  const items: Item[] = [];
  let allCovered = merged.some((entry) => !entry.empty);
  for (const entry of merged) {
    if (entry.empty) {
      if (format && !unwrapAll) {
        const item = wrapped(state, format, entry.segment);
        items.push({ ...item, owner: entry.owner, empty: true });
      }
      continue;
    }
    let formatForItem = format;
    let marks: MarkRange | null = null;
    if (formatForItem) {
      marks = exactMarks(state, entry.segment, formatForItem);
    } else {
      for (const candidate of NODE_FORMATS.values()) {
        const candidateMarks = exactMarks(state, entry.segment, candidate);
        if (candidateMarks) {
          formatForItem = candidate;
          marks = candidateMarks;
          break;
        }
      }
    }
    if (!marks) allCovered = false;
    const item: Item = {
      segment: entry.segment,
      owner: entry.owner,
      mode: marks ? "unwrap" : "keep",
      marks,
      open: "",
      close: "",
      closeAt: entry.segment.to,
      empty: false,
    };
    if (!marks && formatForItem && !unwrapAll) {
      const wrappedItem = wrapped(state, formatForItem, entry.segment);
      item.mode = "wrap";
      item.open = wrappedItem.open;
      item.close = wrappedItem.close;
      item.closeAt = wrappedItem.closeAt;
    }
    items.push(item);
  }

  if (allCovered && !unwrapAll) {
    for (const item of items) {
      if (item.mode === "unwrap") unwrapped(item);
    }
  } else if (!unwrapAll) {
    for (const item of items) {
      if (item.mode === "unwrap") item.mode = "keep";
    }
  }

  const changesByOwner = new Map<number, { from: number; to: number; insert: string }[]>();
  let anyChanges = false;
  for (const item of items) {
    if (item.mode === "keep") continue;
    const list = changesByOwner.get(item.owner) ?? [];
    if (item.mode === "wrap") {
      if (item.empty) {
        list.push({
          from: item.segment.from,
          to: item.segment.from,
          insert: item.open + item.close,
        });
      } else {
        list.push({ from: item.segment.from, to: item.segment.from, insert: item.open });
        list.push({ from: item.closeAt, to: item.closeAt, insert: item.close });
      }
    } else if (item.marks) {
      for (const deletion of item.marks.opening) list.push({ ...deletion, insert: "" });
      for (const deletion of item.marks.closing) list.push({ ...deletion, insert: "" });
    }
    list.sort((a, b) => a.from - b.from || a.to - b.to);
    changesByOwner.set(item.owner, list);
    anyChanges = true;
  }

  return { items, changesByOwner, allCovered, anyChanges };
}

function mapPosition(items: readonly Item[], pos: number): number {
  let shift = 0;
  for (const item of items) {
    if (item.mode === "keep") continue;
    const { from, to } = item.segment;
    if (pos < from) return pos + shift;
    if (pos >= to) {
      if (item.mode === "wrap") {
        shift += item.open.length;
      } else if (item.marks) {
        for (const deletion of item.marks.opening) shift -= deletion.to - deletion.from;
        for (const deletion of item.marks.closing) shift -= deletion.to - deletion.from;
      }
      continue;
    }
    if (item.mode === "wrap") return pos + shift + item.open.length;
    const marks = item.marks;
    if (!marks) return pos + shift;
    if (pos <= marks.contentFrom) return marks.opening[0]?.from ?? from;
    if (pos >= marks.contentTo) {
      return (marks.opening[0]?.from ?? from) + marks.contentTo - marks.contentFrom + shift;
    }
    return (marks.opening[0]?.from ?? from) + (pos - marks.contentFrom) + shift;
  }
  return pos + shift;
}

function buildSpec(state: EditorState, prepared: Prepared): TransactionSpec | null {
  if (!prepared.anyChanges) return null;
  const ranges = state.selection.ranges;
  let cursor = 0;
  return state.changeByRange((range) => {
    let owner = cursor;
    for (let index = cursor; index < ranges.length; index += 1) {
      const candidate = ranges[index];
      if (candidate && candidate.from === range.from && candidate.head === range.head) {
        owner = index;
        break;
      }
    }
    cursor = owner + 1;
    const items = prepared.items.filter((item) => item.owner === owner);
    const changes = prepared.changesByOwner.get(owner) ?? [];
    const anchor = mapPosition(items, range.anchor);
    const head = mapPosition(items, range.head);
    return { changes, range: EditorSelection.range(anchor, head) };
  });
}

export function applyInlineFormat(
  state: EditorState,
  format: InlineFormat,
): TransactionSpec | null {
  const prepared = prepare(state, format, false);
  return buildSpec(state, prepared);
}

/** Removes every inline mark touched by the selection (used by clear). */
export function applyInlineUnwrapAll(state: EditorState): TransactionSpec | null {
  const ranges = state.selection.ranges;
  ensureSyntaxTree(state, state.doc.length, 50);
  const tree = syntaxTree(state);
  const deletions: { from: number; to: number }[] = [];

  for (const range of ranges) {
    tree.iterate({
      from: range.from,
      to: range.to,
      enter(node) {
        const format = NODE_FORMATS.get(node.name);
        if (!format) return;
        const spec = INLINE_SPECS[format];
        const marks: SyntaxNode[] = [];
        for (let child = node.node.firstChild; child; child = child.nextSibling) {
          if (child.name === spec.mark) marks.push(child);
        }
        const first = marks[0];
        const last = marks[marks.length - 1];
        if (!first || !last || first.to > last.from) return;
        let openTo = first.to;
        let closeFrom = last.from;
        if (format === "inlineCode") {
          if (state.doc.sliceString(openTo, openTo + 1) === " ") openTo += 1;
          if (closeFrom > openTo && state.doc.sliceString(closeFrom - 1, closeFrom) === " ") {
            closeFrom -= 1;
          }
        } else {
          if (state.doc.sliceString(openTo, openTo + 1) === "\\") openTo += 1;
          if (closeFrom > openTo && state.doc.sliceString(closeFrom - 1, closeFrom) === "\\") {
            closeFrom -= 1;
          }
        }
        if (first.from < openTo) deletions.push({ from: first.from, to: openTo });
        if (closeFrom < last.to) deletions.push({ from: closeFrom, to: last.to });
        for (let index = 0; index < marks.length; index += 1) {
          const mark = marks[index];
          if (!mark || mark === first || mark === last) continue;
          deletions.push({ from: mark.from, to: mark.to });
        }
      },
    });
  }

  if (deletions.length === 0) return null;
  deletions.sort((a, b) => a.from - b.from || a.to - b.to);
  const merged: { from: number; to: number }[] = [];
  for (const deletion of deletions) {
    const previous = merged[merged.length - 1];
    if (previous && deletion.from <= previous.to) {
      previous.to = Math.max(previous.to, deletion.to);
    } else {
      merged.push({ ...deletion });
    }
  }

  const map = (pos: number): number => {
    let shift = 0;
    for (const deletion of merged) {
      if (pos >= deletion.to) {
        shift -= deletion.to - deletion.from;
        continue;
      }
      if (pos > deletion.from) return deletion.from + shift;
      break;
    }
    return pos + shift;
  };

  return {
    changes: merged.map((deletion) => ({ from: deletion.from, to: deletion.to, insert: "" })),
    selection: EditorSelection.create(
      ranges.map((range) => EditorSelection.range(map(range.anchor), map(range.head))),
    ),
  };
}

function labelFor(doc: Text, from: number, to: number): string {
  return doc
    .sliceString(from, to)
    .replace(/\r?\n/g, " ")
    .replace(/\\[[\]]/g, (match) => match.charAt(1) ?? "");
}

/**
 * Inserts `[text](url)` or selects the existing href. Only the main range is
 * touched because the action has a single destination.
 */
export function applyLink(state: EditorState): TransactionSpec | null {
  const range = state.selection.main;
  const from = Math.max(0, Math.min(range.from, state.doc.length));
  const to = Math.max(from, Math.min(range.to, state.doc.length));
  const { doc } = state;

  ensureSyntaxTree(state, to, 50);
  let link: SyntaxNode | null = null;
  for (
    let node: SyntaxNode | null = syntaxTree(state).resolveInner(from, 1);
    node;
    node = node.parent
  ) {
    if (node.name === "Link") {
      link = node;
      break;
    }
  }
  if (link) {
    const marks: SyntaxNode[] = [];
    let url: SyntaxNode | null = null;
    for (let child = link.firstChild; child; child = child.nextSibling) {
      if (child.name === "LinkMark") marks.push(child);
      if (child.name === "URL") url = child;
    }
    if (url) {
      let hrefFrom = url.from;
      let hrefTo = url.to;
      if (doc.sliceString(hrefFrom, hrefFrom + 1) === "<") hrefFrom += 1;
      if (hrefTo > hrefFrom && doc.sliceString(hrefTo - 1, hrefTo) === ">") hrefTo -= 1;
      return {
        selection: EditorSelection.range(hrefFrom, hrefTo),
      };
    }
  }

  if (range.empty) {
    const insert = "[](url)";
    return {
      changes: { from, insert },
      selection: EditorSelection.cursor(from + 1),
    };
  }

  const label = labelFor(doc, from, to);
  const insert = `[${label}](url)`;
  const hrefFrom = from + 1 + label.length + 2;
  return {
    changes: { from, to, insert },
    selection: EditorSelection.range(hrefFrom, hrefFrom + 3),
  };
}
