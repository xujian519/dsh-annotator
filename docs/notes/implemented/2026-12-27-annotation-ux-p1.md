# Note: 右侧栏标注体验 P1 —— 编号徽标、内联说明与底部托盘

Status: implemented

设计与原型：[2026-12-27-annotation-ux-redesign.md](../proposed/2026-12-27-annotation-ux-redesign.md)。本 note 只记录 P1（界面层，**不改侧车契约**）落地了什么、刻意没做什么。

## Problem

旧界面把 查看/标注、6 个工具、4 个色块、撤销/重做/清空、缩放和保存/发送全部排在一行横向滚动的工具栏里；说明与总体说明固定在底部的两个 textarea 中，与画布上的标注对不上号；图面上没有编号；给智能体的消息是一条扁平编号行，挤不进锚点与换行说明；也没有随宽度变化的布局。具体证据与调研见提案 note 的 Problem 与「右栏真实约束」。

## Decision

P1 只动界面与消息文案，侧车的 JSON 字段、路由、写入与投递链路全部不变。

### 工具栏与宽度四档

- 工具栏改为图标按钮（`aria-label` + `title` 保留原中文文案，便于辅助技术与旧测试定位）：分段「查看 / 标注」、工具胶囊（选择/箭头/框选/圈选/手绘/文字）、单色钮弹出 5 色（红/蓝/橙/绿/紫）、撤销/重做、右侧「更多」菜单（快捷键、清空全部标注）。
- 宽度档位由纯函数 `paneTier(width)`（`src/client/layout-tier.ts`）决定：`rail ≥ 820`、`full ≥ 560`、`compact ≥ 460`、其余 `tiny`。宽度从 `.da-root` 自身的 `ResizeObserver` 读取，**不读 `.da-stage`**——rail 模式下 stage 会因右侧托盘而变窄，读它会让档位在 rail/compact 之间来回翻转（真浏览器验证时实际撞到并修掉）。
- `full` / `rail`：查看/标注带文字；`compact`：只留图标，全部工具与撤销/重做保留；`tiny`：只留核心工具（选择/箭头/框选/文字），圈选、手绘与撤销/重做收进「更多」菜单，当前选了隐藏工具时「更多」按钮换成该工具图标并高亮。`rail` 下托盘改为右侧 340px 栏，画布在左。
- 缩放与「适应 / 1:1」合成画布左下角一枚浮动胶囊；`tiny` 下隐藏「适应 / 1:1」两钮，只留 − 百分比 +。
- 工具栏右侧弹层（颜色/更多）沿用绝对定位，不依赖 portal。

### 画布：编号徽标与悬停联动

- 每条已提交的标注都画一个与颜色一致的圆形编号徽标（`Canvas.tsx`，锚点取首个点并夹在图面内），编号与托盘的卡片序号一致；草稿不编号。
- 托盘卡片悬停时通过 `hoveredId` 在画布上给对应标注加浅色虚线外框（与选中的深色虚线区分）。
- **只有 `kind: 'text'` 的文字标注把说明画在图面上**；其他形状的说明住在托盘与内联气泡里，不再用长句盖住图（画布行为变更；`composeReviewSvg` 生成的 review 图本次未动，仍按旧规则为带文字的标注画文字，留待 P2 与编号徽标一起决定）。

### 内联说明气泡

- 选中标注或刚画完（`Canvas.onSelect`）时，在画布包装层内该标注旁弹出说明气泡：编号 + 类型名 + 锚点短名（有锚点时）+ textarea + 删除/完成。
- 位置由 `composerPlacementFor()`（`src/client/mark-geometry.ts`）纯函数测量 overlay 与包装层矩形后计算：宽度 `clamp(200, 画布宽 − 16, 296)`、默认在标注下方 14px、下方放不下翻到上方、四边留 8px；量不到布局时回落到左上角，因此首帧也不会丢。
- `Enter` 完成并关闭、`Shift+Enter` 换行、`Esc` 关闭、IME 组字中的 `Enter` 忽略；关闭按钮、完成按钮、删除按钮都走同一套状态。输入实时写回标注（不另点保存）。
- 标注列表为空时不再渲染禁用的说明框。

### 底部托盘

- 注释模式下的底部托盘（`rail` 档改为右侧栏，最大高 42%）：
  - 头部：可折叠的「标注清单 · n」按钮。
  - 「总体说明」单行输入（仍复用 `summary` / `summaryPlaceholder` 文案与 owner 回写接口）。
  - 标注卡片：编号、类型名（按 `localeId` 本地化）+ 锚点短名、说明文字（点击选中并打开内联气泡）、锚点名细行、删除按钮；空列表显示 `noMarks`。
  - 页脚（仅非分页正文）：`复制消息`（复制 `describeMarkList()` 的编号块）、`仅保存`、主按钮 `发送 n 条到会话`（`aria-label` 仍是 `saveAndSend` 文案；handler 仍是原来的 `run(true)`）。分页正文（PDF 每页）仍把保存/发送留给 `PdfBody` 的文档级工具栏。
- 顶部 `readError` / `stale` 提示仍是行内 `.da-status` 条；保存/发送/复制的结果与错误改为画布顶部浮层 `.da-toast`（`saving` / `saved` / `sent` / `saveError` / `已复制标注消息`）。

### 键盘与快捷键

- 全局键：`⌘/Ctrl+Z` 撤销、`⇧⌘Z` 重做；`⌘/Ctrl+Enter` 发送（分页正文、查看模式、输入框内忽略）；`Esc` 依次关闭快捷键面板 → 关闭内联气泡 → 退回选择工具；`?` 打开快捷键面板；`V/A/R/E/P/T` 切工具（仅注释模式）；`Delete/Backspace` 删除选中标注；`1–5` 切换五种颜色。
- 输入框（`textarea` / `input` / `contenteditable`）里的按键不让全局快捷键抢走。
- 「更多 → 快捷键」与 `?` 打开同一面板（`role="dialog"`，按钮或 `Esc` 关闭）。
- 清空按钮从工具栏挪进「更多」菜单，**不再设置 `disabled`**，只靠 `clearMarks` 里的空列表守卫（§9.4：同一个条件写两遍会让守卫不可达）。

### 会话消息格式（行为变更）

`shared/annotation.ts` 的 `describeMark()` 从一行改为多行块，`describeMarks()` 返回这些块，`buildAnnotationMessage()` 用空行拼接；无标注时省略标注段。示例：

```markdown
① 箭头 (300,225) → (100,66) → 元素标题「102」
- 锚定：元素标题「102」 · 元素文字「导柱」 · id=node102
- 说明：这个标号应指向滑套 34
```

- 锚点事实顺序调整为：元素标题 → 元素文字 → id → 选择器；新增导出 `describeAnchorParts` / `anchorHeadline` / `anchorDetail` / `describeMarkList`，供消息、托盘与复制共用。无锚点不写「锚定」行；无说明写「（未写说明）」/ `(no note)`。
- **不含** `[修改]` 等类型标签、`status`、`no` 字段——这些属于 P2 的侧车加性字段，本次未动 `store.ts` 校验、未升版本号。

### 视觉与文案

- `styles.ts` 用 DSH `--dsw-alias-*` token 重写（每个 token 保留 fallback），新增：图标（`icons.tsx`，内联 SVG，随主包走）、分段/胶囊/弹层/托盘卡片/气泡/模态/toast/rail 档样式、小屏收紧规则；PDF 文档级工具栏（`PdfBody` 直接子元素）压低到 38px 并统一按钮样式，其余 PDF 分块逻辑未改。
- `locales.ts` 增补中英对应的新文案键（复制消息、发送计数、更多工具、快捷键面板、类型名、颜色/关闭/完成等），原有键与 `fallbackTranslate` 行为不变。

### 验证

- 门禁：`pnpm run check` 全绿（typecheck + lint + 覆盖率）；覆盖率仍为 `src/**` 每文件四项 100%，新增 `icons.tsx` / `layout-tier.ts` / `mark-geometry.ts` 与两个新 spec 都在内。
- 构建：`pnpm run build` 通过，仍是主包 `client.js` + 懒加载分块 `client.pdf.js`，无新共享模块/同步 require。
- 真浏览器：用临时 Vite 脚手架（`/tmp`，不进仓）加载真实 `src` 组件 + 真 Chrome，在 300 / 320 / 459 / 460 / 559 / 560 / 648 / 819 / 820 / 900 / 960 宽度走查无横向溢出；验证了内联气泡定位、托盘折叠、颜色/更多/快捷键面板、tiny 档隐藏工具切换、rail 档布局。期间抓到一个 jsdom 测不到的缺陷：档位监听 stage 宽度导致 rail↔compact 振荡，已改为监听 `.da-root` 宽度并复测稳定。

### 真机走查（2026-12-27，隔离 DSH_HOME，不进仓）

用 `/tmp/dsh-p1-e2e` 建隔离 `DSH_HOME`（`dsh --from-default-profile web`、`dsh plugin add link:<worktree>`、把 `storages/workspace.json` 的工作区目录指向测试工作区），起真实 `dsh --profile p1 --no-open --port 3099`（DSH 0.4.0-alpha.1 的 host + web client），Chrome 通过带 token 的启动 URL 登录并驱动真实右栏。测试工作区有三份样本：`fig1.svg`（带 `<title>34/36/35</title>` 的阀体剖视）、`report.html`、`spec.pdf`（3 页）。

- **SVG**：右栏打开后 DSH 自带「文件」tab 条 38px + 文档头 38px（路径、`附图标注` 查看器下拉、重载、外部打开、导航开关）都在位，插件从工具栏开始；右栏在 1440 窗口默认 648px，`da-root` 落在 `da-tier-full`。切「标注」→ 画箭头 → 气泡出现并**自动聚焦 textarea**（走查第一轮发现原实现没聚焦，已加 ref + focus effect，重建后复验 `activeElement` 为 `TEXTAREA.da-composer-text`）→ 键入说明 `Enter` 后卡片与徽标 `1` 同步；再画一个框选，徽标变 `1 / 2`；「总体说明」输入；「复制消息」读剪贴板得到两段编号块；「仅保存」落盘 `fig1.svg.annot.json` + `fig1.svg.annotated.png`，侧车含 2 条 marks、summary 与首条 anchor（`tag/g/bbox/title/text`）；「发送 2 条到会话」生成新会话并把消息发进真实会话（会话标题被 shell 取成「修复附图标注与引线对应问题」，模型开始按标注处理），toast 显示「已提交给智能体…」。
- **HTML**：`report.html` 以 1024 宽沙箱渲染并缩放到 623px 显示；画框落在 `h1#top`，锚点记为 `元素文字「v2.3 固件发布评审报告」 · id=top · 选择器 #top`；保存只生成 `report.html.annot.json`，没有标注图（符合 §2.11）。
- **PDF**：`spec.pdf` 打开后 `PdfBody` 文档栏（38px：上一页 / 1 / 3 / 下一页 / 共 3 页 · 0 处批注 / 仅保存 / 保存并提交）+ 标注工具栏（46px）两行都在位、无溢出；翻到第 2 页画箭头、写说明、填总体说明、「仅保存」→ 生成 `spec.pdf.annot.json`（`page: 2`）与 `spec.pdf.annotated.pdf`，状态条报已保存到 `.annotated.pdf`。两行工具栏如 P1 决策所述保留。
- **宽度**：拖 DSH 右栏分隔条把 `[data-rightbar-col]` 缩到 307px → `da-tier-tiny`，工具栏/托盘/页脚均无横向溢出、页脚收起为图标+「发送 2 条到会话」；再拖宽到 760px 回到 `full`；点宿主「全屏」→ 右栏铺满 1440px，`da-tier-rail`、画布 1099 + 托盘 341、`flex-direction: row`，无振荡。
- **暗色**：在真宿主页面上给 `body` 挂 `data-ds-dark-theme`，PDF 工具栏/托盘/输入框/按钮随 DSH token 正常变暗（`brand-primary` 深色下为浅色，主按钮保持对比）。
- **零 console 错误**；走查只剩一条收尾修复：toast 文本加 `title` 与子节点省略号，避免长路径撑出胶囊。

## Alternatives considered

- **P1 一并把 `intent` / `status` / `no` 写进侧车**：属于提案里的 P2，且是 §8 的「改格式」项，需要单独拍板；本次保持 v1 字段不变，只在界面与消息里用现有字段。
- **把 PDF 的翻页/保存合并进单行工具栏**：`PdfBody` 是懒加载分块，页码与整份文档的保存状态都在它手里；P1 先把它的文档栏压到 38px 并统一按钮外观，工具栏合并（通过 props 传 slot）留给 P2，避免为了视觉改动打破分块边界与已有测试。
- **继续把所有标注的说明文字画在图面上**：旧行为会把长句说明盖在图中央，与编号徽标/气泡重复；P1 收敛为只有文字工具画字，导出 review 图暂保持旧行为并在 P2 统一决定。
- **用舞台宽度定档位**：真浏览器 rail 档下会振荡（见上），改为读 `.da-root` 宽度。
- **复制消息时拼出完整会话消息**：保存前拿不到主机实际返回的侧车/副本路径；P1 只复制与消息正文一致的编号块（`describeMarkList`），避免编造路径。
- **颜色快捷键 1–5、PDF 文本层锚、Markdown 接入**：均不在 P1 范围，保留在提案的 P2/P3。

## Consequences

换来的：画完即在标注旁写说明、编号在画布/托盘/消息三处一致、HTML 里长元素文字与锚点可读、窄栏可用且宽栏/全屏不浪费、保存/发送结果用 toast 浮层反馈；消息从扁平一行变成智能体更好逐条对应的结构化块；测试与门禁维持 100%。

要认的：

1. **消息格式变了**：`describeMark` 输出由单行变多行块，旧的精确字符串断言已更新；外部若有人按旧格式解析消息需同步（仓库内无其它消费者）。
2. **画布不再为非文字标注画说明文字**，但 review 导出图仍会画（本次未动 `export.ts`），两者不一致留到 P2 处理。
3. **P1 无持久化状态**：刷新后仍回到未发送/未解决语义（本来就没有状态字段）；「复制/发送」按钮文案与原型中的「重新发送/已发送/已解决」要到 P2 才有。
4. **`tiny` 档下撤销/重做、圈选、手绘收进「更多」菜单**：小屏可发现性下降，靠 `aria-label`/title 与快捷键兜底；后续若有真实设备反馈再调阈值或核心工具集合。
5. **PDF 仍有两行工具栏**（PdfBody 文档栏 38px + 标注工具栏 46px），单行合并与浮动页码胶囊未做。
6. **真机走查覆盖的是真实 DSH web host（同客户端/宿主代码），未单独打开 Electron 桌面壳复测**；桌面壳专属行为（原生目录选择、窗口级快捷键等）不在插件内，未涉及。
