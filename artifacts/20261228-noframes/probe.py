"""Paired @noframes test, run from the checkout root. No shipped code is installed."""
import hashlib
import importlib.util
import json
import os
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait

if not os.environ.get("DOMARCHIA_QA_OUTPUT"):
    raise SystemExit("Set DOMARCHIA_QA_OUTPUT to a dedicated scratch directory")
scripts = Path.cwd() / "scripts"
sys.path.insert(0, str(scripts))
spec = importlib.util.spec_from_file_location("qa_step4", scripts / "qa-step4.py")
qa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(qa)

PATH = "/domarchia-frame-check/"
ROOT = qa.SERVER_URL + PATH
CROSS = "http://127.0.0.1:18765" + PATH
INNER = "http://127.0.0.1:18766" + PATH
FRAMES = ["", "same", "same/inner", "cross", "cross/inner", "opaque", "noscripts"]
PAGES = {
    "install": '<a id="control" href="control.user.js">control</a> <a id="limited" href="limited.user.js">limited</a>',
    "top": (
        '<video></video><iframe id="same" src="same"></iframe>'
        f'<iframe id="cross" src="{CROSS}cross"></iframe>'
        f'<iframe id="opaque" sandbox="allow-scripts" src="{CROSS}leaf"></iframe>'
        f'<iframe id="noscripts" sandbox src="{CROSS}leaf"></iframe>'
    ),
    "same": '<video></video><iframe id="inner" src="leaf"></iframe>',
    "cross": f'<video></video><iframe id="inner" src="{INNER}leaf"></iframe>',
    "leaf": '<video></video>',
}


def program(kind):
    header = (scripts / "header.txt").read_text(encoding="utf-8")
    header = header.replace("@name         DOMARCHIA", "@name         DOMARCHIA QA " + kind)
    header = header.replace("@match        *://*/*", "@match        http://127.0.0.1" + PATH + "*")
    if "*://*/*" in header or "@noframes" in header or "http://127.0.0.1" + PATH not in header:
        raise ValueError("unexpected header")
    if kind == "limited":
        header = header.replace("// ==/UserScript==", "// @noframes\n// ==/UserScript==")
    # Always mark execution before the top check. A runtime guard must not
    # mask a manager that injected the limited script into a child document.
    body = 'document.documentElement.setAttribute("data-qa-' + kind + '", "1");\n'
    if kind == "limited":
        body += """
if (window.top === window.self) {
  const apply = () => {
    const child = document.getElementById('same')?.contentDocument;
    const video = child?.querySelector('video');
    if (video) video.playbackRate = 1.5;
  };
  if (document.readyState === 'complete') apply();
  else window.addEventListener('load', apply, {once: true});
}
"""
    return (header.rstrip() + "\n" + body).encode("utf-8")


PROGRAMS = {key + ".user.js": program(key) for key in ("control", "limited")}


class Pages(BaseHTTPRequestHandler):
    def do_GET(self):
        path = urlsplit(self.path).path
        name = path.removeprefix(PATH)
        if not path.startswith(PATH) or name not in PAGES and name not in PROGRAMS:
            self.send_error(404)
            return
        if name in PROGRAMS:
            data, mime = PROGRAMS[name], "application/javascript"
        else:
            data = ('<!doctype html><meta charset="UTF-8"><body>' + PAGES[name]).encode()
            mime = "text/html"
        self.send_response(200)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *_args):
        pass


def install(driver, key):
    driver.switch_to.window(qa.safe_handles(driver)[0])
    driver.switch_to.new_window("tab")
    installer = driver.current_window_handle
    for attempt in range(2):
        driver.get(ROOT + "install")
        driver.find_element(By.ID, key).click()
        if qa.click_install_controls(driver):
            return
        if installer not in qa.safe_handles(driver):
            break
        driver.switch_to.window(installer)
        if driver.current_url != ROOT + key + ".user.js":
            break
    raise RuntimeError("No confirmed install for " + key)


def inspect(driver, frame):
    try:
        for name in frame.split("/") if frame else []:
            driver.switch_to.frame(driver.find_element(By.ID, name))
        seen = driver.execute_script("""
            const el = document.documentElement;
            return {control: el.hasAttribute('data-qa-control'),
                    limited: el.hasAttribute('data-qa-limited'),
                    rate: document.querySelector('video').playbackRate};
        """)
        return seen
    finally:
        driver.switch_to.default_content()


def check(manager):
    profile = Path(tempfile.mkdtemp(prefix=manager + "-probe-", dir=qa.OUT))
    meta = {"manager": manager}
    driver = None
    try:
        if qa.CHROME:
            import qa_chrome
            driver, _, folder = qa_chrome.make_chrome(profile, qa.OUT, qa.HEADFUL, manager)
            addon = qa_chrome.install_manager(driver, folder, meta, qa.HEADFUL)
        else:
            driver, _, xpi = qa.make_driver(manager, profile)
            addon = qa.install_firefox(driver, xpi, False, profile, meta)
        install(driver, "control")
        if not qa.CHROME and manager == "scriptcat":
            if not qa.grant_scriptcat_permissions(driver, addon, meta):
                raise RuntimeError("ScriptCat permissions unavailable")
        install(driver, "limited")
        driver.switch_to.window(qa.safe_handles(driver)[0])
        driver.switch_to.new_window("tab")
        rows = []
        for attempt in range(3):
            driver.get(ROOT + "top?round=" + str(attempt))
            WebDriverWait(driver, 10).until(lambda d: d.execute_script("return document.readyState === 'complete'"))
            # Allow document-end handlers to settle before looking for absences.
            time.sleep(1)
            sample = {key or "top": inspect(driver, key) for key in FRAMES}
            if sample["top"]["control"] and sample["top"]["limited"]:
                rows.append(sample)
                if len(rows) == 2:
                    break
        result = {
            "manager": manager, "environment": meta["environment"], "rounds": rows,
            "sha256": {k: hashlib.sha256(v).hexdigest() for k, v in PROGRAMS.items()},
        }
        ok = len(rows) == 2 and all(
            value["control"] and value["limited"] == (name == "top")
            and value["rate"] == (1.5 if name == "same" else 1)
            for sample in rows for name, value in sample.items()
        )
        result["expected"] = ok
        qa.write_result(qa.OUT / (manager + "-injection.json"), result)
        print("INJECTION", manager, ok, rows[-1] if rows else "no top marker")
        return ok
    finally:
        if driver:
            driver.quit()


def main():
    qa.OUT.mkdir(parents=True, exist_ok=True)
    wanted = [value for value in sys.argv[1:] if value != "--chrome"] or list(qa.MANAGERS)
    if not set(wanted).issubset(qa.MANAGERS):
        raise SystemExit("unknown manager")
    servers = []
    try:
        for port in (18764, 18765, 18766):
            server = ThreadingHTTPServer(("127.0.0.1", port), Pages)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            servers.append(server)
        results = [check(manager) for manager in wanted]
        return int(not all(results))
    finally:
        for server in servers:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    sys.exit(main())
