"""Exercise the live desktop UI. The test page has no remote assets or user data."""
import json
import os

from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.common.keys import Keys

FIXTURE = """<!doctype html><html lang="zh-CN"><meta charset="UTF-8">
<title>DOMARCHIA · 本机界面验收</title>
<style>
body{margin:0;min-height:100vh;background-color:#e5e7e9;
  background-image:linear-gradient(#9aadbb35 1px,transparent 1px),linear-gradient(90deg,#9aadbb35 1px,transparent 1px);
  background-size:44px 44px}
body::before{content:"";position:absolute;inset:0;background:radial-gradient(ellipse,#fff 10%,transparent 85%);pointer-events:none}
button,input,section,dialog,header,svg{font-size:58px!important;display:none!important}
</style><audio muted></audio></html>"""


def check_console(checks):
    qa, driver = checks.qa, checks.driver
    q, wait = checks.shadow, checks.wait
    original = driver.get_window_size()
    url = qa.SERVER_URL + "/console"
    record = checks.observed["console"] = {"cases": {}}

    def passed():
        record["cases"][checks.result["current_stage"]] = True
        checks.passed()

    def click(selector):
        qa.click_shadow(driver, selector)

    def enter(selector, value):
        qa.type_shadow(driver, q(selector), value, replace=True)
        assert q(selector).get_property("value") == value

    def focus(selector):
        return driver.execute_script("return arguments[0].getRootNode().activeElement===arguments[0]", q(selector))

    def screenshot(name):
        if os.environ.get("DOMARCHIA_QA_SCREENSHOT") == "1":
            assert driver.current_url == url
            target = qa.OUT / (checks.result["manager"] + "-" + name + ".png")
            assert driver.save_screenshot(str(target))

    def fits(selector, *, scroll=False):
        element = q(selector)
        assert element.is_displayed(), selector
        geometry = driver.execute_script("""
            const el = arguments[0], r = el.getBoundingClientRect();
            return [r.left, r.top, innerWidth-r.right, innerHeight-r.bottom,
                    el.scrollWidth-el.clientWidth, el.scrollHeight-el.clientHeight];
        """, element)
        assert min(geometry[:4]) >= -1 and geometry[4] == 0, (selector, geometry)
        assert scroll or geometry[5] == 0, (selector, geometry)

    def viewport():
        return driver.execute_script("return [innerWidth, innerHeight]")

    rate = ".rate-control input"
    lower, higher = ".rate-control button:first-child", ".rate-control button:last-child"
    try:
        checks.stage("ui-home")
        driver.set_window_size(1240, 898)
        driver.get(url)
        wait(lambda: qa.find_root(driver), "console-injection")
        record["wide"] = viewport()
        assert record["wide"][0] > 920
        assert q("#orb").text == "域" and len(checks.rows("#orb")) == 1
        assert driver.execute_script("return document.querySelector('body > div').shadowRoot === null")
        fits("#orb")
        click("#orb")
        assert focus("#search") and q("#masthead .crest").is_displayed()
        assert q("#edition").get_dom_attribute("data-kind") == qa.EDITION
        assert q("#command-count").text == "4"
        for selector in ("#console", "#launcher", "#tools", "#results", "nav"):
            fits(selector)
        screenshot("console")
        passed()

        checks.stage("ui-step")
        assert q(rate).get_property("value") == "2"
        click(higher)
        assert q(rate).get_property("value") == "2.25"
        enter(rate, "4")
        assert not q(higher).is_enabled() and q(lower).is_enabled()
        enter(rate, "0.25")
        assert not q(lower).is_enabled() and q(higher).is_enabled()
        enter(rate, "1.8")
        click(lower)
        assert q(rate).get_property("value") == "1.75"
        assert driver.execute_script("return document.querySelector('audio').playbackRate") == 1
        passed()

        checks.stage("ui-filter")
        before = q("#search").rect
        enter("#search", "copy")
        assert q("#command-count").text == "2" and not q(rate).is_displayed()
        assert "复制 HTML" in q("#commands").text and "复制文本" in q("#commands").text
        enter("#search", "no-such-command")
        assert q("#empty").is_displayed() and not q("#commands").is_displayed()
        assert q("#search").rect == before
        click("#clear-search")
        assert focus("#search") and q("#search").get_property("value") == ""
        assert q(rate).get_property("value") == "1.75"
        passed()

        checks.stage("ui-apply")
        checks.command("媒体倍速", "已调整 1 个")
        assert driver.execute_script("return document.querySelector('audio').playbackRate") == 1.75
        fits("output", scroll=True)
        enter("#search", "copy")
        click("#terminal")
        enter("#editor textarea", "media:list")
        qa.click_named(driver, "运行命令")
        wait(lambda: q("#media-targets").is_displayed(), "list-during-filter")
        assert len(checks.rows("#media-targets input")) == 1
        passed()

        checks.stage("ui-editor")
        # Start the split view with no previous status or selection.
        checks.open_page("/console")
        click("#manage")
        wait(lambda: checks.rows('#editor [data-command="media:rate"]'), "console-manage")
        assert q("#manage").get_dom_attribute("aria-expanded") == "true"
        assert q("#drawer").rect["x"] >= q("#launcher").rect["x"] + q("#launcher").rect["width"] - 1
        for selector in ("#console", "#editor", "#drawer", "#tools", "nav"):
            fits(selector, scroll=selector == "#editor")
        screenshot("manage")
        click('#editor [data-command="media:rate"] button')
        enter("#editor input", "Discard this draft")
        qa.click_named(driver, "取消编辑")
        wait(lambda: checks.rows('#editor [data-command="media:rate"]'), "cancel-edit")
        assert "媒体倍速" in q("#media-actions").text and "Discard this draft" not in q("#editor").text
        checks.settings()
        assert q("#manage").get_dom_attribute("aria-expanded") == "false"
        assert q("#settings").get_dom_attribute("aria-expanded") == "true"
        assert q("#commands").is_displayed()
        fits("#editor", scroll=True)
        passed()

        checks.stage("ui-preview")
        enter("#backup-json", json.dumps({"schemaVersion": 1, "commands": [], "blacklist": ["*"]}))
        checks.open_preview()
        assert focus("#restore-cancel") and not q("#restore-apply").is_enabled()
        fits("#restore-preview")
        fits("#restore-preview article", scroll=True)
        screenshot("review")
        click("#restore-cancel")
        wait(lambda: not checks.rows("#restore-preview"), "console-cancel")
        passed()

        checks.stage("ui-confirm")
        click("#terminal")
        code = "document.body.dataset.executed = 'yes'\n// " + "x" * 400
        enter("#editor textarea", "eval:" + code)
        qa.click_named(driver, "运行命令")
        wait(lambda: checks.rows("#confirm"), "long-source")
        assert focus("#deny") and q("#confirm pre").get_property("textContent") == code
        fits("#confirm")
        fits("#confirm pre", scroll=True)
        assert q("#confirm-world").text == "执行域 sandbox"
        assert "核对源码" in q("#confirm-detail").text
        driver.execute_script("arguments[0].click()", q("#allow"))
        assert q("#confirm").is_displayed()
        ActionChains(driver).send_keys(Keys.ESCAPE).perform()
        wait(lambda: not checks.rows("#confirm") and q("output").text == "已取消", "cancel-script")
        # A user-supplied name must never move the actual execution domain offscreen.
        click("#manage")
        wait(lambda: checks.rows('#editor [data-command="media:rate"]'), "edit-script")
        qa.click_named(driver, "新增高级 JS")
        long_name = "<b>page</b> " + "M" * 260
        enter("#editor input", long_name)
        enter("#editor textarea", "document.body.dataset.executed = 'yes'")
        qa.click_named(driver, "保存脚本")
        saved = '#editor [data-command^="user:"]'
        wait(lambda: checks.rows(saved), "saved-script")
        click('#commands button[title^="user:"]')
        wait(lambda: checks.rows("#confirm"), "long-name")
        assert q("#confirm-name").get_property("textContent") == long_name and not checks.rows("#confirm-name b")
        assert q("#confirm-world").text == "执行域 sandbox" and focus("#deny")
        for selector in ("#confirm", "#confirm-world", "#confirm-detail", "#confirm-name", "#confirm pre", "#deny"):
            fits(selector, scroll=selector in ("#confirm-name", "#confirm pre"))
        click("#deny")
        click(saved + " button:last-child")
        wait(lambda: not checks.rows(saved), "delete-script")
        assert not driver.execute_script("return document.body.dataset.executed")
        passed()

        checks.stage("ui-narrow")
        checks.settings()
        driver.set_window_size(780, 610)
        wait(lambda: not q("#search").is_displayed(), "compact-layout")
        record["narrow"] = viewport()
        assert record["narrow"][0] <= 920
        for selector in ("#console", "#workspace", "#drawer", "#editor", "#fold", "#close", "nav"):
            fits(selector, scroll=selector == "#editor")
        screenshot("narrow")
        click("#fold")
        assert not q("#drawer").is_displayed() and q("#search").is_displayed()
        assert focus("#settings") and q("#settings").get_dom_attribute("aria-expanded") == "false"
        passed()

        checks.stage("ui-keyboard")
        ActionChains(driver).send_keys(Keys.ESCAPE).perform()
        wait(lambda: not q("#console").is_displayed(), "keyboard-close")
        assert focus("#orb")
        ActionChains(driver).send_keys(Keys.SPACE).perform()
        wait(lambda: q("#console").is_displayed() and focus("#search"), "keyboard-open")
        click("#close")
        passed()

        checks.stage("ui-drag")
        driver.set_window_size(1240, 898)
        orb = q("#orb")
        initial = orb.rect
        ActionChains(driver).move_to_element(orb).click_and_hold().move_by_offset(-122, -90).release().perform()
        assert not q("#console").is_displayed() and abs(orb.rect["x"] - initial["x"] + 122) < 6
        driver.set_window_size(780, 610)
        fits("#orb")
        click("#orb")
        assert q("#console").is_displayed()
        fits("#console")
        passed()
    finally:
        driver.set_window_size(original["width"], original["height"])
