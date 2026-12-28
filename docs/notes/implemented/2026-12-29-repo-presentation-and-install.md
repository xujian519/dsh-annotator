# Note: 仓库门面、三路安装与主分支守门

Status: implemented

## Problem

仓库功能完整，但 GitHub 门面无法让第一次到访的人停留：README 是 127 行密排长文，没有 logo、截图或演示动图；安装段指向作者本机的 `link:` 路径，外部读者照着装不上；npm 上无作用域的 `dsh-annotator` 已被 `ZhongqiXiao/dsh-annotator` 占用；仓库没有 Release，`lib/` 不入库，从 git 地址安装拿不到构建产物；仓库没有许可证；`main` 没有任何保护，改动质量依赖自觉。

## Decision

README 按 `apple/container` 的信息结构重排为中文主文：首屏放 ComfyUI 生成的 logo（`docs/assets/logo.png`，本机 `/Users/xujian/ComfyUI` 生成后去白底缩成 256px）、中文一句话定位和真实插件界面的演示动图（`docs/assets/demo.gif`，在隔离的真实 DSH + Chromium 中录制，覆盖打开 PDF → 画箭头与圈选 → 保存）。旧的详细使用说明、产物字段、互通与历史兼容、限制分别拆到 `docs/USAGE.md`、`docs/DATA.md`、`docs/LIMITATIONS.md`，安装细节放到 `docs/INSTALL.md`；英文版本暂缓。

安装提供三条真实路径，并共用一个可复制给智能体的提示词：npm 公开作用域包 `@xujian519/dsh-annotator`（`publishConfig.access: public`，`prepack` 触发构建）；GitHub Release 的 npm tarball（含 `lib/`）；本地 clone 后 `pnpm install && pnpm run build`。包名改为作用域后，`cordis.patch.yml` 的插件行 `name` 与 `tsdown.config.ts` 的客户端模块 id 同步改为 `@xujian519/dsh-annotator`，profile 依赖与 `dsh.profile.bundles` 也使用该包名；`verify-dsh-annotator` 的 `launch.sh` 同步更新。

补 MIT `LICENSE` 与 `package.json` 的 `license`、`repository`、`homepage`、`bugs`、`keywords` 字段。`main` 采用守门级保护：禁止强推、禁止删分支、所有改动必须经 PR、必须通过 `check` 状态检查，管理员不绕过；不要求人工批准数（仓库只有 `xujian519` 一个管理员账号）。

## Alternatives considered

- **只润色文案、保留单文件长 README** — 无法解决首屏无视觉、读者停留时间短的问题；详细字段与限制也不适合放在首屏。
- **继续使用无作用域包名 `dsh-annotator`** — 已被 `ZhongqiXiao/dsh-annotator` 占用，公开发布会覆盖或装错到另一个项目。
- **npm 路线改用 GitHub 地址代替发布** — 无法满足三条安装路径都可用的目标；没有构建产物的 git 安装也装不上。
- **主分支只做防误操作（禁强推/禁删）** — 用户明确选择守门档；只防误推挡不住未经检查的改动进入 `main`。
- **要求至少一人批准** — 仓库只有单一管理员账号，自己无法批准自己的 PR，会把所有合并卡死；改用 PR + 强制状态检查。
- **完整英文 README 一起做** — 用户确认先中文，英文后续再补，避免双份文档同步失真。
- **手绘/设计稿替代真实界面截图** — 会与实际界面脱节，演示动图必须来自真实 DSH 渲染面。

## Consequences

外部读者可以在中文首屏看懂用途、支持范围、安装与限制，并能把一段提示词交给智能体完成安装。包名变更要求 npm 先完成 `npm login` 才能发布；在发布前 npm 路线暂不可用。`main` 保护启用后，任何改动（包括管理员自己的）都要走分支 → PR → `check` 通过；CI 故障时无法直接改 `main`。文档拆分增加了维护点，后续功能变更需同步 README 入口与对应 `docs/` 页。演示素材与 logo 已入库，体积分别约 353 KB 与 65 KB，不会拖慢首屏。
