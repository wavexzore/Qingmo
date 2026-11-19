import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import {
  detectSetext,
  parseLinePrefix,
  renderLinePrefix,
  withHeading,
  withList,
  withoutHeading,
  withoutList,
  withoutQuote,
} from "./prefix";

function doc(text: string) {
  return EditorState.create({ doc: text }).doc;
}

describe("parseLinePrefix", () => {
  it("splits indentation, quote, list and heading layers", () => {
    const prefix = parseLinePrefix("  > - [x] ### title");
    expect(prefix.indent).toBe("  ");
    expect(prefix.quote).toBe("> ");
    expect(prefix.list).toEqual({ kind: "task", marker: "- [x]", gap: " " });
    expect(prefix.heading).toEqual({ level: 3, gap: " " });
    expect("  > - [x] ### title".slice(prefix.end)).toBe("title");
  });

  it("parses ordered lists and multi-level quotes", () => {
    const prefix = parseLinePrefix("> > 12) item");
    expect(prefix.quote).toBe("> > ");
    expect(prefix.list).toEqual({ kind: "ol", marker: "12)", gap: " " });
    expect(prefix.end).toBe("> > 12) ".length);
  });

  it("requires a space after list and heading markers", () => {
    expect(parseLinePrefix("#hashtag").heading).toBeNull();
    expect(parseLinePrefix("-item").list).toBeNull();
    expect(parseLinePrefix("####### seven").heading).toBeNull();
  });

  it("keeps tabs in indentation", () => {
    expect(parseLinePrefix("\t- item")).toMatchObject({ indent: "\t" });
  });
});

describe("prefix rendering helpers", () => {
  it("round-trips a parsed prefix", () => {
    const text = "  > 3. text";
    expect(renderLinePrefix(parseLinePrefix(text))).toBe("  > 3. ");
  });

  it("changes layers without touching the others", () => {
    const prefix = parseLinePrefix("  > - item");
    expect(renderLinePrefix(withHeading(withoutList(prefix), 2))).toBe("  > ## ");
    expect(renderLinePrefix(withoutHeading(withList(prefix, "task", 1)))).toBe("  > - [ ] ");
    expect(renderLinePrefix(withoutQuote(parseLinePrefix("> > - x")))).toBe("> - ");
  });

  it("preserves the bullet when converting between list kinds", () => {
    expect(withList(parseLinePrefix("* a"), "task", 1).list).toEqual({
      kind: "task",
      marker: "* [ ]",
      gap: " ",
    });
    expect(withList(parseLinePrefix("* a"), "ol", 3).list?.marker).toBe("3.");
  });
});

describe("detectSetext", () => {
  it("detects both underline levels", () => {
    const state = doc("Title\n===\n\nOther\n---\n");
    expect(detectSetext(state, 1, "Title", false)).toMatchObject({ level: 1 });
    expect(detectSetext(state, 4, "Other", false)).toMatchObject({ level: 2 });
  });

  it("ignores empty lines, ATX headings and the last line", () => {
    const state = doc("# Heading\n---\n");
    expect(detectSetext(state, 1, "Heading", true)).toBeNull();
    expect(detectSetext(state, 2, "", false)).toBeNull();
    expect(detectSetext(doc("Only\n"), 1, "Only", false)).toBeNull();
  });

  it("only accepts pure underline characters", () => {
    const state = doc("Title\n- - -\n");
    expect(detectSetext(state, 1, "Title", false)).toBeNull();
  });
});
