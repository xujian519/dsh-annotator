# Note: 元素锚点可选诊断信息（类 / 样式 / 层级）

Status: implemented

## Problem

HTML / SVG 的元素锚点此前只记录 `tag`、`id`、文字、`title`、`selector` 与包围盒。当标注位置对得上元素、但用户想说明的其实是视觉问题（例如「这个数字颜色太浅」「这一层的背景与上下不一致」「这个卡片在另一层容器里被挤窄」）时，源文件里可定位但消息里看不出问题指向哪一项样式或哪一级结构。参考 Orca Design Mode 的 DOM/样式诊断，需要把元素的类名、少量计算样式与层级作为可选信息带给智能体；同时默认不能把所有诊断塞进每条消息，否则简单标注也被拉长、噪声过大。

## Decision

- **数据模型**：`src/shared/annotation.ts` 新增 `AnchorDiagnostics { classes: string[]; styles: string[]; hierarchy: string[] }`，作为 `MarkAnchor.diagnostics` 的可选加性字段；旧侧车没有该字段仍合法。`describeDiagnostics()` 把它渲染成一行（中文 `类 … · 样式 … · 层级 …`，英文 `classes … · styles … · hierarchy …`）；`describeMark` / `describeMarks` / `describeMarkList` 增加可选参数 `includeDiagnostics = false`，只有显式开启才在锚定行之后输出 `- 诊断：…` / `- diagnostics: …`。
- **采集**：`src/client/element-diagnostics.ts` 的 `diagnosticsForElement(element)` 采集最多 12 个类名、8 个固定计算样式属性（`display`/`position`/`color`/`background-color`/`font-size`/`font-weight`/`line-height`/`text-align`）与从 `body`/`svg`/`html` 根到该元素的祖先链（最多 8 层，节点写成 `tag#id.class1.class2`，每层最多显示 2 个类）；值折叠空白并截断到 120 字符。它在 `html-dom.ts` 的 `anchorInDocument` / `quoteAnchorInDocument` 与 `figure-dom.ts` 的 `anchorAtPoint` 中随锚点一起采集。
- **落盘**：诊断随锚点写入侧车 `marks[].anchor.diagnostics`；`src/host/store.ts` 的 `readAnchor` 逐项校验对象与三个字符串数组，每类最多 16 项、每项截断到 120 字符，畸形诊断会被 `readAnnotationDocument` 拒绝。诊断默认只在侧车里保存，不因开关关闭而删除，重新打开后仍可再选择附带。
- **界面与消息**：托盘页脚在至少一条标注带诊断时显示「诊断 / Diag」开关（无诊断的纯 PDF、箭头、位图标注不显示），默认关闭；开启后「复制消息」与「保存并发送」的文本附带 `- 诊断：…`，关闭时消息与之前完全一致。`DeliveryInput.includeDiagnostics` 透传到 `buildAnnotationMessage(..., includeDiagnostics)`。侧车本身始终包含诊断。
- **范围**：只覆盖 SVG 与 HTML 的元素锚点（HTML 引文锚点取所在块元素的诊断）；PDF/Office 文本层锚点没有 DOM，不生成诊断。

## Alternatives considered

- **默认把所有诊断写进消息**：每条标注多出一行很长的样式/层级文本，简单标注被噪声淹没，也不符合「默认保持消息简洁」的既定取舍；改为默认关闭、按需开启。
- **关闭时从侧车剥离诊断**：侧车更小，但重新打开后无法再开启诊断，或必须重新点选每个元素；侧车是本地加性元数据，保留更利于二次发送与排查，消息层开关足以控制输出。
- **抓取完整 `getComputedStyle` 或所有祖先**：输出体积与噪声不可控，还可能包含与定位无关的布局/主题变量；只保留 8 个对视觉问题最有判别力的属性，并硬性限制类名、层级和值长度。
- **另存一份诊断侧车文件**：违反「唯一写入面是两个侧车文件」的架构约束；作为 `anchor.diagnostics` 加性字段更自然，也不破坏旧读取方。
- **只记类名或只记选择器**：选择器（`selector`）已经在锚定行里，类名/样式/层级补的是「为什么看起来不对」；三者一起才能让智能体直接定位到规则与层级。

## Consequences

- SVG / HTML 的元素锚点侧车多出 `anchor.diagnostics`，体积小幅增加；旧侧车与没有诊断的标注保持兼容，消息默认输出不变。
- 需要样式/层级线索时，用户可在托盘页脚一键开启，复制或发送的文本会出现 `- 诊断：…`；开关状态在当前正文内保持，关闭后恢复原格式。
- 诊断反映的是渲染面里的实际元素（HTML 固定 1024px 宽且禁止脚本与外部请求后的渲染结果、SVG 内联后的 DOM），不是原始终稿/源文件里的样式表声明；HTML 静态渲染限制依然存在。
- 验证：`pnpm run check` 通过（28 个测试文件、480 个用例，`src/**` 每文件四项 100%）；`pnpm run build` 通过；隔离 profile + 真实 Chromium 打开 HTML 测试页点选 `#revenue`，确认默认复制不含诊断、开启后复制含 `类 value big`/`font-size: 24px`/`font-weight: 700` 与 `body > main.report > section.cards > div#card-1.card.kpi > p#revenue.value.big`，侧车写入完整 `anchor.diagnostics`，再次关闭后复制恢复简洁。
