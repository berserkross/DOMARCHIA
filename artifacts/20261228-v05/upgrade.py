"""Manual in-place update from v0.4.0 to v0.5.0 on the same loopback URL.

Run from the v0.5.0 checkout, once per edition and browser family. Each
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
        "0012eff342ca3577e55291cbfb97680d592f4adf787978f0ecf7980d563a7d9a",
        "583d4d52bdc18260dd472a0cb92406ea635ed73626b6cdef8c36ac228a3ccfe2",
    ),
    "noagent": (
        "0c796bfad80330d08ac16ab60075fd6b74dc3e2b38b6834f3868db46423f3224",
        "375fcb7555ef10595510811bd3b784796664ffd6a9c75a8a79cf3103ea57ec4a",
    ),
}
name = qa.DIST.name
old = subprocess.check_output(["git", "show", "v0.4.0:dist/" + name])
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
    assert bool(checks.rows("#backup")) == updated, "unexpected version on fresh page"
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
        assert not checks.rows("#backup")
        qa.type_shadow(driver, checks.shadow("#backup-json"), json.dumps(SAMPLE), replace=True)
        qa.click_named(driver, "用以上 JSON 替换全部配置")
        checks.wait(lambda: "完整配置已恢复" in checks.shadow("output").text, "old-restore")
        before = verify(checks, False)
        second = install(driver, new)
        new_tab(driver)
        # Finish the manager's local install transaction before the new load.
        time.sleep(1)
        after = verify(checks, True)
        record = {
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
        print("UPDATE PASS", qa.EDITION, manager, first, second, before, after)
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
