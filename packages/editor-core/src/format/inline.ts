import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import {
  EditorSelection,
  type EditorState,
  type SelectionRange,
  type Text,
  type TransactionSpec,
} from "@codemirror/state";
import type { SyntaxNode, Tree } from "@lezer/common";

import type { InlineFormat, InlineSpec } from "./markers";
import { INLINE_SPECS } from "./markers";
import { detectSetext, parseLinePrefix } from "./prefix";
import { hasInlineHints, protectedLines } from "./protected";

export type { InlineFormat } from "./markers";
export { INLINE_FORMATS, INLINE_SPECS } from "./markers";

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

/**
 * Parsing is asynchronous: `ensureSyntaxTree` returns the completed tree but
 * does not write it into the state, so `syntaxTree(state)` would still be the
 * pre-parse tree inside the same call. Always thread the returned tree.
 */
/**
 * A single ensure call can hit its time budget and leave the tree short of
 * `upto`; pressing on continues from the parser's cached position. Only
 * formatted documents reach this path, so 250 ms per round is acceptable.
 */
export function treeAt(state: EditorState, upto: number): Tree {
  // Scale the total budget with the target so a 4M document is not cut off
  // after 750ms, but stop as soon as the parser stops making progress.
  const deadline = Date.now() + Math.min(4_000, Math.max(250, Math.floor(upto / 32)));
  let tree = ensureSyntaxTree(state, upto, 250) ?? syntaxTree(state);
  while (tree.length < upto) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    tree = ensureSyntaxTree(state, upto, Math.min(250, remaining)) ?? tree;
  }
  return tree;
}

function exactMarks(
  state: EditorState,
  tree: Tree,
  index: NodeIndex | undefined,
  segment: Segment,
  format: InlineFormat,
): MarkRange | null {
  if (segment.from >= segment.to) return null;
  const spec = INLINE_SPECS[format];
  const { doc } = state;
  // The per-line bucket usually has the node already; resolve/parent walking
  // is the fallback for merged ranges outside the owner's index.
  let node: SyntaxNode | null =
    (index &&
      nodesFor(doc, index, segment).find(
        (candidate) =>
          candidate.name === spec.node &&
          candidate.from <= segment.from &&
          candidate.to >= segment.to,
      )) ||
    null;
  if (!node) node = tree.resolveInner(segment.from, 1);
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

/**
 * Nodes binned by line, built with one `tree.iterate` per selection range.
 * `tree.iterate({from, to})` walks siblings from the document root, so doing
 * it per line made a 100k-line select-all quadratic.
 */
interface NodeIndex {
  byLine: Map<number, SyntaxNode[]>;
}

const EMPTY_INDEX: NodeIndex = { byLine: new Map() };

function buildNodeIndex(tree: Tree, doc: Text, from: number, to: number): NodeIndex {
  const byLine = new Map<number, SyntaxNode[]>();
  tree.iterate({
    from,
    to,
    enter(node) {
      // Only inline marks are ever looked up; skipping Document/Paragraph
      // stops a 399k-line paragraph from filling every line bucket.
      if (!NODE_FORMATS.has(node.name)) return;
      const first = doc.lineAt(node.from).number;
      const last = doc.lineAt(Math.min(node.to, doc.length)).number;
      for (let number = first; number <= last; number += 1) {
        const list = byLine.get(number);
        if (list) list.push(node.node);
        else byLine.set(number, [node.node]);
      }
    },
  });
  return { byLine };
}

function nodesFor(doc: Text, index: NodeIndex, segment: Segment): SyntaxNode[] {
  const first = doc.lineAt(segment.from).number;
  const last = doc.lineAt(segment.to).number;
  if (first === last) return index.byLine.get(first) ?? [];
  const seen = new Set<SyntaxNode>();
  for (let number = first; number <= last; number += 1) {
    for (const node of index.byLine.get(number) ?? []) seen.add(node);
  }
  return [...seen];
}

/** Inline nodes of `format` that overlap the segment. */
function nodesTouching(
  doc: Text,
  index: NodeIndex,
  segment: Segment,
  format: InlineFormat,
): SyntaxNode[] {
  const spec = INLINE_SPECS[format];
  const nodes: SyntaxNode[] = [];
  for (const node of nodesFor(doc, index, segment)) {
    if (node.name !== spec.node) continue;
    if (node.from < segment.to && node.to > segment.from) nodes.push(node);
  }
  return nodes;
}

/**
 * Grows a segment until every partially covered node of `format` is included.
 * Toggling on a half-selected mark would otherwise leave a stray marker run
 * inside the new wrap.
 */
function expandSegment(
  doc: Text,
  index: NodeIndex,
  segment: Segment,
  format: InlineFormat,
): Segment {
  let { from, to } = segment;
  for (let round = 0; round < 8; round += 1) {
    const partial = nodesTouching(doc, index, { from, to }, format).filter(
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
function marksInside(
  doc: Text,
  index: NodeIndex,
  segment: Segment,
  format: InlineFormat,
): Segment[] {
  const spec = INLINE_SPECS[format];
  const deletions: Segment[] = [];
  for (const node of nodesTouching(doc, index, segment, format)) {
    if (node.from < segment.from || node.to > segment.to) continue;
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.name === spec.mark) deletions.push({ from: child.from, to: child.to });
    }
  }
  return deletions;
}

/** First/last surviving positions after removing the deleted mark runs. */
/**
 * Toggling off a mark whose content is selected but whose marker run is not
 * fully covered, e.g. `**x**` with `[0,3]` or `***x***` with `[2,7]`. The
 * content must be inside the selection; all marks of the node are removed so
 * the result stays balanced (outer markers of other formats survive).
 */
function coveringMarks(
  state: EditorState,
  index: NodeIndex,
  segment: Segment,
  format: InlineFormat,
): Segment[] | null {
  const spec = INLINE_SPECS[format];
  const matches: Segment[] = [];
  for (const node of nodesFor(state.doc, index, segment)) {
    if (node.name !== spec.node) continue;
    const marks: Segment[] = [];
    let contentFrom = node.from;
    let contentTo = node.to;
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.name !== spec.mark) continue;
      if (marks.length === 0) contentFrom = child.to;
      contentTo = child.from;
      marks.push({ from: child.from, to: child.to });
    }
    if (marks.length === 0 || contentFrom >= contentTo) continue;
    // Either the selection covers the whole content (toggle off a mark whose
    // edges stick out) or the caret/word sits inside it (toggle off at a
    // caret). Both keep the surviving text balanced; partial overlap does not.
    const contained = contentFrom >= segment.from && contentTo <= segment.to;
    const contains = contentFrom <= segment.from && contentTo >= segment.to;
    if (!contained && !contains) continue;
    // Only marker characters may sit outside the node; other content means
    // the selection extends beyond it and should be wrapped, not toggled.
    const before = state.doc.sliceString(segment.from, Math.max(segment.from, node.from));
    const after = state.doc.sliceString(Math.min(segment.to, node.to), segment.to);
    if (!/^[*_~=`]*$/.test(before) || !/^[*_~=`]*$/.test(after)) continue;
    matches.push(...marks);
  }
  return matches.length > 0 ? matches : null;
}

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
function structuralMark(tree: Tree, pos: number, side: "start" | "end"): boolean {
  let node: SyntaxNode | null =
    side === "start" ? tree.resolveInner(pos, 1) : tree.resolveInner(Math.max(0, pos - 1), -1);
  // Keep walking: `***x***` starts inside Strong before Emphasis, so stopping
  // at the first format ancestor reports the outer edge as not structural.
  for (; node; node = node.parent) {
    if (!NODE_FORMATS.has(node.name)) continue;
    if (side === "start" ? node.from === pos : node.to === pos) return true;
  }
  return false;
}

function wrapped(
  state: EditorState,
  tree: Tree,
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
  const escapeStart = text.startsWith(edge) && !structuralMark(tree, edges.from, "start");
  const escapeEnd =
    text.endsWith(edge) &&
    !(text.length === 1 && escapeStart) &&
    !structuralMark(tree, edges.to, "end");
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
function caretTarget(
  state: EditorState,
  tree: Tree,
  caret: number,
  format: InlineFormat,
): CaretTarget {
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
    const opening = structuralMark(tree, from, "start");
    const closing = structuralMark(tree, to, "end");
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
  const firstLine = Math.min(...ranges.map((range) => state.doc.lineAt(range.from).number));
  const lastLine = Math.max(...ranges.map((range) => state.doc.lineAt(range.to).number));
  const plainDoc = !hasInlineHints(state);
  const maxTarget = Math.max(
    ...ranges.map((range) => (range.empty ? Math.min(range.head + 1, state.doc.length) : range.to)),
  );
  const sharedTree = plainDoc ? null : treeAt(state, maxTarget);
  const guarded = protectedLines(state, firstLine, lastLine, true, sharedTree ?? undefined);
  // Whole selection inside a table/frontmatter/widget: nothing to parse.
  if (guarded.size === lastLine - firstLine + 1) {
    return {
      items: [],
      itemsByOwner: new Map(),
      changesByOwner: new Map(),
      allCovered: false,
      anyChanges: false,
    };
  }
  // One parse per command, shared by protection, every range and the buckets.
  const produced: { segment: Segment; owner: number; empty: boolean; insert: boolean }[] = [];
  const plainOwners = new Set<number>();
  const indexes = new Map<number, NodeIndex>();
  const trees = new Map<number, Tree>();
  ranges.forEach((range, owner) => {
    if (range.empty) {
      const caret = Math.max(0, Math.min(range.head, state.doc.length));
      const line = state.doc.lineAt(caret);
      if (guarded.has(line.number)) return;
      const prefixEnd = Math.min(line.from + parseLinePrefix(line.text).end, line.to);
      const clamped = Math.max(caret, prefixEnd);
      const word = state.wordAt(clamped);
      if (word && word.from >= line.from && word.to <= line.to) {
        // The word path still needs a tree/index: the later toggle checks use
        // them to notice that the word sits inside an existing mark.
        const tree = sharedTree ?? syntaxTree(state);
        trees.set(owner, tree);
        if (plainDoc) {
          plainOwners.add(owner);
          indexes.set(owner, EMPTY_INDEX as NodeIndex);
        } else {
          indexes.set(owner, buildNodeIndex(tree, state.doc, word.from, word.to));
        }
        produced.push({
          segment: { from: word.from, to: word.to },
          owner,
          empty: false,
          insert: false,
        });
      } else {
        const tree = sharedTree ?? syntaxTree(state);
        trees.set(owner, tree);
        if (plainDoc) plainOwners.add(owner);
        const target = caretTarget(state, tree, clamped, format ?? "bold");
        indexes.set(
          owner,
          plainDoc
            ? (EMPTY_INDEX as NodeIndex)
            : buildNodeIndex(tree, state.doc, target.segment.from, target.segment.to),
        );
        produced.push({
          segment: target.segment,
          owner,
          empty: target.segment.from === target.segment.to,
          insert: target.insert,
        });
      }
      return;
    }
    // A document without any inline hint character cannot contain a mark,
    // link or escape anywhere, so the whole selection skips the tree. (A
    // per-range check is not enough: a word inside `**bold words**` has no
    // adjacent marker but must still toggle off.)
    const plain = plainDoc;
    const tree = sharedTree ?? syntaxTree(state);
    trees.set(owner, tree);
    const index = plain
      ? (EMPTY_INDEX as NodeIndex)
      : buildNodeIndex(tree, state.doc, range.from, range.to);
    indexes.set(owner, index);
    if (plain) plainOwners.add(owner);
    const __segs = segmentsForRange(state, range);
    // A mark spanning the whole selected block expands every line segment to
    // the same node. Reuse the previous span instead of re-walking the index
    // for all 100k lines (that turned a 10-line mark into an O(n²) scan).
    let span: Segment | null = null;
    for (const segment of __segs) {
      if (guarded.has(state.doc.lineAt(segment.from).number)) continue;
      let expanded = segment;
      if (format && !unwrapAll && !plain) {
        if (span && segment.from >= span.from && segment.to <= span.to) {
          expanded = span;
        } else {
          expanded = expandSegment(state.doc, index, segment, format);
          span =
            expanded.from === segment.from && expanded.to === segment.to ? null : { ...expanded };
        }
      }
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
        const stored = trees.get(entry.owner);
        const tree =
          stored && stored.length >= entry.segment.to + 1
            ? stored
            : treeAt(state, Math.min(entry.segment.to + 1, state.doc.length));
        const item = entry.insert
          ? wrapped(state, tree, format, entry.segment)
          : { ...wrapped(state, tree, format, entry.segment), open: "", close: "" };
        items.push({ ...item, owner: entry.owner, empty: true });
      }
      continue;
    }
    let formatForItem = format;
    let marks: MarkRange | null = null;
    const stored = trees.get(entry.owner);
    const plain = plainOwners.has(entry.owner);
    // Plain owners never need a parsed tree; reusing the shared (possibly
    // empty) one avoids a `treeAt` call per line.
    const tree = plain
      ? (stored ?? syntaxTree(state))
      : stored && stored.length >= entry.segment.to
        ? stored
        : treeAt(state, entry.segment.to);
    const index = indexes.get(entry.owner);
    if (!plain) {
      if (formatForItem) {
        marks = exactMarks(state, tree, index, entry.segment, formatForItem);
      } else {
        for (const candidate of NODE_FORMATS.values()) {
          const candidateMarks = exactMarks(state, tree, index, entry.segment, candidate);
          if (candidateMarks) {
            formatForItem = candidate;
            marks = candidateMarks;
            break;
          }
        }
      }
    }
    let segment = entry.segment;
    let deletions: Segment[] = [];
    if (marks) {
      deletions = [...marks.opening, ...marks.closing];
    } else if (formatForItem && !unwrapAll && !plain) {
      const edgeMarks = index ? coveringMarks(state, index, segment, formatForItem) : null;
      if (edgeMarks) {
        // Same shape as a full mark: empty open/close and only deletions.
        const item: Item = {
          segment,
          owner: entry.owner,
          mode: "unwrap",
          marks: null,
          deletions: edgeMarks,
          open: "",
          close: "",
          closeAt: segment.to,
          empty: false,
        };
        items.push(item);
        continue;
      }
      // A half-covered marker run is re-wrapped as part of the whole node so
      // its old marks can be replaced instead of escaped as body text.
      if (index && nodesTouching(state.doc, index, segment, formatForItem).length > 0) {
        segment = expandSegment(state.doc, index, segment, formatForItem);
        deletions = marksInside(state.doc, index, segment, formatForItem);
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
      const wrappedItem = wrapped(state, tree, formatForItem, segment, deletions);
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
  // The caret may have been clamped past a block prefix; the item it resolved
  // to then starts to its right. Park it inside the new markers.
  const anchor = items[0];
  if (anchor && anchor.empty && pos <= anchor.segment.from) {
    return anchor.segment.from + anchor.open.length;
  }
  let shift = 0;
  let mapped = pos;
  for (const item of items) {
    if (item.mode === "keep") continue;
    const { from, to } = item.segment;
    if (item.empty && item.mode === "wrap" && !item.open) return from + shift;
    if (mapped < from) {
      // Only the first item can start to the right of the caret (block prefix
      // clamp). Land inside its markers so the next key is not typed in front.
      if (item === items[0] && item.mode === "wrap") return from + shift + item.open.length;
      break;
    }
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
      // A caret parked inside a deleted marker run collapses to its start.
      const enclosing = item.deletions.find((d) => mapped > d.from && mapped < d.to);
      if (enclosing) mapped = enclosing.from;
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
  const firstLine = Math.min(...ranges.map((range) => state.doc.lineAt(range.from).number));
  const lastLine = Math.max(...ranges.map((range) => state.doc.lineAt(range.to).number));
  const plainDoc = !hasInlineHints(state);
  const maxTarget = Math.max(
    ...ranges.map((range) => (range.empty ? Math.min(range.head + 1, state.doc.length) : range.to)),
  );
  const sharedTree = plainDoc ? null : treeAt(state, maxTarget);
  const guarded = protectedLines(state, firstLine, lastLine, true, sharedTree ?? undefined);
  if (!hasInlineHints(state)) return null;
  const last = Math.max(...ranges.map((range) => range.to));
  const tree = treeAt(state, last);
  const deletions: { from: number; to: number }[] = [];

  for (const range of ranges) {
    tree.iterate({
      from: range.from,
      to: range.to,
      enter(node) {
        if (guarded.has(state.doc.lineAt(node.from).number)) return;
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
  // Fold the selection to one line, dropping the block prefix of every fully
  // covered line so a multi-line list becomes `[a b](url)`, not `[a - b](url)`.
  const firstLine = doc.lineAt(from);
  const parts = [doc.sliceString(from, Math.min(to, firstLine.to))];
  const lastLine = doc.lineAt(to).number;
  for (let number = firstLine.number + 1; number <= lastLine; number += 1) {
    const line = doc.line(number);
    const start =
      line.to <= to ? line.from + parseLinePrefix(line.text).end : Math.min(line.from, to);
    parts.push(doc.sliceString(start, Math.min(to, line.to)));
  }
  const raw = parts
    .filter((part) => part !== "")
    .join(" ")
    .trim();
  let label = "";
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw.charAt(index);
    const next = raw.charAt(index + 1);
    if (char === "\\") {
      // Keep an existing ASCII-punctuation escape; a bare backslash (including
      // a trailing one) must be doubled or it escapes the closing bracket.
      if (next !== "" && /[!-/:-@[-`{-~]/.test(next)) {
        label += "\\" + next;
        index += 1;
      } else {
        label += "\\\\";
      }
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
  const rawFrom = Math.max(0, Math.min(range.from, state.doc.length));
  const rawTo = Math.max(rawFrom, Math.min(range.to, state.doc.length));
  const { doc } = state;
  // A block prefix (`#`, `-`, `>`) must stay outside the label or the line
  // stops being a heading/list/quote.
  let line = doc.lineAt(rawFrom);
  let prefixEnd = Math.min(line.from + parseLinePrefix(line.text).end, line.to);
  let from = Math.max(rawFrom, prefixEnd);
  let to = Math.max(rawTo, from);

  // A Setext underline belongs to the heading above it: the underline must
  // stay outside the label, and a caret on it edits that heading.
  const previousLine = line.number > 1 ? doc.line(line.number - 1) : null;
  const previousPrefix = previousLine ? parseLinePrefix(previousLine.text) : null;
  const onUnderline =
    previousLine !== null &&
    previousPrefix !== null &&
    detectSetext(
      doc,
      previousLine.number,
      previousLine.text.slice(previousPrefix.end),
      previousPrefix.heading !== null,
    ) !== null;
  if (onUnderline && previousLine) {
    line = previousLine;
    prefixEnd = previousLine.to;
    from = previousLine.to;
    to = previousLine.to;
  } else {
    const lastLine = doc.lineAt(rawTo);
    if (lastLine.number > 1) {
      const heading = doc.line(lastLine.number - 1);
      const headingPrefix = parseLinePrefix(heading.text);
      if (
        detectSetext(
          doc,
          heading.number,
          heading.text.slice(headingPrefix.end),
          headingPrefix.heading !== null,
        )
      ) {
        to = Math.min(to, heading.to);
      }
    }
  }

  const tree = treeAt(state, rawTo > to ? rawTo : to);
  let link: SyntaxNode | null = null;
  for (let node: SyntaxNode | null = tree.resolveInner(from, 1); node; node = node.parent) {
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

  // A bare prefix (`#`, `-`, `1.`, `>`, `- [ ]`) needs a separating space or
  // the link becomes part of the marker text.
  const gap = prefixEnd === line.to && line.text !== "" && !/[ \t]$/.test(line.text) ? " " : "";

  if (range.empty) {
    const insert = `${gap}[](url)`;
    return {
      changes: { from, insert },
      selection: EditorSelection.cursor(from + gap.length + 1),
    };
  }

  const label = labelFor(doc, from, to);
  const insert = `${gap}[${label}](url)`;
  const hrefFrom = from + gap.length + 1 + label.length + 2;
  return {
    changes: { from, to, insert },
    selection: EditorSelection.range(hrefFrom, hrefFrom + 3),
  };
}
