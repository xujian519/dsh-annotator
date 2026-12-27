# dsh-annotator

DeepSeek Harness 插件：在右侧栏的文档预览里**直接圈画标注**，标注可以**保存**到文档旁边，也可以**填入会话**（作为一条用户消息发给当前会话的智能体），让它按标注去改生成源，而不是靠用户打字描述。

English summary: annotate a document (image, SVG, PDF, HTML) in the right-sidebar preview, save the marks beside the file, and fill them into the session as a user message: a PDF is one document annotated once, written back as native PDF annotations attached to the message.

## 目标范围

本插件要为 DSH 预览器里的下列文档提供标注，标注后均能保存并填入会话：

| 文档类型 | 后缀 | 状态 |
|---|---|---|
| 图片 | `png` `jpg` `jpeg` `gif` `webp` `bmp` `ico` | 已实现 |
| SVG | `svg` | 已实现（内联渲染，支持图元锚定） |
| PDF | `pdf` | 已实现（整份文档一份标注：逐页画、一次保存，标注写回原生 PDF 注释对象；画在文字上的标注自动带文本层引文锚） |
| HTML | `html` `htm` | 已实现（在固定 1024px 宽的渲染面上标注：元素锚定 + 坐标，只写标注文件，不产出标注图） |
| Office | `doc` `docx` `ppt` `pptx` | 已实现（经宿主 officeKit 转成 PDF 后复用整份 PDF 标注管线，侧车记源文件与渲染事实，产出 `.annotated.pdf`）；`xls`/`xlsx` 仍由内置表格预览打开 |

「保存」= 把标注写进文档旁边的侧车文件；「填入会话」= 把标注（以及标注图、带批注的 PDF 副本）作为一条用户消息发进当前会话。目前**图片、SVG、PDF、HTML 与 Office（doc/docx/ppt/pptx）走通了完整链路**；`xls`/`xlsx` 与 Markdown（`md`/`markdown`）仍由 DSH 内置预览打开。

## 它解决的问题

专利说明书附图的返工意见通常是「这个标号指错了」「这里少一个件」「这条线该连到那边」——用文字描述既慢又容易误解。本插件让用户在图面上直接画箭头/圈选/文字，插件把**图面坐标 + 落在哪个图元上 + 用户那句话**一起交给智能体。

## 安装

插件是一个标准的 DSH 第三方插件包（Host 半 + Client 半），装进 profile 即可：

```jsonc
// <profile>/package.json
{
  "dependencies": { "dsh-annotator": "link:/Users/xujian/projects/dsh-annotator" },
  "dsh": { "profile": { "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "dsh-annotator"] } }
}
```

```sh
pnpm install            # 在 profile 目录里建立链接
pnpm run build          # 在本插件目录里构建 lib/index.js 与 lib/client.js
```

**改动 Host 半后必须重启宿主进程**：Node 会缓存已导入的插件模块，运行中的进程不会重新导入它（Client 半只需刷新页面）。开发时建议用隔离实例验证：

```sh
DSH_HOME=/tmp/dsh-annotatordev node --import tsx/esm apps/cli/src/bin.ts --profile annotatordev --port 3099 --no-open
```

## 使用

1. 在会话里打开文档（右栏文件树、变更文件卡、`present` 卡片都能打开）。插件目前为 `svg/png/jpg/jpeg/gif/webp/bmp/ico`、`pdf`、`html/htm` 注册了预览实现，是这类文件的默认渲染器；下拉里仍可切回内置查看器。
2. 点工具栏「标注」，选工具：箭头/框选/圈选/手绘/文字直接画（`A/R/E/P/T`，可点颜色圆钮换色）；SVG/HTML 还有「点选元素」（`G`）直接点目标图元/元素，HTML 另有「选文字」（`Q`）直接拖选一段文字作为引文。画完标注上会出现与托盘、合成图一致的稳定编号徽标。
3. 画完/点选/选文字后，图面旁弹出内联说明气泡：选「修改 / 建议 / 疑问」（默认修改），写一句话（例如「这个标号应指向滑套 34」），`Enter` 完成、`Shift+Enter` 换行、`Esc` 关闭。底部托盘列出未解决标注（含意图与状态标签，点击卡片可再编辑/删除），「总体说明」写这次要改什么；已解决标注收进可折叠的「已解决 (n)」分组，可取消解决或删除。托盘可折叠，宽栏（≥820px）下自动变为右侧栏。
4. 托盘页脚：「复制消息」复制当前编号说明块（不含已解决）；「仅保存」只落盘；「发送 n 条到会话」落盘后把未解决标注标为已发送（记 `sentAt`）并发进当前会话，全部已发送后主按钮变为「重新发送 n 条」。已发送卡片上有「标记为已解决」，解决后的标注保留在侧车里但不再进入消息、合成图或带批注 PDF。
5. 快捷键：`V/G/Q/A/R/E/P/T` 切工具（`G` 点选元素、`Q` 选文字，按文档类型可用）、`Delete` 删除选中标注、`⌘Z`/`⇧⌘Z` 撤销重做、`⌘Enter` 发送、`?` 打开快捷键面板、`Esc` 逐级关闭。窄栏（<460px）下按文档类型只留核心工具，其余与撤销/重做收进「更多」菜单。
6. **PDF 文本层锚定**：在 PDF / Office 转换页上，框选/椭圆覆盖到的文字、或箭头/手绘/文字落点处的文字会自动作为引文锚点记下（`anchor.kind: "text"`、`anchor.quote`、逐行 `anchor.rects`）；气泡与卡片显示 `引文「…」`，你画的形状仍照常显示。
7. **元素诊断（SVG / HTML）**：指向元素的标注会在侧车里附带 `anchor.diagnostics`：类名（最多 12 个）、8 项常用计算样式（`display`/`position`/`color`/`background-color`/`font-size`/`font-weight`/`line-height`/`text-align`）与从 `body`/`svg` 根到该元素的层级链（最多 8 层）。为了保持消息简洁，**诊断默认不进入复制/发送文本**；托盘页脚出现「诊断」开关，开启后复制的消息与发给智能体的话会多一行 `- 诊断：类 … · 样式 … · 层级 …`，关闭则恢复原样。诊断保存后不丢失，可随时再开启。

HTML 又是另一条路：**在一份渲染面上标注，但不产出标注图**。打开 `.html` 后文档会渲染在一个**不能执行脚本、也不允许任何外部请求**的同源框架里（自带 `default-src 'none'` 的 CSP，并剔除 `<base>` 与会刷新的 `<meta>`），画法与其他类型一样；区别在于每条标注除了坐标，还会记下**它落在哪个元素上**——`tag`/`id`/元素文字，以及一条从 `body` 起的选择器路径（形如 `#s > p:nth-of-type(2)`，每一段都能在源文件里直接命中）。还可以用「点选元素」直接点一个元素，或用「选文字」在文档里拖选一段文字：引文（`anchor.quote`）、所在块的 `selector` 与逐行高亮矩形（`anchor.rects`）会一起记下，画布按行显示淡底色 + 下划线。渲染宽度固定为 1024px 再缩放到面板宽度，所以缩放、拖窄拖宽面板都不会让坐标漂，框架的沙箱与 CSP 也没有为选文字放宽。已知取舍：脚本不执行、相对引用的图片与外部样式也不会加载（与 DSH 内置 HTML 预览的静态模式一致），因此靠脚本渲染出来的内容是空的。

SVG 图会**内联渲染**，因此标注能锚定到图元：Graphviz 产出的节点（`<g><title>102</title>`）会被识别为「元素标题 102」，圈到某个标号文字上则记为该文字的标签；「点选元素」会在悬停时高亮命中的图元并直接生成包住它的标注。

PDF 是**一份文档一次标注**：上排工具栏翻页（`3 / 12` 与「共 12 页 · 5 处标注」），每页各自画、各自撤销，翻页时已画的内容不会丢也不会串页；「仅保存」/「保存并提交给智能体」是**整份文档**的两个动作，各只按一次。画在文字上的标注自动附带文本层引文（见使用步骤 6）。

Office 文档（doc/docx/ppt/pptx）走的是同一条路：插件接管默认预览后，通过宿主的 `officeKit` 把源文件转换成 PDF，再交给上面这套 PDF 正文渲染与标注；保存时侧车仍是源文件 `<名>.docx.annot.json`，带批注副本是转换后 PDF 的 `<名>.docx.annotated.pdf`。转换结果里记下 `figure.rendered { via:"officeKit", generation, sha256, missingFonts }`：源文件被改写（`figure.sha256` 变化）或渲染环境/转换结果变化（`generation`/`rendered.sha256` 变化）会分别提示旧标注可能失准；转换缺字体时工具栏会给出提示。宿主没有提供 Office 转换命名空间时，Office 预览显示「转换服务不可用」与重试，并可从查看器下拉切回内置预览；其他文档类型不受影响。`xls`/`xlsx` 不做接管。

## 产物

标注不修改原文档，只在文档旁边写文件：

| 文件 | 内容 |
|---|---|
| `<文件名>.annot.json` | 标注文档：文档信息（绝对路径、sha256，PDF 另有 `pageCount`；Office 另有 `rendered` 渲染事实）、`marks[]`（kind/color/points/page/anchor/text，以及可选的稳定编号 `no`、意图 `intent`、状态 `status`/`sentAt`；元素锚点可带 `anchor.diagnostics` 类/样式/层级）、总体说明 |
| `<文件名>.annotated.png` | 图片/SVG：原图 + 标注的合成图（2 倍分辨率），随消息作为图片附件发给模型 |
| `<文件名>.annotated.pdf` | PDF：原件副本，标注写成**原生 PDF 注释对象**，同时作为附件随消息发送；Office：转换后 PDF 的副本 + 原生注释对象（文件名是 `<源名>.docx.annotated.pdf`） |
| （无） | HTML：**只有标注文件**。浏览器无法把渲染出来的文档栅格化成图片，所以没有标注图，标注靠 `anchor.selector`（元素选择器）定位，随消息的文本送出 |

两个名字都**带着被标注文件自己的扩展名**（`fig1.svg` → `fig1.svg.annot.json`）：同目录下同主名不同后缀的两份文件各有各的标注，绝不会互相读成对方的那一份。

`marks[].points` 是**图面像素坐标**（原点在左上角）；PDF（含 Office 转换页）里每条标注另外带 `page`，坐标是那一页自己的页面单位（PDF 点），因此缩放、翻页、旋转页都不影响它指向的位置。`marks[].anchor` 记录标注落在哪个元素上：SVG 给 `tag`/`id`/`title`/元素文字/包围盒，HTML 给 `tag`/`id`/元素文字/包围盒与 `selector`（从 `body` 起、每段为 `tag:nth-of-type(n)` 或 `#id` 的精确路径），选文字的引文还带 `quote` 与逐行 `rects`；SVG/HTML 元素锚点还带可选的 `diagnostics { classes, styles, hierarchy }`（每类最多 16 项、单项 120 字符，由宿主校验）；PDF/Office 文本层锚带 `kind: "text"`、`quote` 与逐 span 的 `rects`。`marks[].no` 是创建后不变的稳定编号（旧文档缺省按数组下标 +1，删除后不重排、重新打开沿用），`intent` 为 `fix`/`suggest`/`question`（默认 `fix`），`status` 为 `open`/`sent`/`resolved`（默认 `open`，发送时写 `sentAt`）；已解决标注不进入消息、合成图与带批注 PDF。Office 侧车的 `figure.rendered` 记录转换器 `via`、`generation`、转换后 PDF 的 `sha256` 与缺字体列表。原文被重画后 sha256 变化，插件会提示旧标注可能失准。

带批注的 PDF 里，箭头是 `/Line`、框选 `/Square`、圈选 `/Circle`、手绘 `/Ink`、文字 `/FreeText`，每个对象都带自绘的外观流，因此在任何阅读器（Acrobat、Preview、浏览器内置查看器、PDF.js）里都能看到与页面上一致的形状，也能在阅读器里继续编辑或删除；文字批注若是中文，外观交给阅读器用它自己的字体合成（自绘外观需要把 CJK 字体嵌进文件，那会让产物大一截）。

智能体侧同时收到一段【附图标注】消息：文档路径、页数与标注处数、侧车与带批注副本的路径、逐条编号的标注块（标题含稳定编号与意图标签 `[修改]` / `[建议]` / `[疑问]`、形状与目标，下面是「- 锚定：…」「- 说明：…」，PDF/Office 会写明「第 N 页」，文本层命中的条目带 `- 锚定：引文「…」`，元素诊断仅在托盘开启时多出一行「- 诊断：…」，已解决标注不列入），以及一句处理纪律（改生成源、未标注处不动、逐条回应）。Office 消息以 `【Office 标注】` 开头，并说明带批注 PDF 是转换渲染副本、要改的是源文件。合成图（`.annotated.png`）与画布/托盘/消息使用同一编号徽标。插件还会注入一段系统提示，说明这类消息该怎么处理。

### 与同工作区的其它标注器互通

同一工作区里的姊妹标注器（Sati）把标注写进同一份侧车文件，但用的是 **v2 形状**（用 `target` 承载图面信息，而不是 `figure`）。本插件读得懂 v2 并继续写自己的 v1 形状，所以两边都能看到对方留下的标注。回存时本插件按自己的形状落盘，v2 独有、本插件不建模的字段（`target.kind`、逐条 `targetFingerprint`、锚点的 `nodeId`/`ref`）会在这一步丢掉。

早期版本按**主名**派生侧车名（`fig1.svg` → `fig1.annot.json`）。那个名字仍会被读回（作为优先级更低的只读回退），所以升级不会让既有标注消失；但同一个主名被同目录的另一份文件（`fig1.png`）共用时，回退读回会先核对文档指向的是不是当前文件，指向对方就拒绝。

更早的版本对 PDF **按页各存一份**（`report.pdf.p3.annot.json`）。那些文件在整份文档还没有统一侧车时会被读回并**合并成一份**显示（`pageCount` 取出现过的最大页号，真实页数由浏览器半边下次保存时写回），旧文件原样保留不删。

## 限制

- **不做图面编辑**：插件只采集标注，不改图；修图仍由智能体改生成源（脚本/DOT/SVG）完成。
- **栅格图没有元素锚定**：PNG/JPEG 只能给像素坐标，锚定信息仅 SVG 与 HTML 有。
- **PDF 标注只写原生注释对象**：不做「把标记烧进页面内容」的副本。好处是标记在阅读器里仍可编辑/删除、页面内容不被改写；代价是只画内容不画注释的渲染器（例如把页面转成位图的自制流程）看不到标记——那种场合请用消息里附的每页图片。
- **PDF 不做连续滚动与文本选择/搜索**：一次一页，翻页按钮在文档工具栏上。文本层只用于自动给标注附引文锚（`anchor.kind: "text"`、`quote`、`rects`），页内文字仍不可拖选复制或搜索。
- **元素诊断是渲染面事实**：诊断只在 SVG/HTML 元素锚点上采集，反映的是渲染面里的实际元素（HTML 固定 1024px 且禁脚本、不加载外部样式后的计算结果；SVG 内联后的 DOM），不是源文件里的样式表声明；PDF/Office 文本层锚点没有诊断。
- **HTML 只有元素锚定与引文，没有标注图**：浏览器无法把渲染好的文档栅格化成图片（DSH 也没有这类接口），所以 HTML 的产物只有标注文件与消息里的选择器/引文清单；定位以 `anchor.selector` 与 `anchor.quote` 为准，`points` 只是辅助（渲染宽度变了坐标会漂）。
- **HTML 渲染是静态的**：框架不执行脚本、也不允许任何外部请求，相对引用的图片与外部样式不会加载（与 DSH 内置 HTML 预览的静态模式同一套取舍）。因此靠脚本渲染出来的内容在预览里是空的，标注也落不到它上面。渲染宽度固定 1024px，文档里的媒体查询按这个宽度生效。
- **HTML 只采集标注，不做原位编辑**：改文字、加格式这类操作仍由智能体改源文件完成；插件不写 HTML（写入面仍只有侧车）。
- **Office 仅覆盖 doc/docx/ppt/pptx，且依赖宿主转换**：转换由宿主 `officeKit` 命名空间完成，缺字体只提示不自动安装，转换后的断行/字体可能与 Word 不一致（消息结尾会明确要求改源文件）；不写 Word 原生批注、不改写源文件；`xls`/`xlsx` 仍由内置表格预览打开。
- **Markdown 不由本插件接管**：`.md` / `.markdown` 仍由 DSH 内置 Markdown 预览打开。
- **带批注的 PDF 是派生产物**：它由浏览器半边在保存时生成，原件被重新生成后需要重新保存一次才会同步。
- **提交即一条用户消息**：模型能否直接看到标注图取决于会话路由是否声明图像输入；不支持时会降级为占位文本，此时结构化标注与标注图路径仍是完整信息源（可用 `analyze_patent_figure` 或图像输入模型回看）。
- **未做 Excalidraw 模式**：这是既定的一期范围；一期自研轻量标注层，二期再评估把 Excalidraw 作为自由批注模式接在同一条提交链路上。

## 开发

开发规范（门禁、负控制、决策记录、架构红线）的家在 [`AGENTS.md`](./AGENTS.md)，开工前先读它的 §2。决策背景在 [`docs/notes/`](./docs/notes)。

```sh
pnpm run check      # 三个门禁一次跑完：typecheck + lint + test:coverage
pnpm run build      # tsc --noEmit + tsdown（Host ESM / Client 单文件 CJS）
pnpm test           # vitest：地址解析、标注模型、侧车读写、路由、绘制、导出、锚定
pnpm run typecheck
```

Client 半边必须匹配 DSH 动态客户端契约：单文件 CJS、唯一副作用是 `window.__ModuleLoader__.load({id, factory})`、只把 `react`/`react/jsx-runtime` 留给模块表，其余全部内联（插件路由只发 `client.*.js`，发不了字体等静态资产）。
