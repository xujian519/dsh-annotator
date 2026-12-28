# Note: 对抗评审发现的 v3 缺陷修复

Status: implemented

## Problem

`poteto design interrogate` 的 3 个独立对抗评审代理在实跑中证实了 7 条缺陷：评审单把未校验/未转义的 `mark.color` 经 `dangerouslySetInnerHTML` 注入应用 DOM；已有侧车时同 sha256 的未保存草稿在刷新时被无条件清掉导致编辑丢失；草稿校验弱于 Host 边界（零点 mark、畸形 `anchor.rects`/`diagnostics` 被接受并可在 Canvas 崩溃）；分页草稿 `page` 越界直接请求 PDF runtime 导致打开失败；评审单把弯折箭头显示为 `/Line` 而 PDF 实际写 `/Ink`；文本工具新建标注不触发 320 ms 徽标入场动画；绝对地址含 `..` 未规范化导致规范 `figure.path` 草稿键不一致。

## Decision

- `src/shared/annotation.ts` 新增 `isMarkColor`（仅接受 3/4/6/8 位十六进制 `#` 颜色）。`src/host/store.ts` 的 `readMark` 对非 hex 颜色抛 `color must be a hex color`；`src/client/export.ts` 在拼接 SVG 前对 `mark.color` 调用 `escapeXml` 作为第二道防线。
- 单面 `AnnotatorBody` 与分页 `PdfBody` 读侧车时始终先 `readDraft(path, sha256, storage)`：`match` 时以侧车为 baseline 并恢复草稿 marks/summary/page（保留草稿记录），`stale`/`invalid` 丢弃并提示；无侧车时仍按原逻辑恢复；不再无条件 `clearDraft`。
- `src/client/draft-storage.ts` 的 `isMark`/`isAnchor` 对齐 Host 边界：`color` 必须为 hex、`points` 非空、`sentAt` 为字符串；anchor 校验 `kind`、可选字符串字段、`rects`（1–16 个四数框）与 `diagnostics`（≤16 项字符串数组）。
- `PdfBody` 派生 `currentPage = clamp(requested, 1, pageCount)`，渲染请求、工具栏显示与草稿写入都用 `currentPage`；恢复的越界 `draft.page` 被夹到有效页，不再向 runtime 请求不存在的页。
- `nativeObjName` 改为接收 `Pick<AnnotationMark, 'kind' | 'bend' | 'points'>`：三点带 `bend` 的箭头返回 `/Ink（箭头外观流）`，直箭头仍 `/Line`；`review-sheet.tsx` 传入整个 mark。
- `Canvas.tsx` 抽 `popBadge(id)`（尊重 `prefers-reduced-motion`），`finish()` 拖动创建与 `start()` 文本创建共用，文本标注也触发 320 ms 徽标入场。
- `src/host/routes.ts` 的绝对 scope 分支用 `resolve(parsed.path)` 规范化 `..` 段，使同一文件得到一致的规范路径与草稿键。

## Alternatives considered

- **只把颜色白名单收紧到 7 色板** — 会拒绝旧侧车/测试中的 `#000` 等合法 CSS hex 颜色；选择接受常见 CSS hex 格式并加转义。
- **保留“有侧车时草稿一律作废”** — 用户保存后继续编辑再刷新会丢失未保存工作；改为侧车做 baseline、匹配草稿覆盖恢复，并保留完整草稿记录。
- **只在渲染层防御畸形草稿** — 不满足 PR-5“损坏草稿丢弃不崩”的边界要求；在 `parseDraft` 完整校验，使 `readDraft` 返回 `invalid` 并清理记录。
- **把 `nativeObjName` 另写成 `nativeObjNameForMark`** — 会留下两套映射易漂移；直接改签名并要求传入 mark，测试同步覆盖直箭头/弯箭头/两点带 bend。
- **在 `renderPage` catch 里吞掉越界错误** — 用户仍会看到错误页号与失败状态；在派生页码处统一 clamp，渲染/显示/草稿三处一致。
- **保留 `..` 路径原样** — 草稿键不是规范路径，同一文件经不同地址打开会互相看不到草稿；路由入口做 `resolve` 规范化最集中。

## Consequences

- 评审单不再接受/注入任意标签结构，恶意颜色在 Host 与草稿边界即被拒绝，导出仍有转义兜底。
- 已有侧车后继续标注并刷新可恢复草稿；损坏草稿不会进入 Canvas/PDF runtime。
- 评审单原生对象名与 PDF 实际 subtype 一致；文本标注也有入场动效。
- 新增/更新了 `tests/annotation.spec.ts`、`tests/draft-storage.spec.ts`、`tests/annotator-body.spec.tsx`、`tests/pdf-body.spec.tsx`、`tests/canvas.spec.tsx`、`tests/routes.spec.ts`、`tests/render-export.spec.ts` 的回归用例；`pnpm run check` 全绿、`src/**` 每文件四项 100%、`pnpm run build` 通过。
- 复验：`scripts/v3-live.py fix-verify` 全项通过，`scripts/acceptance.py fix-verify` 49/49 项通过（证据 `artifacts/verify/fix-verify/`，console 0 错误）；`pnpm run check` 30 spec / 627 tests 全绿、`src/**` 每文件四项 100%，`pnpm run build` 通过。
- 未修复原报告中已明确 dropped 的 Shift 拖回不吸附直线项（与 v3 原型行为一致，见评审报告 Dropped）。
