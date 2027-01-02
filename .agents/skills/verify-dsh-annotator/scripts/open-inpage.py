#!/usr/bin/env python3
"""Measure open-to-ready inside the page, independent of frames and of Playwright's polling.

Usage:
  python3.11 scripts/open-inpage.py <run-id> --file <workspace-relative-file> [--repeat 9] [--out open-inpage.json]

A MutationObserver records performance.now() when `.da-root` is attached and when
the first page/figure image enters the DOM; the driver's own wait is timed for
comparison. Use this for A/B on open time: `perf.py`/`continuous-perf.py` time a
Playwright wait (frame polling, one frame late), which cannot separate changes
smaller than a frame, and `wait_for_selector` must never be timed (see SKILL.md).
"""
import argparse
import json
import statistics
from pathlib import Path

from playwright.sync_api import sync_playwright

import shell

CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
READY = "() => { const img = document.querySelector('.da-stage img.da-figure, svg.da-overlay'); return img && img.getBoundingClientRect().height > 100 }"
WATCH = """() => {
  window.__vaWatch = { rootAt: null, imgAt: null, start: performance.now() };
  const w = window.__vaWatch;
  const note = () => {
    if (w.rootAt === null && document.querySelector('.da-root')) w.rootAt = performance.now();
    if (w.imgAt === null && document.querySelector('.da-stage img.da-figure, svg.da-overlay')) w.imgAt = performance.now();
  };
  new MutationObserver(note).observe(document.body, { childList: true, subtree: true });
  note();
}"""


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("run_id")
    parser.add_argument("--file", required=True)
    parser.add_argument("--repeat", type=int, default=9)
    parser.add_argument("--out", default="open-inpage.json")
    args = parser.parse_args()
    meta = json.loads(Path(f"/tmp/va-{args.run_id}/meta.json").read_text())
    evidence = Path(meta["evidence"])
    (evidence / "perf").mkdir(parents=True, exist_ok=True)

    runs = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path=CHROME)
        for _ in range(args.repeat):
            page = browser.new_page(viewport={"width": 1440, "height": 900})
            page.goto(meta["url"])
            shell.enter_shell(page, settle_ms=1200)
            page.evaluate(WATCH)
            page.get_by_role("button", name=args.file, exact=True).click()
            page.wait_for_function(READY, timeout=20000)
            page.wait_for_timeout(200)
            watch = page.evaluate("() => window.__vaWatch")
            runs.append({
                "rootInsertedMs": round(watch["rootAt"] - watch["start"], 1) if watch["rootAt"] is not None else None,
                "figureInsertedMs": round(watch["imgAt"] - watch["start"], 1) if watch["imgAt"] is not None else None,
            })
            page.close()
        browser.close()

    def median(key: str) -> float:
        values = [run[key] for run in runs if run[key] is not None]
        return round(statistics.median(values), 1) if values else 0.0

    result = {
        "target": meta.get("target"),
        "file": args.file,
        "repeat": args.repeat,
        "runs": runs,
        "median": {"rootInsertedMs": median("rootInsertedMs"), "figureInsertedMs": median("figureInsertedMs")},
    }
    out = Path(args.out)
    if not out.is_absolute():
        out = evidence / "perf" / out
    out.write_text(json.dumps(result, ensure_ascii=False, indent=2))
    print(json.dumps({"target": result["target"], "median": result["median"]}, ensure_ascii=False))


if __name__ == "__main__":
    main()
