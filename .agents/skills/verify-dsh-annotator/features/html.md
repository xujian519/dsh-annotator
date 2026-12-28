# HTML annotation

## Sub-features

- HTML/HTM rendered in a same-origin, script-disabled sandbox iframe at fixed 1024 px width with injected CSP `default-src 'none'`.
- Element pick (`G`) anchors a `rect` mark to the clicked element (`anchor.selector`, tag/text/id), optionally with `anchor.diagnostics`.
- Text quote (`Q`) anchors to selected text (`anchor.kind: "text"`, `quote`, `rects`).
- HTML saves only the annotation sidecar (`<name>.html.annot.json`), never a review image or PDF.

## How to get to it (user POV)

Put an `.html` file in the isolated workspace, open it from `工作区文件`; the plugin renders it statically. Click `标注`, use `点选` or `选文字` tools, hover/click or drag-select inside the rendered frame, fill the bubble, and `仅保存`/send.

## Driving it with Playwright/Chromium

- The rendered document lives in a same-origin iframe; read its layout via `iframe.contentDocument` from the page or drive coordinates from element bounding boxes in the frame.
- After mouseup on a text selection, the parent reads the frame selection; verify `marks[].anchor.quote` and `rects` in the saved sidecar.
- Element pick hover shows `.da-pick-hover` over the hovered element.

## Gotchas

- The iframe has no `allow-scripts` and a restrictive CSP; scripts in the HTML never execute and relative images/styles do not load. Do not expect dynamic content.
- Headless Chromium does not ACK CDP mouse-move events targeted into the no-script iframe; do not wait on that ACK — the selection/mouseup still completes.
- Do not add `allow-scripts`, loosen CSP, or switch to `srcDoc`/`blob:` to make scripted content annotatable (architecture red line).
- Only the sidecar is written; there is no annotated-image artifact for HTML.
