import { EditorView } from "@codemirror/view";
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

  it("gates writes on read-only while leaving copy and select-all available", () => {
    const context = build(true);
    try {
      const byId = new Map(context.commands.map((command) => [command.id, command]));
      expect(byId.get("format.bold")?.when?.()).toBe(false);
      expect(byId.get("clipboard.paste")?.when?.()).toBe(false);
      expect(byId.get("clipboard.copy")?.when?.()).toBe(true);
      expect(byId.get("clipboard.selectAll")?.when?.()).toBe(true);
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
