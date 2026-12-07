import { StateEffect } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import { editorOpenExternal } from "@qingmo/editor-core";
import { describe, expect, it, vi } from "vitest";

import { FakeIpc } from "../../../lib/ipc/fake";
import { normalizeKeybinding } from "../../commands/CommandRegistry";
import { buildFormatCommands, MENU_ACTIONS } from "./formatCommands";
import { EditorSession } from "../EditorSession";
import type { FilePayload } from "@qingmo/shared";

const RESERVED = [
  "Mod+i",
  "Mod+a",
  "Shift+Mod+k",
  "Shift+Mod+\\",
  "Mod+/",
  "Mod+\\",
  "Mod+[",
  "Mod+]",
  "Mod+Enter",
  "Mod+z",
  "Mod+Shift+z",
  "Mod+u",
  "Mod+Shift+u",
  "Mod+K",
  "Mod+O",
  "Mod+S",
  "Mod+N",
  "Mod+Shift+L",
  "Mod+Shift+H",
  "Mod+Alt+L",
].map(normalizeKeybinding);

function payload(overrides: Partial<FilePayload> = {}): FilePayload {
  return {
    docToken: "token-1",
    path: "/docs/note.md",
    text: "hello\n",
    format: { encoding: "utf8", hasBom: false, eol: "lf" },
    mixedEol: false,
    hash: "h",
    size: 6,
    textUnits: 6,
    mtimeMs: 1,
    readOnly: false,
    readOnlyReason: null,
    ...overrides,
  };
}

function build(readOnly = false) {
  const session = EditorSession.create(payload({ readOnly }));
  const parent = document.createElement("div");
  document.body.append(parent);
  const view = new EditorView({ state: session.editorState, parent });
  session.attach(view);
  const ipc = new FakeIpc();
  const pushToast = vi.fn();
  const commands = buildFormatCommands({
    session,
    ipc,
    pushToast,
    t: (key) => key,
  });
  return {
    session,
    view,
    ipc,
    pushToast,
    commands,
    cleanup: () => {
      session.detach(view);
      view.destroy();
      parent.remove();
      session.dispose();
    },
  };
}

describe("format command table", () => {
  it("registers all 27 commands and projects 26 menu entries", () => {
    const context = build();
    try {
      expect(context.commands).toHaveLength(27);
      expect(context.commands.filter((command) => command.menu)).toHaveLength(26);
      expect(Object.keys(MENU_ACTIONS)).toHaveLength(26);
      expect(context.commands.map((command) => command.id)).toContain("editor.contextMenu");
    } finally {
      context.cleanup();
    }
  });

  it("keeps every accelerator outside the CodeMirror and app reserved set", () => {
    const context = build();
    try {
      const used = context.commands.flatMap((command) => [
        ...(command.keybinding ? [normalizeKeybinding(command.keybinding)] : []),
        ...(command.extraKeybindings ?? []).map(normalizeKeybinding),
      ]);
      expect(used.filter((binding) => RESERVED.includes(binding))).toEqual([]);
      expect(new Set(used).size).toBe(used.length);
      expect(used).toContain(normalizeKeybinding("Mod+Alt+K"));
      expect(used).toContain(normalizeKeybinding("Mod+B"));
    } finally {
      context.cleanup();
    }
  });

  it("uses Shift+F10 and ContextMenu for the context menu command", () => {
    const context = build();
    try {
      const command = context.commands.find((candidate) => candidate.id === "editor.contextMenu");
      expect(command?.extraKeybindings).toEqual(["Shift+F10", "ContextMenu"]);
      expect(command?.menu).toBeUndefined();
    } finally {
      context.cleanup();
    }
  });

  it("routes every command to the matching algorithm", async () => {
    const cases: Array<[string, string, string, string]> = [
      ["format.bold", "word", "**word**", "0-4"],
      ["format.italic", "word", "*word*", "0-4"],
      ["format.strike", "word", "~~word~~", "0-4"],
      ["format.highlight", "word", "==word==", "0-4"],
      ["format.inlineCode", "word", "`word`", "0-4"],
      ["format.clear", "> ## **bold**", "bold", "0-13"],
      ["format.paragraph", "## title", "title", "0-8"],
      ["format.heading1", "title", "# title", "0-5"],
      ["format.heading2", "title", "## title", "0-5"],
      ["format.heading3", "title", "### title", "0-5"],
      ["format.heading4", "title", "#### title", "0-5"],
      ["format.heading5", "title", "##### title", "0-5"],
      ["format.heading6", "title", "###### title", "0-5"],
      ["format.quote", "item", "> item", "0-4"],
      ["format.codeBlock", "code", "```\ncode\n```", "0-4"],
      ["format.bulletList", "item", "- item", "0-4"],
      ["format.orderedList", "item", "1. item", "0-4"],
      ["format.taskList", "item", "- [ ] item", "0-4"],
      ["format.noList", "- item", "item", "0-6"],
      ["format.link", "word", "[word](url)", "0-4"],
    ];
    for (const [id, doc, expected, range] of cases) {
      const context = build();
      try {
        const [from, to] = range.split("-").map(Number) as [number, number];
        context.view.dispatch({
          changes: { from: 0, to: context.view.state.doc.length, insert: doc },
          selection: { anchor: from, head: to },
        });
        const command = context.commands.find((candidate) => candidate.id === id);
        expect(command, id).toBeDefined();
        await command?.run();
        expect(context.session.editorState.doc.toString(), id).toBe(expected);
      } finally {
        context.cleanup();
      }
    }
  });

  it("opens and copies the link under the caret", async () => {
    const context = build();
    try {
      const doc = "[doc](https://e2e.test)";
      context.view.dispatch({
        changes: { from: 0, to: context.view.state.doc.length, insert: doc },
        selection: { anchor: 2 },
      });
      const opened: string[] = [];
      context.view.dispatch({
        effects: StateEffect.appendConfig.of(
          editorOpenExternal.of({ open: (href: string) => opened.push(href) }),
        ),
      });
      await context.commands.find((command) => command.id === "editor.openLink")?.run();
      expect(opened).toEqual(["https://e2e.test"]);

      await context.commands.find((command) => command.id === "editor.copyLink")?.run();
      expect(context.ipc.clipboardWrites).toEqual(["https://e2e.test"]);
    } finally {
      context.cleanup();
    }
  });

  it("keeps the document when the clipboard write fails, and warns on empty paste", async () => {
    const context = build();
    try {
      context.view.dispatch({ selection: { anchor: 0, head: 5 } });
      const before = context.session.editorState.doc.toString();
      context.ipc.failNext("clipboard.writeText");
      await context.commands.find((command) => command.id === "clipboard.cut")?.run();
      expect(context.session.editorState.doc.toString()).toBe(before);
      expect(context.pushToast).toHaveBeenCalledWith("editor:contextMenu.clipboardError");

      context.pushToast.mockClear();
      context.ipc.setClipboard("");
      await context.commands.find((command) => command.id === "clipboard.paste")?.run();
      expect(context.session.editorState.doc.toString()).toBe(before);
      expect(context.pushToast).toHaveBeenCalledWith("editor:contextMenu.clipboardEmpty");
    } finally {
      context.cleanup();
    }
  });

  it("keeps inline commands out of fenced code but lets codeBlock remove the fence", () => {
    const context = build();
    try {
      const doc = "```\ncode\n```\n";
      context.view.dispatch({
        changes: { from: 0, to: context.view.state.doc.length, insert: doc },
        selection: { anchor: 8 },
      });
      const byId = new Map(context.commands.map((command) => [command.id, command]));
      expect(byId.get("format.bold")?.when?.()).toBe(false);
      expect(byId.get("format.clear")?.when?.()).toBe(false);
      expect(byId.get("format.heading2")?.when?.()).toBe(false);
      expect(byId.get("format.codeBlock")?.when?.()).toBe(true);
    } finally {
      context.cleanup();
    }
  });

  it("pastes into the selection that exists when the clipboard resolves", async () => {
    const context = build();
    try {
      context.view.dispatch({ selection: { anchor: 0 } });
      vi.spyOn(context.ipc, "clipboardReadText").mockImplementation(async () => {
        context.view.dispatch({ changes: { from: 0, insert: "X" }, selection: { anchor: 0 } });
        return "P";
      });
      await context.commands.find((command) => command.id === "clipboard.paste")?.run();
      expect(context.session.editorState.doc.toString()).toBe("PXhello\n");
    } finally {
      context.cleanup();
    }
  });

  it("gates writes on read-only while leaving copy and select-all available", () => {
    const context = build(true);
    try {
      const byId = new Map(context.commands.map((command) => [command.id, command]));
      expect(byId.get("format.bold")?.when?.()).toBe(false);
      expect(byId.get("clipboard.paste")?.when?.()).toBe(false);
      expect(byId.get("clipboard.copy")?.when?.()).toBe(true);
      expect(byId.get("clipboard.selectAll")?.when?.()).toBe(true);
      // Opening the menu is read-only safe.
      expect(byId.get("editor.contextMenu")?.when?.()).toBe(true);
      const readOnlySafe = new Set(["clipboard.copy", "clipboard.selectAll", "editor.contextMenu"]);
      for (const command of context.commands) {
        if (readOnlySafe.has(command.id)) continue;
        expect(command.when?.() ?? true, command.id).toBe(false);
      }
    } finally {
      context.cleanup();
    }
  });

  it("runs format commands through the session edit seam", async () => {
    const context = build();
    try {
      context.view.dispatch({ selection: { anchor: 0, head: 5 } });
      const bold = context.commands.find((command) => command.id === "format.bold");
      await bold?.run();
      expect(context.session.readText()).toBe("**hello**\n");
    } finally {
      context.cleanup();
    }
  });

  it("reports clipboard read failures through the toast", async () => {
    const context = build();
    try {
      context.ipc.failNext("clipboard.readText");
      const paste = context.commands.find((command) => command.id === "clipboard.paste");
      await paste?.run();
      expect(context.pushToast).toHaveBeenCalledWith("editor:contextMenu.clipboardError");
      expect(context.session.readText()).toBe("hello\n");
    } finally {
      context.cleanup();
    }
  });
});
