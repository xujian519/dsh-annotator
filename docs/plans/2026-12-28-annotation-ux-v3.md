# 计划：标注体验 v3 — 从原型到真实 DSH 收官

- 日期：2026-12-28
- 状态：**已确认并实施完成**（用户 2026-12-28 确认全部 6 项建议并授权连续实施；PR-1..PR-8 已在工作区落地，`pnpm run check` / `pnpm run build` 通过，真实 DSH + Chromium 证据见 `artifacts/verify/`，待用户同意后提交）
- 基线：`main` @ `00a15d7`（`pnpm run check` 三门禁全绿，`src/**` 每文件四项 100%）
- 输入：`docs/prototypes/2026-12-28-annotation-ux-v3.html`（185 KB，未跟踪，待随 PR-8 提交）、`docs/notes/proposed/2026-12-27-annotation-ux-redesign.md`、`docs/notes/proposed/2026-09-28-office-and-text-annotation.md`、`AGENTS.md` §2/§3/§8/§9

## 改什么

把 v3 原型相对当前 `main` 还缺的能力补进插件，并在隔离 `DSH_HOME` 的真实 DSH + 真实 Chromium 里端到端验证；同时把「临时脚手架真浏览器走查」升级为项目本地可复跑的验证技能（`.agents/skills/verify-dsh-annotator/`），收口两条 proposed note。

当前 `src/` 已有（无需重做）：图片/SVG/PDF/HTML/Office 标注全链路、P1/P2/P3（四档布局、编号徽标、内联气泡、托盘、intent/status/sentAt、元素点选与引文、PDF 文本层锚定、元素诊断、Office 渲染与相对路径解析）、撤销/重做（`AnnotatorBody.tsx` 的 `past`/`future` 栈）、快捷键与 `?` 说明弹层。

v3 原型有而 `src/` 没有的（逐条已 grep 核实）：

| # | 能力 | 原型依据 |
|---|---|---|
| A | 新标记 `highlight`（高亮，H）/ `mask`（遮挡/打码，X） | `KIND_CARD`、`toolsFor()`、`shapeBody()` |
| B | 线宽/字号三档 `w: 'fine' \| 'mid' \| 'bold'`（`WIDTHS = { fine:{stroke:2,text:13,hl:10}, mid:{stroke:3,text:16,hl:14}, bold:{stroke:4,text:20,hl:18} }`），`[`/`]` 切换 | `WIDTHS`、`WIDTH_ORDER`、键盘表 |
| C | 折线/曲线箭头：`bend: 'poly' \| 'curve'`，3 点 `[p0, mid, p1]`；`curveCtrl(p0,mid,p1) = [2*mid.x-(p0.x+p1.x)/2, 2*mid.y-(p0.y+p1.y)/2]` | `arrowGeom()`、`curveCtrl()` |
| D | 7 色板 `['#e5484d','#d97706','#16a34a','#2563eb','#7c3aed','#eab308','#64748b']`（键 1–7）+ 自动意图色 `auto: boolean`（`INTENT_COLOR = { fix:'#e5484d', suggest:'#2563eb', question:'#d97706' }`，默认开） | `COLORS`、`INTENT_COLOR`、`ui.autoColor` |
| E | 选择态编辑：拖动整条移动、rect/ellipse/mask 四角缩放手柄、箭头 p0/p1/中点手柄（Shift→曲线；拖回距原线段 <3.5px 还原直线）、手柄半径 `clamp(6/scale, 3.2, 16)`、hover 虚线框、一次拖拽一步 undo | `handlesSVG()`、`bindOverlay()`、`canMove()` |
| F | 草稿跨刷新恢复：`localStorage` 键按文件 sha 匹配，`sha` 变（文件重画）即作废旧草稿；120 ms debounce；存储不可用 toast「此浏览器不允许本地存储，无法保存草稿」 | `LS_KEY`、`collectState/applySaved/redrawFile` |
| G | 「对外评审单」预览 modal：两个 tab——「对外评审单（客户 / 代理人）」与「给 agent 的附件（仅编号）」；明确「只做预览，不写入文件」；空态两条；`nativeObjName` 映射 `/Line /Square /Circle /Ink /FreeText` | `sheetTabHTML()`、`attachTabHTML()`、`renderModal()` |
| H | 动效：`@keyframes badgeIn`（0.6→1，320 ms `badge-pop`）、`popIn`/`popInDown`、swatch/handle 过渡 | CSS 与 `addMark()` |

原型里的 `#protoBar`（300/648/960/full 宽度预设、模拟刷新/重画按钮、深浅主题切换）是原型脚手架本身，不是插件功能（真实插件已用 DSH token，见 P1 note）；**不做**。

## 待拍板（实施前必须定；按 AGENTS.md §8「改格式/改契约」）

1. **侧车加性字段（v1 内，不升版本）**：新增 `MarkKind` `highlight` | `mask`；`AnnotationMark` 加可选 `w`、`bend`、`auto`。`w` 缺省按 `mid` 渲染（`mid.stroke = 3`，旧文档描边 2.5→3 属于 0.5px 视觉微调；若要求旧文档像素零变化，可把 `mid.stroke` 定成 2.5，请指定）。同步 `src/host/store.ts` 的 `readMark` 校验 + 负控制。
2. **草稿存储位置**：建议 **Client 侧 `localStorage`**（原型做法，不新增写入面、不碰 §2.2「唯一写入面是两个侧车文件」；失败给可见 toast；不跨设备/跨浏览器）。备选：宿主侧文件（新写入产物，须改 §2.2 + 新路由，成本高，不建议）。
3. **「对外评审单」边界**：原型写明「只做预览，不写入文件」→ 建议**仅前端预览 modal**，不导出文件、不新增写入面。若要「下载/导出 HTML/PDF/PNG」，属新增写入产物，需另拍板（本计划不做）。
4. **`mask` 语义**：建议**仅视觉遮挡**（在画布、合成图、带批注 PDF 上用实心 `#0f141b` 盖住），**不做真删像素脱敏**（要真删需派生产物，另立 note）。若需要真脱敏请在确认时说明。
5. **Markdown 接入收口**：建议按既有决定（`docs/notes/implemented/2026-12-15-remove-markdown-editing.md`、AGENTS.md §1「Markdown 不由本插件接管」）正式关闭：新写一条 `docs/notes/rejected/…` 交叉链接，不改写原 note。
6. **原型文件入库**：`docs/prototypes/2026-12-28-annotation-ux-v3.html` 未跟踪，随 PR-8 提交。

## PR 一览（按落地顺序）

| PR | 变更 | 依赖 | 评审门 |
|---|---|---|---|
| PR-1 | 项目本地 DSH 验证技能 `verify-dsh-annotator` | 无（从 trunk） | 否 |
| PR-2 | 标注模型 v3：新 kind / 线宽 / 折线箭头 / 自动色（数据面 + 渲染 + 消息 + 写出，不动交互） | PR-1（live 用） | 否 |
| PR-3 | 画布工具与样式：高亮 H、遮挡 X、7 色 + 自动意图色、线宽三档 | PR-2 | **是**（改交互） |
| PR-4 | 选择态编辑：移动、缩放手柄、箭头折点/曲线 | PR-2、PR-3 | **是**（改交互） |
| PR-5 | 草稿跨刷新恢复（按 sha 失效） | PR-4 | **是**（改交互） |
| PR-6 | 「对外评审单」预览 modal | PR-5 | **是**（改交互） |
| PR-7 | 动效与微交互（徽标入场、弹层、reduced-motion） | PR-6 | **是**（改交互） |
| PR-8 | 决策收口与文档（原型入库、两条 proposed note 收口、Markdown rejected note、README/AGENTS §7） | 无（可与 PR-2 并行） | 否 |

依赖图：

```
PR-1 ──(所有 live 验证依赖)──▶ PR-2 ─▶ PR-3 ─▶ PR-4 ─▶ PR-5 ─▶ PR-6 ─▶ PR-7
PR-8（独立，可与 PR-2 并行；不碰产品代码）
```

- **独立从 trunk 分支**：PR-1、PR-2、PR-8。
- **等待前序**：PR-3 等 PR-2；PR-4 等 PR-2+PR-3；PR-5 等 PR-4；PR-6 等 PR-5；PR-7 等 PR-6（PR-3~PR-7 都碰 `AnnotatorBody.tsx` / `styles.ts`，串行避免冲突）。
- **review-gated（改交互，合并前等人工评审）**：PR-3、PR-4、PR-5、PR-6、PR-7。

## 通用门禁（每个代码 PR 都要勾完才算完成）

- [ ] `pnpm run check` 全绿（typecheck + lint + test:coverage），`src/**` **每文件四项 100%**，未覆盖分支先当死代码处理
- [ ] `pnpm run build` 通过（tsdown 构建门禁：分块只异步加载、不与主包共享、许可证 banner）
- [ ] 同批带决策 note：`docs/notes/implemented/2026-12-28-<topic>.md`（含 `## Alternatives considered`）
- [ ] store 校验变更处补负控制用例（畸形输入被 `readAnnotationDocument` 拒绝）；不删不改既有负控制
- [ ] 用 `verify-dsh-annotator` 实跑该 PR 的 live 场景，证据（截图 / 侧车文件 / 消息文本 / `baseline.json`）留在验证技能的 evidence 目录
- [ ] 不放宽任何门禁、不排除任何 `src` 文件、不手改 `lib/`

**perf 纪律**（每 PR 的 perf box 都适用）：开跑前先在 trunk 上用同一探针实测基线并写入 evidence 的 `baseline.json`——**不得编造基线数字**；表中失败线是相对/绝对阈值。探针由 PR-1 的 `perf` helper 提供（Chromium 导航/交互计时 + `PerformanceObserver('longtask')` + rAF 帧耗时）。

---

### PR-1 — 项目本地 DSH 验证技能 `verify-dsh-annotator`

- [ ] **依赖**：无（从 trunk 分支）
- [ ] **改动文件**：`.agents/skills/verify-dsh-annotator/SKILL.md`、`.agents/skills/verify-dsh-annotator/features/README.md` + 4 个功能文件（图片/SVG 标注、PDF/Office 标注、HTML 标注、发送到会话）、`.agents/skills/verify-dsh-annotator/scripts/*`（launch / doctor / drive / perf helper）、`docs/notes/implemented/2026-12-28-verification-skill.md`
- [ ] **单一变更**：按 `poteto verify create-verification-skill` 的六段（Launch / Doctor / Drive / Evidence / Cleanup / Helpers）+ 功能地图生成技能，并**实跑一次自身流程**才算交付：隔离 `DSH_HOME`（如 `/tmp/va-<run-id>`）→ profile `package.json` 加 `"dsh-annotator": "link:/Users/xujian/projects/dsh-annotator"` + `dsh.profile.bundles` 含 `dsh-annotator` → `pnpm install` → 本仓库 `pnpm run build` → 起真 DSH（`DSH_HOME=… node --import tsx/esm apps/cli/src/bin.ts --profile … --port … --no-open`，工作目录 `/Users/xujian/projects/deepseek-harness`）→ 真实 Chromium（Playwright/CDP，优先本机已有能力：`agent-browser` 技能 / 本机 Playwright / `~/.local/bin/google-chrome`）。证据写进验证技能命名的持久目录（建议仓库内 `artifacts/verify/<run-id>/`，gitignore），cleanup 只删实例与 scratch、**不删证据**。记下 P2 note 里踩过的坑（无脚本沙箱 iframe 不 ACK CDP move：不等该 ACK；过滤 sandbox blocked 噪声）。
- [ ] **看得见的结果**：按技能说明一步步执行，能在真 DSH 右栏跑通现有 SVG 标注端到端并产出截图 + 侧车 + 会话消息证据；实例坏时 doctor 给出具体原因；两次并发实例互不干扰（隔离端口 + 隔离 `DSH_HOME`）。
- [ ] **验证 · 单元**：无产品源码改动，`pnpm run check` 仍绿；helper 脚本能独立运行（doctor 的退出码在实例未起/已起时分别为非零/零）
- [ ] **验证 · live**：技能自证流程——打开 SVG（现有功能：箭头 + 写说明 → 仅保存 → 保存并发送 → 会话消息出现 `### ①` 条目），断言：侧车 `<名>.annot.json` 落在文档旁、消息文本含编号/坐标/说明、两张截图（画布 + 会话）存在、`problems`/console 错误为空
- [ ] **验证 · perf**：N/A（不改产品代码）；但产出 `perf` helper 并在 trunk 上记录后续 PR 要用的基线探针输出格式
- [ ] **评审门**：否

### PR-2 — 标注模型 v3：highlight / mask / 线宽 / 折线箭头 / 自动色（数据面 + 渲染 + 消息 + 写出）

- [ ] **依赖**：PR-1（live 用其验证技能）
- [ ] **改动文件**：`src/shared/annotation.ts`、`src/host/store.ts`、`src/client/render.ts`、`src/client/export.ts`、`src/client/pdf/annotate.ts`、`src/client/locales.ts`、`src/client/Canvas.tsx`（仅渲染分支）、`tests/annotation.spec.ts`、`tests/render-export.spec.ts`、`tests/pdf-annotate.spec.ts`、`tests/routes.spec.ts`/`tests/gate` 负控制、`docs/notes/implemented/2026-12-28-v3-mark-model.md`
- [ ] **单一变更**：把 v3 的新标记数据模型接进共享模型、Host 边界校验和全部渲染/写出链路（**不动**工具栏与画布交互）
  - `MarkKind` += `'highlight' | 'mask'`；`AnnotationMark` 加可选 `w?: 'fine'|'mid'|'bold'`、`bend?: 'poly'|'curve'`、`auto?: boolean`；加访问器（默认 `w`→`mid`）。
  - `src/host/store.ts:67` `MARK_KINDS` 加两项；`readMark`（`src/host/store.ts:203`）校验 `w`/`bend`/`auto` 取值域与几何约束（带 `bend` 的箭头必须恰好 3 点；非箭头/非 3 点不得带 `bend`；`bend` 箭头 `p1` 必须等于 `points[2]`）——畸形 400 拒绝。
  - 渲染：`src/client/render.ts` 用三档 `WIDTHS`（`fine 2/13/10`、`mid 3/16/14`、`bold 4/20/18`）；`highlight` 半透明荧光笔（stroke-width = `hl`、opacity 0.32、round）；`mask` 实心 `#0f141b` 矩形；折线/曲线箭头（`M p0 L mid L p1` / `M p0 Q ctrl p1`，控制点同 `curveCtrl`，箭头张角 ±0.5 rad、长 `8.5 + stroke*1.7`）；`src/client/export.ts` 合成图同款；`src/client/pdf/annotate.ts` 映射：`highlight`→`/Ink`（高亮外观流）、`mask`→`/Square`（实心填充）、折线/曲线箭头→`/Ink`；原生对象名映射收成一个共享纯函数（`nativeObjName`），PR-6 复用。
  - 消息：`describeMark(s)`（`src/shared/annotation.ts`）加「高亮」「遮挡」名称与折线/曲线箭头 `(x0,y0) → (x1,y1) → (x2,y2)（曲线|折线）`；旧标记输出逐字不变。
  - `src/client/locales.ts` 补中英文新标签（高亮/遮挡/细中粗）。
- [ ] **看得见的结果**：手工放一份含 4 种新形态（highlight、mask、折线箭头、粗线宽）的侧车，打开后画布、`*.annotated.png`、`*.annotated.pdf` 三处都画出对应形状/线宽；消息按新名称与坐标列出；非法 `kind`/`w`/`bend` 侧车被服务端拒绝。
- [ ] **验证 · 单元**：`pnpm run check` 全绿 100% per-file；store 负控制用例：未知 kind、非法 `w`、`bend` 无 3 点、非箭头带 `bend` → 全部拒绝；回归：现有 5 种 kind 渲染/导出/PDF 字节不变（旧侧车无 `w` 时按 `mid`）
- [ ] **验证 · live**（`verify-dsh-annotator`，隔离 DSH + Chromium）：打开预置侧车的 SVG 测试图 → 断言画布出现对应 SVG 元素（highlight 半透明描边、mask `#0f141b` 实心矩形、折线/曲线箭头路径）→ 仅保存 → 磁盘回读 `*.annot.json` 保留 `w/bend/auto`、`*.annotated.png` 非空且尺寸含 mask → 保存并发送 → 会话消息含「高亮」「遮挡」「（曲线）」「（折线）」与 3 点坐标；console 与 problems 为空
- [ ] **验证 · perf**：指标 = 打开含 20 条标注（各 kind/线宽/折线）的 SVG 到首帧 ready 的中位耗时（5 次）；探针 = `verify-dsh-annotator` 的 `perf` helper（导航→rAF 计时 + longtask）；trunk 基线 = 实施前在 trunk 同探针实测并写 `baseline.json`；失败线 = 中位数 > 基线 × 1.2 或任一次出现 > 100 ms 的 longtask
- [ ] **评审门**：否（不改交互）

### PR-3 — 画布工具与样式：高亮 H、遮挡 X、7 色 + 自动意图色、线宽三档（交互）

- [ ] **依赖**：PR-2
- [ ] **改动文件**：`src/client/Canvas.tsx`、`src/client/AnnotatorBody.tsx`、`src/client/styles.ts`、`src/client/locales.ts`、`src/client/icons.tsx`、`tests/canvas.spec.tsx`、`tests/annotator-body.spec.tsx`、`tests/locales.spec.ts`、`tests/styles.spec.ts`、`docs/notes/implemented/2026-12-28-v3-tools-and-styles.md`
- [ ] **单一变更**：按原型补齐画布工具与新样式选择的交互
  - `Tool` 联合（`src/client/Canvas.tsx:19`）加 `'highlight' | 'mask'`；工具栏顺序与键位：select V、pick G、quote Q（保留）、arrow A、rect R、ellipse E、highlight H、mask X、pen P、text T；`tinyCoreTools` 同步（按原型 `coreToolIds()` 的取法）。
  - `highlight` 自由手绘（采样步长同 pen）；`mask` 拖矩形；新标记写入 `w`（当前档）、`bend: null` 语义（不写字段）、`auto`（自动色开关状态）。
  - 7 色板 `#e5484d #d97706 #16a34a #2563eb #7c3aed #eab308 #64748b` + 数字键 1–7（取代现有 5 色）；颜色弹层与线宽弹层（细/中/粗，`[`/`]` 循环）；自动意图色开关（默认开：新标记 color = `INTENT_COLOR[intent]`，切换 intent 同步更新 color；关掉用自选色）。
  - 工具栏 `[`/`]`、tooltip 文案（含打码提示，按拍板 #4 定稿）。
- [ ] **看得见的结果**：H 拖出半透明高亮带、X 拖出实心遮挡块；`]` 切到粗线后新箭头/高亮变粗；改 intent 时自动色从红→蓝→橙；保存后侧车含 `kind:"highlight"|"mask"`、`w`、`auto:true/false`；合成图与消息同步体现。
- [ ] **验证 · 单元**：`pnpm run check` 全绿 100%；工具键位/布局宽度档测试覆盖新增档位；`disabled` 仍只是提示、守卫在处理函数里
- [ ] **验证 · live**：PNG 或 SVG 文档 → H 画高亮、X 拖遮挡、`]` 调粗、改 intent 看自动变色 → 仅保存 → 侧车字段断言（`kind`、`w`、`auto`、color）→ `*.annotated.png` 回读（独立渲染器/PyMuPDF 或图像像素采样确认 mask 实心、高亮半透明）→ 发送 → 消息文本正确
- [ ] **验证 · perf**：指标 = 60 次 pointermove 的手绘（highlight 与 pen）每帧耗时 p95；探针 = Playwright 按住拖动 + rAF timestamp；trunk 基线 = 同探针在 trunk 上测 pen 拖动；失败线 = p95 > 基线 × 1.3 或连续 3 帧 > 33 ms
- [ ] **评审门**：**是**——接口/交互变化，合并前等人工评审

### PR-4 — 选择态编辑：移动、缩放手柄、箭头折点/曲线（交互）

- [ ] **依赖**：PR-2、PR-3
- [ ] **改动文件**：`src/client/Canvas.tsx`、`src/client/AnnotatorBody.tsx`、`src/client/mark-geometry.ts`、`src/client/render.ts`（箭头几何共享）、`src/client/styles.ts`、`src/client/locales.ts`、`tests/canvas.spec.tsx`、`tests/annotator-body.spec.tsx`、`tests/mark-geometry.spec.ts`、`docs/notes/implemented/2026-12-28-v3-select-editing.md`
- [ ] **单一变更**：`select` 工具下可编辑已画好的标记（照原型 `handlesSVG()` / `bindOverlay()`）
  - hit + 拖动整条移动（阈值 2 px；`canMove` = rect/ellipse/mask/arrow/pen/highlight/text，元素/引文锚定标记不可移动，点选打开气泡）；鼠标 hover 虚线包围框 + 托盘联动高亮。
  - 选中手柄：rect/ellipse/mask 四角手柄缩放（对角固定、最小 2 px、角点归一化为 min/max 两点）；arrow 的 p0/p1 端点手柄 + 中点手柄（拖出 → `bend:'poly'` 三点，按 Shift → `'curve'`；拖回距原线段 < 3.5 px → 还原直线 `bend:null`、两点）；手柄半径 `clamp(6 / scale, 3.2, 16)`，视觉尺寸不随缩放变。
  - 一次拖拽 = 一步 undo（复用 `past`/`future` 栈，拖前快照，拖后清 redo）；拖后 toast「已移动标注 ① · ⌘Z 可撤销」；拖动时气泡跟随（`mark-geometry.ts`）。
  - 手柄为 SVG `<circle>`，class `da-handle`；`data-handle` 属性供 Playwright 稳定定位。
- [ ] **看得见的结果**：选中 rect 拖角点改大小；拖箭头中点拉出折线，按住 Shift 变成曲线，拖回直线段变直；拖整条移动；⌘Z 撤销一步，⇧⌘Z 重做；侧车 `points`/`bend` 与画布一致。
- [ ] **验证 · 单元**：`pnpm run check` 全绿 100%；纯几何（角点归一化、折点还原判定、手柄位置）在 `mark-geometry.spec.ts` 用真指针事件走 `Canvas` 真实入口
- [ ] **验证 · live**：SVG 文档画箭头 + rect → select 选中 → 拖角点缩放、拖中点拉折线、Shift 拖曲线、拖回变直、整条拖动 → 仅保存 → 侧车 `points`/`bend` 精确断言 → ⌘Z 一步回到拖拽前 → 重做恢复
- [ ] **验证 · perf**：指标 = 一次 60 步手柄/移动拖拽的每帧耗时 p95 与 longtask 数；探针 = Playwright 指针序列 + rAF；trunk 基线 = 同长度 pen 拖拽（trunk 唯一同类拖动）；失败线 = p95 > 基线 × 1.3 或新增 > 50 ms longtask
- [ ] **评审门**：**是**

### PR-5 — 草稿跨刷新恢复（按 sha 失效）（交互）

- [ ] **依赖**：PR-4
- [ ] **改动文件**：新增 `src/client/draft-storage.ts`（纯函数：key 生成、序列化/校验、sha 比对）、`src/client/AnnotatorBody.tsx`、`src/client/pdf/PdfBody.tsx`、`src/client/locales.ts`、`tests/draft-storage.spec.ts`、`tests/annotator-body.spec.tsx`、`tests/pdf-body.spec.tsx`、`docs/notes/implemented/2026-12-28-v3-draft-recovery.md`
- [ ] **单一变更**：未保存的草稿在刷新后按文档 sha 恢复（按拍板 #2，默认 Client `localStorage`）
  - 键 `dsh-annotator:draft:v1:<resourceAddress 或文档路径>`；值 `{ v:1, sha256, marks, summary, page?, savedAt }`；120 ms debounce 写；恢复仅在 `sha256 === figure.sha256` 时生效，否则丢弃并 toast「文件已更新，旧草稿作废」。
  - 草稿归属**文档级**：单面文档在 `AnnotatorBody`，分页文档（PDF/Office）在 `pdf/PdfBody`（含各页 marks 与 summary），不能只做在一页上。
  - 保存成功（侧车落盘）后清草稿；`localStorage` 不可用/抛错时 toast「此浏览器不允许本地存储，无法保存草稿」，不阻塞标注。
  - 草稿数据经 `normalizeMarks` + 边界校验后才用（损坏/旧格式丢弃，不崩）。
- [ ] **看得见的结果**：画 2 条不保存 → 刷新页面 → 标注仍在；重写文件（sha 变）→ 刷新 → 草稿作废并提示；保存后刷新 → 草稿清空、侧车仍是权威。
- [ ] **验证 · 单元**：`pnpm run check` 全绿 100%；`draft-storage.spec.ts` 覆盖 key/序列化/损坏 JSON/sha 不匹配/配额异常；jsdom 无 localStorage 路径
- [ ] **验证 · live**：真 DSH 里 PNG 与 PDF 各一条：画 → 刷新 → 断言 marks 仍在；`touch` 改源文件 sha → 刷新 → 断言草稿作废 toast、画布为空；仅保存后刷新 → 断言无草稿且侧车完整
- [ ] **验证 · perf**：指标 = 页面 ready→可交互耗时（有/无草稿两态）与每次编辑触发的 `localStorage.setItem` 次数；探针 = PerformanceObserver + 包裹计数；trunk 基线 = trunk 同页打开耗时；失败线 = 打开中位数增量 > 50 ms，或 pointermove 期间出现同步 `setItem`
- [ ] **评审门**：**是**

### PR-6 — 「对外评审单」预览 modal（交互）

- [ ] **依赖**：PR-5
- [ ] **改动文件**：新增 `src/client/review-sheet.tsx`（modal 内容与两个 tab）、`src/client/AnnotatorBody.tsx`（入口按钮 + 开关 + Esc/遮罩关闭）、`src/client/styles.ts`、`src/client/locales.ts`、共享 `nativeObjName` 映射（从 PR-2 的纯函数引入）、`tests/review-sheet.spec.tsx`、`tests/annotator-body.spec.tsx`、`docs/notes/implemented/2026-12-28-v3-review-sheet.md`
- [ ] **单一变更**：工具栏加「对外评审单」入口，打开只读预览 modal（按拍板 #3，**不写任何文件**）
  - 头「对外产物预览 · 当前文件：`<path>` · 只做预览，不写入文件」；两个 tab：
    - **对外评审单（客户 / 代理人）**：标题「标注评审单」+ 印章「对外交付」；元信息（日期、标注 N 条、修改/建议/疑问计数、文件版本 `sha256` 前 8 位）；本页同款渲染预览图；标注清单（编号徽标、意图标签、摘要、说明）；脚注（只带编号/说明只在评审单与消息里；有 mask 时加「遮挡为视觉遮挡，仅覆盖显示，不含真删像素的脱敏副本」；「由 dsh-annotator 生成（预览，未写入磁盘）」）。
    - **给 agent 的附件（仅编号）**：说明横幅；标注图/带批注 PDF 预览 + 编号对照（含 `nativeObjName` 如 `/Line（箭头外观流）`、页号）+ 附件清单（`*.annotated.png`/`*.annotated.pdf`、标注位图）。
  - 空态两条（「这份文件还没有标注」/「还没有可发给 agent 的附件」）；Esc/×/遮罩关闭；`role="dialog" aria-modal`；PNG/SVG/PDF/Office/HTML 按各自能力显示（HTML 无标注图，附件 tab 文案相应处理）。
- [ ] **看得见的结果**：3 条不同 intent + 1 条 mask 的 SVG → 打开评审单 → 元统计/版本/清单/脚注正确；切附件 tab → 文件名与原生对象名正确；关闭后磁盘无任何新文件。
- [ ] **验证 · 单元**：`pnpm run check` 全绿 100%；modal 组件测试覆盖两个 tab、空态、键盘 Esc、关闭
- [ ] **验证 · live**：真 DSH 里打开 SVG（含 mask、3 种 intent）→ 点「对外评审单」→ 断言 sheet 内容 → 切 attach tab → 断言 → 关闭；前后 `find` 文档目录文件列表无变化（预览不写盘）
- [ ] **验证 · perf**：指标 = 点击入口到 modal 首帧可交互（20 条标注）；探针 = performance.now + rAF + longtask；trunk 基线 = trunk 打开 `?` 快捷键 modal 的等价耗时；失败线 = > 基线 × 2 或 > 150 ms
- [ ] **评审门**：**是**

### PR-7 — 动效与微交互（交互）

- [ ] **依赖**：PR-6
- [ ] **改动文件**：`src/client/styles.ts`、`src/client/Canvas.tsx` 或 `AnnotatorBody.tsx`（新标注徽标 `badge-pop`，320 ms 后移除类）、`tests/styles.spec.ts`、`tests/canvas.spec.tsx`、`docs/notes/implemented/2026-12-28-v3-motion.md`
- [ ] **单一变更**：按原型补入场与弹层动效，并尊重 `prefers-reduced-motion: reduce`（该媒体查询下关闭动画）
  - `@keyframes badgeIn`（scale .6→1）新标注徽标入场 320 ms；`popIn`/`popInDown` 用于颜色/线宽/更多菜单；swatch/handle 过渡。
- [ ] **看得见的结果**：新画一条标注时徽标带入场；菜单弹层淡入；开启系统 reduced motion 后无动画。
- [ ] **验证 · 单元**：`pnpm run check` 全绿 100%；`styles.spec.ts` 断言关键帧与 reduced-motion 规则存在；`badge-pop` 类的生命周期（定时移除，卸载清理）
- [ ] **验证 · live**：新增箭头后断言徽标短暂带 `da-badge-pop` 并在 ~320 ms 后消失；`reducedMotion: 'reduce'` 上下文下断言无该动画类
- [ ] **验证 · perf**：指标 = pointerup → 徽标可见往返耗时与 longtask；探针同 verify perf；trunk 基线 = trunk 新增箭头的同探针往返；失败线 = 增量 > 50 ms 或出现 > 50 ms longtask
- [ ] **评审门**：**是**

### PR-8 — 决策收口与文档（可并行，最先）

- [ ] **依赖**：无
- [ ] **改动文件**：`docs/prototypes/2026-12-28-annotation-ux-v3.html`（提交入库）、`docs/notes/rejected/2026-12-28-markdown-annotation-superseded.md`（新 note：Markdown 接入正式关闭，交叉链接 `docs/notes/implemented/2026-12-15-remove-markdown-editing.md` 与 `docs/notes/proposed/2026-12-27-annotation-ux-redesign.md`，含 `## Alternatives considered`）、`docs/notes/proposed/2026-12-27-annotation-ux-redesign.md`（末尾补收口交叉链接）、`docs/notes/proposed/2026-09-28-office-and-text-annotation.md`（补交叉链接：Office 已按 officeKit 实现、md 已移除）、`README.md`（限制：遮挡仅视觉遮挡；评审单仅预览；草稿语义）、`AGENTS.md` §7 已知缺口（第 4 条改为「验证技能已入库，CI 仍不跑真浏览器」）
- [ ] **单一变更**：把本轮决策与新产物状态写进仓库（不许改写原 note 的决策，只另写 + 交叉链接）
- [ ] **看得见的结果**：`git status` 无未跟踪原型文件；grep 到两条 proposed note 的收口链接；README 限制条目与实现一致
- [ ] **验证 · 单元 / live / perf**：N/A（纯文档）；`pnpm run check` 仍绿
- [ ] **评审门**：否

---

## 全部完成后的总验收（最后一轮 live，单次、覆盖五种文档）

在隔离 `DSH_HOME` 的真实 DSH + 真实 Chromium 里，用 `verify-dsh-annotator` 依次走查 PNG、SVG、PDF、HTML、Office（docx）：
打开 → 画 arrow/rect/ellipse/pen/highlight/mask/text → select 拖动/缩放/折点（Shift 曲线）→ 改线宽与 intent（自动色）→ 刷新恢复草稿 → 打开对外评审单两个 tab 并关闭 → 仅保存 → 保存并发送 → 断言会话消息、侧车 `*.annot.json`、合成图/带批注 PDF、磁盘无额外文件、console 无报错。证据留在 `artifacts/verify/<run-id>/`。

## 不做什么（本计划外）

- Markdown 接入（按拍板 #5 收口为 rejected）
- `xls`/`xlsx`、HTML 原位编辑、PDF 连续滚动/文字选择
- 真删像素的脱敏副本（拍板 #4 默认不做）
- 评审单导出/打印成文件（拍板 #3 默认不做）
- 把真实浏览器验证进 CI（本机验证技能可复跑，但 CI 仍只有 §3 三门禁 + 构建门禁）

## 已知未证（如实列出）

1. 真机走查仍在真实 DSH **web host**（同宿主/客户端代码）+ Chromium，未打开 Electron 桌面壳（与 P1–P3 相同）。
2. 触屏/手写笔、Safari/Firefox、Windows 平台未验证。
3. 性能探针是场景级（指定场景的耗时/长任务），不是全量帧预算。
4. 草稿只在单浏览器本地存储，不跨设备；多标签并发编辑同一文档后写覆盖未设计冲突解。
5. `mask` 仅视觉遮挡：标注图上被遮内容仍可被还原（若要求真脱敏，需另立 note/PR）。
