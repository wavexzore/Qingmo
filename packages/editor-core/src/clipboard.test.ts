import { afterEach, describe, expect, it, vi } from "vitest";

import { writeClipboardText } from "./clipboard";

const original = navigator.clipboard;

afterEach(() => {
  Object.defineProperty(navigator, "clipboard", { value: original, configurable: true });
  vi.restoreAllMocks();
});

describe("writeClipboardText", () => {
  it("prefers the native port and skips the web APIs", async () => {
    const port = { writeClipboardText: vi.fn(async () => undefined) };
    const web = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: web },
      configurable: true,
    });
    expect(await writeClipboardText("x", port)).toBe(true);
    expect(port.writeClipboardText).toHaveBeenCalledWith("x");
    expect(web).not.toHaveBeenCalled();
  });

  it("falls back to the web API when the port rejects", async () => {
    const web = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: web },
      configurable: true,
    });
    const port = { writeClipboardText: vi.fn(async () => Promise.reject(new Error("denied"))) };
    expect(await writeClipboardText("x", port)).toBe(true);
    expect(web).toHaveBeenCalledWith("x");
  });

  it("reports failure instead of throwing when every path rejects", async () => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: vi.fn(async () => Promise.reject(new Error("denied"))),
      },
      configurable: true,
    });
    Object.defineProperty(document, "execCommand", {
      value: vi.fn(() => false),
      configurable: true,
    });
    expect(await writeClipboardText("x")).toBe(false);
  });
});
