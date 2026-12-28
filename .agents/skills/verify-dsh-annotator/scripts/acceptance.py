#!/usr/bin/env python3
"""Final multi-format acceptance: PNG, SVG, PDF, HTML, Office docx.

Usage:
  python3.11 scripts/acceptance.py <run-id>
"""
import argparse
import json
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"


def fixtures(ws: Path, stamp: str):
    from PIL import Image, ImageDraw
    import fitz
    from docx import Document

    names = {}
    img = Image.new("RGB", (800, 600), "white")
    d = ImageDraw.Draw(img)
    d.rectangle([80, 80, 360, 220], outline="#2563eb", width=4, fill="#eaf2ff")
    d.text((100, 130), "Acceptance PNG", fill="#0f141b")
    d.ellipse([500, 300, 700, 500], outline="#e5484d", width=4)
    names["png"] = f"acc-{stamp}.png"
    img.save(ws / names["png"])

    names["svg"] = f"acc-{stamp}.svg"
    (ws / names["svg"]).write_text('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600"><rect x="80" y="80" width="240" height="140" rx="12" fill="#eaf2ff" stroke="#2563eb" stroke-width="2"/><text x="100" y="145" font-size="24" fill="#0f141b">Acceptance SVG</text><circle cx="600" cy="180" r="70" fill="#fde68a"/></svg>')

    names["pdf"] = f"acc-{stamp}.pdf"
    doc = fitz.open()
    page = doc.new_page(width=595, height=842)
    page.insert_text((72, 100), "Acceptance PDF report", fontsize=20)
    page.insert_text((72, 150), "This paragraph carries the review sample text for annotation.", fontsize=12)
    doc.save(ws / names["pdf"])
    doc.close()

    names["html"] = f"acc-{stamp}.html"
    (ws / names["html"]).write_text('''<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>验收报告</title><style>body{margin:0;font-family:-apple-system,"PingFang SC",sans-serif}.report{padding:24px}.card{border:1px solid #dadce0;border-radius:8px;padding:12px;width:260px;background:#fff3bf}.label{margin:0 0 6px;color:#5f6368;font-size:12px}#revenue{margin:0;font-size:24px;font-weight:700;color:#b35c00}</style></head><body><div class="report"><h1>月度经营概览</h1><div class="cards"><div class="card"><p class="label">本月收入</p><p id="revenue">128,000</p><p class="label">环比 +12%</p></div></div></div></body></html>''')

    names["office"] = f"acc-{stamp}.docx"
    doc = Document()
    doc.add_heading("Acceptance Office Sample", level=1)
    doc.add_paragraph("This paragraph carries the review sample text for annotation.")
    doc.add_paragraph("Second paragraph for the acceptance document.")
    table = doc.add_table(rows=2, cols=2)
    table.cell(0, 0).text = "指标"
    table.cell(0, 1).text = "数值"
    table.cell(1, 0).text = "Revenue"
    table.cell(1, 1).text = "128000"
    doc.save(ws / names["office"])
    return names


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("run_id")
    args = ap.parse_args()
    meta = json.loads(Path(f"/tmp/va-{args.run_id}/meta.json").read_text())
    ws = Path(meta["workspace"])
    ev = Path(meta["evidence"]) / "acceptance"
    ev.mkdir(parents=True, exist_ok=True)
    stamp = str(int(time.time()))[-6:]
    names = fixtures(ws, stamp)

    checks = {}
    logs = []

    def check(name, cond):
        checks[name] = bool(cond)
        if not cond:
            print("FAIL_CHECK", name)

    def open_file(page, name):
        page.goto(meta["url"])
        page.wait_for_timeout(1800)
        page.wait_for_selector('button[aria-label="打开右侧边栏"], button:has-text("工作区文件")', timeout=10000)
        if page.get_by_role("button", name="打开右侧边栏").is_visible():
            page.get_by_role("button", name="打开右侧边栏").click()
            page.wait_for_timeout(350)
        page.get_by_role("button", name="工作区文件").first.click()
        page.wait_for_timeout(450)
        page.get_by_role("button", name=name, exact=True).first.click()
        page.wait_for_selector(".da-root", timeout=20000)
        page.wait_for_timeout(1200)

    def annotate(page):
        btn = page.get_by_role("button", name="标注", exact=True).first
        btn.wait_for(timeout=10000)
        if btn.get_attribute("aria-pressed") != "true":
            btn.click()
            page.wait_for_timeout(400)

    def overlay_box(page):
        page.wait_for_selector("svg.da-overlay", timeout=15000)
        page.wait_for_timeout(250)
        return page.locator("svg.da-overlay").first.bounding_box()

    def drag_frac(page, x0, y0, x1, y1, steps=10):
        b = overlay_box(page)
        a = (b["x"] + x0 * b["width"], b["y"] + y0 * b["height"])
        c = (b["x"] + x1 * b["width"], b["y"] + y1 * b["height"])
        page.mouse.move(*a)
        page.mouse.down()
        page.mouse.move(*c, steps=steps)
        page.mouse.up()
        page.wait_for_timeout(250)

    def finish(page, text="", intent=None):
        page.wait_for_selector(".da-composer", timeout=5000)
        if intent:
            page.locator(".da-composer .da-intent-btn").filter(has_text=intent).click()
            page.wait_for_timeout(100)
        ta = page.locator(".da-composer-text")
        ta.click()
        ta.fill(text)
        page.wait_for_timeout(100)
        ta.press("Enter")
        page.wait_for_timeout(250)

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path=CHROME)
        for kind in ["png", "svg", "pdf", "html", "office"]:
            name = names[kind]
            ctx = browser.new_context(viewport={"width": 1440, "height": 900})
            page = ctx.new_page()
            page.on("console", lambda m, k=kind: logs.append({"kind": k, "type": m.type, "text": m.text}))
            page.on("pageerror", lambda e, k=kind: logs.append({"kind": k, "type": "pageerror", "text": str(e)}))
            try:
                open_file(page, name)
                annotate(page)
                note = f"验收-{kind}-{stamp}"
                page.get_by_role("button", name="箭头", exact=True).click()
                page.wait_for_timeout(120)
                drag_frac(page, 0.12, 0.30, 0.32, 0.20)
                finish(page, f"{note}-箭头", "建议")
                page.get_by_role("button", name="框选", exact=True).click()
                page.wait_for_timeout(120)
                drag_frac(page, 0.55, 0.56, 0.68, 0.68)
                finish(page, f"{note}-框选")
                page.get_by_role("button", name="遮挡", exact=True).click()
                page.wait_for_timeout(120)
                drag_frac(page, 0.72, 0.20, 0.86, 0.32)
                finish(page, f"{note}-遮挡")
                check(f"{kind}_three_marks", page.locator(".da-mark").count() == 3)
                page.screenshot(path=str(ev / f"{kind}-canvas.png"))

                page.get_by_role("button", name="仅保存", exact=True).first.click()
                page.wait_for_timeout(2000)
                sidecar_path = ws / f"{name}.annot.json"
                check(f"{kind}_sidecar", sidecar_path.exists())
                sidecar = json.loads(sidecar_path.read_text()) if sidecar_path.exists() else {}
                (ev / f"{kind}-sidecar.json").write_text(json.dumps(sidecar, ensure_ascii=False, indent=2))
                marks = sidecar.get("marks", [])
                check(f"{kind}_marks_saved", [m.get("kind") for m in marks] == ["arrow", "rect", "mask"])
                check(f"{kind}_notes_saved", all(note in (m.get("text") or "") for m in marks))
                if kind in ("png", "svg"):
                    check(f"{kind}_annotated_png", (ws / f"{name}.annotated.png").exists())
                    check(f"{kind}_no_pdf", not (ws / f"{name}.annotated.pdf").exists())
                elif kind == "html":
                    check("html_only_sidecar", not (ws / f"{name}.annotated.png").exists() and not (ws / f"{name}.annotated.pdf").exists())
                else:
                    pdf_path = ws / f"{name}.annotated.pdf"
                    check(f"{kind}_annotated_pdf", pdf_path.exists())
                    if pdf_path.exists():
                        import fitz
                        doc = fitz.open(pdf_path)
                        annots = [annot.type[1] for page_ in doc for annot in page_.annots()]
                        doc.close()
                        check(f"{kind}_native_annots", len(annots) == 3 and annots.count("Line") == 1 and annots.count("Square") == 2)
                    if kind == "office":
                        check("office_rendered_facts", sidecar.get("figure", {}).get("rendered", {}).get("via") == "officeKit")
                        check("office_page_count", sidecar.get("figure", {}).get("pageCount", 0) >= 1)

                if kind == "pdf":
                    before = sorted(p.name for p in ws.iterdir())
                    page.locator(".da-review-btn").click()
                    page.wait_for_selector(".da-review-modal", timeout=5000)
                    page.locator('.da-review-modal [data-review-tab="attach"]').click()
                    page.wait_for_timeout(250)
                    att = page.locator(".da-review-modal").inner_text()
                    check("pdf_review_native_names", "/Line（箭头外观流）" in att and "/Square（实心填充）" in att)
                    page.locator(".da-review-close").click()
                    page.wait_for_timeout(250)
                    check("pdf_review_no_file_writes", sorted(p.name for p in ws.iterdir()) == before)

                page.screenshot(path=str(ev / f"{kind}-saved.png"))
                if kind in ("pdf", "office"):
                    page.get_by_role("button", name="保存并提交给智能体", exact=True).click()
                else:
                    page.locator(".da-primary-btn").first.click()
                page.wait_for_timeout(2500)
                sidecar2 = json.loads(sidecar_path.read_text()) if sidecar_path.exists() else {}
                sent = [m for m in sidecar2.get("marks", []) if m.get("status") == "sent" and m.get("sentAt")]
                check(f"{kind}_sent_status", len(sent) == 3)
                toast = page.locator(".da-toast").inner_text() if page.locator(".da-toast").count() else ""
                check(f"{kind}_no_error_toast", "失败" not in toast and "error" not in toast.lower())
                page.screenshot(path=str(ev / f"{kind}-sent.png"))
                page.close()

                # A fresh tab in the same context lands on the conversation: assert the message persisted.
                page2 = ctx.new_page()
                page2.goto(meta["url"])
                page2.wait_for_timeout(2200)
                check(f"{kind}_message_delivered", note in page2.locator("body").inner_text())
                page2.close()
            finally:
                ctx.close()
        browser.close()

    errs = [e for e in logs if e["type"] in ("error", "pageerror") and not ("sandbox" in e["text"].lower() and "blocked" in e["text"].lower())]
    check("console_clean", not errs)
    result = {"checks": checks, "passed": all(checks.values()), "logs": logs}
    (ev / "result.json").write_text(json.dumps(result, ensure_ascii=False, indent=2))
    print(json.dumps({"checks": checks, "passed": result["passed"], "error_count": len(errs)}, ensure_ascii=False, indent=2))
    if not result["passed"]:
        sys.exit(1)


if __name__ == "__main__":
    main()
