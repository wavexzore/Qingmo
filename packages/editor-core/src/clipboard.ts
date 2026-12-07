/**
 * Clipboard write used by the editor and the app shells. Native bridge first
 * (works without window focus), then the async web API, then the synchronous
 * textarea shim. Returns `false` instead of throwing so callers can surface
 * one message; focus restoration stays with the caller.
 */
export interface ClipboardPort {
  writeClipboardText(text: string): Promise<void>;
}

export async function writeClipboardText(
  text: string,
  port: ClipboardPort | undefined = undefined,
  doc: Document = document,
): Promise<boolean> {
  if (port) {
    try {
      await port.writeClipboardText(text);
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
  const area = doc.createElement("textarea");
  try {
    area.value = text;
    area.readOnly = true;
    area.style.position = "fixed";
    area.style.opacity = "0";
    doc.body.append(area);
    area.select();
    return doc.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
  }
}
