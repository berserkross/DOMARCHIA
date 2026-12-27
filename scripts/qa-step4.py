import contextlib
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import threading
import time
import traceback
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from selenium import webdriver
from selenium.common.exceptions import NoSuchElementException, WebDriverException
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support.ui import Select

import qa_evidence


BASE = Path(__file__).resolve().parent.parent
HARNESS = BASE / qa_evidence.LOCK["target_dir"]
CHROME = "--chrome" in sys.argv
LOCAL = "--no-agent" in sys.argv
EDITION = "noagent" if LOCAL else "standard"
OUT = Path(os.environ.get("DOMARCHIA_QA_OUTPUT", BASE / "tmp" / "qa-step4")).resolve()
if LOCAL:
    OUT = OUT / "noagent"
if CHROME:
    OUT = OUT / "chrome"
STANDARD = BASE / "dist" / "domarchia.user.js"
NO_AGENT = BASE / "dist" / "domarchia-noagent.user.js"
DIST, PEER = (NO_AGENT, STANDARD) if LOCAL else (STANDARD, NO_AGENT)
SERVER_URL = "http://127.0.0.1:18764"
INSTALL_URL = SERVER_URL + "/install"
TEST_URL = SERVER_URL + "/test"
MANAGERS = qa_evidence.MANAGERS["chrome" if CHROME else "firefox"]
BEHAVIORS = (
    "installed-top",
    "iframe",
    "picker",
    "复制文本",
    "复制 HTML",
    "danger-confirm",
    "sandbox",
    "page",
    "storage-blacklist",
    "fullscreen",
    "passive-blacklist", "media-no-ui", "media-list", "same-rate", "nested-rate", "target-selection",
    "stale", "sandbox-controls", "navigating", "playing-rate", "scope-inherited", "scope-top", "scope-restore",
    "edition", "backup-migration", "dual-install",
    "restore-invalid", "restore-unchanged", "restore-cancel", "restore-conflict", "restore-diff",
    "restore-global", *qa_evidence.EDIT_CASES, *qa_evidence.CONSOLE_CASES,
) + ((
    "zero-packets", "page-request", "local-navigation",
) if LOCAL else (
    "referrer-path", "cross-rate", "world-probe", "nested-boundary", "scope-navigation",
    "scope-filter", "scope-redirect", "scope-invalid",
))
INSTALL_TIMEOUT = 30
PAGE_TIMEOUT = 30
POLL_INTERVAL = 0.2
CONFIRM_WAIT = 12
SC_HEADFUL = os.environ.get("DOMARCHIA_SC_HEADFUL", "").lower() in {"1", "true", "yes"}
HEADFUL = os.environ.get("DOMARCHIA_HEADFUL", "").lower() in {"1", "true", "yes"}
FIXTURE = """<!doctype html>
<meta charset="utf-8">
<title>DOMARCHIA QA</title>
<script>
window.__qaErrors = [];
window.addEventListener("error", event => window.__qaErrors.push(String(event.error || event.message)));
window.addEventListener("unhandledrejection", event => window.__qaErrors.push(String(event.reason)));
</script>
<section id="player">
  <video></video>
  <button id="full" onclick="this.parentElement.requestFullscreen()">Fullscreen</button>
</section>
<a id="pick" href="#unexpected">Selected DOMARCHIA fixture</a>
<input id="pw" type="password">
<textarea id="paste"></textarea>
<iframe src="/frame"></iframe>
"""


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path in ("/" + DIST.name, "/" + PEER.name):
            script = DIST if path == "/" + DIST.name else PEER
            body, mime = script.read_bytes(), "application/javascript"
        elif path in ("/install", "/install-peer"):
            script = DIST if path == "/install" else PEER
            body = f'<a id="install" href="/{script.name}">Install DOMARCHIA</a>'.encode()
            mime = "text/html"
        elif path == "/console":
            import qa_console
            body, mime = qa_console.FIXTURE.encode("utf-8"), "text/html"
        elif path == "/media/redirect":
            self.send_response(302)
            self.send_header("Location", "http://127.0.0.1:18765/media/cross")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            return
        elif path.startswith(("/media/", "/identity/")) or path == "/blocked":
            from qa_frames import fixture
            body, mime = fixture(self.path)
        elif path == "/frame":
            body, mime = b"<p>iframe</p>", "text/html"
        else:
            body, mime = FIXTURE.encode("utf-8"), "text/html"

        self.send_response(200)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        from qa_frames import record_probe
        length = int(self.headers.get("Content-Length", 0))
        if self.path != "/report" or not 0 < length < 16384:
            self.send_error(400)
            return
        record_probe(json.loads(self.rfile.read(length)))
        self.send_response(204)
        self.end_headers()

    def log_message(self, *_args):
        return


class StageFailure(RuntimeError):
    def __init__(self, stage, message):
        super().__init__(message)
        self.stage = stage


class Tee:
    def __init__(self, *streams):
        self.streams = streams

    def write(self, value):
        for stream in self.streams:
            stream.write(value)
            stream.flush()

    def flush(self):
        for stream in self.streams:
            stream.flush()


def now():
    return time.strftime("%Y-%m-%dT%H:%M:%S%z")


def say(*parts):
    """print() that survives a GBK console when labels carry non-ASCII glyphs."""
    text = " ".join(str(part) for part in parts)
    try:
        print(text)
    except UnicodeEncodeError:
        print(text.encode("ascii", "backslashreplace").decode("ascii"))


def json_text(value):
    try:
        return json.dumps(value, ensure_ascii=False, sort_keys=True)
    except TypeError:
        return repr(value)


def write_result(path, result):
    path.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def process_tree_kill(pid, label):
    if not pid:
        return
    try:
        completed = subprocess.run(
            ["taskkill", "/PID", str(pid), "/T", "/F"],
            capture_output=True,
            text=True,
            errors="replace",
            timeout=8,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        print("KILL", label, pid, completed.returncode, completed.stdout.strip(), completed.stderr.strip())
    except (OSError, subprocess.TimeoutExpired) as exc:
        print("KILL_ERROR", label, pid, repr(exc))


def quit_driver(driver, firefox_pid, geckodriver_pid):
    if driver is not None:
        finished = threading.Event()
        clean = threading.Event()

        def do_quit():
            try:
                driver.quit()
                clean.set()
            except Exception as exc:
                print("QUIT_ERROR", repr(exc))
            finally:
                finished.set()

        threading.Thread(target=do_quit, daemon=True).start()
        if not finished.wait(8):
            print("QUIT_TIMEOUT")
        if clean.is_set():
            return
    process_tree_kill(firefox_pid, "firefox")
    process_tree_kill(geckodriver_pid, "geckodriver")


def safe_handles(driver):
    try:
        return list(driver.window_handles)
    except WebDriverException as exc:
        print("WINDOW_HANDLES_ERROR", repr(exc))
        return []


def safe_url(driver):
    try:
        return driver.current_url
    except WebDriverException as exc:
        return "<unavailable: %s>" % exc.__class__.__name__


def visible_buttons(driver):
    controls = []
    try:
        elements = driver.find_elements(
            By.CSS_SELECTOR,
            "button,input[type=button],input[type=submit],a[role=button],[role=button]",
        )
    except WebDriverException:
        return controls

    for element in elements:
        try:
            if not element.is_displayed():
                continue
            controls.append(
                {
                    "tag": element.tag_name,
                    "text": (element.text or "").strip()[:200],
                    "id": element.get_attribute("id") or "",
                    "enabled": element.is_enabled(),
                }
            )
        except WebDriverException:
            continue
    return controls


def snapshot(driver):
    tabs = []
    original = None
    handles = safe_handles(driver)
    try:
        original = driver.current_window_handle
    except WebDriverException:
        pass

    for handle in handles:
        tab = {"handle": handle, "url": "<unavailable>", "buttons": []}
        try:
            driver.switch_to.window(handle)
            tab["url"] = safe_url(driver)
            tab["buttons"] = visible_buttons(driver)
        except WebDriverException as exc:
            tab["error"] = repr(exc)
        tabs.append(tab)

    if original:
        try:
            driver.switch_to.window(original)
        except WebDriverException:
            pass
    return tabs


def browser_console_errors(driver):
    errors = []
    try:
        logs = driver.get_log("browser")
        errors.extend(log for log in logs if log.get("level") in {"SEVERE", "ERROR"})
    except (AttributeError, WebDriverException):
        pass

    try:
        page_errors = driver.execute_script("return window.__qaErrors || []")
        errors.extend({"source": "window", "message": value} for value in page_errors)
    except WebDriverException:
        pass
    return errors


def wait_until(driver, predicate, timeout, stage):
    deadline = time.monotonic() + timeout
    last_error = None
    while time.monotonic() < deadline:
        try:
            value = predicate()
            if value:
                return value
        except WebDriverException as exc:
            last_error = exc
        time.sleep(POLL_INTERVAL)
    detail = "timeout after %ss" % timeout
    if last_error:
        detail += ": " + repr(last_error)
    raise StageFailure(stage, detail)


def extension_probe(driver, script):
    # WebDriver timeouts are session-wide. A stalled permission probe must
    # neither monopolize installation nor shorten later playback samples.
    previous = driver.timeouts.script
    try:
        driver.set_script_timeout(3)
        return driver.execute_async_script(script)
    finally:
        driver.set_script_timeout(previous)


def extension_storage(driver, handle):
    try:
        driver.switch_to.window(handle)
        if not safe_url(driver).startswith("moz-extension:"):
            return {"available": False, "reason": "not-extension-page"}

        return extension_probe(driver,
            """
            const done = arguments[arguments.length - 1];
            (async () => {
              try {
                if (globalThis.browser?.storage?.local) {
                  done({available: true, data: await globalThis.browser.storage.local.get(null)});
                  return;
                }
                if (globalThis.chrome?.storage?.local) {
                  const data = await new Promise((resolve, reject) => {
                    globalThis.chrome.storage.local.get(null, value => {
                      const error = globalThis.chrome.runtime?.lastError;
                      if (error) reject(new Error(error.message));
                      else resolve(value);
                    });
                  });
                  done({available: true, data});
                  return;
                }
                done({available: false, reason: "storage.local-unavailable"});
              } catch (error) {
                done({available: false, reason: String(error)});
              }
            })();
            """
        )
    except WebDriverException as exc:
        return {"available": False, "reason": repr(exc)}


def contains_install_marker(storage):
    if not storage.get("available"):
        return False
    marker = json_text(storage.get("data"))
    return bool(re.search(r"DOMARCHIA|domarchia\\.user\\.js|// ==UserScript==", marker, re.I))


def page_digest(driver):
    try:
        return driver.execute_script(
            """
            const body = document.body;
            return {
              ready: document.readyState,
              title: document.title,
              url: location.href,
              bodyText: (body ? body.innerText : "").slice(0, 300),
              htmlLength: document.documentElement.outerHTML.length,
              buttons: Array.from(document.querySelectorAll("button")).map(node => ({
                id: node.id,
                text: (node.textContent || "").trim().slice(0, 60),
                disabled: !!node.disabled,
                visible: !!(node.offsetWidth || node.offsetHeight),
              })),
            };
            """
        )
    except WebDriverException as exc:
        return {"error": repr(exc)}


def install_label(control):
    """Accept the complete displayed action, never keywords in a tooltip."""
    label = (control.text or "").strip()
    for attr in ("value", "aria-label", "title"):
        if label:
            break
        label = (control.get_attribute(attr) or "").strip()
    label = " ".join(label.split())
    if re.fullmatch(
        r"(?:install|reinstall|update)(?: (?:this |user ?)?script)?|"
        r"(?:安装|重装|重新安装|更新)(?:(?:此|用户)?脚本)?",
        label,
        re.I,
    ):
        return label
    return ""


def click_install_controls(driver, result=None):
    """Click the install button and return the actual confirmation URL or False.

    Violentmonkey and ScriptCat both render their confirm UI with JavaScript and
    only enable the primary button after the script payload is parsed, so a
    single snapshot-and-click misses it. Wait for the control, then click it.
    """
    deadline = time.monotonic() + CONFIRM_WAIT
    digests = {}
    while time.monotonic() < deadline:
        for handle in safe_handles(driver):
            try:
                driver.switch_to.window(handle)
                page_url = safe_url(driver)
                if not page_url.startswith(("moz-extension:", "chrome-extension:")):
                    continue
                if not re.search(r"confirm|ask|install", page_url, re.I):
                    continue

                controls = driver.find_elements(
                    By.CSS_SELECTOR,
                    "#confirm,#install,button,input[type=button],input[type=submit],[role=button]",
                )
                for control in controls:
                    try:
                        if not control.is_displayed() or not control.is_enabled():
                            continue
                        label = install_label(control)
                        if not label:
                            continue
                        control.click()
                        say("INSTALL_CONTROL_CLICKED", page_url, label)
                        return page_url
                    except WebDriverException:
                        continue

                if page_url not in digests:
                    digests[page_url] = page_digest(driver)
            except WebDriverException:
                continue
        time.sleep(POLL_INTERVAL)

    if result is not None and digests:
        result["confirm_probe"] = list(digests.values())[:4]
        say("CONFIRM_PROBE", json_text(list(digests.values())[:4])[:600])
    return False


def probe_test_page(driver):
    """True when the userscript mounts on the fixture page.

    Tampermonkey keeps installed scripts in IndexedDB rather than
    storage.local, so the storage marker is not a reliable signal for it. The
    userscript mounting on the test page is the real acceptance condition.
    """
    original = None
    try:
        original = driver.current_window_handle
    except WebDriverException:
        pass
    try:
        driver.switch_to.new_window("tab")
        driver.get(TEST_URL)
        deadline = time.monotonic() + 8
        while time.monotonic() < deadline:
            if find_root(driver) is not None:
                return True
            time.sleep(POLL_INTERVAL)
        return False
    except WebDriverException:
        return False
    finally:
        try:
            driver.close()
            if original:
                driver.switch_to.window(original)
        except WebDriverException:
            pass


def retry_local_install(driver):
    """Retry one missed interception, never a pending confirmation."""
    raw = None
    for handle in safe_handles(driver):
        try:
            driver.switch_to.window(handle)
            url = safe_url(driver)
            if url.startswith("moz-extension:") and re.search(r"confirm|ask|install", url, re.I):
                return False
            if url == SERVER_URL + "/" + DIST.name:
                raw = handle
        except WebDriverException:
            continue
    if raw is None:
        return False
    driver.switch_to.window(raw)
    if safe_url(driver) != SERVER_URL + "/" + DIST.name:
        return False
    driver.get(INSTALL_URL)
    driver.find_element(By.ID, "install").click()
    print("INSTALL_RETRY raw-local-script")
    return True


def poll_installation(driver, result):
    deadline = time.monotonic() + INSTALL_TIMEOUT
    observations = []
    confirmed = False
    next_behavior_check = time.monotonic() + 8
    while time.monotonic() < deadline:
        for handle in safe_handles(driver):
            storage = extension_storage(driver, handle)
            if storage.get("available"):
                observations.append(
                    {
                        "url": safe_url(driver),
                        "keys": sorted(str(key) for key in storage.get("data", {}).keys()),
                    }
                )
                if contains_install_marker(storage):
                    result["installation"] = {
                        "status": "stored",
                        "storage_url": safe_url(driver),
                        "storage_keys": sorted(str(key) for key in storage.get("data", {}).keys()),
                    }
                    return True
        if not confirmed:
            confirmation = click_install_controls(driver, result)
            confirmed = bool(confirmation)
            if confirmed and result["manager"] == "scriptcat":
                # The only extension tab may close immediately on install.
                # ScriptCat needs optional permissions before it can inject.
                # Reopen storage using the observed per-profile origin.
                match = re.match(r"(moz-extension://[^/]+)/", confirmation)
                if match:
                    open_storage_probe(driver, "scriptcat", match.group(1))
        if not confirmed and not result.get("install_retry") and retry_local_install(driver):
            result["install_retry"] = True
            continue
        if time.monotonic() >= next_behavior_check:
            next_behavior_check = time.monotonic() + 8
            if probe_test_page(driver):
                result["installation"] = {
                    "status": "installed-behavior-probe",
                    "detected_by": "userscript mounted on fixture page",
                    "storage_observations": observations[-5:],
                }
                print("INSTALL_DETECTED_BEHAVIOR", result["manager"])
                return True
        time.sleep(POLL_INTERVAL)

    result["installation"] = {
        "status": "timeout",
        "storage_observations": observations[-20:],
    }
    return False


def extension_origin(driver):
    """Return the profile-specific moz-extension origin, e.g. moz-extension://<uuid>.

    Firefox maps an add-on to a random per-profile UUID, so the manifest id
    (e.g. {aecec67f-...}) cannot be used to build extension page URLs.
    """
    for handle in safe_handles(driver):
        try:
            driver.switch_to.window(handle)
            url = safe_url(driver)
        except WebDriverException:
            continue
        match = re.match(r"(moz-extension://[^/]+)", url)
        if match:
            return match.group(1)
    return None


def open_storage_probe(driver, manager, origin=None):
    probe_paths = {
        "tampermonkey": "options.html",
        "violentmonkey": "options/index.html#settings",
        "scriptcat": "src/options.html",
    }
    path = probe_paths.get(manager)
    if not path:
        return
    origin = origin or extension_origin(driver)
    if not origin:
        print("STORAGE_PROBE_SKIPPED", manager, "no extension tab to derive origin from")
        return
    try:
        handles = safe_handles(driver)
        if not handles:
            return
        driver.switch_to.window(handles[0])
        driver.switch_to.new_window("tab")
        driver.get("%s/%s" % (origin, path))
        print("STORAGE_PROBE", safe_url(driver))
    except WebDriverException as exc:
        print("STORAGE_PROBE_ERROR", manager, repr(exc))


def extension_permission_state(driver, handle):
    try:
        driver.switch_to.window(handle)
        if not safe_url(driver).startswith("moz-extension:"):
            return {"available": False, "reason": "not-extension-page"}

        return extension_probe(driver,
            """
            const done = arguments[arguments.length - 1];
            (async () => {
              try {
                const api = globalThis.browser || globalThis.chrome;
                if (!api) {
                  done({available: false, reason: "browser-api-unavailable"});
                  return;
                }
                // ScriptCat also lists webRequestBlocking as optional, but
                // Firefox only exposes it to privileged extensions, so it can
                // never become true. What the userscript needs is the
                // userScripts API plus the <all_urls> host grant.
                const contains = api.permissions?.contains
                  ? await api.permissions.contains({permissions: ["userScripts"], origins: ["<all_urls>"]})
                  : false;
                done({
                  available: true,
                  permissions: Boolean(contains),
                  userScripts: typeof api.userScripts !== "undefined",
                  hasPermissionsApi: Boolean(api.permissions?.contains)
                });
              } catch (error) {
                done({available: false, reason: String(error)});
              }
            })();
            """
        )
    except WebDriverException as exc:
        return {"available": False, "reason": repr(exc)}


def click_permission_controls(driver):
    clicked = []
    for handle in safe_handles(driver):
        try:
            driver.switch_to.window(handle)
            if not safe_url(driver).startswith("moz-extension:"):
                continue
            controls = driver.find_elements(
                By.CSS_SELECTOR,
                "button,input[type=button],input[type=submit],[role=button],label",
            )
            for control in controls:
                try:
                    label = " ".join(
                        part
                        for part in (
                            control.text,
                            control.get_attribute("value"),
                            control.get_attribute("aria-label"),
                            control.get_attribute("title"),
                        )
                        if part
                    ).strip()
                    if (
                        control.is_displayed()
                        and re.search(
                            r"permission|user.?script|web.?request|allow|enable|grant|授权|权限|允许|启用",
                            label,
                            re.I,
                        )
                    ):
                        control.click()
                        clicked.append(label[:120])
                except WebDriverException:
                    continue
        except WebDriverException:
            continue
    return clicked


def request_optional_permissions(driver):
    """Request userScripts only. Check site access separately in about:addons."""
    script = """
    const api = globalThis.browser || globalThis.chrome;
    window.__qaGranted = null;
    for (const node of document.querySelectorAll("button")) {
      const text = (node.textContent || "").trim();
      if (text === "Maybe later" || text === "Close") node.click();
    }
    const button = document.createElement("button");
    button.id = "qa-grant-permissions";
    button.textContent = "qa-grant";
    button.style.cssText = "position:fixed;left:8px;top:8px;z-index:2147483647";
    button.onclick = async () => {
      const out = {};
      try {
        out.userScripts = await api.permissions.request({permissions: ["userScripts"]});
      } catch (error) {
        out.error = String(error);
      }
      window.__qaGranted = out;
    };
    document.body.appendChild(button);
    return true;
    """
    try:
        driver.execute_script(script)
        time.sleep(1)
        driver.find_element(By.ID, "qa-grant-permissions").click()
    except WebDriverException as exc:
        print("PERMISSION_REQUEST_ERROR", repr(exc))
        return False
    time.sleep(6)
    try:
        say("PERMISSION_REQUEST_RESULT", json_text(driver.execute_script("return window.__qaGranted")))
    except WebDriverException as exc:
        say("PERMISSION_REQUEST_RESULT_ERROR", repr(exc))

    origin = extension_origin(driver)
    if origin:
        try:
            driver.switch_to.new_window("tab")
            driver.get(origin + "/src/options.html")
            time.sleep(2)
        except WebDriverException as exc:
            print("PERMISSION_VERIFY_PAGE_ERROR", repr(exc))
    return True


ADDONS_OPEN_CARD = """
const cards = [];
function collect(node) {
  if (!node) return;
  if (node.tagName && node.tagName.toLowerCase() === "addon-card") cards.push(node);
  if (node.shadowRoot) collect(node.shadowRoot);
  for (const child of node.children || []) collect(child);
}
collect(document.documentElement);
return cards.find(card => (card.getAttribute("addon-id") || "").includes(arguments[0])) || null;
"""

ADDONS_TOGGLE = """
const deck = document.querySelector("#details-deck");
if (!deck) return {ok: false, reason: "no-deck"};
const panel = deck.querySelector('[name="permissions"]');
if (!panel) return {ok: false, reason: "no-panel"};
const toggles = [];
function walk(node) {
  if (!node) return;
  if (node.tagName && node.tagName.toLowerCase() === "moz-toggle") toggles.push(node);
  if (node.shadowRoot) walk(node.shadowRoot);
  for (const child of node.children || []) walk(child);
}
walk(panel);
const toggle = toggles.find(item => item.getAttribute("permission-key") === arguments[0]);
if (!toggle) return {ok: false, reason: "no-toggle", keys: toggles.map(item => item.getAttribute("permission-key"))};
const on = toggle.getAttribute("pressed") === "" || toggle.getAttribute("pressed") === "true";
if (on) return {ok: true, already: true};
const button = toggle.shadowRoot && toggle.shadowRoot.querySelector("#input, button.toggle-button");
if (!button) return {ok: false, reason: "no-inner-button"};
button.click();
return {ok: true, clicked: true};
"""


def grant_scriptcat_via_addons(driver, addon_id, result):
    """Grant userScripts + <all_urls> the way a user would: about:addons toggles.

    Firefox exposes ScriptCat's optional permissions as moz-toggle controls in
    the add-on's Permissions tab. Toggling them there writes the permission
    store directly, so no user-gesture doorhanger is involved.
    """
    origin_handle = None
    try:
        origin_handle = driver.current_window_handle
    except WebDriverException:
        pass
    steps = []
    try:
        driver.switch_to.new_window("tab")
        driver.get("about:addons")
        wait_until(driver, lambda: len(driver.find_elements(By.CSS_SELECTOR, "#category-extension")) > 0, 15, "addons-category")
        driver.find_element(By.CSS_SELECTOR, "#category-extension").click()
        time.sleep(1.5)
        card = driver.execute_script(ADDONS_OPEN_CARD, addon_id.strip("{}"))
        if card is None:
            steps.append({"step": "card", "ok": False})
            result["permission"] = {"status": "failed", "reason": "addon card not found", "steps": steps}
            return False
        card.click()
        time.sleep(1.5)
        driver.execute_script(
            """
            const deck = document.querySelector("#details-deck");
            const button = document.querySelector("#details-deck-button-permissions");
            if (button) button.click();
            if (deck) deck.selectedViewName = "permissions";
            """
        )
        time.sleep(1.5)
        for key in ("userScripts", "<all_urls>"):
            outcome = driver.execute_script(ADDONS_TOGGLE, key)
            steps.append({"step": key, **outcome})
            time.sleep(2.5)
        final = driver.execute_script(
            """
            const toggles = [];
            const deck = document.querySelector("#details-deck");
            const panel = deck && deck.querySelector('[name="permissions"]');
            if (panel) {
              (function walk(node) {
                if (!node) return;
                if (node.tagName && node.tagName.toLowerCase() === "moz-toggle") {
                  toggles.push({
                    key: node.getAttribute("permission-key"),
                    on: node.getAttribute("pressed") === "" || node.getAttribute("pressed") === "true",
                  });
                }
                if (node.shadowRoot) walk(node.shadowRoot);
                for (const child of node.children || []) walk(child);
              })(panel);
            }
            return toggles;
            """
        )
        steps.append({"step": "state", "toggles": final})
        granted = all(
            entry.get("on") for entry in final if entry.get("key") in {"userScripts", "<all_urls>"}
        ) and len([e for e in final if e.get("key") in {"userScripts", "<all_urls>"}]) == 2
        result.setdefault("permission", {})["addons_flow"] = {"granted": granted, "steps": steps}
        print("ADDONS_GRANT", json.dumps({"granted": granted, "steps": steps}, ensure_ascii=True)[:600])
        return granted
    except WebDriverException as exc:
        result.setdefault("permission", {})["addons_flow"] = {"granted": False, "error": repr(exc), "steps": steps}
        print("ADDONS_GRANT_ERROR", repr(exc))
        return False
    finally:
        try:
            if origin_handle:
                driver.switch_to.window(origin_handle)
        except WebDriverException:
            pass


def grant_scriptcat_permissions(driver, addon_id, result):
    states = []
    for handle in safe_handles(driver):
        state = extension_permission_state(driver, handle)
        if state.get("available"):
            states.append(state)
            if state.get("permissions") and state.get("userScripts"):
                result["permission"] = {"status": "granted", "states": states}
                return True

    if grant_scriptcat_via_addons(driver, addon_id, result):
        for handle in safe_handles(driver):
            state = extension_permission_state(driver, handle)
            if state.get("available"):
                states.append(state)
        result["permission"] = {
            "status": "granted",
            "via": "about:addons",
            "states": states[-10:],
            **({"addons_flow": result["permission"]["addons_flow"]} if "addons_flow" in result.get("permission", {}) else {}),
        }
        return True

    if not SC_HEADFUL:
        result["permission"] = {
            "status": "manual-required",
            "states": states,
            "reason": (
                "ScriptCat requires userScripts and site access. Check both "
                "toggles in about:addons with DOMARCHIA_SC_HEADFUL=1."
            ),
        }
        return False

    origin = extension_origin(driver)
    if not origin:
        result["permission"] = {"status": "failed", "reason": "no extension origin found", "states": states}
        return False
    options_url = origin + "/src/options.html"
    try:
        driver.switch_to.new_window("tab")
        driver.get(options_url)
        wait_until(driver, lambda: safe_url(driver).startswith("moz-extension:"), 10, "scriptcat-permission-page")
    except (WebDriverException, StageFailure) as exc:
        result["permission"] = {"status": "failed", "reason": repr(exc)}
        return False

    print(
        "ScriptCat permission page opened. Complete the userScripts and "
        "site access authorization if Firefox shows a prompt."
    )
    request_optional_permissions(driver)
    clicked = click_permission_controls(driver)
    print("PERMISSION_CONTROLS_CLICKED", clicked)

    for handle in safe_handles(driver):
        state = extension_permission_state(driver, handle)
        if state.get("available"):
            states.append(state)

    granted = any(state.get("permissions") and state.get("userScripts") for state in states)
    if not granted:
        wait_seconds = int(os.environ.get("DOMARCHIA_SC_WAIT", "0") or 0)
        if wait_seconds > 0:
            print(
                "等待人工授权：请在打开的 Firefox 窗口里点击允许 userScripts 与 "
                "全部网站访问权限，最多等 %d 秒。" % wait_seconds
            )
            deadline_wait = time.monotonic() + wait_seconds
            while time.monotonic() < deadline_wait and not granted:
                for handle in safe_handles(driver):
                    state = extension_permission_state(driver, handle)
                    if state.get("available"):
                        states.append(state)
                        if state.get("permissions") and state.get("userScripts"):
                            granted = True
                            break
                if not granted:
                    time.sleep(2)

    if not granted and sys.stdin and sys.stdin.isatty():
        try:
            input("完成 ScriptCat 授权后按 Enter 继续：")
        except EOFError:
            pass
        for handle in safe_handles(driver):
            state = extension_permission_state(driver, handle)
            if state.get("available"):
                states.append(state)
        granted = any(state.get("permissions") and state.get("userScripts") for state in states)

    result["permission"] = {
        "status": "granted" if granted else "manual-required",
        "states": states[-10:],
        "controls_clicked": clicked,
    }
    return granted


def reusable_addon_id(profile):
    """Id of the single app-profile add-on already installed in a reused profile."""
    try:
        data = json.loads((Path(profile) / "extensions.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    ids = [
        str(addon.get("id"))
        for addon in data.get("addons", [])
        if addon.get("location") == "app-profile" and addon.get("id")
    ]
    return ids[0] if len(ids) == 1 else None


def make_driver(manager, profile):
    binary = HARNESS / "browser" / "firefox" / "firefox.exe"
    extension = HARNESS / (manager + ".xpi")
    if not binary.exists():
        raise StageFailure("browser", "Firefox not found: %s" % binary)
    if not extension.exists():
        raise StageFailure("browser", "XPI not found: %s" % extension)
    if hashlib.sha256(extension.read_bytes()).hexdigest() != qa_evidence.LOCK["managers"][manager]["sha256"]:
        raise StageFailure("browser", manager + " XPI SHA-256 mismatch")

    environment = {
        **os.environ,
        "TMP": str(OUT / "runtime"),
        "TEMP": str(OUT / "runtime"),
        "TMPDIR": str(OUT / "runtime"),
        "MOZ_CRASHREPORTER_DISABLE": "1",
        # Firefox 150+ runs moz-extension documents as privileged browsing
        # contexts; without this Marionette rejects every command on them with
        # "does not support browsing contexts in privileged scope".
        "MOZ_REMOTE_ALLOW_SYSTEM_ACCESS": "1",
    }
    (OUT / "runtime").mkdir(exist_ok=True)

    options = webdriver.FirefoxOptions()
    options.binary_location = str(binary)
    if not (HEADFUL or (manager == "scriptcat" and SC_HEADFUL)):
        options.add_argument("-headless")
    options.add_argument("-no-remote")
    options.add_argument("-profile")
    options.add_argument(str(profile))

    downloads = profile / "qa-downloads"
    downloads.mkdir(exist_ok=True)
    preferences = {
        "browser.download.dir": str(downloads.resolve()),
        "browser.download.folderList": 2,
        "browser.download.useDownloadDir": True,
        "browser.helperApps.neverAsk.saveToDisk": "application/json",
        "browser.shell.checkDefaultBrowser": False,
        "app.update.auto": False,
        "browser.tabs.warnOnClose": False,
        "toolkit.telemetry.enabled": False,
        "datareporting.healthreport.uploadEnabled": False,
        "browser.startup.homepage_override.mstone": "ignore",
        "remote.system-access-check.enabled": False,
        # ScriptCat asks for userScripts/webRequestBlocking through
        # permissions.request(). Firefox otherwise waits on a doorhanger that
        # automation cannot reach, so the promise never settles.
        "extensions.webextOptionalPermissionPrompts": False,
    }
    for name, value in preferences.items():
        options.set_preference(name, value)

    service = Service(
        executable_path=str(HARNESS / "geckodriver.exe"),
        service_args=["--allow-system-access"],
        env=environment,
        log_output=str(OUT / (manager + ".log")),
    )
    driver = webdriver.Firefox(options=options, service=service)
    driver.set_page_load_timeout(15)
    return driver, service, extension


def find_root(driver):
    try:
        # The panel host lives under <body> normally, but the userscript re-mounts
        # it inside the fullscreen element while fullscreen is active.
        hosts = driver.find_elements(By.CSS_SELECTOR, "body > div, #player > div")
    except WebDriverException:
        return None
    for host in hosts:
        try:
            shadow = host.shadow_root
            if shadow.find_elements(By.CSS_SELECTOR, "#orb"):
                return shadow
        except WebDriverException:
            continue
    return None


def wait_for_root_after_reload(driver, result):
    driver.get(TEST_URL)
    deadline = time.monotonic() + PAGE_TIMEOUT
    reloads = 0
    next_reload = time.monotonic() + 5
    while time.monotonic() < deadline:
        if find_root(driver):
            result["page_load"] = {"status": "root-found", "reloads": reloads}
            return
        if reloads < 2 and time.monotonic() >= next_reload:
            reloads += 1
            print("TEST_RELOAD", reloads)
            try:
                driver.refresh()
            except WebDriverException as exc:
                print("TEST_RELOAD_ERROR", repr(exc))
            next_reload = time.monotonic() + 5
        time.sleep(POLL_INTERVAL)
    raise StageFailure("test-page-injection", "DOMARCHIA root not found after load and reloads")


def shadow_query(driver, selector):
    root = find_root(driver)
    if root is None:
        raise NoSuchElementException("closed ShadowRoot not found")
    return root.find_element(By.CSS_SELECTOR, selector)


def click_shadow(driver, selector):
    if selector in ("#allow", "#deny"):
        wait_until(driver, lambda: shadow_query(driver, selector).is_displayed(), 8, "confirm-ready")
    shadow_query(driver, selector).click()


def type_shadow(driver, field, *keys, replace=False):
    # ChromeDriver may report an input in a closed shadow tree as non-interactable.
    # Send real keyboard actions to the focused control, then verify its value.
    if driver.capabilities["browserName"] == "chrome":
        driver.execute_script("arguments[0].scrollIntoView({block:'center'})", field)
        field.click()
        actions = ActionChains(driver)
        if replace:
            actions.key_down(Keys.CONTROL).send_keys("a").key_up(Keys.CONTROL).send_keys(Keys.BACKSPACE)
        actions.send_keys(*keys).perform()
    else:
        if replace:
            field.clear()
        field.send_keys(*keys)


def click_named(driver, label):
    root = find_root(driver)
    if root is None:
        raise NoSuchElementException("closed ShadowRoot not found")
    for button in root.find_elements(By.CSS_SELECTOR, "button"):
        try:
            if button.is_displayed() and button.text.strip() == label:
                button.click()
                return
        except WebDriverException:
            continue
    raise NoSuchElementException("button not found: " + label)


def mark(result, stage):
    result["current_stage"] = stage


def run_behaviors(driver, result, frames):
    result["passed"] = []
    wait_for_root_after_reload(driver, result)
    if CHROME:
        result["installation"] = {"status": "installed-behavior-probe"}
    result["passed"].append("installed-top")

    mark(result, "iframe")
    driver.switch_to.frame(driver.find_element(By.TAG_NAME, "iframe"))
    assert find_root(driver) is None
    driver.switch_to.default_content()
    result["passed"].append("iframe")

    mark(result, "edition")
    click_shadow(driver, "#orb")
    frames.check_edition()
    mark(result, "picker")
    click_shadow(driver, "#pick")
    driver.find_element(By.ID, "pick").click()
    assert driver.find_element(By.ID, "pick").get_attribute("data-da-selected") == "true"
    assert "#" not in driver.current_url
    assert "已选取元素" in shadow_query(driver, "output").text
    click_shadow(driver, "#pick")
    click_shadow(driver, "#cancel")
    assert shadow_query(driver, "output").text == "已取消选取"
    assert driver.find_element(By.ID, "pick").get_attribute("data-da-selected") == "true"
    result["passed"].append("picker")

    mark(result, "clipboard")
    for name in ("复制文本", "复制 HTML"):
        click_named(driver, name)
        wait_until(driver, lambda: shadow_query(driver, "output").text == "已复制", 10, "clipboard-" + name)
        click_shadow(driver, "#close")
        paste = driver.find_element(By.ID, "paste")
        paste.clear()
        paste.send_keys(Keys.CONTROL, "v")
        expected = driver.execute_script(
            "const a=document.querySelector('#pick'); return arguments[0] ? a.outerHTML : a.textContent;",
            name.endswith("HTML"),
        )
        assert paste.get_attribute("value") == expected
        result["passed"].append(name)
        click_shadow(driver, "#orb")

    mark(result, "danger-confirm")
    click_named(driver, "⚠ 显示密码")
    wait_until(driver, lambda: shadow_query(driver, "#confirm-detail").is_displayed(), 8, "password-warning")
    assert "明文显示" in shadow_query(driver, "#confirm-detail").text
    click_shadow(driver, "#deny")
    assert driver.find_element(By.ID, "pw").get_attribute("type") == "password"
    click_named(driver, "⚠ 显示密码")
    click_shadow(driver, "#allow")
    wait_until(
        driver,
        lambda: driver.find_element(By.ID, "pw").get_attribute("type") == "text",
        10,
        "danger-confirm",
    )
    result["passed"].append("danger-confirm")

    mark(result, "sandbox")
    click_shadow(driver, "#terminal")
    type_shadow(driver, shadow_query(driver, "#editor textarea"), "eval: return 37")
    click_named(driver, "运行命令")
    click_shadow(driver, "#allow")
    wait_until(driver, lambda: shadow_query(driver, "output").text == "37", 10, "sandbox")
    result["passed"].append("sandbox")

    mark(result, "page")
    Select(shadow_query(driver, "#editor select")).select_by_value("page")
    click_named(driver, "运行命令")
    click_shadow(driver, "#deny")
    wait_until(driver, lambda: shadow_query(driver, "output").text == "已取消", 10, "page-cancel")
    click_named(driver, "运行命令")
    click_shadow(driver, "#allow")
    wait_until(driver, lambda: shadow_query(driver, "output").text == "37", 10, "page")
    result["passed"].append("page")

    mark(result, "blacklist")
    click_shadow(driver, "#settings")
    field = shadow_query(driver, "#editor textarea")
    type_shadow(driver, field, Keys.END, Keys.ENTER, "*://*/blocked", Keys.ENTER, SERVER_URL, Keys.ENTER)
    patterns = field.get_property("value").splitlines()
    assert "*://*/blocked" in patterns and SERVER_URL in patterns, patterns
    click_named(driver, "保存黑名单")
    wait_until(driver, lambda: "已保存" in shadow_query(driver, "output").text, 10, "blacklist-save")
    click_shadow(driver, "#close")

    driver.get(SERVER_URL + "/blocked")
    if find_root(driver) is not None:
        raise StageFailure("blacklist", "UI mounted on a blacklisted page")
    frames.passive_blacklist()
    driver.get(TEST_URL)
    wait_until(driver, lambda: find_root(driver), 10, "blacklist-recovery")
    result["passed"].append("storage-blacklist")

    mark(result, "fullscreen")
    driver.find_element(By.ID, "full").click()
    wait_until(
        driver,
        lambda: driver.execute_script("return document.fullscreenElement?.id") == "player",
        10,
        "fullscreen-enter",
    )
    wait_until(driver, lambda: driver.find_elements(By.CSS_SELECTOR, "#player > div"), 10, "fullscreen-mount")
    click_shadow(driver, "#orb")
    wait_until(driver, lambda: shadow_query(driver, "dialog").get_attribute("open"), 10, "fullscreen-dialog")
    driver.execute_async_script("document.exitFullscreen().then(arguments[0])")
    wait_until(driver, lambda: driver.find_elements(By.CSS_SELECTOR, "body > div"), 10, "fullscreen-exit")
    assert len(driver.find_elements(By.CSS_SELECTOR, "body > div")) == 1
    click_shadow(driver, "#close")
    click_shadow(driver, "#orb")
    wait_until(driver, lambda: shadow_query(driver, "dialog").get_attribute("open"), 10, "fullscreen-reopen")
    result["passed"].append("fullscreen")


def install_firefox(driver, extension, reusable, profile, result):
    with zipfile.ZipFile(extension) as xpi:
        version = json.loads(xpi.read("manifest.json"))["version"]
    caps = driver.capabilities
    result["environment"] = {
        "firefox": caps["browserVersion"],
        "build_id": caps.get("moz:buildID"),
        "geckodriver": caps.get("moz:geckodriverVersion"),
        "headless": caps.get("moz:headless"),
        "manager_version": version,
        "fresh_profile": not reusable,
    }

    addon_id = reusable_addon_id(profile) if reusable else None
    if addon_id:
        print("EXTENSION_PREINSTALLED", addon_id)
    else:
        try:
            addon = driver.install_web_extension(str(extension), permanent=True)
            addon_id = str(getattr(addon, "id", addon))
        except WebDriverException:
            addon_id = reusable_addon_id(profile) if reusable else None
            if not addon_id:
                raise
    return addon_id


def run_manager(manager):
    result = {
        "manager": manager,
        "edition": EDITION,
        "peer_sha256": hashlib.sha256(PEER.read_bytes()).hexdigest(),
        "sha256": hashlib.sha256(DIST.read_bytes()).hexdigest(),
        "suite_sha256": qa_evidence.suite_digest(),
        "started_at": now(),
        "status": "failed",
        "failed_stage": None,
        "passed": [],
        "installation": {},
        "permission": {},
        "tabs": [],
        "visible_buttons": [],
        "console_errors": [],
        "profile": None,
    }
    driver = None
    firefox_pid = None
    geckodriver_pid = None
    output_path = OUT / (manager + ".out")
    result_path = OUT / (manager + "-results.json")

    with output_path.open("w", encoding="utf-8") as output:
        stream = Tee(sys.__stdout__, output)
        with contextlib.redirect_stdout(stream), contextlib.redirect_stderr(stream):
            try:
                # The migration test installs both editions and replaces all
                # settings. Never point it at a previously authorized profile.
                if os.environ.get("DOMARCHIA_PROFILE_DIR"):
                    print("Using a new disposable profile, ignoring DOMARCHIA_PROFILE_DIR")
                profile = Path(tempfile.mkdtemp(prefix="profile-%s-" % manager, dir=str(OUT)))
                result["profile"] = str(profile)
                if CHROME:
                    import qa_chrome
                    driver, service, extension = qa_chrome.make_chrome(profile, OUT, HEADFUL, manager)
                else:
                    driver, service, extension = make_driver(manager, profile)

                try:
                    firefox_pid = int(driver.capabilities.get("moz:processID") or 0)
                except (TypeError, ValueError):
                    firefox_pid = None
                try:
                    geckodriver_pid = service.process.pid if service.process else None
                except AttributeError:
                    geckodriver_pid = None

                mark(result, "manager-install")
                if CHROME:
                    addon_id = qa_chrome.install_manager(driver, extension, result, HEADFUL)
                else:
                    addon_id = install_firefox(driver, extension, False, profile, result)
                    if manager != "scriptcat":
                        open_storage_probe(driver, manager)
                result["extension_id"] = addon_id
                print("EXTENSION_INSTALLED", addon_id)

                driver.switch_to.new_window("tab")
                driver.get(INSTALL_URL)
                driver.find_element(By.ID, "install").click()
                if CHROME:
                    if not click_install_controls(driver, result):
                        raise StageFailure("userscript-install", manager + " confirmation unavailable")
                    driver.switch_to.window(safe_handles(driver)[0])
                    driver.switch_to.new_window("tab")
                elif not poll_installation(driver, result):
                    raise StageFailure("userscript-install", "manager storage did not contain DOMARCHIA")

                if not CHROME and manager == "scriptcat" and not grant_scriptcat_permissions(driver, addon_id, result):
                    raise StageFailure("scriptcat-permissions", "optional permissions were not granted")

                driver.switch_to.default_content()
                from qa_editions import EditionChecks, LocalChecks, SAMPLE
                from qa_edits import check_edits
                from qa_console import check_console
                checks = (LocalChecks if LOCAL else EditionChecks)(driver, result, sys.modules[__name__])
                run_behaviors(driver, result, checks)
                check_console(checks)
                checks.run()
                checks.preview_checks(profile / "qa-downloads")
                check_edits(checks, SAMPLE)
                if not LOCAL:
                    checks.world_probe()
                checks.migration(profile / "qa-downloads")
                if hashlib.sha256(PEER.read_bytes()).hexdigest() != result["peer_sha256"]:
                    raise StageFailure("distribution", "peer changed during acceptance")
                if sorted(result["passed"]) != sorted(BEHAVIORS):
                    raise StageFailure("coverage", "incomplete or duplicate behavior set")
                if hashlib.sha256(DIST.read_bytes()).hexdigest() != result["sha256"]:
                    raise StageFailure("distribution", "distribution changed during acceptance")
                if qa_evidence.suite_digest() != result["suite_sha256"]:
                    raise StageFailure("coverage", "suite changed during acceptance")
                result["status"] = "passed"
                print(manager, "%d/%d PASS" % (len(result["passed"]), len(BEHAVIORS)))
            except StageFailure as exc:
                result["failed_stage"] = exc.stage
                result["error"] = str(exc)
                print("FAIL", manager, exc.stage, str(exc))
            except Exception as exc:
                result["failed_stage"] = result["failed_stage"] or result.get("current_stage") or "unexpected"
                result["error"] = repr(exc)
                traceback.print_exc()
            finally:
                if driver is not None:
                    result["tabs"] = snapshot(driver)
                    result["visible_buttons"] = [
                        button for tab in result["tabs"] for button in tab.get("buttons", [])
                    ]
                    result["console_errors"] = browser_console_errors(driver)
                result["finished_at"] = now()
                write_result(result_path, result)
                quit_driver(driver, firefox_pid, geckodriver_pid)
                print("RESULT", result_path)
    return result


def write_summary(results):
    """One-screen verdict: what passed, what failed, where the evidence is."""
    lines = [
        "# Step 4 验收摘要 · " + EDITION,
        "",
        "| 管理器 | world | 状态 | 通过项 | 禁脚本 / opaque / 未匹配 | 失败阶段 | 证据 |",
        "|---|---|---|---|---|---|---|",
    ]
    for item in results:
        manager = item.get("manager", "?")
        passed = item.get("passed") or []
        ok = item.get("status") == "passed"
        status = "**通过**" if ok else "未通过"
        stage = "" if ok else (item.get("failed_stage") or "unexpected")
        evidence = manager + "-results.json"
        sandbox = item.get("observations", {}).get("sandbox", {})
        controls = " / ".join(sandbox.get(key, {}).get("state", "未测")
                              for key in ("no_scripts", "opaque_allow_scripts", "no_match"))
        lines.append(
            "| %s | %s | %s | %d / %d | %s | %s | `%s` |"
            % (manager, item.get("world", "未测"), status, len(passed), len(BEHAVIORS), controls, stage, evidence)
        )
    missing = [name for name in BEHAVIORS if not any(name in (r.get("passed") or []) for r in results)]
    if missing:
        lines += ["", "未覆盖的行为：" + "、".join(missing)]
    verdict = "全部通过" if all(item.get("status") == "passed" for item in results) else "存在未通过项"
    lines += ["", "结论：**%s**（%d 个管理器）" % (verdict, len(results)), ""]
    text = "\n".join(lines)
    (OUT / "summary.md").write_text(text, encoding="utf-8")
    say(text)
    return text


def load_results(managers):
    results = []
    for manager in managers:
        path = OUT / (manager + "-results.json")
        if path.exists():
            item = json.loads(path.read_text(encoding="utf-8"))
            if item.get("manager") != manager:
                raise SystemExit("验收记录与管理器不符")
            results.append(item)
    return results


def main():
    if not __debug__:
        raise SystemExit("验收需要开启 Python 断言，请勿使用 -O")
    for script in (DIST, PEER):
        if not script.is_file():
            raise SystemExit("distribution not found: %s" % script)

    OUT.mkdir(parents=True, exist_ok=True)
    if [arg for arg in sys.argv[1:] if arg != "--no-agent"] == ["--evidence"]:
        try:
            qa_evidence.export_results(OUT, DIST, PEER, EDITION, BEHAVIORS)
        except (ValueError, KeyError, TypeError) as exc:
            raise SystemExit("无法归档验收结果 " + str(exc)) from exc
        return
    unknown = set(sys.argv[1:]) - set(MANAGERS) - {"--summary", "--chrome", "--no-agent"}
    if unknown:
        raise SystemExit("未知参数 " + ", ".join(sorted(unknown)))
    selected = [manager for manager in sys.argv[1:] if manager in MANAGERS]
    if "--summary" in sys.argv:
        existing = load_results(selected or list(MANAGERS))
        if len(existing) != len(selected or MANAGERS):
            raise SystemExit("缺少所选管理器的验收记录")
        digest = hashlib.sha256(DIST.read_bytes()).hexdigest()
        for item in existing:
            if CHROME != ("chrome" in item.get("environment", {})) and item.get("status") == "passed":
                raise SystemExit("验收记录与当前浏览器不符")
            if item.get("edition") != EDITION or item.get("peer_sha256") != hashlib.sha256(PEER.read_bytes()).hexdigest():
                raise SystemExit("验收记录与当前版本组合不符")
            if item.get("sha256") != digest:
                raise SystemExit("验收记录与当前产物不符")
            if item.get("suite_sha256") != qa_evidence.suite_digest():
                raise SystemExit("验收记录与当前测试套件不符")
            if item.get("status") == "passed" and sorted(item.get("passed", [])) != sorted(BEHAVIORS):
                raise SystemExit("验收记录未覆盖当前用例")
        write_summary(existing)
        raise SystemExit(0 if all(item.get("status") == "passed" for item in existing) else 1)

    if not selected:
        selected = list(MANAGERS)

    results = []
    servers = []
    try:
        for port in (18764, 18765, 18766):
            server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            servers.append(server)
        for manager in selected:
            results.append(run_manager(manager))
    finally:
        for server in servers:
            server.shutdown()
            server.server_close()

    write_summary(results)
    print("EVIDENCE", OUT)
    raise SystemExit(0 if all(item["status"] == "passed" for item in results) else 1)


if __name__ == "__main__":
    main()

