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
    "(?:(?:(?<ul>[-*+])(?<ulGap>[ \\t]+)|(?<ol>\\d{1,9}[.)])(?<olGap>[ \\t]+))" +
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
  } else if (task) {
    list = { kind: "task", marker: task, gap: groups.taskGap ?? "" };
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

/**
 * Detects a Setext underline directly below `lineNumber`. Pure prefix lines,
 * empty lines and ATX headings are not Setext candidates.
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
  const next = doc.line(lineNumber + 1);
  const level = isSetextUnderline(next.text);
  return level ? { level, from: next.from, to: next.to } : null;
}
