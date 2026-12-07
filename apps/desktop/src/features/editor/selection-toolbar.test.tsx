import { EditorSelection, EditorState, StateEffect } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ToastProvider } from "../../components/ToastHost";
import { FakeIpc } from "../../lib/ipc/fake";
import { commandRegistry } from "../commands/CommandRegistry";
import { EditorContextSurface } from "./EditorContextSurface";
import { EditorSession } from "./EditorSession";
import { buildFormatCommands } from "./format/formatCommands";
import { filePayload } from "./testing/filePayload";
const payload = (text: string, readOnly = false) => filePayload({ text, readOnly });
function setup(text = "hello world", readOnly = false) {
  Object.defineProperty(navigator, "platform", { configurable: true, value: "MacIntel" });
  const session = EditorSession.create(payload(text, readOnly));
  const mount = document.createElement("div");
  document.body.append(mount);
  const view = new EditorView({ state: session.editorState, parent: mount });
  session.attach(view);
  const ipc = new FakeIpc();
  const disposables = buildFormatCommands({
    session,
    ipc,
    pushToast: vi.fn(),
    t: (key) => key,
  }).map((command) => commandRegistry.register(command));

  vi.spyOn(view, "coordsAtPos").mockImplementation((pos: number) => {
    const left = 100 + pos;
    const top = 200;
    return {
      left,
      right: left + 4,
      top,
      bottom: top + 16,
      width: 4,
      height: 16,
      x: left,
      y: top,
    } as DOMRect;
  });
  vi.spyOn(view, "posAtCoords").mockReturnValue(2);

  const result = render(
    <ToastProvider>
      <EditorContextSurface session={session}>
        <div data-testid="editor-mount" />
      </EditorContextSurface>
    </ToastProvider>,
  );
  return {
    session,
    view,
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

function select(view: EditorView, from: number, to: number): void {
  act(() => {
    view.dispatch({ selection: { anchor: from, head: to } });
    view.focus();
  });
}

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

function drag(): void {
  fireEvent.pointerDown(document, { button: 0 });
  fireEvent.pointerUp(document, { button: 0 });
  act(() => {
    vi.advanceTimersByTime(200);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("selection toolbar trigger", () => {
  it("appears after a drag-selection delay and hides for empty selections", () => {
    const context = setup();
    try {
      select(context.view, 0, 5);
      drag();
      expect(screen.getByRole("toolbar", { name: "行内格式" })).toBeInTheDocument();

      select(context.view, 3, 3);
      expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();
    } finally {
      context.cleanup();
    }
  });

  it("stays hidden in a fenced code block and during IME composition", () => {
    const fenced = setup("```\ncode here\n```\n");
    try {
      select(fenced.view, 5, 9);
      expect(fenced.view.state.selection.main.empty).toBe(false);
      drag();
      expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();
    } finally {
      fenced.cleanup();
    }

    const context = setup();
    try {
      select(context.view, 0, 5);
      Object.defineProperty(context.view, "composing", { configurable: true, value: true });
      drag();
      expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();
    } finally {
      context.cleanup();
    }
  });

  it("does not appear before the delay finishes", () => {
    const context = setup();
    try {
      select(context.view, 0, 5);
      fireEvent.pointerDown(document, { button: 0 });
      fireEvent.pointerUp(document, { button: 0 });
      act(() => {
        vi.advanceTimersByTime(100);
      });
      expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();
      act(() => {
        vi.advanceTimersByTime(60);
      });
      expect(screen.getByRole("toolbar")).toBeInTheDocument();
    } finally {
      context.cleanup();
    }
  });

  it("shows after a keyboard selection", () => {
    const context = setup();
    try {
      select(context.view, 0, 5);
      fireEvent.keyUp(window, { key: "ArrowRight", shiftKey: true });
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(screen.getByRole("toolbar")).toBeInTheDocument();
    } finally {
      context.cleanup();
    }
  });

  it("keeps editor focus when it appears so typing continues", () => {
    const context = setup();
    try {
      select(context.view, 0, 5);
      drag();
      expect(screen.getByRole("toolbar")).toBeInTheDocument();
      expect(context.view.hasFocus).toBe(true);
    } finally {
      context.cleanup();
    }
  });

  it("places above the union rect and keeps the tail on the selection center", () => {
    const context = setup();
    try {
      select(context.view, 0, 5);
      drag();
      const toolbar = screen.getByRole("toolbar");
      expect(toolbar).toHaveAttribute("data-side", "top");
      expect(parseFloat(toolbar.style.top)).toBeLessThan(200);
      const tail = toolbar.querySelector<HTMLElement>("[data-toolbar-tail]");
      expect(tail?.style.bottom).toBe("-5px");
    } finally {
      context.cleanup();
    }
  });

  it("flips below a tall H1 selection that has no room above", () => {
    const context = setup("# hello\n");
    try {
      vi.spyOn(context.view, "coordsAtPos").mockImplementation((pos: number) => {
        const left = 100 + pos;
        return {
          left,
          right: left + 4,
          top: 4,
          bottom: 60,
          width: 4,
          height: 56,
          x: left,
          y: 4,
        } as DOMRect;
      });
      select(context.view, 2, 7);
      drag();
      const toolbar = screen.getByRole("toolbar");
      expect(toolbar).toHaveAttribute("data-side", "bottom");
      expect(parseFloat(toolbar.style.top)).toBeGreaterThanOrEqual(68);
      const tail = toolbar.querySelector<HTMLElement>("[data-toolbar-tail]");
      expect(tail?.style.top).toBe("-5px");
    } finally {
      context.cleanup();
    }
  });

  it("shows a disabled toolbar on read-only and pulls focus into the editor", () => {
    const context = setup("hello", true);
    try {
      act(() => {
        context.view.dispatch({ selection: { anchor: 0, head: 5 } });
      });
      // Read-only contenteditable=false does not take focus from a click.
      context.view.contentDOM.blur();
      expect(context.view.hasFocus).toBe(false);
      drag();
      const toolbar = screen.getByRole("toolbar");
      expect(toolbar).toBeInTheDocument();
      expect(context.view.hasFocus).toBe(true);
      for (const button of screen.getAllByRole("button")) {
        expect(button).toBeDisabled();
      }
    } finally {
      context.cleanup();
    }
  });
});

describe("selection toolbar projection", () => {
  it("keeps the designed button order", () => {
    const context = setup();
    try {
      select(context.view, 0, 5);
      drag();
      expect(
        screen.getAllByRole("button").map((button) => button.getAttribute("aria-label")),
      ).toEqual(["链接", "加粗", "斜体", "删除线", "行内代码", "高亮", "清除格式", "更多"]);
    } finally {
      context.cleanup();
    }
  });
});

describe("selection toolbar interactions", () => {
  it("keeps the selection and the toolbar while toggling formatting", async () => {
    const context = setup();
    try {
      select(context.view, 0, 5);
      drag();
      fireEvent.click(screen.getByRole("button", { name: /加粗/ }));
      await flush();
      expect(context.session.readText()).toBe("**hello** world");
      expect(context.view.state.selection.main.empty).toBe(false);
      expect(screen.getByRole("toolbar")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: /斜体/ }));
      await flush();
      expect(context.session.readText()).toBe("***hello*** world");
      expect(context.view.state.selection.main.empty).toBe(false);
    } finally {
      context.cleanup();
    }
  });

  it("restores a selection even if a command collapses it", async () => {
    const context = setup();
    try {
      select(context.view, 0, 5);
      drag();
      const original = context.session.edit.bind(context.session);
      vi.spyOn(context.session, "edit").mockImplementation((spec) => {
        const result = original(spec);
        act(() => {
          context.view.dispatch({ selection: { anchor: 0 } });
        });
        return result;
      });
      fireEvent.click(screen.getByRole("button", { name: /清除格式/ }));
      await flush();
      expect(context.view.state.selection.main.from).toBe(0);
      expect(context.view.state.selection.main.to).toBe(5);
    } finally {
      context.cleanup();
    }
  });

  it("keeps a live selection through bold, unbold, italic and clear", async () => {
    const context = setup("hello world");
    try {
      select(context.view, 0, 5);
      drag();
      const step = async (name: RegExp) => {
        fireEvent.click(screen.getByRole("button", { name }));
        await flush();
        expect(context.view.state.selection.main.empty).toBe(false);
        expect(screen.getByRole("toolbar")).toBeInTheDocument();
      };
      await step(/加粗/);
      expect(context.session.readText()).toBe("**hello** world");
      await step(/加粗/);
      expect(context.session.readText()).toBe("hello world");
      await step(/斜体/);
      expect(context.session.readText()).toBe("*hello* world");
      await step(/清除格式/);
      expect(context.session.readText()).toBe("hello world");
    } finally {
      context.cleanup();
    }
  });

  it("roves with arrows and activates with Enter", async () => {
    const context = setup();
    try {
      select(context.view, 0, 5);
      drag();
      const first = screen.getByRole("button", { name: /^链接$/ });
      first.focus();
      fireEvent.keyDown(first, { key: "ArrowRight" });
      const second = screen.getByRole("button", { name: /加粗/ });
      expect(second).toHaveFocus();
      fireEvent.keyDown(second, { key: "Enter" });
      await flush();
      expect(context.session.readText()).toBe("**hello** world");
    } finally {
      context.cleanup();
    }
  });

  it("closes on Escape and returns focus to the editor", () => {
    const context = setup();
    try {
      select(context.view, 0, 5);
      drag();
      fireEvent.keyDown(screen.getByRole("toolbar"), { key: "Escape" });
      expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();
      expect(context.view.hasFocus).toBe(true);
    } finally {
      context.cleanup();
    }
  });

  it("stays visible for a secondary-only selection and bolds both ranges", async () => {
    const context = setup("hello world");
    try {
      act(() => {
        context.view.dispatch({
          effects: StateEffect.appendConfig.of(EditorState.allowMultipleSelections.of(true)),
        });
        context.view.dispatch({
          selection: EditorSelection.create([
            EditorSelection.range(0, 5),
            EditorSelection.range(6, 11),
          ]),
        });
        context.view.focus();
      });
      drag();
      expect(screen.getByRole("toolbar")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: /加粗/ }));
      await flush();
      expect(context.session.readText()).toBe("**hello** **world**");
      expect(context.view.state.selection.ranges).toHaveLength(2);
      for (const range of context.view.state.selection.ranges) expect(range.empty).toBe(false);
    } finally {
      context.cleanup();
    }
  });

  it("closes when the payload is replaced by a reload", async () => {
    const context = setup();
    try {
      select(context.view, 0, 5);
      drag();
      expect(screen.getByRole("toolbar")).toBeInTheDocument();

      act(() => {
        context.session.replacePayload(payload("new text"));
      });
      await flush();
      expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();
    } finally {
      context.cleanup();
    }
  });

  it("keeps focus in an external input on a read-only document", () => {
    const context = setup("hello world", true);
    const input = document.createElement("input");
    document.body.append(input);
    try {
      select(context.view, 0, 5);
      input.focus();
      fireEvent.pointerDown(input, { button: 0 });
      fireEvent.pointerUp(input, { button: 0 });
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(document.activeElement).toBe(input);
      expect(screen.getByRole("toolbar")).toBeInTheDocument();
    } finally {
      input.remove();
      context.cleanup();
    }
  });

  it("returns focus to the editor after a mouse click so typing continues", async () => {
    const context = setup("hello world");
    try {
      select(context.view, 0, 5);
      drag();
      fireEvent.click(screen.getByRole("button", { name: /斜体/ }));
      await flush();
      expect(context.session.readText()).toBe("*hello* world");
      expect(context.view.hasFocus).toBe(true);

      fireEvent.keyDown(context.view.contentDOM, { key: "Q" });
      fireEvent.input(context.view.contentDOM);
      expect(screen.getByRole("toolbar")).toBeInTheDocument();
    } finally {
      context.cleanup();
    }
  });

  it("returns focus to the editor after keyboard activation", async () => {
    const context = setup();
    try {
      select(context.view, 0, 5);
      drag();
      const first = screen.getByRole("button", { name: /^链接$/ });
      first.focus();
      fireEvent.keyDown(first, { key: "ArrowRight" });
      const second = screen.getByRole("button", { name: /加粗/ });
      expect(second).toHaveFocus();
      fireEvent.keyDown(second, { key: "Enter" });
      await flush();
      expect(context.view.hasFocus).toBe(true);
    } finally {
      context.cleanup();
    }
  });

  it("returns focus when it unmounts while a button has focus", () => {
    const context = setup();
    try {
      select(context.view, 0, 5);
      drag();
      screen.getByRole("button", { name: /加粗/ }).focus();
      context.result.unmount();
      expect(context.view.hasFocus).toBe(true);
    } finally {
      context.cleanup();
    }
  });

  it("closes on Tab and returns focus to the editor", () => {
    const context = setup();
    try {
      select(context.view, 0, 5);
      drag();
      fireEvent.keyDown(screen.getByRole("toolbar"), { key: "Tab" });
      expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();
      expect(context.view.hasFocus).toBe(true);
    } finally {
      context.cleanup();
    }
  });

  it("hides on scroll and outside pointerdown", () => {
    const context = setup();
    try {
      select(context.view, 0, 5);
      drag();
      fireEvent.scroll(window);
      expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();

      drag();
      fireEvent.pointerDown(document.body);
      expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();
    } finally {
      context.cleanup();
    }
  });

  it("hands off to the full menu through More", async () => {
    const context = setup();
    try {
      select(context.view, 0, 5);
      drag();
      fireEvent.click(screen.getByRole("button", { name: "更多" }));
      expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();
      expect(screen.getByRole("menu", { name: "格式" })).toBeInTheDocument();
    } finally {
      context.cleanup();
    }
  });
});
