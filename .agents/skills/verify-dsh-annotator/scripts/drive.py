#!/usr/bin/env python3
"""Drive a running verify-dsh-annotator instance with real Chromium (Playwright).

Usage:
  python3 scripts/drive.py <run-id> [--scenario smoke]

Scenarios:
  smoke  Create/overwrite smoke.png in the isolated workspace, open it in the
         real DSH right sidebar, draw one arrow, save, and verify the sidecar
         and review PNG on disk.
"""
import argparse
import json
import os
import re
import struct
import sys
import zlib
from pathlib import Path

from playwright.sync_api import sync_playwright

CHROME = os.environ.get(
    "CHROME_PATH", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
)


def write_png(path: Path, width: int = 800, height: int = 600) -> None:
    """Write a plain white RGB PNG using only the standard library."""
    rows = b"".join(b"\x00" + b"\xff\xff\xff" * width for _ in range(height))

    def chunk(tag: bytes, data: bytes) -> bytes:
        body = tag + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    path.write_bytes(
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(rows, 6))
        + chunk(b"IEND", b"")
    )


def load_meta(run_id: str) -> dict:
    meta_path = Path(f"/tmp/va-{run_id}/meta.json")
    if not meta_path.exists():
        sys.exit(f"missing {meta_path}; run scripts/launch.sh {run_id} first")
    return json.loads(meta_path.read_text())


def open_workspace_file(page, name: str) -> None:
    page.get_by_role("button", name="打开右侧边栏").click()
    page.wait_for_timeout(300)
    page.get_by_role("button", name=re.compile("工作区文件")).click()
    page.wait_for_timeout(400)
    page.get_by_role("button", name=name, exact=True).first.click()
    page.wait_for_selector(".da-root", timeout=15000)
    page.wait_for_timeout(600)


def draw_arrow(page) -> None:
    page.get_by_role("button", name="标注", exact=True).click()
    page.wait_for_selector("svg.da-overlay", timeout=10000)
    page.wait_for_timeout(400)
    box = page.locator("svg.da-overlay").bounding_box()
    if not box:
        raise RuntimeError("svg.da-overlay has no bounding box")
    x0 = box["x"] + box["width"] * 0.30
    y0 = box["y"] + box["height"] * 0.35
    x1 = box["x"] + box["width"] * 0.65
    y1 = box["y"] + box["height"] * 0.55
    page.mouse.move(x0, y0)
    page.mouse.down()
    page.mouse.move((x0 + x1) / 2, (y0 + y1) / 2, steps=5)
    page.mouse.move(x1, y1, steps=5)
    page.mouse.up()
    page.wait_for_timeout(400)


def filter_log(entry: dict) -> bool:
    text = entry.get("text", "")
    return "sandbox" not in text.lower() or "blocked" not in text.lower()


def scenario_smoke(run_id: str, meta: dict) -> dict:
    workspace = Path(meta["workspace"])
    evidence = Path(meta["evidence"])
    evidence.mkdir(parents=True, exist_ok=True)
    fixture = workspace / "smoke.png"
    write_png(fixture)
    for leftover in (
        workspace / "smoke.png.annot.json",
        workspace / "smoke.png.annotated.png",
    ):
        if leftover.exists():
            leftover.unlink()

    logs = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path=CHROME)
        page = browser.new_page(viewport={"width": 1440, "height": 900})
        page.on("console", lambda m: logs.append({"type": m.type, "text": m.text}))
        page.on("pageerror", lambda e: logs.append({"type": "pageerror", "text": str(e)}))
        page.goto(meta["url"])
        page.wait_for_timeout(1800)
        open_workspace_file(page, "smoke.png")
        draw_arrow(page)
        page.screenshot(path=str(evidence / "smoke-arrow.png"))
        page.get_by_role("button", name="仅保存").click()
        page.wait_for_timeout(1200)
        page.screenshot(path=str(evidence / "smoke-saved.png"))
        browser.close()

    sidecar_path = workspace / "smoke.png.annot.json"
    review_path = workspace / "smoke.png.annotated.png"
    sidecar = json.loads(sidecar_path.read_text()) if sidecar_path.exists() else None
    marks = sidecar["marks"] if sidecar else []
    checks = {
        "sidecar_written": sidecar is not None,
        "one_arrow_mark": len(marks) == 1 and marks[0].get("kind") == "arrow",
        "two_points": bool(marks) and len(marks[0].get("points", [])) == 2,
        "review_png_written": review_path.exists() and review_path.stat().st_size > 0,
        "console_clean": not [entry for entry in logs if filter_log(entry) and entry["type"] in ("error", "pageerror")],
    }
    if sidecar is not None:
        (evidence / "smoke-sidecar.json").write_text(json.dumps(sidecar, ensure_ascii=False, indent=2))
    (evidence / "smoke-console.json").write_text(json.dumps(logs, ensure_ascii=False, indent=2))
    result = {"scenario": "smoke", "runId": run_id, "checks": checks, "passed": all(checks.values())}
    (evidence / "result.json").write_text(json.dumps(result, ensure_ascii=False, indent=2))
    return result


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("run_id")
    parser.add_argument("--scenario", default="smoke", choices=["smoke"])
    args = parser.parse_args()
    meta = load_meta(args.run_id)
    result = scenario_smoke(args.run_id, meta)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    if not result["passed"]:
        sys.exit(1)


if __name__ == "__main__":
    main()
