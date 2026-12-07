import { EditorSelection, EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { createEditorState } from "../createEditor";
import { applyInlineFormat, applyInlineUnwrapAll, applyLink } from "./inline";

function run(
  doc: string,
  selection: { anchor: number; head: number },
  format: Parameters<typeof applyInlineFormat>[1],
): { text: string; from: number; to: number } | null {
  const state = createEditorState({ doc, selection });
  const spec = applyInlineFormat(state, format);
  if (!spec) return null;
  const result = state.update(spec);
  const range = result.state.selection.main;
  return { text: result.state.doc.toString(), from: range.from, to: range.to };
}

function runRanges(
  doc: string,
  ranges: [number, number][],
  format: Parameters<typeof applyInlineFormat>[1],
): string | null {
  // Use the real markdown state; a bare EditorState has no syntax tree and
  // every unwrap case would silently pass through the "wrap" path.
  const base = createEditorState({
    doc,
    extraExtensions: [EditorState.allowMultipleSelections.of(true)],
  });
  const state = base.update({
    selection: EditorSelection.create(ranges.map(([from, to]) => EditorSelection.range(from, to))),
  }).state;
  const spec = applyInlineFormat(state, format);
  return spec ? state.update(spec).state.doc.toString() : null;
}

function link(
  doc: string,
  from: number,
  to = from,
): { text: string; from: number; to: number } | null {
  const state = createEditorState({ doc, selection: { anchor: from, head: to } });
  const spec = applyLink(state);
  if (!spec) return null;
  const result = state.update(spec);
  const range = result.state.selection.main;
  return { text: result.state.doc.toString(), from: range.from, to: range.to };
}

describe("applyInlineFormat wrapping", () => {
  it("wraps a selection and keeps it on the text", () => {
    expect(run("hello", { anchor: 0, head: 5 }, "bold")).toEqual({
      text: "**hello**",
      from: 2,
      to: 7,
    });
  });

  it("wraps with every marker", () => {
    expect(run("x", { anchor: 0, head: 1 }, "italic")?.text).toBe("*x*");
    expect(run("x", { anchor: 0, head: 1 }, "strike")?.text).toBe("~~x~~");
    expect(run("x", { anchor: 0, head: 1 }, "highlight")?.text).toBe("==x==");
    expect(run("x", { anchor: 0, head: 1 }, "inlineCode")?.text).toBe("`x`");
  });

  it("escapes markers that touch the content edges", () => {
    expect(run("a *", { anchor: 0, head: 3 }, "bold")?.text).toBe("**a \\***");
    expect(run("`a`", { anchor: 0, head: 3 }, "strike")?.text).toBe("~~`a`~~");
  });

  it("reuses structural marks instead of escaping them", () => {
    expect(run("*a*", { anchor: 0, head: 3 }, "bold")?.text).toBe("***a***");
    expect(run("**a**", { anchor: 0, head: 5 }, "italic")?.text).toBe("***a***");
  });

  it("unwraps the inner mark of a doubly marked selection", () => {
    expect(run("***x***", { anchor: 0, head: 7 }, "bold")?.text).toBe("*x*");
    expect(run("***x***", { anchor: 2, head: 7 }, "bold")?.text).toBe("*x*");
    expect(run("***x***", { anchor: 0, head: 7 }, "italic")?.text).toBe("**x**");
  });

  it("re-wraps a half-covered closing marker instead of escaping it", () => {
    expect(run("**bold** plain", { anchor: 6, head: 14 }, "bold")?.text).toBe("**bold plain**");
  });

  it("re-wraps a half-covered opening marker instead of escaping it", () => {
    expect(run("plain **bold**", { anchor: 0, head: 8 }, "bold")?.text).toBe("**plain bold**");
  });

  it("toggles a phrase inside a mark even without adjacent markers", () => {
    expect(run("**bold words**", { anchor: 6, head: 9 }, "bold")?.text).toBe("bold words");
    expect(run("**line a\nline b\nline c**", { anchor: 9, head: 16 }, "bold")?.text).toBe(
      "line a\nline b\nline c",
    );
  });

  it("re-wraps a mark that spans lines once", () => {
    expect(run("**a\nb**", { anchor: 0, head: 6 }, "bold")?.text).toBe("a\nb");
  });

  it("moves the caret after an escaped close marker", () => {
    expect(run("a *", { anchor: 0, head: 3 }, "bold")).toEqual({
      text: "**a \\***",
      from: 2,
      to: 8,
    });
  });

  it("wraps a 600 line selection line by line", () => {
    const doc = Array.from({ length: 600 }, (_, index) => `line ${index}`).join("\n");
    const result = run(doc, { anchor: 0, head: doc.length }, "bold");
    expect(result?.text).toBe(
      doc
        .split("\n")
        .map((line) => `**${line}**`)
        .join("\n"),
    );
  });

  it("keeps surrounding whitespace outside the markers", () => {
    expect(run(" a ", { anchor: 0, head: 3 }, "bold")?.text).toBe(" **a** ");
  });

  it("wraps each line and leaves block prefixes alone", () => {
    expect(run("- a\n- b", { anchor: 0, head: 7 }, "bold")?.text).toBe("- **a**\n- **b**");
  });

  it("uses a longer fence and padding for code", () => {
    expect(run("a`b", { anchor: 0, head: 3 }, "inlineCode")?.text).toBe("``a`b``");
    expect(run("`a", { anchor: 0, head: 2 }, "inlineCode")?.text).toBe("`` `a ``");
  });

  it("wraps the word under an empty caret", () => {
    expect(run("hello world", { anchor: 3, head: 3 }, "bold")?.text).toBe("**hello** world");
  });

  it("moves an empty caret out of a heading or list prefix", () => {
    for (const [doc, expected] of [
      ["# title", "# **title**"],
      ["- item", "- **item**"],
    ] as const) {
      for (const caret of [0, 1]) {
        // The caret must also land inside the new markers, or the next key
        // would type in front of the prefix and break the block.
        expect(run(doc, { anchor: caret, head: caret }, "bold")).toEqual({
          text: expected,
          from: 4,
          to: 4,
        });
      }
    }
  });

  it("toggles a caret inside three-layer markers instead of stacking more", () => {
    expect(run("***x***", { anchor: 3, head: 3 }, "italic")?.text).toBe("**x**");
    expect(run("***x***", { anchor: 2, head: 2 }, "italic")?.text).toBe("**x**");
    // A second press restores the italic instead of growing the run forever.
    const once = run("***x***", { anchor: 3, head: 3 }, "italic")!;
    const twice = run(once.text, { anchor: 2, head: 2 }, "italic")!;
    expect(twice.text).toBe("***x***");
    expect(run("**x**", { anchor: 2, head: 2 }, "italic")?.text).toBe("***x***");
    expect(run("***x***", { anchor: 3, head: 3 }, "bold")?.text).toBe("*x*");
  });

  it("jumps over a marker run under an empty caret", () => {
    expect(run("**bold**", { anchor: 0, head: 0 }, "bold")?.text).toBe("bold");
    expect(run("**bold**", { anchor: 8, head: 8 }, "bold")?.text).toBe("bold");
    expect(run("****", { anchor: 0, head: 0 }, "bold")).toEqual({
      text: "****",
      from: 2,
      to: 2,
    });
  });

  it("keeps every caret inside the result when it sits in a closing run", () => {
    for (const [doc, format] of [
      ["**x**", "bold"],
      ["***x***", "bold"],
      ["~~x~~", "strike"],
      ["==x==", "highlight"],
      ["`x`", "inlineCode"],
    ] as const) {
      for (let caret = 0; caret <= doc.length; caret += 1) {
        const result = run(doc, { anchor: caret, head: caret }, format);
        expect(result).not.toBeNull();
        expect(result!.from).toBe(result!.to);
        expect(result!.to).toBeLessThanOrEqual(result!.text.length);
      }
    }
  });

  it("inserts empty markers and centers the caret when no word exists", () => {
    expect(run("", { anchor: 0, head: 0 }, "bold")).toEqual({
      text: "****",
      from: 2,
      to: 2,
    });
    expect(run("", { anchor: 0, head: 0 }, "inlineCode")?.text).toBe("``");
  });

  it("merges overlapping ranges so characters are wrapped once", () => {
    expect(
      runRanges(
        "abcdef",
        [
          [0, 3],
          [2, 5],
        ],
        "bold",
      ),
    ).toBe("**abcde**f");
  });

  it("unwraps an existing mark on every cursor", () => {
    expect(
      runRanges(
        "**a** and **b**",
        [
          [2, 3],
          [12, 13],
        ],
        "bold",
      ),
    ).toBe("a and b");
  });

  it("keeps disjoint ranges independent", () => {
    expect(
      runRanges(
        "abcdef",
        [
          [0, 2],
          [4, 5],
        ],
        "italic",
      ),
    ).toBe("*ab*cd*e*f");
  });
});

describe("applyInlineFormat unwrapping", () => {
  it("removes existing markers instead of nesting", () => {
    expect(run("**hello**", { anchor: 2, head: 7 }, "bold")?.text).toBe("hello");
    expect(run("*x*", { anchor: 1, head: 2 }, "italic")?.text).toBe("x");
  });

  it("strips one escape layer on unwrap", () => {
    expect(run("**\\*a\\***", { anchor: 0, head: 9 }, "bold")?.text).toBe("*a*");
  });

  it("is idempotent across two applications", () => {
    const first = run("word", { anchor: 0, head: 4 }, "strike");
    expect(first).not.toBeNull();
    const second = run(
      first?.text ?? "",
      { anchor: first?.from ?? 0, head: first?.to ?? 0 },
      "strike",
    );
    expect(second?.text).toBe("word");
  });

  it("keeps already-covered lines and wraps the rest", () => {
    expect(run("- **a**\n- b", { anchor: 0, head: 11 }, "bold")?.text).toBe("- **a**\n- **b**");
  });
});

describe("applyInlineUnwrapAll", () => {
  it("removes marks of every kind", () => {
    const state = createEditorState({ doc: "**a** ==b== `c`", selection: { anchor: 0, head: 15 } });
    const spec = applyInlineUnwrapAll(state);
    expect(spec && state.update(spec).state.doc.toString()).toBe("a b c");
  });

  it("strips the trailing escape layer of a closing marker", () => {
    const state = createEditorState({ doc: "**\\*a\\***", selection: { anchor: 0, head: 9 } });
    const spec = applyInlineUnwrapAll(state);
    expect(spec && state.update(spec).state.doc.toString()).toBe("*a*");
  });

  it("returns null when nothing is marked", () => {
    const state = createEditorState({ doc: "plain", selection: { anchor: 0, head: 5 } });
    expect(applyInlineUnwrapAll(state)).toBeNull();
  });
});

describe("protected regions", () => {
  it("leaves fences and their content alone on select-all", () => {
    const doc = "**a**\n\n```sh\necho **hi**\n```\n";
    const state = createEditorState({ doc });
    const spec = applyInlineUnwrapAll(
      state.update({ selection: EditorSelection.single(0, doc.length) }).state,
    );
    expect(spec).not.toBeNull();
    expect(state.update(spec!).state.doc.toString()).toBe("a\n\n```sh\necho **hi**\n```\n");
  });

  it("wraps prose and fence content but never the fence lines", () => {
    const state = createEditorState({
      doc: "para\n\n```\nx\n```",
      selection: { anchor: 0, head: 14 },
    });
    const spec = applyInlineFormat(state, "bold");
    expect(spec).not.toBeNull();
    expect(state.update(spec!).state.doc.toString()).toBe("**para**\n\n```\n**x**\n```");
  });

  it("leaves tables and front matter alone", () => {
    for (const doc of ["a\n\n| h |\n| - |\n| **x** |\n", "---\ntitle: x\n---\n\nbody\n"]) {
      const state = createEditorState({ doc, selection: { anchor: 0, head: doc.length } });
      const spec = applyInlineFormat(state, "bold");
      expect(spec).not.toBeNull();
      const out = state.update(spec!).state.doc.toString();
      expect(out).not.toContain("**|");
      expect(out).not.toContain("**---");
    }
  });
});

describe("large documents", () => {
  it("shares one parse across many cursors", () => {
    const doc = Array.from({ length: 20_000 }, (_, index) => `para ${index} words`).join("\n");
    const base = createEditorState({
      doc,
      extraExtensions: [EditorState.allowMultipleSelections.of(true)],
    });
    const ranges = Array.from({ length: 100 }, (_, index) =>
      EditorSelection.cursor(Math.floor((index / 100) * doc.length) + 3),
    );
    const state = base.update({ selection: EditorSelection.create(ranges) }).state;
    const spec = applyInlineFormat(state, "bold");
    expect(spec).not.toBeNull();
    const out = state.update(spec!).state.doc.toString();
    expect((out.match(/\*\*/g) ?? []).length).toBe(200);
  });

  it("expands one mark spanning thousands of lines without a per-line rescan", () => {
    const doc = `**${Array.from({ length: 5_000 }, (_, index) => `line ${index}`).join("\n")}**`;
    const state = createEditorState({ doc, selection: { anchor: 0, head: doc.length } });
    const spec = applyInlineFormat(state, "bold");
    expect(spec).not.toBeNull();
    const out = state.update(spec!).state.doc.toString();
    expect(out.startsWith("line 0\nline 1")).toBe(true);
    expect(out.endsWith("line 4999")).toBe(true);
    expect(out).not.toContain("*");
  });

  it("clears marks across a 300k document that is not fully parsed yet", () => {
    const text = "## **b** and `c`\n\n".repeat(16_667);
    expect(text.length).toBeGreaterThan(300_000);
    const state = createEditorState({ doc: text });
    const spec = applyInlineUnwrapAll(
      state.update({ selection: EditorSelection.single(0, text.length) }).state,
    );
    expect(spec).not.toBeNull();
    const out = state.update(spec!).state.doc.toString();
    expect(out).not.toContain("**");
    expect(out).not.toContain("`");
    expect(out.length).toBeLessThan(text.length);
  }, 30_000);
  it("does not stop at the first parse deadline on a 4M document", () => {
    const text = "## **b** and `c`\n\n".repeat(130_000).slice(0, 4_000_000);
    const state = createEditorState({ doc: text });
    const spec = applyInlineUnwrapAll(
      state.update({ selection: EditorSelection.single(0, text.length) }).state,
    );
    expect(spec).not.toBeNull();
    expect(state.update(spec!).state.doc.toString()).not.toContain("**");
  }, 120_000);
});

describe("applyLink", () => {
  it("wraps the selection and selects the url placeholder", () => {
    expect(link("text", 0, 4)).toEqual({
      text: "[text](url)",
      from: 7,
      to: 10,
    });
  });

  it("inserts empty brackets with the caret inside on an empty selection", () => {
    expect(link("", 0)).toEqual({ text: "[](url)", from: 1, to: 1 });
  });

  it("selects the existing href", () => {
    const result = link("[label](https://e.test)", 1);
    expect(result).toEqual({
      text: "[label](https://e.test)",
      from: 8,
      to: 22,
    });
  });

  it("folds newlines and escapes brackets in labels", () => {
    expect(link("a\nb", 0, 3)?.text).toBe("[a b](url)");
    expect(link("\\[x\\]", 0, 5)?.text).toBe("[\\[x\\]](url)");
  });

  it("keeps block prefixes outside the label", () => {
    expect(link("# title", 0, 0)?.text).toBe("# [](url)title");
    expect(link("# title", 0, 7)?.text).toBe("# [title](url)");
    expect(link("- item", 0, 6)?.text).toBe("- [item](url)");
    expect(link("> quote", 0, 7)?.text).toBe("> [quote](url)");
  });

  it("strips every fully covered block prefix when folding lines", () => {
    expect(link("- a\n- b", 0, 7)?.text).toBe("- [a b](url)");
    expect(link("- [ ] a\n- [ ] b", 0, 15)?.text).toBe("- [ ] [a b](url)");
    expect(link("# a\n\nb", 0, 6)?.text).toBe("# [a b](url)");
  });

  it("separates a link from a bare block prefix", () => {
    for (const [doc, expected] of [
      ["#", "# [](url)"],
      ["-", "- [](url)"],
      ["1.", "1. [](url)"],
      [">", "> [](url)"],
      ["- [ ]", "- [ ] [](url)"],
    ] as const) {
      expect(link(doc, 0, doc.length)?.text).toBe(expected);
      expect(link(doc, doc.length, doc.length)?.text).toBe(expected);
    }
  });

  it("keeps a Setext underline outside the label", () => {
    expect(link("Title\n====", 0, 11)?.text).toBe("[Title](url)\n====");
    expect(link("Title\n====", 8, 8)?.text).toBe("Title [](url)\n====");
    expect(link("Title\n====", 0, 8)?.text).toBe("[Title](url)\n====");
  });

  it("keeps punctuation escapes instead of doubling the backslash", () => {
    expect(link("a\\*b", 0, 4)?.text).toBe("[a\\*b](url)");
    expect(link("a \\`x  y\\` b", 0, 12)?.text).toBe("[a \\`x  y\\` b](url)");
  });

  it("handles a trailing or escaped backslash in the label", () => {
    expect(link("a\\", 0, 2)?.text).toBe("[a\\\\](url)");
    expect(link("x\\[", 0, 3)?.text).toBe("[x\\[](url)");
    expect(link("x\\]", 0, 3)?.text).toBe("[x\\]](url)");
  });

  it("escapes unbalanced brackets in labels", () => {
    expect(link("a]b", 0, 3)?.text).toBe("[a\\]b](url)");
    expect(link("a[b", 0, 3)?.text).toBe("[a\\[b](url)");
  });

  it("downgrades an existing link inside the new label", () => {
    expect(link("see [x](y)", 0, 10)?.text).toBe("[see \\[x\\](y)](url)");
  });

  it("edits the label of a link without an href", () => {
    const result = link("[label][ref]", 1);
    expect(result?.text).toBe("[[](url)label][ref]");
  });
});
