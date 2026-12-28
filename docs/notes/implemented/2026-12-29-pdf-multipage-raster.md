# Note: PdfBody 多页位图与文本层供应

Status: implemented

## Problem
连续滚动下读者可能快速跨越多页，不能像旧实现那样只为“当前页”渲染一张位图，也不能一次把所有页都以全分辨率光栅化。需要按可见页队列供应位图与文本层，同时保持草稿、保存、发送和文本层锚定语义。

## Decision
- `src/client/pdf/PdfBody.tsx` 打开 PDF 后对全部页并行测量 `pdf.size(page)`，就绪后立即挂载唯一的 `AnnotatorBody`，页面无位图时显示占位。
- `AnnotatorBody` 通过 `onVisiblePages(pages, scale)` 上报可见页与共享缩放；`PdfBody` 将可见页按 `rasterScaleFor` 量化到 64px 台阶（密度上限 2）并用最多 2 个并发 worker 渲染缺失页，同时获取 `pdf.text(page)` 写入文本层缓存。
- 位图缓存上限 6 页，按最近使用顺序淘汰离屏页；当前可见页即使超过上限也不强行淘汰，避免抖动。缩放变化在 64px 台阶内复用缓存。
- 文档级 marks 改为扁平列表：`onDraftChange` 接收整份文档，草稿持久化仍按 `currentPage` 记录恢复页；保存与发送继续生成整份文档的侧车、原生 PDF 注释、评审图与消息，且发送后直接把新 marks 传回 `AnnotatorBody`，不再用 `revision` 重挂正文（保留滚动位置、缩放与工具状态）。
- `pageAnchor(page, mark)` 从文本层缓存取对应页文字生成文本锚。

## Alternatives considered
- **每页挂载一个 `AnnotatorBody`** — 每页各有一套工具栏、托盘、撤销栈和 composer，状态割裂，首帧成本随页数线性增长；否决。
- **抽 `SurfaceView` 子组件让 `PdfBody` 复制一套 chrome** — 把 1000+ 行的工具栏、托盘、选择、撤销逻辑维护两份，覆盖率和行为对齐成本过高；否决。
- **滚动时用低清占位图再升级** — 会产生可见模糊与二次重绘；先用旧缓存缩放显示，等新位图就绪再替换即可。
- **离屏页永久保留位图** — 长文档内存无上限；LRU 6 页在滚动体验与内存之间取平衡。

## Consequences
首开需要等全部页尺寸测量完成才显示占位/页面（20 页场景实测见验证证据）；滚动中大量快速跳页时会有短时占位。位图与文本层只缓存在 PDF 分块内，不改动主包依赖图与许可证集合。
