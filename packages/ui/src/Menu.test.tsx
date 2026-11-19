import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { Menu, type MenuEntry, type MenuItemSpec } from "./Menu";

function setup(overrides: Partial<Parameters<typeof Menu>[0]> = {}) {
  const onClose = vi.fn();
  const restoreFocus = vi.fn();
  const onSelect = vi.fn();
  const items: MenuEntry[] = [
    { id: "copy", label: "复制", shortcut: "⌘C", onSelect },
    { type: "separator", id: "sep-1" },
    { id: "bold", label: "加粗", kind: "checkbox", checked: "mixed", onSelect: vi.fn() },
    { id: "disabled", label: "禁用", disabled: true, onSelect: vi.fn() },
    {
      type: "submenu",
      id: "paragraph",
      label: "段落",
      items: [{ id: "h1", label: "标题 1", kind: "radio", checked: true, onSelect: vi.fn() }],
    },
  ];
  const view = render(
    <Menu
      anchor={{ x: 40, y: 40 }}
      label="格式"
      items={items}
      onClose={onClose}
      restoreFocus={restoreFocus}
      {...overrides}
    />,
  );
  return { ...view, onClose, restoreFocus, onSelect, items };
}

describe("Menu", () => {
  it("renders an accessible menu on document.body", () => {
    setup();
    const menu = screen.getByRole("menu", { name: "格式" });
    expect(menu.parentElement).toBe(document.body);
    expect(screen.getByRole("menuitemcheckbox")).toHaveAttribute("aria-checked", "mixed");
    expect(screen.getByRole("menuitem", { name: /禁用/ })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("separator")).toBeInTheDocument();
  });

  it("focuses the first item and roves with arrows, Home and End", async () => {
    setup();
    const copy = screen.getByRole("menuitem", { name: /复制/ });
    await waitFor(() => expect(copy).toHaveFocus());

    fireEvent.keyDown(copy, { key: "ArrowDown" });
    const bold = screen.getByRole("menuitemcheckbox");
    expect(bold).toHaveFocus();

    fireEvent.keyDown(bold, { key: "End" });
    expect(screen.getByRole("menuitem", { name: /段落/ })).toHaveFocus();

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Home" });
    expect(copy).toHaveFocus();
  });

  it("activates with Enter, closes with select and restores focus", async () => {
    const { onClose, restoreFocus, onSelect } = setup();
    const copy = screen.getByRole("menuitem", { name: /复制/ });
    await waitFor(() => expect(copy).toHaveFocus());
    fireEvent.keyDown(copy, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledWith("select");
    expect(restoreFocus).toHaveBeenCalledTimes(1);
  });

  it("does not activate disabled items", async () => {
    const { items, onClose } = setup();
    const disabled = screen.getByRole("menuitem", { name: /禁用/ });
    fireEvent.click(disabled);
    const disabledItem = items[3] as MenuItemSpec;
    expect(disabledItem.onSelect).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes on Escape and Tab, and restores focus", async () => {
    const first = setup();
    await waitFor(() => expect(screen.getByRole("menuitem", { name: /复制/ })).toHaveFocus());
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Escape" });
    expect(first.onClose).toHaveBeenCalledWith("escape");
    first.unmount();

    const second = setup();
    await waitFor(() => expect(screen.getByRole("menuitem", { name: /复制/ })).toHaveFocus());
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Tab" });
    expect(second.onClose).toHaveBeenCalledWith("tab");
    expect(second.restoreFocus).toHaveBeenCalled();
  });

  it("opens the submenu with ArrowRight and keeps it open while hovering a child", async () => {
    setup();
    const parent = screen.getByRole("menuitem", { name: /段落/ });
    parent.focus();
    fireEvent.keyDown(parent, { key: "ArrowRight" });
    const submenu = await screen.findByRole("menu", { name: "段落" });
    const child = screen.getByRole("menuitemradio", { name: /标题 1/ });

    fireEvent.pointerEnter(child);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(screen.getByRole("menu", { name: "段落" })).toBeInTheDocument();
    expect(submenu).toBeInTheDocument();

    fireEvent.click(child);
    expect(child.querySelector("span")?.textContent).toBe("✓");
  });

  it("closes only the submenu on its Escape and returns focus to the parent", async () => {
    setup();
    const parent = screen.getByRole("menuitem", { name: /段落/ });
    parent.focus();
    fireEvent.keyDown(parent, { key: "ArrowRight" });
    await screen.findByRole("menu", { name: "段落" });
    const child = screen.getByRole("menuitemradio", { name: /标题 1/ });
    child.focus();
    fireEvent.keyDown(child, { key: "Escape" });
    expect(screen.queryByRole("menu", { name: "段落" })).not.toBeInTheDocument();
    expect(screen.getByRole("menu", { name: "格式" })).toBeInTheDocument();
    expect(parent).toHaveFocus();
  });

  it("closes on outside pointerdown without restoring focus", async () => {
    const { onClose, restoreFocus } = setup();
    fireEvent.pointerDown(document.body);
    expect(onClose).toHaveBeenCalledWith("outside");
    expect(restoreFocus).not.toHaveBeenCalled();
  });

  it("reports async failures through onError", async () => {
    const onError = vi.fn();
    const reject = vi.fn(() => Promise.reject({ code: "IO", message: "boom" }));
    setup({
      onError,
      items: [{ id: "paste", label: "粘贴", onSelect: reject }],
    });
    fireEvent.click(screen.getByRole("menuitem", { name: /粘贴/ }));
    await waitFor(() => expect(onError).toHaveBeenCalledWith({ code: "IO", message: "boom" }));
  });
});
