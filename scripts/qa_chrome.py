"""Isolated Windows Chrome adapter for the shared Step 4 suite."""

import hashlib
import io
import json
import os
import shutil
import tempfile
import time
import urllib.request
import zipfile
from pathlib import Path

from selenium import webdriver
from selenium.common.exceptions import WebDriverException
from selenium.webdriver.chrome.service import Service
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait

from qa_evidence import LOCK


CHROME = Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe")


def unpack_manager(out, manager):
    locked = LOCK["chrome_managers"][manager]
    archive = out / (manager + "-chrome.zip")
    if archive.is_file():
        payload = archive.read_bytes()
    else:
        with urllib.request.urlopen(locked["url"], timeout=40) as response:
            payload = response.read(12_000_000)
    if hashlib.sha256(payload).hexdigest() != locked["sha256"]:
        raise ValueError(manager + " Chrome package SHA-256 mismatch")
    if not archive.exists():
        archive.write_bytes(payload)
    folder = Path(tempfile.mkdtemp(prefix=manager + "-", dir=out))
    with zipfile.ZipFile(io.BytesIO(payload)) as package:
        if any(not (folder / name).resolve().is_relative_to(folder) for name in package.namelist()):
            raise ValueError("unexpected extension package path")
        manifest = json.loads(package.read("manifest.json"))
        if manifest["version"] != locked["version"] or manifest["manifest_version"] != 3:
            raise ValueError(manager + " version mismatch")
        package.extractall(folder)
    return folder


def chrome_driver():
    selected = os.environ.get("DOMARCHIA_CHROMEDRIVER") or shutil.which("chromedriver")
    if selected:
        return selected
    cache = Path.home() / ".cache/selenium/chromedriver/win64"
    versions = [file for file in cache.glob("*/chromedriver.exe") if file.parent.name.replace(".", "").isdigit()]
    if not versions:
        raise RuntimeError("请把匹配系统 Chrome 的 ChromeDriver 路径写入 DOMARCHIA_CHROMEDRIVER")
    return str(max(versions, key=lambda path: tuple(map(int, path.parent.name.split(".")))))


def make_chrome(profile, out, headful, manager):
    # Never modify the developer or user script toggles of a pre-existing profile.
    if not CHROME.is_file() or any(profile.iterdir()):
        raise RuntimeError("需要系统 Chrome 和全新的临时配置")
    folder = unpack_manager(out, manager)
    runtime = profile / "runtime"
    runtime.mkdir()
    options = webdriver.ChromeOptions()
    options.binary_location = str(CHROME)
    options.enable_bidi = True
    options.enable_webextensions = True
    options.page_load_strategy = "eager"
    downloads = profile / "qa-downloads"
    downloads.mkdir()
    options.add_experimental_option("prefs", {
        "download.default_directory": str(downloads.resolve()),
        "download.prompt_for_download": False,
    })
    if not headful:
        options.add_argument("--headless=new")
    for arg in ["--user-data-dir=" + str(profile), "--window-size=1366,850", "--disable-sync",
                "--no-first-run", "--no-default-browser-check"]:
        options.add_argument(arg)
    env = {**os.environ, **{key: str(runtime) for key in ("TMP", "TEMP", "TMPDIR")}}
    service = Service(chrome_driver(), env=env, log_output=str(out / "chromedriver.log"))
    driver = webdriver.Chrome(service=service, options=options)
    return driver, service, folder


def install_manager(driver, folder, result, headful):
    manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
    page = manifest.get("options_ui", {}).get("page") or manifest["options_page"]
    driver.set_page_load_timeout(20)
    wait = WebDriverWait(driver, 14, poll_frequency=0.25)

    def control(view, selector):
        return driver.execute_script("""
            return document.querySelector('extensions-manager')?.shadowRoot
                ?.querySelector(arguments[0])?.shadowRoot?.querySelector(arguments[1]);
        """, view, selector)

    driver.get("chrome://extensions/")
    mode = wait.until(lambda _: control("extensions-toolbar", "#devMode"))
    if not mode.get_property("checked"):
        mode.click()
    wait.until(lambda _: control("extensions-toolbar", "#devMode").get_property("checked"))
    extension = driver.install_web_extension(str(folder))
    driver.switch_to.new_window("tab")
    driver.get("chrome://extensions/?id=" + extension.id)

    def toggle():
        return control("extensions-detail-view", "#allow-user-scripts")

    setting = wait.until(lambda _: toggle())
    if not setting.get_property("checked"):
        button = setting.shadow_root.find_element(By.CSS_SELECTOR, "cr-toggle")
        driver.execute_script("arguments[0].scrollIntoView({block:'center'})", button)
        button.click()
    wait.until(lambda _: toggle() and toggle().get_property("checked"))
    driver.refresh()
    wait.until(lambda _: toggle() and toggle().get_property("checked"))

    # Chrome can restart an unpacked extension after the permission change.
    # A transient tab is not sufficient evidence that the new worker is ready.
    details = driver.current_window_handle
    options_tab = None
    since = None

    def ready(_):
        nonlocal options_tab, since
        try:
            if options_tab not in driver.window_handles:
                driver.switch_to.window(details)
                driver.switch_to.new_window("tab")
                options_tab = driver.current_window_handle
                driver.get("chrome-extension://" + extension.id + "/" + page.lstrip("/"))
            ok = driver.execute_script("""
                return chrome.runtime?.id === arguments[0] && !!chrome.userScripts
                    && document.readyState === "complete" && !!document.body?.childElementCount;
            """, extension.id)
            if not ok:
                since = None
                return False
            since = since or time.monotonic()
            return time.monotonic() - since >= 1.5
        except WebDriverException:
            since = options_tab = None
            return False

    wait.until(ready)
    result["permission"] = {"status": "granted", "via": "chrome://extensions"}
    result["environment"] = {
        "chrome": driver.capabilities["browserVersion"],
        "chromedriver": driver.capabilities["chrome"]["chromedriverVersion"].split()[0],
        "manager_version": manifest["version"], "headless": not headful, "fresh_profile": True,
    }
    return extension.id
