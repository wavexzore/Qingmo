import {
  applyClearFormat,
  applyFormatCommand,
  detectFormatContext,
  isOpenableHref,
  openExternalLink,
  readFormatState,
  type BlockAction,
  type FormatRegion,
  type InlineFormat,
} from "@qingmo/editor-core";

import type { CommandDefinition, CommandMenuMetadata } from "../../commands/CommandRegistry";
import { MAX_DOCUMENT_BYTES, textBytes, writeClipboard } from "../../../lib/clipboard";
import type { IpcPort } from "../../../lib/ipc/port";
import { openContextMenuAtCaret } from "../contextMenuHandle";
import type { EditorSession } from "../EditorSession";

/** Menu projection metadata lives here only; components never duplicate it. */
export const MENU_ACTIONS: Readonly<Record<string, CommandMenuMetadata>> = {
  "clipboard.cut": { section: "clipboard", order: 1 },
  "clipboard.copy": { section: "clipboard", order: 2 },
  "clipboard.paste": { section: "clipboard", order: 3 },
  "clipboard.selectAll": { section: "clipboard", order: 5 },
  "format.bold": { section: "inline", order: 1, kind: "checkbox" },
  "format.italic": { section: "inline", order: 2, kind: "checkbox" },
  "format.strike": { section: "inline", order: 3, kind: "checkbox" },
  "format.inlineCode": { section: "inline", order: 4, kind: "checkbox" },
  "format.highlight": { section: "inline", order: 5, kind: "checkbox" },
  "format.clear": { section: "inline", order: 6 },
  "format.paragraph": { section: "paragraph", order: 1, kind: "radio" },
  "format.heading1": { section: "paragraph", order: 2, kind: "radio" },
  "format.heading2": { section: "paragraph", order: 3, kind: "radio" },
  "format.heading3": { section: "paragraph", order: 4, kind: "radio" },
  "format.heading4": { section: "paragraph", order: 5, kind: "radio" },
  "format.heading5": { section: "paragraph", order: 6, kind: "radio" },
  "format.heading6": { section: "paragraph", order: 7, kind: "radio" },
  "format.quote": { section: "paragraph", order: 8, kind: "checkbox" },
  "format.codeBlock": { section: "paragraph", order: 9 },
  "format.bulletList": { section: "list", order: 1, kind: "radio" },
  "format.orderedList": { section: "list", order: 2, kind: "radio" },
  "format.taskList": { section: "list", order: 3, kind: "radio" },
  "format.noList": { section: "list", order: 4, kind: "radio" },
  "editor.openLink": { section: "insert", order: 1 },
  "editor.copyLink": { section: "insert", order: 2 },
  "format.link": { section: "insert", order: 3 },
};

const INLINE: readonly InlineFormat[] = ["bold", "italic", "strike", "inlineCode", "highlight"];

const INLINE_TITLES: Readonly<Record<InlineFormat, string>> = {
  bold: "commands:format.bold",
  italic: "commands:format.italic",
  strike: "commands:format.strike",
  inlineCode: "commands:format.inlineCode",
  highlight: "commands:format.highlight",
};

const INLINE_KEYS: Readonly<Record<InlineFormat, string>> = {
  bold: "Mod+B",
  italic: "Mod+Shift+I",
  strike: "Mod+Shift+X",
  inlineCode: "Mod+E",
  highlight: "Mod+Shift+M",
};

const BLOCK: readonly {
  id: string;
  title: string;
  action: BlockAction;
  key?: string;
}[] = [
  { id: "format.paragraph", title: "commands:format.paragraph", action: "paragraph", key: "Mod+0" },
  { id: "format.heading1", title: "commands:format.heading1", action: "heading1", key: "Mod+1" },
  { id: "format.heading2", title: "commands:format.heading2", action: "heading2", key: "Mod+2" },
  { id: "format.heading3", title: "commands:format.heading3", action: "heading3", key: "Mod+3" },
  { id: "format.heading4", title: "commands:format.heading4", action: "heading4", key: "Mod+4" },
  { id: "format.heading5", title: "commands:format.heading5", action: "heading5", key: "Mod+5" },
  { id: "format.heading6", title: "commands:format.heading6", action: "heading6", key: "Mod+6" },
  { id: "format.quote", title: "commands:format.quote", action: "quote" },
  { id: "format.codeBlock", title: "commands:format.codeBlock", action: "codeBlock" },
  { id: "format.bulletList", title: "commands:format.bulletList", action: "bulletList" },
  { id: "format.orderedList", title: "commands:format.orderedList", action: "orderedList" },
  { id: "format.taskList", title: "commands:format.taskList", action: "taskList" },
  { id: "format.noList", title: "commands:format.noList", action: "noList" },
];

export interface FormatCommandDeps {
  session: EditorSession;
  ipc: IpcPort;
  pushToast(message: string): void;
  t(key: string): string;
}

/**
 * One region gate for every command predicate. The menu projects ~26 commands
 * per open, so the last (state, head) answer is cached instead of re-parsing
 * the context 26 times.
 */
let regionCache: {
  state: EditorSession["editorState"];
  head: number;
  region: FormatRegion;
} | null = null;

function regionAt(session: EditorSession): FormatRegion | null {
  const view = session.attachedView;
  if (!view) return null;
  const head = view.state.selection.main.head;
  if (regionCache?.state === view.state && regionCache.head === head) return regionCache.region;
  try {
    const region = detectFormatContext(view.state, head, -1).region;
    regionCache = { state: view.state, head, region };
    return region;
  } catch {
    return null;
  }
}

function editableRegion(session: EditorSession, readOnly: boolean): FormatRegion | null {
  return readOnly ? null : regionAt(session);
}

function inEditableRegion(session: EditorSession, readOnly: boolean): boolean {
  const region = editableRegion(session, readOnly);
  return region === "prose" || region === "link";
}

function selectedText(state: EditorSession["editorState"]): string {
  const ranges = state.selection.ranges;
  if (ranges.every((range) => range.empty)) {
    return ranges
      .map((range) => {
        const line = state.doc.lineAt(range.head);
        return state.doc.sliceString(line.from, line.to < state.doc.length ? line.to + 1 : line.to);
      })
      .join("\n");
  }
  return ranges.map((range) => state.doc.sliceString(range.from, range.to)).join("\n");
}

function deleteRanges(state: EditorSession["editorState"]): { from: number; to: number }[] {
  const ranges = state.selection.ranges;
  if (ranges.every((range) => range.empty)) {
    const seen = new Set<string>();
    const changes: { from: number; to: number }[] = [];
    for (const range of ranges) {
      const line = state.doc.lineAt(range.head);
      const from = line.from;
      const to = line.to < state.doc.length ? line.to + 1 : line.to;
      const key = `${from}:${to}`;
      if (!seen.has(key)) {
        seen.add(key);
        changes.push({ from, to });
      }
    }
    return changes.sort((a, b) => a.from - b.from);
  }
  return ranges.map((range) => ({ from: range.from, to: range.to }));
}

/**
 * Builds the format command table. Registration order and menu metadata are
 * fixed here so the menu, palette, toolbar and keybindings stay one source.
 */
export function buildFormatCommands({
  session,
  ipc,
  pushToast,
  t,
}: FormatCommandDeps): CommandDefinition[] {
  const hasView = (): boolean => session.attachedView !== null;
  const readOnly = (): boolean => session.getSnapshot().readOnly;
  const commands: CommandDefinition[] = [];

  for (const format of INLINE) {
    commands.push({
      id: `format.${format}`,
      titleKey: INLINE_TITLES[format],
      category: "commands:category.format",
      keybinding: INLINE_KEYS[format],
      when: () => inEditableRegion(session, readOnly()),
      menu: MENU_ACTIONS[`format.${format}`],
      toolbar: { group: "inline", order: INLINE.indexOf(format) + 1 },
      run: () => {
        session.edit((state) => applyFormatCommand(state, format));
      },
    });
  }

  commands.push({
    id: "format.clear",
    titleKey: "commands:format.clear",
    category: "commands:category.format",
    when: () => inEditableRegion(session, readOnly()),
    menu: MENU_ACTIONS["format.clear"],
    toolbar: { group: "clear", order: 1 },
    run: () => {
      session.edit((state) => applyClearFormat(state));
    },
  });

  for (const command of BLOCK) {
    commands.push({
      id: command.id,
      titleKey: command.title,
      category: "commands:category.format",
      ...(command.key ? { keybinding: command.key } : {}),
      when: () => {
        const region = editableRegion(session, readOnly());
        // Removing a fence is only reachable from inside it, where the region
        // gate for every other block command says no.
        return (
          region === "prose" ||
          region === "link" ||
          (command.action === "codeBlock" && region === "codeBlock")
        );
      },
      menu: MENU_ACTIONS[command.id],
      run: () => {
        session.edit((state) => applyFormatCommand(state, command.action));
      },
    });
  }

  commands.push({
    id: "format.link",
    titleKey: "editor:contextMenu.editLink",
    category: "commands:category.format",
    keybinding: "Mod+Alt+K",
    when: () => inEditableRegion(session, readOnly()),
    menu: MENU_ACTIONS["format.link"],
    toolbar: { group: "link", order: 1 },
    run: () => {
      session.edit((state) => applyFormatCommand(state, "link"));
    },
  });

  commands.push({
    id: "editor.openLink",
    titleKey: "commands:link.open",
    category: "commands:category.format",
    when: () => {
      const view = session.attachedView;
      if (!view) return false;
      const state = readFormatState(view.state);
      return state.link !== null && isOpenableHref(state.link.href);
    },
    menu: MENU_ACTIONS["editor.openLink"],
    run: () => {
      const view = session.attachedView;
      if (!view) return;
      const link = readFormatState(view.state).link;
      if (link && isOpenableHref(link.href)) {
        view.dispatch({ selection: { anchor: link.textFrom, head: link.textTo } });
        openExternalLink(view, link.href);
      }
    },
  });

  commands.push({
    id: "editor.copyLink",
    titleKey: "commands:link.copy",
    category: "commands:category.format",
    when: () => {
      const view = session.attachedView;
      return view !== null && readFormatState(view.state).link !== null;
    },
    menu: MENU_ACTIONS["editor.copyLink"],
    run: async () => {
      const view = session.attachedView;
      if (!view) return;
      const link = readFormatState(view.state).link;
      if (!link) return;
      if (!(await writeClipboard(link.href, ipc))) {
        pushToast(t("editor:contextMenu.clipboardError"));
      }
    },
  });

  commands.push({
    id: "clipboard.copy",
    titleKey: "commands:clipboard.copy",
    category: "commands:category.clipboard",
    when: hasView,
    menu: MENU_ACTIONS["clipboard.copy"],
    run: async () => {
      const view = session.attachedView;
      if (!view) return;
      if (!(await writeClipboard(selectedText(view.state), ipc))) {
        pushToast(t("editor:contextMenu.clipboardError"));
      }
    },
  });

  commands.push({
    id: "clipboard.cut",
    titleKey: "commands:clipboard.cut",
    category: "commands:category.clipboard",
    when: () => hasView() && !readOnly(),
    menu: MENU_ACTIONS["clipboard.cut"],
    run: async () => {
      const view = session.attachedView;
      if (!view) return;
      const text = selectedText(view.state);
      if (!(await writeClipboard(text, ipc))) {
        pushToast(t("editor:contextMenu.clipboardError"));
        return;
      }
      // Build the deletion from the live state: the clipboard await is a
      // window in which the document can change.
      const applied = session.edit((state) => ({
        changes: deleteRanges(state).map((range) => ({ ...range, insert: "" })),
        userEvent: "input.cut",
      }));
      if (!applied) pushToast(t("editor:contextMenu.clipboardError"));
    },
  });

  commands.push({
    id: "clipboard.paste",
    titleKey: "commands:clipboard.paste",
    category: "commands:category.clipboard",
    when: () => hasView() && !readOnly(),
    menu: MENU_ACTIONS["clipboard.paste"],
    run: async () => {
      const view = session.attachedView;
      if (!view) return;
      const baseDoc = view.state.doc;
      const ranges = view.state.selection.ranges.map((range) => ({
        from: range.from,
        to: range.to,
      }));
      let text: string;
      try {
        text = await ipc.clipboardReadText();
      } catch {
        pushToast(t("editor:contextMenu.clipboardError"));
        return;
      }
      if (text === "") {
        // Empty text/plain (empty cell, empty line) would otherwise delete the
        // selection without inserting anything.
        pushToast(t("editor:contextMenu.clipboardEmpty"));
        return;
      }
      if (textBytes(text) > MAX_DOCUMENT_BYTES) {
        // Save and Save As both reject oversized documents; warn before the
        // paste makes the file permanently unsaveable.
        pushToast(t("errors:FILE_TOO_LARGE"));
        return;
      }
      session.edit((state) => {
        const targets = state.doc.eq(baseDoc)
          ? ranges
          : state.selection.ranges.map((range) => ({ from: range.from, to: range.to }));
        let last = 0;
        const changes = targets.map((range) => {
          last = range.from + text.length;
          return { ...range, insert: text };
        });
        return {
          changes,
          selection: { anchor: last },
          userEvent: "input.paste",
        };
      });
    },
  });

  commands.push({
    id: "clipboard.selectAll",
    titleKey: "commands:clipboard.selectAll",
    category: "commands:category.clipboard",
    when: hasView,
    menu: MENU_ACTIONS["clipboard.selectAll"],
    run: () => {
      const view = session.attachedView;
      if (!view) return;
      view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
      view.focus();
    },
  });

  commands.push({
    id: "editor.contextMenu",
    titleKey: "commands:editor.contextMenu",
    category: "commands:category.app",
    extraKeybindings: ["Shift+F10", "ContextMenu"],
    // Opening the menu is read-only safe; only the region gate applies.
    when: () => {
      const region = regionAt(session);
      return region === "prose" || region === "link";
    },
    run: () => {
      openContextMenuAtCaret();
    },
  });

  return commands;
}
