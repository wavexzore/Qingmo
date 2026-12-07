import { EditorView } from "@codemirror/view";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { openContextMenuAtCaret } from "./contextMenuHandle";
import { ToastProvider } from "../../components/ToastHost";
import { EditorContextSurface, posAtCoordsWithSide } from "./EditorContextSurface";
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
  it("reads the right side of a widget when the pointer hits a widget buffer", () => {
    const context = setup();
    const { editor } = context;
    try {
      vi.spyOn(editor, "posAtCoords").mockReturnValue(3);
      const widget = document.createElement("span");
      widget.className = "cm-widgetBuffer";
      document.body.append(widget);
      const hit = vi.fn(() => widget);
      Object.defineProperty(document, "elementFromPoint", { configurable: true, value: hit });
      expect(posAtCoordsWithSide(editor, 10, 10)).toEqual({ pos: 3, assoc: 1 });

      hit.mockReturnValue(document.body);
      vi.spyOn(editor, "coordsAtPos").mockReturnValue({
        left: 0,
        right: 10,
        top: 0,
        bottom: 10,
        width: 10,
        height: 10,
        x: 0,
        y: 0,
      } as DOMRect);
      expect(posAtCoordsWithSide(editor, 9, 10)).toEqual({ pos: 3, assoc: 1 });
      expect(posAtCoordsWithSide(editor, 1, 10)).toEqual({ pos: 3, assoc: -1 });
      widget.remove();
    } finally {
      teardown(context);
    }
  });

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

  it("drops an open menu when the next right-click lands in a native region", async () => {
    const doc = "prose\n\n```\ncode\n```\n";
    const context = setup(doc);
    const { editor } = context;
    try {
      const coords = vi.spyOn(editor, "posAtCoords").mockReturnValue(1);
      fireEvent.mouseDown(editor.contentDOM, { button: 2, clientX: 40, clientY: 50 });
      await screen.findByRole("menu");

      coords.mockReturnValue(doc.indexOf("code"));
      fireEvent.mouseDown(editor.contentDOM, { button: 2, clientX: 40, clientY: 90 });
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();

      const native = fireEvent.contextMenu(editor.contentDOM, { clientX: 40, clientY: 90 });
      expect(native).toBe(true);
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

  it("does not reopen the menu when the pointer is inside a submenu", async () => {
    const context = setup();
    try {
      vi.spyOn(context.editor, "posAtCoords").mockReturnValue(1);
      fireEvent.mouseDown(context.editor.contentDOM, { button: 2, clientX: 40, clientY: 50 });
      await screen.findByRole("menu", { name: "格式" });

      const submenu = document.createElement("div");
      submenu.dataset.qmSubmenu = "true";
      document.body.append(submenu);
      try {
        const hit = vi.spyOn(context.editor, "posAtCoords").mockClear();
        fireEvent.mouseDown(submenu, { button: 2, clientX: 10, clientY: 10 });
        expect(hit).not.toHaveBeenCalled();
        expect(screen.getByRole("menu", { name: "格式" })).toBeInTheDocument();
      } finally {
        submenu.remove();
      }
    } finally {
      teardown(context);
    }
  });

  it("closes the menu and focuses the next session on swap", async () => {
    const first = setup();
    const nextSession = EditorSession.createUntitled("draft-b");
    const mount = document.createElement("div");
    document.body.append(mount);
    const nextView = new EditorView({ state: nextSession.editorState, parent: mount });
    nextSession.attach(nextView);
    try {
      vi.spyOn(first.editor, "posAtCoords").mockReturnValue(1);
      fireEvent.mouseDown(first.editor.contentDOM, { button: 2, clientX: 40, clientY: 50 });
      await screen.findByRole("menu");

      first.view.rerender(
        <ToastProvider>
          <EditorContextSurface session={nextSession}>
            <div className="qm-minimap" data-testid="minimap" />
            <div data-testid="editor-mount" />
          </EditorContextSurface>
        </ToastProvider>,
      );
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
      expect(nextView.hasFocus).toBe(true);
    } finally {
      nextSession.detach(nextView);
      nextView.destroy();
      mount.remove();
      nextSession.dispose();
      teardown(first);
    }
  });

  it("drops an open menu on a minimap right-click and keeps the native menu", async () => {
    const context = setup();
    try {
      vi.spyOn(context.editor, "posAtCoords").mockReturnValue(1);
      fireEvent.mouseDown(context.editor.contentDOM, { button: 2, clientX: 40, clientY: 50 });
      await screen.findByRole("menu");

      const minimap = screen.getByTestId("minimap");
      fireEvent.mouseDown(minimap, { button: 2, clientX: 10, clientY: 10 });
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
      expect(fireEvent.contextMenu(minimap, { clientX: 10, clientY: 10 })).toBe(true);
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
