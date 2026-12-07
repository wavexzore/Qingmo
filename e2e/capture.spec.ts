import { expect, test, type Page } from "@playwright/test";

import {
  READONLY_PATH,
  READONLY_TEXT,
  emitMenuAction,
  openApp,
  openSeededFile,
  setOpenFile,
} from "./helpers";

const DOC = "# Context\n\nhello e2e world\n";

async function openDoc(page: Page, path = "/docs/shot.md", text = DOC): Promise<void> {
  await openApp(page, [{ path, text }]);
  await setOpenFile(page, path);
  await emitMenuAction(page, "file.open");
  await expect(page.getByTestId("document-session")).toBeVisible();
}

async function point(page: Page, text: string): Promise<{ x: number; y: number }> {
  const box = await page.locator(".cm-line").filter({ hasText: text }).first().boundingBox();
  if (!box) throw new Error("missing line");
  return { x: box.x + 20, y: box.y + box.height / 2 };
}

test("capture", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 760 });
  await openDoc(page);
  const at = await point(page, "hello e2e");
  await page.mouse.click(at.x, at.y, { button: "right" });
  await expect(page.locator("[data-qm-menu]")).toBeVisible();
  await page.screenshot({ path: "docs/todo/editor-context-menu/evidence/menu-light.png" });

  await emitMenuAction(page, "theme.dark");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.screenshot({ path: "docs/todo/editor-context-menu/evidence/menu-dark.png" });
  await emitMenuAction(page, "theme.light");
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-qm-menu]")).toBeHidden();

  await page
    .locator(".cm-line")
    .filter({ hasText: "hello e2e" })
    .first()
    .dblclick({ position: { x: 20, y: 10 } });
  await expect(page.locator("[data-selection-toolbar]")).toBeVisible();
  await page.screenshot({ path: "docs/todo/editor-context-menu/evidence/toolbar-light.png" });

  await page.keyboard.press("Escape");
  await expect(page.locator("[data-selection-toolbar]")).toBeHidden();
  await openApp(page, [{ path: READONLY_PATH, text: READONLY_TEXT, readOnlyReason: "mdx" }]);
  await openSeededFile(page, "readonly.mdx");
  const ro = await point(page, "read only");
  await page.mouse.click(ro.x, ro.y, { button: "right" });
  await expect(page.locator("[data-qm-menu]")).toBeVisible();
  await page.screenshot({ path: "docs/todo/editor-context-menu/evidence/menu-readonly.png" });
});
