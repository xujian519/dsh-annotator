# Note: Office 文档标注 —— 经宿主 officeKit 转 PDF 复用整条 PDF 管线

Status: implemented

设计来源：[2026-09-28-office-and-text-annotation.md](../proposed/2026-09-28-office-and-text-annotation.md)（Office 部分）与 [2026-12-27-annotation-ux-redesign.md](../proposed/2026-12-27-annotation-ux-redesign.md) 的 P3 候选；同批落地了 [PDF 文本层锚定](./2026-12-27-pdf-text-layer-anchor.md)。Markdown 接入未在本轮实施。

## Problem

Office 文档（doc/docx/ppt/pptx）此前只能由 DSH 内置 Office 预览打开，本插件无法在其上标注；内置预览实际也是把源文件经宿主转换成 PDF 再显示，所以坐标天然属于派生渲染，而不是源文件。需要：

1. 接管 doc/docx/ppt/pptx 的默认预览，把转换后的 PDF 交给现有整份 PDF 标注/保存/投递管线；
2. 把「源文件哈希」与「渲染事实」（转换器世代、转换后 PDF 哈希、缺字体）分别记下来，源变了或渲染变了能分别告警；
3. 宿主转换命名空间不是每个装配都有；缺失时必须可见降级，而不是挂半个插件或空白页；
4. xls/xlsx 不接管（内置表格引擎能读能算，转 PDF 会倒退）；xls/xlsx 仍打开内置预览。

> 与 2026-09-28 提案的差异：当前 DSH 的转换远程命名空间已从 `remote.officeToPdf` 演进为 `remote:officeKit`（方法 `render(sessionId, path, priority, signal)`，返回 `{ data, version, missingFonts, generation, absolutePath }`），本实现按当前接口落地；`via` 记为 `'officeKit'`。

## Decision

### 1. 预览注册与转换体

- `src/client/index.tsx` 新增 `OFFICE_BODY_ID = 'dsh-annotator/office'`：`documentPreviews.register({ extensions: ['doc','docx','ppt','pptx'], binaryExtensions: 同, priority: 'extension', loading: 'renderer', title: officeTitle })`，并注册 keyed document slot 组件 `OfficeAnnotatorBody`（`src/client/OfficeBody.tsx`）。
- `loading: 'renderer'` 下，DSH 所有者把 `content = { kind:'renderer', revision, loaded(version), failed(), reload() }` 交给正文；`OfficeAnnotatorBody`：
  - 从 `resourceAddress` 用 `parseFileAddress()` 取 `path` 与（若有的）sessionId，缺省 sessionId 用槽注入的当前会话；
  - 调用注入的 `renderOffice(sessionId, path, signal)`；
  - 成功：把返回字节复制成 `Uint8Array`、用 WebCrypto 计算转换后 PDF 的 SHA-256，组装 `RenderedFigureFacts { via:'officeKit', generation, sha256, missingFonts }`，调 `request.loaded(result.value.version)`，渲染 `LazyPdfBody`（转 PDF 分块）并把字节作为 `content.kind:'bytes'`、`rendered`、`missingFonts` 传下去；
  - 失败/异常/非法地址：设置失败态并调 `request.failed()`；渲染 `role="alert"` 错误文字与「重试」按钮（调 `request.reload()`）；`code === 'unavailable'` 单独显示「Office 转换服务不可用…可切回内置预览」；
  - 所有异步结果在组件卸载或 revision 变化后丢弃（`live` 标志 + `AbortController`）。
- 转换回调 `src/client/office-remote.ts` 的 `createOfficeRender(ctx)`：
  - 先尝试 `ctx.get('remote:officeKit')`，再回落到 `ctx.get('remote')?.officeKit`；同时用 `ctx.inject(['remote','remote:officeKit'], …)` 等命名空间就绪后更新；
  - 调用时若仍没有命名空间返回 `{ ok:false, error:{ code:'unavailable' } }`；`render()` 抛出的 Error/非 Error 统一转成 `{ ok:false, error:{ code:'failed', message } }`；
  - 命名空间**不进**模块级硬 `inject`：缺少它时插件照常挂载，Office 正文显示可见降级态；这与 AGENTS.md §2.6 原「没有例外」不同，已同步修订 §2.6 补充该能力型可选依赖的边界。

### 2. 源文件与渲染事实

- `src/shared/figure-kind.ts` 把 `doc/docx/ppt/pptx` 纳入 `FIGURE_EXTENSIONS`，导出 `OFFICE_EXTENSIONS` / `isOfficePath()` 并映射四种 Office MIME；`xls/xlsx` 不在其中。
- 侧车的 `figure.path/mediaType/sha256` 仍是**源 Office 文件**（宿主路由按源路径计算 sha256 与读取侧车，侧车名 `<名>.docx.annot.json`）；`pageCount` 来自转换后的 PDF。
- `AnnotatedFigure.rendered?: RenderedFigureFacts`（v1 内加性可选字段）：`via:'officeKit'`、`generation`、转换后 PDF 的 `sha256`、`missingFonts`（最多 32 项）。`store.ts` 的 `readRendered()` 做边界校验与截断，`PagedFigureFacts`/`buildPagedDocument()`/`PdfBody.collect()` 原样持久化。
- 产物：`<名>.docx.annotated.pdf`（`reviewFileExtension()` 把 Office 后缀也归为 `.pdf`），由 pdf-lib 在转换后的 PDF 上写原生注释对象，随消息作为附件发送；宿主路由的 `reviewImage`/`annotatedPdf` 选择由 `host-api.saveAnnotation` 按 `figure.pageCount !== undefined` 判断（真机走查发现的缺陷：此前按 `mediaType === 'application/pdf'` 判断，Office 被误发成 `reviewImage` 而遭宿主 400 拒绝，已修并补测试）。
- `PdfBody` 新增 `rendered`/`missingFonts` props：
  - 加载已保存侧车时，若旧 `figure.rendered` 与当前 props 的 `generation` 或 `sha256` 不同，显示 `officeRenderedStale` 警告（源文件变化仍走原有 `stale` 判断，两者独立）；
  - `missingFonts` 非空时在文档工具栏下显示缺字体提示。
- 消息（`src/client/session.ts`）：`figure.rendered.via === 'officeKit'` 时标题改为 `【Office 标注】`/`[Office annotations]`，结尾纪律改为「修改 Office 源文件；带批注 PDF 是转换后的渲染副本，可能缺字体或断行不一致，只用于定位核对」。`src/host/guidance.ts` 新增第 10 条说明 `figure.rendered` 与源文件纪律；第 9 条说明文本层引文锚。

### 3. 真机验证（2026-12-27，隔离 `/tmp/dsh-p1-e2e`，不进仓）

- 以真实 `lib/` + 真宿主启动隔离 `dsh --profile p1 --no-open --port 3099`，新建 `p3-report.docx`（标题 + 两段英文 + 2×2 表格）与 `p3-spec.pdf`（3 页文本 PDF）。
- **Office**：打开 `p3-report.docx`，宿主 officeKit 转换成功（1 页、102% 显示），查看器下拉显示「Office annotations」；切标注、画框覆盖标题与首段，气泡显示 `Box | 引文「P3 Office Annotation Sample This paragraph carries the valve sleeve 34 label and a release note for review.」`；仅保存后：
  - 磁盘出现 `p3-report.docx.annot.json`：`figure.mediaType` 为 docx MIME、`pageCount:1`、`rendered:{via:"officeKit", generation:"3b1364d9…", sha256:"cd88ef…", missingFonts:[]}`，mark 为 `page:1`、`anchor:{kind:"text", quote, rects:[两行文字框]}`；
  - 磁盘出现 `p3-report.docx.annotated.pdf`，PyMuPDF 读回 1 页 1 个原生注释；
  - 重新打开文档 mark 正常读回且无 stale 警告；把侧车 `figure.rendered.generation` 改成别的值后重新打开，出现渲染已变化告警（随后还原侧车）；全程 console 零错误。
- **PDF 文本层**：打开 `p3-spec.pdf` 第 1 页画框覆盖 `valve sleeve 34`，气泡显示 `Box | 引文「valve sleeve 34」`，保存侧车 mark 带 `anchor:{kind:"text", bbox:[260,229.948,96.488,12.95], quote:"valve sleeve 34", rects:[…]}`；画布上用户画的框仍可见（未被引文高亮替换）。

### 验证

- `pnpm run check` 全绿：27 个 spec 文件 / 469 tests，`src/**` 每文件四项覆盖率 100%；`pnpm run build` 通过（`lib/client.js` 约 183.6 kB，`lib/client.pdf.js` 约 7.93 MB，分块规则无回归）。
- 新增测试：`tests/pdf-text-layer.spec.ts`、`tests/office-remote.spec.ts`、`tests/office-body.spec.tsx`；更新 `pdf-runtime.spec.ts`（文本层读取/失败清理）、`pdf-body.spec.tsx`（`pageAnchor`、文本提取失败回落、`rendered` 持久化/渲染 stale/缺字体提示）、`canvas.spec.tsx`（`anchorForMark`、文本锚不替换形状）、`annotator-body.spec.tsx`（页面锚与形状标签）、`annotation.spec.ts`（`anchor.kind` 与 `rendered` 正反校验/截断）、`address.spec.ts`（Office 后缀/MIME/侧车名）、`host-api.spec.ts`（Office 按 annotatedPdf 发送）、`routes.spec.ts`（docx 侧车与 rendered 往返）、`document-seat.spec.ts`、`session.spec.ts`（Office 消息头与结尾）、`plugin-client.spec.tsx`（Office 注册、转换注入、locale 回落）。

## Alternatives considered

- **把 `remote:officeKit` 列为模块级硬依赖（缺了就不挂插件，遵守 §2.6 原教旨）**：多数正式 web 装配都有该命名空间，但插件也服务于更窄的组合；Office 只是其中一种文档预览能力，缺它时整包失效代价过高。改为能力型可选依赖 + 可见降级（重试 + 切回内置预览），并把边界写进 AGENTS §2.6。
- **像内置 Office 预览一样在客户端复刻 `OfficePreviewCache`（generation/stat 校验、并发合并、缓存）**：能省重复转换，但实现面与分支数很大；当前正文组件在 tab 生命周期内持有结果，切换 tab 回来自动复用 React state 保留的已渲染 PDF，卸载后重开会重新调用宿主（宿主有内容寻址缓存）。优先简单正确，缓存留给真实性能反馈。
- **直接用内置 Office 的 key 去 shadow PDF 子槽**：依赖未导出的内部 id 与私有 props 形状（旧提案已论证）；坚持注册公开的 `documentPreviews` 与 keyed document slot。
- **xls/xlsx 一并接管**：会把可读可算的内置表格预览换成 PDF 渲染；不接管。
- **把转换后的 PDF 也另存一份 `<名>.docx.annotated.pdf` 之外的源副本，或改写 docx 原生批注**：源文件一律不改写（写入面仍只有侧车）；原生 Word 批注缺少可靠文本区间映射，留待后续候选。
- **把缺字体/转换失败只写 console**：缺字体会让用户误判位置，转换失败会变空白页；必须转为可见的工具栏状态/警告与重试按钮。

## Consequences

- doc/docx/ppt/pptx 进入「打开 → 标注 → 保存 → 发会话」链路，坐标/消息/原生注释对象与 PDF 家族一致，并额外带 `figure.rendered` 渲染事实与 PDF 文本层引文锚。
- 依赖宿主 `remote:officeKit`：转换不可用时只显示清晰提示与重试（查看器下拉仍可切回内置预览），插件其余格式不受影响；已同步在 AGENTS.md §2.6 记录该可选能力边界。
- Office 文档在源文件被改写后 `figure.sha256` 告警，转换器/字体环境换代后 `figure.rendered` 的 generation/sha256 告警；两条告警独立。
- 缺字体只在工具栏提示，不自动装字体；转换后的断行/字体仍可能与 Word 不一致，消息结尾已明确要求改源文件。
- xls/xlsx 不在覆盖范围；Office 转换每次新开 tab 需要宿主转换（热缓存可省时）；源文件被外部改写后需按原流程重新打开/保存。
- 本轮未实施 Markdown 接入与元素诊断信息（仍为 P3 待拍板候选）。
