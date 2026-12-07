# 编辑器右键格式菜单与选区悬浮栏（Editor Context Menu）

> **模板定位：** LLM 持续实施控制台
> **功能 ID：** `editor-context-menu`
> **对应 SDD Spec：** 无（依据用户 2026-11-18 需求与截图；参考 SiYuan/Joplin/MarkText/VS Code）
> **对应需求：** R-001 ~ R-011
> **功能分支：** `main`（方案阶段，未新建分支）
> **优先级：** P1（编辑器核心写作体验）
> **负责人：** Qingmo 维护者
> **代码基线：** `origin/main@01a58dcf` .. `9c2f0c8` + 工作区（R10）
> **GitNexus 索引：** `9c2f0c8`，CLI `status = ✅ 已是最新`
> **最新代码校准日期：** 2026-12-07
> **文档状态：** v2.0，T-001 ~ T-011 完成，全部质量门通过
> **VERDICT：** `PASS`

---

## 0. LLM-STATE（每轮实施前必须读取）

```yaml
schema_version: "1.0"
feature_id: "editor-context-menu"
feature_name: "编辑器右键格式菜单"
status: "done"                    # todo | in_progress | blocked | partial | done | rolled_back | cancelled
current_task: "T-011"
last_completed_task: "T-011"
next_action: "无；如需扩展见 03 NEXT-001 ~ NEXT-008"
verification_status: "pass"       # ci:web/ci:rust/ci:generated + 两套 E2E 全绿
research_status: "pass"
call_chain_status: "pass"
code_calibration_status: "pass"
decisions_status: "approved"
last_verification_command: "pnpm ci:web && pnpm ci:rust && pnpm ci:generated；playwright 全量 171/171；ci:tauri 2/2；node prototype/check.mjs"
last_updated: "2026-12-07T14:20:00+08:00"
resume_from:
  - "README.md#0-LLM-STATE每轮实施前必须读取"
  - "README.md#10-已确认问题q-001q-011"
  - "01-实施计划.md#6-llm-任务队列"
  - "01-实施计划.md#7-任务详情"
  - "02-实施状态与验证.md#3-执行日志"
  - "05-多轮评审记录.md"
allowed_scope:
  - "docs/todo/editor-context-menu/**（本轮）"
  - "docs/todo/editor-context-menu/prototype/**（视觉基准）"
  - "packages/ui/src/**（仅新增 Menu.tsx/position.ts 与其测试、改 index.ts；不改 Button/cx）"
  - "packages/ui/package.json"
  - "packages/ui/tsconfig.json"
  - "apps/desktop/package.json、pnpm-lock.yaml（剪贴板前端包）"
  - "apps/desktop/src/styles.css（仅追加 @source）"
  - "apps/desktop/src/e2e/bridge.ts（剪贴板种子）"
  - "packages/editor-core/src/format/**"
  - "packages/editor-core/src/index.ts"
  - "apps/desktop/src/features/editor/**（forbidden 列出的除外）"
  - "apps/desktop/src/features/editor/EditorSelectionToolbar.tsx、useSelectionToolbar.ts"
  - "apps/desktop/src/features/workspace/VirtualWorkspaceTree.tsx"
  - "apps/desktop/src/features/workspace/workspaceMenuItems.tsx"
  - "apps/desktop/src/features/workspace/WorkspaceLayout.tsx（仅快捷键重映射）"
  - "apps/desktop/src/features/commands/CommandRegistry.ts（仅可选 menu/extraKeybindings）"
  - "apps/desktop/src/features/commands/keybindings.ts"
  - "apps/desktop/src/lib/ipc/{port,fake,tauri}.ts"
  - "apps/desktop/src/i18n/locales/{zh-CN,en}.ts"
  - "apps/desktop/src/test/setup.ts（仅定位桩）"
  - "src-tauri/Cargo.toml"
  - "src-tauri/src/lib.rs（仅插件注册）"
  - "src-tauri/capabilities/default.json"
  - "src-tauri/tests/security_config.rs"
  - "e2e/**"
  - "e2e-tauri/**"
forbidden_scope:
  - "packages/shared/src/generated/**"
  - "packages/ui/src/Button.tsx"
  - "packages/ui/src/cx.ts"
  - "packages/ui/src/tokens.css（除追加 --qm-z-menu）"
  - "packages/editor-core/src/live-preview/plugin.ts"
  - "packages/editor-core/src/live-preview/specs.ts（除按需导出，不改解析）"
  - "packages/editor-core/src/createEditor.ts"
  - "packages/editor-core/src/extensions/basic.ts"
  - "apps/desktop/src/features/editor/EditorHost.tsx"
  - "apps/desktop/src/features/editor/DocumentSessionContext.tsx"
  - "apps/desktop/src/features/editor/save/**"
  - "apps/desktop/src/features/workspace/SidebarDock.tsx"
  - "src-tauri/src/ipc/contract.rs"
  - "src-tauri/src/lib.rs 的现有 MENU_ACTIONS 表"
  - "minimap/**、mermaid/**、table-blocks.ts 的编辑逻辑"
stop_condition: "Q-001 ~ Q-011 全部 approved/rejected 且记录；所有 required=true 的 T-### 为 done；02 的 VERDICT 为 PASS"
blocker_policy: "遇到 blocked 时记录 B-###、失败证据、已尝试方案和下一恢复动作"
```

> **本轮口径：** T-001 ~ T-011 全部实施并验证；零新增持久化配置、零新增数据表。
>
> **状态更新规则：** 每完成一个任务，同步更新 `current_task`、`last_completed_task`、`next_action`、`verification_status`、`code_calibration_status`、`last_updated`。Q 决策变化必须同步 §10、`01 §12`、`02`。

---

## 1. 一句话结论

> 在保留 CM6 单一文档真源、`CommandRegistry` 单一命令入口和现有原生菜单的前提下，新增**一个共享的可访问 Menu primitive**、**一套纯函数 Markdown 格式引擎**、**一个右键上下文解析/菜单层**，让右键在正文中直接提供加粗/斜体/高亮/段落/标题/列表/链接等常用操作；代码块、表格与 `⇧右键` 继续走 WebView 原生菜单。

当前状态：T-001 ~ T-011 全部完成，两套 E2E 与全量门禁全绿，判定 PASS。

---

## 2. 功能目标与非目标

### 2.1 目标

| R-ID | 目标 | 验收方式 | 状态 |
|---|---|---|---|
| R-001 | 在可编辑正文中右键，于指针位置打开上下文菜单；点在选区内保留选区，点在选区外折叠到点击位置 | 集成测试 + E2E | done |
| R-002 | 行内格式：加粗、斜体、删除线、行内代码、高亮、清除格式 | 单元 + E2E 文本断言 | done |
| R-003 | 块格式：正文、H1–H6、引用、无序/有序/任务列表、代码块 | 单元 + E2E 文本断言 | done |
| R-004 | 剪贴板：剪切、复制、粘贴；全选 | 集成 + Tauri 真机 | done |
| R-005 | 菜单状态反映选区：勾选/混合/禁用；只读时只禁用写操作 | 组件测试 | done |
| R-006 | 键盘可达：`Shift+F10`/ContextMenu 键打开，↑↓/Home/End、→/←、Enter/Space、Esc，关闭后焦点回编辑器 | 组件 + E2E | done |
| R-007 | 只读文档可打开菜单；写命令不产生文档变化 | 单元 + E2E | done |
| R-008 | 原生菜单保留：`⇧右键`、代码块、表格、frontmatter/HTML/数学块等 | E2E + 手工 | done |
| R-009 | 单一实现：菜单只有一个 primitive；命令只走 `CommandRegistry`；工作区树菜单迁移到同一 primitive | 代码评审 + depcruise + 测试 | done |
| R-010 | 不新增持久化配置与数据表；i18n 中英对齐；测试与文档完整 | 全量门禁 | done |
| R-011 | 选中文本后浮出格式栏，行内操作零跳转；连续点击不丢选区；滚动/空选区即隐藏 | 组件 + E2E | done |

### 2.2 非目标

| 项 | 原因 | 后续处理 |
|---|---|---|
| 表格单元格/行列/对齐菜单 | 表格是整体 block widget，源被替换；首期先保原生菜单，避免把选区写进隐藏源 | `NEXT-001` |
| 代码块语言/复制/选择菜单 | 已有卡片「…」菜单与语言选择器；不与右键重复 | `NEXT-002` |
| 文本颜色、字体族/字号 | Markdown 无标准；需要 `<span style>` 渲染支持，超出“格式标记”范围 | `NEXT-003` |
| 首字下沉/字号切换 | 大字号是 CSS 展示层，不是 Markdown；本轮决定不纳入，保持标准 MD，原型仅压测选区 | `NEXT-008` |
| 原生 `NSMenu` 右键 | 需要 Rust 侧菜单构建、动态 DTO、WebView→Rust 往返；与现有 HTML 工作区菜单形成第二渲染器 | `NEXT-004` |
| 插件向菜单注入项目 | 首期只预留 `CommandDefinition.menu` 元数据；无插件运行时 | `NEXT-005` |
| 拼写检查/Look Up/Translate | 依赖 WebKit 原生；通过 `⇧右键` 保留 | `NEXT-006` |
| 可配置菜单项显隐/顺序 | 首期固定顺序；避免新增设置键 | Q-011 |

---

## 3. 调研与调用链证据摘要

### 3.1 证据摘要

| 项 | 状态 | 证据位置 | 结论摘要 |
|---|---|---|---|
| 官方文档调研 | pass | `01 §2.4.1`、`research/01` | CM6 无内置 contextmenu 菜单；`changeByRange` 是多选区唯一正解；ARIA APG 规定菜单焦点/键盘契约；Tauri 有原生 `popup_at` 与剪贴板插件 |
| GitHub 开源实现调研 | pass | `01 §2.4.2`、`research/02` | SiYuan 用 HTML 菜单 + 动态裁剪 + 键盘导航；Joplin/MarkText 用原生菜单但命令与菜单分离；VS Code 用 MenuId + context key + command |
| 论文调研 | pass | `01 §2.4.3`、`research/03` | 稳定空间位置优于频繁自适应；分组/禁用可见优于隐藏；右键是低可发现性入口，需快捷键与面板补足 |
| 方案选项评分 | pass | `research/05` | 渲染层 HTML 98 / 混合 72 / 原生 49；剪贴板插件优于 Web API |
| subagent/GitNexus 调用链分析 | pass | `01 §3`、`research/04` | 当前无右键处理、无格式命令；CM6 右键不移动选区；widget 会吞事件；`EditorSession` CRITICAL、`CommandRegistry` MEDIUM |
| 当前代码实时校准 | pass | `02 §8` | 基线 `01a58dc`；索引已刷新 current；全部候选文件存在且与计划一致 |

### 3.2 当前链路（缺口）

```text
用户右键正文
  -> WebKit 原生 contextmenu
  -> CM6 只记录 inputState.lastContextMenu（view/dist:5353）
  -> WebView 原生菜单（Look Up / Translate / Cut / Copy / Paste / Services）
  -> 光标不动（CM6 mousedown 只在 button===0 建立选区，view/dist:5021-5042）
  -> 没有任何格式入口
```

### 3.3 目标链路

```text
用户右键正文
  -> EditorContextSurface.onMouseDown（button 2 / Ctrl+click，记 gesture）
  -> resolveContextAt -> posAtCoordsWithSide -> 选区内保留 / 选区外折叠
  -> EditorContextSurface.onContextMenu -> 消费 gesture / 原生目标守卫
  -> 打开 EditorContextMenu（portal + role=menu）
  -> 菜单项读取 CommandRegistry（唯一命令源）
  -> EditorSession.edit(state => applyFormat(state, command))
  -> 单个 Transaction：changes + selection + userEvent=input.format + isolateHistory(annotation)
  -> view.dispatch -> 既有 updateListener -> dirty -> SaveCoordinator/DraftJournal
  -> 关闭菜单并 view.focus()
```

关键约束：

1. 右键不改写文档；只有选择菜单项才产生一个事务。
2. 代码块/表格/frontmatter/HTML/数学块与 `⇧右键` 不做拦截。
3. 不新增 `EditorView`、`EditorState`、全局 keydown、dirty 标志或保存订阅。
4. 只读文档允许选择与复制，不允许格式/粘贴/剪切。
5. 无新配置项、无新数据表。

---

## 4. 当前实施状态总览

| T-ID | 任务 | Status | DependsOn | Evidence | Next |
|---|---|---|---|---|---|
| T-000 | 高保真原型与决策确认 | done | — | `prototype/context-menu.html`、14 张截图、Q 全 A | 作为 T-009/T-011 视觉基准 |
| T-001 | 共享 Menu primitive 与定位算法 | done | T-000/Q-001/Q-007 | `packages/ui/src/{Menu,position}.test.tsx` 29 条 | 新增 `packages/ui` 组件与测试 |
| T-002 | 工作区树菜单迁移 | done | T-001 | `VirtualWorkspaceTree.test.tsx` 21 条 | 替换内联菜单 |
| T-003 | 格式上下文/状态纯函数 | done | Q-004/Q-005 | `format/context.test.ts`、`prefix.test.ts` | 新增 `format/context.ts` |
| T-004 | 行内格式算法 | done | T-003 | `format/inline.test.ts` 32 条 | 包裹/解包/转义/多选区 |
| T-005 | 块格式算法 | done | T-003/T-004 | `format/block.test.ts` 30 条 | 前缀扫描/标题/列表/代码块 |
| T-006 | `EditorSession.edit` 与右键选区 | done | T-003/T-004 | session 35 条、surface 9 条 | 单一 dispatch + IME 队列 |
| T-007 | 剪贴板 IPC/插件 | done | Q-003 | clipboard 端口/fake/插件；`security_config` 7/7 | port/fake/tauri/capability |
| T-008 | 命令注册、menu 元数据、i18n/快捷键 | done | T-004/T-005/T-006 | `formatCommands.test.ts` 等 | 单一命令源 |
| T-009 | 右键菜单组件与守卫 | done | T-000/T-001/T-006/T-008 | `editor-context-menu.test.tsx` 7 条 | 集成/键盘/a11y，视觉对齐原型 |
| T-010 | E2E、真机、全量验证与回填 | done | T-002/T-007/T-009/T-011 | C-004 9/9、C-005 2/2、C-999 | 全部质量门 |
| T-011 | 选区悬浮格式栏 | done | T-000/T-008/T-009 | `selection-toolbar.test.tsx` 17 条 | 触发/定位/互斥/测试 |

状态值只允许：`todo`、`in_progress`、`blocked`、`done`、`skipped`。

---

## 5. 交付物清单

| 类型 | 路径/对象 | 预期变更 | 状态 | 证据 |
|---|---|---|---|---|
| Code | `packages/ui/src/Menu.tsx`、`position.ts`、`index.ts` | 新增/导出 | done | none |
| Code | `packages/ui/package.json`、`tsconfig.json`、`apps/desktop/package.json`、`pnpm-lock.yaml`、`apps/desktop/src/styles.css` | 依赖、DOM lib、`@source` | done | `packages/ui/package.json`、`e2e/context-menu.spec.ts` |
| Code | `packages/editor-core/src/format/**` | 新增 | done | none |
| Code | `apps/desktop/src/features/editor/format/**` | 新增 | done | none |
| Code | `apps/desktop/src/features/editor/EditorContextMenu.tsx`、`EditorContextSurface.tsx` | 新增 | done | none |
| Code | `apps/desktop/src/features/editor/EditorSelectionToolbar.tsx`、`useSelectionToolbar.ts` | 新增（R-011） | done | none |
| Code | `apps/desktop/src/features/workspace/workspaceMenuItems.tsx` | 新增 | done | none |
| Code | `VirtualWorkspaceTree.tsx` | 修改（迁移菜单） | done | none |
| Code | `EditorSession.ts` | 修改（`edit`/`selectForContextMenu`） | done | none |
| Code | `CommandRegistry.ts` | 修改（可选 `menu` 元数据） | done | none |
| Code | `WorkspaceLayout.tsx` | 修改（侧栏快捷键重映射，Q-002） | done | none |
| Code | `lib/ipc/{port,fake,tauri}.ts` | 修改（剪贴板） | done | none |
| Code | `src-tauri/Cargo.toml`、`lib.rs`、`capabilities/default.json` | 修改（剪贴板插件） | done | none |
| Prototype | `prototype/context-menu.html`、`prototype/preview-*.png` | 高保真视觉基准 | done | `prototype/README.md` |
| Test | 对应 `*.test.ts(x)`、`e2e/context-menu.spec.ts`、`e2e-tauri/specs/context-menu.spec.ts` | 新增 | done | none |
| i18n | `zh-CN.ts`、`en.ts` | 修改（`commands:format.*`、`editor:contextMenu.*`） | done | `i18n.test.ts` key 对齐 |
| Doc | `README/01/02/03/04/05`、`research/*` | 已创建 | done | 本目录（docs 被 `.gitignore` 忽略，提交需 `git add -f docs/todo/editor-context-menu`） |

---

## 6. 数据模型 / 配置 / 接口

### 6.1 数据模型

无数据库表。新增两个纯类型（内存）：

```ts
// CommandRegistry：菜单投影元数据（可选，不影响既有命令）
export interface CommandMenuMetadata {
  section: "clipboard" | "inline" | "paragraph" | "list" | "insert";
  order: number;
  kind?: "command" | "checkbox" | "radio";
}

export interface CommandToolbarMetadata {
  group: "link" | "inline" | "clear" | "more"; // more 组由组件追加，不注册命令
  order: number;
}

// editor-core：菜单上下文（每次打开计算一次）
export type FormatRegion =
  | "prose" | "link" | "inlineCode" | "inlineMath"
  | "codeBlock" | "table" | "frontmatter" | "html"
  | "mathBlock" | "mermaid" | "widget";

export interface FormatContext {
  region: FormatRegion;
  pos: number;
  link: {
    href: string;
    from: number; to: number;
    textFrom: number; textTo: number;
    hrefFrom: number; hrefTo: number;
  } | null;
}
```

`detectFormatContext(state, pos, assoc)` 的 `assoc` 来自 `posAtCoordsWithSide`，用于 widget 左半的对齐。

### 6.2 配置项

**无新增持久化配置项**（明确遵守“人工同意才新增配置”）。

| 项 | 值 | 说明 |
|---|---|---|
| 菜单顺序 | 固定 | 见 `04 §5.4` |
| 菜单项显隐 | 固定 | 只读时禁用而非隐藏 |
| z-index | `--qm-z-menu: 60`（CSS token） | 高于 `z-50` 对话框，非用户配置 |

### 6.3 API / 对外接口

| 接口 | 变更 | 兼容性 | 验证 |
|---|---|---|---|
| `IpcPort.clipboardReadText/WriteText` | 新增 | 仅新增方法；Fake/Tauri 同步实现 | 单元 + Tauri 真机 |
| `CommandDefinition.menu?` | 新增可选字段 | 既有命令不填即无菜单项 | `CommandRegistry.test.ts` |
| `CommandDefinition.extraKeybindings?` | 新增可选字段 | 与主键位同等冲突检查 | `formatCommands.test.ts` |
| `EditorSession.edit/selectForContextMenu` | 新增方法 | 不改既有方法签名 | session 单测 |
| Tauri `clipboard-manager` 插件 | 新增依赖/权限 | 不改既有 IPC 契约 | `cargo test` + capability 负例 |

---

## 7. 验收标准

| AC-ID | 验收项 | 覆盖任务 | 验证命令/证据 | Status |
|---|---|---|---|---|
| AC-001 | 正文右键在指针处打开菜单；选区内保留，选区外折叠 | T-009 | `e2e/context-menu.spec.ts` | done |
| AC-002 | 加粗/斜体/删除线/行内代码/高亮可包裹与解包，幂等 | T-004 | `format/inline.test.ts` | done |
| AC-003 | 正文/标题/引用/三类列表/代码块可切换；前缀/缩进保留 | T-005 | `format/block.test.ts` | done |
| AC-004 | 一次操作 = 一个 undo 步；`Mod+Z` 可完整回退 | T-004/T-006 | session 单测 | done |
| AC-005 | 只读文档菜单可开、写项禁用、文档不变 | T-006/T-009 | 集成 + E2E | done |
| AC-006 | 剪贴板剪切/复制/粘贴在 WKWebView 真机有效 | T-007 | `pnpm ci:tauri -- context-menu` | done |
| AC-007 | `Shift+F10`/ContextMenu、方向键、Esc、焦点恢复 | T-001/T-009 | `Menu.test.tsx` + E2E | done |
| AC-008 | 代码块/表格/`⇧右键` 仍弹原生菜单 | T-009 | E2E + 手工 | done |
| AC-009 | 工作区树菜单改用共享 Menu，行为不回归 | T-002 | `VirtualWorkspaceTree.test.tsx` | done |
| AC-010 | 无硬编码中文；中英 key/插值对齐 | T-008 | `i18n.test.ts`、`text-scan.test.ts` | done |
| AC-011 | 全量门禁通过 | T-010 | `pnpm ci:web && pnpm ci:rust && pnpm test:e2e` | done |
| AC-012 | 菜单视觉、分组顺序、三态与原型一致 | T-000/T-009 | 对照 `prototype/preview-*.png` | done |
| AC-013 | 悬浮栏选中即现、连续点击不丢选区、大字号定位正确、隐藏条件正确；原型下沉不塌 | T-011 | 组件 + E2E | done |

---

## 8. 验证入口

```bash
open docs/todo/editor-context-menu/prototype/context-menu.html
pnpm vitest run packages/ui/src/Menu.test.tsx packages/editor-core/src/format
pnpm vitest run apps/desktop/src/features/editor/editor-context-menu.test.tsx
pnpm vitest run apps/desktop/src/features/workspace/VirtualWorkspaceTree.test.tsx
pnpm typecheck && pnpm lint && pnpm depcruise
pnpm test
pnpm exec playwright test e2e/context-menu.spec.ts
pnpm ci:tauri -- context-menu
pnpm ci:web && pnpm ci:rust && pnpm ci:generated
```

| C-ID | Command | 何时运行 | 预期 |
|---|---|---|---|
| C-000 | `open prototype/context-menu.html` | 设计变更后 | 8 场景可交互、14 张截图、无脚本错误 |
| C-001 | `pnpm vitest run packages/ui/src/Menu.test.tsx` | T-001 后 | PASS |
| C-002 | `pnpm vitest run packages/editor-core/src/format` | T-004/T-005 后 | PASS |
| C-003 | `pnpm vitest run apps/desktop/src/features/editor/editor-context-menu.test.tsx` | T-009 后 | PASS |
| C-004 | `pnpm exec playwright test e2e/context-menu.spec.ts` | T-010 | PASS |
| C-005 | `pnpm ci:tauri -- context-menu` | T-010（macOS） | PASS |
| C-006 | `cargo test --manifest-path src-tauri/Cargo.toml --test security_config` | T-007 | PASS |
| C-999 | `pnpm ci:web && pnpm ci:rust && pnpm ci:generated && pnpm test:e2e` | 全部完成后 | PASS |

---

## 9. 风险与回滚摘要

| RK-ID | 风险 | 影响 | 缓解措施 | 回滚方式 |
|---|---|---|---|---|
| RK-001 | `EditorSession` 新增方法引入保存/恢复回归 | 高 | 只加方法不改 `attach/handleUpdate/publish`；session 回归单测 | 删除 `edit`/`selectForContextMenu` 与命令注册 |
| RK-002 | 右键选区/焦点错误导致格式落到旧光标 | 高 | mousedown 先折叠/保留；集成测试断言 | 关闭菜单功能，回到原生菜单 |
| RK-003 | 包裹算法破坏 CommonMark 空白/转义规则 | 中 | 纯函数 + 规范用例 + 幂等断言 | 禁用对应命令项 |
| RK-004 | 剪贴板在 WKWebView 失效 | 中 | 插件原生 IPC + 真机验收 + `⇧右键` 兜底 | 移除剪贴板菜单组与插件 |
| RK-005 | 工作区菜单迁移回归删除/回收站 | 中 | 保留现有测试 + 新增键盘/定位测试 | 单独回退 `VirtualWorkspaceTree.tsx` |
| RK-006 | 焦点被菜单抢走导致输入丢失 | 中 | item `mousedown` preventDefault；关闭恢复 `view.focus()` | 同上 |
| RK-007 | 菜单遮挡/越界 | 低 | portal + 翻转/夹取 + resize/scroll 关闭 | CSS 定位回退 |
| RK-008 | 屏幕阅读器读不出勾选态 | 中 | `menuitemcheckbox/radio` + `aria-checked` + VoiceOver 手测 | 修 ARIA |
| RK-009 | 剪贴板权限扩大攻击面 | 低 | 只申请读写文本两条 | 移除权限 |
| RK-010 | 粘贴大文本卡顿 | 低 | 单事务插入 | 后续可测 |

---

## 10. 已确认问题（Q-001 ~ Q-011）

> 状态：全部 `approved`（2026-11-18，维护者采纳全部建议 A）。确认记录见 `05 §R5`，同步 `01 §12` 与 `02`。

| ID | 问题 | 选项 | 建议 | 影响/阻塞 | 状态 |
|---|---|---|---|---|---|
| Q-001 | 菜单渲染层 | A. 自定义 HTML 共享 Menu（推荐）；B. Rust 原生 `popup_at`；C. 原生为主、HTML 兜底 | A：可测试、跨浏览器一致、可复用工作区菜单；B 需新增 IPC/DTO 且插件难扩展 | T-001/T-009 | approved |
| Q-002 | 快捷键策略 | A. 新增格式快捷键并把侧栏切换从 `Mod+B` 改为 `Mod+\`（推荐）；B. 仅菜单不加快捷键；C. 加快捷键但保留 `Mod+B` 侧栏（加粗改用 `Mod+Shift+B`） | A：符合 Word/Typora 肌肉记忆；`Mod+B` 当前无测试锁定 | T-008 | approved |
| Q-003 | 剪贴板实现 | A. 新增 `tauri-plugin-clipboard-manager`（推荐）；B. 菜单不放剪贴板，只靠 `⇧右键`/快捷键；C. `document.execCommand` | A：WKWebView 的 `navigator.clipboard.readText()` 会被沙箱拒绝；B 最省依赖但右键不完整 | T-007 | approved |
| Q-004 | 代码块/表格右键 | A. 保留原生菜单（推荐）；B. 桥接到内层编辑器/单元格；C. 显示裁剪后的自定义菜单 | A：避免隐藏源选区与表格 guard 冲突；首期风险最低 | T-009 | approved |
| Q-005 | “样式”范围 | A. 仅 Markdown 格式标记（推荐）；B. 追加 `<span style="color">` 文本颜色；C. 追加字体/字号 | A：无渲染改动；B/C 需 LP 支持 HTML 样式 | T-003~T-005 | approved |
| Q-006 | 链接编辑 | A. 插入 `[](url)` 占位（有选区则包住并选中 url，空选区落在 `[]` 内）（推荐）；B. 新增内联链接对话框 | A：无新组件/焦点陷阱；B 体验更好但范围更大 | T-004 | approved |
| Q-007 | 工作区菜单迁移 | A. 本功能内迁移（推荐）；B. 另开功能 | A：满足“单菜单实现”；迁移面 LOW 且有现成测试 | T-002 | approved |
| Q-008 | 命令面板暴露 | A. 暴露（推荐）；B. 仅右键菜单 | A：同一 Registry，可发现性与键盘效率更高；无额外实现 | T-008 | approved |
| Q-009 | 只读菜单 | A. 显示菜单、写项禁用（推荐）；B. 只显示复制/全选 | A：结构稳定、可发现；符合菜单空间记忆 | T-009 | approved |
| Q-010 | 菜单顺序 | A. 固定顺序（推荐）；B. 按使用频率自适应 | A：Cockburn 模型指出空间稳定利于专家；自适应会破坏记忆 | T-009 | approved |
| Q-011 | 是否新增配置项 | A. 不新增（推荐）；B. 设置里可开关/裁剪菜单项 | A：满足当前约束；B 需 `uiStore` 键 + 同步白名单 + 设置 UI | T-008 | approved |

**明确结论：** Q-001 ~ Q-011 已全部确认 A，本方案**不新增任何持久化配置项和数据库表**。

---

## 11. 文档索引

| 文档 | 用途 |
|---|---|
| [`00-使用说明.md`](00-使用说明.md) | LLM 执行协议、状态枚举、证据规范 |
| [`01-实施计划.md`](01-实施计划.md) | 调研证据、任务队列、依赖、文件范围、验证 |
| [`02-实施状态与验证.md`](02-实施状态与验证.md) | 执行日志、命令结果、验收覆盖、VERDICT |
| [`03-复盘与交接.md`](03-复盘与交接.md) | 决策、踩坑、回滚、维护、NEXT |
| [`04-设计方案.md`](04-设计方案.md) | 架构、算法、拓扑、时序、兼容、安全 |
| [`prototype/context-menu.html`](prototype/context-menu.html) | 高保真视觉与交互基准 |
| [`05-多轮评审记录.md`](05-多轮评审记录.md) | R1~R7 findings 与处置 |
| [`research/`](research/) | 官方文档、开源实现、论文、代码拓扑原始证据 |

---

## 12. 变更日志

| 时间 | 变更 | 作者/Agent | 证据 |
|---|---|---|---|
| 2026-11-18T14:20:00+08:00 | 创建方案骨架与调研目录 | OpenCode | 用户需求 + 截图 |
| 2026-11-18T15:10:00+08:00 | 完成调研/拓扑并回填 evidence | OpenCode | `research/01-05` |
| 2026-11-18T17:40:00+08:00 | R1 自审：修复 19 项（共 20 项，1 项接受），补齐 `⇧右键`/Ctrl+click/dispose 边界 | OpenCode | `05 §R1`、`04 §5.3/§5.8/§5.9` |
| 2026-11-18T19:10:00+08:00 | R2/R3 复审：36 + 24 项 findings 全关闭；annotation、手势标记、只读豁免、链接算法、范围与依赖修正 | OpenCode | `05 §R2/R3`、`04 §5.3/§5.8/§5.10/§5.9` |
| 2026-11-18T20:05:00+08:00 | Q-001 ~ Q-011 全部采纳 A；新增高保真原型、T-000/AC-012/C-000 | OpenCode | `05 §R5`、`prototype/` |
| 2026-11-18T20:30:00+08:00 | 修复二级菜单被关闭计时器移除；新增 `check.mjs` | OpenCode | `05 §R6` |
| 2026-11-18T21:10:00+08:00 | 新增选区悬浮栏：R-011、§5.12、§7.4、D-022、T-011、AC-013、MP-028~031、4 张截图 | OpenCode | `05 §R7`、用户截图 |
| 2026-11-18T21:35:00+08:00 | 修复悬浮栏只能点一次：解包/清除/插链接重建选区，mousedown 克隆兜底，烟测加四连点 | OpenCode | `05 §R7 F-R7-007/008` |
| 2026-11-18T21:45:00+08:00 | 原型支持超大字号/首字下沉压测：清除时保留类名，新增大字号场景与 3 张截图、烟测断言 | OpenCode | `05 §R7 F-R7-009/010` |
| 2026-11-18T21:55:00+08:00 | 澄清字号/首字下沉非 Markdown，仅展示层；新增 NEXT-008 与原型边界说明 | OpenCode | `04 §5.12`、`03 §8` |
| 2026-11-19 | 决定首字下沉/字号不纳入本轮，保持标准 Markdown；D-023、NEXT-008 记录 | 维护者 | `04 §2.4/§14` |
| 2026-11-19 | 计划/原型一致性审计：下沉改为原型压测、H1 为生产大字号；修截图数、评审计数、T-000 步骤与 T-011 验收 | OpenCode | `01 T-000/T-011`、`02 E-016`、`05 R7` |
| 2026-11-19T11:35 | T-001 ~ T-011 全部实施完成；单测 1149 条、Chromium E2E 9/9、真机 2/2、ci:web/ci:rust/ci:generated 全绿；VERDICT PASS | OpenCode | `02 §2-§6` |
| 2026-12-07 | R8 修复轮（`5d14bc2`）：半覆盖 mark、逐段解析排序、Setext/表格区域、子菜单键盘、z token、重载/只读拖图/粘贴静默丢失；全量门禁全绿 | OpenCode | `02 §R8` |
| 2026-12-07 | R9 修复轮（`9c2f0c8`）：旧语法树与逐行二次方、混合围栏、编码字节与粘贴/剪切竞态、裸前缀/Setext 链接、空白行块切换、行内 mixed、子菜单右击、三份剪贴板与常量漂移；全量门禁全绿 | OpenCode | `02 §R9` |
| 2026-12-07 | R10 修复轮：三层标记、跨围栏/表格/frontmatter 选区、含空行围栏、分隔线、剪切二次竞态、重载/焦点、双行内清单、`onError`；全量门禁全绿 | OpenCode | `02 §R10`、`05 R10` |
