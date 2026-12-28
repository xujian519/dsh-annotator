# Note: 右侧栏标注体验 2.0（参考 Orca / Alma）

Status: proposed

> 进展：**P1（界面层，不改侧车契约）已实施**，见 [2026-12-27-annotation-ux-p1.md](../implemented/2026-12-27-annotation-ux-p1.md)；**P2（点选/引文、加性字段与发送-解决闭环）已实施**，见 [2026-12-27-annotation-ux-p2.md](../implemented/2026-12-27-annotation-ux-p2.md)；**P3 的 PDF 文本层锚定已实施**，见 [2026-12-27-pdf-text-layer-anchor.md](../implemented/2026-12-27-pdf-text-layer-anchor.md)，**Office 接入（doc/docx/ppt/pptx）已实施**，见 [2026-12-27-office-annotation.md](../implemented/2026-12-27-office-annotation.md)，**元素诊断信息已实施**，见 [2026-12-27-element-diagnostics.md](../implemented/2026-12-27-element-diagnostics.md)。P3 的 Markdown 接入已正式关闭，见 [2026-12-28-markdown-annotation-superseded.md](../rejected/2026-12-28-markdown-annotation-superseded.md)。

原型：[`docs/prototypes/2026-12-27-annotation-redesign.html`](../../prototypes/2026-12-27-annotation-redesign.html)（单文件、离线可开，带「附图 SVG / PDF / HTML 报告」三个可交互演示面；顶部可切「300 窄 / 648 默认 / 960 宽 / 全屏」或拖动右栏左缘调宽，按 DSH 真实右栏宽度分档显示；`docs/` 不在构建与覆盖率门禁内）

## Problem

本插件已经打通「打开 → 画 → 保存侧车 → 发进会话 → 智能体按编号改」的链路，但界面与交互还停留在功能原型阶段（事实来自当前源码）：

1. **工具栏是一条横向滚动的按钮串**：`AnnotatorBody.tsx:517-560` 把 查看/标注、6 个工具、4 个色块、撤销/重做/清空、缩放四键、仅保存/保存并提交全塞进一行，窄侧栏下要横向滚动，主次不分。
2. **说明输入离标注太远**：画完一笔后，说明与总体说明是固定在底部的两个 textarea（`AnnotatorBody.tsx:619-638`），视觉上无法把「第 3 条说明」与图面上的那一笔对上；图面上也没有编号徽标，只有选中时的虚线框（`Canvas.tsx:172-214`）。
3. **HTML/SVG 只能「画形状碰运气」**：锚点取自笔画终点命中的元素（`Canvas.tsx:102-109`）；要改一段文字或一个数字，用户得画一个框恰好盖住它。没有「直接点元素」「直接选文字」这两种最省事的定位方式。
4. **给智能体的消息只有一条扁平编号行**：`describeMark`（`shared/annotation.ts:216-225`）输出「① 矩形 (x,y)-(x,y)（选择器 …）：说明」，没有「必须改 / 建议 / 疑问」的区分，用户的总体要求也只出现在一句里；智能体难以区分轻重与逐条对应。
5. **发出去就结束了**：侧车没有「已发送 / 已解决」状态，改完一遍后用户无法在原图上勾销，只能删了重画；二次发送时编号也会漂。
6. **视觉语言不统一**：标注层是白描边 + 纯色，与 DSH 的圆角、层次、token（`--dsw-alias-*`）没有对齐；按钮全是文字，面板缺少层级。

参考对象（同日调研上游仓库）：

- **Orca**（stablyai/orca）：① diff 行内批注——悬停行出现 `+`、可拖选多行、`c` 新建、`Enter/⌘Enter` 保存、`Shift+Enter` 换行、`Esc` 取消、改动后批注仍钉在原行、支持 Resolve 与「一次批量发送给智能体」；② Markdown 预览审阅——选中文字弹出 `+`，带引文的浮层与右侧对齐的批注卡（`RichMarkdownAnnotationOverlay.tsx` / `RichMarkdownReviewNoteLayer.tsx` / `RichMarkdownReviewRailActions.tsx`，含复制/发送/清空与 `sentAt`）；③ Design Mode（`browser/design-mode.mdx`）——点选页面元素，记录选择器、源码位置、文字片段，可选 DOM/样式诊断，批注带 `intent`（fix/change/question/approve）与 `priority`（blocking/important/suggestion，见 `browser-page-annotation-schema.ts`），右下角 tray 可逐条编辑、批量发送、发送后清除已投递项；④ 提示词格式（`browser-annotation-output.ts`）按页面分组，每条 `### N. 元素` + `**Intent**` / `**Selector**` / `**Source**` / `**Text**` / `**Feedback**`，诊断信息默认关闭。
- **Alma**（yetone/alma）：移动端图片标注器（`ios-native/Alma/Chat/ImageAnnotateView.swift`、`android-native/.../ImageAnnotateView.kt`）——深色画布上浮动圆形工具条（撤销/重做/发送）与底部悬浮调色盘 + 工具（框、圆、箭头、手绘、Note）；每笔画完生成**带编号的胶囊 chip**，点开即在标记旁滑出单行说明输入区；另有总体说明；Apply 时把标记与编号**烧进全分辨率图**，连同 `marks[]` 与总体说明一起交给模型，让模型把「②」对上位置。代码注释称其为桌面端「Annotate & Edit」的手机版。

## 右栏真实约束（对照 deepseek-harness）

把「标注限定在右栏」当成硬边界后，原型的初版有四处不成立（已逐条修订并重做进原型）：

1. **文件头不是插件的。** 右栏 tab 的真实结构是：38px 的 pane 标签条（dockkit `tabStrip`，chips 贴底）＋ `PreviewFrame.tsx:58-76` 的 38px 文档头（左侧 `PathLabel` 绝对路径、右侧渲染器下拉 / 重载 / 外部打开 / 文件导航开关）；插件正文只挂在 `.content` 里（`PreviewFrame.tsx:70-73`），且必须贴满 pane 边缘、自己管内容内边距与内部滚动。初版原型画了 52px 的「文件名 + 路径 + 标注中 + 关闭」自造头，既重复了宿主 UI，又少算了 24px 高度（真实是 76px）。修订后原型上半部分改为只读的 DSH 宿主 chrome，插件从工具栏开始。
2. **右栏宽度不是固定的 540px。** `ui-layout/src/client/columns.ts:26-31`：`RIGHTBAR_MIN = 300`、`RIGHTBAR_MAX_RATIO = 0.7`、`RIGHTBAR_DEFAULT_RATIO = 0.45`（例如 1440 宽、左栏展开 280px 时默认右栏 648px、正文 512px；1024 宽时右栏会被挤到 344px；< 1024 左栏自动收成 rail；打开右栏时正文区至少留 `CENTER_MIN = 400`）；`SidebarRight.tsx:48-49` 在 frame < 768px 时自动全屏，`SidebarRight.tsx:351` 允许最多 4 个停靠 pane、分栏时每格最小占 20%；`dockkit/engine/constraints.ts:16-19` 允许浮窗最小 220×140。也就是说标注器会同时遇到 300px 窄栏、648px 默认栏和 960–1440px 宽栏/全屏——初版工具栏（约 480px）、页脚三按钮、双浮钮在 300px 下都会溢出或相撞。
3. **宽栏不能把底部托盘拉满整行。** 全屏或 960px 以上时，底部 dock 的卡片会被拉成 900px 宽的横条；改为切换成右侧 340px 的 rail（与 Orca 的审阅栏同构），画布留左侧。
4. **「预览」这个词与宿主的查看器下拉冲突。** 宿主文档头已经有渲染器下拉（标注器 / 内置查看器）；插件内的模式仍应沿用现有文案「查看 / 标注」，不要写成「预览」，免得用户以为是切回内置预览。

## Decision

采用「**画布即表单、锚点优先、批量托盘、可闭环**」四层改造，视觉完全走 DSH 的 `--dsw-alias-*` token（亮/暗两套，原型中复用 `packages/client/ui-theme/src/styles/design-platform.css` 的色值）。

### 1. 画布与工具栏（P1，不改侧车契约）

- **工具栏重排**：左侧分段开关「预览 / 标注」；标注态中间是一组图标工具胶囊（`选择 | 点选元素/图元、选文字(仅 HTML) | 箭头、框选、圈选、手绘、文字`，分隔线分组），单个颜色圆钮弹出 5 色（红/橙/绿/蓝/紫，1–5 快捷键），撤销/重做图标钮，最右「更多」菜单（快捷键、清空全部）；缩放做成画布左下角浮动胶囊（− / 百分比 / + / 适应 / 1:1），PDF 页码做成右下角浮动胶囊。窄侧栏不再出现横向滚动条。
- **编号徽标**：每条标注都有一个与颜色一致的圆形编号（与托盘、会话消息、导出图上的编号同源）。编号按文档内创建顺序**稳定递增**，删除后不重排，避免多轮发送时 ①② 与智能体记忆错位。
- **画布内联编辑**：画完/点选元素/选中文字后，在该标注旁弹出说明气泡：编号 + 类型分段（修改 / 建议 / 疑问，默认修改）+ 锚点/引文提示条 + textarea + 删除/完成。`Enter` 完成、`Shift+Enter` 换行、`Esc` 取消（新建且未写字则撤销该标注）。托盘卡片与画布徽标双向悬停联动，点卡片即定位到画布上的标注。
- **状态可视化**：选中为蓝色虚线外框 + 卡片高亮；已解决标注在画布上半透明，托盘里收进可折叠的「已解决 (n)」分组。
- **知识入口**：`?` 打开快捷键面板；空态在画布顶部给一行引导。

### 1.5 右栏适配：宽度四档与宿主边界

原型与方案按右栏实际宽度分四档（实现时用 CSS container query 落在 `.annotator` 上，而不是监听窗口）：

| 档 | 宽度 | 工具栏 | 托盘 |
|---|---|---|---|
| **full** | ≥ 560px（含默认 648） | 完整：查看/标注带文字、全部工具图标、颜色、撤销/重做、更多 | 底部 dock（≤ 42% 高），页脚「复制消息 / 仅保存 / 发送 n 条到会话」 |
| **compact** | 460–559px | 查看/标注只留图标、工具全部保留但 27px、保留撤销/重做 | 同 full |
| **tiny** | 300–459px（含 `RIGHTBAR_MIN=300`） | 查看/标注只留图标；只显示各类型核心工具（SVG：选择/点选/箭头/框选；HTML：选择/点选/选文字/箭头/框选；PDF：选择/箭头/框选/圈选）；其余工具与撤销/重做收进「更多」菜单，当前用了隐藏工具时按钮显示该工具图标并高亮 | 卡片收紧（已发送只留 ✓ 图标、锚点省略号收敛）；页脚复制/保存变图标钮，主按钮缩短为「发送 n / 重发 n」；目标输入隐藏标签 |
| **rail** | ≥ 820px 或全屏 | 同 full，跨整列 | 托盘改为右侧 340px rail（`grid: 1fr 340px`），画布在左，卡片列表内部滚动 |

配套调整：

- **底部单胶囊**：缩放与 PDF 翻页合并成左下角一枚浮动胶囊（tiny 下隐藏「适应 / 1:1」两钮，仅留 − 百分比 + 与 `‹ 2 / 5 ›`），300px 下也不再出现两枚浮钮相撞。
- **说明气泡**宽度 `min(296px, 画布宽 − 16px)`，在 300px 下收为 283px；位置按可用区域夹取。
- **分栏/浮窗兜底**：300px 是整列的最小值；若用户把右栏拆成 3–4 格（单格可能 < 160px）或浮窗拖到 220px，标注器进入只读 + 「点此展开全屏」提示，不在缝里硬塞工具条（实现时可用 `useTabInfo().sidebar.fullscreen` / 宿主展开命令）。
- 原型顶部新增宽度预设与左缘拖动手柄（300–70% 且中心 ≥ 400），用于逐档验收。

### 2. 锚点升级：点选元素 / 选文字（P2，HTML 与 SVG）

- **点选元素**（HTML、SVG）：悬停高亮当前元素并浮出 `标签 “文字” · 选择器末段` 提示（SVG 取 `data-anchor` / `title` / 图元 id）；点击生成一个包住该元素的框 + `anchor { label, selector, rect }`。HTML 用从正文根到目标的 `tag.class:nth-of-type(n)` 路径；SVG 用图元 id / 锚点名。对 HTML，这等价于「点哪里改哪里」；对 Graphviz 产出的 SVG，可以直接点「滑套 34」这类节点。
- **选文字**（仅 HTML）：开启后让沙箱框架直接接收指针选择（CSP 与 `sandbox="allow-same-origin"` 保持不变，仍不给 `allow-scripts`），父页读取 `contentWindow.getSelection()`，记录引文、所在块的选择器与高亮矩形；画布上以淡底色 + 下划线显示，托盘卡片显示引文块。
- **几何仍用既有 `kind`**：点选元素记为 `rect`（`points` 为包围盒）并附 `anchor`；引文同样记为 `rect`（`points` 为外接盒）并附 `anchor.quote / selector / rects`。旧读取方仍看到矩形，不引入新的 `MarkKind`。

### 3. 批注托盘（P1/P2）

- 底部可折叠托盘取代当前的两个 textarea + 纯文本清单：
  - 头部：`批注 n` + 「已发送 x · 已解决 y」摘要 + 折叠按钮。
  - 「本次修改目标」单行输入（原总体说明），写进消息的 `我的总体说明`。
  - 卡片：编号徽标 → 类型摘要（`箭头 → 滑套 34` / `元素 · KPI 客户返修率` / `引文 · “…”`）→ 页码（PDF）→ 类型标签（修改/建议/疑问）→ 状态标签（已发送/已解决）→ 行内操作（标记已解决 / 取消解决 / 删除）；下一行是说明文字（点击即编辑）；再下方是锚点行或引文块。
  - 页脚：`复制消息`、`仅保存`，右侧主按钮 `发送 n 条到会话`；发送后仍未解决的标注保留为「已发送」，主按钮变为 `重新发送 n 条`（用于智能体改完后的追问 / 复核）。
- 保存与发送反馈用浮层 toast（成功绿 / 错误红），替代顶部一行状态文字。

### 4. 会话消息契约（P1 改格式，P2 加字段）

保持「一条用户消息 + 标注图/带批注 PDF 附件」不变，把正文升级为结构化 Markdown（与 Orca 同思路，但压缩到我们需要的字段）：

```markdown
【附图标注】figures/fig1.svg（图面 640×440，标注 2 处，sha256:…）
标注文件：/…/fig1.svg.annot.json
标注图：/…/fig1.svg.annotated.png（已作为本条消息附件发送）

我的总体说明：标号 34 与引线不对应，请统一；弹簧细节再密一些。

### ① [修改] 箭头 (474, 124) → (350, 186) → 滑套 34（#g34）
- 锚定：滑套 34 · 选择器 #g34
- 说明：这个标号应指向滑套 34，而不是阀体。

### ② [建议] 框选 (388, 162)–(488, 252)
- 说明：弹簧 35 的剖面线间距再密一些，并补一条中心线。

请按编号逐条修复该附图（改生成源，不要涂改导出的位图）；未标注的部分保持不动，改完后用 ① ② 逐条回应。
```

HTML 的元素 / 引文条目直接给选择器与引文；PDF 条目带 `第 N 页`。导出侧车（P2，全部为 v1 内的**加性可选字段**，不升版本，Sati 读旧字段不受影响）：

| 字段 | 取值 | 说明 |
|---|---|---|
| `marks[].no` | number | 稳定编号；旧文档缺省时按数组下标 +1 |
| `marks[].intent` | `'fix' \| 'suggest' \| 'question'` | 缺省视为 `fix` |
| `marks[].status` | `'open' \| 'sent' \| 'resolved'` | 缺省视为 `open`；`sent` 时写 `sentAt` |
| `marks[].sentAt` | ISO string | 最近一次随消息发出时间（用于「重新发送未解决」） |
| `anchor.quote` / `anchor.rects` | string / FigureBox[] | HTML 文字引文与逐行高亮矩形（缺省时用 `points` 外接盒） |

同时合成图（`.annotated.png` / SVG review）把编号徽标一起画进去，保证「消息里的 ①」在附件图上看得见；带批注 PDF 是否加编号 FreeText 留到实现时评估，不与原生注释对象冲突为限。

### 5. 分期与验收

| 期 | 范围 | 结束判据 |
|---|---|---|
| P1 界面层 | 宿主 chrome 下的图标工具栏（四档宽度 + rail）、编号徽标、内联说明气泡、托盘、toast、快捷键、结构化消息文案（仅用现有字段） | 在 300 / 459 / 460 / 559 / 560 / 648 / 820 / 960 / 全屏逐档走查无溢出；真浏览器跑通「打开 → 画/点 → 写说明 → 发送 → 会话出现新格式消息 + 附件」；现有侧车读写与测试不回归；`pnpm run check` 全绿 |
| P2 锚点与闭环 | HTML/SVG 点选元素、HTML 选文字、intent/status/no/sentAt 加性字段、卡片解决/重发、合成图编号、store 校验更新 | 真机脚手架验证 HTML 沙箱内点选与选文字（见风险）；侧车用独立读取方校验新字段与旧文档兼容；负控制：错字段被 `readAnnotationDocument` 拒绝 |
| P3 候选（各自单独拍板） | Markdown / Office 接入（已有提案 [`2026-09-28-office-and-text-annotation.md`](./2026-09-28-office-and-text-annotation.md)）、PDF 文本层锚定、元素选择器诊断信息（类/样式/层级） | 已实施：PDF 文本层锚定 + Office（doc/docx/ppt/pptx）+ 元素诊断信息（默认不进入消息，托盘页脚按需开启，见三条 implemented note）；已关闭：Markdown 接入（见 [rejected note](../rejected/2026-12-28-markdown-annotation-superseded.md)） |

按 §9：单元测试走真入口（真 jsdom、真 HTTP、真实指针/键盘事件）；新增分支纳入 per-file 100% 覆盖率；HTML 交互在真浏览器脚手架复验；合成图用独立渲染器看编号是否落在图内且不挡关键内容。

## Alternatives considered

- **照搬 Orca 的完整审查体系**（行级 gutter、`intent × priority` 4×3、源码位置映射、可选 DOM/计算样式诊断、按 URL 分组）：诊断与源码映射对产出的专利附图/HTML 报告大多不可得或噪声过大，窄侧栏也放不下完整 rail；只保留它最值钱的三件事——点选定位、类型、批量托盘，类型压成三档单选。
- **照搬 Alma 的移动端全屏标注编辑器**（手势缩放平移、浮动圆形工具条、底部调色盘）：适合手机上改单张截图，但 DSH 产物需要在右侧栏边看会话边标注、且多为文档而非截图；只借它的编号胶囊、就地输入与「编号烧进导出图」。
- **只重做 CSS（保留底部两个 textarea + 纯文本清单）**：成本最低，但「画完要低头找输入框」「编号对不上」「没有意图与闭环」这三个核心摩擦一个都没解决。
- **按固定的 540px 侧栏设计、不理会宿主宽度**：初版原型正是这样，300px 窄栏下工具栏/页脚/双浮钮溢出、648px 默认与全屏下底部托盘拉满整行；且在正文里自画文件头会和宿主的 38px 标签条 + 38px `PreviewFrame` 头重复。这条已被上面的「右栏真实约束」否掉。
- **为点选元素 / 引文引入新的 `MarkKind` 或升 v3 侧车**：破坏与 Sati 的既有互通，违背前一条 Office note 里「v1 内加性扩展」的立场；用 `rect` + 加性 `anchor` 字段即可满足渲染、定位与提示词需求。
- **自动解析智能体回复并替用户勾销「已解决」**：回复格式不可控、误判代价高；改为用户在原图上核对后手动标记，状态只做记录，不做推断。
- **把原型里的聊天卡片结构化渲染当成真实 DSH 改动**：原型只用于示意「消息可读性」；真实会话消息仍是 Markdown 文本，靠排版与字段顺序提升可读性，不改 DSH 会话渲染器。

## Consequences

换来的：写说明从「看底部表单」变成「看标注旁」；HTML/SVG 从「画框盖住」变成「点哪里改哪里 / 选哪段改哪段」；智能体拿到带类型、稳定编号、锚点/引文的结构化清单；发完后还能在原图上继续复核与重发；整套界面用回 DSH 自己的 token，亮暗一致。

付出的与要认的风险：

1. **覆盖率成本**：内联气泡、托盘状态、元素点选/文字选择、撤销栈与字段校验都会带来新分支，per-file 100% 没有豁免；实现时必须把状态组合收敛成联合类型，避免不可达分支。
2. **HTML 沙箱里的交互需先做一次真浏览器 spike**：点选靠父页对同源 iframe `contentDocument.elementFromPoint` 的命中测试，选文字靠框架内原生选区 + 父页读取 `getSelection()`；`sandbox="allow-same-origin"` 下应当可行，但必须按 §2.10 的禁区纪律（不加 `allow-scripts`、不放宽 CSP）先用真实 `lib/` 产物验证，再排进正式实现。
3. **侧车加性字段**（属于 §8「改格式」）：需要更新 `store.ts` 校验、兼容旧文档与 Sati 读取，并按边界 JSON 校验纪律补负控制测试；要单独确认后再落 P2。
4. **消息更长**：每条多了类型与锚点行；通过「无锚点不写锚定行、空说明写（未写说明）、元素诊断默认关闭按需开启」控制长度。
5. **编号与状态只在侧车持久化后才有跨会话意义**：P1 未改侧车时，已发送/已解决只存在于当前页面内存，刷新后回到未发送；这是分期的已知限制，不做假持久化。
6. **四档响应式带来的测试面**：工具栏/托盘在 full / compact / tiny / rail 四套布局都要进 100% per-file 覆盖率；把档位判断收成一个纯函数（宽 → 档），DOM 只读它，避免每个分支各判一次。真实 DSH 里对应 CSS container query，jsdom 不解析 container query，测试走注入档位的属性和真浏览器走查两条腿。
7. **与宿主控件的关系**：文档头里的渲染器下拉、重载、外部打开、文件导航开关都归宿主；我们只做「查看 / 标注」这一个 body 内模式。切回内置查看器会卸载标注正文，未保存标注仍须先落盘（沿用现有「仅保存 / 发送」流程）。

## 待拍板

P2 的三项已在 2026-12-27 按本方案落地并真机验证（见 P2 note）：

1. ~~侧车加性字段（`no` / `intent` / `status` / `sentAt` / `anchor.quote` / `anchor.rects`）是否按本方案落 P2。~~ 已落地。
2. ~~类型标签是否就用三档「修改 / 建议 / 疑问」（默认修改），不引入 Orca 的 priority 维度。~~ 已按三档落地。
3. ~~HTML 点选元素与选文字是否作为 P2 的必做项（含真浏览器 spike）。~~ 已落地并真机验证；Office 留 P3 已落地，Markdown 已关闭（见 [rejected note](../rejected/2026-12-28-markdown-annotation-superseded.md)）。

## 证据与来源

- Orca 文档：[Annotate AI Diff](https://github.com/stablyai/orca/blob/main/docs/site/content/docs/review/annotate-ai-diff.mdx)、[Design Mode](https://github.com/stablyai/orca/blob/main/docs/site/content/docs/browser/design-mode.mdx)、[Fix a UI bug with Design Mode](https://github.com/stablyai/orca/blob/main/docs/site/content/docs/recipes/design-mode-fix.mdx)
- Orca 源码：[browser-page-annotation-schema.ts](https://github.com/stablyai/orca/blob/main/src/shared/browser/annotations/browser-page-annotation-schema.ts)、[browser-annotation-output.ts](https://github.com/stablyai/orca/blob/main/src/shared/browser/annotations/browser-annotation-output.ts)、[browser-page-annotation-tray.tsx](https://github.com/stablyai/orca/blob/main/src/renderer/src/components/browser-pane/annotate/browser-page-annotation-tray.tsx)、[RichMarkdownAnnotationOverlay.tsx](https://github.com/stablyai/orca/blob/main/src/renderer/src/components/editor/rich-markdown/review/RichMarkdownAnnotationOverlay.tsx)、[RichMarkdownReviewNoteLayer.tsx](https://github.com/stablyai/orca/blob/main/src/renderer/src/components/editor/rich-markdown/review/RichMarkdownReviewNoteLayer.tsx)、[RichMarkdownReviewRailActions.tsx](https://github.com/stablyai/orca/blob/main/src/renderer/src/components/editor/rich-markdown/review/RichMarkdownReviewRailActions.tsx)
- Alma 源码：[ImageAnnotateView.swift](https://github.com/yetone/alma/blob/main/ios-native/Alma/Chat/ImageAnnotateView.swift)、[ImageAnnotateView.kt](https://github.com/yetone/alma/blob/main/android-native/app/src/main/java/me/yetone/alma/chat/ImageAnnotateView.kt)、[postmortem/307-android-annotate-tool-parity.md](https://github.com/yetone/alma/blob/main/postmortem/307-android-annotate-tool-parity.md)
- 本插件现状：`src/client/AnnotatorBody.tsx`、`src/client/Canvas.tsx`、`src/client/styles.ts`、`src/shared/annotation.ts`、`src/client/session.ts`、`src/client/html-dom.ts`
- 右栏真实约束（本机 `/Users/xujian/projects/deepseek-harness`）：`packages/client/ui-layout/src/client/columns.ts:11-31`（`CENTER_MIN 400` / `RIGHTBAR_MIN 300` / `RIGHTBAR_MAX_RATIO 0.7` / `RIGHTBAR_DEFAULT_RATIO 0.45`）；`packages/client/ui-sidebar-right/src/client/shell/SidebarRight.tsx:48-49,337,351`（frame < 768 自动全屏、全屏宽度 `100vw+1px`、`minPaneFraction 0.2`）；`packages/client/ui-dockkit/src/client/engine/constraints.ts:10-19`（最多 4 个停靠 pane、浮窗默认 380×300 / 最小 220×140）；`packages/client/ui-sidebar-documentpreview/src/client/PreviewFrame.tsx:58-76` 与 `TextPreview.module.css`（38px 标签条 + 38px 文档头，正文贴满 pane 边缘、自带滚动）；`packages/client/ui-sidebar-documentpreview/README.md`（父组件拥有加载与工具栏，渲染器只注册正文）
- DSH 主题 token：`packages/client/ui-theme/src/styles/design-platform.css`（本机 `/Users/xujian/projects/deepseek-harness`）
