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

describe("applyFormatCommand inside a fence", () => {
  it("wraps the fenced line so the desktop gate can hide it, while codeBlock unwraps", () => {
    // The desktop menu/`when()` gate keeps inline commands off fenced text;
    // the algorithm itself still treats the line as prose.
    const doc = "```\nconst a = 1;\n```\n";
    const from = doc.indexOf("const");
    expect(apply(doc, from, from + 5, "bold")).toBe("```\n**const** a = 1;\n```\n");
    expect(apply(doc, 0, doc.length, "codeBlock")).toBe("const a = 1;\n");
  });
});

describe("applyFormatCommand clear", () => {
  it("delegates clear to applyClearFormat with identical output", () => {
    const doc = "> ## **bold** and `code`";
    const state = createEditorState({ doc, selection: { anchor: 0, head: doc.length } });
    const direct = applyClearFormat(state);
    const viaDispatcher = applyFormatCommand(state, "clear");
    expect(direct).not.toBeNull();
    expect(viaDispatcher).not.toBeNull();
    const directText = state.update(direct ?? {}).state.doc.toString();
    const dispatcherText = state.update(viaDispatcher ?? {}).state.doc.toString();
    expect(dispatcherText).toBe(directText);
    expect(dispatcherText).toBe("bold and code");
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
