import type { FilePayload } from "@qingmo/shared";

export const FIXTURE_PATH = "/docs/note.md";

/**
 * Canonical document payload for editor tests. `size` and `textUnits` derive
 * from `text` unless overridden, so metadata cannot drift from the buffer.
 */
export function filePayload(overrides: Partial<FilePayload> = {}): FilePayload {
  const text = overrides.text ?? "hello\n";
  return {
    docToken: "token-1",
    path: FIXTURE_PATH,
    text,
    format: { encoding: "utf8", hasBom: false, eol: "lf" },
    mixedEol: false,
    hash: "hash-1",
    size: text.length,
    textUnits: text.length,
    mtimeMs: 1,
    readOnly: false,
    readOnlyReason: null,
    ...overrides,
  };
}
