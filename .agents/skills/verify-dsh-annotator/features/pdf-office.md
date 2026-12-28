# PDF and Office annotation

## Sub-features

- PDF previewer: continuous vertical scroll across pages (`figure.pageCount`), one document-level sidecar; marks carry 1-based `page`, and saves write native PDF annotation objects into `<name>.annotated.pdf` alongside page review images.
- Office (`doc/docx/ppt/pptx`): converted to PDF by host `remote:officeKit`, then the same PDF pipeline runs; sidecar `figure.rendered` records the Office conversion.
- Text-layer anchors on PDF/Office when a mark is drawn over text (`anchor.kind: "text"`, `quote`, per-line `rects`).

## How to get to it (user POV)

In the isolated workspace place a `.pdf` or `.docx`, open it from `工作区文件`, click `标注`, scroll across stacked pages or use the page controls, draw on any page, then `仅保存` or send.

## Driving it with Playwright/Chromium

- Open the file via `open_workspace_file` in `scripts/drive.py`; PDFs mount `.da-root` and the PDF page canvas inside the same preview.
- Toolbar tool buttons and save button use the same ARIA labels as image files.
- Assert on disk: `<name>.pdf.annot.json` (or `.docx.annot.json`), `<name>.annotated.pdf`, and inspect PDF annotation dictionaries with an independent parser (e.g. `pdf-lib`/`pypdf` or the repo's `tests/pdf-annotate.spec.ts` helpers) instead of trusting the plugin's own report.
- `scripts/continuous.py` drives the full 20-page PDF + 3-page DOCX continuous-scroll journey; `scripts/continuous-perf.py` measures open-to-ready, scroll frame p95/max and long tasks.

## Gotchas

- Host-half changes require relaunching DSH; re-running `pnpm run build` alone is not enough.
- Office conversion needs host `remote:officeKit`; if unavailable the body shows a visible unavailable state with retry instead of annotating.
- A PDF page's coordinate space is PDF points, not screen pixels; assertions about mark geometry should account for the page transform.
- `xls/xlsx` and `md/markdown` are not handled by this plugin.
