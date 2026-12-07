import type { Text } from "@codemirror/state";

/**
 * A Markdown line prefix split into its layers. The block formatter only ever
 * rewrites `[line.from, end)`, so content and indentation stay byte-identical.
 */
export interface LinePrefix {
  indent: string;
  quote: string;
  list: { kind: "ul" | "ol" | "task"; marker: string; gap: string } | null;
  heading: { level: 1 | 2 | 3 | 4 | 5 | 6; gap: string } | null;
}

export interface ParsedLinePrefix extends LinePrefix {
  /** Offset just past the prefix inside `parseLinePrefix`'s input. */
  end: number;
}

const PREFIX = new RegExp(
  "^(?<indent>[ \\t]*)(?<quote>(?:>[ \\t]?)*)" +
    "(?:(?:(?<ul>[-*+])(?<ulGap>[ \\t]+|$)|(?<ol>\\d{1,9}[.)])(?<olGap>[ \\t]+|$))" +
    "(?:(?<task>\\[[ xX]\\])(?<taskGap>[ \\t]+|$))?)?" +
    "(?:(?<hash>#{1,6})(?<hashGap>[ \\t]+|$))?",
);

export function parseLinePrefix(text: string): ParsedLinePrefix {
  const match = PREFIX.exec(text);
  const groups = match?.groups ?? {};
  const indent = groups.indent ?? "";
  const quote = groups.quote ?? "";
  const task = groups.task ?? "";
  const ul = groups.ul ?? "";
  const ol = groups.ol ?? "";
  const hash = groups.hash ?? "";

  let list: LinePrefix["list"] = null;
  if (ul) {
    list = task
      ? {
          kind: "task",
          marker: `${ul}${groups.ulGap ?? " "}${task}`,
          gap: groups.taskGap ?? "",
        }
      : { kind: "ul", marker: ul, gap: groups.ulGap ?? " " };
  } else if (ol) {
    list = { kind: "ol", marker: ol, gap: groups.olGap ?? " " };
  }

  const heading = hash
    ? { level: hash.length as 1 | 2 | 3 | 4 | 5 | 6, gap: groups.hashGap ?? "" }
    : null;

  return {
    indent,
    quote,
    list,
    heading,
    end:
      indent.length +
      quote.length +
      (list ? list.marker.length + list.gap.length : 0) +
      (heading ? heading.level + heading.gap.length : 0),
  };
}

/** Renders the prefix back to source text. */
export function renderLinePrefix(prefix: LinePrefix): string {
  const list = prefix.list ? `${prefix.list.marker}${prefix.list.gap || " "}` : "";
  const heading = prefix.heading ? `${"#".repeat(prefix.heading.level)} ` : "";
  return `${prefix.indent}${prefix.quote}${list}${heading}`;
}

export function withoutHeading(prefix: LinePrefix): LinePrefix {
  return { ...prefix, heading: null };
}

export function withoutList(prefix: LinePrefix): LinePrefix {
  return { ...prefix, list: null };
}

export function withoutQuote(prefix: LinePrefix): LinePrefix {
  const quote = prefix.quote.startsWith(">")
    ? prefix.quote.slice(1).replace(/^[ \t]/, "")
    : prefix.quote;
  return { ...prefix, quote };
}

export function withHeading(prefix: LinePrefix, level: 1 | 2 | 3 | 4 | 5 | 6): LinePrefix {
  return { ...prefix, heading: { level, gap: " " } };
}

/**
 * Converts a list to another kind. Task lists are unordered variants, so a
 * bullet marker survives the round trip and "task list" never falls back to
 * prose.
 */
export function withList(
  prefix: LinePrefix,
  kind: "ul" | "ol" | "task",
  index: number,
): LinePrefix {
  if (kind === "ol") {
    return { ...prefix, list: { kind, marker: `${index}.`, gap: " " } };
  }
  const bullet = prefix.list?.marker.charAt(0) ?? "-";
  const safe = bullet === "-" || bullet === "*" || bullet === "+" ? bullet : "-";
  return {
    ...prefix,
    list:
      kind === "task"
        ? { kind, marker: `${safe} [ ]`, gap: " " }
        : { kind: "ul", marker: safe, gap: " " },
  };
}

export function isSetextUnderline(text: string): 1 | 2 | null {
  const trimmed = text.trim();
  if (/^=+$/.test(trimmed)) return 1;
  if (/^-+$/.test(trimmed)) return 2;
  return null;
}

function quoteDepth(quote: string): number {
  return quote.replace(/[^>]/g, "").length;
}

/**
 * Returns the level and content offset of an underline line when that line can
 * underline `source`. The line must stay in the same quote depth and must not
 * start a new list item; its own quote/indent prefix is skipped.
 */
function underlineAt(
  source: ParsedLinePrefix,
  sourceContent: string,
  underlineText: string,
): { level: 1 | 2; start: number } | null {
  if (source.heading || sourceContent.trim() === "") return null;
  const underline = parseLinePrefix(underlineText);
  if (quoteDepth(underline.quote) !== quoteDepth(source.quote) || underline.heading) return null;
  // `-`/`--` parse as an empty bullet marker; CommonMark still reads them as
  // Setext underlines. Real list markers always have a gap or content.
  const rest = underlineText.slice(underline.end);
  const bareDash =
    underline.list?.kind === "ul" &&
    underline.list.marker === "-" &&
    underline.list.gap === "" &&
    rest.trim() === "";
  if (underline.list && !bareDash) return null;
  const gap = /^[ \t]*/.exec(rest)?.[0].length ?? 0;
  const start = bareDash ? underline.end - underline.list!.marker.length : underline.end + gap;
  // The underline may sit up to three columns deeper than the heading text
  // starts; beyond that Markdown reads it as a paragraph continuation.
  if (start < source.end || start - source.end > 3) return null;
  const level = isSetextUnderline(underlineText.slice(start));
  return level === null ? null : { level, start };
}

/**
 * Detects a Setext underline directly below `lineNumber`. Pure prefix lines,
 * empty lines and ATX headings are not Setext candidates.
 *
 * The underline has to belong to the same block, so `- item\n---` and
 * `> quote\n---` stay thematic breaks while `> Title\n> ---` is a heading.
 * An existing header mark is not paragraph text and cannot carry its own
 * underline either.
 */
export function detectSetext(
  doc: Text,
  lineNumber: number,
  textAfterPrefix: string,
  hasAtxHeading: boolean,
): { level: 1 | 2; from: number; to: number } | null {
  if (hasAtxHeading || textAfterPrefix.trim() === "" || lineNumber >= doc.lines) {
    return null;
  }
  const currentPrefix = parseLinePrefix(doc.line(lineNumber).text);
  if (lineNumber > 1) {
    const previous = doc.line(lineNumber - 1);
    const previousPrefix = parseLinePrefix(previous.text);
    if (
      underlineAt(
        previousPrefix,
        previous.text.slice(previousPrefix.end),
        doc.line(lineNumber).text,
      ) !== null
    ) {
      return null;
    }
  }

  const next = doc.line(lineNumber + 1);
  const underline = underlineAt(currentPrefix, textAfterPrefix, next.text);
  if (underline === null) return null;
  return { level: underline.level, from: next.from, to: next.to };
}
