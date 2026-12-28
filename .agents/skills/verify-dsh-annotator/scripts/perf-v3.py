#!/usr/bin/env python3
"""Measure v3 interaction probes in a real DSH + Chromium instance.

Usage:
  python3 scripts/perf-v3.py --meta /tmp/va-<run-id>/meta.json --role baseline --out perf-baseline.json
  python3 scripts/perf-v3.py --meta /tmp/va-<run-id>/meta.json --role current  --out perf.json
"""
import argparse
import hashlib
import json
import os
import statistics
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

CHROME = os.environ.get("CHROME_PATH", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")

INIT_LONG = """
window.__vaLong = [];
try {
  const obs = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) window.__vaLong.push(e.duration);
  });
  obs.observe({ entryTypes: ['longtask'] });
} catch (e) {}
"""

MOVE_PROBE = """(selector) => {
  const svg = document.querySelector(selector || 'svg.da-overlay');
  const p = window.__vaMove = { moves: [], frames: [], long: [], running: true };
  svg.addEventListener('pointermove', e => p.moves.push(e.timeStamp), true);
  let last = performance.now();
  const loop = (t) => {
    if (!p.running) return;
    p.frames.push(t - last);
    last = t;
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}"""

STOP_MOVE = """() => {
  const p = window.__vaMove;
  p.running = false;
  const moves = p.moves.slice(1).map((t, i) => t - p.moves[i]);
  moves.sort((a, b) => a - b);
  const p95 = moves.length ? moves[Math.min(moves.length - 1, Math.ceil(0.95 * moves.length) - 1)] : 0;
  let consecutive = 0, maxConsecutive = 0;
  for (const f of p.frames) {
    if (f > 33) { consecutive += 1; maxConsecutive = Math.max(maxConsecutive, consecutive); }
    else consecutive = 0;
  }
  return { moves: p.moves.length, p95Ms: Math.round(p95 * 10) / 10,
    maxFrameMs: Math.round(Math.max(0, ...p.frames) * 10) / 10,
    maxConsecutiveSlowFrames: maxConsecutive,
    longTasksMs: (window.__vaLong || []).map(x => Math.round(x * 10) / 10) };
}"""

BADGE_PROBE = """() => {
  window.__vaBadge = null;
  const start = () => {
    const t0 = performance.now();
    const tick = () => {
      const el = document.querySelector('.da-badge');
      if (el && el.getBoundingClientRect().width > 0) { window.__vaBadge = { ms: performance.now() - t0, pop: el.classList.contains('da-badge-pop') }; return; }
      if (performance.now() - t0 > 3000) { window.__vaBadge = { ms: -1, pop: false }; return; }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };
  document.addEventListener('pointerup', start, { capture: true, once: true });
}"""

OPEN_PROBE = """([selector, trigger]) => {
  window.__vaOpen = null;
  const begin = () => {
    const t0 = performance.now();
    const tick = () => {
      const el = document.querySelector(selector);
      if (el && el.getBoundingClientRect().width > 0) { window.__vaOpen = performance.now() - t0; return; }
      if (performance.now() - t0 > 5000) { window.__vaOpen = -1; return; }
      requestAnimationFrame(tick);
    };
    tick();
  };
  const onDown = (e) => {
    const t = e.target;
    if (trigger === 'review' && t && t.closest && t.closest('.da-review-btn')) begin();
  };
  const onKey = (e) => { if (trigger === 'shortcut' && e.key === '?') begin(); };
  document.addEventListener('pointerdown', onDown, true);
  window.addEventListener('keydown', onKey, true);
}"""


def open_file(page, meta, name, wait_ms=900):
    page.goto(meta["url"])
    page.wait_for_timeout(1300)
    if page.get_by_role("button", name="打开右侧边栏").is_visible():
        page.get_by_role("button", name="打开右侧边栏").click()
        page.wait_for_timeout(300)
    page.get_by_role("button", name="工作区文件").first.click()
    page.wait_for_timeout(400)
    page.get_by_role("button", name=name, exact=True).first.click()
    page.wait_for_selector(".da-root", timeout=15000)
    page.wait_for_timeout(wait_ms)


def annotate(page):
    pressed = page.get_by_role("button", name="标注", exact=True).get_attribute("aria-pressed")
    if pressed != "true":
        page.get_by_role("button", name="标注", exact=True).click()
        page.wait_for_timeout(300)


def overlay_box(page):
    b = page.locator("svg.da-overlay").bounding_box()
    assert b, "no overlay"
    return b


def mp(box, x, y):
    return box["x"] + x / 800 * box["width"], box["y"] + y / 600 * box["height"]


def run_pen_drag(browser, meta):
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    page.add_init_script(INIT_LONG)
    try:
        open_file(page, meta, "perf-drag.svg")
        annotate(page)
        page.get_by_role("button", name="手绘", exact=True).click()
        page.wait_for_timeout(150)
        page.evaluate("() => { window.__vaLong = [] }")
        b = overlay_box(page)
        a = mp(b, 150, 220)
        c = mp(b, 480, 320)
        page.evaluate(MOVE_PROBE, "svg.da-overlay")
        page.mouse.move(*a)
        page.mouse.down()
        page.mouse.move(*c, steps=60)
        page.mouse.up()
        page.wait_for_timeout(200)
        return page.evaluate(STOP_MOVE)
    finally:
        page.close()


def run_handle_drag(browser, meta, mode):
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    page.add_init_script(INIT_LONG)
    try:
        open_file(page, meta, "perf-drag.svg")
        annotate(page)
        page.get_by_role("button", name="箭头", exact=True).click()
        page.wait_for_timeout(120)
        b = overlay_box(page)
        a = mp(b, 150, 280)
        c = mp(b, 380, 280)
        page.mouse.move(*a)
        page.mouse.down()
        page.mouse.move(*c, steps=10)
        page.mouse.up()
        page.wait_for_timeout(300)
        page.locator(".da-composer-text").press("Enter")
        page.wait_for_timeout(200)
        page.get_by_role("button", name="选择", exact=True).click()
        page.wait_for_timeout(150)
        page.locator(".da-mark .da-mark-text").first.click()
        page.wait_for_timeout(350)
        if mode == "handle":
            el = page.locator('.da-handle[data-handle="mid"]')
            assert el.count() == 1, "no mid handle"
            hb = el.bounding_box()
            sx, sy = hb["x"] + hb["width"] / 2, hb["y"] + hb["height"] / 2
            tx, ty = mp(b, 265, 380)
        else:
            # drag the arrow line itself upward
            sx, sy = mp(b, 265, 280)
            tx, ty = mp(b, 265, 200)
        page.evaluate("() => { window.__vaLong = [] }")
        page.evaluate(MOVE_PROBE, "svg.da-overlay")
        page.mouse.move(sx, sy)
        page.mouse.down()
        page.mouse.move(tx, ty, steps=60)
        page.mouse.up()
        page.wait_for_timeout(300)
        return page.evaluate(STOP_MOVE)
    finally:
        page.close()


def run_badge(browser, meta, runs=5):
    values = []
    for _ in range(runs):
        page = browser.new_page(viewport={"width": 1440, "height": 900})
        try:
            open_file(page, meta, "perf-drag.svg")
            annotate(page)
            page.get_by_role("button", name="箭头", exact=True).click()
            page.wait_for_timeout(120)
            b = overlay_box(page)
            a = mp(b, 100, 180)
            c = mp(b, 220, 240)
            page.evaluate(BADGE_PROBE)
            page.mouse.move(*a)
            page.mouse.down()
            page.mouse.move(*c, steps=5)
            page.mouse.up()
            page.wait_for_timeout(120)
            values.append(page.evaluate("() => window.__vaBadge"))
        finally:
            page.close()
    ms = [v["ms"] for v in values if v and v["ms"] >= 0]
    return {"runs": runs, "ms": [round(v, 1) for v in ms],
            "medianMs": round(statistics.median(ms), 1) if ms else -1,
            "popSeen": any(v and v.get("pop") for v in values)}


def run_open_modal(browser, meta, role, runs=5):
    values = []
    for _ in range(runs):
        page = browser.new_page(viewport={"width": 1440, "height": 900})
        try:
            open_file(page, meta, "perf-twenty.svg")
            annotate(page)
            if role == "baseline":
                page.evaluate(OPEN_PROBE, [".da-modal[role='dialog']", "shortcut"])
                page.keyboard.press("?")
            else:
                page.evaluate(OPEN_PROBE, [".da-review-modal", "review"])
                page.locator(".da-review-btn").click()
            page.wait_for_timeout(500)
            v = page.evaluate("() => window.__vaOpen")
            values.append(v)
        finally:
            page.close()
    ms = [round(v, 1) for v in values if v is not None and v >= 0]
    return {"runs": runs, "ms": ms, "medianMs": round(statistics.median(ms), 1) if ms else -1}


def run_draft(browser, meta, runs=5):
    ws = Path(meta["workspace"])
    fixture = ws / "perf-draft.svg"
    sidecar = ws / "perf-draft.svg.annot.json"
    for p in (ws / "perf-draft.svg.annotated.png", sidecar):
        if p.exists():
            p.unlink()
    fixture.write_text('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600"><rect width="800" height="600" fill="#ffffff"/></svg>')
    sha = hashlib.sha256(fixture.read_bytes()).hexdigest()
    canonical = str(fixture.resolve())
    marks = [{"id": f"d{i}", "kind": "arrow", "color": "#e5484d",
              "points": [[100 + i * 20, 100], [180 + i * 20, 200]], "text": f"draft {i}",
              "w": "mid", "auto": True, "no": i + 1, "intent": "fix", "status": "open"} for i in range(5)]
    draft = json.dumps({"v": 1, "sha256": sha, "marks": marks, "summary": "", "savedAt": "2026-12-28T00:00:00.000Z"}, ensure_ascii=False)

    def measure(with_draft):
        times = []
        for _ in range(runs):
            page = browser.new_page(viewport={"width": 1440, "height": 900})
            try:
                if with_draft:
                    page.add_init_script("window.localStorage.setItem(%s, %s)" % (json.dumps("dsh-annotator:draft:v1:" + canonical), json.dumps(draft)))
                page.goto(meta["url"])
                page.wait_for_timeout(1300)
                if page.get_by_role("button", name="打开右侧边栏").is_visible():
                    page.get_by_role("button", name="打开右侧边栏").click()
                    page.wait_for_timeout(300)
                page.get_by_role("button", name="工作区文件").first.click()
                page.wait_for_timeout(400)
                expected = 5 if with_draft else 0
                started = time.perf_counter()
                page.get_by_role("button", name="perf-draft.svg", exact=True).first.click()
                page.wait_for_function(
                    "(want) => { const r = document.querySelector('.da-root'); return r && r.getBoundingClientRect().height > 100 && document.querySelectorAll('.da-mark').length === want; }",
                    arg=expected, timeout=15000)
                times.append(round((time.perf_counter() - started) * 1000, 1))
            finally:
                page.close()
        return times

    without = measure(False)
    with_ = measure(True)

    # No synchronous draft write may happen during a 60-step pointermove drag.
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    try:
        page.add_init_script("""
          window.__sets = [];
          const orig = Storage.prototype.setItem;
          Storage.prototype.setItem = function(k, v) {
            if (String(k).includes('dsh-annotator:draft')) window.__sets.push(performance.now());
            return orig.call(this, k, v);
          };
          window.__drag = { down: null, up: null };
          document.addEventListener('pointerdown', e => {
            if (e.target && e.target.closest && e.target.closest('svg.da-overlay')) window.__drag.down = performance.now();
          }, true);
          document.addEventListener('pointerup', e => {
            if (e.target && e.target.closest && e.target.closest('svg.da-overlay')) window.__drag.up = performance.now();
          }, true);
        """)
        open_file(page, meta, "perf-draft.svg")
        annotate(page)
        page.get_by_role("button", name="手绘", exact=True).click()
        page.wait_for_timeout(120)
        b = overlay_box(page)
        page.mouse.move(*mp(b, 150, 220))
        page.mouse.down()
        page.mouse.move(*mp(b, 480, 320), steps=60)
        page.mouse.up()
        page.wait_for_timeout(400)
        sync = page.evaluate("""() => {
          const d = window.__drag;
          const during = window.__sets.filter(t => d.down !== null && d.up !== null && t >= d.down && t <= d.up);
          return { total: window.__sets.length, during: during.length };
        }""")
    finally:
        page.close()
    return {"withoutDraftMs": without, "withDraftMs": with_,
            "medianWithoutMs": round(statistics.median(without), 1),
            "medianWithMs": round(statistics.median(with_), 1),
            "medianIncrementMs": round(statistics.median(with_) - statistics.median(without), 1),
            "draftSetItems": sync}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--meta", required=True)
    ap.add_argument("--role", choices=["baseline", "current"], required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--runs", type=int, default=5)
    args = ap.parse_args()
    meta = json.loads(Path(args.meta).read_text())
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path=CHROME)
        try:
            result = {"role": args.role, "penDrag": run_pen_drag(browser, meta),
                      "badge": run_badge(browser, meta, args.runs)}
            if args.role == "baseline":
                result["shortcutModal"] = run_open_modal(browser, meta, "baseline", args.runs)
            else:
                result["handleDrag"] = run_handle_drag(browser, meta, "handle")
                result["moveDrag"] = run_handle_drag(browser, meta, "move")
                result["reviewModal"] = run_open_modal(browser, meta, "current", args.runs)
                result["draft"] = run_draft(browser, meta, args.runs)
        finally:
            browser.close()
    Path(args.out).write_text(json.dumps(result, ensure_ascii=False, indent=2))
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
