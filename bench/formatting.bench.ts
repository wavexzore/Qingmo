import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { EditorSelection } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { applyInlineFormat, createEditorState } from "../packages/editor-core/src/index";
import { summarize, timeSync, writeRaw } from "./lib/report";

const ROUNDS = 5;

interface Shape {
  id: string;
  lines: number;
  build(index: number): string;
}

const SHAPES: readonly Shape[] = [
  {
    id: "plain-20k",
    lines: 20_000,
    build: (index) => `paragraph ${index} with a few plain words`,
  },
  {
    id: "markup-20k",
    lines: 20_000,
    build: (index) => `- a${index} **b** [c](d)`,
  },
  {
    id: "pipes-10k",
    lines: 10_000,
    build: (index) => `| **c${index}** | [d](e) |`,
  },
  {
    // Single-paragraph stress case: every line is a paragraph in one giant
    // block and none of the text carries a mark.
    id: "stress-plain-399k",
    lines: 399_000,
    build: (index) => `l${index} xx`,
  },
];

/**
 * Select-all bold measures the command's own work: node binning, segment
 * projection, mark lookup and change assembly. Cold and warm runs must agree.
 * `updateMs` is recorded separately because the change set (and history) cost
 * scales with the number of inserted runs. Values land in
 * `.raw/format-<shape>.json` and are summarized by `pnpm bench` (no gate, as
 * with the rest of the suite).
 */
describe("select-all formatting", () => {
  for (const shape of SHAPES) {
    it(
      shape.id,
      () => {
        const text = Array.from({ length: shape.lines }, (_, index) => shape.build(index)).join(
          "\n",
        );
        const makeState = () => {
          const state = createEditorState({ doc: text });
          return state.update({ selection: EditorSelection.single(0, text.length) }).state;
        };
        const apply = (state: ReturnType<typeof makeState>): string => {
          const spec = applyInlineFormat(state, "bold");
          return spec ? state.update(spec).state.doc.toString() : text;
        };

        const cold = makeState();
        const coldMs = timeSync(() => applyInlineFormat(cold, "bold"));
        const coldDoc = apply(cold);

        let warm = makeState();
        for (let round = 0; round < 40 && syntaxTree(warm).length < text.length; round += 1) {
          ensureSyntaxTree(warm, text.length, 1_000);
          warm = warm.update({}).state;
        }
        for (let round = 0; round < 2; round += 1) applyInlineFormat(warm, "bold");

        const samples: number[] = [];
        for (let round = 0; round < ROUNDS; round += 1) {
          samples.push(timeSync(() => applyInlineFormat(warm, "bold")));
        }
        expect(apply(warm)).toBe(coldDoc);

        const spec = applyInlineFormat(warm, "bold");
        const updateMs = timeSync(() => {
          if (spec) warm.update(spec);
        });
        const summary = summarize(samples);
        writeRaw(`format-${shape.id}.json`, {
          lines: shape.lines,
          units: text.length,
          coldMs,
          updateMs,
          summary,
        });
        console.log(
          `format ${shape.id}: cold=${coldMs.toFixed(1)}ms p50=${summary.p50.toFixed(1)}ms p95=${summary.p95.toFixed(1)}ms update=${updateMs.toFixed(1)}ms`,
        );
      },
      300_000,
    );
  }
});
