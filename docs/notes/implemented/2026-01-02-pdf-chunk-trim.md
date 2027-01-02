# Note: PDF 分块裁剪 —— 不带 QuickJS，并对 wasm 目录设两道构建门禁

Status: implemented

承接 [2026-09-28-pdf-annotation-in-a-lazy-chunk.md](./2026-09-28-pdf-annotation-in-a-lazy-chunk.md) 与 [2026-09-28-pdf-annotated-as-one-document.md](./2026-09-28-pdf-annotated-as-one-document.md)；同批落地 [两代宿主兼容](./2026-01-02-dsh-patent-and-0-4-compatibility.md)、[保存链路稳定性](./2026-01-02-save-path-stability.md)。

## Problem

PDF 分块 `lib/client.pdf.js` 把 `pdfjs-dist` 的 wasm 目录整个内联（AGENTS.md §2.9：运行时不得触网）。其中 `quickjs-eval.js` 与 `quickjs-eval.wasm` 是 PDF.js 脚本解释器（`enableScripting`）的引擎，只有脚本代理 `pdf.script.mjs` 会加载它，而本插件从不启用脚本——这两份是白背着的 634 KB（分块 7,940,765 → 7,307,055 字节）。宿主自带的 PDF 预览同样是整目录内联，所以它也背着；但分块是按需加载的，每一条「打开 PDF」都要把它搬一遍，裁掉就有感。

更要紧的是：此前「内联哪些文件」没有任何门禁——PDF.js 升级若多出一份 wasm，会静默进包；若它的 worker 开始按名要一份被裁掉的模块，运行时才会在 worker 里报一个用户看不懂的解码失败。

## Decision

`tsdown.config.ts`：

- `WASM_ASSETS`：worker 的图像解码器会按 `wasmUrl + name` 去要的模块——`jbig2.wasm`、`jbig2_nowasm_fallback.js`、`openjpeg.wasm`、`openjpeg_nowasm_fallback.js`、`qcms_bg.wasm`。这些名字在 PDF.js 构建时就固定在解码器类里。
- `WASM_UNUSED`：`quickjs-eval.js`、`quickjs-eval.wasm`。
- `pdfAssetNames(directory)`：非 wasm 目录（`cmaps`、`standard_fonts`）照旧整目录内联——哪份文档要哪份 CMap 只有打开时才知道，而中文专利是本插件的常态；wasm 目录只内联 `WASM_ASSETS`。两道门禁都在这个函数里：
  1. **目录里有未分类的模块就失败**：`client bundle: pdfjs-dist/wasm ships modules this build has not classified: …`。PDF.js 升级新增一份 wasm，构建立刻变红，直到有人在这里把它归类。
  2. **打包进去的 PDF.js 代码开始点名被丢的模块就失败**：读 `pdfjs-dist` 包入口与 `pdf.worker.min.mjs` 的源码，若出现 `quickjs-eval` 字样，报 `client bundle: the bundled PDF.js names quickjs-eval.js, quickjs-eval.wasm; stop dropping it`。

门禁按 AGENTS.md §4 的三步法验过，两条都以「引入回归 → 构建非零退出 → 回退」走了一遍：第一道，从两个名单里都删掉 `quickjs-eval.wasm`，构建报 `ships modules this build has not classified: quickjs-eval.wasm`；第二道，把被丢的模块名塞进门禁读取的「已打包源码」里（模拟 PDF.js 开始点名它），构建报 `names quickjs-eval…; stop dropping it`。

分块规则（§2.7、§2.8、§2.9）未动：没有新增共享模块，仍只经 `require.async` 加载，第三方许可证仍由构建期写进 banner。

## Alternatives considered

- **把 `*_nowasm_fallback.js` 也裁掉（再省约 0.8 MB）** — 落选，列为待拍板。它是无 wasm 环境的回退；本插件只跑在 Chromium 上，理论上用不到，但「用不到」是对运行环境的断言而不是对代码的断言，而且省下的是一份按需加载的分块，不是首屏。先不冒这个险。
- **按 CMap 子集裁剪（只带 CJK 常用的几份）** — 落选，列为待拍板。中文专利文档之外还有日文、韩文、繁体与各类符号集，裁错了表现为「打开某份 PDF 是一片乱码」，比多 1 MB 惨得多；要裁需要先用真实语料统计 CMap 命中，本轮没有这个数据。
- **保存-only 路径不引入 pdf-lib（只在「保存并提交」时才需要写出带批注 PDF）** — 落选，列为待拍板。「仅保存」的 PDF 路径同样要写出 `.annotated.pdf`（侧车与带批注 PDF 是同一次保存的两份产物，§2.2），并没有一条「只写侧车」的路径可以省掉 pdf-lib。
- **不在构建期加门禁，靠人记得改名单** — 落选。会静默失效的门禁比没有更糟（§4）：一份多出来的 wasm 没人看见就进了包，一份被丢的模块被 worker 点名时才在用户面前炸。
- **继续整目录内联，接受 634 KB** — 落选。分块每开一次 PDF 都要搬一遍，裁掉的是确定用不到的引擎，而且门禁让下一次 PDF.js 升级必须重新审视这份名单。

## Consequences

- 换来了：分块小 634 KB（−8.0%），`pnpm run build` 仍通过；PDF.js 升级带来的 wasm 变化不再能静默通过构建。
- 真实影响（2027-01-02 在 DSH Patent 实例上把审阅前的包换回去对照，探针确认实例在服务哪一份）：分块线上 3,483,926 → 3,178,053 B（−306 KB），抓取 75 → 71 ms；对「点击 → 首页进 DOM」的贡献在噪声以内。打开时延的大头在别处，见 [PDF 打开不走 Suspense 回退](./2026-01-02-pdf-open-without-suspense-fallback.md)（那里也解释了为什么旧 perf 驱动做这个 A/B 时两边都读 ~825 ms）。
- 付出了：`tsdown.config.ts` 多了两份必须手工维护的名单；PDF.js 升级时若 wasm 目录有增减，构建会先红一次再放行——这是设计意图，不是噪音。
- 边界：裁剪的依据是「本插件从不启用 `enableScripting`」。若将来要支持 PDF 表单脚本交互（不会，沙箱与禁脚本原则见 §2.10），必须同时把 `quickjs-eval.*` 放回 `WASM_ASSETS` 并让第二道门禁改口。
