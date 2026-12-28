# Note: PDF/Office 连续滚动正文

Status: implemented

## Problem
`AnnotatorBody` 原先只接受一个 `page` 表面，`PdfBody` 一次只渲染一页并靠翻页按钮重挂正文。读者在 PDF/Office 文档中无法用滚动条或滚轮跨页，工具栏页码与滚动位置脱节；同时每页独立撤销导致跨页编辑无法统一回退。

## Decision
- `AnnotatorBody` 接受 `pages` 列表（旧 `page` 仍兼容为单页）：页面按 `layoutPages` 的页槽绝对定位叠放在同一 `.da-stage` 滚动区，每页一个 `.da-page-slot`、一个 `.da-surface` 与一个独立 `Canvas`；每页 `Canvas` 的 `onAdd` 闭包把 `page` 戳进 mark，`anchorForMark` 闭包绑定页号。
- 全文档仍只有一个 `AnnotatorBody`：工具栏、托盘、调色板、线宽、工具、模式、缩放、选中、快捷键、评审单与 composer 都是文档级；`marks` 为扁平列表，`past/future` 为文档级撤销栈（上限 50），跨页统一撤销/重做。
- `.da-stage` 仍是唯一滚动容器（`scrollportRef` 语义不变）；滚动用 `requestAnimationFrame` 节流，按视口相交计算可见页上报给 `PdfBody`，按视口中线更新当前页并通知父级，父级工具栏页码与“上一页/下一页”滚到目标页。
- `requestedPage` 仅处理新的请求并避免重复滚动；外部草稿变化通过比较数组引用同步进内部状态，同引用回传不会形成上报回环。
- composer 按选中 mark 所属页的 overlay 定位（`mark-geometry.ts` 查 `[data-da-page="<page>"] svg.da-overlay`）；评审单预览取当前可见页的 marks 与页面层。
- 样式新增 `.da-pages`、`.da-page-slot`、`.da-page-placeholder`；文档与 `AGENTS.md` §7 第 5 条同步为“已连续滚动、仍无文本选择/搜索”。

## Alternatives considered
- **每页挂载一个 `AnnotatorBody`** — 每页重复整套 chrome 与撤销栈，状态割裂且首帧 O(N)；否决。
- **抽 `SurfaceView` 组件、`PdfBody` 复制一套 chrome** — 双份维护 1000+ 行交互逻辑，测试与覆盖率成本翻倍；否决。
- **滚动时直接按页重挂现有正文** — 会丢失滚动位置、缩放、当前工具与选中状态，且首屏只渲染当前页；否决。
- **横向双页或分栏布局** — 用户要的是纵向跨页滚动，横向布局对窄侧栏不适用；本轮不做。

## Consequences
连续滚动成为 PDF/Office 唯一模式（不提供单页开关）；页面在尺寸测量完成后才出现占位，首开多一次全页尺寸测量。文本层拖选/搜索仍未实现，保留为已知缺口。真实浏览器证据与 perf 数字见 `artifacts/verify/`（不进仓）。
