# 青墨（Qingmo）前端拓扑分析

- 目标仓库：`/Users/wangxc/Code/Qingmo`
- 索引基线：GitNexus 工作区索引，`indexedAt=2026-10-27T18:36:10Z`，`lastCommit=21a28f5`；分析期间 HEAD 由 `5a214b4` 推进到 `0b5a21d`（`446b90e` 已把 `packages/editor-core/src/extensions/setext.ts` 提交入库），索引现已落后 4 个提交
- 索引规模：**5705 节点 / 14505 边 / 152 社区 / 414 执行流 / 文件级有向环 0**
- 分析范围：`apps/desktop/src`、`packages/editor-core`、`packages/ui`、`packages/shared`、`e2e`、`vite`/`dependency-cruiser` 配置，以及与之对接的 `src-tauri` 命令层（仅用于标注跨边界点）
- 只读：未修改任何源码；唯一写入是本文件
- 主要证据来源：`gitnexus.cypher` / `gitnexus.context` / `gitnexus.impact` / `gitnexus.check` + 源码行号

> 说明：本文的“节点”包含 `Property`(1845)、`Section`(853)、`Const`(335) 等非可执行符号，因此目录节点数不等于函数数。所有度数均为 `CodeRelation` 全类型计数（`CALLS/ACCESSES/DEFINES/CONTAINS/HAS_PROPERTY/IMPORTS/...`），并在需要处标注仅 `CALLS` 的口径。

---

## 1. 概览与统计

### 1.1 节点类型分布（cypher：`MATCH (n) RETURN label(n) AS lbl, count(*)`）

| label | 数量 |
| --- | --- |
| Property | 1845 |
| Function | 991 |
| Section | 853 |
| Method | 429 |
| Process | 414 |
| Const | 335 |
| File | 293 |
| Community | 152 |
| Interface | 133 |
| TypeAlias | 66 |
| Folder | 61 |
| Class | 42 |
| Module | 35 |
| Struct | 34 |
| Impl | 14 |
| Enum | 10 |

### 1.2 边类型分布（cypher：`MATCH ()-[r:CodeRelation]->() RETURN r.type, count(*)`）

| 类型 | 数量 |
| --- | --- |
| CALLS | 2918 |
| ACCESSES | 2782 |
| DEFINES | 2382 |
| STEP_IN_PROCESS | 1757 |
| CONTAINS | 1187 |
| HAS_PROPERTY | 1106 |
| MEMBER_OF | 1000 |
| IMPORTS | 561 |
| HAS_METHOD | 468 |
| USES | 320 |
| METHOD_IMPLEMENTS | 17 |
| IMPLEMENTS | 7 |

`USES`(320) 与 `IMPLEMENTS`(7) 说明静态分析在回调注册（`registerPrepareInstall`、`onDocChanged`、React props）与接口分发处存在边界；`impact` 的 `callableValueReferences` 正是这块的缺口，后文风险章会用到。

### 1.3 目录规模（节点/边由 cypher 逐目录统计；边=源符号位于该目录的全部出边）

| 目录 | 文件 | LoC | 节点 | 出边 | 入度最高符号（全类型入边） |
| --- | --- | --- | --- | --- | --- |
| `apps/desktop/src/app` | 9 | 746 | 76 | 324 | `ipc`(32) |
| `apps/desktop/src/components` | 3 | 276 | 62 | 131 | `push`(159) |
| `apps/desktop/src/features/commands` | 8 | 1167 | 103 | 320 | `execute`(22) |
| `apps/desktop/src/features/editor` | 18 | 3524 | 416 | 2303 | `getSnapshot`(58) |
| `apps/desktop/src/features/update` | 9 | 1261 | 128 | 584 | `snapshot`(17) |
| `apps/desktop/src/features/workspace` | 4 | 702 | 34 | 241 | `renderApp`(4，测试夹具) |
| `apps/desktop/src/i18n` | 4 | 473 | 33 | 42 | — |
| `apps/desktop/src/lib/ipc` | 8 | 1339 | 195 | 739 | `documentOpen`(34) |
| `apps/desktop/src/lib/platform` | 7 | 428 | 53 | 167 | `isComposing`(18) |
| `apps/desktop/src/lib/update` | 5 | 463 | 79 | 286 | `calls`(21) |
| `apps/desktop/src/stores` | 2 | 395 | 75 | 257 | `media`(11) |
| `apps/desktop/src/test` | 1 | 59 | 14 | 14 | — |
| `packages/editor-core/src/live-preview` | 37 | 12067 | 1525 | 4360 | `from`(148，`VisibleRange.from`) |
| `packages/editor-core/src/extensions` | 8 | 741 | 61 | 85 | `load`(22) |
| `packages/ui/src` | 4 | 263 | 14 | 29 | `index.ts`(10) |
| `packages/shared/src` | 23 | 178 | 100 | — | — |
| `e2e` | 10 | 2217 | 165 | 326 | — |
| `src-tauri/src`（对照） | — | — | 419 | 1281 | — |

`live-preview` 一个目录占前端节点 26.7%、出边 30.0%，是绝对重心；`editor-core` 之外的前端业务代码合计约 1.4k 节点。

---

## 2. 分层拓扑

```mermaid
flowchart TB
  subgraph L0["L0 入口"]
    MAIN["main.tsx<br/>uiStore.initialize + createRoot"]
    HTML["index.html / mermaid-renderer.html"]
  end

  subgraph L1["L1 外壳与依赖注入"]
    APPSHELL["AppShell.tsx:13"]
    ERRBD["AppErrorBoundary.tsx:33"]
    TOAST["ToastHost.tsx:25 ToastProvider"]
    SVCPROV["AppServices.tsx:48 AppServicesProvider"]
    CREATESVC["AppServices.tsx:26 createAppServices"]
    UPDATEPROV["UpdateProvider.tsx:46 DefaultUpdateProvider"]
    DOCPROV["DocumentSessionContext.tsx:58 DocumentSessionProvider"]
  end

  subgraph L2["L2 路由与布局"]
    ROUTES["routes.tsx:6 createHashRouter"]
    WSLAYOUT["WorkspaceLayout.tsx:33"]
    EDITORPAGE["EditorPage.tsx:85"]
  end

  subgraph L3["L3 命令 / 主题 / 状态 UI"]
    REG["CommandRegistry.ts:59"]
    KEYB["keybindings.ts:109 useCommandKeybindings"]
    PALETTE["CommandPalette.tsx:28"]
    THEMECMD["themeCommand.ts:16"]
    UISTORE["uiStore.ts:92 UiStore"]
    THEMESVC["useThemeService.ts:12"]
    STATUS["StatusBar.tsx:77"]
    CONFLICT["ConflictBanner.tsx:21"]
    CLOSEDLG["CloseConfirmDialog.tsx:7"]
  end

  subgraph L4["L4 文档会话与保存"]
    SESSION["EditorSession.ts:132"]
    SAVECO["save/SaveCoordinator.ts:102"]
    CLOSEGUARD["useCloseGuard.ts:42"]
    OPENFILE["openFile.ts:17"]
    EDITORHOST["EditorHost.tsx:14"]
  end

  subgraph L5["L5 编辑内核 editor-core"]
    STATE["createEditor.ts:58 createEditorState"]
    BASIC["extensions/basic.ts:81"]
    MD["extensions/markdown.ts"]
    LP["live-preview/plugin.ts:202 livePreview"]
    SPECS["live-preview/specs.ts:665 collectDecorationSpecs"]
    WIDGETS["live-preview/widgets.ts:675"]
    BLOCKS["table/mermaid/toc/details/frontmatter/<br/>math/media/comment/definition-list/html-table"]
    LIMITS["limits.ts:9 LP_MAX_UNITS=2_000_000"]
  end

  subgraph L6["L6 端口"]
    IPCPORT["ipc/port.ts:17 IpcPort"]
    PLATPORT["platform/port.ts:5 PlatformPort"]
    UPPPORT["update/port.ts:10 UpdatePort"]
  end

  subgraph L7["L7 适配器"]
    IPC_TAURI["ipc/tauri.ts:27"]
    IPC_FAKE["ipc/fake.ts:106"]
    PLAT_TAURI["platform/tauri.ts:14"]
    PLAT_FAKE["platform/fake.ts"]
    UPD_TAURI["update/tauri.ts:31"]
    UPD_FAKE["update/fake.ts"]
    E2E["e2e/bridge.ts:70"]
  end

  subgraph L8["L8 Rust（越过 IPC）"]
    CMD_DOC["commands/document.rs"]
    CMD_CLOSE["commands/close.rs + state/close_guard.rs"]
    CMD_UPD["commands/update.rs"]
    WRITER["services/atomic_writer.rs"]
  end

  MAIN --> APPSHELL
  HTML --> MAIN
  APPSHELL --> ERRBD --> TOAST --> SVCPROV --> UPDATEPROV --> DOCPROV --> ROUTES
  SVCPROV --> CREATESVC
  CREATESVC --> IPC_TAURI & IPC_FAKE & PLAT_TAURI & PLAT_FAKE & UPD_TAURI & UPD_FAKE
  CREATESVC -->|"MODE=e2e"| E2E
  ROUTES --> WSLAYOUT --> EDITORPAGE
  WSLAYOUT --> REG & KEYB & PALETTE & THEMECMD & STATUS & CONFLICT & CLOSEDLG & CLOSEGUARD & OPENFILE
  THEMECMD --> UISTORE --> THEMESVC
  THEMESVC --> SESSION
  EDITORPAGE --> SESSION & SAVECO & EDITORHOST
  SAVECO --> SESSION
  EDITORHOST --> SESSION
  SESSION --> STATE --> BASIC & MD & LP
  LP --> SPECS --> WIDGETS & BLOCKS
  SPECS --> LIMITS
  SESSION --> IPCPORT
  CLOSEGUARD --> IPCPORT & PLATPORT
  SAVECO --> IPCPORT
  UPDATEPROV --> UPPPORT
  IPCPORT -.->|"Tauri invoke"| CMD_DOC
  PLATPORT -.->|"Tauri listen"| CMD_CLOSE
  UPPPORT -.->|"Tauri invoke/listen"| CMD_UPD
  CMD_DOC --> WRITER
```

---

## 3. 调用链

标记约定：`⇄IPC` 越过 `IpcPort` 进入 Rust；`⇄EVT` 为 Rust→WebView 事件；`⇄IFRAME` 为沙箱 iframe；`⟳` 为状态回灌。

### 3.1 启动链

| # | 位置 | 符号 | 说明 |
| --- | --- | --- | --- |
| 1 | `apps/desktop/index.html` → `apps/desktop/src/main.tsx:8` | `uiStore.initialize()` | 首帧前落 `data-theme`，避免闪烁（`uiStore.ts:117`） |
| 2 | `main.tsx:11` | `document.getElementById("root")` | 缺失即抛错 |
| 3 | `main.tsx:17` | `createRoot(...).render(<StrictMode><App/></StrictMode>)` | StrictMode 双挂载是后续 attach/dispose 设计的前提 |
| 4 | `App.tsx:1` | `export { AppShell as App }` | 纯转发 |
| 5 | `AppShell.tsx:14` | `<AppErrorBoundary>` | 顶层错误兜底（`AppErrorBoundary.tsx:33`） |
| 6 | `AppShell.tsx:15` | `<ToastProvider>` | 全局 Toast 上下文（`ToastHost.tsx:25`） |
| 7 | `AppShell.tsx:16` | `<AppServicesProvider>` | 依赖注入入口 |
| 8 | `AppServices.tsx:55` | `useState(() => services ?? createAppServices())` | 只求值一次 |
| 9 | `AppServices.tsx:27→31` | `isE2eMode()` → `createE2eServices()` | `MODE=e2e` 时走假适配器（`e2e/bridge.ts:70`） |
| 10 | `AppServices.tsx:33→38` | `isTauriRuntime()`（`platform/runtime.ts:6`）→ `createTauriIpc/Platform/UpdatePort` | 唯一生产分支 |
| 11 | `AppServices.tsx:45-49` | 回退 `new FakeIpc / FakePlatform / FakeUpdatePort` | 纯浏览器（vitest、`vite preview`） |
| 12 | `AppShell.tsx:17` | `<UpdateProvider>`（`UpdateProvider.tsx:64`） | 内部 `DefaultUpdateProvider` 构造 `UpdateController`（`:54`）并 `start()`（`:28`） |
| 13 | `UpdateProvider.tsx:27-32` → `UpdateController.ts:62` | `useControllerLifecycle` → `start()` | 订阅 `UpdatePort.onState/onProgress`（`:135-139`）、`status()`（`:148`）、8s 静默检查（`:157`） |
| 14 | `AppShell.tsx:18` | `<DocumentSessionProvider>` | 文档会话层 |
| 15 | `DocumentSessionContext.tsx:96` | `takePendingDocument(ipc)` | 仅 `?window=document` 窗口（`:37-39`），Rust 侧 `document_open` 建窗时带此参数（`commands/document.rs:85`） |
| 16 | `DocumentSessionContext.tsx:37` / `:88-124` | `isDocumentWindow()` → `useLayoutEffect` | 主窗口同步 `startUntitled()`（`:93`）；文档窗口等 payload，失败回落 untitled（`:104-115`） |
| 17 | `AppShell.tsx:19` | `<RouterProvider router={router}>` | 路由实例在模块级创建（`:11`，`routes.tsx:15`） |
| 18 | `routes.tsx:9-11` | `/`、`/editor` → `<EditorPage/>`，`*` → 重定向 | 两个路径同页 |
| 19 | `WorkspaceLayout.tsx:37-49` | `useDocumentSession()` / `useCloseGuard()` / `useThemeService()` / `useLivePreviewMenu()` | 布局层承担全部跨域编排 |
| 20 | `EditorPage.tsx:85-88` | `session ? <DocumentEditor/> : null` | 无会话即空 |
| 21 | `EditorPage.tsx:77` → `EditorHost.tsx:33` | `new EditorView({ state: session.editorState, parent })` | 全应用唯一 `EditorView` |
| 22 | `EditorSession.ts:497-507` | `attachUpdateListener(view)` | `appendConfig` 注入 updateListener，`view.state` 回写为权威状态 |

跨边界点：**步骤 10/15**（`⇄IPC`，`document_take_pending`）、**步骤 13**（`⇄EVT` `app://update-state` / `app://update-progress`）。

### 3.2 打开链（原生菜单 / Mod+O / 命令面板）

| # | 位置 | 符号 | 说明 |
| --- | --- | --- | --- |
| 1 | `WorkspaceLayout.tsx:143-146` | `platform.onMenuAction(MENU_ACTIONS.fileOpen)` | `⇄EVT` `app://menu-action`，仅当 `menuEnabled`（`:136-138`） |
| 2 | `WorkspaceLayout.tsx:174-181` | `commandRegistry.register({id:"file.open", keybinding:"Mod+O", run: openDocument})` | 快捷键与菜单共用同一命令 |
| 3 | `keybindings.ts:133-139` | `Mod+K` 特判 → `onOpenPalette` | 面板快捷键不入注册表 |
| 4 | `keybindings.ts:141-156` | 命中 `command.keybinding` → `registry.execute` | 事件时读取注册表，避免陈旧快照 |
| 5 | `CommandRegistry.ts:98-119` | `execute(id)` | `when()` 不满足 → `UNAVAILABLE`；重入 → `BUSY` |
| 6 | `WorkspaceLayout.tsx:94-96` | `openingRef.current` 互斥 | 连点只开一次 |
| 7 | `WorkspaceLayout.tsx:100` → `openFile.ts:19` | `openFile(ipc)` | 无 path 参数：路径校验全在 Rust |
| 8 | `openFile.ts:20` → `ipc/port.ts:25` | `ipc.documentOpen()` | `⇄IPC` |
| 9 | `ipc/tauri.ts:29-31` → `commands.ts:17` | `invokeCommand(COMMANDS.documentOpen, {})` | 命令名 `document_open` |
| 10 | `src-tauri/src/commands/document.rs:29-102` | `document_open` | 原生对话框 → `registry.open_path` → `sessions.stage` → `WebviewWindowBuilder(App("index.html?window=document"))` |
| 11 | 分支 A：Rust 建窗成功返回 `Ok(())` | `openFile` 得到 `null` | `WorkspaceLayout.tsx:107-110` 保持当前会话不变 |
| 12 | 分支 B：浏览器/假适配器返回 payload | `openFile` 得到 `FilePayload` | `WorkspaceLayout.tsx:113` `setSession(EditorSession.create(...))` + `:114` `navigate("/editor")` |
| 13 | `DocumentSessionContext.tsx:65-72` | `startSession` | 新建 `SaveCoordinator`（`:67`），旧会话在 `setSession`（`:126-146`）中先 `dispose`（`:132-133`） |
| 14 | `EditorSession.ts:184-186` → `:152-182` 构造 | `create` → 构造 | `createEditorState({doc,...})`（`:159`）、算 `largeFile`（`:168`）、冻结快照（`:170-180`） |
| 15 | `createEditor.ts:58-80` | `createEditorState` | `normalizeLineEndings`（`:64`）+ 三 Compartment |
| 16 | `EditorSession.ts:168` / `createEditor.ts:67` | `doc.length > LP_MAX_UNITS` | 超 2,000,000 单元直接以 source 模式建态 |
| 17 | `EditorPage.tsx:22` | `untitled = session.isUntitled` | 决定 `data-testid` 与是否自动聚焦 |

失败路径：`openFile.ts:21-22` → `normalizeError` → `WorkspaceLayout.tsx:102-105`，`CANCELLED` 静默，其余 `toast.push(t("errors:"+code))`。

### 3.3 编辑链（键入 → 事务 → 装饰 → 保存调度）

| # | 位置 | 符号 | 说明 |
| --- | --- | --- | --- |
| 1 | `EditorHost.tsx:37` | `session.attach(view)` | 第二次 attach 抛错（`EditorSession.ts:364-366`） |
| 2 | CM6 键盘 → `basic.ts:97` | `keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap])` | 编辑器内快捷键 |
| 3 | `basic.ts:58-77` | `selectionTextHighlight` ViewPlugin | 选区逐行反色，服务于 `drawSelection` |
| 4 | `EditorSession.ts:509-539` | `handleUpdate(update)` | `docChanged` 且 `clean` → `dirty`（`:523-526`） |
| 5 | `EditorSession.ts:531-539` | `publish({saveState, selection, cursor, largeFile, livePreview})` | 快照不可变，正文不入快照 |
| 6 | `EditorSession.ts:543-547` | 通知 `docChangedListeners` | 先发布 dirty，再回调，避免被覆盖 |
| 7 | `plugin.ts:190-196` | `livePreviewPlugin` + `atomicRanges` | ViewPlugin 只读视口，`atomicRanges` 防光标落入 widget |
| 8 | `plugin.ts:120-148` | `buildForView` | `doc==0` 或 `>LP_MAX_UNITS` 直接空集（`:122`） |
| 9 | `plugin.ts:135` | `ensureSyntaxTree(state, min(lastRange.to, len), 8ms)` | 单次总预算 `SYNTAX_TREE_BUDGET_MS=8`（`limits.ts:10`） |
| 10 | `plugin.ts:136-146` | 收集 9 个 StateField 的 `blocked` 区间 | frontmatter/toc/definitionList/details/media/comment/table/math/mermaid |
| 11 | `specs.ts:114-140` | `expandVisibleRanges` | 视口扩到整行并合并 |
| 12 | `specs.ts:808-813` | `rangeIsRevealed` | 光标触及边界或选区相交才显源码 |
| 13 | `specs.ts:822-847` | `addReplace` | `line.length > MAX_LINE_UNITS(10_000)` 或已揭示 → 不替换 |
| 14 | `specs.ts:849-858` | `addWidget` | 同样受行宽限制；返回是否接管 |
| 15 | `specs.ts:925-1443` | 单次 `tree.iterate` + `switch(node.name)` | 覆盖标题/强调/删除线/高亮/上下标/行内码/链接/图片/引用/表格/围栏码/HTML/注释/引用定义/实体/emoji/段落/各类 Mark |
| 16 | `specs.ts:1446-1493` | 缩写定义二次扫描 | 只扫 `Paragraph`/标题，排除代码/链接/HTML |
| 17 | `plugin.ts:70-104` | `buildFromSpecs` | `line/mark/replace/widget` → Decoration；widget 同时进 `atomic` |
| 18 | `plugin.ts:164-187` | `LivePreviewViewPlugin.update` | `docChanged` 先 `map(changes)`；组合输入期间冻结；缓存键 `doc/tree/viewport/selection` |
| 19 | `widgets.ts:675-...` | `createLivePreviewWidget` | 18 类 widget 工厂；`math` → `renderTeX`（`widgets.ts:629-641`，`trust:false`） |
| 20 | `mermaid-blocks.ts:199` / `:573` | `MermaidBlockWidget` / `mermaidBlockPreview` | `⇄IFRAME`：`mermaid-render.ts:98-102` 建 `sandbox="allow-scripts allow-same-origin"` 的隐藏 iframe |
| 21 | `mermaid-sanitize.ts:12-...` | `sanitizeMermaidSvg` | 白名单标签/属性后再入 DOM |
| 22 | `EditorSession.ts:439-450` → `SaveCoordinator.ts:144` | `onDocChanged → schedule()` | 编辑环与保存环的接缝 |
| 23 | `SaveCoordinator.ts:176-221` | `schedule` | untitled 只置 dirty；冲突/非可重试错误/在飞/已排重试均只 publish |
| 24 | `SaveCoordinator.ts:535-551` | `armScheduledTimers` | 800ms 去抖 + 5s 最大等待（`SAVE_DEBOUNCE_MS`/`SAVE_MAX_WAIT_MS`，`:8-9`） |

编辑器内的 HTML 安全策略：`inline-render.ts:26-40` 只允许 13 个无属性标签；`media-blocks.ts:44` `DANGEROUS_URL` 拒绝 `javascript/vbscript/data/file`，`:58-67` `safeUrl` 仅放行相对与 `http(s)`；全仓仅 `widgets.ts:665` 用 `textarea.innerHTML` 解析实体。

#### 3.3.1 live-preview 全部子模块

“StateField 型”模块自带 `provide`，把结果同时喂给 `blocked`（阻止主 planner 二次装饰）与自身的 block widget；“纯 planner”模块只导出读取函数，由 `specs.ts` 调用。

> 下表的限额列取自收敛前的本地常量（`*_MAX_UNITS=200k`）。这些常量现已统一为 `limits.ts` 的 `PREVIEW_FULL_MAX_UNITS`（当前 400_000）；`LP_MAX_UNITS` 也已拆成 `PREVIEW_FULL_MAX_UNITS`/`PREVIEW_PARTIAL_MAX_UNITS`。旧名保留只为定位阅读。

| 子模块 | 类型 | 限额 | Widget / 出口 | 职责 |
| --- | --- | --- | --- | --- |
| `plugin.ts` | 装配 | `LP_MAX_UNITS`(2e6) + `SYNTAX_TREE_BUDGET_MS`(8) | `livePreview()` `:202` | ViewPlugin、atomicRanges、9 个 blocked 汇总、缓存键 |
| `specs.ts` | 主 planner | `LP_MAX_UNITS` / `MAX_LINE_UNITS`(1e4) | `collectDecorationSpecs` `:665` | 视口遍历、`rangeIsRevealed`、line/mark/replace/widget 决策 |
| `widgets.ts` | Widget 工厂 | — | 18 个 `WidgetType` 类 + `createLivePreviewWidget` `:675` | DOM 构建、`ignoreEvent`、KaTeX |
| `table-blocks.ts` | StateField | `TABLE_BLOCK_MAX_UNITS`=200k `:17` | `TableBlockWidget` `:136` | GFM 表格转只读表 |
| `mermaid-blocks.ts` | StateField | `MERMAID_BLOCK_MAX_UNITS`=200k `:16` | `MermaidBlockWidget` `:199` | 缩放/适配/源码回退、iframe 渲染 |
| `toc.ts` | StateField | `TOC_BLOCK_MAX_UNITS`=200k `:15` | `TocWidget` `:152` | `[toc]`/`[[_toc_]]`/`<!-- toc -->` → 全文档标题索引 |
| `footnotes.ts` | 纯 planner | 无（随主 planner） | `readFootnoteDefinitions` `:140`、`readInlineFootnotes` `:78` | `[^x]` 引用/定义/行内注 |
| `frontmatter.ts` | StateField | `FRONTMATTER_MAX_UNITS`=200k `:8`；`MAX_SCAN_LINES`=2000；`MAX_DISPLAY_ENTRIES`=24 | `FrontMatterWidget` `:232` | YAML/JSON front matter 表格化 |
| `html-tables.ts` | 纯 planner | `HTML_TABLE_MAX_UNITS`=200k；`MAX_ROWS`=500；`MAX_CELLS`=5e3 `:15-17`；`MAX_SPAN` | `HtmlTableWidget` `:398` | `<table>` 分词、rowspan/colspan 限幅 |
| `details.ts` | StateField | `DETAILS_BLOCK_MAX_UNITS`=200k `:17`；`MAX_BODY_LENGTH`=1e5 | `DetailsWidget` `:534` | `<details>` 折叠、正文 AST 子渲染、`editSource` |
| `attribute-blocks.ts` | 纯 planner | 无 | `readAttributeLine` `:76`、`readTrailingAttributes` `:58` | `{#id .cls}` 属性行/尾随属性、锚点收集 |
| `comment-blocks.ts` | StateField | `COMMENT_BLOCK_MAX_UNITS`=200k `:13` | `CommentWidget` `:127` | HTML/Obsidian 注释折叠 |
| `definition-lists.ts` | StateField | `DEFINITION_LIST_MAX_UNITS`=200k `:14` | `DefinitionListWidget` `:150` | 定义列表转 `dl` |
| `heading-anchors.ts` | 纯 planner | 无 | `slugifyHeading` `:37`、`readHeadingAnchors` `:163` | 标题 slug、HTML 锚点、`#fragment` 解析 |
| `media-blocks.ts` | StateField | `MEDIA_BLOCK_MAX_UNITS`=200k `:14` | `MediaWidget` `:456` | video/audio/picture/img/figure/iframe 卡片、URL 白名单 |
| `math-blocks.ts` | StateField | `MATH_BLOCK_MAX_UNITS`=200k `:14` | `MathBlockWidget` `:200` | `$$` 块级 KaTeX、代码区内跳过（`inCode`） |
| `mermaid-render.ts` | 副作用单例 | 20s/15s 超时、50 条缓存 `:15-18` | `renderMermaid` | 沙箱 iframe + postMessage |
| `mermaid-sanitize.ts` | 纯函数 | 标签/属性白名单 | `sanitizeMermaidSvg` | SVG 消毒 |
| `mermaid-theme.ts` | 纯函数 | — | `resolveMermaidPalette`（出度 42） | 主题令牌 → Mermaid 配置 |
| `theme.ts` | 样式 | — | `livePreviewTheme` | `cm-md-*` 样式 |
| `inline-render.ts` | 纯函数 | 13 标签白名单 | `renderInlineMarkdown` | widget 内部行内 Markdown → DOM |
| `emoji.ts` | 查找表 | — | `emojiForName` | `:name:` → 字符 |
| `markdown-node.ts` | 类型 | — | `MarkdownNode` | Lezer 节点的最小结构类型 |

#### 3.3.2 extensions 全部模块

| 模块 | 作用 | 关键点 |
| --- | --- | --- |
| `basic.ts` | CM6 基线 | `lineNumbers/history/drawSelection/rectangularSelection/lineWrapping/allowMultipleSelections` + `default/history/search` keymap + `search({top:true})`（`:83-100`） |
| `markdown.ts` | GFM/Lezer 语法 + `qingmoHighlightStyle` | 全部颜色走 `--qm-*` 变量；挂 `highlightExtension`/`mathExtension`/`typoraSetextExtension`/`codeLanguages` |
| `languages.ts` | 代码块语言目录 | JS/TS/HTML/CSS 静态内联，其余 `import()` 懒加载（`:11-15` 注释解释原因） |
| `math.ts` | 行内 `$...$` 解析 | 保守规则：`$$`、转义 `\$`、首尾空格、跨行均放弃 |
| `theme.ts` | 明/暗编辑器 chrome | 单一 `editorThemeSpec`，仅 `dark` 标记不同（`:105-118`） |
| `highlight.ts` | `==高亮==` 解析 | 复用 Lezer delimiter 机制，支持内嵌强调 |
| `setext.ts` | Typora 式 setext | 单字符 `-`/`=` 不算下划线；`line.next=0` 屏蔽内建解析器（`:73-79`） |

Compartment 三件套（`themeCompartment`/`readOnlyCompartment`/`modeCompartment`，`createEditor.ts:17-19`）保证上述扩展可热替换而不重建 `EditorView`；`createEditorState` 是唯一装配点（`:69-80`）。


### 3.4 保存链

| # | 位置 | 符号 | 说明 |
| --- | --- | --- | --- |
| 1 | `SaveCoordinator.ts:225-227` | `flush(reason)` | `manual/auto/blur/close` 四入口全部收敛到此 |
| 2 | `SaveCoordinator.ts:262-269` | `enqueue` | 串行队列，防重入竞态 |
| 3 | `SaveCoordinator.ts:340-379` | `flushLoop` | untitled 分支（`:343-369`）先走 Save As |
| 4 | `SaveCoordinator.ts:352-354` | `needsSaveAs` | 仅 `manual` / 有 pending / dirty 才弹框；纯净 untitled 直接 clean |
| 5 | `SaveCoordinator.ts:406` | `saveOnce(takeForcedHash())` | 冲突后强制写携带精确 base hash |
| 6 | `SaveCoordinator.ts:445` | `session.readText()` | 写时读正文，React 从不存正文 |
| 7 | `SaveCoordinator.ts:446-449` | `SaveRequest{docToken,text[,expectedCurrentHash]}` | **不传 path** |
| 8 | `SaveCoordinator.ts:451` → `ipc/port.ts:31` | `ipc.documentWriteAtomic(request)` | `⇄IPC` |
| 9 | `ipc/tauri.ts:41-43` | `invokeCommand(COMMANDS.documentWriteAtomic, request)` | 命令名 `document_write_atomic` |
| 10 | `src-tauri/src/commands/document.rs:178` → `services/atomic_writer.rs` | `document_write_atomic` | 临时文件+rename；base hash 比对 |
| 11 | 成功：`commands.ts:111` → `SaveCoordinator.ts:459` | `session.applySaveResult(result)` | 仅更新 hash/size/mtime（`EditorSession.ts:239-259`） |
| 12 | `SaveCoordinator.ts:463` | `setState(pending ? "dirty" : "clean")` | 保存期间的编辑留到下一轮 |
| 13 | 冲突：`SaveCoordinator.ts:469-473` | `normalized.code === "CONFLICT"` → `conflictDetailsOf(details)` | 校验 `currentHash/currentMtimeMs/currentSize` 三元组（`:68-91`） |
| 14 | `SaveCoordinator.ts:471-473` | `setState("conflict")` + `retryable=false` | 自动保存停摆 |
| 15 | `useSaveCoordinator.ts:18-28` → `EditorPage.tsx:23` | `useSyncExternalStore` → `save.state` | 仅冲突态驱动横幅 |
| 16 | `EditorPage.tsx:50-58` → `ConflictBanner.tsx:21` | 渲染横幅，`currentHash` 作 dismissed 键 | 同一冲突可“稍后”折叠再展开（`EditorPage.tsx:61-76`） |
| 17 | `ConflictBanner.tsx:32-43` | 二次确认后 `onReload` / `onOverwrite` | 单击绝不丢改动 |
| 18 | `EditorPage.tsx:31-36` → `SaveCoordinator.ts:246` → `:308-334` | `reload()` → `reloadOnce()` | `documentReload`（`⇄IPC`）→ `session.replacePayload`（`:316`），重建 state 并清 undo |
| 19 | `EditorPage.tsx:38-41` → `SaveCoordinator.ts:238` → `:286-303` | `forceSave()` → `forceSaveOnce()` | 传 `conflict.currentHash`，成功后清冲突 |
| 20 | Save As 分支：`SaveCoordinator.ts:490-491` → `ipc/port.ts:30` | `ipc.documentSaveAs(text)` | `⇄IPC` `document_save_as` |
| 21 | `SaveCoordinator.ts:499` | `session.adoptSavedAs(payload)` | 不重建 state，保留文本/选区/undo（`EditorSession.ts:261-303`） |
| 22 | `SaveCoordinator.ts:516-524` | `CANCELLED` 分支 | 空文本回 clean，否则回 dirty |
| 23 | 重试：`SaveCoordinator.ts:477` / `:552-559` | `isRetryableSaveError`(`IO`/`BUSY`) → 1/2/4/8/16s 退避 | 上限 5 次（`SAVE_RETRY_DELAYS_MS`，`:10`） |
| 24 | `StatusBar.tsx:123-132` → `EditorPage.tsx:25-30` | 终态错误显示重试按钮 → `coordinator.retry()` | 手动重试清零计数 |

### 3.5 关闭链

| # | 位置 | 符号 | 说明 |
| --- | --- | --- | --- |
| 1 | `src-tauri/src/lib.rs:461-470` | `WindowEvent::CloseRequested` → `api.prevent_close()` → `commands::close::request_close` | 原生关闭永不直接关窗 |
| 2 | `commands/close.rs:47-60` | `emit_to(label, app://close-requested, {reason,target})` | `⇄EVT`；emit 失败则立即放行 |
| 3 | `state/close_guard.rs:50-65` | `CloseGuard.begin(reason, targets)` | 单窗口或全窗口 quit；已有 pending/install/exiting 则拒绝 |
| 4 | `platform/tauri.ts:29-63` | `listen(EVENTS.closeRequested)` | 校验 `payload.target === window.label` |
| 5 | `useCloseGuard.ts:115-118` | `platform.onCloseRequested(reason ⇒ requestClose)` | 订阅入口 |
| 6 | `useCloseGuard.ts:82-90` | `closingRef` 互斥 | 第二次请求直接丢弃（有专门测试） |
| 7 | `useCloseGuard.ts:92-98` | `unsavedUntitled = isUntitled && state∉{clean,readonly}` | untitled 脏文档只问“是否丢弃” |
| 8 | `useCloseGuard.ts:100-103` | `setPrompt({reason, kind:"unsaved"})` | 不触发 Save As |
| 9 | `useCloseGuard.ts:105` → `:61-79` | `saveAndClose(reason)` → `coordinator.flush("close")` | `⇄IPC`（经由 SaveCoordinator） |
| 10 | `useCloseGuard.ts:68-71` | 成功 → `confirmClose(true)` | |
| 11 | `useCloseGuard.ts:73` | 失败 → `setPrompt({kind: result.failure})` | `conflict` 或 `error` |
| 12 | `useCloseGuard.ts:53-59` → `ipc/port.ts:32` | `ipc.appCloseConfirm({allow})` | `⇄IPC` |
| 13 | `ipc/tauri.ts:44-46` → `commands.ts:22` | `invokeCommand(COMMANDS.appCloseConfirm)` | 命令名 `app_close_confirm` |
| 14 | `commands/close.rs:76-110` → `close_guard.rs:89-130` | `CloseGuard.confirm(window, allow)` | `Cancelled` / `Waiting` / `Allowed` |
| 15 | `close_guard.rs:123-124` | `Allowed` 时才真正 close/exit | 多窗口逐个确认 |
| 16 | `useCloseGuard.ts:146-152` / `:154-161` | `allowClose` / `cancelClose` | 供对话框按钮 |
| 17 | `CloseConfirmDialog.tsx:50-67` | `onCancel` / `onAllow`，`data-testid` 区分 `close-confirm`/`close-anyway` | `role="alertdialog"` `aria-modal` |
| 18 | `useCloseGuard.ts:120-143` | `platform.onBlur` + `compositionend` | IME 期间延迟 flush，结束后补发 |
| 19 | `WorkspaceLayout.tsx:49` | `updateBlocked = closing \|\| prompt!==null` | 关闭期间禁用快捷键/菜单/更新对话框 |

### 3.6 更新链

| # | 位置 | 符号 | 说明 |
| --- | --- | --- | --- |
| 1 | `AppShell.tsx:17` → `UpdateProvider.tsx:46-62` | `DefaultUpdateProvider` | `autoCheck = isTauriRuntime && !DEV`（`:57`） |
| 2 | `UpdateProvider.tsx:26-33` → `UpdateController.ts:62-69` | `start()` | `runId++` 后 `bootstrap(run)` |
| 3 | `UpdateController.ts:135-146` | 先订阅后读状态 | 防丢事件 |
| 4 | `UpdateController.ts:148-152` | `port.status()` | `⇄IPC` `app_update_status` |
| 5 | `UpdateController.ts:157-162` | 8s 定时器，仅 `phase==="idle"` 才静默 `check` | |
| 6 | `UpdateController.ts:219-225` | `publish` 丢弃 `generation` 回退的快照 | |
| 7 | `updateCommand.ts:26-30` | 注册 `app.checkForUpdates`，`when: !blocked && phase!=="installing"` | |
| 8 | `updateCommand.ts:32-40` | idle → `controller.check()`；仍 idle → “已是最新” toast；否则开对话框 | |
| 9 | `UpdateHost.tsx:41` → `:64-72` | `useUpdateCommand` + `download()/install()` | |
| 10 | `UpdateHost.tsx:78-89` | `visible` 门控：`!blocked` 且 `generation!==dismissed` | 关闭/确认期间强制隐藏 |
| 11 | `UpdateDialog.tsx:186` / `:191` | `update-download` / `update-install` 按钮 | |
| 12 | `UpdateController.ts:103-131` | `install()`：`installInFlight` 互斥 → `prepareInstall()` → `port.install()` | |
| 13 | `WorkspaceLayout.tsx:74-86` | `registerPrepareInstall` → `coordinator.flush("close")` | 安装前必须落盘；无 coordinator 且有会话 → `IO` |
| 14 | `UpdateHost.tsx:55-62` | `reportError`：`normalizeError` + toast | |
| 15 | `lib/update/tauri.ts:31-68` | `status/check/download/install` + `onState/onProgress` | `⇄IPC` + `⇄EVT` |
| 16 | `src-tauri/src/commands/update.rs:96` / `:186` | `app_update_download` / `app_update_install` | 签名校验失败清理产物（见 `proc_210`） |
| 17 | `UpdateController.ts:242-247` | `reconcile()` 失败后回读 `status()` | 前端从不推断阶段 |

---

## 4. 社区与执行流清单

### 4.1 社区（`MATCH (c:Community)`，共 152；下表按规模取前 25）

| id | label | 规模 | 凝聚度 | 代表成员 |
| --- | --- | --- | --- | --- |
| comm_145 | Live-preview | 36 | 0.868 | `readTrailingAttributes`, `readFootnoteDefinitions`, `resolveHeadingAnchor` |
| comm_225 | Save | 26 | 0.860 | `EditorSession.getSnapshot`, `onDocChanged`, `schedule`, `flush` |
| comm_205 | State | 20 | 0.902 | `update_manager.rs` 的 `finish_check_*`, `begin_download` |
| comm_17 | Live-preview | 19 | 0.973 | `createLivePreviewWidget`, `BulletWidget`…`CodeLanguageWidget` |
| comm_26 | Platform | 17 | 0.386 | `ToastHost.push`, 各 `platform.test.ts` 的 `stop` |
| comm_88 | Cluster_88 | 17 | 0.909 | `mermaid-postprocess.ts` 的 `buildPersonSilhouette`, `snapTerminalTail` |
| comm_149 | Live-preview | 17 | 0.851 | `details.ts` 的 `renderCode/renderList/renderBlock` |
| comm_168 | Live-preview | 17 | 0.955 | `mermaid-blocks.ts` 的 `createSkeleton/createError/applyScale` |
| comm_62 | Save | 15 | 0.500 | `EditorSession.readText/applySaveResult`, `SaveCoordinator.saveOnce` |
| comm_228 | Update | 15 | 0.784 | `UpdateController.check/download/bootstrap/publish` |
| comm_4 | Update | 14 | 0.738 | `AppShell`, `AppServicesProvider`, `ToastProvider`, `createE2eServices` |
| comm_178 | Release | 14 | 1.000 | `scripts/release/check-latest-json.mjs` |
| comm_1 | Editor | 13 | 0.493 | `EditorSession.create/createUntitled`, `close-guard.test.tsx` 夹具 |
| comm_182 | Tests | 13 | 0.788 | `atomic_bench.rs`, `document_registry.rs` |
| comm_196 | Services | 13 | 0.966 | `services/encoding.rs` |
| comm_37 | Ipc | 12 | 0.744 | `FakeIpc.setDiskText`, `SaveCoordinator.test.ts` 夹具 |
| comm_53 | Editor | 12 | 0.745 | `EditorSession` 构造/`adoptSavedAs`/`replacePayload` |
| comm_142 | Live-preview | 12 | 0.647 | `createEditorState`, 各 `stateFor` 测试夹具 |
| comm_78 | Update | 11 | 0.595 | `trackUnlisten`, `isAppErrorCode`, `normalizeError` |
| comm_153 | Live-preview | 11 | 0.733 | `specs.ts` 的 `enter`/`spansLines`/`collectExcludedRanges` |
| comm_157 | Live-preview | 11 | 0.846 | `html-tables.ts` 解析器 |
| comm_193 | Services | 11 | 0.933 | `services/atomic_writer.rs` |
| comm_200 | State | 11 | 0.769 | `document_registry.rs` 的 `save_as`/`resolve_save_target` |
| comm_210 | State | 10 | 0.625 | `window_sessions.rs` 的 `stage/take_pending` |
| comm_202 | Tests | 10 | 0.833 | `document_open.rs` 集成测试 |

分布特征：`Live-preview` 系社区合计 > 20 个且多为高凝聚度小块（按文件/关注点切分），说明装饰器已被拆得足够细；`Save`/`State`/`Ipc` 系社区跨越 Rust 与 TS，是天然的高耦合带。

### 4.2 执行流（`MATCH (p:Process)`，共 414；下表取步数前 22）

| id | label | 步数 | 入口 | 终端 |
| --- | --- | --- | --- | --- |
| proc_0_appshell | AppShell → AppError | 9 | `AppShell.tsx:AppShell` | `errors.ts:AppError` |
| proc_1_appshell | AppShell → IsAppErrorCode | 9 | 同上 | `errors.ts:isAppErrorCode` |
| proc_2_appshell | AppShell → MessageFor | 9 | 同上 | `errors.ts:messageFor` |
| proc_3_reload | Reload → ParseJsonEntries | 9 | `SaveCoordinator.reload` | `frontmatter.ts:parseJsonEntries` |
| proc_4_reloadonce | ReloadOnce → Push | 9 | `SaveCoordinator.reloadOnce` | `ToastHost.push` |
| proc_5_reloadonce | ReloadOnce → Unquote | 9 | 同上 | `frontmatter.ts:unquote` |
| proc_6_armscheduledtimers | ArmScheduledTimers → FlushStatus | 8 | `armScheduledTimers` | `EditorSession.flushStatus` |
| proc_185_appshell | AppShell → Push | 8 | `AppShell` | `ToastHost.push` |
| proc_186_constructor | Constructor → Unquote | 8 | `EditorSession.constructor` | `unquote` |
| proc_187_forcesave | ForceSave → FlushStatus | 8 | `forceSave` | `flushStatus` |
| proc_251_constructor | Constructor → Push | 8 | `EditorSession.constructor` | `push` |
| proc_253_forcesaveonce | ForceSaveOnce → FlushStatus | 8 | `forceSaveOnce` | `flushStatus` |
| proc_292_retry | Retry → FlushStatus | 8 | `retry` | `flushStatus` |
| proc_318_retryonce | RetryOnce → FlushStatus | 8 | `retryOnce` | `flushStatus` |
| proc_7_appshell | AppShell → OnState | 7 | `AppShell` | `UpdatePort.onState` |
| proc_8_runmenucommand | RunMenuCommand → CopyFormat | 7 | `WorkspaceLayout.runMenuCommand` | `FakeIpc.copyFormat` |
| proc_9_paint | Paint → StripFrontMatter | 7 | `MermaidBlockWidget.paint` | `mermaid-theme.stripFrontMatter` |
| proc_10_constructor | Constructor → SummaryText | 7 | `EditorSession.constructor` | `details.summaryText` |
| proc_11_armscheduledtimers | ArmScheduledTimers → SameCursor | 7 | `armScheduledTimers` | `sameCursor` |
| proc_12_armscheduledtimers | ArmScheduledTimers → SameSelection | 7 | `armScheduledTimers` | `sameSelection` |
| proc_181_defaultupdateprovide | DefaultUpdateProvider → AppError | 7 | `DefaultUpdateProvider` | `AppError` |
| proc_182_defaultupdateprovide | DefaultUpdateProvider → IsAppErrorCode | 7 | 同上 | `isAppErrorCode` |

链路对应流：

- 启动 = `proc_0/1/2/7/185`（AppShell 扇出到 Toast/Update）
- 打开 = `proc_8/14/15/28/29/30/247`（7 条 `runMenuCommand` 变体，`proc_30` 明确落到 `IpcPort.documentOpen`）
- 保存 = `proc_6/11/12/20/187/192/193/211/253/263/292/318/355/356/365`
- 关闭 = `proc_62_usecloseguard`（`useCloseGuard → requestClose → saveAndClose → confirmClose`，4 步）
- 更新 = `proc_46/48/181/182/183/188/210`

注意：`ConflictBanner`、`buildLivePreviewDecorations`、`UpdateController.install` 均**不属于任何 Process**（cypher 交集为空），说明它们只被 props/回调或测试直接触达，静态流程未覆盖。

---

## 5. 关键符号

| 符号 | 文件 | 入度 | 出度 | 所属流程 | 风险 |
| --- | --- | --- | --- | --- | --- |
| `ToastProvider.push` | `components/ToastHost.tsx:30` | 170 | 33 | 31 条（含 `proc_185/251/290/316/337/351/363/381/387/391/394`） | **CRITICAL**，110 受影响，`epistemic=lower-bound`（4 处调用被丢弃） |
| `EditorSession.getSnapshot` | `features/editor/EditorSession.ts:483` | 81 | 13 | 7 条 | **CRITICAL**，17 受影响，16 条流 |
| `IpcPort.documentWriteAtomic` | `lib/ipc/port.ts:31` | 27 | 49 | 2 条 | 高：唯一写盘契约 |
| `UpdateController.install` | `features/update/UpdateController.ts:103` | 26 | 21 | 0（经 `useCallback` 值传递） | `UNKNOWN`：`callableValueReferences` 未被跟踪，不能当成“无人调用” |
| `normalizeError` | `lib/ipc/errors.ts:81` | 22 | 39 | 31 条 | 高：所有错误形态的唯一收口 |
| `CommandRegistry.execute` | `features/commands/CommandRegistry.ts:98` | 18 | — | 多条 `runMenuCommand` | 中：所有命令的唯一执行口 |
| `EditorSession.replacePayload` | `features/editor/EditorSession.ts:308` | 4 | 47 | 12 条 | 中：重建 state、清 undo |
| `SaveCoordinator.flush` | `features/editor/save/SaveCoordinator.ts:225` | 7（仅 `CALLS`）/ 26（全类型） | 25 | 8 条 | **CRITICAL** |
| `createEditorState` | `packages/editor-core/src/createEditor.ts:58` | 15 | 35 | 19 条 | **HIGH**，5 受影响 |
| `livePreview` | `packages/editor-core/src/live-preview/plugin.ts:202` | — | — | 4 条 | **HIGH**，5 受影响，3 个模块 |
| `collectDecorationSpecs` | `packages/editor-core/src/live-preview/specs.ts:665` | 3 | 6 | 0 | LOW（但单函数 757 行，认知风险高） |
| `specs.ts:enter`（闭包） | 同上 `:929` | — | **114** | — | 全仓出度最高方法 |
| `resolveMermaidPalette` | `live-preview/mermaid-theme.ts` | — | **42** | — | 全仓出度最高函数 |
| `WorkspaceLayout` | `features/workspace/WorkspaceLayout.tsx:33` | — | 27 | — | 编排扇出中心 |
| `buildToc` / `buildMermaidBlocks` / `buildTableBlocks` / `buildDetails` / `buildFrontMatter` / `buildMedia` / `buildMathBlocks` / `buildComments` / `buildDefinitionLists` | `live-preview/*.ts` | 各 39–41 | 6–15 | 各 5 条 | 中：每次 update 全部重算（受 `blocked` 与 200k 限额约束） |
| `buildLivePreviewDecorations` | `live-preview/plugin.ts:110` | 3 | 4 | 0 | 仅测试与导出使用，生产 `buildForView` 直连 `collectDecorationSpecs` |

---

## 6. 信任边界与 IPC 契约面

### 6.1 边界一：WebView ↔ Rust

- 能力清单：`src-tauri/capabilities/default.json` 只给 `main` 与 `doc-*` 窗口 `core:event:allow-listen/unlisten` + 11 个 `allow-*`。
- 命令面（`lib/ipc/commands.ts:16-28`，与 `src-tauri/src/ipc/contract.rs:6-18` 逐字对应）：
  `document_open` / `document_take_pending` / `document_reload` / `document_save_as` / `document_write_atomic` / `app_close_confirm` / `app_set_live_preview` / `app_update_status` / `app_update_check` / `app_update_download` / `app_update_install`
- 事件面（`commands.ts:46-51`）：`app://close-requested`、`app://update-state`、`app://update-progress`、`app://menu-action`
- 关键约束：**webview 从不持有路径**。`IpcPort` 全部方法是 `docToken`/文本/布尔，Rust 侧 `DocumentRegistry` 持有 path（`port.ts:11-16` 注释）；`openFile` 连 path 形参都没有（`openFile.ts:17`）。
- 配置面：`withGlobalTauri=false`（`tauri.conf.json:13`）；生产 CSP `script-src 'self'`、`connect-src 'self' ipc: http://ipc.localhost`、`frame-src 'self'`、`object-src 'none'`、`base-uri 'none'`；`img-src`/`media-src` 仅额外放行 `asset:`、`https:`、`data:`、`blob:`；`assetProtocol.enable=true`、scope 为空并在运行时按文档目录授权。
- 结构防线：`dependency-cruiser.config.cjs:5-24` 禁止任何环，并把 `@tauri-apps/*` 限制在 `lib/{ipc,platform,update}/tauri.ts` 三个文件，同时禁止 `packages/*` 触碰 Tauri。
- 契约一致性：`contract.test.ts:15-66` 固定 11 命令 / 4 事件 / 8 菜单动作与 ACL 命名；`scripts/ci/negative-contract.sh`、`negative-capability.sh` 做反向验证。生成类型由 `ts-rs` 产出到 `packages/shared/src/generated/`，`AppError.ts:1` 有“勿手改”头。
- 缺口：命令名/事件名是**双份手写镜像**（TS 数组 vs Rust `const &[&str]`），只靠测试对齐，没有单一生成源；`AppErrorCode` 亦然（`errors.ts:8-28` 手抄 19 个码 + `satisfies`）。

### 6.2 边界二：Mermaid 沙箱 iframe

- `mermaid-render.ts:98-102` 动态建 iframe，`sandbox="allow-scripts allow-same-origin"`，离屏、仅作渲染面。
- 通道：`postMessage` 的 `qingmo:mermaid:render` / `qingmo:mermaid:result` / `qingmo:mermaid:ready`（`:10-12`），20s 请求超时、15s 就绪超时（`:15-17`），缓存上限 50（`:18`）。
- 返回 SVG 必须经 `sanitizeMermaidSvg` 白名单过滤后才进主 DOM（`mermaid-sanitize.ts:12+`）。
- `allow-same-origin` 是 CSP `script-src 'self'` 的硬要求，已在 `:46-56` 记录；代价是沙箱与主文档同源（非不透明源）。

### 6.3 边界三：文档内容 → DOM

- 行内 HTML：13 个无属性标签白名单（`inline-render.ts:26-40`），`renderInlineMarkdown` 全程 `createElement`/`textContent`，**不用 innerHTML**（`inline-render.ts:113` 注释）。
- 媒体：`safeUrl`/`safeSrcset` 只放行相对与 `http(s)`（`media-blocks.ts:58-76`）；裸 `<iframe>` 只渲染成“惰性卡片”，不真正加载（`media-blocks.test.ts:58-65`、`live-preview.test.ts:1219-1220`）。
- 数学：`katex.render(..., {trust:false, throwOnError:false, strict:"ignore"})`（`widgets.ts:631-637`），异常回落纯文本。
- HTML 表格：自写分词 + DOM 构建，`HTML_TABLE_MAX_ROWS=500` / `MAX_CELLS=5_000`（`html-tables.ts:15-17`）。

### 6.4 错误模型

- Rust：单一 `AppError{code,message,details?}`，`code` 为 19 值 `AppErrorCode`，`SCREAMING_SNAKE_CASE`（`error.rs:9-34`）。
- TS：`AppError extends Error` 且实现生成 DTO，`toJSON()` 可回序列化（`errors.ts:43-62`）。
- 归一：`normalizeError` 对 `Error`/字符串/未知值一律降级 `IO`，仅保留合法 `code`（`errors.ts:81-108`）。
- `Result<T,E>` 用于可预期失败（`packages/shared/src/result.ts:1-9`），`openFile`、`CommandRegistry.execute`、`SaveCoordinator.flush` 均返回 `Result`/`FlushResult` 而非抛出。
- 观察：`normalizeError` 对任意对象只要 `code` 合法即透传，`details` 完全不做形状校验；`SaveCoordinator.conflictDetailsOf` 是唯一的 details 形状闸门（`:70-93`），其余消费方（如 `UpdateHost.reportError`）直接信任。

---

## 7. 死代码、孤儿、环与风险

### 7.1 循环依赖

`gitnexus.check(checks:["cycles"])` → `{status:"clean", enumeration:"complete", cycleCount:0, componentCount:0}`。`dependency-cruiser` 亦把 `no-circular` 设为 error（`dependency-cruiser.config.cjs:4-9`）。**未发现文件级有向环。**

### 7.2 孤儿与死代码（cypher：`IMPORTS` 入度为 0 且非测试）

| 对象 | 判定 |
| --- | --- |
| `apps/desktop/src/lib/ipc/index.ts`、`lib/platform/index.ts`、`lib/update/index.ts` | 三个 barrel **无任何导入者**（`grep 'lib/ipc"'` 等均为空）；实际代码全部深路径导入 |
| `EDITOR_MODE`、`EditorMode`（`packages/editor-core/src/index.ts`） | 仅声明处出现，外部引用 0；`EditorSession` 用布尔 `previewEnabled` 而非该常量 |
| `buildLivePreviewDecorations`（`plugin.ts:110`） | 生产路径不调用（`buildForView` 直接用 `collectDecorationSpecs`），仅测试与 barrel 导出 |
| `main.tsx`、`mermaid-renderer.ts` | 入度 0 但属入口（`index.html` / `mermaid-renderer.html` 的 `<script>`），非死代码 |
| `styles.css`、`packages/ui/src/tokens.css` | 经 CSS `@import` 引入，图里无 IMPORTS 边（`styles.css:2`），非死代码 |
| `apps/desktop/src/test/setup.ts` | 由 `vitest.config.ts:5` 引用 |

### 7.3 高危耦合

1. **`ToastProvider.push`（CRITICAL / 110 受影响 / 45 条流）** —— 任何错误分支都直连它，改签名会波及命令、保存、更新、关闭四条链。`epistemic=lower-bound`：有 4 处调用点因接收者类型不可判而被丢弃。
2. **`EditorSession.getSnapshot`（CRITICAL / 17 受影响 / 16 条流 / 入度 81）** —— 被当作 store 读取原语，几乎所有 hook 与 `SaveCoordinator` 都依赖它。
3. **`SaveCoordinator.flush`（CRITICAL / 8 条流）** —— 单一写盘闸门，4 个入口共用。
4. **`createEditorState`（HIGH）与 `livePreview`（HIGH，3 模块）** —— 编辑内核的公开构造函数；`livePreview` 的 `compartment` 重配置语义一旦破坏，source/LivePreview 切换与大文件降级同时失效。
5. **`specs.ts:enter` 出度 114、文件 1502 行** —— 单函数承载全部节点分派，是认知与合并冲突热点。
6. **`WorkspaceLayout` 出度 27** —— 一个组件同时管命令注册、菜单分发、关闭守卫、主题、预览菜单、更新拦截、对话框；任一职责增加都会继续抬高扇出。

### 7.4 其他风险

- **视口装饰的缓存键含选区字符串**（`plugin.ts:43-49`）：每次光标移动都会生成新 key 并触发全量重建，长文档快速移动光标时是主要抖动源；仅靠 `sameKey` 短路。
- **`SYNTAX_TREE_BUDGET_MS=8`**（`limits.ts:10`）在超大文档上可能拿不到完整树，装饰会以“部分树”渲染，直到后续 tree 更新才纠正（`plugin.ts:132-135` 注释承认）。
- **`TOC` 每次全文档扫描**（`toc.ts:72-119` `scanDocument`，由 `buildToc` 直接调用），与 `plugin.ts` 的“只看视口”策略不一致；`TOC_BLOCK_MAX_UNITS=200_000` 是唯一刹车（与 `PREVIEW_FULL_MAX_UNITS=400_000` 独立）。
- **限额双层不一致**：`LP_MAX_UNITS=2_000_000` 允许进入 LivePreview，但 9 个子模块各自 `PREVIEW_FULL_MAX_UNITS=400_000` 就整体退出（`frontmatter.ts:8`、`toc.ts:15`、`media-blocks.ts:14` 等）。1.9MB 文档会得到“部分装饰”：主 planner 仍在跑，块级 widget 全部消失。
- **`MAX_LINE_UNITS=10_000`** 让超长行静默退回源码（`specs.ts:827`、`:853`），用户无提示。
- **假适配器进生产包**：`AppServices.tsx:3-12` 静态导入 `FakeIpc/FakePlatform/FakeUpdatePort`（437+70+246 行），只有 `e2e/bridge.ts` 靠 `MODE` 被摇树；纯 Tauri 包仍带全部 fake。`vite.config.ts` 的 `manualChunks` 也未把它们单独切块。
- **`doc-*` 窗口拿到全量 11 个命令**（`capabilities/default.json`）：文档窗口实际只需要 document_* 与 close_confirm，`app_update_*` 的授权偏宽。
- **`useCloseGuard` 的 flush 失败即开框**（`:61-77`）：`error` 与 `conflict` 被同等对待成“仍要关闭吗”，终端错误没有单独的修复入口（只有状态栏重试）。
- **`EditorPage` 无直接测试**：作为页面组件只被 `routes.tsx` 引用，`DocumentEditor` 的冲突三动作仅通过 `save-ui.test.tsx` 单独渲染 `ConflictBanner` 验证。
- **`install` 风险为 `UNKNOWN`**（`impact` 返回 `impactedCount=0`）：`UpdateHost` 通过 `useCallback` 传值，静态图看不到调用，属 `callableValueReferences` 类盲区。

---

## 8. 测试覆盖矩阵

计数：单元/组件测试 **43 文件 / 348 例**；Playwright **8 spec / 64 例**。E2E 以 `vite build --mode e2e` + `__QINGMO_E2E_SEED__` 注入 `FakeIpc` 驱动（`playwright.config.ts:20-25`、`e2e/helpers.ts:34-42`）。

| 链路/模块 | 单测 | E2E | 覆盖判定 |
| --- | --- | --- | --- |
| 启动/路由 | `ui-shell.test.tsx`(3)、`app-services.test.ts`(2) | 全部 spec 的 `openApp` | **部分**：`main.tsx`、真实 `createRoot` 无测试 |
| IPC 契约 | `contract.test.ts`(5)、`ipc.test.ts`(25) | — | **充分**（错误码/命令名/ACL 名/归一化） |
| 打开 | `open-flow.test.tsx`(13) | `open-edit-save.spec.ts`(打开/取消/只读) | **充分** |
| 会话生命周期 | `document-session.test.tsx`(3)、`editor-session.test.ts`(10) | — | **部分**：无多窗口并发用例 |
| 编辑绑定 | `editor-binding.test.tsx`(7)、`large-file.test.ts`(6) | — | **部分**：大文件仅单测 |
| 装饰器 | `live-preview.test.ts`(65)、9 个块级 test(共 44)、`corpus.test.ts`(1) | `markdown-syntax.spec.ts`(28) | **充分**（单元+E2E 双层） |
| Mermaid | `mermaid-theme.test.ts`(11)、`mermaid-sanitize.test.ts`(3)、`mermaid-postprocess.test.ts` | `mermaid-card.spec.ts`(8) | **充分** |
| 保存核心 | `SaveCoordinator.test.ts`(20) | `open-edit-save.spec.ts`(自动保存/Save As 取消/IME) | **充分** |
| 冲突 | 同上（4 例） | `conflict.spec.ts`(2) | **充分** |
| 关闭 | `close-guard.test.tsx`(9) | `close-guard.spec.ts`(6) | **充分** |
| 保存 UI | `save-ui.test.tsx`(8) | — | **部分**：`EditorPage` 本体未渲染 |
| 命令/快捷键 | `CommandRegistry.test.ts`(7)、`keybindings.test.tsx`(13)、`CommandPalette.test.tsx`(10) | `palette-theme.spec.ts`(2) | **充分** |
| 主题 | `uiStore.test.ts`(5)、`theme.test.ts`(2)、`themeCommand.test.ts`(1) | `palette-theme.spec.ts` | **部分**：`useThemeService` 无直接用例 |
| i18n | `i18n.test.ts`(3) | — | 部分（仅 key 完整性） |
| 更新控制器 | `UpdateController.test.ts`(7) | `update.spec.ts`(6) | **充分** |
| 更新 UI | `UpdateHost.test.tsx`(7)、`UpdateProvider.test.tsx`(3) | 同上 | **部分**：`UpdateDialog` 无独立用例 |
| 平台适配 | `platform.test.ts`(8) | — | 部分（`onBlur`/`listen` 目标过滤） |
| IPC 适配（Tauri） | `ipc.test.ts` 内 mock `invoke` | 真实 Tauri 二进制 | **缺失**：无 Tauri 集成/E2E |
| Mermaid 渲染子页 | — | `markdown-syntax.spec.ts`(CSP/iframe) | 部分：`mermaid-renderer.ts` 自身无单测 |
| 错误边界 | 仅被 3 个测试 import | — | **缺失**：无触发 `componentDidCatch` 的用例 |
| `useEditorStatus` | `editor-binding.test.tsx` 间接 | — | 部分 |
| `openFile` 归一化 | `open-flow.test.tsx:124` | — | 充分 |

**空白区**：`main.tsx`、`useThemeService.ts`、`EditorPage.tsx`（直接渲染）、`UpdateDialog.tsx`（直接渲染）、`mermaid-renderer.ts`、真实 Tauri 适配器、`AppErrorBoundary` 的错误路径、多窗口 `doc-*` 并发、`doc-*` 窗口的 ACL 越权用例。

---

## 9. 结论：能力清单

| 能力 | 状态 | 依据 |
| --- | --- | --- |
| Tauri/浏览器/E2E 三态依赖注入 | 实现 | `AppServices.tsx:26-44` 三分支 + `e2e/bridge.ts:70` |
| 无 path 的文档 IPC（docToken 句柄） | 实现 | `port.ts:11-35`、`document.rs:29-102` |
| 打开即新窗口 + 待取 payload | 实现 | `document.rs:85`、`DocumentSessionContext.tsx:88-124` |
| 单一 `EditorView` 与 attach 互斥 | 实现 | `EditorHost.tsx:33-45`、`EditorSession.ts:360-379` |
| 视口内 LivePreview 装饰 | 实现 | `plugin.ts:120-148`、`specs.ts:114-140` |
| 9 类块级 widget + 18 类行内 widget | 实现 | `plugin.ts:209-218`、`widgets.ts:675+` |
| 行宽/文档体量降级 | 实现 | `limits.ts:9-11`、`specs.ts:827,853` |
| 块级模块独立限额 | 实现 | 9 个模块统一用 `PREVIEW_FULL_MAX_UNITS=400_000` |
| 大文件强制 source 且禁止再开预览 | 实现 | `EditorSession.ts:168,398-405`、`WorkspaceLayout.tsx:212-215` |
| Compartment 热切换模式/主题/只读 | 实现 | `createEditor.ts:17-51`、`EditorSession.ts:398-437` |
| 800ms 去抖 + 5s 上限 + 串行化 | 实现 | `SaveCoordinator.ts:176-221,262-269,535-551` |
| IO/BUSY 指数退避（5 次） | 实现 | `SaveCoordinator.ts:477-478,552-559` |
| 冲突检测、二次确认、精确 hash 覆盖、重载 | 实现 | `SaveCoordinator.ts:238-334,469-473`、`ConflictBanner.tsx:32-43` |
| Save As 后保留文本/选区/undo | 实现 | `EditorSession.ts:261-303` |
| untitled 关闭只问不存 | 实现 | `useCloseGuard.ts:92-103` |
| 多窗口关闭闸门 | 实现 | `close_guard.rs:50-130` |
| IME 组合期延迟 flush | 实现 | `useCloseGuard.ts:120-143`、`platform/composition.ts` |
| 命令注册表 + 面板 + 冲突告警 | 实现 | `CommandRegistry.ts:71-119`、`CommandPalette.tsx:28` |
| 快捷键（Mod+O/S/K/Shift+L） | 实现 | `keybindings.ts:52-156`、`WorkspaceLayout.tsx:174-217` |
| 主题持久化 + 系统跟随 | 实现 | `uiStore.ts:117-181` |
| 中/英 i18n（默认 zh-CN） | 实现 | `i18n/index.ts:14-27` |
| 状态栏（保存态/光标/编码/EOL/大小/模式/只读原因） | 实现 | `StatusBar.tsx:77-151` |
| Toast（3.2s 自动消失、aria-live） | 实现 | `ToastHost.tsx:30-60` |
| 更新检查/下载/安装 + 安装前落盘 | 实现 | `UpdateController.ts:77-131`、`WorkspaceLayout.tsx:74-86` |
| 更新代际防回退、进度按 generation 过滤 | 实现 | `UpdateController.ts:219-239` |
| Mermaid 沙箱 + SVG 白名单 | 实现 | `mermaid-render.ts:98-102`、`mermaid-sanitize.ts` |
| KaTeX（trust=false） | 实现 | `widgets.ts:629-641` |
| HTML/媒体 URL 收窄 | 实现 | `inline-render.ts:26-40`、`media-blocks.ts:44-76` |
| CSP + 最小 ACL + 适配器隔离 | 实现 | `tauri.conf.json:26`、`capabilities/default.json`、`dependency-cruiser.config.cjs:10-24` |
| 需求要求的单一契约生成源 | **部分** | 命令/事件/错误码仍是 TS 手写镜像（`commands.ts:16-28`、`errors.ts:8-28`），仅测试对齐 |
| 大文件降级提示 | **部分** | 仅状态栏 `large-file-hint`（`StatusBar.tsx:140-148`），无一次性说明 |
| 冲突态下的关闭修复入口 | **部分** | 只提供“仍要关闭”，无“重试保存” |
| 更新安装失败的阶段回读 | 实现 | `UpdateController.ts:242-247` |
| 真实 Tauri 适配器自动化测试 | **缺失** | 无 Tauri 集成测试；`ipc.test.ts` 全为 mock |
| 错误边界自动化测试 | **缺失** | 无 `componentDidCatch` 用例 |
| 多窗口并发/ACL 越权测试 | **缺失** | 无 `doc-*` 场景用例 |
| 死代码清理（3 barrel / `EDITOR_MODE`） | **缺失** | 入度 0 |
| 统一装饰缓存失效策略（避免选区抖动重建） | **缺失** | `plugin.ts:43-49` 把 selection 纳入 key |

---

## 附录：可复现证据

| 结论 | 查询/调用 |
| --- | --- |
| 节点/边类型分布 | `MATCH (n) RETURN label(n), count(*)`；`MATCH ()-[r:CodeRelation]->() RETURN r.type, count(*)` |
| 目录节点/边 | 逐目录 `MATCH (n) WHERE n.filePath STARTS WITH '<dir>' RETURN count(*)`；`MATCH (a)-[r:CodeRelation]->(b) WHERE a.filePath STARTS WITH '<dir>' RETURN count(*)` |
| 社区清单 | `MATCH (c:Community) RETURN c.id, c.heuristicLabel, c.symbolCount, c.cohesion ORDER BY c.symbolCount DESC` |
| 社区成员 | `MATCH (s)-[:CodeRelation {type:'MEMBER_OF'}]->(c:Community {id:'<id>'}) RETURN s.name, s.filePath` |
| 流程清单/步骤 | `MATCH (p:Process) RETURN p.id, p.heuristicLabel, p.stepCount, p.entryPointId, p.terminalId`；`MATCH (s)-[r:STEP_IN_PROCESS]->(p:Process {id:'<id>'}) RETURN r.step, s.name` |
| 入/出度 | `MATCH (x)-[r:CodeRelation]->(s) WHERE s.name='<n>' RETURN count(r)`；反向同理 |
| 风险 | `impact(target/file_path 或 target_uid, direction:"upstream", summaryOnly:true)` |
| 环 | `check(checks:["cycles"])` |
| 孤儿文件 | `MATCH (f:File) OPTIONAL MATCH (a:File)-[rel:CodeRelation {type:'IMPORTS'}]->(f) WITH f, count(rel) AS deg WHERE deg=0 ...` |
| 测试→源码映射 | `MATCH (t:File)-[:CodeRelation {type:'IMPORTS'}]->(s:File) WHERE t.filePath CONTAINS '.test.' OR t.filePath STARTS WITH 'e2e/'` |
