import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { EditorSelection } from "@codemirror/state";

import { placeToolbar, type ToolbarPlacement } from "@qingmo/ui";
import {
  readFormatState,
  INLINE_FORMATS,
  type FormatContext,
  type FormatState,
} from "@qingmo/editor-core";

import { commandRegistry, type CommandDefinition } from "../commands/CommandRegistry";
import { useToast } from "../../components/ToastHost";
import type { EditorSession } from "./EditorSession";

export interface EditorSelectionToolbarProps {
  session: EditorSession;
  rect: { left: number; top: number; right: number; bottom: number };
  context: FormatContext;
  state: EditorSession["editorState"];
  onClose(reason: "escape" | "outside" | "tab" | "menu-open"): void;
  onMore(
    anchor: { x: number; y: number },
    context: FormatContext,
    state: EditorSession["editorState"],
  ): void;
  /** Marks the doc change caused by a toolbar button so it stays open. */
  markSelfEdit(active: boolean): void;
  restoreFocus(): void;
}

interface ToolbarButton {
  id: string;
  label: string;
  pressed?: boolean | "mixed";
  disabled: boolean;
  run(): void;
}

const GROUP_ORDER = ["link", "inline", "clear", "more"] as const;

function pressedFor(id: string, state: FormatState): boolean | "mixed" | undefined {
  const inline = INLINE_FORMATS.find((format) => `format.${format}` === id);
  if (!inline) return undefined;
  const value = state.inline[inline];
  return value === "mixed" ? "mixed" : value === "on";
}

/** Compact inline toolbar. Commands stay in the registry; this only projects. */
export function EditorSelectionToolbar({
  session,
  rect,
  context,
  state,
  onClose,
  onMore,
  markSelfEdit,
  restoreFocus,
}: EditorSelectionToolbarProps) {
  const { t } = useTranslation(["editor", "commands", "errors"]);
  const toast = useToast();
  const panelRef = useRef<HTMLDivElement>(null);
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const clonedSelection = useRef(session.editorState.selection);
  const [formatState, setFormatState] = useState(() => readFormatState(state));
  const [activeIndex, setActiveIndex] = useState(0);
  const [placement, setPlacement] = useState<ToolbarPlacement | null>(null);
  const engaged = useRef(false);
  // Mouse clicks keep focus in the editor (the panel cancels mousedown
  // default); only keyboard navigation moves DOM focus into the toolbar.
  const keyboardNav = useRef(false);
  const restoreRef = useRef(restoreFocus);
  restoreRef.current = restoreFocus;
  const readOnly = session.getSnapshot().readOnly || state.readOnly;

  const buttons = useMemo<ToolbarButton[]>(() => {
    const commands = commandRegistry
      .list()
      .filter((command) => command.toolbar)
      .sort((left, right) => {
        const rank =
          GROUP_ORDER.indexOf(left.toolbar?.group ?? "inline") -
          GROUP_ORDER.indexOf(right.toolbar?.group ?? "inline");
        return rank || (left.toolbar?.order ?? 0) - (right.toolbar?.order ?? 0);
      });

    return commands.map((command: CommandDefinition) => {
      const inline = INLINE_FORMATS.find((format) => `format.${format}` === command.id);
      // Availability belongs to the command predicate (read-only + region);
      // the toolbar only adds its whitespace-only inline rule.
      const available = command.when ? command.when() : true;
      const disabled =
        readOnly || !available || (inline !== undefined && !formatState.inlineAvailable);
      const pressed = pressedFor(command.id, formatState);
      return {
        id: command.id,
        label: t(command.titleKey),
        ...(pressed === undefined ? {} : { pressed }),
        disabled,
        run: () => {
          markSelfEdit(true);
          void commandRegistry
            .execute(command.id)
            .then((result) => {
              // A clicked button must not keep DOM focus: typing is the next
              // action. The keyboard path needs it too, since the button may
              // be focused from roving.
              restoreFocus();
              if (!result.ok) {
                toast.push(t(`errors:${result.error.code}`));
                return;
              }
              const view = session.attachedView;
              if (!view) return;
              if (view.state.selection.main.empty && !clonedSelection.current.main.empty) {
                const max = view.state.doc.length;
                const selection = clonedSelection.current;
                view.dispatch({
                  selection: EditorSelection.create(
                    selection.ranges.map((range) =>
                      EditorSelection.range(Math.min(range.anchor, max), Math.min(range.head, max)),
                    ),
                    selection.mainIndex,
                  ),
                });
              }
              setFormatState(readFormatState(view.state));
            })
            .finally(() => markSelfEdit(false));
        },
      };
    });
  }, [formatState, markSelfEdit, readOnly, restoreFocus, session, t, toast]);

  useEffect(() => {
    setFormatState(readFormatState(state));
  }, [state]);

  useLayoutEffect(() => {
    const element = panelRef.current;
    if (!element) return;
    const box = element.getBoundingClientRect();
    const next = placeToolbar(
      rect,
      { width: box.width, height: box.height },
      { width: window.innerWidth, height: window.innerHeight },
    );
    element.style.left = `${next.left}px`;
    element.style.top = `${next.top}px`;
    element.dataset.side = next.side;
    const tail = element.querySelector<HTMLElement>("[data-toolbar-tail]");
    if (tail) tail.style.left = `${next.tail}px`;
    setPlacement(next);
  }, [buttons.length, rect]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent): void => {
      if (event.target instanceof Element && event.target.closest("[data-selection-toolbar]")) {
        return;
      }
      onClose("outside");
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [onClose]);

  useEffect(() => {
    if (!engaged.current || !keyboardNav.current) return;
    buttonRefs.current[activeIndex]?.focus({ preventScroll: true });
  }, [activeIndex]);

  useLayoutEffect(
    () => () => {
      // Scrolling or a session swap can unmount the bar while a keyboard user
      // sits on a button; focus would otherwise fall to <body>. Layout cleanup
      // runs before React detaches the node, so the attribute is still there.
      const active = document.activeElement;
      if (active instanceof Element && active.closest("[data-selection-toolbar]")) {
        restoreRef.current();
      }
    },
    [],
  );

  const focusButton = useCallback((index: number) => {
    const count = buttonRefs.current.length;
    if (count === 0) return;
    const next = (index + count) % count;
    engaged.current = true;
    setActiveIndex(next);
  }, []);

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    engaged.current = true;
    keyboardNav.current = true;
    if (event.key === "ArrowRight") {
      event.preventDefault();
      focusButton(activeIndex + 1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      focusButton(activeIndex - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      focusButton(0);
    } else if (event.key === "End") {
      event.preventDefault();
      focusButton(buttonRefs.current.length - 1);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      buttonRefs.current[activeIndex]?.click();
    } else if (event.key === "Escape") {
      event.preventDefault();
      restoreFocus();
      onClose("escape");
    } else if (event.key === "Tab") {
      event.preventDefault();
      restoreFocus();
      onClose("tab");
    }
  };

  const more = (): void => {
    const button = buttonRefs.current[buttonRefs.current.length - 1];
    const box = button?.getBoundingClientRect();
    onMore(
      { x: box?.left ?? rect.left, y: (box?.bottom ?? rect.bottom) + 2 },
      context,
      session.editorState,
    );
  };

  return createPortal(
    <div
      ref={panelRef}
      role="toolbar"
      aria-label={t("editor:toolbar.label")}
      aria-orientation="horizontal"
      data-selection-toolbar="true"
      data-side={placement?.side}
      className="fixed z-[var(--qm-z-menu)] inline-flex items-center gap-0.5 rounded-md border border-line-strong bg-surface-raised p-1 opacity-100 shadow-float"
      style={{ left: rect.left, top: rect.top }}
      onMouseDown={(event) => event.preventDefault()}
      onKeyDown={onKeyDown}
    >
      {buttons.map((button, index) => (
        <button
          key={button.id}
          ref={(element) => {
            buttonRefs.current[index] = element;
          }}
          type="button"
          aria-label={button.label}
          {...(button.pressed === undefined
            ? {}
            : { "aria-pressed": button.pressed === "mixed" ? "mixed" : button.pressed })}
          aria-disabled={button.disabled || undefined}
          tabIndex={index === activeIndex ? 0 : -1}
          disabled={button.disabled}
          onClick={() => {
            engaged.current = true;
            keyboardNav.current = false;
            setActiveIndex(index);
            button.run();
          }}
          className="min-w-7 rounded px-1.5 py-0.5 text-xs text-ink transition-colors hover:bg-accent-soft focus-visible:bg-accent-soft focus-visible:outline-none aria-pressed:bg-accent aria-pressed:text-surface-raised disabled:opacity-50"
        >
          {button.label}
        </button>
      ))}
      <span aria-hidden="true" className="mx-1 h-4 w-px bg-line" />
      <button
        ref={(element) => {
          buttonRefs.current[buttons.length] = element;
        }}
        type="button"
        aria-label={t("editor:toolbar.more")}
        aria-disabled={readOnly || undefined}
        tabIndex={buttons.length === activeIndex ? 0 : -1}
        disabled={readOnly}
        onClick={more}
        className="rounded px-1.5 py-0.5 text-xs text-ink-muted hover:bg-accent-soft focus-visible:bg-accent-soft focus-visible:outline-none"
      >
        {t("editor:toolbar.more")}
      </button>
      <span
        data-toolbar-tail="true"
        aria-hidden="true"
        className="absolute h-2 w-2 rotate-45 border-b border-r border-line-strong bg-surface-raised"
        style={{
          left: 14,
          ...(placement?.side === "bottom" ? { top: -5 } : { bottom: -5 }),
        }}
      />
    </div>,
    document.body,
  );
}
