# Note: 对外评审单预览（v3）

Status: implemented

## Problem

标注画布和侧车是给 agent 与协作者看的草稿；在把标注交出去之前，用户需要先看见「客户 / 代理人」会收到的评审单是什么样、以及「给 agent 的附件」里哪些文件与原生 PDF 对象会被生成。这个视图必须在磁盘上不产生任何新文件，也不能把 HTML 等没有标注图的格式伪装成有图；PDF / Office 的每页正文由懒加载分块渲染，不能为了这个预览让分块反过来静态依赖主包组件。

## Decision

- 新增 `src/client/review-sheet.tsx`，只读预览 modal（`role="dialog" aria-modal="true"`），头为「对外产物预览 · 当前文件：`<path>` · 只做预览，不写入文件」，两枚 `role="tab"`：
  - 「对外评审单（客户 / 代理人）」：白纸样式 `标注评审单`、印章 `对外交付`、日期 / 标注条数 / 修改·建议·疑问计数 / `sha256` 前 8 位、与画布同样式渲染的预览（`composeReviewSvg`）、排除 resolved 的标注清单（编号 / 意图 / 形状 / 说明 / 页号）、脚注；含 `mask` 时追加「遮挡为视觉遮挡，仅覆盖显示，不含真删像素的脱敏副本」。
  - 「给 agent 的附件（仅编号）」：说明横幅、附件预览与附件名（单面 `.annotated.png`、分页 `.annotated.pdf`、HTML 只有 `.annot.json`）、编号对照（分页时附 `nativeObjName(mark.kind)` 与页号）、附件清单（分页多一行「标注位图 · 当前页」）；无标注/无可发附件各有一条空态。
- `AnnotatorBody` 工具栏在 `reviewDocument !== null && size !== null` 时显示入口按钮；`labeledMode`（full / rail）带文字，窄栏只留图标。点击时把路径、sha、mediaType、页码/页数、文档 marks、当前页 marks（`previewMarks`）、`layer` 与尺寸复制成 `ReviewSheetData` 快照再打开，modal 打开期间 body 的全局快捷键直接返回，Esc 由 `ReviewSheet` 的 window capture 监听器先关闭。
- 分页文档的整份信息通过纯数据契约 `ReviewDocument`（`reviewDocument` prop）从 `pdf/PdfBody` 传给每页 `AnnotatorBody`：`path/sha256/mediaType/page/pageCount/marks`，marks 逐页补上 `page`。PDF 分块只传递数据，不 import 主包 `review-sheet.tsx`，分块边界（AGENTS §2.7）不变。
- 复用 `src/shared/annotation.ts` 的 `nativeObjName()` 与 `describeShape()`；`icons.tsx` 补 `sheet/file/image`；文案进入 `locales.ts` 中英表；样式全部 `da-` 前缀，`tests/styles.spec.ts` 的 token fallback 规则通过。
- 预览过滤沿用 `markStatus(mark) !== 'resolved'` 且保留原始数组下标编号；`previewSvg` 由 `composeReviewSvg(layer, previewMarks)` 生成，HTML 的 `layer === null` 时两处都显示 HTML 不生成标注图的说明。

## Alternatives considered

- **让 modal 直接读写源文件或导出评审单 PDF / HTML** — 落选：拍板 #3 明确只做前端预览；新增写入产物会扩大 §2.2 的唯一写入面，需要单独决策。
- **把预览数据通过 `PdfBodyInjected` 从入口一路注入，或让 `pdf/PdfBody` 静态 import `ReviewSheet`** — 落选：前者扩散接线；后者会让 PDF 分块与主包共享模块，触发构建门禁（AGENTS §2.7）。
- **打开时实时读取 `loaded.marks` / `marks`，不拍快照** — 落选：modal 与正文的快捷键 / 指针事件可能互相影响；快照让「预览所见即打开瞬间所见」，也避免 `reviewOpen && loaded !== null` 这类不可达分支。
- **HTML 页也渲染一张假标注图，或在附件页直接隐藏 HTML 卡片** — 落选：HTML 的产物只有标注文件（AGENTS §2.11）；保留卡片与空态说明才能如实告诉用户消息里没有图片附件。
- **把 `nativeObjName` 放在 PDF 分块里导出** — 落选：主包评审单也要用同一张映射表；放在 `src/shared/annotation.ts` 可被两半与测试共同引用，分块只 type-only import 共享类型。

## Consequences

- 单面与分页文档都能预览两个 tab；公开入口只读，关闭方式有 ×、遮罩点击与 Esc；关闭后磁盘文件列表不变。
- 预览与真实产物同用一套渲染与命名函数（`composeReviewSvg`、`nativeObjName`、侧车命名规则），但预览并不生成文件，`mask` 的「仅视觉遮挡」语义在脚注中明示。
- 新增 `tests/review-sheet.spec.tsx`（6 个场景）、`AnnotatorBody` 3 个入口/快照场景与 `PdfBody` 1 个整份文档场景；`pnpm run check` 三门禁全绿（30 spec / 597 tests，`src/**` 每文件四项 100%），`pnpm run build` 通过（`lib/client.js` 256.46 kB，PDF 分块 7.94 MB，无共享分块）。
- 真实 DSH + Chromium 走查：`scripts/v3-live.py v3-live` 通过——7 条标注（含 mask）打开评审单，元信息/印章/版本/清单/遮挡脚注正确，切附件 tab 显示编号对照与 `.annotated.png`，关闭后工作区文件列表不变（`artifacts/verify/v3-live/live/result.json` 与 `v3-review-*.png`）；PDF 验收另验附件 tab 的 `/Line（箭头外观流）` 与 `/Square（实心填充）`。
- perf（`scripts/perf-v3.py`，20 条标注）：点击入口到 modal 首帧可交互中位 14.1 ms，trunk `?` 弹层基线 26.0 ms（0.54× < 2× 且 < 150 ms）（`artifacts/verify/v3-live/perf-baseline.json` / `perf.json`）。
