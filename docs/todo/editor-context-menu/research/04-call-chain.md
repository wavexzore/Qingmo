# 调用链与代码拓扑证据（Research 04）

> 采集日期：2026-11-18
> 基线：`main@01a58dcf951a573ea6bb88d657dbc0b179caa2f4`
> 工具：GitNexus CLI（`status` 为 current）+ 只读 subagent + 人工逐行核对
> 结论口径：所有行号均为当前工作树实测；`impact` 结果见 §7。

---

## 1. 入口拓扑：一个窗口只有一个顶层 EditorView

> 代码块卡片会在 `code-blocks.ts:728` 自建嵌套 `EditorView`；它不挂 session，右键层不认它（区域闸门会放行原生菜单）。

```text
app/routes.tsx:8  <WorkspaceLayout/>
  -> WorkspaceLayout.tsx:340 useCommandKeybindings（唯一全局 keydown）
  -> routes.tsx:10 "/" -> <EditorPage/>
       -> EditorPage.tsx:17 useEditor() 取唯一 session
       -> EditorPage.tsx:108-116 <div><EditorHost/></div>
            -> EditorHost.tsx:46 new EditorView({ state: session.editorState, parent })
            -> EditorHost.tsx:51 session.attach(view)
```

证据：

| 事实 | 证据 |
|---|---|
| 顶层只有一处 `new EditorView`（生产代码） | `apps/desktop/src/features/editor/EditorHost.tsx:46`；`EditorHost.tsx:8-11` 注释「the one and only EditorView」；嵌套视图另见 `code-blocks.ts:728` |
| `attach` 拒绝第二次附加 | `EditorSession.ts:543-556`，`if (this.view) throw` |
| 唯一视图挂在 session 私有字段 | `EditorSession.ts:233` `private view: EditorView \| null` |
| 已有只读视图访问器，无需新增 | `EditorSession.ts:343-345` `get attachedView()` |
| `EditorHost` 只依赖 session 身份 | `EditorHost.tsx:63` `[session]` |
| 文档页可挂在 `/` 与 `/editor` 两条路由 | `apps/desktop/src/app/routes.tsx:10-11` |

结论：右键层不能自建 `EditorView`，只能从既有视图取几何信息（`posAtCoords` / `coordsAtPos`）。

---

## 2. 编辑事务出口

```text
调用方
  -> EditorSession.insertDocumentText (708)          // 整篇替换，已有
       -> view.dispatch(transaction) (720)           // 有视图
       -> 或 state = transaction.state + publish + docChanged (722-742)

  -> EditorSession.handleUpdate (1154)                // 视图事务回流
       -> snapshot(saveState=dirty) (1176-1196)
       -> docChangedListeners (1202-1206)
       -> SaveCoordinator / DraftJournal
```

关键点：

| 事实 | 证据 |
|---|---|
| `insertDocumentText` 已实现「有视图 dispatch / 无视图改 state」双路径 | `EditorSession.ts:708-742` |
| 无视图路径必须自己 `publish` 并通知 `docChangedListeners` | `EditorSession.ts:722-742` |
| `readText()` 按需桥接，快照不含正文 | `EditorSession.ts:74`、`335` |
| `readOnly` 只在 `handleUpdate` 里影响 dirty，不阻止事务 | `EditorSession.ts:1176` |
| IME 已有 `pendingTypography/Placeholder/UiCopy` 延迟队列 + `compositionend` 冲刷 | `EditorSession.ts:234-241`、`1021-1035` |

结论：新增 `edit` 必须复用同一双路径；`insertDocumentText` 的发布段应抽成私有方法，避免第二份「无视图提交」实现。

---

## 3. 命令入口

```text
window keydown (keybindings.ts:109)
  -> eventToKeybinding (52)
  -> registry.list().find(binding) (143-149)
  -> registry.execute(id) (152)
       -> command.when() 否 -> BUSY (103)
       -> command.run() (111)
```

| 事实 | 证据 |
|---|---|
| `CommandDefinition` 只有 `id/titleKey/category/keybinding?/when?/run` | `CommandRegistry.ts:8-20` |
| 注册时冲突只 `warn`，不失败 | `CommandRegistry.ts:76-84` |
| `execute` 对 `when=false` 返回 BUSY | `CommandRegistry.ts:103-105` |
| 唯一全局 keydown | `keybindings.ts:109-161`；`WorkspaceLayout.tsx:340` 挂载 |
| `WorkspaceLayout` 在面板/日志/更新打开时禁用键位 | `WorkspaceLayout.tsx:341-346` |
| `Mod+B` 已被 `workspace.toggleSidebar` 占用，且**只在有工作区时注册** | `WorkspaceLayout.tsx:722-744`、`739` |
| `Mod+B` 无任何测试锁定 | 全仓 `grep "Mod+B"` 仅 `WorkspaceLayout.tsx:739` |
| `Mod+K` 是面板保留键，先于注册表匹配 | `keybindings.ts:8`、`132-139` |

结论：

1. 格式化命令必须注册进同一 `CommandRegistry`，否则会出现第二套命令表。
2. `Mod+B` 若不重映射，会随「有无工作区」表现不一致（有工作区时被侧栏抢走）。
3. 单个 `keybinding` 字段不足以表达 `Shift+F10` + `ContextMenu` 两个入口，需要可加性的额外键位数组。

---

## 4. 现有菜单与可访问性基线

| 事实 | 证据 |
|---|---|
| 工作区树右键：仅 `file/symlinkFile`，`preventDefault` 后按指针 `fixed` 定位 | `VirtualWorkspaceTree.tsx:445-456` |
| 菜单是内联 JSX，`role="menu"` + 两个 `role="menuitem"` button | `VirtualWorkspaceTree.tsx:511-546` |
| 关闭依赖 window `click`/`contextmenu`/`keydown Escape` | `VirtualWorkspaceTree.tsx:157-170` |
| 无方向键、无 roving tabindex、无 `aria-checked`、无 focus 恢复 | 同上；`Menu` 相关代码不存在 |
| 文案走 `workspace:menu.*` | `zh-CN.ts` 的 `workspace.menu`；测试用 `getByRole("menu", { name: "文件操作" })` |

现有测试（迁移必须继续通过）：

- `VirtualWorkspaceTree.test.tsx:243-263`：菜单只对文件出现、点击触发回调并关闭。
- `VirtualWorkspaceTree.test.tsx:265-271`：window Escape 关闭。

结论：共享 primitive 必须支持「无锚点元素、外部 Escape、`role=menu` + `aria-label`」三件事，才能零回归替换。

---

## 5. 代码块 / 表格为什么不能直接接管

| 事实 | 证据 |
|---|---|
| CodeMirror widget 默认 `ignoreEvent() = true` | `@codemirror/view` dist:161 |
| `eventBelongsToEditor` 命中 widget 即让 `domEventHandlers` 失效 | dist:4606、4921-4931 |
| 代码块 widget 显式覆写 `ignoreEvent` 为 `true` | `code-blocks.ts:1112-1114` |
| 代码块内部有自己的 `mousedown` 菜单按钮、语言弹层、嵌套 CM | `code-blocks.ts:376-388`、`841`、`930-941` |
| 表格 widget 内部是逐格 `textarea` | `table-blocks.ts`（`TableBlockWidget` 243 起） |
| LP 把所有特殊块汇总为 `blocked` 范围 | `plugin.ts:155-166` |
| 表格/数学/代码块各自持有 `blocked`/`ranges` 字段 | `table-blocks.ts:36`、`math-blocks.ts:21`、`code-blocks.ts` ranges |
| 块间隙点击插件只处理主键 | `block-widget-gaps.ts:30` |

结论：

1. 右键层只能挂 DOM 祖先；注册成 CM 扩展会在 widget 内失效。
2. 一旦在外层拦截，必须先用区域判定把 widget 放行，否则表格单元格/代码块的语言按钮会失去原生行为。
3. 首期把 `codeBlock/table/frontmatter/html/math/mermaid/widget` 全部交还原生菜单。

---

## 6. 只读与硬编码基线

| 事实 | 证据 |
|---|---|
| `EditorState.readOnly` 不阻止程序化 dispatch | CM 官方文档；本仓 `EditorSession.insertDocumentText` 无 readOnly 守卫 |
| 只读来源在快照 `readOnly/readOnlyReason` | `EditorSession.ts:63-64`、`150-151` |
| 桌面源码禁止硬编码汉字（测试文件与 locales 除外） | `i18n/text-scan.test.ts:46-66` |
| `packages/editor-core/src` 也禁止硬编码汉字 | `i18n/text-scan.test.ts:68-73` |
| 中英 key 必须双向对齐 | `i18n/i18n.test.ts`（`flattenKeys`/`flattenLeaves` 双向比较） |

结论：链接占位文字等中文必须由 desktop 传入 editor-core；`packages/ui` 的菜单标签也必须是外部字符串。

---

## 7. GitNexus impact（current 索引）

| 目标 | impacted | risk | direct | processes | modules | 处理 |
|---|---:|---|---:|---:|---:|---|
| `EditorSession` | 90 | **CRITICAL** | 48 | 15 | 8 | 只加方法，不改 `attach/handleUpdate/publish` |
| `createEditorState` | 8 | HIGH | 4 | 2 | 4 | 不改，只从 `format/` 读取 state |
| `CommandRegistry` | 11 | MEDIUM | 6 | 1 | 1 | 只加可选字段，保持既有语义 |
| `EditorHost` | 3 | LOW | 1 | 1 | 1 | 禁改，外层包裹 |
| `VirtualWorkspaceTree` | 3 | LOW | 1 | 2 | 2 | 仅替换菜单渲染 |
| `basicExtensions` | 0 | **UNKNOWN** | 0 | 0 | 0 | 索引无法解析，已用文本确认：`basic.ts:104` 被 `createEditor.ts:141` 展开 |

`EditorSession` 的 15 条受影响流程包含 `SaveCoordinator.retry`、`armScheduledTimers`、`forceSaveOnce` 等保存链，因此 `edit` 必须走 `view.dispatch` 让既有 `updateListener` 触发 dirty，而不是手工改 snapshot。

---

## 8. 测试基线

| 层 | 现状 | 证据 |
|---|---|---|
| 单测 | 已有真实 `EditorView` 挂载模式 | `editor-session.test.ts:125-126`、`247-248` |
| 单测 | 工作区菜单断言 role/name/callback | `VirtualWorkspaceTree.test.tsx:243-271` |
| E2E | Chromium，真实几何 | `playwright.config.ts:13-19` |
| E2E | 只读种子文件已存在 | `e2e/helpers.ts:10` `READONLY_PATH` |
| E2E | 可读磁盘文本 | `e2e/helpers.ts:177-179` `getFileText` |
| E2E | 编辑器定位器排除嵌套代码块 | `e2e/helpers.ts:36-46` |
| Tauri | 真机 WDIO + 单 spec 入口 | `package.json` `ci:tauri`、`scripts/ci/test-tauri.sh` |
| jsdom 限制 | 无 `elementFromPoint`、rect 全 0 | `test/setup.ts:8-15` 注释与 `ResizeObserverMock` |

结论：几何相关断言放 E2E；单测用 `vi.spyOn(view, "posAtCoords")` 注入坐标。
