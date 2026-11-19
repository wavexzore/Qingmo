import type { MenuEntry } from "@qingmo/ui";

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
      onSelect: () => deleteFile(segments),
    });
  }
  const showTrash = actions.onShowTrash;
  if (showTrash) {
    items.push({
      id: "trash",
      label: t("workspace:menu.trash"),
      onSelect: () => showTrash(),
    });
  }
  return items;
}
