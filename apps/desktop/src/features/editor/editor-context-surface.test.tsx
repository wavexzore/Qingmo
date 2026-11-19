import { EditorView } from "@codemirror/view";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { openContextMenuAtCaret } from "./contextMenuHandle";
import { ToastProvider } from "../../components/ToastHost";
import { EditorContextSurface } from "./EditorContextSurface";
import { EditorSession } from "./EditorSession";

function setup(doc = "# Hello\n\nbody\n") {
  Object.defineProperty(navigator, "platform", { configurable: true, value: "MacIntel" });
  const session = EditorSession.createUntitled("draft", { initialText: doc });
  const view = render(
    <ToastProvider>
      <EditorContextSurface session={session}>
        <div className="qm-minimap" data-testid="minimap" />
        <div data-testid="editor-mount" />
      </EditorContextSurface>
    </ToastProvider>,
  );
  const mount = screen.getByTestId("editor-mount");
  const editor = new EditorView({ state: session.editorState, parent: mount });
  session.attach(editor);
  return { session, editor, view };
}

function teardown(context: ReturnType<typeof setup>): void {
  context.session.detach(context.editor);
  context.editor.destroy();
  context.session.dispose();
  context.view.unmount();
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("EditorContextSurface", () => {
  it("opens on prose right-click and keeps a selection containing the pointer", async () => {
    const context = setup();
    const { editor } = context;
    try {
      editor.dispatch({ selection: { anchor: 1, head: 5 } });
      vi.spyOn(editor, "posAtCoords").mockReturnValue(2);

      fireEvent.mouseDown(editor.contentDOM, { button: 2, clientX: 40, clientY: 50 });
      await screen.findByRole("menu", { name: "格式" });

      expect(editor.state.selection.main).toMatchObject({ from: 1, to: 5 });
      expect(screen.getByRole("menu")).toBeInTheDocument();
    } finally {
      teardown(context);
    }
  });

  it("lets code blocks use the native menu", () => {
    const context = setup("```\nconst a = 1\n```\n");
    const { editor } = context;
    try {
      vi.spyOn(editor, "posAtCoords").mockReturnValue(6);
      fireEvent.mouseDown(editor.contentDOM, { button: 2, clientX: 40, clientY: 50 });
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    } finally {
      teardown(context);
    }
  });

  it("closes on Shift+right-click without opening another menu", async () => {
    const context = setup();
    const { editor } = context;
    try {
      vi.spyOn(editor, "posAtCoords").mockReturnValue(2);
      fireEvent.mouseDown(editor.contentDOM, { button: 2, clientX: 40, clientY: 50 });
      await screen.findByRole("menu");

      fireEvent.mouseDown(editor.contentDOM, {
        button: 2,
        shiftKey: true,
        clientX: 40,
        clientY: 50,
      });
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    } finally {
      teardown(context);
    }
  });

  it("does not open the menu for Ctrl+click on an openable link", () => {
    const context = setup("[label](https://e.test)\n");
    const { editor } = context;
    try {
      vi.spyOn(editor, "posAtCoords").mockReturnValue(2);
      fireEvent.mouseDown(editor.contentDOM, {
        button: 0,
        ctrlKey: true,
        clientX: 40,
        clientY: 50,
      });
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();

      const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      editor.contentDOM.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    } finally {
      teardown(context);
    }
  });

  it("opens at the caret for keyboard contextmenu and the registry handle", async () => {
    const context = setup();
    const { editor } = context;
    try {
      vi.spyOn(editor, "posAtCoords").mockReturnValue(2);
      editor.dispatch({ selection: { anchor: 2 } });
      const event = new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: 0,
        clientY: 0,
      });
      editor.contentDOM.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      await screen.findByRole("menu");
      fireEvent.keyDown(window, { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());

      expect(openContextMenuAtCaret()).toBe(true);
      await screen.findByRole("menu");
    } finally {
      teardown(context);
    }
  });

  it("ignores right-clicks on the minimap", () => {
    const context = setup();
    try {
      fireEvent.mouseDown(screen.getByTestId("minimap"), {
        button: 2,
        clientX: 10,
        clientY: 10,
      });
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    } finally {
      teardown(context);
    }
  });

  it("closes on an outside pointerdown", async () => {
    const context = setup();
    const { editor } = context;
    try {
      vi.spyOn(editor, "posAtCoords").mockReturnValue(2);
      fireEvent.mouseDown(editor.contentDOM, { button: 2, clientX: 40, clientY: 50 });
      await screen.findByRole("menu");

      fireEvent.pointerDown(document.body);
      await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    } finally {
      teardown(context);
    }
  });
});
