# Note: PDF 文本层锚定 —— 把标注引到文字上

Status: implemented

设计来源：[2026-12-27-annotation-ux-redesign.md](../proposed/2026-12-27-annotation-ux-redesign.md) 的 P3 候选；合同时期一并落地了 [Office 接入](./2026-12-27-office-annotation.md)。本 note 只记录 PDF 文本层锚定。

## Problem

PDF 标注此前只有页面坐标与用户说明：智能体知道「第 2 页 (300,225) 附近有标注」，却不知道那里是什么文字；哪怕 PDF 本身有完整文本层，也要靠人去翻页对照。旧提案里给文本层锚留了 `anchor.kind` 的加性位置，但本插件一直没读 PDF.js 的文本内容。

## Decision

### 1. 提取文本层为页面单位矩形

- `src/client/pdf/runtime.ts` 的 `PdfDocument` 新增 `text(page)`：调用 PDF.js `getTextContent()`，把每个 TextItem 的文本矩阵与 `getViewport({ scale: 1 }).transform` 相乘，换算到与标注相同的左上角页面单位；同时把 `withPage` 改为 `await read(proxy)`，保证 `getTextContent()` 完成后再 `cleanup()`。
- 新模块 `src/client/pdf/text-layer.ts`（住在 PDF 懒加载分块里，不进入主包）：
  - `spansFromText(items, viewportTransform, styles)` 读取 style 的 `ascent`/`descent`（缺省 0.75 / −0.25），沿文本基线方向与上升方向生成四角，取轴对齐包围盒；跳过空白、零宽与退化矩阵项。
  - `textAnchorForMark(mark, spans)`：
    - `rect` / `ellipse`：取标注所有点的包围盒，收集与之有正面积重叠的全部文本 span（按内容顺序，最多 12 个）。
    - `arrow` / `pen` / `text`：取最后一个点，命中包含该点的 span（容差 4 页面单位），没有命中则不加锚点。
    - 结果 `{ kind: 'text', tag: 'text', bbox, quote, rects }`：`quote` 为命中 span 文本以空格连接后截断 200 字，`rects` 为逐 span 文字框，`bbox` 为并集；没有任何命中返回 `undefined`，不伪造锚点。

### 2. 画布与契约接线

- `Canvas` 新增可选 `anchorForMark(mark)`：标注完成时优先用整条标注几何求锚点，返回 `undefined` 时回落到原来的端点命中；`AnnotatorBodyProps` 新增 `pageAnchor` 透传给 Canvas；`PdfBody` 把 `textAnchorForMark(mark, shown.text)` 作为 `pageAnchor` 交给每页正文。
- 文本层锚的 `anchor.kind` 为 `'text'`：`Canvas` 对 `kind === 'text'` 的引文锚**不再替换成逐行引文高亮**，用户画的箭头/框选/椭圆/手绘仍然按原形状绘制（只作为元数据记录引文与文字框）；HTML 选文字产生的引文锚不带 `kind`，仍走原来的逐行高亮。
- `AnnotatorBody` 的类型名对 `anchor.kind === 'text'` 的 `rect` 标注仍显示「框选 / Box」，不误标成「引文」。
- 侧车校验（`src/host/store.ts`）新增可选 `anchor.kind`（`'element' | 'text'`），非法值拒绝；消息与托盘沿用 `anchor.quote` 排在最前的锚点事实，因此标题/卡片会显示 `→ 引文「valve sleeve 34」`、`- 锚定：引文「…」`。
- 系统提示（`src/host/guidance.ts`）新增第 9 条，说明 PDF/Office 的 `anchor.kind: "text"`、`quote`、`rects` 用于按引文定位。
- 文本提取失败不阻断页面显示：`PdfBody` 对 `pdf.text()` 做 `catch(() => [])`，页面仍渲染，只是没有文本锚。

### 3. 与 HTML 引文的区别

- HTML「选文字」仍由用户主动拖选生成只含引文的标注；PDF 这里不改工具栏、不新增「选文字」工具，而是在用户照旧画箭头/框选时自动附带文本层锚，兼容已有的 PDF 绘制习惯。

## Alternatives considered

- **新增 PDF 专用「选文字」工具 / 文本层 DOM 选择**：需要 PDF.js text layer DOM、缩放同步与拖选状态机，成本远高于在已有标注完成时按几何命中文本；而且用户仍要另学一套手势。先自动附着文本锚已能把「文字是什么」交给智能体。
- **只按端点坐标命中，不按包络框收集**：画框框住一段文字时端点落在框角，几乎不会命中文字；按所有框选/椭圆几何与文字框相交收集才符合「框住这段文字」的直觉。箭头/手绘/文字仍按端点命中。
- **对每个 span 都单独存 anchor，或把整页文本塞进消息**：会显著膨胀侧车与消息；合并为一个 `quote` + 最多 12 个 `rects`，与 store 已有的引文字段复用。
- **缺省把 `rects` 留空只给 `quote`**：能省一点体积，但画布/后续复核无法高亮文字位置，且与 HTML 引文模型不一致；保留逐 span 文字框（上限 12）。
- **文本层读取失败直接让 PDF 打开失败**：抽取文字只是增强定位，不应阻断阅读/标注；吞掉错误回落为空 span。

## Consequences

- PDF 标注现在能携带 `anchor.kind: "text"`、`quote`、逐行 `rects`；消息与托盘会显示引文，智能体可按「第 N 页 + 引文」定位原文字。
- 用户的绘制形状不会被引文高亮替换；HTML 选文字的原行为不变。
- 文本层项是词/片段级 span；宽框覆盖相邻多行时 `quote` 会把多段文字以空格连在一起（真机验证中框住标题+首段得到两段引文），需要准确单段时画小一点或读 `rects`。
- 端点命中带 4 页面单位容差，笔画落在文字附近才生效；落在空白处不会自动配文字。
- 旋转文本用轴对齐包围盒近似，极斜/竖排文字框可能略大；页内文字仍不可复制/搜索，也没有连续滚动。
- 新增分块内模块与 `pageAnchor`/`anchorForMark` 契约，覆盖率仍保持 `src/**` 每文件四项 100%。
