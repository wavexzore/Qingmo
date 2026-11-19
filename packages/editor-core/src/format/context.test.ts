import { describe, expect, it } from "vitest";

import { createEditorState } from "../createEditor";
import { detectFormatContext, readFormatState } from "./context";

function stateFor(doc: string, selection?: { anchor: number; head: number }) {
  return createEditorState({ doc, ...(selection ? { selection } : {}) });
}

function region(doc: string, needle: string, assoc: -1 | 1 = -1) {
  const state = stateFor(doc);
  return detectFormatContext(state, doc.indexOf(needle), assoc).region;
}

describe("detectFormatContext", () => {
  it("returns prose for ordinary text", () => {
    expect(region("plain words\n", "words")).toBe("prose");
  });

  it("recognizes links and exposes every range", () => {
    const doc = 'see [label](https://example.com "t")\n';
    const state = stateFor(doc);
    const context = detectFormatContext(state, doc.indexOf("label"));
    expect(context.region).toBe("link");
    expect(context.link).toMatchObject({
      href: "https://example.com",
      textFrom: doc.indexOf("label"),
      textTo: doc.indexOf("label") + "label".length,
    });
    expect(doc.slice(context.link?.hrefFrom, context.link?.hrefTo)).toBe("https://example.com");
  });

  it("recognizes inline code and inline math", () => {
    expect(region("a `code` b\n", "code")).toBe("inlineCode");
    expect(region("a $x + y$ b\n", "x")).toBe("inlineMath");
  });

  it("recognizes fenced code blocks and HTML blocks", () => {
    expect(region("```ts\nconst a = 1\n```\n", "const")).toBe("codeBlock");
    expect(region("<div>hello</div>\n", "hello")).toBe("html");
  });

  it("recognizes tables including separator and empty cells", () => {
    const doc = "| a | b |\n| --- | --- |\n|  | c |\n";
    expect(region(doc, "| ---")).toBe("table");
    expect(region(doc, "|  |")).toBe("table");
  });

  it("keeps table links in the table region", () => {
    const doc = "| a |\n| --- |\n| [x](https://e.test) |\n";
    expect(region(doc, "[x]")).toBe("table");
  });

  it("recognizes frontmatter and math fences in live preview", () => {
    expect(region("---\ntitle: x\n---\nbody\n", "title")).toBe("frontmatter");
    expect(region("before\n$$\nx = 1\n$$\nafter\n", "x = 1")).toBe("mathBlock");
  });

  it("ignores $$ inside a fenced code block", () => {
    expect(region("```\n$$\n```\n", "$$")).toBe("codeBlock");
  });

  it("recognizes mermaid and the other widget blocks", () => {
    expect(region("```mermaid\ngraph TD\n```\n", "graph")).toBe("widget");
    expect(region("[TOC]\n\n# a\n", "[TOC]")).toBe("widget");
    expect(region("<details><summary>s</summary>\nbody\n</details>\n", "body")).toBe("widget");
    expect(region("<!--\n note \n-->\n", "note")).toBe("widget");
  });

  it("keeps widget detection with assoc=1 at the left half", () => {
    const doc = "[TOC]\n\n# a\n";
    expect(detectFormatContext(stateFor(doc), 0, 1).region).toBe("widget");
  });
});

describe("readFormatState", () => {
  it("allows inline marks for an empty selection and empty document", () => {
    expect(readFormatState(stateFor("")).inlineAvailable).toBe(true);
    expect(readFormatState(stateFor("text\n", { anchor: 2, head: 2 })).inlineAvailable).toBe(true);
  });

  it("rejects a non-empty whitespace-only selection", () => {
    const state = stateFor("ab   cd\n", { anchor: 2, head: 5 });
    expect(readFormatState(state).inlineAvailable).toBe(false);
  });

  it("accepts a selection that only contains block prefixes as non-empty", () => {
    const state = stateFor("- item\n", { anchor: 0, head: 2 });
    expect(readFormatState(state).inlineAvailable).toBe(false);
    const text = stateFor("- item\n", { anchor: 2, head: 6 });
    expect(readFormatState(text).inlineAvailable).toBe(true);
  });

  it("reads marks under the caret", () => {
    const state = stateFor("a **b** c\n", { anchor: 4, head: 4 });
    const result = readFormatState(state);
    expect(result.inline.bold).toBe("on");
    expect(result.inline.italic).toBe("off");
  });

  it("reports every enclosing mark of a nested run", () => {
    const state = stateFor("***b***\n", { anchor: 5, head: 5 });
    const result = readFormatState(state);
    expect(result.inline.bold).toBe("on");
    expect(result.inline.italic).toBe("on");
  });

  it("merges different lines to mixed", () => {
    const state = stateFor("# a\n- b\n", { anchor: 0, head: 7 });
    const result = readFormatState(state);
    expect(result.heading).toBe("mixed");
    expect(result.list).toBe("mixed");
  });

  it("reads heading, list and quote state", () => {
    expect(readFormatState(stateFor("## title\n", { anchor: 4, head: 4 })).heading).toBe(2);
    expect(readFormatState(stateFor("> - [ ] task\n", { anchor: 4, head: 4 }))).toMatchObject({
      quote: true,
      list: "task",
    });
  });

  it("exposes the link under the caret", () => {
    const doc = "[label](https://e.test)\n";
    const result = readFormatState(stateFor(doc, { anchor: 2, head: 2 }));
    expect(result.link?.href).toBe("https://e.test");
  });

  it("flags code blocks", () => {
    const doc = "```\nx\n```\n";
    expect(readFormatState(stateFor(doc, { anchor: 5, head: 5 })).inCodeBlock).toBe(true);
    expect(readFormatState(stateFor("x\n", { anchor: 1, head: 1 })).inCodeBlock).toBe(false);
  });
});
