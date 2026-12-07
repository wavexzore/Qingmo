import type { TextFormat } from "@qingmo/shared";

import { writeClipboardText } from "@qingmo/editor-core";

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

/**
 * Bytes the save path will actually produce. Unlike `textBytes` this honours
 * the document encoding: UTF-16 is two bytes per unit, a BOM adds its own
 * bytes, and CRLF adds one `\r` per line break. UTF-8 is the writer default.
 */
export function encodedBytes(text: string, format: TextFormat): number {
  const lineBreaks = format.eol === "crlf" ? (text.match(/\n/g)?.length ?? 0) : 0;
  if (format.encoding !== "utf8") {
    return text.length * 2 + (format.hasBom ? 2 : 0) + lineBreaks * 2;
  }
  return textBytes(text) + lineBreaks + (format.hasBom ? 3 : 0);
}

/**
 * Single clipboard-write strategy for every window: native plugin first (the
 * only path that also works when the webview has no focus), then the async web
 * API, then the synchronous textarea shim. Returns `false` instead of throwing
 * so callers can surface one toast.
 *
 * `ipc` is optional because the About window has no IPC port.
 */
export function writeClipboard(
  text: string,
  ipc?: Pick<IpcPort, "clipboardWriteText">,
): Promise<boolean> {
  return writeClipboardText(
    text,
    ipc ? { writeClipboardText: (value) => ipc.clipboardWriteText(value) } : undefined,
  );
}
