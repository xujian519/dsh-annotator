"""Entering the DSH web shell the way a reader does, on either host generation.

Upstream DSH (0.4.x) opens straight onto the shell with the seeded workspace already
chosen. DSH Patent (0.2.x) shows a first-run "开始使用" sign-in dialog on every page load
while the isolated home has no credentials, asks which workspace to open the first time,
and remembers the right sidebar's state across tabs of one browser context. Every step
below is conditional on what the page actually shows, so one driver runs unchanged on
both hosts and a second tab that lands on an already-open file tree costs nothing.
"""

#: The button that reveals the document area when the right sidebar is closed.
SIDEBAR_BUTTON = 'button[aria-label="打开右侧边栏"]'
#: The button that switches the right sidebar to the workspace file tree.
FILES_BUTTON = "工作区文件"
#: Patent's first-run dialog; its own close button, never a tab's "关闭".
GATE_DIALOG = '[role="dialog"][aria-label="开始使用"]'
GATE_CLOSE = GATE_DIALOG + ' button[aria-label="关闭"]'
#: The title of the right sidebar's file-tree tab, present once the tree has been opened in this context.
FILES_TAB = '[data-plugin="@deepseek-ai/dsh-client-ui-sidebar-files"][data-slot="sidebar.right.pane.tab.title"]'
#: True once any of the three ways into the file tree is on screen.
TREE_REACHABLE = """() => Boolean(
  document.querySelector('button[aria-label="打开右侧边栏"]')
  || [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '工作区文件')
  || document.querySelector('[data-plugin="@deepseek-ai/dsh-client-ui-sidebar-files"][data-slot="sidebar.right.pane.tab.title"]')
)"""


def enter_shell(page, settle_ms: int = 1800) -> None:
    """From a fresh `page.goto(url)` to the right sidebar's file tree being on screen.

    `settle_ms` is how long the shell gets before the first look; the perf drivers pass
    their own because they want the entry timed exactly as before.
    """
    page.wait_for_timeout(settle_ms)
    _dismiss_first_run(page)
    _choose_workspace(page)
    page.wait_for_function(TREE_REACHABLE, timeout=10000)
    sidebar = page.locator(SIDEBAR_BUTTON)
    if sidebar.count() and sidebar.first.is_visible():
        sidebar.first.click()
        page.wait_for_timeout(350)
    files = page.get_by_role("button", name=FILES_BUTTON)
    if files.count() and files.first.is_visible():
        files.first.click()
        page.wait_for_timeout(450)
    _select_files_tab(page)


def _dismiss_first_run(page) -> None:
    """Close Patent's sign-in dialog; upstream shows nothing of the kind."""
    close = page.locator(GATE_CLOSE)
    if not close.count():
        return
    close.first.click(timeout=2500)
    page.wait_for_timeout(400)
    page.keyboard.press("Escape")
    page.wait_for_timeout(300)


def _choose_workspace(page) -> None:
    """Open the seeded workspace when the host asks for one before it shows the sidebar."""
    choose = page.get_by_role("button", name="选择工作区")
    if not (choose.count() and choose.first.is_visible()):
        return
    choose.first.click(timeout=4000)
    page.wait_for_timeout(500)
    page.get_by_text("verify-workspace", exact=True).last.click(timeout=3000)
    page.wait_for_timeout(1500)


def _select_files_tab(page) -> None:
    """Bring the file-tree tab to the front when the sidebar is open on another tab."""
    title = page.locator(FILES_TAB)
    if not (title.count() and title.first.is_visible()):
        return
    selected = title.first.evaluate("(node) => node.closest('[role=tab]')?.getAttribute('aria-selected') === 'true'")
    if selected:
        return
    title.first.click()
    page.wait_for_timeout(450)
