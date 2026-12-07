import type { EditorState, Line } from "@codemirror/state";

import { detectSetext, parseLinePrefix, type ParsedLinePrefix } from "./prefix";

/**
 * Shared selection-to-line projection for the block commands and the menu
 * state. Both used to carry their own copy, which already drifted on Setext
 * underlines and trailing line boundaries.
 */
export interface FormatLine {
  number: number;
  line: Line;
  prefix: ParsedLinePrefix;
  content: string;
  setext: 1 | 2 | null;
}

/** Line numbers covered by the selection; a trailing line start is excluded. */
export function selectedLineNumbers(state: EditorState, from: number, to: number): number[] {
  const first = state.doc.lineAt(from).number;
  let last = state.doc.lineAt(to).number;
  if (from !== to && last > first && state.doc.line(last).from === to) last -= 1;
  const numbers: number[] = [];
  for (let number = first; number <= last; number += 1) numbers.push(number);
  return numbers;
}

/** Cheap pre-check; only a `=`/`---` next line can be a Setext underline. */
const POSSIBLE_UNDERLINE = /^[ \t>]*(?:=+|-{2,})[ \t]*$/;

export function formatLine(state: EditorState, number: number): FormatLine {
  const line = state.doc.line(number);
  const prefix = parseLinePrefix(line.text);
  const content = line.text.slice(prefix.end);
  const next = number < state.doc.lines ? state.doc.line(number + 1).text : "";
  const setext = POSSIBLE_UNDERLINE.test(next)
    ? (detectSetext(state.doc, number, content, prefix.heading !== null)?.level ?? null)
    : null;
  return { number, line, prefix, content, setext };
}

export function readFormatLines(state: EditorState): FormatLine[] {
  const numbers = new Set<number>();
  for (const range of state.selection.ranges) {
    for (const number of selectedLineNumbers(state, range.from, range.to)) numbers.add(number);
  }
  return [...numbers].sort((a, b) => a - b).map((number) => formatLine(state, number));
}

/**
 * Underline lines are claimed by the heading above them. A line can be both a
 * heading and an underline, so an already claimed number is skipped.
 */
export function setextUnderlines(lines: readonly FormatLine[]): Set<number> {
  const underlines = new Set<number>();
  for (const line of lines) {
    if (underlines.has(line.number) || !line.setext) continue;
    underlines.add(line.number + 1);
  }
  return underlines;
}

/** A caret on a Setext underline still describes the heading above it. */
export function withUnderlinedHeading(state: EditorState, lines: FormatLine[]): FormatLine[] {
  const first = lines[0];
  if (!first || first.number <= 1) return lines;
  const previous = formatLine(state, first.number - 1);
  if (previous.setext === null) return lines;
  return [previous, ...lines];
}
