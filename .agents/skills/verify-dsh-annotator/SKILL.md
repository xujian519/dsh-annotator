---
name: verify-dsh-annotator
description: Drive the real dsh-annotator plugin inside an isolated real DSH web host with real Chromium (Playwright). Use when you need end-to-end proof that an image/SVG/PDF/HTML/Office annotation journey, sidecar write, or send-to-chat works after a change.
---

# verify-dsh-annotator

Real surface: the `dsh-annotator` third-party plugin loaded into a real DSH web host — upstream DSH (`/Users/xujian/projects/deepseek-harness`, run from source) or the installed DSH Patent build (`DSH_TARGET=patent`) — and driven through the right-sidebar document preview in Chromium. Unit tests (jsdom) are not a substitute for this skill.

All instances are isolated: `DSH_HOME=/tmp/va-<run-id>`, a copied profile that links this repo (`link:<repo>`), and a pre-seeded workspace registry pointing at a scratch directory under `/tmp/va-<run-id>/workspace` (never the real `~/Documents` default workspace). Evidence goes to `artifacts/verify/<run-id>/` (gitignored).

## Launch

1. Build the plugin from the repo root: `pnpm run build`.
2. Start an isolated DSH instance:

   ```sh
   .agents/skills/verify-dsh-annotator/scripts/launch.sh <run-id> [port]              # upstream DSH checkout (default)
   DSH_TARGET=patent .agents/skills/verify-dsh-annotator/scripts/launch.sh <run-id>    # installed DSH Patent backend
   ```

   Default port is `3299`. `DSH_TARGET=upstream` runs the DSH source checkout at `DSH_REPO` (default `/Users/xujian/projects/deepseek-harness`) through tsx. `DSH_TARGET=patent` runs the installed backend at `DSH_BACKEND` (default `~/.local/lib/dsh/backend`, the one `~/.local/bin/dsh` launches) with the Node it ships; it seeds the v2 workspace registry Patent reads (`path` on the workspace, registered under its **real path**, because Patent refuses a workspace whose cwd resolves to anything else) instead of upstream's v3 one. The script writes `/tmp/va-<run-id>/{meta.json,url.txt,dsh.pid,dsh.log}` and prints the tokenized URL (`http://127.0.0.1:<port>/?token=...`), the isolated workspace path, and the evidence directory; `meta.json` records `target`.
3. Ready means `dsh web: http://...` appeared in the log and `doctor.sh` passes. Host-half changes require a relaunch (Node caches imported modules); client-half changes only need `pnpm run build` + page reload.

Teardown: `scripts/cleanup.sh <run-id>` (kills only the recorded PID, copies `dsh.log` into evidence, removes `/tmp/va-<run-id>`).

## Doctor

```sh
.agents/skills/verify-dsh-annotator/scripts/doctor.sh <run-id>
```

Read-only; exits non-zero if any check fails: meta present, recorded PID alive, tokenized URL returns HTTP 200, repo `lib/index.js` + `lib/client.js` built, profile links this repo, log has the ready line.

## Drive

Harness: Python Playwright with the locally installed Google Chrome (`CHROME_PATH` overrides it; default `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`). On this machine invoke the Python that has Playwright installed: `/opt/homebrew/bin/python3.11` (plain `python3` has no `playwright` module).

Common UI path inside the real DSH web host:

1. `page.goto(url)`, then `scripts/shell.py`'s `enter_shell(page)` does everything up to the file tree on either host: it closes DSH Patent's first-run "开始使用" gate (button `关闭`, then Escape), opens the seeded workspace when Patent asks (`选择工作区` → `verify-workspace`), clicks `button[aria-label="打开右侧边栏"]` and then the button matching `工作区文件`. Upstream shows neither the gate nor the workspace picker, so those steps are skipped by visibility checks, and a reload inside an unlocked context costs nothing. Every driver goes through it; a new driver should too.
2. Click the file name in the tree.
3. Wait for `.da-root`; images/SVG/PDF/Office start in view mode: click `button[aria-label="标注"]` (exact) to reveal the toolbar and `svg.da-overlay`.
4. Tool buttons are found by ARIA labels (`选择`, `箭头`, `框选`, `圈选`, `手绘`, `文字`, and v3 adds `高亮`, `遮挡`); color/width buttons use `颜色`/`线宽`.
5. Draw by `mouse.move/down/move(steps)/up` over the `svg.da-overlay` bounding box. Saving is `仅保存`; sending is the primary button `.da-primary-btn` (accessible name `保存并提交给智能体`; visible footer text is `发送 N 条到会话`).
6. v3 selection editing: click `选择`, click a mark card (`.da-mark .da-mark-text`), then drag `circle.da-handle[data-handle="mid|p0|p1|nw|ne|se|sw"]`. The inline composer can cover a handle if the drag target lands under it; keep mid-handle drag targets outside the composer box in automated runs.
7. Sending to chat wakes a real DSH session whose agent may edit the annotated file in the isolated workspace; use a unique fixture filename per run and a fresh browser context per format/file so background session edits do not race the script.

Run the built-in scenarios (all create their own unique fixtures):

```sh
/opt/homebrew/bin/python3.11 .agents/skills/verify-dsh-annotator/scripts/drive.py <run-id> --scenario smoke
/opt/homebrew/bin/python3.11 .agents/skills/verify-dsh-annotator/scripts/v3-live.py <run-id>
/opt/homebrew/bin/python3.11 .agents/skills/verify-dsh-annotator/scripts/acceptance.py <run-id>
```

- `smoke` — draws one arrow on `smoke.png`, saves, asserts sidecar + annotated PNG + clean console.
- `v3-live.py` — full v3 SVG journey (7 kinds, 7 colors/auto intent color, 3 widths, select move/resize/bend/Shift-curve, draft reload recovery, review-sheet two tabs, save, send, badge pop + reduced-motion, clean console) and writes `artifacts/verify/<run-id>/live/result.json`.
- `acceptance.py` — final multi-format journey across PNG, SVG, PDF, HTML and Office docx (3 marks each, sidecar, annotated PNG/PDF, native PDF annots, HTML only sidecar, review native names, sent status, delivery as the wire shows it, persisted chat message, clean console) and writes `artifacts/verify/<run-id>/acceptance/result.json`. Delivery is asserted on the network, never on the plugin's own text: on PDF/Office the `POST /api/session/uploadFileBinary` answer must be 200 and the `POST /api/session/prompt` body must start with a `file` part carrying a `receiptId`; the body's `.da-status` line must carry no "未能随消息发送"/"was not attached"; the other formats must upload nothing and claim no attachment. `<kind>-prompt.json` records what was sent. The `.da-toast` check alone is blind to attachment failures.
- `continuous.py` — continuous-scroll journey on a 20-page PDF and a 3-page DOCX (stacked slots, wheel scroll across pages, page indicator and prev/next, marks on pages 1 and 5 with text-layer anchor, zoom, cross-page undo/redo, draft reload on page 5, review preview, sidecar page/coordinates, annotated PDF, send persistence, clean console) and writes `artifacts/verify/<run-id>/continuous/result.json`.

## Evidence

Evidence directory: `<repo>/artifacts/verify/<run-id>/`, named by the skill, preserved across cleanup. A proof must contain:

- Screenshots of the action and the resulting state (`*.png`).
- The actual sidecar/derived file read back from disk (`*.annot.json`, `*.annotated.png`/`.pdf`) or copied JSON.
- Console/pageerror log (filter sandbox-blocked noise from the no-script HTML iframe).
- A `result.json` with explicit boolean checks; exit non-zero when any check fails.

Proof standards: drive the real UI path (pointer/keyboard events), never internal setters or test-only endpoints; assert side effects on disk (sidecar next to the document, derived image/PDF, no unexpected extra files) and, for send-to-chat, the message actually delivered to the session; boundaries like `fetch` are real because the DSH host serves the plugin routes.

## Cleanup

```sh
.agents/skills/verify-dsh-annotator/scripts/cleanup.sh <run-id>
```

Never kills by process name; only the PID in `/tmp/va-<run-id>/dsh.pid`. Deletes the isolated DSH_HOME and temp HOME, copies the host log into the evidence directory, and never deletes evidence.

## Helpers

- `scripts/launch.sh <run-id> [port]` — create isolated profile + start DSH (`DSH_TARGET=patent` for the installed DSH Patent backend).
- `scripts/shell.py` — `enter_shell(page)`: from a fresh `goto(url)` to the right sidebar's file tree, on either host generation; what every driver calls before it clicks a file.
- `scripts/doctor.sh <run-id>` — read-only instance health check.
- `scripts/drive.py <run-id> [--scenario smoke]` — example end-to-end driver (image arrow → save).
- `scripts/v3-live.py <run-id>` — v3 SVG full journey driver.
- `scripts/acceptance.py <run-id>` — multi-format final acceptance driver (PNG/SVG/PDF/HTML/Office).
- `scripts/perf.py <run-id> --file <workspace-relative-file> [--runs 5] [--out perf.json]` — open-to-ready timings + long tasks.
- `scripts/continuous-perf.py <run-id> --file <workspace-relative-file> [--runs 5] [--out file]` — 20-page PDF open-to-ready median, rAF scroll frame p95/max, and long tasks (fails above 100 ms long task or 33 ms frame p95).
- `scripts/open-inpage.py <run-id> --file <workspace-relative-file> [--repeat 9] [--out open-inpage.json]` — open-to-ready recorded inside the page (a MutationObserver timestamps `.da-root` and the first figure), independent of frames and of Playwright's polling; this is the tool for A/B on open time. Writes `<evidence>/perf/<out>`.
- Both perf drivers time from the file click and wait for `.da-root` with `wait_for_function` (frame polling), never `wait_for_selector`: Playwright 1.56 polls a selector at 0/20/50/100/100/500 ms and then every 500 ms, so it reported every open that became ready between 270 ms and 770 ms as ~770–830 ms (a 20-page PDF that is ready at ~230 ms read as 825 ms; measured in-page with a MutationObserver in `open-inpage.*.json` under the run's `perf/`).
- When a driver's geometry must stay inside what the stage shows (upstream's sidebar is narrower than the 1024 px HTML surface), take fractions of the overlay's visible part: `acceptance.py`'s `overlay_box` clips the overlay to `.da-stage` before converting fractions to points.
- `scripts/perf-v3.py --meta <meta.json> --role baseline|current --out <file>` — v3 interaction probes (pen/handle/move drag p95 + rAF slow frames + long tasks, badge roundtrip, shortcut/review modal open, draft restore increment and sync setItem count). Run `--role baseline` against the trunk instance first; never invent baseline numbers.
- `scripts/cleanup.sh <run-id>` — teardown preserving evidence.

Feature map lives in `features/README.md`; start there when driving a specific document type or the send-to-chat path.
