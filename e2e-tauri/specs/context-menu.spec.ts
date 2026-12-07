import { browser, $ } from "@wdio/globals";
import { execFileSync } from "node:child_process";

import { readFixture, resetFixture } from "./helpers";

function baseLine() {
  return $('//*[contains(@class,"cm-line") and contains(.,"base")]');
}

/**
 * WDIO's element getLocation() is relative to the scroller in WKWebView, so
 * the point is measured from the live DOM rect instead.
 */
async function rightClickText(needle: string, offsetX = 10): Promise<void> {
  const point = await browser.execute(
    (text: string, dx: number) => {
      const line = [...document.querySelectorAll(".cm-line")].find((element) =>
        element.textContent?.includes(text),
      );
      if (!line) return null;
      const box = line.getBoundingClientRect();
      return { x: box.x + dx, y: box.y + box.height / 2 };
    },
    needle,
    offsetX,
  );
  if (!point) throw new Error(`missing line containing ${needle}`);
  await browser
    .action("pointer", { parameters: { pointerType: "mouse" } })
    .move(point)
    .down({ button: 2 })
    .up({ button: 2 })
    .perform();
}

async function rightClickActive(): Promise<void> {
  const point = await browser.execute(() => {
    const line = document.querySelector(".cm-line.cm-activeLine");
    if (!line) return null;
    const box = line.getBoundingClientRect();
    return { x: box.x + 4, y: box.y + box.height / 2 };
  });
  if (!point) throw new Error("missing active line");
  await browser
    .action("pointer", { parameters: { pointerType: "mouse" } })
    .move(point)
    .down({ button: 2 })
    .up({ button: 2 })
    .perform();
}

async function openMenu(): Promise<void> {
  await rightClickText("base");
  const menu = await $("[data-qm-menu]");
  await menu.waitForDisplayed({ timeout: 10_000 });
}

describe("real Tauri format context menu", () => {
  // Each case re-seeds: the old single `before` made the paste case depend on
  // the bold case having run first.
  beforeEach(async () => {
    await resetFixture();
  });

  it("opens on prose and writes bold through the real save path", async () => {
    await openMenu();
    const menu = await $("[data-qm-menu]");
    await menu.$('//*[@role="menuitemcheckbox" and contains(.,"加粗")]').click();
    await (await $(".cm-content")).click();

    await browser.keys(["Meta", "s"]);
    await browser.waitUntil(() => readFixture().includes("**base**"), {
      timeout: 15_000,
      timeoutMsg: "the bold markers never reached the fixture",
    });
  });

  it("pastes the real system clipboard through the menu", async () => {
    execFileSync("pbcopy", { input: "PASTE" });
    const line = await baseLine();
    await line.click();
    await browser.keys(["End", "Enter"]);
    await rightClickActive();
    const menu = await $("[data-qm-menu]");
    await menu.waitForDisplayed({ timeout: 10_000 });
    await menu.$('//*[@role="menuitem" and contains(.,"粘贴")]').click();
    await (await $(".cm-content")).click();

    await browser.keys(["Meta", "s"]);
    await browser.waitUntil(() => readFixture().includes("\nPASTE"), {
      timeout: 15_000,
      timeoutMsg: "the clipboard text never reached the fixture",
    });
  });
});
