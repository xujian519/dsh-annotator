# Note: 验证技能跑两代宿主 —— `DSH_TARGET=patent`、共享的进壳步骤、按线路证据断言投递

Status: implemented

承接 [2026-12-28-verification-skill.md](./2026-12-28-verification-skill.md)；同批落地 [两代宿主兼容](./2026-01-02-dsh-patent-and-0-4-compatibility.md)。

## Problem

项目本地的验证技能 `.agents/skills/verify-dsh-annotator/` 只会启动上游 DSH 源码树（经 tsx），进壳步骤也只认上游的界面。要在 **DSH Patent 0.2.3-alpha.3**（已安装的 `~/.local/lib/dsh`）上复跑同一条「打开 → 标注 → 保存 → 发送」链路，有五处挡路（前三处关于启动与断言，后两处是同一套驱动跑上游时露出来的）：

1. **启动**：Patent 是已安装的后端，用自带的 Node 跑 `backend/lib/bin.js`；它读的是 **v2** 工作区注册表（`path` 在工作区自己身上），上游是 v3（`defaultEnvironmentId` + `environments[].resources[].path`）。注册的工作区路径还必须是 **realpath**——Patent 拒绝 cwd 解析到别处的 `/tmp` 符号链接路径。
2. **进壳**：Patent 每次页面加载都弹首跑的「开始使用」对话框（隔离 home 里没有凭据，关了还会再弹），第一次要「选择工作区」，然后才出现「打开右侧边栏」；右侧边栏的状态按浏览器上下文记忆，第二个标签页可能直接落在已打开的文件树上。上游这些都没有。第一版 `enter_shell` 按「第一个 `关闭` 按钮」关对话框，结果点到了侧边栏标签页的「关闭」，然后在文件树已经打开的情况下等按钮消失，整条验收在第二个标签页上超时。
3. **投递断言是盲的**：验收脚本只查侧车里 `status === 'sent'`、`.da-toast` 里没有「失败」、会话里出现了消息文本。而「带批注 PDF 是否真的随消息发出」从来没有被断言过——消息文本自己说「已作为附件发送」，脚本就信了。事实是两代宿主上它都没发出去（见兼容 note 第 2 条），状态行里的警告在 `.da-status` 而不是 `.da-toast`。
4. **拖拽取点越出了舞台**。`overlay_box` 取的是整张 `svg.da-overlay` 的盒子再按比例换算。上游的右侧边栏比 Patent 窄：HTML 渲染面固定 1024 px（AGENTS.md §2.10 的 `RENDER_WIDTH`），在 100% 缩放下比 647 px 的舞台宽，按 72%–86% 取的「遮挡」拖拽落在舞台可视区之外，根本到不了画布——第一遍上游验收在 html 这一格超时（探针：`overlay 1024×241，stage 647×481`；换到可视区内后 3 条标注齐了）。
5. **perf 驱动的「打开到就绪」量的是 Playwright 的轮询**。`perf.py` / `continuous-perf.py` 用 `page.wait_for_selector(".da-root")` 计时就绪；Playwright 1.56 的 selector 等待按 `0/20/50/100/100/500 ms` 退避轮询、之后每 500 ms 一次，落在 270–770 ms 之间的插入都报成 ~770–830 ms。两代宿主上都报 ~825 ms，页内 `MutationObserver` 记到首页 ~420 ms 就进了 DOM；对照实验里 300 ms 的定时插入，`wait_for_function` 311 ms 发现，`wait_for_selector` 805 ms 才发现。这个假象让分块裁剪的 A/B「两边都 825」，也把真正的 ~190 ms 空档（宿主 React 的回退节流，见 [PDF 打开不走 Suspense 回退](./2026-01-02-pdf-open-without-suspense-fallback.md)）藏在了一个方差很小的数字后面。

## Decision

### 1. 启动（`scripts/launch.sh`）

- `DSH_TARGET=upstream`（默认）行为不变；`DSH_TARGET=patent` 用 `DSH_BACKEND`（默认 `~/.local/lib/dsh/backend`）与其自带的 `DSH_NODE`（`<backend 上级>/node/bin/node`，缺了回落到 PATH 上的 node）启动 `lib/bin.js --profile va --port … --no-open`，cwd 为隔离的 `DSH_HOME`，并设 `DSH_TELEMETRY_DISABLED=1`。
- 注册表种子按目标分叉：patent 写 v2（`tables.workspaces[wid].path`），upstream 写 v3。两条路径的 `path` 都是 `cd … && pwd -P` 算出的 realpath。`meta.json` 记录 `target`。
- 现有的隔离原则不变：`DSH_HOME=/tmp/va-<run-id>`、`link:<repo>` 的 profile、预置的 `verify-workspace`、证据落 `artifacts/verify/<run-id>/`；`cleanup.sh` 仍只杀记录的 PID。

### 2. 进壳（`scripts/shell.py`）

新建 `enter_shell(page, settle_ms)`，七个驱动（`drive.py`、`acceptance.py`、`v3-live.py`、`continuous.py`、`perf.py`、`continuous-perf.py`、`perf-v3.py`）都改走它，自己不再复制进壳步骤。每一步都先看页面实际显示了什么：

- 关首跑对话框：**限定在** `[role="dialog"][aria-label="开始使用"]` 里的 `关闭` 按钮，绝不碰标签页的「关闭」；关后再按一次 Escape。
- 选工作区：有「选择工作区」按钮才点，然后点 `verify-workspace`。
- 等三者之一出现：`button[aria-label="打开右侧边栏"]`、文本为「工作区文件」的按钮、或文件树标签页标题（`[data-plugin="@deepseek-ai/dsh-client-ui-sidebar-files"][data-slot="sidebar.right.pane.tab.title"]`）。
- 右侧边栏按钮可见才点；「工作区文件」可见才点；文件树标签页的 `[role=tab]` 不是 `aria-selected="true"` 才点。
- `settle_ms` 由调用方给（perf 驱动要保留原来的计时口径）。

`SKILL.md` 记录了 `DSH_TARGET=patent`、`shell.py` 的职责与 Patent 的进壳步骤。

### 3. 按线路证据断言投递（`scripts/acceptance.py`）

每个格式的页面挂上 `request`/`response` 监听，记录 `POST /api/session/uploadFileBinary` 的状态与 `POST /api/session/prompt` 的请求体，发送后断言：

- 通用：`.da-status` 的文本不含「未能随消息发送」/「was not attached」。
- PDF / Office：`uploadFileBinary` 恰好一次且 200；prompt `content` 的第一个部件是 `file` 且带 `receiptId`；文本部件含「已作为本条消息的附件发送」。
- PNG / SVG / HTML：没有上传请求；部件里没有 `file`；文本不含「附件发送」/「attached to this message」。
- 每种格式把 `{parts, text, uploads}` 写进 `acceptance/<kind>-prompt.json` 作证据。
- 路径匹配先去掉查询串（`request.url.split("?", 1)[0]`）：上传路由带着 `sessionId`/`name` 查询参数，按 `endswith` 整串匹配永远对不上——第一版就这样静默地把每一次上传都记成了零次。

### 4. 拖拽取点按舞台可视区裁剪（`scripts/acceptance.py`）

`overlay_box` 返回第一张 overlay 与 `.da-stage`（找不到就取 overlay 的父元素）的交集；交集为空说明裁错了祖先，退回 overlay 自己的盒子。所有格式的拖拽分数都换算到这个可视盒子上，两代宿主一条代码。

### 5. perf 驱动的就绪等待改成帧轮询（`scripts/perf.py`、`scripts/continuous-perf.py`）

根等待从 `wait_for_selector(".da-root")` 改为 `wait_for_function("() => document.querySelector('.da-root') !== null")`（rAF 轮询），注释里写明退避表，免得下一个人"顺手"改回去。

## 验证

- `shell.enter_shell` 在 Patent 的 page1/page2/page3 上验过：首跑对话框 0 残留、文件树标签页 1、文件行 7；`acceptance.py` 在 Patent 实例上跑通五种格式。
- 新断言抓到了真事：修复前的包在同一实例上，`pdf_status_no_warning`、`pdf_pdf_uploaded`、`pdf_file_part`、`pdf_text_says_attached` 四项全红；修复后全绿。
- **最终包、同一份驱动、两代宿主各一遍全套验收**：Patent（`patent-20270102-150739-postfix`）69/69，上游（`up-attach-20270102`）69/69；五种格式的线路证据一致——PDF/Office 各一次 `uploadFileBinary` 200 + prompt 首部件 `file`，PNG/SVG/HTML 零上传、不带 `file` 部件。舞台裁剪改完后 Patent 又复跑一遍，仍 69/69。
- perf 驱动：修好轮询后同一份最终包，Patent 中位 235.1 ms、上游 234.1 ms（修前同一包报 825–838 ms）；帧 p95 最差 18.6 ms、长任务 0，阈值全过。页内对照与前后 A/B 记在 [PDF 打开不走 Suspense 回退](./2026-01-02-pdf-open-without-suspense-fallback.md)。

## Alternatives considered

- **为 Patent 另写一套驱动脚本** — 落选。两代宿主的差异只在进壳与启动，标注链路本身一样；复制七个驱动会让两份脚本各自漂移。
- **用 `page.add_init_script` 注入凭据，让首跑对话框不出现** — 落选。隔离 home 里本就不该有真实凭据；注入假的只是把差异藏起来，而真机验证的意义正是走用户走的那条路。
- **在 `enter_shell` 里按固定顺序无条件点击** — 落选。右侧边栏的状态按上下文记忆，第二个标签页的路径不同；每一步按可见性判断，一条代码才能两代通用。
- **用会话 JSONL（zstd）里的 `user/message` 断言 file 部件** — 落选。那是宿主私有的持久化布局，换一代就可能变；线路上的上传状态与 prompt 部件是两代宿主都稳定的东西。会话文件只作为本轮人工核对的证据。
- **只断言 `.da-status` 没有警告** — 落选。状态行是插件的自述；§9.3 要的是世界，不是自述。线路证据才是「真的发出了」。
- **验收时同时检查 `.da-toast`** — 保留原有检查。警告走 `.da-status`，错误 toast 走 `.da-toast`，两个都看。
- **给上游单独配一套更小的拖拽比例** — 落选。那是把某一台宿主此刻的侧栏宽度写死进驱动，窗口一变又得再配；按舞台可视区换算是几何事实，不认宿主。
- **拖拽分数一律按 `.da-stage` 取** — 落选。图片/SVG 的 overlay 与舞台同宽时无所谓，但分页 PDF 的 overlay 只是当前页，舞台更高；交集保留了"overlay 说了算、舞台只负责裁掉看不见的部分"这层意思。
- **perf 驱动里减掉一个固定的退避修正值** — 落选。退避是量化的（270 ms 与 769 ms 就绪都报 ~770），一个常数修正只会把误差挪个位置；换成不退避的轮询才是把量具修好。
- **打开时延一律改用页内 `MutationObserver` 记** — 保留给 A/B 探针（`open-inpage.*.json`），不进常驻驱动：它要知道 `.da-stage img.da-figure` 这个内部结构，而驱动已经要认 `.da-root` 与 `img.da-figure`，帧轮询的误差（一帧）已经够小。

## Consequences

- 换来了：一条命令在两代宿主上起隔离实例；七个驱动共享进壳；验收第一次对「附件真的发出去了」负责，而且是在它出错的那一代宿主上。
- 付出了：`launch.sh` 多了一条启动分叉与两种注册表种子；`shell.py` 多了一个模块与若干 Patent 专属选择器（这些选择器随 Patent 的界面改版会失效，到时要跟着改）；验收每格式多挂两个监听器。
- 边界：真浏览器验证仍不在 CI 里（AGENTS.md §7.4 的已知缺口不变）；`shell.py` 的选择器是对两代宿主界面的依赖，不是契约。
