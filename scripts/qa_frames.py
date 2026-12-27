"""Loopback browser checks for the exact installed DOMARCHIA distribution."""

import io
import json
import os
import secrets
import threading
import time
import wave
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support.ui import Select

from qa_evidence import check_media_layout


TOP = "http://127.0.0.1:18764"
CROSS = "http://127.0.0.1:18765"
INNER = "http://127.0.0.1:18766"
PROBE = Path(__file__).resolve().parents[1] / "artifacts/20261205-iframe-probe/probe.user.js"
RELEASE_NAVIGATION = threading.Event()
REPORTS = {}
HEADER = """<!doctype html><meta charset="utf-8"><title>QA_PRIVATE_TITLE</title>
<script>
window.__qaPackets = [];
window.addEventListener("message", e => {
  if (e.data?.ns === "domarchia" && e.source === window.top)
    window.__qaPackets.push(e.data.type);
});
</script><body>"""
CROSS_FRAME = f'<iframe id="cross" src="{CROSS}/media/cross"></iframe>'
PAGES = {
    "/media/top": '<video></video><iframe id="same" src="/media/same"></iframe>' + CROSS_FRAME,
    "/media/same": '<video></video><iframe id="nested" src="/media/nested"></iframe>',
    "/media/nested": "<audio></audio>",
    "/media/cross": '<video preload="none" src="/PRIVATE_SRC"></video><audio></audio>',
    "/media/replaced": '<video id="replacement"></video>',
    "/media/layers": f'<iframe id="outer" src="{CROSS}/media/outer"></iframe>',
    "/media/outer": (
        '<video></video><iframe id="same" src="/media/nested"></iframe>'
        f'<iframe id="inner" src="{INNER}/media/nested"></iframe>'
    ),
    "/media/scope": (
        '<video></video><iframe id="same" src="/media/same"></iframe>' + CROSS_FRAME
        + '<iframe id="redirected" src="/media/redirect"></iframe>'
    ),
    "/media/play": f'<iframe id="cross" src="{CROSS}/media/playing"></iframe>',
    "/media/play-local": '<iframe id="cross" src="/media/playing"></iframe>',
    "/media/playing": (
        '<audio muted preload="auto" src="/media/silence.wav"></audio>'
        '<button id="start" onclick="document.querySelector(\'audio\').play()">Start</button>'
    ),
    "/media/controls": (
        f'<iframe id="no-scripts" sandbox src="{CROSS}/media/cross"></iframe>'
        f'<iframe id="opaque" sandbox="allow-scripts" src="{CROSS}/media/cross"></iframe>'
        '<iframe id="absent" src="data:text/html,%3Cvideo%3E%3C/video%3E"></iframe>'
    ),
    "/media/navigation": "<p>Navigation in progress</p>",
    "/blocked": CROSS_FRAME,
    "/identity/install": '<a id="install" href="/identity/probe.user.js">Install probe</a>',
}
PAGES["/media/peer"] = PAGES["/media/top"]


def fixture(raw_path):
    url = urlsplit(raw_path)
    if url.path == "/media/silence.wav":
        buffer = io.BytesIO()
        with wave.open(buffer, "wb") as stream:
            stream.setparams((1, 2, 8000, 0, "NONE", ""))
            stream.writeframes(bytes(60 * 8000 * 2))
        return buffer.getvalue(), "audio/wav"
    if url.path == "/identity/probe.user.js":
        return PROBE.read_bytes(), "application/javascript"
    if url.path == "/media/slow":
        RELEASE_NAVIGATION.wait(20)
        body = "<video></video>"
    elif url.path in ("/identity/top", "/identity/frame"):
        run = parse_qs(url.query).get("run", [""])[0]
        body = "<script>window.__domarchiaProbePage = true</script>"
        if url.path == "/identity/top" and run in REPORTS:
            body += f'<iframe id="probe-frame" src="{CROSS}/identity/frame?run={run}"></iframe>'
    else:
        body = PAGES.get(url.path, "<p>fixture</p>")
    return (HEADER + body).encode("utf-8"), "text/html"


def record_probe(report):
    if isinstance(report, dict) and report.get("run") in REPORTS and report.get("role") in ("top", "frame"):
        REPORTS[report["run"]][report["role"]] = report


class FrameChecks:
    def __init__(self, driver, result, qa):
        self.driver = driver
        self.result = result
        self.qa = qa
        self.observed = result.setdefault("observations", {})

    def stage(self, name):
        self.qa.mark(self.result, name)

    def passed(self):
        name = self.result["current_stage"]
        self.result["passed"].append(name)
        print("CHECK", name, "PASS")

    def wait(self, predicate, label, seconds=8):
        self.qa.wait_until(self.driver, predicate, seconds, label)

    def shadow(self, selector):
        return self.qa.shadow_query(self.driver, selector)

    def rows(self, selector):
        return self.qa.find_root(self.driver).find_elements(By.CSS_SELECTOR, selector)

    def in_frame(self, path, script):
        try:
            for frame in path:
                self.driver.switch_to.frame(self.driver.find_element(By.ID, frame))
            return self.driver.execute_script(script)
        finally:
            self.driver.switch_to.default_content()

    def rates(self):
        return [
            rate
            for path in [[], ["same"], ["same", "nested"], ["cross"]]
            for rate in self.in_frame(path, "return [...document.querySelectorAll('video,audio')].map(m => m.playbackRate)")
        ]

    def command(self, label, prefix):
        self.qa.click_named(self.driver, label)
        self.wait(lambda: self.shadow("#media").get_dom_attribute("inert") is None, "media-ready")
        output = self.shadow("output").text
        assert output.startswith(prefix), output
        rows = []
        for row in self.rows("#media-paths div"):
            rows.append({key: row.get_dom_attribute("data-" + key) for key in ("frame", "path", "state", "count")})
        return output, rows

    def media_layout(self):
        # Measure before any item clicks or WebDriver scrolling.
        layout = self.driver.execute_script("""
            const [results, targets, paths] = arguments;
            const bottom = el => el.getBoundingClientRect().bottom;
            return {
              width: innerWidth, height: innerHeight,
              targetsOverflow: targets.scrollHeight - targets.clientHeight,
              pathsOverflow: paths.scrollHeight - paths.clientHeight,
              freeBelow: Math.floor(bottom(results) - bottom(targets))
            };
        """, self.shadow("#results"), self.shadow("#media-targets"), self.shadow("#media-paths"))
        check_media_layout(layout)
        return layout

    def open_page(self, path):
        self.driver.get(TOP + path)
        self.wait(lambda: self.qa.find_root(self.driver), "media-panel")
        self.qa.click_shadow(self.driver, "#orb")

    def passive_blacklist(self):
        self.stage("passive-blacklist")
        driver = self.driver
        # A passive result is meaningful only if this same agent can answer
        # an explicit page-originated request. Verify both sides in one frame.
        before = self.in_frame(["cross"], "return [window.__qaPackets, document.querySelector('video').playbackRate]")
        assert before == [[], 1], before
        reply = driver.execute_async_script("""
            const finish = arguments[0], channel = new MessageChannel();
            const nonce = 'a'.repeat(32);
            channel.port1.onmessage = e => finish(e.data);
            document.querySelector('#cross').contentWindow.postMessage(
              {ns:'domarchia', v:1, type:'media:rate', nonce, rate:1.25}, '*', [channel.port2]);
            setTimeout(() => finish(null), 2000);
        """)
        after = self.in_frame(["cross"], "return [window.__qaPackets, document.querySelector('video').playbackRate]")
        self.observed["blacklist"] = {"before": before, "after_page_request": after}
        assert reply and reply.get("ok") and reply.get("count") == 2, reply
        assert after == [["media:rate"], 1.25], after
        assert self.qa.find_root(driver) is None
        self.passed()

    def no_child_panel(self):
        self.stage("media-no-ui")
        self.open_page("/media/top")
        for path in [["same"], ["same", "nested"], ["cross"]]:
            try:
                for frame in path:
                    self.driver.switch_to.frame(self.driver.find_element(By.ID, frame))
                assert self.qa.find_root(self.driver) is None, path
            finally:
                self.driver.switch_to.default_content()
        self.passed()

    def media_checks(self):
        self.no_child_panel()
        self.stage("media-list")
        output, rows = self.command("媒体列表", "找到")
        groups = self.rows("#media-targets fieldset")
        labels = [row.text for row in self.rows("#media-targets label")]
        kinds = [box.get_dom_attribute("data-kind") for box in self.rows("#media-targets input")]
        self.observed["list"] = {"kinds": kinds, "labels": labels, "paths": rows, "layout": self.media_layout()}
        assert len(groups) == 4 and output.startswith("找到 5 个"), (labels, output)
        assert kinds == ["video", "video", "audio", "video", "audio"], kinds
        assert [node.text for node in self.rows("#media-targets legend")] == ["顶层页面", "iframe 1", "iframe 2", "iframe 3"]
        assert all(label in ("视频 · 时长未知 · 已暂停", "音频 · 时长未知 · 已暂停") for label in labels)
        markup = self.shadow("#media-targets").get_attribute("innerHTML")
        assert not any(word in markup for word in ("127.0.0.1", "PRIVATE_SRC", "QA_PRIVATE_TITLE"))
        self.passed()

        self.stage("referrer-path")
        assert rows == [{"frame": "3", "path": "port", "state": "ack", "count": "2"}], rows
        assert len(self.rows("#media-targets .hint")) == 1
        assert "黑名单" in self.shadow('#media-targets [data-frame="3"] .hint').text
        dialog = self.shadow("dialog")
        assert dialog.get_property("scrollWidth") <= dialog.get_property("clientWidth")
        status = self.shadow("output").rect
        assert status["y"] + status["height"] <= dialog.rect["y"] + dialog.rect["height"], status
        self.passed()

        if os.environ.get("DOMARCHIA_QA_SCREENSHOT") == "1":
            # Capture only our local media fixture, never extension or permission tabs.
            assert self.driver.current_url == TOP + "/media/top"
            image = self.qa.OUT / (self.result["manager"] + "-media.png")
            assert self.driver.save_screenshot(str(image))

        self.stage("same-rate")
        output, rows = self.command("媒体倍速", "已调整")
        rates = self.rates()
        self.observed["all"] = {"rates": rates, "paths": rows, "message": output}
        assert rates[:2] == [2, 2], rates
        self.passed()
        self.stage("nested-rate")
        assert rates[2] == 2, rates
        self.passed()
        self.stage("cross-rate")
        assert rows == [{"frame": "3", "path": "port", "state": "ack", "count": "2"}], rows
        assert rates[3:] == [2, 2] and output.startswith("已调整 5 个"), (rates, output)
        self.passed()

        self.stage("target-selection")
        value = self.shadow('#results input[type="number"]')
        self.qa.type_shadow(self.driver, value, "1.5", replace=True)
        assert value.get_property("value") == "1.5"
        selected = self.observed["selected"] = []
        for number, kind, expected in [
            (1, "video", [2, 1.5, 2, 2, 2]),
            (3, "audio", [2, 1.5, 2, 2, 1.5]),
        ]:
            self.shadow(f'#media-targets [data-frame="{number}"] input[data-kind="{kind}"]').click()
            self.shadow("#media-toggle").click()
            assert not self.shadow("#media-targets").is_displayed()
            assert "已选 1 项" in self.shadow("#media-scope").text
            for _ in range(2):
                output, rows = self.command("媒体倍速", "已调整 1 个")
                actual = self.rates()
                selected.append({"rates": actual, "paths": rows})
                assert actual == expected, actual
                if number == 3:
                    assert rows == [{"frame": "3", "path": "port", "state": "ack", "count": "1"}], rows
                else:
                    assert rows == [], rows
            self.shadow("#media-toggle").click()
            assert len(self.rows("#media-targets input:checked")) == 1
            if number == 1:
                self.shadow("#media-clear").click()
        self.passed()

        self.stage("stale")
        self.shadow('#media-targets [data-frame="1"] input').click()
        self.in_frame(["same"], "document.querySelector('video').replaceWith(document.createElement('video'))")
        self.driver.execute_script("document.querySelector('#cross').src = arguments[0]", CROSS + "/media/replaced")
        self.wait(lambda: self.in_frame(["cross"], "return !!document.querySelector('#replacement')"), "replaced-frame")
        output, rows = self.command("媒体倍速", "已调整 0 个")
        actual = self.rates()
        self.observed["stale"] = {"rates": actual, "paths": rows, "message": output}
        assert "2 个目标已失效" in output and actual == [2, 1, 2, 1], (output, actual)
        assert rows[0]["state"] == "stale" and rows[0]["path"] == "port", rows
        self.command("媒体列表", "找到 4 个")
        assert not self.rows("#media-targets input:checked")
        for number in (1, 3):
            self.shadow(f'#media-targets [data-frame="{number}"] input').click()
        output, rows = self.command("媒体倍速", "已调整 2 个")
        actual = self.rates()
        self.observed["reselected"] = {"rates": actual, "paths": rows}
        assert actual == [2, 1.5, 2, 1.5] and rows[0]["count"] == "1", (actual, rows)
        self.passed()

    def controls(self):
        self.stage("sandbox-controls")
        self.open_page("/media/controls")
        output, rows = self.command("媒体列表", "找到")
        assert len(rows) == 3, (output, rows)
        controls = self.observed["sandbox"] = {
            "no_scripts": rows[0], "opaque_allow_scripts": rows[1], "no_match": rows[2]
        }
        assert rows[0]["state"] == "unsupported" and rows[0]["path"] == "none", rows
        if self.qa.LOCAL:
            assert all(r["state"] == "inaccessible" and r["path"] == "none" for r in rows[1:]), rows
        else:
            assert rows[1]["state"] in ("ack", "rejected", "no-agent") and rows[1]["path"] == "port", rows
            if rows[1]["state"] == "ack":
                assert rows[1]["count"] == "2", rows
            assert rows[2]["path"] == "port" and rows[2]["state"] == "no-agent", rows
        controls["page_list_probe"] = self.driver.execute_async_script("""
            const finish = arguments[0], channel = new MessageChannel();
            channel.port1.onmessage = e => finish(e.data.ok ? "ack" : "rejected");
            document.querySelector('#no-scripts').contentWindow.postMessage(
              {ns:'domarchia', v:1, type:'media:list', nonce:'b'.repeat(32)}, '*', [channel.port2]);
            setTimeout(() => finish("no-agent"), 800);
        """)
        if self.qa.LOCAL:
            assert controls["page_list_probe"] == "no-agent", controls
        self.passed()

        self.stage("navigating")
        self.open_page("/media/navigation")
        RELEASE_NAVIGATION.clear()
        try:
            self.driver.execute_script("""
                const child = document.createElement('iframe');
                child.src = arguments[0]; document.body.append(child);
            """, CROSS + "/media/slow")
            output, rows = self.command("媒体倍速", "已调整 0 个")
            self.observed["navigating"] = {"paths": rows, "message": output}
            assert len(rows) == 1 and rows[0]["state"] == "navigating", (output, rows)
        finally:
            RELEASE_NAVIGATION.set()
        self.passed()

    def playing_rate(self):
        self.stage("playing-rate")
        driver = self.driver
        driver.get(TOP + ("/media/play-local" if self.qa.LOCAL else "/media/play"))
        self.wait(lambda: self.qa.find_root(driver), "player-panel")
        driver.switch_to.frame(driver.find_element(By.ID, "cross"))
        try:
            driver.find_element(By.ID, "start").click()
            self.wait(lambda: driver.execute_script("""
                const m = document.querySelector('audio');
                return !m.paused && m.currentTime > 0 && m.duration === 60;
            """), "media-playing")
        finally:
            driver.switch_to.default_content()
        self.qa.click_shadow(driver, "#orb")
        self.command("媒体列表", "找到 1 个")
        assert "音频 · 1:00 · 播放中" in self.shadow("#media-targets label").text
        _, rows = self.command("媒体倍速", "已调整 1 个")
        if self.qa.LOCAL:
            assert rows == [], rows
        else:
            assert rows[0]["state"] == "ack" and rows[0]["path"] == "port", rows
        driver.switch_to.frame(driver.find_element(By.ID, "cross"))
        try:
            sample = driver.execute_async_script("""
                const done = arguments[0], m = document.querySelector('audio');
                function sample(ms, report) {
                    const start = performance.now(), media = m.currentTime;
                    setTimeout(() => {
                        const elapsed = (performance.now() - start) / 1000;
                        report({elapsed, advanced: m.currentTime - media, rate: m.playbackRate, paused: m.paused});
                    }, ms);
                }
                // Keep the immediate sample and measure the same continuously
                // playing element again after audio buffers have settled.
                sample(1200, early => sample(8000, steady => done({...early, steady})));
            """)
        finally:
            driver.switch_to.default_content()
        self.observed["playing"] = sample
        assert sample["rate"] == 2 and not sample["paused"], sample
        assert 1.6 <= sample["advanced"] / sample["elapsed"] <= 2.4, sample
        steady = sample["steady"]
        assert steady["rate"] == 2 and not steady["paused"], steady
        assert 1.90 <= steady["advanced"] / steady["elapsed"] <= 2.10, steady
        self.passed()

    def nested_boundary(self):
        self.stage("nested-boundary")
        self.open_page("/media/layers")
        self.wait(lambda: self.in_frame(["outer", "inner"], "return !!document.querySelector('audio')"),
                  "inner-ready")
        _, rows = self.command("媒体列表", "找到 2 个")
        assert rows == [{"frame": "1", "path": "port", "state": "ack", "count": "2"}], rows
        self.command("媒体倍速", "已调整 2 个")
        rates = [self.in_frame(path, "return document.querySelector('video,audio').playbackRate")
                 for path in [["outer"], ["outer", "same"], ["outer", "inner"]]]
        packets = self.in_frame(["outer", "inner"], "return window.__qaPackets")
        assert rates == [2, 2, 1] and packets == [], (rates, packets)
        # Independent read-only page probe on our fixture, after verifying no
        # product request reached the second cross-origin boundary.
        visibility = self.driver.execute_async_script("""
            const [origin, done] = arguments;
            const child = window.frames[0].frames[1];
            let canReadElement = false;
            try { canReadElement = !!child.frameElement; } catch {}
            const channel = new MessageChannel(), nonce = 'c'.repeat(32);
            function finish(count) {
              clearTimeout(timer);
              channel.port1.close();
              done({canReadElement, count});
            }
            const timer = setTimeout(() => finish(null), 2000);
            channel.port1.onmessage = ({data}) => {
              if (data?.ok && data.nonce === nonce && data.type === 'media:list:result')
                finish(data.items.length);
            };
            child.postMessage({ns:'domarchia', v:1, type:'media:list', nonce}, origin, [channel.port2]);
        """, INNER)
        after = self.in_frame(["outer", "inner"], "return window.__qaPackets")
        self.observed["layers"] = {"rates": rates, "inner_packets": packets, "page_probe": visibility,
                                   "after_probe": after}
        assert visibility == {"canReadElement": False, "count": 1} and after == ["media:list"], (visibility, after)
        self.passed()

    def settings(self):
        self.qa.click_shadow(self.driver, "#settings")
        self.wait(lambda: self.shadow("#scope-mode").is_displayed(), "media-settings")

    def open_preview(self):
        self.qa.click_named(self.driver, "预览恢复")
        self.wait(lambda: self.shadow("#restore-preview").is_displayed(), "restore-open")

    def apply_backup(self):
        self.open_preview()
        self.qa.click_shadow(self.driver, "#restore-apply")
        self.wait(lambda: "完整配置已恢复" in self.shadow("output").text, "backup-restore")
        assert not self.driver.execute_script("return document.body.dataset.executed")

    def save_scope(self, mode, exclude=None):
        Select(self.shadow("#scope-mode")).select_by_value(mode)
        if exclude is not None:
            field = self.shadow("#scope-exclude")
            self.qa.type_shadow(self.driver, field, exclude, replace=True)
            assert field.get_property("value") == exclude
        self.qa.click_named(self.driver, "保存媒体范围")
        self.wait(lambda: "媒体范围已保存" in self.shadow("#scope-feedback").text, "scope-save")

    def scope_checks(self):
        driver = self.driver
        self.stage("scope-inherited")
        self.settings()
        self.save_scope("filter")
        self.open_page("/media/top")
        assert "已启用" in self.shadow("#media-mode").text
        output, rows = self.command("媒体列表", "找到 3 个")
        # An excluded subtree isn't enumerated, so its nested audio consumes no frame ID.
        assert [(r["frame"], r["state"]) for r in rows] == [("1", "excluded"), ("2", "ack")], (output, rows)
        _, rows = self.command("媒体倍速", "已调整 3 个")
        actual = self.rates()
        self.observed["inherited"] = {"rates": actual, "paths": rows}
        assert actual == [2, 1, 1, 2, 2] and rows[1]["path"] == "port", (actual, rows)
        self.passed()

        self.stage("scope-navigation")
        self.shadow('#media-targets [data-frame="2"] input[data-kind="video"]').click()
        driver.execute_script("document.querySelector('#cross').src = arguments[0]", INNER + "/media/replaced")
        self.wait(lambda: self.in_frame(["cross"], "return !!document.querySelector('#replacement')"), "new-site")
        output, rows = self.command("媒体倍速", "已调整 0 个")
        received = self.in_frame(["cross"], "return [window.__qaPackets, document.querySelector('video').playbackRate]")
        self.observed["new_origin"] = {"received": received, "paths": rows, "message": output}
        assert "1 个目标已失效" in output and received == [[], 1] and not rows, (output, received, rows)
        self.passed()

        self.stage("scope-filter")
        self.settings()
        field = self.shadow("#editor textarea")
        self.qa.type_shadow(driver, field, "*://*/blocked", replace=True)
        self.qa.click_named(driver, "保存黑名单")
        self.wait(lambda: "黑名单已保存" in self.shadow("output").text, "startup-save")
        self.save_scope("filter", CROSS)
        if os.environ.get("DOMARCHIA_QA_SCREENSHOT") == "1":
            assert driver.current_url == TOP + "/media/top"
            driver.execute_script("arguments[0].scrollIntoView({block:'center'})", self.shadow("#editor fieldset"))
            assert driver.save_screenshot(str(self.qa.OUT / (self.result["manager"] + "-scope.png")))
        self.open_page("/media/scope")
        self.command("媒体列表", "找到 3 个")
        _, rows = self.command("媒体倍速", "已调整 3 个")
        actual = self.rates()
        packets = self.in_frame(["cross"], "return window.__qaPackets")
        self.observed["excluded"] = {"rates": actual, "paths": rows, "packets": packets}
        assert rows[0]["state"] == "excluded" and rows[0]["path"] == "none", rows
        assert actual == [2, 2, 2, 1, 1] and packets == [], (actual, packets)
        self.passed()

        self.stage("scope-redirect")
        received = self.in_frame(["redirected"], """
            return [location.origin, window.__qaPackets, document.querySelector('video').playbackRate];
        """)
        self.observed["redirect"] = {"received": received, "path": rows[1]}
        assert rows[1]["state"] == "unverified" and rows[1]["path"] == "port", rows
        assert received == [CROSS, [], 1], received
        self.passed()

        self.stage("scope-invalid")
        self.settings()
        field = self.shadow("#scope-exclude")
        assert field.get_property("value") == CROSS
        self.qa.type_shadow(driver, field, "invalid/path", replace=True)
        self.qa.click_named(driver, "保存媒体范围")
        self.wait(lambda: "第 1 条" in self.shadow("#scope-feedback").text, "invalid-rule")
        self.passed()

        self.stage("scope-top")
        self.save_scope("top")
        self.open_page("/media/top")
        assert "仅调整顶层" in self.shadow("#media-mode").text
        self.command("媒体列表", "找到 1 个")
        _, rows = self.command("媒体倍速", "已调整 1 个")
        actual = self.rates()
        packets = self.in_frame(["cross"], "return window.__qaPackets")
        self.observed["top_only"] = {"rates": actual, "paths": rows, "packets": packets}
        assert rows == [] and actual == [2, 1, 1, 1, 1] and packets == [], (actual, rows, packets)
        self.passed()

        self.stage("scope-restore")
        self.settings()
        assert self.shadow("#scope-exclude").get_property("value") == CROSS
        legacy = json.dumps({"schemaVersion": 1, "commands": [], "blacklist": []})
        self.qa.type_shadow(driver, self.shadow("#backup-json"), legacy, replace=True)
        assert self.shadow("#backup-json").get_property("value") == legacy
        self.apply_backup()
        self.open_page("/media/top")
        assert not self.shadow("#media-mode").is_displayed()
        self.command("媒体列表", "找到 5 个")
        self.command("媒体倍速", "已调整 5 个")
        actual = self.rates()
        assert actual == [2, 2, 2, 2, 2], actual
        self.observed["restored"] = actual
        self.passed()

    def world_probe(self):
        # Install the frozen diagnostic only after single-edition media checks.
        # Its identity fixture is separate from the subsequent migration pages.
        self.stage("world-probe")
        driver = self.driver
        driver.switch_to.new_window("tab")
        driver.get(TOP + "/identity/install")
        driver.find_element(By.ID, "install").click()
        if not self.qa.click_install_controls(driver):
            raise self.qa.StageFailure("world-probe", "probe install control unavailable")
        live = self.qa.safe_handles(driver)
        driver.switch_to.window(live[0])
        driver.switch_to.new_window("tab")
        for attempt in range(3):
            run = secrets.token_hex(12)
            reports = REPORTS[run] = {}
            try:
                driver.get(TOP + "/identity/top?run=" + run)
                deadline = time.monotonic() + 5
                while time.monotonic() < deadline and not ("frame" in reports and "top" in reports):
                    time.sleep(0.1)
                if reports:
                    break
            finally:
                REPORTS.pop(run, None)
        frame, top = reports.get("frame", {}), reports.get("top", {})
        checks = {
            "frame_sees_top": frame.get("sameTop") is True and frame.get("eventOrigin") == TOP,
            "source_reply": frame.get("sourceReplySent") is True and top.get("sourceReply") is True
                            and top.get("sourceOrigin") == CROSS,
            "top_sees_frame": top.get("topSawFrame") is True,
            "port_reply": frame.get("portReplySent") is True and top.get("portReply") is True,
        }
        world = frame.get("world", {}).get("world")
        self.result["world"] = world
        self.observed["probe"] = checks
        assert frame.get("nonce") and frame["nonce"] == top.get("nonce"), reports
        assert world in ("content-sandbox", "page") and world == top.get("world", {}).get("world"), reports
        assert all(checks.values()), checks
        self.passed()

    def run(self):
        self.media_checks()
        self.controls()
        self.playing_rate()
        self.nested_boundary()
        self.scope_checks()
