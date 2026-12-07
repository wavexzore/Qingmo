import type { MenuEntry } from "@qingmo/ui";

import { commandRegistry } from "../commands/CommandRegistry";

/**
 * Projects workspace file actions into shared menu entries. The builder keeps
 * the tree free of markup so the same primitive can be reused elsewhere.
 */
export function workspaceMenuItems(
  t: (key: string) => string,
  segments: string[],
  actions: {
    onDeleteFile?: ((segments: string[]) => void) | undefined;
    onShowTrash?: (() => void) | undefined;
  },
): MenuEntry[] {
  const items: MenuEntry[] = [];
  const deleteFile = actions.onDeleteFile;
  if (deleteFile) {
    items.push({
      id: "delete",
      label: t("workspace:menu.delete"),
      tone: "danger",
      onSelect: () => deleteFile(segments),
    });
  }
  const showTrash = actions.onShowTrash;
  if (showTrash) {
    items.push({
      id: "trash",
      label: t("workspace:menu.trash"),
      // The palette/keybinding path owns `workspace.trash`; execute it so the
      // menu cannot drift from the command (the prop is the test/standalone
      // fallback when the registry is empty).
      onSelect: () => {
        if (commandRegistry.list().some((command) => command.id === "workspace.trash")) {
          void commandRegistry.execute("workspace.trash");
          return;
        }
        showTrash();
      },
    });
  }
  return items;
}
