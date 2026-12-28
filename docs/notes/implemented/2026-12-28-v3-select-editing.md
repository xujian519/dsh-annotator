# Note: v3 选择态直接编辑（移动、缩放、箭头折点）

Status: implemented

## Problem

`main` 的选择工具只能点选与双击删除；用户要挪动位置、改大小、把箭头拉成折线/曲线，只能删掉重画。v3 原型要求选中后出现手柄，直接拖拽修改，并且一次拖拽只占一步撤销。

## Decision

- 新增纯几何模块能力（`src/client/mark-geometry.ts`）：`canMove`（无 `anchor` 才可移动，元素/引文锚定标注保持锚定不动）、`clampHandleRadius`（`clamp(6/scale, 3.2, 16)`）、`distToSegment`、`markHandles`（矩形/椭圆/遮挡给四角手柄；箭头给起点、中点、终点手柄）、`applyEdit`（移动、四角缩放、箭头端点与中点折线/曲线）。
- 缩放以对角为固定点，把结果归一化为 min/max 并保底 2 px；箭头中点拖出后 `bend: 'poly'`，按住 Shift 为 `'curve'`；折线中点拖回距原线段 `< 3.5` 时恢复两点直线并删除 `bend` 字段。
- `Canvas.tsx` 在 `select` 工具下用 2 px 位移阈值区分点击与拖拽；拖拽期间只更新本地预览状态，`pointerup` 时才调用一次 `onEdit`；提交动作分为 `move`、`resize`、`bend`。手柄是 SVG `<circle class="da-handle" data-handle="...">`，半径随视图缩放调整。
- 锚定标注或非 `select` 工具下按下标注只做选中，不启动编辑；点击画布背景（`event.target === event.currentTarget`）才清除选中。
- `AnnotatorBody` 的 `editMark` 把结果作为一步 `commit`（清空 redo 栈）并弹出带圈号的 toast「已移动标注 ① · ⌘Z 可撤销 / 已调整标注 ① · ⌘Z 可撤销」；圈号由共享的 `markMarker` 生成。

## Alternatives considered

- **拖拽过程中每一步都提交** — 会产生几十步撤销记录，⌘Z 只能退回一像素；本地预览 + 松手一次提交才符合「一次拖拽一步 undo」。
- **引入拖拽/缩放手柄库** — 只为本插件四个形状位置写纯函数更小，也不增加 Client 单文件包体积与依赖。
- **允许锚定标注一起移动** — 锚点记录了元素选择器与文字框，移动后锚定语义失真；原型也把元素/引文锚定标注排除在 `canMove` 之外。
- **直接用 `bend: null` 表示直线** — 侧车已定为可选字段，`bend` 缺省即直线；写 `null` 需要放宽 Host 校验并留下无意义字段。
- **用元素原生 `draggable` / CSS resize** — 不能处理箭头折点与图面坐标换算，也无法保证手柄随缩放反向补偿。

## Consequences

- 选择态的行为更接近 v3 原型；手柄由纯函数单元测试覆盖，画布交互由 jsdom 指针事件测试覆盖。
- 一次拖拽对撤销栈是一步；编辑后的 `bend` 为可选字段，旧侧车兼容。
- 元素/引文锚定标注仍然只能通过画布下方卡片或双击删除来调整。
- 真实 DSH + Chromium 走查：`scripts/v3-live.py v3-live` 通过——选中箭头拖中点（poly）与 Shift 拖（curve）、拖矩形移动与 `se` 缩放、toast「已移动/已调整标注」、保存侧车 `bend:"curve"` 且三点；走查同时发现并修复拖动结束后 trailing click 清除选中的缺陷（`Canvas.tsx` 的 `suppressClick`，并补 `tests/canvas.spec.tsx` 断言）。
- perf（`scripts/perf-v3.py`，60 步拖拽同一探针）：trunk 基线 pen 拖拽 p95 17.8 ms；本分支 handle 拖拽 p95 19.7 ms（1.11× < 1.3×）、move 拖拽 p95 19.4 ms（1.09× < 1.3×），两者 longtask 0、连续慢帧 0（`artifacts/verify/v3-live/perf-baseline.json` / `perf.json`）。
