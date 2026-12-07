import { EditorSelection } from "@codemirror/state";
import {
  applyClearFormat,
  applyFormatCommand,
  INLINE_FORMATS,
  detectFormatContext,
  isOpenableHref,
  openExternalLink,
  parseLinePrefix,
  protectedLines,
  readFormatState,
  type BlockAction,
  type FormatRegion,
  type InlineFormat,
} from "@qingmo/editor-core";

import type { CommandDefinition, CommandMenuMetadata } from "../../commands/CommandRegistry";
import type { TextFormat } from "@qingmo/shared";

import { encodedBytes, MAX_DOCUMENT_BYTES, writeClipboard } from "../../../lib/clipboard";
import type { IpcPort } from "../../../lib/ipc/port";
import { openContextMenuAtCaret } from "../contextMenuHandle";
import type { EditorSession } from "../EditorSession";

type MenuCommandId =
  | `format.${InlineFormat}`
  | `format.${BlockAction}`
  | "format.link"
  | "clipboard.cut"
  | "clipboard.copy"
  | "clipboard.paste"
  | "clipboard.selectAll"
  | "editor.openLink"
  | "editor.copyLink";

/** Menu projection metadata lives here only; components never duplicate it. */
export const MENU_ACTIONS: Readonly<Record<MenuCommandId, CommandMenuMetadata>> = {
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
// Keyed by state, so two hosts (or a test that forgets cleanup) cannot hand
// each other a stale region, and the last document is collectable.
let regionCache = new WeakMap<
  EditorSession["editorState"],
  { head: number; region: FormatRegion }
>();

/** Drops the retained state when the owning command table goes away. */
export function clearRegionCache(): void {
  regionCache = new WeakMap();
}

function regionAt(session: EditorSession): FormatRegion | null {
  const view = session.attachedView;
  if (!view) return null;
  const head = view.state.selection.main.head;
  const cached = regionCache.get(view.state);
  if (cached && cached.head === head) return cached.region;
  try {
    const region = detectFormatContext(view.state, head, -1).region;
    regionCache.set(view.state, { head, region });
    return region;
  } catch {
    return null;
  }
}

function editableRegion(session: EditorSession, readOnly: boolean): FormatRegion | null {
  // Read-only has two sources: the snapshot flag and the live state facet.
  // `edit` guards both, so a command that only trusts the snapshot would look
  // enabled and then silently do nothing after a read-only reload.
  if (readOnly || session.attachedView?.state.readOnly === true) return null;
  return regionAt(session);
}

function inEditableRegion(session: EditorSession, readOnly: boolean, inline: boolean): boolean {
  const region = editableRegion(session, readOnly);
  if (region === "prose" || region === "link") return true;
  if (readOnly || !session.attachedView) return false;
  // The head may sit in a fence/table while the selection still covers prose;
  // allow the command if any selected line is writable.
  const view = session.attachedView;
  const state = view.state;
  for (const range of state.selection.ranges) {
    const first = state.doc.lineAt(range.from).number;
    const last = state.doc.lineAt(range.to).number;
    const guarded = protectedLines(state, first, last, inline);
    for (let number = first; number <= last; number += 1) {
      if (guarded.has(number)) continue;
      const line = state.doc.line(number);
      const prefixEnd = line.from + parseLinePrefix(line.text).end;
      // Fence content is plain text for inline commands; the delimiter lines
      // are already filtered out above.
      const candidate = detectFormatContext(state, Math.min(line.to, prefixEnd + 1), 1).region;
      if (candidate === "prose" || candidate === "link") return true;
      if (inline && candidate === "codeBlock") return true;
    }
  }
  return false;
}

/**
 * A link labels everything from `main.from` to `main.to`, so every line on the
 * way must survive being inside the label. `applyLink` ignores other ranges,
 * hence only the main one is checked. Fence content is plain text and stays
 * writable; delimiters and tables/frontmatter do not.
 */
function linkWritable(session: EditorSession, readOnly: boolean): boolean {
  const view = session.attachedView;
  if (readOnly || !view) return false;
  const state = view.state;
  const range = state.selection.main;
  const first = state.doc.lineAt(range.from).number;
  const last = state.doc.lineAt(range.to).number;
  // One protection pass, then only probe the protected lines instead of
  // parsing once per line of a large selection.
  const guarded = protectedLines(state, first, last);
  const delimiters = protectedLines(state, first, last, true);
  for (let number = first; number <= last; number += 1) {
    if (!guarded.has(number)) continue;
    if (delimiters.has(number)) return false;
    const line = state.doc.line(number);
    const prefixEnd = line.from + parseLinePrefix(line.text).end;
    if (detectFormatContext(state, Math.min(line.to, prefixEnd + 1), 1).region !== "codeBlock") {
      return false;
    }
  }
  return true;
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

function deleteRanges(
  state: EditorSession["editorState"],
  selection = state.selection,
): { from: number; to: number }[] {
  const ranges = selection.ranges;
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
  // Both sources: a read-only reload can set the facet before the snapshot.
  const locked = (): boolean =>
    session.getSnapshot().readOnly || session.attachedView?.state.readOnly === true;
  const commands: CommandDefinition[] = [];

  for (const format of INLINE_FORMATS) {
    commands.push({
      id: `format.${format}`,
      titleKey: `commands:format.${format}`,
      category: "commands:category.format",
      keybinding: INLINE_KEYS[format],
      when: () => inEditableRegion(session, locked(), true),
      menu: MENU_ACTIONS[`format.${format}`],
      toolbar: { group: "inline", order: INLINE_FORMATS.indexOf(format) + 1 },
      run: () => {
        session.edit((state) => applyFormatCommand(state, format));
      },
    });
  }

  commands.push({
    id: "format.clear",
    titleKey: "commands:format.clear",
    category: "commands:category.format",
    // Unwrapping needs inline marks, which fence content does not have.
    when: () => inEditableRegion(session, locked(), false),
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
        const region = editableRegion(session, locked());
        // Removing a fence is only reachable from inside it, where the region
        // gate for every other block command says no.
        return (
          region === "prose" ||
          region === "link" ||
          (command.action === "codeBlock" && region === "codeBlock")
        );
      },
      menu: MENU_ACTIONS[command.id as MenuCommandId],
      run: () => {
        session.edit((state) => applyFormatCommand(state, command.action));
      },
    });
  }

  commands.push({
    id: "format.link",
    titleKey: "commands:format.link",
    category: "commands:category.format",
    keybinding: "Mod+Alt+K",
    when: () => linkWritable(session, locked()),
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
      const copied = await writeClipboard(link.href, ipc);
      // The textarea fallback focuses itself and is then removed.
      view.focus();
      if (!copied) pushToast(t("editor:contextMenu.clipboardError"));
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
      const copied = await writeClipboard(selectedText(view.state), ipc);
      view.focus();
      if (!copied) pushToast(t("editor:contextMenu.clipboardError"));
    },
  });

  commands.push({
    id: "clipboard.cut",
    titleKey: "commands:clipboard.cut",
    category: "commands:category.clipboard",
    when: () => hasView() && !locked(),
    menu: MENU_ACTIONS["clipboard.cut"],
    run: async () => {
      const view = session.attachedView;
      if (!view) return;
      // The selection may keep moving while the clipboard resolves (async IPC
      // or navigator fallback). Retry until a snapshot survives one write;
      // only then delete what the clipboard actually holds.
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const before = view.state;
        const text = selectedText(before);
        if (text === "") return;
        if (!(await writeClipboard(text, ipc))) {
          pushToast(t("editor:contextMenu.clipboardError"));
          return;
        }
        view.focus();
        if (!view.state.doc.eq(before.doc) || !view.state.selection.eq(before.selection)) continue;
        // `edit` may run later (IME composition): recompute against the state
        // it actually applies to, but keep the copied selection when the
        // document is still the same.
        const applied = session.edit((state) => {
          if (!state.doc.eq(before.doc)) {
            pushToast(t("editor:contextMenu.editStale"));
            return null;
          }
          return {
            changes: deleteRanges(state, before.selection).map((range) => ({
              ...range,
              insert: "",
            })),
            userEvent: "input.cut",
          };
        });
        if (!applied) pushToast(t("editor:contextMenu.clipboardError"));
        return;
      }
      pushToast(t("editor:contextMenu.clipboardError"));
    },
  });

  commands.push({
    id: "clipboard.paste",
    titleKey: "commands:clipboard.paste",
    category: "commands:category.clipboard",
    when: () => hasView() && !locked(),
    menu: MENU_ACTIONS["clipboard.paste"],
    run: async () => {
      const view = session.attachedView;
      if (!view) return;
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
      // Read the live state after the await: the selection may have moved
      // while the clipboard was resolving.
      const live = view.state;
      const format: TextFormat = session.getSnapshot().format;
      const ranges = live.selection.ranges.map((range) => ({
        from: range.from,
        to: range.to,
      }));
      const replacedUnits = ranges.reduce((total, range) => total + (range.to - range.from), 0);
      // Save and Save As reject by encoded bytes, so the estimate has to use
      // the document encoding, not UTF-8. The replaced selection frees its own
      // bytes. 6 bytes per UTF-16 unit (UTF-16 + CRLF) bounds small documents
      // without encoding the whole text on every paste.
      const replacedBytes = ranges.reduce(
        (total, range) => total + encodedBytes(live.doc.sliceString(range.from, range.to), format),
        0,
      );
      // Every cursor inserts a full copy.
      const finalUnits = live.doc.length - replacedUnits + text.length * ranges.length;
      const finalBytes =
        finalUnits * 6 <= MAX_DOCUMENT_BYTES
          ? finalUnits
          : encodedBytes(live.doc.toString(), format) -
            replacedBytes +
            encodedBytes(text, format) * ranges.length;
      if (finalBytes > MAX_DOCUMENT_BYTES) {
        pushToast(t("errors:FILE_TOO_LARGE"));
        return;
      }
      // `changeByRange` uses the live selection (so a document/selection change
      // during the await is honoured) and maps earlier inserts for later
      // cursors; a hand-built change array would place them on the old document.
      const applied = session.edit((state) => ({
        ...state.changeByRange((range) => ({
          changes: { from: range.from, to: range.to, insert: text },
          range: EditorSelection.cursor(range.from + text.length),
        })),
        userEvent: "input.paste",
      }));
      if (!applied) pushToast(t("editor:contextMenu.clipboardError"));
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
