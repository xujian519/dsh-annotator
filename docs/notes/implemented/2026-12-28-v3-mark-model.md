# Note: 标注模型 v3——高亮、遮挡、线宽档与折线/曲线箭头

Status: implemented

## Problem

v3 原型把标注词汇从五种（箭头、矩形、椭圆、手绘线、文字）扩大到七种，并给画线加了三档线宽、给箭头加了三弯折样式。侧车格式、宿主校验、画布、合成图、PDF 原生注释与消息摘要五处都要认同一套新词汇，否则新标注会在保存、导出或发消息的半路上丢失，或让旧侧车读不回来。

## Decision

侧车仍为 v1，只做**加性可选字段**，不升 `version`：

- `MarkKind` 增 `highlight`（高亮）与 `mask`（遮挡）。
- `AnnotationMark` 增 `w?: 'fine' | 'mid' | 'bold'`、`bend?: 'poly' | 'curve'`、`auto?: boolean`；缺省 `w` 按 `mid` 解释（`markWidth()`）。
- `src/host/store.ts` 的 `MARK_KINDS` 与 `readMark()` 同时校验：未知 `w`/`bend`、`bend` 只允许带在恰好三个点的箭头上、`auto` 必须是布尔；畸形请求 400 拒绝。
- 三档宽度统一为 `WIDTHS = { fine: { stroke: 2, text: 13, hl: 10 }, mid: { stroke: 3, text: 16, hl: 14 }, bold: { stroke: 4, text: 20, hl: 18 } }`；旧标记无 `w` 按 `mid`，描边由 2.5 变为 3（0.5 px 的视觉微调，换取与原型逐值一致）。
- 高亮画成 `opacity 0.32`、`mix-blend-mode: multiply` 的半透明粗线；遮挡画成实心 `#0f141b` 矩形，只做视觉覆盖（不删原文件像素）。
- 箭头 `bend` 为三点的第二次点击：`poly` 走 `p0 → mid → p1`，`curve` 用二次贝塞尔控制点 `curveCtrl(p0, mid, p1) = 2·mid − (p0 + p1)/2`；箭头头部随线宽缩放（`8.5 + stroke·1.7`）。
- PDF 原生注释映射：高亮 → `/Ink`（带 ExtGState 透明度与高亮外观流），遮挡 → `/Square`（实心填充），折线/曲线箭头 → `/Ink`（无 `/L`、`/LE`），直线箭头仍为 `/Line`。
- PDF 分块（`src/client/pdf/annotate.ts`）**本地复制**宽度/颜色/箭头常量，不运行时 import 主包的 `render.ts`（§2.7 禁止分块与主包共享模块）；共享的只有纯函数 `nativeObjName()` 放在 `src/shared/annotation.ts`。
- 消息摘要：`describeShape()` 对高亮输出「高亮（N 点）」、遮挡输出「遮挡 (x,y)-(x,y)」、带弯折的箭头输出三点与「（曲线）/（折线）」（英文 `(curve)/(polyline)`）；旧标记文本逐字不变。

## Alternatives considered

- **把 `w`/`bend` 编码进 `points` 或颜色字符串**：没有语义、触发点不明，且宿主边界无法校验；选独立可选字段。
- **升到 `version: 3` 并迁移旧侧车**：读旧文件要额外迁移路径，收益只是省两个可选字段；加性 v1 让旧侧车原样可读、新字段缺省有确定含义。
- **保留旧描边 2.5 并把 `mid.stroke` 定为 2.5**：能保住旧文档像素零变化，但与原型三档常量和测试期望多一处偏差；已确认采用原型值 3。
- **PDF 分块从 `render.ts` 导入宽度常量**：构建期 `generateBundle` 会因共享分块而失败（§2.7/§4），且分块在浏览器里拿不到兄弟文件；因此本地镜像常量并以双测试钉住两边一致。
- **`mask` 做成真删像素的脱敏产物**：那是新增写入产物与渲染管线（§8 ask first），且原型明确只做视觉遮挡；先只做视觉遮挡，真脱敏另立 note。

## Consequences

- 旧侧车（无新字段）无需迁移即可读；保存时不会写入缺省 `w`/`bend`/`auto`。
- `highlight`/`mask` 在新代码路径可用，但用户入口（工具按钮、快捷键、线宽/颜色弹层、选择态编辑）在 PR-3 及之后才出现；PR-2 只保证模型、渲染、导出与 PDF 写出正确。
- 默认描边由 2.5 变为 3，PDF 矩形的 padding 从 5 变 6，既有几何断言随之更新。
- 宽度与箭头头部常量在 `render.ts`、`pdf/annotate.ts` 各有一份，双测试分别钉住，后续调值需同步两处。
