# Note: 仓内验证技能 verify-dsh-annotator

Status: implemented

## Problem

插件的真实验证一直是在 `/tmp` 里临时写的脚手架（P1/P2/P3 走查都不进仓）。AGENTS.md §7 缺口 4 明确承认：真浏览器验证不在 CI、也没有仓内可复跑设施。结果是每次改动（尤其是画布交互、PDF 分块、侧车写入）都要重新摸索启动方式、隔离 profile、浏览器驱动与证据位置，且容易误用用户真实的 DSH profile / 默认工作区。

## Decision

在 `.agents/skills/verify-dsh-annotator/` 落一个项目本地验证技能，按 `create-verification-skill` 六段组织：

- `SKILL.md`：Launch / Doctor / Drive / Evidence / Cleanup / Helpers，全部基于本仓实际路径与 DSH 真实启动方式。
- `features/`：功能地图 `README.md` 加四份功能文件（`images-svg.md`、`pdf-office.md`、`html.md`、`send-to-chat.md`），每份按 Sub-features / How to get to it / Driving it / Gotchas 写。
- `scripts/launch.sh <run-id> [port]`：在 `/tmp/va-<run-id>` 建隔离 `DSH_HOME`、profile（`dsh-annotator: link:<repo>` 且 `bundles` 含 `dsh-annotator`）、预写 workspace registry 指向临时目录、写入跳过首启欢迎页的 `cordis.patch.yml`，启动真实 DSH（`/Users/xujian/projects/deepseek-harness` 的 `apps/cli/src/bin.ts`）并记录 pid/url/meta。
- `scripts/doctor.sh <run-id>`：只读检查 meta、进程、token URL 握手（200/303）、`lib/` 构建、profile 链接与 ready 日志。
- `scripts/drive.py <run-id> --scenario smoke`：Playwright + 本机 Chrome 驱动真实 DSH 右栏预览：创建 `smoke.png` → 打开工作区文件 → 进标注模式 → 画箭头 → 仅保存 → 断言侧车、单条两点箭头、`.annotated.png`、console 干净，证据落 `artifacts/verify/<run-id>/`。
- `scripts/perf.py <run-id> --file <name>`：同一探针量「点击文件到 `.da-root` 有尺寸」的 ready 毫秒数与 `longtask`，写 JSON；用于先测基线再比较。
- `scripts/cleanup.sh <run-id>`：只按记录的 pid 停止实例、把 `dsh.log` 复制进证据、删除 `/tmp/va-<run-id>`，从不删证据。
- `.gitignore` 增 `artifacts/`。

技能自身已完整跑通一次：`launch.sh pr1-proof 3299` → `doctor.sh` 六项 PASS → `drive.py --scenario smoke` 五项 checks 全 true（侧车落盘、1 条 arrow、2 点、review PNG、console 干净）→ `cleanup.sh` 后证据仍在 `artifacts/verify/pr1-proof/` 且临时 `DSH_HOME` 已删。

## Alternatives considered

- **继续用不进仓的 `/tmp` 临时脚手架**：每次重写、无法复跑、AGENTS.md §7 缺口 4 一直在；选入库技能并保留 `artifacts/` 不进仓。
- **让启动脚本依赖 `HOME` 隔离默认工作区**：实测 DSH 初始化仍把默认工作区指向 `/Users/xujian/Documents/deepseek-harness/default-workspace`（`os.homedir` 不受 `HOME` 影响）；改为启动前预写 `storages/workspace.json` 指向 `/tmp/va-<run-id>/workspace`，不碰真实默认工作区。
- **在浏览器里点「添加工作区」走原生目录选择器**：headless 无法可靠驱动原生选择框；预写 workspace registry 是确定性的隔离方式。
- **用 `agent-browser` 或 Node Playwright**：本机没有 `agent-browser` 可执行文件，Node 侧也未装 Playwright；Python Playwright 已装且指向本机 Chrome（`CHROME_PATH` 可覆盖），继续用它。
- **doctor 要求 token URL 返回 200**：带 token 的 URL 首次握手是 303 重定向并种 cookie，无 cookie 跟随会 401；接受 200/303 即视为握手可达。
- **把真浏览器验证塞进 CI**：需要 DSH 仓库与 Chromium，超出三门禁成本；本技能保持本地可复跑，CI 仍只跑 `pnpm run check`。

## Consequences

- 任何改动后可用固定命令在真实 DSH + 真实 Chromium 中复跑并留存证据；清理不丢证据。
- 每次启动会 `pnpm install --silent` 建 profile 并等宿主就绪，约数秒；测试证据目录被 gitignore。
- 验证仍只覆盖真实 DSH web host + 本机 Chrome（未开 Electron 桌面壳，未验 Safari/Firefox/Windows/触屏），与计划「已知未证」一致。
- `features/` 是维护源；后续 PR 新增的高亮/遮挡/手柄/草稿恢复/评审单等能力应同步补进功能地图（本 PR 只 seed 现有主功能）。
- v3 落地后技能扩展：`scripts/v3-live.py`（完整 SVG 七类标注/编辑/草稿/评审单/动效走查）、`scripts/acceptance.py`（PNG/SVG/PDF/HTML/Office 五格式最终验收）与 `scripts/perf-v3.py`（拖拽/徽标/弹层/草稿恢复探针及 trunk 基线对比）；实跑证据在 `artifacts/verify/v3-live/`，`features/v3-ux.md` 记录 v3 驱动的坑（草稿用规范路径、`.da-primary-btn` 的 ARIA 名称、发送后 DSH 会话 agent 会改工作区文件需用唯一文件名）。
