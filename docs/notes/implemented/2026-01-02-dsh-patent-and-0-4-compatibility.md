# Note: 两代 DSH 宿主上的兼容与投递 —— 整键读服务、Blob 上传、按宿主解字节

Status: implemented

同批落地：[PDF 分块裁剪](./2026-01-02-pdf-chunk-trim.md)、[保存链路稳定性](./2026-01-02-save-path-stability.md)、[验证技能跑两代宿主](./2026-01-02-verification-skill-two-host-generations.md)。Office 接入本身见 [2026-12-27-office-annotation.md](./2026-12-27-office-annotation.md)，转换结果的字节读取见 [2026-12-31-office-render-blob-bytes.md](./2026-12-31-office-render-blob-bytes.md)；本 note 不改写那两条。

## Problem

本插件此前只对着上游 DSH 源码树（0.4.x）开发与验证。把它装进已安装的 **DSH Patent 0.2.3-alpha.3**（`~/.local/lib/dsh`，Cordis 4.2.0-alpha.2）走一遍真实链路，暴露出四处不匹配，外加两处与宿主代际无关、却一直被验证盲区盖住的缺陷：

1. **Office 正文整个不可用（P0，仅 Patent）**。`Office 文档转换失败：cannot get property "remote.officeKit" without inject`，正文只剩「重试」。Patent 把转换命名空间注册成点号键 `remote.officeKit`，上游注册成冒号键 `remote:officeKit`；而插件读的是 `ctx.get('remote').officeKit`——对服务代理做属性访问会沿**调用方自己的** fiber 链找注入，兄弟插件提供的东西看不见就抛错。同一条规则也解释了为什么 `ctx.get('remote.officeKit')` 这种整键读取没问题：它走 reflect store，答值或 `undefined`，不抛。
2. **带批注 PDF 从未随消息发出（P0，两代宿主都是）**。会话里持久化的用户消息只有 `[image, text]`，没有 file 部件；消息文本却写着「（已作为本条消息的附件发送）」。真实状态行其实早就说了原因——`带批注 PDF未能随消息发送：cannot get property "remote.fileUploads" without inject`（Patent；上游是 `remote:fileUploads`）——只是验收脚本读的是 `.da-toast`，而警告在 `.da-status` 里。机制与第 1 条同源：shell 的 `fileUpload.upload(sessionId, bytes: Uint8Array, name)` 对字节数组走 `this.ctx.remote.fileUploads.upload(...)`，而 `this.ctx` 是**调用方**的上下文（Cordis 给每个经代理读到的函数返回一个以访问方 ctx 绑定 `this` 的新代理），dsh-annotator 没有 `inject` `remote`，于是被拒。`file` 部件的 `receiptId` 形状本身也是 Patent 控制器的要求（`resolvePromptFileReceipts` 只认 `type:'file'` + `receiptId`，否则整个 prompt 以 `session/attachment-invalid`/`FILE_NOT_STAGED` 拒绝），但在修复上传之前这一条根本走不到。
3. **插件路由在 `<base href="./">` 下失配**。Patent 的 shell 用文档相对基址，以便同一份构建既能在根又能挂在前缀剥离的代理后面；插件浏览器侧却拼的是根绝对 `/dsh-annotator/annotation`。
4. **Office 转换失败只有一种说法**。宿主把所有转换器故障都包成 `document-render/failed`，真正原因在 `details.reason`（队列满、超时、输入/输出过大、无效文档、源文件已变）；插件把它们统统显示成「转换失败」，用户无从判断该重试还是该放弃。
5. **上游 0.4.1-alpha.1 把 `bytes-complete` 正文的内容从 `Uint8Array` 改成了 `Blob`**（`DocumentContent`：`{ kind:'bytes', data: Blob, version, absolutePath }`；Patent 仍是 `Uint8Array<ArrayBuffer>`）。PDF 正文把 `content.data` 直接交给 PDF.js，`Blob.prototype.slice()` 返回的还是 Blob，于是「打开 PDF 失败：Invalid PDF binary data」。这不是 Patent 的问题，方向正好相反：插件当前的类型镜像的是 Patent，落后于上游。
6. **双击重入**。「保存并提交」在工具栏来得及渲染成 disabled 之前可以再触发一次，写出两份侧车、发两条消息。

## Decision

### 1. 服务一律整键读取（`src/client/office-remote.ts`）

- 转换命名空间按两代名字逐个整键查找：`OFFICE_KIT_KEYS = ['remote:officeKit', 'remote.officeKit']`，`lookup(source)` 对每个键 `source.get(key)`，取第一个非 `undefined`。`ctx.inject([...两键], …)` 的就绪回调同样按两键等待。
- 规则写进了模块注释：**不要对服务代理做属性访问去拿兄弟插件的东西；要什么键就整键 `get` 什么。** 本插件不把 `remote` 加进 `inject`——那会让 `remote` 变成硬依赖，而且依赖的是「方法内 `this.ctx` 是调用方上下文」这一实现细节。

### 2. 上传走 Blob，走 shell 自己的流式路由（`src/client/session.ts`）

- `attachFile` 传给 `fileUpload.upload` 的不再是 `Uint8Array`，而是 `new Blob([bytes], { type: 'application/pdf' })`。shell 的 upload 对非字节数组走 `postRaw` → 它自己的 Worker → `POST /api/session/uploadFileBinary?sessionId=…&name=…`（`application/octet-stream`），**全程不碰 `this.ctx`**；字节数组那条路才碰 `remote`。副作用是好的：不再把 PDF 膨胀成 base64 的 JSON 体，上传在 Worker 里做。
- prompt 里的 file 部件保持 `{ type: 'file', receiptId }`，由宿主按会话暂存的回执解析成持久引用。
- **消息文本不再无条件声称附件已发送**。`attachFile` / `attachAnnotatedPdf` 返回「是否真的带上了 file 部件」；`buildAnnotationMessage(…, includeDiagnostics, attached = true)` 在带上时写「（已作为本条消息的附件发送）」，没带上时写「（未随消息附上，请按此路径打开）」。此前这条声明只看「有没有写出 `.annotated.pdf`」，所以上传失败时它就是一句假话——这正是 P0 被验收盖住的原因之一。

### 3. 路由按文档相对（`src/client/host-api.ts`）

- 浏览器侧改用 `ANNOTATION_ROUTE = \`${ROUTE_PREFIX.slice(1)}/annotation\``（去掉开头的斜杠），相对 shell 文档解析；Host 侧仍以绝对路径作路由键。`src/shared/http.ts` 的前缀与守卫头名不变——Host/Client 契约没有动。

### 4. 转换失败按原因说话（`src/client/office-remote.ts`、`src/client/OfficeBody.tsx`、`src/client/locales.ts`）

- `classifyOfficeFailure(error)` 把 `{ code, details.reason, message }` 归成 `unavailable | busy | timeout | too-large | invalid | changed | failed`：`details.reason` 优先（`busy`、`timeout`、`input-too-large`/`output-too-large`、`invalid-document`/`unsupported-format`、`source-changed`），`unavailable` 类代码（`unavailable`、`gateway/invocation-unavailable`、`gateway/service-unavailable`）归为不可用，其余归为泛化失败。
- `OfficeBody.failureState` 按类别渲染：不可用仍是「可见降级 + 重试 + 可切回内置预览」；其余各有一句中英文案（`officeBusy`、`officeTimeout`、`officeTooLarge`、`officeInvalid`、`officeChanged`），宿主没给原因的才回退到 `error.message`。

### 5. 正文字节按宿主代际解析（`src/client/document-bytes.ts`、`src/client/annotator-contract.ts`、`src/client/LazyPdfBody.tsx`）

- `BodyContent.data` 的类型放宽为 `Uint8Array<ArrayBuffer> | Blob`，新增 `BytesContent`（一定是原生字节）。
- `useDocumentBytes(content)`：原生字节当帧透传（用 `ArrayBuffer.isView` 判定，不用 `instanceof`——跨 realm 的 `instanceof` 会把同一份数组判成异类）；`Blob` 经 `FileReader.readAsArrayBuffer` 读一帧再给，读完之前返回 `undefined`（正文照常显示「载入中」），读失败也留在 `undefined`；只认「从当前这个 Blob 读出来的」字节，换了文件不会短暂显示上一份。用 `FileReader` 而不是 `blob.arrayBuffer()`，是因为前者是每个 DOM 都有的唯一字节读取口。
- 解析发生在**主包这一侧**：`LazyPdfBody` 调用 hook 后把 `BytesContent | undefined` 交给分块，分块的 `PdfBodyProps.content` 只收 `BytesContent`——遵守「分块不得与主包共享模块」（AGENTS.md §2.7），分块里不需要知道宿主代际。`AnnotatorBody`（图片/SVG/HTML）同样经 hook 取字节。Office 正文本来就是 `kind:'renderer'`，不受影响。分块本身怎么等，另见 [PDF 打开不走 Suspense 回退](./2026-01-02-pdf-open-without-suspense-fallback.md)（同批落地：`LazyPdfBody` 不再用 `react.lazy`/`Suspense`，改由组件 state 等，两代宿主上打开快约 190 ms）。

### 6. 保存/发送的同步重入守卫（`src/client/pdf/PdfBody.tsx`、`src/client/AnnotatorBody.tsx`）

- `busy` state 之外加一个 `busyRef`，`run` 一进来就查 `busyRef.current`，查完立刻置 true，`finally` 里置 false。按钮的 `disabled` 仍只负责视觉（§9.4）。

## 验证（2027-01-02，两个隔离实例，证据在 `artifacts/verify/`，不进仓）

- **Patent 0.2.3-alpha.3**（`patent-20270102-150739-postfix`，`DSH_TARGET=patent`，同一实例、同一 `lib/index.js`，只换浏览器包做前后对照）：
  - Office P0：修复前包打开 docx → `Office 文档转换失败：cannot get property "remote.officeKit" without inject`，无 `.da-root`；修复后包 → docx 经 officeKit 转换，1 个页槽，`figure.rendered.via === 'officeKit'`。
  - 附件 P0：修复前包发送 PDF → 状态行 `带批注 PDF未能随消息发送：cannot get property "remote.fileUploads" without inject`，`POST /api/session/prompt` 的 `content` 是 `[image, text]`，浏览器没有发出任何上传请求，会话 JSONL 里 `user/message` 同样只有 `[image, text]`；修复后包 → `POST /api/session/uploadFileBinary?sessionId=…&name=….annotated.pdf` 200 → prompt `content` 为 `[file{receiptId}, image, text]` → 会话 `agent/inbox/spliced` 与 `user/message` 持久化为 `[file{attachmentId,name,bytes}, image, text]`，状态行无警告，console 零错误。
- **上游 0.4.1-alpha.1**（`up-attach-20270102`，源码树经 tsx 启动）：修复前包（字节数组上传）发送 docx → 同样 `cannot get property "remote:fileUploads" without inject`，说明这一条不是 Patent 独有；修复前包打开 PDF → `打开 PDF 失败：Invalid PDF binary data…`（第 5 条）；修复后包 → PDF 打开、`uploadFileBinary` 200、prompt 带 file 部件、状态行无警告、console 零错误。
- **最终包的全套真机验收**（`acceptance.py`：PNG/SVG/PDF/HTML/DOCX 各 3 条标注 → 保存 → 发送 → 线路证据 → 会话持久化 → console；同一份驱动）：Patent 69/69、上游 69/69。
- `pnpm run check` 全绿：32 个 spec 文件 / 705 tests，`src/**` 每文件四项覆盖率 100%；`pnpm run build` 通过。
- 新增/更新测试：`tests/office-remote.spec.ts`（两键查找、整键读取不抛、按 `details.reason` 分类）、`tests/office-body.spec.tsx`（各类失败的文案）、`tests/session.spec.ts`（上传桩与真身同形——收到 `Uint8Array` 就抛 `without inject`；file 部件形状；没带上附件时文本写「未随消息附上」且不含「已作为…发送」）、`tests/document-seat.spec.ts`（同形上传桩）、`tests/document-bytes.spec.tsx`（透传 / 无内容 / Blob 一帧后 / 换 Blob 不串 / 读失败 / 卸载后不再 set）、`tests/lazy-pdf-body.spec.tsx`（分块收到的永远是原生字节）、`tests/annotator-body.spec.tsx`（Blob 送来的 SVG 照常内联）、`tests/pdf-body.spec.tsx` / `tests/annotator-body.spec.tsx`（同一 act 内两次提交只写一次）、`tests/host-api.spec.ts`（相对路由）。
- 验收脚本 `acceptance.py` 补了按线路证据的断言（见 [验证技能 note](./2026-01-02-verification-skill-two-host-generations.md)）：`uploadFileBinary` 200、prompt 的 file 部件带 `receiptId`、状态行无警告、非分页格式不带 file 部件也不声称附件。

## Alternatives considered

- **把 `remote` 加进插件的 `inject`，让 `this.ctx.remote` 可达** — 落选。它依赖「服务方法里的 `this.ctx` 是调用方上下文」这一 Cordis 实现细节，换一代宿主可能失效；还把 `remote` 变成硬依赖，违背 §2.6 对可选能力的处理方式。Blob 走 shell 自己的流式路由，用的是服务公开的契约（`Blob | Uint8Array | ReadableStream`）。
- **给 `officeKit` 也加 `inject`，或同时注入点号与冒号两个键** — 落选。`remote.officeKit` 不是本插件能声明的键（Patent 的 Cordis 以点号注册服务键），而且注入会把「没有转换器」从可见降级变成挂载失败；整键 `get` 在两代都答值或 `undefined`。
- **分块里各自做一次 Blob 解析** — 落选。分块不能 import 主包模块（§2.7），要么复制一份逻辑，要么把解析留在主包边界。后者让分块的 `content` 类型就是「原生字节」，宿主代际在边界处终结。
- **直接把 `BodyContent.data` 改成 `Blob` 只跟上游** — 落选。Patent 给的是 `Uint8Array`，而本 note 的起因就是 Patent；两者都收，在 hook 里归一。
- **用 `blob.arrayBuffer()`** — 落选。真实浏览器都有，但 jsdom 26 的 `Blob` 没有，测试环境就得为它开洞；`FileReader` 两边都在。
- **上传失败时让整次发送失败（而不是带警告发出）** — 落选。文本、每页位图与侧车路径对智能体仍然有用；此前已有的「带警告发出」策略不变，改的是文本不再撒谎。
- **验收脚本只断言会话里出现 `file` 部件** — 落选。会话 JSONL 是 zstd 压缩的宿主私有格式，拿它当验收断言会把脚本绑死在一代宿主的存储布局上；线路上的 `uploadFileBinary` 状态与 prompt 部件是两代宿主都稳定的东西，会话持久化只作为本次人工核对的证据。

## Consequences

- 换来了：Office 标注在 Patent 上从「不可用」到可用；带批注 PDF 在两代宿主上第一次真正随消息发出（此前只在消息里说发了）；PDF/图片/SVG 在上游 0.4.1 重新能打开；转换失败能说清原因；双击不再写两份。
- 付出了：`BodyContent.data` 的类型变宽，正文不能再直接 `content.data` 当字节用，必须经 `useDocumentBytes`；Blob 宿主上正文多一帧才拿到字节；上传多了一个 Worker 与一次二进制 POST（比原先的 base64 JSON 更省）。
- 留下的边界：`officeKit` 的整键名单是手写的两代名字，再出一代新名字要补一项；`session.ts` 仍假定 `fileUpload.upload` 对 Blob 走无上下文的路由——这是 shell 当前的实现，若将来改了，错误会以状态行警告的形式出现而不是静默，验收脚本的 `*_pdf_uploaded` 会变红。
- 诚实声明：本轮没有改 Host/Client 契约（路由前缀、守卫头、侧车名、`BODY_ID` 均未动），没有新增运行时依赖，没有放宽任何门禁。
