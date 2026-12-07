import { EditorSelection, EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { createEditorState } from "../createEditor";
import { detectFormatContext, readFormatState } from "./context";

function stateFor(doc: string, selection?: { anchor: number; head: number }) {
  return createEditorState({ doc, ...(selection ? { selection } : {}) });
}

function multiStateFor(doc: string, heads: readonly number[], mainIndex: number) {
  return createEditorState({
    doc,
    extraExtensions: [EditorState.allowMultipleSelections.of(true)],
  }).update({
    selection: EditorSelection.create(
      heads.map((head) => EditorSelection.cursor(head)),
      mainIndex,
    ),
  }).state;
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

  it("does not extend the table region to an adjacent paragraph", () => {
    const before = "para\n| a | b |\n| --- | --- |\n| c | d |\n";
    expect(region(before, "para")).toBe("prose");
    expect(region(before, "| a")).toBe("table");
    const after = "| a |\n| --- |\n| b |\n\nafter\n";
    expect(region(after, "after")).toBe("prose");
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

  it("prefers the link at the main selection over an earlier one", () => {
    const doc = "[a](https://a.test) [b](https://b.test)";
    const state = createEditorState({
      doc,
      extraExtensions: [EditorState.allowMultipleSelections.of(true)],
    }).update({
      selection: EditorSelection.create(
        [EditorSelection.range(1, 1), EditorSelection.range(21, 21)],
        1,
      ),
    }).state;
    expect(readFormatState(state).link?.href).toBe("https://b.test");
  });

  it("excludes a trailing line that the selection only touches at its start", () => {
    expect(readFormatState(stateFor("# a\nb", { anchor: 0, head: 4 })).heading).toBe(1);
    expect(readFormatState(stateFor("# a\nb", { anchor: 0, head: 5 })).heading).toBe("mixed");
  });

  it("ignores blank lines when merging heading state", () => {
    expect(readFormatState(stateFor("## a\n\n## b", { anchor: 0, head: 8 })).heading).toBe(2);
    expect(readFormatState(stateFor("## a\n\n### b", { anchor: 0, head: 9 })).heading).toBe(
      "mixed",
    );
  });

  it("reports mixed when an inline mark covers only one end of the selection", () => {
    expect(readFormatState(stateFor("A\n**b**", { anchor: 0, head: 4 })).inline.bold).toBe("mixed");
    expect(readFormatState(stateFor("**a**", { anchor: 0, head: 5 })).inline.bold).toBe("on");
    expect(readFormatState(stateFor("**a**", { anchor: 2, head: 5 })).inline.bold).toBe("on");
    expect(readFormatState(multiStateFor("**a**\nplain", [2, 9], 0)).inline.bold).toBe("mixed");
  });

  it("ignores protected lines when merging block state", () => {
    const doc = "# A\n\n```\n# inner\n```\n";
    expect(readFormatState(stateFor(doc, { anchor: 0, head: doc.length }))).toMatchObject({
      heading: 1,
      list: "none",
      quote: false,
    });
  });

  it("ignores quoted blank lines for heading and list state", () => {
    expect(readFormatState(stateFor("> # a\n> \n> # b", { anchor: 0, head: 12 }))).toMatchObject({
      heading: 1,
      list: "none",
      quote: true,
    });
    expect(readFormatState(stateFor("> - a\n> \n> - b", { anchor: 0, head: 12 }))).toMatchObject({
      heading: 0,
      list: "ul",
      quote: true,
    });
  });

  it("reads the heading when the caret sits on the underline", () => {
    expect(readFormatState(stateFor("Title\n===", { anchor: 6, head: 6 })).heading).toBe(1);
    expect(readFormatState(stateFor("> T\n> ---", { anchor: 6, head: 6 })).heading).toBe(2);
  });

  it("does not read the underline line as a second block state", () => {
    expect(readFormatState(stateFor("T\n---\n", { anchor: 0, head: 6 })).heading).toBe(2);
    expect(readFormatState(stateFor("- a\n  ---\n", { anchor: 0, head: 9 })).list).toBe("ul");
  });

  it("flags code blocks", () => {
    const doc = "```\nx\n```\n";
    expect(readFormatState(stateFor(doc, { anchor: 5, head: 5 })).inCodeBlock).toBe(true);
    expect(readFormatState(stateFor("x\n", { anchor: 1, head: 1 })).inCodeBlock).toBe(false);
  });

  it("reuses the per-range region without changing code-block or link results", () => {
    const doc = "```\nalpha\n```\n\n[link](https://e.test) tail\n";
    const code = doc.indexOf("alpha");
    const codeEnd = code + 2;
    const link = doc.indexOf("link");
    const tail = doc.indexOf("tail");
    const cases: { heads: number[]; mainIndex: number }[] = [
      { heads: [code, codeEnd], mainIndex: 0 },
      { heads: [code, tail], mainIndex: 1 },
      { heads: [link, code], mainIndex: 1 },
      { heads: [code, link], mainIndex: 1 },
      { heads: [link, code, tail], mainIndex: 2 },
    ];

    for (const { heads, mainIndex } of cases) {
      const state = multiStateFor(doc, heads, mainIndex);
      const contexts = state.selection.ranges.map((range) =>
        detectFormatContext(state, Math.max(0, Math.min(range.head, state.doc.length)), -1),
      );
      const expectedLink =
        contexts[mainIndex]?.link ?? contexts.find((context) => context.link)?.link ?? null;
      const result = readFormatState(state);
      expect(result.inCodeBlock).toBe(contexts.every((context) => context.region === "codeBlock"));
      expect(result.link).toEqual(expectedLink);
    }

    expect(readFormatState(multiStateFor(doc, [code, codeEnd], 0)).inCodeBlock).toBe(true);
    const mixed = readFormatState(multiStateFor(doc, [link, code], 1));
    expect(mixed.inCodeBlock).toBe(false);
    expect(mixed.link?.href).toBe("https://e.test");
  });
});

describe("short Setext underlines", () => {
  it("reads two dashes as a level-2 heading and a lone dash as a list", () => {
    const underlined = stateFor("Title\n--", { anchor: 8, head: 8 });
    expect(readFormatState(underlined).heading).toBe(2);
    const lone = stateFor("Title\n-", { anchor: 7, head: 7 });
    expect(readFormatState(lone).heading).toBe(0);
  });
});
