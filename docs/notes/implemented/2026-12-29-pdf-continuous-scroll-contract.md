# Note: 连续滚动契约与布局纯函数

Status: implemented

## Problem
PDF/Office 预览原先一次只挂载一页 `AnnotatorBody`，翻页由 `PdfBody` 重新挂载整个正文组件完成。要让页面在同一个滚动区纵向连续排列，需要先有跨页共享的纯函数（共享缩放、页槽布局、可见页区间、当前页）和一份能表达多页表面的客户端 props 契约，同时不能把主包与 PDF 懒加载分块耦合到同一模块。

## Decision
- `src/client/annotator-contract.ts` 的 `PageSurface` 增加可选 `page`（1-based）与可选 `dataUrl`（缺省表示尚未光栅化的占位）；`AnnotatorBodyProps` 增加 `pages`、`requestedPage`、`onPageChange`、`onVisiblePages(pages, scale)`，`pageAnchor` 改为 `(page, mark)`。
- 主包侧新增 `src/client/page-layout.ts`：`fitScale` 以最宽页统一适配，`layoutPages` 输出绝对 `top/bottom/width/height` 与 `totalHeight`，`visiblePages` 与 `pageAtViewport` 供滚动同步使用。
- PDF 分块侧新增 `src/client/pdf/raster-scale.ts`，只放分块需要的 `stepRenderWidth`、`rasterScaleFor` 与栅格常量。
- 不修改侧车 JSON、`AnnotationMark` 字段、Host 路由与守卫头。

## Alternatives considered
- **单一 `src/client/pdf/page-layout.ts` 同时被两半引用** — 会让 rolldown 生成共享分块，被 `tsdown.config.ts` 的分块门禁拒绝；主包无法解析分块路径。于是按运行边界拆成主包布局与分块栅格两份。
- **让 `AnnotatorBody` 运行时从分块读取布局函数** — 违反“分块只能经 `require.async` 加载、不得共享模块”的架构约束。
- **每页各自 fit 宽度** — 相邻页宽度不同时滚动会看到页面缩放跳变；统一按最宽页更稳定。

## Consequences
`AnnotatorBody` 的公开注入契约扩展了多页字段；`onVisiblePages` 额外带上当前共享缩放，供 `PdfBody` 计算栅格宽度台阶，这是对原计划签名的必要补充。原有单页 `page` 传入方式保留，已有调用方与测试继续可用。
