#!/usr/bin/env python3
"""Measure continuous-scroll open latency and scrolling frame health.

Usage:
  python3.11 scripts/continuous-perf.py <run-id> --file <workspace-relative-file> [--runs 5] [--out perf-scroll.json]

Records open-to-ready (until the first stacked page image is visible and .da-root
has height), then scrolls from top to bottom across rAF frames and records frame
intervals and long tasks. Writes a JSON result used for baseline/current tables.
"""
import argparse
import json
import statistics
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

import shell

CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
INIT_LONGTASKS = """
window.__vaLongTasks = [];
try {
  const obs = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) window.__vaLongTasks.push(e.duration);
  });
  obs.observe({ entryTypes: ['longtask'] });
} catch (e) {}
"""

SCROLL_PROBE = """
async () => {
  const stage = document.querySelector('.da-stage');
  const max = Math.max(0, stage.scrollHeight - stage.clientHeight);
  const frames = [];
  let prev = performance.now();
  const total = 120;
  for (let i = 0; i <= total; i++) {
    await new Promise(resolve => requestAnimationFrame(resolve));
    const now = performance.now();
    frames.push(now - prev);
    prev = now;
    stage.scrollTop = Math.round(max * i / total);
    stage.dispatchEvent(new Event('scroll'));
  }
  await new Promise(resolve => setTimeout(resolve, 250));
  return {
    frames: frames.slice(1),
    scrollHeight: stage.scrollHeight,
    clientHeight: stage.clientHeight,
    longTasks: window.__vaLongTasks || [],
  };
}
"""


def pct(values, fraction):
    if not values:
        return 0.0
    ordered = sorted(values)
    return round(ordered[max(0, min(len(ordered) - 1, int(round(fraction * len(ordered))) - 1))], 1)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("run_id")
    ap.add_argument("--file", required=True)
    ap.add_argument("--runs", type=int, default=5)
    ap.add_argument("--out", default="continuous-perf.json")
    args = ap.parse_args()
    meta = json.loads(Path(f"/tmp/va-{args.run_id}/meta.json").read_text())

    ready = []
    frame_p95 = []
    frame_max = []
    long_tasks = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path=CHROME)
        for _ in range(args.runs):
            page = browser.new_page(viewport={"width": 1440, "height": 900})
            page.add_init_script(INIT_LONGTASKS)
            page.goto(meta["url"])
            # The shell entry (first-run gate, workspace choice, sidebar) is not part of the measurement.
            shell.enter_shell(page, settle_ms=1200)
            page.evaluate("() => { window.__vaLongTasks = [] }")
            started = time.perf_counter()
            page.get_by_role("button", name=args.file, exact=True).click()
            # Not wait_for_selector: Playwright 1.56 polls a selector at 0/20/50/100/100/500 ms
            # and then every 500 ms, so a root appearing between 270 and 770 ms is only seen at
            # ~770 ms. Frame polling sees it within a frame; the open time must not inherit the backoff.
            page.wait_for_function("() => document.querySelector('.da-root') !== null", timeout=15000)
            page.wait_for_function(
                "() => { const el = document.querySelector('.da-root'); const img = document.querySelector('.da-stage img.da-figure'); return el && el.getBoundingClientRect().height > 100 && img && img.getBoundingClientRect().height > 100 }",
                timeout=20000,
            )
            ready.append(round((time.perf_counter() - started) * 1000, 1))
            page.wait_for_timeout(300)
            probe = page.evaluate(SCROLL_PROBE)
            frame_p95.append(pct(probe["frames"], 0.95))
            frame_max.append(round(max(probe["frames"]) if probe["frames"] else 0, 1))
            long_tasks.extend(probe["longTasks"])
            page.close()
        browser.close()

    result = {
        "file": args.file,
        "runs": args.runs,
        "readyMs": ready,
        "medianReadyMs": round(statistics.median(ready), 1),
        "frameP95Ms": frame_p95,
        "worstFrameP95Ms": max(frame_p95) if frame_p95 else 0,
        "frameMaxMs": frame_max,
        "maxLongTaskMs": round(max(long_tasks), 1) if long_tasks else 0,
        "longTasks": [round(x, 1) for x in long_tasks],
    }
    Path(args.out).write_text(json.dumps(result, ensure_ascii=False, indent=2))
    print(json.dumps(result, ensure_ascii=False, indent=2))
    if result["maxLongTaskMs"] > 100 or result["worstFrameP95Ms"] > 33:
        sys.exit(1)


if __name__ == "__main__":
    main()
