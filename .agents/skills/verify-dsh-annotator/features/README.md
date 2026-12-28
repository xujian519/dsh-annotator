# dsh-annotator verification feature map

Real surface: DSH web host right-sidebar document preview with the `dsh-annotator` plugin registered as the default previewer for images/SVG, PDF, HTML, and Office (`doc/docx/ppt/pptx`).

| Feature | File | Status |
|---|---|---|
| Images and SVG annotation (draw, save, annotated PNG) | [images-svg.md](images-svg.md) | seeded |
| PDF and Office annotation (native PDF annotations) | [pdf-office.md](pdf-office.md) | seeded |
| HTML annotation (sandboxed static render, element/text anchors) | [html.md](html.md) | seeded |
| Send to chat (session message + attachments) | [send-to-chat.md](send-to-chat.md) | seeded |
| v3 tools, selection editing, drafts, review sheet, motion | [v3-ux.md](v3-ux.md) | implemented |

Harness: Playwright + installed Google Chrome against an isolated DSH instance launched by `scripts/launch.sh`. Every feature proof keeps evidence under `artifacts/verify/<run-id>/`.
