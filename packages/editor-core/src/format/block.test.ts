import { EditorSelection, EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { applyBlockFormat, type BlockAction } from "./block";
import { createEditorState } from "../createEditor";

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
});

describe("quotes and list removal", () => {
  it("adds and removes one quote layer", () => {
    expect(run("- a", 0, 3, "quote")).toBe("> - a");
    expect(run("> > - a", 0, 7, "quote")).toBe("> - a");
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

  it("turns task items back into bullets, not prose", () => {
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
    expect(run("- [x] a", 0, 7, "taskList")).toBe("- a");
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
});
