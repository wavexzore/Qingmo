let current: (() => boolean) | null = null;

export function setContextMenuHandle(handle: () => boolean): void {
  current = handle;
}

export function clearContextMenuHandle(handle: () => boolean): void {
  if (current === handle) current = null;
}

/** Called by the `editor.contextMenu` command. */
export function openContextMenuAtCaret(): boolean {
  return current?.() ?? false;
}
