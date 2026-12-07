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
  deletions: { from: number; to: number }[];
  open: string;
  close: string;
  closeAt: number;
  empty: boolean;
}

interface Prepared {
  items: Item[];
  itemsByOwner: Map<number, Item[]>;
  changesByOwner: Map<number, { from: number; to: number; insert: string }[]>;
  allCovered: boolean;
  anyChanges: boolean;
}

function exactMarks(state: EditorState, segment: Segment, format: InlineFormat): MarkRange | null {
  if (segment.from >= segment.to) return null;
  const spec = INLINE_SPECS[format];
  const { doc } = state;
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

/** Inline nodes of `format` that overlap the segment. */
function nodesTouching(state: EditorState, segment: Segment, format: InlineFormat): SyntaxNode[] {
  const spec = INLINE_SPECS[format];
  const nodes: SyntaxNode[] = [];
  syntaxTree(state).iterate({
    from: segment.from,
    to: segment.to,
    enter(node) {
      if (node.name !== spec.node) return;
      if (node.from < segment.to && node.to > segment.from) nodes.push(node.node);
    },
  });
  return nodes;
}

/**
 * Grows a segment until every partially covered node of `format` is included.
 * Toggling on a half-selected mark would otherwise leave a stray marker run
 * inside the new wrap.
 */
function expandSegment(state: EditorState, segment: Segment, format: InlineFormat): Segment {
  let { from, to } = segment;
  for (let round = 0; round < 8; round += 1) {
    const partial = nodesTouching(state, { from, to }, format).filter(
      (node) => node.from < from || node.to > to,
    );
    if (partial.length === 0) break;
    for (const node of partial) {
      from = Math.min(from, node.from);
      to = Math.max(to, node.to);
    }
  }
  return { from, to };
}

/** Mark runs of every node of `format` fully covered by the segment. */
function marksInside(state: EditorState, segment: Segment, format: InlineFormat): Segment[] {
  const spec = INLINE_SPECS[format];
  const deletions: Segment[] = [];
  for (const node of nodesTouching(state, segment, format)) {
    if (node.from < segment.from || node.to > segment.to) continue;
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.name === spec.mark) deletions.push({ from: child.from, to: child.to });
    }
  }
  return deletions;
}

/** First/last surviving positions after removing the deleted mark runs. */
function boundaryPositions(segment: Segment, deletions: readonly Segment[]): Segment | null {
  let start = segment.from;
  let end = segment.to;
  for (const deletion of deletions) {
    if (deletion.from === start && deletion.to > start) start = deletion.to;
  }
  for (let index = deletions.length - 1; index >= 0; index -= 1) {
    const deletion = deletions[index];
    if (deletion && deletion.to === end && deletion.from < end) end = deletion.from;
  }
  return start < end ? { from: start, to: end } : null;
}

/** Whether `pos` is the outer edge of an existing inline mark. */
function structuralMark(state: EditorState, pos: number, side: "start" | "end"): boolean {
  const tree = syntaxTree(state);
  let node: SyntaxNode | null =
    side === "start" ? tree.resolveInner(pos, 1) : tree.resolveInner(Math.max(0, pos - 1), -1);
  for (; node; node = node.parent) {
    if (!NODE_FORMATS.has(node.name)) continue;
    return side === "start" ? node.from === pos : node.to === pos;
  }
  return false;
}

function wrapped(
  state: EditorState,
  format: InlineFormat,
  segment: Segment,
  deletions: readonly Segment[] = [],
): Item {
  const spec = INLINE_SPECS[format];
  const { doc } = state;
  const base = {
    segment,
    owner: 0,
    marks: null,
    deletions: [...deletions],
    empty: segment.from === segment.to,
    closeAt: segment.to,
  };
  const edges = boundaryPositions(segment, deletions) ?? { from: segment.from, to: segment.to };
  const text = doc.sliceString(edges.from, edges.to);
  if (format === "inlineCode") {
    const fence = codeFence(text);
    const pad =
      text.startsWith("`") || text.endsWith("`") || text.startsWith(" ") || text.endsWith(" ")
        ? " "
        : "";
    return { ...base, mode: "wrap", open: fence + pad, close: pad + fence };
  }
  const edge = spec.marker.charAt(0);
  const escapeStart = text.startsWith(edge) && !structuralMark(state, edges.from, "start");
  const escapeEnd =
    text.endsWith(edge) &&
    !(text.length === 1 && escapeStart) &&
    !structuralMark(state, edges.to, "end");
  return {
    ...base,
    mode: "wrap",
    open: spec.marker + (escapeStart ? "\\" : ""),
    close: (escapeEnd ? "\\" : "") + spec.marker,
    closeAt: escapeEnd ? edges.to - 1 : segment.to,
  };
}

function unwrapped(item: Item): Item {
  return { ...item, mode: "unwrap", open: "", close: "" };
}

interface CaretTarget {
  segment: Segment;
  insert: boolean;
}

/**
 * Resolves an empty caret that is not inside a word. Markers cannot be typed
 * into the line prefix (they would move `#`/`-` out of first position), so the
 * caret first moves past the prefix and then past a touching marker run when
 * one exists.
 */
function caretTarget(state: EditorState, caret: number, format: InlineFormat): CaretTarget {
  const spec = INLINE_SPECS[format];
  const edge = spec.marker.charAt(0);
  const { doc } = state;
  const line = doc.lineAt(caret);
  let from = caret;
  let to = caret;
  while (from > line.from && doc.sliceString(from - 1, from) === edge) from -= 1;
  while (to < line.to && doc.sliceString(to, to + 1) === edge) to += 1;
  const run = to - from;

  const wordWithin = (pos: number): Segment | null => {
    const word = state.wordAt(Math.max(line.from, Math.min(pos, line.to)));
    if (!word || word.from < line.from || word.to > line.to) return null;
    return word;
  };

  if (run > 0) {
    const opening = structuralMark(state, from, "start");
    const closing = structuralMark(state, to, "end");
    if (closing) {
      const before = wordWithin(from - 1);
      if (before) return { segment: before, insert: false };
    }
    if (opening) {
      const after = wordWithin(to);
      if (after) return { segment: after, insert: false };
    }
    if (!opening && !closing) {
      const after = wordWithin(to);
      if (after) return { segment: after, insert: false };
      const before = wordWithin(from - 1);
      if (before) return { segment: before, insert: false };
    }
    if (run >= spec.marker.length * 2) {
      if (caret - from >= spec.marker.length && to - caret >= spec.marker.length) {
        return { segment: { from: caret, to: caret }, insert: false };
      }
      const center =
        caret <= from ? from + spec.marker.length : Math.max(from, to - spec.marker.length);
      return { segment: { from: center, to: center }, insert: false };
    }
    return { segment: { from, to }, insert: false };
  }
  return { segment: { from: caret, to: caret }, insert: true };
}

function prepare(state: EditorState, format: InlineFormat | null, unwrapAll: boolean): Prepared {
  const ranges = state.selection.ranges;
  const produced: { segment: Segment; owner: number; empty: boolean; insert: boolean }[] = [];
  ranges.forEach((range, owner) => {
    if (range.empty) {
      const caret = Math.max(0, Math.min(range.head, state.doc.length));
      const line = state.doc.lineAt(caret);
      const prefixEnd = Math.min(line.from + parseLinePrefix(line.text).end, line.to);
      const clamped = Math.max(caret, prefixEnd);
      const word = state.wordAt(clamped);
      if (word && word.from >= line.from && word.to <= line.to) {
        produced.push({
          segment: { from: word.from, to: word.to },
          owner,
          empty: false,
          insert: false,
        });
      } else {
        const target = caretTarget(state, clamped, format ?? "bold");
        produced.push({
          segment: target.segment,
          owner,
          empty: target.segment.from === target.segment.to,
          insert: target.insert,
        });
      }
      return;
    }
    // One parse per range; per-segment `ensureSyntaxTree` calls re-run the
    // parser and dominate large selections.
    ensureSyntaxTree(state, range.to, 250);
    for (const segment of segmentsForRange(state, range)) {
      const expanded =
        format && !unwrapAll ? expandSegment(state, segment, format) : { ...segment };
      produced.push({ segment: expanded, owner, empty: false, insert: false });
    }
  });
  produced.sort((a, b) => a.segment.from - b.segment.from || a.segment.to - b.segment.to);

  const merged: { segment: Segment; owner: number; empty: boolean; insert: boolean }[] = [];
  for (const entry of produced) {
    const previous = merged[merged.length - 1];
    if (!entry.empty && previous && !previous.empty && entry.segment.from <= previous.segment.to) {
      previous.segment.to = Math.max(previous.segment.to, entry.segment.to);
      continue;
    }
    merged.push({ ...entry, segment: { ...entry.segment } });
  }

  const items: Item[] = [];
  let allCovered = merged.some((entry) => !entry.empty);
  for (const entry of merged) {
    if (entry.empty) {
      if (format && !unwrapAll) {
        const item = entry.insert
          ? wrapped(state, format, entry.segment)
          : { ...wrapped(state, format, entry.segment), open: "", close: "" };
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
    let segment = entry.segment;
    let deletions: Segment[] = [];
    if (marks) {
      deletions = [...marks.opening, ...marks.closing];
    } else if (formatForItem && !unwrapAll) {
      // A half-covered marker run is re-wrapped as part of the whole node so
      // its old marks can be replaced instead of escaped as body text.
      if (nodesTouching(state, segment, formatForItem).length > 0) {
        segment = expandSegment(state, segment, formatForItem);
        deletions = marksInside(state, segment, formatForItem);
      }
    }
    const item: Item = {
      segment,
      owner: entry.owner,
      mode: marks ? "unwrap" : "keep",
      marks,
      deletions,
      open: "",
      close: "",
      closeAt: segment.to,
      empty: false,
    };
    if (!marks && formatForItem && !unwrapAll) {
      const wrappedItem = wrapped(state, formatForItem, segment, deletions);
      item.mode = "wrap";
      item.open = wrappedItem.open;
      item.close = wrappedItem.close;
      item.closeAt = wrappedItem.closeAt;
    }
    if (!marks) allCovered = false;
    items.push(item);
  }

  if (allCovered && !unwrapAll) {
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      if (item && item.mode === "unwrap") items[index] = unwrapped(item);
    }
  } else if (!unwrapAll) {
    for (const item of items) {
      if (item.mode === "unwrap") item.mode = "keep";
    }
  }

  const itemsByOwner = new Map<number, Item[]>();
  const changesByOwner = new Map<number, { from: number; to: number; insert: string }[]>();
  let anyChanges = false;
  for (const item of items) {
    const bucket = itemsByOwner.get(item.owner);
    if (bucket) bucket.push(item);
    else itemsByOwner.set(item.owner, [item]);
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
    }
    for (const deletion of item.deletions) list.push({ ...deletion, insert: "" });
    changesByOwner.set(item.owner, list);
    anyChanges = true;
  }
  for (const list of changesByOwner.values()) {
    list.sort((a, b) => a.from - b.from || a.to - b.to);
  }

  return { items, itemsByOwner, changesByOwner, allCovered, anyChanges };
}

function removedBefore(item: Item, pos: number): number {
  let removed = 0;
  for (const deletion of item.deletions) {
    removed += Math.max(0, Math.min(deletion.to, pos) - deletion.from);
  }
  return removed;
}

function mapPosition(items: readonly Item[], pos: number): number {
  let shift = 0;
  let mapped = pos;
  for (const item of items) {
    if (item.mode === "keep") continue;
    const { from, to } = item.segment;
    if (item.empty && item.mode === "wrap" && !item.open) return from + shift;
    if (mapped < from) break;
    if (mapped >= to) {
      // Only deletions that end before the position shift it. A closing
      // marker at/after the content end sits behind a caret parked on `to`,
      // so subtracting it here shortened selections that end on a word edge.
      const removed = item.deletions.reduce(
        (total, d) => total + (d.to <= mapped ? d.to - d.from : 0),
        0,
      );
      shift += item.open.length - removed;
      // `closeAt` may sit before `to` when the last content character is a
      // marker and the close marker goes in front of it.
      if (item.closeAt < to) shift += item.close.length;
      continue;
    }
    for (const deletion of item.deletions) {
      if (mapped > deletion.from && mapped < deletion.to) {
        mapped = deletion.from;
        break;
      }
    }
    return mapped + shift + item.open.length - removedBefore(item, mapped);
  }
  return mapped + shift;
}

function buildSpec(state: EditorState, prepared: Prepared): TransactionSpec | null {
  if (!prepared.anyChanges) return null;
  let owner = 0;
  return state.changeByRange((range) => {
    const items = prepared.itemsByOwner.get(owner) ?? [];
    const changes = prepared.changesByOwner.get(owner) ?? [];
    owner += 1;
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
          const edge = spec.marker.charAt(0);
          if (
            closeFrom - 2 >= openTo &&
            state.doc.sliceString(closeFrom - 1, closeFrom) === edge &&
            state.doc.sliceString(closeFrom - 2, closeFrom - 1) === "\\"
          ) {
            deletions.push({ from: closeFrom - 2, to: closeFrom - 1 });
          } else if (state.doc.sliceString(closeFrom - 1, closeFrom) === "\\") {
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
  const raw = doc.sliceString(from, to).replace(/\r?\n/g, " ");
  let label = "";
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw.charAt(index);
    const next = raw.charAt(index + 1);
    if (char === "\\" && (next === "[" || next === "]")) {
      label += next;
      index += 1;
    } else if (char === "[" || char === "]") {
      label += `\\${char}`;
    } else {
      label += char;
    }
  }
  return label;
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
