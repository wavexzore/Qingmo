import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import type { AppError } from "@qingmo/shared";

import { cx } from "./cx";
import { MENU_MARGIN, placeMenu, placeSubmenu, type Rect } from "./position";

export type MenuCloseReason = "select" | "escape" | "outside" | "scroll" | "resize" | "tab";

export interface MenuItemSpec {
  type?: "item";
  id: string;
  label: string;
  shortcut?: string;
  kind?: "command" | "checkbox" | "radio";
  checked?: boolean | "mixed";
  disabled?: boolean;
  onSelect(): void | Promise<void>;
}

export interface MenuSeparatorSpec {
  type: "separator";
  id: string;
}

export interface MenuSubmenuSpec {
  type: "submenu";
  id: string;
  label: string;
  disabled?: boolean;
  items: readonly MenuEntry[];
}

export type MenuEntry = MenuItemSpec | MenuSeparatorSpec | MenuSubmenuSpec;

export interface MenuProps {
  anchor: { x: number; y: number };
  label: string;
  items: readonly MenuEntry[];
  onClose(reason: MenuCloseReason): void;
  onError?: (error: AppError) => void;
  restoreFocus?: () => void;
  anchorElement?: HTMLElement | null;
  className?: string;
}

interface SubmenuState {
  parentId: string;
  label: string;
  items: readonly MenuEntry[];
  anchor: Rect;
}

function normalizeError(error: unknown): AppError {
  if (error && typeof error === "object" && "code" in error && "message" in error) {
    return error as AppError;
  }
  return { code: "IO", message: error instanceof Error ? error.message : String(error) };
}

function isItem(entry: MenuEntry): entry is MenuItemSpec {
  return entry.type !== "separator" && entry.type !== "submenu";
}

function isSubmenu(entry: MenuEntry): entry is MenuSubmenuSpec {
  return entry.type === "submenu";
}

const focusableSelector = '[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"]';

function itemRole(item: MenuItemSpec): string {
  if (item.kind === "checkbox") return "menuitemcheckbox";
  if (item.kind === "radio") return "menuitemradio";
  return "menuitem";
}

function checkedValue(item: MenuItemSpec): "true" | "false" | "mixed" | undefined {
  if (!item.kind) return undefined;
  if (item.checked === "mixed") return "mixed";
  return item.checked === true ? "true" : "false";
}

export function Menu({
  anchor,
  label,
  items,
  onClose,
  onError,
  restoreFocus,
  anchorElement,
  className,
}: MenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const id = useId();
  const [activeIndex, setActiveIndex] = useState(-1);
  const [submenu, setSubmenu] = useState<SubmenuState | null>(null);
  const [positioned, setPositioned] = useState(false);
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typeahead = useRef("");
  const typeaheadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reasonRef = useRef<MenuCloseReason>("outside");
  const closedRef = useRef(false);
  const submenuParentRef = useRef<HTMLElement | null>(null);
  const restoreRef = useRef(restoreFocus);
  const anchorRef = useRef(anchorElement);
  const restoredRef = useRef(false);
  restoreRef.current = restoreFocus;
  anchorRef.current = anchorElement;

  const restore = useCallback(() => {
    if (restoredRef.current) return;
    restoredRef.current = true;
    const target = restoreRef.current;
    if (target) {
      target();
    } else {
      anchorRef.current?.focus();
    }
  }, []);

  const close = useCallback(
    (reason: MenuCloseReason) => {
      if (closedRef.current) return;
      closedRef.current = true;
      reasonRef.current = reason;
      if (reason !== "outside") restore();
      onClose(reason);
    },
    [onClose, restore],
  );

  const entries = useMemo(
    () => items.filter((entry) => !isSubmenu(entry) || entry.items.length > 0),
    [items],
  );
  const focusable = useMemo(
    () => entries.flatMap((entry, index) => (entry.type === "separator" ? [] : [index])),
    [entries],
  );

  const focusItem = useCallback(
    (index: number) => {
      const entry = entries[index];
      if (!entry || entry.type === "separator") return;
      const root = menuRef.current;
      if (!root) return;
      root.querySelectorAll<HTMLElement>(focusableSelector).forEach((node) => {
        node.tabIndex = -1;
      });
      const target = root.querySelector<HTMLElement>(`[data-entry-id="${entry.id}"]`);
      if (!target) return;
      target.tabIndex = 0;
      target.focus({ preventScroll: true });
      setActiveIndex(index);
    },
    [entries],
  );

  useLayoutEffect(() => {
    const element = menuRef.current;
    if (!element) return;
    const rect = element.getBoundingClientRect();
    const placement = placeMenu(
      { left: anchor.x, top: anchor.y, right: anchor.x, bottom: anchor.y },
      { width: rect.width, height: rect.height },
      { width: window.innerWidth, height: window.innerHeight },
      MENU_MARGIN,
    );
    element.style.left = `${placement.left}px`;
    element.style.top = `${placement.top}px`;
    element.dataset.side = placement.side;
    element.dataset.align = placement.align;
    setPositioned(true);
    const first = focusable[0];
    if (first !== undefined) focusItem(first);
  }, [anchor.x, anchor.y, focusable, focusItem]);

  useLayoutEffect(() => {
    const element = submenuParentRef.current;
    const panel = document.getElementById(`${id}-submenu`);
    if (!element || !panel) return;
    const parentRect = element.getBoundingClientRect();
    const rect = panel.getBoundingClientRect();
    const placement = placeSubmenu(
      {
        left: parentRect.left,
        top: parentRect.top,
        right: parentRect.right,
        bottom: parentRect.bottom,
      },
      { width: rect.width, height: rect.height },
      { width: window.innerWidth, height: window.innerHeight },
      MENU_MARGIN,
    );
    panel.style.left = `${placement.left}px`;
    panel.style.top = `${placement.top}px`;
    panel.dataset.align = placement.align;
  }, [id, submenu]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target)) return;
      if (document.getElementById(`${id}-submenu`)?.contains(target)) return;
      close("outside");
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.getElementById(`${id}-submenu`)) {
        close("escape");
      }
    };
    const onScroll = (event: Event) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target)) return;
      if (document.getElementById(`${id}-submenu`)?.contains(target)) return;
      close("scroll");
    };
    const onResize = () => close("resize");
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
      if (openTimer.current) clearTimeout(openTimer.current);
      if (closeTimer.current) clearTimeout(closeTimer.current);
      if (typeaheadTimer.current) clearTimeout(typeaheadTimer.current);
    };
  }, [close, id]);

  useEffect(
    () => () => {
      if (reasonRef.current !== "outside") restore();
    },
    [restore],
  );

  const clearCloseTimer = () => {
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };

  const closeSubmenu = useCallback(() => {
    clearCloseTimer();
    setSubmenu(null);
    submenuParentRef.current = null;
  }, []);

  const openSubmenu = useCallback((entry: MenuSubmenuSpec, element: HTMLElement) => {
    if (entry.disabled) return;
    if (openTimer.current) clearTimeout(openTimer.current);
    clearCloseTimer();
    submenuParentRef.current = element;
    const rect = element.getBoundingClientRect();
    setSubmenu({
      parentId: entry.id,
      label: entry.label,
      items: entry.items,
      anchor: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
    });
  }, []);

  const activate = (item: MenuItemSpec) => {
    if (item.disabled) return;
    close("select");
    try {
      const result = item.onSelect();
      if (result instanceof Promise) {
        result.catch((error: unknown) => onError?.(normalizeError(error)));
      }
    } catch (error) {
      onError?.(normalizeError(error));
    }
  };

  const onMainKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (submenu) {
      if (event.key === "ArrowLeft" || event.key === "Escape") {
        event.preventDefault();
        const parent = submenuParentRef.current;
        closeSubmenu();
        parent?.focus();
        return;
      }
    }
    const current = focusable.indexOf(activeIndex);
    const target = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-entry-id]");
    const targetEntry = target
      ? entries.find((entry) => entry.id === target.dataset.entryId)
      : undefined;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      const next = current < 0 ? focusable[0] : focusable[(current + 1) % focusable.length];
      if (next !== undefined) focusItem(next);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      const next =
        current < 0
          ? focusable[focusable.length - 1]
          : focusable[(current - 1 + focusable.length) % focusable.length];
      if (next !== undefined) focusItem(next);
    } else if (event.key === "Home") {
      event.preventDefault();
      const first = focusable[0];
      if (first !== undefined) focusItem(first);
    } else if (event.key === "End") {
      event.preventDefault();
      const last = focusable[focusable.length - 1];
      if (last !== undefined) focusItem(last);
    } else if (event.key === "ArrowRight") {
      const entry = targetEntry ?? entries[activeIndex];
      if (entry && isSubmenu(entry)) {
        event.preventDefault();
        const node = menuRef.current?.querySelector<HTMLElement>(`[data-entry-id="${entry.id}"]`);
        if (node) openSubmenu(entry, node);
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      close("escape");
    } else if (event.key === "Tab") {
      event.preventDefault();
      close("tab");
    } else if (event.key === "Enter" || event.key === " ") {
      const entry = targetEntry ?? entries[activeIndex];
      if (entry && isItem(entry)) {
        event.preventDefault();
        activate(entry);
      } else if (entry && isSubmenu(entry)) {
        event.preventDefault();
        const node = menuRef.current?.querySelector<HTMLElement>(`[data-entry-id="${entry.id}"]`);
        if (node) openSubmenu(entry, node);
      }
    } else if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
      typeahead.current += event.key.toLowerCase();
      if (typeaheadTimer.current) clearTimeout(typeaheadTimer.current);
      typeaheadTimer.current = setTimeout(() => {
        typeahead.current = "";
      }, 500);
      const hit = entries.findIndex(
        (entry) =>
          entry.type !== "separator" &&
          entry.label.toLowerCase().startsWith(typeahead.current) &&
          !isItemDisabled(entry),
      );
      if (hit >= 0) focusItem(hit);
    }
  };

  return createPortal(
    <>
      <div
        ref={menuRef}
        role="menu"
        aria-label={label}
        data-qm-menu="true"
        className={cx(
          "fixed z-[var(--qm-z-menu)] max-h-[min(70vh,460px)] max-w-[calc(100vw-16px)] overflow-y-auto rounded-md border border-line-strong bg-surface-raised p-1 text-xs shadow-xl outline-none",
          positioned ? "opacity-100" : "opacity-0",
          className,
        )}
        onMouseDown={(event) => event.preventDefault()}
        onContextMenu={(event) => event.preventDefault()}
        onKeyDown={onMainKeyDown}
      >
        {entries.map((entry, index) => {
          if (entry.type === "separator") {
            return <div key={entry.id} role="separator" className="my-1 h-px bg-line" />;
          }
          if (isSubmenu(entry)) {
            const expanded = submenu?.parentId === entry.id;
            return (
              <div
                key={entry.id}
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={expanded ? "true" : "false"}
                aria-disabled={entry.disabled ? "true" : undefined}
                data-entry-id={entry.id}
                tabIndex={index === activeIndex ? 0 : -1}
                className={cx(
                  "grid min-h-8 grid-cols-[1fr_auto] items-center gap-4 rounded-sm px-2 text-ink outline-none",
                  index === activeIndex && "bg-accent text-surface-raised",
                  entry.disabled && "text-ink-faint",
                )}
                onPointerEnter={(event) => {
                  clearCloseTimer();
                  if (expanded) return;
                  const node = event.currentTarget;
                  if (openTimer.current) clearTimeout(openTimer.current);
                  openTimer.current = setTimeout(() => openSubmenu(entry, node), 120);
                }}
                onFocus={() => setActiveIndex(index)}
                onClick={(event) => openSubmenu(entry, event.currentTarget)}
              >
                <span>{entry.label}</span>
                <span aria-hidden="true">›</span>
              </div>
            );
          }
          const checked = checkedValue(entry);
          return (
            <div
              key={entry.id}
              role={itemRole(entry)}
              aria-checked={checked}
              aria-disabled={entry.disabled ? "true" : undefined}
              data-entry-id={entry.id}
              tabIndex={index === activeIndex ? 0 : -1}
              className={cx(
                "grid min-h-8 grid-cols-[1rem_1fr_auto] items-center gap-2 rounded-sm px-2 text-ink outline-none",
                index === activeIndex && "bg-accent text-surface-raised",
                entry.disabled && "text-ink-faint",
              )}
              onPointerEnter={(event) => {
                clearCloseTimer();
                event.currentTarget.focus({ preventScroll: true });
                setActiveIndex(index);
                if (submenu) {
                  closeTimer.current = setTimeout(closeSubmenu, 180);
                }
              }}
              onFocus={() => setActiveIndex(index)}
              onClick={() => activate(entry)}
            >
              <span aria-hidden="true" className="text-center text-accent-strong">
                {checked === "true" ? "✓" : checked === "mixed" ? "—" : ""}
              </span>
              <span className="truncate">{entry.label}</span>
              {entry.shortcut ? (
                <kbd className="pl-3 font-mono text-[10px] text-ink-faint">{entry.shortcut}</kbd>
              ) : null}
            </div>
          );
        })}
      </div>
      {submenu
        ? createPortal(
            <div
              id={`${id}-submenu`}
              role="menu"
              aria-label={submenu.label}
              className="fixed z-[calc(var(--qm-z-menu)+1)] min-w-52 max-w-[calc(100vw-16px)] rounded-md border border-line-strong bg-surface-raised p-1 text-xs shadow-xl"
              onMouseDown={(event) => event.preventDefault()}
              onPointerEnter={clearCloseTimer}
              onKeyDown={(event) => {
                if (event.key === "Escape" || event.key === "ArrowLeft") {
                  event.preventDefault();
                  const parent = submenuParentRef.current;
                  closeSubmenu();
                  parent?.focus();
                }
              }}
            >
              {submenu.items.map((entry) => {
                if (entry.type === "separator") {
                  return <div key={entry.id} role="separator" className="my-1 h-px bg-line" />;
                }
                if (isSubmenu(entry)) {
                  return (
                    <div key={entry.id} className="px-2 py-1.5">
                      {entry.label}
                    </div>
                  );
                }
                const checked = checkedValue(entry);
                return (
                  <div
                    key={entry.id}
                    role={itemRole(entry)}
                    aria-checked={checked}
                    aria-disabled={entry.disabled ? "true" : undefined}
                    tabIndex={-1}
                    className={cx(
                      "grid min-h-8 grid-cols-[1rem_1fr_auto] items-center gap-2 rounded-sm px-2 text-ink outline-none hover:bg-accent hover:text-surface-raised focus:bg-accent focus:text-surface-raised",
                      entry.disabled && "text-ink-faint",
                    )}
                    onPointerEnter={(event) => {
                      clearCloseTimer();
                      event.currentTarget.focus({ preventScroll: true });
                    }}
                    onClick={() => activate(entry)}
                  >
                    <span aria-hidden="true" className="text-center">
                      {checked === "true" ? "✓" : checked === "mixed" ? "—" : ""}
                    </span>
                    <span className="truncate">{entry.label}</span>
                    {entry.shortcut ? (
                      <kbd className="pl-3 font-mono text-[10px] text-ink-faint">
                        {entry.shortcut}
                      </kbd>
                    ) : null}
                  </div>
                );
              })}
            </div>,
            document.body,
          )
        : null}
    </>,
    document.body,
  );
}

function isItemDisabled(entry: MenuEntry): boolean {
  return entry.type === "separator" ? true : entry.disabled === true;
}
