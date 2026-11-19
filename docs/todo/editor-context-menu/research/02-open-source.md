# 开源实现调研（Research 02）

> 采集日期：2026-11-18
> 工具：DeepWiki MCP（仓库级问答）
> 目的：确认「编辑器右键菜单」在成熟项目中的分层方式，提取可迁移的结构，而不是照抄代码。
> 说明：DeepWiki 回答只作为**结构证据**，具体行号以回答中点名的路径为准；未读取到的实现细节在「未验证」列标注。

---

## 1. SiYuan（`siyuan-note/siyuan`，AGPL-3.0）

问题：编辑器右键菜单如何实现、如何定位裁剪、如何键盘导航。

结论（DeepWiki 摘要）：

| 事实 | 证据路径 |
|---|---|
| 使用**自绘 HTML `Menu`**，不是原生菜单 | `app/src/menus/Menu.ts` |
| 定位/裁剪与键盘导航拆成独立模块 | `app/src/menus/menuPosition.ts`、`app/src/menus/menuKeyboard.ts` |
| 应用级 `contextmenu` 监听统一接管多数区域的原生菜单 | `app/src/menus/index.ts` |
| 编辑器处理器**忽略 Shift+右键**并停止传播 | `app/src/protyle/wysiwyg/index.ts` |
| 多块选区/嵌入块转交 gutter 菜单；正文走 `contentMenu` | `app/src/protyle/wysiwyg/index.ts`、`app/src/menus/protyle.ts` |
| 菜单项模型含 `accelerator`、`disabled`、`checked`、`submenu` | `app/src/menus/protyle.ts`（`IMenu`/`MenuItem`） |
| 内容菜单锚点为指针 `y + 13`，高度 26；gutter 按钮菜单锚定按钮左下 | `app/src/menus/protyle.ts` |

可借鉴：

1. **`⇧右键` 放行原生菜单**——与本方案 `D-004` 完全一致，说明该约定在真实产品中成立。
2. **定位算法独立成纯模块**（`menuPosition.ts`），便于单测；本方案 `D-007` 采用同样的纯函数拆分。
3. **特殊块（表格/嵌入）单独路由**，正文走通用内容菜单；对应本方案「表格/代码块/数学块不接管」。
4. 菜单项自带 `checked/disabled`，由构建器按选区状态决定；对应 `FormatState`。

不直接复用：

- SiYuan 的菜单构建器与 Protyle 模型强耦合（`protyle` 参数贯穿），Qingmo 的 `EditorState` 只有一份，移植成本高于重写。
- AGPL-3.0，代码不可直接搬入 Apache-2.0 仓库（结构可借鉴）。

未验证：`menuPosition.ts` 的翻转/夹取公式、`menuKeyboard.ts` 的循环与子菜单行为（DeepWiki 未返回实现体）。

---

## 2. Joplin（`laurent22/joplin`，AGPL-3.0）

结论（DeepWiki 摘要）：

| 事实 | 证据路径 |
|---|---|
| 使用 **Electron 原生 `Menu.popup`**，非 HTML | `packages/app-desktop/gui/NoteEditor/NoteBody/CodeMirror/utils/useContextMenu.ts` |
| 监听 `webContents` 的 `context-menu`，判断指针在编辑器内后 `preventDefault` | 同上 + `.../v5/CodeMirror.tsx` |
| 文本菜单为剪切/复制/粘贴/粘贴为 Markdown + 拼写建议 + 插件项 | 同上 |
| 资源/图片走另一套资源菜单 | 同上 |
| 系统默认菜单另有 `electron-context-menu`，被编辑器 hook 抑制 | `packages/app-desktop/services/electron-context-menu.js` |

可借鉴：

1. **指针归属判定**先行，命中编辑器才接管；对应本方案的 `posAtCoords` + 区域判定。
2. **剪贴板放在首位并保留系统拼写项**；本方案首组即剪贴板，拼写检查留给 `⇧右键`。
3. **资源/特殊目标单独成菜单**，避免一个构建器塞满分支。

不采用：

- Electron 原生菜单，Qingmo 是 Tauri + WKWebView，原生路径需要 Rust DTO 与往返（见 `04 §14` 方案 B）。
- 插件上下文项：Qingmo 无插件运行时（`NEXT-005`）。

---

## 3. MarkText（`marktext/marktext`，MIT）

结论（DeepWiki 摘要）：

| 事实 | 证据路径 |
|---|---|
| Electron `webContents.on("context-menu")` → `showEditorContextMenu` | `packages/desktop/src/main/.../EditorWindow`（窗口创建处） |
| 菜单动作经 `mt::cm-*` IPC → renderer `bus.emit` → `editor.vue` → Muya 方法 | `editor.vue` 的 `LISTEN_FOR_CONTEXT_MENU` |
| 阅读模式另有 renderer 侧 `reading-context-menu` | `editor.vue` + Muya |
| 菜单定义文件 | `packages/desktop/src/main/contextMenu/editor.ts` |

可借鉴：

1. **菜单项与命令解耦**：菜单只发稳定动作 ID，执行端独立。对应本方案「菜单项映射 `CommandRegistry` 命令 ID」。
2. **编辑态与阅读态菜单分离**：对应本方案「只读仍显示菜单但禁用写项」的差异化状态，而不是两套菜单。

不采用：

- IPC 往返执行命令（`mt::cm-*`）：Qingmo 的 `CommandRegistry` 在 renderer 内，直接调用即可，无需过 Rust。
- MIT 许可允许复用代码，但 MarkText 基于 Electron `MenuItem`，与 HTML 渲染器不同构。

---

## 4. VS Code（`microsoft/vscode`，MIT）

结论（DeepWiki 摘要）：

| 事实 | 证据路径 |
|---|---|
| `MenuId.EditorContext` 标识编辑器右键位置 | `src/vs/platform/actions/common/actions.ts` |
| `MenuRegistry.appendMenuItem` 贡献命令/子菜单，带 `group`、`order`、`when` | 同上 |
| `when` 是 context-key 表达式，可组合/取反；`Paste` 要求编辑器可写 | `src/vs/editor/contrib/clipboard/browser/clipboard.ts` |
| `ContextMenuController` 取 `contextMenuId` → `getMenuActions` → 递归展开子菜单 → 空组之间加分隔线 → 无项则不显示 | `src/vs/editor/contrib/contextmenu/browser/contextmenu.ts` |
| 键盘触发时**定位到光标附近**；鼠标触发时定位到指针 | 同上 |
| 显示前会聚焦编辑器 | 同上 |

可借鉴（本方案的核心结构来源）：

1. **命令注册表 + 菜单元数据**：菜单不持有命令列表，只投影注册表。对应 `D-002`。
2. **`when` 可用性谓词**：不可用项由谓词决定，不是散落分支。对应 `command.when`。
3. **分组 + 组内排序 + 空组不渲染分隔线**：对应 `CommandMenuMetadata.section/order` 与 `Menu` 的分隔线折叠。
4. **键盘触发锚定光标、鼠标触发锚定指针**：对应 `EditorContextSurface` 的两条锚点路径。
5. **无可用项就不弹菜单**：对应「区域不允许时放行原生菜单」。

不采用：

- `MenuId` 字符串注册表与 context-key 表达式引擎：Qingmo 只有一处菜单，静态 `when` 函数足够，引入 DSL 属于过度设计。
- VS Code 的 `group` 是任意字符串 + 排序规则；本方案用有限 `section` 枚举，避免运行时排序歧义。

---

## 5. 横向对比

| 维度 | SiYuan | Joplin | MarkText | VS Code | 本方案 |
|---|---|---|---|---|---|
| 渲染层 | HTML | Electron 原生 | Electron 原生 | 自绘 | HTML（`packages/ui`） |
| `⇧右键` 原生 | 是 | 未验证 | 未验证 | 是 | 是 |
| 特殊块单独路由 | 是（表格/嵌入） | 是（资源） | 是（阅读态） | 是（多 editor） | 是（原生放行） |
| 菜单项来源 | 构建器内联 | 构建器内联 | IPC 动作 | MenuRegistry + when | CommandRegistry + menu 元数据 |
| 键盘导航 | 独立 `menuKeyboard.ts` | 原生 | 原生 | 控制器 | `Menu` primitive（APG） |
| 定位算法 | 独立模块 | 原生 | 原生 | 控制器 | `position.ts` 纯函数 |

结论：**HTML 渲染 + 注册表投影 + 独立定位/键盘模块 + 特殊目标放行** 是唯一同时满足「可测试、可复用、与现有 HTML 菜单同构」的组合；Joplin/MarkText 的原生路线与 Tauri 现有 IPC 契约冲突最大。

## 6. 许可边界

| 仓库 | 许可 | 可否复制代码 | 本方案做法 |
|---|---|---|---|
| siyuan | AGPL-3.0 | 谨慎（衍生作品） | 只借鉴结构 |
| joplin | AGPL-3.0 | 谨慎 | 只借鉴结构 |
| marktext | MIT | 可以 | 结构借鉴，未复制 |
| vscode | MIT | 可以 | 结构借鉴，未复制 |

> 本方案所有实现均为按 Qingmo 类型系统重写，不含上游代码片段。
