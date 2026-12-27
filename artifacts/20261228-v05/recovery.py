"""Verify emergency undo from an open tab, only in disposable test profiles."""
import hashlib
import json
import sys
import tempfile
import threading
import time
from http.server import ThreadingHTTPServer
from pathlib import Path

from upgrade import EditionChecks, LocalPages, SAMPLE, install, new, new_tab, qa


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
    # Keep one narrow rule so the next page can prove it read the new setting.
    qa.type_shadow(driver, patterns, "keep.invalid", replace=True)
    assert checks.shadow("#save-blacklist").is_enabled()
    qa.click_shadow(driver, "#save-blacklist")
    checks.wait(lambda: "黑名单已保存" in checks.shadow("output").text, "undo")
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
    profile = Path(tempfile.mkdtemp(prefix="recovery-" + manager + "-", dir=qa.OUT))
    result = {"manager": manager, "edition": qa.EDITION, "started_at": qa.now()}
    driver = service = None
    try:
        if qa.CHROME:
            import qa_chrome
            driver, service, folder = qa_chrome.make_chrome(profile, qa.OUT, qa.HEADFUL, manager)
            addon = qa_chrome.install_manager(driver, folder, result, qa.HEADFUL)
        else:
            driver, service, xpi = qa.make_driver(manager, profile)
            addon = qa.install_firefox(driver, xpi, False, profile, result)
        install(driver, new)
        if not qa.CHROME and manager == "scriptcat":
            assert qa.grant_scriptcat_permissions(driver, addon, result)
        new_tab(driver)
        qa.wait_for_root_after_reload(driver, result)
        qa.click_shadow(driver, "#orb")
        checks = EditionChecks(driver, result, qa)
        manual = check_path(checks, False)
        driver.refresh()
        checks.wait(lambda: qa.find_root(driver), "next-path")
        qa.click_shadow(driver, "#orb")
        restore = check_path(checks, True)
        record = {k: result[k] for k in ("manager", "edition", "environment", "started_at")}
        assert record["environment"]["fresh_profile"] is True
        record.update(finished_at=qa.now(), manual=manual, restore=restore,
                      sha256=hashlib.sha256(new).hexdigest(), suite_sha256=qa.qa_evidence.suite_digest(),
                      probe_sha256=hashlib.sha256(Path(__file__).read_text(encoding="utf-8").encode()).hexdigest())
        qa.write_result(qa.OUT / (manager + "-recovery.json"), record)
        print("RECOVERY PASS", qa.EDITION, manager, "manual + restore")
    finally:
        if driver is not None:
            pid = driver.capabilities.get("moz:processID")
            qa.quit_driver(driver, pid, service.process.pid if service.process else None)


if __name__ == "__main__":
    qa.OUT.mkdir(parents=True, exist_ok=True)
    managers = [v for v in sys.argv[1:] if v not in ("--chrome", "--no-agent")] or qa.MANAGERS
    if not set(managers).issubset(qa.MANAGERS):
        raise SystemExit("unknown manager")
    with ThreadingHTTPServer(("127.0.0.1", 18764), LocalPages) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            for manager in managers:
                check(manager)
        finally:
            server.shutdown()
