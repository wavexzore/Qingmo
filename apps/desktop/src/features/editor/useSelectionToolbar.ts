import { useCallback, useEffect, useRef, useState } from "react";

import { detectFormatContext, type FormatContext } from "@qingmo/editor-core";

import type { EditorSession } from "./EditorSession";

export interface ToolbarRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ToolbarState {
  rect: ToolbarRect;
  context: FormatContext;
  state: EditorSession["editorState"];
}

const SHOW_DELAY_MS = 140;

function unionRect(view: NonNullable<EditorSession["attachedView"]>): ToolbarRect | null {
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const range of view.state.selection.ranges) {
    const head = view.coordsAtPos(range.head);
    const anchor = view.coordsAtPos(range.anchor);
    for (const rect of [head, anchor]) {
      if (!rect) continue;
      left = Math.min(left, rect.left);
      right = Math.max(right, rect.right);
      top = Math.min(top, rect.top);
      bottom = Math.max(bottom, rect.bottom);
    }
  }
  return left === Number.POSITIVE_INFINITY ? null : { left, top, right, bottom };
}

/**
 * Owns the 140ms selection-toolbar trigger and its dismissal sources. The
 * component only renders; every hide path funnels through `close`.
 */
export function useSelectionToolbar(session: EditorSession, menuOpen: boolean) {
  const [data, setData] = useState<ToolbarState | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragging = useRef(false);
  const selfEdit = useRef(false);

  const clearTimer = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);

  const close = useCallback(() => {
    clearTimer();
    setData(null);
  }, [clearTimer]);

  useEffect(() => {
    // Switching apps leaves the bar floating over a window the user is no
    // longer in, same as the context menu.
    const onBlur = () => close();
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, [close]);

  // A session swap keeps the old rect/context in state; the bar would float
  // over the new document and format the wrong offsets.
  useEffect(() => {
    close();
    dragging.current = false;
    selfEdit.current = false;
  }, [close, session]);

  const schedule = useCallback(() => {
    clearTimer();
    timer.current = setTimeout(() => {
      timer.current = null;
      // The toolbar is hidden while the context menu is open; re-running it
      // would refocus the editor and steal the menu's roving focus.
      if (menuOpen) return;
      const view = session.attachedView;
      if (!view) return;
      if (view.composing || view.state.selection.ranges.every((range) => range.empty)) return;
      // Read-only contenteditable=false does not take focus from a click; pull
      // it in so the toolbar keyboard contract still works. An external input
      // keeps its focus, otherwise typing there would be pulled back here.
      if (!view.hasFocus) {
        const active = document.activeElement;
        const external =
          active instanceof Element &&
          active !== document.body &&
          !view.dom.contains(active) &&
          active.matches("input, textarea, select, [contenteditable='true']");
        if (!view.state.readOnly) return;
        if (!external) view.focus();
      }
      const head = view.state.selection.main.head;
      let context: FormatContext;
      try {
        context = detectFormatContext(view.state, head, 1);
      } catch {
        return;
      }
      if (context.region !== "prose" && context.region !== "link") return;
      const rect = unionRect(view);
      if (!rect) return;
      setData({ rect, context, state: view.state });
    }, SHOW_DELAY_MS);
  }, [clearTimer, menuOpen, session]);

  useEffect(() => {
    if (menuOpen) close();
  }, [close, menuOpen]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (target instanceof Element && target.closest("[data-selection-toolbar]")) return;
      dragging.current = event.button === 0;
      close();
    };
    const onPointerUp = (event: PointerEvent): void => {
      if (event.button !== 0 || !dragging.current) return;
      dragging.current = false;
      schedule();
    };
    const onKeyUp = (event: KeyboardEvent): void => {
      if (event.isComposing) return;
      if (event.key.startsWith("Arrow") || event.shiftKey || event.key === "a") schedule();
    };
    const onScroll = (): void => close();
    const onResize = (): void => close();

    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("pointerup", onPointerUp, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      clearTimer();
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("pointerup", onPointerUp, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [clearTimer, close, schedule]);

  useEffect(
    () =>
      session.subscribe(() => {
        const view = session.attachedView;
        if (!view || view.state.selection.ranges.every((range) => range.empty)) close();
      }),
    [close, session],
  );

  useEffect(() => session.onPayloadReplaced(close), [close, session]);

  useEffect(
    () =>
      session.onDocChanged(() => {
        if (selfEdit.current) return;
        close();
      }),
    [close, session],
  );

  return { data, close, selfEdit };
}
