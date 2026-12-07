import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import type { TextFormat } from "@qingmo/shared";

import { encodedBytes, MAX_DOCUMENT_BYTES, textBytes } from "./clipboard";

describe("clipboard limits", () => {
  it("mirrors the Rust ceiling instead of drifting from it", () => {
    const rust = readFileSync(resolve("src-tauri/src/services/file_service.rs"), "utf8");
    const match = /pub const MAX_DOCUMENT_BYTES: u64 = (\d+) \* (\d+) \* (\d+);/.exec(rust);
    expect(match).not.toBeNull();
    const [, a, b, c] = match ?? [];
    expect(MAX_DOCUMENT_BYTES).toBe(Number(a) * Number(b) * Number(c));
    expect(MAX_DOCUMENT_BYTES).toBe(16 * 1024 * 1024);
  });

  it("counts UTF-8 bytes, not UTF-16 units", () => {
    expect(textBytes("abc")).toBe(3);
    expect(textBytes("青")).toBe(3);
  });

  it("counts the bytes the writer would actually produce", () => {
    const format = (patch: Partial<TextFormat>): TextFormat => ({
      encoding: "utf8",
      hasBom: false,
      eol: "lf",
      ...patch,
    });
    expect(encodedBytes("a\nb", format({}))).toBe(3);
    expect(encodedBytes("a\nb", format({ eol: "crlf" }))).toBe(4);
    expect(encodedBytes("青", format({}))).toBe(3);
    expect(encodedBytes("a\nb", format({ encoding: "utf16Le", eol: "crlf" }))).toBe(8);
    expect(encodedBytes("a", format({ hasBom: true }))).toBe(4);
    expect(encodedBytes("a", format({ encoding: "utf16Be", hasBom: true }))).toBe(4);
  });
});
