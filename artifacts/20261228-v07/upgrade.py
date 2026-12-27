"""Manual in-place update from v0.6.0 to v0.7.0 on the same loopback URL.

Run from the v0.7.0 checkout, once per edition and browser family. Each
manager gets its own new profile. Only fixture observations are archived.
"""
import hashlib
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from selenium.webdriver.common.by import By


if not __debug__ or not os.environ.get("DOMARCHIA_QA_OUTPUT"):
    raise SystemExit("Use a dedicated DOMARCHIA_QA_OUTPUT and enable assertions")
root = Path.cwd()
sys.path.insert(0, str(root / "scripts"))
spec = importlib.util.spec_from_file_location("qa_step4", root / "scripts/qa-step4.py")
qa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(qa)
from qa_editions import EditionChecks, SAMPLE

EXPECTED = {
    "standard": (
        "bb5221230d57e917e0d24849d911420e12070e734f07ca6b40eb1aee892c5949",
        "de1d653c61388a8cd884c29c70d49cfa3360aeb655243c4b805b6aa8c1133941",
    ),
    "noagent": (
        "c68a403e0fbdd00c210506e093e7420e8fa8ec34a951c2a3ebc31861b7652769",
        "f3bfd4e561b0ed3afe25e2cddf3b2e310c99474cf76c374dc2ab840421556c10",
    ),
}
name = qa.DIST.name
old = subprocess.check_output(["git", "show", "v0.6.0:dist/" + name])
new = qa.DIST.read_bytes()
digests = tuple(hashlib.sha256(data).hexdigest() for data in (old, new))
if digests != EXPECTED[qa.EDITION]:
    raise SystemExit("Unexpected distribution digest, check out the indicated release")
for key in (b"@name ", b"@namespace ", b"@grant ", b"@match "):
    assert [s for s in old.splitlines() if key in s] == [s for s in new.splitlines() if key in s]


class LocalPages(qa.Handler):
    payload = old
    delivered = None

    def do_GET(self):
        if urlsplit(self.path).path != "/" + name:
            return super().do_GET()
        data = self.payload
        self.send_response(200)
        self.send_header("Content-Type", "application/javascript; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
        LocalPages.delivered = data


def new_tab(driver):
    driver.switch_to.window(qa.safe_handles(driver)[0])
    driver.switch_to.new_window("tab")


def install(driver, payload):
    LocalPages.delivered = None
    LocalPages.payload = payload
    new_tab(driver)
    original = driver.current_window_handle
    for attempt in range(2):
        driver.get(qa.INSTALL_URL)
        driver.find_element(By.ID, "install").click()
        if qa.click_install_controls(driver):
            assert LocalPages.delivered is payload, "requested file was not served"
            return attempt + 1
        if original not in qa.safe_handles(driver):
            break
        driver.switch_to.window(original)
        if driver.current_url != qa.SERVER_URL + "/" + name:
            break
    raise RuntimeError("Installation not confirmed")


def verify(checks, updated):
    driver = checks.driver
    checks.open_page("/media/top")
    assert checks.shadow("#edition").get_dom_attribute("data-kind") == qa.EDITION
    assert not checks.shadow("#dual-warning").is_displayed()
    assert len(driver.find_elements(By.CSS_SELECTOR, "body > div")) == 1
    assert "仅调整顶层" in checks.shadow("#media-mode").text
    assert "Saved rate" in checks.shadow("#commands").text
    assert not driver.execute_script("return document.body.dataset.executed")
    checks.command("Saved rate", "已调整 1 个")
    rates = checks.rates()
    assert rates == [1.25, 1, 1, 1, 1], rates
    checks.settings()
    assert checks.rows("#backup")
    for field in ("blacklist", "scope"):
        assert checks.rows("#conflict-" + field), "missing cross-tab edit protection"
    for selector in ("#masthead .crest", "#drawer", ".rate-control", "#clear-search"):
        assert bool(checks.rows(selector)) == updated, "unexpected version on fresh page"
    if updated:
        assert checks.shadow("#view-title").text == "配置"
        assert checks.shadow("#settings").get_dom_attribute("aria-expanded") == "true"
    assert checks.shadow("#scope-exclude").get_property("value") == "video.example.org"
    assert checks.shadow("#editor textarea").get_property("value") == "example.invalid"
    if updated:
        qa.click_named(driver, "导出 JSON 文件")
        field = checks.shadow("#backup-json")
        checks.wait(lambda: field.get_property("value"), "upgrade-export")
        assert json.loads(field.get_property("value")) == SAMPLE
        checks.open_preview()
        assert "无需替换" in checks.shadow("#restore-notice").text
        assert not checks.rows("#restore-apply")
        qa.click_shadow(driver, "#restore-cancel")
    return rates


def inspect_old_tab(checks, old_page):
    """Inspect just the DOM left on the old fixture, without writing from it."""
    driver = checks.driver
    current = driver.current_window_handle
    if old_page not in qa.safe_handles(driver):
        return "closed"
    try:
        driver.switch_to.window(old_page)
        if not qa.find_root(driver):
            return "no-panel"
        if not checks.rows("#backup"):
            return "settings-absent"
        return "new-interface" if checks.rows("#masthead .crest") else "old-interface"
    finally:
        driver.switch_to.window(current)


def check_path(checks, restore):
    driver = checks.driver
    original = driver.current_window_handle
    checks.settings()
    patterns = checks.shadow("#editor textarea")
    if restore:
        data = {**SAMPLE, "blacklist": ["http://*", "https://*"]}
        qa.type_shadow(driver, checks.shadow("#backup-json"), json.dumps(data), replace=True)
        checks.open_preview()
        assert not checks.shadow("#restore-apply").is_enabled()
        qa.click_shadow(driver, "#ack-restore")
        qa.click_shadow(driver, "#restore-apply")
        checks.wait(lambda: "完整配置已恢复" in checks.shadow("output").text, "restore")
        assert patterns.get_property("value").splitlines() == data["blacklist"]
    else:
        qa.type_shadow(driver, patterns, "*", replace=True)
        assert not checks.shadow("#save-blacklist").is_enabled()
        qa.click_shadow(driver, "#ack-blacklist")
        qa.click_shadow(driver, "#save-blacklist")
        checks.wait(lambda: "黑名单已保存" in checks.shadow("output").text, "save")
    assert not checks.shadow("#save-blacklist").is_enabled()

    driver.switch_to.new_window("tab")
    blocked = driver.current_window_handle
    driver.get(qa.TEST_URL)
    assert driver.title == "DOMARCHIA QA"
    start = time.monotonic()
    while time.monotonic() - start < 2:
        assert qa.find_root(driver) is None
        time.sleep(0.1)
    assert qa.find_root(driver) is None
    driver.switch_to.window(original)
    assert patterns.is_displayed() and not checks.shadow("#ack-blacklist").is_selected()
    # A narrow rule lets the newly mounted panel confirm it read our last save.
    qa.type_shadow(driver, patterns, "keep.invalid", replace=True)
    assert checks.shadow("#save-blacklist").is_enabled()
    qa.click_shadow(driver, "#save-blacklist")
    checks.wait(lambda: "黑名单已保存" in checks.shadow("output").text and not patterns.get_property("readOnly"), "undo")
    driver.switch_to.window(blocked)
    driver.refresh()
    checks.wait(lambda: qa.find_root(driver), "recovered")
    qa.click_shadow(driver, "#orb")
    assert not driver.execute_script("return document.body.dataset.executed")
    if restore:
        assert "Saved rate" in checks.shadow("#commands").text
    checks.settings()
    assert checks.shadow("#editor textarea").get_property("value") == "keep.invalid"
    return {"panel_during_block": False, "observed_seconds": 2, "old_panel_live": True,
            "recovered_on_reload": True, "narrow_rule_preserved": True}


def check(manager):
    profile = Path(tempfile.mkdtemp(prefix="update-" + manager + "-", dir=qa.OUT))
    result = {"manager": manager, "started_at": qa.now(), "passed": []}
    driver = service = None
    try:
        if qa.CHROME:
            import qa_chrome
            driver, service, folder = qa_chrome.make_chrome(profile, qa.OUT, qa.HEADFUL, manager)
            addon = qa_chrome.install_manager(driver, folder, result, qa.HEADFUL)
        else:
            driver, service, xpi = qa.make_driver(manager, profile)
            addon = qa.install_firefox(driver, xpi, False, profile, result)
        first = install(driver, old)
        if not qa.CHROME and manager == "scriptcat":
            assert qa.grant_scriptcat_permissions(driver, addon, result)
        new_tab(driver)
        qa.wait_for_root_after_reload(driver, result)
        qa.click_shadow(driver, "#orb")
        checks = EditionChecks(driver, result, qa)
        checks.settings()
        assert checks.rows("#conflict-blacklist") and not checks.rows("#masthead")
        checks.restore(SAMPLE)
        before = verify(checks, False)
        old_page = driver.current_window_handle
        second = install(driver, new)
        new_tab(driver)
        # Finish the manager's local install transaction before the new load.
        time.sleep(1)
        after = verify(checks, True)
        old_tab = inspect_old_tab(checks, old_page)
        recovery = {}
        for restore, method in [(False, "manual"), (True, "restore")]:
            driver.get(qa.TEST_URL)
            checks.wait(lambda: qa.find_root(driver), "test-page")
            qa.click_shadow(driver, "#orb")
            recovery[method] = check_path(checks, restore)
        record = {
            "old_tab": old_tab, "recovery": recovery,
            "manager": manager, "edition": qa.EDITION, "environment": result["environment"],
            "started_at": result["started_at"], "finished_at": qa.now(), "attempts": [first, second],
            "from_sha256": digests[0], "to_sha256": digests[1],
            "suite_sha256": qa.qa_evidence.suite_digest(),
            "probe_sha256": hashlib.sha256(Path(__file__).read_text(encoding="utf-8").encode()).hexdigest(),
            "before": before, "after": after, "one_panel": True, "same_config": True,
            "preview_no_change": True, "script_not_run": True,
        }
        assert record["environment"]["fresh_profile"] is True
        qa.write_result(qa.OUT / (manager + "-update.json"), record)
        print("UPDATE PASS", qa.EDITION, manager, first, second, before, after, old_tab, "undo x2")
    finally:
        if driver is not None:
            browser = driver.capabilities.get("moz:processID")
            qa.quit_driver(driver, browser, service.process.pid if service.process else None)


def main():
    qa.OUT.mkdir(parents=True, exist_ok=True)
    managers = [v for v in sys.argv[1:] if v not in ("--chrome", "--no-agent")] or list(qa.MANAGERS)
    if not set(managers).issubset(qa.MANAGERS):
        raise SystemExit("unknown manager")
    servers = []
    try:
        for port in (18764, 18765, 18766):
            server = ThreadingHTTPServer(("127.0.0.1", port), LocalPages)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            servers.append(server)
        for manager in managers:
            check(manager)
    finally:
        for server in servers:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    main()
