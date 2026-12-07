/**
 * 原型烟测：重点防「二级菜单悬浮后被 80ms 计时器关掉」回归。
 * 运行：node docs/todo/editor-context-menu/prototype/check.mjs
 */
import { chromium } from "@playwright/test";

const url = new URL("./context-menu.html", import.meta.url).href;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

try {
  await page.goto(url);
  await page.waitForTimeout(250);
  await page.click('[data-scene="normal"]');
  await page.waitForTimeout(250);

  // 鼠标：父项 -> 子项 -> 停留 -> 点击
  await page.locator('.menu-item[data-id="paragraph"]').hover();
  await page.waitForTimeout(220);
  assert(await page.locator(".submenu").count(), "子菜单未打开");

  const heading3 = page.locator('.submenu .menu-item[data-id="h3"]');
  await heading3.hover();
  await page.waitForTimeout(400);
  assert(await page.locator(".submenu").count(), "指针进入子项后子菜单被关闭");

  await heading3.click();
  await page.waitForTimeout(200);
  assert(!(await page.locator(".menu").count()), "选择子项后菜单未关闭");
  assert(await page.locator("#doc h3").count(), "标题 3 未应用");

  // 鼠标：列表 -> 任务列表
  await page.click('[data-scene="normal"]');
  await page.waitForTimeout(200);
  await page.locator('.menu-item[data-id="list"]').hover();
  await page.waitForTimeout(220);
  const task = page.locator('.submenu .menu-item[data-id="taskList"]');
  await task.hover();
  await page.waitForTimeout(350);
  assert(await page.locator(".submenu").count(), "列表子菜单被关闭");
  await task.click();
  await page.waitForTimeout(200);
  assert(await page.locator("#doc li.task").count(), "任务列表未应用");

  // 键盘：End -> 段落 -> ArrowRight -> 子菜单 -> ArrowLeft 返回 -> Escape 关闭
  await page.click('[data-scene="normal"]');
  await page.waitForTimeout(200);
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(200);
  assert(await page.locator(".submenu").count(), "键盘无法进入子菜单");
  await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(120);
  assert(!(await page.locator(".submenu").count()), "ArrowLeft 未退出子菜单");
  assert(await page.locator(".menu").count(), "ArrowLeft 误关一级菜单");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(120);
  assert(!(await page.locator(".menu").count()), "Escape 未关闭菜单");

  // 悬浮栏：选中即现、点击不丢选区、不关闭
  await page.click('[data-scene="toolbar"]');
  await page.waitForTimeout(350);
  assert(await page.locator(".toolbar.show").count(), "选中后悬浮栏未出现");
  const before = await page.evaluate(() => getSelection().toString());
  assert(before.length > 0, "悬浮栏场景没有选区");

  await page.locator('.toolbar button[data-cmd="bold"]').click();
  await page.waitForTimeout(200);
  assert(await page.locator(".toolbar.show").count(), "点击按钮后悬浮栏被关闭");
  assert(await page.evaluate(() => getSelection().toString()) === before, "点击按钮丢失选区");
  assert(await page.locator('.toolbar button[data-cmd="bold"][aria-pressed="true"]').count(), "加粗未反映为按下");

  // 连续点击：取消加粗 -> 斜体 -> 清除，选区与工具栏都必须保持
  await page.locator('.toolbar button[data-cmd="bold"]').click();
  await page.waitForTimeout(180);
  assert(await page.evaluate(() => getSelection().toString()) === before, "再次点击取消加粗时丢失选区");
  assert(await page.locator('.toolbar button[data-cmd="bold"][aria-pressed="false"]').count(), "取消加粗未刷新状态");

  await page.locator('.toolbar button[data-cmd="italic"]').click();
  await page.waitForTimeout(180);
  assert(await page.locator("#doc em").count(), "连续第二次点击未应用斜体");
  assert(await page.evaluate(() => getSelection().toString()) === before, "连续点击丢失选区");

  await page.locator('.toolbar button[data-cmd="clear"]').click();
  await page.waitForTimeout(220);
  assert(await page.evaluate(() => getSelection().toString()) === before, "清除格式丢失选区");
  assert(await page.locator(".toolbar.show").count(), "清除格式后悬浮栏被关闭");

  await page.locator('.toolbar button[data-cmd="link"]').click();
  await page.waitForTimeout(200);
  assert((await page.evaluate(() => getSelection().toString())).includes("](url)"), "插入链接后选区未覆盖占位");
  assert(await page.locator(".toolbar.show").count(), "插入链接后悬浮栏被关闭");

  // 悬浮栏：更多 -> 隐藏工具栏并打开完整菜单
  await page.locator('.toolbar button[data-cmd="more"]').click();
  await page.waitForTimeout(250);
  assert(!(await page.locator(".toolbar.show").count()), "更多未隐藏悬浮栏");
  assert(await page.locator(".menu").count(), "更多未打开菜单");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(120);

  // 悬浮栏：只读仍显示、全部禁用
  await page.click('[data-scene="toolbar"]');
  await page.waitForTimeout(350);
  await page.click("#readonlySwitch");
  await page.waitForTimeout(250);
  assert(await page.locator(".toolbar.show").count(), "只读时悬浮栏未显示");
  assert(
    await page.evaluate(() => [...document.querySelectorAll(".toolbar button")].every((b) => b.getAttribute("aria-disabled") === "true")),
    "只读时仍有可用按钮",
  );
  await page.click("#readonlySwitch");
  await page.waitForTimeout(200);

  // 悬浮栏：右键先隐藏栏再开菜单
  const para = page.locator("#doc p").nth(2);
  const box = await para.boundingBox();
  await page.mouse.click(box.x + 100, box.y + 20, { button: "right" });
  await page.waitForTimeout(250);
  assert(!(await page.locator(".toolbar.show").count()), "右键未隐藏悬浮栏");
  assert(await page.locator(".menu").count(), "右键未打开菜单");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(120);

  // 超大字号 / 首字下沉：浮出、格式化、清除都要保住下沉字号
  await page.click('[data-scene="dropcap"]');
  await page.waitForTimeout(350);
  assert(await page.locator(".toolbar.show").count(), "超大字号选区未浮出工具栏");
  const capHeight = () => page.evaluate(() => {
    const r = getSelection().getRangeAt(0);
    return { height: Math.round(r.getBoundingClientRect().height), text: r.toString() };
  });
  assert((await capHeight()).height > 50, "首字下沉没有大字号");

  await page.locator('.toolbar button[data-cmd="bold"]').click();
  await page.waitForTimeout(200);
  const capBold = await capHeight();
  assert(capBold.text === "傍", "超大字号格式化丢失选区");
  assert(capBold.height > 50, "加粗后首字下沉塌陷");

  await page.locator('.toolbar button[data-cmd="clear"]').click();
  await page.waitForTimeout(220);
  const capClear = await capHeight();
  assert(await page.locator("#doc p.lead").count(), "清除格式丢失 lead 段落");
  assert(capClear.text === "傍", "清除格式丢失选区");
  assert(capClear.height > 50, "清除格式后首字下沉塌陷");

  assert(errors.length === 0, `脚本错误：${errors.join("; ")}`);
  console.log("PASS: 二级菜单选择/返回/关闭；悬浮栏连续点击/保选区/更多/只读/右键互斥/原型下沉");
} finally {
  await browser.close();
}
