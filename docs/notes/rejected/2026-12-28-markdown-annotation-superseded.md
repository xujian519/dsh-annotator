# Note: Markdown 标注接入正式关闭

Status: rejected

## Problem
早期提案 [`2026-09-28-office-and-text-annotation.md`](../proposed/2026-09-28-office-and-text-annotation.md) 曾评估把 Markdown 纳入本插件的标注范围，[`2026-12-27-annotation-ux-redesign.md`](../proposed/2026-12-27-annotation-ux-redesign.md) 的 P3 仍把「Markdown 接入」列为待单独拍板项。但 [`2026-12-15-remove-markdown-editing.md`](../implemented/2026-12-15-remove-markdown-editing.md) 已经把 `md` / `markdown` 交还 DSH 内置预览，`AGENTS.md` §1 也写明 Markdown 不由本插件接管。两条 proposed note 悬而未决，会让后续实现反复重新讨论一个已经被移除的方向。

## Decision
正式关闭 Markdown 接入这条候选，不实现 Markdown 画布标注，也不重新接管 `.md` / `.markdown` 预览。插件当前可标注类型为图片（PNG/JPEG/WebP/BMP/GIF/ICO）、SVG、PDF、HTML 与 Office（doc/docx/ppt/pptx），与 `AGENTS.md` §1 和 [`2026-12-15-remove-markdown-editing.md`](../implemented/2026-12-15-remove-markdown-editing.md) 保持一致。

## Alternatives considered
- **按 P3 候选重新接管 Markdown 并做画布/文本标注** — 落选。12-15 已把 Markdown 编辑与 diff 整套能力移除并把预览交还内置渲染器；重新接管等于恢复用户已明确不要的入口，还要重做渲染面与文本锚定。
- **保留 proposed note 继续挂起** — 落选。挂起项仍会在每轮计划与评审中被当作未完成需求，掩盖「这是被否决的方向」这一事实。
- **改写 12-15 的实现 note 来记录关闭** — 落选。决策记录规则要求一条 note 只记一个决策，不能把已落地 note 改成另一个决策；因此另写本条并交叉链接。

## Consequences
`2026-09-28-office-and-text-annotation.md` 与 `2026-12-27-annotation-ux-redesign.md` 的 Markdown 尾巴都有明确归宿，P3 只剩已实施的 PDF 文本层锚定、Office 与元素诊断；插件不再为 Markdown 新增路由、解析器、预览器或测试。若未来产品需要 Markdown 审阅，应另起提案重新评估，而不是默认沿用旧 P3。
