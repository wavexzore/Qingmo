import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { EditorSelection } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { applyInlineFormat, createEditorState } from "../packages/editor-core/src/index";

describe("cold vs warm large document", () => {
  it("select-all bold", () => {
    const text = Array.from({ length: 40_000 }, (_, i) => `**bold ${i}** tail`).join("\n");
    const cold = createEditorState({ doc: text });
    const coldState = cold.update({ selection: EditorSelection.single(0, text.length) }).state;
    const coldSpec = applyInlineFormat(coldState, "bold");
    const coldDoc = coldSpec ? coldState.update(coldSpec).state.doc.toString() : text;

    let warmState = createEditorState({ doc: text });
    for (let round = 0; round < 40 && syntaxTree(warmState).length < text.length; round += 1) {
      ensureSyntaxTree(warmState, text.length, 1_000);
      warmState = warmState.update({}).state;
    }
    warmState = warmState.update({ selection: EditorSelection.single(0, text.length) }).state;
    const warmSpec = applyInlineFormat(warmState, "bold");
    const warmDoc = warmSpec ? warmState.update(warmSpec).state.doc.toString() : text;
    console.log(
      `coldTree=${syntaxTree(coldState).length}/${text.length} equal=${coldDoc === warmDoc} coldBold=${(coldDoc.match(/\*\*/g) ?? []).length} warmBold=${(warmDoc.match(/\*\*/g) ?? []).length}`,
    );
    expect(coldDoc).toBe(warmDoc);
  }, 300_000);
});
