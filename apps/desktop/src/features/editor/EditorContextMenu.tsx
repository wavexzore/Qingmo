import { useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";

import {
  isOpenableHref,
  readFormatState,
  type FormatContext,
  type FormatState,
  type InlineFormat,
} from "@qingmo/editor-core";
import { Menu, type MenuEntry, type MenuItemSpec } from "@qingmo/ui";
import type { AppError } from "@qingmo/shared";

import { commandRegistry, type CommandDefinition } from "../commands/CommandRegistry";
import { formatKeybinding, isMacLike } from "../commands/keybindings";
import { useToast } from "../../components/ToastHost";
import type { EditorSession } from "./EditorSession";

export interface EditorContextMenuProps {
  session: EditorSession;
  anchor: { x: number; y: number };
  context: FormatContext;
  state: EditorSession["editorState"];
  onClose(reason: "select" | "escape" | "outside" | "scroll" | "resize" | "tab"): void;
  restoreFocus(): void;
}

const INLINE_FORMATS: readonly InlineFormat[] = [
  "bold",
  "italic",
  "strike",
  "inlineCode",
  "highlight",
];
const INLINE_IDS = new Set(INLINE_FORMATS.map((format) => `format.${format}`));
const SECTION_ORDER = ["clipboard", "inline", "paragraph", "list", "insert"] as const;
const SEPARATORS = new Set(["inline", "paragraph", "list", "insert"]);

function checkedFor(id: string, state: FormatState): boolean | "mixed" | undefined {
  const inline = INLINE_FORMATS.find((format) => `format.${format}` === id);
  if (inline) {
    const value = state.inline[inline];
    return value === "mixed" ? "mixed" : value === "on";
  }
  if (id === "format.quote") return state.quote;
  if (id === "format.paragraph") {
    return state.heading === "mixed" ? "mixed" : state.heading === 0;
  }
  if (id.startsWith("format.heading")) {
    const level = Number(id.slice("format.heading".length));
    return state.heading === "mixed" ? "mixed" : state.heading === level;
  }
  if (id === "format.bulletList") return state.list === "mixed" ? "mixed" : state.list === "ul";
  if (id === "format.orderedList") return state.list === "mixed" ? "mixed" : state.list === "ol";
  if (id === "format.taskList") return state.list === "mixed" ? "mixed" : state.list === "task";
  if (id === "format.noList") return state.list === "mixed" ? "mixed" : state.list === "none";
  return undefined;
}

function titleKeyFor(command: CommandDefinition, context: FormatContext): string {
  if (command.id === "format.link") {
    return context.region === "link" && context.link
      ? "editor:contextMenu.editLink"
      : "editor:contextMenu.insertLink";
  }
  return command.titleKey;
}

/**
 * Projects the registry into the fixed menu tree. The component never owns
 * command logic; it only decides labels, checked state and disabled state.
 */
export function EditorContextMenu({
  session,
  anchor,
  context,
  state,
  onClose,
  restoreFocus,
}: EditorContextMenuProps) {
  const { t } = useTranslation(["commands", "editor", "errors"]);
  const toast = useToast();
  const macLike = isMacLike();

  useEffect(() => session.onDocChanged(() => onClose("scroll")), [onClose, session]);

  const view = session.attachedView;
  const formatState = useMemo(() => (view ? readFormatState(state) : null), [state, view]);

  const entries = useMemo<MenuEntry[]>(() => {
    if (!formatState) return [];
    const sectionOf = (command: CommandDefinition): (typeof SECTION_ORDER)[number] | null => {
      const section = command.menu?.section;
      return section ? section : null;
    };
    const commands = commandRegistry
      .list()
      .filter((command) => command.menu)
      .sort((left, right) => {
        const leftSection = sectionOf(left);
        const rightSection = sectionOf(right);
        const rank =
          SECTION_ORDER.indexOf(leftSection ?? "inline") -
          SECTION_ORDER.indexOf(rightSection ?? "inline");
        return rank || (left.menu?.order ?? 0) - (right.menu?.order ?? 0);
      });

    const toEntry = (command: CommandDefinition): MenuItemSpec => {
      const checked = checkedFor(command.id, formatState);
      const kind = command.menu?.kind;
      const inline = INLINE_IDS.has(command.id);
      const linkCommand = command.id === "editor.openLink" || command.id === "editor.copyLink";
      const openable =
        command.id !== "editor.openLink" ||
        (context.link !== null && isOpenableHref(context.link.href));
      // Availability is owned by the command predicate (read-only safety,
      // region gate); the menu only adds projection conditions. Re-deriving
      // read-only here drifted from `when` and disabled read-only-safe link
      // actions.
      const available = command.when ? command.when() : true;
      const enabled =
        view !== null &&
        available &&
        (!inline || formatState.inlineAvailable) &&
        (!linkCommand || formatState.link !== null) &&
        openable;
      return {
        id: command.id,
        label: t(titleKeyFor(command, context)),
        ...(kind ? { kind } : {}),
        ...(checked === undefined ? {} : { checked }),
        ...(command.keybinding ? { shortcut: formatKeybinding(command.keybinding, macLike) } : {}),
        disabled: !enabled,
        onSelect: () => {
          onClose("select");
          void commandRegistry.execute(command.id).then((result) => {
            if (!result.ok) {
              toast.push(t(`errors:${result.error.code}`));
            }
          });
        },
      };
    };

    const result: MenuEntry[] = [];
    for (const section of SECTION_ORDER) {
      const sectionCommands = commands.filter((command) => command.menu?.section === section);
      if (section === "insert") {
        if (context.region === "link" && context.link) {
          const open = sectionCommands.find((command) => command.id === "editor.openLink");
          const copy = sectionCommands.find((command) => command.id === "editor.copyLink");
          const edit = sectionCommands.find((command) => command.id === "format.link");
          if (open) result.push(toEntry(open));
          if (copy) result.push(toEntry(copy));
          if (edit) result.push(toEntry(edit));
        } else {
          const insert = sectionCommands.find((command) => command.id === "format.link");
          if (insert) result.push(toEntry(insert));
        }
        continue;
      }
      if (sectionCommands.length === 0) continue;
      if (result.length > 0 && SEPARATORS.has(section)) {
        result.push({ type: "separator", id: `sep-${section}` });
      }
      if (section === "clipboard") {
        for (const id of ["clipboard.cut", "clipboard.copy", "clipboard.paste"]) {
          const command = sectionCommands.find((candidate) => candidate.id === id);
          if (command) result.push(toEntry(command));
        }
        const selectAll = sectionCommands.find((command) => command.id === "clipboard.selectAll");
        if (selectAll) {
          result.push({ type: "separator", id: "sep-clipboard-end" });
          result.push(toEntry(selectAll));
        }
        continue;
      }
      if (section === "paragraph" || section === "list") {
        const submenuItems = sectionCommands.map(toEntry);
        result.push({
          type: "submenu",
          id: `submenu-${section}`,
          label: t(`commands:format.${section === "paragraph" ? "paragraphMenu" : "listMenu"}`),
          // A read-only document disables every child; a parent that still
          // opens would only show a wall of grey.
          disabled: submenuItems.every((item) => item.disabled),
          items: submenuItems,
        });
        continue;
      }
      for (const command of sectionCommands) result.push(toEntry(command));
    }
    return result;
  }, [context, formatState, macLike, onClose, t, toast, view]);

  if (!view) return null;

  return (
    <Menu
      anchor={anchor}
      label={t("editor:contextMenu.label")}
      items={entries}
      onClose={onClose}
      restoreFocus={restoreFocus}
      onError={(error: AppError) => toast.push(t(`errors:${error.code}`))}
    />
  );
}
