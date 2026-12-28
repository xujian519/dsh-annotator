#!/usr/bin/env python3
"""Drive the continuous-scroll PDF/Office journey against an isolated DSH instance.

Usage:
  python3.11 scripts/continuous.py <run-id>

Creates a 20-page PDF and a multi-page DOCX, then checks stacked page slots,
cross-page scrolling, page indicator/jump, marks on pages 1 and 5 (with a text
anchor), zoom controls, document-level undo/redo, draft reload recovery, review
preview, save/annotated PDF, and send. Evidence goes to
artifacts/verify/<run-id>/continuous/.
"""
import argparse
import json
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"


def fixtures(ws: Path, stamp: str):
    import fitz
    from docx import Document
    from docx.enum.text import WD_BREAK

    pdf_name = f"cont-{stamp}.pdf"
    doc = fitz.open()
    for number in range(1, 21):
        page = doc.new_page(width=595, height=842)
        page.insert_text((72, 100), f"Continuous report page {number}", fontsize=20)
        page.insert_text((72, 150), f"Page {number} carries review sample text for annotation.", fontsize=12)
        page.insert_text((72, 220), f"Section body line for page {number}.", fontsize=11)
    doc.save(ws / pdf_name)
    doc.close()

    docx_name = f"cont-{stamp}.docx"
    document = Document()
    document.add_heading("Continuous Office sample", level=1)
    for number in range(1, 4):
        document.add_paragraph(f"Office page {number} carries review sample text for annotation.")
        if number < 3:
            document.add_paragraph().add_run().add_break(WD_BREAK.PAGE)
    document.save(ws / docx_name)
    return pdf_name, docx_name


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("run_id")
    args = ap.parse_args()
    meta = json.loads(Path(f"/tmp/va-{args.run_id}/meta.json").read_text())
    ws = Path(meta["workspace"])
    ev = Path(meta["evidence"]) / "continuous"
    ev.mkdir(parents=True, exist_ok=True)
    stamp = str(int(time.time()))[-6:]
    pdf_name, docx_name = fixtures(ws, stamp)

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
        page.wait_for_timeout(1000)

    def annotate(page):
        btn = page.get_by_role("button", name="标注", exact=True).first
        btn.wait_for(timeout=10000)
        if btn.get_attribute("aria-pressed") != "true":
            btn.click()
            page.wait_for_timeout(400)

    def scroll_to_page(page, number):
        page.locator(f'.da-page-slot[data-da-page="{number}"]').evaluate(
            """(el) => {
              const stage = el.closest('.da-stage');
              stage.scrollTop = el.offsetTop;
              stage.dispatchEvent(new Event('scroll'));
            }"""
        )
        page.wait_for_timeout(250)

    def drag_on_page(page, number, x0, y0, x1, y1, steps=10):
        overlay = page.locator(f'.da-page-slot[data-da-page="{number}"] svg.da-overlay')
        overlay.scroll_into_view_if_needed()
        page.wait_for_timeout(200)
        box = overlay.bounding_box()
        assert box, f"no overlay on page {number}"
        a = (box["x"] + x0 * box["width"], box["y"] + y0 * box["height"])
        c = (box["x"] + x1 * box["width"], box["y"] + y1 * box["height"])
        page.mouse.move(*a)
        page.mouse.down()
        page.mouse.move(*c, steps=steps)
        page.mouse.up()
        page.wait_for_timeout(250)

    def finish(page, text):
        page.wait_for_selector(".da-composer", timeout=5000)
        ta = page.locator(".da-composer-text")
        ta.click()
        ta.fill(text)
        page.wait_for_timeout(100)
        ta.press("Enter")
        page.wait_for_timeout(300)

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path=CHROME)

        # --- 20-page PDF -----------------------------------------------------
        ctx = browser.new_context(viewport={"width": 1440, "height": 900})
        page = ctx.new_page()
        page.on("console", lambda m: logs.append({"kind": "pdf", "type": m.type, "text": m.text}))
        page.on("pageerror", lambda e: logs.append({"kind": "pdf", "type": "pageerror", "text": str(e)}))
        try:
            open_file(page, pdf_name)
            page.wait_for_function("() => document.querySelectorAll('.da-page-slot').length === 20", timeout=20000)
            page.wait_for_timeout(600)
            check("pdf_stacked_slots", page.locator(".da-page-slot").count() == 20)
            check("pdf_initial_indicator", page.locator(".da-page").first.inner_text().strip() == "1 / 20")

            stage = page.locator(".da-stage").first
            box = stage.bounding_box()
            page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
            page.mouse.wheel(0, 1100)
            page.wait_for_timeout(400)
            wheel_indicator = page.locator(".da-page").first.inner_text().strip()
            check("pdf_wheel_crosses_page", wheel_indicator != "1 / 20")

            scroll_to_page(page, 20)
            check("pdf_bottom_indicator", page.locator(".da-page").first.inner_text().strip() == "20 / 20")
            page.get_by_role("button", name="上一页", exact=True).click()
            page.wait_for_timeout(300)
            check("pdf_previous_jumps", page.locator(".da-page").first.inner_text().strip() == "19 / 20")
            page.get_by_role("button", name="下一页", exact=True).click()
            page.wait_for_timeout(300)
            check("pdf_next_jumps", page.locator(".da-page").first.inner_text().strip() == "20 / 20")

            annotate(page)
            scroll_to_page(page, 1)
            page.get_by_role("button", name="箭头", exact=True).click()
            drag_on_page(page, 1, 0.12, 0.30, 0.32, 0.20)
            finish(page, f"连续滚动-p1-{stamp}")

            scroll_to_page(page, 5)
            check("pdf_page5_indicator", page.locator(".da-page").first.inner_text().strip() == "5 / 20")
            page.get_by_role("button", name="框选", exact=True).click()
            # Page 5's sample text sits near (72..330, 150..164) in 595x842 points.
            drag_on_page(page, 5, 0.11, 0.170, 0.56, 0.205)
            finish(page, f"连续滚动-p5-{stamp}")
            check("pdf_two_marks", page.locator(".da-mark").count() == 2)
            page.screenshot(path=str(ev / "pdf-continuous-marks.png"))

            before_width = page.locator('.da-page-slot[data-da-page="5"]').evaluate("(el) => el.getBoundingClientRect().width")
            page.get_by_role("button", name="放大", exact=True).click()
            page.wait_for_timeout(250)
            after_width = page.locator('.da-page-slot[data-da-page="5"]').evaluate("(el) => el.getBoundingClientRect().width")
            check("pdf_zoom_in", after_width > before_width)
            page.get_by_role("button", name="适应宽度", exact=True).click()
            page.wait_for_timeout(250)
            page.get_by_role("button", name="100%", exact=True).click()
            page.wait_for_timeout(250)
            actual_width = page.locator('.da-page-slot[data-da-page="5"]').evaluate("(el) => el.getBoundingClientRect().width")
            check("pdf_zoom_actual", abs(actual_width - 595) < 5)
            page.get_by_role("button", name="适应宽度", exact=True).click()
            page.wait_for_timeout(250)

            page.get_by_role("button", name="撤销", exact=True).first.click()
            page.wait_for_timeout(250)
            undo_one = page.locator(".da-mark").count()
            page.get_by_role("button", name="撤销", exact=True).first.click()
            page.wait_for_timeout(250)
            undo_two = page.locator(".da-mark").count()
            page.get_by_role("button", name="重做", exact=True).first.click()
            page.wait_for_timeout(250)
            page.get_by_role("button", name="重做", exact=True).first.click()
            page.wait_for_timeout(300)
            redo_two = page.locator(".da-mark").count()
            check("pdf_cross_page_undo_redo", (undo_one, undo_two, redo_two) == (1, 0, 2))
            page.screenshot(path=str(ev / "pdf-undo-redo.png"))

            # Draft recovery: let the debounced draft write land, reload, reopen.
            page.wait_for_timeout(500)
            open_file(page, pdf_name)
            page.wait_for_function("() => document.querySelectorAll('.da-page-slot').length === 20", timeout=20000)
            page.wait_for_timeout(900)
            check("pdf_draft_marks_restored", page.locator(".da-mark").count() == 2)
            check("pdf_draft_page_restored", page.locator(".da-page").first.inner_text().strip() == "5 / 20")

            page.locator(".da-review-btn").click()
            page.wait_for_selector(".da-review-modal", timeout=5000)
            review_text = page.locator(".da-review-modal").inner_text()
            check("pdf_review_current_page", "第 5 页" in review_text or "5 / 20" in review_text)
            page.screenshot(path=str(ev / "pdf-review-current.png"))
            page.locator(".da-review-close").click()
            page.wait_for_timeout(200)

            page.get_by_role("button", name="仅保存", exact=True).first.click()
            page.wait_for_timeout(1800)
            sidecar_path = ws / f"{pdf_name}.annot.json"
            check("pdf_sidecar_exists", sidecar_path.exists())
            sidecar = json.loads(sidecar_path.read_text()) if sidecar_path.exists() else {}
            (ev / "pdf-sidecar.json").write_text(json.dumps(sidecar, ensure_ascii=False, indent=2))
            marks = sidecar.get("marks", [])
            pages = sorted(m.get("page") for m in marks)
            check("pdf_marks_pages", pages == [1, 5])
            check("pdf_marks_notes", all(f"连续滚动-p" in (m.get("text") or "") for m in marks))
            check("pdf_marks_in_page_units", all(
                all(0 <= pt[0] <= 595 and 0 <= pt[1] <= 842 for pt in m.get("points", [])) for m in marks
            ))
            p5 = next((m for m in marks if m.get("page") == 5), {})
            check("pdf_text_anchor", (p5.get("anchor") or {}).get("kind") == "text" and bool((p5.get("anchor") or {}).get("quote")))
            annotated = ws / f"{pdf_name}.annotated.pdf"
            check("pdf_annotated_exists", annotated.exists())
            if annotated.exists():
                import fitz
                doc = fitz.open(annotated)
                annotated_pages = sorted({i + 1 for i, pg in enumerate(doc) for _ in pg.annots()})
                total_annots = sum(1 for pg in doc for _ in pg.annots())
                doc.close()
                check("pdf_native_annots", total_annots == 2 and annotated_pages == [1, 5])

            note = f"连续滚动-p1-{stamp}"
            page.get_by_role("button", name="保存并提交给智能体", exact=True).click()
            page.wait_for_timeout(2200)
            sidecar2 = json.loads(sidecar_path.read_text()) if sidecar_path.exists() else {}
            sent = [m for m in sidecar2.get("marks", []) if m.get("status") == "sent" and m.get("sentAt")]
            check("pdf_sent_status", len(sent) == 2)
            toast = page.locator(".da-toast").inner_text() if page.locator(".da-toast").count() else ""
            check("pdf_no_error_toast", "失败" not in toast and "error" not in toast.lower())
            page.screenshot(path=str(ev / "pdf-sent.png"))
            page2 = ctx.new_page()
            page2.goto(meta["url"])
            page2.wait_for_timeout(2200)
            check("pdf_message_delivered", note in page2.locator("body").inner_text())
            page2.close()
        finally:
            page.close()
            ctx.close()

        # --- multi-page DOCX --------------------------------------------------
        ctx = browser.new_context(viewport={"width": 1440, "height": 900})
        page = ctx.new_page()
        page.on("console", lambda m: logs.append({"kind": "docx", "type": m.type, "text": m.text}))
        page.on("pageerror", lambda e: logs.append({"kind": "docx", "type": "pageerror", "text": str(e)}))
        try:
            open_file(page, docx_name)
            page.wait_for_function("() => document.querySelectorAll('.da-page-slot').length >= 2", timeout=30000)
            page.wait_for_timeout(700)
            count = page.locator(".da-page-slot").count()
            check("docx_stacked_slots", count >= 2)
            stage = page.locator(".da-stage").first
            box = stage.bounding_box()
            page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
            page.mouse.wheel(0, 1200)
            page.wait_for_timeout(400)
            check("docx_wheel_crosses_page", page.locator(".da-page").first.inner_text().strip() != f"1 / {count}")
            annotate(page)
            scroll_to_page(page, 2)
            page.get_by_role("button", name="箭头", exact=True).click()
            drag_on_page(page, 2, 0.15, 0.25, 0.35, 0.20)
            finish(page, f"连续滚动-docx-{stamp}")
            check("docx_one_mark", page.locator(".da-mark").count() == 1)
            page.screenshot(path=str(ev / "docx-continuous.png"))
            page.get_by_role("button", name="仅保存", exact=True).first.click()
            page.wait_for_timeout(2000)
            sidecar = ws / f"{docx_name}.annot.json"
            check("docx_sidecar_exists", sidecar.exists())
            if sidecar.exists():
                data = json.loads(sidecar.read_text())
                marks = data.get("marks", [])
                check("docx_mark_page2", len(marks) == 1 and marks[0].get("page") == 2)
                check("docx_rendered_facts", data.get("figure", {}).get("rendered", {}).get("via") == "officeKit")
            check("docx_annotated_output", (ws / f"{docx_name}.annotated.pdf").exists() or (ws / f"{docx_name}.annotated.docx").exists())
        finally:
            page.close()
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
