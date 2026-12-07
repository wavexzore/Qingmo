import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ApplyLocaleRequest,
  FilePayload,
  NativeShellLabels,
  SaveResult,
} from "@qingmo/shared";

const tauriMocks = vi.hoisted(() => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: tauriMocks.invoke,
}));

import { COMMANDS } from "./commands";
import { APP_ERROR_CODES, AppError, isAppErrorCode, normalizeError } from "./errors";
import { FAKE_MAX_FILE_BYTES, FakeIpc, fakeHash } from "./fake";
import { createTauriIpc } from "./tauri";

const payload: FilePayload = {
  docToken: "token-1",
  path: "/docs/note.md",
  text: "hello\n",
  format: { encoding: "utf8", hasBom: false, eol: "lf" },
  mixedEol: false,
  hash: "hash-1",
  size: 6,
  textUnits: 6,
  mtimeMs: 1,
  readOnly: false,
  readOnlyReason: null,
};

const saveResult: SaveResult = {
  hash: "hash-2",
  size: 4,
  mtimeMs: 2,
  docToken: "token-1",
  generation: 0,
};

function localeRequest(): ApplyLocaleRequest {
  return {
    language: "en",
    labels: { appName: "Qingmo" } as unknown as NativeShellLabels,
  };
}

function asAppError(value: unknown): AppError {
  expect(value).toBeInstanceOf(AppError);
  return value as AppError;
}

beforeEach(() => {
  tauriMocks.invoke.mockReset();
});

describe("AppError normalization", () => {
  it("lists every generated error code exactly once", () => {
    expect(APP_ERROR_CODES).toHaveLength(25);
    expect(new Set(APP_ERROR_CODES).size).toBe(APP_ERROR_CODES.length);
    for (const code of APP_ERROR_CODES) {
      expect(isAppErrorCode(code)).toBe(true);
    }
    expect(isAppErrorCode("INVALID_LOCALE")).toBe(true);
    expect(isAppErrorCode("NOT_A_CODE")).toBe(false);
    expect(isAppErrorCode(null)).toBe(false);
  });

  it("keeps a structured Rust error and its details", () => {
    const normalized = normalizeError({
      code: "CONFLICT",
      message: "file changed",
      details: { currentHash: "abc", currentSize: 9 },
    });

    expect(normalized).toBeInstanceOf(AppError);
    expect(normalized.code).toBe("CONFLICT");
    expect(normalized.message).toBe("file changed");
    expect(normalized.details).toEqual({ currentHash: "abc", currentSize: 9 });
    expect(normalized.toJSON()).toEqual({
      code: "CONFLICT",
      message: "file changed",
      details: { currentHash: "abc", currentSize: 9 },
    });
  });

  it("preserves BUSY and CANCELLED instead of flattening them to IO", () => {
    expect(normalizeError({ code: "BUSY", message: "busy" }).code).toBe("BUSY");
    expect(normalizeError({ code: "CANCELLED", message: "cancel" }).code).toBe("CANCELLED");
  });

  it("maps strings, Error instances, and unknown values to IO", () => {
    expect(normalizeError("bridge closed").toJSON()).toEqual({
      code: "IO",
      message: "bridge closed",
    });
    expect(normalizeError(new Error("boom")).code).toBe("IO");
    expect(normalizeError(undefined).code).toBe("IO");
    expect(normalizeError({ message: "no code" }).code).toBe("IO");
    expect(normalizeError("").message).toBe("Unexpected IPC error");
  });

  it("uses a stable fallback message when the wire message is empty", () => {
    expect(normalizeError({ code: "NOT_FOUND", message: "" }).toJSON()).toEqual({
      code: "NOT_FOUND",
      message: "IPC command failed with NOT_FOUND",
    });
  });

  it("returns the same AppError instance on a second normalization", () => {
    const original = new AppError("READ_ONLY", "read only");
    expect(normalizeError(original)).toBe(original);
    expect(original.toJSON()).toEqual({ code: "READ_ONLY", message: "read only" });
  });
});

describe("Tauri IpcPort adapter", () => {
  it("uses the frozen command names and maps appCloseConfirm to void", async () => {
    tauriMocks.invoke
      .mockResolvedValueOnce(payload)
      .mockResolvedValueOnce(payload)
      .mockResolvedValueOnce(payload)
      .mockResolvedValueOnce(saveResult)
      .mockResolvedValueOnce(null);
    const ipc = createTauriIpc();

    await expect(ipc.documentOpen()).resolves.toEqual(payload);
    await expect(ipc.documentReload("token-1")).resolves.toEqual(payload);
    await expect(ipc.documentSaveAs("new\n")).resolves.toEqual(payload);
    await expect(
      ipc.documentWriteAtomic({
        docToken: "token-1",
        text: "new\n",
        expectedCurrentHash: "hash-0",
      }),
    ).resolves.toEqual(saveResult);
    await expect(ipc.appCloseConfirm({ allow: false, generation: 1 })).resolves.toBeUndefined();

    expect(tauriMocks.invoke).toHaveBeenNthCalledWith(1, "document_open", {});
    expect(tauriMocks.invoke).toHaveBeenNthCalledWith(2, "document_reload", {
      docToken: "token-1",
    });
    expect(tauriMocks.invoke).toHaveBeenNthCalledWith(3, "document_save_as", {
      text: "new\n",
    });
    expect(tauriMocks.invoke).toHaveBeenNthCalledWith(4, "document_write_atomic", {
      docToken: "token-1",
      text: "new\n",
      expectedCurrentHash: "hash-0",
    });
    expect(tauriMocks.invoke).toHaveBeenNthCalledWith(5, "app_close_confirm", {
      allow: false,
      generation: 1,
    });
  });

  it("sends appApplyLocale with the request wrapper", async () => {
    const request = localeRequest();
    tauriMocks.invoke.mockResolvedValueOnce(null);

    await expect(createTauriIpc().appApplyLocale(request)).resolves.toBeUndefined();

    expect(tauriMocks.invoke).toHaveBeenCalledWith("app_apply_locale", { request });
  });

  it("wraps session view state and draft arguments like Rust expects", async () => {
    const state = {
      anchor: 1,
      head: 2,
      topPos: 3,
      topOffset: 4,
      scrollLeft: 5,
      livePreviewPreferred: true,
    };
    const request = {
      kind: "untitled",
      title: "Untitled",
      text: "body",
      anchor: 0,
      head: 4,
    };
    tauriMocks.invoke
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce({ schemaVersion: 1 })
      .mockResolvedValueOnce(true);
    const ipc = createTauriIpc();

    await expect(ipc.sessionViewStateGet("/docs/a.md", "token-1")).resolves.toBeNull();
    await expect(ipc.sessionViewStateSet("/docs/a.md", state, "token-1")).resolves.toBeUndefined();
    await expect(ipc.sessionDraftWrite(request)).resolves.toBeNull();
    await expect(ipc.sessionDraftList()).resolves.toEqual([]);
    await expect(ipc.sessionDraftRead("id")).resolves.toEqual({ schemaVersion: 1 });
    await expect(ipc.sessionDraftDiscard("id")).resolves.toBe(true);

    expect(tauriMocks.invoke).toHaveBeenNthCalledWith(1, "session_view_state_get", {
      path: "/docs/a.md",
      docToken: "token-1",
    });
    expect(tauriMocks.invoke).toHaveBeenNthCalledWith(2, "session_view_state_set", {
      path: "/docs/a.md",
      state,
      docToken: "token-1",
    });
    expect(tauriMocks.invoke).toHaveBeenNthCalledWith(3, "session_draft_write", { request });
    expect(tauriMocks.invoke).toHaveBeenNthCalledWith(4, "session_draft_list", {});
    expect(tauriMocks.invoke).toHaveBeenNthCalledWith(5, "session_draft_read", { id: "id" });
    expect(tauriMocks.invoke).toHaveBeenNthCalledWith(6, "session_draft_discard", {
      id: "id",
    });
  });

  it("activates an in-window document switch through Rust", async () => {
    tauriMocks.invoke.mockResolvedValueOnce(null);

    await expect(createTauriIpc().documentActivate("token-2")).resolves.toBeUndefined();

    expect(tauriMocks.invoke).toHaveBeenCalledWith("document_activate", {
      docToken: "token-2",
    });
  });

  it("turns a Tauri rejection object into AppError", async () => {
    tauriMocks.invoke.mockRejectedValueOnce({
      code: "CONFLICT",
      message: "file changed",
      details: { currentHash: "h" },
    });

    await expect(createTauriIpc().documentReload("token-1")).rejects.toMatchObject({
      name: "AppError",
      code: "CONFLICT",
      message: "file changed",
      details: { currentHash: "h" },
    });
  });

  it("normalizes a non-AppError rejection to IO", async () => {
    tauriMocks.invoke.mockRejectedValueOnce("ipc unavailable");
    await expect(createTauriIpc().documentOpen()).rejects.toMatchObject({
      code: "IO",
      message: "ipc unavailable",
    });
  });

  it("keeps a cancelled native dialog as CANCELLED", async () => {
    tauriMocks.invoke.mockRejectedValueOnce({
      code: "CANCELLED",
      message: "file dialog was cancelled",
    });
    await expect(createTauriIpc().documentOpen()).rejects.toMatchObject({
      code: "CANCELLED",
    });
  });
});

describe("FakeIpc", () => {
  it("opens a fixture, reloads it, and reports UTF-16 text units", async () => {
    const ipc = new FakeIpc({
      files: [{ path: "/docs/note.md", text: "a😀b\n" }],
    });

    const opened = await ipc.documentOpen();
    await ipc.documentActivate(opened.docToken);
    expect(opened.path).toBe("/docs/note.md");
    expect(opened.text).toBe("a😀b\n");
    expect(opened.textUnits).toBe(5);
    expect(opened.format).toEqual({ encoding: "utf8", hasBom: false, eol: "lf" });
    expect(opened.readOnly).toBe(false);
    expect(opened.hash).toBe(fakeHash("a😀b\n"));

    ipc.setDiskText("/docs/note.md", "external\n");
    const reloaded = await ipc.documentReload(opened.docToken);
    expect(reloaded.text).toBe("external\n");
    expect(reloaded.hash).toBe(fakeHash("external\n"));
    expect(ipc.getFile("/docs/note.md")?.baseHash).toBe(fakeHash("external\n"));
  });

  it("returns CANCELLED when the fake dialog is configured to cancel", async () => {
    const ipc = new FakeIpc({
      files: [{ path: "/docs/note.md", text: "x" }],
      openFile: null,
    });
    await expect(ipc.documentOpen()).rejects.toMatchObject({
      code: "CANCELLED",
    });
  });

  it("saves an untitled buffer through the fake Save As dialog", async () => {
    const ipc = new FakeIpc({ saveAsFile: "/docs/untitled.md" });
    const saved = await ipc.documentSaveAs("draft\n");

    expect(saved.path).toBe("/docs/untitled.md");
    expect(saved.text).toBe("draft\n");
    expect(saved.hash).toBe(fakeHash("draft\n"));
    expect(saved.format).toEqual({ encoding: "utf8", hasBom: false, eol: "lf" });
    expect(ipc.getFile("/docs/untitled.md")?.text).toBe("draft\n");
    await expect(
      ipc.documentWriteAtomic({ docToken: saved.docToken, text: "next\n" }),
    ).resolves.toMatchObject({ hash: fakeHash("next\n") });
  });

  it("appends .md and rejects unsupported Save As extensions", async () => {
    const ipc = new FakeIpc({ saveAsFile: "/docs/no-extension" });
    const saved = await ipc.documentSaveAs("body");
    expect(saved.path).toBe("/docs/no-extension.md");

    ipc.setSaveAsFile("/docs/note.txt");
    await expect(ipc.documentSaveAs("body")).rejects.toMatchObject({
      code: "UNSUPPORTED_EXTENSION",
    });
  });

  it("returns CANCELLED when the fake Save As dialog is cancelled", async () => {
    const ipc = new FakeIpc({ saveAsFile: null });
    await expect(ipc.documentSaveAs("draft")).rejects.toMatchObject({
      code: "CANCELLED",
    });
    expect(ipc.getFile("/docs/untitled.md")).toBeUndefined();
  });

  it("invalidates the previous token when another file opens", async () => {
    const ipc = new FakeIpc({
      files: [
        { path: "/docs/a.md", text: "a" },
        { path: "/docs/b.md", text: "b" },
      ],
    });
    const first = await ipc.documentOpen();
    await ipc.documentActivate(first.docToken);
    ipc.setOpenFile("/docs/b.md");
    const second = await ipc.documentOpen();
    await ipc.documentActivate(second.docToken);

    expect(second.docToken).not.toBe(first.docToken);
    await expect(
      ipc.documentWriteAtomic({ docToken: first.docToken, text: "stale" }),
    ).rejects.toMatchObject({ code: "INVALID_PATH" });
    await expect(ipc.documentWriteAtomic({ docToken: "forged", text: "x" })).rejects.toMatchObject({
      code: "INVALID_PATH",
    });
  });

  it("can reactivate the token of an abandoned open", async () => {
    const ipc = new FakeIpc({
      files: [
        { path: "/docs/a.md", text: "a" },
        { path: "/docs/b.md", text: "b" },
      ],
    });
    const first = await ipc.documentOpen();
    await ipc.documentActivate(first.docToken);
    ipc.setOpenFile("/docs/b.md");
    const abandoned = await ipc.documentOpen();

    // The caller changed its mind before adopting; the old token must work.
    await ipc.documentActivate(first.docToken);
    await expect(
      ipc.documentWriteAtomic({ docToken: first.docToken, text: "late\n" }),
    ).resolves.toMatchObject({ hash: fakeHash("late\n") });
    expect(ipc.getFile("/docs/a.md")?.text).toBe("late\n");
    await expect(
      ipc.documentWriteAtomic({ docToken: abandoned.docToken, text: "x" }),
    ).rejects.toMatchObject({ code: "INVALID_PATH" });

    // Untitled sessions use the constant token and have no active record.
    await ipc.documentActivate("untitled");
    await expect(
      ipc.documentWriteAtomic({ docToken: "untitled", text: "x" }),
    ).rejects.toMatchObject({
      code: "INVALID_PATH",
    });
  });

  it("detects an external change and allows an exact-version override", async () => {
    const ipc = new FakeIpc({
      files: [{ path: "/docs/note.md", text: "base\n" }],
    });
    const opened = await ipc.documentOpen();
    await ipc.documentActivate(opened.docToken);
    ipc.setDiskText("/docs/note.md", "external\n");

    const conflict = await ipc
      .documentWriteAtomic({ docToken: opened.docToken, text: "mine\n" })
      .catch((error: unknown) => error);

    expect(conflict).toBeInstanceOf(AppError);
    expect(conflict).toMatchObject({
      code: "CONFLICT",
      details: { currentHash: fakeHash("external\n"), currentSize: 9 },
    });
    expect(ipc.getFile("/docs/note.md")?.text).toBe("external\n");

    await expect(
      ipc.documentWriteAtomic({
        docToken: opened.docToken,
        text: "mine\n",
        expectedCurrentHash: fakeHash("external\n"),
      }),
    ).resolves.toMatchObject({ hash: fakeHash("mine\n"), size: 5 });
    expect(ipc.getFile("/docs/note.md")?.text).toBe("mine\n");
  });

  it("conflicts again after a second external change", async () => {
    const ipc = new FakeIpc({
      files: [{ path: "/docs/note.md", text: "base\n" }],
    });
    const opened = await ipc.documentOpen();
    await ipc.documentActivate(opened.docToken);
    ipc.setDiskText("/docs/note.md", "first\n");
    const first = asAppError(
      await ipc
        .documentWriteAtomic({ docToken: opened.docToken, text: "mine\n" })
        .catch((error: unknown) => error),
    );
    const firstHash = (first.details as { currentHash: string }).currentHash;

    ipc.setDiskText("/docs/note.md", "second\n");
    const second = asAppError(
      await ipc
        .documentWriteAtomic({
          docToken: opened.docToken,
          text: "mine\n",
          expectedCurrentHash: firstHash,
        })
        .catch((error: unknown) => error),
    );

    expect(second.code).toBe("CONFLICT");
    expect((second.details as { currentHash: string }).currentHash).toBe(fakeHash("second\n"));
    expect(ipc.getFile("/docs/note.md")?.text).toBe("second\n");
  });

  it("refreshes the base version on a byte-identical confirmation", async () => {
    const ipc = new FakeIpc({
      files: [{ path: "/docs/note.md", text: "base\n" }],
    });
    const opened = await ipc.documentOpen();
    await ipc.documentActivate(opened.docToken);
    ipc.setDiskText("/docs/note.md", "external\n");

    await expect(
      ipc.documentWriteAtomic({
        docToken: opened.docToken,
        text: "external\n",
        expectedCurrentHash: fakeHash("external\n"),
      }),
    ).resolves.toMatchObject({ hash: fakeHash("external\n") });

    await expect(
      ipc.documentWriteAtomic({ docToken: opened.docToken, text: "after\n" }),
    ).resolves.toMatchObject({ hash: fakeHash("after\n") });
  });

  it("rejects writes to an MDX or mixed-EOL document", async () => {
    const ipc = new FakeIpc({
      files: [
        { path: "/docs/component.mdx", text: "base\n", readOnlyReason: "mdx" },
        { path: "/docs/mixed.md", text: "base\n", readOnlyReason: "mixedEol" },
      ],
    });

    const mdx = await ipc.documentOpen();
    await ipc.documentActivate(mdx.docToken);
    await expect(
      ipc.documentWriteAtomic({ docToken: mdx.docToken, text: "mine\n" }),
    ).rejects.toMatchObject({ code: "READ_ONLY" });

    ipc.setOpenFile("/docs/mixed.md");
    const mixed = await ipc.documentOpen();
    await ipc.documentActivate(mixed.docToken);
    await expect(
      ipc.documentWriteAtomic({
        docToken: mixed.docToken,
        text: "mine\n",
        expectedCurrentHash: mixed.hash,
      }),
    ).rejects.toMatchObject({ code: "READ_ONLY" });
  });

  it("rejects CR, NUL, and oversized text without changing the fake disk", async () => {
    const ipc = new FakeIpc({
      files: [{ path: "/docs/note.md", text: "base\n" }],
    });
    const opened = await ipc.documentOpen();
    await ipc.documentActivate(opened.docToken);
    const before = ipc.getFile("/docs/note.md");

    await expect(
      ipc.documentWriteAtomic({ docToken: opened.docToken, text: "a\r\nb" }),
    ).rejects.toMatchObject({ code: "IO" });
    await expect(
      ipc.documentWriteAtomic({ docToken: opened.docToken, text: "a\0b" }),
    ).rejects.toMatchObject({ code: "IO" });
    await expect(
      ipc.documentWriteAtomic({
        docToken: opened.docToken,
        text: "a".repeat(FAKE_MAX_FILE_BYTES + 1),
      }),
    ).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });

    expect(ipc.getFile("/docs/note.md")).toEqual(before);
  });

  it("supports per-command delays for state-machine tests", async () => {
    vi.useFakeTimers();
    try {
      const ipc = new FakeIpc({
        files: [{ path: "/docs/note.md", text: "base\n" }],
        delayMs: 50,
      });
      let settled = false;
      const pending = ipc.documentOpen().then((value) => {
        settled = true;
        return value;
      });

      await vi.advanceTimersByTimeAsync(49);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await expect(pending).resolves.toMatchObject({ path: "/docs/note.md" });
      expect(settled).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("supports one-shot and persistent error injection", async () => {
    const ipc = new FakeIpc({
      files: [{ path: "/docs/note.md", text: "base\n" }],
    });
    ipc.failNext(COMMANDS.documentOpen, "BUSY", "busy once");
    await expect(ipc.documentOpen()).rejects.toMatchObject({
      code: "BUSY",
      message: "busy once",
    });
    const opened = await ipc.documentOpen();
    await ipc.documentActivate(opened.docToken);
    if (!opened) {
      throw new Error("fake open must return a payload");
    }

    ipc.failAlways(COMMANDS.documentReload, "IO", "persistent");
    await expect(ipc.documentReload(opened.docToken)).rejects.toMatchObject({
      code: "IO",
      message: "persistent",
    });
    await expect(ipc.documentReload(opened.docToken)).rejects.toMatchObject({
      code: "IO",
    });

    ipc.clearInjectedErrors();
    await expect(ipc.documentReload(opened.docToken)).resolves.toMatchObject({
      docToken: opened.docToken,
    });
  });

  it("records close confirmation decisions", async () => {
    const ipc = new FakeIpc();
    await ipc.appCloseConfirm({ allow: false, generation: 1 });
    await ipc.appCloseConfirm({ allow: true, generation: 2 });
    expect(ipc.closeConfirmCalls).toEqual([
      { allow: false, generation: 1 },
      { allow: true, generation: 2 },
    ]);
  });

  it("records locale projections for controller tests", async () => {
    const ipc = new FakeIpc();
    const request = localeRequest();

    await ipc.appApplyLocale(request);

    expect(ipc.localeCalls).toEqual([request]);
  });

  it("stores clipboard text and counts reads and writes", async () => {
    const ipc = new FakeIpc();
    ipc.setClipboard("seed");
    await expect(ipc.clipboardReadText()).resolves.toBe("seed");
    await ipc.clipboardWriteText("next");
    await expect(ipc.clipboardReadText()).resolves.toBe("next");
    expect(ipc.clipboardReadCalls).toBe(2);
    expect(ipc.clipboardWriteCalls).toBe(1);
    expect(ipc.clipboardWrites).toEqual(["next"]);
  });

  it("injects clipboard failures through the generic fake switches", async () => {
    const ipc = new FakeIpc();
    ipc.failNext("clipboard.readText");
    await expect(ipc.clipboardReadText()).rejects.toMatchObject({ code: "IO" });
    await expect(ipc.clipboardReadText()).resolves.toBe("");
  });

  it("round-trips view state and drafts with the Rust clamp semantics", async () => {
    const ipc = new FakeIpc();

    await ipc.sessionViewStateSet("/docs/a.md", {
      anchor: -5,
      head: 12.9,
      topPos: 4,
      topOffset: 2_000_000,
      scrollLeft: -1,
      livePreviewPreferred: false,
    });
    const state = await ipc.sessionViewStateGet("/docs/a.md");
    expect(state).toMatchObject({
      anchor: 0,
      head: 12,
      topPos: 4,
      topOffset: 1_000_000,
      scrollLeft: 0,
      livePreviewPreferred: false,
    });
    expect(state?.updatedAtMs).toBeGreaterThan(0);
    await expect(ipc.sessionViewStateGet("/docs/missing.md")).resolves.toBeNull();

    const meta = await ipc.sessionDraftWrite({
      kind: "untitled",
      title: "未命名",
      text: "a😀b",
      anchor: 0,
      head: 4,
    });
    expect(meta).toMatchObject({ kind: "untitled", path: null, textUnits: 4, sizeBytes: 6 });
    await expect(ipc.sessionDraftList()).resolves.toHaveLength(1);
    await expect(ipc.sessionDraftRead(meta.id)).resolves.toMatchObject({ text: "a😀b" });

    const updated = await ipc.sessionDraftWrite({
      id: meta.id,
      kind: "named",
      path: "/docs/a.md",
      title: "a.md",
      text: "next",
      anchor: 1,
      head: 1,
    });
    expect(updated).toMatchObject({
      id: meta.id,
      kind: "untitled",
      path: null,
      createdAtMs: meta.createdAtMs,
    });

    await expect(ipc.sessionDraftDiscard(meta.id)).resolves.toBe(true);
    await expect(ipc.sessionDraftDiscard(meta.id)).resolves.toBe(false);
    await expect(ipc.sessionDraftRead(meta.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("honors per-command delay overrides", async () => {
    vi.useFakeTimers();
    try {
      const ipc = new FakeIpc({
        files: [{ path: "/docs/note.md", text: "base\n" }],
      });
      ipc.setCommandDelay(COMMANDS.documentOpen, 10);
      let settled = false;
      const pending = ipc.documentOpen().then(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(9);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await pending;
      expect(settled).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
