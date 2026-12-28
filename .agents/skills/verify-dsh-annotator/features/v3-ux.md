# v3 annotation UX

## Sub-features

- Tools: `选择 V`, `点选 G`, `选文字 Q`, `箭头 A`, `框选 R`, `圈选 E`, `高亮 H`, `遮挡 X`, `手绘 P`, `文字 T`; 7-color palette on `1`–`7`; `[`/`]` cycles three widths (`fine`/`mid`/`bold`); auto intent color on by default (`fix` red, `suggest` blue, `question` orange).
- Select editing: drag a mark to move; rect/ellipse/mask corner handles scale; arrow `p0`/`p1`/`mid` handles bend the arrow (`poly`, `Shift` = `curve`, dragging back within 3.5 px snaps straight). Elements/quotes anchored marks do not move.
- Draft recovery: unsaved marks are stored under `dsh-annotator:draft:v1:<canonical figure.path>` in browser `localStorage` after 120 ms; restored only when `sha256` matches, cleared on save/send, stale draft discarded with toast.
- Review sheet: toolbar `对外评审单` opens a read-only modal with two tabs (client review sheet, agent attachments with PDF native object names); never writes files.
- Motion: a fresh mark's badge pops for 320 ms; popovers animate; `prefers-reduced-motion: reduce` disables motion classes/styles.

## Driving it with Playwright/Chromium

- Run `scripts/v3-live.py <run-id>` for the full SVG journey; evidence under `<evidence>/live/`.
- Handles are `circle.da-handle[data-handle="nw|ne|se|sw|p0|mid|p1"]`.
- The inline composer can overlap a handle; choose drag targets outside the composer box.
- Review modal is `.da-review-modal`; tabs use `[data-review-tab="sheet|attach"]`; close is `.da-review-close`.
- Sending spawns a real DSH session agent that may rewrite the file; use unique fixture names per run and fresh contexts per file.

## Gotchas

- Draft key uses the canonical file path, not the session-scoped `dsh-resource://...` address (session id changes across page reloads).
- `localStorage` unavailable raises a single toast and must not block annotation.
- Mask is visual occlusion only (`#0f141b` fill); no pixel-destructive redaction.
- Review sheet is preview only; the file tree must not change when it opens/closes.
- Existing `?` shortcut listener is suppressed while the review modal is open; Esc closes the modal via capture listener.
