# Note: PDF 打开不走 Suspense 回退 —— 不再触发宿主 React 的 300 ms 揭示节流

Status: implemented

承接 [2026-09-28-pdf-annotation-in-a-lazy-chunk.md](./2026-09-28-pdf-annotation-in-a-lazy-chunk.md)（那条决定了 PDF 正文住在懒加载分块里；本条不改分块规则，只改入口怎么等它）；同批落地 [两代宿主兼容](./2026-01-02-dsh-patent-and-0-4-compatibility.md)、[PDF 分块裁剪](./2026-01-02-pdf-chunk-trim.md)、[验证技能跑两代宿主](./2026-01-02-verification-skill-two-host-generations.md)。

## Problem

给「打开 PDF 到底花多久」找数时，先撞上两层假象，再撞上一个真实的空档。

1. **perf 驱动量到的不是页面，是 Playwright 的轮询。** `perf.py` / `continuous-perf.py` 从点击文件起计时，用 `page.wait_for_selector(".da-root")` 等 `ready`。Playwright 1.56 的 selector 等待是按 `0/20/50/100/100/500 ms` 退避的普通轮询（`frames.js` 的 `retryWithProgressAndTimeouts(progress, [0, 20, 50, 100, 100, 500], …)`），之后每 500 ms 一次——落在 270–770 ms 之间的插入，都要到 ~770 ms 那一轮才被发现。两代宿主上驱动都报 ~825 ms（方差还很小），而页内 `MutationObserver` 记到首页其实 ~420–450 ms 就进了 DOM；对照实验：定时器在 300 ms 插入一个 div，`wait_for_function`（rAF 轮询）311 ms 就返回，`wait_for_selector` 805 ms 才返回。后果是**任何落在 270–770 ms 区间里的 A/B 在旧驱动下都是盲的**：把审阅前的浏览器包换回去（分块 7,940,823 B）对最终包（7,307,113 B），驱动两边都报 ~825，看起来"没有差异"。
2. **真实的空档：分块早就到了，正文迟迟不挂。** CDP trace（Patent，点击后的毫秒数）：分块请求 42 ms 发出 → 118 ms 到齐（线上 3.18 MB，76 ms）→ 148 ms 求值完 → **主线程空转到 342 ms**（没有任何 ≥ 2 ms 的任务）→ React 提交正文，PDF.js worker 348 ms 起来 → 首页 ~410–435 ms 进 DOM。空档的尽头是一个定时器：`delay 115 ms, set @224, fired @341`，调用栈在**宿主前端包**里（`index-pnHWHORB.js`，React 19.3.1）：`if((r&62914560)===r&&(f=es+300-qt(),10<f)){…c.timeoutHandle=Gh(LS.bind(…,"Throttled",…),f)}`——即 `includesOnlyRetries(lanes) && globalMostRecentFallbackTime + 300 − now() > 10 → setTimeout(commitRoot…)`。这是 React 的回退节流：**一个已经显示了 fallback 的 Suspense 边界，其揭示被压到 fallback 提交之后满 300 ms**。`LazyPdfBody` 恰好是这种边界：`react.lazy` + `<Suspense fallback="正在渲染这一页…">`，回退在 ~41 ms 提交，分块就绪后的揭示走 retry lane，于是被推到 ~341 ms。两代宿主的 React 同为 19.3.1，量到的空档也一致（上游同一段 trace 结构）。
3. **顺带的失败面。** `react.lazy` 的分块若加载失败，异常抛给宿主的错误边界：正文只剩宿主自己的提示，没有重试入口，本插件也无法把它说清楚。

## Decision

`src/client/LazyPdfBody.tsx` 不再用 `lazy` / `Suspense` 等分块，改由组件自己的 state 管：

- effect 里 `import('./pdf/pdf')`——构建后仍是入口里**唯一**那条 `require.async("./client.pdf.js")`（同步 `require` 为 0，构建门禁原样通过）；结果写进 `ChunkState`。
- `loading` → 还是那句 `pdfRendering`、还是 `.da-hint`（分块已在模块表里时它连一帧都活不到）。
- `loaded` → 渲染分块的 `PdfBody`，`content` 仍经 `useDocumentBytes` 在主包这一侧归一成 `BytesContent`（[兼容 note](./2026-01-02-dsh-patent-and-0-4-compatibility.md) 第 5 条不变）。
- `failed` → `.da-chunk-failed`：`role="alert"` 的错误行（`pdfRendererFailed`）+「重新加载」按钮（`pdfRendererRetry`），点击回到 `loading` 并重新 `import`。两条文案中英各一；`.da-chunk-failed` 与 `.da-office-failed` 共用同一条样式。
- 卸载之后才到达的结果（成功或失败）一律丢弃（`live` 标志）。
- 没有 fallback 提交，就没有 retry lane，节流无从触发——不是去覆盖宿主 React 的行为，而是不再给它一个可节流的回退。

perf 驱动同步修正（`scripts/perf.py`、`scripts/continuous-perf.py`）：根等待改成 `wait_for_function`（rAF 轮询），并留注释说明为什么不能用 `wait_for_selector`。

## 验证

- **页内 A/B**（`MutationObserver` 记「点击 → 首页 `img.da-figure` 进 DOM」，不依赖帧；同一实例、同一份 20 页 PDF、各 9 次；证据 `artifacts/verify/<run-id>/perf/open-inpage.{suspense,state}.json`）：

  | 实例 | Suspense 回退 | state | 变化 |
  |---|---|---|---|
  | DSH Patent 0.2.3-alpha.3 | 422.0 ms | **229.2 ms** | −45.7% |
  | 上游 0.4.1-alpha.1 | 425.8 ms | **225.6 ms** | −47.0% |

  `.da-root` 插入时刻同比例前移（405 → 198 ms、394 → 197 ms）。差额 ~195 ms 与"回退提交 + 300 ms"的推算一致。
- **修好轮询的 `continuous-perf.py`**：Patent 中位 235.1 ms、上游 234.1 ms（旧驱动在同一个包上报 825–838 ms）；滚动帧 p95 最差 18.6 ms、长任务 0，阈值全过。
- `pnpm run check` 全绿：32 个 spec / 705 tests，`src/**` 每文件四项 100%。`tests/lazy-pdf-body.spec.tsx` 新增两条：「分块加载失败 → 可见、`role=alert`、带重试 → 点重试回到提示 → 渲染正文」（用 `vi.doMock` 让那一次 `import()` 拒绝，`vi.doUnmock` 后重试拿到真分块）；「卸载后才到达（成功 / 失败两种）不再 setState」。
- `pnpm run build` 通过；`lib/client.js` 里 `require.async("./client.pdf.js")` 恰好 1 处、`require("./client.pdf.js")` 0 处。
- 两代宿主全套真机验收（`acceptance.py`，含线路证据的投递断言）：Patent 69/69、上游 69/69；连续滚动旅程（`continuous.py`：20 页 PDF + 3 页 DOCX，跨页滚动、第 5 页草稿恢复、评审预览、侧车页码/坐标、带批注 PDF、发送持久化、console）两代各 32/32——Office 正文同样经 `LazyPdfBody`，这一条把它也盖住了。
- 页内 A/B 的量法留在仓库里：`scripts/open-inpage.py`（`MutationObserver` 记 `.da-root` 与首个 figure 的插入时刻，不依赖帧与 Playwright 轮询）。
- 分块裁剪的真实影响也因此有了说法：线上少 306 KB，抓取 75 → 71 ms；对打开时延的贡献在噪声以内。

## Alternatives considered

- **保留 Suspense，把 `fallback` 设成 `null`** — 落选。不提交回退确实绕开节流，但分块加载期间正文一片空白：本地 ~100 ms 无感，远程 / SSH 宿主或冷缓存下是几百毫秒的白板。AGENTS.md §2.6 对降级的要求是不能空白或静默半挂，加载态也不该例外。
- **插件注册时预热分块** — 落选。从不打开 PDF 的会话也要背上 7.3 MB，与懒加载分块的初衷（§2.9）相反。
- **`<link rel="prefetch">` 预取分块** — 落选，列为待拍板。入口只拿得到模块加载器的 `require.async`，不知道分块 URL 与宿主缓存策略；能省的只是 ~70 ms 抓取，远小于本条拿掉的 ~190 ms。
- **`useTransition` 包住挂载，让 React 保留旧界面而不显示回退** — 落选。正文是宿主在点开文件时新挂上去的，没有"旧界面"可保留，总得显示点什么，等于回到前两条之间。
- **把提示渲染成 Suspense 的子元素而不是 fallback** — 落选。挂起期间子树一个字节都不提交，提示只能放在 fallback 里，而 fallback 正是节流的触发条件。
- **继续只信驱动的 `readyMs`** — 落选。会误报的门禁比没有更糟（§4）：一个把 270–770 ms 都报成 ~770 ms 的指标，会让所有真实的改进都"没有差异"，本轮的分块 A/B 就差点被这样下结论。
- **把分块等待挪进 `PdfBody` 自己的 loading 态** — 落选。分块没到，`PdfBody` 根本不存在；等待只能发生在主包这一侧。

## Consequences

- 换来了：两代宿主上 PDF 与 Office（同样经 `LazyPdfBody`）打开快约 190 ms（−46%）；分块加载失败从"抛给宿主"变成"可见 + 可重试"；perf 驱动的打开时延第一次量的是页面而不是 Playwright 的轮询。
- 付出了：`LazyPdfBody` 多一个 `attempt` state、两条文案、一条样式；分块就绪后的那次提交走普通优先级而不是 retry lane（行为上只是更早）；`tests/lazy-pdf-body.spec.tsx` 多了对 `vi.doMock` 的依赖。
- 边界：节流是宿主 React 的行为，本条只是不再触发它；分块失败的真实场景（断网、宿主重启）没有在真浏览器里复现，只有单测覆盖；剩下的 ~230 ms 里抓取 ~70 ms、worker 起到首页约 80 ms，再往下要动分块体积（见分块裁剪 note 的待拍板项）或 worker 的启动方式，都超出本轮。
