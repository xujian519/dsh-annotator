# Send to chat

## Sub-features

- Footer primary action sends all non-resolved marks to the current DSH session as one structured user message; marks get `status: "sent"` + `sentAt` and the primary button becomes resend.
- Attachments: review image (image/SVG), annotated PDF (PDF/Office), or structured markdown only (HTML); per-page images included for PDF/Office.
- `复制消息` copies the same markdown description; `已解决 (n)` collapses resolved marks out of messages and review artifacts.

## How to get to it (user POV)

Open a workspace file in the right sidebar, enter `标注`, draw marks, then click the footer primary button (`发送 N 条到会话`). The message appears in the chat on the left and the sidecar marks flip to sent.

## Driving it with Playwright/Chromium

- Locate the primary button via `.da-primary-btn` (its visible text is `发送 N 条到会话` / `重新发送 N 条`, but its ARIA label is `保存并提交给智能体`, so `get_by_role(name="发送 …")` does not match); wait for the sidecar on disk to show `status: "sent"` and `sentAt`.
- Verify the message in the session UI/chat transcript or the isolated DSH session storage (`/tmp/va-<run-id>/sessions/...`) contains the structured markdown heading (`### ①`), shape descriptions, and attachments.
- For HTML, assert no image attachment is created and the message still lists selectors/quotes.

## Gotchas

- An isolated profile may lack the `remote:fileUploads` injection; PDF send still delivers the message with a visible warning that the annotated PDF was not attached (host profile configuration, not a plugin regression).
- Resolved marks stay in the sidecar but are excluded from message and review artifacts.
- Sending does not clear marks; it flips status and allows resend.
- After sending, PDF current-page body may remount (tool selection resets to arrow) while document-level draft state is held by `PdfBody`.
- Sending wakes a real DSH session agent that may edit the annotated file; use unique fixture names per run and fresh browser contexts, and verify delivery in a new tab/conversation.
