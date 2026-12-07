import type { IpcPort } from "./ipc/port";

/**
 * Rust owns the real ceiling (`MAX_DOCUMENT_BYTES`, shared by open, save,
 * index and watcher). The webview mirrors it only so paste can warn before the
 * document becomes unsaveable; keep the two in sync.
 */
export const MAX_DOCUMENT_BYTES = 16 * 1024 * 1024;

/** UTF-8 byte length, matching what the Rust side checks. */
export function textBytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

function textareaCopy(text: string): boolean {
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.readOnly = true;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    const copied = document.execCommand("copy");
    area.remove();
    return copied;
  } catch {
    return false;
  }
}

/**
 * Single clipboard-write strategy for every window: native plugin first (the
 * only path that also works when the webview has no focus), then the async web
 * API, then the synchronous textarea shim. Returns `false` instead of throwing
 * so callers can surface one toast.
 *
 * `ipc` is optional because the About window has no IPC port.
 */
export async function writeClipboard(
  text: string,
  ipc?: Pick<IpcPort, "clipboardWriteText">,
): Promise<boolean> {
  if (ipc) {
    try {
      await ipc.clipboardWriteText(text);
      return true;
    } catch {
      // Fall through to the web APIs.
    }
  }
  const clip = navigator.clipboard;
  if (clip?.writeText) {
    try {
      await clip.writeText(text);
      return true;
    } catch {
      // Fall through to the textarea shim.
    }
  }
  return textareaCopy(text);
}
