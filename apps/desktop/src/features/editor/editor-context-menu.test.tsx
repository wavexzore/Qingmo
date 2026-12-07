import { EditorView } from "@codemirror/view";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { detectFormatContext } from "@qingmo/editor-core";
import { ToastProvider } from "../../components/ToastHost";
import { commandRegistry } from "../commands/CommandRegistry";
import { FakeIpc } from "../../lib/ipc/fake";
import { buildFormatCommands } from "./format/formatCommands";
import { EditorContextMenu } from "./EditorContextMenu";
import { EditorSession } from "./EditorSession";
import type { FilePayload } from "@qingmo/shared";

function payload(text: string): FilePayload {
  return {
    docToken: "token-1",
    path: "/docs/note.md",
    text,
    format: { encoding: "utf8", hasBom: false, eol: "lf" },
    mixedEol: false,
    hash: "h",
    size: text.length,
    textUnits: text.length,
    mtimeMs: 1,
    readOnly: false,
    readOnlyReason: null,
  };
}

function setup(text: string, anchor = 0, head = 0, readOnly = false) {
  const session = EditorSession.create(payload(text));
  if (readOnly) {
    const readOnlyPayload = payload(text);
    readOnlyPayload.readOnly = true;
    session.replacePayload(readOnlyPayload);
  }
  const mount = document.createElement("div");
  document.body.append(mount);
  const view = new EditorView({ state: session.editorState, parent: mount });
  session.attach(view);
  view.dispatch({ selection: { anchor, head } });
  const ipc = new FakeIpc();
  const disposables = buildFormatCommands({
    session,
    ipc,
    pushToast: vi.fn(),
    t: (key) => key,
  }).map((command) => commandRegistry.register(command));
  const onClose = vi.fn();
  const restoreFocus = vi.fn();
  const context = detectFormatContext(view.state, view.state.selection.main.head, 1);
  const result = render(
    <ToastProvider>
      <EditorContextMenu
        session={session}
        anchor={{ x: 40, y: 40 }}
        context={context}
        state={view.state}
        onClose={onClose}
        restoreFocus={restoreFocus}
      />
    </ToastProvider>,
  );
  return {
    session,
    view,
    onClose,
    restoreFocus,
    result,
    cleanup: () => {
      result.unmount();
      for (const disposable of disposables) disposable.dispose();
      session.detach(view);
      view.destroy();
      mount.remove();
      session.dispose();
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

function separators(): HTMLElement[] {
  return screen.getAllByRole("separator");
}

describe("EditorContextMenu", () => {
  it("disables every write item on read-only while copy and select-all stay enabled", () => {
    const context = setup("hello\n", 0, 0, true);
    try {
      expect(screen.getByRole("menuitem", { name: /复制/ })).not.toHaveAttribute(
        "aria-disabled",
        "true",
      );
      expect(screen.getByRole("menuitem", { name: /全选/ })).not.toHaveAttribute(
        "aria-disabled",
        "true",
      );
      expect(screen.getByRole("menuitem", { name: /剪切/ })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
      expect(screen.getByRole("menuitemcheckbox", { name: /加粗/ })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
      // Every child is disabled, so the parent reports it and no longer opens.
      const paragraph = screen.getByRole("menuitem", { name: "段落" });
      expect(paragraph).toHaveAttribute("aria-disabled", "true");
      fireEvent.click(paragraph);
      expect(screen.queryByRole("menuitem", { name: /代码块/ })).toBeNull();

      fireEvent.keyDown(document.activeElement as HTMLElement, { key: "ArrowRight" });
      expect(screen.queryByRole("menuitem", { name: /代码块/ })).toBeNull();
    } finally {
      context.cleanup();
    }
  });

  it("renders mixed heading and list state as aria-checked=mixed", () => {
    const context = setup("# a\n- b\n", 0, 7);
    try {
      fireEvent.click(screen.getByRole("menuitem", { name: "段落" }));
      expect(screen.getByRole("menuitemradio", { name: /标题 1/ })).toHaveAttribute(
        "aria-checked",
        "mixed",
      );
      expect(screen.getByRole("menuitemradio", { name: /正文/ })).toHaveAttribute(
        "aria-checked",
        "mixed",
      );
      fireEvent.click(screen.getByRole("menuitem", { name: "列表" }));
      expect(screen.getByRole("menuitemradio", { name: /无序列表/ })).toHaveAttribute(
        "aria-checked",
        "mixed",
      );
    } finally {
      context.cleanup();
    }
  });

  it("shows the insert group only outside links and the link group inside links", () => {
    const prose = setup("hello\n", 0, 0);
    try {
      expect(screen.getByRole("menuitem", { name: /插入链接/ })).toBeInTheDocument();
      expect(screen.queryByRole("menuitem", { name: /打开链接/ })).not.toBeInTheDocument();
    } finally {
      prose.cleanup();
    }

    const link = setup("[label](https://e.test)\n", 2, 2);
    try {
      expect(screen.getByRole("menuitem", { name: /打开链接/ })).toBeInTheDocument();
      expect(screen.getByRole("menuitem", { name: /复制链接地址/ })).toBeInTheDocument();
      expect(screen.getByRole("menuitem", { name: /编辑链接/ })).toBeInTheDocument();
      expect(screen.queryByRole("menuitem", { name: /插入链接/ })).not.toBeInTheDocument();
    } finally {
      link.cleanup();
    }
  });

  it("does not render consecutive separators in the fixed tree", () => {
    const context = setup("hello\n", 0, 0);
    try {
      const items = separators();
      expect(items.length).toBeGreaterThan(0);
      for (let index = 1; index < items.length; index += 1) {
        expect(items[index]?.previousElementSibling?.getAttribute("role")).not.toBe("separator");
      }
    } finally {
      context.cleanup();
    }
  });

  it("closes on a document change", () => {
    const context = setup("hello\n", 0, 0);
    try {
      context.session.insertDocumentText("changed\n");
      expect(context.onClose).toHaveBeenCalledWith("scroll");
    } finally {
      context.cleanup();
    }
  });

  it("closes when a reload replaces the payload with identical text", () => {
    const context = setup("hello\n", 0, 0);
    try {
      act(() => {
        context.session.replacePayload(payload("hello\n"));
      });
      expect(context.onClose).toHaveBeenCalledWith("scroll");
    } finally {
      context.cleanup();
    }
  });

  it("pushes an error toast when the command fails", async () => {
    const context = setup("hello\n", 0, 5);
    try {
      vi.spyOn(context.session, "edit").mockImplementation(() => {
        throw { code: "IO", message: "boom" };
      });
      fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /加粗/ }));
      await waitFor(() => expect(screen.getByRole("status")).toBeInTheDocument());
      expect(context.onClose).toHaveBeenCalledWith("select");
    } finally {
      context.cleanup();
    }
  });

  it("executes a command and closes before running it", async () => {
    const context = setup("hello\n", 0, 5);
    try {
      fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /加粗/ }));
      expect(context.onClose).toHaveBeenCalledWith("select");
      await waitFor(() => expect(context.session.readText()).toBe("**hello**\n"));
    } finally {
      context.cleanup();
    }
  });
});
