import { EditorSelection, EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { applyBlockFormat, type BlockAction } from "./block";
import { createEditorState } from "../createEditor";
import { protectedLines } from "./protected";

function run(doc: string, from: number, to: number, action: BlockAction): string | null {
  const state = createEditorState({ doc, selection: { anchor: from, head: to } });
  const spec = applyBlockFormat(state, action);
  return spec ? state.update(spec).state.doc.toString() : null;
}

function runRanges(doc: string, ranges: [number, number][], action: BlockAction): string | null {
  const state = EditorState.create({
    doc,
    selection: EditorSelection.create(ranges.map(([from, to]) => EditorSelection.range(from, to))),
    extensions: [EditorState.allowMultipleSelections.of(true)],
  });
  const spec = applyBlockFormat(state, action);
  return spec ? state.update(spec).state.doc.toString() : null;
}

describe("paragraph and clear", () => {
  it("removes heading and list while keeping indent and quote", () => {
    expect(run("  > - ## title", 0, 14, "paragraph")).toBe("  > title");
  });

  it("treats a mixed-marker rule as a list item", () => {
    expect(run("foo\n- * * *", 4, 11, "noList")).toBe("foo\n* * *");
    expect(run("foo\n- ---", 0, 9, "heading2")).toBe("## foo\n- ---");
  });

  it("clear also drops quote levels", () => {
    expect(run("  > > - [ ] task", 0, 16, "clear")).toBe("  task");
  });

  it("clear keeps tab indentation", () => {
    expect(run("\t- a", 0, 4, "clear")).toBe("\ta");
  });

  it("returns null when nothing changes", () => {
    expect(run("plain", 0, 5, "paragraph")).toBeNull();
  });
});

describe("headings", () => {
  it("sets and toggles an ATX level", () => {
    expect(run("title", 0, 5, "heading2")).toBe("## title");
    expect(run("## title", 0, 8, "heading2")).toBe("title");
  });

  it("keeps list and quote prefixes", () => {
    expect(run("> - title", 0, 9, "heading3")).toBe("> - ### title");
  });

  it("converts Setext to ATX and removes the underline", () => {
    expect(run("Title\n---\n", 0, 10, "heading3")).toBe("### Title\n");
  });

  it("toggles a matching Setext heading off", () => {
    expect(run("Title\n===\n", 0, 10, "heading1")).toBe("Title\n");
  });

  it("sets every line to the pressed level while levels are mixed", () => {
    expect(run("# a\n## b", 0, 8, "heading2")).toBe("## a\n## b");
    expect(run("## a\n## b", 0, 8, "heading2")).toBe("a\nb");
  });

  it("ignores blank lines when deciding to toggle headings off", () => {
    expect(run("# a\n\n# b", 0, 8, "heading1")).toBe("a\n\nb");
    expect(run("# a\n\n## b", 0, 9, "heading2")).toBe("## a\n\n## b");
  });

  it("keeps a thematic break below a list item", () => {
    expect(run("- item\n---", 0, 6, "heading2")).toBe("- ## item\n---");
    expect(run("1. i\n---", 0, 4, "heading2")).toBe("1. ## i\n---");
  });

  it("keeps a thematic break below a quote", () => {
    expect(run("> quote\n---", 0, 7, "heading2")).toBe("> ## quote\n---");
  });

  it("detects a Setext underline inside a quote", () => {
    expect(run("> T\n> ---", 0, 9, "heading2")).toBe("> T\n");
    expect(run("> T\n> ===", 0, 9, "heading2")).toBe("> ## T\n");
  });

  it("clears a quoted Setext heading with its underline", () => {
    expect(run("> T\n> ---", 0, 9, "clear")).toBe("T\n");
  });

  it("leaves a real thematic break below the underline alone", () => {
    expect(run("A\n---\n---", 0, 9, "heading1")).toBe("# A\n---");
    expect(run("A\n===\n---", 0, 9, "heading2")).toBe("## A\n---");
    // An already-ATX line keeps its level; the break still stays a break.
    expect(run("# A\n\n---", 0, 8, "heading1")).toBe("A\n\n---");
  });

  it("treats a --- break after a paragraph as that paragraph's underline", () => {
    // Ambiguous in Markdown; the heading reading wins so a caret on the rule
    // does not silently act on the rule line only.
    expect(run("A\n---", 3, 3, "heading1")).toBe("# A\n");
    expect(run("A\n---", 3, 3, "paragraph")).toBe("A\n");
  });

  it("leaves fences, tables and front matter untouched", () => {
    expect(run("# A\n\n```\n# inner\n```\n", 0, 19, "heading2")).toBe(
      "## A\n\n```\n# inner\n```\n",
    );
    expect(run("---\ntitle: x\n---\n\n# A\n", 0, 22, "heading2")).toBe(
      "---\ntitle: x\n---\n\n## A\n",
    );
    expect(run("# A\n\n| h |\n| - |\n", 0, 16, "clear")).toBe("A\n\n| h |\n| - |\n");
  });

  it("ignores blank lines when deciding whether the whole selection is toggled off", () => {
    expect(run("> a\n\n> b", 0, 8, "quote")).toBe("a\n\nb");
    expect(run("- a\n\n- b", 0, 8, "bulletList")).toBe("a\n\nb");
    expect(run("- [ ] a\n\n- [ ] b", 0, 16, "taskList")).toBe("a\n\nb");
    expect(run("1. a\n\n2. b", 0, 11, "orderedList")).toBe("a\n\nb");
    expect(run("# a\n\n# b", 0, 8, "heading1")).toBe("a\n\nb");
    // The blank line must not gain an empty heading.
    expect(run("# a\n\n# b", 0, 8, "heading2")).toBe("## a\n\n## b");
    // A quoted blank line still counts as quoted.
    expect(run("> a\n> \n> b", 0, 10, "quote")).toBe("a\n\nb");
  });

  it("only treats a fence of the same character and length as closed", () => {
    expect(run("~~~\n```", 0, 7, "codeBlock")).toBe("```");
    expect(run("```\n~~~", 0, 7, "codeBlock")).toBe("~~~");
    expect(run("~~~\na\n```", 0, 9, "codeBlock")).toBe("a\n```");
    expect(run("````\na\n```", 0, 10, "codeBlock")).toBe("a\n```");
    expect(run("~~~\na\n~~~", 0, 9, "codeBlock")).toBe("a\n");
  });

  it("treats a caret on the underline as the heading above it", () => {
    expect(run("Title\n===", 6, 6, "heading1")).toBe("Title\n");
    expect(run("Title\n===", 6, 6, "bulletList")).toBe("- # Title\n");
    expect(run("Title\n===", 6, 6, "clear")).toBe("Title\n");
    expect(run("Title\n===", 6, 6, "heading2")).toBe("## Title\n");
  });

  it("toggles a Setext heading within a mixed selection", () => {
    expect(run("# a\nb\n---", 0, 9, "heading2")).toBe("## a\n## b\n");
  });
});

describe("quotes and list removal", () => {
  it("adds and removes one quote layer", () => {
    expect(run("- a", 0, 3, "quote")).toBe("> - a");
    expect(run("> > - a", 0, 7, "quote")).toBe("> - a");
  });

  it("adds a single layer only to the unquoted lines of a mixed selection", () => {
    expect(run("> a\nb", 0, 5, "quote")).toBe("> a\n> b");
    expect(run("> a\n> b", 0, 7, "quote")).toBe("a\nb");
  });

  it("preserves heading and quote for noList", () => {
    expect(run("> - # a", 0, 7, "noList")).toBe("> # a");
  });
});

describe("lists", () => {
  it("adds and cancels a bullet list", () => {
    expect(run("a", 0, 1, "bulletList")).toBe("- a");
    expect(run("- a", 0, 3, "bulletList")).toBe("a");
  });

  it("turns task items back into bullets when bullet is asked for", () => {
    expect(run("- [ ] a", 0, 7, "bulletList")).toBe("- a");
  });

  it("numbers ordered lines and resets on blank lines", () => {
    expect(run("a\nb\n\nc", 0, 6, "orderedList")).toBe("1. a\n2. b\n\n1. c");
  });

  it("cancels an ordered list", () => {
    expect(run("1. a\n2. b", 0, 10, "orderedList")).toBe("a\nb");
  });

  it("adds and cancels task items", () => {
    expect(run("- a", 0, 3, "taskList")).toBe("- [ ] a");
    expect(run("- [x] a", 0, 7, "taskList")).toBe("a");
  });

  it("keeps separate caret lines and prefixes", () => {
    expect(
      runRanges(
        "a\nb\nc",
        [
          [0, 1],
          [4, 5],
        ],
        "bulletList",
      ),
    ).toBe("- a\nb\n- c");
  });
});

describe("thematic breaks", () => {
  it("leaves spaced and unspaced breaks untouched by inline-ish block actions", () => {
    for (const doc of ["* * *", "- - -", "_ _ _", "***", "---"]) {
      for (const action of [
        "heading1",
        "paragraph",
        "clear",
        "bulletList",
        "orderedList",
        "noList",
      ] as const) {
        expect(run(doc, 0, doc.length, action)).toBeNull();
      }
    }
  });

  it("treats two dashes as a Setext underline but keeps a lone dash a list", () => {
    expect(run("Title\n--", 0, 8, "heading1")).toBe("# Title\n");
    expect(run("Title\n-", 0, 7, "heading1")).toBe("# Title\n- ");
  });

  it("still formats a real list item and a break below a heading", () => {
    expect(run("- item", 0, 6, "heading1")).toBe("- # item");
    expect(run("A\n---\n---", 0, 9, "heading1")).toBe("# A\n---");
    expect(run("A\n* * *", 0, 7, "heading1")).toBe("# A\n* * *");
  });
});

describe("tables beyond the initial parse slice", () => {
  it("does not prefix table rows when the field only described the first KB", () => {
    const table = "| a | b |\n| --- | --- |\n| c | d |\n\n";
    const doc = table.repeat(200);
    const state = createEditorState({ doc, selection: { anchor: 0, head: doc.length } });
    const spec = applyBlockFormat(state, "heading2");
    // Every selected line is a table row, so heading is a no-op.
    const lines = (spec ? state.update(spec).state.doc.toString() : doc).split("\n");
    expect(lines.every((line) => line === "" || line.startsWith("|"))).toBe(true);
    expect(lines.filter((line) => line.startsWith("## |")).length).toBe(0);
  });
});

describe("six-digit selections", () => {
  it("does not overflow the stack when pushing 150k changes", () => {
    const doc = `| a | b |\n| - | - |\n\n${Array.from(
      { length: 150_000 },
      (_, index) => `paragraph ${index}`,
    ).join("\n")}`;
    const state = createEditorState({ doc, selection: { anchor: 0, head: doc.length } });
    const spec = applyBlockFormat(state, "heading2");
    expect(spec).not.toBeNull();
    const lines = state.update(spec!).state.doc.toString().split("\n");
    expect(lines.slice(0, 3)).toEqual(["| a | b |", "| - | - |", ""]);
    expect(lines[3]).toBe("## paragraph 0");
    expect(lines.at(-1)).toBe("## paragraph 149999");
  }, 120_000);
});

describe("code blocks", () => {
  it("wraps every selected line in a fence", () => {
    expect(run("a\nb", 0, 3, "codeBlock")).toBe("```\na\nb\n```");
  });

  it("uses tildes when the content starts with backticks", () => {
    expect(run("a\n```js", 0, 7, "codeBlock")).toBe("~~~\na\n```js\n~~~");
  });

  it("grows the fence beyond the longest run", () => {
    expect(run("a```b", 0, 5, "codeBlock")).toBe("````\na```b\n````");
  });

  it("copies the first-line indent to every line", () => {
    expect(run("  a\n  b", 0, 7, "codeBlock")).toBe("  ```\n  a\n  b\n  ```");
  });

  it("removes the fence when the lines are already inside it", () => {
    expect(run("```\na\n```", 4, 5, "codeBlock")).toBe("a\n");
  });

  it("removes a fence for a selection covering the whole block", () => {
    expect(run("```js\na\n```", 0, 11, "codeBlock")).toBe("a\n");
  });

  it("removes a fence selected together with surrounding blank lines", () => {
    expect(run("```\na\n```\n\n", 0, 11, "codeBlock")).toBe("a\n\n");
    expect(run("\n```\na\n```", 0, 10, "codeBlock")).toBe("\na\n");
    expect(run("\n```\na\n```\n\n\n", 0, 13, "codeBlock")).toBe("\na\n\n\n");
  });

  it("protects quoted, indented and list fences only up to the closer", () => {
    for (const doc of [
      "> ```\n> code\n> ```\n\nafter",
      "  ```\n  a\n  ```\n\nafter",
      "- ```\n  a\n  ```\n\nafter",
      "> $$\n> x\n> $$\n\nafter",
    ]) {
      const state = createEditorState({ doc });
      expect([...protectedLines(state, 1, state.doc.lines)].sort((a, b) => a - b)).toEqual([
        1, 2, 3,
      ]);
    }
  });

  it("protects HTML block interiors and table lazy continuations", () => {
    const html = "<div>\na\nb\nc\nd\ne\nf\n</div>\n\ntail\n";
    const htmlState = createEditorState({ doc: html });
    const htmlLine = htmlState.doc.line(4);
    expect([...protectedLines(htmlState, 4, 4)]).toContain(4);
    expect(run(html, htmlLine.from, htmlLine.to, "heading2")).toBeNull();

    const long = `<div>\n${Array.from({ length: 150 }, (_, index) => `row ${index}`).join(
      "\n",
    )}\n</div>\n`;
    const longState = createEditorState({ doc: long });
    expect([...protectedLines(longState, 100, 100)]).toContain(100);

    const table = "| a |\n| - |\nplain\n";
    const tableState = createEditorState({ doc: table });
    const tail = tableState.doc.line(3);
    expect([...protectedLines(tableState, 3, 3)]).toContain(3);
    expect(run(table, tail.from, tail.to, "heading2")).toBeNull();
  });

  it("recognizes quoted fences indented after the marker", () => {
    const loose = ">   ```\n> x\n>   ```\n";
    const looseState = createEditorState({
      doc: loose,
      selection: { anchor: 0, head: loose.length },
    });
    expect([...protectedLines(looseState, 1, looseState.doc.lines)].sort((a, b) => a - b)).toEqual([
      1, 2, 3,
    ]);
    expect(applyBlockFormat(looseState, "heading2")).toBeNull();
    const doc = "> para\n>   ```\n>   x\n>   ```\n\ntail\n";
    const state = createEditorState({ doc, selection: { anchor: 0, head: doc.length } });
    expect([...protectedLines(state, 1, state.doc.lines)].sort((a, b) => a - b)).toEqual([2, 3, 4]);
    const spec = applyBlockFormat(state, "heading2");
    expect(state.update(spec!).state.doc.toString()).toBe(
      "> ## para\n>   ```\n>   x\n>   ```\n\n## tail\n",
    );
  });

  it("treats four-space and tab fences in a list as fences", () => {
    for (const doc of [
      "1. item\n    ```js\n    code\n    ```\n",
      "- item\n\t```js\n\tcode\n\t```\n",
      "1. item\n\n    ```js\n    code\n    ```\n",
      "1. item\n  cont\n    ```js\n    code\n    ```\n",
      "1. item\n" +
        Array.from({ length: 1_100 }, (_, index) => `  continuation ${index}`).join("\n") +
        "\n    ```\n    x\n    ```\n",
    ]) {
      const state = createEditorState({ doc });
      expect([...protectedLines(state, 1, state.doc.lines)].sort((a, b) => a - b)).not.toContain(1);
      const spec = applyBlockFormat(state, "heading2");
      const lines = state.update(spec!).state.doc.toString().split("\n");
      expect(lines.slice(1, 4)).toEqual(doc.split("\n").slice(1, 4));
    }
  });

  it("does not treat headings, inline code or indented code as fence openers", () => {
    for (const doc of ["# ```js\n\n## A\n", "- ```a``` b\n\n## A\n", "```a``` b\n\n## A\n"]) {
      const state = createEditorState({ doc });
      expect([...protectedLines(state, 1, state.doc.lines)]).toEqual([]);
    }
    const indented = "    ```\n    code\n\n## A\n";
    const state = createEditorState({ doc: indented });
    expect([...protectedLines(state, 1, state.doc.lines)].sort((a, b) => a - b)).toEqual([1, 2]);
    expect(run(indented, indented.length - 1, indented.length - 1, "heading2")).toBe(
      "    ```\n    code\n\nA\n",
    );
  });

  it("does not treat a fence after an outdented paragraph as list content", () => {
    const doc = "- item\n\n para\n    ```\n    x\n    ```\n";
    const state = createEditorState({ doc });
    const line = state.doc.line(4);
    expect([...protectedLines(state, 4, 4)]).toEqual([]);
    expect(run(doc, line.from, line.to, "heading2")).toBe(
      "- item\n\n para\n    ## ```\n    x\n    ```\n",
    );
  });

  it("keeps lazy continuations before a blank inside the list", () => {
    for (const doc of [
      "1. item\n  lazy\n\n    ```\n    code\n    ```\n",
      "- item\ncode\n\n    ```\n    code\n    ```\n",
    ]) {
      const state = createEditorState({ doc, selection: { anchor: 0, head: doc.length } });
      expect([...protectedLines(state, 4, 6)].sort((a, b) => a - b)).toEqual([4, 5, 6]);
      const fence = doc.split("\n").slice(3, 6);
      expect(
        state
          .update(applyBlockFormat(state, "heading2")!)
          .state.doc.toString()
          .split("\n")
          .slice(3, 6),
      ).toEqual(fence);
    }
  });

  it("removes a fence opened behind a list marker", () => {
    expect(run("- item\n- ```\n  code\n  ```", 0, 24, "codeBlock")).toBe("- item\n  code\n");
  });

  it("removes quoted, indented and longer fences", () => {
    expect(run("> ```\n> # code\n> ```\n\nbody", 0, 20, "codeBlock")).toBe("> # code\n\nbody");
    expect(run("> ```\n> a\n>   ```", 0, 19, "codeBlock")).toBe("> a\n");
    expect(run("  ```\n  a\n  ```", 0, 13, "codeBlock")).toBe("  a\n");
    expect(run("````\nx ``` y\n````", 0, 15, "codeBlock")).toBe("x ``` y\n");
  });

  it("wraps when the selection continues past the fence", () => {
    const two = "```js\na\n```\n\n```text\nb\n```";
    expect(run(two, 0, two.length, "codeBlock")).toBe(`~~~\n${two}\n~~~`);
    const table = "| a |\n| - |\n\n```js\nx\n```";
    expect(run(table, 0, table.length, "codeBlock")).toBe(`~~~\n${table}\n~~~`);
  });

  it("accepts a deeper quote as implicit closer but not a four-space line", () => {
    const doc = "```\na\n> ```";
    expect(run(doc, 0, doc.length, "codeBlock")).toBe("a\n");
    const withTail = "```\na\n> ```\n\ntail";
    expect(run(withTail, 0, withTail.length, "codeBlock")).toBe("a\n\ntail");
    const indented = "```\na\n    ```";
    expect(run(indented, 0, indented.length, "codeBlock")).toBe("a\n    ```");
    const tabbed = "```\na\n\t```";
    expect(run(tabbed, 0, tabbed.length, "codeBlock")).toBe("a\n\t```");
    const three = "```\na\n   ```";
    expect(run(three, 0, three.length, "codeBlock")).toBe("a\n");
    const tabContent = "```\na\n\t```\nb\n```\ntail\n";
    const tabState = createEditorState({ doc: tabContent });
    expect([...protectedLines(tabState, 4, 4)]).toContain(4);
    const tail = tabState.doc.line(6);
    expect(run(tabContent, tail.from, tail.to, "heading2")).toBe(
      "```\na\n\t```\nb\n```\n## tail\n",
    );
  });

  it("removes quoted list fences and stops at an implicit list end", () => {
    const quoted = "> - item\n> - ```\n>   code\n>   ```";
    expect(run(quoted, 0, quoted.length, "codeBlock")).toBe("> - item\n>   code\n");
    const implicit = "- item\n\n\n    ```\n    code\n\n## A\n";
    expect(run(implicit, 0, implicit.length, "codeBlock")).toBe("- item\n\n\n    code\n\n## A\n");
  });

  it("keeps the content of an unclosed fence", () => {
    expect(run("```\nconst a = 1;", 0, 17, "codeBlock")).toBe("const a = 1;");
    expect(run("```\nconst a = 1;\n", 0, 18, "codeBlock")).toBe("const a = 1;\n");
    expect(run("# T\n\n```\nconst a = 1;", 5, 22, "codeBlock")).toBe("# T\n\nconst a = 1;");
  });
});
