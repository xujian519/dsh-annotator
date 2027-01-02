# Note: 保存链路稳定性 —— 流式摘要、加固的原子替换、评审图像素预算、悬停合帧

Status: implemented

侧车与「临时文件 + rename」的做法见 [2026-09-28-pdf-annotated-as-one-document.md](./2026-09-28-pdf-annotated-as-one-document.md)；本 note 只加固那条链，不改产物种类与命名。同批落地 [两代宿主兼容](./2026-01-02-dsh-patent-and-0-4-compatibility.md)、[PDF 分块裁剪](./2026-01-02-pdf-chunk-trim.md)。

## Problem

审阅保存链路（`src/host/store.ts` 的 `writeAnnotation` 与它前面的 `fileDigest`，`src/client/export.ts` 的评审图缩放，`src/client/AnnotatorBody.tsx` 的拾取悬停）时发现四处会在真实使用里变成「偶发的保存失败 / 卡顿」，而单元测试里都看不出来：

1. **整读文件算摘要**。`fileDigest` 先 `readFile` 整份文件再喂给 `createHash`。一份几十 MB 的扫描 PDF 或 Office 转换件要先整个坐进内存，只为算一个 SHA-256。
2. **临时文件名可预测、写入不刷盘、失败不清扫、rename 不重试**。临时名是 `<目标>.tmp-<pid>-<时间戳>`：同一进程同一毫秒内两次写同一份侧车会共用一个临时文件；用 `writeFile` 打开已存在的路径，所以若有人预先在临时路径放了符号链接，写入会跟着走；写完直接 `rename`，没有 `fsync`，崩溃可能留下一份截断的侧车；中途失败（比如 `writeFile` 被拒）临时文件留在磁盘上；Windows 上杀毒/索引器短暂持有目标时 rename 报 `EBUSY`/`EPERM`，直接把一次正常保存变成失败。
3. **评审图没有像素上限**。`reviewScale` 只保证「长边放大到 2400 像素、不超过表面像素的两倍」，没有上限：一张几十兆像素的相机扫描图会被整个栅格化，PNG 也可能超过宿主对附件的接受上限。
4. **拾取悬停每个 pointermove 都做一次全量元素查找**。SVG/HTML 的拾取要遍历指针下的每个元素找最小包围者；鼠标快速划过时一帧内可能来十几个事件，每个都同步查一遍 `getBoundingClientRect`。

## Decision

### 1. 流式摘要（`src/host/store.ts`）

`fileDigest` 改为 `createReadStream` + `for await` 喂 `createHash('sha256')`，内存占用与文件大小无关。摘要值不变（同一算法、同一字节序）。

### 2. 加固的原子替换（`src/host/store.ts`）

新增 `replaceFile(target, content)`，侧车与评审产物都经它写出：

- 临时名 `<目标>.<6 字节随机十六进制>.tmp`，用 `open(temporary, 'wx')` **独占创建**：两个写者永不共用临时文件，预先 planted 的符号链接被 `wx` 拒绝。
- `handle.writeFile(content)` 后 `handle.sync()`：先刷盘再 rename，崩溃不会发布截断的侧车；`finally` 里 `close`。
- `renameWithRetry`：只在 **Windows** 上对 `EACCES`/`EBUSY`/`EPERM` 重试，延迟从 20 ms 起倍增到 200 ms 封顶，最多 8 次（总等待上限约 1 s）；其他平台、其他错误码（如 `EIO`）、没有 `code` 的 Error 一律不重试。重试用 `node:timers/promises` 的 `setTimeout`，测试里可替换成立即返回。
- 任何一步失败都 `rm(temporary, { force: true })` 清掉兄弟文件（清理本身失败不替换原始错误），然后把**原始**失败抛出去。目标路径只可能被 rename 整体替换，读者永远看到旧的或新的完整字节。
- `writeAnnotation` 里两处手写的「写临时 + rename」都换成 `replaceFile`；产物种类与 `sidecarPaths()` 推导的目标路径没有变（§2.2 不动）。

### 3. 评审图像素预算（`src/client/export.ts`）

`reviewScale` 在原有「长边到 `REVIEW_EDGE = 2400`、不超过两倍」之上，再按面积封顶 `MAX_REVIEW_PIXELS = 16_000_000`：`scale = min(readable, sqrt(MAX_REVIEW_PIXELS / area))`。1200 万像素以下的图不受影响；一张 6000×4000 的扫描图会缩到约 16 MP 以内而不是 24 MP 原样栅格化。`AnnotatorBody.exportPng` 用同一个函数。

### 4. 拾取悬停按帧合并（`src/client/AnnotatorBody.tsx`）

拾取悬停的查找最多每动画帧做一次，而且只做**最新**那次位置：`schedulePickLookup` 用 `requestAnimationFrame` 合帧，一帧内后续的 move 只更新待查位置；`clearPickHover` 在换工具、落点成标注、指针离开时取消还没跑的帧。SVG 宿主与 HTML 框架两处都走它。

### 5. 提交重入（与兼容 note 共用）

「保存并提交」的同步重入守卫（`busyRef`）见 [兼容 note](./2026-01-02-dsh-patent-and-0-4-compatibility.md) 第 6 条。

## 验证

- `pnpm run check` 全绿（32 个 spec / 705 tests，`src/**` 每文件四项 100%）。
- `tests/annotation.spec.ts` 新增：3 MiB 随机文件的流式摘要等于 `createHash` 直接算的值；文件不存在时 ENOENT；原子替换的 8 条——成功后无临时兄弟文件；Windows 瞬态错误按 `[20, 40]` ms 重试后成功；持续瞬态错误按 `[20, 40, 80, 160, 200, 200, 200, 200]` ms 放弃、保留旧侧车、清掉兄弟文件；`EIO` 不重试；非 Windows 上 `EPERM` 不算瞬态；无 `code` 的 Error 不重试；rename 失败且 `rm` 也失败时仍报 rename 的错；只读目录（`chmod 0o500`，用后恢复 `0o700`）得到 EACCES 且目录内容不变。平台用 `Object.defineProperty(process, 'platform', …)` 覆盖并在 afterEach 恢复描述符。
- `tests/render-export.spec.ts` 新增两条 `reviewScale`：2400 长边仍成立；超预算表面按面积封顶。
- `tests/annotator-body.spec.tsx`：一帧连发多个 move，帧前 `text.getBoundingClientRect` 调用 0 次、帧后 2 次（拾取 + 引文两处），只查最新位置；换到箭头工具时取消待查帧。
- 真机：同一 Patent 实例上 PNG/SVG/PDF/HTML/DOCX 各 3 条标注「仅保存」与「保存并提交」均落盘、均被会话接受（见兼容 note 的验证一节）。

## Alternatives considered

- **引入 `@deepseek-ai/dsh-atomic-write` 代替自写 `replaceFile`** — 落选，列为待拍板。宿主生态里有现成的原子写包，但它是新增运行时依赖（会进 Host 半边），§8 要求先问；本轮先把自有的那一处写稳，等拍板再换不迟。
- **临时文件放进私有临时目录再跨目录 rename** — 落选。跨文件系统/卷的 rename 不是原子的，而侧车必须与文档同目录（§2.2）；同目录随机后缀 + `wx` 已经解决了共用与符号链接两个问题。
- **对所有错误码都重试 rename** — 落选。`EIO`、`ENOSPC`、`ENOENT` 重试只是把失败推后；只重试「另一个进程短暂持有」这一类有明确语义的错误。
- **非 Windows 平台也重试 `EBUSY`** — 落选。POSIX 上 `rename` 覆盖已存在目标不会被「目标被打开」阻塞，`EBUSY` 另有含义；把重试限定在出问题的平台，少一条测试环境里无法真实触发的分支。
- **评审图按文件大小（字节）封顶而不是像素** — 落选。PNG 字节数取决于内容，压缩前算不出来；像素数在栅格化前就是已知的，能先决定缩放再动手。
- **悬停查找用 `setTimeout(…, 0)` 节流** — 落选。定时器与绘制不对齐，仍可能在一帧里跑两次；`requestAnimationFrame` 天然与帧对齐，而且只保留最新位置就是想要的行为（中间位置没有人会看到）。
- **把悬停查找挪进 Web Worker** — 落选。查找要读 DOM 几何，Worker 碰不到 DOM；先把合帧做了，量到仍有问题再说。

## Consequences

- 换来了：摘要内存与文件大小无关；保存只会因真实错误失败，且失败后不留垃圾、不发布半份文件；大图评审不再无限栅格化；拾取悬停的开销与指针事件频率无关。
- 付出了：`replaceFile` 多了一次 `fsync`（每次保存一次，毫秒级）；Windows 瞬态错误最多多等约 1 s；`reviewScale` 多一个常量与一次开方；`AnnotatorBody` 多了 `pickFrameRef`/`pickLookupRef` 两个 ref 与一个卸载清理 effect。
- 边界：Windows 的瞬态 rename 重试只能在 macOS 上用 `process.platform` 覆盖来测，没有在真实 Windows 上跑过；`MAX_REVIEW_PIXELS` 是经验值，没有用真实视觉模型的分辨率做实验。
