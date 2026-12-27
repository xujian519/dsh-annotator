# Note: 右侧栏标注体验 P2 —— 元素点选、文字引文与已发送/已解决闭环

Status: implemented

设计：[2026-12-27-annotation-ux-redesign.md](../proposed/2026-12-27-annotation-ux-redesign.md)。P1（界面层）见 [2026-12-27-annotation-ux-p1.md](./2026-12-27-annotation-ux-p1.md)。本 note 记录 P2：侧车 v1 内的加性可选字段、HTML/SVG 点选元素、HTML 选文字引文、intent/status 与重发闭环、合成图编号徽标与 store 校验。

## Problem

P1 把工具栏、画布内联气泡与托盘做好了，但定位与闭合两件事还缺：

1. **只能画形状碰运气**：HTML/SVG 上要点一个元素或改一段文字，用户得画一个恰好盖住它的框；没有「直接点」「直接选」两个入口。
2. **发出去就结束**：侧车没有类型（修改/建议/疑问）、稳定编号与状态（未发送/已发送/已解决）；二轮复核无法在原图上勾销，也无法「重新发送未解决的条目」；重新打开后编号还可能重排。
3. **合成图没有编号**：消息里写「②」，但 `.annotated.png` 上看不到 ②，且非文字标注的长说明仍被画在图面上，与 P1 之后的画布行为不一致。

## Decision

### 1. 数据模型：v1 内的加性可选字段

`src/shared/annotation.ts`：

- `AnnotationMark` 新增 `no?: number`、`intent?: MarkIntent`、`status?: MarkStatus`、`sentAt?: string`；`MarkAnchor` 新增 `quote?: string`、`rects?: FigureBox[]`。
- 默认值读取统一走 `markIntent/markStatus/markNumber`：缺省 intent=`fix`、status=`open`、no=原数组下标+1；`normalizeMarks()` 给旧文档补齐这三种默认值（不改 `version`，仍是 v1；v2/Sati 桥接仍经同一份 v1 校验读取，新字段原样通过）。
- 发送时把非 resolved 标注置为 `sent` 并写 `sentAt`；**resolved 标注留在侧车里，但不进入消息、合成图、review 页图与带批注 PDF**：`describeMarks/describeMarkList`、`composeReviewSvg`、`PdfBody.activePages` 均过滤 resolved；`markNumber` 用稳定 `no`，过滤后编号不重排。
- 新增 `MARK_INTENTS` / `MARK_STATUSES`、`describeIntent()`（zh：修改/建议/疑问，en：fix/suggest/question）；消息标题变为 `① [修改] …`。

### 2. 校验与写入面（`src/host/store.ts`）

- `readAnchor` 校验并截断 `quote`（≤400 字）与 `rects`（1–16 个四数 box）；`readMark` 用 `readPositiveInteger` 校验 `no`，枚举校验 `intent`/`status`，`sentAt` 必须是字符串；错误字段被 `readAnnotationDocument()` 拒绝（负控制测试覆盖逐项坏值）。
- 写入面不变：仍只有侧车两个文件（+ PDF 的 annotated 副本）；HTML 仍不产出 review 产物；路由/守卫/版本号不变。

### 3. 点选元素（HTML 与 SVG）

- 工具栏按媒体类型提供工具：`pick`（点选元素）只出现在 SVG/HTML；`quote`（选文字）只出现在 HTML；新增快捷键 `G` / `Q`；切换媒体类型时不可用工具自动回落到箭头。tiny 档核心工具：SVG=`select/pick/arrow/rect`，HTML=`select/pick/quote/arrow/rect`。
- `src/client/element-pick.ts` 的 `svgAnchorAt()` 复用 `anchorAtPoint()`，以图面宿主为原点、按宿主实际显示尺寸把 client 坐标换算到图面坐标；SVG 宿主 div 在 pick 模式下监听 `pointermove/pointerleave/click`，悬停显示 `.da-pick-hover` 高亮框与锚点短名，点击生成 `kind: 'rect'` + `anchor` 的标注并把说明气泡定位到该元素。
- HTML 点选在 iframe 的 `contentDocument` 上监听 `mousemove/click/mouseleave`（父页同源读取，不注入脚本），用 `anchorInDocument()` 以元素包围盒命中并高亮；iframe 仅在 pick/quote 模式下 `pointer-events: auto`，其余模式仍由画布 overlay 接管。
- 点选生成的标注沿用既有 `rect` 几何（`points` 为包围盒两角），托盘/气泡类型名显示「元素 / 引文」（`kindElement` / `kindQuote`），不再显示「框选」。

### 4. 选文字引文（仅 HTML）

- `src/client/html-dom.ts` 新增 `quoteAnchorInDocument()`：读取框架文档原生 `Selection` 的 Range，规范空白并截断引文（200 字）、收集非零宽高的逐行 `getClientRects()`（最多 12 个），以 `commonAncestorContainer` 向上找最近的块级元素（`p/li/h1-h3/td/th/div/section/article/body`，找不到回落 body）生成 `selector`/`bbox`/`tag`/`id`；随后 `removeAllRanges()` 清掉原生选区，由画布绘制自己的高亮。
- 生成的标注 `kind: 'rect'`、`points` 为各行矩形外接盒两角，`anchor` 带 `quote` 与 `rects`；`Canvas` 对带 `quote` 的标注逐行画淡底色 + 下划线 + 不可见点击层（选中/悬停虚框包住外接盒），不再画外接矩形轮廓。
- 沙箱约束不变：`sandbox="allow-same-origin"`、无 `allow-scripts`、CSP 不动。

### 5. 类型、状态与托盘闭环

- 内联气泡头部新增三档分段（修改 / 建议 / 疑问，默认修改，`aria-pressed`），编号取稳定 `mark.no`。
- 托盘：
  - 头部计数只算未解决（open + sent）标注；卡片带 intent 标签与状态标签（已发送 / 已解决，tiny 档只留图标）。
  - 已发送卡片提供「标记为已解决」；已解决卡片收进可折叠的 `已解决 (n)` 分组，展开后可「取消已解决」（回到 `sent`）或删除；画布上 resolved 标注以 0.35 透明度绘制。
  - 页脚主按钮：存在未发送的 open 标注时显示 `发送 n 条到会话`，全部未解决标注均已发送时显示 `重新发送 n 条`；无未解决标注时按钮 `disabled`，`run(true)` 里仍有 `activeMarks.length === 0` 的守卫兜底（§9.4）。
  - 复制消息同样过滤 resolved，使用稳定编号。
- 发送成功后单面正文直接用发送后的标注状态（sent）重渲染；`PdfBody` 维护文档级 `nextNoRef`（从加载文档的最高 `no` 续号）并通过 `nextMarkNo` 传给每页正文，发送后 `setMarks(outgoing)` + 递增 `revision` 让当前页正文按新 key 重挂载以显示「已发送」。

### 6. PDF 分块

- `PdfBody` 不改懒加载边界：仍只 `import type` 共享类型，本地实现 `normalizeDocumentMarks()`（跨页统一补齐 `no`/`intent`/`status` 并返回下一个可用编号）与 `activePages()`（只保留未解决标注的页）。
- 仅保存：侧车持久化全部标注（含 resolved 与状态），带批注 PDF 只绘制未解决标注。
- 发送：未解决标注写 `status: 'sent'` 与同一时间戳 `sentAt`，resolved 原样保留；发送的消息、页图、带批注 PDF 只含未解决页；`documentScope` 计数也只算未解决标注。

### 7. 合成图（review 图）

- `markSvg()` 给每条可见标注画与颜色一致的编号圆徽标（与画布/托盘共用 `badgeCenter` 与 `BADGE_RADIUS`），数字取 `markNumber()`；`composeReviewSvg()` 先过滤 resolved。
- P1 遗留的不一致在 P2 收口：只有 `kind === 'text'` 的标注把说明文字画进 review 图，笔画/框选/点选/引文的说明只留在消息与托盘（README 与 P1 note 中「留到 P2」已落实）。

### 8. 样式与文案

- `styles.ts` 增加：覆盖层在 pick/quote 下 `pointer-events: none`、HTML 框架仅在 pick/quote 下接收指针、intent 分段与标签配色、状态胶囊、resolved 分组/卡片/删除线、tiny 下状态文字隐藏；全部仍用 `--dsw-alias-*` + fallback，选择器保持 `.da-*`。
- `locales.ts` 增补中英对应键：`toolPick/toolQuote/intentType/intentFix/intentSuggest/intentQuestion/statusSent/statusResolved/resolveAction/unresolveAction/resendCount/kindElement/kindQuote`。

### 验证

- 门禁：`pnpm run check` 全绿（typecheck + lint + 覆盖率，24 个 spec 文件 / 432 tests，`src/**` 每文件四项 100%）；`pnpm run build` 通过（`lib/client.js` 约 174.1 kB，`lib/client.pdf.js` 约 7.92 MB，无共享分块/同步 require 回归）。
- 新增/更新测试：`tests/element-pick.spec.ts`（坐标换算与空宿主/零尺寸分支）；`tests/html-dom.spec.ts` 引文锚点（空窗口/无选区/折叠/空引文/零矩形/12 上限/200 字上限/Element 与 Text 容器/body 回落/无 body）；`tests/annotation.spec.ts` 加性字段正反校验、intent/引文文案、resolved 过滤与稳定编号；`tests/canvas.spec.tsx` 引文逐行高亮/点击层/回落盒/resolved 减淡/pick 悬停标签夹取；`tests/annotator-body.spec.tsx` 点击元素（SVG/HTML）、选文字（真实选择桩 + 清除）、intent 切换、resolve/unresolve、重发文案、发送过滤 resolved、全 resolved 不发送、SVG/HTML 越界点击忽略、媒体类型切换回落工具、`nextMarkNo` 续号；`tests/pdf-body.spec.tsx` 跨页归一化/续号、仅保存与发送的 resolved 过滤、发送后重挂载与全 resolved 守卫；`tests/render-export.spec.ts` 徽标编号用 `no`、跳过 resolved、笔画说明不上图。
- 负控制（store 校验）：`tests/annotation.spec.ts` 逐项断言坏 `quote`（非串）、坏 `rects`（非数组/空/超过 16/非四数 box）、坏 `no`（0/负/小数/字符串）、坏 `intent`/`status`（未知值/非串）、坏 `sentAt`（非串）都被 `readAnnotationDocument()` 抛错拒绝；合法新字段与超长截断保留。

### 真机走查（2026-12-27，隔离 DSH_HOME `/tmp/dsh-p1-e2e`，不进仓）

重建 `lib/` 后重启隔离的 `dsh --profile p1 --no-open --port 3099`（profile link 指向本 worktree），Chrome/Playwright 通过带 token 的启动 URL 驱动真实右栏：

- **HTML 点选元素**：打开无侧车的 `p2-report.html` → 标注 → 点选元素；iframe `data-tool="pick"`，悬停 `#lead` 出现 `.da-pick-hover`（`元素文字「本季度产线合格率提升至 98.2%，客户返修率回落至 1.4%。」`），点击后气泡类型为「元素」、锚点带头像短名；保存侧车出现 `no:1, intent:"fix", status:"open"`，`anchor` 含 `tag:"p", id:"lead", text, selector:"#lead", bbox`。
- **HTML 选文字**：切「选文字」后 iframe 直接接收指针，真实拖选段落文字 → 鼠标抬起后选区被清空（`getSelection()` 为空），第 2 条标注 `kind:"rect"`，气泡显示 `引文「议在下一版本发布前补齐三项回归测试。」`；切「建议」、输入说明、保存后侧车为 `no:2, intent:"suggest", status:"open"`，`anchor.quote` 与 `anchor.rects`（逐行矩形）落盘，`selector:"body > p:nth-of-type(2)"`。重新打开显示卡片 `1 Fix Element → …`、`2 Suggest Quote → 引文「…」`。
- **HTML 发送/重发/解决闭环**：点「Send 2 to chat」→ 两条状态变 `sent`/`sentAt`，卡片出现 `Sent`，主按钮变「Resend 2」，真实会话收到结构化消息（`② [建议] 矩形 … → 引文「…」`，模型开始读取标注文件）；把引文标记为已解决 → 卡片移入 `Resolved (1)`，仅保存后侧车为 `mark 1 sent / mark 2 resolved`；复制/消息过滤 resolved 与稳定编号由单测覆盖。
- **SVG 点选**：打开 `p2-fig.svg` → 点选工具悬停节点出现 `元素标题「36」` 高亮；点击生成 `kind:"rect"` 标注，气泡类型「元素」；保存侧车 `no:1, fix, open`、`anchor {tag:"g", title:"36", text:"36", bbox}`，同时产出 `.annotated.png`（带编号徽标）。
- **PDF 发送/解决闭环**：打开 `spec.pdf` 第 2 页，加载时旧侧车缺省的 `no/intent/status` 被归一化为 `1/fix/open`；点「Save and send to agent」→ 状态条报告已提交，侧车 `status:"sent"` + `sentAt`，当前页正文重挂载后卡片出现 `Sent` 与 resolve 钮（隔离 profile 缺 `remote:fileUploads` 注入，附带「带批注 PDF 未随消息发送」警告，消息仍送达，属测试实例配置而非插件回归）；点 resolve 进入 `Resolved (1)`，展开可见 `Resolved` 卡片与 Reopen；仅保存后侧车为 `status:"resolved"`（保留 `sentAt`），PyMuPDF 读回 `.annotated.pdf` 三页原生注释数为 `[0,0,0]`（resolved 未进入带批注 PDF）；Reopen 回到 open 区的 `Sent` 卡片；全部 resolved 时再点发送被守卫忽略、不产生新状态。
- **自动化注记**：无脚本沙箱 iframe 在 headless Chromium 里不会 ACK CDP 的 `Input.dispatchMouseEvent` 移动事件（页面不卡、选区与 `mouseup` 正常送达）；真机脚本改为不等待该次 move 的 ACK 后继续验证。Playwright 在无脚本框架里注入查询脚本会被 Chrome 记录为 sandbox blocked 消息，本轮走查过滤这类自动化噪声后应用 console/pageerror 为零。

## Alternatives considered

- **为点选/引文新增 `MarkKind`（如 `element` / `quote`）或升侧车版本**：会破坏既有读取方（含 Sati v1/v2 互通与 PDF 写入器按 kind 分派）；继续用 `rect` + 加性 `anchor` 字段，旧读取方只看到一个矩形，新读取方按 `anchor.quote`/`anchor.selector` 精确定位。
- **引文只存整段文字不存逐行矩形**：画布无法画出跨行高亮与下划线，只能画一个外接大框盖住整段；存 `rects`（上限 12 个）让画布与消息语义一致，缺省时仍可回落到 `points` 外接盒。
- **resolved 标注从侧车删除**：删除后无法「取消已解决」也无法追溯二轮复核历史；改为保留并标记 `resolved`，只在发送内容（消息/合成图/带批注 PDF）中过滤，同时维护稳定的 `no`。
- **在 HTML 框架里加 `allow-scripts` 换成脚本选择/高亮**：违反 §2.10 的安全边界（等于把任意 HTML 提升到应用源执行）；改为父页同源读取 `contentDocument` 的布局框与 Selection，沙箱与 CSP 一字不动。
- **把 pick/quote 的锚点字段做成必填或单独侧车**：旧侧车没有这些字段，必填会迫使升版本与迁移；可选字段 + 读时默认值保持兼容。
- **PDF 分块直接 import 主包的 `normalizeMarks` / `markStatus`**：会打破「懒加载分块不得与主包共享模块」的构建红线；在分块内保留极小的本地归一化/过滤函数，仅 `import type` 共享类型。
- **发送后不重挂载 PDF 当前页正文，只在父层改状态**：`AnnotatorBody` 只从 `draft` 初始化一次 marks，不同步外部 props 变更；用 `key` 加入 `revision` 重挂载换取「已发送」立即可见，代价是当前页的工具选择会回到箭头（可接受的小副作用）。
- **把 pick 悬停提示做成 `标签 “文字” · 选择器末段`**：当前实现复用统一的 `anchorHeadline()`（取最具体的第一项锚点事实，通常就是元素文字/标题），足够定位且与托盘/消息一致；选择器末段提示与诊断信息留待后续按反馈再加。

## Consequences

换来的：HTML/SVG 从「画框盖住」变成「点元素 / 选文字」；每条标注有稳定编号、三档意图与已发送/已解决状态；发送后可在原图上继续复核、勾销与重发，resolved 不再污染消息、合成图与带批注 PDF；旧侧车无迁移自动补齐默认值；合成图徽标与画布/托盘/消息同号；store 对新增字段做完整边界校验；懒加载分块与 HTML 沙箱约束保持原样。

要认的：

1. **侧车多了可选字段**（§8 的格式变更，按提案已拍板）：旧读取方忽略未知字段；本插件回存时会把默认值 `no/intent/status` 写实，v2 桥接独有的字段丢弃规则不变。
2. **resolved 标注仍占侧车体积**：长期只增不减，需要用户手动删除；换取可取消解决与历史追溯。
3. **PDF 发送后当前页正文重挂载**会重置该页的工具选择到箭头（选中态与说明已落盘后重挂载）；翻页/草稿状态仍由 `PdfBody` 持有。
4. **引用锚点的元素文字/标题优先级高于选择器**：悬停与卡片短名给的是最具体事实，完整 `selector` 仍在锚点明细行与消息的「- 锚定：」行里；极长引文在卡片里会省略显示。
5. **真机验证未打开 Electron 桌面壳**：与 P1 相同，验证在真实 DSH web host（同客户端/宿主代码）完成；隔离实例缺 fileUploads 注入导致的警告只影响带批注 PDF 附件那一步，插件侧行为由单测与真实侧车状态覆盖。
6. **P3 候选仍未做**：Markdown/Office 接入、PDF 文本层锚定、选择器诊断（class/样式/层级）。
