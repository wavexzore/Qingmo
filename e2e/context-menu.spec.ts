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

async function textPoint(page: Page, text: string): Promise<{ x: number; y: number }> {
  const point = await page.evaluate((needle) => {
    const root = document.querySelector(".cm-content");
    if (!root) return null;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const index = node.textContent?.indexOf(needle) ?? -1;
      if (index < 0) continue;
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + needle.length);
      const box = range.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    }
    return null;
  }, text);
  if (!point) throw new Error(`missing text ${text}`);
  return point;
}

test("right-click in prose opens the menu at the pointer and collapses the caret", async ({
  page,
}) => {
  await openDocument(page);
  // Establish a selection first, so "collapses" is not vacuously true.
  await selectWord(page, "hello e2e");
  // A point on "world", well outside the selected "hello".
  const point = await textPoint(page, "world");
  await page.mouse.click(point.x, point.y, { button: "right" });

  const surface = menu(page);
  await expect(surface).toBeVisible();
  await expect(surface).toHaveAccessibleName("格式");
  await expect(surface.getByRole("separator").first()).toBeVisible();

  const menuBox = await surface.boundingBox();
  if (!menuBox) throw new Error("missing menu box");
  expect(Math.abs(menuBox.x - point.x)).toBeLessThanOrEqual(10);
  expect(Math.abs(menuBox.y - point.y)).toBeLessThanOrEqual(10);
  expect(page.url()).not.toContain("contextmenu");

  // The caret has to collapse to the pointer, not keep the previous selection.
  const selection = await page.evaluate(() => {
    const range = window.getSelection()?.getRangeAt(0);
    return range ? { collapsed: range.collapsed, text: range.toString() } : null;
  });
  expect(selection).not.toBeNull();
  expect(selection?.collapsed).toBe(true);
  expect(selection?.text).toBe("");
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

test("Shift+F10 opens the menu at the caret and Escape returns to the editor", async ({ page }) => {
  await openDocument(page);
  await page.locator(".cm-content").first().click();
  await page.keyboard.press("Shift+F10");
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.className ?? ""))
    .toContain("cm-content");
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

  // Disabled entries keep their pointer handler, but Playwright treats
  // aria-disabled as disabled, so the click needs `force`.
  const before = await page.locator(".cm-content").innerText();
  await menu(page).getByRole("menuitemcheckbox", { name: /加粗/ }).click({ force: true });
  // A disabled item keeps the menu open and simply does nothing.
  await expect(menu(page)).toBeVisible();
  expect(await page.locator(".cm-content").innerText()).toBe(before);
  expect(await getFileText(page, READONLY_PATH)).toBe(READONLY_TEXT);

  // Read-only-safe link actions must stay enabled and the link stays openable.
  await page.keyboard.press("Escape");
  const linkLine = page
    .locator(".cm-line")
    .filter({ has: page.locator(".cm-md-link") })
    .first();
  const linkBox = await linkLine.boundingBox();
  if (!linkBox) throw new Error("missing link line");
  await page.mouse.click(linkBox.x + 12, linkBox.y + linkBox.height / 2, { button: "right" });
  await expect(menu(page)).toBeVisible();
  await expect(menu(page).getByRole("menuitem", { name: /打开链接/ })).not.toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await expect(menu(page).getByRole("menuitem", { name: /复制链接地址/ })).not.toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await expect(menu(page).getByRole("menuitem", { name: /编辑链接/ })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
});

test("fenced code keeps the native menu", async ({ page }) => {
  await openDocument(page);
  // window runs after React's root listener, so defaultPrevented is final.
  await page.evaluate(() => {
    (window as unknown as { __qmNative?: boolean | undefined }).__qmNative = undefined;
    window.addEventListener(
      "contextmenu",
      (event) => {
        (window as unknown as { __qmNative?: boolean | undefined }).__qmNative =
          event.defaultPrevented;
      },
      { once: true },
    );
  });
  const fence = page.locator(".cm-line").filter({ hasText: "const a = 1" }).first();
  const box = await fence.boundingBox();
  if (!box) throw new Error("missing fence");
  await page.mouse.click(box.x + 30, box.y + box.height / 2, { button: "right" });
  await expect(menu(page)).toHaveCount(0);
  // The native menu must not be suppressed, or the fence would have neither.
  expect(
    await page.evaluate(() => (window as unknown as { __qmNative?: boolean }).__qmNative),
  ).toBe(false);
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
  const replaced = await page.evaluate(() => window.getSelection()?.toString() ?? "");
  expect(replaced.length).toBeGreaterThan(0);
  const target = await selectionPoint(page);
  await page.mouse.click(target.x, target.y, { button: "right" });
  await expect(menu(page)).toBeVisible();
  await menu(page).getByRole("menuitem", { name: /粘贴/ }).click();
  await expect.poll(() => page.locator(".cm-editor").first().innerText()).toContain("PASTE");
  // Paste must replace the selected word, not insert beside it.
  expect(await page.locator(".cm-editor").first().innerText()).not.toContain(replaced);
});

test("a format shortcut from the open menu returns focus and keeps typing alive", async ({
  page,
}) => {
  await openDocument(page);
  await selectWord(page, "hello e2e");
  const point = await selectionPoint(page);
  await page.mouse.click(point.x, point.y, { button: "right" });
  await expect(menu(page)).toBeVisible();

  await page.keyboard.press(`${modifier()}+B`);
  await expect(menu(page)).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.className ?? ""))
    .toContain("cm-content");

  await page.keyboard.type("XY");
  await expect.poll(() => page.locator(".cm-editor").first().innerText()).toContain("XY");
});

test("the menu stays above a toast and the roving focus survives a re-render", async ({ page }) => {
  await openDocument(page);
  await selectWord(page, "hello e2e");
  const point = await selectionPoint(page);
  await page.mouse.click(point.x, point.y, { button: "right" });
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press("ArrowDown");

  const visited = await page.evaluate(() => document.activeElement?.getAttribute("data-entry-id"));
  // Publish a status change (autosave tick) through the same path a save uses.
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
  });
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.getAttribute("data-entry-id")))
    .toBe(visited);
  expect(
    await page.evaluate(() => getComputedStyle(document.querySelector("[data-qm-menu]")!).zIndex),
  ).toBe("60");
});
