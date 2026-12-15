# Note: 移除 Markdown 编辑与差异功能

Status: implemented

## Problem

插件以 `priority: 'extension'` 接管了 `md` / `markdown` 的文档预览，把默认预览换成源文本编辑器与 diff 视图，影响了 Markdown 的正常渲染预览。该功能不再使用，继续保留会让用户每次打开 Markdown 都要从查看器下拉切回内置预览。

## Decision

移除全部 Markdown 专用能力，把 `md` / `markdown` 交还 DSH 内置 Markdown 预览：

- 浏览器入口不再注册 Markdown renderer 与文档槽，删除 `src/client/markdown/` 下的编辑器与 diff 视图。
- 删除 `src/shared/text-diff.ts`、客户端会话里的编辑提案投递（`deliverEdit`、`buildEditMessage`、`fitDiff`、`describeNotes`）、md 专用文案与样式。
- 宿主端不再注册 `dsh-annotator:markdown-edits` 系统提示段，只保留附图/HTML 标注 guidance。
- 现有标注链路（图片、SVG、PDF、HTML）与侧车格式不变；路由仍拒绝 `.md` 路径。

前置决策见 [2026-09-28-markdown-edit-and-diff.md](./2026-09-28-markdown-edit-and-diff.md)。

## Alternatives considered

- **只降低优先级，让内置预览排在前** — 落选。功能本身不再使用，保留编辑器、diff、guidance 与文案只会继续增加维护面和测试覆盖负担，仍会在查看器下拉里露出来。
- **保留 diff 算法与消息投递，仅移除预览接管** — 落选。没有入口调用这些代码，`src/**` 每文件 100% 覆盖门禁会要求为死代码保留测试，违背「未覆盖先当作死代码」的原则。
- **保留 Markdown 的 guidance 以免旧会话收到旧消息时缺少说明** — 落选。插件不再产生这类消息；历史会话消息本身带有完整 diff 与处理说明，不需要依靠当前系统提示。

## Consequences

Markdown 恢复由 DSH 内置预览打开，插件预览候选里只剩图片/SVG、PDF、HTML。删除代码与测试后仍保持每文件 100% 覆盖，且没有新增依赖或构建分块；不再支持在插件内编辑 Markdown 并送 unified diff 到会话。
