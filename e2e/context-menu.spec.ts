import { expect, test, type Page } from "@playwright/test";

import {
  READONLY_PATH,
  READONLY_TEXT,
  emitMenuAction,
  getFileText,
  modifier,
  openApp,
  openSeededFile,
  setOpenFile,
} from "./helpers";

const CONTEXT_DOC = "# Context\n\nhello e2e world\n\n```ts\nconst a = 1;\n```\n";

function menu(page: Page) {
  return page.locator("[data-qm-menu]");
}

function toolbar(page: Page) {
  return page.locator("[data-selection-toolbar]");
}

async function openDocument(page: Page, text = CONTEXT_DOC): Promise<void> {
  await openApp(page, [{ path: "/docs/context.md", text }]);
  await setOpenFile(page, "/docs/context.md");
  await emitMenuAction(page, "file.open");
  await expect(page.getByTestId("document-session")).toBeVisible();
  await expect(page.getByTestId("status-bar")).toContainText("context.md");
}

/** Double-clicks a word, approximating its x offset inside the line. */
async function selectWord(page: Page, lineText: string, startAt = 0): Promise<void> {
  const line = page.locator(".cm-line").filter({ hasText: lineText }).first();
  const box = await line.boundingBox();
  if (!box) throw new Error(`missing line for ${lineText}`);
  await line.dblclick({
    position: { x: 10 + startAt * 7, y: box.height / 2 },
  });
}

async function selectionPoint(page: Page): Promise<{ x: number; y: number }> {
  const point = await page.evaluate(() => {
    const range = window.getSelection()?.getRangeAt(0);
    const box = range?.getBoundingClientRect();
    return box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : null;
  });
  if (!point) throw new Error("missing selection rectangle");
  return point;
}

async function wordPoint(page: Page, word: string): Promise<{ x: number; y: number }> {
  const line = page.locator(".cm-line").filter({ hasText: word }).first();
  const box = await line.boundingBox();
  if (!box) throw new Error(`missing line for ${word}`);
  return { x: box.x + Math.min(24, box.width / 2), y: box.y + box.height / 2 };
}

test("right-click in prose opens the menu at the pointer and collapses the caret", async ({
  page,
}) => {
  await openDocument(page);
  const point = await wordPoint(page, "hello e2e");
  await page.mouse.click(point.x, point.y, { button: "right" });

  const surface = menu(page);
  await expect(surface).toBeVisible();
  await expect(surface).toHaveAccessibleName("格式");
  await expect(surface.getByRole("separator").first()).toBeVisible();

  const box = await surface.boundingBox();
  if (!box) throw new Error("missing menu box");
  expect(Math.abs(box.x - point.x)).toBeLessThanOrEqual(10);
  expect(Math.abs(box.y - point.y)).toBeLessThanOrEqual(10);
  expect(page.url()).not.toContain("contextmenu");
});

test("right-click keeps a selection and bold lands on disk as one undo step", async ({ page }) => {
  await openDocument(page);
  await selectWord(page, "hello e2e");

  const point = await selectionPoint(page);
  await page.mouse.click(point.x, point.y, { button: "right" });
  await expect(menu(page)).toBeVisible();

  await menu(page).getByRole("menuitemcheckbox", { name: /加粗/ }).click();
  await expect(page.locator(".cm-selectedText").first()).toHaveText("hello");
  await page.keyboard.press(`${modifier()}+s`);
  await expect.poll(() => getFileText(page, "/docs/context.md")).toContain("**hello** e2e world");

  await page.locator(".cm-content").first().click();
  await page.keyboard.press(`${modifier()}+z`);
  await expect
    .poll(() => page.locator(".cm-content").first().innerText())
    .toContain("hello e2e world");
  await expect
    .poll(() => page.locator(".cm-content").first().innerText())
    .not.toContain("**hello**");
});

test("the selection toolbar formats repeatedly and hands off to the full menu", async ({
  page,
}) => {
  await openDocument(page);
  await selectWord(page, "hello e2e");

  const surface = toolbar(page);
  await expect(surface).toBeVisible();
  await expect(surface).toHaveAccessibleName("行内格式");

  const box = await surface.boundingBox();
  const selection = await selectionPoint(page);
  if (!box) throw new Error("missing toolbar box");
  expect(selection.y).toBeGreaterThan(box.y + box.height);

  const bold = surface.getByRole("button", { name: /加粗/ });
  await bold.click();
  await expect(bold).toHaveAttribute("aria-pressed", "true");
  await expect(surface).toBeVisible();
  await expect(page.locator(".cm-selectedText").first()).toBeVisible();

  const italic = surface.getByRole("button", { name: /斜体/ });
  await italic.click();
  await expect(italic).toHaveAttribute("aria-pressed", "true");
  await expect(surface).toBeVisible();
  await expect(page.locator(".cm-selectedText").first()).toBeVisible();

  await page.keyboard.press(`${modifier()}+s`);
  await expect.poll(() => getFileText(page, "/docs/context.md")).toContain("***hello***");

  await surface.getByRole("button", { name: "更多" }).click();
  await expect(surface).toBeHidden();
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu(page)).toBeHidden();
});

test("read-only keeps copy available and disables every write entry", async ({ page }) => {
  await openApp(page, [{ path: READONLY_PATH, text: READONLY_TEXT, readOnlyReason: "mdx" }]);
  await openSeededFile(page, "readonly.mdx");
  await expect(page.getByTestId("read-only-badge")).toBeVisible();

  await selectWord(page, "read only");
  await expect(toolbar(page)).toBeVisible();
  for (const button of await toolbar(page).getByRole("button").all()) {
    await expect(button).toBeDisabled();
  }

  const point = await selectionPoint(page);
  await page.mouse.click(point.x, point.y, { button: "right" });
  await expect(menu(page)).toBeVisible();
  await expect(menu(page).getByRole("menuitemcheckbox", { name: /加粗/ })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await expect(menu(page).getByRole("menuitem", { name: /复制/ })).not.toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await expect(menu(page).getByRole("menuitem", { name: /全选/ })).not.toHaveAttribute(
    "aria-disabled",
    "true",
  );
});

test("fenced code keeps the native menu", async ({ page }) => {
  await openDocument(page);
  const fence = page.locator(".cm-line").filter({ hasText: "const a = 1" }).first();
  const box = await fence.boundingBox();
  if (!box) throw new Error("missing fence");
  await page.mouse.click(box.x + 30, box.y + box.height / 2, { button: "right" });
  await expect(menu(page)).toHaveCount(0);
});

test("copy and paste round-trip through the clipboard bridge", async ({ page }) => {
  await openDocument(page);
  await page.evaluate(() => window.__QINGMO_E2E__?.setClipboard("PASTE"));
  await selectWord(page, "hello e2e");
  const point = await selectionPoint(page);
  await page.mouse.click(point.x, point.y, { button: "right" });

  await menu(page).getByRole("menuitem", { name: /复制/ }).click();
  await expect
    .poll(() => page.evaluate(() => window.__QINGMO_E2E__?.getClipboardCalls().writes))
    .toContain("hello");

  await page.evaluate(() => window.__QINGMO_E2E__?.setClipboard("PASTE"));
  await selectWord(page, "hello e2e world", 10);
  const target = await selectionPoint(page);
  await page.mouse.click(target.x, target.y, { button: "right" });
  await expect(menu(page)).toBeVisible();
  await menu(page).getByRole("menuitem", { name: /粘贴/ }).click();
  await expect.poll(() => page.locator(".cm-editor").first().innerText()).toContain("PASTE");
});
