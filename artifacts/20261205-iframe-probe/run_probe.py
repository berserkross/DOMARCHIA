"""Step 0 identity/port probe for the three userscript managers.

This runner deliberately lives in artifacts/ (not scripts/): it is evidence and a
reproducer for ADR 0007's "execution world and identity" table, not a shipping QA
gate. It reuses the frozen browser/extension profiles from tmp/20261203-step4 so
the measured versions stay 5.5.0 / 2.50.0 / 1.5.2.
"""

from __future__ import annotations

import argparse
import html
import importlib.util
import json
import shutil
import threading
import time
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from selenium.webdriver.common.by import By

ART = Path(__file__).resolve().parent
REPO = ART.parent.parent
QA_PATH = REPO / "scripts" / "qa-step4.py"
PROBE_JS = (ART / "probe.user.js").read_text(encoding="utf-8")

TOP_TEMPLATE = """<!doctype html>
<meta charset="utf-8">
<title>DOMARCHIA probe top</title>
<script>window.__domarchiaProbePage = {marker: "top"};</script>
<iframe id="probe-frame" src="http://127.0.0.1:18765/frame?run=__RUN__"></iframe>
"""

FRAME_TEMPLATE = """<!doctype html>
<meta charset="utf-8">
<title>DOMARCHIA probe frame</title>
<script>window.__domarchiaProbePage = {marker: "frame"};</script>
<p>probe frame</p>
"""

INSTALL_TEMPLATE = """<!doctype html>
<meta charset="utf-8">
<title>Install probe</title>
<a id="install" href="/probe.user.js">Install DOMARCHIA probe</a>
"""

REPORTS: list[dict] = []
REPORTS_LOCK = threading.Lock()


def load_qa():
    spec = importlib.util.spec_from_file_location("domarchia_qa_step4", QA_PATH)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


def run_id_for(manager: str) -> str:
    return "%s-%s" % (manager, time.strftime("%Y%m%d-%H%M%S"))


class Handler(BaseHTTPRequestHandler):
    def _send(self, body: bytes, mime: str = "text/html", status: int = 200) -> None:
        self.send_response(status)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):  # noqa: N802 - BaseHTTPRequestHandler API
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_GET(self):  # noqa: N802 - BaseHTTPRequestHandler API
        parsed = urlparse(self.path)
        path = parsed.path
        run = parse_qs(parsed.query).get("run", ["manual"])[0]
        if path == "/probe.user.js":
            self._send(PROBE_JS.encode("utf-8"), "application/javascript")
        elif path == "/install":
            self._send(INSTALL_TEMPLATE.encode("utf-8"))
        elif path == "/frame":
            self._send(FRAME_TEMPLATE.replace("__RUN__", html.escape(run)).encode("utf-8"))
        elif path == "/health":
            self._send(b"ok", "text/plain")
        else:
            self._send(TOP_TEMPLATE.replace("__RUN__", html.escape(run)).encode("utf-8"))

    def do_POST(self):  # noqa: N802 - BaseHTTPRequestHandler API
        parsed = urlparse(self.path)
        if parsed.path != "/report":
            self._send(b"not found", "text/plain", 404)
            return
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length).decode("utf-8", "replace")
        try:
            payload = json.loads(raw)
        except ValueError:
            payload = {"role": "unparsed", "raw": raw[:2000]}
        with REPORTS_LOCK:
            REPORTS.append(payload)
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()

    def log_message(self, *_args):
        return


def start_servers():
    server_a = ThreadingHTTPServer(("127.0.0.1", 18764), Handler)
    server_b = ThreadingHTTPServer(("127.0.0.1", 18765), Handler)
    for server in (server_a, server_b):
        threading.Thread(target=server.serve_forever, daemon=True).start()
    return server_a, server_b


def reports_for(run_id: str) -> list[dict]:
    with REPORTS_LOCK:
        return [dict(item) for item in REPORTS if item.get("run") == run_id]


def wait_for_reports(run_id: str, timeout: float = 5.0) -> list[dict]:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        reports = reports_for(run_id)
        roles = {item.get("role") for item in reports}
        if {"top", "frame"} <= roles:
            return reports
        time.sleep(0.2)
    return reports_for(run_id)


def install_probe(driver, qa, result: dict) -> None:
    driver.switch_to.new_window("tab")
    driver.get("http://127.0.0.1:18764/install")
    driver.find_element(By.ID, "install").click()
    clicked = qa.click_install_controls(driver, result)
    result["install_confirm_clicked"] = bool(clicked)
    time.sleep(1.5)


def goto_page(driver, qa, url: str) -> None:
    """Navigate a surviving tab; the manager's install-confirm tab often closes itself."""
    for handle in qa.safe_handles(driver):
        try:
            driver.switch_to.window(handle)
            driver.get(url)
            return
        except Exception:
            continue
    driver.switch_to.new_window("tab")
    driver.get(url)


def copy_profile(manager: str, qa) -> Path:
    source = qa.HARNESS / ("profile-" + manager)
    if not source.is_dir():
        raise RuntimeError("missing reusable profile: %s" % source)
    target = qa.HARNESS / ("probe-profile-%s-%s" % (manager, time.time_ns()))
    shutil.copytree(source, target)
    return target


def run_manager(manager: str, qa) -> dict:
    run_id = run_id_for(manager)
    result = {
        "manager": manager,
        "run_id": run_id,
        "started_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "status": "failed",
        "stage": "start",
        "reports": [],
        "result": {},
    }
    driver = None
    firefox_pid = None
    geckodriver_pid = None
    profile = None
    try:
        profile = copy_profile(manager, qa)
        result["profile"] = str(profile)
        driver, service, _extension = qa.make_driver(manager, profile)
        try:
            firefox_pid = int(driver.capabilities.get("moz:processID") or 0)
        except (TypeError, ValueError):
            firefox_pid = None
        try:
            geckodriver_pid = service.process.pid if service.process else None
        except AttributeError:
            geckodriver_pid = None

        addon_id = qa.reusable_addon_id(profile)
        if not addon_id:
            raise RuntimeError("reusable profile has no single app-profile add-on")
        result["addon_id"] = addon_id
        result["stage"] = "driver-ready"

        if manager == "scriptcat":
            result["stage"] = "scriptcat-permissions"
            if not qa.grant_scriptcat_permissions(driver, addon_id, result):
                raise RuntimeError("ScriptCat optional permissions were not granted")

        result["stage"] = "install-probe"
        install_probe(driver, qa, result)

        result["stage"] = "run-probe"
        goto_page(driver, qa, "http://127.0.0.1:18764/?run=" + run_id)
        reports = wait_for_reports(run_id, timeout=6.0)
        result["reports"] = reports
        result["stage"] = "reports-collected"
        if not reports:
            raise RuntimeError("no probe report reached the runner")
        result["status"] = "collected"
    except Exception as exc:  # noqa: BLE001 - evidence runner records every failure
        result["error"] = repr(exc)
        result["traceback"] = traceback.format_exc()
    finally:
        if driver is not None:
            try:
                result["tabs"] = qa.snapshot(driver)
            except Exception as exc:  # noqa: BLE001
                result["tabs_error"] = repr(exc)
            qa.quit_driver(driver, firefox_pid, geckodriver_pid)
        result["finished_at"] = time.strftime("%Y-%m-%dT%H:%M:%S%z")
    return result


def classify(result: dict) -> dict:
    reports = result.get("reports") or []
    top = next((item for item in reports if item.get("role") == "top"), {})
    frame = next((item for item in reports if item.get("role") == "frame"), {})
    source_reply = bool(top.get("sourceReply"))
    same_top = bool(frame.get("sameTop"))
    top_saw_frame = bool(top.get("topSawFrame"))
    port_reply = bool(top.get("portReply"))
    return {
        "world_top": (top.get("world") or {}).get("world", "missing"),
        "world_frame": (frame.get("world") or {}).get("world", "missing"),
        "frame_world_detail": frame.get("world") or {},
        "top_world_detail": top.get("world") or {},
        "one_frame_sees_top": same_top,
        "two_frame_replies_top": source_reply,
        "three_top_sees_frame": top_saw_frame,
        "four_port_reply": port_reply,
        "source_origin": top.get("sourceOrigin"),
        "event_origin": frame.get("eventOrigin"),
        "top_errors": top.get("errors") or [],
        "frame_same_top_error": frame.get("sameTopError"),
        "frame_source_reply_error": frame.get("sourceReplyError"),
        "frame_port_reply_error": frame.get("portReplyError"),
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--manager", choices=("tampermonkey", "violentmonkey", "scriptcat", "all"), default="all")
    args = parser.parse_args()

    qa = load_qa()
    try:
        qa.SERVER.shutdown()
        qa.SERVER.server_close()
    except Exception:
        pass
    time.sleep(0.5)
    servers = start_servers()
    managers = ("tampermonkey", "violentmonkey", "scriptcat") if args.manager == "all" else (args.manager,)
    all_results = []
    try:
        for manager in managers:
            print("== PROBE", manager, flush=True)
            result = run_manager(manager, qa)
            result["verdict"] = classify(result)
            all_results.append(result)
            (ART / "results" / (manager + ".json")).write_text(
                json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
            )
            print(json.dumps({"manager": manager, "status": result["status"], "verdict": result["verdict"]}, ensure_ascii=False), flush=True)
    finally:
        for server in servers:
            server.shutdown()
            server.server_close()
        (ART / "results" / "all.json").write_text(
            json.dumps(all_results, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
