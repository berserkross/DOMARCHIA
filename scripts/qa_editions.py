"""Exercise the installed editions in isolated, disposable browser profiles."""

import hashlib
import json
import os

from selenium.webdriver.common.by import By

from qa_frames import CROSS, TOP, FrameChecks


SAMPLE = {
    "schemaVersion": 1,
    "commands": [
        {"id": "user:saved-rate", "name": "Saved rate", "kind": "action",
         "actionId": "media:rate", "args": {"rate": 1.25}},
        {"id": "user:inert", "name": "Test script", "kind": "script",
         "world": "sandbox", "source": "document.body.dataset.executed = 'yes'"},
    ],
    "blacklist": ["example.invalid"],
    "mediaScope": {"mode": "top", "exclude": ["video.example.org"]},
}
CHILDREN = [["same"], ["same", "nested"], ["cross"]]


class EditionChecks(FrameChecks):
    def check_edition(self):
        edition = self.shadow("#edition")
        assert edition.get_dom_attribute("data-kind") == self.qa.EDITION
        assert edition.text == ("无代理版" if self.qa.LOCAL else "标准版")
        assert not self.shadow("#dual-warning").is_displayed()
        assert self.shadow("#media-mode").is_displayed() == self.qa.LOCAL
        self.observed["edition"] = edition.text
        self.passed()

    def screenshot(self, suffix):
        if os.environ.get("DOMARCHIA_QA_SCREENSHOT") == "1":
            assert self.driver.current_url == TOP + "/media/top"
            target = self.qa.OUT / (self.result["manager"] + "-" + suffix + ".png")
            assert self.driver.save_screenshot(str(target))

    def restore(self, config):
        self.qa.type_shadow(self.driver, self.shadow("#backup-json"), json.dumps(config), replace=True)
        assert json.loads(self.shadow("#backup-json").get_property("value")) == config
        self.apply_backup()

    def apply_backup(self):
        self.qa.click_named(self.driver, "用以上 JSON 替换全部配置")
        self.wait(lambda: "完整配置已恢复" in self.shadow("output").text, "backup-restore")
        assert not self.driver.execute_script("return document.body.dataset.executed")

    def migration(self, downloads):
        # Run only after testing the primary script alone. The source is then
        # suppressed on one loopback path so that we can address the other UI.
        driver = self.driver
        self.stage("backup-migration")
        self.open_page("/media/top")
        self.settings()
        self.restore(SAMPLE)
        name = "domarchia-noagent-backup.json" if self.qa.LOCAL else "domarchia-backup.json"
        backup = downloads / name
        assert not backup.exists()
        self.qa.click_named(driver, "导出 JSON 文件")
        self.wait(lambda: backup.is_file() and backup.stat().st_size, "backup-download")
        raw = backup.read_bytes()
        assert json.loads(raw) == SAMPLE
        assert raw.decode() == self.shadow("#backup-json").get_property("value")
        self.qa.type_shadow(driver, self.shadow("#editor textarea"), "*://*/media/peer", replace=True)
        self.qa.click_named(driver, "保存黑名单")
        self.wait(lambda: "已保存" in self.shadow("output").text, "source-suppressed")

        driver.switch_to.new_window("tab")
        driver.get(TOP + "/install-peer")
        driver.find_element(By.ID, "install").click()
        if not self.qa.click_install_controls(driver):
            raise self.qa.StageFailure("peer-install", "peer install control unavailable")
        driver.switch_to.window(self.qa.safe_handles(driver)[0])
        driver.switch_to.new_window("tab")
        self.open_page("/media/peer")
        peer = "standard" if self.qa.LOCAL else "noagent"
        assert self.shadow("#edition").get_dom_attribute("data-kind") == peer
        assert not self.shadow("#dual-warning").is_displayed()
        assert "Saved rate" not in self.shadow("#commands").text
        self.settings()
        assert self.shadow("#scope-mode").get_property("value") == "all"
        self.shadow('#editor input[type="file"]').send_keys(str(backup.resolve()))
        self.wait(lambda: self.shadow("#backup-json").get_property("value") == raw.decode(), "backup-file")
        self.apply_backup()
        self.open_page("/media/peer")
        assert "仅调整顶层" in self.shadow("#media-mode").text
        assert not driver.execute_script("return document.body.dataset.executed")
        self.command("Saved rate", "已调整 1 个")
        rates = self.rates()
        assert rates == [1.25, 1, 1, 1, 1], rates
        self.qa.click_named(driver, "⚠ Test script")
        assert SAMPLE["commands"][1]["source"] == self.shadow("#confirm pre").text
        self.qa.click_shadow(driver, "#deny")
        self.wait(lambda: self.shadow("output").text == "已取消", "import-deny")
        assert not driver.execute_script("return document.body.dataset.executed")
        self.settings()
        assert self.shadow("#scope-exclude").get_property("value") == "video.example.org"
        assert self.shadow("#editor textarea").get_property("value") == "example.invalid"
        self.observed["migration"] = {
            "file": name, "sha256": hashlib.sha256(raw).hexdigest(), "receiver": peer,
            "separate_storage": True, "rates": rates, "script_cancelled": True,
        }
        self.passed()

        self.stage("dual-install")
        self.open_page("/media/top")
        self.wait(lambda: self.shadow("#dual-warning").is_displayed(), "dual-warning")
        assert self.shadow("#orb").text == "!"
        assert "只启用一个版本" in self.shadow("#dual-warning").text
        assert not any(self.shadow(selector).is_displayed() for selector in ("#commands", "#search", "#settings"))
        hosts = len(driver.find_elements(By.CSS_SELECTOR, "body > div"))
        assert hosts == 1 and len(self.rows("#orb")) == 1
        self.screenshot("dual")
        self.qa.click_shadow(driver, "#close")
        assert not self.shadow("dialog").is_displayed()
        self.observed["dual"] = {"hosts": hosts, "warning": True, "commands_hidden": True}
        self.passed()


class LocalChecks(EditionChecks):
    def packets(self):
        return [self.in_frame(path, "return window.__qaPackets") for path in CHILDREN]

    def page_requests(self, blocked=False):
        # A port request and a direct reply request per child. Check delivery
        # independently: silence alone would also pass for a broken fixture.
        read_rates = "return [...document.querySelectorAll('video,audio')].map(m=>m.playbackRate)"
        before = self.in_frame(["cross"], read_rates) if blocked else self.rates()
        if blocked:
            assert before == [1, 1], before
        replies = self.driver.execute_async_script("""
            const blocked = arguments[0], done = arguments[1], replies = [], ports = [];
            const targets = [document.querySelector('#cross').contentWindow];
            if (!blocked) {
                const same = document.querySelector('#same').contentWindow;
                targets.unshift(same, same.document.querySelector('#nested').contentWindow);
            }
            function reply(e) {
                if (targets.includes(e.source) && e.data?.ns === 'domarchia') replies.push('direct');
            }
            addEventListener('message', reply);
            for (const [index, child] of targets.entries()) {
                const channel = new MessageChannel();
                ports.push(channel.port1);
                channel.port1.onmessage = () => replies.push('port');
                const base = {ns:'domarchia', v:1, nonce:String(index + 1).repeat(32)};
                child.postMessage({...base, type:'media:list'}, '*');
                child.postMessage({...base, type:'media:rate', rate:1.25}, '*', [channel.port2]);
            }
            setTimeout(() => {
                removeEventListener('message', reply);
                ports.forEach(p => p.close());
                done(replies);
            }, 1800);
        """, blocked)
        if blocked:
            delivered = [self.in_frame(["cross"], "return window.__qaPackets")]
            after = self.in_frame(["cross"], read_rates)
        else:
            delivered = self.packets()
            after = self.rates()
        assert delivered == [["media:list", "media:rate"]] * (1 if blocked else 3), delivered
        assert replies == [] and before == after, (replies, before, after)
        return {"received": delivered, "replies": replies, "before": before, "after": after}

    def passive_blacklist(self):
        self.stage("passive-blacklist")
        assert self.in_frame(["cross"], "return window.__qaPackets") == []
        self.observed["blacklist"] = self.page_requests(blocked=True)
        assert self.qa.find_root(self.driver) is None
        self.passed()

    def media_checks(self):
        self.no_child_panel()
        self.stage("media-list")
        _, rows = self.command("媒体列表", "找到 3 个")
        groups = [field.get_dom_attribute("data-frame") for field in self.rows("#media-targets fieldset")]
        kinds = [box.get_dom_attribute("data-kind") for box in self.rows("#media-targets input")]
        assert groups == ["0", "1", "2"] and kinds == ["video", "video", "audio"], (groups, kinds)
        assert rows == [{"frame": "3", "path": "none", "state": "inaccessible", "count": None}], rows
        assert "顶层和同源" in self.shadow("#media-mode").text
        assert "未发送" in self.shadow("#media-paths").text
        dialog = self.shadow("dialog")
        assert dialog.get_property("scrollWidth") <= dialog.get_property("clientWidth")
        self.observed["list"] = {"kinds": kinds, "groups": groups, "paths": rows}
        self.screenshot("media")
        self.passed()

        self.stage("same-rate")
        _, paths = self.command("媒体倍速", "已调整 3 个")
        rates = self.rates()
        assert paths == rows and rates[:2] == [2, 2], (paths, rates)
        self.observed["all"] = {"rates": rates, "paths": paths}
        self.passed()
        self.stage("nested-rate")
        assert rates[2:] == [2, 1, 1], rates
        self.passed()

        self.stage("target-selection")
        self.qa.type_shadow(self.driver, self.shadow('#results input[type="number"]'), "1.5", replace=True)
        self.shadow('#media-targets [data-frame="2"] input').click()
        self.command("媒体倍速", "已调整 1 个")
        actual = self.rates()
        self.observed["selected"] = actual
        assert actual == [2, 2, 1.5, 1, 1], actual
        self.passed()

        self.stage("stale")
        self.in_frame(["same", "nested"], "document.querySelector('audio').replaceWith(document.createElement('audio'))")
        output, _ = self.command("媒体倍速", "已调整 0 个")
        actual = self.rates()
        self.observed["stale"] = {"rates": actual, "message": output}
        assert actual == [2, 2, 1, 1, 1] and "1 个目标已失效" in output, (actual, output)
        self.passed()

        self.stage("zero-packets")
        self.observed["packets"] = self.packets()
        assert self.observed["packets"] == [[], [], []]
        self.passed()
        self.stage("page-request")
        self.observed["requests"] = self.page_requests()
        self.passed()

        self.stage("local-navigation")
        self.command("媒体列表", "找到 3 个")
        self.shadow('#media-targets [data-frame="1"] input').click()
        self.driver.execute_script("document.querySelector('#same').src = arguments[0]", CROSS + "/media/replaced")
        self.wait(lambda: self.in_frame(["same"], "return !!document.querySelector('#replacement')"), "local-replaced")
        output, rows = self.command("媒体倍速", "已调整 0 个")
        after = self.in_frame(["same"], "return [window.__qaPackets, document.querySelector('video').playbackRate]")
        assert "1 个目标已失效" in output and after == [[], 1], (output, after)
        assert all(r["path"] == "none" for r in rows), rows
        self.observed["new_origin"] = {"received": after, "paths": rows, "message": output}
        self.passed()

    def scope_checks(self):
        self.stage("scope-inherited")
        self.settings()
        self.save_scope("filter")
        self.open_page("/media/top")
        assert "已启用" in self.shadow("#media-mode").text
        _, rows = self.command("媒体列表", "找到 1 个")
        assert [(r["frame"], r["state"]) for r in rows] == [("1", "excluded"), ("2", "inaccessible")], rows
        self.command("媒体倍速", "已调整 1 个")
        actual = self.rates()
        self.observed["inherited"] = {"rates": actual, "paths": rows}
        assert actual == [2, 1, 1, 1, 1] and self.packets() == [[], [], []], actual
        self.passed()

        self.stage("scope-top")
        self.settings()
        self.save_scope("top")
        self.open_page("/media/top")
        assert "仅调整顶层媒体" in self.shadow("#media-mode").text
        self.command("媒体列表", "找到 1 个")
        _, paths = self.command("媒体倍速", "已调整 1 个")
        actual, packets = self.rates(), self.packets()
        self.observed["top_only"] = {"rates": actual, "paths": paths, "packets": packets}
        assert not paths and actual == [2, 1, 1, 1, 1] and packets == [[], [], []], (actual, packets)
        self.passed()

        self.stage("scope-restore")
        self.settings()
        self.restore({"schemaVersion": 1, "commands": [], "blacklist": []})
        self.open_page("/media/top")
        self.command("媒体列表", "找到 3 个")
        self.command("媒体倍速", "已调整 3 个")
        actual = self.rates()
        assert actual == [2, 2, 2, 1, 1] and self.packets() == [[], [], []], actual
        self.observed["restored"] = actual
        self.passed()

    def run(self):
        self.result["world"] = "no-agent"
        self.media_checks()
        self.controls()
        self.playing_rate()
        self.scope_checks()
