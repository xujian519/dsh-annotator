# Note: 修复 Office/PDF 预览在经典滚动条下的 fit-width 抖动

Status: implemented

## Problem

打开 docx（经 officeKit 转 PDF 后由 `PdfBody` + `AnnotatorBody` 渲染）时，右栏内容会周期性抖动。原因是 fit-width 缩放与经典滚动条出现/消失构成反馈环：

1. `.da-stage` 为 `overflow:auto`；当页面高度刚越过可视区时垂直滚动条出现，经典滚动条占用布局宽度，使 `stage.clientWidth` 变小；
2. `AnnotatorBody` 用 `ResizeObserver` 监听 `.da-stage` 并以 `clientWidth - 24` 计算 fit-width 缩放；
3. 页面因此缩窄变矮，滚出可视区后滚动条消失，`clientWidth` 又恢复 → 页面变高再次出现滚动条，如此每个 ResizeObserver tick 来回切换。在无滚动条占位的 overlay 滚动条或页面高度远离阈值时看不到，因此先前真机走查未复现；实际桌面端（经典滚动条）在窗口宽度约 1288–1294px 时稳定复现两种布局状态交替（`clientWidth` 574↔579，surface 高度 711.8↔718.2）。

## Decision

给 `.da-stage` 加 `scrollbar-gutter: stable`（`src/client/styles.ts`），无论滚动条是否出现都预留固定槽位，使 `stage.clientWidth` 不再随内容溢出与否变化，fit-width 缩放失去反馈；`tests/styles.spec.ts` 增加样式回归断言，防止规则被误删。

## Alternatives considered

- **用舞台 border-box 宽度（`getBoundingClientRect().width`）代替 `clientWidth`**：经典滚动条出现时会把内容区挤窄 5–15px，按 border-box 算出的页面会比可用宽度更宽，导致横向滚动条或裁切。
- **强制 `overflow-y: scroll`**：能稳定宽度，但短文档也常驻空滚动条轨道，视觉更差。
- **给 fit-width 加死区/节流**：只是压住症状，窗口宽度落在阈值附近时仍会缓慢跳动，且缩放不再精确贴合宽度。
- **只改 Office 正文**：同一 `.da-stage` 也承载 PDF/HTML/图片预览，问题属于通用布局反馈环；在舞台样式上统一修复更彻底。

## Consequences

- 经典滚动条环境下 fit-width 预览稳定，不再因滚动条切换而抖动；overlay 滚动条（gutter 为 0）视觉与之前一致。
- 舞台会始终预留滚动条槽位，极窄面板下可用内容宽度略减（约一个滚动条宽度）；这是避免缩放的反馈环的必要代价。
- 既有 lib 需要重新构建并让 DSH 页面刷新/重启后加载新样式才生效。
