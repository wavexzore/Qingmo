import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";

import { detectFormatContext, isOpenableHref, type FormatContext } from "@qingmo/editor-core";
import { EditorView } from "@codemirror/view";
import type { MenuCloseReason } from "@qingmo/ui";

import { isMacLike } from "../commands/keybindings";
import { clearContextMenuHandle, setContextMenuHandle } from "./contextMenuHandle";
import type { EditorSession } from "./EditorSession";
import { EditorContextMenu } from "./EditorContextMenu";
import { EditorSelectionToolbar } from "./EditorSelectionToolbar";
import { useSelectionToolbar } from "./useSelectionToolbar";

type Gesture = "menu" | "link" | null;

interface OpenState {
  x: number;
  y: number;
  context: FormatContext;
  state: EditorView["state"];
}

export interface PosAtCoordsWithSide {
  pos: number;
  assoc: -1 | 1;
}

/**
 * Resolves pointer coordinates and picks the association side. Widgets consume
 * their own geometry, so the left half must still resolve into the widget.
 */
export function posAtCoordsWithSide(
  view: EditorView,
  x: number,
  y: number,
): PosAtCoordsWithSide | null {
  const pos = view.posAtCoords({ x, y });
  if (pos == null) return null;
  const element =
    typeof document.elementFromPoint === "function" ? document.elementFromPoint(x, y) : null;
  if (
    element instanceof Element &&
    element.closest("[contenteditable='false'], .cm-widgetBuffer") !== null
  ) {
    return { pos, assoc: 1 };
  }
  let rect: { left: number; right: number } | null = null;
  try {
    rect = view.coordsAtPos(pos);
  } catch {
    rect = null;
  }
  const assoc = rect && x >= (rect.left + rect.right) / 2 ? 1 : -1;
  return { pos, assoc };
}

/** The shared gate used by mousedown and the native contextmenu event. */
export function resolveContextAt(
  view: EditorView,
  x: number,
  y: number,
): { pos: number; context: FormatContext } | null {
  const hit = posAtCoordsWithSide(view, x, y);
  if (!hit) return null;
  try {
    const context = detectFormatContext(view.state, hit.pos, hit.assoc);
    return context.region === "prose" || context.region === "link"
      ? { pos: hit.pos, context }
      : null;
  } catch {
    return null;
  }
}

/**
 * Owns the editor-area context menu gate. Prose and links are taken over;
 * special blocks, Shift+right-click and the minimap fall through to the
 * platform menu.
 */
export function EditorContextSurface({
  session,
  children,
}: {
  session: EditorSession;
  children: ReactNode;
}) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<OpenState | null>(null);
  const openRef = useRef<OpenState | null>(null);
  const gestureRef = useRef<Gesture>(null);
  const toolbar = useSelectionToolbar(session, open !== null);

  const close = useCallback(
    (reason: MenuCloseReason = "outside"): void => {
      if (!openRef.current) return;
      openRef.current = null;
      setOpen(null);
      // Menu normally owns the focus hand-back; when the parent closes it
      // (document change, session swap) the menu never sees close(), so the
      // caret would be stranded on <body>.
      if (reason !== "outside") session.attachedView?.focus();
    },
    [session],
  );

  const openAt = useCallback(
    (x: number, y: number, context: FormatContext, state: OpenState["state"]): void => {
      if (openRef.current) close();
      const next = { x, y, context, state };
      openRef.current = next;
      setOpen(next);
    },
    [close],
  );

  const caretAnchor = useCallback((view: EditorView, pos: number): { x: number; y: number } => {
    try {
      const rect = view.coordsAtPos(pos);
      if (rect) return { x: rect.left, y: rect.bottom + 2 };
    } catch {
      // jsdom and detached views have no geometry.
    }
    const wrapper = wrapperRef.current?.getBoundingClientRect();
    return { x: (wrapper?.left ?? 0) + 2, y: (wrapper?.top ?? 0) + 2 };
  }, []);

  const openAtCaret = useCallback((): boolean => {
    const view = session.attachedView;
    if (!view) return false;
    const pos = view.state.selection.main.head;
    let context: FormatContext;
    try {
      context = detectFormatContext(view.state, pos, 1);
    } catch {
      return false;
    }
    if (context.region !== "prose" && context.region !== "link") return false;
    const anchor = caretAnchor(view, pos);
    openAt(anchor.x, anchor.y, context, view.state);
    return true;
  }, [caretAnchor, openAt, session]);

  useEffect(() => {
    setContextMenuHandle(openAtCaret);
    return () => clearContextMenuHandle(openAtCaret);
  }, [openAtCaret]);

  // A fresh session (⌘O, session swap) invalidates anchor, context and the
  // checked snapshot; the surface is not remounted, so drop the menu here.
  useEffect(() => {
    // A swap must also hand focus to the new view; "outside" would leave it on
    // <body> because no click moved it.
    close("scroll");
  }, [close, session]);

  // Watcher reloads swap the whole EditorState through `view.setState`, which
  // bypasses the update listener and therefore `onDocChanged`. Compare the
  // captured state instead of relying on the doc-change event.
  useEffect(
    () =>
      session.subscribe(() => {
        const current = session.attachedView?.state;
        if (openRef.current && current && openRef.current.state !== current) close("scroll");
      }),
    [close, session],
  );

  const onMouseDownCapture = (event: ReactMouseEvent<HTMLDivElement>): void => {
    if (event.button === 2 && event.shiftKey) {
      gestureRef.current = null;
      if (openRef.current) close();
      return;
    }
    const secondary = event.button === 2 || (event.button === 0 && event.ctrlKey && isMacLike());
    if (!secondary) {
      gestureRef.current = null;
      return;
    }
    if (event.target instanceof Element && event.target.closest(".qm-minimap")) {
      if (openRef.current) close("outside");
      gestureRef.current = null;
      return;
    }

    // The menu and toolbar portal to <body>; their React events still bubble
    // through this capture handler, where their coordinates mean nothing.
    if (
      event.target instanceof Element &&
      event.target.closest("[data-qm-menu], [data-qm-submenu], [data-selection-toolbar]")
    ) {
      gestureRef.current = null;
      return;
    }

    const view = session.attachedView;
    if (!view) return;
    const resolved = resolveContextAt(view, event.clientX, event.clientY);
    if (!resolved) {
      // Native region (fence, table, math): an open menu has to go, otherwise
      // the user sees both it and the native menu.
      if (openRef.current) close("outside");
      gestureRef.current = null;
      return;
    }

    if (event.button === 0 && resolved.context.link && isOpenableHref(resolved.context.link.href)) {
      if (openRef.current) close();
      gestureRef.current = "link";
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    gestureRef.current = "menu";
    session.selectForContextMenu(resolved.pos);
    view.focus();
    openAt(event.clientX, event.clientY, resolved.context, view.state);
  };

  const onContextMenu = (event: ReactMouseEvent<HTMLDivElement>): void => {
    // The minimap keeps the native menu even while a format menu is open.
    if (event.target instanceof Element && event.target.closest(".qm-minimap")) {
      if (openRef.current) close("outside");
      return;
    }
    if (openRef.current) {
      event.preventDefault();
      gestureRef.current = null;
      return;
    }
    const gesture = gestureRef.current;
    gestureRef.current = null;
    if (gesture === "menu" || gesture === "link") {
      event.preventDefault();
      return;
    }
    if (event.shiftKey) return;

    const view = session.attachedView;
    if (!view) return;
    if (event.clientX !== 0 || event.clientY !== 0) {
      const resolved = resolveContextAt(view, event.clientX, event.clientY);
      if (!resolved) return;
      event.preventDefault();
      session.selectForContextMenu(resolved.pos);
      view.focus();
      openAt(event.clientX, event.clientY, resolved.context, view.state);
      return;
    }

    const pos = view.state.selection.main.head;
    let context: FormatContext;
    try {
      context = detectFormatContext(view.state, pos, 1);
    } catch {
      return;
    }
    if (context.region !== "prose" && context.region !== "link") return;
    event.preventDefault();
    const anchor = caretAnchor(view, pos);
    openAt(anchor.x, anchor.y, context, view.state);
  };

  return (
    <div
      ref={wrapperRef}
      className="relative h-full min-h-0"
      onMouseDownCapture={onMouseDownCapture}
      onContextMenu={onContextMenu}
    >
      {children}
      {toolbar.data && !open ? (
        <EditorSelectionToolbar
          session={session}
          rect={toolbar.data.rect}
          context={toolbar.data.context}
          state={toolbar.data.state}
          onClose={toolbar.close}
          markSelfEdit={(active) => {
            toolbar.selfEdit.current = active;
          }}
          onMore={(anchor, context, state) => {
            toolbar.close();
            openAt(anchor.x, anchor.y, context, state);
          }}
          restoreFocus={() => session.attachedView?.focus()}
        />
      ) : null}
      {open ? (
        <EditorContextMenu
          session={session}
          anchor={{ x: open.x, y: open.y }}
          state={open.state}
          context={open.context}
          onClose={close}
          restoreFocus={() => session.attachedView?.focus()}
        />
      ) : null}
    </div>
  );
}
