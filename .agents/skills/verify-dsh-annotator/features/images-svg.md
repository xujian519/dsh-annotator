# Images and SVG annotation

## Sub-features

- Raster images: PNG/JPEG/WebP/BMP/GIF/ICO. Draw arrow, rect, ellipse, pen, text (v3 adds highlight/mask), select/edit, save.
- SVG: same drawing tools plus element pick (`G`, `pick`) and element anchors.
- Save writes `<name>.<ext>.annot.json` and `<name>.<ext>.annotated.png` next to the source document; source bytes are untouched.

## How to get to it (user POV)

Open the DSH web host, open the right sidebar, choose `工作区文件`, click the image/SVG file in the isolated workspace. The preview opens in view mode; click `标注` to enter annotation mode. Draw on the document, then click `仅保存` (or the send button).

## Driving it with Playwright/Chromium

Use `scripts/drive.py --scenario smoke` as the canonical example:

- `.da-root` attaches after the file button is clicked.
- `button[aria-label="标注"]` switches to annotation mode and mounts `svg.da-overlay`.
- Pointer drag on `svg.da-overlay` with the default `箭头` tool creates a mark.
- `button` text `仅保存` saves; afterwards assert `workspace/<file>.annot.json` has the expected `marks` and `workspace/<file>.annotated.png` exists.

For SVG element pick: click the `点选`-capable button (ARIA `点选` when mediaType is SVG/HTML), hover an SVG element, click, save, and verify `marks[].anchor.tag`/`selector` in the sidecar.

## Gotchas

- The workspace path in `file.figure.path` may resolve through macOS `/private/tmp`; read the real path from `meta.json` / glob the workspace.
- Screenshot coordinates depend on the right sidebar width (full tier at 1440×900 viewport); use `locator('svg.da-overlay').bounding_box()` instead of hard-coded page pixels.
- Drawing a non-pen shape shorter than 4 px is discarded by `Canvas.finish`.
- The HTML iframe/no-script sandbox can log sandbox-blocked noise; ignore only those entries.
