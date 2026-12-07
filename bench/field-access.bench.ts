import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { describe, it } from "vitest";

import { createEditorState } from "../packages/editor-core/src/index";
import { codeBlockPreview } from "../packages/editor-core/src/live-preview/code-blocks";
import { tableBlockPreview } from "../packages/editor-core/src/live-preview/table-blocks";
import { readFrontMatter } from "../packages/editor-core/src/live-preview/frontmatter";
import { timeSync, writeRaw } from "./lib/report";

describe("field first access cost", () => {
  it("phase timings", () => {
    const text = Array.from({ length: 25_000 }, (_, i) => `para ${i} xxxxxxxxxxx`)
      .join("\n")
      .slice(0, 1_048_576);
    const state = createEditorState({ doc: text });
    const pos = Math.floor(text.length / 2);
    const t = {
      lineAt: timeSync(() => state.doc.lineAt(pos)),
      code: timeSync(() => state.field(codeBlockPreview, false)),
      table: timeSync(() => state.field(tableBlockPreview, false)),
      front: timeSync(() => readFrontMatter(state.doc)),
      ensure: timeSync(() => ensureSyntaxTree(state, pos, 8)),
      tree: timeSync(() => syntaxTree(state)),
      resolve: timeSync(() => syntaxTree(state).resolveInner(pos, 1)),
    };
    writeRaw("zzreview-phases.json", t);
    console.log(JSON.stringify(t));
  }, 600_000);
});
