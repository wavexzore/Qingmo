/**
 * Pure viewport placement for menus, submenus and the selection toolbar.
 *
 * All geometry is expressed in viewport coordinates; callers pass measured
 * rectangles. The functions never touch the DOM, so every flip/clamp branch is
 * unit-testable in jsdom.
 */

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Placement {
  left: number;
  top: number;
  /** `top` means the panel was flipped above the anchor. */
  side: "bottom" | "top";
  /** `end` means the panel was flipped to the anchor's left edge. */
  align: "start" | "end";
}

export interface ToolbarPlacement extends Placement {
  /** Tail offset from the panel's left edge, in pixels. */
  tail: number;
}

export const MENU_MARGIN = 8;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max));
}

function place(
  anchor: Rect,
  size: Size,
  viewport: Size,
  margin: number,
  prefer: "right" | "below",
): Placement {
  void prefer;
  const availableWidth = viewport.width - margin * 2;
  const availableHeight = viewport.height - margin * 2;
  const width = Math.min(size.width, Math.max(0, availableWidth));
  const height = Math.min(size.height, Math.max(0, availableHeight));

  let left = anchor.left;
  let align: Placement["align"] = "start";
  if (width > availableWidth) {
    left = margin;
  } else if (left + width > viewport.width - margin) {
    left = anchor.right - width;
    align = "end";
  }

  let top = anchor.bottom + 2;
  let side: Placement["side"] = "bottom";
  if (height > availableHeight) {
    top = margin;
  } else if (top + height > viewport.height - margin) {
    top = anchor.top - height - 2;
    side = "top";
  }

  return {
    left: clamp(left, margin, Math.max(margin, viewport.width - width - margin)),
    top: clamp(top, margin, Math.max(margin, viewport.height - height - margin)),
    side,
    align,
  };
}

/** Places a menu at a pointer/caret anchor, flipping and clamping as needed. */
export function placeMenu(
  anchor: Rect,
  size: Size,
  viewport: Size,
  margin = MENU_MARGIN,
): Placement {
  return place(anchor, size, viewport, margin, "right");
}

/** Places a submenu beside its trigger, flipping to the left near the edge. */
export function placeSubmenu(
  anchor: Rect,
  size: Size,
  viewport: Size,
  margin = MENU_MARGIN,
): Placement {
  const height = Math.min(size.height, Math.max(0, viewport.height - margin * 2));
  const width = Math.min(size.width, Math.max(0, viewport.width - margin * 2));
  let left = anchor.right + 4;
  let align: Placement["align"] = "start";
  if (width > viewport.width - margin * 2) {
    left = margin;
  } else if (left + width > viewport.width - margin) {
    left = anchor.left - width - 12;
    align = "end";
  }
  const top = clamp(anchor.top - 6, margin, Math.max(margin, viewport.height - height - margin));
  return {
    left: clamp(left, margin, Math.max(margin, viewport.width - width - margin)),
    top,
    side: "bottom",
    align,
  };
}

/**
 * Centers the selection toolbar above the union rect, flipping below when the
 * top would clip and clamping horizontally. The tail keeps pointing at the
 * selection center.
 */
export function placeToolbar(
  anchor: Rect,
  size: Size,
  viewport: Size,
  margin = MENU_MARGIN,
): ToolbarPlacement {
  const width = Math.min(size.width, Math.max(0, viewport.width - margin * 2));
  const height = Math.min(size.height, Math.max(0, viewport.height - margin * 2));
  const center = clamp((anchor.left + anchor.right) / 2, margin, viewport.width - margin);
  const left = clamp(center - width / 2, margin, Math.max(margin, viewport.width - width - margin));

  let top = anchor.top - height - 8;
  let side: Placement["side"] = "top";
  if (height > viewport.height - margin * 2 || top < margin) {
    top = anchor.bottom + 8;
    side = "bottom";
  }
  top = clamp(top, margin, Math.max(margin, viewport.height - height - margin));

  return {
    left,
    top,
    side,
    align: left + width / 2 < center ? "end" : "start",
    tail: clamp(center - left, 14, Math.max(14, width - 14)),
  };
}
