# 官方文档与标准证据（Research 01）

> 采集日期：2026-11-18
> 基线：`main@01a58dc`
> 用途：为 `D-001`（HTML 菜单而非原生菜单）、`D-003`（`changeByRange` 多选区）、`D-005`（ARIA 菜单契约）、`D-009`（剪贴板插件）提供一手依据。
> 规则：只记录官方文档/标准的原文结论，不记录博客二手转述。

---

## 1. CodeMirror 6

### 1.1 右键事件：CM6 不移动选区、不打开菜单

证据文件：`node_modules/.pnpm/@codemirror+view@6.43.15/node_modules/@codemirror/view/dist/index.js`

| 行 | 代码 | 结论 |
|---:|---|---|
| 5021-5042 | `handlers.mousedown = (view, event) => { ... if (!style && event.button == 0) style = basicMouseSelection(view, event) ... }` | 只有主键（`button === 0`）才创建 `MouseSelection`。右键不改选区、不聚焦、不折叠光标。 |
| 5047-5050 | `else { view.inputState.setSelectionOrigin("select.pointer") }` | 右键只更新选择来源标记。 |
| 5353-5355 | `observers.contextmenu = view => { view.inputState.lastContextMenu = Date.now() }` | CM6 只记录时间戳，不消费事件，原生菜单照常弹出。 |

对方案的影响：

1. 「点在选区内保留、点在选区外折叠」必须由应用层在 `mousedown` 阶段显式完成，不能依赖 CM。
2. `⇧右键` 只要不拦截即可保留原生菜单；无需额外分支。

### 1.2 多选区编辑：`changeByRange`

来源：<https://codemirror.net/docs/ref/#state.EditorState.changeByRange>

原文要点：

> `changeByRange(f: (range: SelectionRange) => {range: SelectionRange, changes?: ChangeSpec, effects?: StateEffect | readonly StateEffect[]}) → {changes: ChangeSet, selection: EditorSelection, effects: StateEffect | undefined}`
>
> 「The `changes` returned by the function are mapped through the changes of the other ranges, and the returned range **is interpreted in the coordinates of the document after the changes for this range were applied**.」

对方案的影响：

- 每个选区独立产生 `changes`，CM 负责交叉映射，避免「先算 3 个偏移量再顺序应用导致偏移漂移」。
- 返回的 `range` 是**该段改动之后**的坐标：包裹 `foo` → `**foo**` 后要返回 `range(from+2, to+2)`。
- `applyInlineFormat` / `applyClearFormat` 统一走 `changeByRange`，天然支持多光标。

### 1.3 单步撤销：`isolateHistory`

来源：<https://codemirror.net/docs/ref/#commands.isolateHistory>

原文要点：

> `isolateHistory: AnnotationType<"before" | "after" | "full">`
>
> 「Facet that can be used to control whether a transaction should be isolated in the undo history.」

结合 `Transaction.userEvent`（<https://codemirror.net/docs/ref/#state.Transaction.userEvent>，CM 用 `input.type` / `input.paste` 等前缀做撤销分组）：

- `isolateHistory.of("full")` 放进 `TransactionSpec.annotations`，**不是 `effects`**（`Annotation.define()` 没有 `is` 方法，放 effects 会抛 `TypeError`）。
- `userEvent: "input.format"` 提供分组前缀，二者合起来使「一次格式命令 = 一个撤销步」且不与相邻输入合并。
- 该 annotation 由格式事务自带，不依赖任何全局标志。

### 1.4 widget 事件隔离：`ignoreEvent`

来源：<https://codemirror.net/docs/ref/#view.WidgetType.ignoreEvent>

原文要点：

> 「`ignoreEvent(event: Event) → boolean`：默认 `true`。Return `true` if the event should be ignored by the editor.」

证据文件同一份 dist：

| 行 | 代码 |
|---:|---|
| 161 | `ignoreEvent(event) { return true; }`（基类默认） |
| 4606 | `if (!eventBelongsToEditor(this.view, event) \|\| ...) return` |
| 4921-4931 | `eventBelongsToEditor` 遍历 `event.target → contentDOM`，命中 `widget.ignoreEvent(event)` 即返回 `false` |

对方案的影响：

- 代码块/表格/widget 内部事件**不会**进入 `EditorView.domEventHandlers`。因此右键层不能注册为 CM 扩展，必须挂在 React 祖先 DOM 上（原生事件仍会冒泡到祖先）。
- 反过来，正因为挂在外层，必须显式做区域判定，否则会把 widget 内的右键抢走。

### 1.5 `EditorState.readOnly` 不拦截程序化事务

来源：<https://codemirror.net/docs/ref/#state.EditorState.readOnly>

原文要点：

> 「The `readOnly` flag **only** controls whether the editor lets the user edit the document... programmatic changes are still possible.」

对方案的影响：`EditorSession.edit` 必须显式判 `snapshot.readOnly`，否则只读文档会被格式命令改写。

---

## 2. W3C ARIA Authoring Practices（菜单模式）

来源：<https://www.w3.org/WAI/ARIA/apg/patterns/menu/>

必须实现的契约（原文条目归纳）：

| 项 | 契约 |
|---|---|
| 角色 | 容器 `role="menu"`；条目 `role="menuitem"` / `menuitemcheckbox` / `menuitemradio` |
| 状态 | `aria-checked` 表达勾选/单选；禁用用 `aria-disabled="true"`（仍可聚焦） |
| 打开 | `Enter` / `Space` / `ArrowDown` 打开并把焦点放到首项 |
| 方向键 | `ArrowDown`/`ArrowUp` 移动并循环；`Home`/`End` 到首/末项 |
| 子菜单 | `aria-haspopup="menu"` + `aria-expanded`；`ArrowRight` 打开并进入，`ArrowLeft` 关闭并回到触发项 |
| 字符 | 可打印字符做首字母跳转 |
| 关闭 | `Escape` 关闭并把焦点还给触发元素；`Tab` 关闭菜单并移出 |
| 焦点 | 菜单打开后焦点必须在菜单内，不能留在被遮挡的内容上 |

对方案的影响：`Menu` primitive 的键盘/焦点行为按上表实现；`EditorContextMenu` 关闭后调用 `session.focusEditor()` 把焦点交还编辑器。

同一个模式也用于原生 `⇧右键`：APG 明确「菜单是临时的、由按钮或上下文触发」，因此自定义菜单与原生菜单可以共存，不构成两套导航模型。

---

## 3. MDN 剪贴板

来源：<https://developer.mozilla.org/en-US/docs/Web/API/Clipboard/readText>

原文要点：

> 「The `readText()` method... returns a `Promise`... **only available in secure contexts**... The browser may prompt the user for permission.」

来源：<https://developer.mozilla.org/en-US/docs/Web/API/Clipboard/writeText>

> `writeText()` 同样需要安全上下文与用户激活。

对方案的影响：

1. 读剪贴板是**异步 + 可能被拒**，菜单命令必须处理 reject（Toast + 保留原生 `⇧右键` 兜底）。
2. WKWebView 中 `navigator.clipboard.readText()` 常因缺少用户激活/权限被拒；仓库已有 `navigator.clipboard.writeText()` + `execCommand("copy")` 兜底（`apps/desktop/src/about/AboutWindow.tsx:22-39`），但**没有**读路径。
3. 因此粘贴走原生 IPC（见 §4），不赌 Web API。

---

## 4. Tauri 剪贴板插件

来源：<https://v2.tauri.app/plugin/clipboard/>

原文要点：

| 项 | 结论 |
|---|---|
| 安装 | `npm run tauri add clipboard-manager`（Rust crate + JS 包） |
| Rust 版本 | 「requires a Rust version of at least **1.90**」；本仓库 `src-tauri/Cargo.toml:8` 为 `rust-version = "1.90"`，满足 |
| JS API | `import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager"` |
| 默认权限 | 「No features are enabled by default... read and/or write access is needed」 |
| 权限标识 | `clipboard-manager:allow-read-text`、`clipboard-manager:allow-write-text`（另有 deny 同名片） |

对方案的影响：

- 新增 `Cargo.toml` 依赖 + `.plugin(tauri_plugin_clipboard_manager::init())` + `capabilities/default.json` 两条权限。
- 权限是**插件命名空间**，不经过 `src-tauri/src/ipc/contract.rs` 的 48 条命令表，因此 `apps/desktop/src/lib/ipc/contract.test.ts:16` 的 `COMMAND_NAMES` 精确数组不需要改动（只改 `security_config.rs` 的权限白名单）。
- 插件在 Rust 侧直连系统剪贴板，绕开 WKWebView 的用户激活限制。

---

## 5. 采纳结论

| RS-ID | 结论 | 落地决策 |
|---|---|---|
| RS-001 | CM6 完全不处理右键菜单与右键选区 | 应用层 `mousedown` 捕获 + `contextmenu` 拦截，`⇧右键` 放行（`D-001`/`D-004`） |
| RS-002 | `changeByRange` 是多选区唯一正确入口，且返回坐标是改动后坐标 | 所有行内格式走 `changeByRange`（`D-003`） |
| RS-003 | `readOnly` 不拦程序化事务 | `edit` 显式守卫（`D-006`） |
| RS-004 | widget 默认吞掉 CM DOM 事件 | 右键层挂在 React 祖先，配合区域判定（`D-004`） |
| RS-005 | APG 规定菜单焦点/键盘/角色契约 | `Menu` 按 APG 实现，关闭恢复编辑器焦点（`D-005`） |
| RS-006 | 剪贴板读是异步且易被拒 | 原生插件 + 失败提示 + `⇧右键` 兜底（`D-009`） |

## 6. 不适用/未采纳

| 来源 | 结论 | 不采纳原因 |
|---|---|---|
| `EditorView.domEventHandlers` | 可注册 `mousedown`/`contextmenu` | widget 内失效（§1.4），且 `plugin.ts` 属禁改范围 |
| Rust 原生 `popup_at` | Tauri 可构建原生菜单 | 需要动态 DTO + WebView↔Rust 往返；工作区已有 HTML 菜单，原生会形成第二渲染器（`D-001`） |
| `document.execCommand("paste")` | 同步调用简单 | WKWebView 无 `paste:` 响应链时不可靠，且无法处理权限 | 
