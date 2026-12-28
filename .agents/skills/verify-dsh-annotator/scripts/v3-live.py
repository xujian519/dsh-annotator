#!/usr/bin/env python3
"""Drive the v3 SVG journey end to end against an isolated DSH instance.

Usage:
  python3.11 scripts/v3-live.py <run-id>

Covers PR-3 tools/styles, PR-4 select editing, PR-5 draft recovery, PR-6 review
sheet preview, PR-7 badge motion, save + send, with screenshots and a result.json
under artifacts/verify/<run-id>/live/.
"""
import argparse
import json
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
SVG = '''<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600">
  <rect x="80" y="80" width="240" height="140" rx="12" fill="#e8f0fe" stroke="#2563eb" stroke-width="2"/>
  <line x1="140" y1="120" x2="300" y2="150" stroke="#d97706" stroke-opacity="0.33" stroke-width="18" stroke-linecap="round"/>
  <text x="110" y="145" font-family="Arial" font-size="24" fill="#1e293b">Sales <tspan font-weight="700">KPI</tspan></text>
  <circle cx="520" cy="190" r="70" fill="#fef3c7" stroke="#d97706" stroke-width="2"/>
  <text x="482" y="196" font-family="Arial" font-size="20" fill="#1e293b">Q4</text>
  <rect x="460" y="100" width="120" height="130" fill="#0f141b"/>
  <rect x="120" y="360" width="520" height="140" fill="#f1f5f9" stroke="#64748b" stroke-width="2"/>
  <text x="300" y="435" font-family="Arial" font-size="22" fill="#1e293b">Revenue Pipeline</text>
</svg>'''


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("run_id")
    args = ap.parse_args()
    meta = json.loads(Path(f"/tmp/va-{args.run_id}/meta.json").read_text())
    ws = Path(meta["workspace"])
    ev = Path(meta["evidence"]) / "live"
    ev.mkdir(parents=True, exist_ok=True)
    stamp = int(time.time())
    file_name = f"v3-demo-{stamp}.svg"
    svg = ws / file_name
    svg.write_text(SVG)

    logs = []
    checks = {}

    def check(name, cond):
        checks[name] = bool(cond)
        if not cond:
            print("FAIL_CHECK", name)

    def open_file(page, name):
        try:
            page.wait_for_selector('button[aria-label="打开右侧边栏"], button:has-text("工作区文件")', timeout=10000)
        except Exception:
            print("DEBUG_BODY", page.locator("body").inner_text()[:800])
            page.screenshot(path=str(ev / "debug-page.png"))
            raise
        if page.get_by_role("button", name="打开右侧边栏").is_visible():
            page.get_by_role("button", name="打开右侧边栏").click()
            page.wait_for_timeout(350)
        page.get_by_role("button", name="工作区文件").first.click()
        page.wait_for_timeout(450)
        page.get_by_role("button", name=name, exact=True).first.click()
        page.wait_for_selector(".da-root", timeout=15000)
        page.wait_for_timeout(700)

    def overlay_box(page):
        b = page.locator("svg.da-overlay").bounding_box()
        assert b, "no overlay box"
        return b

    def pt(page, x, y, w=800, h=600):
        b = overlay_box(page)
        return b["x"] + x / w * b["width"], b["y"] + y / h * b["height"]

    def drag_fig(page, x0, y0, x1, y1, steps=12, shift=False):
        b = overlay_box(page)
        def mp(x, y):
            return b["x"] + x / 800 * b["width"], b["y"] + y / 600 * b["height"]
        a = mp(x0, y0)
        c = mp(x1, y1)
        page.mouse.move(*a)
        if shift:
            page.keyboard.down("Shift")
        page.mouse.down()
        page.mouse.move((a[0] + c[0]) / 2, (a[1] + c[1]) / 2, steps=steps // 2)
        page.mouse.move(*c, steps=steps - steps // 2)
        page.mouse.up()
        if shift:
            page.keyboard.up("Shift")
        page.wait_for_timeout(250)

    def click_tool(page, label):
        page.get_by_role("button", name=label, exact=True).click()
        page.wait_for_timeout(150)

    def finish_composer(page, intent=None, text=""):
        page.wait_for_selector(".da-composer", timeout=5000)
        if intent:
            page.locator(".da-composer .da-intent-btn").filter(has_text=intent).click()
            page.wait_for_timeout(100)
        if text:
            ta = page.locator(".da-composer-text")
            ta.click()
            ta.fill(text)
            page.wait_for_timeout(100)
        page.locator(".da-composer-text").press("Enter")
        page.wait_for_timeout(250)

    def select_card(page, idx):
        page.locator(".da-mark .da-mark-text").nth(idx).click()
        page.wait_for_timeout(250)

    def close_composer(page):
        if page.locator(".da-composer").count():
            btn = page.locator('.da-composer button[aria-label="关闭"]')
            if btn.count():
                btn.click()
            else:
                page.locator(".da-composer-text").press("Escape")
            page.wait_for_timeout(200)

    def handle_box(page, handle):
        boxes = page.evaluate("() => Array.from(document.querySelectorAll('.da-handle')).map(el => { const r = el.getBoundingClientRect(); return { handle: el.getAttribute('data-handle'), x: r.x, y: r.y, width: r.width, height: r.height } })")
        return next(b for b in boxes if b["handle"] == handle)

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path=CHROME)
        ctx = browser.new_context(viewport={"width": 1440, "height": 900}, permissions=["clipboard-read", "clipboard-write"])
        page = ctx.new_page()
        page.on("console", lambda m: logs.append({"type": m.type, "text": m.text}))
        page.on("pageerror", lambda e: logs.append({"type": "pageerror", "text": str(e)}))
        page.goto(meta["url"])
        page.wait_for_timeout(1800)
        open_file(page, file_name)
        page.get_by_role("button", name="标注", exact=True).click()
        page.wait_for_timeout(350)

        tool_labels = [page.locator(".da-tool-btn").nth(i).get_attribute("aria-label") for i in range(page.locator(".da-tool-btn").count())]
        check("tools_include_highlight_mask", "高亮" in tool_labels and "遮挡" in tool_labels)
        page.locator(".da-color-btn").click()
        page.wait_for_timeout(150)
        check("seven_swatches", page.locator(".da-color-pop .da-swatch").count() == 7)
        check("auto_color_default_on", page.locator(".da-auto-row").get_attribute("aria-pressed") == "true")
        page.locator(".da-color-btn").click()
        page.wait_for_timeout(100)
        page.locator(".da-width-btn").click()
        page.wait_for_timeout(150)
        check("three_width_options", page.locator(".da-width-pop .da-width-opt").count() == 3)
        page.locator(".da-width-pop .da-width-opt").filter(has_text="粗").click()
        page.wait_for_timeout(150)

        click_tool(page, "箭头")
        drag_fig(page, 100, 300, 380, 320)
        finish_composer(page, "建议", "箭头说明")
        num_color = page.locator(".da-mark .da-mark-num").first.evaluate("el => getComputedStyle(el).backgroundColor")
        check("intent_auto_color_blue", "37, 99, 235" in num_color or "#2563eb" in num_color)

        click_tool(page, "高亮")
        drag_fig(page, 140, 120, 300, 150, steps=20)
        finish_composer(page, "疑问", "高亮说明")
        click_tool(page, "遮挡")
        drag_fig(page, 460, 100, 580, 230)
        finish_composer(page, None, "遮挡说明")
        click_tool(page, "框选")
        drag_fig(page, 640, 340, 780, 520)
        finish_composer(page, None, "框选说明")
        click_tool(page, "圈选")
        drag_fig(page, 650, 100, 790, 230)
        finish_composer(page, None, "圈选说明")
        click_tool(page, "手绘")
        b = overlay_box(page)
        sx, sy = (b["x"] + 40 / 800 * b["width"], b["y"] + 450 / 600 * b["height"])
        page.mouse.move(sx, sy)
        page.mouse.down()
        for dx, dy in [(15, 8), (20, -4), (15, 8), (20, 0)]:
            page.mouse.move(sx + dx, sy + dy, steps=4)
        page.mouse.up()
        page.wait_for_timeout(300)
        finish_composer(page, None, "手绘说明")
        click_tool(page, "文字")
        tx, ty = b["x"] + 400 / 800 * b["width"], b["y"] + 550 / 600 * b["height"]
        page.mouse.click(tx, ty)
        page.wait_for_timeout(300)
        finish_composer(page, None, "文字说明")
        check("seven_marks", page.locator(".da-mark").count() == 7)

        click_tool(page, "选择")
        select_card(page, 0)
        page.wait_for_timeout(200)
        mid = page.locator('.da-overlay .da-handle[data-handle="mid"]')
        check("arrow_has_mid_handle", mid.count() == 1)
        mc = handle_box(page, "mid")
        target = pt(page, 250, 360)
        page.mouse.move(mc["x"] + mc["width"] / 2, mc["y"] + mc["height"] / 2)
        page.mouse.down()
        page.mouse.move(*target, steps=10)
        page.mouse.up()
        page.wait_for_timeout(350)
        toast = page.locator(".da-toast").inner_text() if page.locator(".da-toast").count() else ""
        check("toast_adjusted", "已调整标注" in toast)
        mc = handle_box(page, "mid")
        target = pt(page, 200, 430)
        page.mouse.move(mc["x"] + mc["width"] / 2, mc["y"] + mc["height"] / 2)
        page.keyboard.down("Shift")
        page.mouse.down()
        page.mouse.move(*target, steps=10)
        page.mouse.up()
        page.keyboard.up("Shift")
        page.wait_for_timeout(350)

        close_composer(page)
        select_card(page, 3)
        close_composer(page)
        drag_fig(page, 710, 340, 735, 365, steps=10)
        toast = page.locator(".da-toast").inner_text() if page.locator(".da-toast").count() else ""
        check("toast_moved", "已移动标注" in toast)
        check("rect_has_corner_handles", page.locator(".da-overlay .da-handle").count() == 4)
        sb = handle_box(page, "se")
        cx, cy = sb["x"] + sb["width"] / 2, sb["y"] + sb["height"] / 2
        page.mouse.move(cx, cy)
        page.mouse.down()
        page.mouse.move(cx + 40, cy + 30, steps=10)
        page.mouse.up()
        page.wait_for_timeout(350)
        close_composer(page)
        page.screenshot(path=str(ev / "v3-edited.png"))

        page.wait_for_timeout(350)
        ls = page.evaluate("() => Object.fromEntries(Object.entries(localStorage).filter(([k]) => k.includes('dsh-annotator:draft')))")
        check("draft_key_written", len(ls) == 1)
        draft = json.loads(list(ls.values())[0]) if ls else {}
        check("draft_has_seven_marks", len(draft.get("marks", [])) == 7)
        (ev / "draft-before-reload.json").write_text(json.dumps(draft, ensure_ascii=False, indent=2))

        page.close()
        page = ctx.new_page()
        page.on("console", lambda m: logs.append({"type": m.type, "text": m.text}))
        page.on("pageerror", lambda e: logs.append({"type": "pageerror", "text": str(e)}))
        page.goto(meta["url"])
        page.wait_for_timeout(1800)
        open_file(page, file_name)
        page.wait_for_timeout(600)
        check("draft_restored_seven", page.locator(".da-mark").count() == 7)
        toast_text = page.locator(".da-toast").inner_text() if page.locator(".da-toast").count() else ""
        check("draft_restore_toast", "已恢复未发送草稿（7 条）" in toast_text)
        page.screenshot(path=str(ev / "v3-draft-restored.png"))

        before_files = sorted(p.name for p in ws.iterdir())
        page.locator(".da-review-btn").click()
        page.wait_for_selector(".da-review-modal", timeout=5000)
        sheet_text = " ".join(page.locator(".da-review-modal").inner_text().split())
        check("review_meta_count", "标注 7 条" in sheet_text)
        check("review_has_title_seal", "标注评审单" in sheet_text and "对外交付" in sheet_text)
        check("review_has_mask_footnote", "遮挡为视觉遮挡" in sheet_text)
        check("review_has_version", "文件版本 " in sheet_text)
        page.screenshot(path=str(ev / "v3-review-sheet.png"))
        page.locator('.da-review-modal [data-review-tab="attach"]').click()
        page.wait_for_timeout(250)
        att_text = page.locator(".da-review-modal").inner_text()
        check("attach_has_numbering", "编号对照" in att_text and "仅编号，不说话" in att_text)
        check("attach_has_png", f"{file_name}.annotated.png" in att_text)
        page.screenshot(path=str(ev / "v3-review-attach.png"))
        page.locator(".da-review-close").click()
        page.wait_for_timeout(250)
        after_files = sorted(p.name for p in ws.iterdir())
        check("review_no_files_written", before_files == after_files)
        check("review_closed", page.locator(".da-review-modal").count() == 0)

        page.get_by_role("button", name="仅保存", exact=True).click()
        page.wait_for_timeout(1500)
        sidecar_path = ws / f"{file_name}.annot.json"
        check("sidecar_exists", sidecar_path.exists())
        sidecar = json.loads(sidecar_path.read_text()) if sidecar_path.exists() else {}
        (ev / "v3-demo.svg.annot.json").write_text(json.dumps(sidecar, ensure_ascii=False, indent=2))
        kinds = {m["kind"]: m for m in sidecar.get("marks", [])}
        check("all_seven_kinds", set(kinds) == {"arrow", "rect", "ellipse", "pen", "text", "highlight", "mask"})
        arrow = kinds.get("arrow", {})
        check("arrow_bend_curve", arrow.get("bend") == "curve" and len(arrow.get("points", [])) == 3)
        check("arrow_auto_blue_bold", arrow.get("auto") is True and arrow.get("color") == "#2563eb" and arrow.get("w") == "bold")
        check("arrow_text", arrow.get("text") == "箭头说明")
        check("mask_w_bold", kinds.get("mask", {}).get("w") == "bold")
        check("highlight_auto_question_orange", kinds.get("highlight", {}).get("color") == "#d97706" and kinds.get("highlight", {}).get("auto") is True)
        check("rect_moved_resized", kinds.get("rect", {}).get("points") != [[640, 340], [780, 520]])
        check("annotated_png_exists", (ws / f"{file_name}.annotated.png").exists())
        ls_after = page.evaluate("() => Object.keys(localStorage).filter(k => k.includes('dsh-annotator:draft'))")
        check("draft_cleared_after_save", len(ls_after) == 0)
        page.screenshot(path=str(ev / "v3-saved.png"))

        page.locator(".da-primary-btn").click()
        page.wait_for_timeout(2000)
        sidecar2 = json.loads(sidecar_path.read_text())
        sent = [m for m in sidecar2.get("marks", []) if m.get("status") == "sent" and m.get("sentAt")]
        check("sent_marks_status", len(sent) == 7)
        body_text = page.locator("body").inner_text()
        check("message_visible_in_ui", "### ①" in body_text or "高亮（" in body_text or "箭头说明" in body_text)
        page.screenshot(path=str(ev / "v3-sent.png"))
        page.close()

        # PR-7: badge pops briefly on a fresh mark, and stays still under reduced motion.
        badge_name = f"v3-badge-{stamp}.svg"
        (ws / badge_name).write_text(SVG)
        ctx1 = browser.new_context(viewport={"width": 1440, "height": 900})
        page2 = ctx1.new_page()
        page2.goto(meta["url"])
        page2.wait_for_timeout(2000)
        open_file(page2, badge_name)
        if page2.get_by_role("button", name="标注", exact=True).get_attribute("aria-pressed") != "true":
            page2.get_by_role("button", name="标注", exact=True).click()
            page2.wait_for_timeout(250)
        page2.get_by_role("button", name="箭头", exact=True).click()
        b2 = overlay_box(page2)
        a2 = (b2["x"] + 700 / 800 * b2["width"], b2["y"] + 520 / 600 * b2["height"])
        c2 = (b2["x"] + 760 / 800 * b2["width"], b2["y"] + 560 / 600 * b2["height"])
        page2.mouse.move(*a2)
        page2.mouse.down()
        page2.mouse.move(*c2, steps=5)
        page2.mouse.up()
        check("badge_pop_starts", page2.locator(".da-badge-pop").count() == 1)
        page2.wait_for_timeout(420)
        check("badge_pop_ends", page2.locator(".da-badge-pop").count() == 0)
        page2.close()
        ctx1.close()

        ctx2 = browser.new_context(viewport={"width": 1440, "height": 900}, reduced_motion="reduce")
        page3 = ctx2.new_page()
        page3.goto(meta["url"])
        page3.wait_for_timeout(2000)
        open_file(page3, badge_name)
        if page3.get_by_role("button", name="标注", exact=True).get_attribute("aria-pressed") != "true":
            page3.get_by_role("button", name="标注", exact=True).click()
            page3.wait_for_timeout(250)
        page3.get_by_role("button", name="箭头", exact=True).click()
        b3 = overlay_box(page3)
        a3 = (b3["x"] + 700 / 800 * b3["width"], b3["y"] + 520 / 600 * b3["height"])
        c3 = (b3["x"] + 760 / 800 * b3["width"], b3["y"] + 560 / 600 * b3["height"])
        page3.mouse.move(*a3)
        page3.mouse.down()
        page3.mouse.move(*c3, steps=5)
        page3.mouse.up()
        check("badge_still_reduced_motion", page3.locator(".da-badge-pop").count() == 0)
        ctx2.close()

        check("console_clean", not [e for e in logs if e["type"] in ("error", "pageerror") and not ("sandbox" in e["text"].lower() and "blocked" in e["text"].lower())])
        browser.close()

    result = {"checks": checks, "passed": all(checks.values()), "logs": logs}
    (ev / "result.json").write_text(json.dumps(result, ensure_ascii=False, indent=2))
    print(json.dumps({"checks": checks, "passed": result["passed"], "log_count": len(logs)}, ensure_ascii=False, indent=2))
    if not result["passed"]:
        sys.exit(1)


if __name__ == "__main__":
    main()
