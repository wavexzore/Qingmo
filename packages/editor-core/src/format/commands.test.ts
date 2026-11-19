import { describe, expect, it } from "vitest";

import { createEditorState } from "../createEditor";
import { isolateHistory } from "@codemirror/commands";
import { applyClearFormat, applyFormatCommand } from "./commands";

function apply(
  doc: string,
  from: number,
  to: number,
  command: Parameters<typeof applyFormatCommand>[1],
) {
  const state = createEditorState({ doc, selection: { anchor: from, head: to } });
  const spec = applyFormatCommand(state, command);
  return spec ? state.update(spec).state.doc.toString() : null;
}

describe("applyFormatCommand", () => {
  it("routes inline, link and block commands", () => {
    expect(apply("word", 0, 4, "bold")).toBe("**word**");
    expect(apply("word", 0, 4, "link")).toBe("[word](url)");
    expect(apply("word", 0, 4, "heading2")).toBe("## word");
  });
});

describe("applyClearFormat", () => {
  it("clears block prefixes and inline marks in one transaction", () => {
    const state = createEditorState({
      doc: "  > - ## **bold** and `code`",
      selection: { anchor: 0, head: 28 },
    });
    const spec = applyClearFormat(state);
    expect(spec).not.toBeNull();
    const tr = state.update(spec ?? {});
    expect(tr.state.doc.toString()).toBe("  bold and code");
    expect(tr.annotation(isolateHistory)).toBe("full");
    expect(tr.isUserEvent("input.format")).toBe(true);
  });

  it("returns null when there is nothing to clear", () => {
    const state = createEditorState({ doc: "plain", selection: { anchor: 0, head: 5 } });
    expect(applyClearFormat(state)).toBeNull();
  });
});
