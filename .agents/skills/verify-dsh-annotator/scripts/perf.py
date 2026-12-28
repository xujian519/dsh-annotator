#!/usr/bin/env python3
"""Measure open-to-ready latency of a workspace file in the real DSH UI.

Usage:
  python3 scripts/perf.py <run-id> --file <workspace-relative-file> [--runs 5] [--out perf.json]

Each run reloads the DSH URL, opens the file from the right-sidebar file tree,
and records wall-clock time from the file click until the annotator root
(`.da-root`) is attached and sized. Long tasks are collected with
PerformanceObserver('longtask') from navigation start.
"""
import argparse
import json
import os
import re
import statistics
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

CHROME = os.environ.get(
    "CHROME_PATH", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
)

INIT_LONGTASKS = """
window.__vaLongTasks = [];
try {
  const obs = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) window.__vaLongTasks.push(e.duration);
  });
  obs.observe({ entryTypes: ['longtask'] });
} catch (e) {}
"""


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("run_id")
    parser.add_argument("--file", required=True)
    parser.add_argument("--runs", type=int, default=5)
    parser.add_argument("--out", default="perf.json")
    args = parser.parse_args()

    meta_path = Path(f"/tmp/va-{args.run_id}/meta.json")
    if not meta_path.exists():
        sys.exit(f"missing {meta_path}; run scripts/launch.sh {args.run_id} first")
    meta = json.loads(meta_path.read_text())
    evidence = Path(meta["evidence"])
    evidence.mkdir(parents=True, exist_ok=True)

    timings = []
    longtasks = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path=CHROME)
        for _ in range(args.runs):
            page = browser.new_page(viewport={"width": 1440, "height": 900})
            page.add_init_script(INIT_LONGTASKS)
            page.goto(meta["url"])
            page.wait_for_timeout(1200)
            page.get_by_role("button", name="打开右侧边栏").click()
            page.wait_for_timeout(250)
            page.get_by_role("button", name=re.compile("工作区文件")).click()
            page.wait_for_timeout(350)
            page.evaluate("() => { window.__vaLongTasks = [] }")
            started = time.perf_counter()
            page.get_by_role("button", name=args.file, exact=True).click()
            page.wait_for_selector(".da-root", timeout=15000)
            page.wait_for_function(
                "() => { const el = document.querySelector('.da-root'); return el && el.getBoundingClientRect().height > 100 }",
                timeout=15000,
            )
            timings.append(round((time.perf_counter() - started) * 1000, 1))
            page.wait_for_timeout(300)
            longtasks.extend(page.evaluate("() => window.__vaLongTasks || []"))
            page.close()
        browser.close()

    sorted_t = sorted(timings)
    result = {
        "file": args.file,
        "runs": args.runs,
        "readyMs": timings,
        "medianMs": round(statistics.median(timings), 1),
        "p95Ms": sorted_t[max(0, int(round(0.95 * len(sorted_t))) - 1)],
        "maxLongTaskMs": round(max(longtasks), 1) if longtasks else 0,
        "longTasks": [round(x, 1) for x in longtasks],
    }
    out = Path(args.out)
    if not out.is_absolute():
        out = evidence / out
    out.write_text(json.dumps(result, ensure_ascii=False, indent=2))
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
