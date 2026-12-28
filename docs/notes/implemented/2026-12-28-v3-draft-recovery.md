# Note: 草稿跨刷新恢复（PR-5）

Status: implemented

## Problem
用户画完标注还没来得及保存/发送，刷新页面或标签页被 DSH 重挂载，未发送的标注就丢了。草稿需要以「文档」为单位保存（PDF/Office 多页文档必须整份恢复，不能只恢复当前页），并且只能回到它当初画在的那份文件字节上——文件被替换后旧草稿不能套到新内容上。同时草稿不能成为新的写入产物：项目约定唯一的写入面是侧车文件，浏览器本地存储失败也不能阻塞标注本身。

## Decision
- 新增纯函数模块 `src/client/draft-storage.ts`：键 `dsh-annotator:draft:v1:<文档路径>`（宿主返回的规范 `figure.path`，而非 `dsh-resource://file/session/<临时 session-id>/…` 形式的 `resourceAddress`——真实 DSH 刷新会换 session id，用地址会导致草稿永远读不到）；值 `{ v: 1, sha256, marks, summary, page?, savedAt }`。`parseDraft` 在回读时逐项校验记录版本、sha、marks 的形状与字段取值域、anchor 结构与 `bend` 的三点约束，最后经 `normalizeMarks` 归一化；畸形/旧格式直接丢弃。
- `readDraft(path, figure.sha256, storage)` 返回 `none | match | stale | invalid | unavailable`。`match` 仅当 `sha256 === figure.sha256`；`stale`/`invalid` 移除记录并提示（stale 提示「文件已更新，旧草稿作废」）；有侧车时以侧车为 baseline，但若同路径存在匹配草稿则在其上恢复未保存编辑（2026-12-29 评审修复，见 [评审修复 note](2026-12-29-adversarial-review-fixes.md)）；保存或发送成功后记录新的 baseline 并清草稿；编辑回到 baseline 也清草稿。
- 写入 120 ms debounce；`localStorage` 缺失或抛错时 `writeDraft` 返回 false，界面提示一次「此浏览器不允许本地存储，无法保存草稿」且继续标注。
- 文档级归属：单面文档的草稿逻辑在 `AnnotatorBody.tsx`；PDF/Office 分页文档在 `pdf/PdfBody.tsx`，保存整份文档所有页的 marks、summary 与最后停留页 `page`，恢复后回到那一页。
- PDF 分块不得运行时 import 主包模块（AGENTS §2.7）。草稿能力因此挂在跨分块传递的 `DocumentSeat` 上：`document-seat.ts` 新增 `DraftSeat { read, write, clear }`，由入口半边用 `localDraftStorage()` 构造，分块只消费这个接口；`PdfBody` 本地维护与 `draftSignature` 同构的快照签名。
- 单面草稿在加载侧车 effect 内同步决策；写入用单独 effect 监听 marks/summary/baseline。分页草稿的恢复同样发生在读侧车的 effect 里，写入效果由 `marks/summary/requested/savedSnapshot` 驱动。

## Alternatives considered
- **草稿写宿主侧文件/新路由** — 会成为第三种写入产物并新增 API 面，违反「唯一写入面是侧车」的架构约束；本地草稿本身就是浏览器临时状态，落 localStorage 足够且失败可降级。
- **让 `PdfBody` 直接 import `draft-storage`** — 主包与 PDF 懒加载分块共享模块会生成 shared chunk，构建门禁立刻失败（AGENTS §2.7/§2.8）。
- **草稿按页存或只存当前页** — 多页文档刷新后其余页标注丢失；按页存还会让草稿条数随页数增长。改存文档级记录，带 `page` 只是恢复视图位置。
- **草稿不校验 sha 直接恢复** — 文件被改写/重画后旧坐标会落到新内容上，产生错位标注；以源文件 sha256 作为草稿有效期，失效时明确告知并丢弃。
- **把 `localStorage` 当硬依赖** — 禁用存储/隐私模式下整个标注功能会挂；改为写入失败返回 false 并只提示一次。
- **恢复时把未发送草稿视为「已发送」** — 状态只属于已发生的提交，未发送草稿恢复后仍保持原 status（通常 `open`），恢复 toast 会说明恢复了多少条。

## Consequences
- 刷新或重新打开未保存的标注会自动回到画布/第一页（分页回到最后停留页），并提示恢复条数；已保存文档以侧车为 baseline，同 sha256 的未保存草稿优先于侧车恢复（否则保存后继续画的编辑会在刷新时丢失）。
- 草稿不跨设备、不跨浏览器 profile；同一地址只保留最后写入的一份草稿，多标签页并发编辑后写覆盖未设计。
- 新增 `draft-storage` 纯函数测试与单面/分页接线测试，`src/**` 每文件四项覆盖率保持 100%。
- 真实 DSH + Chromium 走查：`scripts/v3-live.py v3-live` 通过——草稿键写入（修正为规范文档路径后刷新可恢复）、刷新恢复 7 条与 toast、仅保存后清除草稿（`artifacts/verify/v3-live/live/result.json`）。
- perf（`scripts/perf-v3.py`）：打开到可交互中位无草稿 60.3 ms、有 5 条草稿 74.1 ms，增量 13.8 ms（< 50 ms 失败线）；60 步拖拽期间草稿 `setItem` 0 次（`artifacts/verify/v3-live/perf.json`）。
