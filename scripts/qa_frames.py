"""Two-origin browser checks for the exact installed DOMARCHIA distribution."""

import os
import secrets
import threading
import time
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys


TOP = "http://127.0.0.1:18764"
CROSS = "http://127.0.0.1:18765"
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
    "/media/controls": (
        f'<iframe id="no-scripts" sandbox src="{CROSS}/media/cross"></iframe>'
        f'<iframe id="opaque" sandbox="allow-scripts" src="{CROSS}/media/cross"></iframe>'
        '<iframe id="absent" src="data:text/html,%3Cvideo%3E%3C/video%3E"></iframe>'
    ),
    "/media/navigation": "<p>Navigation in progress</p>",
    "/blocked": CROSS_FRAME,
    "/identity/install": '<a id="install" href="/identity/probe.user.js">Install probe</a>',
}


def fixture(raw_path):
    url = urlsplit(raw_path)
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

    def media_checks(self):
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

        self.stage("media-list")
        output, rows = self.command("媒体列表", "找到")
        groups = self.rows("#media-targets fieldset")
        labels = [row.text for row in self.rows("#media-targets label")]
        kinds = [box.get_dom_attribute("data-kind") for box in self.rows("#media-targets input")]
        self.observed["list"] = {"kinds": kinds, "labels": labels, "paths": rows}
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
        value.clear()
        value.send_keys("1.5")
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

    def world_probe(self):
        # Install the frozen diagnostic script last. It is never bundled with
        # DOMARCHIA or present during any of the product behavior checks.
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
        self.world_probe()
