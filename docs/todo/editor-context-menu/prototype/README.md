# 高保真原型：编辑器右键格式菜单与选区悬浮栏

> 状态：`approved`（2026-11-18，Q-001 ~ Q-011 全部采纳 A）
> 对应设计：`../04-设计方案.md §5.3/§5.4/§5.11/§5.12`
> 对应验收：`AC-012`、`AC-013`（视觉与交互对齐）

## 打开

直接用浏览器打开 [`context-menu.html`](context-menu.html)。无构建、无依赖、不联网。

```bash
open docs/todo/editor-context-menu/prototype/context-menu.html
node docs/todo/editor-context-menu/prototype/check.mjs   # 菜单 + 悬浮栏烟测
```

## 这页验证什么

- 菜单锚点：指针右下 +2px，越界翻转/夹取
- 分区顺序：剪贴板 → 行内 → 段落 ▸ → 列表 ▸ → 链接
- 二级菜单：父项 hover 打开、跨间隙进入不关闭、子项可点击
- 三态：`✓` / `—`（mixed）/ 空
- 只读：写项 `aria-disabled`、复制与全选保留
- 链接命中：打开 / 复制地址 / 编辑
- 原生回退：`⇧右键` 与代码块不弹自定义菜单
- 键盘：`⇧F10` 打开、↑↓/Home/End、→/←、Enter/Space、Esc、Tab
- 选区悬浮栏：选中 140ms 后浮出、连续点击不丢选区、`更多` 转菜单、只读禁用
- 超大字号：选中首字下沉的大字符，工具栏按大矩形定位，格式化后仍保持下沉
- 暗色主题与布局标注

控制台右栏的“预览场景”是评审开关，不属于生产 UI。

## 悬浮栏

“选中悬浮栏”场景会选中一句并浮出工具栏。可验证：

- 圆角图标条、分组分隔、下方尾巴指向选区
- 选区贴近视口顶部时翻到下方、尾巴朝上
- 点击按钮后选区保留、栏不关闭、`aria-pressed` 刷新
- 连续点击加粗→取消→斜体→清除，每一步选区与栏都保持
- 插入链接后选区覆盖占位文本，仍可继续点其他项
- 只读时仍显示但全部禁用
- 滚动、空选区、点击外部、打开菜单、右键均隐藏

## 截图

| 文件 | 场景 |
|---|---|
| `preview-light.png` | 正文右键、混合态、高亮已选 |
| `preview-submenu.png` | 段落子菜单、hover 延迟与左侧翻转 |
| `preview-link.png` | 链接命中组、菜单下置 |
| `preview-readonly.png` | 只读：写项禁用、复制/全选可用 |
| `preview-native.png` | 代码块：WebKit 原生菜单 |
| `preview-dark.png` | 暗色主题 |
| `preview-annotations.png` | 锚点与 `placeMenu` 标注 |
| `preview-toolbar.png` | 选中悬浮栏、尾巴与分组 |
| `preview-toolbar-active.png` | 连续点击加粗/斜体/高亮后三项同时按下、选区保留 |
| `preview-toolbar-readonly.png` | 只读悬浮栏：全部禁用 |
| `preview-toolbar-dark.png` | 暗色悬浮栏 |
| `preview-toolbar-dropcap.png` | 超大字号/首字下沉选区与工具栏 |
| `preview-toolbar-dropcap-bold.png` | 超大字号加粗后仍保持下沉 |
| `preview-toolbar-dropcap-clear.png` | 超大字号清除格式后仍保持下沉 |

## 与真实实现的边界

| 原型做了 | 生产实现不同点 |
|---|---|
| `contenteditable` + Range 直接改 DOM | 走 CM6 `Transaction`，不直接改 DOM |
| 用按钮模拟区域判定 | `posAtCoordsWithSide` + `detectFormatContext` |
| 行内命令直接包/拆标签 | 纯函数产出 `TransactionSpec`，再 `EditorSession.edit` |
| 剪贴板 Web API | 优先 `IpcPort.clipboardReadText/WriteText` |
| 菜单数据手写 | `CommandRegistry` 的 `menu` 元数据投影 |
| 悬浮栏按钮写死 | `CommandRegistry` 的 `toolbar` 元数据投影，`placeToolbar` 定位 |
| 首字下沉用 `.lead::first-letter` 演示 | 本轮不纳入生产，保持标准 MD；仅作大字号压测场景（NEXT-008） |
| 无撤销/保存 | 单事务 + `isolateHistory` + 既有保存链路 |

原型只用于确认视觉、顺序、状态与焦点契约，不作为代码来源。
