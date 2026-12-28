# Note: v3 画布工具、七色板与线宽三档

Status: implemented

## Problem

UX v3 原型把画布从五种标注扩成七种（新增高亮 `highlight` 与遮挡 `mask`），并让用户直接挑选七色、三档线宽，同时保留「按意图自动配色」的省事路径。`main` 只有旧五种工具、五色板和固定描边/字号，模型层虽已支持 `w`/`auto`，界面上没有入口能产生它们。

## Decision

- `src/client/Canvas.tsx` 的 `Tool` 联合加入 `highlight`、`mask`；二者都像普通工具那样在画布上拖拽产生草稿（高亮按手绘采样，遮挡按两点矩形），草稿态遮挡以 0.6 透明度加彩色虚线框显示，完成后才挂命中区。
- 工具栏顺序与键位为 `select V`、`pick G`、`quote Q`、`arrow A`、`rect R`、`ellipse E`、`highlight H`、`mask X`、`pen P`、`text T`；`tinyCoreTools` 同步加入高亮，保证窄栏仍有快速入口。
- 色板改为 v3 的七色 `#e5484d #d97706 #16a34a #2563eb #7c3aed #eab308 #64748b`，数字键 `1–7` 直接选色；`INTENT_COLOR` 固定 修改→红、建议→蓝、疑问→橙。
- 新增 `autoColor` 状态，默认开启：新标注写入 `color = INTENT_COLOR[当前意图]`、`auto: true` 与当前 `w`；打开自动配色时改意图会同步改颜色，手动选色或按数字键会关闭自动配色，颜色弹层里保留「按意图自动配色」行可重新打开。`createAnchoredMark` 同样尊重自动配色。
- 新增 `widthKey` 状态（默认 `mid`）与线宽弹层：细/中/粗三档，`[`/`]` 循环切换；选中某条标注时切换线宽会把该条一起改掉，并作为一步可撤销的修改。
- `icons.tsx` 增加高亮与遮挡图标；`locales.ts` 补齐中英文文案（工具、线宽、自动配色）；`styles.ts` 增加线宽弹层与自动配色行样式。

## Alternatives considered

- **保留五色板** — v3 原型明确给了七色与自动意图色两套路径；保留五色会让 `auto` 字段在界面上仍然不可达。
- **把线宽做成每条标注各自的属性、不设全局默认** — 原型是「下一次绘制用什么线宽」加「选中时改当前标注」；只有全局默认才能让新标注继承用户上次选择。
- **自动配色默认关闭** — 原型默认开启，且 `auto` 字段的语义就是「颜色跟随意图」；默认关闭等于让新字段成为死功能。
- **给高亮单独做一层 Canvas 或复用 pen 工具** — 复用 pen 会让用户无法选择「画实线」或「画半透明高亮」；单独 Canvas 层会破坏既有的命中、徽标与选择模型。
- **把原型 `#protoBar`（预览宽度、模拟刷新、主题切换）搬进插件** — 那些是原型脚手架，用于演示宽度档与草稿失效，不属于用户功能。

## Consequences

- 新标注的侧车会带 `w` 与 `auto`；旧侧车没有这两个字段时按 `mid` 与手动色处理，不迁移。
- 遮挡与高亮在画布、`.annotated.png`、`.annotated.pdf` 三处保持一致，相关测试分别钉住。
- `toolsFor` 与 `tinyCoreTools` 的窄栏核心工具从四个变成含高亮；小屏上多一个高亮按钮，但遮挡/文字仍收在更多菜单里。
- 真实 DSH + Chromium 走查：`scripts/v3-live.py v3-live` 通过（证据 `artifacts/verify/v3-live/live/result.json`），覆盖 7 色/自动意图色/三档线宽、`高亮`/`遮挡` 工具、七类标注、保存与发送。
- perf（`scripts/perf-v3.py`，同一 60 步 pointermove 探针）：trunk 基线 pen 拖拽 p95 17.8 ms、连续慢帧 0；本分支 pen 拖拽 p95 17.7 ms（0.99× < 1.3×）、连续慢帧 0、无 longtask（`artifacts/verify/v3-live/perf-baseline.json` / `perf.json`）。
