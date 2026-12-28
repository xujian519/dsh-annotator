# 计划：PDF / Office 连续滚动（纵向叠页）

- 日期：2026-12-29
- 状态：**已确认并实施**（PR-1..PR-4；8 项待拍板均按推荐项落地）
- 基线：`docs/customer-install-prompt` @ `5b26184`（工作区干净；本轮为文档先行，不改 `src/`）
- 输入：用户需求（2026-12-29「查看 DOCX、PDF 总是 1 页 1 页显示，不能跨页滚动吗」）、`AGENTS.md` §7 已知缺口第 5 条、`docs/plans/2026-12-28-annotation-ux-v3.md` 的「不做什么」条目

## 改什么

把 PDF 与 Office（经 `officeKit` 转 PDF 后复用同一管线）的预览从「一次一页、按钮翻页」改为**同一滚动容器内纵向连续叠页**：拖动滚动条、滚轮、触控板即可跨页；标注、草稿、保存、发送的语义保持不变（整份文档一份侧车、坐标仍是页单位、文本层锚定、原生 PDF 注释副本、评审图与消息清单不变）。

### 现状盘点（已逐行核实）

| 位置 | 现状 | 影响连续滚动的点 |
|---|---|---|
| `src/client/pdf/PdfBody.tsx` | 文档级状态：`requested` 当前页、`shown: ShownPage`（单页位图 + 文本层）、`goTo()` 翻页、`groupByPage`/`allMarks`、草稿、`collect`/`run` 保存发送；工具栏有上一页/下一页/`x / N` | 只渲染当前页 `renderPage(pdf, currentPage, renderWidth)`；换页时用 `key={\`${shown.page}-${revision}\`}` 卸载重挂 `AnnotatorBody` |
| `src/client/AnnotatorBody.tsx` | 单 surface 组件：`props.page`（`PageSurface`）或图片/SVG/HTML；自带工具栏、托盘、composer、评审单、缩放 `scale`、按页 undo/redo、选中/悬停、`onDraftChange` | 只有一页时才有 `.da-surface` 与一张 `Canvas`；`.da-stage` 是唯一滚动区，`attachStage` 把它交给 `scrollportRef` |
| `src/client/annotator-contract.ts` | `PageSurface { dataUrl; width; height }`、`AnnotatorBodyProps.page`、`pageAnchor?: (mark) => MarkAnchor \| undefined`、`onDraftChange` | 无多页列表、无可见页区间/当前页上报契约 |
| `src/client/pdf/runtime.ts` | `PdfDocument`：`pageCount`、`size(page) -> PdfPageSize{width,height,transform}`、`render(page, scale) -> PdfPageBitmap`、`text(page) -> PdfTextSpan[]` | 已有逐页测量与渲染 API，无需改 PDF.js 接缝 |
| `src/client/OfficeBody.tsx` → `LazyPdfBody.tsx` | Office 转 PDF 后交给同一个 `PdfBody` | 改 `PdfBody` 即自动覆盖 DOCX/PPTX |
| `src/client/styles.ts:83-86,213-218` | `.da-stage{overflow:auto;scrollbar-gutter:stable}`、`.da-surface{margin:12px auto}`、`.da-pdf` 样式 | 需要新增多页堆叠与占位样式 |
| `AGENTS.md` §7.5 | 明确写着「没有连续滚动：一次一页」 | 实现后要改写该条 |

### 目标行为

1. 打开 PDF / Office 文档，所有页在同一 `.da-stage` 滚动区里纵向排列，滚动条长度对应全文总高度，拖动/滚轮/触控板可直接跨页。
2. 未渲染到的页先显示**等高占位**（用页尺寸预测量），滚动条不抖动；进入视口前后再出位图。
3. 工具栏「上一页 / 下一页」保留，改为把目标页滚动到视口顶部；页码 `当前页 / 总页数` 随滚动位置更新。
4. 缩放（fit / ± / 1:1）对全部页统一生效；`fit` 以**最宽页**适配面板宽度，避免页间宽度不一导致缩放来回跳。
5. 标注继续按页记录（`mark.page` 为 1-based 页码，坐标仍为该页页单位），跨页标注共享同一份文档状态、同一套撤销/重做与编号；文本层锚定按页查该页 `text` 缓存。
6. 保存/发送不变：一份 `*.annot.json` + 一份 `*.annotated.pdf`；评审图按页输出；消息附件与文本清单不变。
7. 草稿恢复会回到上次所在页（`draft.page` 保留语义）。

## 核心设计

### 1. 架构落点：`AnnotatorBody` 原生支持「多页 surface 列表」

推荐把 `AnnotatorBody` 的输入从「单 surface（`page` 或文件）」扩展为「surface 列表」：

- 单页图/SVG/HTML 仍按现有路径（列表长度 1，无页码）。
- PDF/Office 传 `pages: readonly PageSurface[]`，每项带 `page: number`、`width`、`height`、`dataUrl?: string`（`undefined` = 尚未光栅化，只占位）。
- 整个文档仍只有**一个** `AnnotatorBody`：一套工具栏/托盘/调色板/线宽/工具/模式/缩放/撤销/选中/快捷键/评审单/composer。
- `.da-stage` 内渲染 `.da-pages`，按页渲染 `.da-page-slot`（固定宽高 = `width × scale` / `height × scale`）；每页位图与一张 `Canvas`（`width`/`height` 用该页页单位，坐标映射与现在一致），`onAdd` 闭包把 `page` 写进新 mark。
- `PdfBody` 退回「文档状态 + 位图/文本层供应者」：预测量页尺寸、按可见页队列光栅化、缓存位图与文本层、保管草稿与保存发送，不再自己挂 `AnnotatorBody` 单页实例。

否决的备选：

- **PdfBody 每页挂一个 `AnnotatorBody`** — 每页重复整套工具栏/托盘/composer/撤销栈/选中态，状态割裂，N 页首帧成本 O(N)，还要给 `AnnotatorBody` 加「隐藏 chrome」的补丁；不采用。
- **抽出 `SurfaceView` 子组件，`PdfBody` 自带一套 chrome** — 等于复制 1000+ 行交互与工具栏逻辑，双份维护，100% 覆盖率成本翻倍；不采用。

### 2. 位图调度与虚拟化（在 `PdfBody`）

- 打开文档后对全部页调用 `pdf.size(p)`（只读元数据，不栅格化）得到每页 `{width, height, transform}`：
  - 高度用于占位与滚动条总长；
  - `transform` 供保存时 `annotateInputs` 复用，避免保存时再量一遍。
- 可见页计算放在 `AnnotatorBody`（它持有 `.da-stage` 滚动容器）：按 `scrollTop`、页槽上下边界与 `scale` 求出可见页 ± 1 页（overscan），通过新回调 `onVisiblePages(pages: readonly number[])` 上报；滚动监听用 rAF 节流。
- `PdfBody` 收到区间后：
  - 对缺位图的页以**并发度 2** 队列渲染 `renderPage`：`scale = clamp(页显示宽度 × devicePixelRatio, …) / page.width`，沿用 `MAX_DENSITY = 2`、`RENDER_WIDTH_STEP = 64` 台阶（宽度落在哪个 64px 台阶就按该台阶渲染，避免拖动面板时逐像素重渲染）；
  - 同时取 `pdf.text(page)` 存入文本层缓存（失败回落空数组，保持现行为）；
  - 位图缓存 LRU 上限建议 6 页，离开缓存窗口的页释放 `dataUrl` 只留占位；重新进入视口再渲染。
- 缩放变化节流结束后，按新的显示宽度重算渲染台阶，只重渲染可见页；重渲染完成前旧位图按 CSS `scale()` 继续显示，不闪白。
- 面板宽度变化（`ResizeObserver`）沿用现有 64px 台阶逻辑：只影响可见页。

### 3. 滚动、当前页与工具栏

- `AnnotatorBody` 在滚动时以「视口中线落在哪一页」计算 `currentPage`，通过 `onPageChange(page)` 上报；`PdfBody` 用它：
  - 更新工具栏 `当前页 / 总页数`；
  - 写草稿的 `page` 字段（刷新后 `scrollIntoView` 回该页）；
  - 填 `reviewDocument.page`（评审单预览用当前页的图层 + 当前页 marks，`ReviewSheet` 已支持 `page`/`pageCount`/`previewMarks`）。
- 「上一页 / 下一页」按钮：`goTo(currentPage ± 1)` 仍只负责请求，`AnnotatorBody` 收到目标页后把该页槽滚到视口顶部（不动其他状态）。
- `.da-stage` 保留 `scrollportRef` 语义（仍是唯一滚动区），不再随翻页重挂。

### 4. 标注状态与交互适配（在 `AnnotatorBody`）

- `marks` 变为整份文档的列表（paged 模式下每项带 `page`）；`past`/`future` 撤销栈存整份数组（上限 50 不变），跨页撤销/重做统一。
- 选中/悬停按 `mark.id` 全局有效；每页 `Canvas` 只收该页 marks；`removeMark`/`editMark` 按 id 找回所属页。
- `composerPlacementFor` 的 `stage.querySelector('svg.da-overlay')` 改为按选中 mark 所属页的 overlay 元素与其页槽 rect 定位；`figureSize` 取该页尺寸。
- `pageAnchor` 契约改为 `(page: number, mark: AnnotationMark) => MarkAnchor | undefined`（或保留旧签名并附 page 字段）：`PdfBody` 查该页文本层调用 `textAnchorForMark`。
- `onDraftChange`（paged 模式）上报整份文档 marks（不再按页切片）；`PdfBody` 的 `marks` 由 `MarksByPage` 简化为扁平列表，保存时再 `groupByPage` 分组。
- 快捷键、工具切换、模式（view/annotate）、`summary`、调色板/线宽不再因翻页重置。
- `reviewDocument` 的 `previewMarks` / `layer` 取当前页；评审单不写文件语义不变。

### 5. 契约与不变量

- **不改**侧车 JSON schema、`FigureDoc`/`AnnotationMark` 字段、Host 路由、请求头、侧车文件名、`BODY_ID`。
- **不改** `src/client/pdf/runtime.ts` 的 PDF.js 接缝与 `assets.ts`/`annotate.ts`；`annotatePdf` 输入仍是每页 `{page, transform, marks}`。
- **不改** 构建契约：多页逻辑仍全部在 `client.pdf.js` 懒加载分块内；`AnnotatorBody` 在分块内通过 prop 注入（现有 `PdfBodyInjected.AnnotatorBody` 机制不变）；不新增第三方依赖。
- 需要变更的是 `src/client/annotator-contract.ts` 的 `AnnotatorBodyProps`（Client 内部 props 契约），属 `AGENTS.md` §8 的「改 Host/Client 契约」范围，故列为待拍板项 #1。

## 待拍板（实施前必须定）

1. **`AnnotatorBodyProps` 多页契约扩展**（Client 内部 props，非侧车/路由）：
   - 新增 `pages?: readonly PageSurface[]`（`PageSurface` 增 `page?: number` 与 `dataUrl?: string`，缺 `dataUrl` 为占位）；
   - 新增 `onVisiblePages?`、`onPageChange?`、`gotoPage?` 或受控 `requestedPage`（二选一，建议 `requestedPage` + `onPageChange`）；
   - `pageAnchor` 增 page 参数；`onDraftChange`/`draft.marks` 在 paged 模式传整份文档 marks。
   - 是否接受该扩展（不改侧车/路由/文件名），请确认。
2. **fit 缩放基准**：建议「以最宽页统一适配」（所有页同一 scale，滚动时视觉一致）；备选「每页各自 fit」会在不同尺寸页间跳动，不建议。
3. **上一页/下一页按钮**：建议保留，语义由「换页」改为「滚到上一/下一页」；页码 `当前页 / 总页数` 随滚动更新；本期不做页码输入框跳转。如需要「跳页输入框」请在确认时说明。
4. **撤销/重做作用域**：建议文档级统一（跨页撤销）；备选「保持每页独立撤销」与连续滚动的操作流不符，不建议。
5. **位图缓存上限与占位策略**：建议 LRU 6 页、离屏只留占位高度、滚动不做低清占位（先占位块 + 已有位图 CSS 缩放）；如需更激进的内存上限（如 4 页）请指定。
6. **不提供「单页模式」开关**：建议连续滚动成为 PDF/Office 唯一模式，保持代码路径单一；若需要保留单页模式，请明确。
7. **文本层拖选/搜索**：本计划不做，仍在 `AGENTS.md` §7 缺口清单（第 5 条改写为「已连续滚动，但仍无文本选择/搜索」）。
8. **Office 自动继承**：`docx`/`pptx` 经 `officeKit` 转 PDF 后自动获得连续滚动；若 Word 分页与转换结果差异需要额外提示，另行讨论（本期不改）。

## PR 一览（按落地顺序）

| PR | 变更 | 依赖 | 评审门 |
|---|---|---|---|
| PR-1 | 多页布局纯逻辑 + `annotator-contract.ts` 契约扩展 | 无（从 trunk 分支） | 否（不改可见行为） |
| PR-2 | `PdfBody` 多页位图/文本层供应：尺寸预测量、可见页队列、LRU、草稿/保存/评审对接 | PR-1 | 否 |
| PR-3 | `AnnotatorBody` 多页渲染与交互适配：叠页、滚动同步、跳页、全页缩放、文档级 undo、composer/评审按页 | PR-1、PR-2 | **是**（改交互） |
| PR-4 | 样式、文案、文档收口与真机验收：`styles.ts`、`locales.ts`（如需）、`AGENTS.md` §7、决策 note、verify 技能新增连续滚动场景与 perf 对照 | PR-3 | **是**（改交互） |

依赖图：

```
PR-1 ─▶ PR-2 ─▶ PR-3 ─▶ PR-4
```

`PR-1` 只含纯函数与新类型，`PR-2` 与 `PR-3` 之间按契约对接；`PR-2`/`PR-3` 都碰 `PdfBody.tsx`/`AnnotatorBody.tsx`（不同文件，但 PR-3 依赖 PR-2 的 props 形状），故串行落地。

## 通用门禁（每个代码 PR 都要勾完才算完成）

- [x] `pnpm run check` 全绿（typecheck + lint + test:coverage），`src/**` **每文件四项 100%**，未覆盖分支先当死代码处理
- [x] `pnpm run build` 通过（tsdown 构建门禁：懒加载分块只能异步加载、不与主包共享模块、许可证 banner）
- [x] 同批带决策 note：`docs/notes/implemented/2026-12-29-<topic>.md`（含 `## Alternatives considered`）
- [x] 不放宽任何门禁、不排除任何 `src` 文件、不手改 `lib/`；不新增运行时依赖
- [x] 用项目本地验证技能 `.agents/skills/verify-dsh-annotator/` 实跑该 PR 的 live 场景，证据留在其 evidence 目录

**perf 纪律**：开跑前先在基线（`docs/customer-install-prompt` @ `5b26184`）上用同一探针实测并写入 evidence 的 `baseline.json`——**不得编造基线数字**；表中失败线是相对/绝对阈值。

---

### PR-1 — 多页布局纯逻辑与客户端契约扩展

- [x] **依赖**：无（从 trunk 分支）
- [x] **改动文件**：新增 `src/client/pdf/page-layout.ts`（纯函数：页槽布局、可见页区间计算、缩放与栅格宽度台阶计算）、`src/client/annotator-contract.ts`（`PageSurface` 增 `page`/可缺 `dataUrl`、`pages?`、`onVisiblePages?`、`onPageChange?`、`requestedPage?`、`pageAnchor` 增 page）、`tests/page-layout.spec.ts`、`tests/annotator-contract.spec.ts`（若无则并入现有测试）、`docs/notes/implemented/2026-12-29-pdf-continuous-scroll-contract.md`
- [x] **单一变更**：只加纯函数与类型，不改任何现有渲染/交互路径
- [x] **看得见的结果**：无界面变化；`PdfBody` 仍单页可用，现有测试全绿
- [x] **验证 · 单元**：`page-layout.spec.ts` 覆盖：不同页高/缩放下的槽偏移与总高；视口上下边界与页面中点判定（含首尾页、单页、0 高边界）；overscan 区间裁剪；fit 宽度取最宽页；栅格宽度按 64px 台阶与密度上限计算；`pageCount=0` 退化。`pnpm run check` 全绿 100%
- [x] **验证 · live**：N/A（纯逻辑）；在真 DSH 打开现有 PDF 仍单页正常（回归）
- [x] **验证 · perf**：N/A（无渲染路径改动）
- [x] **评审门**：否

### PR-2 — `PdfBody`：多页位图/文本层供应与文档状态

- [x] **依赖**：PR-1
- [x] **改动文件**：`src/client/pdf/PdfBody.tsx`、`tests/pdf-body.spec.tsx`、`docs/notes/implemented/2026-12-29-pdf-multipage-raster.md`
- [x] **单一变更**：`PdfBody` 打开后预测量全部页尺寸；按 `onVisiblePages` 上报的区间以并发度 2 队列光栅化并缓存位图（LRU ≤ 6）与文本层；缩放/面板宽度台阶变化只重渲染可见页；把 `pages: PageSurface[]`、`requestedPage`、`onPageChange`、`onVisiblePages`、`pageAnchor(page, mark)` 传给 `AnnotatorBody`；草稿 `page` 用当前页，保存/发送仍复用 `annotateInputs`/`reviewPages`（`transform` 用预测量缓存）
- [x] **看得见的结果**：打开 3 页以上 PDF 时，文档状态层同时持有 3 页尺寸与所需页位图；未进入视口的页不渲染位图（测试用 runtime double 断言 `render` 调用页集合）
- [x] **验证 · 单元**：`pdf-body.spec.tsx` 断言：打开即调用 `size(1..N)`；`onVisiblePages([2,3])` 只渲染 2/3 及其交接顺序（并发 ≤ 2）；离开窗口的页 evict；缩放变化触发可见页重渲染且 64px 台阶内不重复渲染；`pdf.text` 失败回退空数组；`pageAnchor` 按页取文本；草稿 `page` 写入当前页；保存/发送的 `annotateInputs` 仍按 `mark.page` 分组且 `transform` 正确；`pnpm run check` 全绿 100%
- [x] **验证 · live**：真 DSH + Chromium 打开多页 PDF，断言前两页位图出现、`console` 无错误；仅保存/保存并发送产物与基线一致（侧车、`*.annotated.pdf`、会话消息）
- [x] **验证 · perf**：指标 = 打开 20 页 PDF 首屏可见（第一页位图出现）耗时；探针 = `verify-dsh-annotator` 的 perf helper（导航→rAF 计时 + longtask 观察）；基线 = 同探针在基线分支的单页首屏耗时；失败线 = 首屏耗时中位数 > 基线 × 1.5 或出现 > 100 ms longtask
- [x] **评审门**：否

### PR-3 — `AnnotatorBody`：连续滚动渲染与交互适配

- [x] **依赖**：PR-1、PR-2
- [x] **改动文件**：`src/client/AnnotatorBody.tsx`、`src/client/mark-geometry.ts`（如有必要扩展 composer 辅助）、`src/client/review-sheet.tsx`（仅当按页预览需要字段透传）、`tests/annotator-body.spec.tsx`、`tests/mark-geometry.spec.ts`、`tests/review-sheet.spec.tsx`、`src/client/styles.ts`（多页布局类，或拆到 PR-4）、`docs/notes/implemented/2026-12-29-pdf-continuous-scroll.md`
- [x] **单一变更**：paged 模式下按 `pages` 列表渲染垂直叠页；`.da-stage` 仍是唯一滚动容器（rAF 节流滚动 → 可见页区间上报 + 当前页判定）；每页一个 `Canvas` 且 `onAdd` 戳 `page`；上一页/下一页按钮滚到目标页；`fit` 按最宽页、缩放对全页统一；`past`/`future` 改文档级；composer 按选中 mark 所属页定位；评审单预览取当前页；单页/图片/SVG/HTML 路径行为不变
- [x] **看得见的结果**：20 页 PDF 打开后可连续滚动，跨页标注、撤销跨页正常；第 1、5 页各画 mark → 仅保存 → 侧车 `marks[].page` 为 1/5；保存并发送 → 消息编号连续、`*.annotated.pdf` 每页注释对象落在对应页；刷新后草稿恢复到当前页
- [x] **验证 · 单元**：`annotator-body.spec.tsx` 覆盖多页路径：`pages` 渲染数量与占位；滚动事件更新 `onPageChange`/`onVisiblePages`（含首尾 clamp）；`onAdd` 的 page 戳；跨页 undo/redo；选中跨页删除/编辑；上一页/下一页触发 `requestedPage` 变化与 `scrollIntoView`；composer 定位；`reviewDocument` 当前页字段；旧单页/图片/SVG/HTML 回归测试全部保持；`pnpm run check` 全绿 100%
- [x] **验证 · live**：真 DSH + Chromium 多页 PDF：拖动滚动条到底、滚轮跨页、上下页按钮、缩放 fit/±/1:1、跨页画 arrow/rect/text/highlight、文本层锚定（画在有文字处断言 `anchor.kind === 'text'` 与 `quote`）、跨页 undo/redo、评审单当前页预览、仅保存/保存并发送；断言侧车、`*.annotated.pdf`、消息文本、截图；Document Office（docx）同链路走一遍
- [x] **验证 · perf**：指标 = 20 页 PDF 从顶部滚到底部的 `longtask` 次数与滚动帧 p95；探针 = Playwright 连续滚动 + rAF/PerformanceObserver；基线 = 基线分支单页翻页 20 次的总耗时/长任务；失败线 = 出现 > 100 ms longtask 或滚动帧 p95 > 33 ms
- [x] **评审门**：**是**（改交互，合并前等人工评审）

### PR-4 — 样式、文档收口与真机总验收

- [x] **依赖**：PR-3
- [x] **改动文件**：`src/client/styles.ts`（`.da-pages`、`.da-page-slot`、占位、页间距/对齐；如 PR-3 已带入则只补齐单测）、`src/client/locales.ts`（如需新文案）、`tests/styles.spec.ts`、`tests/locales.spec.ts`、`AGENTS.md`（§7 第 5 条改写为「已连续滚动但仍无文本选择/搜索」）、`README.md`/`docs/USAGE.md`（若描述了一次一页请同步）、`.agents/skills/verify-dsh-annotator/`（新增连续滚动场景与 perf 探针）、`docs/notes/implemented/2026-12-29-pdf-continuous-scroll.md`（含 `## Alternatives considered`：多页挂载 AnnotatorBody、拆 SurfaceView 复制 chrome）
- [x] **单一变更**：样式与文档收口 + 验证技能场景补充，不改产品逻辑
- [x] **看得见的结果**：文档与实现一致；验证技能可一键复跑连续滚动场景；`AGENTS.md` §7 如实更新
- [x] **验证 · 单元**：`styles.spec.ts` 断言多页类与占位规则存在；`pnpm run check` 全绿
- [x] **验证 · live**：`verify-dsh-annotator` 全流程复跑（PNG/SVG/PDF/HTML/Office）：PDF 与 DOCX 连续滚动 + 跨页标注 + 保存发送；记录截图与产物
- [x] **验证 · perf**：汇总 PR-2/PR-3 的 perf 证据写入 `baseline.json` 对照表
- [x] **评审门**：**是**

---

## 全部完成后的总验收

在隔离 `DSH_HOME` 的真实 DSH + 真实 Chromium 里，用 `verify-dsh-annotator` 复跑：打开 20 页 PDF 与一个 DOCX → 拖动滚动条/滚轮跨页 → 确认页码指示与跳页按钮 → 在第 1 页与第 5 页各画标注（含文字上的文本层锚定）→ 缩放 fit/1:1/± → 跨页撤销/重做 → 刷新恢复草稿并回到当前页 → 打开评审单看当前页预览 → 仅保存 → 断言 `*.annot.json` 里 `page` 与页单位坐标正确 → 保存并发送 → 断言会话消息与 `*.annotated.pdf` 每页注释对象、评审图正确；全过程 console 与 problems 为空。

## 不做什么（本计划外）

- PDF 文本层拖选、复制、搜索（仍列为 §7 已知缺口）
- 横向双页/多栏布局、跨页连续选择框
- 图片/SVG/HTML 的连续滚动（它们本来就是单 surface）
- 修改侧车 JSON 格式、Host 路由、守卫头、侧车文件名、`BODY_ID`
- 把真实浏览器验证进 CI（仍按 §7 缺口如实记录）

## 已知未证（如实列出）

1. 真实 DSH 桌面壳（Electron/WebView）的下滚动性能与 `ResizeObserver` 行为未在桌面壳验证，live 仍以 web host + Chromium 为准（与既有计划一致）。
2. 超大文档（数百页）的内存与首开耗时未被本计划的 perf 探针覆盖，探针取 20 页场景；若实测 100+ 页异常，需要另立「页尺寸批量测量 / 虚拟列表」优化项。
3. 多页下 composer 锚点定位与现有 `composerPlacementFor` 的单页几何假设需要实测校准（单元测试用 jsdom rect 替身，真机以截图为准）。
4. `scrollportRef` 的外层消费方（shell 侧）是否依赖「每次翻页重新绑定」尚未在文档中找到消费者；实施 PR-3 时需 grep `deepseek-harness` 侧确认，若有依赖再适配。
