# 论文与 HCI 证据（Research 03）

> 采集日期：2026-11-18
> 工具：Exa（检索）+ 官方页面/PDF 摘要
> 用途：为「空间稳定优先于自适应」（`D-010`）、「分组与可见禁用」（`D-011`）、「快捷键是补充而非替代」（`D-012`）、「锚点就近」（`D-004`）提供依据。
> 边界：下列研究多来自桌面菜单/标记菜单实验，不能直接外推到所有场景；每节都写明适用边界。

---

## 1. 菜单选择的预测模型

Cockburn, A., Gutwin, C., Greenberg, S. **A Predictive Model of Menu Performance**. CHI 2007.
<https://dl.acm.org/doi/10.1145/1240624.1240723>
PDF：<https://csse.canterbury.ac.nz/andrew.cockburn/papers/paper191-cockburn.pdf>

原文模型：

```text
T_i = T_ds_i + T_p_i
```

- `T_ds_i`：第 i 项的决策/搜索时间。
- `T_p_i`：按 Fitts 定律指向第 i 项的移动时间。
- 作者指出：随着熟练度提高，用户会从**线性视觉搜索**过渡到**对数决策时间**；模型把两部分相加来预测总选择时间。

对本方案的意义：

1. 对数决策时间的前提是**位置稳定**——用户记住的是「第 3 组第 2 项」这样的空间坐标，而不是每次都重新读标签。
2. 因此固定分区（剪贴板 → 行内 → 段落 → 列表 → 链接）优于按频率重排；对应 `D-010`、Q-010 A。
3. 指向时间项解释了为什么菜单必须**紧贴指针/光标**出现：锚点越远，`T_p` 越大；对应 `D-004` 的指针/光标锚点，而不是屏幕角落。

适用边界：实验是静态菜单与人工任务，不含触摸；本方案只用于桌面右键。

---

## 2. 静态 vs 自适应 vs 可适配

Findlater, L., McGrenere, J. **A Comparison of Static, Adaptive, and Adaptable Menus**. CHI 2004, pp. 89-96.
<https://dl.acm.org/doi/10.1145/985692.985704>

结果（原文数据）：

| 指标 | 结果 |
|---|---|
| 速度 | 静态显著快于自适应（三种呈现顺序下 p=.002 / p<.001 / p<.001） |
| 速度（可适配组） | 只有真正自定义过的用户，可适配才追平静态（300.72 vs 301.76） |
| 总体偏好 | 可适配 15 人首选、自适应 8 人、静态 4 人 |
| 最令人沮丧 | 自适应 15 人、静态 10 人、可适配 1 人 |

结论：

- **自适应重排会让熟练用户变慢**，因为每次都要重新找位置。
- **可适配**要用户付出配置成本；不配置就和自适应一样糟。

对本方案的意义：

1. 首期不做自适应排序（Q-010 A）。
2. 首期不做可配置菜单项（Q-011 A）；一旦做，也应默认关闭并保留固定基线。

适用边界：实验菜单只有 9 项左右；本方案 17 项的分组结构更长，但结论方向不变。

---

## 3. 分割菜单与频率

Sears, A., Shneiderman, B. **Split Menus: Effectively Using Selection Frequency to Organize Menus**. ACM TOCHI 1(1), 1994.
<https://dl.acm.org/doi/10.1145/174630.174632>

结论：把高频项固定在菜单顶部（分割菜单）可以提升性能与偏好；但分割一旦随频率变化，就会引入 §2 的自适应代价。

对本方案的意义：

- 固定分区就是「人工设定的分割菜单」：剪贴板与行内格式在前，链接在最后。
- 分区顺序由**任务频率先验**决定（写作中加粗/斜体远多于链接），不是运行时统计。

---

## 4. 标记菜单与空间记忆

Kurtenbach, G., Buxton, W. **User Learning and Performance with Marking Menus**. CHI 1994.
<https://www.billbuxton.com/MMUserLearn.html>

原文设计原则（摘录）：

> 「Restrict menus to even numbers of items, up to twelve.」
> 「Place commands in marking menus that will be used frequently.」
> 「Once a function in a menu is invoked, it is replaced by the corresponding inverse function... provides a mnemonic to help recall the association between mark and function.」

对本方案的意义：

1. **单项可逆**：加粗/斜体/高亮/引用/列表都用「再点一次取消」，同一个位置承担正反两种语义，减少项数并形成记忆。对应 `D-013`。
2. **项数控制**：段落与列表用子菜单，把一级菜单压到 12 项左右。
3. 频率优先：高频项（加粗/斜体）在行内组的最前。

适用边界：标记菜单是「按住 → 划向方向 → 松开」的手势菜单，与点击式菜单不同；这里只借用其空间记忆与可逆性原则。

---

## 5. 上下文菜单的设计准则（行业研究）

Kaplan, K. **Designing Effective Contextual Menus: 10 Guidelines**. NN/g, 2025-11-28.
<https://www.nngroup.com/articles/contextual-menus-guidelines/>

与本方案直接相关的条目：

| 准则 | 原文要点 | 本方案落点 |
|---|---|---|
| #2 就近 | 「position its icon directly within or beside the object it controls」 | 菜单锚定指针/光标，不锚定窗口角落 |
| #4 分组 | 「Group logically related options... unrelated options reduce clarity... hinder spatial memorability」 | `section` 分区 + 分隔线；剪贴板/行内/段落/列表/链接各自成组 |
| #5 一致 | 「Maintain Consistent Representation and Behavior... across the interface」 | 工作区树菜单与编辑器菜单共用同一 `Menu` primitive |
| #8 少量项不要藏 | 1~2 个动作不值得藏进菜单 | 本功能项多，右键是合理入口；同时保留快捷键与命令面板 |
| #10 可访问 | 「opened and navigated using keyboard shortcuts... screen readers」 | `Shift+F10`/ContextMenu 键、APG 键盘契约、`aria-checked` |
| 代价 | 「low information scent」「reduced findability」 | 不把高频动作只放在右键；加粗/斜体等给快捷键并在命令面板可搜 |

---

## 6. 快捷键的「隐性成本」

Lane, D. M., et al. **Hidden Costs of Graphical User Interfaces: Failure to Make the Transition from Menus and Icon Toolbars to Keyboard Shortcuts**. 2005.
<https://www.rice.edu/~lane/papers/hidden_costs.pdf>

结论（原文）：即使在高度熟练的 Word 用户中，快捷键使用率也很低；菜单与图标工具栏占主导，经验并不自动带来快捷键迁移。

对本方案的意义：

1. 不能假设用户会用 `Mod+B`；右键菜单是**主路径**，快捷键是加速器。
2. 菜单项必须显示快捷键（`⌘B`），承担教学作用。
3. 命令面板暴露同一命令（Q-008 A），给键盘用户第三条路径。

---

## 7. 综合结论与决策映射

| RS-ID | 结论 | 决策 |
|---|---|---|
| RS-101 | 菜单性能 = 决策时间 + 指向时间；对数搜索依赖位置稳定 | 固定分区、就近锚定（`D-004`/`D-010`） |
| RS-102 | 自适应重排拖慢熟练用户，可适配需用户付费 | 首期固定顺序、不新增配置（Q-010/Q-011 A） |
| RS-103 | 高频项前置的固定分割有效 | 剪贴板/行内在前，链接在后 |
| RS-104 | 单项可逆可减少项数并强化记忆 | 所有开关型格式「再点一次取消」（`D-013`） |
| RS-105 | 分组、就近、一致、可访问是上下文菜单硬要求 | `section`、指针锚点、单一 primitive、APG |
| RS-106 | 快捷键迁移率低，菜单是主路径 | 菜单完整、快捷键显示但不依赖、面板可搜 |

## 8. 反证与未覆盖

| 反证/缺口 | 影响 | 处理 |
|---|---|---|
| 上述研究均未测「编辑器内格式右键」 | 不能保证格式项顺序最优 | 顺序按 Word/Typora 惯例 + 可后续用真实埋点校准（但首期不引入配置） |
| NN/g 指出右键信息气味低 | 新用户可能不知道菜单存在 | 菜单项带快捷键、命令面板可搜；后续可加浮动工具栏（`NEXT-007`） |
| 标记菜单项数上限 12 是手势场景 | 不代表点击菜单上限 | 一级菜单控制在 12 项附近，超出的进子菜单 |
