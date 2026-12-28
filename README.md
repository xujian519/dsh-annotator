<h1>
  <img src="docs/assets/logo.png" alt="" width="88" align="middle">
  &nbsp;dsh-annotator
</h1>

DeepSeek Harness 插件：在右侧栏的文档预览里**直接圈画标注**，把标注**保存**到文档旁边，也可以**填入会话**作为一条用户消息发给当前会话的智能体，让它按标注去改生成源。

<img src="docs/assets/demo.gif" width="900" alt="在真实 DSH 预览器中打开 PDF、画箭头与圈选、保存标注的演示">

## 它解决的问题

专利说明书附图的返工意见通常是「这个标号指错了」「这里少一个件」「这条线该连到那边」——用文字描述既慢又容易误解。本插件让用户在图面上直接画箭头/圈选/文字，插件把**图面坐标 + 落在哪个图元上 + 用户那句话**一起交给智能体。

## 支持范围

| 文档类型 | 后缀 | 状态 |
|---|---|---|
| 图片 | `png` `jpg` `jpeg` `gif` `webp` `bmp` `ico` | 已实现 |
| SVG | `svg` | 已实现（内联渲染，支持图元锚定） |
| PDF | `pdf` | 已实现（整份文档一份标注，逐页画、一次保存，写回原生 PDF 注释对象；文字上的标注自动带文本层引文锚） |
| HTML | `html` `htm` | 已实现（固定 1024px 渲染面，元素锚定 + 坐标，只写标注文件） |
| Office | `doc` `docx` `ppt` `pptx` | 已实现（经宿主 `officeKit` 转成 PDF 后复用整份 PDF 标注管线）；`xls`/`xlsx` 仍由内置表格预览打开 |

「保存」= 把标注写进文档旁边的侧车文件；「填入会话」= 把标注（以及标注图、带批注的 PDF 副本）作为一条用户消息发进当前会话。目前图片、SVG、PDF、HTML 与 Office（doc/docx/ppt/pptx）走通了完整链路；`xls`/`xlsx` 与 Markdown（`md`/`markdown`）仍由 DSH 内置预览打开。

## 安装

最省事的方式：把下面这段话直接复制发给你的智能体（如 Claude Code、Cursor、Codex 或 DSH 内置智能体）。它会自行检查环境，从 npm、GitHub Release、本地构建三条路径中选一条完成安装，接入你的 DSH profile 并验证插件可用；你不需要自己敲命令。

### 复制这段提示词发给智能体

```text
请把 GitHub 仓库 https://github.com/xujian519/dsh-annotator 安装成我的 DeepSeek Harness（DSH）插件，并实际验证它能用。

1. 先确认本机已安装 DSH、Node 满足 ^22.19.0 || >=24.0.0，并找到我的 DSH profile 目录；修改前备份该目录下的 package.json。
2. 按以下顺序尝试安装，前一种失败再用下一种：
   - npm：dsh plugin --profile <profile> add @xujian519/dsh-annotator
   - GitHub Release：dsh plugin --profile <profile> add https://github.com/xujian519/dsh-annotator/releases/download/v0.1.0/xujian519-dsh-annotator-0.1.0.tgz
   - 本地构建：git clone https://github.com/xujian519/dsh-annotator.git && cd dsh-annotator && pnpm install && pnpm run build，然后 dsh plugin --profile <profile> add link:$PWD
3. 如果当前环境没有 dsh 命令，就手动把依赖写进 profile 的 package.json 的 dependencies，并把 "@xujian519/dsh-annotator" 加进 dsh.profile.bundles，再在 profile 目录执行 pnpm install。
4. 重启 DSH 宿主进程（首次安装或改 Host 半后必须重启；只改 Client 半刷新页面即可）。
5. 验证：在 DSH 里打开一张图片或 PDF，确认右侧栏出现「标注」按钮，画一条标注并点「仅保存」，确认文档旁出现 .annot.json 文件。失败就把执行的命令和完整报错发给我。
```

### 三种安装方式

| 方式 | 命令 | 说明 |
|---|---|---|
| npm | `dsh plugin --profile <profile> add @xujian519/dsh-annotator` | 无需本机编译 |
| GitHub Release | `dsh plugin --profile <profile> add https://github.com/xujian519/dsh-annotator/releases/download/v0.1.0/xujian519-dsh-annotator-0.1.0.tgz` | 压缩包内已带 `lib/` 构建产物 |
| 本地构建 | `git clone` 后 `pnpm install && pnpm run build`，再 `dsh plugin --profile <profile> add link:/绝对路径/dsh-annotator` | 开发与调试用 |

首次安装或改动 Host 半后必须重启 DSH 宿主进程（Node 会缓存已导入的插件模块）；只改 Client 半刷新页面即可。手动接线、验证步骤与常见问题见 [安装文档](docs/INSTALL.md)。

## 使用

在会话里打开文档，点工具栏「标注」，选箭头/矩形/椭圆/高亮/遮挡/手绘/文字直接画；画完弹出的说明气泡里选「修改 / 建议 / 疑问」并写一句话；托盘里「仅保存」只落盘，「发送 n 条到会话」会把标注、合成图或带批注 PDF 一起发给智能体。SVG/HTML 支持点选元素，HTML 还支持拖选文字，PDF/Office 会自动附带文本层引文，未发送的改动会保存为浏览器草稿。

完整操作、快捷键、PDF/Office/HTML/SVG 细节与元素诊断见 [使用文档](docs/USAGE.md)。

## 产物

标注不修改原文档，只在文档旁边写文件：所有类型都写 `<文件名>.annot.json`（含扩展名的侧车名）；图片/SVG 另写 `<文件名>.annotated.png`；PDF 与 Office 另写 `<文件名>.annotated.pdf`（原生 PDF 注释对象）；HTML 只写标注文件。字段、消息格式与旧版兼容见 [产物与数据格式](docs/DATA.md)。

## 限制

插件只采集标注、不改图；PDF 一次一页、不做连续滚动与文本选择/搜索；HTML 渲染面禁脚本、不加载外部资源、不产出标注图；Office 依赖宿主转换；遮挡只是视觉覆盖，不是脱敏副本。完整列表见 [限制](docs/LIMITATIONS.md)。

## 开发

开发规范（门禁、负控制、决策记录、架构红线）在 [`AGENTS.md`](./AGENTS.md)，开工前先读它的 §2；决策背景在 [`docs/notes/`](./docs/notes)。

```sh
pnpm run check      # 三个门禁一次跑完：typecheck + lint + test:coverage
pnpm run build      # tsc --noEmit + tsdown（Host ESM / Client 单文件 CJS）
pnpm test           # vitest：地址解析、标注模型、侧车读写、路由、绘制、导出、锚定
pnpm run typecheck
```

Client 半边必须匹配 DSH 动态客户端契约：单文件 CJS、唯一副作用是 `window.__ModuleLoader__.load({id, factory})`、只把 `react`/`react/jsx-runtime` 留给模块表，其余全部内联（插件路由只发 `client.*.js`，发不了字体等静态资产）。

## 贡献

欢迎提 Issue 与 PR。`main` 分支受保护：所有改动需经 PR、通过 `pnpm run check` 检查后合并。

## 许可证

[MIT](./LICENSE) © 2026 xujian519
